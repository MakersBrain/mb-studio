// SPDX-License-Identifier: AGPL-3.0-or-later
import { createHash } from 'node:crypto';
import { crc32, deflateSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createPrinterMethods,
  createPrinterSdk,
  createPrintMethods,
  decodePng,
  imageDocument,
  parseBuildInfo,
  pngResource,
  sdkBuildLabel,
  sdkBuildTitle,
  warmUpPrinterMethods,
  type PdfSdkWasm,
  type PrinterSdkCall,
  type PrinterSdkWasm,
  type SdkMonoPage,
  type StudioSdkWasm,
} from '../src/engine/printer-sdk-adapter.js';
import { unknownError } from '../src/engine/host.js';
import { PrinterModuleError } from '../src/engine/printer-error.js';
import type { Engine, PrintSource } from '../src/engine/engine.js';
import { printProfile } from '../src/engine/module-engine.js';
import type { LaPosteSlot, PrinterDefinition, SdkPlanAction, SheetDiagnostic } from '../src/engine/sdk-types.js';
import {
  documentDpi,
  pageSizeMm,
  printableBoundsMm,
  safeAreaMm,
  activePage,
  defaultDocument,
  type ImageElement,
  type LabelDocument,
  type ResourceFile,
} from '../src/model/model.js';
import type { StudioDocument } from '../src/model/generated.js';
import { setPage } from './helpers/page.js';
import { studioMethods } from './helpers/studio-methods.js';

/**
 * Node has no image decoding, so these stand-ins replace `createImageBitmap`, `OffscreenCanvas` and `ImageData`.
 * Their "PNG" is the width, the height and then the RGBA bytes, which keeps every pixel checkable.
 */
const fakePng = (width: number, height: number, rgba: ArrayLike<number>) =>
  Uint8Array.from([width, height, ...Array.from(rgba)]);
interface FakeBitmap {
  width: number;
  height: number;
  rgba: Uint8ClampedArray<ArrayBufferLike>;
  close: () => void;
}
const bitmaps: FakeBitmap[] = [];
class FakeImageData {
  constructor(
    readonly data: Uint8ClampedArray<ArrayBufferLike>,
    readonly width: number,
    readonly height: number,
  ) {}
}
class FakeOffscreenCanvas {
  pixels: Uint8ClampedArray<ArrayBufferLike> = new Uint8ClampedArray();
  constructor(
    readonly width: number,
    readonly height: number,
  ) {}
  getContext() {
    return {
      drawImage: (bitmap: FakeBitmap) => (this.pixels = bitmap.rgba),
      getImageData: () => ({ data: this.pixels }),
      putImageData: (image: FakeImageData) => (this.pixels = image.data),
    };
  }
  async convertToBlob() {
    return new Blob([fakePng(this.width, this.height, this.pixels)], { type: 'image/png' });
  }
}
async function fakeCreateImageBitmap(blob: Blob): Promise<FakeBitmap> {
  const [width, height, ...rgba] = new Uint8Array(await blob.arrayBuffer());
  const bitmap = { width, height, rgba: Uint8ClampedArray.from(rgba), close: vi.fn() };
  bitmaps.push(bitmap);
  return bitmap;
}

const BUILD = {
  name: 'mb-printer-wasm',
  version: '0.1.0',
  commit: '0a5cf33f9d',
  dirty: false,
  protocolSourceCommit: 'c1',
};
const STUDIO_BUILD = { name: 'mb-studio-wasm', version: '0.2.0', commit: 'f2a99304', dirty: true };
/** A page as the Studio module's `renderMonoPageV6` returns it. */
const studioPage = (): SdkMonoPage => ({
  kind: 'mono',
  width: 8,
  height: 1,
  dpi: 203,
  pixels: new Uint8Array(1),
  media: { widthUm: 1_000, heightUm: 125, continuous: false },
});
const PRINTER: PrinterDefinition = {
  id: 'ql-820nwb',
  displayName: 'QL-820NWB',
  dpi: 300,
  protocols: ['brother'],
  media: { minWidth: 1, maxWidth: 62, minHeight: 1, maxHeight: 1000 },
};
/** What the v6 `measure` returns for the default document's page (story E3-21). */
const MEASUREMENT = {
  layoutVersion: 'layout-v1',
  pages: [
    { page: 'page-1', elements: [{ element: 'e1', bounds: { x: 1_000, y: 2_000, width: 3_000, height: 4_000 } }] },
  ],
};
/** What the v6 `renderPage` returns: one pixel. */
const RGBA_PAGE = {
  kind: 'rgba',
  width: 1,
  height: 1,
  dpi: 203,
  pixels: new Uint8Array([9, 8, 7, 255]),
  media: { widthUm: 125, heightUm: 125, continuous: false },
};
/** The text of a v6 document the adapter sent to the module. */
const sentDocument = (bytes: Uint8Array) => JSON.parse(new TextDecoder().decode(bytes)) as StudioDocument;
const SHEET_PLAN = {
  pageCount: 1,
  layout: {
    id: 'grid',
    paperWidthUm: 210_000,
    paperHeightUm: 297_000,
    slots: [{ xUm: 0, yUm: 0, widthUm: 50_000, heightUm: 30_000 }],
  },
  placements: [{ item: 0, page: 0, slot: 0 }],
};
/** An 8-bit grey PNG of one row of `pixels`, as the PDF module writes its images (story E3-05). */
function greyPng(pixels: number[]): Uint8Array {
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body) >>> 0);
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(pixels.length, 0);
  header.writeUInt32BE(1, 4);
  // Bit depth 8, grey, deflate, filter method 0, not interlaced.
  header[8] = 8;
  const row = Buffer.from([0, ...pixels]);
  return new Uint8Array(
    Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      chunk('IHDR', header),
      chunk('IDAT', deflateSync(row)),
      chunk('IEND', Buffer.alloc(0)),
    ]),
  );
}
/** The v6 resource of a PNG's bytes, keyed by hash. */
const pngImage = (bytes: Uint8Array) => ({
  resource: {
    sha256: createHash('sha256').update(bytes).digest('hex'),
    name: 'stamp.png',
    mediaType: 'image/png',
    byteLength: bytes.length,
  },
  bytes,
});
// Ten La Poste stamps on one page, two grey pixels each, as the v6 `importLaPoste` gives them (story E3-21b); the
// adapter keeps the last eight.
const stamps = () =>
  Array.from({ length: 10 }, (_, slot) => ({
    sourcePage: 1,
    slot,
    size: { width: 63_500, height: 33_900 },
    image: pngImage(greyPng([slot, 200 + slot])),
  }));

