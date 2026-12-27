// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The page-side stub of a `runsIn: 'worker'` format adapter (story E5-07). `workerAdapter(info, startWorker)` returns
 * an adapter that the registry calls as any other, whose methods run in a format worker of the adapter's own, so that a
 * long parse, such as a PowerPoint file's (E5-27), neither blocks the page nor holds the engine's queue. The worker
 * side is `installFormatWorker` (`format-worker.ts`); the two speak the worker envelope of `engine/engine.ts` over the
 * method table `FormatWorkerMethods`, as the engine's page client and worker do (`engine/host.ts`).
 *
 * - A format worker gets no engine. Its adapter is called with a `WorkerFormatContext`, the call's signal and progress
 *   without the engine: the engine runs in its own worker, one call at a time (E2-25), so a format worker calling back
 *   into it would queue behind the previews, and an adapter that needs the engine runs on the page. This reads
 *   `FormatRuntime`'s `'worker'` as a format worker of its own (Appendix C, P10, of docs/stories/e5-registries.md).
 * - The host starts the worker (`startWorker`), as it starts the data file workers (E0-17). Each format worker is an
 *   entry point of its own in `formats/workers/`, `@makersbrain/studio-editor/formats/workers/<name>`, which the host
 *   starts with `new Worker(new URL('@makersbrain/studio-editor/formats/workers/<name>', import.meta.url),
 *   { type: 'module' })`, so that its bundler emits it as a worker chunk. The stub starts the worker on the first call
 *   and terminates it after `FORMAT_WORKER_IDLE_MS` (a minute) without a call; the next call starts a new one.
 * - One call at a time runs in the worker. The others wait on the page, first in, first out, so that stopping the
 *   worker for one call never fails another.
 * - A call posts the `File` and the options. A `File`, and a map of `Blob`s, cross as handles, without copying their
 *   bytes; the engine and the callbacks stay on the page. Arguments cross by structured clone, so a value that
 *   `postMessage` cannot clone, such as a Svelte state proxy, rejects with `engine.unknown`: pass a snapshot.
 * - The worker transfers the buffer of every `Uint8Array` in a result, an import's resource bytes, instead of copying
 *   it. An open's blobs and an export's file are `Blob`s, which cross as handles.
 * - Progress: each progress message of the running call goes to its `onProgress`, in the order the worker posted them.
 *   One that is malformed, or that would make the progress fall, is dropped, so what `onProgress` sees only rises.
 * - Cancelling: once the call's `AbortSignal` fires, the call rejects at once with `engine.cancelled`, and a call
 *   still waiting on the page never reaches the worker. The running call's worker gets a `cancel` message, which the
 *   adapter sees on its `signal`; the stub terminates a worker that has not answered the call within
 *   `FORMAT_WORKER_CANCEL_MS`, such as a parse that never looks at its signal, so within 100 ms of the abort. Nothing
 *   of a terminated worker reaches the caller, and the next call starts a new one. Chromium's `terminate()` lets a script
 *   that never yields run for up to about 2 s more before it stops the thread, so a format worker checks its signal
 *   between parts to stop promptly.
 * - Failures: the worker's `EngineError` passes as it is; any other error it answers becomes `engine.unknown`. So does
 *   a worker that cannot start, that throws an error it does not catch, whose message cannot be read, or that serves
 *   another adapter: the stub terminates it, and the next call starts a new one. The worker's `error` event is
 *   cancelled, so its text, which may quote the file, never reaches the page's `window` error handlers (X6). The
 *   registry wraps the call once more (`registry.ts`).
 * - The registry reads everything else on the page, from `info`: `sniff`, which runs over the first bytes, the
 *   fidelity and the export contract. An export reaches the worker with its profile already made, in
 *   `AdapterExportOptions.outputProfile`, so the worker needs neither `exportProfile` nor `optionsFromProfile`.
 * - A worker adapter has no `openRange`: a `RangeSource` reads through a function, which cannot cross.
 */
