// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { Worker } from 'node:worker_threads';
import * as printerNode from '@makersbrain/printer-sdk/node';
import * as studioNode from '@makersbrain/studio-sdk/node';
import * as pdfNode from '@makersbrain/studio-sdk/pdf/node';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { pdfWorkerFile, pdfWrapper } from './helpers/pdf-wrapper.js';
import { crashedError, engineErrorMessage, isEngineError, type EngineError } from '../src/engine/engine.js';
import { cancelledError, unknownError } from '../src/engine/host.js';
import { DocumentMaterializationError, structuredMaterializationError } from '../src/engine/materialization.js';
import {
  createPrinterMethods,
  parseBuildInfo,
  type PdfCallOptions,
  type PdfSdkWasm,
  type PrinterSdkWasm,
  type StudioSdkWasm,
} from '../src/engine/printer-sdk-adapter.js';
import { resourceMissingError } from '../src/engine/resource-store.js';
import type { SheetDiagnostic } from '../src/engine/sdk-types.js';
import {
  noticeLines,
  STUDIO_ERROR_CODES,
  STUDIO_NOTICE_CODES,
  StudioSdkError,
  studioError,
  uniqueNotices,
  withStudioErrors,
} from '../src/engine/studio-errors.js';
import { createModuleMethods, type PdfEngineModule, type StudioEngineModule } from '../src/engine/module-engine.js';
import { createWorkerSdk, serveEngine } from '../src/engine/worker-sdk.js';
import type { StudioDocument } from '../src/model/generated.js';
import { defaultDocument, type LabelDocument } from '../src/model/model.js';
import { withElements } from './helpers/text.js';

/**
 * Story E2-36: every export of the Studio module rejects with the safe wire error of the architecture review plan,
 * section 8.2, and the editor shows each code's fixed message where it showed the Rust error's text (question 9).
 *
 * The cases are mb-studio-sdk's `fixtures/engine-errors.json`, read from the checkout the linked package is built from
 * (in CI, the checkout at `.github/studio-sdk-ref`): each code with its message, and per case a request to an export,
 * with the marker `e2-36-marker` wherever a value of the request could reach a message, and the wire error it gets.
 * Each runs through the Node build, through the adapter, and some through the engine worker as the app runs it. The
 * cases of `normalizePdf` and `extractLaPostePdf` run in the PDF module (story E2-38), which throws the same errors,
 * and through its wrapper (`@makersbrain/studio-sdk/pdf`, story E3-51), whose importer runs each call in a worker of its
 * own and rejects with them; the engine worker runs the PDF calls through an importer, as the app does. A PDF of
 * `fixtures/pdf-bombs` that exhausts the module is refused there with `pdf.too_large` and `details.limit` `memory`.
 */

interface ErrorCase {
  name: string;
  export: string;
  args: unknown[];
  error: EngineError;
  /** A test-build feature the case needs (`small-store`, story E2-47): the shipped build skips it. */
  feature?: string;
  /**
   * `putResource`'s argument triples, in the fixture's forms, to put into the module's store before the call (story
   * E4-14): the fonts a `measureText` case reads from the store alone.
   */
  puts?: unknown[][];
}
interface ErrorFixture {
  codes: { code: string; message: string }[];
  /** The codes no export returns, which the hosts add. */
  hostCodes: { code: string; message: string }[];
  /** The codes of the notices an export returns beside its file (story E4-24), which no request rejects with. */
  noticeCodes: { code: string; message: string }[];
  cases: ErrorCase[];
}

const MARKER = 'e2-36-marker';
const require = createRequire(import.meta.url);
/** The checkout the Studio SDK package is linked from: its Node bindings are `crates/<crate>/pkg/node/<lib>.cjs`. */
const studioSdkRoot = join(dirname(realpathSync(require.resolve('@makersbrain/studio-sdk/node'))), '../../../..');
const sdkBytes = (path: string) => new Uint8Array(readFileSync(join(studioSdkRoot, path)));
const fixture = JSON.parse(readFileSync(join(studioSdkRoot, 'fixtures/engine-errors.json'), 'utf8')) as ErrorFixture;
const messages = new Map(fixture.codes.map(({ code, message }) => [code, message]));
/**
 * The cases the shipped build runs. A case that needs a test-build feature (`resource.store_full` needs `small-store`,
 * whose store holds 1 KiB) runs in the SDK's own tests; its code still counts as covered.
 */
