// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import type { Engine, EngineProgress } from '../src/engine/engine.js';
import { cancelledError, unknownError } from '../src/engine/host.js';
import type {
  ContentAdapter,
  FormatContext,
  ImportResult,
  OpenMethod,
  OpenResult,
  ReadOptions,
  WorkerFormatContext,
} from '../src/formats/format-adapter.js';
import { formatError } from '../src/formats/format-errors.js';
import { installFormatWorker, serveFormatWorker, type WorkerFormatAdapter } from '../src/formats/format-worker.js';
import { createFormatRegistry } from '../src/formats/registry.js';
import {
  FORMAT_WORKER_CANCEL_MS,
  FORMAT_WORKER_IDLE_MS,
  workerAdapter,
  type FormatWorkerEndpoint,
  type WorkerAdapterInfo,
} from '../src/formats/worker-adapter.js';
import type { Sha256, StudioDocument } from '../src/model/generated.js';

/**
 * Story E5-07: the page-side stub of a worker adapter (`formats/worker-adapter.ts`) and the worker side that serves it
 * (`formats/format-worker.ts`), over a Node `MessageChannel` that stands for the format worker. Node clones a `File`
 * as a `Blob` without its name, which browsers keep; tests/browser/format-worker.spec.ts runs the stub with real
 * workers in Chromium, Firefox and WebKit. The type tests are checked by `npm run check`.
 */

const hash: Sha256 = 'a'.repeat(64);
const info: WorkerAdapterInfo = {
  id: 'slides',
  extensions: ['slides'],
  mimeTypes: ['application/x-slides'],
  runsIn: 'worker',
  fidelity: 'editable',
  methods: ['open', 'import'],
};
const document = (resources: StudioDocument['resources'] = []): StudioDocument => ({
  format: 'makersbrain.studio',
  version: 6,
  id: 'doc',
  title: 'Slides',
  createdAt: '2026-12-27T00:00:00Z',
  modifiedAt: '2026-12-27T00:00:00Z',
  pages: [{ id: 'page', size: { width: 85_000, height: 55_000 }, elements: [] }],
  resources,
  outputs: [],
});
const engine = {} as Engine;
const context = (call: Partial<FormatContext> = {}): FormatContext => ({ engine, ...call });
const file = (text = 'slide one') => new File([text], 'deck.slides', { type: 'application/x-slides' });

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => (resolve = settle));
  return { promise, resolve };
}
/** Settles once `check` holds, polling between messages. */
async function until(check: () => boolean) {
  for (let tries = 0; tries < 500 && !check(); tries++) await new Promise((resolve) => setTimeout(resolve, 1));
  expect(check()).toBe(true);
}
const rejection = (promise: Promise<unknown>) =>
  promise.then(
    () => 'resolved',
    (error: unknown) => error,
  );

/** A format worker over a `MessageChannel`: the stub's side of it, which records its termination and fails on demand. */
interface FakeWorker extends FormatWorkerEndpoint {
  terminated: boolean;
  /**
   * Emits an event of a worker that failed, cancelable as a worker's `error` is: it could not start or threw
   * (`error`), or a message was unreadable (`messageerror`). Returns the event.
   */
  fail(type: 'error' | 'messageerror'): Event;
}
const fakes: FakeWorker[] = [];
afterEach(() => {
  vi.useRealTimers();
  for (const fake of fakes.splice(0)) fake.terminate();
});

/** Starts fake workers that serve `adapter`, as a host's `startWorker` does, keeping each in `started`. */
function starter(adapter: WorkerFormatAdapter) {
  const started: FakeWorker[] = [];
  const start = vi.fn((): FormatWorkerEndpoint => {
    const { port1: page, port2: worker } = new MessageChannel();
    const dispatcher = serveFormatWorker(adapter, worker);
    const failures = new EventTarget();
    const fake: FakeWorker = {
      terminated: false,
      postMessage: (message, transfer) => page.postMessage(message, transfer),
      addEventListener: (type, listener) =>
        (type === 'message' ? page : failures).addEventListener(type, listener as EventListener),
      removeEventListener: (type, listener) =>
        (type === 'message' ? page : failures).removeEventListener(type, listener as EventListener),
      start: () => page.start(),
      terminate() {
        if (fake.terminated) return;
        fake.terminated = true;
        dispatcher.close();
        page.close();
        worker.close();
      },
      fail(type) {
        const event = new Event(type, { cancelable: true });
        failures.dispatchEvent(event);
        return event;
      },
    };
    started.push(fake);
    fakes.push(fake);
    return fake;
  });
  return { start, started };
}

