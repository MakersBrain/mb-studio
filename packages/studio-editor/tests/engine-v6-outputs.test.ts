// SPDX-License-Identifier: AGPL-3.0-or-later
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { inflateSync } from 'node:zlib';
import * as printerNode from '@makersbrain/printer-sdk/node';
import * as studioNode from '@makersbrain/studio-sdk/node';
import * as pdfNode from '@makersbrain/studio-sdk/pdf/node';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { pdfWrapper } from './helpers/pdf-wrapper.js';
import { MAX_DOCUMENT_BYTES } from '../src/engine/engine-methods.js';
import {
  engineErrorMessage,
  isEngineError,
  type EngineError,
  type JobOptions,
  type PrintSource,
} from '../src/engine/engine.js';
import {
  createPrinterMethods,
  createPrinterSdk,
  parseBuildInfo,
  type PdfSdkWasm,
  type PrinterSdkWasm,
  type SdkMonoPage,
  type SdkProtocolPlan,
  type StudioSdkWasm,
} from '../src/engine/printer-sdk-adapter.js';
import { unknownError } from '../src/engine/host.js';
import { adaptSdkProtocolPlan } from '../src/engine/sdk-types.js';
import { jobRequest, PRINT_PART_DOCUMENTS, printParts, printProfile } from '../src/engine/module-engine.js';
import { hostToday } from '../src/engine/template-hosts.js';
import { createWorkerSdk, serveEngine } from '../src/engine/worker-sdk.js';
import type { StudioDocument } from '../src/model/generated.js';
import type { LabelDocument } from '../src/model/model.js';
import { prepareDocumentForOutput } from '../src/output/output-preparation.js';
import { materializeBatchPages } from '../src/output/print/batch-documents.js';
import { exportBatchPdf } from '../src/output/print/batch-pdf.js';
import { parseV5Document } from '../src/formats/v5-file.js';

/**
 * Story E3-05: the outputs, imports and prints of a v6 document through the engine worker, over a `MessageChannel`,
 * as the app runs it, on the Node builds of the three modules, against mb-studio-sdk's fixtures at the pin. Its
 * acceptance criteria, as `crates/mb-studio-wasm/tests/engine_outputs.rs` and `engine_print.rs` hold them natively:
 *
 * - The batch PDF and the sheet PDF of the `template` golden filled with three records are, byte for byte, the PDFs
 *   today's adapter writes for the corpus's v5 `template` file with the same records, here and now: the batch through
 *   `materializeBatchPages` and `exportBatchPdf` (`exportPdf`), the sheet through `materializeRecord`,
 *   `prepareDocumentForOutput` and `exportSheetPdf`, as `scripts/generate_outputs_today_fixture.ts` of the SDK runs
 *   them, and both are the PDFs of `fixtures/engine-outputs-today.json`.
 * - The E2-02 plan records whose documents are the v5 corpus's (`fixtures/thermal-plan/records.json`), replayed from
 *   the converted goldens through the worker's `planPrintV6`, give the recorded plan bytes or error; the 76 records of
 *   `images` and `image-crop-small` (E1 question 4), and of `colours`, `elements` and `media-continuous-fit` (story
 *   E3-52), whose goldens print another raster on v6 on purpose, give those of `fixtures/engine-print.json`.
 * - A La Poste PDF gives through `importLaPoste` the stamps `inspectLaPoste` gives: the same pages, slots and sizes,
 *   and PNGs that decode to the same grey pixels.
 * - A PDF export through a `pdf` profile without `dpi` draws its page at 300 dpi.
 * - `cut` is refused with `export.unsupported` and its copy; `svg` was too, until mb-studio-sdk's story E4-29.
 * - Each export call of `fixtures/engine-outputs.json` gives the file's SHA-256 and the notices (story E4-24) the
 *   module gives natively.
 *
 * And story E3-06's `projectForPrint`, which C2 deletes, gives through the worker what the module gives natively.
 */

const require = createRequire(import.meta.url);
/** The checkout an SDK package is linked from: its Node bindings are `crates/<crate>/pkg/node/<lib>.cjs`. */
const checkoutOf = (specifier: string) => join(dirname(realpathSync(require.resolve(specifier))), '../../../..');
const sdkRoot = checkoutOf('@makersbrain/studio-sdk/node');
const printerSdkRoot = checkoutOf('@makersbrain/printer-sdk/node');
const sdkJson = <T>(path: string) => JSON.parse(readFileSync(join(sdkRoot, path), 'utf8')) as T;
const sdkBytes = (path: string) => new Uint8Array(readFileSync(join(sdkRoot, path)));
const studio = studioNode as unknown as StudioSdkWasm;
/**
 * The PDF module's wrapper (story E3-51), as the app's engine worker runs it: each call in a worker and an instance of
 * its own. Its results are the module's own (`pdfNode`), which the imports are checked against.
 */
const pdf: PdfSdkWasm = pdfWrapper;
const printerModule = printerNode as unknown as PrinterSdkWasm;
const sha256 = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');
const copy = <T>(value: T): T => structuredClone(value);
const encoder = new TextEncoder();

