// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The adapter from the two WebAssembly modules to the editor's `PrinterSdk`, sheet export, materialization and
 * measurement contracts (story E2-18). The Studio module (`@makersbrain/studio-sdk/web`) validates, renders,
 * measures, materializes, exports and imports documents; the printer module (`@makersbrain/printer-sdk/web`, built
 * without the Studio code: E2-12's printers-only build) holds the printer catalogue, media, planning, status and
 * execution. The host loads and initialises both and passes them in, so this package depends on neither SDK
 * (E0-16): `StudioSdkWasm` and `PrinterSdkWasm` type the functions the adapter calls.
 *
 * The adapter comes in parts, so that each module can run in its host (stories E2-34 and E2-45a): the Studio module's
 * methods (`createStudioMethods`, in the engine worker), the printer module's (`createPrinterMethods`: its catalogue,
 * media, status and execution on the page, its `plan` in the engine worker), and the print. A print renders each
 * document to a page with the first and plans the pages with the second, in the host that holds both
 * (`createPrintPlanner`, the engine worker), so the pages never cross; the page sends the job's documents in parts
 * (`createPrintMethods`). A v6 print (story E3-05) goes the same way, its pages drawn by `renderMonoPageV6`
 * (`createV6PrintPlanner`, `createV6PrintMethods`). `createPrinterSdk` puts them together over two modules in one host.
 *
 * PDF and La Poste imports run in a third module, the Studio SDK's PDF module (`@makersbrain/studio-sdk/pdf`, story
 * E2-38), which holds the PDF reader that the Studio module no longer does. The Studio methods load it through
 * `PrinterSdkOptions.loadPdf` on their first PDF import, so a session that imports no PDF never fetches it; in the app
 * only the engine worker loads it (`serveEngine`), as the SDK's importer, which runs each call in a worker and an
 * instance of its own (story E3-51), so its functions return promises (`PdfSdkWasm`).
 *
 * PDF imports, La Poste stamps and `render` draw through `createImageBitmap` and `OffscreenCanvas`, so they need a
 * browser or a worker.
 *
 * The printer module returns each plan with its writes as bytes and refuses a call with the wire error of the
 * architecture review plan (8.2), which the printer methods throw again as a `PrinterModuleError` with the code's
 * fixed message (story E2-37).
 */
import { assertDocumentReadyForOutput } from '../core/continuous.js';
import type { StudioDocument } from '../model/generated.js';
import { moduleCarry } from '../core/v5-carry.js';
import type { ResourceTexts } from '../core/v5-resources.js';
import { base64Of, resourceTexts } from '../core/resource-data.js';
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
import { boundDocument } from './document-methods.js';
import {
  isEngineError,
  type DataRecord,
  type DocumentFields,
  type Engine,
  type EngineCall,
  type EngineError,
  type ImportedContent,
  type JobOptions,
  type LaPosteStamp,
  type PrintSource,
  type ResolveOptions,
  type RgbaImage,
  type ValidateOptions,
  type ValidationResult,
} from './engine.js';
import { cancelledError, isTrap, unknownError } from './host.js';
import {
  DocumentMaterializationError,
  isZoneBatchPlanForRequest,
  structuredMaterializationError,
  type DocumentMaterializer,
  type MaterializeOptions,
  type ZoneBatchOptions,
} from './materialization.js';
import { printerCall } from './printer-calls.js';
import { fromSdkDocument, toSdkDocument, ownTexts } from './sdk-document.js';
import { combinedDocument, combinedRuns, engineDocument, outputProfile, sheetProfile } from './engine-document.js';
import { StudioSdkError, withStudioErrors } from './studio-errors.js';
import { createV6Methods, documentBytes, jobRequest, printParts, v6PrintPages } from './v6-methods.js';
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
 * The functions of the Studio SDK's WebAssembly module that the adapter, the inline host (`evaluate`, story E2-39) and
 * the engine worker call, as `@makersbrain/studio-sdk/web` exports them once its `init()` has run. Documents, records,
 * options and results cross as JSON text; a page (`renderMonoPage`) as an object whose pixels are a `Uint8Array`. The
 * engine worker puts each resource into the module's store once (`putResource`, story E2-35), and the documents then
 * name it with an empty `dataBase64`, which every function reads from the store; a resource the store lacks makes a
 * function throw the wire error of `resource.missing`. The members are function properties rather than methods, so
 * that checking the real module against them compares parameters strictly (tests/studio-sdk-wasm-types.ts).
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
  measureDocument: (input: string) => string;
  materializeRecord: (documentJson: string, recordJson: string, optionsJson: string) => string;
  planZoneBatch: (documentJson: string, inputJson: string) => string;
  materializeZoneBatch: (documentJson: string, recordsJson: string, optionsJson: string) => string;
  validateDocument: (input: string) => string;
  /**
   * A v6 document's bytes against `mb_studio_render::model::validate` (story E2-40): `optionsJson` is the JSON of
   * `ValidateOptions`, the result the JSON of `ValidationResult`.
   */
  validate: (json: Uint8Array, optionsJson: string) => string;
  renderPng: (input: string) => Uint8Array;
  renderBatchPdf: (input: string) => Uint8Array;
  planSheet: (planInputJson: string, layoutJson: string, optionsJson: string) => string;
  buildSheetPdf: (documentsJson: string, layoutJson: string, optionsJson: string) => Uint8Array;
  renderMonoPage: (input: string) => SdkMonoPage;
  /**
   * The v6 functions of story E3-04 (`v6-methods.ts`): each takes a v6 document as the UTF-8 bytes of its JSON, cut to
   * one byte over 16 MiB (`boundDocument`), and its other arguments as JSON text. `renderPage` returns the module's
   * `RgbaPage`, an `RgbaImage`; the others JSON text of `MeasureResult`, `MaterializedRecord[]`, `ZoneBatchPlan`,
   * `StudioDocument[]`, `DocumentFields` and the resolved record.
   */
  renderPage: (document: Uint8Array, page: string, optionsJson: string) => RgbaImage;
  measure: (document: Uint8Array, optionsJson: string) => string;
  materialize: (document: Uint8Array, requestJson: string) => string;
  planZoneBatchV6: (document: Uint8Array, requestJson: string) => string;
  materializeZoneBatchV6: (document: Uint8Array, requestJson: string) => string;
  fields: (document: Uint8Array) => string;
  resolveRecord: (document: Uint8Array, recordJson: string, optionsJson: string) => string;
  /**
   * The v6 functions of story E3-05 (`v6-methods.ts`), which take their document as those of E3-04 do:
   * `exportDocument` returns the file's bytes, `planSheetV6` JSON text of a `SheetPlan`, and `renderMonoPageV6` the
   * page `renderPage` draws as the `MonoPage` the printer module plans; and story E3-06's `projectForPrint`, which C2
   * deletes, JSON text of `ProjectedDocument[]`.
   */
  exportDocument: (document: Uint8Array, requestJson: string) => Uint8Array;
  planSheetV6: (requestJson: string) => string;
  renderMonoPageV6: (document: Uint8Array, page: string, optionsJson: string) => SdkMonoPage;
  projectForPrint: (document: Uint8Array, profile: string, requestJson: string) => string;
}

