// SPDX-License-Identifier: AGPL-3.0-or-later
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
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
const outlineWidths = new URL('../../packages/studio-editor/tests/fixtures/outline-widths.mbs.json', import.meta.url);
const triangleHits = new URL('../../packages/studio-editor/tests/fixtures/triangle-hits.mbs.json', import.meta.url);
const shapePlacement = new URL('../../packages/studio-editor/tests/fixtures/shape-placement.mbs.json', import.meta.url);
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
  await page.getByRole('group', { name: 'Rendering mode' }).getByRole('button', { name: 'Proof' }).click();
  const raster = page.locator('canvas[aria-label^="Proof of "]');
  const inked = () =>
    raster.evaluate((node) => {
      const canvas = node as HTMLCanvasElement;
      const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
      for (let index = 0; index < data.length; index += 4) if (data[index + 3] > 0 && data[index] < 128) return true;
      return false;
    });
  await expect.poll(inked, { timeout: 20000 }).toBe(true);
  await expect(page.locator('.error[title]')).toHaveCount(0);
  // Ticked again in Design, since Proof allows no edits (story E3-44), it is filled with its own colour, not the tool's.
  await page.getByRole('group', { name: 'Rendering mode' }).getByRole('button', { name: 'Design' }).click();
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
    // A line's box has no height: take the band its outline would cover.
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
  // A line is drawn in its outline's colour.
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

type Clip = { x: number; y: number; width: number; height: number };
/** The brightness of every pixel of a part of the page, row by row, and how many pixels a CSS pixel spans. */
async function brightness(page: Page, clip: Clip): Promise<{ rows: number[][]; scale: number }> {
  const png = await page.screenshot({ clip });
  return page.evaluate(
    async ({ data, width }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext('2d')!;
      context.drawImage(image, 0, 0);
      const pixels = context.getImageData(0, 0, image.width, image.height).data;
      const rows: number[][] = [];
      for (let y = 0; y < image.height; y += 1) {
        const row: number[] = [];
        for (let x = 0; x < image.width; x += 1) {
          const index = (y * image.width + x) * 4;
          row.push(0.299 * pixels[index] + 0.587 * pixels[index + 1] + 0.114 * pixels[index + 2]);
        }
        rows.push(row);
      }
      return { rows, scale: image.width / width };
    },
    { data: png.toString('base64'), width: clip.width },
  );
}
/** Opens a fixture in a window wide enough for it at 400%. */
async function openWide(page: Page, fixture: URL | { name: string; buffer: Buffer } = outlineWidths) {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  if (fixture instanceof URL) await openFile(page, await readFile(fixture), fixture.pathname.split('/').pop()!);
  else await openFile(page, fixture.buffer, fixture.name);
}
async function zoomTo(page: Page, zoom: number) {
  await page.getByLabel('Zoom level').fill(String(zoom));
  await expect(page.getByLabel('Zoom level')).toHaveValue(String(zoom));
  await page.mouse.move(1, 1);
  await page.waitForTimeout(300);
}
const elementBox = async (page: Page, id: string) =>
  (await page.locator(`.elements button[data-id="${id}"]`).boundingBox())!;

