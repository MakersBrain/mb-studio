// SPDX-License-Identifier: AGPL-3.0-or-later
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';
import { expect, test, type Page } from '@playwright/test';
import { openPanel } from './panels.js';

/**
 * Story E3-19: the blob store. Version 2 of the browser's database adds the store `blobs`, which keeps each resource's
 * bytes once, by SHA-256, outside the stored documents. Version 3, the v6 build's (story E3-24), clears the stores
 * that held v5 designs on its upgrade: a browser profile with the version 1 database that every build before E3-19
 * wrote upgrades with every other store and entry kept; a tab whose upgrade waits for a tab of an older build says so
 * and keeps what is done in it meanwhile; the same image inserted in two designs is one blob. CI's engines job runs this spec in Firefox and
 * WebKit too. A browser that refuses to store a `Blob` in IndexedDB, as Playwright's WebKit does in its contexts,
 * which are ephemeral like a private window, gets the same upgrade and the same work kept, with every byte in the
 * entries as before E3-19 and an empty blob store: each test asks the browser first (`probeBlobs`) and checks the
 * form it then expects.
 *
 * Story E3-20: the documents a tab has open hold no bytes; its index holds them, and says which hashes it holds with
 * a shared Web Lock per hash, which another tab's clean-up keeps (persistence/blob-leases.ts). A design whose blob is
 * missing opens without those bytes, and the app says so.
 */
test.skip(!!process.env.PLAYWRIGHT_BASE_URL, 'The upgrade imports the editor modules Vite serves.');

const root = fileURLToPath(new URL('../../', import.meta.url));
/** The status while the upgrade waits for other tabs (`UPDATE_BLOCKED`, apps/pwa/src/app/create-app.svelte.ts). */
const UPDATE_BLOCKED = 'Close the other Studio tabs to finish updating. Your changes here are saved once they close.';
type Stored = Record<string, unknown> & { id?: string };

/** A file of the v5 corpus of mb-studio-sdk at the pin: what builds before the v6 build stored. */
function corpus(name: string): Stored {
  const sdk = process.env.MB_STUDIO_SDK_DIR ?? resolve(root, '../mb-studio-sdk');
  const ref = readFileSync(resolve(root, '.github/studio-sdk-ref'), 'utf8').trim();
  const text = execFileSync('git', ['-C', sdk, 'show', `${ref}:tools/convert-v5/fixtures/v5/${name}`], {
    encoding: 'utf8',
  });
  return JSON.parse(text) as Stored;
}

/** A PNG of `width` by `height` grey pixels of `shade`, made here, so that every engine gets the same bytes. */
function png(width: number, height: number, shade: number) {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 0; // greyscale
  const rows = Buffer.alloc((width + 1) * height, shade);
  for (let row = 0; row < height; row++) rows[row * (width + 1)] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/**
 * Whether the browser stores a `Blob` in IndexedDB, tried in a database of its own, which is deleted afterwards: the
 * app stores the bytes in each entry where it does not (`EditorDatabase`, story E3-19). The result, with the engine's
 * error, is logged for CI's log. The blob store also needs `crypto.subtle`, which the app has on this origin.
 */
async function probeBlobs(page: Page) {
  const probe = await page.evaluate(async () => {
    const name = 'e3-19-blob-probe';
    const db = await new Promise<IDBDatabase>((done, fail) => {
      const request = indexedDB.open(name, 1);
      request.onupgradeneeded = () => request.result.createObjectStore('blobs');
      request.onsuccess = () => done(request.result);
      request.onerror = () => fail(request.error);
    });
    let error: { name: string; message: string } | undefined;
    const record = (cause: unknown) => {
      if (!error && cause) error = { name: (cause as Error).name, message: (cause as Error).message ?? String(cause) };
    };
    try {
      const transaction = db.transaction('blobs', 'readwrite');
      await new Promise<void>((done) => {
        transaction.oncomplete = () => done();
        transaction.onabort = () => {
          record(transaction.error ?? new Error('The transaction aborted without an error.'));
          done();
        };
        const blob = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' });
        const request = transaction.objectStore('blobs').put(blob, 'probe');
        request.onerror = () => record(request.error);
      });
    } catch (thrown) {
      record(thrown);
    }
    db.close();
    await new Promise((done) => {
      const request = indexedDB.deleteDatabase(name);
      request.onsuccess = request.onerror = request.onblocked = done;
    });
    return { stored: !error, error, subtle: !!globalThis.crypto?.subtle };
  });
  console.log(`E3-19 blob probe in ${test.info().project.name}: ${JSON.stringify(probe)}`);
  expect(probe.subtle, 'crypto.subtle, which the blob store needs').toBe(true);
  return probe;
}

/** The warnings of `EditorDatabase` on `page` that it stores bytes in the entries, one per database that met a refusal. */
function refusals(page: Page) {
  const warnings: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'warning' && message.text().includes('refused to store resource bytes as blobs'))
      warnings.push(message.text());
  });
  return warnings;
}

