// SPDX-License-Identifier: AGPL-3.0-or-later
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import * as printerNode from '@makersbrain/printer-sdk/node';
import * as studioNode from '@makersbrain/studio-sdk/node';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { resolveRecord as typescriptResolveRecord, resolvedRecords } from '../src/core/template/derived.js';
import { documentFields, documentInputs } from '../src/core/template/placeholders.js';
import { storedData } from '../src/core/v5-data.js';
import { MAX_DOCUMENT_BYTES } from '../src/engine/engine-methods.js';
import { isEngineError, type DataRecord, type EngineError, type RgbaImage } from '../src/engine/engine.js';
import { createInlineHost } from '../src/engine/inline-host.js';
import { openPackage } from '../src/engine/package/reader.js';
import { bytesSource } from '../src/engine/package/source.js';
import {
  createPrinterMethods,
  parseBuildInfo,
  type PrinterSdkWasm,
  type StudioSdkWasm,
} from '../src/engine/printer-sdk-adapter.js';
import { createResourceSender, createResourceStore } from '../src/engine/resource-store.js';
import { hostToday } from '../src/engine/template-hosts.js';
import { createWorkerSdk, serveEngine } from '../src/engine/worker-sdk.js';
import type { StudioDocument } from '../src/model/generated.js';
import { defaultDocument, type LabelDocument } from '../src/model/model.js';
import { pagesPackage } from './helpers/package/cases.js';
import { sdkFolder } from './helpers/package/sdk.js';
import { withElements } from './helpers/text.js';
import { studioMethods } from './helpers/studio-methods.js';

/**
 * Story E3-04: the v6 methods of the `Engine` on the Studio module's Node build, inline (`fields` and `resolveRecord`)
 * and through the engine worker over a `MessageChannel`, as the app runs it, against mb-studio-sdk's fixtures at the
 * pin: `fixtures/engine-v6.json`, whose pages are the converted goldens with the rasters of their thermal records and
 * whose calls the module answers natively, and `fixtures/template/v6-documents.json`, the template golden, the Sheets
 * templates and the cases of `pure/derived.test.ts` and `pure/placeholders.test.ts`, each in its v6 form and in the v4
 * form the editor's TypeScript reads. The TypeScript functions run here, on that v4 form with the names E3-08 gave
 * (`qr-code`, `data`). tests/browser/engine-worker.spec.ts runs the same pages and documents in Chromium.
 */

const require = createRequire(import.meta.url);
/** The checkout the Studio SDK package is linked from: its Node bindings are `crates/<crate>/pkg/node/<lib>.cjs`. */
const sdkRoot = join(dirname(realpathSync(require.resolve('@makersbrain/studio-sdk/node'))), '../../../..');
const sdkJson = <T>(path: string) => JSON.parse(readFileSync(join(sdkRoot, path), 'utf8')) as T;
const studio = studioNode as unknown as StudioSdkWasm;
const sha256 = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');
const copy = <T>(value: T): T => structuredClone(value);

type Json = Record<string, unknown>;
interface EngineV6Fixture {
  pages: { document: string; name: string; page: string; options: Json; raster: Json }[];
  documents: Record<string, StudioDocument>;
  calls: { name: string; export: string; args: unknown[]; sha256: string }[];
}
interface TemplateFixture {
  documents: { name: string; validate?: false; v6: unknown; typescript: unknown }[];
  materialize: {
    name: string;
    document: string;
    record: Record<string, string | { $string: string; $times: number }>;
    locale: string;
    currentDate: string;
    error?: string;
  }[];
}
const engineV6 = sdkJson<EngineV6Fixture>('fixtures/engine-v6.json');
const templates = sdkJson<TemplateFixture>('fixtures/template/v6-documents.json');

/** A fixture value, or the JSON of the file `{"$file": path}` names. */
const fileForm = <T>(value: unknown): T =>
  (value as { $file?: string }).$file ? sdkJson<T>((value as { $file: string }).$file) : (value as T);
/** A record of the fixture, `{"$string": text, "$times": n}` read as the text n times over. */
const expand = (record: TemplateFixture['materialize'][number]['record']): DataRecord =>
  Object.fromEntries(
    Object.entries(record).map(([key, value]) => [
      key,
      typeof value === 'string' ? value : value.$string.repeat(value.$times),
    ]),
  );
