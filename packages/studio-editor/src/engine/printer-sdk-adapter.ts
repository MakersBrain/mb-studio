// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The adapter from the editor's `Engine` and the printer module to the editor's `PrinterSdk`, sheet export,
 * materialization and measurement contracts (stories E2-18 and E3-21b). The Studio module (`@makersbrain/studio-sdk/web`)
 * validates, renders, measures, materializes, exports and imports documents, behind the `Engine` (`editor-engine.ts`,
 * over the engine worker's methods, `module-engine.ts`); the printer module (`@makersbrain/printer-sdk/web`, built
 * without the Studio code: E2-12's printers-only build) holds the printer catalogue, media, planning, status and
 * execution. The host loads and initialises both and passes them in, so this package depends on neither SDK (E0-16):
 * `StudioSdkWasm`, `PdfSdkWasm` and `PrinterSdkWasm` type the functions the engine and the adapter call.
 *
 * The adapter comes in parts, so that each module can run in its host (stories E2-34 and E2-45a): the document methods
 * over the `Engine` (`createStudioMethods`), the printer module's (`createPrinterMethods`: its catalogue, media, status
 * and execution on the page, its `plan` in the engine worker), and the print over the `Engine`'s `planPrint`
 * (`createPrintMethods`), which renders each page and plans the pages in the host that holds both modules, so the pages
 * never cross. Since story E3-21b the document methods run on the page and call the `Engine` alone: each sends the
 * editor's document as v6 holds it (`engineDocument`), and none builds a v5 or v4 document. `createPrinterSdk` puts
 * them together over two modules in one host (`createLocalEngine`).
 *
 * - The outputs of story E3-21 call `renderPage`, `measure` and `export`; the Sheets preview's check (`validate`) the
 *   `Engine`'s `validate` of the v6 document; the sheet preview `planSheet`, with the imposition of the `label-sheet`
 *   profile the sheet panel exports through (`sheetImposition`); the records `materialize`, `planZoneBatch` and
 *   `materializeZoneBatch` (story E3-22, `v6-records.ts`); a print `planPrint`, with a v6 `PrintSource`.
 * - PDF and La Poste imports run in the Studio SDK's PDF module (story E2-38), which only the engine worker loads, on
 *   its first import (story E3-51): the PDF import through `importPdf`, whose first page's image it gives, and La Poste
 *   through `importLaPoste`, whose stamps it shows by their grey pixels (`greyPngPixels`) and makes each into a
 *   one-image document (`imageDocument`). `validateCanonical`, the v5 file path's check, stays on the Studio module's
 *   `validateDocument` until E3-23.
 *
 * The document methods throw the `Engine`'s errors as the editor's call sites read them (`adapterError`): the Studio
 * module's own as a `StudioSdkError` (story E2-36), the printer module's as a `PrinterModuleError` with the code's fixed
 * message (story E2-37), a record's as a `DocumentMaterializationError`, and a cancelled call as an `AbortError`.
 */
import { assertDocumentReadyForOutput } from '../core/continuous.js';
import type { StudioDocument } from '../model/generated.js';
import { base64Of } from '../core/resource-data.js';
import {
  activePage,
  DEFAULT_PROFILE_DPI,
  defaultDocument,
  documentDpi,
  pageShape,
  uuid,
  type LabelDocument,
  type ResourceFile,
} from '../model/model.js';
import { withPageSetup } from '../core/page-setup.js';
import { transformFromMm } from '../model/units.js';
import { refusesBatch } from './batch-jobs.js';
import { createLocalEngine, type EditorEngine } from './editor-engine.js';
import type { CanonicalValidator } from './engine-methods.js';
import {
  engineErrorMessage,
  isEngineError,
  type Engine,
  type EngineError,
  type ImportedContent,
  type JobOptions,
  type LaPosteStamp,
  type RgbaImage,
} from './engine.js';
import { greyPngPixels, greyPreview } from './grey-png.js';
import { cancelledError, isTrap, unknownError } from './host.js';
import {
  DocumentMaterializationError,
  isZoneBatchPlanForRequest,
  type DocumentMaterializer,
  type MaterializeOptions,
  type ZoneBatchOptions,
} from './materialization.js';
import { printProfile } from './module-engine.js';
import { printerCall } from './printer-calls.js';
import { PRINTER_ERROR_CODES, PrinterModuleError } from './printer-error.js';
import { ownTexts } from './sdk-document.js';
import {
  combinedDocument,
  combinedRuns,
  engineDocument,
  outputProfile,
  sheetImposition,
  sheetProfile,
} from './engine-document.js';
import { recordDocument, recordError, templateDocument } from './v6-records.js';
import { templateOptions } from './template-hosts.js';
import { STUDIO_ERROR_CODES, StudioSdkError, uniqueNotices } from './studio-errors.js';
import { sdkPlanExecutor, type SdkExecutePlan } from './sdk-executor.js';
import {
  adaptSdkProtocolPlan,
  isSheetPlan,
  type DocumentMeasurement,
  type DocumentMeasurer,
  type MediaPreset,
  type PrinterDefinition,
  type PrinterSdk,
  type PrinterStatus,
  type PrintJobOptions,
  type ProtocolPlan,
  type RasterPreview,
  type SdkCall,
  type SdkPlanAction,
  type SheetDefinition,
  type SheetDiagnostic,
  type SheetExporter,
} from './sdk-types.js';

/**
 * The functions of the Studio SDK's WebAssembly module that the engine (`module-engine.ts`), the inline host and the
 * adapter call, as `@makersbrain/studio-sdk/web` exports them once its `init()` has run. The v6 functions (stories
 * E3-04 and E3-05) take a v6 document as the UTF-8 bytes of its JSON, cut to one byte over 16 MiB (`boundDocument`),
 * and their other arguments as JSON text; `renderPage` returns the module's `RgbaPage`, an `RgbaImage`,
 * `renderMonoPageV6` the page `renderPage` draws as the `MonoPage` the printer module plans, `exportDocument` the
 * file's bytes with its notices (`SdkExportedFile`, story E4-24), and the others JSON text of `MeasureResult`,
 * `MaterializedRecord[]`, `ZoneBatchPlan`, `StudioDocument[]`, `DocumentFields`, the resolved record, a `SheetPlan` and
 * story E3-06's `ProjectedDocument[]`, which C2 deletes. The engine worker puts each resource into the module's store once (`putResource`, story E2-35),
 * and the documents then name it with an empty `dataBase64`, which every function reads from the store; a resource the
 * store lacks makes a function throw the wire error of `resource.missing`. `validateDocument` checks a v5 value, for
 * the v5 file path until E3-23. The module's v5 renderers, which nothing in the editor calls since story E3-21b, are
 * not listed. The members are function properties rather than methods, so that checking the real module against them
 * compares parameters strictly (tests/studio-sdk-wasm-types.ts).
 */
