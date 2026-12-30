// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, test, type Page } from '@playwright/test';

/**
 * Story E4-24, task 4: an export's notices, each shown once and on one line, under the editor beside the footer's
 * status. The engine gives none until E4-28 writes the PDF from the page scenes, so the export here is the app's own
 * with two notices added to it, one of them twice.
 */

const OUTLINED = 'Text in Display Serif was turned into shapes, because the font does not allow embedding.';
const UNEMBEDDABLE = 'Text in Label Script was turned into shapes, because the font could not be embedded.';

/**
 * Adds the notices to the PDF export of the SDK the app holds, which `loadPrinterSdk` gives each caller of the app's
 * own instance of the module: the dev server serves it as the `.ts` file the app's import resolves to, where a `.js`
 * URL would load a second instance with an SDK of its own.
 */
async function exportWithNotices(page: Page) {
  await page.evaluate(async () => {
    const { loadPrinterSdk } = (await import(
      '/src/app/printer-sdk.ts' as string
    )) as typeof import('../../apps/pwa/src/app/printer-sdk.js');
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
    sdk.exportPdf = async (...args: Parameters<typeof exportPdf>) => ({
      bytes: (await exportPdf(...args)).bytes,
      notices: [outlined, unembeddable, outlined],
    });
  });
}

async function exportFrom(page: Page, name: 'Export PDF' | 'Export PNG') {
  const download = page.waitForEvent('download');
  await page.getByText('File', { exact: true }).click();
  await page.getByLabel('Editor menus').getByRole('button', { name, exact: true }).click();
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

  // A PNG draws its text as pixels: its export has no notices, and the PDF's go with the status they came with.
  await exportFrom(page, 'Export PNG');
  await expect(page.locator('footer')).toContainText('Exported PNG.');
  await expect(notices.getByRole('listitem')).toHaveCount(0);
});
