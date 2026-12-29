// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Story E4-50: the canvas draws every gradient and pattern as it prints and exports. The shape sampler's `paints` page
 * (mb-studio-sdk's `fixtures/v6/sampler/shape-sampler.mbs.json`, at the pin) is drawn at 200 %, and each pixel inside
 * each of its gradient and pattern shapes, away from the edges, is compared with the scene's paint at that point
 * (`crates/mb-studio-render/fixtures/scene/sampler/shape-sampler.json`, evaluated here by tests/browser/scene-paint.ts),
 * within 4/255 per channel, as E4-06's review probe compared them. So is the page's SVG export, drawn by the browser as
 * the print shop's PNG and the data mapping preview draw it, and by resvg where `RESVG` names its binary.
 *
 * The editor opens v5 files only until story E3-23, so the test host `?test-host=document` holds the page.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { canonicalDocument } from '../../packages/studio-editor/src/model/canonical.js';
import { activePage, defaultDocument, type LabelDocument } from '../../packages/studio-editor/src/model/model.js';
import type { StudioDocument } from '../../packages/studio-editor/src/model/generated.js';
import { exportSvg } from '../../packages/studio-editor/src/formats/svg-export.js';
import { sdkText } from '../../packages/studio-editor/tests/helpers/package/sdk.js';
import {
  compareWithScene,
  paintAt,
  type Drawing,
  type Pixels,
  type Placement,
  type SceneGroup,
  type ScenePage,
} from './scene-paint.js';

const ZOOM = 2;
/** The canvas's CSS pixels per millimetre at 100 % (`CANVAS_PX_PER_MM`). */
const PX_PER_MM = 96 / 25.4;

const sampler = JSON.parse(sdkText('fixtures/v6/sampler/shape-sampler.mbs.json')) as StudioDocument;
const scene = JSON.parse(sdkText('crates/mb-studio-render/fixtures/scene/sampler/shape-sampler.json')) as {
  pages: ScenePage[];
};
/**
 * The sampler with its `paints` page alone, the editor's active page, as the editor holds a document: its defaults
 * filled as the reader fills them, the empty lists the canonical form leaves out given back, and each path's closing
 * commands with their empty `values` (`Held` in `model/model.ts`).
 */
function paintsDocument(): LabelDocument {
  const page = sampler.pages.find((item) => item.id === 'paints')!;
  const filled = canonicalDocument({ ...sampler, pages: [page] }) as LabelDocument;
  for (const element of activePage(filled).elements)
    if (element.type === 'path')
      element.commands = element.commands.map((command) =>
        command.kind === 'Z' ? { kind: 'Z', values: [] } : command,
      );
  return { ...defaultDocument(), ...filled };
}
const paintsScene = scene.pages.find((page) => page.page === 'paints')!.scene;
const elements = sampler.pages.find((page) => page.id === 'paints')!.elements;
/**
 * The page's gradient and pattern cases: each shape with a gradient or a pattern fill or outline. A line's outline is
 * left out: the canvas draws it as its span, a CSS box in the outline's first colour, until E4-05's item 5.
 */
const cases: SceneGroup[] = paintsScene.items.filter(
  (group) =>
    elements[group.element].type !== 'line' &&
    group.items.some(
      (shape) => (shape.fill && shape.fill.type !== 'solid') || (shape.stroke && shape.stroke.paint.type !== 'solid'),
    ),
);
/** The cases the story names, which must each be compared. */
const NAMED = [
  'linear-triangle',
  'radial-polygon',
  'linear-star',
  'path-radial',
  'path-pattern',
  'path-gradient-outline',
  'outline-linear-rectangle',
  'linear-transparent',
  'radial-transparent',
  'outline-transparent',
  'grid-translucent',
];

/** Opens `document` in the test host at `zoom`, its grid hidden. */
async function openDocument(page: Page, document: LabelDocument, zoom = ZOOM) {
  await page.setViewportSize({ width: 2800, height: 2000 });
  await page.addInitScript(({ given, zoom }) => Object.assign(window, { mbTestDocument: given, mbTestZoom: zoom }), {
    given: document,
    zoom,
  });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  await page.goto('/?test-host=document');
  await page
    .locator('.media')
    .waitFor({ timeout: 10_000 })
    .catch(async (error: unknown) => {
      throw new Error(
        `The page does not show: ${String(error)}\n${errors.join('\n')}\n${await page.locator('#app').innerText()}`,
      );
    });
  // Nothing hovered, so no hover mark is drawn over a shape.
  await page.mouse.move(0, 0);
}

/** Decodes a PNG in the page: its pixels, straight RGBA. */
async function decode(page: Page, png: Buffer): Promise<Pixels> {
  const { width, height, data } = await page.evaluate(async (base64) => {
    const image = new Image();
    image.src = `data:image/png;base64,${base64}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    [canvas.width, canvas.height] = [image.width, image.height];
    const context = canvas.getContext('2d')!;
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, image.width, image.height).data;
    let text = '';
    for (let at = 0; at < pixels.length; at += 0x8000)
      text += String.fromCharCode(...pixels.subarray(at, Math.min(pixels.length, at + 0x8000)));
    return { width: image.width, height: image.height, data: btoa(text) };
  }, png.toString('base64'));
  return { width, height, data: new Uint8Array(Buffer.from(data, 'base64')) };
}

/** The canvas's page as the screen shows it, and where the page lies in it. */
async function canvasPixels(page: Page, widthUm: number): Promise<{ image: Pixels; placement: Placement }> {
  const box = (await page.locator('.media').boundingBox())!;
  const clip = {
    x: Math.floor(box.x),
    y: Math.floor(box.y),
    width: Math.ceil(box.x + box.width) - Math.floor(box.x),
    height: Math.ceil(box.y + box.height) - Math.floor(box.y),
  };
  const viewport = page.viewportSize()!;
  expect(clip.x + clip.width, 'the whole page shows').toBeLessThanOrEqual(viewport.width);
  expect(clip.y + clip.height, 'the whole page shows').toBeLessThanOrEqual(viewport.height);
  const image = await decode(page, await page.screenshot({ clip }));
  return { image, placement: { left: box.x - clip.x, top: box.y - clip.y, scale: box.width / widthUm } };
}

/** The page's SVG export drawn by the browser from an image, as the print shop's PNG and the mapping preview draw it. */
async function exportPixels(page: Page, svg: string, width: number, height: number): Promise<Pixels> {
  await page.setViewportSize({ width: width + 20, height: height + 20 });
  await page.setContent(
    `<body style="margin:0;background:#ffffff"><img id="export" alt="" style="display:block;width:${width}px;height:${height}px" src="data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}"></body>`,
  );
  await page.locator('#export').evaluate((image: HTMLImageElement) => image.decode());
  return decode(page, await page.screenshot({ clip: { x: 0, y: 0, width, height } }));
}

/**
 * Expects no pixel past the tolerance and every case compared, and says how many pixels were compared in each. A
 * pattern's tile and marks are left out within 1.5 pixels of their edges, so a fine one has few pixels to compare: a
 * 1 mm diagonal's stripes are 0.2 mm across, 1.5 pixels at 200 %, and its tiles 6.4 pixels wide.
 */
function expectMatches(result: ReturnType<typeof compareWithScene>, label: string, held = cases) {
  const { compared } = result;
  const largest = Math.max(0, ...held.map((group) => result.largest.get(group.element) ?? 0));
  const strays = result.strays.filter((stray) => held.some((group) => group.element === stray.element));
  const byElement = new Map<string, number>();
  for (const stray of strays) {
    const id = elements[stray.element].id;
    byElement.set(id, (byElement.get(id) ?? 0) + 1);
  }
  const counts = held.map((group) => [elements[group.element].id, compared.get(group.element) ?? 0] as const);
  const total = counts.reduce((sum, [, count]) => sum + count, 0);
  test.info().annotations.push({
    type: label,
    description: `${total} pixels of ${held.length} shapes compared, largest difference ${largest.toFixed(2)}/255: ${counts.map(([id, count]) => `${id} ${count}`).join(', ')}`,
  });
  // The first few pixels of each shape that strays.
  const shown = [...byElement.keys()].flatMap((id) =>
    strays
      .filter((stray) => elements[stray.element].id === id)
      .slice(0, 4)
      .map((stray) => ({ id, ...stray })),
  );
  expect(
    shown,
    `${label}: ${strays.length} pixels past 4/255 (${[...byElement].map(([id, count]) => `${id} ${count}`).join(', ')})`,
  ).toEqual([]);
  for (const [id, count] of counts)
    expect(count, `${label}: pixels compared in ${id}`).toBeGreaterThanOrEqual(NAMED.includes(id) ? 300 : 10);
}

test.describe('gradients and patterns drawn as they print (story E4-50)', () => {
  test('the canvas draws each gradient and pattern of the shape sampler’s paints page as the scene paints it', async ({
    page,
  }) => {
    const document = paintsDocument();
    await openDocument(page, document);
    for (const name of NAMED) expect(cases.map((group) => elements[group.element].id)).toContain(name);
    const { image, placement } = await canvasPixels(page, paintsScene.size.width);
    expect(placement.scale * 1000).toBeCloseTo(PX_PER_MM * ZOOM, 3);
    // The canvas draws a path in its box's unit square, so its outline is narrower along the box's shorter side; the
    // pixels compared lie within both.
    const drawings: Drawing[] = [{}, { stretchedPathOutline: true }];
    expectMatches(compareWithScene(image, placement, cases, drawings), 'canvas');
  });

  test('draws a shape whose fill and outline are both a gradient or a pattern, each under an id of its own', async ({
    page,
  }) => {
    // `outline-pattern`, a grid outline, given `linear-right`'s fill. Both are 20 by 15 mm, so the scene's fill is
    // `linear-right`'s moved to the other's box, as CSS's reading of a box lays a gradient out in it wherever it lies.
    const [outlined, filled] = ['outline-pattern', 'linear-right'].map((id) =>
      elements.findIndex((element) => element.id === id),
    );
    const document = paintsDocument();
    const [target, source] = [outlined, filled].map((index) => activePage(document).elements[index]);
    if (target.type !== 'rectangle' || source.type !== 'rectangle' || !source.fill)
      throw new Error('outline-pattern and linear-right are rectangles, and linear-right has a fill');
    expect([target.transform.width, target.transform.height]).toEqual([
      source.transform.width,
      source.transform.height,
    ]);
    target.fill = structuredClone(source.fill);
    const [group, from] = [outlined, filled].map((index) => paintsScene.items.find((item) => item.element === index)!);
    const [shape, fill] = [group.items[0], from.items[0].fill];
    if (fill?.type !== 'axial') throw new Error('linear-right’s scene fill is a linear gradient');
    const [dx, dy] = [shape.bounds.x - from.items[0].bounds.x, shape.bounds.y - from.items[0].bounds.y];
    const moved = (point: { x: number; y: number }) => ({ x: point.x + dx, y: point.y + dy });
    const both: SceneGroup = {
      ...group,
      items: [{ ...shape, fill: { ...fill, start: moved(fill.start), end: moved(fill.end) } }],
    };
    await openDocument(page, document);
    // The drawing's <defs> are keyed by id: one id for both would stop the canvas drawing.
    const drawing = page.locator('.element[data-id="outline-pattern"]');
    const ids = await drawing
      .locator('linearGradient, pattern')
      .evaluateAll((servers) => servers.map((server) => `${server.tagName} ${server.id}`));
    expect(ids).toHaveLength(2);
    expect(new Set(ids.map((id) => id.split(' ')[1])).size).toBe(2);
    const { image, placement } = await canvasPixels(page, paintsScene.size.width);
    expectMatches(compareWithScene(image, placement, [both], [{}]), 'fill and outline', [both]);
  });

  test('mixes two stops whose colour and alpha both change with straight alpha', async ({ page }) => {
    // `shapes-drawn`'s element 0: black to white at 50 % at 45°, which CSS mixes premultiplied to 128 at the centre.
    const drawn = JSON.parse(sdkText('crates/mb-studio-render/fixtures/scene/corpus/shapes-drawn.json')) as {
      pages: ScenePage[];
    };
    const shape = drawn.pages[0].scene.items[0].items[0];
    const fill = shape.fill!;
    if (fill.type !== 'axial') throw new Error('shapes-drawn’s element 0 has a linear gradient');
    expect(fill.stops.map((stop) => stop.colour)).toEqual(['#000000', '#ffffff80']);
    const document = defaultDocument();
    activePage(document).elements = [
      {
        id: 'straight',
        name: 'Straight alpha',
        type: 'rectangle',
        visible: true,
        locked: false,
        transform: { ...shape.bounds, rotation: 0 },
        fill: {
          type: 'linear',
          angle: 45_000,
          stops: fill.stops.map((stop) => ({ offset: stop.offset, color: stop.colour })),
        },
      },
    ];
    await openDocument(page, document);
    const box = (await page.locator('.media').boundingBox())!;
    const scale = box.width / activePage(document).size.width;
    const centre = { x: shape.bounds.x + shape.bounds.width / 2, y: shape.bounds.y + shape.bounds.height / 2 };
    const [x, y] = [Math.floor(box.x + centre.x * scale) - 2, Math.floor(box.y + centre.y * scale) - 2];
    const pixels = await decode(page, await page.screenshot({ clip: { x, y, width: 5, height: 5 } }));
    const shown = pixels.data[(2 * 5 + 2) * 4];
    const [red, , , alpha] = paintAt(fill, centre);
    const expected = red * alpha + 255 * (1 - alpha);
    expect(expected).toBeCloseTo(159.2, 0);
    expect(Math.abs(shown - expected), `${shown} at the centre, ${expected.toFixed(1)} expected`).toBeLessThanOrEqual(
      4,
    );
  });

  test('draws a gradient background in the page’s bleed box', async ({ page }) => {
    const document = defaultDocument();
    const sheet = activePage(document);
    sheet.elements = [];
    sheet.bleed = 2000;
    sheet.background = {
      type: 'linear',
      angle: 90_000,
      stops: [
        { offset: 0, color: '#2E5E4E' },
        { offset: 1000, color: '#FFFFFF' },
      ],
    };
    await openDocument(page, document);
    const box = (await page.locator('.media').boundingBox())!;
    const { width, height } = sheet.size;
    const scale = box.width / width;
    const bleed = sheet.bleed;
    const [x0, y0] = [Math.floor(box.x - bleed * scale), Math.floor(box.y - bleed * scale)];
    const clip = {
      x: x0,
      y: y0,
      width: Math.ceil((width + 2 * bleed) * scale) + 2,
      height: 10 + Math.ceil(height * scale),
    };
    const pixels = await decode(page, await page.screenshot({ clip }));
    // CSS's reading of the bleed box at 90°: from its left edge to its right one.
    const expected = (x: number) => {
      const t = (x + bleed) / (width + 2 * bleed);
      return [0x2e, 0x5e, 0x4e].map((value) => value + (255 - value) * t);
    };
    for (const x of [-bleed / 2, width / 4, width / 2, (3 * width) / 4, width + bleed / 2]) {
      const [px, py] = [Math.floor(box.x + x * scale) - x0, Math.floor(box.y + (height / 2) * scale) - y0 + 3];
      const at = (py * pixels.width + px) * 4;
      const shown = [0, 1, 2].map((channel) => pixels.data[at + channel]);
      const want = expected((px + x0 + 0.5 - box.x) / scale);
      expect(
        Math.max(...shown.map((value, channel) => Math.abs(value - want[channel]))),
        `${shown} at ${x / 1000} mm, ${want.map((value) => value.toFixed(1))} expected`,
      ).toBeLessThanOrEqual(4);
    }
  });

  test('the SVG export of the paints page, drawn by the browser, paints as the scene does', async ({ page }) => {
    const svg = new TextDecoder().decode(await exportSvg(paintsDocument()));
    const width = Math.round((paintsScene.size.width / 1000) * PX_PER_MM * ZOOM);
    const image = await exportPixels(page, svg, width, width);
    // Until E4-29 the export centres a rectangle's and an ellipse's outline on its box's edge: the pixels compared lie
    // in the same layers there and in the scene.
    const drawings: Drawing[] = [{}, { centredBoxOutline: true }];
    const placement = { left: 0, top: 0, scale: width / paintsScene.size.width };
    expectMatches(compareWithScene(image, placement, cases, drawings), 'export in the browser');
  });

  /**
   * resvg draws a pattern's tile into a pixmap of whole pixels and repeats that (`render_pattern_pixmap` in resvg 0.45
   * and 0.47), so each tile it repeats is up to half a pixel too wide or too narrow, and a fine pattern drifts across
   * its shape: a 1 mm tile, 7.56 pixels at 200 %, repeats every 8. The gradients are held to the tolerance, and the
   * pixels of each pattern that stray are reported. The browser draws the same file within it (the test above).
   */
  test('the SVG export of the paints page, drawn by resvg, paints as the scene does', async ({ page }) => {
    const resvg = process.env.RESVG;
    test.skip(!resvg, 'RESVG names no resvg binary (for example `nix shell nixpkgs#resvg`).');
    const svg = new TextDecoder().decode(await exportSvg(paintsDocument()));
    const width = Math.round((paintsScene.size.width / 1000) * PX_PER_MM * ZOOM);
    const folder = mkdtempSync(join(tmpdir(), 'mb-e4-50-'));
    try {
      writeFileSync(join(folder, 'paints.svg'), svg);
      execFileSync(resvg!, [
        '--width',
        String(width),
        '--background',
        'white',
        join(folder, 'paints.svg'),
        join(folder, 'paints.png'),
      ]);
      const image = await decode(page, readFileSync(join(folder, 'paints.png')));
      expect(image.width).toBe(width);
      const drawings: Drawing[] = [{}, { centredBoxOutline: true }];
      const placement = { left: 0, top: 0, scale: width / paintsScene.size.width };
      const result = compareWithScene(image, placement, cases, drawings);
      const patterned = (group: SceneGroup) =>
        group.items.some((shape) => shape.fill?.type === 'pattern' || shape.stroke?.paint.type === 'pattern');
      const patterns = cases.filter(patterned).map((group) => {
        const strays = result.strays.filter((stray) => stray.element === group.element).length;
        return `${elements[group.element].id} ${strays} of ${result.compared.get(group.element) ?? 0}`;
      });
      test.info().annotations.push({ type: 'patterns in resvg, pixels past 4/255', description: patterns.join(', ') });
      expectMatches(
        result,
        'gradients in resvg',
        cases.filter((group) => !patterned(group)),
      );
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});