export interface StudioSdkWasm {
  buildInfo: () => string;
  putResource: (sha256: string, mediaType: string, bytes: Uint8Array) => void;
  /**
   * Keeps in the store only the hashes of the JSON array `keepJson` (story E2-47); a list that is not an array of
   * SHA-256s throws `request.invalid_json` and leaves the store as it was.
   */
  retainResources: (keepJson: string) => void;
  /** A template against a JSON `EvaluationContext` without `now` (`evaluationContextJson`). */
  evaluate: (source: string, contextJson: string) => string;
  /** A v5 value against the v5 schema: the JSON array of its errors' messages. */
  validateDocument: (input: string) => string;
  /**
   * A v6 document's bytes against `mb_studio_render::model::validate` (story E2-40): `optionsJson` is the JSON of
   * `ValidateOptions`, the result the JSON of `ValidationResult`.
   */
  validate: (json: Uint8Array, optionsJson: string) => string;
  renderPage: (document: Uint8Array, page: string, optionsJson: string) => RgbaImage;
  measure: (document: Uint8Array, optionsJson: string) => string;
  materialize: (document: Uint8Array, requestJson: string) => string;
  planZoneBatchV6: (document: Uint8Array, requestJson: string) => string;
  materializeZoneBatchV6: (document: Uint8Array, requestJson: string) => string;
  fields: (document: Uint8Array) => string;
  resolveRecord: (document: Uint8Array, recordJson: string, optionsJson: string) => string;
  exportDocument: (document: Uint8Array, requestJson: string) => SdkExportedFile;
  planSheetV6: (requestJson: string) => string;
  renderMonoPageV6: (document: Uint8Array, page: string, optionsJson: string) => SdkMonoPage;
  projectForPrint: (document: Uint8Array, profile: string, requestJson: string) => string;
}

/**
 * What the Studio module's `exportDocument` returns (`ExportedFile` of `@makersbrain/studio-sdk/web`, story E4-24): the
 * file's bytes, and its notices, which the engine checks (`isEngineError`) before it gives them as `EngineError`s.
 */
export interface SdkExportedFile {
  bytes: Uint8Array;
  notices: unknown[];
}

/**
 * The options of one call of the PDF module's importer (`PdfCallOptions` of `@makersbrain/studio-sdk/pdf`, story
 * E3-51): its `signal` cancels the call, which then rejects with the signal's reason, and terminates its worker.
 */
export interface PdfCallOptions {
  signal?: AbortSignal;
}

/**
 * The functions of the Studio SDK's PDF module that the engine calls (stories E2-38 and E3-05), as the importer of
 * `@makersbrain/studio-sdk/pdf` gives them (`createPdfImporter`, story E3-51): the PDF's bytes and the JSON text of
 * `PdfImportOptions` or `LaPosteImportOptions`, each image a grey PNG with its bytes and its resource keyed by SHA-256.
 * Each call runs in a worker and an instance of its own and returns a promise: it rejects with the module's wire error,
 * with `pdf.too_large` and `details.limit` `memory` for a PDF that needs more than the module's 512 MiB or `time` for
 * one past the importer's time limit, with `pdf.invalid` for any other trap, with the signal's reason once cancelled,
 * and with an `Error` where its worker could not start or stopped. The module's v5 `normalizePdf` and
 * `extractLaPostePdf`, which nothing in the editor calls since story E3-21b, are not listed. Function properties, as in
 * `StudioSdkWasm` (tests/studio-sdk-wasm-types.ts).
 */
export interface PdfSdkWasm {
  importPdf: (bytes: Uint8Array, optionsJson: string, options?: PdfCallOptions) => Promise<ImportedContent>;
  importLaPoste: (bytes: Uint8Array, optionsJson: string, options?: PdfCallOptions) => Promise<LaPosteStamp[]>;
}

/**
 * The functions of the printer SDK's WebAssembly module that the adapter calls, as `@makersbrain/printer-sdk/web`
 * exports them once its `init()` has run: the printers-only module holds every one of them. A print renders each
 * page in the Studio module (`renderMonoPageV6`) and plans the pages here (`plan`); `parseStatus` reads a printer's
 * status frames and names the media it reported. `plan` and `statusPlan` return the plan with each
 * write's bytes as a `Uint8Array` (story E2-37), and every function that fails throws the wire error of the
 * architecture review plan (8.2). Function properties, as in `StudioSdkWasm` (tests/printer-sdk-wasm-types.ts).
 */
export interface PrinterSdkWasm {
  buildInfo: () => string;
  plan: (model: string, pages: SdkMonoPage[], optionsJson: string) => SdkProtocolPlan;
  executePlan: SdkExecutePlan;
  mediaPresets: (model: string) => string;
  statusPlan: (model: string) => SdkStatusPlan;
  parseStatus: (model: string, frames: Uint8Array[]) => string;
  printerCapabilities: () => string;
}

/**
 * A plan as the printer module's `plan` returns it (`ProtocolPlan` in its types): the keys of the plan JSON, in its
 * order, each write's `bytes` a `Uint8Array`. Written with each `Uint8Array` as an array of numbers, it is the plan
 * JSON the module returned before story E2-37.
 */
export interface SdkProtocolPlan {
  protocol: string;
  source_commit?: string;
  actions: SdkPlanAction[];
}
/** A plan as the printer module's `statusPlan` returns it (`StatusPlan` in its types): its actions, then its protocol. */
export interface SdkStatusPlan {
  actions: SdkPlanAction[];
  protocol: string;
}

/**
 * A page as the Studio module's `renderMonoPageV6` returns it and the printer module's `plan` takes it (`MonoPage` in
 * both SDKs' types): one bit per dot, 1 for a printed dot, packed most significant bit first, each row padded to whole
 * bytes, with its dpi and the media of the document it was rendered from, in micrometres. `plan` reads each page's
 * own media.
 */
export interface SdkMonoPage {
  kind: 'mono';
  width: number;
  height: number;
  dpi: number;
  pixels: Uint8Array;
  media: { widthUm: number; heightUm: number; continuous: boolean };
}

