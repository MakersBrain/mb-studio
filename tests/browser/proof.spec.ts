// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from 'node:fs/promises';
import { expect, type Page } from '@playwright/test';
import { test } from './engine-fixture.js';
import { drawShape } from './draw-shape.js';
import { openPanel } from './panels.js';

/**
 * Story E3-44: the status bar's rendering mode is Design or Proof. Proof shows the default profile's output, drawn by
 * the engine's `renderPage`, and allows no edits: the keyboard commands, the pointer tools, the inspector's fields, the
 * menus, the history and the panels change nothing while it shows, and choosing the record shown is the one change.
 */

const modes = (page: Page) => page.getByRole('group', { name: 'Rendering mode' });
const tools = (page: Page) => page.getByRole('navigation', { name: 'Drawing tools' });
const menus = (page: Page) => page.getByLabel('Editor menus');

/** Shows the proof and waits for its raster. */
async function showProof(page: Page) {
  await modes(page).getByRole('button', { name: 'Proof', exact: true }).click();
  await expect(page.locator('canvas[aria-label^="Proof of "]')).toBeAttached({ timeout: 30000 });
}
/** Opens the editor's menu `name` and returns its sheet; `closeMenu` closes it again. */
async function openMenu(page: Page, name: string) {
  await menus(page).getByText(name, { exact: true }).click();
  return menus(page).locator('details[open] .sheet');
}
const closeMenu = (page: Page, name: string) => menus(page).getByText(name, { exact: true }).click();
/** The proof's dark pixels, counted and summed by position, so that two rasters of other text differ. */
const rasterKey = (page: Page) =>
  page.locator('canvas[aria-label^="Proof of "]').evaluate((node) => {
    const canvas = node as HTMLCanvasElement;
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
    let dark = 0;
    let sum = 0;
    for (let index = 0; index < data.length; index += 4)
      if (data[index + 3] > 0 && data[index] < 128) {
        dark++;
        sum = (sum + index) % 1_000_000_007;
      }
    return `${dark}:${sum}`;
  });

/** What an edit would change: each element's box and text, the number of elements, and the selection's size. */
const label = (page: Page) =>
  page.evaluate(() => ({
    elements: [...document.querySelectorAll('.element')].map(
      (element) => `${element.getAttribute('style')} ${element.textContent}`,
    ),
    selection: document.querySelector('.statusbar .selection')?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
  }));

/** Opens the editor once the engine is ready. */
async function openEditor(page: Page) {
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
}
/** Opens the editor with a text element, selected and copied, once the engine is ready. */
async function textOnLabel(page: Page) {
  await openEditor(page);
  await tools(page).getByRole('button', { name: 'Text', exact: true }).click();
  await expect(page.locator('.element.selected')).toHaveCount(1);
  await page.getByRole('application', { name: 'Label canvas' }).focus();
  await page.keyboard.press('ControlOrMeta+C');
}

/**
 * Connects the chosen printer over a stub transport, instead of real hardware, that reports a 62 by 29 mm die-cut
 * label, and waits for the panel to show it.
 */
