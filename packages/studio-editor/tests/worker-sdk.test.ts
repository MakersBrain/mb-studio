// SPDX-License-Identifier: AGPL-3.0-or-later
import * as printerNode from '@makersbrain/printer-sdk/node';
import * as studioNode from '@makersbrain/studio-sdk/node';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ContinuousMediaError, RESOLVED_LABEL_DOCUMENT } from '../src/core/continuous.js';
import { DocumentMaterializationError } from '../src/engine/materialization.js';
import {
  createPrinterMethods,
  createPrinterSdk,
  parseBuildInfo,
  type PdfSdkWasm,
  type PrinterSdkWasm,
  type SdkBuildInfo,
  type SdkMonoPage,
  type StudioSdkWasm,
} from '../src/engine/printer-sdk-adapter.js';
import type { SheetDiagnostic } from '../src/engine/sdk-types.js';
import { createHostClient } from '../src/engine/host.js';
import { PrinterModuleError } from '../src/engine/printer-error.js';
import { StudioSdkError } from '../src/engine/studio-errors.js';
import {
  compileModule,
  createWorkerSdk,
  serveEngine,
  startWorkerSdk,
  type EngineModules,
  type EngineWorkerEndpoint,
  type PageSdk,
  type PostedModules,
  type PrinterModules,
} from '../src/engine/worker-sdk.js';
import type { StudioDocument } from '../src/model/generated.js';
import { defaultDocument } from '../src/model/model.js';
import { exportBatchPdf } from '../src/output/print/batch-pdf.js';
import { setPage } from './helpers/page.js';

/**
 * Today's adapter in a worker (src/engine/worker-sdk.ts, story E2-28) over a Node `MessageChannel`: `serveEngine` on
 * one port with the worker's Studio module and its printer module, which plans the prints (story E2-45a),
 * `createWorkerSdk` on the other with the page's printer module, as the engine worker and the page are in the app
 * (apps/pwa/src/app/engine-worker.ts and printer-sdk.ts, story E2-34). A stand-in plays both modules, the Studio one
 * and the printer one (story E2-18), unless a test tells them apart.
 */

const BUILD = { name: 'mb-printer-wasm', version: '0.1.0', commit: 'c0ffee', dirty: false, protocolSourceCommit: 'p1' };
/** What the v6 `measure` returns for the default document's page (story E3-21). */
const MEASUREMENT = {
  layoutVersion: 'layout-v1',
  pages: [
    { page: 'page-1', elements: [{ element: 'e1', bounds: { x: 1_000, y: 2_000, width: 3_000, height: 4_000 } }] },
  ],
};
const SHEET_PLAN = {
  pageCount: 1,
  layout: {
    id: 'grid',
    paperWidthUm: 210_000,
    paperHeightUm: 297_000,
    slots: [{ xUm: 0, yUm: 0, widthUm: 50_000, heightUm: 30_000 }],
  },
  placements: [{ item: 0, page: 0, slot: 0 }],
};
const PRINTERS = [{ id: 'm110s', name: 'M110S', dpi: 203, protocol: 'm110', widthBytes: 48 }];
/** A wire error of the Studio module's (story E2-36): what its functions throw. */
const TOO_LARGE = { version: 1, code: 'render.too_large', message: 'The label is too large to draw.' } as const;
/** `error` is the Studio module's `TOO_LARGE`, as the adapter throws it. */
function expectTooLarge(error: unknown) {
  expect(error).toBeInstanceOf(StudioSdkError);
  expect(error).toMatchObject({ code: TOO_LARGE.code, message: TOO_LARGE.message });
}
/** The error of a call that failed with an error the engine did not describe (`engine.unknown`). */
const UNKNOWN = 'The engine failed with an error it did not describe.';

type FakeWasm = StudioSdkWasm &
  PrinterSdkWasm &
  PdfSdkWasm &
  Record<keyof (StudioSdkWasm & PrinterSdkWasm & PdfSdkWasm), ReturnType<typeof vi.fn>>;
/** A stand-in for the WebAssembly modules, the PDF module's functions included: JSON in, canned JSON or bytes out. */
function fakeWasm(): FakeWasm {
  return {
    buildInfo: vi.fn(() => JSON.stringify(BUILD)),
    putResource: vi.fn(),
    evaluate: vi.fn(() => ''),
    // The v6 functions the outputs call since story E3-21.
    measure: vi.fn(() => JSON.stringify(MEASUREMENT)),
    renderPage: vi.fn(() => ({
      kind: 'rgba',
      width: 1,
      height: 1,
      dpi: 203,
      pixels: new Uint8Array([0, 0, 0, 255]),
      media: { widthUm: 125, heightUm: 125, continuous: false },
    })),
    exportDocument: vi.fn((_document: Uint8Array, request: string) => ({
      bytes:
        (JSON.parse(request) as { format: string }).format === 'png'
          ? new Uint8Array([137, 80, 78, 71])
          : new Uint8Array([37, 80, 68, 70]),
      notices: [] as unknown[],
    })),
    // The v6 functions that fill records since story E3-22: `materialize` echoes the template.
    materialize: vi.fn((document: Uint8Array) =>
      JSON.stringify([{ document: JSON.parse(new TextDecoder().decode(document)) as unknown }]),
    ),
    planZoneBatchV6: vi.fn(() => '{}'),
    materializeZoneBatchV6: vi.fn(() => '[]'),
    validateDocument: vi.fn(() => '[]'),
    // The v6 check of the Sheets preview and the v6 sheet plan, since story E3-21b.
    validate: vi.fn(() => JSON.stringify({ valid: true, errors: [] })),
    planSheetV6: vi.fn(() => JSON.stringify(SHEET_PLAN)),
    renderMonoPageV6: vi.fn(() => ({
      kind: 'mono',
      width: 8,
      height: 1,
      dpi: 203,
      pixels: new Uint8Array(1),
      media: { widthUm: 1_000, heightUm: 125, continuous: false },
    })),
    plan: vi.fn(() => ({ protocol: 'brother', actions: [] })),
    executePlan: vi.fn(),
    mediaPresets: vi.fn(() => '[]'),
    statusPlan: vi.fn(() => ({ actions: [], protocol: 'brother' })),
    parseStatus: vi.fn(() => '{}'),
    printerCapabilities: vi.fn(() => JSON.stringify(PRINTERS)),
    // The PDF module's v6 imports (story E3-05), as its importer gives them since story E3-51.
    importPdf: vi.fn(async () => ({ pages: [], resources: [] })),
    importLaPoste: vi.fn(async () => []),
  } as unknown as FakeWasm;
}
/** What the worker's `load` gives: `wasm` as its Studio module, and as its PDF module once an import loads it. */
const both = (wasm: FakeWasm): EngineModules => ({ studio: wasm, loadPdf: async () => wasm });
/** What the worker's `loadPrinters` gives: `wasm` as its printer module (story E2-45a). */
const printersOf = (wasm: FakeWasm) => async (): Promise<PrinterModules> => ({ printers: wasm });
/** What the page holds: `wasm` as its printer module, and that module's build as the Studio one. */
const pageOf = (wasm: FakeWasm): PageSdk => ({
  ...createPrinterMethods(wasm),
  buildInfo: parseBuildInfo(wasm.buildInfo()),
});

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

/** The worker serves `worker`'s module (or what `load` gives); the page holds an adapter of `page`'s. */
function connect({
  load,
  diagnostics,
  onCall,
}: {
  load?: () => Promise<EngineModules>;
  diagnostics?: (event: SheetDiagnostic) => void;
  onCall?: (call: string) => void;
} = {}) {
  const worker = fakeWasm();
  const page = fakeWasm();
  const { port1, port2 } = new MessageChannel();
  const dispatcher = serveEngine(load ?? (async () => both(worker)), port2, printersOf(worker));
  const sdk = createWorkerSdk(port1, pageOf(page), { diagnostics, onCall });
  cleanups.push(() => {
    dispatcher.close();
    port1.close();
    port2.close();
  });
  return { sdk, worker, page, port: port1 };
}

