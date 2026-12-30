// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, test, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { openPanel } from './panels.js';

const root = fileURLToPath(new URL('../../', import.meta.url));

test('document fallback preserves serialized UTF-8 bytes and filename', async ({ page }) => {
  await page.goto('/');
  const download = page.waitForEvent('download');
  const expected = await page.evaluate(async (root) => {
    const { defaultDocument } = await import(`${root}packages/studio-editor/src/model/model.ts`);
    const { saveDocument, serializeDocument } = await import(`${root}packages/studio-editor/src/formats/files.ts`);
    const document = defaultDocument();
    document.title = 'Étiquettes';
    Object.defineProperty(window, 'showSaveFilePicker', { configurable: true, value: undefined });
    // A flat file, which needs no engine to write (story E3-23).
    await saveDocument(document, { kind: 'flat' });
    return serializeDocument(document);
  }, `/@fs${root}`);
  const result = await download;
  expect(result.suggestedFilename()).toBe('Étiquettes.mbs.json');
  expect(Buffer.concat(await (await result.createReadStream()).toArray()).toString()).toBe(expected);
});

test('private collection download preserves JSON formatting and non-ASCII names', async ({ page }) => {
  await page.goto('/');
  await openPanel(page, 'Assets');
  const panel = page.locator('#sidebar-panel-assets');
  await panel.getByText('Import files', { exact: true }).click();
  const asset = {
    id: 'private-test',
    name: 'Étoile',
    kind: 'icon',
    category: 'test',
    tags: [],
    source: 'local',
    author: 'test',
    license: 'private',
    licenseUrl: '',
    sha256: 'test',
    mediaType: 'image/svg+xml',
    dataBase64: '',
  };
  await panel.locator('input[accept=".mb-assets,application/json"]').setInputFiles({
    name: 'test.mb-assets',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify([asset])),
  });
  const button = panel.getByRole('button', { name: 'Export private collection' });
  await expect(button).toBeEnabled();
  const download = page.waitForEvent('download');
  await button.click();
  const result = await download;
  expect(result.suggestedFilename()).toBe('private-assets.mb-assets');
  expect(Buffer.concat(await (await result.createReadStream()).toArray()).toString()).toBe(
    JSON.stringify(
      { version: 1, assets: [{ ...asset, visibility: 'private', redistributionStatus: 'private-only' }] },
      null,
      2,
    ),
  );
});

/** The notice each stubbed export gives beside its bytes (story E4-24). */
const NOTICE = {
  version: 1,
  code: 'export.font_outlined',
  message: 'Text in {font} was turned into shapes, because the font does not allow embedding.',
  details: { font: 'Display Serif' },
};

/** The codes of each list of notices a mounted panel handed to `onExportNotices`, in order. */
const reportedNotices = (page: Page) =>
  page.evaluate(() => (window as unknown as { __exportNotices: string[][] }).__exportNotices);
const exportFails = (page: Page, fails: boolean) =>
  page.evaluate((value) => ((window as unknown as { __exportFails: boolean }).__exportFails = value), fails);

/**
 * Mounts the batch or the sheet panel of the editor's source over a default label, its exports through the app's own
 * SDK with `NOTICE` added, or failing while `window.__exportFails` is set, and its notices recorded.
 */
async function mountOverAppSdk(page: Page, kind: 'batch' | 'sheet') {
  await page.goto('/');
  await expect(page.locator('footer')).toContainText('sdk-', { timeout: 20000 });
  await page.evaluate(
    async ({ base, kind, notice }) => {
      const control = window as unknown as { __exportNotices: string[][]; __exportFails: boolean };
      control.__exportNotices = [];
      control.__exportFails = false;
      const url = performance
        .getEntriesByType('resource')
        .map((entry) => entry.name)
        .find((name) => new URL(name).pathname === '/src/app/printer-sdk.ts')!;
      const { loadPrinterSdk } = (await import(url)) as typeof import('../../apps/pwa/src/app/printer-sdk.js');
      const sdk = await loadPrinterSdk();
      const { mount } = await import('/node_modules/.vite/deps/svelte.js');
      const { defaultDocument } = await import(`${base}packages/studio-editor/src/model/model.ts`);
      const target = document.createElement('div');
      target.id = `${kind}-test`;
      document.body.prepend(target);
      const onExportNotices = (notices: { code: string }[]) =>
        control.__exportNotices.push(notices.map(({ code }) => code));
      const failing = () => {
        if (control.__exportFails) throw new Error('The export stopped.');
      };
      if (kind === 'batch') {
        const { default: Panel } = await import(`${base}packages/studio-editor/src/ui/components/BatchPanel.svelte`);
        const exportPdf = sdk.exportPdf;
        const wrapped = {
          ...sdk,
          exportPdf: async (...args: Parameters<typeof exportPdf>) => {
            failing();
            return { bytes: (await exportPdf(...args)).bytes, notices: [notice] };
          },
        };
        // A batch needs records: one, printed once.
        const document = {
          ...defaultDocument(),
          data: { fields: [{ key: 'name' }], records: [{ name: 'Ada' }], previewRecord: 0 },
        };
        mount(Panel, { target, props: { document, sdk: wrapped, materializer: sdk, onExportNotices } });
      } else {
        const { default: Panel } = await import(`${base}packages/studio-editor/src/ui/components/SheetPanel.svelte`);
        const exportSheetPdf = sdk.exportSheetPdf;
        const exporter = {
          ...sdk,
          exportSheetPdf: async (...args: Parameters<typeof exportSheetPdf>) => {
            failing();
            return { bytes: (await exportSheetPdf(...args)).bytes, notices: [notice] };
          },
        };
        mount(Panel, {
          target,
          props: { document: defaultDocument(), exporter, materializer: sdk, measurer: sdk, onExportNotices },
        });
      }
    },
    { base: `/@fs${root}`, kind, notice: NOTICE },
  );
  return page.locator(`#${kind}-test`);
}