async function connectPrinter(page: Page) {
  await page.evaluate(() => {
    const reply = new Uint8Array(32);
    reply.set([0x80, 0x20, 0x42]);
    reply[10] = 62;
    reply[11] = 0x0b;
    reply[17] = 29;
    const device = {
      opened: true,
      configuration: {
        interfaces: [
          {
            interfaceNumber: 0,
            alternates: [
              {
                alternateSetting: 0,
                endpoints: [
                  { direction: 'out', type: 'bulk', endpointNumber: 1, packetSize: 64 },
                  { direction: 'in', type: 'bulk', endpointNumber: 2, packetSize: 64 },
                ],
              },
            ],
          },
        ],
      },
      open: async () => {},
      close: async () => {},
      selectConfiguration: async () => {},
      claimInterface: async () => {},
      selectAlternateInterface: async () => {},
      transferOut: async (_endpoint: number, data: ArrayBuffer) => ({ status: 'ok', bytesWritten: data.byteLength }),
      transferIn: async () => ({ status: 'ok', data: new DataView(reply.buffer) }),
    };
    // navigator.usb is a prototype accessor, so it has to be replaced outright.
    Object.defineProperty(navigator, 'usb', { configurable: true, value: { requestDevice: async () => device } });
  });
  await page.getByLabel('Connection').selectOption('usb');
  await page.getByRole('button', { name: 'Connect' }).click();
  await expect(page.locator('.media-summary')).toContainText('62mm x 29mm');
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

test('in Proof, the menus, the history buttons and the Layers panel change nothing', async ({ page }) => {
  await textOnLabel(page);
  await drawShape(page, 'Rectangle');
  await openPanel(page, 'Layers');
  const layers = page.locator('#sidebar-panel-layers');
  const names = () => layers.locator('button.name').allInnerTexts();
  await expect.poll(names).toEqual(['Rectangle', 'Text']);
  await showProof(page);
  const before = await label(page);

  // Edit: what would change the label is disabled; what changes nothing is not.
  const edit = await openMenu(page, 'Edit');
  for (const item of [/^Undo/, /^Redo/, 'Paste', /Group$/, /Ungroup$/, /Delete$/])
    await expect(edit.getByRole('button', { name: item })).toBeDisabled();
  await expect(edit.getByRole('button', { name: 'Select all', exact: true })).toBeEnabled();
  await expect(edit.getByRole('button', { name: 'Copy', exact: true })).toBeEnabled();
  await closeMenu(page, 'Edit');
  // Insert, Arrange and Label's Media & zones; Label's Data stays, to choose the record shown.
  const inserts = await openMenu(page, 'Insert');
  for (const item of ['Text', 'Rectangle', 'Pen'])
    await expect(inserts.getByRole('button', { name: item, exact: true })).toBeDisabled();
  await closeMenu(page, 'Insert');
  const arrange = await openMenu(page, 'Arrange');
  await expect(arrange.getByRole('button', { name: 'Bring to front', exact: true })).toBeDisabled();
  await closeMenu(page, 'Arrange');
  const labelMenu = await openMenu(page, 'Label');
  await expect(labelMenu.getByRole('button', { name: 'Media & zones…', exact: true })).toBeDisabled();
  await expect(labelMenu.getByRole('button', { name: 'Data…', exact: true })).toBeEnabled();
  await closeMenu(page, 'Label');
  // The history buttons, though there is a step to undo.
  const history = page.getByRole('group', { name: 'History' });
  await expect(history.getByRole('button', { name: 'Undo' })).toBeDisabled();
  await expect(history.getByRole('button', { name: 'Redo' })).toBeDisabled();
  await expect(page.getByLabel('Document title', { exact: true })).not.toBeEditable();

  // Layers: the keys that reorder and rename do nothing, and the row's edits are disabled.
  await layers.locator('button.name').first().focus();
  await page.keyboard.press('Alt+ArrowDown');
  await page.keyboard.press('F2');
  await expect(layers.getByLabel('Rename layer')).toHaveCount(0);
  await expect(layers.getByRole('button', { name: 'Hide' }).first()).toBeDisabled();
  await expect(layers.getByRole('button', { name: 'Lower' }).first()).toBeDisabled();
  await expect(layers.getByRole('button', { name: '+ Group' })).toBeDisabled();
  expect(await names()).toEqual(['Rectangle', 'Text']);
  // Select all still selects, and nothing it could delete is offered.
  await page.getByRole('application', { name: 'Label canvas' }).focus();
  await page.keyboard.press('ControlOrMeta+A');
  await expect(page.locator('.element.selected')).toHaveCount(2);
  const selected = await openMenu(page, 'Edit');
  await expect(selected.getByRole('button', { name: /Delete$/ })).toBeDisabled();
  await closeMenu(page, 'Edit');
  expect((await label(page)).elements).toEqual(before.elements);

  // Back in Design, the same controls edit.
  await modes(page).getByRole('button', { name: 'Design', exact: true }).click();
  await expect(history.getByRole('button', { name: 'Undo' })).toBeEnabled();
  await layers.locator('button.name').first().focus();
  await page.keyboard.press('Alt+ArrowDown');
  await expect.poll(names).toEqual(['Text', 'Rectangle']);
});

test('Proof puts an armed tool away and arms none', async ({ page }) => {
  await openEditor(page);
  const rectangle = tools(page).getByRole('button', { name: 'Rectangle', exact: true });
  const pen = tools(page).getByRole('button', { name: 'Pen', exact: true });
  await rectangle.click();
  await expect(rectangle).toHaveAttribute('aria-pressed', 'true');
  await showProof(page);
  await expect(rectangle).toHaveAttribute('aria-pressed', 'false');
  await modes(page).getByRole('button', { name: 'Design', exact: true }).click();
  await expect(rectangle).toHaveAttribute('aria-pressed', 'false');
  // The Insert menu's Pen arms the pen in Design, and Proof puts it away and offers it no more.
  const insert = await openMenu(page, 'Insert');
  await insert.getByRole('button', { name: 'Pen', exact: true }).click();
  await expect(pen).toHaveAttribute('aria-pressed', 'true');
  await showProof(page);
  await expect(pen).toHaveAttribute('aria-pressed', 'false');
  const again = await openMenu(page, 'Insert');
  await expect(again.getByRole('button', { name: 'Pen', exact: true })).toBeDisabled();
  await closeMenu(page, 'Insert');
  await page.keyboard.press('p');
  await expect(pen).toHaveAttribute('aria-pressed', 'false');
  await modes(page).getByRole('button', { name: 'Design', exact: true }).click();
  await expect(pen).toHaveAttribute('aria-pressed', 'false');
});

test('an asset dropped on the page in Proof places nothing, and no import is placed', async ({ page }) => {
  await openEditor(page);
  await showProof(page);
  await openPanel(page, 'Assets');
  const chooser = page.locator('#sidebar-panel-assets .asset-chooser');
  await chooser.getByLabel('Asset source', { exact: true }).selectOption('browser');
  const tile = chooser.getByRole('button', { name: /^Synthetic plus,/ });
  const media = page.locator('.media');
  // Picked, it is offered with no Insert.
  await tile.click();
  await expect(
    chooser.getByRole('group', { name: 'Chosen asset' }).getByRole('button', { name: 'Insert', exact: true }),
  ).toBeDisabled();
  await tile.dragTo(media);
  await page.waitForTimeout(1000);
  await expect(page.locator('.element')).toHaveCount(0);
  // An imported image or font would be placed on the label, so those imports are disabled; a collection is not.
  const imports = page.locator('#sidebar-panel-assets .asset-import');
  await imports.getByText('Import files', { exact: true }).click();
  await expect(imports.getByLabel('Image/SVG/PDF', { exact: true })).toBeDisabled();
  await expect(imports.getByLabel('Font', { exact: true })).toBeDisabled();
  await expect(imports.getByLabel('Private .mb-assets', { exact: true })).toBeEnabled();
  // In Design the same drop places the graphic, and the imports are enabled.
  await modes(page).getByRole('button', { name: 'Design', exact: true }).click();
  await expect(imports.getByLabel('Image/SVG/PDF', { exact: true })).toBeEnabled();
  await tile.dragTo(media);
  await expect(page.locator('.element.svg')).toHaveCount(1);
});

test('in Proof, choosing another record shows it, and the records cannot be edited', async ({ page }) => {
  await openEditor(page);
  await tools(page).getByRole('button', { name: 'Text', exact: true }).click();
  const text = page.locator('#sidebar-panel-properties').getByLabel('Text', { exact: true });
  await text.fill('{{name}}');
  await text.press('Tab');
  await openPanel(page, 'Records');
  const panel = page.locator('#sidebar-panel-data');
  await panel
    .locator('input[type=file]')
    .setInputFiles({ name: 'items.csv', mimeType: 'text/csv', buffer: Buffer.from('name\nJam\nTea\n') });
  await expect(page.locator('.element.text span.text-body')).toHaveText('Jam');
  await showProof(page);
  await expect.poll(async () => (await rasterKey(page)).split(':')[0]).not.toBe('0');
  // Let the proof settle on record 1.
  await page.waitForTimeout(500);
  const first = await rasterKey(page);

  // The sheet is read only, and its edits are disabled.
  const sheet = panel.getByRole('table', { name: 'Data records' });
  await expect(sheet.getByRole('textbox', { name: 'name, row 1' })).not.toBeEditable();
  await expect(panel.getByRole('button', { name: 'Add row' })).toBeDisabled();
  await expect(panel.getByRole('button', { name: 'Delete row 1' })).toBeDisabled();
  await expect(panel.getByRole('button', { name: 'Clear data' })).toBeDisabled();

  // Choosing record 2 shows it in the proof.
  await panel.getByRole('button', { name: 'Preview record 2' }).click();
  await expect(panel.getByRole('button', { name: 'Preview record 2' })).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => rasterKey(page), { timeout: 20000 }).not.toBe(first);
  // And choosing record 1 again shows the first proof again.
  await panel.getByRole('button', { name: 'Preview record 1' }).click();
  await expect.poll(() => rasterKey(page), { timeout: 20000 }).toBe(first);

  // Back in Design, the records edit again.
  await modes(page).getByRole('button', { name: 'Design', exact: true }).click();
  await expect(sheet.getByRole('textbox', { name: 'name, row 1' })).toBeEditable();
});