type Json = Record<string, unknown>;
interface OutputsFixture {
  documents: { template: StudioDocument };
  calls: {
    name: string;
    export: 'exportDocument' | 'planSheetV6';
    args: unknown[];
    sha256: string;
    /** An export's notices (story E4-24): none until E4-28 writes the PDF from the page scenes. */
    notices?: unknown[];
  }[];
}
interface TodayFixture {
  third: Record<string, string>;
  batch: { documents: unknown[]; sha256: string };
  sheet: { documents: unknown[]; layout: Json; options: { firstSlot: number; dpi: number }; sha256: string };
}
interface PlanRecord {
  name: string;
  call: 'single' | 'batch';
  documents: string[];
  model: string;
  options: string;
  plan: { length: number; sha256: string } | { error: string };
}
interface PdfImportCase {
  name: string;
  pdf: string;
  call: 'normalizePdf' | 'extractLaPostePdf';
  dpi: number;
  code?: string;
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
const outputs = sdkJson<OutputsFixture>('fixtures/engine-outputs.json');
const today = sdkJson<TodayFixture>('fixtures/engine-outputs-today.json');
const planRecords = sdkJson<{ records: PlanRecord[] }>('fixtures/thermal-plan/records.json').records;
const v6Plans = new Map(
  sdkJson<{ records: { name: string; plan: PlanRecord['plan'] }[] }>('fixtures/engine-print.json').records.map(
    (record) => [record.name, record.plan],
  ),
);
const pdfCases = sdkJson<{ cases: PdfImportCase[] }>('fixtures/pdf-import/records.json').cases;
const printerErrors = JSON.parse(readFileSync(join(printerSdkRoot, 'fixtures/printer-errors.json'), 'utf8')) as {
  codes: { code: string; message: string }[];
  cases: { text: string; error: { code: string } }[];
};
/** The template golden with the third record of today's PDFs, a `label-sheet` profile and a `pdf` one without dpi. */
const template = () => copy(outputs.documents.template);
/** A converted golden of the v5 corpus. */
const golden = (name: string) => sdkJson<StudioDocument>(`tools/convert-v5/fixtures/expected/${name}.mbs.json`);

/** What the modules were asked through the worker: each `renderMonoPageV6` and each `plan`, the plan as JSON text. */
interface Seen {
  rendered: { page: string; options: Json }[];
  /** Each call, with the plan when the module gave one. */
  plans: { model: string; pages: SdkMonoPage[]; options: string; copy?: SdkProtocolPlan; text?: string }[];
}
let seen: Seen = { rendered: [], plans: [] };
/** The plan JSON of a plan of the printer module: each write's bytes as a JSON array of numbers (E2-37). */
const planJson = (plan: SdkProtocolPlan) =>
  JSON.stringify(plan, (_key, value: unknown) => (value instanceof Uint8Array ? Array.from(value) : value));
const recordingStudio: StudioSdkWasm = {
  ...studio,
  renderMonoPageV6(document, page, options) {
    seen.rendered.push({ page, options: JSON.parse(options) as Json });
    return studio.renderMonoPageV6(document, page, options);
  },
};
const recordingPrinters: PrinterSdkWasm = {
  ...printerModule,
  plan(model, pages, options) {
    // Copies: through the worker the pages are the worker's and the plan's writes are transferred to the page.
    const call: Seen['plans'][number] = { model, pages: copy(pages), options };
    seen.plans.push(call);
    const plan = printerModule.plan(model, pages, options);
    call.copy = copy(plan);
    call.text = planJson(plan);
    return plan;
  },
};

/**
 * A call as the worker received it: its method, the byte length of its first argument where that is bytes, and of each
 * byte argument put beside it, shared by its hash (`resource-store.ts`).
 */
interface ReceivedCall {
  method: string;
  firstBytes?: number;
  putBytes?: number[];
}

/**
 * The engine worker as the app runs it, with the PDF module and the printer module, on the modules given (the Node
 * builds unless given; `pdf: null` for none). `printersWarm` settles once the worker's printer warm-up has planned;
 * `received` lists the calls that reached the worker, in order.
 */
function connect(modules: { studio?: StudioSdkWasm; pdf?: PdfSdkWasm | null; printers?: PrinterSdkWasm } = {}) {
  const { port1, port2 } = new MessageChannel();
  const pdfModule = modules.pdf === undefined ? pdf : modules.pdf;
  const printersWarm = new Promise<void>((resolve) =>
    port1.addEventListener('message', ({ data }: MessageEvent<{ type?: string } | null>) => {
      if (data?.type === 'printer-module') resolve();
    }),
  );
  // Before the worker's own listener: a call's arguments cross as `[args, resources]`.
  const received: ReceivedCall[] = [];
  port2.addEventListener(
    'message',
    ({
      data,
    }: MessageEvent<{ type?: string; method?: string; args?: [unknown[], { puts?: { data: unknown }[] }?] }>) => {
      if (data?.type !== 'call' || typeof data.method !== 'string') return;
      const first = data.args?.[0]?.[0];
      const puts = (data.args?.[1]?.puts ?? []).flatMap(({ data: put }) =>
        put instanceof Uint8Array ? [put.byteLength] : [],
      );
      received.push({
        method: data.method,
        ...(first instanceof Uint8Array && { firstBytes: first.byteLength }),
        ...(puts.length && { putBytes: puts }),
      });
    },
  );
  const dispatcher = serveEngine(
    async () => ({
      studio: modules.studio ?? studio,
      ...(pdfModule && { loadPdf: async () => pdfModule }),
    }),
    port2,
    async () => ({ printers: modules.printers ?? printerModule }),
  );
  const sdk = createWorkerSdk(port1, {
    ...createPrinterMethods(printerModule),
    buildInfo: parseBuildInfo(studio.buildInfo()),
  });
  cleanups.push(() => {
    dispatcher.close();
    port1.close();
    port2.close();
  });
  return Object.assign(sdk, { printersWarm, received });
}
const cleanups: (() => void)[] = [];
afterAll(() => {
  for (const cleanup of cleanups) cleanup();
});
/** The worker most tests use, its calls of the modules recorded. */
const worker = connect({ studio: recordingStudio, printers: recordingPrinters });
/** The same modules in one host, as `createPrinterSdk` puts them together. */
const oneHost = createPrinterSdk(recordingStudio, recordingPrinters, { loadPdf: async () => pdf });
// The worker's printer warm-up plans before the first print, which the tests then do not count.
beforeAll(() => worker.printersWarm);

/** What `pending` rejects with. */
async function failure(pending: Promise<unknown>): Promise<EngineError> {
  try {
    await pending;
  } catch (error) {
    return error as EngineError;
  }
  throw new Error('The call did not fail.');
}

/** The `/Width` and `/Height` of each image of a PDF the module writes. */
function imageSizes(pdfBytes: Uint8Array): [number, number][] {
  const text = Buffer.from(pdfBytes).toString('latin1');
  return [...text.matchAll(/\/Subtype \/Image \/Width (\d+) \/Height (\d+)/g)].map((match) => [
    Number(match[1]),
    Number(match[2]),
  ]);
}
const count = (bytes: Uint8Array, needle: string) => Buffer.from(bytes).toString('latin1').split(needle).length - 1;

/** The grey pixels of an 8-bit grey PNG, without interlacing, as the PDF module writes its imports' images. */
function greyPng(png: Uint8Array): { width: number; height: number; pixels: Uint8Array } {
  expect([...png.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let width = 0;
  let height = 0;
  const data: Uint8Array[] = [];
  for (let offset = 8; offset < png.length;) {
    const length = view.getUint32(offset);
    const type = Buffer.from(png.subarray(offset + 4, offset + 8)).toString('latin1');
    const chunk = png.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      width = view.getUint32(offset + 8);
      height = view.getUint32(offset + 12);
      // Bit depth 8, colour type 0 (grey), no interlacing.
      expect([chunk[8], chunk[9], chunk[12]]).toEqual([8, 0, 0]);
    } else if (type === 'IDAT') data.push(chunk);
    else if (type === 'IEND') break;
    offset += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(data));
  expect(raw.length).toBe((width + 1) * height);
  const pixels = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (width + 1)];
    for (let x = 0; x < width; x++) {
      const left = x > 0 ? pixels[y * width + x - 1] : 0;
      const up = y > 0 ? pixels[(y - 1) * width + x] : 0;
      const corner = x > 0 && y > 0 ? pixels[(y - 1) * width + x - 1] : 0;
      let predicted = 0;
      if (filter === 1) predicted = left;
      else if (filter === 2) predicted = up;
      else if (filter === 3) predicted = (left + up) >> 1;
      else if (filter === 4) {
        const estimate = left + up - corner;
        const [toLeft, toUp, toCorner] = [left, up, corner].map((value) => Math.abs(estimate - value));
        predicted = toLeft <= toUp && toLeft <= toCorner ? left : toUp <= toCorner ? up : corner;
      } else if (filter !== 0) throw new Error(`PNG filter ${filter}`);
      pixels[y * width + x] = (raw[y * (width + 1) + 1 + x] + predicted) & 255;
    }
  }
  return { width, height, pixels };
}