describe('createWorkerSdk and serveEngine', () => {
  it("brings an export's notices from the worker beside its bytes, which it transfers (E4-24)", async () => {
    const { sdk, worker } = connect();
    const notice = {
      version: 1,
      code: 'export.font_unembeddable',
      message: 'Text in {font} was turned into shapes, because the font could not be embedded.',
      details: { font: 'Label Script' },
    };
    const bytes = new Uint8Array([37, 80, 68, 70]);
    worker.exportDocument.mockImplementationOnce(() => ({ bytes, notices: [notice] }));
    expect(await sdk.exportPdf([defaultDocument()])).toEqual({
      bytes: new Uint8Array([37, 80, 68, 70]),
      notices: [notice],
    });
    // The worker transferred the file's bytes from inside the result: its own copy is detached.
    expect(bytes.byteLength).toBe(0);
  });

  it('runs the document methods in the worker and the printer methods on the page', async () => {
    const { sdk, worker, page } = connect();
    const document = defaultDocument();

    expect(await sdk.exportPng(document)).toEqual(new Uint8Array([137, 80, 78, 71]));
    expect(await sdk.exportPdf([document])).toEqual({ bytes: new Uint8Array([37, 80, 68, 70]), notices: [] });
    expect((await sdk.measure!(document)).layoutVersion).toBe('layout-v1');
    expect(await sdk.validate(document)).toEqual({ valid: true, errors: [] });
    const materialized = await sdk.materializeRecord(document, { name: 'Ada' });
    expect(materialized.title).toBe(document.title);
    // The PNG and the PDF, each through the v6 export (story E3-21).
    expect(worker.exportDocument).toHaveBeenCalledTimes(2);
    expect(worker.measure).toHaveBeenCalledTimes(1);
    // The Sheets preview's check, through the v6 validate (story E3-21b).
    expect(worker.validate).toHaveBeenCalledTimes(1);
    expect(worker.materialize).toHaveBeenCalledTimes(1);

    expect((await sdk.printerDefinitions()).map((printer) => printer.id)).toEqual(['m110s']);
    expect(page.printerCapabilities).toHaveBeenCalledTimes(1);
    // The worker's one call is its warm-up's, before it posted its printer module (E2-45a).
    expect(worker.printerCapabilities).toHaveBeenCalledTimes(1);
    expect(sdk.buildInfo).toEqual(BUILD);
    for (const name of ['exportDocument', 'measure', 'validate', 'materialize'])
      expect(page[name as keyof FakeWasm], name).not.toHaveBeenCalled();
    expect(typeof sdk.executePlan).toBe('function');
    expect(typeof sdk.statusPlan).toBe('function');
    expect(typeof sdk.parseStatus).toBe('function');
    expect(typeof sdk.mediaPresets).toBe('function');
    expect(typeof sdk.planBatch).toBe('function');
  });

  it('prints by rendering the pages and planning them in the worker, and transfers the plan to the page (E2-45a)', async () => {
    const { sdk, worker, page } = connect();
    const [printer] = await sdk.printerDefinitions();
    const pixels = Uint8Array.of(0b1010_0000);
    worker.renderMonoPageV6.mockImplementation((): SdkMonoPage => ({
      kind: 'mono',
      width: 8,
      height: 1,
      dpi: 203,
      pixels: pixels.slice(),
      media: { widthUm: 1_000, heightUm: 125, continuous: false },
    }));
    const planned: SdkMonoPage[][] = [];
    // The writes as the worker's module made them, kept on its side of the channel.
    const writes: Uint8Array[] = [];
    worker.plan.mockImplementation((_: string, pages: SdkMonoPage[]) => {
      planned.push(pages);
      const bytes = Uint8Array.of(0x1b, 0x40);
      writes.push(bytes);
      return { protocol: 'brother', actions: [{ action: 'command-write', name: 'reset', atomic: true, bytes }] };
    });
    worker.plan.mockClear();
    const document = defaultDocument();
    const plan = await sdk.plan(document, printer, { copies: 1 });
    expect(plan).toMatchObject({ protocol: 'brother', totalBytes: 2 });
    expect(plan.actions[0]).toMatchObject({ type: 'write', data: Uint8Array.of(0x1b, 0x40) });
    expect(worker.renderMonoPageV6).toHaveBeenCalledTimes(1);
    expect(page.renderMonoPageV6).not.toHaveBeenCalled();
    expect(worker.plan).toHaveBeenCalledTimes(1);
    expect(page.plan).not.toHaveBeenCalled();
    expect(worker.plan.mock.calls[0][0]).toBe('m110s');
    expect(worker.plan.mock.calls[0][2]).toBe(JSON.stringify({ copies: 1, streaming: false, lzo: false }));
    // The pages the module planned are the ones the worker rendered, which never left it.
    expect(planned[0]).toEqual([
      {
        kind: 'mono',
        width: 8,
        height: 1,
        dpi: 203,
        pixels,
        media: { widthUm: 1_000, heightUm: 125, continuous: false },
      },
    ]);
    expect(planned[0][0].pixels.byteLength).toBe(1);
    // The plan's writes were moved to the page, not copied: the worker's buffer is detached.
    expect(writes[0].byteLength).toBe(0);

    const brother = { ...printer, protocols: ['brother'] };
    await sdk.planBatch!([document, defaultDocument()], brother, { copies: 1 });
    expect(worker.renderMonoPageV6).toHaveBeenCalledTimes(3);
    expect(planned[1]).toHaveLength(2);
    expect(JSON.parse(worker.plan.mock.calls[1][2] as string)).toMatchObject({ batch: true });
    expect(page.plan).not.toHaveBeenCalled();
  });

  it('sends a large job in parts, and runs a call made meanwhile before the next part (E2-45a)', async () => {
    const { sdk, worker, port } = connect();
    const brother = { ...(await sdk.printerDefinitions())[0], protocols: ['brother'] };
    const methods: string[] = [];
    const posted = vi.spyOn(port, 'postMessage');
    cleanups.push(() => posted.mockRestore());
    worker.plan.mockClear();
    const documents = Array.from({ length: 40 }, () => defaultDocument());
    let preview: Promise<unknown> | undefined;
    worker.exportDocument.mockImplementation(
      () => (methods.push('preview'), { bytes: new Uint8Array([137, 80, 78, 71]), notices: [] }),
    );
    worker.renderMonoPageV6.mockImplementation(() => {
      // A preview asked for while the first part renders runs before the next part.
      preview ??= sdk.exportPng(defaultDocument());
      methods.push('render');
      return {
        kind: 'mono',
        width: 8,
        height: 1,
        dpi: 203,
        pixels: new Uint8Array(1),
        media: { widthUm: 1_000, heightUm: 125, continuous: false },
      };
    });
    await sdk.planBatch!(documents, brother, { copies: 1 });
    await preview;
    const calls = posted.mock.calls
      .map(([message]) => message as { type?: string; method?: string; args?: unknown[] })
      .filter((message) => message.type === 'call')
      .map((message) => message.method);
    expect(calls).toEqual(['renderPrintPart', 'export', 'renderPrintPart', 'planPrintPart']);
    expect(methods.indexOf('preview')).toBe(16);
    expect(worker.plan).toHaveBeenCalledTimes(1);
    expect((worker.plan.mock.calls[0][1] as SdkMonoPage[]).length).toBe(40);
  });

  /**
   * A print of `count` documents whose calls to the worker and their answers are recorded: `calls` holds each call's
   * method, id and job, `answers` the type of each answer by id.
   */
  async function recordedPrint(count: number) {
    const connected = connect();
    const { sdk, worker, port } = connected;
    const brother = { ...(await sdk.printerDefinitions())[0], protocols: ['brother'] };
    const calls: { method: string; id: number; job: unknown }[] = [];
    const answers = new Map<number, string>();
    const posted = vi.spyOn(port, 'postMessage');
    cleanups.push(() => posted.mockRestore());
    posted.mockImplementation(function (this: MessagePort, ...args: Parameters<MessagePort['postMessage']>) {
      const message = args[0] as { type?: string; method?: string; id?: number; args?: [unknown[]] };
      if (message.type === 'call')
        calls.push({ method: message.method!, id: message.id!, job: message.args?.[0]?.[0] });
      return MessagePort.prototype.postMessage.apply(this, args as never);
    });
    port.addEventListener('message', ({ data }: MessageEvent<{ type?: string; id?: number }>) => {
      if (data?.id !== undefined && data.type !== 'progress') answers.set(data.id, data.type!);
    });
    const page = (): SdkMonoPage => ({
      kind: 'mono',
      width: 8,
      height: 1,
      dpi: 203,
      pixels: new Uint8Array(1),
      media: { widthUm: 1_000, heightUm: 125, continuous: false },
    });
    worker.renderMonoPageV6.mockImplementation(page);
    const documents = Array.from({ length: count }, () => defaultDocument());
    return { ...connected, brother, calls, answers, posted, documents, page };
  }

  it('drops the pages of a job whose last part fails, in the worker that holds them (E2-45a)', async () => {
    const { sdk, worker, brother, calls, answers, documents, page } = await recordedPrint(40);
    let renders = 0;
    worker.renderMonoPageV6.mockImplementation(() => {
      if (++renders === 35) throw TOO_LARGE;
      return page();
    });
    worker.plan.mockClear();
    expectTooLarge(await sdk.planBatch!(documents, brother, { copies: 1 }).catch((thrown: unknown) => thrown));
    expect(worker.plan).not.toHaveBeenCalled();
    // The page sends dropPrint for the job, and the worker answers it: the 32 pages it kept are gone.
    await vi.waitFor(() => expect(calls.map(({ method }) => method)).toContain('dropPrint'));
    const parts = calls.filter(({ method }) => method !== 'dropPrint');
    expect(parts.map(({ method }) => method)).toEqual(['renderPrintPart', 'renderPrintPart', 'planPrintPart']);
    const drop = calls.find(({ method }) => method === 'dropPrint')!;
    expect(drop.job).toBe(parts[0].job);
    await vi.waitFor(() => expect(answers.get(drop.id)).toBe('result'));
  });

  it('drops the pages of a job cancelled once its last part is posted (E2-45a)', async () => {
    const { sdk, worker, brother, calls, answers, posted, documents } = await recordedPrint(40);
    const abort = new AbortController();
    const post = posted.getMockImplementation()!;
    posted.mockImplementation(function (this: MessagePort, ...args: Parameters<MessagePort['postMessage']>) {
      const result = post.apply(this, args);
      // Cancelled right after the last part is posted: it may wait, or run, in the worker.
      if ((args[0] as { method?: string }).method === 'planPrintPart') abort.abort();
      return result;
    });
    worker.plan.mockClear();
    const error = await sdk
      .planPrint({ documents }, brother, { copies: 1, batch: true }, { signal: abort.signal })
      .catch((thrown: unknown) => thrown);
    expect(error).toMatchObject({ name: 'AbortError' });
    await vi.waitFor(() => expect(calls.map(({ method }) => method)).toContain('dropPrint'));
    expect(calls.map(({ method }) => method)).toEqual([
      'renderPrintPart',
      'renderPrintPart',
      'planPrintPart',
      'dropPrint',
    ]);
    const drop = calls[3];
    expect(drop.job).toBe(calls[0].job);
    await vi.waitFor(() => expect(answers.get(drop.id)).toBe('result'));
  });

  it('refuses a batch the printer module refuses whatever its pages show, in the worker, before it renders', async () => {
    const { sdk, worker, page } = connect();
    const [printer] = await sdk.printerDefinitions();
    const refused = { version: 1, code: 'plan.batch_unsupported', message: 'The printer prints no batch.' };
    worker.plan.mockImplementation(() => {
      throw refused;
    });
    worker.plan.mockClear();
    const error = await sdk.planBatch!([defaultDocument(), defaultDocument()], printer, { copies: 1 }).catch(
      (thrown: unknown) => thrown,
    );
    expect(error).toBeInstanceOf(PrinterModuleError);
    expect(error).toMatchObject({ code: refused.code, message: refused.message });
    expect(worker.renderMonoPageV6).not.toHaveBeenCalled();
    expect(page.plan).not.toHaveBeenCalled();
    // One blank page per document, with the document's media.
    expect((worker.plan.mock.calls[0][1] as SdkMonoPage[]).map(({ width, height }) => [width, height])).toEqual([
      [1, 1],
      [1, 1],
    ]);
  });

  it("throws the printer module's error of a print in the worker as the PrinterModuleError it was", async () => {
    const { sdk, worker } = connect();
    const [printer] = await sdk.printerDefinitions();
    worker.plan.mockImplementation(() => {
      throw { version: 1, code: 'plan.page_too_large', message: 'A page is too large.', details: { page: 0 } };
    });
    const error = await sdk.plan(defaultDocument(), printer, { copies: 1 }).catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(PrinterModuleError);
    expect(error).toMatchObject({ code: 'plan.page_too_large', message: 'A page is too large.', details: { page: 0 } });
  });

  it("throws the worker's render error of a print as the module threw it, and plans nothing", async () => {
    const { sdk, worker, page } = connect();
    const [printer] = await sdk.printerDefinitions();
    worker.renderMonoPageV6.mockImplementation(() => {
      throw TOO_LARGE;
    });
    worker.plan.mockClear();
    const error = await sdk.plan(defaultDocument(), printer, { copies: 1 }).catch((thrown: unknown) => thrown);
    expectTooLarge(error);
    expect(worker.plan).not.toHaveBeenCalled();
    expect(page.plan).not.toHaveBeenCalled();
  });

  it('counts renders, measurements and materializations on the page, before each call is posted', async () => {
    const calls: string[] = [];
    const { sdk, worker } = connect({ onCall: (call) => calls.push(call) });
    worker.renderPage.mockImplementation(() => {
      throw TOO_LARGE;
    });
    const document = defaultDocument();
    const rendering = sdk.render(document);
    expect(calls).toEqual(['render']);
    expectTooLarge(await rendering.catch((thrown: unknown) => thrown));
    await sdk.measure!(document);
    await sdk.materializeRecord(document, {});
    await sdk.exportPdf([document]);
    expect(calls).toEqual(['render', 'measure', 'materialize']);
  });

  it("calls the page's diagnostics callback with each sheet event, before the call's answer", async () => {
    const order: string[] = [];
    const { sdk, worker } = connect({ diagnostics: (event) => order.push(`${event.operation} ${event.outcome}`) });
    const layout = { ...SHEET_PLAN.layout, kind: 'explicit' as const, id: 'one-slot' };
    // The plan goes through the v6 `planSheet` since story E3-21b, whose layout keeps the definition's id.
    const plan = await sdk.planSheet({ itemCount: 1, labelWidthUm: 50_000, labelHeightUm: 30_000 }, layout, {
      firstSlot: 0,
      dpi: 300,
    });
    expect(plan.layout.id).toBe('one-slot');
    expect(worker.planSheetV6).toHaveBeenCalledOnce();
    order.push('planned');
    // The sheet goes through the v6 export since story E3-21.
    const invalid = { version: 1, code: 'sheet.invalid_paper', message: 'The sheet paper is invalid.' };
    worker.exportDocument.mockImplementation(() => {
      throw invalid;
    });
    const failed = await sdk
      .exportSheetPdf([defaultDocument()], layout, { firstSlot: 0, dpi: 300 })
      .catch((error: unknown) => error);
    order.push('failed');
    expect(order).toEqual(['plan completed', 'planned', 'export failed', 'failed']);
    expect(failed).toBeInstanceOf(StudioSdkError);
    expect(failed).toMatchObject({ message: invalid.message, code: invalid.code });
  });

  it('passes the error code of a failed sheet export to diagnostics', async () => {
    const events: SheetDiagnostic[] = [];
    const { sdk, worker } = connect({ diagnostics: (event) => events.push(event) });
    worker.exportDocument.mockImplementation(() => {
      throw { version: 1, code: 'sheet.limit_exceeded', message: 'Too many sheets.' };
    });
    await expect(
      sdk.exportSheetPdf([defaultDocument()], SHEET_PLAN.layout as never, { firstSlot: 0, dpi: 300 }),
    ).rejects.toThrow('Too many sheets.');
    expect(events).toEqual([
      expect.objectContaining({ operation: 'export', outcome: 'failed', errorCode: 'sheet.limit_exceeded', items: 1 }),
    ]);
  });
});

