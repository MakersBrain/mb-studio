// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The v5 document methods of `BrowserSdk` as a method table of the worker envelope (`engine.ts`, story E2-25): the
 * second instance of the envelope beside the v6 `Engine`. `worker-sdk.ts` (E2-28) serves these methods in the engine
 * worker over the dispatcher of `host.ts` and calls them through its client; the printer methods (`executePlan`,
 * `statusPlan`, `parseStatus`, `mediaPresets`, `printerDefinitions`) and `buildInfo` stay on the page. A print renders
 * and plans its pages here, where both modules are (story E2-45a, `PrintPlanner`): the page sends the job's documents
 * in parts (`renderPrintPart`), the last with the plan (`planPrintPart`), so `plan`, `planBatch` and
 * `planPrint` are not in the table: they are the page's, and call these. Their arguments cross as the adapter's
 * parameters are, except the `SdkCall` that the preview's, the batches' and the print's methods take last
 * (`CALL_PARAMETERS`, stories E2-30 and E2-45a), which stays on the page as the engine's `EngineCall` does, and a
 * `validateV6` document over 16 MiB, which crosses cut (`boundDocument`).
 *
 * Today's callers keep the buffers they pass (`output/laposte/workflow.ts` passes one PDF to `inspectLaPoste` and then
 * to every `laPosteSlotDocument`), so a client of this table copies its arguments instead of transferring them
 * (`createHostClient(endpoint, { transferArguments: false })`).
 *
 * Errors: the v5 adapter throws `Error` instances, not `EngineError`s. They are the Studio module's own errors as
 * `StudioSdkError`s (`studio-errors.ts`, story E2-36: an `EngineError`'s code, fixed message and details),
 * `DocumentMaterializationError` (`materialization.ts`, with a `code` and `details`), `ContinuousMediaError`
 * (`core/continuous.ts`, from `assertDocumentReadyForOutput`), and fixed English errors such as "PDF contains no page."
 * and "Selected La Poste slot is no longer available." (`printer-sdk-adapter.ts`). Through `serveHost` every one of
 * them would become `engine.unknown`, so the worker of E2-28 (`worker-sdk.ts`) sends a `StudioSdkError` as its
 * `EngineError` and maps each other error to an `EngineError` that names its kind and carries its message; its page
 * proxy throws the same kind again with that message. `validateV6` (story E2-40) is typed as `Engine.validate`,
 * `retainResources` (story E2-47) as `Engine.retainResources`, and the v6 methods of story E3-04 as the `Engine`'s
 * (`v6-methods.ts`); each rejects with the `EngineError` itself, on the page as in the worker.
 *
 * The v6 methods of story E3-04 take the document as an object, as the v5 methods do, so that its resources cross to
 * the worker's store once (`resource-store.ts`); the worker sends the module the bytes of its JSON, cut by
 * `boundDocument` where they are longer than 16 MiB, before they enter the module's memory. Those of story E3-05 do
 * the same, and the PDF of an import crosses cut there too, at the 16 MiB the PDF module reads. A v6 print goes in
 * parts as a v5 one does (`V6PrintPlanner`: `renderPrintPartV6`, `planPrintPartV6`, `dropPrintV6`), so `planPrintV6`
 * is the page's too.
 */
import type { PrintPlanner, StudioMethods, V6PrintPlanner } from './printer-sdk-adapter.js';
import type { SdkCall } from './sdk-types.js';

/** What the engine worker serves: the Studio module's methods and the prints, which also hold the printer module. */
type WorkerMethods = StudioMethods & PrintPlanner & V6PrintPlanner;

/**
 * The methods that take a document, a file or pages and run in the worker: the `BrowserSdk` methods of the Studio
 * module in the order the type lists them, then the print's (story E2-45a), then the v6 `Engine.validate`
 * (`validateV6`, story E2-40), `Engine.retainResources` (story E2-47), the v6 methods of story E3-04 (`renderPage`,
 * `measureV6`, `materialize`, `planZoneBatchV6`, `materializeZoneBatchV6`, and `fields` and `resolveRecord` for a page
 * without an inline host, with story E3-22's `evaluate`), and those of story E3-05 (`exportDocument`, `planSheetV6`, `importPdf`, `importLaPoste`,
 * story E3-06's `projectForPrint`, and the parts of a v6 print), which E3 moves to the `Engine`.
 */
export const DOCUMENT_METHODS = [
  'validateCanonical',
  'validate',
  'render',
  'exportPng',
  'exportPdf',
  'importFirstPdfPage',
  'inspectLaPoste',
  'laPosteSlotDocument',
  'measure',
  'materializeRecord',
  'planZoneBatch',
  'materializeZoneBatch',
  'planSheet',
  'exportSheetPdf',
  'planPages',
  'renderPrintPart',
  'planPrintPart',
  'dropPrint',
  'validateV6',
  'retainResources',
  'renderPage',
  'measureV6',
  'materialize',
  'planZoneBatchV6',
  'materializeZoneBatchV6',
  'evaluate',
  'fields',
  'resolveRecord',
  'exportDocument',
  'planSheetV6',
  'importPdf',
  'importLaPoste',
  'projectForPrint',
  'renderPrintPartV6',
  'planPrintPartV6',
  'dropPrintV6',
] as const satisfies readonly (keyof WorkerMethods)[];
export type DocumentMethod = (typeof DOCUMENT_METHODS)[number];

/**
 * The methods that take a last, optional `SdkCall` (story E2-30), and its index among their parameters. The call
 * stays on the page: its `signal` becomes the host's `cancel` message, and it is not part of the arguments.
 */
export const CALL_PARAMETERS = {
  render: 2,
  exportPdf: 1,
  measure: 1,
  materializeRecord: 3,
  materializeZoneBatch: 3,
  renderPrintPart: 3,
  planPrintPart: 5,
  validateV6: 2,
  retainResources: 1,
  renderPage: 3,
  measureV6: 2,
  materialize: 2,
  planZoneBatchV6: 2,
  materializeZoneBatchV6: 2,
  evaluate: 2,
  fields: 1,
  resolveRecord: 3,
  exportDocument: 2,
  planSheetV6: 1,
  importPdf: 2,
  importLaPoste: 2,
  projectForPrint: 3,
  renderPrintPartV6: 3,
  planPrintPartV6: 5,
} as const satisfies Partial<Record<DocumentMethod, number>>;

/** The most bytes a v6 document may have: `MAX_DOCUMENT_BYTES` of `mb_studio_render::model` (16 MiB). */
export const MAX_DOCUMENT_BYTES = 16 * 1024 * 1024;

/**
 * The bytes of a document `validateV6` is given, cut to one byte over `MAX_DOCUMENT_BYTES` where they are longer: the
 * module refuses them with the same `document.too_large` result, and the rest is never copied into the worker or the
 * module's memory, which never shrinks (story E2-40). The v6 methods of story E3-04 cut the bytes of their document's
 * JSON the same way, in the worker, and the module refuses them with `request.too_large`; so do the v6 imports of story
 * E3-05 a PDF, on the page and again in the adapter, since the PDF module reads at most 16 MiB of it too. `copy` gives
 * a copy of the first bytes, as the page posts to the worker, since the structured clone of a view copies its whole
 * buffer; without it, a view of them, as the adapter passes to the module, whose binding copies the view's bytes
 * alone.
 */
export function boundDocument(json: Uint8Array, copy: boolean): Uint8Array {
  if (json.byteLength <= MAX_DOCUMENT_BYTES) return json;
  return copy ? json.slice(0, MAX_DOCUMENT_BYTES + 1) : json.subarray(0, MAX_DOCUMENT_BYTES + 1);
}

/** A method's parameters without its last `SdkCall`, where it takes one. */
type WithoutCall<P extends readonly unknown[]> = P extends [...infer Args, (SdkCall | undefined)?] ? Args : P;
/** The parameters of document method `M` on the page, its `SdkCall` included. */
export type DocumentParameters<M extends DocumentMethod> = Parameters<NonNullable<WorkerMethods[M]>>;

/** The table: each method's parameters, less the `SdkCall`, as its arguments, and its awaited result. */
export type DocumentMethods = {
  [M in DocumentMethod]: {
    args: M extends keyof typeof CALL_PARAMETERS ? WithoutCall<DocumentParameters<M>> : DocumentParameters<M>;
    result: Awaited<ReturnType<NonNullable<WorkerMethods[M]>>>;
  };
};