/** A page of one dot with a document's dpi and media, for the checks `plan` makes before it reads any dots. */
const blankPage = (document: LabelDocument): SdkMonoPage => ({
  kind: 'mono',
  width: 1,
  height: 1,
  dpi: documentDpi(document),
  pixels: new Uint8Array(1),
  media: {
    widthUm: activePage(document).size.width,
    heightUm: activePage(document).size.height,
    continuous: pageShape(document) === 'continuous',
  },
});

/** The SDK calls the performance hook reports. */
export type PrinterSdkCall = 'render' | 'measure' | 'materialize';
/** What the adapter's document methods take besides the `Engine`. */
export interface AdapterOptions {
  /** Receives the outcome and duration of each sheet plan and sheet PDF export. */
  diagnostics?: (event: SheetDiagnostic) => void;
  /** Performance hook, called once as each render, measurement or record materialization starts. */
  onCall?: (call: PrinterSdkCall) => void;
}
/** What `createPrinterSdk` takes: the adapter's options, and the PDF module of its engine. */
export interface PrinterSdkOptions extends AdapterOptions {
  /**
   * Loads the PDF module (story E2-38) and gives its importer (story E3-51). The engine calls it as each PDF or La
   * Poste import starts, so it should load the module once and give the same importer again; a load that fails fails
   * that import. Without it, an import fails with `engine.unknown`.
   */
  loadPdf?: () => PdfSdkWasm | Promise<PdfSdkWasm>;
}

/** Identity of an embedded WebAssembly SDK, as reported by its `buildInfo()` export. */
export interface SdkBuildInfo {
  name: string;
  version: string;
  commit: string;
  dirty: boolean;
  protocolSourceCommit: string;
}
/**
 * Every contract the two WebAssembly modules fulfil, with the identity of each build: `buildInfo` is the Studio
 * module's, which renders every label, and `printerBuildInfo` the printer module's. `engine` is the editor's `Engine`
 * the document methods call (story E3-21b), for the call sites that take it as it is (the template hosts, the file
 * checks).
 */
export type BrowserSdk = PrinterSdk &
  SheetExporter &
  DocumentMaterializer &
  DocumentMeasurer & {
    readonly buildInfo: SdkBuildInfo;
    readonly printerBuildInfo: SdkBuildInfo;
    planPrint: NonNullable<PrinterSdk['planPrint']>;
    readonly engine: EditorEngine;
  };
/** The options of a print, single or batch. */
type PrintOptions = Parameters<PrinterSdk['plan']>[2];
/**
 * The printer half of a print (story E2-34): the pages planned as one job on `printer`, by the printer module's
 * `plan`, with `batch: true` for a batch. The pages are not read after the call. In the app it runs in the engine
 * worker (story E2-45a), beside the Studio module that renders the pages.
 */
export interface PagePlanner {
  planPages(
    printer: PrinterDefinition,
    pages: SdkMonoPage[],
    options: PrintOptions,
    batch: boolean,
  ): Promise<ProtocolPlan>;
}
/**
 * The members of `BrowserSdk` that the printer module alone serves, with the plan of a print's pages (`planPages`). The
 * page keeps the first (story E2-28) on the instance of the module the engine worker posted; the worker plans (story
 * E2-45a).
 */
export type PrinterMethods = Pick<
  BrowserSdk,
  'printerBuildInfo' | 'executePlan' | 'statusPlan' | 'parseStatus' | 'mediaPresets' | 'printerDefinitions'
> &
  PagePlanner;
/** The members of `BrowserSdk` that print: render and plan with the `Engine`'s `planPrint`. */
export type PrintMethods = Pick<BrowserSdk, 'plan' | 'planBatch' | 'planPrint'>;
/** The members of `BrowserSdk` over the `Engine`'s document methods: `createStudioMethods`. */
export type StudioMethods = Omit<BrowserSdk, keyof PrinterMethods | keyof PrintMethods | 'engine'>;

/**
 * What a document call rejects with once its `SdkCall.signal` has fired, here and through the engine worker: an
 * `AbortError`, as `fetch` rejects, with the message of the host's `engine.cancelled`.
 */
export function callCancelled(): DOMException {
  return new DOMException(cancelledError().message, 'AbortError');
}
/** The codes of the Studio module's own errors (story E2-36). */
const STUDIO_CODES: ReadonlySet<string> = new Set(STUDIO_ERROR_CODES);
/** The codes of the printer module's own errors (story E2-37) that the Studio module does not share. */
const PRINTER_CODES: ReadonlySet<string> = new Set(PRINTER_ERROR_CODES.filter((code) => !STUDIO_CODES.has(code)));

/**
 * What the adapter's methods throw for an error of the `Engine` (story E3-21b), as the editor's call sites read it:
 * `engine.cancelled` as an `AbortError` (`callCancelled`), the Studio module's own error as a `StudioSdkError`, the
 * printer module's as a `PrinterModuleError`, and any other `EngineError` (`engine.crashed`, `engine.unknown`, a
 * validation's `document.*`) as an `Error` with its message, so that no call site shows "[object Object]". A code both
 * modules have is the Studio module's. Anything else, an error the adapter threw on the page, is thrown as it is.
 */
export function adapterError(error: unknown): unknown {
  if (!isEngineError(error)) return error;
  if (error.code === cancelledError().code) return callCancelled();
  if (STUDIO_CODES.has(error.code)) return new StudioSdkError(error);
  if (PRINTER_CODES.has(error.code)) return new PrinterModuleError(error);
  return new Error(engineErrorMessage(error));
}

/** What `run` resolves with, or what it rejected with as `adapterError` gives it. */
async function adapted<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    throw adapterError(error);
  }
}

/**
 * What a call that fills records throws (story E3-22): a cancelled call as an `AbortError` and a worker that stopped as
 * its `Error`, as every call; anything else as the `DocumentMaterializationError` of the v5 module's code
 * (`recordError`).
 */
function recordFailure(error: unknown, record = false): unknown {
  if (isEngineError(error) && (error.code === cancelledError().code || error.code === 'engine.crashed'))
    return adapterError(error);
  return recordError(error, record);
}

/**
 * `document` as the adapter sends it to the `Engine` (`engineDocument`): each resource with the base64 it carries itself
 * (a La Poste stamp's, a document that crossed back from the worker with its data), else without data, as the editor's
 * documents hold it (story E3-20), for the engine to read from the page's index.
 */
function pageDocument(document: LabelDocument): StudioDocument {
  return engineDocument(document, (resource) => ownTexts(resource) || undefined, true);
}

/**
 * `document` as a print sends it (`pageDocument`): its print profile (`printProfile`) prints its first page alone, as
 * the v5 print printed a document's first page; a document without one is the engine's to refuse.
 */
