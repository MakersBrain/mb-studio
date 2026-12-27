// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, test, type Page } from '@playwright/test';
import type { EngineError, EngineProgress } from '../../packages/studio-editor/src/engine/engine.js';
import type {
  FormatContext,
  FormatRegistry,
  ImportResult,
} from '../../packages/studio-editor/src/formats/format-adapter.js';

/**
 * Story E5-07: a `runsIn: 'worker'` adapter runs in a format worker of its own behind its page-side stub
 * (`workerAdapter`, packages/studio-editor/src/formats/worker-adapter.ts). The page makes a registry of one stub, whose
 * worker is packages/studio-editor/tests/helpers/format-test-worker.ts, started as a host starts a format worker,
 * `new Worker(url, { type: 'module' })`, and calls it through the registry, as the editor will. The dev server serves
 * the stub, the registry and the worker from source. E2-33's Firefox and WebKit projects run this spec too
 * (playwright.config.ts).
 */

const root = new URL('../../', import.meta.url).pathname;

/** What the page records of each worker the stub started: every message it posted, and when it was terminated. */
interface WorkerRecord {
  messages: { at: number; type?: string; code?: string }[];
  terminatedAt?: number;
}
interface Harness {
  registry: FormatRegistry;
  workers: WorkerRecord[];
  /** When each heartbeat of a spinning worker arrived, on the `format-test-worker` broadcast channel. */
  heartbeats: number[];
  /** A context with an engine that `postMessage` could not clone: the call fails if the stub ever posts it. */
  context(call?: Partial<FormatContext>): FormatContext;
  file(): File;
  /** Settles once `check` holds, or throws after `ms`. */
  until(check: () => boolean, ms?: number): Promise<void>;
  sleep(ms: number): Promise<void>;
}
declare global {
  interface Window {
    __formatWorker: Harness;
  }
}

/** Opens the editor, so that the dev server serves the modules, and makes the stub and its registry on the page. */
async function start(page: Page) {
  await page.goto('/');
  // The engine starts first, so that its start does not take the CPU from the timings below.
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  await page.evaluate(
    async ({ base }) => {
      const { workerAdapter } = (await import(
        `${base}packages/studio-editor/src/formats/worker-adapter.ts`
      )) as typeof import('../../packages/studio-editor/src/formats/worker-adapter.js');
      const { createFormatRegistry } = (await import(
        `${base}packages/studio-editor/src/formats/registry.ts`
      )) as typeof import('../../packages/studio-editor/src/formats/registry.js');
      const workers: WorkerRecord[] = [];
      const startWorker = () => {
        const worker = new Worker(`${base}packages/studio-editor/tests/helpers/format-test-worker.ts`, {
          type: 'module',
        });
        const record: WorkerRecord = { messages: [] };
        worker.addEventListener('message', (event: MessageEvent) => {
          const data = event.data as { type?: string; error?: { code?: string } } | null;
          record.messages.push({ at: performance.now(), type: data?.type, code: data?.error?.code });
        });
        const terminate = worker.terminate.bind(worker);
        worker.terminate = () => {
          record.terminatedAt ??= performance.now();
          terminate();
        };
        workers.push(record);
        return worker;
      };
      const adapter = workerAdapter(
        {
          id: 'test-worker',
          extensions: ['twk'],
          mimeTypes: ['application/x-test-worker'],
          runsIn: 'worker',
          fidelity: 'editable',
          methods: ['open', 'import'],
        },
        startWorker,
      );
      const engine = { renderPage: () => undefined } as unknown as FormatContext['engine'];
      const heartbeats: number[] = [];
      new BroadcastChannel('format-test-worker').onmessage = () => heartbeats.push(performance.now());
      window.__formatWorker = {
        registry: createFormatRegistry([adapter]),
        workers,
        heartbeats,
        context: (call = {}) => ({ engine, ...call }),
        file: () => new File(['slide one'], 'deck.twk', { type: 'application/x-test-worker' }),
        async until(check, ms = 2_000) {
          const end = performance.now() + ms;
          while (!check() && performance.now() < end) await new Promise((resolve) => setTimeout(resolve, 5));
          if (!check()) throw new Error('the format worker never did what the test awaited');
        },
        sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      };
    },
    { base: `/@fs${root}` },
  );
}

const cancelled: EngineError = { version: 1, code: 'engine.cancelled', message: 'The call was cancelled.' };
const unknown: EngineError = {
  version: 1,
  code: 'engine.unknown',
  message: 'The engine failed with an error it did not describe.',
};