describe('errors from the worker', () => {
  it("throws the module's wire error as the StudioSdkError the editor shows (E2-36)", async () => {
    const { sdk, worker } = connect();
    worker.measure.mockImplementation(() => {
      throw TOO_LARGE;
    });
    expectTooLarge(await sdk.measure!(defaultDocument()).catch((thrown: unknown) => thrown));
  });

  it("throws the adapter's fixed messages as an Error with the same message", async () => {
    const { sdk } = connect();
    const error = await sdk
      .importFirstPdfPage(new Uint8Array([37, 80, 68, 70]), 203)
      .catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe('PDF contains no page.');
    expect(String(error)).toBe('Error: PDF contains no page.');
  });

  it('throws a DocumentMaterializationError with its code and message', async () => {
    const { sdk, worker } = connect();
    // The engine's `template.*` codes are the v5 module's `materialize.template` (story E3-22).
    worker.materialize.mockImplementation(() => {
      throw {
        version: 1,
        code: 'template.unknown_field',
        message: 'A template expression names a field that the record does not have.',
        details: { item: 0, field: '/data/derived/0/expression' },
      };
    });
    const error = await sdk.materializeRecord(defaultDocument(), {}).catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(DocumentMaterializationError);
    expect(error).toMatchObject({
      code: 'materialize.template',
      message: 'A template expression could not be evaluated.',
      name: 'DocumentMaterializationError',
    });
  });

  it('throws a ContinuousMediaError with its code for an unresolved continuous label', async () => {
    const { sdk, worker } = connect();
    const document = setPage(defaultDocument(), { shape: 'continuous' });
    const error = await sdk.exportPng(document).catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(ContinuousMediaError);
    expect(error).toMatchObject({
      code: 'continuous.unresolved_document',
      message: 'Continuous labels must be prepared before rendering, export, or printing.',
    });
    expect(worker.exportDocument).not.toHaveBeenCalled();
  });

  it("throws engine.unknown's fixed message for anything else a module throws, never its text (story E3-21b)", async () => {
    const { sdk, worker } = connect();
    // A `WebAssembly.RuntimeError` is a trap, which stops the worker (E2-32, below). The engine passes on only its wire
    // errors: the worker's v5 error kinds went with the v5 method table.
    class LayoutError extends Error {
      override name = 'LayoutError';
    }
    const thrown = [
      new TypeError('bitmap is not a function'),
      new RangeError('Invalid array length'),
      new WebAssembly.CompileError('expected magic word'),
      new DOMException('The source image could not be decoded.', 'EncodingError'),
      new LayoutError('no room'),
      'zone cycle detected',
      { secret: 'token' },
      // A wire error past what the wire carries.
      { ...TOO_LARGE, message: 'x'.repeat(2_000) },
    ];
    for (const error of thrown) {
      worker.exportDocument.mockImplementationOnce(() => {
        throw error;
      });
      const received = await sdk.exportPdf([defaultDocument()]).catch((reason: unknown) => reason);
      expect(received).toBeInstanceOf(Error);
      expect(String(received)).toBe(`Error: ${UNKNOWN}`);
    }
  });

  it('fails every call with engine.unknown where the module could not load, never with its text', async () => {
    const { sdk } = connect({ load: async () => Promise.reject(new Error('WebAssembly.instantiate(): bad magic')) });
    await expect(sdk.exportPng(defaultDocument())).rejects.toThrow(UNKNOWN);
    await expect(sdk.validate(defaultDocument())).rejects.toThrow(UNKNOWN);
  });

  it('fails the pending and later calls when the worker reports an error before it is ready', async () => {
    const { sdk, port } = connect({ load: () => new Promise<never>(() => undefined) });
    const pending = sdk.exportPng(defaultDocument());
    port.dispatchEvent(new Event('error'));
    await expect(pending).rejects.toThrow('The engine failed with an error it did not describe.');
    await expect(sdk.validate(defaultDocument())).rejects.toThrow(
      'The engine failed with an error it did not describe.',
    );
  });
});