/** A worker adapter that opens a file as one resource of its bytes, and imports it as those bytes. */
function echoAdapter(log: string[] = []) {
  const results: Uint8Array[] = [];
  const adapter: WorkerFormatAdapter = {
    id: info.id,
    async open(source, options, call) {
      log.push(`open ${JSON.stringify(options)} ${Object.keys(call).sort().join(',')}`);
      const bytes = new Uint8Array(await source.arrayBuffer());
      return {
        document: document([{ sha256: hash, mediaType: 'text/plain', byteLength: bytes.length }]),
        blobs: new Map([[hash, new Blob([bytes], { type: 'text/plain' })]]),
        fidelity: 'editable',
        notices: [],
      };
    },
    async import(source) {
      log.push('import');
      const bytes = new Uint8Array(await source.arrayBuffer());
      results.push(bytes);
      return {
        pages: [],
        resources: [{ resource: { sha256: hash, mediaType: 'text/plain', byteLength: bytes.length }, bytes }],
        fidelity: 'editable',
        notices: [],
      };
    },
  };
  return { adapter, results };
}

describe('workerAdapter', () => {
  it('returns the info with a method for each name in methods, and starts no worker before the first call', () => {
    const { start } = starter(echoAdapter().adapter);
    const sniff = (head: Uint8Array) => head[0] === 0x50;
    const adapter = workerAdapter({ ...info, sniff }, start) as ContentAdapter;
    expect(adapter).toMatchObject({ id: 'slides', extensions: ['slides'], runsIn: 'worker', fidelity: 'editable' });
    expect(adapter.sniff).toBe(sniff);
    expect(typeof adapter.open).toBe('function');
    expect(typeof adapter.import).toBe('function');
    expect('export' in adapter).toBe(false);
    expect('openRange' in adapter).toBe(false);
    expect('methods' in adapter).toBe(false);
    expect(start).not.toHaveBeenCalled();
    // The registry takes it as any other adapter, and picks it by its extension without starting the worker.
    const registry = createFormatRegistry([adapter]);
    return registry.match(file(), 'open').then((matched) => {
      expect(matched).toEqual([adapter]);
      expect(start).not.toHaveBeenCalled();
    });
  });

  it('throws for an info that names no method, or one no worker serves', () => {
    const { start } = starter(echoAdapter().adapter);
    expect(() => workerAdapter({ ...info, methods: [] }, start)).toThrow(/slides/);
    expect(() => workerAdapter({ ...info, methods: ['open', 'openRange' as 'open'] }, start)).toThrow(/slides/);
  });

  it('round-trips a file through the worker: the call crosses without the engine, and the result comes back', async () => {
    const log: string[] = [];
    const { start, started } = starter(echoAdapter(log).adapter);
    const registry = createFormatRegistry([workerAdapter(info, start)]);
    const settings = { bytes: new Uint8Array([1, 2, 3]) };
    const opened = await registry.open(file(), { pages: [1], settings }, context());
    expect(opened.document.resources).toEqual([{ sha256: hash, mediaType: 'text/plain', byteLength: 9 }]);
    expect(await opened.blobs.get(hash)!.text()).toBe('slide one');
    expect(opened).toMatchObject({ fidelity: 'editable', notices: [] });
    // The options crossed as given, and the worker's context has the signal and the progress, never the engine.
    expect(log).toEqual([`open {"pages":[1],"settings":{"bytes":{"0":1,"1":2,"2":3}}} onProgress,signal`]);
    // Nothing of the caller's was transferred.
    expect([...settings.bytes]).toEqual([1, 2, 3]);
    expect(start).toHaveBeenCalledTimes(1);
    expect(started[0].terminated).toBe(false);
  });

  it("transfers the result's resource bytes instead of copying them", async () => {
    const { adapter, results } = echoAdapter();
    const { start } = starter(adapter);
    const registry = createFormatRegistry([workerAdapter(info, start)]);
    const imported = (await registry.import(file('pixels'), {}, context())) as ImportResult;
    expect(new TextDecoder().decode(imported.resources[0].bytes)).toBe('pixels');
    // The worker gave up its buffer: the array it returned is detached.
    expect(results[0].buffer.byteLength).toBe(0);
  });

  it('delivers progress in order, only rising, and never after the call settled', async () => {
    const posted: EngineProgress[] = [
      { done: 1, total: 4 },
      { done: 2, total: 4 },
      { done: 1, total: 4 }, // falls
      { done: 2, total: 8 }, // its fraction falls
      { done: 3, total: 4 },
      { done: 5, total: 4 }, // past its total
      { done: Number.NaN, total: 4 },
      { done: 0, total: 0 },
      { done: 4, total: 4 },
    ];
    const adapter: WorkerFormatAdapter = {
      id: info.id,
      async import(_source, _options, call) {
        for (const progress of posted) call.onProgress?.(progress);
        // Malformed progress, as a worker that is not this package's could post it.
        call.onProgress?.({ done: '1', total: 4 } as unknown as EngineProgress);
        return { pages: [], resources: [], fidelity: 'editable', notices: [] };
      },
    };
    const { start } = starter(adapter);
    const seen: EngineProgress[] = [];
    let thrown = 0;
    await createFormatRegistry([workerAdapter(info, start)]).import(
      file(),
      {},
      context({
        onProgress: (progress) => {
          seen.push(progress);
          // A callback that throws does not stop the call or the later progress.
          if (thrown++ === 0) throw new Error('advisory');
        },
      }),
    );
    expect(seen).toEqual([
      { done: 1, total: 4 },
      { done: 2, total: 4 },
      { done: 3, total: 4 },
      { done: 4, total: 4 },
    ]);
  });

  it("passes the worker's EngineError as it is, and anything else it throws as engine.unknown", async () => {
    const thrown: unknown[] = [formatError('format.too_large'), new Error('secret-name.slides'), 'secret-name.slides'];
    const adapter: WorkerFormatAdapter = {
      id: info.id,
      open: async () => {
        throw thrown.shift();
      },
    };
    const { start, started } = starter(adapter);
    const registry = createFormatRegistry([workerAdapter(info, start)]);
    expect(await rejection(registry.open(file(), {}, context()))).toEqual(formatError('format.too_large'));
    for (let attempt = 0; attempt < 2; attempt++) {
      const error = await rejection(registry.open(file(), {}, context()));
      expect(error).toEqual(unknownError());
      expect(JSON.stringify(error)).not.toContain('secret');
    }
    // An adapter's failure is not the worker's: the same worker answered all three.
    expect(start).toHaveBeenCalledTimes(1);
    expect(started[0].terminated).toBe(false);
  });

  it('answers a method the worker does not serve with engine.unknown', async () => {
    const { start } = starter({ id: info.id, open: echoAdapter().adapter.open });
    // The stub says the worker imports, which its adapter does not.
    const adapter = workerAdapter({ ...info, methods: ['import'] }, start);
    expect(await rejection(createFormatRegistry([adapter]).import(file(), {}, context()))).toEqual(unknownError());
  });
});