import { isEngineError, type EngineError, type EngineProgress, type HostWorkerToPage } from '../engine/engine.js';
import { cancelledError, unknownError } from '../engine/host.js';
import type { Sha256, StudioDocument } from '../model/generated.js';
import type {
  AdapterExportOptions,
  ExportResult,
  Fidelity,
  FontImportResult,
  FormatAdapter,
  FormatAdapterInfo,
  FormatContext,
  ImportResult,
  OpenResult,
  ReadOptions,
} from './format-adapter.js';

/** How long a format worker stays without a call before the stub terminates it: a minute. */
export const FORMAT_WORKER_IDLE_MS = 60_000;
/**
 * How long the worker of a cancelled call has to answer the cancel before the stub terminates it, well within the
 * 100 ms of the abort in which the stub terminates a cancelled worker (E5-07).
 */
export const FORMAT_WORKER_CANCEL_MS = 50;

/**
 * The methods a format worker serves, with the arguments that cross and the result that comes back, for the envelope
 * of `engine/engine.ts`. The page-side `FormatContext` stays on the page.
 */
export type FormatWorkerMethods = {
  open: { args: [file: File, options: ReadOptions]; result: OpenResult };
  import: { args: [file: File, options: ReadOptions]; result: ImportResult | FontImportResult };
  export: {
    args: [document: StudioDocument, blobs: ReadonlyMap<Sha256, Blob>, options: AdapterExportOptions];
    result: ExportResult;
  };
};
/** A method a format worker may serve. */
export type FormatWorkerMethod = keyof FormatWorkerMethods;
const WORKER_METHODS = new Set<unknown>(['open', 'import', 'export'] satisfies FormatWorkerMethod[]);

/**
 * What the page knows of a worker adapter: what every adapter declares, its fidelity where it reads content, and the
 * methods its worker serves, which the stub gives the adapter it returns.
 */
export interface WorkerAdapterInfo extends Omit<FormatAdapterInfo, 'runsIn' | 'export'> {
  readonly runsIn: 'worker';
  /** The best fidelity the adapter reads at, required where it opens or imports content. */
  readonly fidelity?: Fidelity;
  /** The methods the adapter's worker serves, such as `['open']` for PowerPoint (E5-27). */
  readonly methods: readonly FormatWorkerMethod[];
}

/** The side of a format worker the stub uses: a `Worker`, or a port in tests. */
export interface FormatWorkerEndpoint {
  postMessage(message: unknown, transfer: Transferable[]): void;
  /**
   * `messageerror`: a message arrived that could not be deserialized. `error`: the worker could not load or start, or
   * threw an error it did not catch.
   */
  addEventListener(type: 'message' | 'messageerror' | 'error', listener: (event: MessageEvent) => void): void;
  removeEventListener(type: 'message' | 'messageerror' | 'error', listener: (event: MessageEvent) => void): void;
  /** A `MessagePort` delivers nothing to `addEventListener` until it is started. */
  start?(): void;
  terminate(): void;
}

/**
 * Starts the adapter's format worker, for example
 * `new Worker(new URL('@makersbrain/studio-editor/formats/workers/pptx', import.meta.url), { type: 'module' })`.
 */
export type StartFormatWorker = () => FormatWorkerEndpoint;

/** A call of the stub, from the moment it is made until it settles. */
interface Call {
  method: FormatWorkerMethod;
  args: readonly unknown[];
  onProgress?: (progress: EngineProgress) => void;
  /** The last progress delivered to `onProgress`. */
  progress?: EngineProgress;
  settled: boolean;
  resolve(value: unknown): void;
  reject(error: EngineError): void;
  /** Stops listening to the call's signal. */
  release(): void;
}
/** The call running in the worker, by its envelope id, and the timer of its cancel once it was cancelled. */
interface Running {
  id: number;
  call: Call;
  cancelTimer?: ReturnType<typeof setTimeout>;
}
interface Connection {
  endpoint: FormatWorkerEndpoint;
  release(): void;
}
type Outcome = { value: unknown } | { error: EngineError };

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const engineErrorOf = (value: unknown) => (isEngineError(value) ? value : unknownError());