describe('arguments that cross to the worker', () => {
  it('keeps the resolution stamp of a resolved continuous label, and sends the module no trace of it', async () => {
    const { sdk, worker } = connect();
    const document = setPage(defaultDocument(), { shape: 'continuous' });
    Object.defineProperty(document, RESOLVED_LABEL_DOCUMENT, {
      value: Object.freeze({ sourceFingerprint: 'f', layoutVersion: 'layout-v1' }),
    });
    expect(await sdk.exportPng(document)).toEqual(new Uint8Array([137, 80, 78, 71]));
    expect((await sdk.exportPdf([document, document])).bytes).toEqual(new Uint8Array([37, 80, 68, 70]));
    const sent = (index: number) => new TextDecoder().decode(worker.exportDocument.mock.calls[index][0] as Uint8Array);
    expect(sent(0)).not.toContain('resolutionStamp');
    expect(sent(1)).not.toContain('resolutionStamp');
  });

  it('attaches each stamp to its own document, and to nothing else', async () => {
    const { sdk, worker } = connect();
    const unresolved = setPage(defaultDocument(), { shape: 'continuous' });
    const resolved = setPage(defaultDocument(), { shape: 'continuous' });
    Object.defineProperty(resolved, RESOLVED_LABEL_DOCUMENT, {
      value: Object.freeze({ sourceFingerprint: 'f', layoutVersion: 'layout-v1' }),
    });
    await expect(sdk.exportPdf([resolved, unresolved])).rejects.toBeInstanceOf(ContinuousMediaError);
    await expect(sdk.exportPdf([unresolved, resolved])).rejects.toBeInstanceOf(ContinuousMediaError);
    expect(worker.exportDocument).not.toHaveBeenCalled();
    await sdk.exportPdf([resolved, resolved]);
    expect(worker.exportDocument).toHaveBeenCalledTimes(1);
  });

  it('sends a value that names the old stamp key, or looks like a stamp, as it is', async () => {
    const { sdk, worker } = connect();
    const value = {
      version: 5,
      extensions: { 'makersbrain.resolutionStamp': { sourceFingerprint: 'mine' } },
      path: [0],
      stamp: { layoutVersion: 'x' },
    };
    await sdk.validateCanonical(value);
    expect(JSON.parse(worker.validateDocument.mock.calls[0][0] as string)).toEqual(value);
  });

  it('copies documents held in proxies, which a structured clone refuses, into the same JSON', async () => {
    const { sdk, worker } = connect();
    const document = defaultDocument();
    const proxied = new Proxy(document, {});
    expect(() => structuredClone(proxied)).toThrow();
    await sdk.exportPng(proxied);
    const inline = fakeWasm();
    await createPrinterSdk(inline, inline).exportPng(document);
    expect(worker.exportDocument.mock.calls[0]).toEqual(inline.exportDocument.mock.calls[0]);
  });

  it('pads the arguments a call left out before its EngineCall, so the signal never takes their place', async () => {
    const worker = fakeWasm() as FakeWasm & { resolveRecord: ReturnType<typeof vi.fn> };
    worker.resolveRecord = vi.fn(() => JSON.stringify({ a: 'x' }));
    const { port1, port2 } = new MessageChannel();
    const dispatcher = serveEngine(async () => both(worker), port2, printersOf(worker));
    const client = createHostClient(port1, { transferArguments: false });
    cleanups.push(() => {
      dispatcher.close();
      client.close({ version: 1, code: 'test.closed', message: 'Closed.' });
      port1.close();
      port2.close();
    });
    const template = { format: 'makersbrain.studio', version: 6, resources: [] } as unknown as StudioDocument;
    // A wire call of `resolveRecord` without its optional options: the module gets their defaults, not the signal.
    const wire = (...input: unknown[]) => [input, { puts: [], shared: [] }];
    // The answer crosses with the resources the worker dropped, none here.
    expect(await client.call('resolveRecord', wire(template, { a: 'x' }))).toEqual([{ a: 'x' }, []]);
    expect(worker.resolveRecord).toHaveBeenLastCalledWith(expect.any(Uint8Array), JSON.stringify({ a: 'x' }), '{}');
    const options = { locale: 'fr', currentDate: '2026-12-29' };
    await client.call('resolveRecord', wire(template, { a: 'x' }, options));
    expect(worker.resolveRecord).toHaveBeenLastCalledWith(
      expect.any(Uint8Array),
      JSON.stringify({ a: 'x' }),
      JSON.stringify(options),
    );
  });

  it("copies the caller's bytes instead of transferring them", async () => {
    const { sdk, worker } = connect();
    const pdf = new Uint8Array([37, 80, 68, 70]);
    await sdk.inspectLaPoste(pdf, 'L24A');
    await sdk.importFirstPdfPage(pdf, 203).catch(() => undefined);
    expect(pdf.byteLength).toBe(4);
    // The v6 imports since story E3-21b, each with the call's signal for the importer.
    expect(worker.importLaPoste).toHaveBeenCalledWith(
      new Uint8Array([37, 80, 68, 70]),
      JSON.stringify({ format: 'L24A', dpi: 203 }),
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(worker.importPdf).toHaveBeenCalledWith(
      new Uint8Array([37, 80, 68, 70]),
      JSON.stringify({ dpi: 203, pages: [1] }),
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });
});

describe('the PDF module, loaded in the worker on the first import (E2-38)', () => {
  const pdf = new Uint8Array([37, 80, 68, 70]);

  it('is loaded by the first PDF or La Poste import only, once for every later one', async () => {
    const worker = fakeWasm();
    const loadPdf = vi.fn(async () => worker);
    const { sdk } = connect({ load: async () => ({ studio: worker, loadPdf }) });
    const document = defaultDocument();
    await sdk.validate(document);
    await sdk.exportPng(document);
    await sdk.measure!(document);
    expect(loadPdf).not.toHaveBeenCalled();
    await sdk.inspectLaPoste(pdf, 'L24A');
    await sdk.importFirstPdfPage(pdf, 203).catch(() => undefined);
    await sdk
      .laPosteSlotDocument(pdf, 'L24A', {
        id: 'L24A:1:1',
        sourcePage: 1,
        slot: 1,
        occupied: true,
        widthMm: 63.5,
        heightMm: 33.9,
        preview: { width: 1, height: 1, rgba: new Uint8Array(4) },
      })
      .catch(() => undefined);
    expect(loadPdf).toHaveBeenCalledOnce();
    // The slot the inspection did not give is imported again, alone (story E3-21b).
    expect(worker.importLaPoste).toHaveBeenCalledTimes(2);
    expect(worker.importLaPoste.mock.calls[1][1]).toBe(JSON.stringify({ format: 'L24A', dpi: 203, pages: [1] }));
    expect(worker.importPdf.mock.calls[0][1]).toBe(JSON.stringify({ dpi: 203, pages: [1] }));
  });

  it('fails an import whose load failed with engine.unknown, and loads the module again for the next import', async () => {
    const worker = fakeWasm();
    const loadPdf = vi.fn(async () => worker).mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const { sdk } = connect({ load: async () => ({ studio: worker, loadPdf }) });
    const failed = await sdk.importFirstPdfPage(pdf, 203).catch((thrown: unknown) => thrown);
    expect(String(failed)).toBe(`Error: ${UNKNOWN}`);
    expect(worker.importPdf).not.toHaveBeenCalled();
    await expect(sdk.importFirstPdfPage(pdf, 203)).rejects.toThrow('PDF contains no page.');
    expect(loadPdf).toHaveBeenCalledTimes(2);
    // The other calls never needed it.
    await expect(sdk.validate(defaultDocument())).resolves.toEqual({ valid: true, errors: [] });
  });
});

describe('the Studio module, compiled once in the worker (E2-29, E2-34)', () => {
  /** The smallest valid module: what crosses is a `WebAssembly.Module`, whatever it holds. */
  const compiled = () => new WebAssembly.Module(Uint8Array.of(0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00));

  /**
   * The worker serves what `load` gives, and plans with what `loadPrinters` gives; the page makes its printer methods of
   * `page`'s module in `startWorkerSdk`, with the Studio build the worker reports, or an unknown one where it reports
   * none, as the app does. `received` and `printerModules` hold what the page got of each module.
   */
  function start(
    load: (worker: FakeWasm) => ReturnType<Parameters<typeof serveEngine>[0]>,
    loadPrinters?: (worker: FakeWasm) => PrinterModules | Promise<PrinterModules>,
  ) {
    const worker = fakeWasm();
    const page = fakeWasm();
    const { port1, port2 } = new MessageChannel();
    const dispatcher = serveEngine(() => load(worker), port2, loadPrinters && (() => loadPrinters(worker)));
    const received: (WebAssembly.Module | undefined)[] = [];
    const builds: (SdkBuildInfo | undefined)[] = [];
    const printerModules: (WebAssembly.Module | undefined)[] = [];
    const sdk = startWorkerSdk(port1, async ({ printers, studio }: PostedModules) => {
      printerModules.push(await printers);
      const { module, buildInfo: studioBuild } = await studio;
      received.push(module);
      builds.push(studioBuild);
      return { ...createPrinterMethods(page), buildInfo: studioBuild ?? parseBuildInfo('{}') };
    });
    cleanups.push(() => {
      dispatcher.close();
      port1.close();
      port2.close();
    });
    return { sdk, worker, page, received, builds, printerModules };
  }

  it("posts the module in ready after making the inline host's calls, and the page gets that module", async () => {
    const module = compiled();
    const { sdk, worker, page, received, builds } = start((worker) => ({ ...both(worker), module }));
    const ready = await sdk;
    expect(received).toHaveLength(1);
    expect(received[0]).toBeInstanceOf(WebAssembly.Module);
    // `buildInfo` for the worker's adapter, then once more for the warm-up, with `evaluate`: the inline host's calls.
    expect(worker.buildInfo).toHaveBeenCalledTimes(2);
    expect(worker.evaluate).toHaveBeenCalled();
    // The worker never calls the printer module: it does not load it.
    for (const name of ['printerCapabilities', 'mediaPresets', 'statusPlan', 'parseStatus', 'plan', 'executePlan'])
      expect(worker[name as keyof FakeWasm], name).not.toHaveBeenCalled();
    // Then the page serves the printer calls and the worker the document calls, as before.
    expect((await ready.printerDefinitions()).map((printer) => printer.id)).toEqual(['m110s']);
    expect(page.printerCapabilities).toHaveBeenCalledTimes(1);
    expect(await ready.exportPng(defaultDocument())).toEqual(new Uint8Array([137, 80, 78, 71]));
    expect(worker.exportDocument).toHaveBeenCalledTimes(1);
    expect(page.exportDocument).not.toHaveBeenCalled();
    // The Studio build is the one the worker reported in ready; the page read only its printer module's.
    expect(builds).toEqual([BUILD]);
    expect(ready.buildInfo).toEqual(BUILD);
    expect(ready.printerBuildInfo).toEqual(BUILD);
    expect(page.buildInfo).toHaveBeenCalledTimes(1);
  });

  it('is ready even when a warm-up call fails', async () => {
    const { sdk, received } = start((worker) => {
      worker.buildInfo.mockReturnValueOnce(JSON.stringify(BUILD)).mockImplementation(() => {
        throw new Error('unexpected build');
      });
      return { ...both(worker), module: compiled() };
    });
    const ready = await sdk;
    expect(received[0]).toBeInstanceOf(WebAssembly.Module);
    expect(await ready.validate(defaultDocument())).toEqual({ valid: true, errors: [] });
  });

  it('gives the page no module, and makes no warm-up call, where the worker loads the module without it', async () => {
    const { sdk, worker, received, builds } = start(async (worker) => both(worker));
    const ready = await sdk;
    expect(received).toEqual([undefined]);
    expect(builds).toEqual([BUILD]);
    expect(worker.buildInfo).toHaveBeenCalledTimes(1);
    expect(worker.evaluate).not.toHaveBeenCalled();
    expect((await ready.exportPdf([defaultDocument()])).bytes).toEqual(new Uint8Array([37, 80, 68, 70]));
  });

  describe('compileModule', () => {
    const bytes = () => Uint8Array.of(0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00);
    const response = (body: Uint8Array<ArrayBuffer>, type: string, status = 200) =>
      new Response(body, { status, headers: { 'Content-Type': type } });

    it('compiles a module sent as application/wasm while it downloads', async () => {
      const streaming = vi.spyOn(WebAssembly, 'compileStreaming');
      cleanups.push(() => streaming.mockRestore());
      expect(await compileModule(response(bytes(), 'application/wasm'))).toBeInstanceOf(WebAssembly.Module);
      expect(streaming).toHaveBeenCalledTimes(1);
    });

    it('compiles from the bytes a module sent with another type, which compileStreaming refuses', async () => {
      const compile = vi.spyOn(WebAssembly, 'compile');
      cleanups.push(() => compile.mockRestore());
      expect(await compileModule(Promise.resolve(response(bytes(), 'application/octet-stream')))).toBeInstanceOf(
        WebAssembly.Module,
      );
      expect(compile).toHaveBeenCalledTimes(1);
    });

    it('compiles from the bytes where compileStreaming is missing', async () => {
      const streaming = WebAssembly.compileStreaming;
      // @ts-expect-error: a browser without compileStreaming (Safari before 15).
      delete WebAssembly.compileStreaming;
      cleanups.push(() => (WebAssembly.compileStreaming = streaming));
      expect(await compileModule(response(bytes(), 'application/wasm'))).toBeInstanceOf(WebAssembly.Module);
    });

    it('fails for a broken module sent as application/wasm, and for a failed fetch', async () => {
      await expect(compileModule(response(Uint8Array.of(1, 2, 3), 'application/wasm'))).rejects.toThrow(
        WebAssembly.CompileError,
      );
      await expect(compileModule(response(bytes(), 'text/html', 404))).rejects.toThrow('failed to fetch Wasm: 404');
    });
  });

  it('gives the page no module where the worker could not start, and the document calls fail with engine.unknown', async () => {
    const { sdk, page, received, builds } = start(async () =>
      Promise.reject(new Error('WebAssembly.compileStreaming(): bad magic')),
    );
    const ready = await sdk;
    expect(received).toEqual([undefined]);
    // No build from the worker: the Studio build is unknown, and the page loads no Studio module to read it.
    expect(builds).toEqual([undefined]);
    expect(ready.buildInfo).toEqual(parseBuildInfo('{}'));
    expect(page.buildInfo).toHaveBeenCalledTimes(1);
    expect((await ready.printerDefinitions()).map((printer) => printer.id)).toEqual(['m110s']);
    await expect(ready.exportPng(defaultDocument())).rejects.toThrow(UNKNOWN);
  });
});

describe('the printer module, compiled and warmed up in the worker and posted to the page (E2-45a)', () => {
  const compiled = () => new WebAssembly.Module(Uint8Array.of(0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00));
  const PRESET = JSON.stringify([{ id: '50x30', name: '50 x 30 mm', widthMm: 50, heightMm: 30, shape: 'rectangle' }]);
  /** The page's ends of the channels `start` made, in order. */
  const endpoints: MessagePort[] = [];

  function start(
    load: () => Promise<EngineModules>,
    loadPrinters?: (worker: FakeWasm) => PrinterModules | Promise<PrinterModules>,
  ) {
    const worker = fakeWasm();
    worker.mediaPresets.mockReturnValue(PRESET);
    const page = fakeWasm();
    const { port1, port2 } = new MessageChannel();
    const dispatcher = serveEngine(load, port2, loadPrinters && (() => loadPrinters(worker)));
    const order: string[] = [];
    let printerModule: WebAssembly.Module | undefined;
    endpoints.push(port1);
    const sdk = startWorkerSdk(port1, async ({ printers, studio }: PostedModules) => {
      printers.then(
        () => order.push('printers'),
        () => undefined,
      );
      studio.then(
        () => order.push('studio'),
        () => undefined,
      );
      printerModule = await printers;
      const { buildInfo } = await studio;
      return { ...createPrinterMethods(page), buildInfo: buildInfo ?? parseBuildInfo('{}') };
    });
    cleanups.push(() => {
      dispatcher.close();
      port1.close();
      port2.close();
    });
    return { sdk, worker, page, order, printerModule: () => printerModule };
  }

  it('posts the module once it has made the warm-up calls, before the Studio module is ready', async () => {
    const module = compiled();
    let studioReady!: (modules: EngineModules) => void;
    const studio = fakeWasm();
    const { sdk, worker, order, printerModule } = start(
      () => new Promise((resolve) => (studioReady = resolve)),
      (worker) => ({ printers: worker, module }),
    );
    await vi.waitFor(() => expect(order).toEqual(['printers']));
    expect(printerModule()).toBeInstanceOf(WebAssembly.Module);
    // The page's printer calls and a one-page plan, before the module went.
    expect(worker.printerCapabilities).toHaveBeenCalledTimes(1);
    expect(worker.mediaPresets).toHaveBeenCalledWith('m110s');
    expect(worker.statusPlan).toHaveBeenCalledWith('m110s');
    expect(worker.parseStatus).toHaveBeenCalledTimes(1);
    expect(worker.plan).toHaveBeenCalledTimes(1);
    expect((worker.plan.mock.calls[0][1] as SdkMonoPage[])[0]).toMatchObject({ width: 400, height: 240, dpi: 203 });
    expect(worker.executePlan).not.toHaveBeenCalled();
    studioReady(both(studio));
    const ready = await sdk;
    expect(order).toEqual(['printers', 'studio']);
    // The worker plans the prints with it.
    worker.plan.mockClear();
    await ready.plan(defaultDocument(), (await ready.printerDefinitions())[0], { copies: 1 });
    expect(worker.plan).toHaveBeenCalledTimes(1);
    expect(studio.renderMonoPageV6).toHaveBeenCalledTimes(1);
  });

  it('gives the page none where the worker loads none, and every print then fails', async () => {
    const { sdk, worker, page, printerModule } = start(async () => both(fakeWasm()));
    const ready = await sdk;
    expect(printerModule()).toBeUndefined();
    const [printer] = await ready.printerDefinitions();
    expect(page.printerCapabilities).toHaveBeenCalledTimes(1);
    await expect(ready.plan(defaultDocument(), printer, { copies: 1 })).rejects.toThrow(
      'The engine failed with an error it did not describe.',
    );
    expect(worker.plan).not.toHaveBeenCalled();
    expect(await ready.exportPng(defaultDocument())).toEqual(new Uint8Array([137, 80, 78, 71]));
  });

  it('gives the page none where the module did not load, or traps in its warm-up, and the prints fail', async () => {
    for (const loadPrinters of [
      async (): Promise<PrinterModules> => Promise.reject(new Error('failed to fetch Wasm: 404 Not Found')),
      (worker: FakeWasm): PrinterModules => {
        worker.statusPlan.mockImplementation(() => {
          throw new WebAssembly.RuntimeError('unreachable');
        });
        return { printers: worker, module: compiled() };
      },
    ]) {
      const { sdk, printerModule } = start(async () => both(fakeWasm()), loadPrinters);
      const ready = await sdk;
      expect(printerModule()).toBeUndefined();
      const [printer] = await ready.printerDefinitions();
      const error = await ready.plan(defaultDocument(), printer, { copies: 1 }).catch((thrown: unknown) => thrown);
      // The worker's start of the printer module failed, which the engine does not describe (story E3-21b).
      expect(error).toBeInstanceOf(Error);
      expect(String(error)).toBe(`Error: ${UNKNOWN}`);
      // The Studio module's calls go on.
      expect(await ready.validate(defaultDocument())).toEqual({ valid: true, errors: [] });
    }
  });

  it('posts it without the module where it compiled none, and the page compiles its own', async () => {
    const { sdk, order, printerModule } = start(
      async () => both(fakeWasm()),
      (worker) => ({ printers: worker }),
    );
    await sdk;
    expect(order).toEqual(expect.arrayContaining(['printers', 'studio']));
    expect(printerModule()).toBeUndefined();
  });

  it('is ready without waiting for the printer warm-up, and a print made meanwhile waits for the module', async () => {
    let printersReady!: (modules: PrinterModules) => void;
    const printers = fakeWasm();
    printers.mediaPresets.mockReturnValue(PRESET);
    const studio = fakeWasm();
    const { port1, port2 } = new MessageChannel();
    const dispatcher = serveEngine(
      async () => both(studio),
      port2,
      () => new Promise((resolve) => (printersReady = resolve)),
    );
    const sdk = createWorkerSdk(port1, pageOf(fakeWasm()));
    cleanups.push(() => {
      dispatcher.close();
      port1.close();
      port2.close();
    });
    // The Studio module's calls are answered while the printer module still loads.
    expect(await sdk.validate(defaultDocument())).toEqual({ valid: true, errors: [] });
    const [printer] = await sdk.printerDefinitions();
    const planned = sdk.plan(defaultDocument(), printer, { copies: 1 });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(printers.plan).not.toHaveBeenCalled();
    printersReady({ printers });
    await expect(planned).resolves.toMatchObject({ protocol: 'brother' });
    // The warm-up's plan, then the print's.
    expect(printers.plan).toHaveBeenCalledTimes(2);
  });

  it('gives the page none where the worker stops before its printer module comes', async () => {
    const { sdk, order, printerModule } = start(
      async () => both(fakeWasm()),
      () => new Promise<never>(() => undefined),
    );
    await vi.waitFor(() => expect(order).toEqual(['studio']));
    expect(printerModule()).toBeUndefined();
    endpoints.at(-1)!.dispatchEvent(new Event('error'));
    await sdk;
    expect(order).toEqual(['studio', 'printers']);
    expect(printerModule()).toBeUndefined();
  });
});

describe('stale calls and long jobs (E2-30)', () => {
  /** A module the worker has not finished loading: the calls the page posts meanwhile wait in its queue. */
  function loading() {
    let resolve!: (modules: EngineModules) => void;
    const promise = new Promise<EngineModules>((done) => (resolve = done));
    return { load: () => promise, resolve };
  }

  it('drops a call whose signal fires while it waits, and rejects it at once with an AbortError', async () => {
    const module = loading();
    const { sdk, worker } = connect({ load: module.load });
    const document = defaultDocument();
    const controller = new AbortController();
    const stale = sdk.render(document, { exactThermal: true }, { signal: controller.signal });
    const materialized = sdk.materializeRecord(document, {}, undefined, { signal: controller.signal });
    const measured = sdk.measure!(document);
    controller.abort();
    for (const call of [stale, materialized]) {
      const error = await call.catch((reason: unknown) => reason);
      expect(error).toBeInstanceOf(DOMException);
      expect(error).toMatchObject({ name: 'AbortError', message: 'The call was cancelled.' });
    }
    module.resolve(both(worker));
    expect((await measured).layoutVersion).toBe('layout-v1');
    expect(worker.renderPage).not.toHaveBeenCalled();
    expect(worker.exportDocument).not.toHaveBeenCalled();
    expect(worker.materialize).not.toHaveBeenCalled();
  });

  it('rejects a call whose signal has already fired without posting or counting it', async () => {
    const calls: string[] = [];
    const { sdk, worker } = connect({ onCall: (call) => calls.push(call) });
    const signal = AbortSignal.abort();
    const document = defaultDocument();
    await expect(sdk.render(document, undefined, { signal })).rejects.toMatchObject({ name: 'AbortError' });
    await expect(sdk.measure!(document, { signal })).rejects.toMatchObject({ name: 'AbortError' });
    await expect(sdk.exportPdf([document], { signal })).rejects.toMatchObject({ name: 'AbortError' });
    await expect(sdk.materializeZoneBatch(document, [], { zoneIds: ['a'] }, { signal })).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(calls).toEqual([]);
    await sdk.exportPdf([document]);
    expect(worker.measure).not.toHaveBeenCalled();
    expect(worker.exportDocument).toHaveBeenCalledOnce();
  });

  it('keeps the call on the page and sends the arguments before it, as the adapter takes them', async () => {
    const calls: string[] = [];
    const { sdk, worker } = connect({ onCall: (call) => calls.push(call) });
    const { signal } = new AbortController();
    const document = defaultDocument();
    const options = { locale: 'fr-FR', currentDate: '2026-12-23' };
    await sdk.materializeRecord(document, { name: 'Ada' }, options, { signal });
    await sdk.materializeZoneBatch(document, [{ name: 'Ada' }], { ...options, zoneIds: ['a'] }, { signal });
    await sdk.exportPdf([document], { signal });
    await sdk.measure!(document, { signal });
    const inline = fakeWasm();
    const page = createPrinterSdk(inline, inline);
    await page.materializeRecord(document, { name: 'Ada' }, options, { signal });
    await page.materializeZoneBatch(document, [{ name: 'Ada' }], { ...options, zoneIds: ['a'] }, { signal });
    expect(worker.materialize.mock.calls).toEqual(inline.materialize.mock.calls);
    expect(worker.materializeZoneBatchV6.mock.calls).toEqual(inline.materializeZoneBatchV6.mock.calls);
    expect(worker.exportDocument).toHaveBeenCalledOnce();
    expect(calls).toEqual(['materialize', 'measure']);
  });

  it("rejects in the page's own adapter too, before the module is called", async () => {
    const inline = fakeWasm();
    const page = createPrinterSdk(inline, inline);
    const signal = AbortSignal.abort();
    const document = defaultDocument();
    const calls = [
      page.render(document, undefined, { signal }),
      page.measure(document, { signal }),
      page.exportPdf([document], { signal }),
      page.materializeRecord(document, {}, undefined, { signal }),
      page.materializeZoneBatch(document, [], { zoneIds: ['a'] }, { signal }),
    ];
    for (const call of calls)
      await expect(call).rejects.toMatchObject({ name: 'AbortError', message: 'The call was cancelled.' });
    for (const name of ['renderPage', 'measure', 'exportDocument', 'materialize', 'materializeZoneBatchV6'])
      expect(inline[name as keyof FakeWasm], name).not.toHaveBeenCalled();
  });

  it('stops waiting for a call that runs when its signal fires, and runs the next call', async () => {
    const { sdk, worker } = connect();
    const controller = new AbortController();
    worker.measure.mockImplementationOnce(() => {
      controller.abort();
      return JSON.stringify(MEASUREMENT);
    });
    await expect(sdk.measure!(defaultDocument(), { signal: controller.signal })).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(worker.measure).toHaveBeenCalledOnce();
    expect((await sdk.measure!(defaultDocument())).layoutVersion).toBe('layout-v1');
  });

  it("runs a preview asked for during a batch export before the export's next chunk", async () => {
    // The real module in the worker, each function it calls logged in order. While the export's first chunk runs
    // there, the page asks for a preview (a worker and a page run at once; here they share one thread).
    const order: string[] = [];
    let preview: Promise<Uint8Array> | undefined;
    const logged = Object.fromEntries(
      Object.entries(studioNode).map(([name, value]) => [
        name,
        typeof value === 'function'
          ? (...args: unknown[]) => {
              // An export is named by its format (story E3-21): the chunks are PDFs, the preview a PNG.
              const call =
                name === 'exportDocument'
                  ? `export ${(JSON.parse(args[1] as string) as { format: string }).format}`
                  : name;
              order.push(call);
              if (call === 'export pdf') preview ??= sdk.exportPng(jobs[0].document);
              return (value as (...input: unknown[]) => unknown)(...args);
            }
          : value,
      ]),
    ) as unknown as StudioSdkWasm;
    const printers = printerNode as unknown as PrinterSdkWasm;
    const { sdk } = connect({ load: async () => ({ studio: logged, printers }) });
    const jobs = Array.from({ length: 300 }, (_, index) => {
      const document = setPage(defaultDocument(), { width: 20 + (index % 5) });
      return { document, copies: 1 };
    });
    const progress: number[] = [];
    const pdf = await exportBatchPdf(sdk, jobs, { onProgress: ({ done }) => progress.push(done) });
    const png = await preview!;
    expect(order.filter((name) => name.startsWith('export '))).toEqual([
      'export pdf',
      'export png',
      'export pdf',
      'export pdf',
    ]);
    expect(progress).toEqual([100, 200, 300]);
    expect([...png.subarray(0, 4)]).toEqual([137, 80, 78, 71]);
    // The same bytes as the export on the page.
    const inline = await exportBatchPdf(createPrinterSdk(studioNode as unknown as StudioSdkWasm, printers), jobs);
    expect(Buffer.from(pdf.bytes).equals(Buffer.from(inline.bytes))).toBe(true);
  });
});

describe('a worker that stops (E2-32)', () => {
  const STOPPED = 'The label engine stopped. Try again.';
  const trap = () => {
    throw new WebAssembly.RuntimeError('unreachable');
  };

  afterEach(() => {
    vi.useRealTimers();
  });

  /**
   * The page's SDK with `startWorker`: each worker serves a module of its own, which `prepare` may change first, or
   * never loads one where it returns `'never'`. A worker's `terminate` stops its dispatcher, as the browser stops a
   * worker.
   */
  function restartable(prepare: (worker: FakeWasm, index: number) => void | 'never' | 'compiled' = () => undefined) {
    const workers: { wasm: FakeWasm; port: MessagePort; terminated: boolean }[] = [];
    const startWorker = (): EngineWorkerEndpoint => {
      const wasm = fakeWasm();
      const how = prepare(wasm, workers.length);
      const { port1, port2 } = new MessageChannel();
      const dispatcher = serveEngine(
        () =>
          how === 'never'
            ? new Promise<never>(() => undefined)
            : how === 'compiled'
              ? // The smallest valid module, as E2-29's worker gives it: the worker warms the module up first.
                {
                  ...both(wasm),
                  module: new WebAssembly.Module(Uint8Array.of(0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00)),
                }
              : both(wasm),
        port2,
        // A printer module of its own, which the Studio module's traps leave alone.
        printersOf(fakeWasm()),
      );
      const worker = { wasm, port: port1, terminated: false };
      workers.push(worker);
      cleanups.push(() => {
        dispatcher.close();
        port1.close();
        port2.close();
      });
      return Object.assign(port1, {
        terminate() {
          worker.terminated = true;
          dispatcher.close();
        },
      });
    };
    const sdk = createWorkerSdk(startWorker(), pageOf(fakeWasm()), { startWorker });
    return { sdk, workers };
  }

  it('fails a print whose worker stops between two parts, and never plans the rest in a new one (E2-45a)', async () => {
    const { sdk, workers } = restartable();
    const brother = { ...(await sdk.printerDefinitions())[0], protocols: ['brother'] };
    let renders = 0;
    workers[0].wasm.renderMonoPageV6.mockImplementation(() => {
      // A preview's render traps while the first part waits for its answer: the worker stops after the part.
      if (++renders === 16) void sdk.exportPng(defaultDocument()).catch(() => undefined);
      return {
        kind: 'mono',
        width: 8,
        height: 1,
        dpi: 203,
        pixels: new Uint8Array(1),
        media: { widthUm: 1_000, heightUm: 125, continuous: false },
      };
    });
    workers[0].wasm.exportDocument.mockImplementation(trap);
    const documents = Array.from({ length: 40 }, () => defaultDocument());
    await expect(sdk.planBatch!(documents, brother, { copies: 1 })).rejects.toThrow(STOPPED);
    expect(workers[0].terminated).toBe(true);
    // No part of the job reached a new worker.
    expect(workers.slice(1).every(({ wasm }) => wasm.renderMonoPageV6.mock.calls.length === 0)).toBe(true);
    // The next print runs whole in a new worker.
    await sdk.planBatch!(documents, brother, { copies: 1 });
    expect(workers.at(-1)!.wasm.renderMonoPageV6).toHaveBeenCalledTimes(40);
  });

  it('fails the running and queued calls once with engine.crashed, and runs the next call in a new worker', async () => {
    const { sdk, workers } = restartable();
    const document = defaultDocument();
    await sdk.validate(document);
    const pending = [sdk.exportPng(document), sdk.measure!(document), sdk.exportPdf([document])];
    workers[0].port.dispatchEvent(new Event('error'));
    for (const call of pending) {
      const error = await call.catch((thrown: unknown) => thrown);
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toBe(STOPPED);
      expect(String(error)).toBe(`Error: ${STOPPED}`);
    }
    expect(workers[0].terminated).toBe(true);
    expect(workers).toHaveLength(1);
    expect((await sdk.measure!(document)).layoutVersion).toBe('layout-v1');
    expect(workers).toHaveLength(2);
    expect(workers[1].wasm.measure).toHaveBeenCalledOnce();
    // Later calls stay on the new worker.
    await sdk.validate(document);
    expect(workers).toHaveLength(2);
  });

  it('stops a worker whose module traps: the call and those queued behind it fail, and none reaches the module', async () => {
    const { sdk, workers } = restartable((worker, index) => {
      if (index === 0) worker.measure.mockImplementation(trap);
    });
    const document = defaultDocument();
    const trapped = sdk.measure!(document);
    const queued = sdk.validate(document);
    for (const call of [trapped, queued]) await expect(call).rejects.toThrow(STOPPED);
    expect(workers[0].wasm.validate).not.toHaveBeenCalled();
    expect(workers[0].terminated).toBe(true);
    expect(await sdk.validate(document)).toEqual({ valid: true, errors: [] });
    expect(workers).toHaveLength(2);
  });

  it('stops a worker whose module traps inside a call the adapter wraps in an error of its own', async () => {
    // The adapter turns any error of these into a DocumentMaterializationError (`materialize.unknown`).
    const { sdk, workers } = restartable((worker, index) => {
      if (index === 0) worker.materialize.mockImplementation(trap);
      if (index === 1) worker.materializeZoneBatchV6.mockImplementation(trap);
    });
    const document = defaultDocument();
    await expect(sdk.materializeRecord(document, {})).rejects.toThrow(STOPPED);
    expect(workers[0].terminated).toBe(true);
    await expect(sdk.materializeZoneBatch(document, [{}], { zoneIds: ['a'] })).rejects.toThrow(STOPPED);
    expect(workers[1].terminated).toBe(true);
    expect(await sdk.validate(document)).toEqual({ valid: true, errors: [] });
    expect(workers).toHaveLength(3);
    expect(workers[2].terminated).toBe(false);
  });

  it('stops a worker whose PDF module traps, and the new worker loads its own on its first import (E2-38)', async () => {
    const { sdk, workers } = restartable((worker, index) => {
      if (index === 0) worker.importLaPoste.mockImplementation(trap);
    });
    const pdf = new Uint8Array([37, 80, 68, 70]);
    await expect(sdk.inspectLaPoste(pdf, 'L24A')).rejects.toThrow(STOPPED);
    expect(workers[0].terminated).toBe(true);
    await expect(sdk.inspectLaPoste(pdf, 'L24A')).resolves.toEqual([]);
    expect(workers).toHaveLength(2);
    expect(workers[1].wasm.importLaPoste).toHaveBeenCalledOnce();
  });

  it('counts a call stack that ran out as a trap, and leaves other RangeErrors to engine.unknown', async () => {
    const recursion = Object.assign(new Error('too much recursion'), { name: 'InternalError' });
    const { sdk, workers } = restartable((worker, index) => {
      if (index === 0)
        worker.exportDocument.mockImplementation(() => {
          throw new RangeError('Maximum call stack size exceeded');
        });
      if (index === 1)
        worker.exportDocument.mockImplementation(() => {
          throw recursion;
        });
      if (index === 2)
        worker.exportDocument.mockImplementationOnce(() => {
          throw new RangeError('Invalid array length');
        });
    });
    const document = defaultDocument();
    await expect(sdk.exportPng(document)).rejects.toThrow(STOPPED);
    await expect(sdk.exportPng(document)).rejects.toThrow(STOPPED);
    expect(workers.map((worker) => worker.terminated)).toEqual([true, true]);
    const error = await sdk.exportPng(document).catch((thrown: unknown) => thrown);
    expect(String(error)).toBe(`Error: ${UNKNOWN}`);
    expect([...(await sdk.exportPng(document))]).toEqual([137, 80, 78, 71]);
    expect(workers).toHaveLength(3);
    expect(workers[2].terminated).toBe(false);
  });

  it('fails the start of a worker whose module traps in the warm-up, and does not replace it', async () => {
    const { sdk, workers } = restartable((worker, index) => {
      worker.buildInfo.mockReturnValueOnce(JSON.stringify(BUILD)).mockImplementation(trap);
      return index === 0 ? 'compiled' : undefined;
    });
    const document = defaultDocument();
    // The start fails with engine.unknown, not engine.crashed, so the page does not replace the worker.
    for (let index = 0; index < 5; index++) {
      const error = await sdk.validate(document).catch((thrown: unknown) => thrown);
      expect(String(error)).toBe(`Error: ${UNKNOWN}`);
    }
    expect(workers).toHaveLength(1);
    expect(workers[0].wasm.buildInfo).toHaveBeenCalledTimes(2);
    expect(workers[0].wasm.validate).not.toHaveBeenCalled();
  });

  it("fails the start of a worker whose module traps in the warm-up's evaluate", async () => {
    const { sdk, workers } = restartable((worker, index) => {
      worker.evaluate.mockImplementation(trap);
      return index === 0 ? 'compiled' : undefined;
    });
    const error = await sdk.validate(defaultDocument()).catch((thrown: unknown) => thrown);
    expect(String(error)).toBe(`Error: ${UNKNOWN}`);
    expect(workers).toHaveLength(1);
    expect(workers[0].wasm.evaluate).toHaveBeenCalledOnce();
    expect(workers[0].wasm.validate).not.toHaveBeenCalled();
  });

  it('answers every call after a trap with engine.crashed, without calling the module again', async () => {
    const wasm = fakeWasm();
    wasm.measure.mockImplementation(trap);
    const { port1, port2 } = new MessageChannel();
    const dispatcher = serveEngine(async () => both(wasm), port2);
    const client = createHostClient(port1, { transferArguments: false });
    cleanups.push(() => {
      dispatcher.close();
      client.close({ version: 1, code: 'test.closed', message: 'Closed.' });
      port1.close();
      port2.close();
    });
    // The wire's arguments: the call's, and the resources the page shares (story E2-31).
    const args = (...input: unknown[]) => [input, { puts: [], shared: [] }];
    const crashed = { version: 1, code: 'engine.crashed', message: STOPPED };
    await expect(client.call('measure', args(defaultDocument(), {}))).rejects.toEqual(crashed);
    await expect(client.call('validate', args(new Uint8Array(2), { container: 'flat' }))).rejects.toEqual(crashed);
    expect(wasm.validate).not.toHaveBeenCalled();
  });

  it('answers engine.crashed when the module traps as the worker puts a resource into it (story E2-35)', async () => {
    const wasm = fakeWasm();
    wasm.putResource.mockImplementation(trap);
    const { port1, port2 } = new MessageChannel();
    const dispatcher = serveEngine(async () => both(wasm), port2);
    const client = createHostClient(port1, { transferArguments: false });
    cleanups.push(() => {
      dispatcher.close();
      client.close({ version: 1, code: 'test.closed', message: 'Closed.' });
      port1.close();
      port2.close();
    });
    const key = 'a'.repeat(64);
    const document = {
      ...defaultDocument(),
      resources: [{ id: 'art', name: 'a.png', mimeType: 'image/png', sha256: key, data: '' }],
    };
    const path = [0, 'resources', 0, 'data'];
    const call = [[document, {}], { puts: [{ key, data: 'AAAA' }], shared: [{ path, key }] }];
    const crashed = { version: 1, code: 'engine.crashed', message: STOPPED };
    await expect(client.call('measure', call)).rejects.toEqual(crashed);
    expect(wasm.putResource).toHaveBeenCalledOnce();
    expect(wasm.measure).not.toHaveBeenCalled();
    await expect(client.call('measure', [[defaultDocument(), {}], { puts: [], shared: [] }])).rejects.toEqual(crashed);
  });

  it('fails the calls of a worker that could not start with engine.unknown, and starts another for the next', async () => {
    const { sdk, workers } = restartable((_, index) => (index === 0 ? 'never' : undefined));
    const document = defaultDocument();
    const pending = sdk.validate(document);
    workers[0].port.dispatchEvent(new Event('error'));
    await expect(pending).rejects.toThrow('The engine failed with an error it did not describe.');
    expect(await sdk.validate(document)).toEqual({ valid: true, errors: [] });
    expect(workers).toHaveLength(2);
  });

  it('replaces three workers that stop in a row at once, then one every 5 seconds, until a call is answered', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // Every worker's module traps in `validate`, and measures as usual.
    const { sdk, workers } = restartable((worker) => {
      worker.validate.mockImplementation(trap);
    });
    const document = defaultDocument();
    for (let index = 0; index < 4; index++) await expect(sdk.validate(document)).rejects.toThrow(STOPPED);
    // The first worker and three that replaced it, each stopped.
    expect(workers).toHaveLength(4);
    await expect(sdk.measure!(document)).rejects.toThrow(STOPPED);
    expect(workers).toHaveLength(4);
    vi.setSystemTime(Date.now() + 4_999);
    await expect(sdk.measure!(document)).rejects.toThrow(STOPPED);
    expect(workers).toHaveLength(4);
    vi.setSystemTime(Date.now() + 1);
    expect((await sdk.measure!(document)).layoutVersion).toBe('layout-v1');
    expect(workers).toHaveLength(5);
    // The answered call starts the count again: the next worker that stops is replaced at once.
    await expect(sdk.validate(document)).rejects.toThrow(STOPPED);
    expect((await sdk.measure!(document)).layoutVersion).toBe('layout-v1');
    expect(workers).toHaveLength(6);
  });

  it('starts the count of workers that stopped again on any answer of a worker, an error included', async () => {
    // Every worker's module traps in `validate`, and fails to measure with a wire error of its own.
    const { sdk, workers } = restartable((worker) => {
      worker.validate.mockImplementation(trap);
      worker.measure.mockImplementation(() => {
        throw TOO_LARGE;
      });
    });
    const document = defaultDocument();
    for (let index = 0; index < 3; index++) await expect(sdk.validate(document)).rejects.toThrow(STOPPED);
    await expect(sdk.measure!(document)).rejects.toBeInstanceOf(StudioSdkError);
    for (let index = 0; index < 2; index++) await expect(sdk.validate(document)).rejects.toThrow(STOPPED);
    // Five workers stopped, but not in a row: the next starts at once.
    await expect(sdk.measure!(document)).rejects.toBeInstanceOf(StudioSdkError);
    expect(workers).toHaveLength(6);
  });

  it('fails every later call as the pending ones failed when no worker can be started', async () => {
    const { sdk, port } = connect();
    const document = defaultDocument();
    await sdk.validate(document);
    const pending = sdk.measure!(document);
    port.dispatchEvent(new Event('error'));
    await expect(pending).rejects.toThrow(STOPPED);
    await expect(sdk.validate(document)).rejects.toThrow(STOPPED);
  });
});