test('the canvas draws an outline as wide as it prints, at any zoom', async ({ page }) => {
  await openWide(page);
  const outlines = {
    'rectangle-0-5': 0.5,
    'rectangle-1-0': 1,
    'ellipse-0-5': 0.5,
    'ellipse-1-0': 1,
    'line-0-5': 0.5,
    'line-1-0': 1,
  };
  for (const zoom of [1, 2]) {
    await zoomTo(page, zoom);
    // Across the left side of each 14 mm wide shape, five rows at its middle; down a line, five columns at its middle.
    const clips = new Map<string, Clip>();
    const drawn = new Map<string, number[][]>();
    for (const id of Object.keys(outlines)) {
      const box = await elementBox(page, id);
      const middle = { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) };
      const clip = id.startsWith('line')
        ? { x: middle.x - 2, y: middle.y - 12 * zoom, width: 5, height: 24 * zoom }
        : { x: Math.floor(box.x) - 4, y: middle.y - 2, width: 40, height: 5 };
      clips.set(id, clip);
      drawn.set(id, (await brightness(page, clip)).rows);
    }
    const hidden = await page.addStyleTag({ content: '.elements { visibility: hidden !important; }' });
    for (const [id, want] of Object.entries(outlines)) {
      const { rows, scale } = await brightness(page, clips.get(id)!);
      // How much of the label the outline covers, from how much darker it makes it, over the rows or columns crossed.
      let covered = 0;
      rows.forEach((row, y) =>
        row.forEach((under, x) => (covered += Math.max(0, (under - drawn.get(id)![y][x]) / Math.max(1, under)))),
      );
      const crossed = id.startsWith('line') ? rows[0].length : rows.length;
      const pxPerMm = (await elementBox(page, id)).width / 14;
      const width = covered / crossed / scale / pxPerMm;
      expect(Math.abs(width - want), `${id} at ${zoom * 100}% draws ${width.toFixed(3)} mm`).toBeLessThan(0.05);
    }
    await hidden.evaluate((node) => node.remove());
  }
});

test('the canvas draws a filled rectangle as wide as the thermal preview prints it', async ({ page }) => {
  await openWide(page);
  const mode = (name: string) => page.getByRole('group', { name: 'Rendering mode' }).getByRole('button', { name });
  // The pixels darker than mid-grey along the middle row of the 14 mm wide rectangle, whose element the preview
  // hides.
  const span = async (clip: Clip) => {
    const { rows, scale } = await brightness(page, clip);
    return { dark: rows[0].filter((value) => value < 128).length, scale };
  };
  for (const zoom of [1, 2]) {
    await mode('Design').click();
    await zoomTo(page, zoom);
    const box = await elementBox(page, 'filled-rectangle');
    const clip = {
      x: Math.floor(box.x) - 10,
      y: Math.round(box.y + box.height / 2),
      width: Math.ceil(box.width) + 20,
      height: 1,
    };
    const canvas = await span(clip);
    await mode('Proof').click();
    await expect.poll(async () => (await span(clip)).dark, { timeout: 20000 }).toBeGreaterThan(0);
    await page.waitForTimeout(500);
    const thermal = await span(clip);
    expect(
      Math.abs(canvas.dark - thermal.dark),
      `at ${zoom * 100}%: ${canvas.dark} and ${thermal.dark}`,
    ).toBeLessThanOrEqual(Math.round(canvas.scale));
  }
});

test('a click in a corner of a triangle’s box, outside the triangle, reaches the shape beneath', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  await openFile(page, await readFile(triangleHits), 'triangle-hits.mbs.json');
  const selected = () =>
    page
      .locator('.elements button.selected')
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-id')).join(','));
  // The triangles' boxes are 30 x 20 mm, over a filled rectangle; the outline of tri-open is 0.6 mm wide. Each click
  // selects something other than the one before.
  const clicks: [string, number, number, string][] = [
    ['tri-open', 0.06, 0.1, 'under'],
    ['tri-filled', 0.5, 0.6, 'tri-filled'],
    ['tri-filled', 0.06, 0.1, 'under'],
    ['tri-open', 0.5, 0.995, 'tri-open'],
    ['tri-filled', 0.94, 0.1, 'under'],
    ['tri-open', 0.75, 0.5, 'tri-open'],
  ];
  for (const [id, x, y, want] of clicks) {
    const box = await elementBox(page, id);
    await page.mouse.click(box.x + box.width * x, box.y + box.height * y);
    await expect.poll(selected, `${id} at (${x}, ${y})`).toBe(want);
  }
  // Dragged by the triangle, its element, which the child clipped to the triangle takes the press for, moves.
  const before = await elementBox(page, 'tri-filled');
  await page.mouse.move(before.x + before.width * 0.5, before.y + before.height * 0.6);
  await page.mouse.down();
  for (let step = 1; step <= 5; step += 1)
    await page.mouse.move(before.x + before.width * 0.5 + step * 8, before.y + before.height * 0.6);
  await page.mouse.up();
  await expect.poll(selected).toBe('tri-filled');
  // Snapping may round the 40 px moved to a whole number of millimetres.
  await expect.poll(async () => (await elementBox(page, 'tri-filled')).x - before.x).toBeGreaterThan(30);
});