/**
 * The options of one call of the PDF module's importer (`PdfCallOptions` of `@makersbrain/studio-sdk/pdf`, story
 * E3-51): its `signal` cancels the call, which then rejects with the signal's reason, and terminates its worker.
 */
export interface PdfCallOptions {
  signal?: AbortSignal;
}

/**
 * The functions of the Studio SDK's PDF module that the adapter calls (story E2-38), as the importer of
 * `@makersbrain/studio-sdk/pdf` gives them (`createPdfImporter`, story E3-51): the PDF import and La Poste stamps, whose
 * rasters carry their grey pixels as a `Uint8Array`. Each call runs in a worker and an instance of its own and returns a
 * promise: it rejects with the module's wire error, with `pdf.too_large` and `details.limit` `memory` for a PDF that
 * needs more than the module's 512 MiB or `time` for one past the importer's time limit, with `pdf.invalid` for any other
 * trap, with the signal's reason once cancelled, and with an `Error` where its worker could not start or stopped.
 * Function properties, as in `StudioSdkWasm` (tests/studio-sdk-wasm-types.ts).
 */
export interface PdfSdkWasm {
  normalizePdf: (
    bytes: Uint8Array,
    dpi: number,
    firstPageOnly: boolean,
    options?: PdfCallOptions,
  ) => Promise<SdkPdfPage[]>;
  extractLaPostePdf: (
    code: string,
    bytes: Uint8Array,
    dpi: number,
    options?: PdfCallOptions,
  ) => Promise<SdkLaPosteStamp[]>;
  /**
   * The v6 imports of story E3-05 (`v6-methods.ts`): the PDF's bytes and the JSON text of `PdfImportOptions` or
   * `LaPosteImportOptions`. Each image is a grey PNG, with its bytes and its resource keyed by SHA-256.
   */
  importPdf: (bytes: Uint8Array, optionsJson: string, options?: PdfCallOptions) => Promise<ImportedContent>;
  importLaPoste: (bytes: Uint8Array, optionsJson: string, options?: PdfCallOptions) => Promise<LaPosteStamp[]>;
}

/**
 * A PDF page as the PDF module's `normalizePdf` returns it (`PdfPage` in the SDK's types): one byte a pixel, 0 for
 * black and 255 for white, row by row, `rasterWidth` by `rasterHeight`; `page` and `sourcePage` both give the PDF
 * page, from 1, and the size is the page's, in micrometres.
 */
export interface SdkPdfPage {
  page: number;
  sourcePage: number;
  widthUm: number;
  heightUm: number;
  rasterWidth: number;
  rasterHeight: number;
  pixels: Uint8Array;
}
/** A La Poste stamp as the PDF module's `extractLaPostePdf` returns it (`LaPosteStamp`): a page with its slot, from 1. */
export interface SdkLaPosteStamp extends SdkPdfPage {
  slot: number;
}

/**
 * The functions of the printer SDK's WebAssembly module that the adapter calls, as `@makersbrain/printer-sdk/web`
 * exports them once its `init()` has run: the printers-only module holds every one of them. A print renders each
 * document to a page in the Studio module (`renderMonoPage`) and plans the pages here (`plan`); `parseStatus` reads
 * a printer's status frames and names the media it reported. `plan` and `statusPlan` return the plan with each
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
 * A page as the Studio module's `renderMonoPage` returns it and the printer module's `plan` takes it (`MonoPage` in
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
export interface PrinterSdkOptions {
  /** Receives the outcome and duration of each sheet plan and sheet PDF export. */
  diagnostics?: (event: SheetDiagnostic) => void;
  /** Performance hook, called once as each render, measurement or record materialization starts. */
  onCall?: (call: PrinterSdkCall) => void;
  /**
   * Loads the PDF module (story E2-38) and gives its importer (story E3-51). The adapter calls it as each PDF or La
   * Poste import starts, so it should load the module once and give the same importer again; a load that fails fails
   * that import. Without it, a PDF import fails with "The PDF import module is not loaded."
   */
  loadPdf?: () => PdfSdkWasm | Promise<PdfSdkWasm>;
}

