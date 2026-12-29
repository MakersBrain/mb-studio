// SPDX-License-Identifier: AGPL-3.0-or-later
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

/**
 * Story E3-24: the first start of the v6 build clears what the browser kept of v5 designs, once per browser profile.
 * A profile with version 2 of the database, as the last v5 build left it with something in every store and some
 * localStorage keys, starts the v6 build: `documents`, `autosaves`, `templates`, `recent` and `blobs` are empty, and
 * so is the Sheets dialog's last library template (`makersbrain.sheets.layout`); `assets`, `preferences` and `jobs`
 * keep every entry, `preferences` with the marker the clear writes, and every other key stays. Home tells the user
 * once, with "OK". Wherever the v6 build starts first, the editor or a Sheets dialog, the clear runs there, and the
 * notice shows at the next start of the editor.
 */
test.skip(!!process.env.PLAYWRIGHT_BASE_URL, 'The hosted origin must never trust the test dialog.');

const root = fileURLToPath(new URL('../../', import.meta.url));
const addonOrigin = 'https://addon.example.test';
const dialog = readFileSync(resolve(import.meta.dirname, '../../integrations/google-sheets/Dialog.html'), 'utf8');
/** The notice of story E3-24 (`formatSwitchNotice`, packages/studio-editor/src/persistence/database.ts). */
const NOTICE =
  'Studio now uses a new file format. Designs kept in this browser were removed, because they used the old format. ' +
  'Open your saved files to keep working. Your assets and settings are still here.';
const CLEARED = ['documents', 'autosaves', 'templates', 'recent', 'blobs'];

type Stored = Record<string, unknown> & { id?: string };
type Entries = Record<string, [IDBValidKey, unknown][]>;

/** A file of the v5 corpus of mb-studio-sdk at the pin: what the v5 build stored, and the model before E3-07. */
function corpus(name: string): Stored {
  const sdk = process.env.MB_STUDIO_SDK_DIR ?? resolve(root, '../mb-studio-sdk');
  const ref = readFileSync(resolve(root, '.github/studio-sdk-ref'), 'utf8').trim();
  const text = execFileSync('git', ['-C', sdk, 'show', `${ref}:tools/convert-v5/fixtures/v5/${name}`], {
    encoding: 'utf8',
  });
  return JSON.parse(text) as Stored;
}

/**
 * Today's content of every store: a library label and a Sheets template stored as v5 files (story E3-07), a label
 * stored before E3-07 (the model), an autosave, the template's rows, assets, the recent list, preferences with the
 * asset favourites and recents, a print job whose snapshot holds a v5 document, and a blob.
 */
function seeds(): { entries: Entries; templateId: string } {
  const text = corpus('text.mbs.json');
  const template = corpus('template.mbs.json');
  const model = corpus('images.editor.json');
  const state = (file: Stored) => (file.extensions as Record<string, { id: string }>)['makersbrain.editor:state'].id;
  const [textId, templateId] = [state(text), state(template)];
  const savedAt = '2026-12-20T10:00:00.000Z';
  return {
    templateId,
    entries: {
      documents: [
        [textId, text],
        [templateId, template],
        [model.id!, model],
      ],
      autosaves: [[textId, { document: text, savedAt }]],
      templates: [
        [templateId, { fields: ['name', 'price'], records: [{ name: 'Ada', price: '3.00' }], currentRecord: 0 }],
      ],
      assets: [
        ['h-asset', { sha256: 'h-asset', name: 'Mark.png', mediaType: 'image/png', byteLength: 3, dataBase64: 'AAAA' }],
        [
          'catalogue:mine',
          { id: 'mine', visibility: 'private', sha256: 'h-mine', mediaType: 'image/png', name: 'Mine' },
        ],
      ],
      recent: [
        [`document:${textId}`, { id: textId, kind: 'document', openedAt: savedAt }],
        [`document:${templateId}`, { id: templateId, kind: 'document', openedAt: savedAt }],
      ],
      preferences: [
        ['asset-favorites', ['browser:bundled/x']],
        ['asset-recents', ['browser:bundled/y']],
        ['editor', { gridSize: 2.5, showGrid: false, showRulers: true, snapping: false, theme: 'dark' }],
      ],
      jobs: [
        [
          'job-1',
          {
            id: 'job-1',
            documentId: textId,
            createdAt: savedAt,
            state: 'completed',
            route: 'usb',
            resumable: false,
            details: { snapshot: { kind: 'direct-print', request: { document: text } } },
          },
        ],
      ],
    },
  };
}

