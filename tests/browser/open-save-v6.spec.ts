// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from 'node:fs/promises';
import { deflateSync } from 'node:zlib';
import { expect, test, type Page } from '@playwright/test';
import { canonicalDocument, canonicalJson } from '../../packages/studio-editor/src/model/canonical.js';
import type { StudioDocument } from '../../packages/studio-editor/src/model/generated.js';
import { sdkText } from '../../packages/studio-editor/tests/helpers/package/sdk.js';
import { drawShape } from './draw-shape.js';
import { openPanel } from './panels.js';

/**
 * Story E3-23: the editor opens and saves v6 files. Save writes a Studio design (`.mbs`, a package) unless the design
 * came from a flat file (`.mbs.json`), which it saves back as one, under its name and through its file handle. A file
 * with more than the editor shows opens on its first page and saves the rest back as it was; a design without a thermal
 * output cannot be printed on a label printer. A v5 file does not open, and says why.
 */

/** The no-thermal-output sentence (`NO_THERMAL_OUTPUT`, packages/studio-editor/src/formats/studio-file.ts). */
const NO_THERMAL_OUTPUT =
  'This design has no thermal output. Its other outputs are kept and saved with it. It cannot be printed on a label printer yet.';
const morePages = (pages: number) => `Showing page 1 of ${pages}. The other pages are kept and saved with the design.`;

