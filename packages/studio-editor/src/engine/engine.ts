// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The engine contract of the universal editor plan (3.3, story E1-09): the API that epic E2 implements over the two
 * WebAssembly modules, written against the generated v6 types. Types only, except the type guard of the wire error
 * and the error of a worker that stopped (`crashedError`).
 *
 * - `Engine` is the Studio module (`mb-studio-wasm`, `@makersbrain/studio-sdk`). It runs in two hosts with one
 *   module: inline on the page for the small synchronous calls (`evaluate`, `measureText`, `fields`,
 *   `resolveRecord`) and in a worker for everything else; the worker also answers `fields` and `resolveRecord`, for a
 *   page without an inline host. The editor holds one `Engine` and never sees the hosts; the methods are routed by
 *   `HostOf`.
 * - `PrinterClient` is the printer module (`mb-printer-wasm`, `@makersbrain/printer-sdk`). It runs in both hosts
 *   (story E2-45a): `plan` and `prepare`, which take pages, in the engine worker beside the Studio module
 *   (`PrinterWorkerMethod`), and every other method on the page (`PrinterPageMethod`), because `execute` drives the
 *   page's transports (Web Bluetooth, WebUSB, Web Serial, the local agent). A print is one worker call,
 *   `Engine.planPrint`, which renders the job's pages and plans them where both modules are, so the pages never
 *   cross to the page. The page sends the job in parts (stories E2-45a and E3-05): `renderPrintPart` for each part
 *   but the last, `planPrintPart` for the last, which also plans, and `dropPrint` where the job fails or is cancelled
 *   (`createPlanPrint` in `module-engine.ts`). The worker compiles the printer module and posts it to the page in a message of its
 *   own (`EnginePrinterModule`), which the page instantiates instead of compiling it.
 * - `HostMessage` is the worker message envelope, generic over a method table; `EngineMessage` is its instance for
 *   the engine's worker methods, with the printer module's message. It carries only structured-clone data and
 *   transferable buffers: `IsStructuredClone` states the rule, and tests/engine-contract.test.ts checks it for every
 *   message. `host.ts` speaks it: a page client and a worker dispatcher (story E2-25).
 * - `EngineError` is the safe wire error of the architecture review plan (8.2), with `isEngineError`.
 *
 * mb-studio-sdk's `docs/engine-api.md` names the Rust function E2 exports for each method, describes the resource
 * store, the synchronous calls and what crosses as bytes, and maps each of today's 31 WebAssembly functions to a
 * method here. `@makersbrain/studio-editor/engine` exports the file since story E2-40, as the contract E3 builds on.
 * Since story E3-21b the editor holds an `Engine` (`EditorEngine`, `editor-engine.ts`): its synchronous calls run on
 * the inline host (`inline-host.ts`; `measureText` waits for E4), and its worker methods in the engine worker, whose
 * method table serves them under these names (`engine-methods.ts`, `worker-sdk.ts`). The editor's call sites still
 * take the adapter's `PrinterSdk` shape (`printer-sdk-adapter.ts`), whose document methods call this `Engine`; no
 * object implements `PrinterClient` as a whole yet (see `PrinterClient`). Besides the model and core types, the file
 * reuses the printer, plan and sheet types of `sdk-types.ts` and `materialization.ts`, which hold no document.
 * `EvaluationContext` comes from `core/template/context.ts`, apart from the TypeScript evaluator, which the root entry
 * keeps until E3-26, so the type outlives it. Its `now` is page only: the engine takes `currentDate`.
 */
import type { EvaluationContext } from '../core/template/context.js';
import type {
  Bounds,
  Data,
  Element,
  Font,
  Id,
  OutputProfile,
  Path,
  Resource,
  Sha256,
  Size,
  Story,
  StudioDocument,
  Swatch,
  TextFrame,
  Um,
} from '../model/generated.js';
import type { ZoneBatchPlan } from './materialization.js';
import type {
  ContinuousCutMode,
  LaPosteFormat,
  MediaPreset,
  PrinterDefinition,
  PrinterStatus,
  ProtocolPlan,
  ProtocolPlanExecutor,
  SheetPlan,
} from './sdk-types.js';

// ---------------------------------------------------------------------------------------------------------------
// Errors

/**
 * Where an error is. A closed, bounded set: never user ids, paths, tokens or printer frames, and no document data but
 * a notice's `font`.
 */
export interface EngineErrorDetails {
  /** Index of the item (record, document, resource) in the request. */
  item?: number;
  /** Index of the page in the document's `pages`, or of the page in the request. */
  page?: number;
  /** Index of the action in a protocol plan. */
  action?: number;
  /** A JSON pointer of schema property names and array indices, such as `/pages/0/elements/3`. */
  field?: string;
  /** The printer dots a fitted QR code needs (`render.qr_too_small`, story E3-02), which its message shows. */
  dots?: number;
  /**
   * The limit a call is over: for a print job (`print.too_large`, story E3-06, which C2 deletes) the whole request, or
   * one document, whose index in the result is `item`; for a PDF import (`pdf.too_large`, story E3-51) the PDF module's
   * memory, `memory`, or its time limit, `time`.
   */
  limit?: 'request' | 'document' | 'memory' | 'time';
  /** The bytes of JSON of the request or the document over the limit (`print.too_large`). */
  bytes?: number;
  /** The limit in bytes (`print.too_large`). */
  limitBytes?: number;
  /**
   * The family of the document's font a notice is about (`export.font_outlined` and `export.font_unembeddable`, story
   * E4-24), at most 128 code points, a value from the document, which only a notice's details hold.
   */
  font?: string;
}

