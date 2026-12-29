// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The v6 methods of the `Engine` over the Studio module's v6 functions (story E3-04): `renderPage`, `measure`,
 * `materialize`, `planZoneBatch` and `materializeZoneBatch`, which the engine worker serves on the bridge of the v5
 * method table (`StudioValidator`, as `renderPage`, `measureV6`, `materialize`, `planZoneBatchV6` and
 * `materializeZoneBatchV6`), and `fields` and `resolveRecord`, which the inline host runs synchronously and the worker
 * also answers, for a page without an inline host. Story E3-05 adds `export`, `planSheet` and the pages of `planPrint`
 * over the Studio module (as `exportDocument`, `planSheetV6` and `v6PrintPages`, which the print's planner in
 * `printer-sdk-adapter.ts` plans, with the parts it sends, `printParts`, and the options it plans with, `jobRequest`),
 * `importPdf` and `importLaPoste` over the PDF module, and story E3-06's `projectForPrint`. Story E3-22 adds `evaluate`,
 * which the inline host runs and the worker also answers, as it answers `fields` and `resolveRecord`.
 *
 * Each function of the module takes the document as the UTF-8 bytes of its JSON, which the call cuts to one byte over
 * the 16 MiB of a document (`boundDocument`), so the module refuses a longer one with `request.too_large` without the
 * rest entering its memory, and its other arguments as JSON. Through the worker the document crosses as an object, as
 * the v5 documents do, so that the page shares each resource's `dataBase64` with the worker's store once and the call
 * carries it empty (`resource-store.ts`); a resource the store refused, `resource.store_full` among them, is written
 * back into the call's document, and so reaches the module in its `dataBase64`, as a flat file holds it. `fields` and
 * `resolveRecord` read no resource, so they send each resource without its data, which the canvas would otherwise copy
 * into the module on every keystroke.
 *
 * The methods reject (the synchronous ones throw) only with an `EngineError`: the module's own wire error, or
 * `engine.unknown` for anything else it throws; a trap is rethrown as it is, as `validateV6` and the inline host rethrow
 * it, for the worker to count. A cancelled call rejects with `engine.cancelled` before it runs, and an import also while
 * it runs (story E3-51).
 */
import type { EvaluationContext } from '../core/template/context.js';
import type { OutputProfile, StudioDocument } from '../model/generated.js';
import { boundDocument } from './document-methods.js';
import {
  isEngineError,
  type DataRecord,
  type DocumentFields,
  type EngineCall,
  type EngineError,
  type JobOptions,
  type MaterializedRecord,
  type MeasureResult,
  type PrintSource,
  type ProjectedDocument,
  type ResolveOptions,
  type RgbaImage,
} from './engine.js';
import { cancelledError, isTrap, unknownError } from './host.js';
import type { ZoneBatchPlan } from './materialization.js';
import type { PdfCallOptions, PdfSdkWasm, SdkMonoPage, StudioSdkWasm, StudioValidator } from './printer-sdk-adapter.js';
import type { SheetPlan } from './sdk-types.js';

/** The functions of the Studio module that the v6 methods call. */
export type StudioV6Module = Pick<
  StudioSdkWasm,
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
  | 'projectForPrint'
>;
/** The functions of the PDF module that the v6 imports call (story E3-05). */
export type PdfV6Module = Pick<PdfSdkWasm, 'importPdf' | 'importLaPoste'>;

/** The v6 methods on the bridge of the v5 method table, which `createV6Methods` makes. */
export type V6Methods = Omit<StudioValidator, 'validateV6' | 'retainResources'>;

const encoder = new TextEncoder();

/**
 * The UTF-8 bytes of `document`'s JSON as a v6 function of the module takes them, cut to one byte over 16 MiB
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

/**
 * Today's date in the host's time zone, `YYYY-MM-DD`, which the worker passes as `currentDate` where a call that fills
 * records gives none, as today's v5 batches do; the module itself would take `1970-01-01`.
 */
export function hostToday(now = new Date()): string {
  const pad = (value: number, length: number) => value.toString().padStart(length, '0');
  return `${pad(now.getFullYear(), 4)}-${pad(now.getMonth() + 1, 2)}-${pad(now.getDate(), 2)}`;
}

/** What `run` returns, or the `EngineError` it threw, a trap as it is, and `engine.unknown` for anything else. */
function engineCall<T>(run: () => T): T {
  try {
    return run();
  } catch (error) {
    throw engineCallError(error);
  }
}

/** The error a v6 method throws for what a module function threw: an `EngineError` or a trap as it is. */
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
 * The JSON context the Studio module's `evaluate` takes: the record, the locale and `currentDate`, which is `now`'s
 * UTC date where `currentDate` is absent, as the TypeScript evaluator reads them; the module takes no `now`. Absent
 * values stay absent, and the module then uses `en` and `1970-01-01`, as the TypeScript evaluator does. An invalid
 * `now` is left out: the TypeScript evaluator reads `now` only for `{{@date}}`, so a template without it gives the
 * same result.
 */
export function evaluationContextJson(context: EvaluationContext): string {
  const { now } = context;
  const today = now && Number.isFinite(now.getTime()) ? now.toISOString().slice(0, 10) : undefined;
  const currentDate = context.currentDate ?? today;
  return JSON.stringify({ record: context.record, locale: context.locale, currentDate });
}

/**
 * `Engine.evaluate`, synchronously, on the module (the inline host's, or the worker's, story E3-22): the module's text,
 * or its `template.*` error; `now` is sent as `currentDate` (`evaluationContextJson`).
 */