function printDocument(document: LabelDocument): StudioDocument {
  const sent = pageDocument(document);
  const profile = printProfile(sent);
  if (!profile) return sent;
  const page = activePage(document).id;
  return { ...sent, outputs: sent.outputs.map((item) => (item === profile ? { ...item, pages: [page] } : item)) };
}

/**
 * The `JobOptions` of a print's `PrintJobOptions` (story E3-21b): the printer module plans with the options the v5
 * print sent it (`printRequest`), the continuous job's extra feeds in micrometres.
 */
export function jobOptions(options: PrintJobOptions): JobOptions {
  const { continuous } = options;
  return {
    copies: options.copies,
    ...(options.density === undefined ? {} : { density: options.density }),
    streaming: !!options.streaming,
    lzo: !!options.lzo,
    ...(continuous
      ? {
          cutMode: continuous.cutMode,
          chainCopies: continuous.chainCopies,
          extraFeedBefore: Math.round(continuous.extraFeedBeforeMm * 1_000),
          extraFeedAfter: Math.round(continuous.extraFeedAfterMm * 1_000),
        }
      : {}),
    ...(options.batch ? { batch: true } : {}),
  };
}

/**
 * The v5 file path's check over the Studio module's `validateDocument`, until E3-23: its error messages, or the
 * module's `EngineError`, a trap as it is, and `engine.unknown` for anything else it throws.
 */
export function createCanonicalValidator(
  studio: Pick<StudioSdkWasm, 'validateDocument'>,
): CanonicalValidator['validateCanonical'] {
  return async (value) => {
    let errors: string[];
    try {
      errors = JSON.parse(studio.validateDocument(JSON.stringify(value))) as string[];
    } catch (error) {
      if (isTrap(error) || isEngineError(error)) throw error;
      throw unknownError();
    }
    return { valid: !errors.length, errors };
  };
}

/**
 * Adapts the initialised Studio and printer modules, in one host: the editor's `Engine` over them
 * (`createLocalEngine`), and the adapter over it. Each adapter keeps its own cache of La Poste stamps.
 */
export function createPrinterSdk(
  studio: StudioSdkWasm,
  printers: PrinterSdkWasm,
  options: PrinterSdkOptions = {},
): BrowserSdk {
  const { loadPdf, ...adapter } = options;
  const engine = createLocalEngine(studio, {
    ...(loadPdf && { loadPdf: async () => loadPdf() }),
    printers: () => printers,
  });
  const printer = createPrinterMethods(printers);
  return {
    ...createStudioMethods(engine, createCanonicalValidator(studio), adapter),
    ...printer,
    ...createPrintMethods(engine, printer),
    engine,
  };
}

/**
 * The print (stories E2-10, E2-45a and E3-21b): the documents of one job, each resolved for output, sent to the
 * `Engine`'s `planPrint` as a v6 `PrintSource` (`printDocument`), with the job's `JobOptions` (`jobOptions`), on the
 * printer's model. The engine renders each document's first page and plans the pages as one job where both modules are
 * (in the app, the engine worker, so the pages never cross to the page), in parts between which a cancelled job stops
 * and a call made meanwhile, a preview's, runs. A batch the printer module refuses whatever its pages show
 * (`refusesBatch`) is refused before any render, with the module's own error: `planner`, where the printer module
 * plans (the engine worker's `planPages` in the app), plans a blank page per document, which carries the document's
 * media.
 */
export function createPrintMethods(engine: Pick<Engine, 'planPrint'>, planner?: PagePlanner): PrintMethods {
  const planPrint: BrowserSdk['planPrint'] = async ({ documents }, printer, options, call) => {
    throwIfCancelled(call);
    documents.forEach(assertDocumentReadyForOutput);
    // `plan` throws its own error here, before the batch is rendered for nothing. Its answer is not used: a module
    // that took such a batch after all would get the real pages below.
    if (planner && options.batch && refusesBatch(documents, printer, options.copies))
      await adapted(() => planner.planPages(printer, documents.map(blankPage), options, true));
    const source = { documents: documents.map(printDocument) };
    return adapted(() => engine.planPrint(source, printer.id, jobOptions(options), call));
  };
  return {
    planPrint,
    plan: (document, printer, options) => planPrint({ documents: [document] }, printer, { ...options, batch: false }),
    planBatch: (documents, printer, options) => planPrint({ documents }, printer, { ...options, batch: true }),
  };
}

/** The La Poste stamps an adapter keeps for the slot picker, at most `STAMP_CACHE_LIMIT`, used last kept longest. */
const STAMP_CACHE_LIMIT = 8;

/**
 * The adapter's document methods over `engine` (story E3-21b), on the page in the app, as the module's comment says.
 * `validateCanonical` is the v5 file path's check, which is no `Engine` method. Each adapter keeps its own cache of La
 * Poste stamps, whose PNGs are the PDF module's bytes.
 */