const shipped = fixture.cases.filter((test) => test.feature === undefined);

const studio = studioNode as unknown as StudioSdkWasm & Record<string, (...args: unknown[]) => unknown>;
const pdf = pdfNode as unknown as PdfSdkWasm & Record<string, (...args: unknown[]) => unknown>;
/**
 * The exports of the PDF module (story E2-38), with the v6 imports of story E3-05; every other export of the fixture is
 * the Studio module's.
 */
const PDF_EXPORTS: readonly string[] = ['normalizePdf', 'extractLaPostePdf', 'importPdf', 'importLaPoste'];
/** The module that exports a case's function. */
const moduleOf = (test: ErrorCase) => (PDF_EXPORTS.includes(test.export) ? pdf : studio);
const isPlain = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype;

/** A case's arguments, with the fixture's forms read as the fixture's description gives them. */
function readForms(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(readForms);
  if (!isPlain(value)) return value;
  if ('$string' in value) return String(value.$string).repeat(Number(value.$times));
  if ('$repeat' in value) return Array.from({ length: Number(value.$times) }, () => readForms(value.$repeat));
  if ('$json' in value) return JSON.stringify(readForms(value.$json));
  if ('$bytes' in value) return Uint8Array.from(Buffer.from(String(value.$bytes), 'hex'));
  if ('$zeros' in value) return new Uint8Array(Number(value.$zeros));
  // The text may be a form itself: `{"$utf8": {"$json": document}}` is a v6 document's bytes (story E3-04).
  if ('$utf8' in value) return new TextEncoder().encode(String(readForms(value.$utf8)));
  if ('$pdf' in value) return studio.renderPdf(JSON.stringify(readForms(value.$pdf)));
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, readForms(item)]));
}

/** Puts a case's resources into the Studio module's store (story E4-14), where its call reads them. */
function putCase(test: ErrorCase) {
  for (const put of test.puts ?? [])
    studio.putResource(...(readForms(put) as Parameters<StudioSdkWasm['putResource']>));
}

/** What `call` threw; the test fails if it returned. */
function thrown(call: () => unknown): unknown {
  try {
    call();
  } catch (error) {
    return error;
  }
  throw new Error('The call succeeded.');
}

