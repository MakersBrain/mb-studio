// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The methods of the `Engine` over the Studio module, the PDF module and the printer module of one host (story
 * E3-21b): what the engine worker serves (`worker-sdk.ts`), and what an engine in one host runs
 * (`createLocalEngine`, `editor-engine.ts`). Each has the `Engine`'s name and form: `putResource`, `retainResources`,
 * `validate`, `measure`, `renderPage`, `export`, `materialize`, `planZoneBatch`, `materializeZoneBatch`, `planSheet`,
 * `importPdf`, `importLaPoste` and story E3-06's `projectForPrint`; `evaluate`, `fields` and `resolveRecord`, which the
 * inline host runs synchronously, also answered here, asynchronously, for a page without an inline host
 * (`WorkerInlineMethods`); and the print, which goes in parts (`PrintPlanner`, `createPlanPrint`). Until E3-21b these
 * were the v6 methods of stories E3-04, E3-05 and E3-22 on a provisional bridge of the v5 method table, some of them
 * under other names where a v5 method had the `Engine`'s.
 *
 * Each function of the module takes the document as the UTF-8 bytes of its JSON, which the call cuts to one byte over
 * the 16 MiB of a document (`boundDocument`), so the module refuses a longer one with `request.too_large` without the
 * rest entering its memory, and its other arguments as JSON. Through the worker the document crosses as an object, so
 * that the page shares each resource's `dataBase64` with the worker's store once and the call carries it empty
 * (`resource-store.ts`); a resource the store refused, `resource.store_full` among them, is written back into the
 * call's document, and so reaches the module in its `dataBase64`, as a flat file holds it. `fields` and `resolveRecord`
 * read no resource, so they send each resource without its data, which the canvas would otherwise copy into the module
 * on every keystroke.
 *
 * The methods reject (the synchronous helpers throw) only with an `EngineError`: the module's own wire error, or
 * `engine.unknown` for anything else it throws; a trap is rethrown as it is, as the inline host rethrows it, for the
 * worker to count. A cancelled call rejects with `engine.cancelled` before it runs, and an import also while it runs
 * (story E3-51).
 */
import type { EvaluationContext } from '../core/template/context.js';
import type { OutputProfile, StudioDocument } from '../model/generated.js';
import { boundDocument } from './engine-methods.js';
import {
  isEngineError,
  type DataRecord,
  type DocumentFields,
  type Engine,
  type EngineCall,
  type EngineError,
  type ExportedFile,
  type JobOptions,
  type MaterializedRecord,
  type MeasureResult,
  type PrintSource,
  type ProjectedDocument,
  type ResolveOptions,
  type RgbaImage,
  type ValidateOptions,
  type ValidationResult,
  type WorkerMethod,
} from './engine.js';
import { cancelledError, isTrap, unknownError } from './host.js';
import { evaluationContextJson, templateOptions } from './template-hosts.js';
import type { ZoneBatchPlan } from './materialization.js';
import type {
  PdfCallOptions,
  PdfSdkWasm,
  PrinterSdkWasm,
  SdkExportedFile,
  SdkMonoPage,
  SdkProtocolPlan,
  StudioSdkWasm,
} from './printer-sdk-adapter.js';
import { adaptSdkProtocolPlan, type ProtocolPlan, type SheetPlan } from './sdk-types.js';

/** The functions of the Studio module that the engine's methods call. */
export type StudioEngineModule = Pick<
  StudioSdkWasm,
  | 'putResource'
  | 'retainResources'
  | 'validate'
  | 'renderPage'
  | 'measure'
  | 'materialize'
  | 'planZoneBatchV6'
  | 'materializeZoneBatchV6'
  | 'evaluate'
  | 'fields'
  | 'resolveRecord'
  | 'exportDocument'
  | 'planSheetV6'
  | 'renderMonoPageV6'
  | 'projectForPrint'
>;
/** The functions of the PDF module that the imports call (story E3-05). */
export type PdfEngineModule = Pick<PdfSdkWasm, 'importPdf' | 'importLaPoste'>;
/** The function of the printer module that a print plans with (story E3-05). */
export type PrinterEngineModule = Pick<PrinterSdkWasm, 'plan'>;

/**
 * The inline host's calls as the worker answers them (`WorkerInlineMethod`, stories E3-04 and E3-22): asynchronously,
 * with a last `EngineCall`, for a page without an inline host.
 */