test('the canvas puts the edges of a shape at a fractional position where the thermal preview prints them', async ({
  page,
}) => {
  // Two filled rectangles on a 40 mm wide label, whose edges, in millimetres from its left, fall on the printer's dots
  // but between the canvas's pixels.
  await openWide(page, shapePlacement);
  const placed = { 'placed-a': [4.625, 14.875], 'placed-b': [3.375, 14.75] };
  const mode = (name: string) => page.getByRole('group', { name: 'Rendering mode' }).getByRole('button', { name });
  // The first and last pixels darker than mid-grey along a row, from its left end.
  const edges = async (clip: Clip) => {
    const { rows, scale } = await brightness(page, clip);
    const dark = rows[0].flatMap((value, x) => (value < 128 ? [x] : []));
    return { left: dark[0] ?? -1, right: dark[dark.length - 1] ?? -1, scale };
  };
  for (const zoom of [1, 2, 4]) {
    await mode('Design').click();
    await zoomTo(page, zoom);
    const clips = new Map<string, Clip>();
    const canvas = new Map<string, { left: number; right: number; scale: number }>();
    const media = (await page.locator('.media').first().boundingBox())!;
    for (const id of Object.keys(placed)) {
      const box = await elementBox(page, id);
      const clip = {
        x: Math.floor(box.x) - 10,
        y: Math.round(box.y + box.height / 2),
        width: Math.ceil(box.width) + 20,
        height: 1,
      };
      clips.set(id, clip);
      canvas.set(id, await edges(clip));
    }
    await mode('Proof').click();
    await expect.poll(async () => (await edges(clips.get('placed-a')!)).left, { timeout: 20000 }).toBeGreaterThan(0);
    await page.waitForTimeout(500);
    for (const [id, clip] of clips) {
      const drawn = canvas.get(id)!;
      const printed = await edges(clip);
      const where = `${id} at ${zoom * 100}%: canvas ${drawn.left}..${drawn.right}, thermal ${printed.left}..${printed.right}`;
      expect(Math.abs(drawn.left - printed.left), where).toBeLessThanOrEqual(Math.round(drawn.scale));
      expect(Math.abs(drawn.right - printed.right), where).toBeLessThanOrEqual(Math.round(drawn.scale));
      // The canvas draws the edges where the label puts them, within the half pixel its anti-aliasing blurs them by:
      // a pixel is darker than mid-grey when the shape covers more than half of it.
      const [left, right] = placed[id as keyof typeof placed].map(
        (mm) => (media.x + (mm / 40) * media.width - clip.x) * drawn.scale,
      );
      expect(Math.abs(drawn.left - left), `${where}, label ${left.toFixed(2)}..`).toBeLessThan(0.6 * drawn.scale);
      expect(Math.abs(drawn.right + 1 - right), `${where}, label ..${right.toFixed(2)}`).toBeLessThan(
        0.6 * drawn.scale,
      );
    }
  }
});

test('a click a couple of pixels off a thin line selects it, at any zoom', async ({ page }) => {
  await openWide(page, shapePlacement);
  const selected = () =>
    page
      .locator('.elements button.selected')
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-id')).join(','));
  // The line is 0.1 mm wide, under a pixel at 100%. Each click selects something other than the one before.
  for (const zoom of [1, 4]) {
    await zoomTo(page, zoom);
    for (const offset of [-2, 2]) {
      const line = await elementBox(page, 'thin-line');
      await page.mouse.click(line.x + line.width / 2, line.y + line.height / 2 + offset);
      await expect.poll(selected, `${offset} px off the line at ${zoom * 100}%`).toBe('thin-line');
      const other = await elementBox(page, 'placed-a');
      await page.mouse.click(other.x + other.width / 2, other.y + other.height / 2);
      await expect.poll(selected).toBe('placed-a');
    }
  }
});

