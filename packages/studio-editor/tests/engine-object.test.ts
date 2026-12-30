// SPDX-License-Identifier: AGPL-3.0-or-later
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as printerNode from '@makersbrain/printer-sdk/node';
import * as studioNode from '@makersbrain/studio-sdk/node';
import { afterAll, describe, expect, expectTypeOf, it } from 'vitest';
import { emptyCarry } from '../src/core/v5-carry.js';
import { greyPngPixels } from '../src/engine/grey-png.js';
import {
  createPrinterMethods,
  createPrinterSdk,
  parseBuildInfo,
  type BrowserSdk,
  type PdfSdkWasm,
  type PrinterSdkWasm,
  type StudioSdkWasm,
} from '../src/engine/printer-sdk-adapter.js';
import type { SheetPlan } from '../src/engine/sdk-types.js';
import { createWorkerSdk, serveEngine } from '../src/engine/worker-sdk.js';
import { importAsset } from '../src/formats/imports.js';
import { activePage, documentDpi, pageSizeMm, type ResourceFile } from '../src/model/model.js';
import { exportLaPostePdf, inspectLaPosteSheet, selectedDocuments } from '../src/output/laposte/workflow.js';
import { sheetLayoutPresets } from '../src/output/sheets/catalogue.js';
import { presetToDefinition } from '../src/output/sheets/normalize.js';
import type { SheetDefinition } from '../src/output/sheets/types.js';
import { pdfWrapper } from './helpers/pdf-wrapper.js';
import { parseV5Document } from '../src/formats/v5-file.js';

/**
 * Story E3-21b: the editor reaches the engine only through the v6 `Engine` object. This file holds the criteria that
 * no other test holds; the plan records through the editor's print are `npm run check:v6-corpus`
 * (`tests/pure/v6-corpus.test.ts`), and the review line's print is in `tests/line-box.test.ts`.
 *
 * - The provisional bridge's v6 validation of story E2-40 and the validator type it served are gone from `packages`
 *   and `apps`, by name, as the criterion's `rg` looks for them.
 * - Nothing in the editor or the app calls the Studio module's v5 `renderPng`, `measureDocument`, `renderBatchPdf`,
 *   `buildSheetPdf`, `renderMonoPage` or `planSheet`, or the PDF module's `normalizePdf` or `extractLaPostePdf`: the
 *   module types no longer name them, no source calls them, and every call of the adapter, in one host and through
 *   the engine worker, runs on modules that throw where one is read.
 * - A La Poste PDF fixture gives through the workflow the stamps E3-05's fixture records, pixel for pixel, with each
 *   slot's document holding the stamp's PNG as the PDF module wrote it.
 * - PDF import gives, for the import fixtures, the page E3-05's fixture records: its size and its pixels.
 * - The sheet plan of each layout of the sheet tests is the plan the v5 `planSheet` gives today.
 */

const here = dirname(fileURLToPath(import.meta.url));
const repository = resolve(here, '../../..');
const require = createRequire(import.meta.url);
const sdkRoot = join(dirname(realpathSync(require.resolve('@makersbrain/studio-sdk/node'))), '../../../..');
const sdkJson = <T>(path: string) => JSON.parse(readFileSync(join(sdkRoot, path), 'utf8')) as T;
const sdkBytes = (path: string) => new Uint8Array(readFileSync(join(sdkRoot, path)));
const sha256 = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');

/** The v5 functions of the Studio module the editor no longer calls (E3-22 and E3-23 move the others). */
const V5_STUDIO = ['renderPng', 'measureDocument', 'renderBatchPdf', 'buildSheetPdf', 'renderMonoPage', 'planSheet'];
/** The v5 functions of the PDF module the editor no longer calls. */
const V5_PDF = ['normalizePdf', 'extractLaPostePdf'];

/** The v5 functions called, in order, by any call these tests make. */
const touched: string[] = [];
/** `module`'s functions, but each of `names` throws where it is called, and is listed in `touched`. */
function guarded<T extends object>(module: T, names: readonly string[]): T {
  const v5 = names.map((name) => [
    name,
    () => {
      touched.push(name);
      throw new Error(`The editor called the module's v5 ${name}.`);
    },
  ]);
  return { ...module, ...Object.fromEntries(v5) } as T;
}
const studio = guarded(studioNode as unknown as StudioSdkWasm, V5_STUDIO);
const pdf = guarded(pdfWrapper as PdfSdkWasm, V5_PDF);
const printers = printerNode as unknown as PrinterSdkWasm;