/**
 * The SHA-256 of each resource of a stored document whose bytes the blob store keeps: since story E3-23 the stored
 * v6 document leaves out the `dataBase64` of those (`storedDocuments`).
 */
function detachedHashes(value: unknown) {
  const file = value as { resources?: { sha256: string; dataBase64?: unknown }[] };
  return (file.resources ?? []).filter((item) => item.dataBase64 === undefined).map((item) => item.sha256);
}

const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

/** Every entry of every store, as `[key, value]` pairs in key order, read with the raw API at the current version. */
async function dump(page: Page) {
  return await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((done, fail) => {
      const request = indexedDB.open('makersbrain-studio');
      request.onsuccess = () => done(request.result);
      request.onerror = () => fail(request.error);
    });
    const stores: Record<string, [IDBValidKey, unknown][]> = {};
    for (const name of db.objectStoreNames) {
      const transaction = db.transaction(name);
      const keys = transaction.objectStore(name).getAllKeys();
      const values = transaction.objectStore(name).getAll();
      await new Promise((done) => (transaction.oncomplete = done));
      stores[name] = keys.result.map((key, index) => {
        const value = values.result[index] as unknown;
        // A Blob, by its type and size: JSON would show none of it.
        return [key, value instanceof Blob ? { blob: value.type, size: value.size } : value];
      });
    }
    const version = db.version;
    db.close();
    return { version, stores };
  });
}

test('a browser profile with a version 1 database upgrades to version 3, its v5 designs cleared and the rest kept', async ({
  page,
}) => {
  test.slow();
  // A page of the app's origin that does not run the app, so that only the upgrade touches the database.
  await page.route('**/e3-19-blank', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Blank</title>' }),
  );
  await page.goto('/e3-19-blank');
  await probeBlobs(page);
  const warnings = refusals(page);
  // What builds before E3-19 stored: the model, before E3-07 (the corpus's `.editor.json`, exactly what such a build
  // stored), and the v5 file's value with its bytes, from E3-07 (`text` has two fonts of the editor state).
  const legacy = corpus('images.editor.json');
  const draft = corpus('media-round.editor.json');
  const file = corpus('text.mbs.json');
  const fileId = (file.extensions as Record<string, { id: string }>)['makersbrain.editor:state'].id;
  const savedAt = new Date(Date.now() + 60_000).toISOString();
  const seeded: Record<string, [IDBValidKey, unknown][]> = {
    documents: [
      [legacy.id!, legacy],
      [fileId, file],
    ],
    autosaves: [
      [draft.id!, { document: draft, savedAt: '2026-12-01T00:00:00.000Z' }],
      [fileId, { document: file, savedAt }],
    ],
    templates: [[fileId, { fields: ['name'], records: [{ name: 'Ada' }], currentRecord: 0 }]],
    assets: [
      ['h-before', { id: 'r1', name: 'Old.png', mimeType: 'image/png', sha256: 'h-before', data: 'AAAA' }],
      ['h-after', { sha256: 'h-after', name: 'New.png', mediaType: 'image/png', byteLength: 3, dataBase64: 'AAAA' }],
      ['catalogue:mine', { id: 'mine', visibility: 'private', sha256: 'h-mine', mediaType: 'image/png', name: 'Mine' }],
    ],
    recent: [[`document:${fileId}`, { id: fileId, kind: 'document', openedAt: savedAt }]],
    preferences: [
      ['asset-favorites', ['browser:bundled/x']],
      ['editor', { gridSize: 2.5, showGrid: false, showRulers: true, snapping: false, theme: 'dark' }],
    ],
    jobs: [
      [
        'job-1',
        {
          id: 'job-1',
          documentId: fileId,
          createdAt: savedAt,
          state: 'completed',
          route: 'usb',
          resumable: false,
          details: { snapshot: { kind: 'direct-print', request: { document: file } } },
        },
      ],
    ],
  };
  await page.evaluate(async (seeded) => {
    const db = await new Promise<IDBDatabase>((done, fail) => {
      const request = indexedDB.open('makersbrain-studio', 1);
      request.onupgradeneeded = () => {
        for (const name of Object.keys(seeded)) request.result.createObjectStore(name);
      };
      request.onsuccess = () => done(request.result);
      request.onerror = () => fail(request.error);
    });
    const transaction = db.transaction(Object.keys(seeded), 'readwrite');
    for (const [store, entries] of Object.entries(seeded))
      for (const [key, value] of entries) transaction.objectStore(store).put(value, key);
    await new Promise((done, fail) => {
      transaction.oncomplete = done;
      transaction.onerror = () => fail(transaction.error);
    });
    db.close();
  }, seeded);
  const before = await dump(page);
  expect(before.version).toBe(1);

  // The upgrade, as the editor makes it when it first opens the database. Vite may still be optimising the
  // dependencies another test's page asked for, which fails an import until it is done: try again.
  await expect(async () => {
    await page.evaluate(async (base) => {
      const { storedDocuments } = await import(`${base}packages/studio-editor/src/formats/files.ts`);
      const { EditorDatabase } = await import(`${base}packages/studio-editor/src/persistence/database.ts`);
      await new EditorDatabase(storedDocuments).getPreferences();
    }, `/@fs${root}`);
  }).toPass({ timeout: 30000 });
  const after = await dump(page);
  expect(after.version).toBe(3);
  expect(Object.keys(after.stores).sort()).toEqual([...Object.keys(seeded), 'blobs'].sort());
  // Story E3-24: the stores that held v5 designs or pointed at them are empty; every other entry is kept.
  for (const store of ['documents', 'autosaves', 'templates', 'recent', 'blobs'])
    expect(after.stores[store]).toEqual([]);
  for (const store of ['assets', 'jobs']) {
    expect(after.stores[store], store).toEqual(before.stores[store]);
    // Byte for byte, keys in their order.
    expect(JSON.stringify(after.stores[store]), store).toBe(JSON.stringify(before.stores[store]));
  }
  expect(after.stores.preferences.filter(([key]) => key !== 'format-switch')).toEqual(before.stores.preferences);
  expect(after.stores.preferences.find(([key]) => key === 'format-switch')?.[1]).toMatchObject({ noticeShown: false });
  expect(warnings).toEqual([]);
});