describe('export and planSheet of a v6 document in the worker (E3-05)', () => {
  it("writes the batch PDF and the sheet PDF of the template golden that today's adapter writes", async () => {
    // Today's editor: the corpus's v5 template, as it opens it, with the third record.
    const document = parseV5Document(
      readFileSync(join(sdkRoot, 'tools/convert-v5/fixtures/v5/template.mbs.json'), 'utf8'),
    );
    document.data!.records.push(today.third);
    // BatchPanel: each record once.
    const pages = await materializeBatchPages(document, worker, [], undefined);
    const todayBatch = await exportBatchPdf(
      worker,
      pages.map((page) => ({ document: page.document, copies: 1 })),
    );
    // SheetPanel in records mode: each record as the data holds it, which the engine fills (story E3-22).
    const sources = await Promise.all(
      document.data!.records.map((record) => worker.materializeRecord(document, record)),
    );
    const prepared = await Promise.all(
      sources.map(
        async (source) => (await prepareDocumentForOutput(source, { materializer: worker, measurer: worker })).document,
      ),
    );
    const todaySheet = await worker.exportSheetPdf(
      prepared as LabelDocument[],
      today.sheet.layout as never,
      today.sheet.options,
    );
    expect([sha256(todayBatch.bytes), sha256(todaySheet.bytes)]).toEqual([today.batch.sha256, today.sheet.sha256]);
    expect([todayBatch.notices, todaySheet.notices]).toEqual([[], []]);

    const records = { indices: [0, 1, 2] };
    const batch = await worker.engine.export(template(), { format: 'pdf', profile: 'thermal', records });
    const sheet = await worker.engine.export(template(), { format: 'pdf', profile: 'sheet', records });
    // Page for page: one page per record, and one sheet of the three labels.
    expect([count(batch.bytes, '/Type /Page '), count(sheet.bytes, '/Type /Page ')]).toEqual([3, 1]);
    expect(Buffer.from(batch.bytes).equals(Buffer.from(todayBatch.bytes))).toBe(true);
    expect(Buffer.from(sheet.bytes).equals(Buffer.from(todaySheet.bytes))).toBe(true);
    // The rasters v5 prints embed no font, so they have no notices (story E4-24).
    expect([batch.notices, sheet.notices]).toEqual([[], []]);
    // The same in one host.
    const inOneHost = await oneHost.engine.export(template(), { format: 'pdf', profile: 'sheet', records });
    expect(sha256(inOneHost.bytes)).toBe(today.sheet.sha256);
    expect(inOneHost.notices).toEqual([]);
  });

  it('draws a pdf profile without dpi at 300 dpi, and the thermal profile at its own', async () => {
    const document = template();
    expect(document.outputs?.find((profile) => profile.id === 'pdf')).not.toHaveProperty('dpi');
    // 60 x 22 mm at 300 dpi, then at 203 dpi.
    expect(imageSizes((await worker.engine.export(document, { format: 'pdf', profile: 'pdf' })).bytes)).toEqual([
      [709, 260],
    ]);
    expect(imageSizes((await worker.engine.export(document, { format: 'pdf', profile: 'thermal' })).bytes)).toEqual([
      [480, 176],
    ]);
    // Each record's page, `copies` times.
    const copies = await worker.engine.export(document, {
      format: 'pdf',
      profile: 'pdf',
      records: { indices: [2, 0] },
      copies: 2,
    });
    expect(imageSizes(copies.bytes)).toEqual(Array.from({ length: 4 }, () => [709, 260]));
  });

  it('gives each call of fixtures/engine-outputs.json the bytes and the notices the module gives natively', async () => {
    const argument = (value: unknown) => {
      const form = value as { $document?: 'template'; $file?: string; $json?: unknown };
      if (form.$document) return outputs.documents[form.$document];
      if (form.$file) return sdkJson<StudioDocument>(form.$file);
      return form.$json;
    };
    expect(outputs.calls.map((call) => call.export)).toEqual(expect.arrayContaining(['exportDocument', 'planSheetV6']));
    for (const call of outputs.calls) {
      const args = call.args.map(argument);
      if (call.export === 'exportDocument') {
        // An export's file, and its notices beside it (story E4-24).
        const file = await worker.engine.export(copy(args[0]) as StudioDocument, args[1] as never);
        expect(sha256(file.bytes), call.name).toBe(call.sha256);
        expect(file.notices, call.name).toEqual(call.notices);
      } else {
        // A plan crosses as an object: the module's JSON text of it, which keeps its keys' order, is what it hashed.
        const plan = encoder.encode(JSON.stringify(await worker.engine.planSheet(args[0] as never)));
        expect(sha256(plan), call.name).toBe(call.sha256);
      }
    }
    // The SVG export (mb-studio-sdk's story E4-29) is among them, though the editor does not call it until E4-31.
    expect(outputs.calls.some((call) => JSON.stringify(call.args[1]).includes('"format":"svg"'))).toBe(true);
  });

  it('plans the sheet of the v5 planSheet for the same grid, but its id', async () => {
    const imposition = template().outputs!.find((profile) => profile.id === 'sheet')!.imposition!;
    const plan = await worker.engine.planSheet({ itemCount: 3, label: { width: 60_000, height: 22_000 }, imposition });
    const todayPlan = await worker.planSheet(
      { itemCount: 3, labelWidthUm: 60_000, labelHeightUm: 22_000 },
      today.sheet.layout as never,
      today.sheet.options,
    );
    expect(plan).toEqual({ ...todayPlan, layout: { ...todayPlan.layout, id: 'grid' } });
  });

  // Since mb-studio-sdk's story E4-29 the engine writes `svg`; it refuses `cut` until E6b.
  it('refuses cut with export.unsupported, whose copy the editor shows', async () => {
    for (const format of ['cut'] as const) {
      for (const sdk of [worker, oneHost]) {
        const error = await failure(sdk.engine.export(template(), { format, profile: 'thermal' }));
        expect(error).toEqual({
          version: 1,
          code: 'export.unsupported',
          message: 'This export format is not available yet.',
        });
        expect(engineErrorMessage(error)).toBe('This export format is not available yet.');
      }
    }
  });
});

