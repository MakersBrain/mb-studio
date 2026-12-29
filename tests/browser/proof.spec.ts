// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, type Page } from '@playwright/test';
import { test } from './engine-fixture.js';
import { openPanel } from './panels.js';

/**
 * Story E3-44: the status bar's rendering mode is Design or Proof. Proof shows the default profile's output, drawn by
 * the engine's `renderPage`, and allows no edits: the keyboard commands, the pointer tools and the inspector's fields
 * are disabled while it shows.
 */

const modes = (page: Page) => page.getByRole('group', { name: 'Rendering mode' });

/** What an edit would change: each element's box and text, the number of elements, and the selection's size. */
const label = (page: Page) =>
  page.evaluate(() => ({
    elements: [...document.querySelectorAll('.element')].map(
      (element) => `${element.getAttribute('style')} ${element.textContent}`,
    ),
    selection: document.querySelector('.statusbar .selection')?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
  }));

/** Opens the editor with a text element, selected and copied, once the engine is ready. */
async function textOnLabel(page: Page) {
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  await page
    .getByRole('navigation', { name: 'Drawing tools' })
    .getByRole('button', { name: 'Text', exact: true })
    .click();
  await expect(page.locator('.element.selected')).toHaveCount(1);
  await page.getByRole('application', { name: 'Label canvas' }).focus();
  await page.keyboard.press('ControlOrMeta+C');
}

test('the rendering mode is Design or Proof, and Proof shows the default profile', async ({ page }) => {
  await textOnLabel(page);
  const design = modes(page).getByRole('button', { name: 'Design', exact: true });
  const proof = modes(page).getByRole('button', { name: 'Proof', exact: true });
  await expect(design).toHaveAttribute('aria-pressed', 'true');
  await expect(proof).toHaveAttribute('title', "Show the output's proof");
  await proof.click();
  await expect(proof).toHaveAttribute('aria-pressed', 'true');
  // The default label's thermal profile, as the converter names a profile after its page and dpi.
  const raster = page.getByLabel('Proof of Thermal 50 × 30 mm, 203 dpi', { exact: true });
  await expect(raster).toBeAttached({ timeout: 30000 });
  // At the profile's 203 dpi: 50 by 30 mm is 400 by 240 dots.
  await page.getByText('File', { exact: true }).click();
  await page.getByLabel('Editor menus').getByRole('button', { name: 'Proof', exact: true }).click();
  await expect(page.locator('footer')).toContainText('Proof: 400 × 240 dots');
  await design.click();
  await expect(raster).toHaveCount(0);
  await expect(page.locator('.element.text')).toBeVisible();
});

test('without a printing service there is no proof to show', async ({ page }) => {
  // A host that gives the editor no printing services, so it has no engine to draw a proof with.
  await page.goto('/?test-host=services');
  const proof = modes(page).getByRole('button', { name: 'Proof', exact: true });
  await expect(proof).toBeDisabled();
  await expect(proof).toHaveAttribute('title', 'Choose a printer to show the proof');
});

test('in Proof, the keyboard shortcuts, a drag, the drawing tools and the inspector change nothing', async ({
  page,
}) => {
  await textOnLabel(page);
  const before = await label(page);
  expect(before.elements).toHaveLength(1);
  expect(before.selection).toMatch(/^Selection /);
  await modes(page).getByRole('button', { name: 'Proof', exact: true }).click();
  await expect(page.locator('canvas[aria-label^="Proof of "]')).toBeAttached({ timeout: 30000 });

  // The keyboard: delete, nudge, resize, rotate, paste, duplicate by paste, group, undo, and a drawing tool's key.
  const canvas = page.getByRole('application', { name: 'Label canvas' });
  await canvas.focus();
  for (const key of [
    'Delete',
    'Backspace',
    'ArrowRight',
    'Shift+ArrowDown',
    'ControlOrMeta+ArrowRight',
    ']',
    'ControlOrMeta+V',
    'ControlOrMeta+G',
    'ControlOrMeta+Z',
    'r',
  ])
    await page.keyboard.press(key);
  const tools = page.getByRole('navigation', { name: 'Drawing tools' });
  await expect(tools.getByRole('button', { name: 'Rectangle', exact: true })).toHaveAttribute('aria-pressed', 'false');
  expect(await label(page)).toEqual(before);

  // A drag across the label, from the text element's place: it pans the view and moves, draws or selects nothing.
  const box = (await page.locator('.media').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2 + 30, { steps: 5 });
  await page.mouse.up();
  await page.mouse.click(box.x + 10, box.y + 10);
  expect(await label(page)).toEqual(before);

  // The pointer tools are disabled, and the selection's tool bar is gone with the editing layers.
  await expect(tools.getByRole('button', { name: 'Rectangle', exact: true })).toBeDisabled();
  await expect(tools.getByRole('button', { name: 'Text', exact: true })).toBeDisabled();
  await expect(tools.getByRole('button', { name: 'Select', exact: true })).toBeDisabled();
  await expect(
    page.getByRole('group', { name: 'Editor panels' }).getByRole('button', { name: 'Records' }),
  ).toBeEnabled();
  await expect(page.locator('.selection-bar')).toHaveCount(0);

  // The inspector shows the selected text's fields, disabled.
  await openPanel(page, 'Properties');
  const properties = page.locator('#sidebar-panel-properties');
  for (const name of ['Name', 'X (mm)', 'Width', 'Rotation', 'Text'])
    await expect(properties.getByLabel(name, { exact: true })).toBeDisabled();
  expect(await label(page)).toEqual(before);

  // Back in Design, the same keys edit the label again.
  await modes(page).getByRole('button', { name: 'Design', exact: true }).click();
  await expect(properties.getByLabel('X (mm)', { exact: true })).toBeEnabled();
  await expect(tools.getByRole('button', { name: 'Rectangle', exact: true })).toBeEnabled();
  await canvas.focus();
  await page.keyboard.press('ArrowRight');
  await expect.poll(async () => (await label(page)).selection).not.toBe(before.selection);
  await page.keyboard.press('ControlOrMeta+V');
  await expect(page.locator('.element')).toHaveCount(2);
});