/** A v4 form of the fixture, with the names story E3-08 gave QR codes and code data, as today's editor reads it. */
function editorForm(value: unknown): LabelDocument {
  const document = copy(fileForm<{ elements: Json[] }>(value));
  document.elements = document.elements.map((element) => {
    const renamed = { ...element, ...(element.type === 'qr' && { type: 'qr-code' }) };
    if (!('value' in renamed) || !['barcode', 'qr-code'].includes(renamed.type as string)) return renamed;
    const { value: data, ...rest } = renamed;
    return { ...rest, data };
  });
  // The recorded model holds text as v4 did: a frame and its story since story E3-12. Its elements are the page's
  // since story E3-14, which the fields and records do not read. Its template is v6's data since story E3-15.
  const {
    media: _media,
    elements,
    template,
    ...rest
  } = document as typeof document & { media?: unknown; template?: unknown };
  const { pages, outputs } = defaultDocument();
  const data = template === undefined ? undefined : storedData(template);
  return withElements(
    { fonts: [], ...rest, pages, outputs, ...(data && { data }) } as unknown as LabelDocument,
    elements as never,
  );
}

/**
 * The raster of a rendered page as the thermal records describe it: its size, its black dots, and the SHA-256 of the
 * dots packed eight to a byte, most significant bit first. Every pixel must be opaque black or white.
 */
function rasterOf(page: RgbaImage) {
  const { width, height, pixels } = page;
  expect(page.kind).toBe('rgba');
  expect(pixels.length).toBe(width * height * 4);
  const stride = Math.ceil(width / 8);
  const packed = new Uint8Array(stride * height);
  let black = 0;
  for (let index = 0; index < width * height; index++) {
    const [red, green, blue, alpha] = pixels.subarray(index * 4, index * 4 + 4);
    if (alpha !== 255 || red !== green || green !== blue || (red !== 0 && red !== 255))
      throw new Error(`pixel ${index} is neither black nor white`);
    if (red === 0) {
      packed[Math.floor(index / width) * stride + Math.floor((index % width) / 8)] |= 0x80 >> ((index % width) % 8);
      black++;
    }
  }
  return { black, height, sha256: sha256(packed), width };
}

/** What `run` gives: its value, or what it threw. */
async function outcome<T>(run: () => T | Promise<T>): Promise<{ value: T } | { error: unknown }> {
  try {
    return { value: await run() };
  } catch (error) {
    return { error };
  }
}

/** The engine worker as the app runs it, on `module` (the Studio module's Node build unless given). */
function connect(module: StudioSdkWasm = studio) {
  const { port1, port2 } = new MessageChannel();
  const dispatcher = serveEngine(async () => ({ studio: module }), port2);
  const sdk = createWorkerSdk(port1, {
    ...createPrinterMethods(printerNode as unknown as PrinterSdkWasm),
    buildInfo: parseBuildInfo(studio.buildInfo()),
  });
  cleanups.push(() => {
    dispatcher.close();
    port1.close();
    port2.close();
  });
  return sdk;
}
const cleanups: (() => void)[] = [];
afterAll(() => {
  for (const cleanup of cleanups) cleanup();
});

const inline = createInlineHost(studio);
const worker = connect();
/** The adapter in one host, as `createPrinterSdk` makes it. */
const oneHost = studioMethods(studio);

/**
 * The code of the engine's error for each failure of the TypeScript evaluator, by its message up to the first colon
 * (tests/inline-host.test.ts).
 */
const TEMPLATE_CODES: Record<string, string> = {
  'unclosed expression': 'template.unclosed',
  'unknown field': 'template.unknown_field',
  'unknown transform': 'template.unknown_transform',
  'template limit exceeded': 'template.too_large',
  'invalid numeric/date value': 'template.invalid_value',
};
/** An outcome of the engine as the TypeScript's would read: its value, or the code its failure maps to. */
const asTypescript = (result: { value: unknown } | { error: unknown }) => {
  if ('value' in result) return result;
  expect(isEngineError(result.error)).toBe(true);
  return { code: (result.error as EngineError).code };
};
const typescriptOutcome = (run: () => unknown) => {
  try {
    return { value: run() };
  } catch (error) {
    return { code: TEMPLATE_CODES[(error as Error).message.split(':')[0]] };
  }
};

