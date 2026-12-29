// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, type Page } from '@playwright/test';
import { committedSdkFile, packedRaster, type RecordedRaster } from '../../tools/v6-corpus/corpus.js';
import { test } from './engine-fixture.js';

/**
 * Story E3-21: the editor previews through the v6 engine (`renderPage`). The thermal preview of three files of the v5
 * corpus, in the v6 form the converter gives them (mb-studio-sdk tools/convert-v5/fixtures/expected/<name>.mbs.json,
 * at the pinned commit), which the editor opens since story E3-23, shows the raster of its thermal record
 * (tools/convert-v5/fixtures/expected/<name>.thermal.json): its `v6` raster where it has one, as `check:v6-corpus`
 * reads it. `elements` has one: since the outputs send v6, its diagonal line runs along the same diagonal, drawn turned
 * with its outline's own width, so with fewer dots (story E3-52, decision 17 of the E3 stories). A design the engine
 * cannot draw yet says so (`render.unsupported`, task 7): a short badge in the label, and the full message beside it.
 */

/** The canvas shows the raster at its own size when the label is shown at 100% on a screen of this pixel ratio. */
test.use({ deviceScaleFactor: 4 });

const PREVIEW = 'canvas[aria-label="Exact thermal SDK preview"]';

async function showThermalPreview(page: Page) {
  await page.getByTitle('Zoom presets').click();
  await page.getByRole('button', { name: /^100%/ }).click();
  await page
    .getByRole('group', { name: 'Rendering mode' })
    .getByRole('button', { name: 'Thermal preview' })
    .click({ timeout: 30000 });
  await expect(page.locator(PREVIEW)).toBeAttached({ timeout: 30000 });
}

for (const name of ['groups', 'text', 'elements']) {
  test(`the thermal preview of the corpus file ${name} shows the raster of its record`, async ({ page }) => {
    const file = committedSdkFile(`tools/convert-v5/fixtures/expected/${name}.mbs.json`);
    const record = JSON.parse(committedSdkFile(`tools/convert-v5/fixtures/expected/${name}.thermal.json`)) as {
      editor: RecordedRaster;
      v6?: RecordedRaster;
    };
    const expected = record.v6 ?? record.editor;
    await page.goto('/');
    await page.getByText('File', { exact: true }).click();
    await page
      .locator('input[type=file][accept*=".mbs.json"]')
      .setInputFiles({ name: `${name}.mbs.json`, mimeType: 'application/json', buffer: Buffer.from(file) });
    await expect(page.locator('footer')).toContainText('Opened');
    await showThermalPreview(page);
    const preview = page.locator(PREVIEW);
    await expect
      .poll(() => preview.evaluate((node) => (node as HTMLCanvasElement).width), { timeout: 30000 })
      .toBe(expected.width);
    const shown = await preview.evaluate((node) => {
      const canvas = node as HTMLCanvasElement;
      const data = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
      let binary = '';
      for (let at = 0; at < data.length; at += 0x8000)
        binary += String.fromCharCode(...data.subarray(at, Math.min(at + 0x8000, data.length)));
      return { width: canvas.width, height: canvas.height, pixels: btoa(binary) };
    });
    const raster = packedRaster(shown.width, shown.height, new Uint8Array(Buffer.from(shown.pixels, 'base64')));
    expect(raster).toEqual({
      width: expected.width,
      height: expected.height,
      black: expected.black,
      sha256: expected.sha256,
    });
  });
}

test('the thermal preview of justified text says the design cannot be previewed yet', async ({ page }) => {
  await page.goto('/?test-host=preview');
  await showThermalPreview(page);
  const message = 'This design is valid, but part of it cannot be previewed or printed until a later update draws it.';
  // The label holds a short badge, with the message as its title, which stays inside the label.
  const badge = page.locator('.media .error');
  await expect(badge).toHaveText('Preview not available yet', { timeout: 30000 });
  await expect(badge).toHaveAttribute('title', message);
  const [inner, outer] = await Promise.all([badge.boundingBox(), page.locator('.media').boundingBox()]);
  expect(inner!.x).toBeGreaterThanOrEqual(outer!.x);
  expect(inner!.y).toBeGreaterThanOrEqual(outer!.y);
  expect(inner!.x + inner!.width).toBeLessThanOrEqual(outer!.x + outer!.width);
  expect(inner!.y + inner!.height).toBeLessThanOrEqual(outer!.y + outer!.height);
  // The full message is shown beside the label, outside the chrome the thermal preview hides.
  await expect(page.getByRole('status').filter({ hasText: message })).toBeVisible();
  await expect(page.getByText('The label document is invalid.')).toHaveCount(0);
  await expect(page.getByText('SDK preview unavailable')).toHaveCount(0);
});
