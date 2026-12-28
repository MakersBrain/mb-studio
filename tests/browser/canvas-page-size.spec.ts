// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

/** An 80 by 40 mm label holding a triangle `tri-open`, opened after the 50 by 30 mm label the page starts with. */
const triangleHits = new URL('../../packages/studio-editor/tests/fixtures/triangle-hits.mbs.json', import.meta.url);

test('a label opened after another is drawn at its own size from its first frame', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  await expect(page.getByTitle('Label media')).toContainText('50 × 30 mm');
  // The preview of the label the page starts with is prepared: the thermal preview shows it.
  const modes = page.getByRole('group', { name: 'Rendering mode' });
  await modes.getByRole('button', { name: 'Thermal preview' }).click();
  await expect(page.getByLabel('Exact thermal SDK preview')).toBeAttached();
  await modes.getByRole('button', { name: 'SVG editor' }).click();
  // The ratio of the page's width to its height in every frame for a second from the first that draws the new label.
  await page.evaluate(() => {
    const frames: number[] = [];
    (window as unknown as { pageRatios: Promise<number[]> }).pageRatios = new Promise((resolve) => {
      let first: number | undefined;
      const frame = (now: number) => {
        if (document.querySelector('.elements button[data-id="tri-open"]')) {
          first ??= now;
          const box = document.querySelector('.media')!.getBoundingClientRect();
          frames.push(box.width / box.height);
        }
        if (first !== undefined && now - first > 1000) resolve(frames);
        else requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    });
  });
  await page.locator('input[type=file][accept*=".mbs.json"]').setInputFiles({
    name: 'triangle-hits.mbs.json',
    mimeType: 'application/json',
    buffer: await readFile(triangleHits),
  });
  await expect(page.locator('footer')).toContainText('Opened');
  await expect(page.getByTitle('Label media')).toContainText('80 × 40 mm');
  const ratios = await page.evaluate(() => (window as unknown as { pageRatios: Promise<number[]> }).pageRatios);
  expect(ratios.length).toBeGreaterThan(0);
  // 80 by 40 mm, never the 30 mm the label before was tall.
  for (const ratio of ratios) expect(ratio).toBeCloseTo(2, 2);
});