export interface WorkerInlineMethods {
  evaluate(source: string, context: EvaluationContext, call?: EngineCall): Promise<string>;
  fields(document: StudioDocument, call?: EngineCall): Promise<DocumentFields>;
  resolveRecord(
    document: StudioDocument,
    record: DataRecord,
    options?: ResolveOptions,
    call?: EngineCall,
  ): Promise<DataRecord>;
}

/** The worker methods of `Engine` but `planPrint`, which goes in parts (`PrintPlanner`). */
export type EngineWorkerCalls = Pick<Engine, Exclude<WorkerMethod, 'planPrint'>>;

/** What `createModuleMethods` gives: the engine's methods over the modules of one host. */
export type ModuleMethods = EngineWorkerCalls & WorkerInlineMethods & PrintPlanner;

const encoder = new TextEncoder();

/**
 * The UTF-8 bytes of `document`'s JSON as a function of the module takes them, cut to one byte over 16 MiB
 * (`boundDocument`). Without `resourceData`, each resource goes without its `dataBase64`, for the functions that read
 * no resource (`fields`, `resolveRecord`).
 */
export function documentBytes(document: StudioDocument, resourceData = true): Uint8Array {
  const sent = resourceData
    ? document
    : {
        ...document,
        resources: document.resources?.map(({ dataBase64: _data, ...resource }) => resource),
      };
  return boundDocument(encoder.encode(JSON.stringify(sent)), false);
}

/** What `run` returns, or the `EngineError` it threw, a trap as it is, and `engine.unknown` for anything else. */
function engineCall<T>(run: () => T): T {
  try {
    return run();
  } catch (error) {
    throw engineCallError(error);
  }
}

/**
 * The engine's `ExportedFile` of what `exportDocument` returned (story E4-24): its bytes, and its notices in order,
 * each an `EngineError` as it is and any other value as `engine.unknown`, as for a thrown value, so that a notice the
 * editor shows is never a value it could not check.
 */
function exportedFile(file: SdkExportedFile): ExportedFile {
  return {
    bytes: file.bytes,
    notices: file.notices.map((notice) => (isEngineError(notice) ? notice : unknownError())),
  };
}

/** The error a method throws for what a module function threw: an `EngineError` or a trap as it is. */
function engineCallError(error: unknown): unknown {
  return isTrap(error) || isEngineError(error) ? error : unknownError();
}

/**
 * What the PDF module's importer resolves with (story E3-51), or the error it rejected with as `engineCall` gives it:
 * its wire error, `pdf.too_large` with `details.limit` `memory` or `time` among them; `engine.cancelled` once `call`'s
 * signal fired, which the importer passes to the call to terminate its worker; and `engine.unknown` for anything else,
 * such as the `Error` of a worker that could not start.
 */
async function pdfCall<T>(call: EngineCall | undefined, run: (options: PdfCallOptions) => Promise<T>): Promise<T> {
  const signal = call?.signal;
  try {
    return await run(signal ? { signal } : {});
  } catch (error) {
    if (signal?.aborted) throw cancelledError();
    throw engineCallError(error);
  }
}

/**
 * `Engine.evaluate`, synchronously, on the module (the inline host's, or the worker's, story E3-22): the module's text,
 * or its `template.*` error; `now` is sent as `currentDate` (`evaluationContextJson`).
 */
export function v6Evaluate(
  module: Pick<StudioEngineModule, 'evaluate'>,
  source: string,
  context: EvaluationContext,
): string {
  return engineCall(() => module.evaluate(source, evaluationContextJson(context)));
}

/** `Engine.fields`, synchronously, on the module (the inline host's, or the worker's). */
export function v6Fields(module: Pick<StudioEngineModule, 'fields'>, document: StudioDocument): DocumentFields {
  return engineCall(() => JSON.parse(module.fields(documentBytes(document, false))) as DocumentFields);
}

/**
 * `Engine.resolveRecord`, synchronously, on the module. The options cross as they are: without `currentDate` the module
 * takes `1970-01-01` in either host, as `evaluate` does, so a caller passes today's date.
 */