describe('fields and resolveRecord give what the TypeScript gives, inline and in the worker (E3-04)', () => {
  const documents = templates.documents.filter((entry) => entry.validate !== false);
  const v6Of = new Map(documents.map((entry) => [entry.name, fileForm<StudioDocument>(entry.v6)]));
  const editorOf = new Map(documents.map((entry) => [entry.name, editorForm(entry.typescript)]));

  it('covers the template golden, the Sheets templates and the cases of derived.test.ts and placeholders.test.ts', () => {
    expect([...v6Of.keys()]).toEqual(
      expect.arrayContaining([
        'template',
        'atelier-products',
        'example-label',
        'derived-test',
        'derived-broken',
        'placeholders-elements',
        'placeholders-inputs',
      ]),
    );
  });

  it.each(documents.map((entry) => entry.name))('fields of %s', async (name) => {
    const editor = editorOf.get(name)!;
    const inputs = documentInputs(editor);
    const expected = {
      placeholders: documentFields(editor),
      inputs: inputs.fields,
      derived: inputs.derived.map(({ name: column, expression }) => ({ name: column, expression })),
    };
    expect(inline.fields(v6Of.get(name)!)).toEqual(expected);
    expect(await worker.engine.templates.worker.fields(v6Of.get(name)!)).toEqual(expected);
  });

  it.each(documents.map((entry) => entry.name).filter((name) => editorOf.get(name)!.data?.records.length))(
    'resolvedRecords of %s, strictly and leniently',
    async (name) => {
      const editor = editorOf.get(name)!;
      const document = v6Of.get(name)!;
      for (const lenient of [false, true]) {
        const options = { locale: 'fr-FR', currentDate: '2026-12-27', lenient };
        const typescript = typescriptOutcome(() => resolvedRecords(editor.data, options));
        const records = editor.data!.records;
        const engines = [
          await outcome(() => records.map((record) => inline.resolveRecord(document, record, options))),
          await outcome(() =>
            Promise.all(
              records.map((record) => worker.engine.templates.worker.resolveRecord(document, record, options)),
            ),
          ),
        ];
        for (const engine of engines) expect(asTypescript(engine), `${name}, lenient ${lenient}`).toEqual(typescript);
      }
    },
  );

  it.each(templates.materialize.map((test) => [test.name, test] as const))('resolveRecord of %s', async (_, test) => {
    const editor = editorOf.get(test.document);
    if (!editor) return;
    const document = v6Of.get(test.document)!;
    const record = expand(test.record);
    for (const lenient of [false, true]) {
      const options = { locale: test.locale, currentDate: test.currentDate, lenient };
      const typescript = typescriptOutcome(() => typescriptResolveRecord(editor.data, record, options));
      expect(asTypescript(await outcome(() => inline.resolveRecord(document, record, options)))).toEqual(typescript);
      expect(
        asTypescript(await outcome(() => worker.engine.templates.worker.resolveRecord(document, record, options))),
      ).toEqual(typescript);
    }
  });

  it("sends the module each resource without its data, which neither reads, and throws the module's error", () => {
    const fields = vi.fn((document: Uint8Array) => studioNode.fields(document));
    const host = createInlineHost({ ...studio, fields });
    const product = fileForm<StudioDocument>({ $file: 'tools/convert-v5/fixtures/expected/product-label.mbs.json' });
    expect(product.resources![0].dataBase64!.length).toBeGreaterThan(100_000);
    expect(host.fields(product)).toEqual(inline.fields(product));
    const sent = JSON.parse(new TextDecoder().decode(fields.mock.calls[0][0])) as StudioDocument;
    expect(sent.resources).toEqual(product.resources!.map(({ dataBase64: _data, ...resource }) => resource));
    // The document is untouched.
    expect(product.resources![0].dataBase64!.length).toBeGreaterThan(100_000);
    expect(() => inline.resolveRecord(v6Of.get('derived-broken')!, {})).toThrow(
      expect.objectContaining({ version: 1, code: expect.stringMatching(/^template\./) as string }),
    );
  });
});

