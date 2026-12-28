// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The engine worker (story E2-28): it loads the Studio SDK's WebAssembly module and the printer SDK's, and serves
 * today's adapter's document methods and the print to the page (`loadPrinterSdk` in printer-sdk.ts). The worker lives
 * in the app because the editor package imports neither SDK; it passes the modules to the package's `serveEngine`.
 *
 * The worker compiles both modules, not the page (stories E2-29, E2-34 and E2-45a): it compiles each while it
 * downloads (`compileModule`, from its bytes where the browser cannot) and instantiates it, and gives `serveEngine` the
 * compiled `WebAssembly.Module` too. `serveEngine` makes the page's printer calls and a one-page plan once on the
 * printer module and posts it as soon as it is warm, without waiting for the Studio module, for the page to
 * instantiate for its printer calls; it makes the inline host's calls once on the Studio module and posts it in
 * `ready`, for the page to instantiate as its inline host. A print renders and plans its pages here, with both.
 *
 * PDF and La Poste imports run in the Studio SDK's PDF module (story E2-38), which holds the PDF reader the Studio
 * module no longer does. Only this worker loads it, and only on the first import (`loadPdf`): its module is fetched
 * then. Each call runs in a worker of its own, nested in this one, with an instance of its own (story E3-51): the
 * SDK's importer (`createPdfImporter` of `@makersbrain/studio-sdk/pdf`) starts it on `@makersbrain/studio-sdk/pdf/worker`,
 * which Vite bundles as a worker chunk, posts it the module this worker compiled, and terminates it once the call is
 * answered, cancelled or past the importer's time limit. A PDF that exhausts the module's memory costs that worker, not
 * this one: it is refused with `pdf.too_large`, and the next import starts clean. The importer's code is part of this
 * worker: WebKit keeps the failure of a dynamic `import()` for the worker's life, so a chunk imported on first use
 * would fail every later import once the first failed offline, while a fetch that failed, or a worker that could not
 * start, is simply tried again on the next import. The service worker precaches the worker chunk, a few kilobytes,
 * with the engine (vite.config.ts), but not the module, which it caches on the first import (question 11 of the E2
 * stories).
 *
 * The worker alone reads `.mbs` packages (story E3-17), and checks the reader's browser floor when it starts: its
 * `DecompressionStream` must refuse bytes after a final deflate block (`checkDeflateFloor`). The check runs once, and
 * the reader's `openPackage` awaits it before it opens a package.
 */
import { createPdfImporter, type PdfWorker } from '@makersbrain/studio-sdk/pdf';
import initStudio, * as studio from '@makersbrain/studio-sdk/web';
import initPrinters, * as printers from '@makersbrain/printer-sdk/web';
// The worker of one PDF call, as a module worker of the build's own (a chunk Vite bundles, served from this origin).
import PdfCallWorker from '@makersbrain/studio-sdk/pdf/worker?worker';
// The modules the glue would fetch itself; vite.config.ts names them, since the package exports no path to them.
import studioModuleUrl from '@makersbrain/studio-sdk/module.wasm?url';
import pdfModuleUrl from '@makersbrain/studio-sdk/pdf/module.wasm?url';
import printerModuleUrl from '@makersbrain/printer-sdk/module.wasm?url';
import { checkDeflateFloor, compileModule, serveEngine } from '@makersbrain/studio-editor/engine';

// It never rejects: a browser that fails the check cannot open packages.
checkDeflateFloor().catch(() => undefined);

serveEngine(
  async () => {
    const module = await compileModule(fetch(studioModuleUrl));
    const { memory } = await initStudio({ module_or_path: module });
    // The bytes of the Studio module's memory, for tests/browser/engine-store.spec.ts (test mode only, story E2-47).
    if (import.meta.env.MODE === 'test')
      (self as unknown as { __mbStudioMemory?: () => number }).__mbStudioMemory = () => memory.buffer.byteLength;
    // The warm-up's calls are reported too, before `ready`.
    return { studio: import.meta.env.MODE === 'test' ? reported(studio) : studio, module, loadPdf };
  },
  undefined,
  // Called at once: the printer module loads beside the Studio module, and goes to the page as soon as it is warm.
  async () => {
    const module = await compileModule(fetch(printerModuleUrl));
    await initPrinters({ module_or_path: module });
    return { printers: import.meta.env.MODE === 'test' ? reported(printers) : printers, module };
  },
);