/**
 * The one error every engine and printer client method rejects (or, for the synchronous calls, throws) with: the
 * versioned safe wire error of the architecture review plan, section 8.2. A plain object, so that it crosses the
 * worker as is. `code` is a dotted code such as `document.reference` (`mb_studio_render::model::ErrorCode`),
 * `request.too_large` or `resource.hash_mismatch`; `message` is fixed English text for the code. The message host
 * (`host.ts`) adds two codes of its own: `engine.cancelled`, for a call whose `AbortSignal` fired, and
 * `engine.unknown`, which stands for any thrown or received value that is not an `EngineError`, so that value is never
 * shown or logged. The page's worker client adds `engine.crashed` (`crashedError`). mb-studio-sdk's
 * `docs/engine-api.md` lists these three with the Studio module's own codes (story E2-36, `studio-errors.ts`).
 */
export interface EngineError {
  version: 1;
  code: string;
  message: string;
  details?: EngineErrorDetails;
}

const ERROR_KEYS = new Set(['version', 'code', 'message', 'details']);
const DETAIL_KEYS = new Set(['item', 'page', 'action', 'field', 'dots', 'limit', 'bytes', 'limitBytes', 'font']);
const LIMITS: ReadonlySet<string> = new Set<NonNullable<EngineErrorDetails['limit']>>([
  'request',
  'document',
  'memory',
  'time',
]);
const ERROR_CODE = /^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/;
const MAX_CODE = 64;
const MAX_MESSAGE = 1_024;
const MAX_FIELD = 256;
/** The code points of a notice's `font`, as the engine counts them (`[...font].length`), not UTF-16 units. */
const MAX_FONT = 128;
/**
 * The codes whose details may hold a `font`: the notices of an export (story E4-24), the `STUDIO_NOTICE_CODES` of
 * `studio-errors.ts`, which `tests/engine-errors.test.ts` holds to this set. A code that comes to carry a font, such
 * as E4-27's refusal of an attachment, joins it.
 */
const FONT_CODES: ReadonlySet<string> = new Set(['export.font_outlined', 'export.font_unembeddable']);

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== 'object' || value === null) return false;
  const prototype = Object.getPrototypeOf(value) as unknown;
  return prototype === Object.prototype || prototype === null;
};
const isIndex = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 0;
const isDetails = (value: unknown, code: string) =>
  isPlainObject(value) &&
  Object.keys(value).every((key) => DETAIL_KEYS.has(key)) &&
  (value.item === undefined || isIndex(value.item)) &&
  (value.page === undefined || isIndex(value.page)) &&
  (value.action === undefined || isIndex(value.action)) &&
  (value.dots === undefined || isIndex(value.dots)) &&
  (value.limit === undefined || LIMITS.has(value.limit as string)) &&
  (value.bytes === undefined || isIndex(value.bytes)) &&
  (value.limitBytes === undefined || isIndex(value.limitBytes)) &&
  // Only a notice names a font. A code point is one or two UTF-16 units, so a longer string is over the limit without
  // counting.
  (value.font === undefined ||
    (FONT_CODES.has(code) &&
      typeof value.font === 'string' &&
      value.font.length <= 2 * MAX_FONT &&
      [...value.font].length <= MAX_FONT)) &&
  (value.field === undefined ||
    (typeof value.field === 'string' && value.field.length <= MAX_FIELD && /^(?:\/[^/]+)*$/.test(value.field)));

/**
 * Whether `value` is an `EngineError` as it arrives from a host: a plain object of version 1 with no other key, a
 * dotted lower-case code of at most 64 characters, a message of at most 1,024, and details of only the nine bounded
 * keys. A value that fails is not shown or logged as is: the caller reports an unknown error instead. A notice of an
 * export (story E4-24) has the same shape and passes the same check; only a notice's details may hold `font`.
 */
export function isEngineError(value: unknown): value is EngineError {
  return (
    isPlainObject(value) &&
    Object.keys(value).every((key) => ERROR_KEYS.has(key)) &&
    value.version === 1 &&
    typeof value.code === 'string' &&
    value.code.length <= MAX_CODE &&
    ERROR_CODE.test(value.code) &&
    typeof value.message === 'string' &&
    value.message.length <= MAX_MESSAGE &&
    (value.details === undefined || isDetails(value.details, value.code))
  );
}

/**
 * The text the editor shows for `error`: its fixed message, with `{dots}` replaced by `details.dots` where the error
 * has them (`render.qr_too_small`, story E3-02: "This QR code needs at least {dots} printer dots. Enlarge it or shorten
 * its data."), and `{font}` by `details.font` where a notice has it (`export.font_outlined` and
 * `export.font_unembeddable`, story E4-24: "Text in {font} was turned into shapes, because the font does not allow
 * embedding."). A message without the placeholder, or an error without the detail, is shown as it is. The `{service}`
 * of `print.too_large` (story E3-06) names the print route, which only the route knows: it is left for the route to
 * fill.
 */
export function engineErrorMessage(error: EngineError): string {
  const { dots, font } = error.details ?? {};
  let message = error.message;
  if (dots !== undefined) message = message.replaceAll('{dots}', String(dots));
  // A function, so that a family holding `$&` or `$1` is written as it is, not read as a replacement pattern.
  if (font !== undefined) message = message.replaceAll('{font}', () => font);
  return message;
}

/**
 * The error of every call pending in a worker that stopped (story E2-32): it threw an error it did not catch, its
 * module trapped, or it was terminated. The page starts a new worker for the next call, so the message asks the user
 * to try again. It is shown only when a worker dies.
 */
export function crashedError(): EngineError {
  return { version: 1, code: 'engine.crashed', message: 'The label engine stopped. Try again.' };
}

// ---------------------------------------------------------------------------------------------------------------
// Requests and results

/** Identity of a WebAssembly build, as its `buildInfo` export reports it. */
export interface BuildInfo {
  /** Cargo package name of the bindings crate. */
  name: string;
  version: string;
  /** Full git commit the module was compiled from, or `unknown`. */
  commit: string;
  /** Whether tracked files were modified when the module was compiled. */
  dirty: boolean;
}
/** The printer module also names the reference protocol implementation it stamps into every plan. */
export interface PrinterBuildInfo extends BuildInfo {
  protocolSourceCommit: string;
}