describe('the Studio module rejects with codes and fixed messages (E2-36)', () => {
  it("lists every code of the pinned Studio SDK's fixture, in its order", () => {
    expect(fixture.codes.map(({ code }) => code)).toEqual([...STUDIO_ERROR_CODES]);
    for (const { code, message } of fixture.codes) {
      expect(isEngineError({ version: 1, code, message }), code).toBe(true);
      expect(message, code).not.toContain(MARKER);
    }
  });

  it("gives the host codes the fixture's messages: host.ts and engine.ts", () => {
    const made = [cancelledError(), unknownError(), crashedError()];
    expect(made.map(({ code, message }) => ({ code, message }))).toEqual(fixture.hostCodes);
    for (const error of made) expect(isEngineError(error), error.code).toBe(true);
    for (const { code } of fixture.hostCodes) expect(STUDIO_ERROR_CODES as readonly string[], code).not.toContain(code);
  });

  it("lists the fixture's notice codes in their order, apart from every error code (E4-24)", () => {
    expect(fixture.noticeCodes.map(({ code }) => code)).toEqual([...STUDIO_NOTICE_CODES]);
    const errors = new Set<string>([...STUDIO_ERROR_CODES, ...fixture.hostCodes.map(({ code }) => code)]);
    for (const { code, message } of fixture.noticeCodes) {
      expect(errors.has(code), code).toBe(false);
      expect(message, code).toContain('{font}');
      expect(isEngineError({ version: 1, code, message, details: { font: 'Display Serif' } }), code).toBe(true);
    }
    for (const test of fixture.cases) expect(STUDIO_NOTICE_CODES as readonly string[]).not.toContain(test.error.code);
  });

  it("gives the worker's resource.missing the module's code and message (E2-35)", () => {
    const error = resourceMissingError(['resources', 0, 'data']);
    expect(isEngineError(error)).toBe(true);
    expect(error).toEqual({
      version: 1,
      code: 'resource.missing',
      message: messages.get('resource.missing'),
      details: { field: '/resources/0/data' },
    });
  });

  it('rejects every case with an EngineError of the fixture, which holds no value of the request', () => {
    const codes = new Set(fixture.cases.filter((test) => test.feature !== undefined).map((test) => test.error.code));
    for (const test of shipped) {
      putCase(test);
      const error = thrown(() => moduleOf(test)[test.export](...(readForms(test.args) as unknown[])));
      expect(isEngineError(error), test.name).toBe(true);
      expect(error, test.name).toEqual(test.error);
      const { code, message } = error as EngineError;
      expect(message, test.name).toBe(messages.get(code));
      expect(JSON.stringify(error), test.name).not.toContain(MARKER);
      codes.add(code);
    }
    expect([...codes].sort()).toEqual([...STUDIO_ERROR_CODES].sort());
  });

  it('accepts the limits of a refused PDF import in the details: memory and time (E3-51)', () => {
    const refused = { version: 1, code: 'pdf.too_large', message: messages.get('pdf.too_large')! } as const;
    for (const limit of ['memory', 'time', 'request', 'document'])
      expect(isEngineError({ ...refused, details: { limit } }), limit).toBe(true);
    expect(isEngineError({ ...refused, details: { limit: 'disk' } })).toBe(false);
    expect(isEngineError({ ...refused, details: { limit: 1 } })).toBe(false);
  });

  it('rejects every PDF case from the wrapper, in a worker of its own, as the module throws it (E3-51)', async () => {
    const cases = shipped.filter((test) => PDF_EXPORTS.includes(test.export));
    expect(cases.length).toBeGreaterThan(0);
    const wrapper = pdfWrapper as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
    const adapted = withStudioErrors(wrapper);
    for (const test of cases) {
      const args = readForms(test.args) as unknown[];
      const error = await wrapper[test.export](...args).then(
        () => new Error('The call succeeded.'),
        (rejected: unknown) => rejected,
      );
      expect(error, test.name).toEqual(test.error);
      // The adapter's wrapper of a module turns a rejection into the StudioSdkError the editor shows.
      const shown = await adapted[test.export](...(readForms(test.args) as unknown[])).catch(
        (rejected: unknown) => rejected,
      );
      expect(shown, test.name).toBeInstanceOf(StudioSdkError);
      expect(String(shown), test.name).toBe(engineErrorMessage(test.error));
      expect((shown as StudioSdkError).toEngineError(), test.name).toEqual(test.error);
    }
  }, 60_000);

  it("throws each from the adapter as a StudioSdkError that reads as the code's message", () => {
    const adapted = { studio: withStudioErrors(studio), pdf: withStudioErrors(pdf) };
    for (const test of shipped) {
      putCase(test);
      const module = moduleOf(test) === pdf ? adapted.pdf : adapted.studio;
      const error = thrown(() => module[test.export](...(readForms(test.args) as unknown[])));
      expect(error, test.name).toBeInstanceOf(StudioSdkError);
      const studioError = error as StudioSdkError;
      // What the call sites show: `error instanceof Error ? error.message : String(error)`, and `String(error)`: the
      // code's message, with the dots of `render.qr_too_small` in it (story E3-02).
      expect(studioError.message, test.name).toBe(engineErrorMessage(test.error));
      expect(String(studioError), test.name).toBe(engineErrorMessage(test.error));
      expect(studioError.code, test.name).toBe(test.error.code);
      expect(studioError.toEngineError(), test.name).toEqual(test.error);
    }
  });

  it('shows the dots a fitted QR code needs in its message (E3-02)', () => {
    const cases = shipped.filter((test) => test.error.code === 'render.qr_too_small');
    expect(cases.length).toBeGreaterThan(0);
    for (const test of cases) {
      const { dots } = test.error.details!;
      expect(dots, test.name).toEqual(expect.any(Number));
      const shown = `This QR code needs at least ${dots} printer dots. Enlarge it or shorten its data.`;
      expect(engineErrorMessage(test.error), test.name).toBe(shown);
      expect(String(studioError(test.error)), test.name).toBe(shown);
    }
    // Another code, or the code without the detail, shows its message as it is.
    const plain = { version: 1, code: 'render.qr_too_small', message: messages.get('render.qr_too_small')! } as const;
    expect(engineErrorMessage(plain)).toBe(plain.message);
    expect(isEngineError({ ...plain, details: { dots: -1 } })).toBe(false);
    expect(isEngineError({ ...plain, details: { dots: 1.5 } })).toBe(false);
  });

  it('keeps the messages the editor had for the codes of a materialization', () => {
    const materializations = fixture.cases.filter((test) => /^(materializeRecord|\w+ZoneBatch)$/.test(test.export));
    expect(materializations.length).toBeGreaterThan(0);
    const editorMessages: Record<string, string> = {
      'request.invalid_json': 'The materialization request is invalid.',
      'materialize.invalid_document': 'The label document is invalid.',
      'materialize.template': 'A template expression could not be evaluated.',
      'materialize.limit_exceeded': 'The materialized output exceeds the safe processing limits.',
      'batch.no_zones': 'Batch layout requires at least one zone.',
      'batch.duplicate_zone': 'A batch zone was selected more than once.',
      'batch.unknown_zone': 'A selected batch zone no longer exists.',
    };
    for (const test of materializations) {
      const error = structuredMaterializationError(studioError(test.error));
      expect(error, test.name).toBeInstanceOf(DocumentMaterializationError);
      // A code the editor had no message for keeps the general one, as before.
      const code = test.error.code in editorMessages ? test.error.code : 'materialize.unknown';
      expect(error.code, test.name).toBe(code);
      expect(error.message, test.name).toBe(editorMessages[code] ?? 'Document materialization failed.');
    }
  });

  it("leaves the host's own errors and values that are not wire errors as they are", () => {
    const cancelled = { version: 1, code: 'engine.cancelled', message: 'The call was cancelled.' };
    expect(studioError(cancelled)).toBe(cancelled);
    const trap = new WebAssembly.RuntimeError('unreachable');
    expect(studioError(trap)).toBe(trap);
    expect(studioError('text')).toBe('text');
    expect(studioError({ version: 1, code: 'pdf.invalid', message: 'x', extra: true })).not.toBeInstanceOf(
      StudioSdkError,
    );
  });
});

