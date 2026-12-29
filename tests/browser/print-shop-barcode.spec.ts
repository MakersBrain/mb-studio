// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, test } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));

/**
 * The print shop PNG is the browser's drawing of the SVG export, so it shows a barcode as Export SVG draws it: its
 * modules across the box's width. Before, an EAN-13 in a 40 mm box filled 21 mm with bars no scanner reads, and a
 * Code 128 ran 73 mm, off this 50 mm page.
 */
test('the print PNG draws each barcode across its box', async ({ page }) => {
  await page.goto('/');
  const rows = await page.evaluate(
    async ({ root }) => {
      const source = `${root}packages/studio-editor/src`;
      const { activePage, defaultDocument } = await import(`${source}/model/model.ts`);
      const { withPageSetup } = await import(`${source}/core/page-setup.ts`);
      const { exportPrintPng } = await import(`${source}/ui/canvas/print-image.ts`);
      const document = withPageSetup(defaultDocument(), {
        width: 50,
        height: 40,
        shape: 'rectangle',
        background: '#ffffff',
      });
      const barcode = (id: string, symbology: string, data: string, y: number) => ({
        id,
        name: id,
        type: 'barcode',
        data,
        symbology,
        humanReadable: false,
        transform: { x: 5_000, y, width: 40_000, height: 12_000, rotation: 0 },
        visible: true,
        locked: false,
      });
      activePage(document).elements = [
        barcode('ean', 'ean13', '5901234123457', 4_000),
        barcode('code128', 'code128', 'MakersBrain #2026-42', 22_000),
      ];
      const image = await exportPrintPng(document);
      const bitmap = await createImageBitmap(new Blob([image.bytes], { type: 'image/png' }));
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const context = canvas.getContext('2d')!;
      context.drawImage(bitmap, 0, 0);
      const scale = image.dpi / 25.4;
      // A row of pixels through the middle of each barcode's bars, its runs of ink and of paper.
      return [10, 28].map((y) => {
        const { data } = context.getImageData(0, Math.round(y * scale), bitmap.width, 1);
        const dark = Array.from({ length: bitmap.width }, (_, x) => data[x * 4] < 128);
        const first = dark.indexOf(true);
        const last = dark.lastIndexOf(true);
        const runs: number[] = [];
        for (let x = first, length = 0; x <= last; x += 1) {
          length += 1;
          if (x === last || dark[x + 1] !== dark[x]) {
            runs.push(length);
            length = 0;
          }
        }
        return { first, last, runs, scale };
      });
    },
    { root: `/@fs${root}` },
  );
  for (const { first, last, scale } of rows) {
    // The box runs from 5 to 45 mm: its first and last pixel columns, within one for the edge's antialiasing.
    expect(Math.abs(first - 5 * scale)).toBeLessThanOrEqual(1);
    expect(Math.abs(last + 1 - 45 * scale)).toBeLessThanOrEqual(1);
  }
  // The EAN-13's 95 modules read back from the widths of its bars and spaces, five pixels a module at 300 DPI.
  const [ean] = rows;
  const module = (ean.last + 1 - ean.first) / 95;
  const modules = ean.runs.map((run, index) => String(1 - (index % 2)).repeat(Math.round(run / module))).join('');
  expect(modules).toBe(
    '10100010110100111011001100100110111101001110101010110011011011001000010101110010011101000100101',
  );
});