/** A data row, field key to value, as `data.records` stores it. */
export type DataRecord = Record<string, string>;
/**
 * The records of a call: indices into the document's `data.records`, or rows of a data source that the document
 * does not store. At most 1,000 per job (plan 10.6, X3).
 */
export type RecordSelection = { indices: number[] } | { rows: DataRecord[] };

/** Where the document bytes come from; rule 7 of `schema/studio-v6.md` differs between the two. */
export interface ValidateOptions {
  /** `flat`: a `.mbs.json` file, resources inline. `package`: the `document.json` of a `.mbs` package. */
  container: 'flat' | 'package';
}
/** The outcome of `validate`: the document as the model types, or at most 100 errors. */
export type ValidationResult = { valid: true; document: StudioDocument } | { valid: false; errors: EngineError[] };

/** One element's laid-out bounds, for fit-content continuous media and the output checks. */
export interface MeasuredElement {
  element: Id;
  /** The zone the element was placed in, for a zone batch page. */
  zone?: Id;
  bounds: Bounds;
}
export interface MeasuredPage {
  page: Id;
  elements: MeasuredElement[];
  /** The union of the printed elements' bounds. Absent: the page prints nothing. */
  contentBounds?: Bounds;
}
export interface MeasureOptions {
  /** The output profile the pages are laid out for. */
  profile: Id;
  /** Absent: the profile's pages. */
  pages?: Id[];
}
/** What `measure` returns. Not today's `DocumentMeasurement` of `sdk-types.ts`, which is per v5 document. */
export interface MeasureResult {
  pages: MeasuredPage[];
  /** Changes whenever the layout of the same document could change, so a cached measurement can be checked. */
  layoutVersion: string;
}

/**
 * One laid-out line of a story. Offsets count UTF-16 code units, as JavaScript strings do, of the text that was laid
 * out: the story's `text` with the record's values in place where `TextFrameRequest.record` is given, else `text`.
 */
export interface TextLine {
  start: number;
  end: number;
  /** Baseline, from the top of the frame's content box. */
  baseline: Um;
  width: Um;
}
/** The layout of one text frame (spike S2: a layout call, never a raster measure). */
export interface TextMetrics {
  lines: TextLine[];
  /** Height the story needs at the frame's width: what `auto-height` sizes the frame to. */
  height: Um;
  /** The story does not fit the frame (it is clipped, or shrunk for `shrink-to-fit`). */
  overflows: boolean;
  /** `shrink-to-fit` only: the scale in permille applied to the story's sizes. */
  scale?: number;
}
/**
 * What `measureText` lays out (story E2-41): one text frame, the story it shows, the fonts that story names and the
 * values its `{{field}}` expressions show, never the whole document. Reading a 200-page document alone costs about
 * the 16 ms budget of a keystroke at 4x CPU throttling (`docs/spikes/e2-41-measure-text.md`).
 */
export interface TextFrameRequest {
  /** The frame as the document holds it: its width, inset, overflow and vertical alignment set the layout. */
  frame: TextFrame;
  /** The story `frame.story` names. */
  story: Story;
  /**
   * Each font that the story's defaults and runs name, once. The inline store holds their bytes by `source.resource`
   * (`putResource`); a `builtin` face needs none.
   */
  fonts: Font[];
  /** The path element `frame.path.element` names, from the frame's page; only for text set along a path. */
  path?: Path;
  /**
   * The dpi of the output profile the canvas shows. Required when a font in `fonts` is `builtin`: `bitmap-8x8` lays
   * out in whole dots, so its line breaks depend on the dpi (plan 3.2). Ignored for outline faces.
   */
  dpi?: number;
  /**
   * The selected record whose values the canvas shows. The story's `{{field}}` expressions are evaluated as
   * `materialize` evaluates them: the record's fields, then `derived` in order, each run keeping its style. Absent:
   * the story is laid out as written, each `{{...}}` unsubstituted, as a design printed without a record.
   */
  record?: DataRecord;
  /** The document's `data.derived`, evaluated after the record's fields. Read only with `record`. */
  derived?: NonNullable<Data['derived']>;
  /** As `EvaluationContext.locale`: the locale of the number and date transforms, `en` when absent. */
  locale?: string;
  /** As `EvaluationContext.currentDate`: the `{{@date}}` value, `YYYY-MM-DD`, `1970-01-01` when absent. */
  currentDate?: string;
}

/** Options of `renderPage`; plan 3.3 lists `dpi`, `profile` and `record`. */
export interface RenderOptions {
  dpi: number;
  /** The output profile whose colour space, marks and bleed the page is drawn for. */
  profile: Id;
  /** The record whose fields fill the page: an index into `data.records`, or a row the document does not store. */
  record?: number | DataRecord;
  /**
   * As `MaterializeRequest.locale`: the locale that fills `record`. The engine worker passes the browser's language,
   * else `en`, when it is absent (story E3-04).
   */
  locale?: string;
  /**
   * As `MaterializeRequest.currentDate`: the `{{@date}}` value that fills `record`, `YYYY-MM-DD`. The engine worker
   * passes today's date when it is absent (story E3-04).
   */
  currentDate?: string;
}
/**
 * A rendered page: sRGB, straight alpha, rows top to bottom, 4 bytes per pixel, no padding (as `ImageData`). It keeps
 * the media it was rendered for (story E3-04, as E2-08 asked: "E3 keeps the media on the page"), so it is also the
 * `rgba` form of a `PrinterPage`. Black and white and opaque until E4 draws colour.
 */
export interface RgbaImage {
  kind: 'rgba';
  width: number;
  height: number;
  dpi: number;
  pixels: Uint8Array;
  media: PageMedia;
}

/**
 * What `export` writes: pdf, svg, png or a cut file, with its pages, records and copies (plan 3.3). Since story E3-05
 * the engine writes `pdf`, through a `label-sheet` profile onto its sheets and through any other profile one page per
 * label at its physical size, and `png`, both at the profile's `dpi`, else 300. Since mb-studio-sdk's story E4-29 it
 * writes `svg` too, one page of at most one record from the page's scene, its text as outlines until E4-30, which the
 * editor does not call until E4-31 (its SVG export stays `formats/svg-export.ts`); `cut` is refused with
 * `export.unsupported` ("This export format is not available yet.") until E6b.
 */