/** A progress the call may report after `last`: finite, `done` within `total`, and neither falling. */
function risingProgress(value: unknown, last: EngineProgress | undefined): EngineProgress | undefined {
  if (!isObject(value)) return undefined;
  const { done, total } = value;
  if (typeof done !== 'number' || typeof total !== 'number' || !Number.isFinite(total)) return undefined;
  if (!(done >= 0 && total > 0 && done <= total)) return undefined;
  if (last && (done < last.done || done / total < last.done / last.total)) return undefined;
  return { done, total };
}

/** Runs the calls of the adapter `adapterId` in its worker, one at a time (see the file's comment). */
function createWorkerRunner(adapterId: string, startWorker: StartFormatWorker) {
  const waiting: Call[] = [];
  let connection: Connection | undefined;
  let running: Running | undefined;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let nextId = 1;

  const finish = (call: Call, outcome: Outcome) => {
    if (call.settled) return;
    call.settled = true;
    call.release();
    if ('error' in outcome) call.reject(outcome.error);
    else call.resolve(outcome.value);
  };

  /**
   * Terminates the worker. The call running there rejects with `error`, unless it was cancelled, and the next call
   * starts a new worker.
   */
  const stop = (error: EngineError) => {
    const stopped = connection;
    if (!stopped) return;
    connection = undefined;
    stopped.release();
    try {
      stopped.endpoint.terminate();
    } catch {
      // Gone already.
    }
    clearTimeout(idleTimer);
    const current = running;
    running = undefined;
    if (current) {
      clearTimeout(current.cancelTimer);
      finish(current.call, { error });
    }
    next();
  };

  const receive = (message: HostWorkerToPage<FormatWorkerMethods> | null) => {
    if (typeof message !== 'object' || message === null) return;
    switch (message.type) {
      case 'ready':
        // A worker of another adapter, which a host started by mistake, never answers this adapter's calls. The
        // dispatcher posts `ready` before any answer.
        if (!isObject(message.buildInfo) || message.buildInfo.name !== adapterId) stop(unknownError());
        break;
      case 'start-failed':
        stop(engineErrorOf(message.error));
        break;
      case 'progress':
        if (running?.id === message.id) {
          const { call } = running;
          const progress =
            call.settled || !call.onProgress ? undefined : risingProgress(message.progress, call.progress);
          if (!progress) break;
          call.progress = progress;
          try {
            call.onProgress!({ ...progress });
          } catch {
            // Progress is advisory: a callback that throws must not throw out of the listener, and the call goes on.
          }
        }
        break;
      case 'result':
      case 'error':
        if (running?.id === message.id) {
          const { call, cancelTimer } = running;
          running = undefined;
          clearTimeout(cancelTimer);
          finish(call, message.type === 'result' ? { value: message.value } : { error: engineErrorOf(message.error) });
          next();
        }
        break;
    }
  };

  /** Starts a worker, or gives undefined when the host cannot start one. */
  const connect = (): Connection | undefined => {
    let endpoint: FormatWorkerEndpoint;
    try {
      endpoint = startWorker();
    } catch {
      return undefined;
    }
    const onMessage = (event: MessageEvent) => {
      if (connection === started) receive(event.data as HostWorkerToPage<FormatWorkerMethods> | null);
    };
    const onFailure = (event: Event) => {
      // An uncaught error's text may quote the file: cancelled, it is not reported to the page (X6).
      if (event.type === 'error') event.preventDefault();
      if (connection === started) stop(unknownError());
    };
    const started: Connection = {
      endpoint,
      release() {
        endpoint.removeEventListener('message', onMessage);
        endpoint.removeEventListener('messageerror', onFailure);
        endpoint.removeEventListener('error', onFailure);
      },
    };
    endpoint.addEventListener('message', onMessage);
    endpoint.addEventListener('messageerror', onFailure);
    endpoint.addEventListener('error', onFailure);
    endpoint.start?.();
    return started;
  };

  /** Posts the next waiting call to the worker, starting one if none runs; with none waiting, starts the idle timer. */
  const next = () => {
    if (running) return;
    clearTimeout(idleTimer);
    idleTimer = undefined;
    for (let call = waiting.shift(); call; call = waiting.shift()) {
      if (call.settled) continue;
      connection ??= connect();
      if (!connection) {
        finish(call, { error: unknownError() });
        continue;
      }
      const id = nextId++;
      try {
        // The caller keeps its arguments: nothing is transferred, and a `File` or a `Blob` crosses as a handle.
        connection.endpoint.postMessage({ type: 'call', id, method: call.method, args: call.args }, []);
      } catch {
        // An argument that cannot be cloned. Nothing reached the worker, and the error names the value, so it is not
        // passed on.
        finish(call, { error: unknownError() });
        continue;
      }
      running = { id, call };
      return;
    }
    if (!connection) return;
    idleTimer = setTimeout(() => stop(unknownError()), FORMAT_WORKER_IDLE_MS);
    // Under Node the timer would keep the process alive for a minute by itself; the worker is what should.
    (idleTimer as unknown as { unref?: () => void }).unref?.();
  };

  const cancel = (call: Call) => {
    if (call.settled) return;
    finish(call, { error: cancelledError() });
    const index = waiting.indexOf(call);
    if (index >= 0) waiting.splice(index, 1);
    const current = running;
    if (current?.call !== call || !connection) return;
    try {
      connection.endpoint.postMessage({ type: 'cancel', id: current.id }, []);
    } catch {
      // The worker is gone: the timer below terminates what is left of it.
    }
    current.cancelTimer = setTimeout(() => {
      if (running === current) stop(cancelledError());
    }, FORMAT_WORKER_CANCEL_MS);
  };

  return (method: FormatWorkerMethod, args: readonly unknown[], context?: Partial<FormatContext>): Promise<unknown> => {
    const signal = context?.signal;
    if (signal?.aborted) return Promise.reject(cancelledError());
    return new Promise((resolve, reject) => {
      const onAbort = () => cancel(call);
      const call: Call = {
        method,
        args,
        onProgress: context?.onProgress,
        settled: false,
        resolve,
        reject,
        release: () => signal?.removeEventListener('abort', onAbort),
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      waiting.push(call);
      next();
    });
  };
}

/**
 * The page-side adapter of a `runsIn: 'worker'` adapter (see the file's comment): `info` with a method for each name
 * in `info.methods`, which runs in the worker `startWorker` starts. Throws when `info.methods` names a method no
 * worker serves: a bug of the host, found when it starts, as the registry's own checks are.
 */
export function workerAdapter(info: WorkerAdapterInfo, startWorker: StartFormatWorker): FormatAdapter {
  const { methods, ...declared } = info;
  if (!Array.isArray(methods) || methods.length === 0 || !methods.every((method) => WORKER_METHODS.has(method)))
    throw new Error(`The worker adapter "${String(info.id)}" names no method, or one its worker cannot serve.`);
  const run = createWorkerRunner(info.id, startWorker);
  const adapter: Record<string, unknown> = { ...declared };
  if (methods.includes('open'))
    adapter.open = (file: File, options: ReadOptions, context: FormatContext) => run('open', [file, options], context);
  if (methods.includes('import'))
    adapter.import = (file: File, options: ReadOptions, context: FormatContext) =>
      run('import', [file, options], context);
  if (methods.includes('export'))
    adapter.export = (
      document: StudioDocument,
      blobs: ReadonlyMap<Sha256, Blob>,
      options: AdapterExportOptions,
      context: FormatContext,
    ) => run('export', [document, blobs, options], context);
  return adapter as unknown as FormatAdapter;
}