export function v6ResolveRecord(
  module: Pick<StudioEngineModule, 'resolveRecord'>,
  document: StudioDocument,
  record: DataRecord,
  options: ResolveOptions = {},
): DataRecord {
  return engineCall(
    () =>
      JSON.parse(
        module.resolveRecord(documentBytes(document, false), JSON.stringify(record), JSON.stringify(options)),
      ) as DataRecord,
  );
}

/**
 * The module's `validate` (story E2-40): the `ValidationResult` it returns, or the `EngineError` it throws, as it is; a
 * trap is rethrown, and any other value it throws is `engine.unknown`. The options cross as `{ container }` alone, and
 * a document over 16 MiB as its first 16 MiB and one byte (`boundDocument`).
 */
export function v6Validate(
  module: Pick<StudioEngineModule, 'validate'>,
  json: Uint8Array,
  options: ValidateOptions,
): ValidationResult {
  const result = engineCall(() =>
    module.validate(boundDocument(json, false), JSON.stringify({ container: options.container })),
  );
  return JSON.parse(result) as ValidationResult;
}

/** The language and date a call fills records with (decision 18 of the E3 stories). */
export interface RecordFill {
  locale?: string;
  currentDate?: string;
}

/**
 * `request` with the host's language and today's date in its time zone (`templateOptions`, decision 18 of the E3
 * stories) where it names none, as the editor fills a record's: what a method sends a function that fills records.
 * The editor's `Engine` names both on the page (story E3-21b), so this is the default of a caller that does not.
 */
export function dated<T extends RecordFill>(request: T): T {
  const host = templateOptions();
  return { ...request, locale: request.locale ?? host.locale, currentDate: request.currentDate ?? host.currentDate };
}

/**
 * The module's `request.invalid_json`, with its fixed message, as the module gives it for a page or a profile a
 * document lacks: for a document a print cannot print, which has no thermal profile (story E3-05).
 */
export function invalidRequestError(field?: string): EngineError {
  return {
    version: 1,
    code: 'request.invalid_json',
    message: 'The request is not JSON of the form the label engine reads.',
    ...(field && { details: { field } }),
  };
}

/**
 * The profile a document prints through on a label printer (story E3-05): the profile `defaultOutput` names when it
 * is `thermal`, else the document's first `thermal` profile, else none. The schema gives every thermal profile a dpi.
 */
export function printProfile(document: StudioDocument): OutputProfile | undefined {
  const outputs = document.outputs ?? [];
  const named = outputs.find((profile) => profile.id === document.defaultOutput);
  return named?.kind === 'thermal' ? named : outputs.find((profile) => profile.kind === 'thermal');
}

/**
 * The pages of one part of a print (story E3-05), as the printer module plans them: for each document, or for each
 * record of a template in the selection's order, each page of its print profile (`printProfile`; every page when the
 * profile lists none) drawn by the Studio module's `renderMonoPageV6` at the profile's dpi, as `renderPage` draws it.
 * A record fills the template as `materialize` fills it, with `fill`'s language and date, which the page gives for the
 * whole job (`createPlanPrint`), else the host's language and today's date (`dated`). Each document's bytes are
 * written once for the part. A document without a print profile is `request.invalid_json` with
 * the field `/outputs`; the module's errors and a trap are thrown as they are, anything else as `engine.unknown`.
 */
export function printPages(
  module: Pick<StudioSdkWasm, 'renderMonoPageV6'>,
  part: PrintSource,
  fill: RecordFill = {},
): SdkMonoPage[] {
  return engineCall(() => {
    const pages: SdkMonoPage[] = [];
    // One language and one date for the whole part.
    const day = dated({ locale: fill.locale, currentDate: fill.currentDate });
    const draw = (document: StudioDocument, records: (number | DataRecord | undefined)[]) => {
      const profile = printProfile(document);
      if (!profile) throw invalidRequestError('/outputs');
      const ids = profile.pages ?? document.pages.map((page) => page.id);
      const bytes = documentBytes(document);
      for (const record of records)
        for (const page of ids) {
          const options = { dpi: profile.dpi, profile: profile.id };
          const filled = record === undefined ? options : { ...options, record, ...day };
          pages.push(module.renderMonoPageV6(bytes, page, JSON.stringify(filled)));
        }
    };
    if ('documents' in part) for (const document of part.documents) draw(document, [undefined]);
    else draw(part.template, 'indices' in part.records ? part.records.indices : part.records.rows);
    return pages;
  });
}