test('a worker adapter round-trips a file through its format worker, and the bytes come back transferred', async ({
  page,
}) => {
  await start(page);
  const result = await page.evaluate(async () => {
    const { registry, context, file, workers } = window.__formatWorker;
    const echo = { settings: { mode: 'echo' } };
    const opened = await registry.open(file(), echo, context());
    const imported = (await registry.import(file(), echo, context())) as ImportResult;
    const transferred = await registry.import(file(), { settings: { mode: 'transferred' } }, context());
    return {
      opened: {
        resources: opened.document.resources,
        text: await opened.blobs.get('a'.repeat(64))!.text(),
        fidelity: opened.fidelity,
        notices: opened.notices,
      },
      imported: { text: new TextDecoder().decode(imported.resources[0].bytes), notices: imported.notices },
      transferred: transferred.notices.map(({ code }) => code),
      workers: workers.length,
    };
  });
  const arrived = { version: 1, code: 'test.file', message: 'deck.twk application/x-test-worker true' };
  expect(result.opened).toEqual({
    resources: [{ sha256: 'a'.repeat(64), mediaType: 'text/plain', byteLength: 9 }],
    text: 'slide one',
    fidelity: 'editable',
    notices: [arrived],
  });
  // The file arrived as a `File`, with its name and type, and its bytes came back.
  expect(result.imported).toEqual({ text: 'slide one', notices: [arrived] });
  // The worker gave up the bytes it returned instead of copying them.
  expect(result.transferred).toEqual(['test.transferred']);
  // One worker served the three calls.
  expect(result.workers).toBe(1);
});

test('progress arrives in order and only rises', async ({ page }) => {
  await start(page);
  const result = await page.evaluate(async () => {
    const { registry, context, file, workers } = window.__formatWorker;
    const seen: EngineProgress[] = [];
    await registry.open(
      file(),
      { settings: { mode: 'progress' } },
      context({ onProgress: (progress) => seen.push(progress) }),
    );
    return { seen, posted: workers[0].messages.filter(({ type }) => type === 'progress').length };
  });
  expect(result.seen).toEqual([1, 2, 3, 4, 5].map((done) => ({ done, total: 5 })));
  expect(result.posted).toBe(5);
});

/** Starts a call in `mode`, aborts it once three progress messages arrived, and records what followed. */
async function abortCall(page: Page, mode: 'wait' | 'spin') {
  return page.evaluate(async (mode) => {
    const { registry, context, file, workers, heartbeats, until, sleep } = window.__formatWorker;
    const controller = new AbortController();
    const seen: EngineProgress[] = [];
    const call = registry
      .open(
        file(),
        { settings: { mode } },
        context({ signal: controller.signal, onProgress: (progress) => seen.push(progress) }),
      )
      .then(
        () => 'resolved',
        (error: unknown) => error,
      );
    await until(() => seen.length >= 3);
    const worker = workers[0];
    const abortedAt = performance.now();
    controller.abort();
    const error = await call;
    const rejectedIn = performance.now() - abortedAt;
    const progressAtAbort = seen.length;
    // The worker answers the cancel, or the stub terminates it.
    await until(
      () =>
        worker.terminatedAt !== undefined ||
        worker.messages.some(({ type, code }) => type === 'error' && code === 'engine.cancelled'),
    );
    const answer = worker.messages.find(({ type, code }) => type === 'error' && code === 'engine.cancelled');
    // A worker that answered the cancel still runs: it posts nothing more.
    await sleep(150);
    const messages = worker.messages.length;
    await sleep(300);
    const later = worker.messages.length;
    // A spinning worker's heartbeat, which reaches the page apart from the worker's messages, stops once its thread
    // does: Chromium lets a script that never yields run for about 2 s after `terminate()`.
    const heartbeatsBeforeAbort = heartbeats.filter((at) => at < abortedAt).length;
    if (mode === 'spin') await until(() => performance.now() - heartbeats.at(-1)! > 300, 8_000);
    // The next call runs, in the same worker or a new one.
    const next = await registry.open(file(), { settings: { mode: 'echo' } }, context());
    return {
      error,
      rejectedIn,
      answeredIn: answer ? answer.at - abortedAt : undefined,
      terminatedIn: worker.terminatedAt === undefined ? undefined : worker.terminatedAt - abortedAt,
      progressAfterAbort: seen.length - progressAtAbort,
      messagesAfterStop: later - messages,
      heartbeatsBeforeAbort,
      heartbeatStoppedIn: heartbeats.length ? heartbeats.at(-1)! - abortedAt : undefined,
      next: next.fidelity,
      workers: workers.length,
    };
  }, mode);
}

