// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type BrowserContext, type Page } from '@playwright/test';
import { test } from './engine-fixture.js';
import { openPanel } from './panels.js';

/**
 * Story E3-07: the browser stores documents as the value of their v5 file. Entries a build before E3-07 stored, the
 * in-memory model itself, still open, list and print, and are stored in the new form once read.
 */
test.skip(!!process.env.PLAYWRIGHT_BASE_URL, 'The entries are built with the editor modules Vite serves.');

const root = fileURLToPath(new URL('../../', import.meta.url));
const addonOrigin = 'https://addon.example.test';
const dialog = readFileSync(resolve(import.meta.dirname, '../../integrations/google-sheets/Dialog.html'), 'utf8');

interface Seeded {
  library: string;
  draft: string;
  template: string;
}
type Stored = Record<string, unknown> & { version?: number };

/**
 * Stores a library label, an autosave and a Sheets template as the editor stored them until E3-07:
 * `EditorDatabase.put` of the in-memory model, version 4, and `{ document, savedAt }` for the autosave.
 */
async function seedOldEntries(page: Page): Promise<Seeded> {
  return await page.evaluate(async (base) => {
    const { defaultDocument } = await import(`${base}packages/studio-editor/src/model/model.ts`);
    const label = (title: string, modifiedAt: string, id: string, text: string) => {
      const document = defaultDocument(modifiedAt);
      document.title = title;
      // 40 mm across, which every printer the test can pick prints.
      const area = { x: 0, y: 0, width: 40, height: 30 };
      document.media = { ...document.media, width: 40, height: 30, printableBounds: area, safeArea: area };
      document.elements = [
        {
          id,
          name: id,
          type: 'text',
          zIndex: 0,
          visible: true,
          locked: false,
          transform: { x: 2, y: 4, width: 36, height: 10, rotation: 0 },
          text,
          fontFamily: 'sans-serif',
          fontSize: 4,
          fontWeight: 700,
          horizontalAlign: 'left',
          verticalAlign: 'top',
          overflow: 'word-wrap',
          color: '#000000',
        },
      ];
      return document;
    };
    const library = label('Legacy library label', '2026-12-20T10:00:00.000Z', 'library-text', 'Shelf 12');
    const template = label('Legacy Sheets template', '2026-12-19T10:00:00.000Z', 'template-text', '{{name}}');
    const draft = label('Legacy draft', '2026-12-21T10:00:00.000Z', 'draft-text', 'Unsaved draft');
    const db = await new Promise<IDBDatabase>((done, fail) => {
      const request = indexedDB.open('makersbrain-studio', 1);
      request.onupgradeneeded = () => {
        for (const name of ['documents', 'autosaves', 'templates', 'assets', 'recent', 'preferences', 'jobs'])
          request.result.createObjectStore(name);
      };
      request.onsuccess = () => done(request.result);
      request.onerror = () => fail(request.error);
    });
    const transaction = db.transaction(['documents', 'autosaves'], 'readwrite');
    transaction.objectStore('documents').put(library, library.id);
    transaction.objectStore('documents').put(template, template.id);
    // Newer than the autosave the app may have made of its blank label since it loaded.
    const savedAt = new Date(Date.now() + 60_000).toISOString();
    transaction.objectStore('autosaves').put({ document: draft, savedAt }, draft.id);
    await new Promise((done, fail) => {
      transaction.oncomplete = done;
      transaction.onerror = () => fail(transaction.error);
    });
    db.close();
    return { library: library.id, draft: draft.id, template: template.id };
  }, `/@fs${root}`);
}

/** The value stored under `key` in `store`. */
async function stored(page: Page, store: 'documents' | 'autosaves', key: string): Promise<Stored> {
  return await page.evaluate(
    ({ store, key }) =>
      new Promise<Stored>((done, fail) => {
        const request = indexedDB.open('makersbrain-studio');
        request.onerror = () => fail(request.error);
        request.onsuccess = () => {
          const read = request.result.transaction(store).objectStore(store).get(key);
          read.onsuccess = () => {
            done(read.result as Stored);
            request.result.close();
          };
          read.onerror = () => fail(read.error);
        };
      }),
    { store, key },
  );
}
/** Whether `value` is a v5 file's value named `name`, as E3-07 stores a document. */
const isFile = (value: Stored | undefined, name: string) => value?.version === 5 && value.name === name;