export interface ExportRequest {
  format: 'pdf' | 'svg' | 'png' | 'cut';
  /** The output profile: colour, marks, imposition for a label sheet, dpi for a raster. */
  profile: Id;
  /** Absent: the profile's pages. `png` and `svg` write one page. */
  pages?: Id[];
  /** Absent: the document as stored. Each record repeats the pages; `png` and `svg` take one record. */
  records?: RecordSelection;
  /**
   * Copies of each record, every record alike. Absent: 1. A record's own copies (`MaterializedRecord.copies`, from the
   * document's `quantityField`) are the caller's to apply: it exports records of different counts apart.
   */
  copies?: number;
  /** `png` only. Absent: the profile's dpi, else 300. */
  dpi?: number;
  /** A `label-sheet` profile: the first free slot of the first sheet, overriding the profile's `firstSlot`. */
  firstSlot?: number;
  /**
   * As `MaterializeRequest.locale`: the locale that fills `records`. The engine worker passes the browser's language,
   * else `en`, when it is absent (story E3-05).
   */
  locale?: string;
  /**
   * As `MaterializeRequest.currentDate`: the `{{@date}}` value that fills `records`, `YYYY-MM-DD`. The engine worker
   * passes today's date when it is absent (story E3-05).
   */
  currentDate?: string;
}

/**
 * What `export` gives (story E4-24): the file's bytes, and its notices, what it could not keep as the document asks,
 * each once, in the order the pages first meet them. A notice has the shape of an `EngineError` (`isEngineError`) and
 * a code of `STUDIO_NOTICE_CODES` (`studio-errors.ts`): `export.font_outlined` when text in the font family of
 * `details.font` is drawn as outlines because the font does not allow embedding, and `export.font_unembeddable` when
 * it is because the file cannot embed the font. Its message holds `{font}`, which `engineErrorMessage` fills. Today's
 * PDF and PNG exports write the rasters v5 prints, which embed no font, and the SVG export draws its text as outlines
 * until E4-30, so `notices` stays empty until E4-28 writes the PDF from the page scenes.
 */
export interface ExportedFile {
  bytes: Uint8Array;
  notices: EngineError[];
}

export interface MaterializeRequest {
  records: RecordSelection;
  /**
   * BCP 47 locale of the date and number formats; a v6 document names no locale of its own. Absent: the browser's
   * language (`navigator.language`), else `en`, which the engine worker passes, as the v5 adapter does (story E3-04);
   * the module itself takes `en`.
   */
  locale?: string;
  /**
   * ISO date that `{{@date}}` expressions read. Absent: today in the host's time zone, which the engine worker passes
   * (story E3-04); the module itself takes `1970-01-01`.
   */
  currentDate?: string;
}
/**
 * One record of `materialize` (story E3-04): the document filled with it, and the record's copy count, which a print
 * or export takes from here. `copies` is the record's value of the document's `data.quantityField`, a whole number
 * from 0 to 100, or `invalid` for any other value (today's `reviewQuantities`); absent without a `quantityField`.
 */
export interface MaterializedRecord {
  document: StudioDocument;
  copies?: number | 'invalid';
}
/** A zone batch: how many records fill which zones of which pages (`planZoneBatch`). */
export interface ZoneBatchRequest {
  recordCount: number;
  zones: Id[];
}
export interface ZoneBatchMaterializeRequest extends MaterializeRequest {
  zones: Id[];
}

/**
 * A sheet plan for the preview: where each item lands on which sheet (`planSheet`). Since story E3-05 the plan's
 * `layout.id` is the sheet's kind, `grid` or `explicit`, as an imposition has no layout id.
 */
export interface SheetPlanRequest {
  itemCount: number;
  /** Size of one item, the page being imposed. */
  label: Size;
  /** The `label-sheet` profile's imposition. A preset sheet is refused (`request.invalid_json`): send its geometry. */
  imposition: NonNullable<OutputProfile['imposition']>;
  /** The dpi of the sheets, which the raster limits read: the profile's `dpi`. Absent: 300 (story E3-05). */
  dpi?: number;
}

export interface PdfImportOptions {
  /** Resolution at which pages are rasterised, as `normalizePdf` does today. */
  dpi: number;
  /** 1-based source pages. Absent: every page, up to the page limit. */
  pages?: number[];
}
/** A resource with its bytes, keyed by hash, ready for `putResource` and the blob store. */
export interface ImportedResource {
  resource: Resource;
  bytes: Uint8Array;
}
export interface ImportedPage {
  /** 1-based page of the source file. */
  sourcePage: number;
  size: Size;
  /** The page's content. A rasterised page is one image element. */
  elements: Element[];
}
/** What an import returns: the structure and its resources as blobs by hash (plan 3.7), not a whole document. */
export interface ImportedContent {
  pages: ImportedPage[];
  resources: ImportedResource[];
  /** The stories the imported text frames show. */
  stories?: Story[];
  /** The faces those stories name; each outline face's `source.resource` is in `resources`. */
  fonts?: Font[];
  /** The swatches the elements' colours name (`{ swatch: Id }`), such as the spot and cut colours of an SVG or PDF. */
  swatches?: Swatch[];
}

export interface LaPosteImportOptions {
  format: LaPosteFormat;
  /** Absent: 203, the dpi of the thermal printers. */
  dpi?: number;
  /** 1-based source pages. Absent: every page. */
  pages?: number[];
}
/** One stamp cut from a La Poste PDF, as a PNG resource. */
export interface LaPosteStamp {
  sourcePage: number;
  slot: number;
  size: Size;
  image: ImportedResource;
}