test('a triangle shows its whole hover mark and focus ring', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  await openFile(page, await readFile(triangleHits), 'triangle-hits.mbs.json');
  await page.mouse.move(1, 1);
  const box = await elementBox(page, 'tri-open');
  // How many pixels of a strip along the left part of the top edge of the triangle's box, outside the triangle,
  // differ from how they were drawn before.
  const changed = async (clip: Clip, before: number[][]) =>
    (await brightness(page, clip)).rows.flat().filter((value, index) => Math.abs(value - before.flat()[index]) > 40)
      .length;
  const inside = { x: Math.round(box.x + 4), y: Math.round(box.y), width: Math.round(box.width * 0.3), height: 2 };
  const outside = { ...inside, y: Math.round(box.y) - 12, height: 12 };
  const before = { inside: (await brightness(page, inside)).rows, outside: (await brightness(page, outside)).rows };
  // Hovered, the dashed mark runs along the edges of the box, the corners too.
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.6);
  await expect.poll(() => changed(inside, before.inside)).toBeGreaterThan(inside.width / 4);
  await page.mouse.move(1, 1);
  await expect.poll(() => changed(inside, before.inside)).toBe(0);
  // Focused from the keyboard, the ring runs outside the box, the corners too.
  await page.locator('.elements button[data-id="tri-open"]').focus();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(page.locator('.elements button[data-id="tri-open"]')).toBeFocused();
  await expect.poll(() => changed(outside, before.outside)).toBeGreaterThan(outside.width);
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

const root = fileURLToPath(new URL('../../', import.meta.url));
/** A corpus file of mb-studio-sdk at the pin, as `npm run check:v5-corpus` reads it. */
function corpusFile(name: string) {
  const sdk = process.env.MB_STUDIO_SDK_DIR ?? resolve(root, '../mb-studio-sdk');
  const ref = readFileSync(resolve(root, '.github/studio-sdk-ref'), 'utf8').trim();
  const text = execFileSync('git', ['-C', sdk, 'show', `${ref}:tools/convert-v5/fixtures/v5/${name}.mbs.json`]);
  return { name: `${name}.mbs.json`, buffer: text };
}
/**
 * A v5 file with one line the SDK draws itself, in a 12 by 12 mm box with a 0.3 mm outline, at 2, 2 mm: the line of
 * E3-11's review, which printed the box's diagonal.
 */
function tallLine() {
  const media = { width: 50000, height: 30000 };
  const value = {
    version: 5,
    name: 'A line',
    media: {
      ...media,
      unit: 'micrometre',
      dpi: 203,
      orientation: 'landscape',
      printableBounds: { x: 0, y: 0, ...media },
      shape: 'rectangle',
      continuous: false,
      zones: [],
    },
    coordinateSystem: { unit: 'micrometre', origin: 'top-left', rounding: 'half-away-from-zero' },
    elements: [
      {
        id: 'under',
        type: 'rectangle',
        transform: { x: 20000, y: 2000, width: 12000, height: 12000, rotationMillidegrees: 0 },
        zOrder: 0,
        visible: true,
        locked: false,
        groupId: null,
        constraints: null,
        strokeWidth: 300,
        strokeColor: '#000000',
        fill: false,
      },
      {
        id: 'line',
        type: 'line',
        transform: { x: 2000, y: 2000, width: 12000, height: 12000, rotationMillidegrees: 0 },
        zOrder: 1,
        visible: true,
        locked: false,
        groupId: null,
        constraints: null,
        strokeWidth: 300,
        strokeColor: '#000000',
      },
    ],
    resources: [],
    fields: [],
    extensions: {},
  };
  return { name: 'tall-line.mbs.json', buffer: Buffer.from(JSON.stringify(value, null, 2) + '\n') };
}