test('a tab whose upgrade waits for a tab of an older build says so, and keeps what is done in it', async ({
  context,
  page: older,
}) => {
  test.slow();
  // The older build's tab: it stored a draft and holds the version 1 database open, as builds before E3-19 do until
  // the tab closes, since they do not close it on `versionchange`.
  await older.route('**/e3-19-blank', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Older build</title>' }),
  );
  await older.goto('/e3-19-blank');
  const probe = await probeBlobs(older);
  const draft = corpus('media-round.editor.json');
  await older.evaluate(
    async ({ draft, savedAt }) => {
      const db = await new Promise<IDBDatabase>((done, fail) => {
        const request = indexedDB.open('makersbrain-studio', 1);
        request.onupgradeneeded = () => {
          for (const name of ['documents', 'autosaves', 'templates', 'assets', 'recent', 'preferences', 'jobs'])
            request.result.createObjectStore(name);
        };
        request.onsuccess = () => done(request.result);
        request.onerror = () => fail(request.error);
      });
      const transaction = db.transaction('autosaves', 'readwrite');
      transaction.objectStore('autosaves').put({ document: draft, savedAt }, draft.id);
      await new Promise((done) => (transaction.oncomplete = done));
      Reflect.set(window, 'held', db);
    },
    { draft, savedAt: new Date(Date.now() + 60_000).toISOString() },
  );

  const page = await context.newPage();
  const warnings = refusals(page);
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(UPDATE_BLOCKED, { timeout: 60000 });
  const title = page.getByLabel('Document title', { exact: true });
  await title.fill('Work done while waiting');
  await title.press('Enter');
  await openPanel(page, 'Assets');
  const image = png(20, 12, 90);
  await page
    .locator('input[type=file][accept*="image"]')
    .first()
    .setInputFiles({ name: 'waiting.png', mimeType: 'image/png', buffer: image });
  await expect(page.locator('.element.image')).toHaveCount(1);
  await expect(page.locator('footer')).toContainText(UPDATE_BLOCKED);
  // Closing this tab first would lose that work, which nothing has stored yet: the browser asks.
  const asked = page.waitForEvent('dialog');
  await page.close({ runBeforeUnload: true });
  const dialog = await asked;
  expect(dialog.type()).toBe('beforeunload');
  await dialog.dismiss();
  expect(page.isClosed()).toBe(false);

  // The older tab closes: the upgrade goes on and clears the draft it stored, a v5 design (story E3-24). The work done
  // here stays open, and is autosaved, with its image in the blob store where the browser stores Blobs and in the
  // entry where it refuses them; the older tab's draft is gone.
  await older.close();
  await expect
    .poll(
      async () =>
        (await dump(page)).stores.autosaves
          .map(([, value]) => (value as { document: { title?: string } }).document.title)
          .sort(),
      { timeout: 60000 },
    )
    .toEqual(['Work done while waiting']);
  await expect(title).toHaveValue('Work done while waiting');
  // Home, opened next, says what the clear removed, and Resume goes back to the work.
  await page.getByLabel('Editor menus').getByText('File', { exact: true }).click();
  await page.getByLabel('Editor menus').getByRole('button', { name: 'New', exact: true }).click();
  const notice = page.getByRole('status').filter({ hasText: 'Studio now uses a new file format.' });
  await expect(notice).toBeVisible({ timeout: 20000 });
  await notice.getByRole('button', { name: 'OK' }).click();
  await page.locator('.resume').filter({ hasText: 'Work done while waiting' }).click();
  await expect(title).toHaveValue('Work done while waiting');
  await expect(page.locator('.element.image')).toHaveCount(1);
  const { version, stores } = await dump(page);
  expect(version).toBe(3);
  const work = stores.autosaves
    .map(
      ([, value]) =>
        (value as { document: Stored & { resources: { sha256: string; dataBase64: unknown }[] } }).document,
    )
    .find((document) => document.title === 'Work done while waiting')!;
  if (probe.stored) {
    expect(stores.blobs).toHaveLength(1);
    expect(stores.blobs.map(([key]) => key)).toEqual([sha256(image)]);
    expect(detachedHashes(work)).toEqual([sha256(image)]);
    expect(warnings).toEqual([]);
  } else {
    expect(stores.blobs).toEqual([]);
    expect(detachedHashes(work)).toEqual([]);
    expect(work.resources.find((item) => item.sha256 === sha256(image))?.dataBase64).toBe(image.toString('base64'));
    expect(warnings.length).toBeGreaterThan(0);
  }
  // Stored now: the tab closes without asking.
  let prompted = false;
  page.on('dialog', (shown) => {
    prompted = true;
    shown.dismiss().catch(() => {});
  });
  await Promise.all([page.waitForEvent('close', { timeout: 10000 }), page.close({ runBeforeUnload: true })]);
  expect(prompted).toBe(false);
});