/**
 * The limits of the service a print job goes to, in bytes of JSON (story E3-06): `requestBytes` for the documents
 * together, written as one JSON array, and `documentBytes` for each. Each from 1 byte to 128 MiB; absent, 6 MiB, the
 * local agent's default `max_document_bytes`, which it holds a whole `/v1/jobs` body to, and a cloud job's request.
 * The caller passes the route's own limits, less what its request adds around the documents.
 */
export interface PrintLimits {
  requestBytes?: number;
  documentBytes?: number;
}
/** What `projectForPrint` takes besides the document and the profile (story E3-06). */
export interface PrintProjectionRequest {
  /** The records that fill the document, as `materialize` fills them. Absent: the pages as written. */
  records?: RecordSelection;
  limits?: PrintLimits;
  /** As `MaterializeRequest.locale`. The engine worker passes the browser's language, else `en`, when it is absent. */
  locale?: string;
  /** As `MaterializeRequest.currentDate`. The engine worker passes today's date when it is absent. */
  currentDate?: string;
}
/**
 * One document of a print job for the local agent or the cloud (`projectForPrint`, story E3-06): a page of the profile
 * projected as a v5 document, the form of today's `toSdkDocument`, with every resource's `dataBase64` written.
 */
export interface ProjectedDocument {
  /** The v5 document, as JSON values. */
  document: Record<string, unknown>;
  /** The record's copies from the document's `quantityField`, as `MaterializedRecord.copies` gives them. */
  copies?: number | 'invalid';
  /** The record's index in the request; absent without records. */
  record?: number;
  /** The id of the v6 page this document is. */
  page: Id;
}

/** A derived column of `data.derived`: its name and its `{{field}}` expression. */
export type DerivedColumn = NonNullable<Data['derived']>[number];
/**
 * What `fields` returns (story E3-04, over E3-03's `template::fields`): the fields the document's text, barcode and QR
 * code expressions read, in first-seen order (`placeholders`, today's `documentFields`), and the data columns a
 * mapping needs with the derived columns those expressions need, in the document's order (`inputs` and `derived`,
 * today's `documentInputs`).
 */
export interface DocumentFields {
  placeholders: string[];
  inputs: string[];
  derived: DerivedColumn[];
}
/**
 * The options of `resolveRecord` (story E3-04): the locale and date of `EvaluationContext`, `en` and `1970-01-01`
 * when absent, and `lenient`, for the canvas, which must always show something: a derived column that does not
 * evaluate then takes the text of its error after the warning sign U+26A0 and a space, and the columns after it are
 * still computed.
 */
export interface ResolveOptions {
  locale?: string;
  currentDate?: string;
  lenient?: boolean;
}

/** Progress of a long call, such as a 100-page export (X2 wants it shown). */
export interface EngineProgress {
  done: number;
  total: number;
}
/** Per-call options of the asynchronous methods. They stay on the page: the envelope carries a cancel message. */
export interface EngineCall {
  signal?: AbortSignal;
  onProgress?: (progress: EngineProgress) => void;
}

// ---------------------------------------------------------------------------------------------------------------
// Engine

/**
 * The Studio engine. Created once both hosts are ready, so the synchronous calls never wait. Every asynchronous
 * method runs in the worker and rejects with an `EngineError`; the synchronous ones run inline and throw one.
 */
export interface Engine {
  /** The Studio module's build, read when the engine starts. */
  readonly buildInfo: BuildInfo;

  /**
   * Stores a resource's bytes under their SHA-256, once per resource. Idempotent; refuses bytes whose hash is not
   * `sha256` (`resource.hash_mismatch`). `mediaType` is the resource's `mediaType`: each host keeps its own store,
   * the inline host only what its calls read (`font/*`), then the bytes are transferred to the worker, so the call
   * detaches the caller's `bytes`. A store keeps the bytes until `retainResources` leaves their hash out. A put that
   * would take a store over 256 MiB is refused with `resource.store_full` (story E2-47); the editor then sends that
   * resource's data inline with each call, as for the other `resource.*` refusals.
   */
  putResource(sha256: Sha256, mediaType: string, bytes: Uint8Array, call?: EngineCall): Promise<void>;
  /**
   * Keeps, in both hosts' stores, only the resources whose hash is in `keep`, and frees the others (story E2-47, the
   * E2-42 record's D3). The editor sends the hashes of every resource and embedded font its open documents and running
   * jobs use: at once when a document is closed or replaced, before any call for the next one, so the old document's
   * bytes are freed before the new one's are put; and at most once a second for edits inside an open document. A hash
   * that is not 64 lower-case hex digits rejects the whole list with `request.invalid_json`, and the stores stay as
   * they were. A call that names a dropped hash later puts its bytes again.
   */
  retainResources(keep: readonly Sha256[], call?: EngineCall): Promise<void>;

  // Inline host: synchronous, small, for the canvas while editing.
  /**
   * Evaluates a `{{field}}` template against a record. The worker host answers it too, asynchronously, for a page
   * without an inline host (story E3-22, `WorkerInlineMethod`).
   */
  evaluate(source: string, context: EvaluationContext): string;
  /**
   * Lays out one text frame, with the fonts already in the inline store. It takes the frame, its story, their fonts
   * and the record's values, not the document (story E2-41).
   */
  measureText(request: TextFrameRequest): TextMetrics;
  /**
   * The fields the document's expressions read and its derived columns (story E3-04, for E3-22): what the TypeScript
   * `documentFields` and `documentInputs` give. The worker host answers it too, asynchronously, for a page without an
   * inline host (`WorkerInlineMethod`).
   */
  fields(document: StudioDocument): DocumentFields;
  /**
   * `record` with the document's derived columns computed in order (story E3-04, for E3-22), as the TypeScript
   * `resolveRecord` computes them; without `lenient`, the `template.*` error of the first column that does not
   * evaluate, with the field of its expression (`/data/derived/1/expression`). The worker host answers it too.
   */
  resolveRecord(document: StudioDocument, record: DataRecord, options?: ResolveOptions): DataRecord;

