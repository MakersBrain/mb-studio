// SPDX-License-Identifier: AGPL-3.0-or-later
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';
import { expect, test, type Page } from '@playwright/test';
import { openPanel } from './panels.js';

/**
 * Story E3-19: the blob store. Version 2 of the browser's database adds the store `blobs`, which keeps each resource's
 * bytes once, by SHA-256, outside the stored documents. A browser profile with the version 1 database that every
 * build before E3-19 wrote upgrades with every store and entry kept, and its documents then open and are stored with
 * their bytes in the blob store; a tab whose upgrade waits for a tab of an older build says so and keeps what is done
 * in it meanwhile; the same image inserted in two designs is one blob. CI's engines job runs this spec in Firefox and
 * WebKit too.
 */
test.skip(!!process.env.PLAYWRIGHT_BASE_URL, 'The upgrade imports the editor modules Vite serves.');

const root = fileURLToPath(new URL('../../', import.meta.url));
/** The status while the upgrade waits for other tabs (`UPDATE_BLOCKED`, apps/pwa/src/app/create-app.svelte.ts). */
const UPDATE_BLOCKED = 'Close the other Studio tabs to finish updating. Your changes here are saved once they close.';
type Stored = Record<string, unknown> & { id?: string };

/** A corpus file of mb-studio-sdk at the pin, as `npm run check:v5-corpus` reads it. */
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

test('a browser profile with a version 1 database upgrades with every store and entry kept', async ({ page }) => {
  test.slow();
  // A page of the app's origin that does not run the app, so that only the upgrade touches the database.
  await page.route('**/e3-19-blank', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Blank</title>' }),
  );
  await page.goto('/e3-19-blank');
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
  expect(after.version).toBe(2);
  expect(Object.keys(after.stores).sort()).toEqual([...Object.keys(seeded), 'blobs'].sort());
  for (const store of Object.keys(seeded)) {
    expect(after.stores[store], store).toEqual(before.stores[store]);
    // Byte for byte, keys in their order.
    expect(JSON.stringify(after.stores[store]), store).toBe(JSON.stringify(before.stores[store]));
  }
  expect(after.stores.blobs).toEqual([]);

  // The app then recovers the autosave, lists both documents on Home, and stores what it writes with its bytes in the
  // blob store: the autosave of `text`, whose two fonts are one file.
  await page.evaluate(() => localStorage.setItem('mb-studio:view', 'home'));
  await page.goto('/');
  await expect(page.locator('footer')).toContainText('Recovered autosave', { timeout: 60000 });
  const recent = page.getByRole('region', { name: 'Recent' });
  await expect(recent.getByRole('button', { name: /^Images/ })).toBeVisible();
  await expect(recent.getByRole('button', { name: /^Text/ })).toBeVisible();
  const fontHashes = [
    ...new Set(
      (
        (file.extensions as Record<string, { fonts: { sha256: string }[] }>)['makersbrain.editor:state'].fonts ?? []
      ).map((font) => font.sha256),
    ),
  ];
  expect(fontHashes.length).toBeGreaterThan(0);
  await recent.getByRole('button', { name: /^Text/ }).click();
  await expect(page.locator('footer')).toContainText('Opened Text from this browser.');
  await expect
    .poll(async () => (await dump(page)).stores.blobs.map(([key]) => key), { timeout: 15000 })
    .toEqual(expect.arrayContaining(fontHashes));
  const stored = (await dump(page)).stores.autosaves.find(([key]) => key === fileId)![1] as {
    document: { resources: { sha256: string; dataBase64: unknown }[] };
  };
  const detached = stored.document.resources.filter((item) => item.dataBase64 === null).map((item) => item.sha256);
  expect(detached).toEqual(expect.arrayContaining(fontHashes));
  // Nothing the upgrade kept was lost on the way: the other stores still hold their entries.
  const final = await dump(page);
  for (const store of ['templates', 'jobs'])
    expect(JSON.stringify(final.stores[store]), store).toBe(JSON.stringify(before.stores[store]));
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
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(UPDATE_BLOCKED, { timeout: 60000 });
  const title = page.getByLabel('Document title', { exact: true });
  await title.fill('Work done while waiting');
  await title.press('Enter');
  await openPanel(page, 'Assets');
  await page
    .locator('input[type=file][accept*="image"]')
    .first()
    .setInputFiles({ name: 'waiting.png', mimeType: 'image/png', buffer: png(20, 12, 90) });
  await expect(page.locator('.element.image')).toHaveCount(1);
  await expect(page.locator('footer')).toContainText(UPDATE_BLOCKED);
  // Closing this tab first would lose that work, which nothing has stored yet: the browser asks.
  const asked = page.waitForEvent('dialog');
  await page.close({ runBeforeUnload: true });
  const dialog = await asked;
  expect(dialog.type()).toBe('beforeunload');
  await dialog.dismiss();
  expect(page.isClosed()).toBe(false);

  // The older tab closes: the upgrade goes on, and the draft it stored does not replace the work done here.
  await older.close();
  await expect(page.locator('footer')).toContainText(
    /Kept the changes made here; the autosave from .+ was not opened/,
    {
      timeout: 60000,
    },
  );
  await expect(title).toHaveValue('Work done while waiting');
  await expect(page.locator('.element.image')).toHaveCount(1);
  // The work is autosaved, with its image in the blob store, and the older tab's draft is still stored.
  await expect
    .poll(
      async () =>
        (await dump(page)).stores.autosaves
          .map(([, value]) => (value as { document: { name?: string; title?: string } }).document)
          .map((document) => document.name ?? document.title)
          .sort(),
      { timeout: 15000 },
    )
    .toEqual([draft.title, 'Work done while waiting'].sort());
  const { version, stores } = await dump(page);
  expect(version).toBe(2);
  expect(stores.blobs).toHaveLength(1);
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
  await page.goto('/');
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
  const documents = stores.documents.map(
    ([, value]) => value as { name: string; resources: { sha256: string; dataBase64: unknown }[] },
  );
  expect(documents.map((item) => item.name).sort()).toEqual(['First design', 'Second design']);
  const named = documents.map((item) => item.resources.filter((r) => r.dataBase64 === null).map((r) => r.sha256));
  expect(named[0]).toHaveLength(1);
  expect(named[1]).toEqual(named[0]);
  expect(stores.blobs.map(([key]) => key)).toEqual(named[0]);
  expect(stores.blobs[0][1]).toMatchObject({ blob: 'image/png' });
});
