// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The editor's `Engine` (story E3-21b): one object over the engine's two hosts, as `engine.ts` describes it. The editor
 * holds it and never sees the hosts. Its worker methods call the engine worker's method table (`engine-methods.ts`)
 * through the worker SDK's client (`worker-sdk.ts`), and its synchronous methods the page's inline host
 * (`inline-host.ts`); `planPrint` sends a job in parts (`createPlanPrint`). `createLocalEngine` makes the same object
 * over a Studio module in the host that calls it, for tests and tools, and for an adapter made in one host
 * (`createPrinterSdk`).
 *
 * - **Inline calls.** `evaluate`, `fields` and `resolveRecord` run on the inline host, where the page has one, and
 *   throw an `EngineError` as it throws them; without one they throw `engine.unknown`, and the editor asks the worker
 *   instead (`templates.worker`, `TemplateHosts`). `measureText` throws `engine.unknown` until E4-15 wires the
 *   Studio module's (stories E2-41 and E4-10 to E4-14) into the inline host.
 * - **Resources.** `putResource` puts a font's bytes into the inline host too, which keeps what its calls read, before
 *   the worker's store; `retainResources` keeps the same list in both, the inline host's in the call's turn.
 * - **Records.** A call that fills records (`renderPage` with a record, `export` and `projectForPrint` with records,
 *   `materialize`, `materializeZoneBatch` and `planPrint`) is sent the page's language and today's date in its time
 *   zone (`templateOptions`, decision 18 of the E3 stories) where it names none, so that every output fills a record
 *   as the canvas and the panels evaluate it (story E3-22's handoff); the engine worker's own defaults (`dated`) are
 *   never reached from the editor.
 * - **Errors.** Every asynchronous method rejects with an `EngineError` only, as the worker answers it: the module's,
 *   or the host's `engine.cancelled`, `engine.crashed` and `engine.unknown`.
 * - **Packages.** `packages` opens and writes `.mbs` packages where the engine runs (story E3-23, `package-host.ts`):
 *   they are no `Engine` methods, and the editor reaches them through this object alone.
 */
import { resourceTexts } from '../core/resource-data.js';
import type { StudioDocument } from '../model/generated.js';
import type { Engine, PrintSource } from './engine.js';
import { unknownError } from './host.js';
import type { InlineHost } from './inline-host.js';
import { createPackageMethods, type PackageHostOptions, type PackageMethods } from './package-host.js';
import {
  createModuleMethods,
  createPlanPrint,
  v6Evaluate,
  v6Fields,
  v6ResolveRecord,
  type ModuleMethods,
  type ModuleSources,
  type RecordFill,
  type StudioEngineModule,
  type WorkerInlineMethods,
} from './module-engine.js';
import { parseBuildInfo, type SdkBuildInfo, type StudioSdkWasm } from './printer-sdk-adapter.js';
import { templateOptions, type TemplateHosts } from './template-hosts.js';

/** The engine the editor holds: the `Engine`, with the build of its Studio module and its template calls. */
export interface EditorEngine extends Engine {
  /** The Studio module's build, as the engine worker reports it in `ready`. */
  readonly buildInfo: SdkBuildInfo;
  /**
   * The template calls in either host (story E3-22): the inline host's, which answer at once, where the page has one,
   * and the worker's, which answer the same calls asynchronously and take call options.
   */
  readonly templates: TemplateHosts & { worker: WorkerInlineMethods };
  /** The `.mbs` package calls (story E3-23), in the engine worker, or in the host of a local engine. */
  readonly packages: PackageMethods;
}

/** The inline host's calls the editor's engine makes. */
export type InlineCalls = Pick<InlineHost, 'evaluate' | 'fields' | 'resolveRecord' | 'retainResources' | 'putResource'>;

/**
 * The asynchronous calls the editor's engine makes in the engine worker: its method table but the v5 file check and the
 * printer module's plan of pages.
 */
export type WorkerCalls = ModuleMethods & PackageMethods;

/** `request` with the page's language and today's date (`templateOptions`) where it names none. */
function filled<T extends RecordFill>(request: T): T {
  const page = templateOptions();
  return { ...request, locale: request.locale ?? page.locale, currentDate: request.currentDate ?? page.currentDate };
}

/** `request` filled as `filled` fills it where `fills` holds, else as it is: a call that fills no record keeps its JSON. */
const filledIf = <T extends RecordFill>(request: T, fills: boolean): T =>
  fills && request && typeof request === 'object' ? filled(request) : request;

/**
 * The editor's `Engine` over `worker`, the engine worker's methods, and `inline`, the page's inline host where it has
 * one, as the module's comment says. `buildInfo` is the Studio module's.
 */
export function createEditorEngine(worker: WorkerCalls, buildInfo: SdkBuildInfo, inline?: InlineCalls): EditorEngine {
  const absent = (): never => {
    throw unknownError();
  };
  const workerTemplates: WorkerInlineMethods = {
    evaluate: (source, context, call) => worker.evaluate(source, context, call),
    fields: (document, call) => worker.fields(document, call),
    resolveRecord: (document, record, options, call) => worker.resolveRecord(document, record, options, call),
  };
  return {
    buildInfo,
    packages: {
      openPackage: (file) => worker.openPackage(file),
      readPackageResource: (id, item) => worker.readPackageResource(id, item),
      checkPackageResources: (id, items) => worker.checkPackageResources(id, items),
      writePackage: (json, options) => worker.writePackage(json, options),
      closePackage: (id) => worker.closePackage(id),
    },
    templates: {
      ...(inline && {
        inline: {
          evaluate: (source, context) => inline.evaluate(source, context),
          fields: (document) => inline.fields(document),
          resolveRecord: (document, record, options) => inline.resolveRecord(document, record, options),
        },
      }),
      worker: workerTemplates,
    },
    async putResource(sha256, mediaType, bytes, call) {
      // The inline host keeps what its calls read, the fonts (`Engine.putResource`); the worker's copy crosses after.
      if (inline && mediaType.startsWith('font/')) inline.putResource(sha256, mediaType, bytes.slice());
      await worker.putResource(sha256, mediaType, bytes, call);
    },
    retainResources(keep, call) {
      const pending = worker.retainResources(keep, call);
      // The inline host's store, in the same turn: its calls are synchronous, so none is under way. A list it refuses,
      // the worker refuses too; a trap there leaves it as it is, and the worker's list stands.
      try {
        inline?.retainResources(keep);
      } catch {
        // As the comment says.
      }
      return pending;
    },
    evaluate: (source, context) => (inline ? inline.evaluate(source, context) : absent()),
    // The inline host has no `measureText` until E4-15 wires the Studio module's.
    measureText: () => absent(),
    fields: (document) => (inline ? inline.fields(document) : absent()),
    resolveRecord: (document, record, options) => (inline ? inline.resolveRecord(document, record, options) : absent()),
    validate: (json, options, call) => worker.validate(json, options, call),
    measure: (document, options, call) => worker.measure(document, options, call),
    renderPage: (document, page, options, call) =>
      worker.renderPage(document, page, filledIf(options, options?.record !== undefined), call),
    export: (document, request, call) => worker.export(document, filledIf(request, !!request?.records), call),
    materialize: (document, request, call) => worker.materialize(document, filledIf(request, true), call),
    planZoneBatch: (document, request, call) => worker.planZoneBatch(document, request, call),
    materializeZoneBatch: (document, request, call) =>
      worker.materializeZoneBatch(document, filledIf(request, true), call),
    planSheet: (request, call) => worker.planSheet(request, call),
    importPdf: (bytes, options, call) => worker.importPdf(bytes, options, call),
    importLaPoste: (bytes, options, call) => worker.importLaPoste(bytes, options, call),
    projectForPrint: (document, profile, request, call) =>
      worker.projectForPrint(document, profile, filledIf(request, !!request?.records), call),
    planPrint: createPlanPrint(worker),
  };
}

/**
 * `document` with the bytes of each resource it holds without data (story E3-20) from the page's index, as the
 * resource sender gives them to the engine worker's store; a resource the index lacks goes with an empty `dataBase64`,
 * which the module reads from its store.
 */
async function withResourceData(document: StudioDocument): Promise<StudioDocument> {
  const detached = (document.resources ?? []).filter((resource) => !('dataBase64' in resource));
  if (!detached.length) return document;
  const texts = await resourceTexts(detached);
  return {
    ...document,
    resources: document.resources!.map((resource) =>
      'dataBase64' in resource ? resource : { ...resource, dataBase64: texts.get(resource.sha256) ?? '' },
    ),
  };
}

/** `source` with the bytes of its documents' resources, as `withResourceData` gives them. */
async function sourceWithResourceData(source: PrintSource): Promise<PrintSource> {
  if (!source || typeof source !== 'object') return source;
  if ('documents' in source && Array.isArray(source.documents))
    return { documents: await Promise.all(source.documents.map(withResourceData)) };
  if ('template' in source && source.template) return { ...source, template: await withResourceData(source.template) };
  return source;
}

/**
 * The editor's `Engine` over `studio` in the host that calls it, for tests, tools and an adapter made in one host
 * (`createPrinterSdk`): the methods of the engine worker over the module (`createModuleMethods`, with `sources`), the
 * package calls in the same host (`createPackageMethods`, with `packages`), and the inline calls on the same module. A
 * resource a document holds without data is read from the page's index first, as the worker's store reads it.
 */
export function createLocalEngine(
  studio: StudioEngineModule & Pick<StudioSdkWasm, 'buildInfo'>,
  sources: ModuleSources = {},
  packages: PackageHostOptions = {},
): EditorEngine {
  const methods = createModuleMethods(studio, sources);
  const calls: WorkerCalls = {
    ...methods,
    ...createPackageMethods((json) => methods.validate(json, { container: 'package' }), packages),
    renderPage: async (document, ...rest) => methods.renderPage(await withResourceData(document), ...rest),
    measure: async (document, ...rest) => methods.measure(await withResourceData(document), ...rest),
    export: async (document, ...rest) => methods.export(await withResourceData(document), ...rest),
    materialize: async (document, ...rest) => methods.materialize(await withResourceData(document), ...rest),
    planZoneBatch: async (document, ...rest) => methods.planZoneBatch(await withResourceData(document), ...rest),
    materializeZoneBatch: async (document, ...rest) =>
      methods.materializeZoneBatch(await withResourceData(document), ...rest),
    projectForPrint: async (document, ...rest) => methods.projectForPrint(await withResourceData(document), ...rest),
    renderPrintPart: async (job, start, part, ...rest) =>
      methods.renderPrintPart(job, start, await sourceWithResourceData(part), ...rest),
    planPrintPart: async (job, start, part, ...rest) =>
      methods.planPrintPart(job, start, await sourceWithResourceData(part), ...rest),
  };
  // One module serves both hosts: the worker's calls keep its store, so the inline calls keep nothing of their own.
  const inline: InlineCalls = {
    evaluate: (source, context) => v6Evaluate(studio, source, context),
    fields: (document) => v6Fields(studio, document),
    resolveRecord: (document, record, options) => v6ResolveRecord(studio, document, record, options),
    retainResources: () => undefined,
    putResource: () => undefined,
  };
  return createEditorEngine(calls, parseBuildInfo(studio.buildInfo()), inline);
}