test('inserting the same image in two designs stores one blob', async ({ page }) => {
  const warnings = refusals(page);
  await page.goto('/');
  const probe = await probeBlobs(page);
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 60000 });
  const image = png(24, 16, 40);
  const library = async () => {
    await page.getByLabel('Editor menus').getByText('Label', { exact: true }).click();
    await page.getByRole('button', { name: 'Library…' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
  };
  for (const title of ['First design', 'Second design']) {
    await page.getByLabel('Document title', { exact: true }).fill(title);
    await page.getByLabel('Document title', { exact: true }).press('Enter');
    await openPanel(page, 'Assets');
    await page
      .locator('input[type=file][accept*="image"]')
      .first()
      .setInputFiles({ name: 'mark.png', mimeType: 'image/png', buffer: image });
    await expect(page.locator('.element.image')).toHaveCount(1);
    await library();
    await page.getByRole('button', { name: 'Save to browser' }).click();
    await expect(page.getByText(`Saved ${title} to this browser.`)).toBeVisible();
    if (title === 'First design') await page.getByRole('button', { name: 'New label' }).click();
    await page.getByRole('button', { name: 'Close Library', exact: true }).click();
  }
  const { stores } = await dump(page);
  // Stored as v6 documents since story E3-23, without the bytes the blob store keeps.
  const documents = stores.documents.map(
    ([, value]) => value as { title: string; resources: { sha256: string; dataBase64?: unknown }[] },
  );
  expect(documents.map((item) => item.title).sort()).toEqual(['First design', 'Second design']);
  const named = documents.map((item) => detachedHashes(item));
  if (probe.stored) {
    expect(named[0]).toHaveLength(1);
    expect(named[1]).toEqual(named[0]);
    expect(stores.blobs.map(([key]) => key)).toEqual(named[0]);
    expect(stores.blobs[0][1]).toMatchObject({ blob: 'image/png' });
    expect(named[0]).toEqual([sha256(image)]);
    expect(warnings).toEqual([]);
  } else {
    // The browser refuses Blobs: each design keeps the image's bytes in its entry, as before E3-19.
    expect(named).toEqual([[], []]);
    for (const item of documents)
      expect(item.resources.find((r) => r.sha256 === sha256(image))?.dataBase64, item.title).toBe(
        image.toString('base64'),
      );
    expect(stores.blobs).toEqual([]);
    expect(warnings.length).toBeGreaterThan(0);
  }
  // Either way the first design opens again from the library, its bytes read back.
  await library();
  await page.getByRole('dialog').getByRole('button', { name: 'First design', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('Opened First design from this browser.');
  await page.getByRole('button', { name: 'Close Library', exact: true }).click();
  await expect(page.getByLabel('Document title', { exact: true })).toHaveValue('First design');
  await expect(page.locator('.element.image')).toHaveCount(1);
});

/** The names of the Web Locks the tabs of `page`'s origin hold. */
const heldLocks = (page: Page) =>
  page.evaluate(async () => ((await navigator.locks.query()).held ?? []).map((lock) => lock.name ?? ''));

/** Makes `page` a tab of the app's origin that runs no app, so that its database holds nothing of its own. */
async function blankTab(page: Page) {
  await page.route('**/e3-20-blank', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Blank</title>' }),
  );
  await page.goto('/e3-20-blank');
}

/** Removes the stored design `id` when given, then cleans up the blob store, in `page`, as the app's database does. */
async function cleanUp(page: Page, id?: string) {
  // Vite may still be optimising the dependencies another page asked for, which fails an import until it is done.
  await expect(async () => {
    await page.evaluate(
      async ({ base, id }) => {
        const { storedDocuments } = await import(`${base}packages/studio-editor/src/formats/files.ts`);
        const { EditorDatabase } = await import(`${base}packages/studio-editor/src/persistence/database.ts`);
        const database = new EditorDatabase(storedDocuments);
        if (id) await database.removeDocument(id);
        await database.collectBlobs();
      },
      { base: `/@fs${root}`, id },
    );
  }).toPass({ timeout: 30000 });
}

/** Inserts `image` into the open design, titled `title`, and saves it to the browser's library. */
async function saveWithImage(page: Page, title: string, image: Buffer) {
  await page.getByLabel('Document title', { exact: true }).fill(title);
  await page.getByLabel('Document title', { exact: true }).press('Enter');
  await openPanel(page, 'Assets');
  await page
    .locator('input[type=file][accept*="image"]')
    .first()
    .setInputFiles({ name: 'image.png', mimeType: 'image/png', buffer: image });
  await expect(page.locator('.element.image')).toHaveCount(1);
  await page.getByLabel('Editor menus').getByText('Label', { exact: true }).click();
  await page.getByRole('button', { name: 'Library…' }).click();
  await page.getByRole('button', { name: 'Save to browser' }).click();
  await expect(page.getByText(`Saved ${title} to this browser.`)).toBeVisible();
  await page.getByRole('button', { name: 'Close Library', exact: true }).click();
}

test('a checked slice of a file that changed on disk is never stored unreadable, and blobs go on (E3-23)', async ({
  page,
}) => {
  // Story E3-23: the editor no longer stores slices of an opened file: the background copy keeps the bytes the engine
  // worker checked, and a check on the page keeps the bytes it read. The database still guards against a checked slice
  // of a file another program saved over: Chromium refuses to read it with `NotReadableError`, and Firefox with
  // `AbortError`, its error for any failed read of a Blob; where a commit fails past a first byte that reads, the write
  // reads it in full. It is then the file changed (`NotReadableError`, which the file paths report as `file.changed`),
  // or, where the slice still reads its checked bytes in full, they are stored as a copy, once more; never the
  // browser's AbortError, never an unreadable copy, and the page goes on storing Blobs. The origin private file system
  // stands in for the picked file; the test logs what the browser's reads of the slice give.
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  const result = await page.evaluate(async (base) => {
    const { storedDocuments } = await import(`${base}packages/studio-editor/src/formats/files.ts`);
    const { EditorDatabase } = await import(`${base}packages/studio-editor/src/persistence/database.ts`);
    const { ResourceData } = await import(`${base}packages/studio-editor/src/core/resource-data.ts`);
    const { isFileReadError } = await import(`${base}packages/studio-editor/src/engine/package-host.ts`);
    const directory = await navigator.storage?.getDirectory?.().catch(() => undefined);
    if (!directory) return undefined;
    const handle = await directory.getFileHandle('e3-23-changed.bin', { create: true });
    if (!('createWritable' in handle)) return undefined;
    const save = async (data: Blob) => {
      const writable = await handle.createWritable();
      await writable.write(data);
      await writable.close();
    };
    const hex = async (bytes: Uint8Array<ArrayBuffer>) =>
      Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (byte) =>
        byte.toString(16).padStart(2, '0'),
      ).join('');
    const bytes = new Uint8Array(4096).map((_, at) => (at * 31 + 7) & 255);
    const other = new Uint8Array(512).map((_, at) => (at * 13 + 5) & 255);
    const [sha256, otherSha] = [await hex(bytes), await hex(other)];
    await save(new Blob([bytes]));
    const data = new ResourceData();
    const slice = (await handle.getFile()).slice(0, bytes.length, 'application/octet-stream');
    data.put(sha256, slice, true);
    await save(new Blob([bytes, new Uint8Array(1)]));
    const outcome = (read: Promise<ArrayBuffer>) =>
      read.then(
        (buffer: ArrayBuffer) => `read ${buffer.byteLength}`,
        (error: unknown) => (error as Error).name,
      );
    const reads = { first: await outcome(slice.slice(0, 1).arrayBuffer()), full: await outcome(slice.arrayBuffer()) };
    const database = new EditorDatabase(storedDocuments, { resources: data, locks: null });
    const failure = await database.storeBlobs([sha256]).then(
      async (stored: Map<string, Blob>) => ({
        resolved: await Promise.all(
          [...stored].map(async ([key, blob]) => [key, await hex(new Uint8Array(await blob.arrayBuffer()))]),
        ),
      }),
      (error: unknown) => ({ name: (error as Error).name, fileChanged: isFileReadError(error) }),
    );
    // Bytes that read are still stored as a Blob: the page did not stop storing them.
    data.putBytes(otherSha, other, 'application/octet-stream', true);
    const stored = await database.storeBlobs([otherSha]);
    await directory.removeEntry('e3-23-changed.bin');
    const kept = await database.blob(sha256);
    return {
      sha256,
      reads,
      failure,
      blobStored: stored.get(otherSha) instanceof Blob,
      kept:
        kept &&
        (await kept.arrayBuffer().then(
          (bytes: ArrayBuffer) => hex(new Uint8Array(bytes)),
          () => 'unreadable',
        )),
    };
  }, `/@fs${root}`);
  test.skip(!result, 'This browser has no origin private file system with createWritable.');
  console.log(
    `E3-23 changed slice in ${test.info().project.name}: ${JSON.stringify({ reads: result!.reads, failure: result!.failure })}`,
  );
  if ('name' in result!.failure) {
    expect(result!.failure).toEqual({ name: 'NotReadableError', fileChanged: true });
    expect(result!.kept).toBeUndefined();
  } else {
    // Its checked bytes, read in full, stored as a copy that reads.
    expect(result!.failure).toEqual({ resolved: [[result!.sha256, result!.sha256]] });
    expect(result!.kept).toBe(result!.sha256);
  }
  expect(result!.blobStored).toBe(true);
});

test('a package whose file changes before its copy ends says file.changed, not an unknown engine error (E3-23)', async ({
  page,
  browserName,
}) => {
  // Story E3-23: the package reader in the engine worker gives a read of the picked file that fails as Chromium's
  // `NotReadableError`, Firefox's `AbortError` included, so the background copy of a package another program saved
  // over says file.changed's copy in every engine. The design has an image on its second page, which the open does
  // not check and the copy reads from the file; the origin private file system stands in for the picked file.
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  const result = await page.evaluate(async (base) => {
    const directory = await navigator.storage?.getDirectory?.().catch(() => undefined);
    if (!directory) return undefined;
    const handle = await directory.getFileHandle('e3-23-copy.mbs', { create: true });
    if (!('createWritable' in handle)) return undefined;
    const save = async (data: Blob) => {
      const writable = await handle.createWritable();
      await writable.write(data);
      await writable.close();
    };
    const { loadPrinterSdk } = await import(`${base}apps/pwa/src/app/printer-sdk.ts`);
    const { copyPackageResources, readStudioFile, writeStudioFile } = await import(
      `${base}packages/studio-editor/src/formats/studio-file.ts`
    );
    const { fileErrorMessage } = await import(`${base}packages/studio-editor/src/formats/files.ts`);
    const { ResourceData } = await import(`${base}packages/studio-editor/src/core/resource-data.ts`);
    const { defaultDocument } = await import(`${base}packages/studio-editor/src/model/index.ts`);
    const { withPage } = await import(`${base}packages/studio-editor/src/model/model.ts`);
    const { engine } = await loadPrinterSdk();
    const hex = async (bytes: Uint8Array<ArrayBuffer>) =>
      Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (byte) =>
        byte.toString(16).padStart(2, '0'),
      ).join('');
    const png = (seed: number, size: number) => {
      const bytes = new Uint8Array(size).map((_, at) => (at * 31 + seed * 7) & 255);
      bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      return bytes;
    };
    const image = (id: string, resource: string) => ({
      ...{ id, name: id, visible: true, locked: false, type: 'image', resource, fit: 'contain' },
      transform: { x: 2000, y: 2000, width: 20000, height: 12000, rotation: 0 },
    });
    const source = new ResourceData();
    const [photo, logo] = [png(1, 4096), png(2, 65536)];
    const [photoSha, logoSha] = [await hex(photo), await hex(logo)];
    source.putBytes(photoSha, photo, 'image/png', true);
    source.putBytes(logoSha, logo, 'image/png', true);
    const first = withPage(defaultDocument('2026-12-29T00:00:00.000Z'), { elements: [image('photo', photoSha)] });
    const design = {
      ...first,
      pages: [first.pages[0], { ...first.pages[0], id: 'page-2', elements: [image('logo', logoSha)] }],
      resources: [
        { sha256: photoSha, name: 'photo.png', mediaType: 'image/png', byteLength: photo.length },
        { sha256: logoSha, name: 'logo.png', mediaType: 'image/png', byteLength: logo.length },
      ],
    };
    const saved: Blob = await writeStudioFile(design, 'package', {
      engine,
      generatorVersion: '0.1.0-test',
      data: source,
    });
    await save(saved);
    const data = new ResourceData();
    const opened = await readStudioFile(await handle.getFile(), engine, data);
    // Another program saves over the file before the copy reads the second page's image.
    await save(new Blob([saved, new Uint8Array(1)]));
    const failure = await copyPackageResources(opened.package, { engine, data }).then(
      () => 'copied',
      (error: unknown) => ({ code: (error as { code?: string }).code, message: fileErrorMessage(error) }),
    );
    await engine.packages.closePackage(opened.package.info.id).catch(() => {});
    await directory.removeEntry('e3-23-copy.mbs');
    return {
      firstPage: opened.package.info.firstPage.length,
      photoChecked: data.checked(photoSha),
      logoChecked: data.checked(logoSha),
      failure,
    };
  }, `/@fs${root}`);
  test.skip(!result, 'This browser has no origin private file system with createWritable.');
  console.log(`E3-23 copy of a changed package in ${test.info().project.name}: ${JSON.stringify(result)}`);
  expect(result!.firstPage).toBe(1);
  expect(result!.photoChecked).toBe(true);
  // S7 had no WebKit with this file system; where its old File still reads, the copy reads the old package.
  if (browserName === 'webkit' && result!.failure === 'copied') expect(result!.logoChecked).toBe(true);
  else {
    expect(result!.failure).toEqual({
      code: 'file.changed',
      message: 'The file changed while loading. Open it again.',
    });
    expect(result!.logoChecked).toBe(false);
  }
});