export function createStudioMethods(
  engine: EditorEngine,
  validateCanonical: CanonicalValidator['validateCanonical'],
  options: AdapterOptions = {},
): StudioMethods {
  const { diagnostics, onCall } = options;
  const stampCache = new Map<string, LaPosteStamp>();
  const rememberStamp = (id: string, stamp: LaPosteStamp) => {
    stampCache.delete(id);
    stampCache.set(id, stamp);
    while (stampCache.size > STAMP_CACHE_LIMIT) stampCache.delete(stampCache.keys().next().value!);
  };
  const recallStamp = (id: string) => {
    const stamp = stampCache.get(id);
    if (stamp) {
      stampCache.delete(id);
      stampCache.set(id, stamp);
    }
    return stamp;
  };
  return {
    buildInfo: engine.buildInfo,
    async measure(document, call) {
      throwIfCancelled(call);
      onCall?.('measure');
      const page = activePage(document).id;
      const result = await adapted(() =>
        engine.measure(pageDocument(document), { profile: outputProfile(document).id, pages: [page] }, call),
      );
      return pageMeasurement(result, page);
    },
    // Story E3-22: the records are filled by the engine's v6 functions (`v6-records.ts`), with its own wire errors
    // given the v5 codes.
    async materializeRecord(document, record, options, call) {
      throwIfCancelled(call);
      onCall?.('materialize');
      try {
        const request = { records: { rows: [record] }, ...materializeOptions(options) };
        const [filled] = await engine.materialize(templateDocument(document), request, call);
        if (!filled) throw new DocumentMaterializationError('request.encode_failed');
        return recordDocument(filled.document, document);
      } catch (error) {
        throw recordFailure(error, true);
      }
    },
    async planZoneBatch(document, input) {
      try {
        const request = { recordCount: input.recordCount, zones: input.zoneIds };
        const plan = (await engine.planZoneBatch(templateDocument(document), request)) as unknown;
        if (!isZoneBatchPlanForRequest(plan, input)) throw new DocumentMaterializationError('request.encode_failed');
        return plan;
      } catch (error) {
        throw recordFailure(error);
      }
    },
    async materializeZoneBatch(document, records, options, call) {
      throwIfCancelled(call);
      try {
        const { locale, currentDate } = materializeOptions(options);
        const request = { records: { rows: records }, zones: options.zoneIds, locale, currentDate };
        const pages = (await engine.materializeZoneBatch(templateDocument(document), request, call)) as unknown;
        if (!Array.isArray(pages)) throw new DocumentMaterializationError('request.encode_failed');
        return (pages as StudioDocument[]).map((page) => recordDocument(page, document, true));
      } catch (error) {
        throw recordFailure(error);
      }
    },
    validateCanonical: (value) => adapted(() => validateCanonical(value)),
    // The Sheets preview's check (story E3-21b): the document as the outputs send it, against the v6 rules, its
    // resources without their data, as a package's `document.json` holds them. The errors are the engine's messages.
    async validate(document) {
      const sent = engineDocument(document, () => undefined, true);
      const json = new TextEncoder().encode(JSON.stringify(sent));
      const result = await adapted(() => engine.validate(json, { container: 'package' }));
      return result.valid
        ? { valid: true, errors: [] }
        : { valid: false, errors: result.errors.map(engineErrorMessage) };
    },
    async render(document, _options, call) {
      throwIfCancelled(call);
      onCall?.('render');
      assertDocumentReadyForOutput(document);
      const profile = outputProfile(document);
      const image = await adapted(() =>
        engine.renderPage(
          pageDocument(document),
          activePage(document).id,
          { dpi: profile.dpi ?? DEFAULT_PROFILE_DPI, profile: profile.id },
          call,
        ),
      );
      return { width: image.width, height: image.height, rgba: image.pixels };
    },
    async exportPng(document) {
      assertDocumentReadyForOutput(document);
      // At the profile's dpi (story E3-21, task 3), as the v5 export drew the label at its media's. A PNG draws its
      // text as pixels, so it has no notices (story E4-24).
      const file = await adapted(() =>
        engine.export(pageDocument(document), {
          format: 'png',
          profile: outputProfile(document).id,
          pages: [activePage(document).id],
        }),
      );
      return file.bytes;
    },
    async exportPdf(documents, call) {
      throwIfCancelled(call);
      if (!documents.length) throw new StudioSdkError(emptyBatchError());
      documents.forEach(assertDocumentReadyForOutput);
      const sent = documents.map(pageDocument);
      const combined = sent.length === 1 ? sent[0] : combinedDocument(sent);
      return adapted(() =>
        engine.export(
          combined,
          { format: 'pdf', profile: outputProfile(documents[0]).id, pages: firstPages(combined, sent) },
          call,
        ),
      );
    },
    // Story E3-21b, task 4: the engine's `planSheet`, with the imposition of the `label-sheet` profile the sheet PDF
    // exports through (`sheetImposition`) in micrometres. The engine's plan names the sheet's kind as its layout id,
    // which the plan of the sheet the panel asked for names as its own (`isSheetPlanForRequest`).
    async planSheet(input, layout, options) {
      const started = performance.now();
      try {
        if (!(options.dpi > 0)) throw new StudioSdkError(sheetDpiError());
        const engined = await adapted(() =>
          engine.planSheet({
            itemCount: input.itemCount,
            label: { width: input.labelWidthUm, height: input.labelHeightUm },
            imposition: sheetImposition(layout, options),
            dpi: options.dpi,
          }),
        );
        const plan = { ...engined, layout: { ...engined.layout, id: layout.id } };
        if (!isSheetPlan(plan)) throw new Error('The printer SDK returned an invalid sheet plan.');
        diagnostics?.({
          operation: 'plan',
          outcome: 'completed',
          durationMs: performance.now() - started,
          pages: plan.pageCount,
          items: input.itemCount,
        });
        return plan;
      } catch (error) {
        diagnostics?.({
          operation: 'plan',
          outcome: 'failed',
          durationMs: performance.now() - started,
          items: input.itemCount,
          errorCode: sdkErrorCode(error),
        });
        throw error;
      }
    },
    async exportSheetPdf(documents, layout, options) {
      const started = performance.now();
      try {
        if (!(options.dpi > 0)) throw new StudioSdkError(sheetDpiError());
        if (!documents.length) throw new StudioSdkError(emptyBatchError());
        documents.forEach(assertDocumentReadyForOutput);
        // Through a `label-sheet` profile on a copy of the documents, which nothing saves (story E3-21, task 5). The
        // labels of one call are one combined document, which the engine reads within its limits, so the sheets go
        // in runs of whole sheets within them (`combinedRuns`); a run after the first starts at the first slot of
        // its first sheet, and the runs' PDFs are joined in order, and their notices concatenated in order, each once
        // (story E4-24).
        const parts: Uint8Array[] = [];
        const notices: EngineError[] = [];
        for (const run of combinedRuns(sheetsOf(documents, layout, options.firstSlot), (sheet) => sheet)) {
          const firstSlot = parts.length ? 0 : options.firstSlot;
          const sent = run.flat().map(pageDocument);
          const combined = combinedDocument(sent);
          const profile = sheetProfile(combined, layout, { ...options, firstSlot });
          const file = await adapted(() =>
            engine.export(
              { ...combined, outputs: [...combined.outputs, profile] },
              { format: 'pdf', profile: profile.id, pages: firstPages(combined, sent), firstSlot },
            ),
          );
          parts.push(file.bytes);
          notices.push(...file.notices);
        }
        const data = parts.length === 1 ? parts[0] : await joinedPdf(parts);
        diagnostics?.({
          operation: 'export',
          outcome: 'completed',
          durationMs: performance.now() - started,
          items: documents.length,
        });
        return { bytes: data, notices: uniqueNotices(notices) };
      } catch (error) {
        diagnostics?.({
          operation: 'export',
          outcome: 'failed',
          durationMs: performance.now() - started,
          items: documents.length,
          errorCode: sdkErrorCode(error),
        });
        throw error;
      }
    },
    // Story E3-21b, task 3: the engine's `importPdf` of the first page, whose image, a grey PNG, the editor places.
    async importFirstPdfPage(data, dpi) {
      const content = await adapted(() => engine.importPdf(data, { dpi, pages: [1] }));
      const [page] = content.pages;
      const image = page && firstImage(content, page.elements);
      if (!page || !image) throw new Error('PDF contains no page.');
      return {
        mimeType: 'image/png',
        data: image,
        widthMm: page.size.width / 1000,
        heightMm: page.size.height / 1000,
      };
    },
    // Story E3-21b, task 2: the engine's `importLaPoste`, whose stamps the slot picker shows by their grey pixels.
    async inspectLaPoste(data, format, options) {
      const stamps = await adapted(() =>
        engine.importLaPoste(data, {
          format,
          dpi: options?.dpi ?? 203,
          ...(options?.pages && { pages: options.pages }),
        }),
      );
      return Promise.all(
        stamps.map(async (stamp) => {
          const id = `${format}:${stamp.sourcePage}:${stamp.slot}`;
          rememberStamp(id, stamp);
          return {
            id,
            sourcePage: stamp.sourcePage,
            slot: stamp.slot,
            occupied: true,
            widthMm: 63.5 as const,
            heightMm: 33.9 as const,
            preview: await pngPreview(stamp.image.bytes),
          };
        }),
      );
    },
    async laPosteSlotDocument(data, format, slot) {
      let stamp = recallStamp(slot.id);
      if (!stamp)
        stamp = (await adapted(() => engine.importLaPoste(data, { format, dpi: 203, pages: [slot.sourcePage] }))).find(
          (item) => item.sourcePage === slot.sourcePage && item.slot === slot.slot,
        );
      if (!stamp) throw new Error('Selected La Poste slot is no longer available.');
      // The stamp's PNG as the PDF module wrote it, in a v6 document of the stamp's size.
      return imageDocument(stamp.image.bytes, `La Poste ${format} page ${stamp.sourcePage} slot ${stamp.slot}`, {
        width: stamp.size.width / 1000,
        height: stamp.size.height / 1000,
        dpi: 203,
      });
    },
  };
}