test('Proof left on holds no edit of the Review page, whose copies change the total', async ({ page }) => {
  await openEditor(page);
  const workspace = page.getByRole('group', { name: 'Workspace' });
  await workspace.getByRole('button', { name: 'Data', exact: true }).click();
  await page.locator('input[aria-label="Data file"]').setInputFiles({
    name: 'quantities.tsv',
    mimeType: 'text/tab-separated-values',
    buffer: Buffer.from('Product\tQuantity\nA\t2\nB\t3\n'),
  });
  await page.getByRole('button', { name: /^Select all/ }).click();
  await page.getByRole('button', { name: 'Choose template', exact: true }).click();
  await page.getByLabel('Quantity column').selectOption('Quantity');
  await page.getByRole('button', { name: /^Use 2 rows$/ }).click();
  await showProof(page);
  await workspace.getByRole('button', { name: 'Review 5 labels' }).click();
  // The working copy's editor is hidden under Review, as any other is.
  await expect(page.locator('.design')).toBeHidden();
  await page.getByLabel('Copies for record 1').fill('7');
  await expect(
    page.getByRole('group', { name: 'Workspace' }).getByRole('button', { name: 'Review 10 labels' }),
  ).toBeVisible();
  // Back in the editor, the Proof still shows and holds edits back; in Design the change can be undone.
  await page.getByRole('button', { name: 'Back to Design' }).click();
  const undo = page.getByRole('group', { name: 'History' }).getByRole('button', { name: 'Undo' });
  await expect(modes(page).getByRole('button', { name: 'Proof', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(undo).toBeDisabled();
  await modes(page).getByRole('button', { name: 'Design', exact: true }).click();
  await undo.click();
  await expect(workspace.getByRole('button', { name: 'Review 5 labels' })).toBeVisible();
});

test('the media a printer reports in Proof is set once Design shows', async ({ page }) => {
  await openEditor(page);
  await openPanel(page, 'Printer');
  await page.getByLabel('Printer model').selectOption('ql-1110nwb');
  await showProof(page);
  const raster = page.locator('canvas[aria-label^="Proof of "]');
  const named = await raster.getAttribute('aria-label');
  await connectPrinter(page);
  // The proof keeps the label's size while it shows.
  await page.waitForTimeout(500);
  await expect(page.locator('footer')).not.toContainText('Label media set to');
  await expect(raster).toHaveAttribute('aria-label', named!);
  // Design lets edits through, and the reported media is set then.
  await modes(page).getByRole('button', { name: 'Design', exact: true }).click();
  await expect(page.locator('footer')).toContainText('Label media set to 62 × 29 mm');
  await menus(page).getByText('Label', { exact: true }).click();
  await menus(page).getByRole('button', { name: 'Media & zones…' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('width')).toHaveValue('62');
  await expect(dialog.getByLabel('height')).toHaveValue('29');
});

test('the media a printer reports in Proof is not set on a design opened before Design shows', async ({ page }) => {
  await openEditor(page);
  await openPanel(page, 'Printer');
  await page.getByLabel('Printer model').selectOption('ql-1110nwb');
  await showProof(page);
  await connectPrinter(page);
  // Another design, 30 by 20 mm, opens while the proof shows: the media was reported to the one it replaced.
  const fixture = await readFile(new URL('../fixtures/product-label.mbs.json', import.meta.url));
  await page
    .locator('input[type=file][accept*=".mbs.json"]')
    .setInputFiles({ name: 'other.mbs.json', mimeType: 'application/json', buffer: fixture });
  await expect(page.locator('footer')).toContainText('Opened');
  await expect(page.getByTitle('Label media')).toContainText('30 × 20 mm');
  await modes(page).getByRole('button', { name: 'Design', exact: true }).click();
  // Design lets edits through, and the design opened keeps its own size.
  await page.waitForTimeout(500);
  await expect(page.locator('footer')).not.toContainText('Label media set to');
  await expect(page.getByTitle('Label media')).toContainText('30 × 20 mm');
});