/**
 * How far the canvas draws a line from where the thermal preview prints it, in screen pixels. Across a band around the
 * line, each column (each row for a steep line) holds runs of pixels darker than mid-grey: the line is the longest run
 * the canvas draws there, which a guide or a label beside it does not join, and the thermal preview's is the run that
 * meets it or lies nearest. Their middles are compared where both are about as thick as the line, not across its ends
 * or the end of a dash or a dot. `bands` are taken in Design mode; the proof is then shown and the same bands taken again.
 */
async function lineOffsets(page: Page, ids: string[]) {
  const mode = (name: string) => page.getByRole('group', { name: 'Rendering mode' }).getByRole('button', { name });
  await mode('Design').click();
  await page.mouse.move(1, 1);
  // The length a continuous label is cut at is written over its bottom edge, over the end of a line there.
  const label = await page.addStyleTag({ content: '.cut-label { visibility: hidden !important; }' });
  await page.waitForTimeout(300);
  const bands = new Map<string, { clip: Clip; steep: boolean; rows: number[][] }>();
  for (const id of ids) {
    const box = await elementBox(page, id);
    const clip = {
      x: Math.floor(box.x) - 8,
      y: Math.floor(box.y) - 8,
      width: Math.ceil(box.width) + 16,
      height: Math.ceil(box.height) + 16,
    };
    bands.set(id, { clip, steep: box.height > box.width, rows: (await brightness(page, clip)).rows });
  }
  await label.evaluate((node) => node.remove());
  await mode('Proof').click();
  const first = bands.get(ids[0])!;
  const inked = async () => (await brightness(page, first.clip)).rows.flat().filter((value) => value < 128).length;
  await expect.poll(inked, { timeout: 20000 }).toBeGreaterThan(0);
  await page.waitForTimeout(500);
  type Run = { from: number; to: number };
  const length = (run: Run) => run.to - run.from + 1;
  const middle = (run: Run) => (run.from + run.to) / 2;
  const offsets = new Map<string, { worst: number; compared: number; lanes: number }>();
  for (const [id, band] of bands) {
    const { rows, scale } = await brightness(page, band.clip);
    // The runs of dark pixels across the line in each column (or row) of an image.
    const lanes = (image: number[][]) =>
      (band.steep ? image : image[0].map((_, x) => image.map((row) => row[x]))).map((lane) => {
        const runs: Run[] = [];
        lane.forEach((value, at) => {
          if (value >= 128) return;
          const last = runs.at(-1);
          if (last && last.to === at - 1) last.to = at;
          else runs.push({ from: at, to: at });
        });
        return runs;
      });
    const canvas = lanes(band.rows).map((runs) =>
      runs.reduce<Run | undefined>(
        (longest, run) => (!longest || length(run) > length(longest) ? run : longest),
        undefined,
      ),
    );
    const thermal = lanes(rows).map((runs, lane) => {
      const drawn = canvas[lane];
      if (!drawn) return undefined;
      const distance = (run: Run) => Math.max(0, run.from - drawn.to, drawn.from - run.to);
      return runs.reduce<Run | undefined>(
        (nearest, run) => (!nearest || distance(run) < distance(nearest) ? run : nearest),
        undefined,
      );
    });
    // The line's thickness: the most common length of the canvas's runs.
    const counts = new Map<number, number>();
    for (const run of canvas) if (run) counts.set(length(run), (counts.get(length(run)) ?? 0) + 1);
    const thickness = [...counts].sort((a, b) => b[1] - a[1])[0][0];
    const whole = (run: Run | undefined): run is Run => !!run && length(run) >= thickness - 1;
    const first = canvas.findIndex(whole);
    const last = canvas.findLastIndex(whole);
    let worst = 0;
    let compared = 0;
    canvas.forEach((drawn, lane) => {
      const printed = thermal[lane];
      if (!whole(drawn) || !whole(printed) || lane < first + thickness || lane > last - thickness) return;
      worst = Math.max(worst, Math.abs(middle(drawn) - middle(printed)) / scale);
      compared += 1;
    });
    offsets.set(id, { worst, compared, lanes: canvas.filter(Boolean).length });
  }
  await mode('Design').click();
  return offsets;
}