describe('the worker answers evaluate as the inline host does (E3-22)', () => {
  const corpus = sdkJson<{
    cases: { name: string; template: string; fields: Record<string, string>; locale?: string; date?: string }[];
  }>('fixtures/template/corpus.json');

  it.each(corpus.cases.map((entry) => [entry.name, entry] as const))('%s', async (_, entry) => {
    const context = { record: entry.fields, locale: entry.locale, currentDate: entry.date };
    expect(await outcome(() => worker.engine.templates.worker.evaluate(entry.template, context))).toEqual(
      await outcome(() => inline.evaluate(entry.template, context)),
    );
  });

  it("sends now as currentDate, rejects with the module's error and with engine.cancelled", async () => {
    const now = new Date('2027-03-04T23:30:00Z');
    expect(await worker.engine.templates.worker.evaluate('{{@date}}', { record: {}, now })).toBe('2027-03-04');
    expect(await outcome(() => worker.engine.templates.worker.evaluate('{{nobody}}', { record: {} }))).toEqual({
      error: expect.objectContaining({ version: 1, code: 'template.unknown_field' }) as unknown,
    });
    const aborted = { signal: AbortSignal.abort() };
    expect(
      await outcome(() => worker.engine.templates.worker.evaluate('{{a}}', { record: { a: 'b' } }, aborted)),
    ).toEqual({
      error: expect.objectContaining({ version: 1, code: 'engine.cancelled' }) as unknown,
    });
  });
});

describe("the worker's renderPage gives each converted golden its thermal record's raster (E3-04)", () => {
  it('lists the 18 goldens', () => expect(engineV6.pages).toHaveLength(18));

  it.each(engineV6.pages.map((test) => [test.name, test] as const))('%s', async (_, test) => {
    const document = sdkJson<StudioDocument>(test.document);
    const options = test.options as { dpi: number; profile: string };
    const expected = Object.fromEntries(
      Object.keys(test.raster)
        .sort()
        .map((key) => [key, test.raster[key]]),
    );
    // Through the worker, whose store holds the resources, and in one host, which sends them in the call.
    for (const sdk of [worker, oneHost]) {
      const page = await sdk.engine.renderPage(copy(document), test.page, options);
      expect(rasterOf(page)).toEqual(expected);
      expect(page.dpi).toBe(options.dpi);
      expect(page.media).toEqual({
        widthUm: document.pages[0].size.width,
        heightUm: document.pages[0].size.height,
        continuous: document.outputs[0].media?.continuous !== undefined,
      });
    }
  });
});