describe("the v6 imports give the importer's rejections as engine errors (E3-51)", () => {
  const sheet = new Uint8Array([0x25, 0x50, 0x44, 0x46]);
  const tooLarge: EngineError = {
    version: 1,
    code: 'pdf.too_large',
    message: messages.get('pdf.too_large')!,
    details: { limit: 'memory' },
  };
  /** The engine's methods, on no Studio module (the imports never reach it), whose PDF importer runs `answer`. */
  const methods = (answer: (options: PdfCallOptions) => Promise<never>) => {
    const importer: PdfEngineModule = {
      importPdf: (_bytes, _options, options = {}) => answer(options),
      importLaPoste: (_bytes, _options, options = {}) => answer(options),
    };
    return createModuleMethods({} as StudioEngineModule, { loadPdf: async () => importer });
  };
  const imports = (v6: ReturnType<typeof methods>) => [
    (call?: { signal: AbortSignal }) => v6.importPdf(sheet, { dpi: 72 }, call),
    (call?: { signal: AbortSignal }) => v6.importLaPoste(sheet, { format: 'L24A' }, call),
  ];

  it('rejects with engine.unknown where the importer rejects with an Error, and with its wire error as it is', async () => {
    for (const run of imports(methods(() => Promise.reject(new Error('The worker could not start.')))))
      await expect(run()).rejects.toEqual(unknownError());
    for (const run of imports(methods(() => Promise.reject(tooLarge)))) await expect(run()).rejects.toBe(tooLarge);
  });

  it('passes the call its signal, and rejects with engine.cancelled once it fires, whatever the importer rejects with', async () => {
    const given: PdfCallOptions[] = [];
    const v6 = methods((options) => {
      given.push(options);
      // The importer rejects with the signal's reason, an AbortError, as it terminates the call's worker.
      return new Promise<never>((_resolve, reject) =>
        options.signal?.addEventListener('abort', () => reject(options.signal!.reason)),
      );
    });
    for (const run of imports(v6)) {
      const controller = new AbortController();
      const pending = run({ signal: controller.signal });
      await vi.waitFor(() => expect(given.at(-1)?.signal).toBe(controller.signal));
      controller.abort();
      await expect(pending).rejects.toEqual(cancelledError());
    }
    expect(given).toHaveLength(2);
  });
});