type NormalizedPage = Pick<SdkPdfPage, 'page' | 'widthUm' | 'heightUm' | 'rasterWidth' | 'rasterHeight' | 'pixels'>;
type Stamp = NormalizedPage & Pick<SdkLaPosteStamp, 'slot'>;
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
 * module's, which renders every label, and `printerBuildInfo` the printer module's.
 */
export type BrowserSdk = PrinterSdk &
  SheetExporter &
  DocumentMaterializer &
  DocumentMeasurer & {
    readonly buildInfo: SdkBuildInfo;
    readonly printerBuildInfo: SdkBuildInfo;
    planPrint: NonNullable<PrinterSdk['planPrint']>;
  };
/** The options of a print, single or batch. */
type PrintOptions = Parameters<PrinterSdk['plan']>[2];
/**
 * The documents of one job the page sends to the worker in one call (story E2-45a): the page posts each part in a task
 * of its own, well under the 50 ms budget (E2-42 measured up to 101 ms at 4x for 255 documents in one), and the worker
 * renders one part before it reads the next call, a preview's included.
 */
export const PRINT_PART_DOCUMENTS = 16;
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
 * The Studio half of a print (story E2-34): each document rendered to a page by the Studio module's `renderMonoPage`,
 * in order. A document not ready for output (an unresolved continuous label) is refused before any render.
 */