describe('cancelling a worker adapter', () => {
  /** An adapter whose call waits for its signal, then stops: it answers the cancel. */
  function cooperative(log: string[]) {
    const adapter: WorkerFormatAdapter = {
      id: info.id,
      open: (_source, _options, call) =>
        new Promise<OpenResult>((_resolve, reject) => {
          log.push('started');
          call.onProgress?.({ done: 1, total: 10 });
          call.signal?.addEventListener('abort', () => {
            log.push('aborted');
            reject(new Error('stopped'));
          });
        }),
      import: echoAdapter(log).adapter.import,
    };
    return adapter;
  }

  it('rejects at once with engine.cancelled, and a worker that answers the cancel keeps serving', async () => {
    const log: string[] = [];
    const { start, started } = starter(cooperative(log));
    const stub = workerAdapter(info, start) as ContentAdapter;
    const controller = new AbortController();
    const seen: EngineProgress[] = [];
    const call = rejection(
      stub.open!(file(), {}, context({ signal: controller.signal, onProgress: (progress) => seen.push(progress) })),
    );
    await until(() => seen.length === 1);
    controller.abort();
    expect(await call).toEqual(cancelledError());
    await until(() => log.includes('aborted'));
    // The next call runs in the same worker, which was never terminated.
    await stub.import!(file(), {}, context());
    expect(log).toEqual(['started', 'aborted', 'import']);
    expect(start).toHaveBeenCalledTimes(1);
    expect(started[0].terminated).toBe(false);
  });

  it(`terminates a worker that has not answered the cancel within ${FORMAT_WORKER_CANCEL_MS} ms`, async () => {
    const log: string[] = [];
    const running = deferred();
    // The first call never ends and never looks at its signal, as a synchronous parse would not.
    const adapter: WorkerFormatAdapter = {
      id: info.id,
      open: () => {
        log.push('started');
        running.resolve();
        return new Promise<never>(() => undefined);
      },
      import: echoAdapter(log).adapter.import,
    };
    const { start, started } = starter(adapter);
    const stub = workerAdapter(info, start) as ContentAdapter;
    const controller = new AbortController();
    const call = rejection(stub.open!(file(), {}, context({ signal: controller.signal })));
    await running.promise;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    controller.abort();
    expect(await call).toEqual(cancelledError());
    vi.advanceTimersByTime(FORMAT_WORKER_CANCEL_MS - 1);
    expect(started[0].terminated).toBe(false);
    vi.advanceTimersByTime(1);
    expect(started[0].terminated).toBe(true);
    expect(FORMAT_WORKER_CANCEL_MS).toBeLessThan(100);
    vi.useRealTimers();
    // The next call starts a new worker.
    await stub.import!(file(), {}, context());
    expect(start).toHaveBeenCalledTimes(2);
    expect(log).toEqual(['started', 'import']);
  });

  it('keeps a call cancelled while it waits on the page from ever reaching the worker', async () => {
    const log: string[] = [];
    const first = deferred();
    const adapter: WorkerFormatAdapter = {
      id: info.id,
      open: async (source, options, call) => {
        log.push('open');
        await first.promise;
        return echoAdapter().adapter.open!(source, options, call);
      },
      import: echoAdapter(log).adapter.import,
    };
    const { start } = starter(adapter);
    const stub = workerAdapter(info, start) as ContentAdapter;
    const opened = stub.open!(file(), {}, context());
    const controller = new AbortController();
    const waiting = rejection(stub.import!(file(), {}, context({ signal: controller.signal })));
    await until(() => log.includes('open'));
    controller.abort();
    expect(await waiting).toEqual(cancelledError());
    first.resolve();
    await opened;
    await stub.import!(file(), {}, context());
    expect(log).toEqual(['open', 'import']);
  });

  it('rejects a call whose signal already fired without starting a worker', async () => {
    const { start } = starter(echoAdapter().adapter);
    const stub = workerAdapter(info, start) as ContentAdapter;
    expect(await rejection(stub.open!(file(), {}, context({ signal: AbortSignal.abort() })))).toEqual(cancelledError());
    expect(start).not.toHaveBeenCalled();
  });
});