/** The bytes of the first image element of `elements` in `content`'s resources, if any. */
function firstImage(content: ImportedContent, elements: readonly { type: string }[]): Uint8Array | undefined {
  const element = elements.find((item) => item.type === 'image') as { resource?: string } | undefined;
  return content.resources.find((item) => item.resource.sha256 === element?.resource)?.bytes;
}

/** The RGBA preview of a PNG of the PDF module: its grey pixels read as they are, any other PNG through a canvas. */
async function pngPreview(png: Uint8Array): Promise<RasterPreview> {
  const grey = await greyPngPixels(png);
  return grey ? greyPreview(grey) : decodePng(png);
}

/**
 * The first page of each of `documents` in `combined`, which holds their pages in order (`combinedDocument`), or is
 * the one document: the page each document prints, as the v5 outputs printed a document's first page.
 */
function firstPages(combined: StudioDocument, documents: readonly StudioDocument[]): string[] {
  if (documents.length === 1) return [activePage(combined as LabelDocument).id];
  const pages: string[] = [];
  let index = 0;
  for (const document of documents) {
    pages.push(combined.pages[index].id);
    index += document.pages.length;
  }
  return pages;
}

/** The wire error of `request.empty_batch`, which the v5 module gave an export of no documents. */
const emptyBatchError = (): EngineError => ({
  version: 1,
  code: 'request.empty_batch',
  message: 'The request holds no label.',
});

/**
 * The wire error of `sheet.invalid_dpi`, which the v5 module gave sheet options of no resolution: a profile of no dpi
 * would be refused as an invalid document instead.
 */
const sheetDpiError = (): EngineError => ({
  version: 1,
  code: 'sheet.invalid_dpi',
  message: 'The sheet resolution must be positive.',
});

/**
 * `labels`, in slot order, as the sheets of `layout` hold them from slot `firstSlot` of the first sheet on: each
 * sheet's labels. A layout of no slot past `firstSlot` gives one sheet of them all, for the engine to refuse.
 */
function sheetsOf<T>(labels: readonly T[], layout: SheetDefinition, firstSlot: number): T[][] {
  const slots = layout.kind === 'grid' ? layout.rows * layout.columns : layout.slots.length;
  const first = slots - firstSlot;
  if (!(first >= 1) || !Number.isSafeInteger(first)) return [labels.slice()];
  const sheets = [labels.slice(0, first)];
  for (let start = first; start < labels.length; start += slots) sheets.push(labels.slice(start, start + slots));
  return sheets;
}

/** The pages of `parts`, PDFs, in order in one PDF, with pdf-lib, which loads only for a sheet export of parts. */
async function joinedPdf(parts: readonly Uint8Array[]): Promise<Uint8Array> {
  const { PDFDocument } = await import('pdf-lib');
  const output = await PDFDocument.create({ updateMetadata: false });
  for (const part of parts) {
    const source = await PDFDocument.load(part, { updateMetadata: false });
    for (const page of await output.copyPages(source, source.getPageIndices())) output.addPage(page);
  }
  return output.save();
}

/** The module's functions run to their end once called, so a signal is read only before the call starts. */
const throwIfCancelled = (call: SdkCall | undefined) => {
  if (call?.signal?.aborted) throw callCancelled();
};

/** A Brother status frame with a valid header and a 62 mm roll: the warm-up's status reading. */
function warmUpStatus(): Uint8Array {
  const frame = new Uint8Array(32);
  frame.set([0x80, 0x20, 0x42, 0x34]);
  frame[10] = 62;
  return frame;
}

/** Resolves in a task of its own, after the messages and events already queued: a timer would be clamped once nested. */
function nextTask(): Promise<void> {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      resolve();
    };
    channel.port2.postMessage(null);
  });
}

/**
 * A blank page of `preset` on `printer`, packed as the Studio module's `renderMonoPageV6` packs one, for the warm-up's
 * `plan`: no Studio render, which would wait for the Studio module. Continuous stock gets 29 mm.
 */
function syntheticPage(printer: PrinterDefinition, preset: MediaPreset): SdkMonoPage {
  const height = preset.heightMm || 29;
  const dots = (millimetres: number) => Math.round((Math.round(millimetres * 1_000) * printer.dpi) / 25_400);
  const width = dots(preset.widthMm);
  return {
    kind: 'mono',
    width,
    height: dots(height),
    dpi: printer.dpi,
    pixels: new Uint8Array(Math.ceil(width / 8) * dots(height)),
    media: {
      widthUm: Math.round(preset.widthMm * 1_000),
      heightUm: Math.round(height * 1_000),
      continuous: preset.shape === 'continuous',
    },
  };
}