  // Worker host: asynchronous, heavy.
  /** Validates document bytes: limits, schema, model types and rules (`mb_studio_render::model::validate`). */
  validate(json: Uint8Array, options: ValidateOptions, call?: EngineCall): Promise<ValidationResult>;
  /** Lays out the pages for a profile and returns the element bounds, which fit-content continuous labels use. */
  measure(document: StudioDocument, options: MeasureOptions, call?: EngineCall): Promise<MeasureResult>;
  renderPage(document: StudioDocument, page: Id, options: RenderOptions, call?: EngineCall): Promise<RgbaImage>;
  /**
   * The file `request` asks for, with the notices of what it could not keep as the document asks (story E4-24). The
   * worker transfers the bytes to the page.
   */
  export(document: StudioDocument, request: ExportRequest, call?: EngineCall): Promise<ExportedFile>;
  /** One document per record, with every field resolved, and the record's copies (story E3-04). */
  materialize(document: StudioDocument, request: MaterializeRequest, call?: EngineCall): Promise<MaterializedRecord[]>;
  planZoneBatch(document: StudioDocument, request: ZoneBatchRequest, call?: EngineCall): Promise<ZoneBatchPlan>;
  /** One document per batch page, its zones filled with consecutive records. */
  materializeZoneBatch(
    document: StudioDocument,
    request: ZoneBatchMaterializeRequest,
    call?: EngineCall,
  ): Promise<StudioDocument[]>;
  /** The sheet plan the sheet preview shows. */
  planSheet(request: SheetPlanRequest, call?: EngineCall): Promise<SheetPlan>;
  /** Runs in the PDF import module, which only the worker loads, when the user first imports a PDF (spike S3). */
  importPdf(bytes: Uint8Array, options: PdfImportOptions, call?: EngineCall): Promise<ImportedContent>;
  /** The stamps of a La Poste PDF, through the PDF import module. */
  importLaPoste(bytes: Uint8Array, options: LaPosteImportOptions, call?: EngineCall): Promise<LaPosteStamp[]>;
  /**
   * Renders the pages of one job and plans them on `model`, in the worker, which holds both modules (E2-45a). The
   * pages never leave the worker; the plan's writes are transferred to the page. Rejects with an `EngineError`: those
   * of the Studio module's `renderMonoPageV6` and of the printer module's `plan`, and the host's.
   *
   * Each document prints through its thermal profile (story E3-05): the one `defaultOutput` names when it is
   * `thermal`, else its first `thermal` profile; a document without one is refused with `request.invalid_json`. Its
   * pages are the profile's, every page when it lists none, drawn at the profile's dpi as `renderPage` draws them and
   * planned in order: document by document, or record by record for a template, each record filling the template as
   * `materialize` fills it, with the browser's language and today's date. `options.copies` are the copies of every
   * page; a record's own copies (`quantityField`) are the caller's to apply, as for `export`.
   *
   * Rendering goes in chunks, and the call stops between two of them once `call.signal` fires, so a call made
   * meanwhile, a preview's, runs after the chunk in progress. The plan step is one synchronous call of the printer
   * module: once it runs it runs to its end, and a cancelled call's plan is dropped. No task of the page posts a
   * source over the 50 ms budget: a large batch goes as its template and records, or in parts.
   */
  planPrint(source: PrintSource, model: string, options: JobOptions, call?: EngineCall): Promise<ProtocolPlan>;
  /**
   * Until C2, which deletes it with `print.too_large` (story E3-06): the v5 documents of a print job for the local
   * agent and the cloud, which take whole documents over HTTP. For each record, in the request's order (or once
   * without records), each page of `profile` (every page when it lists none) projected as a v5 document with every
   * resource's `dataBase64` written from the store, with the record's copies. A job over `request.limits` is refused
   * with `print.too_large` (`details.limit`, `bytes`, `limitBytes`, and `item` for one document) before any document
   * is written. `profile` must have a `dpi`.
   */
  projectForPrint(
    document: StudioDocument,
    profile: Id,
    request: PrintProjectionRequest,
    call?: EngineCall,
  ): Promise<ProjectedDocument[]>;
}

/** The documents of one print job: each document, or a template and the records that fill it (E2-45a). */
export type PrintSource =
  { documents: StudioDocument[] } | { template: StudioDocument; records: MaterializeRequest['records'] };

/** Where the engine's module runs. */
export type EngineHost = 'inline' | 'worker';
/** The methods the inline host runs, synchronously. */
export type InlineMethod = 'evaluate' | 'measureText' | 'fields' | 'resolveRecord';
/**
 * The inline methods the worker host also answers, asynchronously, for a page without an inline host (story E3-04,
 * and `evaluate` since story E3-22): their arguments cross as they are, and the call options stay on the page.
 */
export type WorkerInlineMethod = 'evaluate' | 'fields' | 'resolveRecord';
/**
 * The methods the worker host runs: every other method. `putResource` also fills the inline store, and
 * `retainResources` empties both stores alike.
 */
export type WorkerMethod = Exclude<
  { [M in keyof Engine]: Engine[M] extends (...args: never[]) => unknown ? M : never }[keyof Engine],
  InlineMethod
>;
/** The host that runs method `M`. */
export type HostOf<M extends InlineMethod | WorkerMethod> = M extends InlineMethod ? 'inline' : 'worker';

// ---------------------------------------------------------------------------------------------------------------
// Printer client

/**
 * The stock a page was rendered for, as the printer module's pages carry it (`MonoPage.media`, mb-printer-sdk E2-08):
 * lengths in micrometres, as `JobOptions.extraFeedBefore` names them. `plan` checks each page's own media against
 * the model's.
 */
export interface PageMedia {
  widthUm: Um;
  heightUm: Um;
  continuous: boolean;
}
/**
 * A rendered page in the form a page language accepts (plan 3.2, `PrinterPage`): plain buffers and the media it was
 * rendered for, no document.
 */