describe("a worker adapter's worker", () => {
  it('runs one call at a time, first in, first out', async () => {
    const log: string[] = [];
    const gates = [deferred(), deferred()];
    const adapter: WorkerFormatAdapter = {
      id: info.id,
      open: async (source, options, call) => {
        const index = log.filter((entry) => entry.startsWith('start')).length;
        log.push(`start ${index}`);
        await gates[index].promise;
        log.push(`end ${index}`);
        return echoAdapter().adapter.open!(source, options, call);
      },
    };
    const { start } = starter(adapter);
    const stub = workerAdapter(info, start) as ContentAdapter;
    const calls = [stub.open!(file(), {}, context()), stub.open!(file(), {}, context())];
    await until(() => log.length === 1);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(log).toEqual(['start 0']);
    gates[0].resolve();
    await until(() => log.length === 3);
    gates[1].resolve();
    await Promise.all(calls);
    expect(log).toEqual(['start 0', 'end 0', 'start 1', 'end 1']);
    expect(start).toHaveBeenCalledTimes(1);
  });

  it('starts on the first call and stops after a minute without work', async () => {
    const { start, started } = starter(echoAdapter().adapter);
    const stub = workerAdapter(info, start) as ContentAdapter;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await stub.open!(file(), {}, context());
    expect(start).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(FORMAT_WORKER_IDLE_MS - 1);
    expect(started[0].terminated).toBe(false);
    // A call within the minute keeps the worker, and the minute starts again once it is answered.
    await stub.open!(file(), {}, context());
    vi.advanceTimersByTime(FORMAT_WORKER_IDLE_MS - 1);
    expect(started[0].terminated).toBe(false);
    vi.advanceTimersByTime(1);
    expect(started[0].terminated).toBe(true);
    expect(FORMAT_WORKER_IDLE_MS).toBe(60_000);
    await stub.open!(file(), {}, context());
    expect(start).toHaveBeenCalledTimes(2);
    expect(started[1].terminated).toBe(false);
  });

  it('never stops a worker while a call runs there, however long', async () => {
    const running = deferred();
    const release = deferred();
    const adapter: WorkerFormatAdapter = {
      id: info.id,
      open: async (source, options, call) => {
        running.resolve();
        await release.promise;
        return echoAdapter().adapter.open!(source, options, call);
      },
    };
    const { start, started } = starter(adapter);
    const stub = workerAdapter(info, start) as ContentAdapter;
    const call = stub.open!(file(), {}, context());
    await running.promise;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.advanceTimersByTime(FORMAT_WORKER_IDLE_MS * 3);
    expect(started[0].terminated).toBe(false);
    vi.useRealTimers();
    release.resolve();
    await call;
  });

  it.each(['error', 'messageerror'] as const)(
    'rejects the running call with engine.unknown on %s, and the next call starts a new worker',
    async (type) => {
      const running = deferred();
      const adapter: WorkerFormatAdapter = {
        id: info.id,
        open: () => {
          running.resolve();
          return new Promise<never>(() => undefined);
        },
        import: echoAdapter().adapter.import,
      };
      const { start, started } = starter(adapter);
      const stub = workerAdapter(info, start) as ContentAdapter;
      const call = rejection(stub.open!(file(), {}, context()));
      await running.promise;
      const event = started[0].fail(type);
      expect(await call).toEqual(unknownError());
      expect(started[0].terminated).toBe(true);
      // A worker's uncaught error is cancelled, so its text, which may quote the file, is not reported to the page.
      expect(event.defaultPrevented).toBe(type === 'error');
      await stub.import!(file(), {}, context());
      expect(start).toHaveBeenCalledTimes(2);
    },
  );

  it('rejects with engine.unknown when the host cannot start the worker, and tries again on the next call', async () => {
    const { start: startFake } = starter(echoAdapter().adapter);
    const start = vi.fn<() => FormatWorkerEndpoint>(() => {
      throw new Error('blocked by /private/path');
    });
    const stub = workerAdapter(info, start) as ContentAdapter;
    const error = await rejection(stub.open!(file(), {}, context()));
    expect(error).toEqual(unknownError());
    expect(JSON.stringify(error)).not.toContain('private');
    start.mockImplementation(startFake);
    await stub.open!(file(), {}, context());
    expect(start).toHaveBeenCalledTimes(2);
  });

  it('refuses a worker that serves another adapter, and never takes its answers', async () => {
    const log: string[] = [];
    const { start, started } = starter({ ...echoAdapter(log).adapter, id: 'other' });
    const stub = workerAdapter(info, start) as ContentAdapter;
    expect(await rejection(stub.open!(file(), {}, context()))).toEqual(unknownError());
    expect(started[0].terminated).toBe(true);
  });

  it('rejects an argument that cannot cross with engine.unknown, before it reaches the worker', async () => {
    const log: string[] = [];
    const { start, started } = starter(echoAdapter(log).adapter);
    const stub = workerAdapter(info, start) as ContentAdapter;
    const settings = { read: () => 'a function cannot be cloned' };
    expect(await rejection(stub.open!(file(), { settings }, context()))).toEqual(unknownError());
    await stub.import!(file(), {}, context());
    expect(log).toEqual(['import']);
    expect(started[0].terminated).toBe(false);
  });
});

describe('installFormatWorker', () => {
  it('installs nothing outside a worker', () => {
    expect(installFormatWorker(echoAdapter().adapter)).toBe(false);
  });
});

describe('worker adapter types', () => {
  it('give a worker adapter no engine, and keep its methods those of a format adapter', () => {
    expectTypeOf<WorkerFormatContext>().toEqualTypeOf<Omit<FormatContext, 'engine'>>();
    expectTypeOf<WorkerFormatContext>().not.toHaveProperty('engine');
    // A method written for the worker is a method of `FormatAdapter`.
    expectTypeOf<NonNullable<WorkerFormatAdapter['open']>>().toMatchTypeOf<OpenMethod>();
    const readsEngine: OpenMethod = async (_file: File, _options: ReadOptions, call: FormatContext) => {
      void call.engine;
      return {} as OpenResult;
    };
    // @ts-expect-error A worker adapter's method has no engine to read.
    const inWorker: WorkerFormatAdapter = { id: 'slides', open: readsEngine };
    expect(inWorker.id).toBe('slides');
  });
});