type FakeWasm = StudioSdkWasm &
  PrinterSdkWasm &
  PdfSdkWasm &
  Record<keyof (StudioSdkWasm & PrinterSdkWasm & PdfSdkWasm), ReturnType<typeof vi.fn>>;
/**
 * A stand-in for the WebAssembly modules, the Studio functions, the printer ones and the PDF module's: JSON in, canned
 * JSON, bytes or rasters out. A test passes it as every module, unless it tells them apart.
 */
function fakeWasm(): FakeWasm {
  return {
    buildInfo: vi.fn(() => JSON.stringify(BUILD)),
    measure: vi.fn(() => JSON.stringify(MEASUREMENT)),
    renderPage: vi.fn(() => ({ ...RGBA_PAGE, pixels: RGBA_PAGE.pixels.slice() })),
    exportDocument: vi.fn(() => ({ bytes: new Uint8Array([37, 80, 68, 70]), notices: [] as unknown[] })),
    renderMonoPageV6: vi.fn(() => studioPage()),
    // Since story E3-22 the records are the v6 functions': each echoes the template.
    materialize: vi.fn((document: Uint8Array) => JSON.stringify([{ document: sentDocument(document) }])),
    planZoneBatchV6: vi.fn(() => '{}'),
    materializeZoneBatchV6: vi.fn(() => '[]'),
    validateDocument: vi.fn(() => '[]'),
    // The v6 check, sheet plan and imports the adapter calls since story E3-21b.
    validate: vi.fn(() => JSON.stringify({ valid: true, errors: [] })),
    planSheetV6: vi.fn(() => JSON.stringify(SHEET_PLAN)),
    plan: vi.fn(() => ({ protocol: 'brother', actions: [] })),
    executePlan: vi.fn(),
    mediaPresets: vi.fn(() => '[]'),
    statusPlan: vi.fn(() => ({ actions: [], protocol: 'brother' })),
    parseStatus: vi.fn(() => '{}'),
    printerCapabilities: vi.fn(() => '[]'),
    importPdf: vi.fn(async () => ({ pages: [], resources: [] })),
    importLaPoste: vi.fn(async () => stamps()),
  } as unknown as FakeWasm;
}

beforeEach(() => {
  bitmaps.length = 0;
  vi.stubGlobal('createImageBitmap', fakeCreateImageBitmap);
  vi.stubGlobal('OffscreenCanvas', FakeOffscreenCanvas);
  vi.stubGlobal('ImageData', FakeImageData);
});
afterEach(() => vi.unstubAllGlobals());

describe('parseBuildInfo', () => {
  it('reads every field of the SDK build information', () => {
    expect(parseBuildInfo(JSON.stringify({ ...BUILD, dirty: true }))).toEqual({ ...BUILD, dirty: true });
  });

  it('reads a missing, empty or non-text field as unknown and anything but true as a clean tree', () => {
    expect(parseBuildInfo(JSON.stringify({ name: '', version: 3, dirty: 'yes' }))).toEqual({
      name: 'unknown',
      version: 'unknown',
      commit: 'unknown',
      dirty: false,
      protocolSourceCommit: 'unknown',
    });
  });
});

describe('sdkBuildLabel', () => {
  it('shows the version and the first eight characters of the commit', () => {
    expect(sdkBuildLabel(BUILD)).toBe('0.1.0+0a5cf33f');
  });

  it('marks a modified tree and leaves out an unknown commit', () => {
    expect(sdkBuildLabel({ ...BUILD, dirty: true })).toBe('0.1.0+0a5cf33f*');
    expect(sdkBuildLabel({ ...BUILD, commit: 'unknown' })).toBe('0.1.0');
  });
});

describe('sdkBuildTitle', () => {
  const studio = { ...STUDIO_BUILD, dirty: false, protocolSourceCommit: 'unknown' };

  it('names the Studio build, then the printer build', () => {
    expect(sdkBuildTitle(studio, BUILD)).toBe(
      'Studio SDK mb-studio-wasm 0.2.0, commit f2a99304. Printer SDK mb-printer-wasm 0.1.0, commit 0a5cf33f9d.',
    );
  });

  it('marks each build from a modified tree', () => {
    expect(sdkBuildTitle({ ...studio, dirty: true }, BUILD)).toBe(
      'Studio SDK mb-studio-wasm 0.2.0, commit f2a99304 (modified tree). Printer SDK mb-printer-wasm 0.1.0, commit 0a5cf33f9d.',
    );
    expect(sdkBuildTitle(studio, { ...BUILD, dirty: true })).toBe(
      'Studio SDK mb-studio-wasm 0.2.0, commit f2a99304. Printer SDK mb-printer-wasm 0.1.0, commit 0a5cf33f9d (modified tree).',
    );
  });
});