export type PrinterPage = { media: PageMedia } & (
  | RgbaImage
  /** One byte per dot, 0 black to 255 white. */
  | { kind: 'grey'; width: number; height: number; dpi: number; pixels: Uint8Array }
  /** One bit per dot, 1 for a printed dot, most significant bit first, each row padded to whole bytes. */
  | { kind: 'mono'; width: number; height: number; dpi: number; pixels: Uint8Array }
  | { kind: 'pdf'; bytes: Uint8Array }
);
/** How grey and colour pages become dots: the profile's `raster` default. */
export type RasterSettings = NonNullable<OutputProfile['raster']>;
export interface JobOptions {
  copies: number;
  density?: number;
  /** Brother raster: stream it and compress it with LZO. */
  streaming?: boolean;
  lzo?: boolean;
  /** Continuous media only. */
  cutMode?: ContinuousCutMode;
  chainCopies?: boolean;
  /**
   * Continuous media only: the operator's extra feed before and after each label, which the print panels set today
   * (`extraFeedBeforeUm`, `extraFeedAfterUm`). It adds to the profile's `leadingMargin` and `trailingMargin`, which
   * are part of the layout, and the model's `continuousMedia` bounds it. Absent: 0.
   */
  extraFeedBefore?: Um;
  extraFeedAfter?: Um;
  /**
   * How `plan` prepares grey and colour pages. Absent: the schema's defaults for an output profile's `raster`.
   * `planPrint` ignores it (story E3-05): it draws its pages mono already, with the print profile's raster settings.
   */
  raster?: RasterSettings;
  /**
   * Plans the pages as one batch job, as today's `planBatch` and the v5 `PrintJobOptions.batch` do: a Brother printer
   * prints them as one job of variable rasters (story E3-05). Absent: false.
   */
  batch?: boolean;
}

/**
 * The printers: catalogue, media, planning, status and execution. Every method rejects with an `EngineError`. `plan`
 * and `prepare` run in the engine worker (`PrinterWorkerMethod`, story E2-45a): their pages cross to the worker and
 * are detached by the call, and they take an `EngineCall` as the worker methods of `Engine` do. The other methods run
 * on the page (`PrinterPageMethod`), whose instance of the printer module the worker posted.
 *
 * Nothing implements it in E2: the editor prints through the printer adapter's `PrinterSdk` methods
 * (`createPrinterMethods`, and `planPrint` in the worker), whose errors are `Error`s for the call sites that show
 * `error.message`; from story E2-37 on, the printer module's refusals there keep its `EngineError` in `wire`
 * (`PrinterModuleError`), and a `PrinterClient` built on that adapter rejects with that `wire`, never with the
 * `Error`. In E2 the printer module's `plan` takes mono pages only, each carrying its media, and refuses every other
 * kind with a typed error; `prepare` and the grey, RGBA and PDF pages wait for E4.
 */
export interface PrinterClient {
  /** The printer module's build, read when the client starts. */
  readonly buildInfo: PrinterBuildInfo;
  definitions(): Promise<PrinterDefinition[]>;
  /** Media the model can carry, already filtered by head width and tape width. */
  mediaPresets(model: string): Promise<MediaPreset[]>;
  /** Names the media a printer reported in its status. Absent: no preset matches. */
  matchMedia(model: string, reported: { widthMm: number; lengthMm: number }): Promise<MediaPreset | undefined>;
  /**
   * Turns grey and colour pages into the dots that print (mono pages), for the thermal preview. Open for E2 and E4:
   * one `raster` setting per call cannot apply an image's own `rasterHint`, which overrides the profile's setting
   * for that image (see `docs/engine-api.md`).
   */
  prepare(pages: PrinterPage[], raster: RasterSettings, call?: EngineCall): Promise<PrinterPage[]>;
  /**
   * Plans a job on a printer model: pages prepared if needed, then the model's page language. Each page carries the
   * media it was rendered for (story E2-34 aligned this with the printer module's `plan`, which takes no separate
   * media). A print plans with `Engine.planPrint`, which renders its pages in the worker; this is for pages the page
   * already has.
   */
  plan(model: string, pages: PrinterPage[], options: JobOptions, call?: EngineCall): Promise<ProtocolPlan>;
  /** Document-free plan that only asks the printer for its status. Absent when the protocol cannot answer. */
  statusPlan(model: string): Promise<ProtocolPlan | undefined>;
  /** Decodes the captured status replies; the status names the matched media. */
  parseStatus(model: string, frames: Uint8Array[]): Promise<PrinterStatus>;
  /** Executes a plan, with each write's bytes as a `Uint8Array`, through the page's transport. */
  execute: ProtocolPlanExecutor;
}

/** The methods of `PrinterClient`, by name. */
type PrinterMethodName = {
  [M in keyof PrinterClient]: PrinterClient[M] extends (...args: never[]) => unknown ? M : never;
}[keyof PrinterClient];
/** The printer methods the engine worker runs (story E2-45a): those that take pages. */
export type PrinterWorkerMethod = 'plan' | 'prepare';
/** The printer methods the page runs: every other one, on the instance of the module the worker posted. */
export type PrinterPageMethod = Exclude<PrinterMethodName, PrinterWorkerMethod>;

// ---------------------------------------------------------------------------------------------------------------
// Worker message envelope

/**
 * Whether a value of type `T` may be an engine message: primitives, `Date`, `ArrayBuffer`, typed arrays and
 * `DataView`, and arrays and plain objects of these. `postMessage` would also clone a `Map`, a `Set`, a `Blob` or
 * a `RegExp`, but the worker passes the arguments on into WASM as JSON, so those, like a function, a symbol or a
 * class instance with methods, make it `false`. A union is `true` only when every member is. `WebAssembly.Module`,
 * which is posted within the page's agent cluster, passes as what lib.dom declares it to be, an object with no
 * properties; it cannot be listed as a leaf, because every object type extends an empty interface. `unknown`
 * counts as JSON, because the only `unknown` in a message is a document's `extensions`, which was parsed from JSON.
 */