// The app's service worker, once installed, answers every navigation with the app, which `page.route` does not see:
// these tests' blank tabs would then run the app, and the second tab would open the autosave and hold its blobs.
test.describe('the blobs the tabs hold (E3-20)', () => {
  test.use({ serviceWorkers: 'block' });

  test('a tab keeps the blobs it holds out of the clean-up of another tab, until it lets them go (E3-20)', async ({
    context,
    page,
  }) => {
    test.slow();
    const warnings = refusals(page);
    await page.goto('/');
    const probe = await probeBlobs(page);
    await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 60000 });
    const image = png(28, 18, 120);
    const hash = sha256(image);
    const lease = `makersbrain-studio:blob:${hash}`;
    await saveWithImage(page, 'Held image', image);
    const id = String((await dump(page)).stores.documents[0][0]);
    // This tab holds the image's bytes, and says so to every tab of the origin.
    await expect.poll(() => heldLocks(page)).toContain(lease);

    // Another tab deletes the design and cleans up the blob store: the blob this tab holds stays.
    const other = await context.newPage();
    await blankTab(other);
    await cleanUp(other, id);
    const removed = await dump(other);
    expect(removed.stores.documents).toEqual([]);
    expect(removed.stores.blobs.map(([key]) => key)).toEqual(probe.stored ? [hash] : []);
    // This tab still draws the image, and its next autosave names a blob the store holds.
    const drawn = () =>
      page.locator('.element.image img').evaluate((img: HTMLImageElement) => (img.complete ? img.naturalWidth : 0));
    await expect.poll(drawn).toBe(28);
    await page.getByLabel('Document title', { exact: true }).fill('Still open');
    await page.getByLabel('Document title', { exact: true }).press('Enter');
    const autosaved = async () =>
      (await dump(page)).stores.autosaves.find(([key]) => key === id)?.[1] as
        { document: { title?: string; resources: { sha256: string; dataBase64: unknown }[] } } | undefined;
    await expect.poll(async () => (await autosaved())?.document.title, { timeout: 15000 }).toBe('Still open');
    const stored = (await autosaved())!.document;
    expect(detachedHashes(stored)).toEqual(probe.stored ? [hash] : []);
    if (!probe.stored) expect(stored.resources[0].dataBase64).toBe(image.toString('base64'));

    // A new label: this tab lets the bytes go, and once no entry names the blob either, the next clean-up deletes it.
    await page.getByLabel('Editor menus').getByText('Label', { exact: true }).click();
    await page.getByRole('button', { name: 'Library…' }).click();
    await page.getByRole('button', { name: 'New label' }).click();
    await page.getByRole('button', { name: 'Close Library', exact: true }).click();
    await expect(page.locator('.element.image')).toHaveCount(0);
    await expect.poll(() => heldLocks(page), { timeout: 15000 }).not.toContain(lease);
    await cleanUp(other, id);
    expect((await dump(other)).stores.blobs).toEqual([]);
    if (probe.stored) expect(warnings).toEqual([]);
    else expect(warnings.length).toBeGreaterThan(0);
  });

  test('a design with an image opens from Home and draws it from the blob store (E3-20)', async ({ page }) => {
    test.slow();
    // The canvas settles: an effect that ran again on each change it makes itself would stop with this error.
    const loops: string[] = [];
    const loop = /effect_update_depth_exceeded|Maximum update depth/i;
    page.on('pageerror', (error) => void (loop.test(`${error.message}\n${error.stack}`) && loops.push(error.message)));
    page.on('console', (message) => void (loop.test(message.text()) && loops.push(message.text())));
    await page.goto('/');
    await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 60000 });
    const image = png(26, 14, 70);
    await saveWithImage(page, 'From Home', image);
    // A new page on Home: the index holds the image's bytes before the canvas that draws them is made.
    await page.evaluate(() => localStorage.setItem('mb-studio:view', 'home'));
    await page.reload();
    const recent = page.getByRole('region', { name: 'Recent' });
    await recent.getByRole('button', { name: /^From Home/ }).click();
    await expect(page.locator('footer')).toContainText('Opened From Home from this browser.');
    await expect
      .poll(() =>
        page.locator('.element.image img').evaluate((img: HTMLImageElement) => (img.complete ? img.naturalWidth : 0)),
      )
      .toBe(26);
    await page.waitForTimeout(1000);
    expect(loops).toEqual([]);
  });

  test('a design whose blob is missing opens without those bytes, and the app says so (E3-20)', async ({ page }) => {
    test.slow();
    await page.goto('/');
    const probe = await probeBlobs(page);
    test.skip(!probe.stored, 'The browser keeps the bytes in each entry, so no blob can go missing.');
    await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 60000 });
    const image = png(30, 20, 60);
    const hash = sha256(image);
    await saveWithImage(page, 'Lost image', image);
    await expect.poll(async () => (await dump(page)).stores.blobs.map(([key]) => key)).toEqual([hash]);
    await expect
      .poll(async () =>
        (await dump(page)).stores.autosaves.map(([, value]) => detachedHashes((value as Stored).document)),
      )
      .toEqual([[hash]]);
    // The blob goes, as it would from a damaged profile, while no tab of the app runs.
    await blankTab(page);
    await page.evaluate(async (hash) => {
      const db = await new Promise<IDBDatabase>((done, fail) => {
        const request = indexedDB.open('makersbrain-studio');
        request.onsuccess = () => done(request.result);
        request.onerror = () => fail(request.error);
      });
      const transaction = db.transaction('blobs', 'readwrite');
      transaction.objectStore('blobs').delete(hash);
      await new Promise((done) => (transaction.oncomplete = done));
      db.close();
    }, hash);
    const notice =
      'Some images or fonts of Lost image could not be read from this browser. Replace or delete them before printing or exporting.';
    // The recovered autosave opens with the image shown as missing.
    await page.goto('/');
    await expect(page.locator('footer')).toContainText(notice, { timeout: 60000 });
    await expect(page.locator('.element.image .placeholder')).toHaveText('Missing asset');
    // So does the design opened from the library.
    await page.getByLabel('Editor menus').getByText('Label', { exact: true }).click();
    await page.getByRole('button', { name: 'Library…' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Lost image', exact: true }).click();
    await expect(page.getByRole('dialog')).toContainText(notice);
    await page.getByRole('button', { name: 'Close Library', exact: true }).click();
    await expect(page.locator('.element.image .placeholder')).toHaveText('Missing asset');
    // Every output refuses it alike, and downloads nothing, until the image is replaced or deleted.
    const downloads: string[] = [];
    page.on('download', (download) => void downloads.push(download.suggestedFilename()));
    const footer = page.locator('footer');
    const refusal =
      'Some images or fonts of this design could not be read from this browser. Replace or delete them first.';
    const output = async (name: string) => {
      await page.getByText('File', { exact: true }).click();
      await page.getByLabel('Editor menus').getByRole('button', { name, exact: true }).click();
    };
    // The thermal preview first: its status, refused or not, replaces the notice of the open.
    await output('Thermal preview');
    await expect(footer).toContainText(/Replace or delete them first\.|Thermal preview:/);
    await expect(footer).toContainText(refusal);
    for (const name of ['Export flat JSON', 'Export PNG', 'Export PDF', 'Export print PNG', 'Export SVG']) {
      await output(name);
      await expect(footer).toContainText(refusal);
    }
    await page.waitForTimeout(1000);
    expect(downloads).toEqual([]);
    await expect(footer).toContainText(refusal);
    // Once the image is deleted, the design exports without it.
    await page.locator('.element.image').click();
    await page.keyboard.press('Delete');
    await expect(page.locator('.element.image')).toHaveCount(0);
    const json = page.waitForEvent('download');
    await output('Export flat JSON');
    const file = JSON.parse(Buffer.concat(await (await (await json).createReadStream()).toArray()).toString()) as {
      resources?: unknown[];
    };
    // A v6 file without resources leaves the list out.
    expect(file.resources ?? []).toEqual([]);
    const svg = page.waitForEvent('download');
    await output('Export SVG');
    expect((await svg).suggestedFilename()).toBe('label.svg');
  });
});