const cleanups: (() => void)[] = [];
afterAll(() => {
  for (const cleanup of cleanups) cleanup();
});
/** The adapter in one host, as `createPrinterSdk` puts it together. */
const oneHost = () => createPrinterSdk(studio, printers, { loadPdf: async () => pdf });
/** The adapter through the engine worker, as the app runs it, over a `MessageChannel`. */
function throughWorker(): BrowserSdk {
  const { port1, port2 } = new MessageChannel();
  const dispatcher = serveEngine(
    async () => ({ studio, loadPdf: async () => pdf }),
    port2,
    async () => ({ printers }),
  );
  const sdk = createWorkerSdk(port1, {
    ...createPrinterMethods(printers),
    buildInfo: parseBuildInfo(studioNode.buildInfo()),
  });
  cleanups.push(() => {
    dispatcher.close();
    port1.close();
    port2.close();
  });
  return sdk;
}

/** Every file under `folder` that git keeps, by the repository's `.gitignore`: no dependencies and no build output. */
function sourceFiles(folder: string): string[] {
  const skipped = new Set(['node_modules', 'dist', '.svelte-kit', 'coverage', 'test-results', 'playwright-report']);
  const binary = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.ttf', '.otf', '.woff', '.woff2', '.pdf']);
  const found: string[] = [];
  const visit = (path: string) => {
    for (const entry of readdirSync(path, { withFileTypes: true })) {
      if (skipped.has(entry.name)) continue;
      const child = join(path, entry.name);
      if (entry.isDirectory()) visit(child);
      else if (entry.isFile() && !binary.has(extname(entry.name).toLowerCase())) found.push(child);
    }
  };
  visit(folder);
  return found;
}
/** The files of `folders`, relative to the repository, with each line that matches `pattern`. */
function matches(folders: string[], pattern: RegExp) {
  return folders
    .flatMap((folder) => sourceFiles(join(repository, folder)))
    .flatMap((file) =>
      readFileSync(file, 'utf8')
        .split('\n')
        .flatMap((line, index) => (pattern.test(line) ? [`${relative(repository, file)}:${index + 1}`] : [])),
    );
}

describe('the provisional bridge is gone (E3-21b, task 1)', () => {
  it("finds neither name of the provisional bridge in packages and apps, as the criterion's rg does", () => {
    // Each name written in two parts, so that this file does not match.
    const pattern = new RegExp(['validate' + 'V6', 'Studio' + 'Validator'].join('|'));
    expect(matches(['packages', 'apps'], pattern)).toEqual([]);
  });

  it("calls none of the modules' v5 renderers, measure, sheet plan or PDF imports from the editor or the app", () => {
    // `planSheet` is also the `Engine`'s and the adapter's, which the types below tell apart from the module's.
    const calls = new RegExp(
      `\\.(${[...V5_STUDIO.filter((name) => name !== 'planSheet'), ...V5_PDF].join('|')})\\s*\\(`,
    );
    expect(matches(['packages/studio-editor/src', 'apps/pwa/src'], calls)).toEqual([]);
    // The modules as the editor types them name none of them, so no call compiles.
    expectTypeOf<
      Extract<
        keyof StudioSdkWasm,
        'renderPng' | 'measureDocument' | 'renderBatchPdf' | 'buildSheetPdf' | 'renderMonoPage' | 'planSheet'
      >
    >().toEqualTypeOf<never>();
    expectTypeOf<Extract<keyof PdfSdkWasm, 'normalizePdf' | 'extractLaPostePdf'>>().toEqualTypeOf<never>();
  });
});