/** The `JobOptions` that write a record's options, with `batch` for a batch record. */
function jobOptions(record: PlanRecord): JobOptions {
  const options = JSON.parse(record.options) as {
    copies: number;
    density?: number;
    streaming: boolean;
    lzo: boolean;
    continuous?: {
      cutMode: 'after-each' | 'after-job' | 'none';
      extraFeedBeforeUm: number;
      extraFeedAfterUm: number;
      chainCopies: boolean;
    };
  };
  return {
    copies: options.copies,
    ...(options.density !== undefined && { density: options.density }),
    streaming: options.streaming,
    lzo: options.lzo,
    ...(options.continuous && {
      cutMode: options.continuous.cutMode,
      extraFeedBefore: options.continuous.extraFeedBeforeUm,
      extraFeedAfter: options.continuous.extraFeedAfterUm,
      chainCopies: options.continuous.chainCopies,
    }),
    ...(record.call === 'batch' && { batch: true }),
  };
}
/** The code of the printer module's error a recorded error text stands for (E2-37), and its fixed message. */
function printerError(text: string): { code: string; message: string } {
  const code = printerErrors.cases.find((test) => test.text === text)?.error.code;
  const message = printerErrors.codes.find((item) => item.code === code)?.message;
  if (!code || !message) throw new Error(`printer-errors.json has no code for ${JSON.stringify(text)}`);
  return { code, message };
}

