// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The engine worker's method table (story E3-21b): the worker methods of the v6 `Engine` (`engine.ts`) as a method
 * table of the worker envelope (story E2-25), under the `Engine`'s names, which `worker-sdk.ts` serves in the engine
 * worker over the dispatcher of `host.ts` and calls through its client. It replaced the v5 method table of story E2-28
 * (`document-methods.ts`), on which the v6 methods were a provisional bridge.
 *
 * - The `Engine`'s worker methods: `putResource`, `retainResources`, `validate`, `measure`, `renderPage`, `export`,
 *   `materialize`, `planZoneBatch`, `materializeZoneBatch`, `planSheet`, `importPdf`, `importLaPoste` and story
 *   E3-06's `projectForPrint`.
 * - The inline methods the worker also answers (`WorkerInlineMethod`): `evaluate`, `fields` and `resolveRecord`, for a
 *   page without an inline host.
 * - `Engine.planPrint` goes in parts (stories E2-45a and E3-05, `PrintPlanner` of `module-engine.ts`): the page sends
 *   each part of a job in a call of its own (`renderPrintPart`), the last with the plan (`planPrintPart`), and
 *   `dropPrint` where the job fails or is cancelled, so that a call made meanwhile, a preview's, runs between two
 *   parts. `planPrint` is the page's, and calls these.
 * - `validateCanonical`, the v5 file path's check (`PrinterSdk.validateCanonical`, the Studio module's
 *   `validateDocument`), which is no `Engine` method and stays here until E3-23 opens v6 files.
 * - The `.mbs` package methods of story E3-23 (`package-host.ts`), which are no `Engine` methods either: the worker
 *   alone reads and writes packages. Each crosses as it is: its document as the bytes of its JSON, never as an object,
 *   so that no resource goes to the worker's store for it.
 *
 * Each method's arguments cross as the `Engine` types them, except its last `EngineCall` (`CALL_PARAMETERS`), which
 * stays on the page: its signal becomes the host's `cancel` message. A document crosses as an object, so that its
 * resources cross to the worker's store once (`resource-store.ts`); the worker sends the module the bytes of its JSON,
 * cut by `boundDocument` where they are longer than 16 MiB, before they enter the module's memory. The bytes of
 * `validate`, and the PDF of an import, cross cut the same way.
 *
 * Callers keep the buffers they pass (the La Poste workflow passes one PDF to every import of its slots), so a client
 * of this table copies its arguments instead of transferring them (`createHostClient(endpoint, { transferArguments:
 * false })`). Every method rejects with an `EngineError` only, on the page as in the worker.
 */
import type { ModuleMethods } from './module-engine.js';
import type { PackageMethods } from './package-host.js';
import type { PagePlanner } from './printer-sdk-adapter.js';

/** The v5 file path's check, which the worker answers beside the `Engine`'s methods until E3-23. */
export interface CanonicalValidator {
  /** Validates an unmodified canonical v5 value, so that no field the schema does not know is lost by an adapter. */
  validateCanonical(value: unknown): Promise<{ valid: boolean; errors: string[] }>;
}

/**
 * What the engine worker serves: with the `Engine`'s methods, the v5 file path's check and the printer module's plan of
 * pages, by which the page refuses a batch the printer module refuses whatever its pages show before any is rendered.
 */
export type WorkerMethods = ModuleMethods & CanonicalValidator & PagePlanner & PackageMethods;

/**
 * The methods of the engine worker: the `Engine`'s worker methods but `planPrint`, in the order `engine.ts` lists them,
 * the inline methods the worker also answers, the parts of a print, the printer module's plan of pages, the v5 file
 * path's check and the package methods.
 */
export const WORKER_TABLE = [
  'putResource',
  'retainResources',
  'validate',
  'measure',
  'renderPage',
  'export',
  'materialize',
  'planZoneBatch',
  'materializeZoneBatch',
  'planSheet',
  'importPdf',
  'importLaPoste',
  'projectForPrint',
  'evaluate',
  'fields',
  'resolveRecord',
  'renderPrintPart',
  'planPrintPart',
  'dropPrint',
  'planPages',
  'validateCanonical',
  'openPackage',
  'readPackageResource',
  'checkPackageResources',
  'writePackage',
  'closePackage',
] as const satisfies readonly (keyof WorkerMethods)[];
export type TableMethod = (typeof WORKER_TABLE)[number];

/**
 * The methods that take a last, optional `EngineCall`, and its index among their parameters. The call stays on the
 * page: its `signal` becomes the host's `cancel` message, and it is not part of the arguments.
 */
export const CALL_PARAMETERS = {
  putResource: 3,
  retainResources: 1,
  validate: 2,
  measure: 2,
  renderPage: 3,
  export: 2,
  materialize: 2,
  planZoneBatch: 2,
  materializeZoneBatch: 2,
  planSheet: 1,
  importPdf: 2,
  importLaPoste: 2,
  projectForPrint: 3,
  evaluate: 2,
  fields: 1,
  resolveRecord: 3,
  renderPrintPart: 4,
  planPrintPart: 6,
} as const satisfies Partial<Record<TableMethod, number>>;

/** The most bytes a v6 document may have: `MAX_DOCUMENT_BYTES` of `mb_studio_render::model` (16 MiB). */
export const MAX_DOCUMENT_BYTES = 16 * 1024 * 1024;

/**
 * The bytes of a document `validate` is given, cut to one byte over `MAX_DOCUMENT_BYTES` where they are longer: the
 * module refuses them with the same `document.too_large` result, and the rest is never copied into the worker or the
 * module's memory, which never shrinks (story E2-40). The other methods cut the bytes of their document's JSON the same
 * way, in the worker, and the module refuses them with `request.too_large`; so do the imports a PDF, on the page and
 * again in the worker, since the PDF module reads at most 16 MiB of it too. `copy` gives a copy of the first bytes, as
 * the page posts to the worker, since the structured clone of a view copies its whole buffer; without it, a view of
 * them, as the worker passes to the module, whose binding copies the view's bytes alone.
 */
export function boundDocument(json: Uint8Array, copy: boolean): Uint8Array {
  if (json.byteLength <= MAX_DOCUMENT_BYTES) return json;
  return copy ? json.slice(0, MAX_DOCUMENT_BYTES + 1) : json.subarray(0, MAX_DOCUMENT_BYTES + 1);
}

/** A method's parameters without its last `EngineCall`, where it takes one. */
type WithoutCall<P extends readonly unknown[]> = P extends [...infer Args, unknown?] ? Args : P;
/** The parameters of method `M` on the page, its `EngineCall` included. */
export type TableParameters<M extends TableMethod> = Parameters<WorkerMethods[M]>;

/**
 * The table: each method's parameters, less the `EngineCall`, as its arguments, and its awaited result. For the
 * `Engine`'s methods it is the contract's own instance of the envelope (`EngineMethods` of `engine.ts`).
 */
export type TableMethods = {
  [M in TableMethod]: {
    args: M extends keyof typeof CALL_PARAMETERS ? WithoutCall<TableParameters<M>> : TableParameters<M>;
    result: Awaited<ReturnType<WorkerMethods[M]>>;
  };
};
