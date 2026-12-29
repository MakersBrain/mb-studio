// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, test, type Page } from '@playwright/test';

type Align = 'left' | 'center' | 'right';

/**
 * A label with one text box per alignment, each showing a story of two styled runs that fit on one line: the v5 label
 * this spec opened before story E3-23, converted to v6 once, its boxes and stories built from `aligns` as the converter
 * wrote them for left, center and right.
 */
function runsDocument(aligns: Align[]) {
  return {
    createdAt: '2026-12-21T12:00:00Z',
    fonts: [
      { family: 'Built-in 8x8', id: 'bitmap-8x8', source: { builtin: 'bitmap-8x8' }, style: 'normal', weight: 400 },
    ],
    format: 'makersbrain.studio',
    id: 'v5-ce8e4521b1283be5f031ca9eb2c6b2d4',
    modifiedAt: '2026-12-21T12:00:00Z',
    outputs: [
      {
        colour: { space: 'mono', spots: 'process' },
        dpi: 203,
        id: 'thermal',
        kind: 'thermal',
        name: 'Thermal 100 × 40 mm, 203 dpi',
        raster: { dither: 'auto', threshold: 128 },
      },
    ],
    pages: [
      {
        bleed: 0,
        elements: aligns.map((align, index) => ({
          id: `runs-${align}`,
          inset: 0,
          locked: false,
          opacity: 1000,
          overflow: 'word-wrap',
          story: `runs-${align}`,
          transform: { height: 10000, rotation: 0, width: 90000, x: 2000, y: 2000 + index * 12000 },
          type: 'text',
          verticalAlign: 'top',
          visible: true,
        })),
        id: 'page-1',
        size: { height: 40000, width: 100000 },
      },
    ],
    stories: aligns.map((align) => ({
      defaults: { align, font: 'bitmap-8x8', lineHeight: 1200, size: 4000 },
      id: `runs-${align}`,
      runs: [{ text: 'Hello ' }, { color: '#c0392b', text: 'world', underline: true }],
      text: 'Hello world',
    })),
    title: 'Styled runs',
    version: 6,
  };
}

async function openDocument(page: Page, document: object) {
  await page.goto('/');
  const input = page.locator('input[type=file][accept*=".mbs.json"]');
  await expect(input).toBeAttached();
  await input.setInputFiles({
    name: 'runs.mbs.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(document)),
  });
  await expect(page.locator('footer')).toContainText('Opened');
}

/** Where each run of each text box sits, relative to its text body. */
function runBoxes(page: Page) {
  return page.locator('.text-body').evaluateAll((bodies) =>
    bodies.map((body) => {
      const outer = body.getBoundingClientRect();
      return [...body.querySelectorAll(':scope > .text-run')].map((run) => {
        const box = run.getBoundingClientRect();
        return { text: run.textContent, top: box.top, left: box.left - outer.left, right: outer.right - box.right };
      });
    }),
  );
}

test('styled runs share one line and follow the text alignment', async ({ page }) => {
  const aligns: Align[] = ['left', 'center', 'right'];
  await openDocument(page, runsDocument(aligns));
  await expect(page.locator('.text-body > .text-run')).toHaveCount(6);
  const boxes = await runBoxes(page);
  expect(boxes).toHaveLength(3);
  for (const [index, align] of aligns.entries()) {
    const [hello, world] = boxes[index]!;
    expect(hello!.text).toBe('Hello ');
    expect(world!.text).toBe('world');
    // One line: both runs start at the same height, the second after the first.
    expect(Math.abs(hello!.top - world!.top), `${align}: same line`).toBeLessThan(1);
    expect(world!.left, `${align}: second run follows the first`).toBeGreaterThan(hello!.left);
    // The line, not each run, takes the box's alignment.
    if (align === 'left') expect(hello!.left, 'left: starts at the left edge').toBeLessThan(2);
    if (align === 'right') expect(world!.right, 'right: ends at the right edge').toBeLessThan(2);
    if (align === 'center')
      expect(Math.abs(hello!.left - world!.right), 'center: equal space on both sides').toBeLessThan(2);
  }
});