describe("the worker's v6 calls give what the module gives natively (E3-04, and E3-06's projectForPrint)", () => {
  /** A call's arguments: the document as an object, the JSON forms as values, other strings as they are. */
  const argsOf = (args: unknown[]) =>
    args.map((arg) => {
      if (typeof arg === 'string') return arg;
      const form = arg as { $file?: string; $document?: string; $json?: unknown };
      if (form.$file) return sdkJson<unknown>(form.$file);
      if (form.$document) return copy(engineV6.documents[form.$document]);
      return form.$json;
    });
  /** The `Engine` method of each export (story E3-21b). */
  const METHODS: Record<string, string> = {
    renderPage: 'renderPage',
    measure: 'measure',
    materialize: 'materialize',
    planZoneBatchV6: 'planZoneBatch',
    materializeZoneBatchV6: 'materializeZoneBatch',
    fields: 'fields',
    resolveRecord: 'resolveRecord',
    // Story E3-06's print form for the agent and the cloud, until C2.
    projectForPrint: 'projectForPrint',
  };
  /** The module's own call, with the arguments as the worker passes them: the document's bytes and JSON text. */
  const moduleCall = (name: string, args: unknown[]) =>
    (studioNode as unknown as Record<string, (...input: unknown[]) => unknown>)[name](
      ...args.map((arg, index) =>
        index === 0
          ? new TextEncoder().encode(JSON.stringify(arg))
          : typeof arg === 'string'
            ? arg
            : JSON.stringify(arg),
      ),
    );

  it('covers each v6 export', () => {
    expect(new Set(engineV6.calls.map((test) => test.export))).toEqual(new Set(Object.keys(METHODS)));
  });

  it.each(engineV6.calls.map((test) => [test.name, test] as const))('%s', async (_, test) => {
    const args = argsOf(test.args);
    // The text the module returns natively for the fixture's arguments.
    let text = moduleCall(test.export, args);
    if (test.export === 'renderPage') text = JSON.stringify(rasterOf(text as RgbaImage));
    if (test.export === 'measure') text = (text as string).replace(/,"layoutVersion":"[^"]*"/, '');
    expect(sha256(text as string)).toBe(test.sha256);
    // The worker passes today's date where a call that fills records names none.
    const dated = ['materialize', 'materializeZoneBatchV6'].includes(test.export)
      ? args.map((arg, index) => (index === 1 ? { currentDate: hostToday(), ...(arg as Json) } : arg))
      : ['renderPage', 'projectForPrint'].includes(test.export)
        ? args.map((arg, index) => (index === 2 ? { currentDate: hostToday(), ...(arg as Json) } : arg))
        : args;
    const expected = moduleCall(test.export, dated);
    // The inline calls as the worker answers them, for a page without an inline host (`templates.worker`).
    const host = ['fields', 'resolveRecord'].includes(test.export) ? worker.engine.templates.worker : worker.engine;
    const method = (host as unknown as Record<string, (...input: unknown[]) => Promise<unknown>>)[METHODS[test.export]];
    const value = await method(...args);
    if (test.export === 'renderPage') expect(rasterOf(value as RgbaImage)).toEqual(rasterOf(expected as RgbaImage));
    else expect(value).toEqual(JSON.parse(expected as string));
  });

  it("materializes the template golden's records with their copies, as E3-03 fills them", async () => {
    const template = sdkJson<StudioDocument>('tools/convert-v5/fixtures/expected/template.mbs.json');
    const filled = await worker.engine.materialize(template, {
      records: { indices: [0, 1] },
      currentDate: '2026-12-27',
    });
    expect(filled.map(({ copies }) => copies)).toEqual([2, 1]);
    expect(filled.map(({ document }) => document.data)).toEqual([undefined, undefined]);
    const zoned = await worker.engine.planZoneBatch(copy(engineV6.documents['zoned-template']), {
      recordCount: 5,
      zones: ['z1', 'z2', 'z3', 'z4'],
    });
    expect(zoned.pageCount).toBe(2);
    expect(zoned.placements).toHaveLength(5);
  });
});

