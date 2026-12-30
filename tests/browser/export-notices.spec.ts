// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

/**
 * Story E4-24, task 4: an export's notices, each shown once and on one line, under the editor beside the footer's
 * status. The engine gives none until E4-28 writes the PDF from the page scenes, so the export here is the app's own
 * with two notices added to it, one of them twice.
 */

const OUTLINED = 'Text in Display Serif was turned into shapes, because the font does not allow embedding.';
const UNEMBEDDABLE = 'Text in Label Script was turned into shapes, because the font could not be embedded.';

/**
 * Adds the notices to the PDF export of the SDK the app holds, which `loadPrinterSdk` gives each caller of the app's
 * own instance of the module: the one the app loaded, whose URL the dev server may give a query, where another URL
 * would load a second instance with an SDK of its own. `window.__exportFails` makes the export fail instead.
 */
async function exportWithNotices(page: Page) {
  await expect(page.locator('footer')).toContainText('sdk-', { timeout: 20000 });
  await page.evaluate(async () => {
    const url = performance
      .getEntriesByType('resource')
      .map((entry) => entry.name)
      .find((name) => new URL(name).pathname === '/src/app/printer-sdk.ts')!;
    const { loadPrinterSdk } = (await import(url)) as typeof import('../../apps/pwa/src/app/printer-sdk.js');
    const sdk = await loadPrinterSdk();
    const exportPdf = sdk.exportPdf;
    const outlined = {
      version: 1 as const,
      code: 'export.font_outlined',
      message: 'Text in {font} was turned into shapes, because the font does not allow embedding.',
      details: { font: 'Display Serif' },
    };
    const unembeddable = {
      version: 1 as const,
      code: 'export.font_unembeddable',
      message: 'Text in {font} was turned into shapes, because the font could not be embedded.',
      details: { font: 'Label Script' },
    };
    const control = window as unknown as { __exportFails: boolean };
    control.__exportFails = false;
    sdk.exportPdf = async (...args: Parameters<typeof exportPdf>) => {
      if (control.__exportFails) throw new Error('The export stopped.');
      return { bytes: (await exportPdf(...args)).bytes, notices: [outlined, unembeddable, outlined] };
    };
  });
}

const exportFails = (page: Page, fails: boolean) =>
  page.evaluate((value) => ((window as unknown as { __exportFails: boolean }).__exportFails = value), fails);

async function fileMenu(page: Page, name: string) {
  await page.getByText('File', { exact: true }).click();
  await page.getByLabel('Editor menus').getByRole('button', { name, exact: true }).click();
}

async function exportFrom(page: Page, name: 'Export PDF' | 'Export PNG' | 'Export flat JSON') {
  const download = page.waitForEvent('download');
  await fileMenu(page, name);
  return download;
}

test('shows each notice of an export once, one line each, until the status changes', async ({ page }) => {
  await page.goto('/');
  await exportWithNotices(page);
  const notices = page.locator('.export-notices');
  await expect(notices).toHaveAttribute('role', 'status');
  await expect(notices.getByRole('listitem')).toHaveCount(0);

  const pdf = await exportFrom(page, 'Export PDF');
  expect(pdf.suggestedFilename()).toBe('label.pdf');
  await expect(page.locator('footer')).toContainText('Exported PDF.');
  // One item for each notice, in the order they came, the repeated one once.
  await expect(notices.getByRole('listitem')).toHaveText([OUTLINED, UNEMBEDDABLE]);

  // A status that is not an export's: the notices go with the status they came with.
  await fileMenu(page, 'Proof');
  await expect(page.locator('footer')).toContainText('Proof: ');
  await expect(notices.getByRole('listitem')).toHaveCount(0);

  // A PNG draws its text as pixels: its export has no notices.
  await exportFrom(page, 'Export PDF');
  await expect(notices.getByRole('listitem')).toHaveText([OUTLINED, UNEMBEDDABLE]);
  await exportFrom(page, 'Export PNG');
  await expect(page.locator('footer')).toContainText('Exported PNG.');
  await expect(notices.getByRole('listitem')).toHaveCount(0);
});

test("shows a panel's notices until the status changes, and never again when the status comes back", async ({
  page,
}) => {
  test.slow();
  await page.goto('/');
  await exportWithNotices(page);
  const notices = page.locator('.export-notices').getByRole('listitem');
  const footer = page.locator('footer');
  // A design with records, opened as a flat file: the batch panel keeps its own status, so its notices take the
  // status line's, the open's.
  const text = await readFile(
    new URL('../../../mb-studio-sdk/fixtures/v6/valid/price-tags-batch.json', import.meta.url),
  );
  const title = (JSON.parse(text.toString('utf8')) as { title: string }).title;
  const open = () =>
    page
      .locator('input[type=file][accept*=".mbs.json"]')
      .setInputFiles({ name: 'price-tags.mbs.json', mimeType: '', buffer: text });
  await open();
  await expect(footer).toContainText(`Opened ${title}`);
  const opened = (await footer.textContent())!;
  const menus = page.getByLabel('Editor menus');
  await menus.getByText('Print', { exact: true }).click();
  await menus.getByRole('button', { name: 'Batch printing…' }).click();
  const batch = page.getByRole('tabpanel', { name: 'Print labels' });
  const button = batch.getByRole('button', { name: 'Export batch PDF' });
  const exportBatch = async () => {
    await expect(button).toBeEnabled({ timeout: 20000 });
    const download = page.waitForEvent('download');
    await button.click();
    return download;
  };
  await exportBatch();
  await expect(batch.getByText(/^Exported \d+ labels?\.$/)).toBeVisible();
  await expect(notices).toHaveText([OUTLINED, UNEMBEDDABLE]);
  await expect(footer).toHaveText(opened);

  // A failed export shows none: the last export's notices went as it started.
  await exportFails(page, true);
  await expect(button).toBeEnabled();
  await button.click();
  await expect(batch.getByText('The export stopped.')).toBeVisible();
  await expect(notices).toHaveCount(0);
  await exportFails(page, false);
  await exportBatch();
  await expect(notices).toHaveText([OUTLINED, UNEMBEDDABLE]);

  // Another status, then the open's again, which is not an export: the notices stay gone.
  await page.getByRole('group', { name: 'Workspace' }).getByRole('button', { name: 'Design' }).first().click();
  await fileMenu(page, 'Proof');
  await expect(footer).toContainText('Proof: ');
  await expect(notices).toHaveCount(0);
  await open();
  await expect(footer).toHaveText(opened);
  await expect(notices).toHaveCount(0);
});