export type IsStructuredClone<T> = unknown extends T
  ? true
  : T extends CloneLeaf
    ? true
    : T extends ((...args: never[]) => unknown) | symbol
      ? false
      : T extends readonly (infer Item)[]
        ? IsStructuredClone<Item>
        : T extends object
          ? false extends { [K in keyof T]-?: IsStructuredClone<T[K]> }[keyof T]
            ? false
            : true
          : false;
type CloneLeaf =
  | string
  | number
  | boolean
  | bigint
  | null
  | undefined
  | void
  | Date
  | ArrayBuffer
  | DataView
  | Int8Array
  | Uint8Array
  | Uint8ClampedArray
  | Int16Array
  | Uint16Array
  | Int32Array
  | Uint32Array
  | Float32Array
  | Float64Array
  | BigInt64Array
  | BigUint64Array;

/** The arguments of worker method `M` as they cross: the method's parameters without the page-side `EngineCall`. */
export type EngineArgs<M extends WorkerMethod> =
  Required<Parameters<Engine[M]>> extends [...infer Args, EngineCall] ? Args : never;

/**
 * One method of a host's method table: the arguments that cross to the worker and the value that comes back. The
 * page-side call options (`EngineCall`) are not part of it.
 */
export interface HostMethod {
  args: readonly unknown[];
  result: unknown;
}
/** The methods a worker host serves, by name. The envelope below is generic over one. */
export type MethodTable = Record<string, HostMethod>;
/** A method name of table `T`. */
export type MethodOf<T extends MethodTable> = keyof T & string;

/**
 * Page to worker: call a method of the table. The sender transfers the buffer of every `Uint8Array` argument, unless
 * the client was made to copy them (`createHostClient` in `host.ts`).
 */
export type HostRequest<T extends MethodTable> = {
  [M in MethodOf<T>]: { type: 'call'; id: number; method: M; args: T[M]['args'] };
}[MethodOf<T>];
/** Page to worker: the call's `AbortSignal` fired. The worker answers with an `engine.cancelled` error. */
export interface HostCancel {
  type: 'cancel';
  id: number;
}
/**
 * Worker to page, once: the module is compiled, instantiated and warmed up (spike S3), and posted for the inline
 * host to instantiate, so the page never compiles it. `module` is absent where the module cannot be posted or
 * received: the page then compiles it (E2-33 records for each browser whether `ready` carries it).
 */
export interface HostReady<Info extends BuildInfo = BuildInfo> {
  type: 'ready';
  buildInfo: Info;
  module?: WebAssembly.Module;
}
/**
 * Engine worker to page, once (story E2-45a): the printer module, compiled and warmed up by the worker, for the page
 * to instantiate for its printer methods (`PrinterPageMethod`), so the page never compiles it. The worker posts it as
 * soon as the module is ready, before or after `ready`, which waits for neither. `module` is absent where the worker
 * could not load or post it; the page then compiles the module itself, as it does where the worker could not start
 * or stopped before the message came.
 */
export interface EnginePrinterModule {
  type: 'printer-module';
  module?: WebAssembly.Module;
}
/** Worker to page, instead of `ready`: the module could not start. */
export interface HostStartFailed {
  type: 'start-failed';
  error: EngineError;
}
/** Worker to page: a call's result. The worker transfers the buffer of every `Uint8Array` in it. */
export type HostResult<T extends MethodTable> = {
  [M in MethodOf<T>]: { type: 'result'; id: number; method: M; value: T[M]['result'] };
}[MethodOf<T>];
/**
 * Worker to page: a call failed. `error` is the handler's `EngineError`, `engine.cancelled` for a cancelled call, or
 * `engine.unknown` for anything else the handler threw; the page also reads an `error` that fails `isEngineError` as
 * `engine.unknown`.
 */
export interface HostFailure {
  type: 'error';
  id: number;
  error: EngineError;
}
/** Worker to page: a long call's progress, at most a few times a second. */
export interface HostProgress {
  type: 'progress';
  id: number;
  progress: EngineProgress;
}
export type HostPageToWorker<T extends MethodTable> = HostRequest<T> | HostCancel;
export type HostWorkerToPage<T extends MethodTable, Info extends BuildInfo = BuildInfo> =
  HostReady<Info> | HostStartFailed | HostResult<T> | HostFailure | HostProgress;
/** Every message between the page and a worker host that serves table `T`. */
export type HostMessage<T extends MethodTable, Info extends BuildInfo = BuildInfo> =
  HostPageToWorker<T> | HostWorkerToPage<T, Info>;

/**
 * The engine's instance of the envelope: the worker methods with their arguments and awaited results, and the inline
 * methods the worker also answers (`WorkerInlineMethod`).
 */
export type EngineMethods = {
  [M in WorkerMethod]: { args: EngineArgs<M>; result: Awaited<ReturnType<Engine[M]>> };
} & {
  [M in WorkerInlineMethod]: { args: Parameters<Engine[M]>; result: ReturnType<Engine[M]> };
};
/** Page to worker: call a worker method. The sender transfers the buffer of every `Uint8Array` argument. */
export type EngineRequest = HostRequest<EngineMethods>;
/** Page to worker: the call's `AbortSignal` fired. The worker answers with an `engine.cancelled` error. */
export type EngineCancel = HostCancel;
/** Worker to page, once: the Studio module is ready, and posted where that is proven (`HostReady`). */
export type EngineReady = HostReady;
/** Worker to page, instead of `ready`: the module could not start. */
export type EngineStartFailed = HostStartFailed;
/** Worker to page: a call's result. The worker transfers the buffer of every `Uint8Array` in it. */
export type EngineResult = HostResult<EngineMethods>;
/** Worker to page: a call failed. */
export type EngineFailure = HostFailure;
/** Worker to page: a long call's progress, at most a few times a second. */
export type EngineProgressMessage = HostProgress;
export type PageToWorker = HostPageToWorker<EngineMethods>;
export type WorkerToPage = HostWorkerToPage<EngineMethods> | EnginePrinterModule;
/** Every message between the page and the engine worker. */
export type EngineMessage = HostMessage<EngineMethods> | EnginePrinterModule;
