// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';

/**
 * An 80 by 40 mm label holding a triangle `tri-open`, opened after the 50 by 30 mm label the page starts with: the v5
 * fixture of the editor's tests, converted to v6 once (story E3-23).
 */
const triangleHits = new URL('../fixtures/v6/triangle-hits.mbs.json', import.meta.url);
/**
 * A continuous roll 50 mm wide whose length fits its content, a rectangle `roll-mark`: stored 44.67 mm long, the length
 * its preview measures.
 */
const continuousFit = new URL('../fixtures/v6/continuous-fit.mbs.json', import.meta.url);

/** Opens the page and prepares the preview of the label it starts with: the thermal preview shows it. */
async function startWithPreview(page: Page) {
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  await expect(page.getByTitle('Label media')).toContainText('50 × 30 mm');
  const modes = page.getByRole('group', { name: 'Rendering mode' });
  await modes.getByRole('button', { name: 'Thermal preview' }).click();
  await expect(page.getByLabel('Exact thermal SDK preview')).toBeAttached();
  await modes.getByRole('button', { name: 'SVG editor' }).click();
}
/**
 * Opens `file`, and returns the ratio of the page's width to its height, with the text of its cut label, in every frame
 * for a second from the first that draws the element `id` of the new label.
 */
async function openAndRecord(page: Page, file: URL, name: string, id: string) {
  await page.evaluate((id) => {
    const frames: { ratio: number; cut: string }[] = [];
    (window as unknown as { pageFrames: Promise<typeof frames> }).pageFrames = new Promise((resolve) => {
      let first: number | undefined;
      const frame = (now: number) => {
        if (document.querySelector(`.elements button[data-id="${id}"]`)) {
          first ??= now;
          const box = document.querySelector('.media')!.getBoundingClientRect();
          frames.push({ ratio: box.width / box.height, cut: document.querySelector('.cut-label')?.textContent ?? '' });
        }
        if (first !== undefined && now - first > 1000) resolve(frames);
        else requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    });
  }, id);
  await page
    .locator('input[type=file][accept*=".mbs.json"]')
    .setInputFiles({ name, mimeType: 'application/json', buffer: await readFile(file) });
  await expect(page.locator('footer')).toContainText('Opened');
  const frames = await page.evaluate(
    () => (window as unknown as { pageFrames: Promise<{ ratio: number; cut: string }[]> }).pageFrames,
  );
  expect(frames.length).toBeGreaterThan(0);
  return frames;
}

test('a label opened after another is drawn at its own size from its first frame', async ({ page }) => {
  await startWithPreview(page);
  const frames = await openAndRecord(page, triangleHits, 'triangle-hits.mbs.json', 'tri-open');
  await expect(page.getByTitle('Label media')).toContainText('80 × 40 mm');
  // 80 by 40 mm, never the 30 mm the label before was tall.
  for (const { ratio } of frames) expect(ratio).toBeCloseTo(2, 2);
});

test('a continuous label opened after another has its own length from its first frame', async ({ page }) => {
  await startWithPreview(page);
  const frames = await openAndRecord(page, continuousFit, 'continuous-fit.mbs.json', 'roll-mark');
  // Its stored length until its own preview arrives, which measures the same: never the 30 mm of the label before.
  expect(frames.map(({ cut }) => cut)).not.toContain('Cut at 30.00 mm');
  for (const { ratio, cut } of frames) {
    expect(cut).toBe('Cut at 44.67 mm');
    expect(ratio).toBeCloseTo(50 / 44.667, 2);
  }
  // The preview of the roll sizes it once it arrives: an edit that moves its content changes the length.
  await page.locator('.elements button[data-id="roll-mark"]').click();
  await page.getByLabel('Y (mm)').fill('20');
  await page.getByLabel('Y (mm)').press('Tab');
  await expect
    .poll(async () => Number((await page.locator('.cut-label').textContent())?.match(/[\d.]+/)?.[0]))
    .toBeLessThan(30);
  // And so does the preview of a fixed cut.
  await page.getByLabel('Editor menus').getByText('Label', { exact: true }).click();
  await page.getByRole('button', { name: 'Media & zones…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Media & zones' });
  await dialog.getByLabel('Length mode').selectOption('fixed');
  await dialog.getByLabel('Cut length (mm)').fill('60');
  await dialog.getByLabel('Cut length (mm)').press('Tab');
  await dialog.getByRole('button', { name: 'Close Media & zones' }).click();
  await expect(page.locator('.cut-label')).toHaveText('Cut at 60.00 mm');
  const box = (await page.locator('.media').boundingBox())!;
  expect(box.width / box.height).toBeCloseTo(50 / 60, 2);
});

test('an empty label switched to fit its content is as long as its margins, and the Media dialog says why', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  await expect(page.locator('.elements button[data-id]')).toHaveCount(0);
  await page.getByLabel('Editor menus').getByText('Label', { exact: true }).click();
  await page.getByRole('button', { name: 'Media & zones…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Media & zones' });
  await dialog.getByLabel('Shape').selectOption('continuous');
  await dialog.getByLabel('Length mode').selectOption('fit-content');
  // The default margins, 2 mm before and 2 mm after, where the label was 0.1 mm or the printer's minimum.
  await expect(dialog.getByLabel('Leading safe margin (mm)')).toHaveValue('2');
  await expect(dialog.getByLabel('Trailing margin (mm)')).toHaveValue('2');
  await expect(dialog.getByText('Calculated length (mm)')).toContainText('4.00', { timeout: 10000 });
  // Said as a status, which a screen reader announces; the Hard range hint, not a note, says that no printer checks it.
  const note = 'This label is empty, so it is as long as its margins.';
  await expect(dialog.getByRole('status').filter({ hasText: note })).toHaveText(note);
  await expect(dialog.getByText('generic export limits until a printer is selected')).toBeVisible();
  await expect(dialog.getByText('Length was checked against generic export limits')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Close Media & zones' }).click();
  await expect(page.locator('.cut-label')).toHaveText('Cut at 4.00 mm');
  const box = (await page.locator('.media').boundingBox())!;
  expect(box.width / box.height).toBeCloseTo(50 / 4, 1);
});

test('Show cut line draws the trim line, takes no undo step, and is not saved with the file', async ({ page }) => {
  // Story E3-14: a view setting. A v6 file has no editor state to keep it in (story E3-23).
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  const undo = page.getByRole('button', { name: 'Undo', exact: true });
  await expect(undo).toBeDisabled();
  await page.getByLabel('Editor menus').getByText('Label', { exact: true }).click();
  await page.getByRole('button', { name: 'Media & zones…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Media & zones' });
  await expect(dialog.getByLabel('Width (mm)')).toHaveValue('50');
  await expect(dialog.getByLabel('Height (mm)')).toHaveValue('30');
  const show = dialog.getByLabel('Show cut line');
  await expect(show).not.toBeChecked();
  await show.check();
  await dialog.getByRole('button', { name: 'Close Media & zones' }).click();
  await expect(page.getByLabel('Trim line')).toBeVisible();
  await expect(undo).toBeDisabled();
  const download = page.waitForEvent('download');
  await page.getByText('File', { exact: true }).click();
  await page.getByRole('button', { name: 'Export flat JSON', exact: true }).click();
  const text = await readFile((await (await download).path())!, 'utf8');
  expect(JSON.parse(text)).toMatchObject({ format: 'makersbrain.studio', version: 6 });
  expect(text).not.toContain('showCutLine');
  // A change to the page itself still is one.
  await page.getByLabel('Editor menus').getByText('Label', { exact: true }).click();
  await page.getByRole('button', { name: 'Media & zones…' }).click();
  await dialog.getByLabel('Bleed (mm)').fill('1');
  await dialog.getByLabel('Bleed (mm)').press('Tab');
  await expect(undo).toBeEnabled();
});

test('Show cut line alone marks the label unsaved, and the autosave does not keep it', async ({ page }) => {
  // Story E3-14: switching it changes no document. Since story E3-23 the browser keeps the v6 document, which has no
  // place for it, so the recovered design shows no trim line.
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  await expect(page.locator('.save-state')).toHaveText('Saved', { timeout: 10000 });
  await page.getByLabel('Editor menus').getByText('Label', { exact: true }).click();
  await page.getByRole('button', { name: 'Media & zones…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Media & zones' });
  await dialog.getByLabel('Show cut line').check();
  await dialog.getByRole('button', { name: 'Close Media & zones' }).click();
  await expect(page.locator('.save-state')).toHaveText('Unsaved changes');
  await expect(page.locator('.save-state')).toHaveText('Saved', { timeout: 10000 });
  await page.reload();
  await expect(page.locator('footer')).toContainText('Recovered autosave', { timeout: 20000 });
  await expect(page.getByLabel('Trim line')).toHaveCount(0);
});
