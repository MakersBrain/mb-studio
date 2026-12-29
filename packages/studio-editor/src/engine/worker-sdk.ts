// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The engine in a worker (stories E2-28 and E3-21b), each module in its host (stories E2-34 and E2-45a). `serveEngine`
 * runs in the engine worker: it serves the `Engine`'s worker methods over the Studio module its host loads there, the
 * PDF module and the printer module's plan (`createModuleMethods`), under the `Engine`'s names (`WORKER_TABLE`), over
 * the dispatcher of `host.ts`. `createWorkerSdk` runs on the page: it makes the editor's `Engine`
 * (`createEditorEngine`), whose worker methods call the worker through the host client and whose synchronous methods
 * call the page's inline host, and the adapter over it (`BrowserSdk`, `createStudioMethods` and `createPrintMethods`),
 * whose printer methods (`executePlan`, `statusPlan`, `parseStatus`, `mediaPresets`, `printerDefinitions`,
 * `printerBuildInfo`) are the page's own, of its instance of the printer module (`PageSdk`). A print runs in the worker,
 * which holds both modules: it renders each page and plans the pages, so the pages never cross, and transfers the
 * plan's writes to the page; the page sends the job in parts (`createPlanPrint`). The engine's `buildInfo` is the
 * Studio module's, as the worker reports it in `ready`. The host loads the modules, because this package depends on
 * neither SDK (E0-16).
 *
 * The worker compiles each module once (stories E2-29 and E2-45a). It compiles the printer module beside the Studio
 * module, makes the page's printer calls and a one-page plan on it (`warmUpPrinterMethods`), and posts it in a message
 * of its own (`EnginePrinterModule`) as soon as it is warm, apart from `ready`, which does not wait for it. It makes
 * the inline host's calls once on the Studio module (`createInlineHost`) and posts it in `ready`. `startWorkerSdk`
 * hands both to the page, which instantiates them, the first for its printer methods, the second as the inline host,
 * and compiles neither. Where the printer module's message comes without it, or the worker could not start or stopped
 * before it came, the page compiles the printer module itself; where `ready` carries no Studio module, the page has no
 * inline host.
 *
 * PDF and La Poste imports run in the Studio SDK's PDF module (story E2-38), which only the worker loads, on the first
 * import (`EngineModules.loadPdf`): the page never fetches it, and neither does a worker before its first import. Each
 * call runs in a worker nested in the engine worker, with an instance of its own (story E3-51).
 *
 * What crosses, besides the arguments and results the method table types:
 *
 * - **Proxies.** The arguments are plain data, as the table types them, but an argument held in Svelte state (`$state`)
 *   is a proxy, which `postMessage` cannot clone: the page copies the arguments into plain arrays and objects first.
 * - **Errors.** Every method rejects with an `EngineError` only: the module's own, with its fixed message (story E2-36),
 *   the printer module's for a print's plan, and the host's `engine.cancelled`, `engine.crashed` and `engine.unknown`.
 *   The adapter on the page throws them again as the editor's call sites read them (`adapterError`). Before story
 *   E3-21b the v5 adapter ran in the worker, and its errors crossed under codes that named their kind (`v5.*`).
 * - **Cancellation** (story E2-30). Each method takes a last `EngineCall` (`CALL_PARAMETERS`), which stays on the page:
 *   its `signal` cancels the host call, so a stale call still queued never reaches the module, and the page's promise
 *   rejects at once. A long job is a loop of such calls on the page (a chunk of a batch PDF, of a zone batch or of a
 *   print each), so whatever the page asks for while a chunk runs is queued before the next chunk. A cancelled call may
 *   never have run, so the resources it put are put again by the next call that needs them.
 * - **Resources**, once each (stories E2-31 and E2-35, `resource-store.ts`). A call posts its documents with the data
 *   of each resource and embedded font the worker already holds emptied, and a resource it does not hold yet beside
 *   them, once; a La Poste PDF of 64 KiB or more goes once too, for the inspection and every slot. The worker puts each
 *   resource into the Studio module's store once (`putResource`), which hashes it once, and calls the module with the
 *   documents as they came, their data empty: the module reads it from its store. A materialized record comes back
 *   without the template's artwork, which the page writes back. A call that names a resource the worker lacks fails
 *   with `resource.missing` before the module runs, and so does a call whose module answers `resource.missing`; the
 *   page sends the call again once, with the resources it names; still missing, it fails with `engine.unknown`. The
 *   module's `resource.missing` for data the page did not empty is the document's own, which the page passes on
 *   without a retry. A new worker (below) starts with an empty store and the page with an empty set of what it holds,
 *   so each resource goes to it again with the first call that needs it. `retainResources` (story E2-47) keeps in the
 *   module's store only the hashes it lists; once the module has, the worker forgets the keys it dropped and answers
 *   them, and the page forgets them too, so the next call that names one puts it again.
 * - **Crashes** (story E2-32). A worker that throws an error it does not catch, whose module traps, or that is
 *   terminated stops for good: the page fails every call pending there with `engine.crashed` ("The label engine
 *   stopped. Try again."), and the next call starts a new worker the way the first one started (`startWorker`).
 */
import {
  boundDocument,
  CALL_PARAMETERS,
  WORKER_TABLE,
  type TableMethod,
  type TableMethods,
  type TableParameters,
  type WorkerMethods,
} from './engine-methods.js';
import { createEditorEngine, type InlineCalls } from './editor-engine.js';
import { crashedError, isEngineError, type EngineCall, type EngineError, type EnginePrinterModule } from './engine.js';
import {
  cancelledError,
  createHostClient,
  isTrap,
  serveHost,
  unknownError,
  type HostClient,
  type HostDispatcher,
  type HostEndpoint,
  type HostCallContext,
  type HostHandlers,
} from './host.js';
import { createInlineHost } from './inline-host.js';
import { createModuleMethods, type PdfEngineModule } from './module-engine.js';
import { createPackageMethods, packageClosedError, type PackageMethods } from './package-host.js';
import {
  createResourceSender,
  createResourceStore,
  RESOURCE_MISSING,
  resourceMissingError,
  type ReceivedCall,
  type ResourceSender,
  type WireResource,
  type WireResources,
} from './resource-store.js';
import {
  createCanonicalValidator,
  createPrinterMethods,
  createPrintMethods,
  createStudioMethods,
  parseBuildInfo,
  warmUpPrinterMethods,
  type AdapterOptions,
  type BrowserSdk,
  type PagePlanner,
  type PrinterMethods,
  type PrinterSdkWasm,
  type PdfSdkWasm,
  type SdkBuildInfo,
  type StudioSdkWasm,
} from './printer-sdk-adapter.js';
import { PrinterModuleError } from './printer-error.js';

// ---------------------------------------------------------------------------------------------------------------
// Arguments

/**
 * What a call of the table posts: the arguments as plain data, and beside them the resources the arguments share with
 * the worker's store. What it answers: the result, the resources it shares back, and for `retainResources` the keys
 * the worker dropped (story E2-47).
 */
type WireMethods = {
  [M in TableMethod]: {
    args: [args: TableMethods[M]['args'], resources: WireResources];
    result: [result: TableMethods[M]['result'], shared: WireResource[], dropped?: string[]];
  };
};

const isPlainObject = (value: object): value is Record<string, unknown> => {
  const prototype = Object.getPrototypeOf(value) as unknown;
  return prototype === Object.prototype || prototype === null;
};

/**
 * The page's copy of a call's arguments, for the structured clone: plain arrays and objects, read through any proxy.
 * Other values are left to the clone, which copies bytes and dates; the arguments are plain data, as the method table
 * types them.
 */
function plainCopy(value: unknown): unknown {
  if (typeof value !== 'object' || value === null) return value;
  if (Array.isArray(value)) return value.map(plainCopy);
  if (!isPlainObject(value)) return value;
  const copy: Record<string, unknown> = {};
  for (const key of Object.keys(value)) copy[key] = plainCopy(value[key]);
  return copy;
}

// ---------------------------------------------------------------------------------------------------------------
// Worker and page

const isPrinterModule = (value: unknown): value is EnginePrinterModule =>
  typeof value === 'object' && value !== null && (value as { type?: unknown }).type === 'printer-module';

/** The `EngineError` the worker answers with for `error`: an `EngineError` as it is, anything else `engine.unknown`. */
const engineError = (error: unknown): EngineError => (isEngineError(error) ? error : unknownError());

/**
 * What the engine worker's `load` gives (story E2-34): the functions of its instance of the Studio module, and, where
 * it compiled the module itself (story E2-29), that `WebAssembly.Module`, which `ready` posts for the page to
 * instantiate as the inline host. It also gives how to load the PDF module (story E2-38), which `serveEngine` calls
 * only once a PDF or La Poste import needs it.
 */
export interface EngineModules {
  studio: StudioSdkWasm;
  /** The compiled Studio module. */
  module?: WebAssembly.Module;
  /**
   * Fetches and compiles the PDF module, and gives its importer, which runs each call in a worker of its own (story
   * E3-51). `serveEngine` calls it on the first import and keeps what it gives for the later ones; after a load that
   * failed, the next import calls it again.
   */
  loadPdf?: () => Promise<PdfSdkWasm>;
  /**
   * Check the package reader's browser floor before each open (story E3-23, `createPackageMethods`): true unless a
   * test in Node, whose `DecompressionStream` cannot pass it, says otherwise.
   */
  checkPackageFloor?: boolean;
}

/**
 * What the engine worker's `loadPrinters` gives (story E2-45a): the functions of its instance of the printer module,
 * and the compiled `WebAssembly.Module`, which the worker posts for the page to instantiate for its printer methods.
 */
export interface PrinterModules {
  printers: PrinterSdkWasm;
  /** The compiled printer module. */
  module?: WebAssembly.Module;
}

/**
 * Compiles the module a fetch gives, as the wasm-bindgen glue's `init()` does: while it downloads where the browser
 * can (`compileStreaming`), and from its bytes where `compileStreaming` is missing (Safari before 15) or refuses a
 * response the server did not send as `application/wasm`. A module sent as `application/wasm` that does not compile
 * fails as it is; so does a fetch that did not succeed.
 */
export async function compileModule(source: Response | PromiseLike<Response>): Promise<WebAssembly.Module> {
  const response = await source;
  if (!response.ok)
    throw new Error(`failed to fetch Wasm: ${response.status} ${response.statusText} fetching '${response.url}'`);
  if (typeof WebAssembly.compileStreaming === 'function')
    try {
      return await WebAssembly.compileStreaming(response.clone());
    } catch (error) {
      if (response.headers.get('Content-Type') === 'application/wasm') throw error;
    }
  return WebAssembly.compile(await response.arrayBuffer());
}

/**
 * Makes the calls the inline host makes on its own instance once, in the worker, before the module is posted: V8
 * compiles each WebAssembly function on its first call and keeps the code in the module, so the page instantiates a
 * module whose functions are compiled already, and its first calls do not stall it (spike S3). The inline host makes
 * its calls as it starts (`createInlineHost`): `buildInfo`, and `evaluate` (story E2-39) on templates that run every
 * transform and a failure; E4 adds `measureText` there. A call that fails has compiled what it ran all the same.
 */
function warmUp(studio: StudioSdkWasm): void {
  try {
    createInlineHost(studio);
  } catch {
    // What the call ran is compiled all the same.
  }
}

/** A `resource.missing` the module threw, and the `sha256` of the resource its field names in the call's JSON. */
interface ModuleMissing {
  error: EngineError;
  sha256: string | undefined;
}

/**
 * The `sha256` of the resource whose data `field` (a JSON pointer) names in one of the JSON texts of `args`, or in the
 * UTF-8 bytes of one, as the module's functions take their document (story E3-04).
 */
function sha256Named(args: unknown[], field: string | undefined): string | undefined {
  const steps = field
    ?.split('/')
    .slice(1, -1)
    .map((step) => step.replaceAll('~1', '/').replaceAll('~0', '~'));
  if (!steps) return undefined;
  for (const arg of args) {
    let value: unknown;
    try {
      if (typeof arg === 'string') value = JSON.parse(arg);
      else if (arg instanceof Uint8Array) value = JSON.parse(new TextDecoder().decode(arg));
      else continue;
    } catch {
      continue;
    }
    for (const step of steps) value = typeof value === 'object' && value !== null ? (value as never)[step] : undefined;
    const sha256 = (value as { sha256?: unknown } | undefined)?.sha256;
    if (typeof sha256 === 'string') return sha256;
  }
  return undefined;
}

/**
 * Whether `error`, a `resource.missing`, is the worker's: it has no field (a path too long to name) or names the path
 * of data the call shared.
 */
function sharedField(shared: readonly WireResource[], error: EngineError): boolean {
  const field = error.details?.field;
  return field === undefined || shared.some(({ path }) => resourceMissingError(path).details?.field === field);
}

/**
 * The functions of `module`, each of which keeps the `resource.missing` it throws (story E2-35), for `take`: the page
 * retries only on the code, so the watch wraps the module itself, where the error is still the module's plain wire
 * error with the field of the JSON it was given.
 */
function missingWatch<T extends object>(module: T): { module: T; take(): ModuleMissing | undefined } {
  let missing: ModuleMissing | undefined;
  const entries = Object.entries(module).map(([name, value]) => [
    name,
    typeof value === 'function'
      ? (...args: unknown[]) => {
          try {
            return (value as (...input: unknown[]) => unknown)(...args);
          } catch (error) {
            if (isEngineError(error) && error.code === RESOURCE_MISSING)
              missing ??= { error, sha256: sha256Named(args, error.details?.field) };
            throw error;
          }
        }
      : value,
  ]);
  return {
    module: Object.fromEntries(entries) as T,
    take() {
      const taken = missing;
      missing = undefined;
      return taken;
    },
  };
}

/**
 * The trap of a module whose functions `guard` wraps: once one of them traps, the guard keeps the error, and every
 * later call of any of them throws `engine.crashed` without running. A trap is caught where the function returns.
 */
interface TrapGuard {
  readonly trap: unknown;
  readonly trapped: boolean;
  guard<T extends object>(module: T): T;
  /** Counts `error` as a trap where it is one, though no guarded function threw it (a method ran out of stack). */
  note(error: unknown): void;
}
function trapGuard(): TrapGuard {
  let trapped = false;
  let trap: unknown;
  const caught = (error: unknown) => {
    if (!trapped && isTrap(error)) [trapped, trap] = [true, error];
    return error;
  };
  return {
    get trap() {
      return trap;
    },
    get trapped() {
      return trapped;
    },
    note: caught,
    guard(module) {
      const entries = Object.entries(module).map(([name, value]) => [
        name,
        typeof value === 'function'
          ? (...args: unknown[]) => {
              if (trapped) throw crashedError();
              let result: unknown;
              try {
                result = (value as (...input: unknown[]) => unknown)(...args);
              } catch (error) {
                throw caught(error);
              }
              return result instanceof Promise
                ? result.catch((error: unknown) => {
                    throw caught(error);
                  })
                : result;
            }
          : value,
      ]);
      return Object.fromEntries(entries) as typeof module;
    },
  };
}

/**
 * Loads the printer module for the worker's prints, warms it up, and posts it to the page (story E2-45a): `load`
 * gives its functions, with its `WebAssembly.Module` where it compiled it. The worker makes the page's printer calls
 * and a one-page plan once on it (`warmUpPrinterMethods`), so the module it posts carries their compiled code, then
 * posts it (`EnginePrinterModule`). Where it could not load the module, a warm-up call trapped, or the module cannot be
 * posted, it posts the message without the module, and the page compiles its own. Resolves with the guarded functions
 * the prints call, or rejects with the `EngineError` every print then fails with.
 */
async function startPrinters(
  load: () => PrinterModules | Promise<PrinterModules>,
  guard: TrapGuard,
  post: (message: EnginePrinterModule) => void,
): Promise<PrinterSdkWasm> {
  let loaded: PrinterModules;
  try {
    loaded = await load();
    // Its own guard: a trap in the warm-up fails the prints, not the Studio module's calls.
    const warm = trapGuard();
    await warmUpPrinterMethods(createPrinterMethods(warm.guard(loaded.printers)), { plan: true });
    if (warm.trapped) throw warm.trap;
  } catch (error) {
    post({ type: 'printer-module' });
    throw engineError(error);
  }
  const module = loaded.module instanceof WebAssembly.Module ? loaded.module : undefined;
  try {
    post({ type: 'printer-module', ...(module && { module }) });
  } catch {
    // The module cannot be posted from here: the page compiles its own.
    post({ type: 'printer-module' });
  }
  return guard.guard(loaded.printers);
}

/**
 * Serves the engine in the engine worker. `load` returns the Studio module once its `init()` has run, with its
 * `WebAssembly.Module` where it compiled it (`EngineModules`, stories E2-29 and E2-34): then the worker makes the
 * inline host's calls once (`warmUp`) and posts that module in `ready`, for the page to instantiate as the inline host
 * instead of compiling it. `ready` reports the Studio module's build. `serveEngine` listens before it is called, so a
 * call the page posts meanwhile waits in the queue. If `load` fails, every call fails with its error (an
 * `engine.unknown` for anything but an `EngineError`). `endpoint` is the worker's global scope unless a test passes a
 * port.
 *
 * `loadPrinters` loads the printer module the prints plan with (story E2-45a, `PrinterModules`). `serveEngine` calls it
 * at once, beside `load`, and posts the module, warm, as soon as it is (`startPrinters`), without waiting for the
 * Studio module, and `ready` does not wait for it: a print that comes first waits for the module. Without
 * `loadPrinters`, or where it fails, the message carries no module, and every print fails with the load's error (an
 * `engine.unknown` without `loadPrinters`); the other calls are served as before.
 *
 * A call in which the module traps fails with `engine.crashed` (story E2-32), and so does every later call, without
 * touching the module: the page then replaces the worker. A trap in the warm-up fails the start with the trap's
 * error, as a module that could not load does, so the page does not replace that worker again and again. The PDF
 * module, loaded on the first import (`EngineModules.loadPdf`, story E2-38), runs each call in a worker and an instance
 * of its own (story E3-51), whose trap its importer answers as a wire error (`pdf.too_large` for memory, `pdf.invalid`
 * otherwise): it never stops this worker, and the next import starts clean. Its functions are guarded all the same, so
 * that an import after a trap of the Studio module fails with `engine.crashed` as every call does. Each method is given
 * the host's signal, so a cancelled import terminates the call's worker.
 */
export function serveEngine(
  load: () => EngineModules | Promise<EngineModules>,
  endpoint: HostEndpoint = globalThis as unknown as HostEndpoint,
  loadPrinters?: () => PrinterModules | Promise<PrinterModules>,
): HostDispatcher {
  const guard = trapGuard();
  // Started before the Studio module loads, and apart from it: its message goes as soon as the printer module is warm,
  // before or after `ready`, which does not wait for it. Without a loader the message goes at once, without a module,
  // so that the page compiles its own. A dispatcher closed meanwhile posts nothing.
  let closed = false;
  const postPrinters = (message: EnginePrinterModule) => {
    if (!closed) endpoint.postMessage(message, []);
  };
  const printerSide: Promise<PrinterSdkWasm> = loadPrinters
    ? startPrinters(loadPrinters, guard, postPrinters)
    : Promise.reject(unknownError());
  if (!loadPrinters) postPrinters({ type: 'printer-module' });
  // Read by the prints.
  printerSide.catch(() => undefined);
  // The plan of a batch's blank pages, once the printer module is warm: a print that comes sooner waits for it.
  const printerPlanner: Promise<PagePlanner> = printerSide.then(createPrinterMethods, (error: unknown) => {
    throw engineError(error);
  });
  printerPlanner.catch(() => undefined);
  const dispatcher = serveHost<WireMethods, SdkBuildInfo>(endpoint, async () => {
    let loaded: EngineModules;
    try {
      loaded = await load();
    } catch (error) {
      throw engineError(error);
    }
    const module = loaded.module instanceof WebAssembly.Module ? loaded.module : undefined;
    // The Studio module keeps the resource store (story E2-35); the PDF module reads no document and has none: a La
    // Poste PDF that calls share stays in the bytes the worker keeps itself.
    const watch = missingWatch(loaded.studio);
    const studio = guard.guard(watch.module);
    const store = createResourceStore(studio);
    const { loadPdf } = loaded;
    // The PDF module, once an import has loaded it; a load that failed is forgotten, so the next import tries again.
    let pdf: Promise<PdfEngineModule> | undefined;
    const pdfModule =
      loadPdf &&
      (() =>
        (pdf ??= loadPdf().then(
          (functions) => guard.guard(functions),
          (error: unknown) => {
            pdf = undefined;
            throw error;
          },
        )));
    const buildInfo = parseBuildInfo(studio.buildInfo());
    const moduleMethods = createModuleMethods(studio, { loadPdf: pdfModule, printers: () => printerSide });
    const methods: WorkerMethods = {
      // The print renders with the Studio module and plans with the printer module, both here (stories E2-45a and
      // E3-05), with the printer module's own errors.
      ...moduleMethods,
      // The worker alone reads and writes `.mbs` packages (story E3-23), validating `document.json` with this module.
      ...createPackageMethods((json) => moduleMethods.validate(json, { container: 'package' }), {
        checkFloor: loaded.checkPackageFloor,
      }),
      validateCanonical: createCanonicalValidator(studio),
      // The printer module's own error, as its wire error.
      async planPages(...args) {
        const planner = await printerPlanner;
        try {
          return await planner.planPages(...args);
        } catch (error) {
          throw error instanceof PrinterModuleError ? error.wire : error;
        }
      },
    };
    if (module) warmUp(studio);
    if (guard.trapped) throw engineError(guard.trap);
    const handler =
      (method: TableMethod) =>
      async ([args, resources]: [readonly unknown[], WireResources], { signal }: HostCallContext): Promise<unknown> => {
        if (guard.trapped) throw crashedError();
        let received: ReceivedCall;
        try {
          // Rejects with `resource.missing`, an `EngineError` the host passes on as it is. The host runs one handler at a
          // time, so no other call puts or reads the store while this one awaits a hash.
          received = await store.receive(args, resources);
        } catch (error) {
          // The module trapped while it stored a resource.
          if (guard.trapped) throw crashedError();
          throw error;
        }
        let value: unknown;
        watch.take();
        try {
          const call = methods[method] as (...input: unknown[]) => Promise<unknown>;
          // The host's signal in the place of the page's `EngineCall`, which stays on the page: an import passes it on
          // to the PDF module's importer, which terminates the call's worker (story E3-51). A call that left out
          // optional arguments before it crosses without them, so they are padded with `undefined` up to that place.
          const index = Object.hasOwn(CALL_PARAMETERS, method)
            ? CALL_PARAMETERS[method as keyof typeof CALL_PARAMETERS]
            : undefined;
          value = await (index === undefined
            ? call(...args)
            : call(...Array.from({ length: index }, (_, at) => args[at]), { signal }));
        } catch (error) {
          // A method may have thrown the trap from a call that the guard does not wrap: count it.
          guard.note(error);
          if (guard.trapped) throw crashedError();
          // The module lacks a resource the call left to its store: the page puts the call's resources again, under
          // new keys, as for the worker's own. Any other is the document's own error, passed on as it is.
          const missing = watch.take();
          if (!missing) throw engineError(error);
          throw store.missing(received, missing.sha256) ?? missing.error;
        }
        // The module kept only the list (story E2-47): the worker forgets what it dropped, and tells the page.
        if (method === 'retainResources') return [value, [], store.retain(new Set(args[0] as readonly string[]))];
        return [value, store.strip(value, received)];
      };
    const handlers = Object.fromEntries(WORKER_TABLE.map((method) => [method, handler(method)]));
    return { buildInfo, module, handlers: handlers as unknown as HostHandlers<WireMethods> };
  });
  return {
    close() {
      closed = true;
      dispatcher.close();
    },
  };
}

/** The side of the engine worker the page uses: a `Worker`, or a port in tests. */
export interface EngineWorkerEndpoint extends HostEndpoint {
  /** `error`: the worker could not load or start, or later threw an error it did not catch. */
  addEventListener(type: 'message' | 'messageerror' | 'error', listener: (event: MessageEvent) => void): void;
  removeEventListener(type: 'message' | 'messageerror' | 'error', listener: (event: MessageEvent) => void): void;
  /** Stops the worker, once the page has given it up. A port in tests may have none. */
  terminate?(): void;
}

/** What `createWorkerSdk` takes: the adapter's options, and how to start a worker that replaces one that stopped. */
export interface WorkerSdkOptions extends AdapterOptions {
  /**
   * Starts a new engine worker, the same way as the first (story E2-32). Given it, the call after a worker stopped
   * runs in a new one; without it, every later call fails as the pending calls did.
   */
  startWorker?: () => EngineWorkerEndpoint;
}

/** Workers replaced as soon as a call needs one, after they stopped with no call answered in between. */
const QUICK_RESTARTS = 3;
/** Past those, the least time between two worker starts, in milliseconds; a call meanwhile fails at once. */
const RESTART_INTERVAL_MS = 5_000;

/** One engine worker as the page sees it: its host client, the resources it holds, and why it stopped. */
interface Connection {
  endpoint: EngineWorkerEndpoint;
  client: HostClient<WireMethods, SdkBuildInfo>;
  resources: ResourceSender;
  /** The error of every call to the worker once it stopped. */
  stopped?: EngineError;
  /** Stops listening to the worker. */
  release(): void;
}

/**
 * The methods whose byte arguments of 64 KiB or more are shared with the worker's store: the La Poste PDF, which the
 * workflow passes to the inspection and then to the import of a slot it no longer keeps. A one-off import
 * (`importPdf`) is copied, as the store would keep it for nothing.
 */
const SHARED_BYTES = new Set<TableMethod>(['importLaPoste']);

/** The imports (story E3-05), whose PDF crosses cut at the 16 MiB the PDF module reads (`boundDocument`). */
const PDF_METHODS: ReadonlySet<TableMethod> = new Set<TableMethod>(['importPdf', 'importLaPoste']);

/**
 * What the page holds of its own: the printer methods of its instance of the printer module (`createPrinterMethods`),
 * which plans nothing since story E2-45a, the Studio module's build, and its inline host, where it has one. A
 * `PrinterMethods` will do: its `planPages` is not used.
 */
export type PageSdk = Omit<PrinterMethods, 'planPages'> &
  Pick<BrowserSdk, 'buildInfo'> & {
    /** The page's inline host (`createInlineHost`, story E2-34). Absent: the page has none. */
    inline?: InlineCalls;
  };

/**
 * What the first engine worker posts, for the page to instantiate (stories E2-29 and E2-45a): each promise settles
 * once, and neither rejects.
 */
export interface PostedModules {
  /**
   * The printer module the worker posts once it has warmed it up, apart from `ready`: `undefined` where its message
   * has none, or where the worker could not start, stopped first, or posted a message the page could not read. The page
   * then compiles the module itself.
   */
  printers: Promise<WebAssembly.Module | undefined>;
  /**
   * Once the worker is ready: the Studio module `ready` posts, where it carries one, and the build it reports. Both
   * are absent where the worker could not start.
   */
  studio: Promise<{ module?: WebAssembly.Module; buildInfo?: SdkBuildInfo }>;
}

/**
 * The `BrowserSdk` the page uses, with its `Engine` (`engine`): the engine's worker methods call `serveEngine` in the
 * worker at `worker`, its synchronous methods `page`'s inline host, the printer methods and both builds are `page`'s,
 * and a print renders its pages in the worker and plans them there (story E2-34). `options` are the adapter's.
 *
 * Calls need not wait for the worker to start: it queues them. A worker stops (story E2-32) when it reports an `error`
 * (it threw an error it did not catch) or answers `engine.crashed` (its module trapped, `serveEngine`): the page
 * terminates it, and every call pending there, running or queued, fails with `engine.crashed`. An `error` before the
 * worker is ready means it could not start, and its calls fail with `engine.unknown`. With `startWorker`, the next
 * call starts a new worker, which holds no resource yet, so the page puts each again as a call needs it. The first
 * three workers that stop with no call answered in between are replaced at once; after that, one starts at most
 * every 5 seconds, and a call meanwhile fails with the stopped worker's error. A worker whose module failed to load
 * (`start-failed`) answers every call with that error, and is not replaced.
 *
 * The app uses `startWorkerSdk`, which makes `page` from the module the worker posts; `createWorkerSdk` serves tests
 * and hosts that need no compiled module from the worker.
 */
export function createWorkerSdk(
  worker: EngineWorkerEndpoint,
  page: PageSdk,
  options: WorkerSdkOptions = {},
): BrowserSdk {
  return connectWorker(worker, options).withPage(page);
}

/**
 * `createWorkerSdk` with the modules the first worker posts: `instantiate` makes the page's side from them, and is
 * called at once, so that the page can instantiate the printer module as soon as it comes, apart from `ready` (story
 * E2-45a). It gets the printer module, which the page instantiates for its printer methods and otherwise compiles
 * itself, and, once the worker is ready, the Studio module, which the page instantiates as its inline host (stories
 * E2-29 and E2-34) and otherwise goes without, with the build `ready` reports, absent where the worker could not start
 * (the app then shows it as unknown). Resolves once the page's methods are made; a worker that failed to start fails
 * the engine's calls and the prints as `createWorkerSdk` says, and the printer calls run on the page's own module.
 * Only the first worker's modules are used: a worker that replaces one that stopped (story E2-32) posts its own, which
 * the page ignores, as it keeps its instances.
 */
export async function startWorkerSdk(
  worker: EngineWorkerEndpoint,
  instantiate: (posted: PostedModules) => Promise<PageSdk>,
  options: WorkerSdkOptions = {},
): Promise<BrowserSdk> {
  const connection = connectWorker(worker, options);
  const studio = connection.ready.then(
    (ready) => ({
      ...(ready.module instanceof WebAssembly.Module && { module: ready.module }),
      buildInfo: ready.buildInfo,
    }),
    () => ({}),
  );
  return connection.withPage(await instantiate({ printers: connection.printers, studio }));
}

/**
 * The page's side of the engine workers: the first worker's `ready`, and the `BrowserSdk` made once the page's side is
 * there, whose engine calls go to the current worker, a new one where the last stopped.
 */
function connectWorker(worker: EngineWorkerEndpoint, options: WorkerSdkOptions) {
  const { startWorker, ...adapter } = options;
  // The first worker's printer module (story E2-45a); a later message, or one of a new worker, changes nothing.
  let postPrinters!: (module: WebAssembly.Module | undefined) => void;
  const printers = new Promise<WebAssembly.Module | undefined>((resolve) => (postPrinters = resolve));
  const onMessage = (event: MessageEvent) => {
    if (isPrinterModule(event.data))
      postPrinters(event.data.module instanceof WebAssembly.Module ? event.data.module : undefined);
  };
  // Workers that stopped since a call was last answered, and when the last one started.
  let stops = 0;
  let startedAt = 0;
  const stop = (connection: Connection, error: EngineError) => {
    if (connection.stopped) return;
    if (connection === first) postPrinters(undefined);
    connection.stopped = error;
    stops++;
    connection.release();
    connection.client.close(error);
    try {
      connection.endpoint.terminate?.();
    } catch {
      // Gone already.
    }
  };
  const connect = (endpoint: EngineWorkerEndpoint): Connection => {
    const client = createHostClient<WireMethods, SdkBuildInfo>(endpoint, { transferArguments: false });
    let started = false;
    const settled = () => {
      started = true;
    };
    client.ready.then(settled, settled);
    const onError = () => stop(connection, started ? crashedError() : unknownError());
    const connection: Connection = {
      endpoint,
      client,
      resources: createResourceSender(),
      release() {
        endpoint.removeEventListener('error', onError);
        endpoint.removeEventListener('message', onMessage);
      },
    };
    endpoint.addEventListener('error', onError);
    endpoint.addEventListener('message', onMessage);
    return connection;
  };
  let current = connect(worker);
  // `startWorkerSdk` makes the page's side from the first worker's modules only. The worker posts its printer module
  // apart from `ready`, before or after it; none comes where the worker could not start, stopped first, or posted a
  // message the page could not read.
  const first = current;
  const { ready } = current.client;
  const none = () => postPrinters(undefined);
  ready.catch(none);
  worker.addEventListener('messageerror', none);
  /** The worker a call goes to: the current one, or a new one where it stopped. Throws when none may start yet. */
  const live = (): Connection => {
    const { stopped } = current;
    if (!stopped || !startWorker) return current;
    if (stops > QUICK_RESTARTS && Date.now() - startedAt < RESTART_INTERVAL_MS) throw stopped;
    startedAt = Date.now();
    let endpoint: EngineWorkerEndpoint;
    try {
      endpoint = startWorker();
    } catch {
      stops++;
      throw unknownError();
    }
    return (current = connect(endpoint));
  };

  /**
   * Calls `method` in the current worker, or a new one where it stopped; with `pin`, in the worker `pin.connection`
   * names, or the current one where it names none, which `pin.connection` then names (a print job's, story E2-45a).
   * Rejects with an `EngineError` only.
   */
  const callIn = async <M extends TableMethod>(
    method: M,
    args: TableParameters<M>,
    pin?: { connection?: Connection },
  ): Promise<TableMethods[M]['result']> => {
    // The `EngineCall`, where the method takes one, stays here: only the arguments before it cross.
    const index: number | undefined = Object.hasOwn(CALL_PARAMETERS, method)
      ? CALL_PARAMETERS[method as keyof typeof CALL_PARAMETERS]
      : undefined;
    const input: unknown[] = index === undefined ? [...args] : args.slice(0, index);
    // A document over 16 MiB crosses as its first 16 MiB and one byte, which the module refuses alike; so does the PDF
    // of an import (story E3-05).
    if (method === 'validate' || PDF_METHODS.has(method)) input[0] = boundDocument(input[0] as Uint8Array, true);
    const { signal, onProgress } = (index === undefined ? undefined : (args[index] as EngineCall | undefined)) ?? {};
    if (signal?.aborted) throw cancelledError();
    try {
      // Copied in the turn of the call: what the caller changes later never crosses, a retry included.
      const plain = plainCopy(input) as TableMethods[M]['args'];
      // Hashing reads none of the worker's resources: any worker's sender hashes alike.
      const pending = SHARED_BYTES.has(method) ? current.resources.digest(plain) : undefined;
      const digests = pending ? await pending : new Map<string, string>();
      // The retry goes to the same worker: if it stops meanwhile, the call fails with the others. A pinned call
      // goes to its worker even once it stopped, and fails there with the others.
      const connection = pin?.connection ?? live();
      if (pin) pin.connection = connection;
      const { client, resources } = connection;
      for (let attempt = 0; ; attempt++) {
        // Shared and posted in one turn: a resource put here is held for every call posted after this one.
        const { resources: shared, local, serial } = resources.share(plain, digests);
        try {
          const [value, back, dropped] = await client.call(method, [plain, shared] as WireMethods[M]['args'], {
            ...(signal && { signal }),
            ...(onProgress && { onProgress }),
          });
          stops = 0;
          // After the worker's retain (story E2-47), the page forgets what it no longer holds.
          if (method === 'retainResources')
            resources.retain(new Set(plain[0] as readonly string[]), dropped ?? [], serial);
          resources.restore(value, back, local);
          return value;
        } catch (error) {
          // The module trapped: the worker stops, and its other calls fail with this one.
          if (isEngineError(error) && error.code === crashedError().code) stop(connection, error);
          // Any other answer of a worker that still runs shows that it works, as a result does. A cancel may not
          // be the worker's answer, so it does not count.
          else if (!connection.stopped && !(isEngineError(error) && error.code === cancelledError().code)) stops = 0;
          // A cancelled call may never have run, so the worker may never have stored what it put: put it again
          // with the next call that needs it. A key a later call has put since stays held.
          if (isEngineError(error) && error.code === cancelledError().code)
            resources.forget(
              shared.puts.map((put) => put.key),
              serial,
            );
          if (!isEngineError(error) || error.code !== RESOURCE_MISSING) throw error;
          // A resource.missing of the module for data the page did not empty is the document's own (story E2-35).
          if (!sharedField(shared.shared, error)) throw error;
          // Still missing after the retry: nothing the page can do, and no message of its own to show.
          if (attempt > 0) throw unknownError();
          // The worker lacks a resource the page thought it held: put the call's resources again, once, from the
          // same copy of the arguments, its emptied data written back.
          resources.forget(local.keys(), serial);
          resources.restore(plain, shared.shared, local);
        }
      }
    } catch (error) {
      throw engineError(error);
    }
  };
  const call =
    <M extends TableMethod>(method: M) =>
    (...args: TableParameters<M>) =>
      callIn(method, args);
  const table = Object.fromEntries(WORKER_TABLE.map((method) => [method, call(method)])) as unknown as WorkerMethods;
  // Each print job's calls go to the worker its first call went to (story E2-45a): a worker that stops between two
  // parts fails the rest of the job, which a new worker could not plan, holding none of its pages.
  const jobs = new Map<number, { connection?: Connection }>();
  const pinned = (job: number, start?: number) => {
    let pin = jobs.get(job);
    if (!pin || start === 0) jobs.set(job, (pin = {}));
    return pin;
  };
  // Each open package's calls go to the worker that opened it (story E3-23): a worker that stops takes its packages
  // with it, and a call for one then fails with `package.closed`, which the page reads as a package it must open again.
  const packages = new Map<string, Connection>();
  const pinnedPackage = (id: string): { connection: Connection } => {
    const connection = packages.get(id);
    if (!connection || connection.stopped) {
      packages.delete(id);
      throw packageClosedError();
    }
    return { connection };
  };
  const packageCalls: PackageMethods = {
    async openPackage(...args) {
      const pin: { connection?: Connection } = {};
      const opened = await callIn('openPackage', args, pin);
      packages.set(opened.id, pin.connection!);
      return opened;
    },
    // Async, so that a closed package rejects rather than throws.
    readPackageResource: async (...args) => callIn('readPackageResource', args, pinnedPackage(args[0])),
    checkPackageResources: async (...args) => callIn('checkPackageResources', args, pinnedPackage(args[0])),
    async writePackage(json, options) {
      // A package whose worker stopped is written from the page's blobs alone, in the current worker.
      const { opened, fromOpened: _fromOpened, ...rest } = options;
      const connection = opened === undefined ? undefined : packages.get(opened);
      if (opened === undefined || !connection || connection.stopped)
        return callIn('writePackage', [json, rest] as TableParameters<'writePackage'>);
      return callIn('writePackage', [json, options] as TableParameters<'writePackage'>, { connection });
    },
    async closePackage(id) {
      const connection = packages.get(id);
      packages.delete(id);
      if (connection && !connection.stopped) await callIn('closePackage', [id], { connection });
    },
  };
  const calls: WorkerMethods = {
    ...table,
    ...packageCalls,
    renderPrintPart: (...args) => callIn('renderPrintPart', args, pinned(args[0], args[1])),
    // The pin goes once the job is planned. A job that fails keeps it, so that `dropPrint` reaches the worker that
    // holds its pages: the page sends `dropPrint` after every failure, a last part's included.
    async planPrintPart(...args) {
      const plan = await callIn('planPrintPart', args, pinned(args[0], args[1]));
      jobs.delete(args[0]);
      return plan;
    },
    async dropPrint(job) {
      const pin = jobs.get(job);
      jobs.delete(job);
      if (pin?.connection && !pin.connection.stopped) await callIn('dropPrint', [job], pin);
    },
  };
  const withPage = (page: PageSdk): BrowserSdk => {
    const engine = createEditorEngine(calls, page.buildInfo, page.inline);
    return {
      ...createStudioMethods(engine, calls.validateCanonical, adapter),
      // The worker renders the pages and plans them; the page refuses at once a batch the printer module refuses.
      ...createPrintMethods(engine, { planPages: calls.planPages }),
      engine,
      printerBuildInfo: page.printerBuildInfo,
      // The adapter's methods read only its closure, never `this`, so they are taken as they are.
      executePlan: page.executePlan,
      statusPlan: page.statusPlan,
      parseStatus: page.parseStatus,
      mediaPresets: page.mediaPresets,
      printerDefinitions: page.printerDefinitions,
    };
  };
  return { ready, printers, withPage };
}