export function v6Evaluate(
  module: Pick<StudioV6Module, 'evaluate'>,
  source: string,
  context: EvaluationContext,
): string {
  return engineCall(() => module.evaluate(source, evaluationContextJson(context)));
}

/** `Engine.fields`, synchronously, on the module (the inline host's, or the worker's). */
export function v6Fields(module: Pick<StudioV6Module, 'fields'>, document: StudioDocument): DocumentFields {
  return engineCall(() => JSON.parse(module.fields(documentBytes(document, false))) as DocumentFields);
}

/**
 * `Engine.resolveRecord`, synchronously, on the module. The options cross as they are: without `currentDate` the module
 * takes `1970-01-01` in either host, as `evaluate` does, so a caller passes today's date.
 */
export function v6ResolveRecord(
  module: Pick<StudioV6Module, 'resolveRecord'>,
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
 * The locale a call that fills records takes when it names none: the browser's language, as the v5 adapter's
 * `materializeOptions` and the batch's records take it, else `en`.
 */
export function hostLocale(): string {
  return globalThis.navigator?.language || 'en';
}

/**
 * `request` with the host's language (`hostLocale`) and today's date in its time zone (`hostToday`) where it names
 * none, as the v5 adapter fills a record's: what the worker sends a function that fills records.
 */
export function dated<T extends { locale?: string; currentDate?: string }>(request: T): T {
  return { ...request, locale: request.locale ?? hostLocale(), currentDate: request.currentDate ?? hostToday() };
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
 * The pages of one part of a v6 print (story E3-05), as the printer module plans them: for each document, or for
 * each record of a template in the selection's order, each page of its print profile (`printProfile`; every page when
 * the profile lists none) drawn by the Studio module's `renderMonoPageV6` at the profile's dpi, as `renderPage` draws
 * it. A record fills the template as `materialize` fills it, with the host's language and today's date (`dated`).
 * Each document's bytes are written once for the part. A document without a print profile is `request.invalid_json`
 * with the field `/outputs`; the module's errors and a trap are thrown as they are, anything else as `engine.unknown`.
 */
export function v6PrintPages(module: Pick<StudioSdkWasm, 'renderMonoPageV6'>, part: PrintSource): SdkMonoPage[] {
  return engineCall(() => {
    const pages: SdkMonoPage[] = [];
    // One language and one date for the whole part.
    const day = dated({});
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
 * The parts a v6 print sends (story E3-05): at most `size` documents, or records of the template, in each, in order
 * (`PRINT_PART_DOCUMENTS` of `printer-sdk-adapter.ts`); a source of none is one part of none, which the printer module
 * refuses as it refuses an empty job.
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
 * The options JSON of the printer module's `plan` for a v6 print (story E3-05): `JobOptions` as `printRequest`
 * (`printer-sdk-adapter.ts`) writes a v5 print's, `batch: true` for a batch, and the continuous job where the options
 * name any of its four fields, its extra feeds 0 and its copies unchained where they are absent (a continuous job
 * without `cutMode` is the printer module's to refuse). `raster` is not sent: the pages are mono already, drawn with
 * the profile's raster settings.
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

/**
 * The v6 methods over `module`, for the engine worker (and a host that holds the module itself, `createPrinterSdk`).
 * A call that fills records (`renderPage`, `materialize`, `materializeZoneBatchV6`, `exportDocument` and
 * `projectForPrint`) without `locale` gets the host's language (`hostLocale`), and without `currentDate` today's date
 * in the host's time zone (`hostToday`), as the v5 adapter fills them; the module's own defaults, `en` and
 * `1970-01-01`, are never reached through the worker. `resolveRecord` keeps those defaults, as the TypeScript
 * `resolveRecord` does.
 *
 * The imports run in the PDF module, which `loadPdf` gives, loaded on the first import (story E2-38), through its
 * importer, which runs each call in a worker and an instance of its own (story E3-51) and is given the call's signal, so
 * a cancelled import terminates its worker. Each PDF is cut to one byte over 16 MiB (`boundDocument`), the input limit
 * of both imports, so the importer refuses a larger one with `request.too_large` without copying the rest. A PDF that
 * exhausts the module's memory rejects with `pdf.too_large`, `details.limit` `memory`, and one past its time limit with
 * `time`. Without `loadPdf`, or where it fails with anything but an `EngineError`, an import rejects with
 * `engine.unknown`.
 */
export function createV6Methods(module: StudioV6Module, loadPdf?: () => Promise<PdfV6Module>): V6Methods {
  const started = (call: EngineCall | undefined) => {
    if (call?.signal?.aborted) throw cancelledError();
  };
  const pdf = async (): Promise<PdfV6Module> => {
    if (!loadPdf) throw unknownError();
    try {
      return await loadPdf();
    } catch (error) {
      if (isTrap(error) || isEngineError(error)) throw error;
      throw unknownError();
    }
  };
  return {
    async renderPage(document, page, options, call) {
      started(call);
      return engineCall((): RgbaImage =>
        module.renderPage(documentBytes(document), page, JSON.stringify(dated(options))),
      );
    },
    async measureV6(document, options, call) {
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
    async planZoneBatchV6(document, request, call) {
      started(call);
      return engineCall(
        () => JSON.parse(module.planZoneBatchV6(documentBytes(document), JSON.stringify(request))) as ZoneBatchPlan,
      );
    },
    async materializeZoneBatchV6(document, request, call) {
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
    async exportDocument(document, request, call) {
      started(call);
      return engineCall(() => module.exportDocument(documentBytes(document), JSON.stringify(dated(request))));
    },
    async planSheetV6(request, call) {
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
  };
}