describe('planPrint renders a v6 print in the worker and plans it there (E3-05)', () => {
  const corpus = planRecords.filter((record) => record.documents.every((id) => id.startsWith('v5/')));
  const v6Raster = (name: string) =>
    (sdkJson<{ v6?: unknown }>(`tools/convert-v5/fixtures/expected/${name}.thermal.json`).v6 ?? undefined) !==
    undefined;
  const goldens = new Map<string, StudioDocument>();
  const goldenOf = (id: string) => {
    const name = id.slice('v5/'.length);
    if (!goldens.has(name)) goldens.set(name, golden(name));
    return copy(goldens.get(name)!);
  };

  it('covers the 208 records of the corpus and the 76 of the v6 rasters', () => {
    const v6 = corpus.filter((record) => record.documents.some((id) => v6Raster(id.slice(3))));
    expect([corpus.length - v6.length, v6.length]).toEqual([208, 76]);
    expect(v6.every((record) => v6Plans.has(record.name))).toBe(true);
  });

  it.each(corpus.map((record) => [record.name, record] as const))('replays %s', async (_name, record) => {
    const expected = record.documents.some((id) => v6Raster(id.slice(3))) ? v6Plans.get(record.name)! : record.plan;
    const documents = record.documents.map(goldenOf);
    seen = { rendered: [], plans: [] };
    let plan: unknown;
    let error: unknown;
    try {
      plan = await worker.engine.planPrint({ documents }, record.model, jobOptions(record));
    } catch (thrown) {
      error = thrown;
    }
    // Each golden's one page, through its thermal profile at its dpi.
    expect(seen.rendered).toEqual(
      documents.map((document) => ({
        page: document.pages[0].id,
        options: { dpi: printProfile(document)!.dpi, profile: printProfile(document)!.id },
      })),
    );
    // One plan of every page, with the record's options, `batch` for a batch.
    expect(seen.plans).toHaveLength(1);
    const [call] = seen.plans;
    expect(call.model).toBe(record.model);
    expect(call.pages).toHaveLength(documents.length);
    expect(JSON.parse(call.options)).toEqual({
      ...(JSON.parse(record.options) as Json),
      ...(record.call === 'batch' && { batch: true }),
    });
    if ('error' in expected) {
      expect(isEngineError(error)).toBe(true);
      expect(error).toMatchObject(printerError(expected.error));
    } else {
      expect(error).toBeUndefined();
      const { text, copy: module } = call as Required<typeof call>;
      expect({ length: Buffer.byteLength(text), sha256: sha256(text) }).toEqual(expected);
      expect(plan).toEqual(adaptSdkProtocolPlan(module.protocol, module.actions, module.source_commit));
    }
  });

  it('sends a template and its records in parts, and plans every page once, as in one host', async () => {
    const document = template();
    const rows = Array.from({ length: 40 }, (_, index) => ({ name: `Item ${index}`, price: `${index}.00`, qty: '1' }));
    const source: PrintSource = { template: document, records: { rows } };
    expect(
      printParts(source, PRINT_PART_DOCUMENTS).map((part) =>
        'records' in part && 'rows' in part.records ? part.records.rows.length : 0,
      ),
    ).toEqual([PRINT_PART_DOCUMENTS, PRINT_PART_DOCUMENTS, 40 - 2 * PRINT_PART_DOCUMENTS]);
    // A batch: a job that is not one prints one page.
    const options: JobOptions = { copies: 1, streaming: false, lzo: false, batch: true };
    seen = { rendered: [], plans: [] };
    const parted = await worker.engine.planPrint(source, 'ql-1100', options);
    const inWorker = seen;
    seen = { rendered: [], plans: [] };
    const inline = await oneHost.engine.planPrint(copy(source), 'ql-1100', options);
    expect(inWorker.plans).toHaveLength(1);
    expect(inWorker.plans[0].pages).toHaveLength(40);
    expect(inWorker.plans[0].text).toBe(seen.plans[0].text);
    expect(parted).toEqual(inline);
    // Each record fills the template with the host's language and today's date.
    expect(inWorker.rendered.map(({ options: sent }) => sent)).toEqual(
      rows.map((record) => ({
        dpi: 203,
        profile: 'thermal',
        record,
        locale: globalThis.navigator?.language || 'en',
        currentDate: hostToday(),
      })),
    );
    // A stored record by index, and the same print of the documents materialize gives.
    seen = { rendered: [], plans: [] };
    const byIndex = await worker.engine.planPrint(
      { template: document, records: { indices: [2, 0] } },
      'ql-1100',
      options,
    );
    const materialized = await worker.engine.materialize(document, { records: { indices: [2, 0] } });
    const byDocument = await worker.engine.planPrint(
      { documents: materialized.map((record) => record.document) },
      'ql-1100',
      options,
    );
    expect(byIndex).toEqual(byDocument);
    // The printer module refuses two pages of a job that is not a batch, as it refuses a v5 print's.
    const single = await failure(
      worker.engine.planPrint({ template: document, records: { indices: [0, 1] } }, 'ql-1100', { copies: 1 }),
    );
    expect(isEngineError(single)).toBe(true);
    expect(single.message).toBe('A job that is not a batch prints exactly one page.');
  });

  it('prints through the default output where it is thermal, and every page the profile lists', () => {
    const document = template();
    const thermal = document.outputs!.find((profile) => profile.kind === 'thermal')!;
    expect(printProfile(document)).toBe(thermal);
    expect(printProfile({ ...document, defaultOutput: 'pdf' })).toBe(thermal);
    const second = { ...thermal, id: 'second', dpi: 300 };
    expect(printProfile({ ...document, outputs: [...document.outputs!, second], defaultOutput: 'second' })).toBe(
      second,
    );
    expect(
      printProfile({ ...document, outputs: document.outputs!.filter((profile) => profile.kind !== 'thermal') }),
    ).toBeUndefined();
  });

  it('draws each record of a template page by page, on the pages its profile lists', async () => {
    const document = template();
    // A second page, empty: the order of the pages drawn is what counts.
    const twoPages = { ...document, pages: [...document.pages, { ...document.pages[0], id: 'page-2', elements: [] }] };
    const drawn = async (source: StudioDocument) => {
      seen = { rendered: [], plans: [] };
      await worker.engine.planPrint({ template: source, records: { indices: [0, 1] } }, 'ql-1100', {
        copies: 1,
        batch: true,
      });
      return seen.rendered.map(({ page, options: sent }) => `${String(sent.record)}:${page}`);
    };
    expect(await drawn(twoPages)).toEqual(['0:page-1', '0:page-2', '1:page-1', '1:page-2']);
    const listed = {
      ...twoPages,
      outputs: twoPages.outputs!.map((profile) =>
        profile.kind === 'thermal' ? { ...profile, pages: ['page-2'] } : profile,
      ),
    };
    expect(await drawn(listed)).toEqual(['0:page-2', '1:page-2']);
  });

  it('drops the pages kept for a job whose later part fails, in the worker that holds them', async () => {
    const sdk = connect({ printers: printerModule });
    await sdk.printersWarm;
    // More data than a QR code holds, in the second part: the first part's pages are kept in the worker meanwhile.
    const rows = Array.from({ length: 2 * PRINT_PART_DOCUMENTS }, (_, index) => ({
      name: index === PRINT_PART_DOCUMENTS + 2 ? 'x'.repeat(3000) : `Item ${index}`,
      price: '1.00',
      qty: '1',
    }));
    const error = await failure(
      sdk.engine.planPrint({ template: template(), records: { rows } }, 'ql-1100', { copies: 1, batch: true }),
    );
    expect(isEngineError(error)).toBe(true);
    expect(error.code).toMatch(/^render\.qr/);
    await vi.waitFor(() =>
      expect(sdk.received.map(({ method }) => method).filter((method) => /Print/.test(method))).toEqual([
        'renderPrintPart',
        'planPrintPart',
        'dropPrint',
      ]),
    );
  });

  it('rejects a source that is no PrintSource with engine.unknown, in either host', async () => {
    for (const sdk of [worker, oneHost])
      for (const source of [{ template: template(), records: {} }, null])
        expect(await failure(sdk.engine.planPrint(source as never, 'ql-1100', { copies: 1 }))).toEqual(unknownError());
  });

  it('rejects with EngineErrors only: a document without a thermal profile, a cancelled print, a printer refusal', async () => {
    const document = template();
    const noThermal = { ...document, outputs: document.outputs!.filter((profile) => profile.kind !== 'thermal') };
    for (const sdk of [worker, oneHost]) {
      const error = await failure(sdk.engine.planPrint({ documents: [noThermal] }, 'ql-1100', { copies: 1 }));
      expect(error).toEqual({
        version: 1,
        code: 'request.invalid_json',
        message: 'The request is not JSON of the form the label engine reads.',
        details: { field: '/outputs' },
      });
      seen = { rendered: [], plans: [] };
      const cancelled = await failure(
        sdk.engine.planPrint({ documents: [document] }, 'ql-1100', { copies: 1 }, { signal: AbortSignal.abort() }),
      );
      expect(cancelled).toMatchObject({ version: 1, code: 'engine.cancelled' });
      expect(seen.rendered).toEqual([]);
      const unknownModel = await failure(
        sdk.engine.planPrint({ documents: [document] }, 'no-such-printer', { copies: 1 }),
      );
      expect(isEngineError(unknownModel)).toBe(true);
      // A page the profile does not have is the module's own error.
      const missingPage = await failure(
        sdk.engine.planPrint(
          {
            documents: [
              { ...document, outputs: document.outputs!.map((profile) => ({ ...profile, pages: ['nowhere'] })) },
            ],
          },
          'ql-1100',
          { copies: 1 },
        ),
      );
      expect(isEngineError(missingPage)).toBe(true);
    }
  });

  it('writes the printer module the options a v5 print writes', () => {
    expect(JSON.parse(jobRequest({ copies: 2 }))).toEqual({ copies: 2, streaming: false, lzo: false });
    expect(
      JSON.parse(
        jobRequest({
          copies: 1,
          density: 3,
          streaming: true,
          lzo: true,
          cutMode: 'after-job',
          extraFeedAfter: 500,
          batch: true,
        }),
      ),
    ).toEqual({
      copies: 1,
      density: 3,
      streaming: true,
      lzo: true,
      continuous: { cutMode: 'after-job', extraFeedBeforeUm: 0, extraFeedAfterUm: 500, chainCopies: false },
      batch: true,
    });
  });
});

