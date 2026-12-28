// SPDX-License-Identifier: AGPL-3.0-or-later
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { openPanel } from './panels.js';

/**
 * Story E3-19: the blob store. Version 2 of the browser's database adds the store `blobs`, which keeps each resource's
 * bytes once, by SHA-256, outside the stored documents. A browser profile with the version 1 database that every
 * build before E3-19 wrote upgrades with every store and entry kept, and its documents then open and are stored with
 * their bytes in the blob store; the same image inserted in two designs is one blob.
 */
test.skip(!!process.env.PLAYWRIGHT_BASE_URL, 'The upgrade imports the editor modules Vite serves.');

const root = fileURLToPath(new URL('../../', import.meta.url));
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
  await expect(page.locator('footer')).toContainText('Recovered autosave', { timeout: 20000 });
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

test('inserting the same image in two designs stores one blob', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  const png = await page.evaluate(async () => {
    const canvas = new OffscreenCanvas(24, 16);
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#000';
    context.fillRect(4, 4, 12, 8);
    return [...new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer())];
  });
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
      .setInputFiles({ name: 'mark.png', mimeType: 'image/png', buffer: Buffer.from(png) });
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