/**
 * The documents or records of one job the page sends to the worker in one call (story E2-45a): the page posts each
 * part in a task of its own, well under the 50 ms budget (E2-42 measured up to 101 ms at 4x for 255 documents in one),
 * and the worker renders one part before it reads the next call, a preview's included.
 */
export const PRINT_PART_DOCUMENTS = 16;

/**
 * The parts a print sends (story E3-05): at most `size` documents, or records of the template, in each, in order; a
 * source of none is one part of none, which the printer module refuses as it refuses an empty job.
 */
export function printParts(source: PrintSource, size: number): PrintSource[] {
  const parts: PrintSource[] = [];
  if ('documents' in source) {
    for (let index = 0; index < source.documents.length; index += size)
      parts.push({ documents: source.documents.slice(index, index + size) });
  } else if ('indices' in source.records) {
    const { indices } = source.records;
    for (let index = 0; index < indices.length; index += size)
      parts.push({ template: source.template, records: { indices: indices.slice(index, index + size) } });
  } else {
    const { rows } = source.records;
    for (let index = 0; index < rows.length; index += size)
      parts.push({ template: source.template, records: { rows: rows.slice(index, index + size) } });
  }
  return parts.length ? parts : [source];
}

/**
 * The options JSON of the printer module's `plan` for a print (story E3-05): `JobOptions` as the v5 print wrote its
 * options, `batch: true` for a batch, and the continuous job where the options name any of its four fields, its extra
 * feeds 0 and its copies unchained where they are absent (a continuous job without `cutMode` is the printer module's
 * to refuse). `raster` is not sent: the pages are mono already, drawn with the profile's raster settings.
 */
export function jobRequest(options: JobOptions): string {
  const continuous = [options.cutMode, options.chainCopies, options.extraFeedBefore, options.extraFeedAfter].some(
    (value) => value !== undefined,
  );
  return JSON.stringify({
    copies: options.copies,
    ...(options.density === undefined ? {} : { density: options.density }),
    streaming: !!options.streaming,
    lzo: !!options.lzo,
    ...(continuous
      ? {
          continuous: {
            cutMode: options.cutMode,
            extraFeedBeforeUm: options.extraFeedBefore ?? 0,
            extraFeedAfterUm: options.extraFeedAfter ?? 0,
            chainCopies: !!options.chainCopies,
          },
        }
      : {}),
    ...(options.batch ? { batch: true } : {}),
  });
}

/** The plan the printer module's `plan` returns, its writes the bytes it made (story E2-37). */
function protocolPlan(plan: SdkProtocolPlan): ProtocolPlan {
  return adaptSdkProtocolPlan(plan.protocol, plan.actions, plan.source_commit);
}

/**
 * The worker half of a print (stories E2-45a and E3-05), in the host that holds both modules: the parts of a job, each
 * a `PrintSource` of at most `PRINT_PART_DOCUMENTS` documents or records, drawn by `printPages` and kept until the
 * last part plans them on the printer module, with the job's `JobOptions`. `start` is the number of pages kept before
 * the part, which the planner checks, so that a part never joins the pages of another job, or of a worker that stopped
 * meanwhile. Each method rejects only with an `EngineError`: the Studio module's, the printer module's (its own codes,
 * as `Engine.planPrint` gives them) and the host's. Each takes a last `EngineCall`, which stays on the page.
 */
export interface PrintPlanner {
  /**
   * Renders `part`, the part of job `job` that starts at page `start`, its records filled with `fill`'s language and
   * date, and keeps its pages: answers how many in all.
   */
  renderPrintPart(job: number, start: number, part: PrintSource, fill: RecordFill, call?: EngineCall): Promise<number>;
  /**
   * Renders the last part of job `job`, as `renderPrintPart` does, then plans every page kept for it on `model` in one
   * call of the printer module, and drops them.
   */
  planPrintPart(
    job: number,
    start: number,
    part: PrintSource,
    fill: RecordFill,
    model: string,
    options: JobOptions,
    call?: EngineCall,
  ): Promise<ProtocolPlan>;
  /** Drops the pages kept for `job`, if any: the page gave the job up. */
  dropPrint(job: number): Promise<void>;
}

/** Throws `engine.cancelled` once `call`'s signal has fired: the module's functions run to their end once called. */
const started = (call: EngineCall | undefined) => {
  if (call?.signal?.aborted) throw cancelledError();
};