describe('the v6 methods in the worker (E3-04)', () => {
  const images = () => sdkJson<StudioDocument>('tools/convert-v5/fixtures/expected/images.mbs.json');
  const imagesPage = engineV6.pages.find((test) => test.name === 'images')!;
  const expectedImages = Object.fromEntries(
    Object.keys(imagesPage.raster)
      .sort()
      .map((key) => [key, imagesPage.raster[key]]),
  );
  const options = imagesPage.options as { dpi: number; profile: string };
  const failure = (pending: Promise<unknown>) =>
    pending.then(
      () => {
        throw new Error('The call succeeded.');
      },
      (error: unknown) => error,
    );

  it('sends the resources the store refused in the call, as a flat file holds them', async () => {
    const full: EngineError = { version: 1, code: 'resource.store_full', message: 'The resource store is full.' };
    const renderPage = vi.fn((document: Uint8Array, page: string, json: string) =>
      studioNode.renderPage(document, page, json),
    );
    const refusing = connect({
      ...studio,
      putResource: () => {
        throw full;
      },
      renderPage,
    });
    const document = images();
    expect(rasterOf(await refusing.engine.renderPage(copy(document), imagesPage.page, options))).toEqual(
      expectedImages,
    );
    const sent = JSON.parse(new TextDecoder().decode(renderPage.mock.calls[0][0])) as StudioDocument;
    expect(sent.resources!.map((resource) => resource.dataBase64)).toEqual(
      document.resources!.map((resource) => resource.dataBase64),
    );
    // So is every later call: the store still holds none of them.
    expect(rasterOf(await refusing.engine.renderPage(copy(document), imagesPage.page, options))).toEqual(
      expectedImages,
    );
    expect(JSON.parse(new TextDecoder().decode(renderPage.mock.calls[1][0]))).toEqual(sent);
  });

  // `images` and `image-crop-small` crop their images: since mb-studio-sdk's fix for E3-04 (#18) the module reads a
  // cropped image's empty data as left out, so it answers resource.missing for it too, not render.resource.
  it.each(['resources', 'images', 'image-crop-small'])(
    'puts again the resources of %s when the module lost them, calls again, and does so each time',
    async (name) => {
      const putResource = vi.fn((hash: string, type: string, bytes: Uint8Array) =>
        studioNode.putResource(hash, type, bytes),
      );
      const sdk = connect({ ...studio, putResource });
      const test = engineV6.pages.find((page) => page.name === name)!;
      const document = sdkJson<StudioDocument>(test.document);
      const expected = Object.fromEntries(
        Object.keys(test.raster)
          .sort()
          .map((key) => [key, test.raster[key]]),
      );
      const render = async () =>
        rasterOf(await sdk.engine.renderPage(copy(document), test.page, test.options as typeof options));
      studioNode.retainResources('[]');
      expect(await render()).toEqual(expected);
      const first = putResource.mock.calls.length;
      expect(first).toBe(new Set(document.resources!.map(({ sha256: hash }) => hash)).size);
      expect(first).toBeGreaterThan(0);
      // Once in the store, a call puts nothing.
      expect(await render()).toEqual(expected);
      expect(putResource.mock.calls.length).toBe(first);
      // The module's store drops them behind the worker's back: the module answers resource.missing for the bytes of
      // the document, which the worker reads (`sha256Named`), and the page puts them again; the next call puts
      // nothing, and a second loss is put back as the first was.
      for (const round of [2, 3]) {
        studioNode.retainResources('[]');
        expect(await render()).toEqual(expected);
        expect(putResource.mock.calls.length).toBe(round * first);
        expect(await render()).toEqual(expected);
        expect(putResource.mock.calls.length).toBe(round * first);
      }
    },
  );

  it('rejects with an EngineError only, the module’s or the host’s', async () => {
    const template = sdkJson<StudioDocument>('tools/convert-v5/fixtures/expected/template.mbs.json');
    const cases: [string, Promise<unknown>, string][] = [
      [
        'renderPage',
        worker.engine.renderPage(template, 'no-page', { dpi: 203, profile: 'thermal' }),
        'request.invalid_json',
      ],
      ['measureV6', worker.engine.measure(template, { profile: 'no-profile' }), 'request.invalid_json'],
      ['materialize', worker.engine.materialize(template, { records: { indices: [7] } }), 'request.invalid_json'],
      [
        'planZoneBatchV6',
        worker.engine.planZoneBatch(copy(engineV6.documents['zoned-template']), { recordCount: 1, zones: [] }),
        'batch.no_zones',
      ],
      [
        'materializeZoneBatchV6',
        worker.engine.materializeZoneBatch(copy(engineV6.documents['zoned-template']), {
          records: { indices: [0] },
          zones: ['nowhere'],
        }),
        'batch.unknown_zone',
      ],
      [
        'fields',
        worker.engine.templates.worker.fields({ ...template, version: 5 } as unknown as StudioDocument),
        'document.invalid',
      ],
      [
        'resolveRecord',
        worker.engine.templates.worker.resolveRecord(
          fileForm<StudioDocument>(templates.documents.find((entry) => entry.name === 'derived-broken')!.v6),
          {},
        ),
        'template.unknown_field',
      ],
    ];
    for (const [name, pending, code] of cases) {
      const error = await failure(pending);
      expect(isEngineError(error), name).toBe(true);
      expect(error, name).toMatchObject({ code });
    }
    const aborted = AbortSignal.abort();
    for (const pending of [
      worker.engine.renderPage(template, 'page-1', { dpi: 203, profile: 'thermal' }, { signal: aborted }),
      worker.engine.templates.worker.fields(template, { signal: aborted }),
      oneHost.engine.materialize(template, { records: { indices: [0] } }, { signal: aborted }),
    ])
      expect(await failure(pending)).toMatchObject({ version: 1, code: 'engine.cancelled' });
  });

  it('cuts a document over 16 MiB before the module reads it, in each method and host', async () => {
    const template = sdkJson<StudioDocument>('tools/convert-v5/fixtures/expected/template.mbs.json');
    const zoned = engineV6.documents['zoned-template'];
    const big = <T extends StudioDocument>(document: T): T => ({
      ...document,
      extensions: { 'org.example': { text: 'x'.repeat(MAX_DOCUMENT_BYTES) } },
    });
    const exports = [
      'renderPage',
      'measure',
      'materialize',
      'planZoneBatchV6',
      'materializeZoneBatchV6',
      'fields',
      'resolveRecord',
    ] as const;
    const spies = Object.fromEntries(
      exports.map((name) => [
        name,
        vi.fn((...args: unknown[]) => (studio[name] as (...a: unknown[]) => unknown)(...args)),
      ]),
    ) as unknown as Record<(typeof exports)[number], ReturnType<typeof vi.fn>>;
    const module = { ...studio, ...spies } as StudioSdkWasm;
    const sdk = connect(module);
    const host = createInlineHost(module);
    const calls: [(typeof exports)[number], string, () => unknown][] = [
      ['renderPage', 'worker', () => sdk.engine.renderPage(big(template), 'page-1', { dpi: 203, profile: 'thermal' })],
      ['measure', 'worker', () => sdk.engine.measure(big(template), { profile: 'thermal' })],
      ['materialize', 'worker', () => sdk.engine.materialize(big(template), { records: { indices: [0] } })],
      [
        'planZoneBatchV6',
        'worker',
        () => sdk.engine.planZoneBatch(big(copy(zoned)), { recordCount: 1, zones: ['z1'] }),
      ],
      [
        'materializeZoneBatchV6',
        'worker',
        () => sdk.engine.materializeZoneBatch(big(copy(zoned)), { records: { indices: [0] }, zones: ['z1'] }),
      ],
      ['fields', 'worker', () => sdk.engine.templates.worker.fields(big(template))],
      ['resolveRecord', 'worker', () => sdk.engine.templates.worker.resolveRecord(big(template), { name: 'a' })],
      ['fields', 'inline', () => host.fields(big(template))],
      ['resolveRecord', 'inline', () => host.resolveRecord(big(template), { name: 'a' })],
    ];
    for (const [name, where, call] of calls) {
      spies[name].mockClear();
      const error = await failure(Promise.resolve().then(call));
      expect(error, `${name}, ${where}`).toMatchObject({ version: 1, code: 'request.too_large' });
      expect(spies[name], `${name}, ${where}`).toHaveBeenCalledOnce();
      expect((spies[name].mock.calls[0][0] as Uint8Array).byteLength, `${name}, ${where}`).toBe(MAX_DOCUMENT_BYTES + 1);
    }
  });

  it('passes the host’s language and today’s date in its time zone where a call that fills records names neither', async () => {
    const template = sdkJson<StudioDocument>('tools/convert-v5/fixtures/expected/template.mbs.json');
    const zoned = engineV6.documents['zoned-template'];
    const spies = {
      renderPage: vi.fn((document: Uint8Array, page: string, json: string) =>
        studioNode.renderPage(document, page, json),
      ),
      measure: vi.fn((document: Uint8Array, json: string) => studioNode.measure(document, json)),
      materialize: vi.fn((document: Uint8Array, json: string) => studioNode.materialize(document, json)),
      planZoneBatchV6: vi.fn((document: Uint8Array, json: string) => studioNode.planZoneBatchV6(document, json)),
      materializeZoneBatchV6: vi.fn((document: Uint8Array, json: string) =>
        studioNode.materializeZoneBatchV6(document, json),
      ),
    };
    const sdk = connect({ ...studio, ...spies });
    // The request each of the three methods that fill records sends, with what the caller adds.
    const dated = {
      renderPage: (extra: Json) =>
        sdk.engine.renderPage(template, 'page-1', { dpi: 203, profile: 'thermal', record: 0, ...extra }),
      materialize: (extra: Json) => sdk.engine.materialize(template, { records: { indices: [0] }, ...extra }),
      materializeZoneBatchV6: (extra: Json) =>
        sdk.engine.materializeZoneBatch(copy(zoned), { records: { indices: [0] }, zones: ['z1'], ...extra }),
    };
    const sent = (name: keyof typeof spies) => JSON.parse(spies[name].mock.calls.at(-1)!.at(-1) as string) as Json;
    try {
      for (const [name, call] of Object.entries(dated) as [keyof typeof dated, (extra: Json) => Promise<unknown>][]) {
        vi.stubGlobal('navigator', { language: 'de-CH' });
        await call({});
        expect(sent(name), name).toMatchObject({ locale: 'de-CH', currentDate: hostToday() });
        vi.stubGlobal('navigator', undefined);
        await call({});
        expect(sent(name), name).toMatchObject({ locale: 'en', currentDate: hostToday() });
        vi.stubGlobal('navigator', { language: 'de-CH' });
        await call({ locale: 'fr', currentDate: '2026-01-02' });
        expect(sent(name), name).toMatchObject({ locale: 'fr', currentDate: '2026-01-02' });
      }
    } finally {
      vi.unstubAllGlobals();
    }
    expect(sent('materialize')).toEqual({ records: { indices: [0] }, locale: 'fr', currentDate: '2026-01-02' });
    // The two that fill none are sent as the caller gives them.
    await sdk.engine.measure(template, { profile: 'thermal' });
    await sdk.engine.planZoneBatch(copy(zoned), { recordCount: 1, zones: ['z1'] });
    expect([sent('measure'), sent('planZoneBatchV6')]).toEqual([
      { profile: 'thermal' },
      { recordCount: 1, zones: ['z1'] },
    ]);
    expect(hostToday(new Date(2026, 0, 2, 23, 59))).toBe('2026-01-02');
  });
});

