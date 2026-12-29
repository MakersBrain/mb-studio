// SPDX-License-Identifier: AGPL-3.0-or-later
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import { chromium, expect, test, type BrowserContext, type Page } from '@playwright/test';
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

const root = fileURLToPath(new URL('../../', import.meta.url));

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

/** An RGB PNG of `width` by `height` pixels of noise from `seed`, stored, so that it takes 3 bytes a pixel. */
function noisePng(width: number, height: number, seed: number) {
  const stride = width * 3 + 1;
  const rows = Buffer.alloc(stride * height);
  let state = seed >>> 0 || 1;
  for (let at = 0; at < rows.length; at++) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    rows[at] = at % stride === 0 ? 0 : state & 255;
  }
  const base = png(1, 1, 0);
  // `png`'s chunks, with an RGB header and these rows.
  const crc = (bytes: Buffer) => {
    let c = 0xffffffff;
    for (const byte of bytes) {
      c ^= byte;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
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
  header[9] = 2;
  return Buffer.concat([
    base.subarray(0, 8),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows, { level: 0 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

async function fileAction(page: Page, name: string) {
  await page.getByLabel('Editor menus').getByText('File', { exact: true }).click();
  await page.getByLabel('Editor menus').getByRole('button', { name, exact: true }).click();
}
/** The status line's message alone: the footer without its online state and its build. */
function statusLine(page: Page) {
  return page.locator('footer').evaluate((footer) => {
    const copy = footer.cloneNode(true) as HTMLElement;
    copy.querySelector('.build')?.remove();
    return copy
      .textContent!.replace(/\s+/g, ' ')
      .trim()
      .replace(/^[^·]*· /, '');
  });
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

test('a flat file opened and saved keeps its name, and asks before saving over a file changed since', async ({
  page,
}) => {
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

  // With a file handle from the open picker: Save writes through it, without asking where. Each handle gives back
  // what was last written to it, with a time that each write moves; the save picker records what it is asked.
  const picked = await page.context().newPage();
  await picked.addInitScript((source) => {
    type Disk = { bytes: string; modified: number };
    const files: Record<string, Disk> = {};
    const state = {
      files,
      writes: [] as { name: string; text: string }[],
      pickers: [] as { suggestedName: string; types: string[]; startIn?: string }[],
    };
    Object.assign(window, { pickedFile: state });
    const handleFor = (name: string, bytes: string) => {
      files[name] = { bytes, modified: 1 };
      return {
        kind: 'file',
        name,
        getFile: async () =>
          new File([files[name].bytes], name, { type: 'application/json', lastModified: files[name].modified }),
        createWritable: async () => {
          const parts: string[] = [];
          return {
            write: async (contents: Blob | string) =>
              void parts.push(typeof contents === 'string' ? contents : await contents.text()),
            close: async () => {
              files[name] = { bytes: parts.join(''), modified: files[name].modified + 1 };
              state.writes.push({ name, text: files[name].bytes });
            },
            abort: async () => {},
          };
        },
      };
    };
    const handle = handleFor('Picked.mbs.json', source);
    Object.defineProperty(window, 'showOpenFilePicker', { configurable: true, value: async () => [handle] });
    Object.defineProperty(window, 'showSaveFilePicker', {
      configurable: true,
      value: async (options: {
        suggestedName: string;
        types: { description: string }[];
        startIn?: { name: string };
      }) => {
        state.pickers.push({
          suggestedName: options.suggestedName,
          types: options.types.map((type) => type.description),
          ...(options.startIn && { startIn: options.startIn.name }),
        });
        return handleFor(options.suggestedName, '');
      },
    });
  }, fixture);
  type Picked = {
    writes: { name: string; text: string }[];
    pickers: { suggestedName: string; types: string[]; startIn?: string }[];
  };
  const state = () => picked.evaluate(() => Reflect.get(window, 'pickedFile') as Picked);
  /** Another program saves over the file: its time moves, and its bytes change where `bytes` is true. */
  const outsideChange = (bytes: boolean) =>
    picked.evaluate((bytes) => {
      const disk = (Reflect.get(window, 'pickedFile') as { files: Record<string, { bytes: string; modified: number }> })
        .files['Picked.mbs.json'];
      disk.modified += 5;
      if (bytes) disk.bytes += '\n';
    }, bytes);
  await picked.goto('/');
  await fileAction(picked, 'Open picker');
  await expect(picked.locator('footer')).toContainText('Opened SDK compatibility');
  await picked.getByLabel('Document title', { exact: true }).fill('Picked again');
  await picked.getByLabel('Document title', { exact: true }).press('Enter');
  await fileAction(picked, 'Save');
  await expect.poll(async () => (await state()).writes.length).toBe(1);
  expect((await state()).pickers).toEqual([]);
  expect((await state()).writes[0].name).toBe('Picked.mbs.json');
  expect(JSON.parse((await state()).writes[0].text)).toMatchObject({ version: 6, title: 'Picked again' });

  // A sync client moves the time and leaves the bytes: Save writes without asking.
  await outsideChange(false);
  await fileAction(picked, 'Save');
  await expect.poll(async () => (await state()).writes.length).toBe(2);
  const question = picked.getByRole('dialog', { name: 'Save' });
  await expect(question).toBeHidden();

  // Another program saves other bytes over it: Save writes nothing and asks (question 20).
  await outsideChange(true);
  await fileAction(picked, 'Save');
  await expect(question).toContainText(
    'Picked.mbs.json has changed since you opened or last saved it here. Replace it with this design and lose those changes, or save this design as a new file?',
  );
  await expect(question.getByRole('button', { name: 'Save as…' })).toBeFocused();
  // Tab keeps to the dialog: its close button, then the three answers.
  const focused: string[] = [];
  for (let at = 0; at < 4; at++) {
    await picked.keyboard.press('Tab');
    focused.push(
      await picked.evaluate(
        () => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent ?? '',
      ),
    );
  }
  expect(focused).toEqual(['Close Save', 'Cancel', 'Replace', 'Save as…']);
  // Escape writes nothing and opens no picker; the next Save asks again.
  await picked.keyboard.press('Escape');
  await expect(question).toBeHidden();
  expect((await state()).writes).toHaveLength(2);
  expect((await state()).pickers).toEqual([]);
  await fileAction(picked, 'Save');
  await expect(question).toBeVisible();
  // Replace: one write over the file, and the next Save writes without asking.
  await question.getByRole('button', { name: 'Replace' }).click();
  await expect.poll(async () => (await state()).writes.length).toBe(3);
  expect((await state()).writes[2].name).toBe('Picked.mbs.json');
  await expect(picked.locator('footer')).toContainText('Saved');
  await fileAction(picked, 'Save');
  await expect.poll(async () => (await state()).writes.length).toBe(4);
  await expect(question).toBeHidden();

  // Save as…: one picker in the file's folder, suggesting a copy; the design saves to the copy from then on.
  await outsideChange(true);
  await fileAction(picked, 'Save');
  await question.getByRole('button', { name: 'Save as…' }).click();
  await expect.poll(async () => (await state()).writes.length).toBe(5);
  expect((await state()).pickers).toEqual([
    {
      suggestedName: 'Picked copy.mbs.json',
      types: ['MakersBrain Studio flat file', 'MakersBrain Studio design'],
      startIn: 'Picked.mbs.json',
    },
  ]);
  expect((await state()).writes[4].name).toBe('Picked copy.mbs.json');
  await fileAction(picked, 'Save');
  await expect.poll(async () => (await state()).writes.length).toBe(6);
  expect((await state()).writes[5].name).toBe('Picked copy.mbs.json');
  expect((await state()).pickers).toHaveLength(1);
  await expect(question).toBeHidden();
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

test('a design without a thermal output prints on no label printer, while its batch PDF and label sheet export', async ({
  page,
}) => {
  test.slow();
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  await upload(page, 'sticker.mbs.json', Buffer.from(sdkText('fixtures/v6/valid/sticker-print-and-cut.json')));
  await expect(page.locator('footer')).toContainText(NO_THERMAL_OUTPUT);
  const menus = page.getByLabel('Editor menus');
  // The Print menu's print of the current label, with the reason as its title.
  await menus.getByText('Print', { exact: true }).click();
  const current = menus.getByRole('button', { name: /current label via/ });
  await expect(current).toBeDisabled();
  await expect(current).toHaveAttribute('title', NO_THERMAL_OUTPUT);
  // Batch printing… opens; Print batch is disabled, says why beside it, and the batch PDF still exports.
  await expect(menus.getByRole('button', { name: 'Batch printing…' })).toBeEnabled();
  await menus.getByRole('button', { name: 'Batch printing…' }).click();
  const batch = page.getByRole('tabpanel', { name: 'Print labels' });
  await expect(batch.getByRole('button', { name: 'Print batch' })).toBeDisabled();
  await expect(batch.getByRole('button', { name: 'Print batch' })).toHaveAttribute('title', NO_THERMAL_OUTPUT);
  await expect(batch.getByText(NO_THERMAL_OUTPUT)).toBeVisible();
  await expect(batch.getByRole('button', { name: 'Export batch PDF' })).toBeEnabled();
  // Label sheet… opens, and its PDF, for an office printer, downloads.
  await page.getByRole('group', { name: 'Workspace' }).getByRole('button', { name: 'Design' }).first().click();
  await menus.getByText('Print', { exact: true }).click();
  await expect(menus.getByRole('button', { name: 'Label sheet…' })).toBeEnabled();
  await menus.getByRole('button', { name: 'Label sheet…' }).click();
  const sheet = page.getByRole('tabpanel', { name: 'Label sheet' });
  // A grid of the sticker's 70 × 70 mm labels that fits on A4.
  await sheet.getByRole('combobox', { name: 'Label sheet' }).selectOption({ label: 'Custom grid…' });
  await sheet.getByRole('spinbutton', { name: 'Rows', exact: true }).fill('3');
  await sheet.getByRole('spinbutton', { name: 'Columns', exact: true }).fill('2');
  await expect(sheet.getByRole('button', { name: 'Export sheet PDF' })).toBeEnabled({ timeout: 20000 });
  const pending = page.waitForEvent('download');
  await sheet.getByRole('button', { name: 'Export sheet PDF' }).click();
  const download = await pending;
  expect(download.suggestedFilename()).toBe('label-sheet.pdf');
  expect((await readFile((await download.path())!)).subarray(0, 4).toString()).toBe('%PDF');
});

test('Print batch is disabled by the thermal rule alone, for a design with records and a printer', async ({ page }) => {
  test.slow();
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  const text = sdkText('fixtures/v6/valid/price-tags-batch.json');
  const source = JSON.parse(text) as StudioDocument;
  expect(source.data?.records.length).toBeGreaterThan(0);
  expect(source.outputs.map((output) => output.kind)).toContain('thermal');
  const menus = page.getByLabel('Editor menus');
  const batch = page.getByRole('tabpanel', { name: 'Print labels' });
  const printBatch = batch.getByRole('button', { name: 'Print batch' });
  /** Opens `document` as a flat file, then its Batch printing… panel, from the Design workspace. */
  const openBatch = async (name: string, document: string) => {
    await page.getByRole('group', { name: 'Workspace' }).getByRole('button', { name: 'Design' }).first().click();
    await upload(page, name, Buffer.from(document));
    await expect(page.locator('footer')).toContainText(`Opened ${source.title}`);
    await menus.getByText('Print', { exact: true }).click();
    await menus.getByRole('button', { name: 'Batch printing…' }).click();
    // Its records, and a printer on a route, which the panel names.
    await expect(batch.getByText(`${source.data!.records.length} selected`)).toBeVisible();
    await expect(batch.getByText('Brother QL-1110NWB · MakersBrain local printer service')).toBeVisible();
  };
  // A label printer on the default route, chosen in the app bar.
  const model = page.getByRole('combobox', { name: 'Printer model', exact: true }).first();
  await model.focus();
  await model.selectOption('ql-1110nwb');
  // With its thermal output, the records print on the printer.
  await openBatch('price-tags.mbs.json', text);
  await expect(printBatch).toBeEnabled({ timeout: 20000 });
  await expect(printBatch).not.toHaveAttribute('title', NO_THERMAL_OUTPUT);
  // The same design without it: the same records and printer, and only the thermal rule disables Print batch.
  const withoutThermal = { ...source, outputs: source.outputs.filter((output) => output.kind !== 'thermal') };
  await openBatch('price-tags-sheet.mbs.json', JSON.stringify(withoutThermal));
  await expect(page.locator('footer')).toContainText(NO_THERMAL_OUTPUT);
  await expect(printBatch).toBeDisabled();
  await expect(printBatch).toHaveAttribute('title', NO_THERMAL_OUTPUT);
  await expect(batch.getByText(NO_THERMAL_OUTPUT)).toBeVisible();
  await expect(batch.getByRole('button', { name: 'Export batch PDF' })).toBeEnabled();
});

test(
  'Print label in the Direct print panel is disabled for a design without a thermal output',
  { tag: '@direct-print' },
  async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
    await openPanel(page, 'Printer');
    await page.getByLabel('Printer model').selectOption('ql-1110nwb');
    // A QL-1110NWB with a 62 mm roll, which answers each status request.
    await page.evaluate(() => {
      const replies: Uint8Array<ArrayBuffer>[] = [];
      const report = () => {
        const reply = new Uint8Array(32);
        reply.set([0x80, 0x20, 0x42]);
        reply[10] = 62;
        reply[11] = 0x0b;
        reply[17] = 29;
        replies.push(reply);
      };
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
                    { endpointNumber: 2, direction: 'out', type: 'bulk', packetSize: 64 },
                    { endpointNumber: 1, direction: 'in', type: 'bulk', packetSize: 64 },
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
        transferOut: async (_endpoint: number, data: ArrayBuffer) => {
          const bytes = new Uint8Array(data);
          if (bytes.length === 3 && bytes[0] === 0x1b && bytes[1] === 0x69 && bytes[2] === 0x53) report();
          return { status: 'ok', bytesWritten: bytes.length };
        },
        transferIn: async () => {
          while (!replies.length) await new Promise((done) => setTimeout(done, 5));
          return { status: 'ok', data: new DataView(replies.shift()!.buffer) };
        },
      };
      Object.defineProperty(navigator, 'usb', { configurable: true, value: { requestDevice: async () => device } });
    });
    await page.getByLabel('Connection').selectOption('usb');
    await page.getByRole('button', { name: 'Connect' }).click();
    await expect(page.getByRole('button', { name: 'Disconnect' })).toBeVisible();
    const printLabel = page.getByRole('button', { name: 'Print label' });
    // The default design has a thermal output: the connected printer prints it.
    await expect(printLabel).toBeEnabled({ timeout: 20000 });
    await upload(page, 'sticker.mbs.json', Buffer.from(sdkText('fixtures/v6/valid/sticker-print-and-cut.json')));
    await expect(page.locator('footer')).toContainText(NO_THERMAL_OUTPUT);
    await expect(printLabel).toBeDisabled();
    await expect(printLabel).toHaveAttribute('title', NO_THERMAL_OUTPUT);
    await expect(page.getByRole('button', { name: 'Disconnect' })).toBeVisible();
  },
);

test('a flat file grown past 16 MiB asks before any save picker, and Save as .mbs opens one with its name', async ({
  page,
}) => {
  test.setTimeout(300000);
  // A flat file of 15 MiB: a v6 fixture whose image is a picture of noise.
  const big = noisePng(2000, 2010, 23);
  const sha256 = createHash('sha256').update(big).digest('hex');
  const fixture = sdkText('fixtures/v6/valid/label-thermal.json');
  const logo = (JSON.parse(fixture) as StudioDocument).resources![0].sha256;
  const file = JSON.parse(fixture.replaceAll(logo, sha256)) as StudioDocument;
  file.title = 'Grown';
  Object.assign(file.resources![0], { name: 'noise.png', byteLength: big.length, dataBase64: big.toString('base64') });
  const text = Buffer.from(JSON.stringify(file));
  expect(text.length).toBeLessThan(16 * 1024 * 1024);
  // A save picker that records what it is asked, and the files it gives.
  const grown = await page.context().newPage();
  await grown.addInitScript(() => {
    const state = { pickers: [] as string[], writes: [] as { name: string; size: number; head: number[] }[] };
    Object.assign(window, { savePicker: state });
    Object.defineProperty(window, 'showSaveFilePicker', {
      configurable: true,
      value: async ({ suggestedName }: { suggestedName: string }) => {
        state.pickers.push(suggestedName);
        return {
          kind: 'file',
          name: suggestedName,
          getFile: async () => new File([], suggestedName, { lastModified: 1 }),
          createWritable: async () => {
            const parts: Blob[] = [];
            return {
              write: async (data: Blob | string) => void parts.push(new Blob([data])),
              close: async () => {
                const bytes = new Uint8Array(await new Blob(parts).arrayBuffer());
                state.writes.push({ name: suggestedName, size: bytes.length, head: [...bytes.subarray(0, 4)] });
              },
              abort: async () => {},
            };
          },
        };
      },
    });
  });
  const state = () =>
    grown.evaluate(
      () =>
        Reflect.get(window, 'savePicker') as {
          pickers: string[];
          writes: { name: string; size: number; head: number[] }[];
        },
    );
  await grown.goto('/');
  await expect(grown.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  // Opened through Upload: no file handle.
  await upload(grown, 'Grown.mbs.json', text);
  await expect(grown.locator('footer')).toContainText('Opened Grown', { timeout: 90000 });
  // A second picture takes it past 16 MiB.
  await openPanel(grown, 'Assets');
  await grown
    .locator('input[type=file][accept*="image"]')
    .first()
    .setInputFiles({ name: 'more.png', mimeType: 'image/png', buffer: noisePng(700, 700, 5) });
  await expect(grown.locator('.element.image')).toHaveCount(2, { timeout: 90000 });
  const question = grown.getByRole('dialog').filter({ hasText: 'no longer fits' });
  await fileAction(grown, 'Save');
  await expect(question).toContainText(
    'Grown.mbs.json no longer fits in a .mbs.json file (16 MiB). Save it as a Studio design (.mbs)?',
    { timeout: 90000 },
  );
  // The question comes before any picker, which would leave an empty file where the user chose.
  expect(await state()).toEqual({ pickers: [], writes: [] });
  await question.getByRole('button', { name: 'Cancel' }).click();
  await expect(question).toBeHidden();
  expect(await state()).toEqual({ pickers: [], writes: [] });
  await fileAction(grown, 'Save');
  await expect(question).toBeVisible({ timeout: 90000 });
  await question.getByRole('button', { name: 'Save as .mbs' }).click();
  await expect.poll(async () => (await state()).writes.length, { timeout: 90000 }).toBe(1);
  const { pickers, writes } = await state();
  expect(pickers).toEqual(['Grown.mbs']);
  // A package, the file's name with its extension.
  expect(writes[0]).toMatchObject({ name: 'Grown.mbs', head: [0x50, 0x4b, 0x03, 0x04] });
  expect(writes[0].size).toBeGreaterThan(big.length);
  await grown.close();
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

/** Every blob the editor's database holds, by SHA-256: the SHA-256 of its bytes, read in full, or the read's error. */
async function storedBlobs(page: Page) {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((done, fail) => {
      const request = indexedDB.open('makersbrain-studio');
      request.onsuccess = () => done(request.result);
      request.onerror = () => fail(request.error);
    });
    const transaction = db.transaction('blobs');
    const keys = transaction.objectStore('blobs').getAllKeys();
    const values = transaction.objectStore('blobs').getAll();
    await new Promise((done) => (transaction.oncomplete = done));
    db.close();
    const read: Record<string, string> = {};
    for (const [index, key] of keys.result.entries())
      read[String(key)] = await (values.result[index] as Blob).arrayBuffer().then(
        async (bytes) =>
          Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (byte) =>
            byte.toString(16).padStart(2, '0'),
          ).join(''),
        (error: Error) => error.name,
      );
    return read;
  });
}

for (const profile of ['private', 'on disk'] as const)
  test(`a package opened from a file keeps its bytes once copied, whatever the file becomes (${profile} profile)`, async ({
    page,
    browser,
    baseURL,
  }) => {
    // Story E3-23: the background copy stores the bytes of an opened package, never the file's slices, which a private
    // profile (Chromium's Incognito, and Playwright's default context) stores in IndexedDB as references to the file:
    // once the file changes on disk, the design still reads, exports and saves, from its copies. The profile on disk
    // starts a second browser.
    test.setTimeout(240000);
    await page.goto('/');
    await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
    await page.getByLabel('Document title', { exact: true }).fill('Copied');
    await page.getByLabel('Document title', { exact: true }).press('Enter');
    await openPanel(page, 'Assets');
    const image = noisePng(300, 200, 23);
    const hash = createHash('sha256').update(image).digest('hex');
    await page
      .locator('input[type=file][accept*="image"]')
      .first()
      .setInputFiles({ name: 'noise.png', mimeType: 'image/png', buffer: image });
    await expect(page.locator('.element.image')).toHaveCount(1);
    const download = page.waitForEvent('download');
    await fileAction(page, 'Save');
    const bytes = await readFile((await (await download).path())!);

    // Another profile opens it from the origin private file system, through a picker that gives its handle.
    const folder = profile === 'on disk' ? await mkdtemp(join(tmpdir(), 'mb-studio-profile-')) : undefined;
    const context: BrowserContext = folder
      ? await chromium.launchPersistentContext(folder, {
          baseURL,
          args: ['--no-sandbox'],
          ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
        })
      : await browser.newContext({ baseURL });
    try {
      await context.addInitScript(() => {
        localStorage.setItem('mb-studio:view', 'editor');
        Object.defineProperty(window, 'showSaveFilePicker', { configurable: true, value: undefined });
        Object.defineProperty(window, 'showOpenFilePicker', {
          configurable: true,
          value: async () => [await (await navigator.storage.getDirectory()).getFileHandle('Copied.mbs')],
        });
      });
      const opener = await context.newPage();
      await opener.goto('/');
      // A new browser, for the profile on disk, compiles the engine without the first browser's cache.
      await expect(opener.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 60000 });
      const write = (base64: string) =>
        opener.evaluate(async (text) => {
          const handle = await (await navigator.storage.getDirectory()).getFileHandle('Copied.mbs', { create: true });
          const writable = await handle.createWritable();
          await writable.write(Uint8Array.from(atob(text), (char) => char.charCodeAt(0)));
          await writable.close();
        }, base64);
      await write(bytes.toString('base64'));
      await fileAction(opener, 'Open picker');
      await expect(opener.locator('footer')).toContainText('Opened Copied', { timeout: 20000 });
      // The copy ends: the database holds the image's bytes.
      await expect.poll(async () => (await storedBlobs(opener))[hash], { timeout: 20000 }).toBe(hash);
      const before = await exportFlat(opener);
      // Another program saves other bytes over the file.
      await write(Buffer.alloc(bytes.length + 1, 7).toString('base64'));
      // Every stored blob still reads, and holds its bytes; the design exports as it did, and saves over the file once
      // the user chooses Replace (question 20).
      for (const [key, read] of Object.entries(await storedBlobs(opener))) expect(read).toBe(key);
      expect(await exportFlat(opener)).toBe(before);
      await fileAction(opener, 'Save');
      await opener.getByRole('dialog', { name: 'Save' }).getByRole('button', { name: 'Replace' }).click();
      await expect.poll(() => statusLine(opener), { timeout: 20000 }).not.toBe('Exported flat JSON.');
      expect(await statusLine(opener)).toBe('Saved');
      const saved = await opener.evaluate(async () =>
        Array.from(
          new Uint8Array(
            await (
              await (await navigator.storage.getDirectory()).getFileHandle('Copied.mbs')
            )
              .getFile()
              .then((file) => file.slice(0, 4).arrayBuffer()),
          ),
        ),
      );
      expect(saved).toEqual([0x50, 0x4b, 0x03, 0x04]);
    } finally {
      await context.close();
      if (folder) await rm(folder, { recursive: true, force: true });
    }
  });

for (const profile of ['private', 'on disk'] as const)
  test(`a package saved over its own file before its copy ends says Saved, and saves again (${profile} profile)`, async ({
    browser,
    baseURL,
  }) => {
    // Story E3-23: the background copy of an opened package reads slices of its file, which the save over that same
    // file replaces. The save takes its fingerprint before it writes, stops the copy, and opens the package again from
    // the saved file before the design is stored: the status says Saved alone, and the next save writes. The second
    // page's 96 MiB keep the copy running when Save is chosen.
    test.setTimeout(300000);
    const folder = profile === 'on disk' ? await mkdtemp(join(tmpdir(), 'mb-studio-profile-')) : undefined;
    const context: BrowserContext = folder
      ? await chromium.launchPersistentContext(folder, {
          baseURL,
          args: ['--no-sandbox'],
          ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
        })
      : await browser.newContext({ baseURL });
    try {
      await context.addInitScript(() => {
        localStorage.setItem('mb-studio:view', 'editor');
        const directory = () => navigator.storage.getDirectory();
        Object.defineProperty(window, 'showOpenFilePicker', {
          configurable: true,
          value: async () => [await (await directory()).getFileHandle('Large.mbs')],
        });
        Object.defineProperty(window, 'showSaveFilePicker', {
          configurable: true,
          value: async (options: { suggestedName: string }) =>
            (await directory()).getFileHandle(options.suggestedName, { create: true }),
        });
      });
      // A two-page package, written with the editor's own writer into the origin private file system. A new browser,
      // for the profile on disk, compiles the engine without the first browser's cache.
      const builder = await context.newPage();
      await builder.goto('/');
      await expect(builder.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 120000 });
      const hashes = await builder.evaluate(async (base) => {
        const { loadPrinterSdk } = await import(`${base}apps/pwa/src/app/printer-sdk.ts`);
        const { writeStudioFile } = await import(`${base}packages/studio-editor/src/formats/studio-file.ts`);
        const { ResourceData } = await import(`${base}packages/studio-editor/src/core/resource-data.ts`);
        const { defaultDocument } = await import(`${base}packages/studio-editor/src/model/index.ts`);
        const { withPage } = await import(`${base}packages/studio-editor/src/model/model.ts`);
        const { engine } = await loadPrinterSdk();
        const data = new ResourceData();
        const resources: { sha256: string; name: string; mediaType: string; byteLength: number }[] = [];
        const elements = [];
        for (let index = 0; index < 8; index++) {
          const bytes = new Uint8Array(12 * 1024 * 1024);
          for (let at = 0; at < bytes.length; at += 65536) crypto.getRandomValues(bytes.subarray(at, at + 65536));
          bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
          const sha256 = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (byte) =>
            byte.toString(16).padStart(2, '0'),
          ).join('');
          data.putBytes(sha256, bytes, 'image/png', true);
          resources.push({ sha256, name: `photo-${index}.png`, mediaType: 'image/png', byteLength: bytes.length });
          elements.push({
            ...{ id: `photo-${index}`, name: `photo-${index}`, visible: true, locked: false, type: 'image' },
            ...{ resource: sha256, fit: 'contain' },
            transform: { x: 2000, y: 2000, width: 20000, height: 12000, rotation: 0 },
          });
        }
        const first = withPage(defaultDocument('2026-12-29T00:00:00.000Z'), {});
        const design = {
          ...first,
          title: 'Large',
          pages: [first.pages[0], { ...first.pages[0], id: 'page-2', elements }],
          resources,
        };
        const saved: Blob = await writeStudioFile(design, 'package', { engine, generatorVersion: '0.1.0-test', data });
        const writable = await (
          await (await navigator.storage.getDirectory()).getFileHandle('Large.mbs', { create: true })
        ).createWritable();
        await writable.write(saved);
        await writable.close();
        return resources.map((resource) => resource.sha256);
      }, `/@fs${root}`);
      await builder.close();

      const page = await context.newPage();
      await page.goto('/');
      await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 120000 });
      await fileAction(page, 'Open picker');
      await expect(page.locator('footer')).toContainText('Opened Large', { timeout: 60000 });
      const opened = await statusLine(page);
      await page.getByLabel('Document title', { exact: true }).fill('Large edited');
      await page.getByLabel('Document title', { exact: true }).press('Enter');
      // The copy of the second page still runs.
      const copied = Object.keys(await storedBlobs(page)).filter((key) => hashes.includes(key));
      expect(copied.length).toBeLessThan(hashes.length);
      await fileAction(page, 'Save');
      await expect.poll(() => statusLine(page), { timeout: 120000 }).not.toBe(opened);
      expect(await statusLine(page)).toBe('Saved');

      // The copy, from the saved file, ends: every image's bytes are stored, and read.
      await expect
        .poll(
          async () => {
            const stored = await storedBlobs(page);
            return hashes.filter((hash) => stored[hash] === hash).length;
          },
          { timeout: 120000 },
        )
        .toBe(hashes.length);
      // The next save writes over the file, and says Saved alone.
      const svg = page.waitForEvent('download');
      await fileAction(page, 'Export SVG');
      await svg;
      await expect.poll(() => statusLine(page)).toBe('Exported SVG.');
      await page.getByLabel('Document title', { exact: true }).fill('Large edited twice');
      await page.getByLabel('Document title', { exact: true }).press('Enter');
      await fileAction(page, 'Save');
      await expect.poll(() => statusLine(page), { timeout: 120000 }).not.toBe('Exported SVG.');
      expect(await statusLine(page)).toBe('Saved');
      const check = await context.newPage();
      await check.goto('/');
      await expect(check.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 120000 });
      await fileAction(check, 'Open picker');
      await expect(check.locator('footer')).toContainText('Opened Large edited twice', { timeout: 60000 });
    } finally {
      await context.close();
      if (folder) await rm(folder, { recursive: true, force: true });
    }
  });