/**
 * The worker half of a print, as `PrintPlanner` says: each part's pages drawn by the Studio module (`printPages`) and
 * kept here until the last part plans them all in one call of the printer module's `plan`, on `model`, with `options`
 * (`jobRequest`). `printers` gives the printer module, once it is there (in the engine worker, once it is warm). A
 * later part must start where the job's kept pages end, or it fails with `engine.unknown` and drops them. The pages
 * are dropped once planned, whether the plan succeeds or not, and when the page gives the job up (`dropPrint`); a part
 * whose render fails keeps the pages before it, so that the page may send it again (a `resource.missing` retry).
 */
export function createPrintPlanner(
  studio: Pick<StudioSdkWasm, 'renderMonoPageV6'>,
  printers: () => PrinterEngineModule | PromiseLike<PrinterEngineModule>,
): PrintPlanner {
  const kept = new Map<number, SdkMonoPage[]>();
  const render = (job: number, start: number, part: PrintSource, fill: RecordFill) => {
    const before = start === 0 ? [] : kept.get(job);
    if (before?.length !== start) {
      kept.delete(job);
      throw unknownError();
    }
    return [...before, ...printPages(studio, part, fill)];
  };
  return {
    async renderPrintPart(job, start, part, fill, call) {
      started(call);
      const pages = render(job, start, part, fill);
      kept.set(job, pages);
      return pages.length;
    },
    async planPrintPart(job, start, part, fill, model, options, call) {
      started(call);
      const pages = render(job, start, part, fill);
      kept.delete(job);
      try {
        return protocolPlan((await printers()).plan(model, pages, jobRequest(options)));
      } catch (error) {
        throw engineCallError(error);
      }
    },
    async dropPrint(job) {
      kept.delete(job);
    },
  };
}

/**
 * `Engine.planPrint` over `planner` (stories E2-45a and E3-05): the source goes in parts of `PRINT_PART_DOCUMENTS`
 * (`printParts`), each one call, so that between two of them the print stops once `call.signal` has fired and a call
 * made meanwhile, a preview's, runs before the next part; the last part also plans, in one call of the printer module
 * that runs to its end once started, and a cancelled call's plan is dropped. A job that fails or is cancelled at any
 * part drops the pages kept for it (`dropPrint`). A template's records are filled with the language and date of the
 * host that calls it (`templateOptions`, decision 18 of the E3 stories), one of each for the whole job, as every output
 * fills them. It rejects only with an `EngineError` (`engine.cancelled` for a cancelled job, `engine.unknown` for a
 * source that is no `PrintSource`), or a trap in one host.
 */
export function createPlanPrint(planner: PrintPlanner): Engine['planPrint'] {
  let jobs = 0;
  return async (source, model, options, call) => {
    started(call);
    const job = ++jobs;
    const fill = templateOptions();
    let start = 0;
    try {
      // A source that is no `PrintSource` fails here, as `engine.unknown`.
      const parts = printParts(source, PRINT_PART_DOCUMENTS);
      const last = parts.pop()!;
      for (const part of parts) {
        started(call);
        start = await planner.renderPrintPart(job, start, part, fill, call);
      }
      started(call);
      return await planner.planPrintPart(job, start, last, fill, model, options, call);
    } catch (error) {
      // Whichever part failed or was cancelled, the last one included: the pages kept for the job go.
      planner.dropPrint(job).catch(() => undefined);
      throw engineCallError(error);
    }
  };
}

/** Where `createModuleMethods` finds the modules besides the Studio module. */
export interface ModuleSources {
  /**
   * The PDF module, loaded on the first import (story E2-38), through its importer, which runs each call in a worker
   * and an instance of its own (story E3-51). Without it, or where it fails with anything but an `EngineError`, an
   * import rejects with `engine.unknown`.
   */
  loadPdf?: () => Promise<PdfEngineModule>;
  /**
   * The printer module a print plans with (in the engine worker, once it is warm). Without it, a print's last part
   * rejects with `engine.unknown`.
   */
  printers?: () => PrinterEngineModule | PromiseLike<PrinterEngineModule>;
}

