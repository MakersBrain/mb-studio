// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The v6 methods of the `Engine` over the Studio module's v6 functions (story E3-04): `renderPage`, `measure`,
 * `materialize`, `planZoneBatch` and `materializeZoneBatch`, which the engine worker serves on the bridge of the v5
 * method table (`StudioValidator`, as `renderPage`, `measureV6`, `materialize`, `planZoneBatchV6` and
 * `materializeZoneBatchV6`), and `fields` and `resolveRecord`, which the inline host runs synchronously and the worker
 * also answers, for a page without an inline host.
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
 * it, for the worker to count. A cancelled call rejects with `engine.cancelled` before it runs.
 */
import type { StudioDocument } from '../model/generated.js';
import { boundDocument } from './document-methods.js';
import {
  isEngineError,
  type DataRecord,
  type DocumentFields,
  type EngineCall,
  type MaterializedRecord,
  type MeasureResult,
  type ResolveOptions,
  type RgbaImage,
} from './engine.js';
import { cancelledError, isTrap, unknownError } from './host.js';
import type { ZoneBatchPlan } from './materialization.js';
import type { StudioSdkWasm, StudioValidator } from './printer-sdk-adapter.js';

/** The functions of the Studio module that the v6 methods call. */
export type StudioV6Module = Pick<
  StudioSdkWasm,
  'renderPage' | 'measure' | 'materialize' | 'planZoneBatchV6' | 'materializeZoneBatchV6' | 'fields' | 'resolveRecord'
>;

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
    if (isTrap(error) || isEngineError(error)) throw error;
    throw unknownError();
  }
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
 * The v6 methods over `module`, for the engine worker (and a host that holds the module itself, `createPrinterSdk`).
 * A call that fills records (`renderPage`, `materialize`, `materializeZoneBatchV6`) without `locale` gets the host's
 * language (`hostLocale`), and without `currentDate` today's date in the host's time zone (`hostToday`), as the v5
 * adapter fills them; the module's own defaults, `en` and `1970-01-01`, are never reached through the worker.
 * `resolveRecord` keeps those defaults, as the TypeScript `resolveRecord` does.
 */
export function createV6Methods(module: StudioV6Module): V6Methods {
  const started = (call: EngineCall | undefined) => {
    if (call?.signal?.aborted) throw cancelledError();
  };
  const dated = <T extends { locale?: string; currentDate?: string }>(request: T): T => ({
    ...request,
    locale: request.locale ?? hostLocale(),
    currentDate: request.currentDate ?? hostToday(),
  });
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
    async fields(document, call) {
      started(call);
      return v6Fields(module, document);
    },
    async resolveRecord(document, record, options, call) {
      started(call);
      return v6ResolveRecord(module, document, record, options);
    },
  };
}