/** A USB printer that takes every transfer, counting them (as tests/browser/google-sheets.spec.ts does). */
async function mockUsb(context: BrowserContext) {
  await context.addInitScript(() => {
    const state = { writes: 0 };
    Object.assign(window, { mockPrinter: state });
    Object.defineProperty(navigator, 'usb', {
      configurable: true,
      value: {
        requestDevice: async () => ({
          open: async () => {},
          configuration: {
            interfaces: [
              {
                interfaceNumber: 0,
                alternates: [{ endpoints: [{ direction: 'out', type: 'bulk', endpointNumber: 1, packetSize: 64 }] }],
              },
            ],
          },
          claimInterface: async () => {},
          releaseInterface: async () => {},
          close: async () => {},
          transferOut: async (_endpoint: number, data: Uint8Array) => {
            state.writes++;
            return { status: 'ok', bytesWritten: data.byteLength };
          },
        }),
      },
    });
  });
}

test('a library label, an autosave and a Sheets template stored before E3-07 open, list and print', async ({
  page,
  context,
  baseURL,
}) => {
  test.slow();
  await mockUsb(context);
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  const ids = await seedOldEntries(page);
  expect((await stored(page, 'documents', ids.library)).version).toBe(4);

  // The autosave is recovered, and the library lists both documents on Home.
  await page.evaluate(() => localStorage.setItem('mb-studio:view', 'home'));
  await page.reload();
  await expect(page.locator('footer')).toContainText('Recovered autosave');
  const recent = page.getByRole('region', { name: 'Recent' });
  await expect(recent.getByRole('button', { name: /Legacy library label/ })).toBeVisible();
  await expect(recent.getByRole('button', { name: /Legacy Sheets template/ })).toBeVisible();
  // Reading them stored them in the new form.
  await expect
    .poll(async () =>
      isFile(await stored(page, 'autosaves', ids.draft).then((v) => v?.document as Stored), 'Legacy draft'),
    )
    .toBe(true);
  await expect
    .poll(async () => isFile(await stored(page, 'documents', ids.library), 'Legacy library label'))
    .toBe(true);
  await expect
    .poll(async () => isFile(await stored(page, 'documents', ids.template), 'Legacy Sheets template'))
    .toBe(true);

  // The library label opens from Home and prints.
  await recent.getByRole('button', { name: /Legacy library label/ }).click();
  await expect(page.locator('footer')).toContainText('Opened Legacy library label from this browser.');
  await expect(page.locator('.element.text .text-body')).toHaveText('Shelf 12');
  await openPanel(page, 'Printer');
  await page.getByLabel('Printer model').selectOption('m110');
  await page.getByLabel('Connection').selectOption('usb');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  const writes = () => page.evaluate(() => (Reflect.get(window, 'mockPrinter') as { writes: number }).writes);
  const before = await writes();
  await page.getByRole('button', { name: 'Print label', exact: true }).click();
  await expect(page.locator('.printer-card .message')).toContainText(/Sent \d+ bytes/, { timeout: 15000 });
  expect(await writes()).toBeGreaterThan(before);

  // The Sheets template, chosen in Sheets before E3-07, still reviews and prints its rows.
  const transfer = JSON.stringify({
    origin: baseURL,
    language: 'en',
    snapshot: {
      version: 2,
      type: 'labels.print',
      scope: 'selection',
      tab: 'Staff',
      template: { source: 'library', id: ids.template, title: 'Legacy Sheets template', fields: ['name'] },
      rows: [{ row: 2, values: ['Ada'], labelQuantity: 1 }],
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
  const frame = page.frameLocator('iframe');
  const popup = context.waitForEvent('page');
  await frame.getByRole('button', { name: 'Prepare labels' }).click();
  const review = await popup;
  await expect(review.getByRole('heading', { name: '1 label' })).toBeVisible();
  await expect(review.getByText('Legacy Sheets template')).toBeVisible();
  await expect(review.getByLabel('Preview of row 2')).toBeVisible();
  await review.getByRole('combobox', { name: 'Connection' }).selectOption('usb');
  await review.getByRole('button', { name: 'Connect printer' }).click();
  await review.getByRole('button', { name: 'Print 1 label' }).click();
  await expect(review.getByText(/Sent 1 label/)).toBeVisible({ timeout: 15000 });
});