describe("the package reader puts each page's resources into the worker's store (E3-04)", () => {
  it('puts the resources of the pages loaded, page by page, and none at open', async () => {
    const putResource = vi.fn((hash: string, type: string, bytes: Uint8Array) =>
      studioNode.putResource(hash, type, bytes),
    );
    const store = createResourceStore({ putResource });
    const { bytes, document } = pagesPackage(3, 1000);
    const opened = await openPackage(bytesSource(bytes), {
      validate: (json) => oneHost.engine.validate(json, { container: 'package' }),
      checkFloor: false,
      sinks: { putResource: store.putResource },
    });
    expect(putResource).not.toHaveBeenCalled();
    for (const page of [2, 0]) {
      putResource.mockClear();
      await opened.loadPage(page);
      expect(putResource.mock.calls.map(([hash]) => hash).sort()).toEqual(
        opened
          .pageResources(page)
          .map((item) => document.resources[item].sha256)
          .sort(),
      );
    }
  });

  it('skips a later put of the bytes a package put, as it skips one of the bytes the module holds', async () => {
    const putResource = vi.fn();
    const store = createResourceStore({ putResource });
    const bytes = new Uint8Array(2_000).map((_, index) => (index * 7 + 1) % 256);
    const resource = { sha256: sha256(bytes), mediaType: 'image/png' };
    store.putResource(resource, bytes);
    expect(putResource).toHaveBeenCalledOnce();
    const args = [{ version: 6, resources: [{ ...resource, dataBase64: Buffer.from(bytes).toString('base64') }] }];
    const { resources } = createResourceSender().share(args, new Map());
    expect(resources.puts).toHaveLength(1);
    await store.receive(args, resources);
    expect(putResource).toHaveBeenCalledOnce();
  });

  it("renders a package's page from the store once its page is loaded", async () => {
    const label = sdkFolder('fixtures/package/valid').find(([name]) => name === 'label-thermal.mbs')![1];
    studioNode.retainResources('[]');
    const store = createResourceStore(studio);
    const opened = await openPackage(bytesSource(label), {
      validate: (json) => oneHost.engine.validate(json, { container: 'package' }),
      checkFloor: false,
      sinks: { putResource: store.putResource },
    });
    const document = opened.document;
    const page = document.pages[0].id;
    const profile = { dpi: 203, profile: document.outputs[0].id };
    expect(document.resources!.length).toBeGreaterThan(0);
    expect(await outcome(() => oneHost.engine.renderPage(document, page, profile))).toEqual({
      error: expect.objectContaining({ code: 'resource.missing' }) as unknown,
    });
    await opened.loadPage(0);
    const rendered = await oneHost.engine.renderPage(document, page, profile);
    // The same page as the document with its resources inline, as a flat file holds them.
    const flat = copy(document);
    for (const [index, resource] of flat.resources!.entries())
      resource.dataBase64 = Buffer.from(await opened.readResource(index)).toString('base64');
    studioNode.retainResources('[]');
    expect(rasterOf(rendered)).toEqual(rasterOf(await oneHost.engine.renderPage(flat, page, profile)));
  });
});
