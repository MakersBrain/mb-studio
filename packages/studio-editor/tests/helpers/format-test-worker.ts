// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The format worker of tests/browser/format-worker.spec.ts at the repository's root (story E5-07). It serves
 * `test-worker`, an adapter written for the spec, as each format worker entry in `src/formats/workers/` serves its
 * adapter. The PWA's dev server serves it, and the modules it imports, from source.
 *
 * What a call does depends on `options.settings.mode`:
 * - `echo`: the file comes back. `open` gives one resource of its bytes, as a `Blob` made here; `import` gives them as
 *   bytes, which the worker keeps, and a notice `test.file` whose message is the file's name and type as they arrived.
 * - `transferred`: a notice `test.transferred` if the bytes the last `echo` import returned are detached here, so the
 *   worker gave them up instead of copying them, or else `test.copied`.
 * - `progress`: five rising progress messages, a few milliseconds apart, then the file as `echo` gives it.
 * - `fail`: rejects with the `EngineError` of `format.too_large`. `throw`: throws an `Error` that names the file.
 * - `crash`: throws an error that nothing catches, outside the call, which ends the worker with an `error` event.
 *   Its message names the file.
 * - `wait`: posts progress until its signal fires, then stops: it answers the cancel.
 * - `spin`: posts progress from a loop that never yields for ten seconds, so it never reads the cancel, as a
 *   synchronous parse would not. It also posts a heartbeat on the `format-test-worker` broadcast channel, which goes
 *   on for as long as the loop runs, even once the stub stopped listening to the worker.
 */
import type { OpenResult, ReadOptions, WorkerFormatContext } from '../../src/formats/format-adapter.js';
import { formatError } from '../../src/formats/format-errors.js';
import { installFormatWorker } from '../../src/formats/format-worker.js';

const hash = 'a'.repeat(64);
let kept: Uint8Array | undefined;

const fileNotice = (file: File) => ({
  version: 1 as const,
  code: 'test.file',
  message: `${file.name} ${file.type} ${String(file instanceof File)}`,
});
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Runs the mode's steps that do not depend on the method. */
async function prepare(file: File, { settings }: ReadOptions, call: WorkerFormatContext) {
  switch (settings?.mode) {
    case 'progress':
      for (let done = 1; done <= 5; done++) {
        call.onProgress?.({ done, total: 5 });
        await pause(5);
      }
      return;
    case 'fail':
      throw formatError('format.too_large');
    case 'throw':
      throw new Error(`Cannot read ${file.name}`);
    case 'crash':
      setTimeout(() => {
        throw new Error(`Cannot read ${file.name}`);
      });
      return new Promise<never>(() => undefined);
    case 'wait':
      for (let done = 0; !call.signal?.aborted; done++) {
        call.onProgress?.({ done, total: 1_000_000 });
        await pause(10);
      }
      throw new Error('stopped');
    case 'spin': {
      const heartbeat = new BroadcastChannel('format-test-worker');
      const end = performance.now() + 10_000;
      let done = 0;
      let posted = 0;
      while (performance.now() < end)
        if (performance.now() - posted >= 10) {
          posted = performance.now();
          call.onProgress?.({ done: ++done, total: 1_000_000 });
          heartbeat.postMessage(done);
        }
      heartbeat.close();
      return;
    }
  }
}

installFormatWorker({
  id: 'test-worker',
  async open(file, options, call): Promise<OpenResult> {
    await prepare(file, options, call);
    const bytes = new Uint8Array(await file.arrayBuffer());
    return {
      document: {
        format: 'makersbrain.studio',
        version: 6,
        id: 'doc',
        title: 'Test',
        createdAt: '2026-12-27T00:00:00Z',
        modifiedAt: '2026-12-27T00:00:00Z',
        pages: [{ id: 'page', size: { width: 85_000, height: 55_000 }, elements: [] }],
        resources: [{ sha256: hash, mediaType: 'text/plain', byteLength: bytes.length }],
        outputs: [],
      },
      blobs: new Map([[hash, new Blob([bytes], { type: 'text/plain' })]]),
      fidelity: 'editable',
      notices: [fileNotice(file)],
    };
  },
  async import(file, options, call) {
    if (options.settings?.mode === 'transferred') {
      const code = kept && kept.buffer.byteLength === 0 ? 'test.transferred' : 'test.copied';
      return { pages: [], resources: [], fidelity: 'editable', notices: [{ version: 1, code, message: code }] };
    }
    await prepare(file, options, call);
    kept = new Uint8Array(await file.arrayBuffer());
    return {
      pages: [],
      resources: [{ resource: { sha256: hash, mediaType: 'text/plain', byteLength: kept.length }, bytes: kept }],
      fidelity: 'editable',
      notices: [fileNotice(file)],
    };
  },
});