test('the crop fields show an image’s crop as fractions of the source and save it in permille (story E3-15)', async ({
  page,
}) => {
  await openWide(page, corpusFile('images'));
  await selectLayer(page, 'crop-1200');
  const crop = page.getByRole('group', { name: 'Crop (source-relative)' });
  // The file holds x 200, width 500 in permille of the source.
  await expect(crop.getByLabel('x', { exact: true })).toHaveValue('0.2');
  await expect(crop.getByLabel('width', { exact: true })).toHaveValue('0.5');
  await crop.getByLabel('x', { exact: true }).fill('0.1');
  await crop.getByLabel('x', { exact: true }).press('Tab');
  await expect(crop.getByLabel('x', { exact: true })).toHaveValue('0.1');
  // The thermal preview prints it.
  await page.getByRole('group', { name: 'Rendering mode' }).getByRole('button', { name: 'Proof' }).click();
  await expect(page.locator('canvas[aria-label^="Proof of "]')).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByText('File', { exact: true }).click();
  await page.getByRole('button', { name: 'Export JSON', exact: true }).click();
  const file = JSON.parse(await readFile((await (await download).path())!, 'utf8')) as {
    elements: { id: string; crop?: unknown }[];
  };
  // As the build before E3-15 saved the same fractions.
  expect(file.elements.find((item) => item.id === 'crop-1200')?.crop).toEqual({
    x: 100,
    y: 0,
    width: 500,
    height: 1000,
  });
});