test('aborting a call that watches its signal rejects at once, and its worker answers within 100 ms and serves on', async ({
  page,
}) => {
  await start(page);
  const result = await abortCall(page, 'wait');
  expect(result.error).toEqual(cancelled);
  expect(result.rejectedIn).toBeLessThan(100);
  // The worker stopped the call and answered the cancel itself, in time, and was not terminated.
  expect(result.answeredIn).toBeLessThan(100);
  expect(result.terminatedIn).toBeUndefined();
  expect(result.progressAfterAbort).toBe(0);
  expect(result.messagesAfterStop).toBe(0);
  expect(result.next).toBe('editable');
  expect(result.workers).toBe(1);
});

test('aborting a call that never yields rejects at once, the stub terminates its worker within 100 ms, and the next call starts a new one', async ({
  page,
}) => {
  await start(page);
  const result = await abortCall(page, 'spin');
  expect(result.error).toEqual(cancelled);
  expect(result.rejectedIn).toBeLessThan(100);
  // The spinning worker never read the cancel, so the stub terminated it, and no more progress reached the caller.
  expect(result.answeredIn).toBeUndefined();
  expect(result.terminatedIn).toBeLessThan(100);
  expect(result.progressAfterAbort).toBe(0);
  // The thread itself stopped long before its ten-second loop would have ended: in Firefox and WebKit at once, in
  // Chromium about 2 s after `terminate()`, which forces a script that never yields only then. So a format worker
  // checks its signal between parts to stop promptly.
  expect(result.heartbeatsBeforeAbort).toBeGreaterThan(0);
  expect(result.heartbeatStoppedIn).toBeLessThan(4_000);
  expect(result.next).toBe('editable');
  expect(result.workers).toBe(2);
});

test('a failure inside the worker reaches the page as an EngineError', async ({ page }) => {
  await start(page);
  const result = await page.evaluate(async () => {
    const { registry, context, file, workers } = window.__formatWorker;
    const outcome = (mode: string) =>
      registry.open(file(), { settings: { mode } }, context()).then(
        () => 'resolved',
        (error: unknown) => error,
      );
    const failed = await outcome('fail');
    const thrown = await outcome('throw');
    const beforeCrash = workers.length;
    const crashed = await outcome('crash');
    const terminated = workers[beforeCrash - 1].terminatedAt !== undefined;
    const next = await registry.open(file(), { settings: { mode: 'echo' } }, context());
    return { failed, thrown, beforeCrash, crashed, terminated, next: next.fidelity, workers: workers.length };
  });
  // The adapter's own EngineError passes as it is.
  expect(result.failed).toEqual({
    version: 1,
    code: 'format.too_large',
    message: 'The file is larger than Studio accepts.',
  });
  // Any other error becomes engine.unknown, which quotes nothing of the file.
  expect(result.thrown).toEqual(unknown);
  // A worker that throws outside the call (an `error` event) fails the call alike, and is replaced.
  expect(result.beforeCrash).toBe(1);
  expect(result.crashed).toEqual(unknown);
  expect(result.terminated).toBe(true);
  expect(result.next).toBe('editable');
  expect(result.workers).toBe(2);
});

test("a worker's uncaught error, which may quote the file, never reaches the page's error handlers, and the call gets engine.unknown", async ({
  page,
}) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => {
    // WebKit reports the page's own layout warning as a page error; it says
    // nothing about the worker.
    if (!error.message.startsWith('ResizeObserver loop')) pageErrors.push(error.message);
  });
  await start(page);
  const result = await page.evaluate(async () => {
    const { registry, context, sleep } = window.__formatWorker;
    const windowErrors: string[] = [];
    window.addEventListener('error', (event) => windowErrors.push(String(event.message)));
    // The worker throws `Error('Cannot read secret-name.prb')` outside the call.
    const file = new File(['x'], 'secret-name.prb', { type: 'application/x-test-worker' });
    const error = await registry.open(file, { settings: { mode: 'crash' } }, context(), 'test-worker').then(
      () => 'resolved',
      (error: unknown) => error,
    );
    // Any report of the error would come within this time.
    await sleep(300);
    return { error, windowErrors };
  });
  expect(result.error).toEqual(unknown);
  expect(result.windowErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});