describe('createPrinterSdk', () => {
  it('calls the modules it is given and reads the build information of each once', async () => {
    const wasm = fakeWasm();
    const printers = fakeWasm();
    wasm.buildInfo.mockReturnValue(JSON.stringify(STUDIO_BUILD));
    const sdk = createPrinterSdk(wasm, printers);
    expect(sdk.buildInfo).toEqual({ ...STUDIO_BUILD, protocolSourceCommit: 'unknown' });
    expect(sdk.printerBuildInfo).toEqual(BUILD);
    expect(wasm.buildInfo).toHaveBeenCalledTimes(1);
    expect(printers.buildInfo).toHaveBeenCalledTimes(1);

    const document = defaultDocument();
    // The preview is the v6 `renderPage` of the document's page, through its thermal profile at its dpi (E3-21).
    expect(await sdk.render(document)).toEqual({ width: 1, height: 1, rgba: new Uint8Array([9, 8, 7, 255]) });
    expect(wasm.renderPage).toHaveBeenCalledTimes(1);
    const [sent, page, options] = wasm.renderPage.mock.calls[0] as [Uint8Array, string, string];
    expect(sentDocument(sent)).toMatchObject({ format: 'makersbrain.studio', version: 6, id: document.id });
    // Through the `Engine` (story E3-21b), which names the host's language and date as for every call that may fill
    // records (`dated`); a page drawn without a record reads neither.
    expect([page, JSON.parse(options)]).toEqual([
      'page-1',
      { dpi: 203, profile: 'thermal', locale: expect.any(String), currentDate: expect.any(String) },
    ]);
    expect(await sdk.measure(document)).toEqual({
      layoutVersion: 'layout-v1',
      elements: [{ instanceId: 'e1', sourceElementId: 'e1', bounds: { x: 1, y: 2, width: 3, height: 4 } }],
    });
    // The Sheets preview's check: the v6 document as a package holds it, its resources without data (story E3-21b).
    expect(await sdk.validate(document)).toEqual({ valid: true, errors: [] });
    expect(wasm.validateDocument).not.toHaveBeenCalled();
    const [json, validateOptions] = wasm.validate.mock.calls[0] as [Uint8Array, string];
    expect(sentDocument(json)).toMatchObject({ format: 'makersbrain.studio', version: 6, id: document.id });
    expect(JSON.parse(validateOptions)).toEqual({ container: 'package' });
    wasm.validate.mockReturnValueOnce(
      JSON.stringify({
        valid: false,
        errors: [{ version: 1, code: 'document.invalid', message: 'The document is invalid.' }],
      }),
    );
    expect(await sdk.validate(document)).toEqual({ valid: false, errors: ['The document is invalid.'] });
  });

  it('reports each render, measurement and record materialization to the performance hook', async () => {
    const wasm = fakeWasm();
    const calls: PrinterSdkCall[] = [];
    const sdk = createPrinterSdk(wasm, wasm, { onCall: (call) => calls.push(call) });
    const document = defaultDocument();

    await sdk.render(document);
    await sdk.measure(document);
    await sdk.materializeRecord(document, { name: 'Ada' }, { locale: 'en', currentDate: '2026-01-01' });
    await sdk.render(document);
    // Exports, validation and plans are not counted.
    await sdk.exportPng(document);
    await sdk.exportPdf([document]);
    await sdk.validate(document);
    expect(calls).toEqual(['render', 'measure', 'materialize', 'render']);
    expect(JSON.parse(wasm.materialize.mock.calls[0][1])).toEqual({
      records: { rows: [{ name: 'Ada' }] },
      locale: 'en',
      currentDate: '2026-01-01',
    });
  });

  it('counts a render before refusing an unresolved continuous document', async () => {
    const wasm = fakeWasm();
    const calls: PrinterSdkCall[] = [];
    const sdk = createPrinterSdk(wasm, wasm, { onCall: (call) => calls.push(call) });
    const document = setPage(defaultDocument(), { shape: 'continuous' });
    await expect(sdk.render(document)).rejects.toThrow(/Continuous labels must be prepared/);
    expect(calls).toEqual(['render']);
    expect(wasm.renderPage).not.toHaveBeenCalled();
  });

  it('exports PNG and PDF through the v6 export, and one PDF of several documents from one document', async () => {
    const wasm = fakeWasm();
    const sdk = createPrinterSdk(wasm, wasm);
    const first = { ...defaultDocument(), title: 'first' };
    const second = { ...defaultDocument(), title: 'second' };
    await sdk.exportPng(first);
    await sdk.exportPdf([first]);
    await sdk.exportPdf([first, second]);
    const requests = wasm.exportDocument.mock.calls.map(([document, request]) => ({
      document: sentDocument(document as Uint8Array),
      request: JSON.parse(request as string) as unknown,
    }));
    // At the profile's dpi, which the export reads from the profile (task 3); with the host's language and date, which an
    // export without records does not read (story E3-21b).
    const dated = { locale: expect.any(String), currentDate: expect.any(String) };
    expect(requests.map(({ request }) => request)).toEqual([
      { format: 'png', profile: 'thermal', pages: ['page-1'], ...dated },
      { format: 'pdf', profile: 'thermal', pages: ['page-1'], ...dated },
      { format: 'pdf', profile: 'thermal', pages: ['p0', 'p1'], ...dated },
    ]);
    expect(requests[2].document.pages.map((item) => item.id)).toEqual(['p0', 'p1']);
    await expect(sdk.exportPdf([])).rejects.toMatchObject({ code: 'request.empty_batch' });
  });

  it("gives a PDF's notices beside its bytes, a value it cannot check as engine.unknown, and a PNG's bytes (E4-24)", async () => {
    const wasm = fakeWasm();
    const bytes = new Uint8Array([37, 80, 68, 70]);
    const outlined = {
      version: 1,
      code: 'export.font_outlined',
      message: 'Text in {font} was turned into shapes, because the font does not allow embedding.',
      details: { font: 'Display Serif' },
    };
    wasm.exportDocument.mockImplementation(() => ({ bytes, notices: [outlined, 'Display Serif'] }));
    const sdk = createPrinterSdk(wasm, wasm);
    expect(await sdk.exportPdf([defaultDocument()])).toEqual({ bytes, notices: [outlined, unknownError()] });
    expect(await sdk.exportPng(defaultDocument())).toEqual(bytes);
  });

  it('works without options', async () => {
    const sdk = createPrinterSdk(fakeWasm(), fakeWasm());
    await expect(sdk.measure(defaultDocument())).resolves.toMatchObject({ layoutVersion: 'layout-v1' });
  });

  it('reports sheet plans and exports to the diagnostics callback', async () => {
    const wasm = fakeWasm();
    const events: SheetDiagnostic[] = [];
    const sdk = createPrinterSdk(wasm, wasm, { diagnostics: (event) => events.push(event) });
    const input = { itemCount: 1, labelWidthUm: 50_000, labelHeightUm: 30_000 };
    const layout = { kind: 'explicit' as const, id: 'grid', paperWidthUm: 210_000, paperHeightUm: 297_000, slots: [] };
    const options = { firstSlot: 0, dpi: 300 };

    // The v6 plan, of the profile's imposition in micrometres (story E3-21b), with the definition's id.
    await expect(sdk.planSheet(input, layout, options)).resolves.toEqual(SHEET_PLAN);
    expect(JSON.parse(wasm.planSheetV6.mock.calls[0][0] as string)).toEqual({
      itemCount: 1,
      label: { width: 50_000, height: 30_000 },
      imposition: { sheet: { kind: 'explicit', paperWidth: 210_000, paperHeight: 297_000, slots: [] }, firstSlot: 0 },
      dpi: 300,
    });
    wasm.exportDocument.mockImplementation(() => {
      throw { version: 1, code: 'sheet.limit_exceeded', message: 'Too many sheets.' };
    });
    await expect(sdk.exportSheetPdf([defaultDocument()], layout, options)).rejects.toThrow('Too many sheets.');

    expect(events).toEqual([
      { operation: 'plan', outcome: 'completed', durationMs: expect.any(Number), pages: 1, items: 1 },
      {
        operation: 'export',
        outcome: 'failed',
        durationMs: expect.any(Number),
        items: 1,
        errorCode: 'sheet.limit_exceeded',
      },
    ]);
  });

  it('prints by rendering each document in the Studio module and planning the pages in the printer module', async () => {
    const studio = fakeWasm();
    const printers = fakeWasm();
    const sdk = createPrinterSdk(studio, printers);
    const printer = { ...PRINTER, id: 'ql-820nwb' };
    const first = { ...defaultDocument(), title: 'first' };
    const second = { ...defaultDocument(), title: 'second' };
    const continuous = {
      cutMode: 'after-each' as const,
      extraFeedBeforeMm: 1.5,
      extraFeedAfterMm: 0,
      chainCopies: true,
    };

    await expect(sdk.plan(first, printer, { copies: 2, density: 3 })).resolves.toMatchObject({ protocol: 'brother' });
    await sdk.planBatch!([first, second], printer, { copies: 1, lzo: true, continuous });

    // Each page is the v6 `renderMonoPageV6` of the document (story E3-21).
    expect(studio.renderMonoPageV6.mock.calls.map(([document]) => sentDocument(document as Uint8Array).title)).toEqual([
      'first',
      'first',
      'second',
    ]);
    expect(studio.plan).not.toHaveBeenCalled();
    expect(printers.renderMonoPageV6).not.toHaveBeenCalled();
    const [single, batch] = printers.plan.mock.calls;
    expect(single[0]).toBe('ql-820nwb');
    expect(single[1]).toEqual([studio.renderMonoPageV6.mock.results[0].value]);
    expect(JSON.parse(single[2])).toEqual({ copies: 2, density: 3, streaming: false, lzo: false });
    expect(batch[1]).toHaveLength(2);
    expect(JSON.parse(batch[2])).toEqual({
      copies: 1,
      streaming: false,
      lzo: true,
      continuous: { cutMode: 'after-each', extraFeedBeforeUm: 1_500, extraFeedAfterUm: 0, chainCopies: true },
      batch: true,
    });
  });

  it('reads a status through the printer module, with the protocol of the printer definition', async () => {
    const printers = fakeWasm();
    const media = { id: 'dk-22205', name: 'DK-22205', widthMm: 62 };
    printers.parseStatus.mockReturnValue(
      JSON.stringify({ protocol: 'brother', mediaWidthMm: 62, mediaLengthMm: 0, errors: [], media }),
    );
    const frames = [new Uint8Array([1]), new Uint8Array([0x80, 0x20])];
    const status = await createPrinterMethods(printers).parseStatus!({ ...PRINTER, protocols: ['brother'] }, frames);
    expect(status).toEqual({ protocol: 'brother', mediaWidthMm: 62, mediaLengthMm: 0, errors: [], media, raw: frames });
    expect(printers.parseStatus).toHaveBeenCalledWith('ql-820nwb', frames);
  });

  it('makes the printer methods of the printer module alone', async () => {
    const printers = fakeWasm();
    const methods = createPrinterMethods(printers);
    expect(Object.keys(methods).sort()).toEqual([
      'executePlan',
      'mediaPresets',
      'parseStatus',
      'planPages',
      'printerBuildInfo',
      'printerDefinitions',
      'statusPlan',
    ]);
    expect(methods.printerBuildInfo).toEqual(BUILD);
    await methods.mediaPresets!(PRINTER);
    await methods.statusPlan!(PRINTER);
    await methods.printerDefinitions();
    const page = studioPage();
    await methods.planPages(PRINTER, [page], { copies: 1 }, false);
    expect(printers.mediaPresets).toHaveBeenCalledWith('ql-820nwb');
    expect(printers.statusPlan).toHaveBeenCalledWith('ql-820nwb');
    expect(printers.printerCapabilities).toHaveBeenCalledTimes(1);
    expect(printers.plan).toHaveBeenCalledWith('ql-820nwb', [page], '{"copies":1,"streaming":false,"lzo":false}');
    for (const name of ['renderMonoPageV6', 'renderPage', 'validateDocument', 'measure'] as const)
      expect(printers[name], name).not.toHaveBeenCalled();
  });

  it('keeps the bytes of a plan and passes them back to executePlan as they are (E2-37, E2-45b)', async () => {
    const printers = fakeWasm();
    const actions: SdkPlanAction[] = [
      { action: 'job-boundary', kind: 'start' },
      { action: 'command-write', name: 'init', bytes: new Uint8Array([0x1b, 0x40]), atomic: true },
      {
        action: 'raster-write',
        bytes: new Uint8Array([1, 2, 3]),
        logical_chunk: 2,
        delay_after_each_physical_write_ms: 0,
      },
      { action: 'job-boundary', kind: 'end' },
    ];
    printers.plan.mockReturnValue({ protocol: 'm110', source_commit: 'abc', actions });
    printers.statusPlan.mockReturnValue({ actions: actions.slice(1, 2), protocol: 'm110' });
    printers.executePlan.mockResolvedValue({
      status: 'completed',
      lastCompletedAction: 3,
      bytesWritten: 5,
      potentiallyAcceptedWrite: false,
    });
    const methods = createPrinterMethods(printers);
    const plan = await methods.planPages(PRINTER, [studioPage()], { copies: 1 }, false);
    expect(plan).toMatchObject({ protocol: 'm110', totalBytes: 5, sdkSourceCommit: 'abc', sdkActions: actions });
    expect(plan.actions[1]).toMatchObject({ type: 'write', data: new Uint8Array([0x1b, 0x40]) });
    await expect(methods.statusPlan!(PRINTER)).resolves.toMatchObject({ protocol: 'm110', totalBytes: 2 });
    const transport = {
      payloadLimit: 20,
      subscribeNotifications: async () => false,
      write: async () => undefined,
      waitForResponse: async () => ({ kind: 'timeout' as const }),
    };
    await methods.executePlan!(plan, transport);
    // The plan object, without JSON: the module's own actions, their writes the same `Uint8Array`s.
    expect(printers.executePlan.mock.calls[0][0]).toEqual({ protocol: 'm110', source_commit: 'abc', actions });
    expect(printers.executePlan.mock.calls[0][0].actions).toBe(actions);
  });

  it("throws the printer module's wire error as a PrinterModuleError with the code's message (E2-37)", async () => {
    const printers = fakeWasm();
    const wire = {
      version: 1,
      code: 'page.invalid',
      message: 'A page is not a packed one-bit page of its size, resolution and media.',
      details: { page: 0, field: '/pixels' },
    };
    for (const name of ['plan', 'statusPlan', 'mediaPresets', 'parseStatus', 'printerCapabilities'] as const)
      printers[name].mockImplementation(() => {
        throw wire;
      });
    printers.executePlan.mockRejectedValue(wire);
    const methods = createPrinterMethods(printers);
    const transport = {
      payloadLimit: 20,
      subscribeNotifications: async () => false,
      write: async () => undefined,
      waitForResponse: async () => ({ kind: 'timeout' as const }),
    };
    for (const call of [
      () => methods.planPages(PRINTER, [studioPage()], { copies: 1 }, false),
      () => methods.statusPlan!(PRINTER),
      () => methods.mediaPresets!(PRINTER),
      () => methods.parseStatus!(PRINTER, []),
      () => methods.printerDefinitions(),
      () => methods.executePlan!({ protocol: 'm110', actions: [], totalBytes: 0 }, transport),
    ]) {
      const error = await call().then(
        () => undefined,
        (thrown: unknown) => thrown,
      );
      expect(error).toBeInstanceOf(PrinterModuleError);
      expect(error).toMatchObject({ code: 'page.invalid', message: wire.message, details: wire.details });
    }
    // Anything else the module throws goes on as it was.
    printers.plan.mockImplementation(() => {
      throw 'unknown printer';
    });
    await expect(methods.planPages(PRINTER, [studioPage()], { copies: 1 }, false)).rejects.toBe('unknown printer');
  });

  it("warms up the page's first printer calls, each in a task of its own, and goes on past a failed call", async () => {
    const printers = fakeWasm();
    printers.printerCapabilities.mockReturnValue(
      JSON.stringify([
        { id: 'm110s', name: 'M110S', dpi: 203, protocol: 'm110', widthBytes: 48 },
        { id: 'm220', name: 'M220', dpi: 203, protocol: 'm110', widthBytes: 72 },
        { id: 'ql-1110nwb', name: 'QL-1110NWB', dpi: 300, protocol: 'brother' },
      ]),
    );
    printers.mediaPresets.mockImplementation(() => {
      throw new Error('unknown printer');
    });
    printers.parseStatus.mockImplementation(() => {
      throw 'unexpected Brother status header';
    });
    const methods = createPrinterMethods(printers);
    // Each call waits for a task of its own: none has run once the current task ends.
    const warming = warmUpPrinterMethods(methods);
    await Promise.resolve();
    expect(printers.printerCapabilities).not.toHaveBeenCalled();
    await warming;
    // The catalogue, then for one printer of each protocol (the last listed) its media, status plan and status.
    expect(printers.printerCapabilities).toHaveBeenCalledTimes(1);
    expect(printers.mediaPresets.mock.calls).toEqual([['m220'], ['ql-1110nwb']]);
    expect(printers.statusPlan.mock.calls).toEqual([['m220'], ['ql-1110nwb']]);
    expect(printers.parseStatus.mock.calls.map((call) => call[0])).toEqual(['m220', 'ql-1110nwb']);
    expect([...(printers.parseStatus.mock.calls[1][1] as Uint8Array[])[0].subarray(0, 4)]).toEqual([
      0x80, 0x20, 0x42, 0x34,
    ]);
    expect(printers.plan).not.toHaveBeenCalled();
    expect(printers.executePlan).not.toHaveBeenCalled();
  });

  it("warms up the engine worker's plan too, with one synthetic page of each protocol's first preset (E2-45a)", async () => {
    const printers = fakeWasm();
    printers.printerCapabilities.mockReturnValue(
      JSON.stringify([
        { id: 'm220', name: 'M220', dpi: 203, protocol: 'm110', widthBytes: 72 },
        { id: 'ql-1110nwb', name: 'QL-1110NWB', dpi: 300, protocol: 'brother' },
        { id: 'pm241', name: 'PM-241', dpi: 203, protocol: 'tspl' },
      ]),
    );
    printers.mediaPresets.mockImplementation((model: string) =>
      JSON.stringify(
        model === 'm220'
          ? [{ id: '50x30', name: '50 x 30 mm', widthMm: 50, heightMm: 30, shape: 'rectangle' }]
          : model === 'ql-1110nwb'
            ? [{ id: '62', name: '62 mm', widthMm: 62, heightMm: 0, shape: 'continuous' }]
            : [],
      ),
    );
    printers.plan.mockImplementationOnce(() => {
      throw 'plan failed';
    });
    await warmUpPrinterMethods(createPrinterMethods(printers), { plan: true });
    // One plan per protocol with a preset, past the one that failed; none for a printer without presets.
    expect(
      printers.plan.mock.calls.map(([model, pages, options]) => [model, pages, JSON.parse(options as string)]),
    ).toEqual([
      [
        'm220',
        [
          {
            kind: 'mono',
            width: 400,
            height: 240,
            dpi: 203,
            pixels: new Uint8Array(50 * 240),
            media: { widthUm: 50_000, heightUm: 30_000, continuous: false },
          },
        ],
        { copies: 1, streaming: true, lzo: false },
      ],
      [
        'ql-1110nwb',
        [
          {
            kind: 'mono',
            width: 732,
            height: 343,
            dpi: 300,
            pixels: new Uint8Array(92 * 343),
            media: { widthUm: 62_000, heightUm: 29_000, continuous: true },
          },
        ],
        { copies: 1, streaming: true, lzo: false },
      ],
    ]);
    expect(printers.statusPlan).toHaveBeenCalledTimes(3);
    expect(printers.executePlan).not.toHaveBeenCalled();
  });

  it('makes the Studio methods over the Engine alone (E2-34, E3-21b)', async () => {
    const studio = fakeWasm();
    const methods = studioMethods(studio);
    for (const name of ['plan', 'planBatch', 'planPages', 'executePlan', 'printerDefinitions', 'printerBuildInfo'])
      expect(methods, name).not.toHaveProperty(name);
    // The page draws no print: the engine renders the pages where it plans them.
    expect(methods).not.toHaveProperty('renderMonoPages');
    expect(methods.buildInfo).toEqual(BUILD);
    await methods.render(defaultDocument());
    for (const name of ['plan', 'printerCapabilities', 'mediaPresets', 'statusPlan', 'parseStatus'] as const)
      expect(studio[name], name).not.toHaveBeenCalled();
  });

  it("prints through the Engine's planPrint, and refuses before it renders a batch the printer module refuses", async () => {
    const order: string[] = [];
    const sources: PrintSource[] = [];
    const engine: Pick<Engine, 'planPrint'> = {
      planPrint: async (source, model, options) => {
        sources.push(source);
        order.push(`planPrint ${model} ${'documents' in source ? source.documents.length : 0}`);
        expect(options).toEqual(expect.objectContaining({ copies: 1 }));
        return { protocol: 'brother', actions: [], totalBytes: 0 };
      },
    };
    const refusal = { version: 1, code: 'plan.batch_unsupported', message: 'The printer prints no batch.' };
    const print = createPrintMethods(engine, {
      planPages: async (_, pages, _options, batch) => {
        order.push(`blank ${pages.length}${batch ? ' batch' : ''}`);
        throw refusal;
      },
    });
    const first = { ...defaultDocument(), title: 'first' };
    await print.plan(first, PRINTER, { copies: 1 });
    await print.planBatch!([first, defaultDocument()], { ...PRINTER, protocols: ['brother'] }, { copies: 1 });
    expect(order).toEqual(['planPrint ql-820nwb 1', 'planPrint ql-820nwb 2']);
    // Each document as the v6 document the outputs send, its thermal profile printing its first page alone.
    const [sent] = (sources[0] as { documents: StudioDocument[] }).documents;
    expect(sent).toMatchObject({ format: 'makersbrain.studio', version: 6, id: first.id, title: 'first' });
    expect(printProfile(sent)).toMatchObject({
      kind: 'thermal',
      pages: [activePage(first).id],
    });
    order.length = 0;
    // Not a Brother printer: refused from blank pages, as a PrinterModuleError, before the engine renders any.
    const error = await print.planBatch!(
      [defaultDocument(), defaultDocument()],
      { ...PRINTER, protocols: ['m110'] },
      { copies: 1 },
    ).catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(PrinterModuleError);
    expect(error).toMatchObject({ code: refusal.code });
    expect(order).toEqual(['blank 2 batch']);
  });
});