export interface PageRenderer {
  renderMonoPages(documents: LabelDocument[]): Promise<SdkMonoPage[]>;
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
/**
 * The worker half of a print (story E2-45a), in the host that holds both modules: it renders a job's documents part by
 * part and keeps their pages, then plans them, so the pages never leave it. The page sends the parts in order
 * (`createPrintMethods`). `start` is the number of pages kept before the part, which the planner checks, so that a
 * part never joins the pages of another job, or of a worker that stopped meanwhile. Each method takes a last `SdkCall`,
 * which stays on the page.
 */
export interface PrintPlanner extends PagePlanner {
  /** Renders `documents`, the part of job `job` that starts at page `start`, and keeps their pages: answers how many in all. */
  renderPrintPart(job: number, start: number, documents: LabelDocument[], call?: SdkCall): Promise<number>;
  /**
   * Renders the last part of job `job`, then plans every page kept for it on `printer` in one call of the printer
   * module, as one batch job with `options.batch`, and drops them.
   */
  planPrintPart(
    job: number,
    start: number,
    documents: LabelDocument[],
    printer: PrinterDefinition,
    options: PrintJobOptions,
    call?: SdkCall,
  ): Promise<ProtocolPlan>;
  /** Drops the pages kept for `job`, if any: the page gave the job up. */
  dropPrint(job: number): Promise<void>;
}
/** The members of `BrowserSdk` that print: render with the Studio module, then plan with the printer module. */
export type PrintMethods = Pick<BrowserSdk, 'plan' | 'planBatch' | 'planPrint'>;
/**
 * The v6 `Engine.validate` (story E2-40), beside the v5 methods until E3 moves the editor to the `Engine`: a v6
 * document's bytes, a flat `.mbs.json` file or a package's `document.json`, against
 * `mb_studio_render::model::validate`. It resolves with the document, as the model types write it, or with at most
 * 100 `EngineError`s of the validation's `document.*` codes. It rejects only with an `EngineError`: the module's own
 * for its options (`request.invalid_json`, `request.too_large`), and through the engine worker the host's
 * (`engine.cancelled`, `engine.crashed`, `engine.unknown`). In one host a trap is rethrown as it is, as the inline host
 * rethrows it. No call site uses it before E3.
 *
 * Provisional: `StudioValidator` and `validateV6` are a bridge on the v5 method table, and E3 replaces them with the
 * `Engine` object, whose `validate` this is. The bridge keeps its name while it carries the other v6 methods too
 * (stories E2-47 and E3-04).
 */
export interface StudioValidator {
  validateV6: Engine['validate'];
  /**
   * The v6 `Engine.retainResources` (story E2-47), on the same bridge: it rejects only with an `EngineError`, the
   * module's `request.invalid_json` for a list that is not one of SHA-256s, and through the engine worker the host's.
   * Through the worker it also drops what the worker and the page hold of each hash it frees.
   */
  retainResources: Engine['retainResources'];
  /**
   * The v6 `Engine` methods of story E3-04 on the same bridge (`v6-methods.ts`), named as the `Engine` names them
   * except where a v5 method has the name: `measureV6`, `planZoneBatchV6` and `materializeZoneBatchV6`. Each rejects
   * only with an `EngineError`, as `validateV6` does. A call that fills records without `currentDate` gets today's date
   * in the host's time zone. No call site uses them before E3-21.
   */
  renderPage: Engine['renderPage'];
  measureV6: Engine['measure'];
  materialize: Engine['materialize'];
  planZoneBatchV6: Engine['planZoneBatch'];
  materializeZoneBatchV6: Engine['materializeZoneBatch'];
  /**
   * `Engine.evaluate` (story E3-22), `Engine.fields` and `Engine.resolveRecord` (story E3-04) in the worker,
   * asynchronously, for a page without an inline host. `evaluate` sends `now` as `currentDate`, as the inline host
   * does, and `resolveRecord` takes `currentDate` from its options alone, as on the inline host.
   */
  evaluate: (source: string, context: Parameters<Engine['evaluate']>[1], call?: EngineCall) => Promise<string>;
  fields: (document: Parameters<Engine['fields']>[0], call?: EngineCall) => Promise<DocumentFields>;
  resolveRecord: (
    document: Parameters<Engine['resolveRecord']>[0],
    record: DataRecord,
    options?: ResolveOptions,
    call?: EngineCall,
  ) => Promise<DataRecord>;
  /**
   * The v6 `Engine` methods of story E3-05 on the same bridge, named as the `Engine` names them except where a name is
   * taken: `exportDocument` (`Engine.export`, the module's name, since `export` is a keyword) and `planSheetV6` (the v5
   * `planSheet`). `exportDocument` fills records as `materialize` does. The imports run in the PDF module. No call
   * site uses them before E3-21. `Engine.planPrint` is `planPrintV6` (`V6PrintMethods`), which the page sends in parts.
   */
  exportDocument: Engine['export'];
  planSheetV6: Engine['planSheet'];
  importPdf: Engine['importPdf'];
  importLaPoste: Engine['importLaPoste'];
  /** Story E3-06's `Engine.projectForPrint`, which C2 deletes. It fills records as `materialize` does. */
  projectForPrint: Engine['projectForPrint'];
}
/**
 * The worker half of a v6 print (story E3-05), as `PrintPlanner` is of a v5 one: the parts of a job, each a
 * `PrintSource` of at most `PRINT_PART_DOCUMENTS` documents or records, drawn by `v6PrintPages` and kept until the last
 * part plans them on the printer module, with the job's `JobOptions`. `start` is the number of pages kept before the
 * part. Each method rejects only with an `EngineError`: the Studio module's, the printer module's (its own codes, as
 * `Engine.planPrint` gives them) and the host's. Each takes a last `EngineCall`, which stays on the page.
 */
export interface V6PrintPlanner {
  renderPrintPartV6(job: number, start: number, part: PrintSource, call?: EngineCall): Promise<number>;
  planPrintPartV6(
    job: number,
    start: number,
    part: PrintSource,
    model: string,
    options: JobOptions,
    call?: EngineCall,
  ): Promise<ProtocolPlan>;
  dropPrintV6(job: number): Promise<void>;
}
/** `Engine.planPrint` on the page (story E3-05), until E3-21 gives the editor an `Engine`. */
export interface V6PrintMethods {
  planPrintV6: Engine['planPrint'];
}
/**
 * The members of `BrowserSdk` that the Studio module alone serves, with the page render of a print and the v6
 * validation: what the engine worker serves (story E2-34).
 */
export type StudioMethods = Omit<BrowserSdk, keyof PrinterMethods | keyof PrintMethods> &
  PageRenderer &
  StudioValidator;

/**
 * What a document call rejects with once its `SdkCall.signal` has fired, here and through the engine worker: an
 * `AbortError`, as `fetch` rejects, with the message of the host's `engine.cancelled`.
 */
export function callCancelled(): DOMException {
  return new DOMException(cancelledError().message, 'AbortError');
}
/**
 * The bytes the module reads for the resources of `documents` (story E3-20): what the engine worker was sent
 * (`ownTexts`), and for a resource sent without any, its bytes in this page's index (`core/resource-data.ts`), as for
 * an adapter made on the page (`createPrinterSdk`). The engine worker's own index is empty, so there such a resource
 * goes empty, and the module reads it from its store.
 */
async function moduleTexts(documents: readonly LabelDocument[]): Promise<ResourceTexts> {
  const unsent = documents.flatMap((document) => document.resources).filter((resource) => !ownTexts(resource));
  const texts = unsent.length ? await resourceTexts(unsent) : new Map<string, string>();
  return (resource) => ownTexts(resource) || (texts.get(resource.sha256) ?? '');
}

/**
 * `documents` as the outputs send them to the v6 functions (story E3-21): each as `engineDocument` gives it, with the
 * bytes `moduleTexts` gives each resource.
 */
async function engineDocuments(documents: readonly LabelDocument[]): Promise<StudioDocument[]> {
  const texts = await moduleTexts(documents);
  return documents.map((document) => engineDocument(document, texts));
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

/** The options of `renderPage` and `renderMonoPageV6` for `document`: its output profile, at that profile's dpi. */
function renderOptions(document: LabelDocument): string {
  const profile = outputProfile(document);
  return JSON.stringify({ dpi: profile.dpi ?? DEFAULT_PROFILE_DPI, profile: profile.id });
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

/**
 * Adapts the initialised Studio and printer modules, in one host. Each adapter keeps its own cache of extracted La
 * Poste stamps.
 */
export function createPrinterSdk(
  studio: StudioSdkWasm,
  printers: PrinterSdkWasm,
  options: PrinterSdkOptions = {},
): BrowserSdk & StudioValidator & V6PrintMethods {
  const documents = createStudioMethods(studio, options);
  const printer = createPrinterMethods(printers);
  return {
    ...documents,
    ...printer,
    ...createPrintMethods(createPrintPlanner(documents, printer)),
    ...createV6PrintMethods(createV6PrintPlanner(studio, () => printers)),
  };
}

/**
 * The worker half of a print (story E2-45a): the pages of each job, rendered by `renderer` part by part and kept here
 * until `planner` plans them. A later part must start where the job's kept pages end, or it fails with
 * `engine.unknown` and drops them. The pages are dropped once planned, whether the plan succeeds or not, and when the
 * page gives the job up (`dropPrint`, which the page sends after every failed or cancelled part); a part whose render
 * fails keeps the pages before it, so that the page may send it again (a `resource.missing` retry), until then.
 */
export function createPrintPlanner(renderer: PageRenderer, planner: PagePlanner): PrintPlanner {
  const kept = new Map<number, SdkMonoPage[]>();
  const render = async (job: number, start: number, documents: LabelDocument[]) => {
    const before = start === 0 ? [] : kept.get(job);
    if (before?.length !== start) {
      kept.delete(job);
      throw unknownError();
    }
    return [...before, ...(await renderer.renderMonoPages(documents))];
  };
  return {
    planPages: (printer, pages, options, batch) => planner.planPages(printer, pages, options, batch),
    async renderPrintPart(job, start, documents, call) {
      throwIfCancelled(call);
      const pages = await render(job, start, documents);
      kept.set(job, pages);
      return pages.length;
    },
    async planPrintPart(job, start, documents, printer, options, call) {
      throwIfCancelled(call);
      const pages = await render(job, start, documents);
      kept.delete(job);
      return planner.planPages(printer, pages, options, !!options.batch);
    },
    async dropPrint(job) {
      kept.delete(job);
    },
  };
}

/**
 * The print (stories E2-10 and E2-45a): each document rendered to a page, then the pages planned as one job, both by
 * `planner`, the host that holds both modules (`createPrintPlanner`; in the app, the engine worker, so the pages never
 * cross to the page). The documents go in parts of `PRINT_PART_DOCUMENTS`, each one call: between two of them the
 * print stops once `call.signal` has fired, and a call made meanwhile, a preview's, runs before the next part. The
 * last part also plans the pages, in one call of the printer module that runs to its end once started; a cancelled
 * call's plan is dropped. A job that fails or is cancelled at any part drops the pages kept for it (`dropPrint`). A batch the printer module
 * refuses whatever its pages show (`refusesBatch`) is refused before any render, with the module's own error:
 * `planner` plans a blank page per document, which carries the document's media.
 */
export function createPrintMethods(planner: PrintPlanner): PrintMethods {
  let jobs = 0;
  const planPrint: NonNullable<PrinterSdk['planPrint']> = async ({ documents }, printer, options, call) => {
    throwIfCancelled(call);
    documents.forEach(assertDocumentReadyForOutput);
    // `plan` throws its own error here, before the batch is rendered for nothing. Its answer is not used: a module
    // that took such a batch after all would get the real pages below.
    if (options.batch && refusesBatch(documents, printer, options.copies))
      await planner.planPages(printer, documents.map(blankPage), options, true);
    const job = ++jobs;
    let start = 0;
    try {
      while (documents.length - start > PRINT_PART_DOCUMENTS) {
        throwIfCancelled(call);
        start = await planner.renderPrintPart(job, start, documents.slice(start, start + PRINT_PART_DOCUMENTS), call);
      }
      throwIfCancelled(call);
      return await planner.planPrintPart(job, start, documents.slice(start), printer, options, call);
    } catch (error) {
      // Whichever part failed or was cancelled, the last one included, and whether it ran or not: the pages kept for
      // the job go. Nothing waits for it.
      planner.dropPrint(job).catch(() => undefined);
      throw error;
    }
  };
  return {
    planPrint,
    plan: (document, printer, options) => planPrint({ documents: [document] }, printer, { ...options, batch: false }),
    planBatch: (documents, printer, options) => planPrint({ documents }, printer, { ...options, batch: true }),
  };
}

/** What `run` returns, or the `EngineError` or trap it threw, and `engine.unknown` for anything else. */
async function engineResult<T>(run: () => T | Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (isTrap(error) || isEngineError(error)) throw error;
    throw unknownError();
  }
}

/**
 * The worker half of a v6 print (story E3-05), as `createPrintPlanner` is of a v5 one (story E2-45a): each part's pages
 * drawn by the Studio module (`v6PrintPages`) and kept here until the last part plans them all in one call of the
 * printer module's `plan`, on `model`, with `options` (`jobRequest`). `printers` gives the printer module, once it is
 * there (in the engine worker, once it is warm). A later part must start where the job's kept pages end, or it fails
 * with `engine.unknown` and drops them. The pages are dropped once planned, whether the plan succeeds or not, and
 * when the page gives the job up (`dropPrintV6`); a part whose render fails keeps the pages before it, so that the
 * page may send it again (a `resource.missing` retry). Its jobs are its own: a v5 print keeps its pages apart.
 */
export function createV6PrintPlanner(
  studio: Pick<StudioSdkWasm, 'renderMonoPageV6'>,
  printers: () => Pick<PrinterSdkWasm, 'plan'> | PromiseLike<Pick<PrinterSdkWasm, 'plan'>>,
): V6PrintPlanner {
  const kept = new Map<number, SdkMonoPage[]>();
  const started = (call: EngineCall | undefined) => {
    if (call?.signal?.aborted) throw cancelledError();
  };
  const render = (job: number, start: number, part: PrintSource) => {
    const before = start === 0 ? [] : kept.get(job);
    if (before?.length !== start) {
      kept.delete(job);
      throw unknownError();
    }
    return [...before, ...v6PrintPages(studio, part)];
  };
  return {
    async renderPrintPartV6(job, start, part, call) {
      started(call);
      const pages = render(job, start, part);
      kept.set(job, pages);
      return pages.length;
    },
    async planPrintPartV6(job, start, part, model, options, call) {
      started(call);
      const pages = render(job, start, part);
      kept.delete(job);
      return engineResult(async () => protocolPlan((await printers()).plan(model, pages, jobRequest(options))));
    },
    async dropPrintV6(job) {
      kept.delete(job);
    },
  };
}

/**
 * `Engine.planPrint` on the page (story E3-05), as `createPrintMethods` makes the v5 print: the source goes to
 * `planner` in parts of `PRINT_PART_DOCUMENTS` (`printParts`), each one call, so that between two of them the print
 * stops once `call.signal` has fired and a call made meanwhile, a preview's, runs before the next part; the last part
 * also plans, in one call of the printer module that runs to its end once started, and a cancelled call's plan is
 * dropped. A job that fails or is cancelled at any part drops the pages kept for it (`dropPrintV6`). It rejects only
 * with an `EngineError` (`engine.cancelled` for a cancelled job, `engine.unknown` for a source that is no
 * `PrintSource`), or a trap in one host.
 */
export function createV6PrintMethods(planner: V6PrintPlanner): V6PrintMethods {
  let jobs = 0;
  const started = (call: EngineCall | undefined) => {
    if (call?.signal?.aborted) throw cancelledError();
  };
  return {
    async planPrintV6(source, model, options, call) {
      started(call);
      const job = ++jobs;
      let start = 0;
      try {
        // A source that is no `PrintSource` fails here, as `engine.unknown`.
        const parts = printParts(source, PRINT_PART_DOCUMENTS);
        const last = parts.pop()!;
        for (const part of parts) {
          started(call);
          start = await planner.renderPrintPartV6(job, start, part, call);
        }
        started(call);
        return await planner.planPrintPartV6(job, start, last, model, options, call);
      } catch (error) {
        // Whichever part failed or was cancelled, the last one included: the pages kept for the job go.
        planner.dropPrintV6(job).catch(() => undefined);
        if (isTrap(error) || isEngineError(error)) throw error;
        throw unknownError();
      }
    },
  };
}

/**
 * The methods of the Studio module alone, with the page render of a print: the engine worker's (story E2-34). Each
 * keeps its own cache of extracted La Poste stamps. What the module throws, its wire error, leaves as a
 * `StudioSdkError` (story E2-36), or as a `DocumentMaterializationError` for a materialization.
 */
export function createStudioMethods(module: StudioSdkWasm, options: PrinterSdkOptions = {}): StudioMethods {
  const { diagnostics, onCall, loadPdf } = options;
  // Each function throws its wire error as a `StudioSdkError` (story E2-36).
  const studio = withStudioErrors(module);
  // The PDF module's too (story E2-38), wrapped once for each module `loadPdf` gives.
  let pdf: { module: PdfSdkWasm; wrapped: PdfSdkWasm } | undefined;
  const pdfModule = async (): Promise<PdfSdkWasm> => {
    if (!loadPdf) throw new Error('The PDF import module is not loaded.');
    const loaded = await loadPdf();
    if (pdf?.module !== loaded) pdf = { module: loaded, wrapped: withStudioErrors(loaded) };
    return pdf.wrapped;
  };
  // Extracted stamps are kept for the slot picker; bounded so repeated inspection cannot grow without limit. Their
  // pixels are the PDF module's bytes (story E2-38).
  const stampCache = new Map<string, Stamp>();
  const STAMP_CACHE_LIMIT = 8;
  const rememberStamp = (id: string, stamp: Stamp) => {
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
    buildInfo: parseBuildInfo(studio.buildInfo()),
    async measure(document, call) {
      throwIfCancelled(call);
      onCall?.('measure');
      const [sent] = await engineDocuments([document]);
      const page = activePage(document).id;
      return pageMeasurement(
        JSON.parse(
          studio.measure(documentBytes(sent), JSON.stringify({ profile: outputProfile(document).id, pages: [page] })),
        ) as unknown,
        page,
      );
    },
    async materializeRecord(document, record, options, call) {
      throwIfCancelled(call);
      onCall?.('materialize');
      const data = await moduleTexts([document]);
      try {
        return materializedDocument(
          JSON.parse(
            studio.materializeRecord(
              JSON.stringify(toSdkDocument(document, moduleCarry(), data)),
              JSON.stringify(record),
              JSON.stringify(materializeOptions(options)),
            ),
          ) as unknown,
          document,
        );
      } catch (error) {
        throw structuredMaterializationError(error);
      }
    },
    async planZoneBatch(document, input) {
      const data = await moduleTexts([document]);
      try {
        const plan = JSON.parse(
          studio.planZoneBatch(JSON.stringify(toSdkDocument(document, moduleCarry(), data)), JSON.stringify(input)),
        ) as unknown;
        if (!isZoneBatchPlanForRequest(plan, input)) throw new DocumentMaterializationError('request.encode_failed');
        return plan;
      } catch (error) {
        throw structuredMaterializationError(error);
      }
    },
    async materializeZoneBatch(document, records, options, call) {
      throwIfCancelled(call);
      const data = await moduleTexts([document]);
      try {
        const pages = JSON.parse(
          studio.materializeZoneBatch(
            JSON.stringify(toSdkDocument(document, moduleCarry(), data)),
            JSON.stringify(records),
            JSON.stringify(materializeOptions(options)),
          ),
        ) as unknown;
        if (!Array.isArray(pages)) throw new DocumentMaterializationError('request.encode_failed');
        return pages.map((page) => materializedDocument(page, document, true));
      } catch (error) {
        throw structuredMaterializationError(error);
      }
    },
    async validateCanonical(value) {
      const errors = JSON.parse(studio.validateDocument(JSON.stringify(value))) as string[];
      return { valid: !errors.length, errors };
    },
    async validate(document) {
      const data = await moduleTexts([document]);
      const errors = JSON.parse(
        studio.validateDocument(JSON.stringify(toSdkDocument(document, moduleCarry(), data))),
      ) as string[];
      return { valid: !errors.length, errors };
    },
    async validateV6(json, options, call) {
      if (call?.signal?.aborted) throw cancelledError();
      return validateV6(module, json, options);
    },
    async retainResources(keep, call) {
      if (call?.signal?.aborted) throw cancelledError();
      // The module's own wire error, as `validateV6` throws it.
      module.retainResources(JSON.stringify(keep));
    },
    // The module's own wire errors, as `validateV6` throws them; the imports' from the PDF module as `loadPdf` gives
    // it.
    ...createV6Methods(module, loadPdf && (async () => loadPdf())),
    async render(document, _options, call) {
      throwIfCancelled(call);
      onCall?.('render');
      assertDocumentReadyForOutput(document);
      const [sent] = await engineDocuments([document]);
      const image = studio.renderPage(documentBytes(sent), activePage(document).id, renderOptions(document));
      return { width: image.width, height: image.height, rgba: image.pixels };
    },
    async exportPng(document) {
      assertDocumentReadyForOutput(document);
      const [sent] = await engineDocuments([document]);
      // At the profile's dpi (story E3-21, task 3), as the v5 export drew the label at its media's.
      return studio.exportDocument(
        documentBytes(sent),
        JSON.stringify({ format: 'png', profile: outputProfile(document).id, pages: [activePage(document).id] }),
      );
    },
    async exportPdf(documents, call) {
      throwIfCancelled(call);
      if (!documents.length) throw new StudioSdkError(emptyBatchError());
      documents.forEach(assertDocumentReadyForOutput);
      const sent = await engineDocuments(documents);
      const combined = sent.length === 1 ? sent[0] : combinedDocument(sent);
      return studio.exportDocument(
        documentBytes(combined),
        JSON.stringify({ format: 'pdf', profile: outputProfile(documents[0]).id, pages: firstPages(combined, sent) }),
      );
    },
    async planSheet(input, layout, options) {
      const started = performance.now();
      try {
        const plan = JSON.parse(
          studio.planSheet(JSON.stringify(input), JSON.stringify(layout), JSON.stringify(options)),
        ) as unknown;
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
        // its first sheet, and the runs' PDFs are joined in order.
        const parts: Uint8Array[] = [];
        for (const run of combinedRuns(sheetsOf(documents, layout, options.firstSlot), (sheet) => sheet)) {
          const firstSlot = parts.length ? 0 : options.firstSlot;
          const sent = await engineDocuments(run.flat());
          const combined = combinedDocument(sent);
          const profile = sheetProfile(combined, layout, { ...options, firstSlot });
          parts.push(
            studio.exportDocument(
              documentBytes({ ...combined, outputs: [...combined.outputs, profile] }),
              JSON.stringify({ format: 'pdf', profile: profile.id, pages: firstPages(combined, sent), firstSlot }),
            ),
          );
        }
        const data = parts.length === 1 ? parts[0] : await joinedPdf(parts);
        diagnostics?.({
          operation: 'export',
          outcome: 'completed',
          durationMs: performance.now() - started,
          items: documents.length,
        });
        return data;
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
    async renderMonoPages(documents) {
      documents.forEach(assertDocumentReadyForOutput);
      const sent = await engineDocuments(documents);
      return documents.map((document, index) =>
        studio.renderMonoPageV6(documentBytes(sent[index]), activePage(document).id, renderOptions(document)),
      );
    },
    async importFirstPdfPage(data, dpi) {
      const [page] = await (await pdfModule()).normalizePdf(data, dpi, true);
      if (!page) throw new Error('PDF contains no page.');
      return {
        mimeType: 'image/png',
        data: await grayPng(page),
        widthMm: page.widthUm / 1000,
        heightMm: page.heightUm / 1000,
      };
    },
    async inspectLaPoste(data, format, options) {
      const stamps = await (await pdfModule()).extractLaPostePdf(format, data, options?.dpi ?? 203);
      return stamps
        .filter((stamp) => !options?.pages || options.pages.includes(stamp.page))
        .map((stamp) => {
          const id = `${format}:${stamp.page}:${stamp.slot}`;
          rememberStamp(id, stamp);
          return {
            id,
            sourcePage: stamp.page,
            slot: stamp.slot,
            occupied: true,
            widthMm: 63.5,
            heightMm: 33.9,
            preview: grayPreview(stamp),
          };
        });
    },
    async laPosteSlotDocument(data, format, slot) {
      let stamp = recallStamp(slot.id);
      if (!stamp)
        stamp = (await (await pdfModule()).extractLaPostePdf(format, data, 203)).find(
          (item) => item.page === slot.sourcePage && item.slot === slot.slot,
        );
      if (!stamp) throw new Error('Selected La Poste slot is no longer available.');
      return imageDocument(await grayPng(stamp), `La Poste ${format} page ${stamp.page} slot ${stamp.slot}`);
    },
  };
}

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
 * A blank page of `preset` on `printer`, packed as the Studio module's `renderMonoPage` packs one, for the warm-up's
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

/**
 * The module's `validate` (story E2-40): the `ValidationResult` it returns, or the `EngineError` it throws, as it is; a
 * trap is rethrown, and any other value it throws is `engine.unknown`. The options cross as `{ container }` alone, and
 * a document over 16 MiB as its first 16 MiB and one byte (`boundDocument`).
 */
function validateV6(module: StudioSdkWasm, json: Uint8Array, options: ValidateOptions): ValidationResult {
  let result: string;
  try {
    result = module.validate(boundDocument(json, false), JSON.stringify({ container: options.container }));
  } catch (error) {
    if (isTrap(error) || isEngineError(error)) throw error;
    throw unknownError();
  }
  return JSON.parse(result) as ValidationResult;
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

function materializeOptions(options?: MaterializeOptions | ZoneBatchOptions) {
  const now = new Date();
  const currentDate = `${now.getFullYear().toString().padStart(4, '0')}-${(now.getMonth() + 1).toString().padStart(2, '0')}-${now.getDate().toString().padStart(2, '0')}`;
  return {
    locale: options?.locale ?? globalThis.navigator?.language ?? 'en',
    currentDate: options?.currentDate ?? currentDate,
    ...('zoneIds' in (options ?? {}) ? { zoneIds: (options as ZoneBatchOptions).zoneIds } : {}),
  };
}
function materializedDocument(value: unknown, template: LabelDocument, zoned = false): LabelDocument {
  const canonical = structuredClone(value) as Record<string, unknown>;
  const extensions = canonical.extensions;
  if (extensions && typeof extensions === 'object' && !Array.isArray(extensions)) {
    const state = (extensions as Record<string, unknown>)['makersbrain.editor:state'];
    if (state && typeof state === 'object' && !Array.isArray(state)) {
      const safeState = { ...(state as Record<string, unknown>) };
      delete safeState.id;
      delete safeState.template;
      delete safeState.elements;
      (extensions as Record<string, unknown>)['makersbrain.editor:state'] = safeState;
    }
  }
  // The model holds no bytes (story E3-20): the record's resources are the template's, whose bytes the page holds, or
  // the template carries itself, as a document the engine generated does, which the record's then carry too. In the
  // engine worker such a template's data arrives empty, as does that of a resource of the page's index: the record's
  // goes back empty, and the page writes back each as it holds it (`engine/resource-store.ts`).
  const document = fromSdkDocument(canonical);
  // In the engine worker the module leaves empty the data it read from its store (story E2-35): such a resource has the
  // size of the template's resource of the same hash.
  const sizes = new Map(template.resources.map(({ sha256, byteLength }) => [sha256, byteLength]));
  const own = new Map(
    template.resources.flatMap((resource) => {
      const data = (resource as Partial<ResourceFile>).dataBase64;
      return typeof data === 'string' ? [[resource.sha256, data] as const] : [];
    }),
  );
  for (const resource of document.resources) {
    if (!resource.byteLength && sizes.has(resource.sha256)) resource.byteLength = sizes.get(resource.sha256)!;
    if (own.has(resource.sha256)) (resource as ResourceFile).dataBase64 = own.get(resource.sha256)!;
  }
  // The SDK keeps quietZone, but fitToBox lives in the stripped editor metadata.
  // Zone batches append the record and zone to each copy's original element ID.
  const fitted = new Set(
    activePage(template)
      .elements.filter((e) => e.type === 'qr-code' && e.fitToBox)
      .map((e) => e.id),
  );
  if (fitted.size) {
    for (const element of activePage(document).elements) {
      if (element.type !== 'qr-code') continue;
      const id = zoned ? element.id.replace(/:record:\d+:zone:.*$/, '') : element.id;
      if (fitted.has(id)) element.fitToBox = true;
    }
  }
  delete document.data;
  return document;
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
function grayPreview(page: NormalizedPage): RasterPreview {
  const rgba = new Uint8Array(page.rasterWidth * page.rasterHeight * 4);
  for (let index = 0; index < page.pixels.length; index++) {
    const gray = page.pixels[index];
    const offset = index * 4;
    rgba[offset] = gray;
    rgba[offset + 1] = gray;
    rgba[offset + 2] = gray;
    rgba[offset + 3] = 255;
  }
  return { width: page.rasterWidth, height: page.rasterHeight, rgba };
}
async function grayPng(page: NormalizedPage) {
  const canvas = new OffscreenCanvas(page.rasterWidth, page.rasterHeight);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas is unavailable.');
  context.putImageData(
    new ImageData(new Uint8ClampedArray(grayPreview(page).rgba), page.rasterWidth, page.rasterHeight),
    0,
    0,
  );
  return new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer());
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