describe("every call of the adapter runs on the modules' v6 functions alone (E3-21b, tasks 1 to 5)", () => {
  /** The v5 corpus's `elements` file as the editor opens it: every element kind, on a 62 by 29 mm label. */
  const elements = () =>
    parseV5Document(
      readFileSync(join(sdkRoot, 'tools/convert-v5/fixtures/v5/elements.mbs.json'), 'utf8'),
      emptyCarry(),
    );
  const laPostePdf = sdkBytes('fixtures/pdf-import/vector-a4.pdf');

  it('counts a call of a v5 function, which then throws', () => {
    touched.length = 0;
    expect(() => (studio as unknown as Record<string, () => void>).renderMonoPage()).toThrow('v5 renderMonoPage');
    expect(() => (pdf as unknown as Record<string, () => void>).normalizePdf()).toThrow('v5 normalizePdf');
    expect(touched).toEqual(['renderMonoPage', 'normalizePdf']);
  });

  it.each([
    ['in one host', oneHost],
    ['through the engine worker', throughWorker],
  ] as const)('%s', async (_, make) => {
    touched.length = 0;
    const sdk = make();
    const document = elements();
    const { width, height } = pageSizeMm(document);
    expect((await sdk.render(document)).width).toBeGreaterThan(0);
    expect((await sdk.render(document, { exactThermal: true })).width).toBeGreaterThan(0);
    expect((await sdk.exportPng(document)).byteLength).toBeGreaterThan(0);
    expect(await sdk.exportPdf([document, document])).toEqual({
      bytes: expect.any(Uint8Array) as Uint8Array,
      notices: [],
    });
    expect((await sdk.exportPdf([document, document])).bytes.byteLength).toBeGreaterThan(0);
    expect((await sdk.measure(document)).elements.length).toBeGreaterThan(0);
    expect(await sdk.validate(document)).toEqual({ valid: true, errors: [] });
    const options = { firstSlot: 0, dpi: 300 };
    const label = { labelWidthUm: Math.round(width * 1000), labelHeightUm: Math.round(height * 1000) };
    // An A4 sheet of the label's size, two by two.
    const layout: SheetDefinition = {
      kind: 'grid',
      id: 'two-by-two',
      paperWidthUm: 210_000,
      paperHeightUm: 297_000,
      rows: 2,
      columns: 2,
      ...label,
      marginLeftUm: 10_000,
      marginTopUm: 10_000,
      gapXUm: 2_000,
      gapYUm: 2_000,
      fillOrder: 'row-major',
    };
    const input = { itemCount: 2, ...label };
    expect((await sdk.planSheet(input, layout, options)).pageCount).toBe(1);
    const sheet = await sdk.exportSheetPdf([document, document], layout, options);
    expect(sheet.bytes.byteLength).toBeGreaterThan(0);
    expect(sheet.notices).toEqual([]);
    expect((await sdk.importFirstPdfPage(laPostePdf, 72)).mimeType).toBe('image/png');
    const [slot] = await sdk.inspectLaPoste(laPostePdf, 'L24A');
    expect((await sdk.laPosteSlotDocument(laPostePdf, 'L24A', slot)).resources).toHaveLength(1);
    const printer = (await sdk.printerDefinitions()).find((item) => item.id === 'ql-1100')!;
    const job = { copies: 1, streaming: false, lzo: false };
    expect((await sdk.plan(document, printer, job)).totalBytes).toBeGreaterThan(0);
    expect((await sdk.planBatch!([document, document], printer, job)).totalBytes).toBeGreaterThan(0);
    expect((await sdk.planPrint({ documents: [document] }, printer, job)).totalBytes).toBeGreaterThan(0);
    expect(touched).toEqual([]);
  });
});

interface PdfImportCase {
  name: string;
  pdf: string;
  call: 'normalizePdf' | 'extractLaPostePdf';
  dpi: number;
  code?: 'L24A' | 'L16A';
  firstPageOnly?: boolean;
  rasters: {
    page: number;
    sourcePage?: number;
    slot?: number;
    widthUm: number;
    heightUm: number;
    rasterWidth: number;
    rasterHeight: number;
    pixelsSha256: string;
  }[];
}
/** E3-05's records of the v5 PDF imports (mb-studio-sdk `fixtures/pdf-import/records.json`). */
const pdfCases = sdkJson<{ cases: PdfImportCase[] }>('fixtures/pdf-import/records.json').cases;
/** The pixels of a PNG the PDF module wrote. */
async function pixelsOf(png: Uint8Array) {
  const grey = await greyPngPixels(png);
  expect(grey, 'an 8-bit grey PNG').toBeDefined();
  return grey!;
}