/** A PNG of `width` by `height` grey pixels of `shade`. */
function png(width: number, height: number, shade: number) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (bytes: Buffer) => {
    let c = 0xffffffff;
    for (const byte of bytes) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([length, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 0;
  const rows = Buffer.alloc((width + 1) * height, shade);
  for (let row = 0; row < height; row++) rows[row * (width + 1)] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

async function fileAction(page: Page, name: string) {
  await page.getByLabel('Editor menus').getByText('File', { exact: true }).click();
  await page.getByLabel('Editor menus').getByRole('button', { name, exact: true }).click();
}
/** Opens `buffer` as the file `name` through the File menu's Upload. */
async function upload(page: Page, name: string, buffer: Buffer) {
  await page.locator('input[type=file][accept*=".mbs.json"]').setInputFiles({ name, mimeType: '', buffer });
}
/** The text of the flat file Export flat JSON downloads. */
async function exportFlat(page: Page) {
  const download = page.waitForEvent('download');
  await fileAction(page, 'Export flat JSON');
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/\.mbs\.json$/);
  await expect(page.locator('footer')).toContainText('Exported flat JSON.');
  return readFile((await file.path())!, 'utf8');
}

test.beforeEach(async ({ page }) => {
  // Without the File System Access API, Save downloads.
  await page.addInitScript(() => Object.defineProperty(window, 'showSaveFilePicker', { value: undefined }));
});

test('a design made in Studio saves as a .mbs that opens again with the same document and resources', async ({
  page,
}) => {
  test.slow();
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  await page.getByLabel('Document title', { exact: true }).fill('Made here');
  await page.getByLabel('Document title', { exact: true }).press('Enter');
  await drawShape(page, 'Rectangle');
  await openPanel(page, 'Assets');
  await page
    .locator('input[type=file][accept*="image"]')
    .first()
    .setInputFiles({ name: 'mark.png', mimeType: 'image/png', buffer: png(24, 16, 40) });
  await expect(page.locator('.element.image')).toHaveCount(1);
  const before = await exportFlat(page);
  expect(JSON.parse(before).resources).toHaveLength(1);

  const download = page.waitForEvent('download');
  await fileAction(page, 'Save');
  const saved = await download;
  expect(saved.suggestedFilename()).toBe('Made here.mbs');
  const bytes = await readFile((await saved.path())!);
  // A ZIP archive.
  expect(bytes.subarray(0, 4)).toEqual(Buffer.from([0x50, 0x4b, 0x03, 0x04]));

  // Another page opens it: the same canonical document, its resource's bytes with it.
  const other = await page.context().newPage();
  await other.goto('/');
  await expect(other.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  await upload(other, 'Made here.mbs', bytes);
  await expect(other.locator('footer')).toContainText('Opened Made here', { timeout: 20000 });
  await expect(other.locator('.element.image')).toHaveCount(1);
  expect(await exportFlat(other)).toBe(before);
});

test('a flat file opened and saved keeps its name, and its handle while the file is unchanged', async ({ page }) => {
  const fixture = await readFile(
    new URL('../../packages/studio-editor/tests/fixtures/sdk-v5-text.mbs.json', import.meta.url),
    'utf8',
  );
  // The download fallback: the file's own name.
  await page.goto('/');
  await upload(page, 'Shelf tags.mbs.json', Buffer.from(fixture));
  await expect(page.locator('footer')).toContainText('Opened SDK compatibility');
  const download = page.waitForEvent('download');
  await fileAction(page, 'Save');
  const saved = await download;
  expect(saved.suggestedFilename()).toBe('Shelf tags.mbs.json');
  expect(JSON.parse(await readFile((await saved.path())!, 'utf8'))).toMatchObject({ version: 6 });

  // With a file handle from the open picker: Save writes through it, without asking where.
  const picked = await page.context().newPage();
  await picked.addInitScript((source) => {
    // The file's time, which another program saving over it changes.
    const state = { writes: [] as string[], savePickers: 0, modified: 1 };
    Object.assign(window, { pickedFile: state });
    const handle = {
      kind: 'file',
      name: 'Picked.mbs.json',
      getFile: async () =>
        new File([source], 'Picked.mbs.json', { type: 'application/json', lastModified: state.modified }),
      createWritable: async () => ({
        write: async (contents: Blob | string) =>
          void state.writes.push(typeof contents === 'string' ? contents : await contents.text()),
        close: async () => {},
      }),
    };
    Object.defineProperty(window, 'showOpenFilePicker', { configurable: true, value: async () => [handle] });
    Object.defineProperty(window, 'showSaveFilePicker', {
      configurable: true,
      value: async () => {
        state.savePickers++;
        throw new DOMException('No picker in this test.', 'AbortError');
      },
    });
  }, fixture);
  await picked.goto('/');
  await fileAction(picked, 'Open picker');
  await expect(picked.locator('footer')).toContainText('Opened SDK compatibility');
  await picked.getByLabel('Document title', { exact: true }).fill('Picked again');
  await picked.getByLabel('Document title', { exact: true }).press('Enter');
  await fileAction(picked, 'Save');
  const state = () =>
    picked.evaluate(() => Reflect.get(window, 'pickedFile') as { writes: string[]; savePickers: number });
  await expect.poll(async () => (await state()).writes.length).toBe(1);
  expect((await state()).savePickers).toBe(0);
  expect(JSON.parse((await state()).writes[0])).toMatchObject({ version: 6, title: 'Picked again' });
  // Another program saves over the file: Save asks where, rather than write over its changes.
  await picked.evaluate(() => void ((Reflect.get(window, 'pickedFile') as { modified: number }).modified = 2));
  await fileAction(picked, 'Save');
  await expect.poll(async () => (await state()).savePickers).toBe(1);
  expect((await state()).writes).toHaveLength(1);
});

for (const name of ['leaflet-a5', 'shape-sampler-sheets', 'sticker-print-and-cut'])
  test(`${name} opens on its first page and saves back its other pages and outputs as they were`, async ({ page }) => {
    const text = sdkText(`fixtures/v6/valid/${name}.json`);
    const source = canonicalDocument(JSON.parse(text) as StudioDocument);
    await page.goto('/');
    await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
    await upload(page, `${name}.mbs.json`, Buffer.from(text));
    // None of the three has a thermal output; two have a second page.
    const notices = [
      ...(source.pages.length > 1 ? [morePages(source.pages.length)] : []),
      ...(source.outputs.some((output) => output.kind === 'thermal') ? [] : [NO_THERMAL_OUTPUT]),
    ];
    expect(notices).toContain(NO_THERMAL_OUTPUT);
    await expect(page.locator('footer')).toContainText(`Opened ${source.title}. ${notices.join(' ')}`);
    // Print is disabled, and says why.
    const print = page.locator('.appbar, header').getByRole('button', { name: 'Print', exact: true }).first();
    await expect(print).toBeDisabled();
    await expect(print).toHaveAttribute('title', NO_THERMAL_OUTPUT);
    const saved = JSON.parse(await exportFlat(page)) as StudioDocument;
    expect(canonicalJson(saved.pages)).toBe(canonicalJson(source.pages));
    expect(canonicalJson(saved.outputs)).toBe(canonicalJson(source.outputs));
  });

test('a v5 file does not open, says why, and leaves the open design as it was', async ({ page }) => {
  const fixture = await readFile(
    new URL('../../packages/studio-editor/tests/fixtures/sdk-v5-text.mbs.json', import.meta.url),
  );
  // A v5 file as the editor saved it before story E3-23, unconverted.
  const older = await readFile(
    new URL('../../packages/studio-editor/tests/fixtures/older-paints.mbs.json', import.meta.url),
  );
  expect(JSON.parse(older.toString())).toMatchObject({ version: 5 });
  await page.goto('/');
  await upload(page, 'fixture.mbs.json', fixture);
  await expect(page.locator('footer')).toContainText('Opened SDK compatibility');
  await expect(page.locator('.elements button[data-id]')).toHaveCount(1);
  await upload(page, 'older-paints.mbs.json', older);
  await expect(page.locator('footer')).toContainText(
    'older-paints.mbs.json uses an older Studio format and cannot be opened.',
  );
  await expect(page.getByLabel('Document title', { exact: true })).toHaveValue('SDK compatibility');
  await expect(page.locator('.elements button[data-id]')).toHaveCount(1);
  await expect(page.locator('.elements button[data-id="text-1"]')).toBeVisible();
});