/** The profile's localStorage: the Sheets dialog's last library template, the editor as the view, and one other key. */
const keys = (templateId: string) => ({
  'makersbrain.sheets.layout': templateId,
  'mb-studio:view': 'editor',
  'makersbrain.test.other': 'kept',
});

/**
 * Makes `page` a tab of the app's origin that runs no app, and stores `entries` there in version 2 of the database,
 * with a blob, and `storage` in localStorage, as the last v5 build left the profile.
 */
async function seedVersionTwo(page: Page, entries: Entries, storage: Record<string, string>) {
  await page.route('**/e3-24-blank', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Blank</title>' }),
  );
  await page.goto('/e3-24-blank');
  await page.evaluate(
    async ({ entries, storage }) => {
      for (const [key, value] of Object.entries(storage)) localStorage.setItem(key, value);
      const db = await new Promise<IDBDatabase>((done, fail) => {
        const request = indexedDB.open('makersbrain-studio', 2);
        request.onupgradeneeded = () => {
          for (const name of [...Object.keys(entries), 'blobs']) request.result.createObjectStore(name);
        };
        request.onsuccess = () => done(request.result);
        request.onerror = () => fail(request.error);
      });
      const transaction = db.transaction([...Object.keys(entries), 'blobs'], 'readwrite');
      for (const [store, list] of Object.entries(entries))
        for (const [key, value] of list) transaction.objectStore(store).put(value, key);
      transaction.objectStore('blobs').put(new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }), 'h-blob');
      await new Promise((done, fail) => {
        transaction.oncomplete = done;
        transaction.onerror = () => fail(transaction.error);
      });
      db.close();
    },
    { entries, storage },
  );
}

/** Every entry of every store, `[key, value]` in key order, a Blob by its type and size, and the version. */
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
        return [key, value instanceof Blob ? { blob: value.type, size: value.size } : value];
      });
    }
    const version = db.version;
    db.close();
    return { version, stores };
  });
}

/** The editor or Home, whichever the app opened. */
const started = (page: Page) =>
  page.getByLabel('Document title', { exact: true }).or(page.locator('.here[aria-current="page"]')).first();

/** The localStorage of `page`'s origin. */
const storageOf = (page: Page) =>
  page.evaluate(() => Object.fromEntries(Object.keys(localStorage).map((key) => [key, localStorage.getItem(key)])));

/** Checks the clear in `page`: the v5 content gone, everything else as `entries` and `storage` left it. */
async function expectCleared(page: Page, entries: Entries, storage: Record<string, string>) {
  const { version, stores } = await dump(page);
  expect(version).toBe(3);
  for (const store of CLEARED) expect(stores[store], store).toEqual([]);
  for (const store of ['assets', 'jobs'])
    expect(JSON.stringify(stores[store]), store).toBe(
      JSON.stringify([...entries[store]].sort(([a], [b]) => String(a).localeCompare(String(b)))),
    );
  // The preferences, with the marker of the clear, which says the notice is still to show.
  const marker = stores.preferences.find(([key]) => key === 'format-switch');
  expect(marker?.[1]).toEqual({ clearedAt: expect.any(String), noticeShown: false });
  expect(stores.preferences.filter(([key]) => key !== 'format-switch')).toEqual(
    [...entries.preferences].sort(([a], [b]) => String(a).localeCompare(String(b))),
  );
  // The view the app is in (`mb-studio:view`) is its own to change.
  expect(storage['makersbrain.sheets.layout']).toBeDefined();
  expect(await storageOf(page)).toMatchObject({ 'makersbrain.test.other': storage['makersbrain.test.other'] });
  expect(await storageOf(page)).not.toHaveProperty('makersbrain.sheets.layout');
}