describe('through the engine worker (E2-36)', () => {
  const events: SheetDiagnostic[] = [];
  const { port1, port2 } = new MessageChannel();
  /**
   * The workers the engine worker's PDF importer started (story E3-51), each with the promise of its exit. While `hold`
   * is true, a call never reaches its worker, which then waits until the call is cancelled or terminated.
   */
  const started: { exited: Promise<number> }[] = [];
  let hold = false;
  const importer = pdfWrapper.createPdfImporter({
    startWorker: () => {
      const worker = new Worker(pdfWorkerFile);
      started.push({ exited: new Promise((resolve) => worker.once('exit', resolve)) });
      if (!hold) return worker;
      return {
        postMessage: () => undefined,
        terminate: () => worker.terminate(),
        on: (event: 'message' | 'messageerror' | 'error' | 'exit', listener: (...args: unknown[]) => void) =>
          worker.on(event, listener),
      };
    },
  });
  const dispatcher = serveEngine(async () => ({ studio, loadPdf: async () => importer }), port2);
  const sdk = createWorkerSdk(
    port1,
    {
      ...createPrinterMethods(printerNode as unknown as PrinterSdkWasm),
      buildInfo: parseBuildInfo(studio.buildInfo()),
    },
    { diagnostics: (event) => events.push(event) },
  );
  afterAll(() => {
    dispatcher.close();
    port1.close();
    port2.close();
  });
  const failure = (pending: Promise<unknown>) =>
    pending.then(
      () => {
        throw new Error('The call succeeded.');
      },
      (error: unknown) => error,
    );
  const expectStudioError = (error: unknown, code: string) => {
    expect(error).toBeInstanceOf(StudioSdkError);
    expect(error).toMatchObject({ code, message: messages.get(code) });
    expect(String(error)).toBe(messages.get(code));
    expect(JSON.stringify((error as StudioSdkError).toEngineError())).not.toContain(MARKER);
  };

  it("shows the code's message of a PDF import and a La Poste inspection", async () => {
    const notPdf = new TextEncoder().encode(`${MARKER} is not a PDF`);
    expectStudioError(await failure(sdk.importFirstPdfPage(notPdf, 203)), 'pdf.invalid');
    expectStudioError(await failure(sdk.inspectLaPoste(notPdf, 'L24A')), 'pdf.invalid');
    const pdf = await sdk.exportPdf([defaultDocument()]);
    expectStudioError(await failure(sdk.inspectLaPoste(pdf.bytes, MARKER as never)), 'laposte.unknown_format');
  });

  it('refuses a PDF that exhausts the PDF module with pdf.too_large, in its own worker, and imports the next (E3-51)', async () => {
    const vector = sdkBytes('fixtures/pdf-import/vector-a4.pdf');
    const before = started.length;
    // One aborts the module at its 512 MiB, the other asks for more than it can address (a capacity overflow).
    for (const name of ['content-3gib.pdf', 'jpeg-65535.pdf']) {
      const bomb = sdkBytes(`fixtures/pdf-bombs/${name}`);
      const refused = await failure(sdk.engine.importPdf(bomb, { dpi: 300 }));
      expect(isEngineError(refused), name).toBe(true);
      expect(refused, name).toEqual({
        version: 1,
        code: 'pdf.too_large',
        message: messages.get('pdf.too_large'),
        details: { limit: 'memory' },
      });
      // The asset import and the La Poste panel show the code's message: "The PDF is larger than the label engine
      // imports."
      expectStudioError(await failure(sdk.importFirstPdfPage(bomb, 300)), 'pdf.too_large');
      expectStudioError(await failure(sdk.inspectLaPoste(bomb, 'L24A')), 'pdf.too_large');
      // The engine worker did not stop: the next imports read their PDF.
      expect((await sdk.engine.importPdf(vector, { dpi: 72, pages: [1] })).pages).toHaveLength(1);
      expect((await sdk.inspectLaPoste(vector, 'L24A')).length).toBeGreaterThan(0);
    }
    expect(await sdk.validate(defaultDocument())).toEqual({ valid: true, errors: [] });
    // A worker for each call, each stopped once its call was answered.
    expect(started.length - before).toBe(10);
    await Promise.all(started.map(({ exited }) => exited));
  }, 60_000);

  it('stops the worker of an import that is cancelled while it runs, and imports the next (E3-51)', async () => {
    const vector = sdkBytes('fixtures/pdf-import/vector-a4.pdf');
    const before = started.length;
    hold = true;
    const controller = new AbortController();
    const cancelled = failure(sdk.engine.importPdf(vector, { dpi: 72, pages: [1] }, { signal: controller.signal }));
    await vi.waitFor(() => expect(started).toHaveLength(before + 1), { timeout: 10_000 });
    hold = false;
    controller.abort();
    expect(await cancelled).toEqual(cancelledError());
    // The page's cancel reached the importer in the engine worker, which terminated the call's worker.
    await started[before].exited;
    expect((await sdk.engine.importPdf(vector, { dpi: 72, pages: [1] })).pages).toHaveLength(1);
    expect(started).toHaveLength(before + 2);
  });

  it('shows the code of a failed sheet export, with its message, and passes the code to diagnostics', async () => {
    const layout = {
      kind: 'explicit' as const,
      id: MARKER,
      paperWidthUm: 210_000,
      paperHeightUm: 297_000,
      // A slot past the paper's right edge. Since story E3-21 the sheet goes through the v6 export, whose label-sheet
      // profile the schema checks first: its dpi is one the schema allows.
      slots: [{ xUm: 200_000, yUm: 0, widthUm: 50_000, heightUm: 30_000 }],
    };
    const error = await failure(sdk.exportSheetPdf([defaultDocument()], layout, { firstSlot: 0, dpi: 300 }));
    expectStudioError(error, 'sheet.slot_outside_paper');
    expect(events).toContainEqual(
      expect.objectContaining({ operation: 'export', outcome: 'failed', errorCode: 'sheet.slot_outside_paper' }),
    );
  });

  it("throws a materialization's error with the editor's own message", async () => {
    const document: LabelDocument = defaultDocument();
    withElements(document, [
      {
        id: 'text',
        name: 'text',
        visible: true,
        locked: false,
        transform: { x: 2_000, y: 2_000, width: 20_000, height: 8_000, rotation: 0 },
        type: 'text',
        text: `{{${MARKER}|${MARKER}}}`,
        fontFamily: 'sans-serif',
        fontSize: 3,
        fontWeight: 400,
        horizontalAlign: 'left',
        verticalAlign: 'top',
        overflow: 'clip',
      },
    ]);
    const error = await failure(sdk.materializeRecord(document, { [MARKER]: MARKER }));
    expect(error).toBeInstanceOf(DocumentMaterializationError);
    expect(error).toMatchObject({
      code: 'materialize.template',
      message: 'A template expression could not be evaluated.',
    });
  });
});

