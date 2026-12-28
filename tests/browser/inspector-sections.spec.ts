// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { drawShape } from './draw-shape.js';
import { openPanel } from './panels.js';

/**
 * The inspector's sections are long Svelte templates whose tags close on the next line (`</label` then
 * `>`). An `{#if}` block inserted between the two leaves the `>` behind as a text node the user sees.
 */
async function strayText(page: Page) {
  return page.getByRole('complementary', { name: 'Inspector' }).evaluate((root) => {
    const stray: string[] = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent?.trim() ?? '';
      if (/^[<>/{}]+$/.test(text)) stray.push(`${JSON.stringify(text)} in ${node.parentElement?.className ?? ''}`);
    }
    return stray;
  });
}

test('the text section shows no stray template text', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Text', exact: true }).first().click();
  await expect(page.getByRole('textbox', { name: 'Text', exact: true })).toBeVisible();
  expect(await strayText(page), 'text section').toEqual([]);
});

// One shape per page: drawShape offsets each new shape by the number of elements already on the label,
// so a fourth element would start outside a 50 mm label on a small viewport.
for (const shape of ['Rectangle', 'Ellipse', 'Star'] as const) {
  test(`the shape section of a ${shape.toLowerCase()} shows no stray template text`, async ({ page }) => {
    await page.goto('/');
    await drawShape(page, shape);
    await expect(page.getByLabel('Stroke color')).toBeVisible();
    expect(await strayText(page), `${shape} section`).toEqual([]);
  });
}

/**
 * A v5 file as the build before story E3-11 saved it: rectangles A (`#cccccc`, 0.3 mm) and B (`silver`, 0.5 mm) are
 * filled with an outline width but no outline colour, so v5 printed no outline on them.
 */
const olderPaints = new URL('../../packages/studio-editor/tests/fixtures/older-paints.mbs.json', import.meta.url);

async function openOlderPaints(page: Page) {
  const fixture = await readFile(olderPaints);
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  await page
    .locator('input[type=file][accept*=".mbs.json"]')
    .setInputFiles({ name: 'older-paints.mbs.json', mimeType: 'application/json', buffer: fixture });
  await expect(page.locator('footer')).toContainText('Opened');
}
async function selectLayer(page: Page, name: string) {
  await openPanel(page, 'Layers');
  await page.getByRole('tabpanel', { name: 'Layers' }).getByRole('button', { name, exact: true }).click();
  await openPanel(page, 'Properties');
}

test('an older file’s filled shape without an outline still prints once unticked, and gets its fill back', async ({
  page,
}) => {
  await openOlderPaints(page);
  await selectLayer(page, 'A');
  const filled = page.getByRole('checkbox', { name: 'Filled' });
  await expect(filled).toBeChecked();
  // The outline the file held never printed, so the shape has none.
  await expect(page.getByLabel('Stroke (mm)')).toHaveValue('0');
  await filled.uncheck();
  // The preview prints the label, the unfilled shape without an outline as nothing, where the module refused it.
  await page.getByRole('group', { name: 'Rendering mode' }).getByRole('button', { name: 'Thermal preview' }).click();
  const raster = page.locator('canvas[aria-label="Exact thermal SDK preview"]');
  const inked = () =>
    raster.evaluate((node) => {
      const canvas = node as HTMLCanvasElement;
      const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
      for (let index = 0; index < data.length; index += 4) if (data[index + 3] > 0 && data[index] < 128) return true;
      return false;
    });
  await expect.poll(inked, { timeout: 20000 }).toBe(true);
  await expect(page.locator('.error[title]')).toHaveCount(0);
  // Ticked again, it is filled with its own colour, not the tool's.
  await filled.check();
  await expect(page.getByLabel('Fill color')).toHaveValue('#cccccc');
});

test('an older file’s filled shape gets an outline as wide as its file held when a stroke colour is chosen', async ({
  page,
}) => {
  await openOlderPaints(page);
  await selectLayer(page, 'B');
  await expect(page.getByLabel('Stroke (mm)')).toHaveValue('0');
  await page.getByLabel('Stroke color').fill('#ff0000');
  await expect(page.getByLabel('Stroke (mm)')).toHaveValue('0.5');
});
