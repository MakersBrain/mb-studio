// SPDX-License-Identifier: AGPL-3.0-or-later
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type BrowserContext, type Page } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';
import { test } from './engine-fixture.js';
import { openPanel } from './panels.js';

/**
 * Story E3-07: the browser stores documents as the value of their v5 file. Entries a build before E3-07 stored, the
 * in-memory model itself, still open, list and print, and are stored in the new form once read. The entries are the
 * corpus's `<name>.editor.json` files, committed in mb-studio-sdk: exactly what such a build stored for each file.
 */
test.skip(!!process.env.PLAYWRIGHT_BASE_URL, 'The hosted origin must never trust the test dialog.');

const root = fileURLToPath(new URL('../../', import.meta.url));
const addonOrigin = 'https://addon.example.test';
const dialog = readFileSync(resolve(import.meta.dirname, '../../integrations/google-sheets/Dialog.html'), 'utf8');

type Stored = Record<string, unknown> & { version?: number; id?: string; title?: string };

/**
 * The in-memory model a build before E3-07 stored for the corpus file `name`: its `.editor.json`, read as
 * `npm run check:v5-corpus` reads the corpus, from the sibling mb-studio-sdk at the commit `.github/studio-sdk-ref` pins.
 */
function storedBefore(name: string): Stored {
  const sdk = process.env.MB_STUDIO_SDK_DIR ?? resolve(root, '../mb-studio-sdk');
  const ref = readFileSync(resolve(root, '.github/studio-sdk-ref'), 'utf8').trim();
  const text = execFileSync('git', ['-C', sdk, 'show', `${ref}:tools/convert-v5/fixtures/v5/${name}.editor.json`], {
    encoding: 'utf8',
  });
  return JSON.parse(text) as Stored;
}
/** A library label (40 mm round, which the M110 prints), an autosave and a Sheets template, as stored before E3-07. */
const library = storedBefore('media-round');
const draft = storedBefore('text');
const template = storedBefore('template');

/** Stores the three entries as the editor stored them until E3-07: the model, and `{ document, savedAt }`. */
async function seedOldEntries(page: Page) {
  await page.evaluate(
    async ({ library, draft, template }) => {
      // The app has opened the database by now, at its current version (2 since E3-19, which adds `blobs`).
      const db = await new Promise<IDBDatabase>((done, fail) => {
        const request = indexedDB.open('makersbrain-studio');
        request.onupgradeneeded = () => {
          for (const name of ['documents', 'autosaves', 'templates', 'assets', 'recent', 'preferences', 'jobs'])
            if (!request.result.objectStoreNames.contains(name)) request.result.createObjectStore(name);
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
    },
    { library, draft, template },
  );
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
  await seedOldEntries(page);
  expect((await stored(page, 'documents', library.id!)).version).toBe(4);

  // The autosave is recovered, and the library lists both documents on Home.
  await page.evaluate(() => localStorage.setItem('mb-studio:view', 'home'));
  await page.reload();
  await expect(page.locator('footer')).toContainText('Recovered autosave');
  const recent = page.getByRole('region', { name: 'Recent' });
  await expect(recent.getByRole('button', { name: /^Round media/ })).toBeVisible();
  await expect(recent.getByRole('button', { name: /^Template/ })).toBeVisible();
  // Reading them stored them in the new form.
  await expect
    .poll(async () => isFile(await stored(page, 'autosaves', draft.id!).then((v) => v?.document as Stored), 'Text'))
    .toBe(true);
  await expect.poll(async () => isFile(await stored(page, 'documents', library.id!), 'Round media')).toBe(true);
  await expect.poll(async () => isFile(await stored(page, 'documents', template.id!), 'Template')).toBe(true);

  // The library label opens from Home and prints.
  await recent.getByRole('button', { name: /^Round media/ }).click();
  await expect(page.locator('footer')).toContainText('Opened Round media from this browser.');
  await expect(page.locator('.element.text .text-body')).toHaveText('Round');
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
      template: { source: 'library', id: template.id, title: 'Template', fields: ['name', 'price'] },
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
  const frame = page.frameLocator('iframe');
  const popup = context.waitForEvent('page');
  await frame.getByRole('button', { name: 'Prepare labels' }).click();
  const review = await popup;
  await expect(review.getByRole('heading', { name: '1 label' })).toBeVisible();
  await expect(review.getByRole('group', { name: 'Preview settings' }).getByRole('strong')).toHaveText('Template');
  await expect(review.getByLabel('Preview of row 2')).toBeVisible();
  // The corpus template is 60 mm across, wider than the M110 and M110S Review prints on, before E3-07 as after it:
  // Review says so and sends nothing, and the label prints as a PDF at its size. The library label printed above.
  await expect(review.getByText('60 × 22 mm does not fit the selected M110 / M120.', { exact: false })).toBeVisible();
  const download = review.waitForEvent('download');
  await review.getByRole('button', { name: 'Export PDF' }).click();
  const pdf = await PDFDocument.load(readFileSync(await (await download).path()));
  expect(pdf.getPageCount()).toBe(1);
  const { width, height } = pdf.getPage(0).getSize();
  expect([(width * 25.4) / 72, (height * 25.4) / 72].map(Math.round)).toEqual([60, 22]);
});