test('La Poste download preserves the SDK PDF bytes and filename, and passes on its notices', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(
    async ({ root, notice }) => {
      // The notices the export gives beside the bytes (story E4-24), which the panel hands to the app.
      const control = window as unknown as { __exportNotices: string[][]; __exportFails: boolean };
      control.__exportNotices = [];
      control.__exportFails = false;
      const { mount } = await import('/node_modules/.vite/deps/svelte.js');
      const { default: Panel } = await import(`${root}packages/studio-editor/src/ui/components/LaPostePanel.svelte`);
      const target = document.createElement('div');
      target.id = 'postage-test';
      document.body.prepend(target);
      mount(Panel, {
        target,
        props: {
          sdk: {
            inspectLaPoste: async () => [
              {
                id: '1',
                sourcePage: 1,
                slot: 1,
                occupied: true,
                widthMm: 63.5,
                heightMm: 33.9,
                preview: { width: 1, height: 1, rgba: new Uint8Array([0, 0, 0, 255]) },
              },
            ],
            laPosteSlotDocument: async () => ({}),
            exportPdf: async () => {
              if (control.__exportFails) throw new Error('The export stopped.');
              return { bytes: new Uint8Array([37, 80, 68, 70, 45, 255, 0, 10]), notices: [notice] };
            },
          },
          onExportNotices: (notices: { code: string }[]) =>
            control.__exportNotices.push(notices.map(({ code }) => code)),
        },
      });
    },
    { root: `/@fs${root}`, notice: NOTICE },
  );
  const panel = page.locator('#postage-test');
  await panel
    .locator('input[type=file]')
    .setInputFiles({ name: 'source.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-') });
  const download = page.waitForEvent('download');
  await panel.getByRole('button', { name: 'Export selected PDF' }).click();
  const result = await download;
  expect(result.suggestedFilename()).toBe('la-poste-labels.pdf');
  expect(Buffer.concat(await (await result.createReadStream()).toArray())).toEqual(
    Buffer.from([37, 80, 68, 70, 45, 255, 0, 10]),
  );
  // None as the export starts, then the export's.
  expect(await reportedNotices(page)).toEqual([[], ['export.font_outlined']]);
  // A failed export leaves none.
  await exportFails(page, true);
  await panel.getByRole('button', { name: 'Export selected PDF' }).click();
  await expect.poll(() => reportedNotices(page)).toEqual([[], ['export.font_outlined'], []]);
});

test('the batch panel passes on its PDF’s notices, and none for a failed export', async ({ page }) => {
  const panel = await mountOverAppSdk(page, 'batch');
  const download = page.waitForEvent('download');
  await panel.getByRole('button', { name: 'Export batch PDF' }).click();
  expect((await download).suggestedFilename()).toBe('label-batch.pdf');
  await expect.poll(() => reportedNotices(page)).toEqual([[], ['export.font_outlined']]);
  await exportFails(page, true);
  await panel.getByRole('button', { name: 'Export batch PDF' }).click();
  await expect(panel.getByText('The export stopped.')).toBeVisible();
  expect(await reportedNotices(page)).toEqual([[], ['export.font_outlined'], []]);
});

test('the sheet panel passes on its PDF’s notices, and none for a failed export', async ({ page }) => {
  const panel = await mountOverAppSdk(page, 'sheet');
  await panel.getByRole('combobox', { name: 'Label sheet' }).selectOption({ label: 'Custom grid…' });
  const button = panel.getByRole('button', { name: 'Export sheet PDF' });
  await expect(button).toBeEnabled({ timeout: 20000 });
  const download = page.waitForEvent('download');
  await button.click();
  expect((await download).suggestedFilename()).toBe('label-sheet.pdf');
  await expect.poll(() => reportedNotices(page)).toEqual([[], ['export.font_outlined']]);
  await exportFails(page, true);
  await button.click();
  await expect.poll(() => reportedNotices(page)).toEqual([[], ['export.font_outlined'], []]);
});
