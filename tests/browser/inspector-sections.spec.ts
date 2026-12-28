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

const bareShapes = new URL('../../packages/studio-editor/tests/fixtures/bare-shapes.mbs.json', import.meta.url);
async function openFile(page: Page, buffer: Buffer, name: string) {
  await page
    .locator('input[type=file][accept*=".mbs.json"]')
    .setInputFiles({ name, mimeType: 'application/json', buffer });
  await expect(page.locator('footer')).toContainText('Opened');
}
async function openOlderPaints(page: Page, fixture = olderPaints) {
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  await openFile(page, await readFile(fixture), 'older-paints.mbs.json');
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

test('a copy of an unticked shape gets its fill back, and another document opened does not', async ({ page }) => {
  await openOlderPaints(page);
  await selectLayer(page, 'A');
  const filled = page.getByRole('checkbox', { name: 'Filled' });
  await filled.uncheck();
  // Unticked, the field shows the colour ticking gives back.
  await expect(page.getByLabel('Fill color')).toHaveValue('#cccccc');
  await page.getByRole('button', { name: 'Duplicate', exact: true }).first().click();
  // The copy is selected: ticked, it is filled with the colour the original lost.
  await expect(filled).not.toBeChecked();
  await filled.check();
  await expect(page.getByLabel('Fill color')).toHaveValue('#cccccc');
  // The same file with A saved unfilled: the fill the first document's A lost stays with that document.
  const text = (await readFile(olderPaints, 'utf8'))
    .replace(
      '"strokeWidth": 300,\n      "fill": true,\n      "fillColor": "#cccccc"\n',
      '"strokeWidth": 300,\n      "fill": false\n',
    )
    .replace('"fillColor": "#cccccc"\n          }', '"fillColor": "#000000"\n          }');
  expect(text).toContain('"fill": false\n    },\n    {\n      "id": "filled-named"');
  await expect(page.locator('.elements button')).toHaveCount(8);
  await openFile(page, Buffer.from(text), 'older-paints.mbs.json');
  await expect(page.locator('.elements button')).toHaveCount(7);
  await selectLayer(page, 'A');
  await expect(filled).not.toBeChecked();
  await filled.check();
  await expect(page.getByLabel('Fill color')).toHaveValue('#000000');
});

test('the canvas draws a shape as it prints, no outline where it has none and no fill inside an unfilled one', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  await openFile(page, await readFile(bareShapes), 'bare-shapes.mbs.json');
  await page.mouse.move(1, 1);
  const shapes = [
    'bare-rectangle',
    'bare-ellipse',
    'bare-triangle',
    'bare-polygon',
    'bare-line',
    'outlined-triangle',
    'outlined-rectangle',
    'outlined-ellipse',
    'outlined-line',
  ];
  const boxes = new Map<string, { x: number; y: number; width: number; height: number }>();
  for (const id of shapes) {
    const box = (await page.locator(`.elements button[data-id="${id}"]`).boundingBox())!;
    // A line's element is 1px high: take the band its outline would cover.
    boxes.set(id, { x: box.x - 2, y: box.y - 4, width: box.width + 4, height: box.height + 8 });
  }
  const centre = (box: { x: number; y: number; width: number; height: number }) => ({
    x: box.x + box.width / 2 - 3,
    y: box.y + (box.height * 2) / 3 - 3,
    width: 6,
    height: 6,
  });
  // The bottom of a triangle's box, where its outline's base lies, as it prints.
  const triangle = (await page.locator('.elements button[data-id="outlined-triangle"]').boundingBox())!;
  const base = { x: triangle.x + triangle.width / 2 - 3, y: triangle.y + triangle.height - 3, width: 6, height: 2 };
  const drawn = new Map<string, Buffer>();
  for (const id of shapes) {
    drawn.set(id, await page.screenshot({ clip: boxes.get(id)! }));
    drawn.set(`${id} centre`, await page.screenshot({ clip: centre(boxes.get(id)!) }));
  }
  drawn.set('base', await page.screenshot({ clip: base }));
  // An outline shows at the width it prints, 0.5 mm, and a line in its outline's colour.
  for (const id of ['outlined-rectangle', 'outlined-line']) {
    const width = await page
      .locator(`.elements button[data-id="${id}"]`)
      .evaluate((element) => parseFloat((element as HTMLElement).style.getPropertyValue('--mb-stroke-width')));
    expect(width, id).toBeCloseTo(0.5 * 3.7795275591, 3);
  }
  await expect(page.locator('.elements button[data-id="outlined-line"] span')).toHaveCSS(
    'background-color',
    'rgb(0, 0, 0)',
  );
  await page.addStyleTag({ content: '.elements { visibility: hidden !important; }' });
  for (const id of shapes) {
    const under = await page.screenshot({ clip: boxes.get(id)! });
    // A shape without fill or outline draws nothing; an outlined one draws its outline.
    if (id.startsWith('bare-')) expect(drawn.get(id)!.equals(under), id).toBe(true);
    else expect(drawn.get(id)!.equals(under), id).toBe(false);
    // Inside an unfilled shape the label shows through.
    if (id !== 'outlined-line')
      expect(drawn.get(`${id} centre`)!.equals(await page.screenshot({ clip: centre(boxes.get(id)!) })), id).toBe(true);
  }
  expect(drawn.get('base')!.equals(await page.screenshot({ clip: base }))).toBe(false);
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