describe('the v6 imports run in the PDF module, through the worker (E3-05)', () => {
  const laPoste = pdfCases.filter((test) => test.call === 'extractLaPostePdf');
  const pages = pdfCases.filter((test) => test.call === 'normalizePdf');

  it('covers the La Poste and the page cases of fixtures/pdf-import/records.json', () => {
    expect(laPoste.map((test) => test.code)).toEqual(['L24A', 'L16A']);
    expect(pages.length).toBeGreaterThan(0);
  });

  it.each(laPoste.map((test) => [test.name, test] as const))(
    'cuts the stamps inspectLaPoste gives, pixel for pixel: %s',
    async (_name, test) => {
      const bytes = sdkBytes(`fixtures/pdf-import/${test.pdf}`);
      const format = test.code as 'L24A' | 'L16A';
      const stamps = await worker.engine.importLaPoste(bytes, { format, dpi: test.dpi });
      const inspected = await worker.inspectLaPoste(bytes, format, { dpi: test.dpi });
      expect(stamps).toHaveLength(inspected.length);
      expect(stamps).toHaveLength(test.rasters.length);
      stamps.forEach((stamp, index) => {
        const slot = inspected[index];
        expect([stamp.sourcePage, stamp.slot]).toEqual([slot.sourcePage, slot.slot]);
        expect(stamp.size).toEqual({ width: slot.widthMm * 1000, height: slot.heightMm * 1000 });
        const image = greyPng(stamp.image.bytes);
        expect([image.width, image.height]).toEqual([slot.preview.width, slot.preview.height]);
        const grey = slot.preview.rgba.filter((_, offset) => offset % 4 === 0);
        expect(Buffer.from(image.pixels).equals(Buffer.from(grey)), `stamp ${index}`).toBe(true);
        expect(sha256(image.pixels)).toBe(test.rasters[index].pixelsSha256);
        expect(stamp.image.resource).toEqual({
          sha256: sha256(stamp.image.bytes),
          mediaType: 'image/png',
          byteLength: stamp.image.bytes.byteLength,
        });
      });
      // The pages asked for alone, as inspectLaPoste filters them.
      const first = await worker.engine.importLaPoste(bytes, { format, dpi: test.dpi, pages: [1] });
      const firstInspected = await worker.inspectLaPoste(bytes, format, { dpi: test.dpi, pages: [1] });
      expect(first.map((stamp) => stamp.slot)).toEqual(firstInspected.map((slot) => slot.slot));
    },
  );

  it.each(pages.map((test) => [test.name, test] as const))(
    'imports the pages normalizePdf renders, as PNGs: %s',
    async (_name, test) => {
      const bytes = sdkBytes(`fixtures/pdf-import/${test.pdf}`);
      const options = { dpi: test.dpi, ...(test.firstPageOnly && { pages: [1] }) };
      const content = await worker.engine.importPdf(bytes, options);
      expect(content).toEqual(pdfNode.importPdf(bytes, JSON.stringify(options)));
      expect(content.pages).toHaveLength(test.rasters.length);
      content.pages.forEach((page, index) => {
        const raster = test.rasters[index];
        expect([page.sourcePage, page.size.width, page.size.height]).toEqual([
          raster.sourcePage ?? raster.page,
          raster.widthUm,
          raster.heightUm,
        ]);
        const [element] = page.elements as { resource: string }[];
        const resource = content.resources.find((item) => item.resource.sha256 === element.resource)!;
        const image = greyPng(resource.bytes);
        expect([image.width, image.height]).toEqual([raster.rasterWidth, raster.rasterHeight]);
        expect(sha256(image.pixels)).toBe(raster.pixelsSha256);
      });
    },
  );

  it('cuts a PDF over 16 MiB on the page and in the adapter, and rejects with EngineErrors only', async () => {
    const importPdf = vi.fn(pdf.importPdf);
    const importLaPoste = vi.fn(pdf.importLaPoste);
    const spied = { ...pdf, importPdf, importLaPoste };
    const sdk = connect({ pdf: spied });
    const big = new Uint8Array(MAX_DOCUMENT_BYTES + 1000);
    // The page posts the first 16 MiB and one byte to the worker, which the module refuses alike.
    for (const [spy, pending] of [
      [importPdf, sdk.engine.importPdf(big, { dpi: 72 })],
      [importLaPoste, sdk.engine.importLaPoste(big, { format: 'L24A' })],
    ] as const) {
      expect(await failure(pending)).toMatchObject({ version: 1, code: 'request.too_large' });
      expect((spy.mock.calls.at(-1)![0] as Uint8Array).byteLength).toBe(MAX_DOCUMENT_BYTES + 1);
    }
    // The La Poste workflow passes one PDF to each of its imports, so it crosses once, shared by its hash (story
    // E3-21b): the call carries it emptied, and the put beside it the bytes the page cut.
    expect(sdk.received.filter(({ method }) => method === 'importPdf' || method === 'importLaPoste')).toEqual([
      { method: 'importPdf', firstBytes: MAX_DOCUMENT_BYTES + 1 },
      { method: 'importLaPoste', firstBytes: 0, putBytes: [MAX_DOCUMENT_BYTES + 1] },
    ]);
    // In one host, the adapter cuts it before the module reads it.
    const inOneHost = createPrinterSdk(studio, printerModule, { loadPdf: async () => spied });
    for (const [spy, pending] of [
      [importPdf, inOneHost.engine.importPdf(big, { dpi: 72 })],
      [importLaPoste, inOneHost.engine.importLaPoste(big, { format: 'L24A' })],
    ] as const) {
      expect(await failure(pending)).toMatchObject({ version: 1, code: 'request.too_large' });
      expect((spy.mock.calls.at(-1)![0] as Uint8Array).byteLength).toBe(MAX_DOCUMENT_BYTES + 1);
    }
    const bytes = sdkBytes('fixtures/pdf-import/vector-a4.pdf');
    const errors = [
      await failure(worker.engine.importPdf(new Uint8Array([1, 2, 3]), { dpi: 72 })),
      await failure(worker.engine.importPdf(bytes, { dpi: 72, pages: [] })),
      await failure(worker.engine.importLaPoste(bytes, { format: 'X99' as never })),
      await failure(worker.engine.importPdf(bytes, { dpi: 72 }, { signal: AbortSignal.abort() })),
      // Without a PDF module.
      await failure(connect({ pdf: null }).engine.importPdf(bytes, { dpi: 72 })),
      await failure(createPrinterSdk(studio, printerModule).engine.importLaPoste(bytes, { format: 'L24A' })),
    ];
    expect(errors.map((error) => (isEngineError(error) ? error.code : error))).toEqual([
      'pdf.invalid',
      'request.invalid_json',
      'laposte.unknown_format',
      'engine.cancelled',
      'engine.unknown',
      'engine.unknown',
    ]);
  });
});