describe('the La Poste stamp cache', () => {
  const pdf = new Uint8Array([37, 80, 68, 70]);
  const slot = (inspected: LaPosteSlot[], index: number) => inspected.find((item) => item.slot === index)!;
  // A stamp's resource carries its bytes (story E3-20): the PNG the PDF module wrote, as it is (story E3-21b).
  const imageBytes = (document: LabelDocument) =>
    new Uint8Array(Buffer.from((document.resources[0] as ResourceFile).dataBase64, 'base64'));
  const stampPng = (index: number) => stamps()[index].image.bytes;

  it('shows each inspected stamp in grey and builds its document without importing it again', async () => {
    const wasm = fakeWasm();
    const sdk = createPrinterSdk(wasm, wasm, { loadPdf: () => wasm });
    const inspected = await sdk.inspectLaPoste(pdf, 'L24A');
    expect(inspected).toHaveLength(10);
    expect(slot(inspected, 9)).toMatchObject({ id: 'L24A:1:9', sourcePage: 1, slot: 9, widthMm: 63.5, heightMm: 33.9 });
    expect([...slot(inspected, 9).preview.rgba]).toEqual([9, 9, 9, 255, 209, 209, 209, 255]);

    expect(wasm.importLaPoste).toHaveBeenCalledWith(pdf, JSON.stringify({ format: 'L24A', dpi: 203 }), {});

    const document = await sdk.laPosteSlotDocument(pdf, 'L24A', slot(inspected, 9));
    expect(wasm.importLaPoste).toHaveBeenCalledTimes(1);
    expect(document.title).toBe('La Poste L24A page 1 slot 9');
    expect(imageBytes(document)).toEqual(stampPng(9));
    expect(pageSizeMm(document)).toEqual({ width: 63.5, height: 33.9 });
    expect(documentDpi(document)).toBe(203);
  });

  it('keeps the eight stamps used last and imports an evicted one again, alone', async () => {
    const wasm = fakeWasm();
    const sdk = createPrinterSdk(wasm, wasm, { loadPdf: () => wasm });
    const inspected = await sdk.inspectLaPoste(pdf, 'L24A');
    // Slots 0 and 1 were evicted; using slot 2 makes it the newest of 2..9.
    await sdk.laPosteSlotDocument(pdf, 'L24A', slot(inspected, 2));
    expect(wasm.importLaPoste).toHaveBeenCalledTimes(1);
    // One more stamp evicts the oldest, slot 3, and keeps slot 2.
    wasm.importLaPoste.mockResolvedValueOnce(stamps().slice(0, 1));
    await sdk.inspectLaPoste(pdf, 'L12A', { pages: [1], dpi: 300 });
    expect(wasm.importLaPoste).toHaveBeenCalledTimes(2);
    expect(wasm.importLaPoste).toHaveBeenLastCalledWith(
      pdf,
      JSON.stringify({ format: 'L12A', dpi: 300, pages: [1] }),
      {},
    );
    await sdk.laPosteSlotDocument(pdf, 'L24A', slot(inspected, 2));
    expect(wasm.importLaPoste).toHaveBeenCalledTimes(2);

    const evicted = await sdk.laPosteSlotDocument(pdf, 'L24A', slot(inspected, 3));
    expect(wasm.importLaPoste).toHaveBeenCalledTimes(3);
    // The slot's page alone, at the thermal printers' 203 dpi.
    expect(wasm.importLaPoste).toHaveBeenLastCalledWith(
      pdf,
      JSON.stringify({ format: 'L24A', dpi: 203, pages: [1] }),
      {},
    );
    expect(imageBytes(evicted)).toEqual(stampPng(3));
    await sdk.laPosteSlotDocument(pdf, 'L24A', slot(inspected, 0));
    expect(wasm.importLaPoste).toHaveBeenCalledTimes(4);
  });

  it('makes a stamp inspected again the newest, so that the next stamp evicts another (E3-21b review)', async () => {
    const wasm = fakeWasm();
    const sdk = createPrinterSdk(wasm, wasm, { loadPdf: () => wasm });
    const inspected = await sdk.inspectLaPoste(pdf, 'L24A');
    // Slots 2 to 9 are kept, slot 2 the oldest. Inspecting it again, alone, makes it the newest.
    wasm.importLaPoste.mockResolvedValueOnce(stamps().slice(2, 3));
    expect((await sdk.inspectLaPoste(pdf, 'L24A', { pages: [1] })).map((item) => item.id)).toEqual(['L24A:1:2']);
    // One more stamp evicts the oldest, now slot 3, and keeps slot 2.
    wasm.importLaPoste.mockResolvedValueOnce(stamps().slice(0, 1));
    await sdk.inspectLaPoste(pdf, 'L12A', { pages: [1], dpi: 300 });
    expect(wasm.importLaPoste).toHaveBeenCalledTimes(3);
    expect(imageBytes(await sdk.laPosteSlotDocument(pdf, 'L24A', slot(inspected, 2)))).toEqual(stampPng(2));
    expect(wasm.importLaPoste).toHaveBeenCalledTimes(3);
    await sdk.laPosteSlotDocument(pdf, 'L24A', slot(inspected, 3));
    expect(wasm.importLaPoste).toHaveBeenCalledTimes(4);
  });

  it('keeps each adapter’s cache to itself', async () => {
    const other = fakeWasm();
    const first = createPrinterSdk(other, other, { loadPdf: () => other });
    const inspected = await first.inspectLaPoste(pdf, 'L24A');
    const wasm = fakeWasm();
    await createPrinterSdk(wasm, wasm, { loadPdf: () => wasm }).laPosteSlotDocument(pdf, 'L24A', slot(inspected, 9));
    expect(wasm.importLaPoste).toHaveBeenCalledTimes(1);
  });

  it('fails when the slot is no longer in the PDF', async () => {
    const wasm = fakeWasm();
    const sdk = createPrinterSdk(wasm, wasm, { loadPdf: () => wasm });
    const [stamp] = await sdk.inspectLaPoste(pdf, 'L24A');
    await expect(sdk.laPosteSlotDocument(pdf, 'L24A', { ...stamp, id: 'L24A:2:0', sourcePage: 2 })).rejects.toThrow(
      'Selected La Poste slot is no longer available.',
    );
  });
});

