// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The worker side of a `runsIn: 'worker'` format adapter (story E5-07): `installFormatWorker(adapter)` serves the
 * adapter's methods to its page-side stub (`workerAdapter`, `worker-adapter.ts`) over the worker envelope of
 * `engine/engine.ts`, with the dispatcher of `engine/host.ts`. Each format worker is an entry point of its own in
 * `formats/workers/` (`@makersbrain/studio-editor/formats/workers/<name>`), which the host starts and which installs
 * its adapter, such as `installFormatWorker(pptxAdapter)` (E5-27). Only those entries import a format worker's
 * dependencies (`eslint.config.js`).
 *
 * The dispatcher runs one call at a time, drops a call cancelled before it starts, and fires the running call's
 * `signal` on a cancel: whatever the adapter then returns, the answer is `engine.cancelled`. It answers the adapter's
 * `EngineError` as it is and anything else the adapter throws as `engine.unknown`, and transfers the buffer of every
 * `Uint8Array` in a result, so an adapter returns only bytes it gives up. It posts `ready` first, naming the adapter
 * (`name` of its build fields), so that the stub never takes the answers of another adapter's worker.
 */
import type { BuildInfo, EngineProgress } from '../engine/engine.js';
import { serveHost, type HostCallContext, type HostHandlers } from '../engine/host.js';
import type { Sha256, StudioDocument } from '../model/generated.js';
import type {
  AdapterExportOptions,
  ExportResult,
  FontImportResult,
  ImportResult,
  OpenResult,
  ReadOptions,
  WorkerFormatContext,
} from './format-adapter.js';
import type { FormatWorkerMethods } from './worker-adapter.js';

/**
 * A format adapter as its worker runs it: its id, which its stub's `info` repeats, and the methods the stub forwards,
 * each called with a `WorkerFormatContext`, without the engine. Such an adapter is also a `FormatAdapter` with
 * `runsIn: 'worker'` once its other members are added, so a unit test may give it to a registry as it is.
 */
export interface WorkerFormatAdapter {
  readonly id: string;
  readonly open?: (file: File, options: ReadOptions, context: WorkerFormatContext) => Promise<OpenResult>;
  readonly import?: (
    file: File,
    options: ReadOptions,
    context: WorkerFormatContext,
  ) => Promise<ImportResult | FontImportResult>;
  readonly export?: (
    document: StudioDocument,
    blobs: ReadonlyMap<Sha256, Blob>,
    options: AdapterExportOptions,
    context: WorkerFormatContext,
  ) => Promise<ExportResult>;
}

/** The side of the worker that serves the adapter: its global scope, or a `MessagePort` in tests. */
export interface FormatWorkerScope {
  postMessage(message: unknown, transfer: Transferable[]): void;
  addEventListener(type: 'message' | 'messageerror', listener: (event: MessageEvent) => void): void;
  removeEventListener(type: 'message' | 'messageerror', listener: (event: MessageEvent) => void): void;
  /** A `MessagePort` delivers nothing to `addEventListener` until it is started. */
  start?(): void;
}

/** The context the adapter gets for one call: the dispatcher's signal and progress. */
const workerContext = (call: HostCallContext): WorkerFormatContext => ({
  signal: call.signal,
  onProgress: (progress: EngineProgress) => call.progress(progress),
});

/** Serves `adapter` on `scope` until `close`, which drops the queue and fires the running call's signal. */
export function serveFormatWorker(adapter: WorkerFormatAdapter, scope: FormatWorkerScope): { close(): void } {
  // The envelope's `ready` carries build fields; a format worker has no build of its own, so they name the adapter.
  const buildInfo: BuildInfo = { name: adapter.id, version: '1', commit: 'unknown', dirty: false };
  const handlers: Partial<HostHandlers<FormatWorkerMethods>> = {};
  // A method the adapter lacks is answered with `engine.unknown` by the dispatcher.
  if (adapter.open) handlers.open = ([file, options], call) => adapter.open!(file, options, workerContext(call));
  if (adapter.import) handlers.import = ([file, options], call) => adapter.import!(file, options, workerContext(call));
  if (adapter.export)
    handlers.export = ([document, blobs, options], call) =>
      adapter.export!(document, blobs, options, workerContext(call));
  return serveHost<FormatWorkerMethods>(scope, () => ({
    buildInfo,
    handlers: handlers as HostHandlers<FormatWorkerMethods>,
  }));
}

/** True inside a worker. A page, a test or Node imports a format worker entry without installing anything. */
function inWorker() {
  const scope = (globalThis as { WorkerGlobalScope?: abstract new () => unknown }).WorkerGlobalScope;
  return typeof scope === 'function' && globalThis instanceof scope;
}

/**
 * Serves `adapter` from the worker's global scope, when the module runs as a worker, and returns whether it did. A
 * format worker entry calls it once, at the top level.
 */
export function installFormatWorker(adapter: WorkerFormatAdapter): boolean {
  if (!inWorker()) return false;
  serveFormatWorker(adapter, self as unknown as FormatWorkerScope);
  return true;
}