describe('projectForPrint, until C2 (E3-06)', () => {
  const dated = { locale: 'en', currentDate: '2026-12-28' };
  const native = (document: StudioDocument, profile: string, request: Json) =>
    JSON.parse(
      studioNode.projectForPrint(encoder.encode(JSON.stringify(document)), profile, JSON.stringify(request)),
    ) as unknown;

  it('gives the projection the module gives natively, every resource with its data', async () => {
    const images = golden('resources');
    const projected = await worker.engine.projectForPrint(copy(images), 'thermal', dated);
    expect(projected).toEqual(native(images, 'thermal', dated));
    const resources = (projected[0].document as { resources: { dataBase64: string }[] }).resources;
    expect(resources.length).toBeGreaterThan(0);
    expect(resources.every((resource) => resource.dataBase64.length > 0)).toBe(true);
    // Again, now that the worker holds the resources: the module writes them from its store.
    expect(await worker.engine.projectForPrint(copy(images), 'thermal', dated)).toEqual(projected);
    const request = { records: { indices: [2, 0] }, ...dated };
    const records = await worker.engine.projectForPrint(template(), 'thermal', request);
    expect(records).toEqual(native(template(), 'thermal', request));
    expect(records.map((entry) => [entry.record, entry.page])).toEqual([
      [0, 'page-1'],
      [1, 'page-1'],
    ]);
  });

  it('refuses a job over the limits with print.too_large, an EngineError with its details', async () => {
    const request = { limits: { requestBytes: 100 }, ...dated };
    const error = await failure(worker.engine.projectForPrint(template(), 'thermal', request));
    expect(isEngineError(error)).toBe(true);
    expect(error).toMatchObject({ code: 'print.too_large', details: { limit: 'request', limitBytes: 100 } });
    expect(error.details?.bytes).toBeGreaterThan(100);
    expect(error.message).toContain('{service}');
    const one = await failure(
      worker.engine.projectForPrint(template(), 'thermal', {
        records: { indices: [0, 1] },
        limits: { documentBytes: 100 },
      }),
    );
    expect(one).toMatchObject({ code: 'print.too_large', details: { limit: 'document', item: 0, limitBytes: 100 } });
  });
});