/**
 * Makes the page's first printer calls once, each in a task of its own (story E2-34): V8 compiles each WebAssembly
 * function on its first call and keeps the code in the module, so the app's first calls would compile them all in the
 * one task that also updates the page. These are the printer catalogue and, for one printer of each protocol, its
 * media, its status plan and a status reading (the calls the worker made for the page in E2-29). A call that fails has
 * compiled what it ran all the same. `executePlan` is left out: it needs a printer.
 *
 * The engine worker makes them on its own instance before it posts the printer module (story E2-45a), with `plan`: for
 * one printer of each protocol, a one-page plan of a synthetic blank page of its first preset (`syntheticPage`), so the
 * worker's first print does not compile the planner either. The page makes them, without `plan`, only where it
 * compiled the module itself.
 */
export async function warmUpPrinterMethods(
  methods: PrinterMethods,
  { plan = false }: { plan?: boolean } = {},
): Promise<void> {
  const attempt = async (call: () => Promise<unknown> | undefined) => {
    await nextTask();
    try {
      await call();
    } catch {
      // What the call ran is compiled all the same.
    }
  };
  let printers: PrinterDefinition[] = [];
  await attempt(async () => (printers = await methods.printerDefinitions()));
  const byProtocol = new Map(printers.map((printer) => [printer.protocols[0], printer]));
  for (const printer of byProtocol.values()) {
    let presets: MediaPreset[] = [];
    await attempt(async () => (presets = (await methods.mediaPresets?.(printer)) ?? []));
    const [preset] = presets;
    if (plan && preset)
      await attempt(() =>
        methods.planPages(printer, [syntheticPage(printer, preset)], { copies: 1, streaming: true }, false),
      );
    await attempt(() => methods.statusPlan?.(printer));
    await attempt(() => methods.parseStatus?.(printer, [warmUpStatus()]));
  }
}

/**
 * The printer methods of `BrowserSdk` and the plan of a print's pages, from the printer module alone: the page makes
 * them of its instance for the catalogue, media, status and execution, the engine worker of its own for the plan (story
 * E2-45a), and `createPrinterSdk` of the module it is given.
 */
export function createPrinterMethods(printers: PrinterSdkWasm): PrinterMethods {
  return {
    printerBuildInfo: parseBuildInfo(printers.buildInfo()),
    executePlan: sdkPlanExecutor(printers.executePlan),
    async planPages(printer, pages, options, batch) {
      return protocolPlan(printerCall(() => printers.plan(printer.id, pages, printRequest(options, batch))));
    },
    async mediaPresets(printer): Promise<MediaPreset[]> {
      return JSON.parse(printerCall(() => printers.mediaPresets(printer.id))) as MediaPreset[];
    },
    async statusPlan(printer) {
      return protocolPlan(printerCall(() => printers.statusPlan(printer.id)));
    },
    async parseStatus(printer: PrinterDefinition, frames: Uint8Array[]): Promise<PrinterStatus> {
      // The module reads the last Brother frame and names the roll it reports, so the reading is actionable, or
      // reads every Phomemo frame.
      const { protocol: _protocol, ...status } = JSON.parse(
        printerCall(() => printers.parseStatus(printer.id, frames)),
      ) as Omit<PrinterStatus, 'raw'>;
      return { protocol: printer.protocols[0] ?? 'brother', ...status, raw: frames };
    },
    async printerDefinitions() {
      const definitions = JSON.parse(printerCall(() => printers.printerCapabilities())) as {
        id: string;
        name: string;
        dpi: number;
        protocol: string;
        widthBytes?: number;
        rotated?: boolean;
        ble?: { capabilities?: { flowControl?: 'phomemo-credit' } };
        minRows?: number;
        maxRows?: number;
        continuousMedia?: PrinterDefinition['continuousMedia'];
      }[];
      return definitions.map((item) => {
        const rowMm = (rows: number) => (rows * 25.4) / item.dpi;
        const minimumLength = item.continuousMedia?.minimumLengthMm ?? (item.minRows ? rowMm(item.minRows) : 1);
        const maximumLength = item.continuousMedia?.maximumLengthMm ?? (item.maxRows ? rowMm(item.maxRows) : 1000);
        return {
          id: item.id,
          displayName: item.name,
          dpi: item.dpi,
          protocols: [item.protocol],
          // Older WASM catalogues omit the M110S credit requirement.
          bleFlowControl: item.ble?.capabilities?.flowControl ?? (item.id === 'm110s' ? 'phomemo-credit' : undefined),
          ...(item.protocol === 'm110' && !item.rotated && item.widthBytes
            ? { printableWidthDots: item.widthBytes * 8 }
            : {}),
          media: { minWidth: 1, maxWidth: 300, minHeight: minimumLength, maxHeight: maximumLength },
          ...(item.continuousMedia ? { continuousMedia: item.continuousMedia } : {}),
        };
      });
    },
  };
}

/**
 * The options JSON of the printer module's `plan`: the job's options as the print calls take them, and `batch: true`
 * for a batch, which plans the pages as one Brother job of variable rasters.
 */
function printRequest(options: PrintOptions, batch: boolean): string {
  return JSON.stringify({
    copies: options.copies,
    ...(options.density === undefined ? {} : { density: options.density }),
    streaming: !!options.streaming,
    lzo: !!options.lzo,
    ...(options.continuous
      ? {
          continuous: {
            cutMode: options.continuous.cutMode,
            extraFeedBeforeUm: Math.round(options.continuous.extraFeedBeforeMm * 1_000),
            extraFeedAfterUm: Math.round(options.continuous.extraFeedAfterMm * 1_000),
            chainCopies: options.continuous.chainCopies,
          },
        }
      : {}),
    ...(batch ? { batch: true } : {}),
  });
}
/**
 * Reads the plan that the printer module's `plan` and `statusPlan` return (story E2-37): its writes are bytes already,
 * which the plan keeps as its SDK actions, so that `executePlan` gets the plan the module made.
 */
function protocolPlan(plan: SdkProtocolPlan | SdkStatusPlan) {
  return adaptSdkProtocolPlan(plan.protocol, plan.actions, 'source_commit' in plan ? plan.source_commit : undefined);
}