describe('the notices of an export (E4-24)', () => {
  const notices = new Map(fixture.noticeCodes.map(({ code, message }) => [code, message]));
  const notice = (code: string, font: unknown) => ({ version: 1, code, message: notices.get(code), details: { font } });
  const outlined = notice('export.font_outlined', 'Display Serif') as EngineError;
  const unembeddable = notice('export.font_unembeddable', 'Label Script') as EngineError;

  it('accepts a family of 128 code points, astral ones included, and refuses 129 or a value that is not text', () => {
    expect(isEngineError(notice('export.font_outlined', 'a'.repeat(128)))).toBe(true);
    const astral = '\u{1D4D0}'.repeat(128);
    expect(astral.length).toBe(256);
    expect(isEngineError(notice('export.font_outlined', astral))).toBe(true);
    expect(isEngineError(notice('export.font_outlined', ''))).toBe(true);
    expect(isEngineError(notice('export.font_outlined', 'a'.repeat(129)))).toBe(false);
    expect(isEngineError(notice('export.font_outlined', `${astral}a`))).toBe(false);
    expect(isEngineError(notice('export.font_outlined', '\u{1D4D0}'.repeat(129)))).toBe(false);
    for (const font of [42, null, ['Serif'], { family: 'Serif' }])
      expect(isEngineError(notice('export.font_outlined', font)), JSON.stringify(font)).toBe(false);
  });

  it('accepts a family in the details of a notice only, never of an error', () => {
    for (const code of STUDIO_NOTICE_CODES) expect(isEngineError(notice(code, 'Display Serif')), code).toBe(true);
    for (const { code, message } of [...fixture.codes, ...fixture.hostCodes]) {
      expect(isEngineError({ version: 1, code, message }), code).toBe(true);
      expect(isEngineError({ version: 1, code, message, details: { font: 'Display Serif' } }), code).toBe(false);
    }
  });

  it('fills {font} with the family, as it is', () => {
    expect(engineErrorMessage(outlined)).toBe(
      'Text in Display Serif was turned into shapes, because the font does not allow embedding.',
    );
    expect(engineErrorMessage(unembeddable)).toBe(
      'Text in Label Script was turned into shapes, because the font could not be embedded.',
    );
    // A family is never read as a replacement pattern, nor filled again.
    for (const font of ['$& Sans', "$' Mono", '$1 Serif', '{font}'])
      expect(engineErrorMessage(notice('export.font_outlined', font) as EngineError)).toBe(
        `Text in ${font} was turned into shapes, because the font does not allow embedding.`,
      );
    const { details: _details, ...bare } = outlined;
    expect(engineErrorMessage(bare)).toBe(notices.get('export.font_outlined'));
  });

  it('keeps each notice once by code and family, in order, and gives one line for each', () => {
    const otherFamily = notice('export.font_outlined', 'Label Script') as EngineError;
    const all = [
      outlined,
      unembeddable,
      { ...outlined, details: { font: 'Display Serif' } },
      otherFamily,
      unembeddable,
    ];
    expect(uniqueNotices(all)).toEqual([outlined, unembeddable, otherFamily]);
    expect(noticeLines(all)).toEqual([
      'Text in Display Serif was turned into shapes, because the font does not allow embedding.',
      'Text in Label Script was turned into shapes, because the font could not be embedded.',
      'Text in Label Script was turned into shapes, because the font does not allow embedding.',
    ]);
    expect(noticeLines([])).toEqual([]);
  });

  it("gives the module's notices in order, and any value that is not an EngineError as engine.unknown", async () => {
    const bytes = new Uint8Array([37, 80, 68, 70]);
    // The module stands in, so any document will do.
    const document = {} as StudioDocument;
    const module = {
      exportDocument: () => ({ bytes, notices: [outlined, { code: 'export.font_outlined' }, unembeddable] }),
    } as unknown as StudioEngineModule;
    const file = await createModuleMethods(module).export(document, { format: 'pdf', profile: 'pdf' });
    expect(file.bytes).toBe(bytes);
    expect(file.notices).toEqual([outlined, unknownError(), unembeddable]);
    // A result that is not a file is an unknown error, as a thrown value would be.
    const broken = { exportDocument: () => ({ bytes }) } as unknown as StudioEngineModule;
    await expect(createModuleMethods(broken).export(document, { format: 'pdf', profile: 'pdf' })).rejects.toEqual(
      unknownError(),
    );
  });
});