describe('PNG helpers', () => {
  it('decodePng returns the RGBA pixels and closes the bitmap', async () => {
    const raster = await decodePng(fakePng(2, 1, [1, 2, 3, 4, 5, 6, 7, 8]));
    expect(raster).toEqual({ width: 2, height: 1, rgba: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]) });
    expect(raster.rgba).toBeInstanceOf(Uint8Array);
    expect(bitmaps[0].close).toHaveBeenCalledTimes(1);
  });

  it('pngResource hashes and encodes only the bytes of the view, in chunks', async () => {
    const bytes = Uint8Array.from({ length: 0x8000 * 2 + 17 }, (_, index) => (index * 7) % 256);
    const backing = new Uint8Array(bytes.length + 10);
    backing.set(bytes, 5);
    const view = backing.subarray(5, 5 + bytes.length);
    expect(await pngResource(view, 'logo.png')).toEqual({
      sha256: createHash('sha256').update(bytes).digest('hex'),
      name: 'logo.png',
      mediaType: 'image/png',
      byteLength: bytes.length,
      dataBase64: Buffer.from(bytes).toString('base64'),
    });
  });

  it('imageDocument fills a document of the given size with the image', async () => {
    const png = fakePng(1, 1, [0, 0, 0, 255]);
    const document = await imageDocument(png, 'Logo', { width: 30, height: 20, dpi: 300 });
    const bounds = { x: 0, y: 0, width: 30, height: 20 };
    expect(document.title).toBe('Logo');
    expect(pageSizeMm(document)).toEqual({ width: 30, height: 20 });
    expect(documentDpi(document)).toBe(300);
    expect(printableBoundsMm(document)).toEqual(bounds);
    expect(safeAreaMm(document)).toEqual(bounds);
    expect(document.resources).toEqual([await pngResource(png, 'Logo.png')]);
    const [element] = activePage(document).elements as ImageElement[];
    expect(element).toMatchObject({
      name: 'Logo',
      type: 'image',
      resource: document.resources[0].sha256,
      fit: 'stretch',
      transform: { x: 0, y: 0, width: 30_000, height: 20_000, rotation: 0 },
      visible: true,
      locked: false,
    });
  });

  it('imageDocument defaults to a La Poste stamp at 203 dpi', async () => {
    const document = await imageDocument(fakePng(1, 1, [0, 0, 0, 255]), 'Stamp');
    expect(pageSizeMm(document)).toEqual({ width: 63.5, height: 33.9 });
    expect(documentDpi(document)).toBe(203);
  });
});