/**
 * Fetches and compiles the PDF module, for the first import, and gives the importer that runs each call in a worker of
 * its own (story E3-51). `serveEngine` keeps what it gives, and calls it again for the next import where it failed: the
 * module is compiled before the importer is made, so a fetch that failed fails this load, not an importer kept after it.
 */
async function loadPdf() {
  const importer = createPdfImporter({ module: await compileModule(fetch(pdfModuleUrl)), startWorker: startPdfWorker });
  return import.meta.env.MODE === 'test' ? reported(importer, false) : importer;
}

/**
 * Starts the worker of one PDF call. In test mode it posts `start` and `terminate` to the page as the importer starts
 * and terminates it, for tests/browser/engine-worker.spec.ts to read in `window.__mbPerf.pdfWorkers`; the call
 * `mb-test-trap` names gets the answer the worker gives where its instance traps as `trapNext` makes a module trap (an
 * `unreachable` trap, which the importer refuses as memory) instead of running, once; and the call `mb-test-hold` names
 * never reaches its worker, once, so that it waits until it is cancelled or past the time limit.
 */
function startPdfWorker(): PdfWorker {
  const worker = new PdfCallWorker();
  if (import.meta.env.MODE !== 'test') return worker;
  self.postMessage({ type: 'mb-perf-pdf-worker', event: 'start' });
  return {
    postMessage(message: { call?: unknown } | null, transfer: Transferable[]) {
      const call = message?.call;
      if (call !== undefined && call === holdOn) {
        holdOn = undefined;
      } else if (call !== undefined && call === trapOn) {
        trapOn = undefined;
        worker.dispatchEvent(new MessageEvent('message', { data: { kind: 'trap', memory: true } }));
      } else {
        worker.postMessage(message, transfer);
      }
    },
    terminate() {
      self.postMessage({ type: 'mb-perf-pdf-worker', event: 'terminate' });
      worker.terminate();
    },
    addEventListener: (type, listener) => worker.addEventListener(type, listener),
  };
}

/**
 * The module function that traps the next time it is called, and the PDF call that never reaches its worker (test mode
 * only): `mb-test-trap` and `mb-test-hold` name them.
 */
let trapOn: string | undefined;
let holdOn: string | undefined;
if (import.meta.env.MODE === 'test')
  self.addEventListener('message', ({ data }: MessageEvent<{ type?: unknown; name?: unknown } | null>) => {
    if (data?.type === 'mb-test-trap' && typeof data.name === 'string') trapOn = data.name;
    if (data?.type === 'mb-test-hold' && typeof data.name === 'string') holdOn = data.name;
  });

/**
 * The module, with each function the worker calls posted to the page by name as the call starts (test mode only),
 * for tests/browser/engine-worker.spec.ts to read in `window.__mbPerf.worker`: which calls ran here, and in what order.
 * Each post also gives the characters of the call's text arguments, the JSON that enters WebAssembly (story E2-35).
 * Where `trap` is true, the function `trapOn` names throws the error a trap throws instead of running, once; the PDF
 * importer's calls trap in their own worker instead (`startPdfWorker`).
 */
function reported<T extends object>(module: T, trap = true): T {
  const entries = Object.entries(module).map(([name, value]) => [
    name,
    typeof value === 'function'
      ? (...args: unknown[]) => {
          const json = args.reduce((total: number, arg) => total + (typeof arg === 'string' ? arg.length : 0), 0);
          self.postMessage({ type: 'mb-perf-worker-call', name, json });
          if (trap && name === trapOn) {
            trapOn = undefined;
            throw new WebAssembly.RuntimeError('unreachable');
          }
          return (value as (...input: unknown[]) => unknown)(...args);
        }
      : value,
  ]);
  return Object.fromEntries(entries) as T;
}