/**
 * The engine's methods over `module`, for the engine worker and for an engine in one host (`createLocalEngine`). A call
 * that fills records (`renderPage`, `materialize`, `materializeZoneBatch`, `export`, `projectForPrint` and a print's
 * parts) without `locale` gets the host's language, and without `currentDate` today's date in the host's time zone
 * (`templateOptions`), as the editor fills them; the module's own defaults, `en` and `1970-01-01`, are never reached
 * through these methods. The editor's `Engine` names both on the page (story E3-21b), so these are the defaults of a
 * caller that does not. `resolveRecord` keeps the module's defaults, as the inline host does.
 *
 * The imports run in the PDF module, through its importer, which is given the call's signal, so a cancelled import
 * terminates its worker. Each PDF is cut to one byte over 16 MiB (`boundDocument`), the input limit of both imports, so
 * the importer refuses a larger one with `request.too_large` without copying the rest. A PDF that exhausts the module's
 * memory rejects with `pdf.too_large`, `details.limit` `memory`, and one past its time limit with `time`.
 */
export function createModuleMethods(module: StudioEngineModule, sources: ModuleSources = {}): ModuleMethods {
  const { loadPdf } = sources;
  const pdf = async (): Promise<PdfEngineModule> => {
    if (!loadPdf) throw unknownError();
    try {
      return await loadPdf();
    } catch (error) {
      throw engineCallError(error);
    }
  };
  const planner = createPrintPlanner(module, async () => {
    if (!sources.printers) throw unknownError();
    return sources.printers();
  });
  return {
    async putResource(sha256, mediaType, bytes, call) {
      started(call);
      engineCall(() => module.putResource(sha256, mediaType, bytes));
    },
    async retainResources(keep, call) {
      started(call);
      engineCall(() => module.retainResources(JSON.stringify(keep)));
    },
    async validate(json, options, call) {
      started(call);
      return v6Validate(module, json, options);
    },
    async renderPage(document, page, options, call) {
      started(call);
      return engineCall((): RgbaImage =>
        module.renderPage(documentBytes(document), page, JSON.stringify(dated(options))),
      );
    },
    async measure(document, options, call) {
      started(call);
      return engineCall(
        () => JSON.parse(module.measure(documentBytes(document), JSON.stringify(options))) as MeasureResult,
      );
    },
    async materialize(document, request, call) {
      started(call);
      return engineCall(
        () =>
          JSON.parse(
            module.materialize(documentBytes(document), JSON.stringify(dated(request))),
          ) as MaterializedRecord[],
      );
    },
    async planZoneBatch(document, request, call) {
      started(call);
      return engineCall(
        () => JSON.parse(module.planZoneBatchV6(documentBytes(document), JSON.stringify(request))) as ZoneBatchPlan,
      );
    },
    async materializeZoneBatch(document, request, call) {
      started(call);
      return engineCall(
        () =>
          JSON.parse(
            module.materializeZoneBatchV6(documentBytes(document), JSON.stringify(dated(request))),
          ) as StudioDocument[],
      );
    },
    async evaluate(source, context, call) {
      started(call);
      return v6Evaluate(module, source, context);
    },
    async fields(document, call) {
      started(call);
      return v6Fields(module, document);
    },
    async resolveRecord(document, record, options, call) {
      started(call);
      return v6ResolveRecord(module, document, record, options);
    },
    async export(document, request, call) {
      started(call);
      return engineCall(() =>
        exportedFile(module.exportDocument(documentBytes(document), JSON.stringify(dated(request)))),
      );
    },
    async planSheet(request, call) {
      started(call);
      return engineCall(() => JSON.parse(module.planSheetV6(JSON.stringify(request))) as SheetPlan);
    },
    async importPdf(bytes, options, call) {
      started(call);
      const functions = await pdf();
      return pdfCall(call, (callOptions) =>
        functions.importPdf(boundDocument(bytes, false), JSON.stringify(options), callOptions),
      );
    },
    async importLaPoste(bytes, options, call) {
      started(call);
      const functions = await pdf();
      return pdfCall(call, (callOptions) =>
        functions.importLaPoste(boundDocument(bytes, false), JSON.stringify(options), callOptions),
      );
    },
    async projectForPrint(document, profile, request, call) {
      started(call);
      return engineCall(
        () =>
          JSON.parse(
            module.projectForPrint(documentBytes(document), profile, JSON.stringify(dated(request))),
          ) as ProjectedDocument[],
      );
    },
    ...planner,
  };
}