test.describe('a line is drawn on the canvas where it prints (story E3-52)', () => {
  // The lines the corpus draws on the label: `common`'s are not, one past the label's edge and the other hidden.
  const corpusLines = {
    colours: ['stroke-line'],
    elements: ['line'],
    'media-continuous-fit': ['fit-rule'],
    'shapes-drawn': ['dashed', 'dotted', 'round-cap', 'square-cap'],
  };
  // The files whose lines the SDK draws itself along their boxes' diagonals, which the model reads as those diagonals.
  const diagonals = new Set(['colours', 'elements', 'media-continuous-fit']);
  for (const [name, ids] of Object.entries(corpusLines))
    test(`each line of the ${name} corpus file, within a screen pixel of the thermal preview at 200%`, async ({
      page,
    }) => {
      const file = corpusFile(name);
      await openWide(page, file);
      await zoomTo(page, 2);
      const within = async (limit: number, state: string) => {
        for (const [id, { worst, compared, lanes }] of await lineOffsets(page, ids)) {
          // A dashed or dotted line is compared where the preview prints a dash or a dot; a solid one along most of it.
          expect(compared, `${name} ${id} ${state}: ${compared} of ${lanes} compared`).toBeGreaterThan(
            lanes * (id === 'dashed' || id === 'dotted' ? 0.2 : 0.7),
          );
          expect(
            worst,
            `${name} ${id} ${state} is drawn ${worst.toFixed(2)} screen pixels from where it prints`,
          ).toBeLessThanOrEqual(limit);
        }
      };
      // Unedited, the preview prints the file's box as before. The SDK draws its diagonal from the middle of the box's
      // first dot to the middle of its last, so up to half a dot nearer level at each end than the diagonal the canvas
      // shows, in steps of whole dots: 1.5 screen pixels at 200%.
      await within(diagonals.has(name) ? 1.5 : 1, 'unedited');
      if (!diagonals.has(name)) return;
      // Moved a millimetre right, an edit (a rename is not one: it leaves the print alone), each prints the line the
      // canvas shows.
      const state = JSON.parse(file.buffer.toString()).extensions['makersbrain.editor:state'] as {
        elements: Record<string, { name: string }>;
      };
      await openPanel(page, 'Layers');
      for (const id of ids) {
        const before = await elementBox(page, id);
        await page.locator('aside ol > li').getByRole('button', { name: state.elements[id].name, exact: true }).click();
        await page.keyboard.press('Shift+ArrowRight');
        await expect.poll(async () => (await elementBox(page, id)).x - before.x).toBeGreaterThan(4);
      }
      // Unselected, without the handles at its ends: a click on the canvas beside the label.
      const media = (await page.locator('.media').first().boundingBox())!;
      await page.mouse.click(media.x - 20, media.y + 10);
      await expect(page.locator('.elements button.selected')).toHaveCount(0);
      await within(1, 'moved');
    });

  test('a line whose box had a height turns about its centre, where it prints', async ({ page }) => {
    await openWide(page, tallLine());
    await zoomTo(page, 2);
    const diagonal = await elementBox(page, 'line');
    // Read as the diagonal it prints: from the box's corner (2, 2) mm to (14, 14) mm, about its centre (8, 8) mm.
    expect(Math.abs(diagonal.width - diagonal.height)).toBeLessThan(2);
    for (const [id, { worst }] of await lineOffsets(page, ['line']))
      expect(worst, `${id} unedited: ${worst.toFixed(2)} px`).toBeLessThanOrEqual(1);
    await page.mouse.click(diagonal.x + diagonal.width / 2, diagonal.y + diagonal.height / 2);
    await openPanel(page, 'Properties');
    await expect(page.getByLabel('Rotation')).toHaveValue('45');
    // The panel may move the canvas.
    const before = await elementBox(page, 'line');
    await page.getByLabel('Rotation').fill('100');
    await page.getByLabel('Rotation').press('Tab');
    const after = await elementBox(page, 'line');
    const centre = (box: Clip) => [box.x + box.width / 2, box.y + box.height / 2];
    expect(Math.abs(centre(after)[0] - centre(before)[0])).toBeLessThan(1.5);
    expect(Math.abs(centre(after)[1] - centre(before)[1])).toBeLessThan(1.5);
    // Unselected, without the handles at its ends, at (45, 25) mm on the bare label.
    const media = (await page.locator('.media').first().boundingBox())!;
    await page.mouse.click(media.x + media.width * 0.9, media.y + (media.height * 25) / 30);
    for (const [id, { worst }] of await lineOffsets(page, ['line']))
      expect(worst, `${id} turned: ${worst.toFixed(2)} px`).toBeLessThanOrEqual(1);
  });

  test('a click near a line selects it, and one elsewhere in a box with a height reaches what is beneath', async ({
    page,
  }) => {
    await openWide(page, tallLine());
    await zoomTo(page, 2);
    const selected = () =>
      page
        .locator('.elements button.selected')
        .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-id')).join(','));
    // Level, 12 mm long, then given a 20 mm high box about it, which reaches over the rectangle beside it.
    const diagonal = await elementBox(page, 'line');
    await page.mouse.click(diagonal.x + diagonal.width / 2, diagonal.y + diagonal.height / 2);
    await expect.poll(selected).toBe('line');
    await openPanel(page, 'Properties');
    await page.getByLabel('Rotation').fill('0');
    await page.getByLabel('Rotation').press('Tab');
    await page.getByLabel('Width').fill('30');
    await page.getByLabel('Width').press('Tab');
    await page.getByLabel('Height').fill('20');
    await page.getByLabel('Height').press('Tab');
    await expect(page.getByLabel('Height')).toHaveValue('20');
    // A click on the bare label, at (45, 25) mm, selects nothing. The inspector, emptied, may move the canvas.
    const media = (await page.locator('.media').first().boundingBox())!;
    await page.mouse.click(media.x + media.width * 0.9, media.y + (media.height * 25) / 30);
    await expect.poll(selected).toBe('');
    await page.waitForTimeout(300);
    const box = await elementBox(page, 'line');
    const under = await elementBox(page, 'under');
    // A few pixels off the middle of the box, where the line is, selects it; inside the rectangle, 4 mm under the
    // line but in its box, the rectangle.
    await page.mouse.click(under.x + under.width / 2, box.y + box.height / 2 + 2);
    await expect.poll(selected).toBe('line');
    await page.mouse.click(under.x + under.width / 2, box.y + box.height / 2 + 30);
    await expect.poll(selected).toBe('under');
  });
});