describe('La Poste through the workflow (E3-21b, task 2)', () => {
  const laPoste = pdfCases.filter((test) => test.call === 'extractLaPostePdf');

  it.each(laPoste.map((test) => [test.name, test] as const))(
    "gives the stamps of E3-05's record, %s",
    async (_, test) => {
      touched.length = 0;
      const sdk = oneHost();
      const source = sdkBytes(`fixtures/pdf-import/${test.pdf}`);
      const inspection = await inspectLaPosteSheet(sdk, source, test.code!, { dpi: test.dpi });
      expect(inspection.slots.map((slot) => [slot.sourcePage, slot.slot])).toEqual(
        test.rasters.map((raster) => [raster.sourcePage ?? raster.page, raster.slot]),
      );
      inspection.slots.forEach((slot, index) => {
        const raster = test.rasters[index];
        expect([slot.widthMm, slot.heightMm]).toEqual([raster.widthUm / 1000, raster.heightUm / 1000]);
        expect([slot.preview.width, slot.preview.height]).toEqual([raster.rasterWidth, raster.rasterHeight]);
        // The slot picker shows the stamp's grey pixels.
        const grey = slot.preview.rgba.filter((_, offset) => offset % 4 === 0);
        expect(sha256(grey), `slot ${slot.id}`).toBe(raster.pixelsSha256);
      });
      if (test.dpi === 203) {
        // At the thermal printers' dpi, which the workflow imports a slot at: each selected slot's document holds the
        // stamp's PNG as the PDF module wrote it, whether the adapter kept the stamp or imported it again.
        const stamps = await sdk.engine.importLaPoste(source, { format: test.code!, dpi: 203 });
        const documents = await selectedDocuments(sdk, inspection);
        expect(documents).toHaveLength(test.rasters.length);
        for (const [index, document] of documents.entries()) {
          const resource = document.resources[0] as ResourceFile;
          const bytes = new Uint8Array(Buffer.from(resource.dataBase64, 'base64'));
          expect(Buffer.from(bytes).equals(Buffer.from(stamps[index].image.bytes)), `slot ${index}`).toBe(true);
          expect(sha256((await pixelsOf(bytes)).pixels)).toBe(test.rasters[index].pixelsSha256);
          expect(resource).toMatchObject({ sha256: sha256(bytes), mediaType: 'image/png' });
          expect([pageSizeMm(document), documentDpi(document)]).toEqual([{ width: 63.5, height: 33.9 }, 203]);
          expect(activePage(document).elements).toEqual([
            expect.objectContaining({ type: 'image', resource: resource.sha256, fit: 'stretch' }),
          ]);
        }
        const exported = await exportLaPostePdf(sdk, inspection);
        expect(Buffer.from(exported.bytes.subarray(0, 5)).toString('latin1')).toBe('%PDF-');
      }
      // No v5 import ran, so no v4 document was built from a slot.
      expect(touched).toEqual([]);
    },
    // Thirty stamps, the 22 the adapter no longer keeps each imported again, each import in a worker of its own.
    120_000,
  );
});

describe('PDF import (E3-21b, task 3)', () => {
  const pages = pdfCases.filter((test) => test.call === 'normalizePdf');

  it.each(pages.map((test) => [test.name, test] as const))(
    "imports the first page of E3-05's record, %s",
    async (_, test) => {
      touched.length = 0;
      const file = new File([sdkBytes(`fixtures/pdf-import/${test.pdf}`)], test.pdf, { type: 'application/pdf' });
      const asset = await importAsset(file, oneHost(), test.dpi);
      const [first] = test.rasters;
      expect([asset.widthMm, asset.heightMm]).toEqual([first.widthUm / 1000, first.heightUm / 1000]);
      expect(asset.resource).toMatchObject({ name: test.pdf.replace(/\.pdf$/, '.png'), mediaType: 'image/png' });
      const image = await pixelsOf(new Uint8Array(Buffer.from(asset.resource.dataBase64, 'base64')));
      expect([image.width, image.height]).toEqual([first.rasterWidth, first.rasterHeight]);
      expect(sha256(image.pixels)).toBe(first.pixelsSha256);
      expect(touched).toEqual([]);
    },
  );
});

describe('the sheet plan (E3-21b, task 4)', () => {
  /** The v5 sheet plan, as the adapter asked the module for it before this story. */
  const v5Plan = (input: object, layout: SheetDefinition, options: object) =>
    JSON.parse(
      (studioNode as unknown as { planSheet(input: string, layout: string, options: string): string }).planSheet(
        JSON.stringify(input),
        JSON.stringify(layout),
        JSON.stringify(options),
      ),
    ) as SheetPlan;
  /** The layouts of the sheet tests: the catalogue's grids, and a sheet of explicit slots. */
  const layouts: SheetDefinition[] = [
    ...sheetLayoutPresets().map(presetToDefinition),
    presetToDefinition({
      id: 'two-slots',
      name: 'Two slots',
      paper: 'a4',
      orientation: 'portrait',
      slots: [
        { xMm: 10, yMm: 10, widthMm: 70, heightMm: 36 },
        { xMm: 100, yMm: 150.5, widthMm: 70, heightMm: 36 },
      ],
    }),
  ];

  it.each(layouts.map((layout) => [layout.id, layout] as const))(
    'gives the plan the v5 planSheet gives, %s',
    async (_, layout) => {
      const sdk = oneHost();
      const slots = layout.kind === 'grid' ? layout.rows * layout.columns : layout.slots.length;
      const label =
        layout.kind === 'grid'
          ? { labelWidthUm: layout.labelWidthUm, labelHeightUm: layout.labelHeightUm }
          : { labelWidthUm: layout.slots[0].widthUm, labelHeightUm: layout.slots[0].heightUm };
      for (const itemCount of [1, slots + 1])
        for (const options of [
          { firstSlot: 0, dpi: 300 },
          { firstSlot: Math.min(1, slots - 1), dpi: 203 },
        ]) {
          const input = { itemCount, ...label };
          expect(await sdk.planSheet(input, layout, options), JSON.stringify({ itemCount, options })).toEqual(
            v5Plan(input, layout, options),
          );
        }
    },
  );
});