describe('the host fills the language and the date of an export and a projection (E3-05)', () => {
  it('passes the host’s language and today’s date where the request names neither', async () => {
    const exportDocument = vi.fn(studio.exportDocument);
    const projectForPrint = vi.fn(studio.projectForPrint);
    const planSheetV6 = vi.fn(studio.planSheetV6);
    const sdk = connect({ studio: { ...studio, exportDocument, projectForPrint, planSheetV6 } });
    const sent = (spy: typeof exportDocument | typeof projectForPrint) =>
      JSON.parse(spy.mock.calls.at(-1)!.at(-1) as string) as Json;
    try {
      vi.stubGlobal('navigator', { language: 'de-CH' });
      await sdk.engine.export(template(), { format: 'png', profile: 'thermal', records: { indices: [0] } });
      expect(sent(exportDocument)).toEqual({
        format: 'png',
        profile: 'thermal',
        records: { indices: [0] },
        locale: 'de-CH',
        currentDate: hostToday(),
      });
      await sdk.engine.projectForPrint(template(), 'thermal', {});
      expect(sent(projectForPrint)).toEqual({ locale: 'de-CH', currentDate: hostToday() });
      vi.stubGlobal('navigator', undefined);
      await sdk.engine.projectForPrint(template(), 'thermal', { locale: 'fr', currentDate: '2026-01-02' });
      expect(sent(projectForPrint)).toEqual({ locale: 'fr', currentDate: '2026-01-02' });
      await sdk.engine.export(template(), { format: 'pdf', profile: 'pdf' });
      expect(sent(exportDocument)).toMatchObject({ locale: 'en', currentDate: hostToday() });
    } finally {
      vi.unstubAllGlobals();
    }
    // A sheet plan fills no record: it crosses as the caller gives it.
    const request = {
      itemCount: 1,
      label: { width: 60_000, height: 22_000 },
      imposition: template().outputs![1].imposition!,
    };
    await sdk.engine.planSheet(request);
    expect(JSON.parse(planSheetV6.mock.calls[0][0])).toEqual(request);
  });

  it('rejects a cancelled call before the module runs, in either host', async () => {
    const aborted = { signal: AbortSignal.abort() };
    for (const sdk of [worker, oneHost])
      for (const pending of [
        sdk.engine.export(template(), { format: 'pdf', profile: 'pdf' }, aborted),
        sdk.engine.planSheet({ itemCount: 1, label: { width: 1, height: 1 }, imposition: {} as never }, aborted),
        sdk.engine.projectForPrint(template(), 'thermal', {}, aborted),
      ])
        expect(await failure(pending)).toMatchObject({ version: 1, code: 'engine.cancelled' });
  });
});