describe('the PDF module (E2-38)', () => {
  const pdf = new Uint8Array([37, 80, 68, 70]);
  /** The v6 import of a 20 by 10 mm page whose image is two grey pixels (story E3-21b). */
  const imported = () => {
    const image = pngImage(greyPng([0, 255]));
    return {
      pages: [
        {
          sourcePage: 1,
          size: { width: 20_000, height: 10_000 },
          elements: [{ id: 'image', type: 'image', resource: image.resource.sha256 }],
        },
      ],
      resources: [image],
    };
  };

  it('is loaded as each PDF or La Poste import starts, and by nothing else', async () => {
    const wasm = fakeWasm();
    wasm.importPdf.mockResolvedValue(imported());
    const loadPdf = vi.fn(() => wasm);
    const sdk = createPrinterSdk(wasm, wasm, { loadPdf });
    const document = defaultDocument();
    await sdk.render(document);
    await sdk.exportPdf([document]);
    await sdk.validate(document);
    expect(loadPdf).not.toHaveBeenCalled();
    const page = await sdk.importFirstPdfPage(pdf, 203);
    expect(wasm.importPdf).toHaveBeenCalledWith(pdf, JSON.stringify({ dpi: 203, pages: [1] }), {});
    expect(page).toMatchObject({ mimeType: 'image/png', widthMm: 20, heightMm: 10 });
    // The page's image as the PDF module wrote it, a grey PNG, with no canvas (story E3-21b).
    expect(page.data).toEqual(imported().resources[0].bytes);
    await sdk.inspectLaPoste(pdf, 'L24A');
    expect(loadPdf).toHaveBeenCalledTimes(2);
  });

  it('fails the import, and only the import, when it is not there or does not load', async () => {
    const wasm = fakeWasm();
    // The engine does not describe either failure (story E3-21b): `engine.unknown`'s message.
    const unknown = 'The engine failed with an error it did not describe.';
    await expect(createPrinterSdk(wasm, wasm).importFirstPdfPage(pdf, 203)).rejects.toThrow(unknown);
    const offline = createPrinterSdk(wasm, wasm, {
      loadPdf: () => Promise.reject(new TypeError('Failed to fetch')),
    });
    await expect(offline.inspectLaPoste(pdf, 'L24A')).rejects.toThrow(unknown);
    await expect(offline.validate(defaultDocument())).resolves.toEqual({ valid: true, errors: [] });
  });

  it('refuses a PDF without a page, as before', async () => {
    const wasm = fakeWasm();
    await expect(createPrinterSdk(wasm, wasm, { loadPdf: () => wasm }).importFirstPdfPage(pdf, 203)).rejects.toThrow(
      'PDF contains no page.',
    );
  });
});