test('the v6 build clears the v5 designs once, keeps assets, settings and jobs, and says so once in Home', async ({
  page,
}) => {
  test.slow();
  const { entries, templateId } = seeds();
  const storage = keys(templateId);
  await seedVersionTwo(page, entries, storage);
  expect((await dump(page)).version).toBe(2);

  // The editor starts first: it opens Home, which says what happened.
  await page.goto('/');
  const notice = page.getByRole('status').filter({ hasText: NOTICE });
  await expect(notice).toHaveText(new RegExp(NOTICE.replaceAll('.', '\\.')), { timeout: 60000 });
  await expect(notice.getByRole('button', { name: 'OK' })).toBeVisible();
  // Home lists no design kept here.
  await expect(page.getByRole('button', { name: /^Text/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Template/ })).toHaveCount(0);
  await expectCleared(page, entries, storage);

  // OK: the notice goes, and never shows again in this profile.
  await notice.getByRole('button', { name: 'OK' }).click();
  await expect(page.getByText(NOTICE)).toHaveCount(0);
  await expect
    .poll(async () => (await dump(page)).stores.preferences.find(([key]) => key === 'format-switch')?.[1])
    .toEqual({ clearedAt: expect.any(String), noticeShown: true });
  for (const view of ['home', 'editor']) {
    await page.evaluate((view) => localStorage.setItem('mb-studio:view', view), view);
    await page.reload();
    await expect(started(page)).toBeVisible({ timeout: 60000 });
    // Time for the app's start to read the marker, as it does before it shows a notice.
    await page.waitForTimeout(2000);
    await expect(page.getByText(NOTICE)).toHaveCount(0);
  }
  // The clear ran once: nothing more was removed.
  expect((await dump(page)).stores.assets).toHaveLength(entries.assets.length);
});

test('a profile that starts in a Sheets dialog is cleared there, and the editor says so at its next start', async ({
  page,
  context,
  baseURL,
}) => {
  test.slow();
  const { entries, templateId } = seeds();
  const storage = keys(templateId);
  await seedVersionTwo(page, entries, storage);

  // The Sheets dialog of a mapping saved against the library template: its review is the first page of the v6 build.
  const transfer = JSON.stringify({
    origin: baseURL,
    language: 'en',
    snapshot: {
      version: 2,
      type: 'labels.print',
      scope: 'selection',
      tab: 'Staff',
      template: { source: 'library', id: templateId, title: 'Template', fields: ['name', 'price'] },
      rows: [{ row: 2, values: ['Ada', '3.00'], labelQuantity: 1 }],
    },
  })
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;');
  await page.route(addonOrigin + '/', (route) =>
    route.fulfill({ contentType: 'text/html', body: dialog.replace('<?= transfer ?>', () => transfer) }),
  );
  await page.route('https://sheet.example.test/', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<iframe sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox" src="${addonOrigin}/"></iframe>`,
    }),
  );
  await page.goto('https://sheet.example.test/');
  const popup = context.waitForEvent('page');
  await page.frameLocator('iframe').getByRole('button', { name: 'Prepare labels' }).click();
  const review = await popup;
  // The template it names was cleared: the review says so, as for any template this browser no longer has.
  await expect(review.getByText('Template unavailable in this browser. Choose it again in Sheets.')).toBeVisible({
    timeout: 60000,
  });
  await expectCleared(review, entries, storage);
  // The dialog shows no notice: Home does.
  await expect(review.getByText(NOTICE)).toHaveCount(0);
  await review.close();

  // The next start of the editor.
  const editor = await context.newPage();
  await editor.goto('/');
  const notice = editor.getByRole('status').filter({ hasText: NOTICE });
  await expect(notice).toBeVisible({ timeout: 60000 });
  await notice.getByRole('button', { name: 'OK' }).click();
  await expect(editor.getByText(NOTICE)).toHaveCount(0);
});

test('a new browser profile shows no notice', async ({ page }) => {
  for (const view of ['editor', 'home']) {
    await page.goto('/');
    await page.evaluate((view) => localStorage.setItem('mb-studio:view', view), view);
    await page.reload();
    await expect(started(page)).toBeVisible({ timeout: 60000 });
    // Time for the app's start to read the marker, as it does before it shows a notice.
    await page.waitForTimeout(2000);
    await expect(page.getByText(NOTICE)).toHaveCount(0);
  }
  const { version, stores } = await dump(page);
  expect(version).toBe(3);
  expect(stores.preferences.find(([key]) => key === 'format-switch')).toBeUndefined();
});