/** Reads the SDK's `buildInfo()` JSON; a missing or empty field reads as `unknown`, a missing `dirty` as false. */
export function parseBuildInfo(json: string): SdkBuildInfo {
  const raw = JSON.parse(json) as Partial<Record<keyof SdkBuildInfo, unknown>>;
  const text = (value: unknown) => (typeof value === 'string' && value ? value : 'unknown');
  return {
    name: text(raw.name),
    version: text(raw.version),
    commit: text(raw.commit),
    dirty: raw.dirty === true,
    protocolSourceCommit: text(raw.protocolSourceCommit),
  };
}
/**
 * The footer's tooltip on its SDK label (story E2-18): the Studio SDK's build, then the printer SDK's, each followed
 * by " (modified tree)" when its tree was dirty.
 */
export function sdkBuildTitle(studio: SdkBuildInfo, printer: SdkBuildInfo): string {
  const build = (sdk: string, info: SdkBuildInfo) =>
    `${sdk} ${info.name} ${info.version}, commit ${info.commit}${info.dirty ? ' (modified tree)' : ''}.`;
  return `${build('Studio SDK', studio)} ${build('Printer SDK', printer)}`;
}
/** Short footer label such as `0.1.0+0a5cf33f`, with a trailing `*` when the SDK was built from a modified tree. */
export function sdkBuildLabel(info: SdkBuildInfo): string {
  const commit = info.commit === 'unknown' ? '' : `+${info.commit.slice(0, 8)}`;
  return `${info.version}${commit}${info.dirty ? '*' : ''}`;
}
/**
 * The measurement of page `page` in the v6 `measure`'s result (`MeasureResult`, story E3-21), as the v5 measurement
 * gave a document's: each element's bounds and the content's in millimetres, the element's id as its instance and
 * source, and the zone it was placed in.
 */
function pageMeasurement(value: unknown, page: string): DocumentMeasurement {
  const invalid = () => new Error('The printer SDK returned an invalid document measurement.');
  if (!value || typeof value !== 'object') throw invalid();
  const raw = value as { pages?: unknown; layoutVersion?: unknown };
  if (!Array.isArray(raw.pages) || typeof raw.layoutVersion !== 'string') throw invalid();
  const measured = (raw.pages as unknown[]).find(
    (item): item is { page: string; elements?: unknown; contentBounds?: unknown } =>
      !!item && typeof item === 'object' && (item as { page?: unknown }).page === page,
  );
  if (!measured || !Array.isArray(measured.elements)) throw invalid();
  const bounds = (input: unknown) => {
    if (!input || typeof input !== 'object') throw new Error('The printer SDK returned invalid physical bounds.');
    const item = input as { x?: unknown; y?: unknown; width?: unknown; height?: unknown };
    if (![item.x, item.y, item.width, item.height].every(Number.isFinite))
      throw new Error('The printer SDK returned invalid physical bounds.');
    return {
      x: Number(item.x) / 1_000,
      y: Number(item.y) / 1_000,
      width: Number(item.width) / 1_000,
      height: Number(item.height) / 1_000,
    };
  };
  return {
    layoutVersion: raw.layoutVersion,
    elements: (measured.elements as unknown[]).map((input) => {
      if (!input || typeof input !== 'object') throw new Error('The printer SDK returned an invalid measured element.');
      const item = input as { element?: unknown; zone?: unknown; bounds?: unknown };
      if (typeof item.element !== 'string' || (item.zone !== undefined && typeof item.zone !== 'string'))
        throw new Error('The printer SDK returned an invalid measured element.');
      return {
        instanceId: item.element,
        sourceElementId: item.element,
        ...(item.zone === undefined ? {} : { zoneId: item.zone }),
        bounds: bounds(item.bounds),
      };
    }),
    ...(measured.contentBounds === undefined ? {} : { contentBounds: bounds(measured.contentBounds) }),
  };
}

/** `options` with the locale and date every record is filled with (`templateOptions`) where it names none. */
function materializeOptions(options?: MaterializeOptions | ZoneBatchOptions) {
  const host = templateOptions();
  return {
    locale: options?.locale ?? host.locale,
    currentDate: options?.currentDate ?? host.currentDate,
    ...('zoneIds' in (options ?? {}) ? { zoneIds: (options as ZoneBatchOptions).zoneIds } : {}),
  };
}
const sdkErrorCode = (error: unknown) =>
  error && typeof error === 'object' && typeof (error as { code?: unknown }).code === 'string'
    ? (error as { code: string }).code
    : 'sheet.unknown';

/** Decodes PNG bytes into RGBA pixels. Needs `createImageBitmap` and `OffscreenCanvas` (a browser or a worker). */
export async function decodePng(data: Uint8Array): Promise<RasterPreview> {
  const bitmap = await createImageBitmap(new Blob([new Uint8Array(data).buffer], { type: 'image/png' }));
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas is unavailable.');
  context.drawImage(bitmap, 0, 0);
  const rgba = context.getImageData(0, 0, bitmap.width, bitmap.height).data;
  bitmap.close();
  return { width: canvas.width, height: canvas.height, rgba: new Uint8Array(rgba) };
}
/** A resource holding PNG bytes, base64 encoded, keyed by their SHA-256, with its bytes (`addResource` takes them). */
export async function pngResource(png: Uint8Array, name: string): Promise<ResourceFile> {
  const input = png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength) as ArrayBuffer;
  const digest = [...new Uint8Array(await crypto.subtle.digest('SHA-256', input))]
    .map((value) => value.toString(16).padStart(2, '0'))
    .join('');
  return { sha256: digest, name, mediaType: 'image/png', byteLength: png.length, dataBase64: base64Of(png) };
}
/**
 * A one-image document the size of the image, by default a La Poste stamp (63.5 x 33.9 mm at 203 dpi). Its resource
 * carries its bytes as `dataBase64` (`ResourceFile`, story E3-20), which cross from the engine worker with it and which
 * the writers of exports and print requests read (`documentTexts`): such a document is printed or exported, never kept
 * by the editor, whose documents hold no bytes.
 */
export async function imageDocument(
  png: Uint8Array,
  title: string,
  { width, height, dpi } = { width: 63.5, height: 33.9, dpi: 203 },
): Promise<LabelDocument & { resources: ResourceFile[] }> {
  const bounds = { x: 0, y: 0, width, height };
  const document = withPageSetup(defaultDocument(), { width, height, dpi, printableBounds: bounds, safeArea: bounds });
  document.title = title;
  const resource = await pngResource(png, `${title}.png`);
  activePage(document).elements = [
    {
      id: uuid(),
      name: title,
      type: 'image',
      resource: resource.sha256,
      fit: 'stretch',
      transform: transformFromMm({ ...bounds, rotation: 0 }),
      visible: true,
      locked: false,
    },
  ];
  return { ...document, resources: [resource] };
}
