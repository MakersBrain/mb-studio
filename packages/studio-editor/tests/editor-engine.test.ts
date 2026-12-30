// SPDX-License-Identifier: AGPL-3.0-or-later
import * as printerNode from '@makersbrain/printer-sdk/node';
import * as studioNode from '@makersbrain/studio-sdk/node';
import { readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resourceData } from '../src/core/resource-data.js';
import {
  createEditorEngine,
  createLocalEngine,
  type InlineCalls,
  type WorkerCalls,
} from '../src/engine/editor-engine.js';
import { isEngineError, type EngineError, type JobOptions, type PrintSource } from '../src/engine/engine.js';
import { PRINT_PART_DOCUMENTS } from '../src/engine/module-engine.js';
import type { PrinterSdkWasm, StudioSdkWasm } from '../src/engine/printer-sdk-adapter.js';
import { hostToday } from '../src/engine/template-hosts.js';
import type { StudioDocument } from '../src/model/generated.js';

/**
 * Story E3-21b: the editor's `Engine` (`createEditorEngine`), one object over the engine worker's methods and the
 * page's inline host. Each of its asynchronous methods calls the worker's method of its name, a call that fills records
 * with the page's language and today's date where it names neither (decision 18 of the E3 stories, story E3-22's
 * handoff); its synchronous methods call the inline host, or throw `engine.unknown` without one; and a font it is
 * given goes to both hosts' stores. In one host (`createLocalEngine`), a resource a document holds without its data is
 * read from the page's index, in each part of a print too.
 */

const BUILD = { version: '0.0.0', commit: 'abc', protocolVersion: 1, schemaVersion: 6 } as never;
const document = { format: 'makersbrain.studio', version: 6, id: 'doc' } as unknown as StudioDocument;
const plan = { protocol: 'brother', actions: [], totalBytes: 0 };

/** The engine worker's methods, each a spy that answers at once. */
function workerCalls() {
  return {
    putResource: vi.fn(async () => undefined),
    retainResources: vi.fn(async () => undefined),
    validate: vi.fn(async () => ({ valid: true as const, document })),
    measure: vi.fn(async () => ({ pages: [], layoutVersion: '1' })),
    renderPage: vi.fn(async () => ({ kind: 'rgba', width: 1, height: 1, dpi: 203, pixels: new Uint8Array(4) })),
    export: vi.fn(async () => ({ bytes: new Uint8Array([1]), notices: [] })),
    materialize: vi.fn(async () => []),
    planZoneBatch: vi.fn(async () => ({ pages: [] })),
    materializeZoneBatch: vi.fn(async () => []),
    planSheet: vi.fn(async () => ({ pageCount: 1 })),
    importPdf: vi.fn(async () => ({ pages: [], resources: [] })),
    importLaPoste: vi.fn(async () => []),
    projectForPrint: vi.fn(async () => ({ documents: [] })),
    evaluate: vi.fn(async () => 'worker'),
    fields: vi.fn(async () => ({ inputs: [], derived: [] })),
    resolveRecord: vi.fn(async () => ({ a: 'worker' })),
    renderPrintPart: vi.fn(
      async (_job: number, start: number, _part: unknown, _fill: unknown) => start + PRINT_PART_DOCUMENTS,
    ),
    planPrintPart: vi.fn(async (..._args: unknown[]) => plan),
    dropPrint: vi.fn(async () => undefined),
  };
}
/** The inline host's calls, each a spy. */
function inlineCalls() {
  return {
    evaluate: vi.fn(() => 'inline'),
    fields: vi.fn(() => ({ inputs: ['a'], derived: [] })),
    resolveRecord: vi.fn(() => ({ a: 'inline' })),
    retainResources: vi.fn(),
    putResource: vi.fn(),
  };
}
const make = (worker = workerCalls(), inline?: ReturnType<typeof inlineCalls>) => ({
  worker,
  inline,
  engine: createEditorEngine(worker as unknown as WorkerCalls, BUILD, inline as unknown as InlineCalls | undefined),
});
/** The thrown value of `call`. */
function thrown(call: () => unknown): EngineError {
  try {
    call();
  } catch (error) {
    return error as EngineError;
  }
  throw new Error('The call did not throw.');
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the editor's Engine fills a record's language and date (decision 18)", () => {
  it("sends the page's language and today's date to each call that fills records, where it names neither", async () => {
    vi.stubGlobal('navigator', { language: 'de-CH' });
    const filled = { locale: 'de-CH', currentDate: hostToday() };
    const { worker, engine } = make();
    const last = (spy: { mock: { calls: unknown[][] } }, index: number) => spy.mock.calls.at(-1)![index];

    // A page drawn without a record, an export and a projection without records keep their options as they are.
    await engine.renderPage(document, 'p', { dpi: 203, profile: 'thermal' });
    expect(last(worker.renderPage, 2)).toEqual({ dpi: 203, profile: 'thermal' });
    await engine.renderPage(document, 'p', { dpi: 203, profile: 'thermal', record: 1 });
    expect(last(worker.renderPage, 2)).toEqual({ dpi: 203, profile: 'thermal', record: 1, ...filled });
    await engine.export(document, { format: 'pdf', profile: 'pdf' });
    expect(last(worker.export, 1)).toEqual({ format: 'pdf', profile: 'pdf' });
    await engine.export(document, { format: 'pdf', profile: 'pdf', records: { indices: [0] } });
    expect(last(worker.export, 1)).toEqual({ format: 'pdf', profile: 'pdf', records: { indices: [0] }, ...filled });
    await engine.projectForPrint(document, 'thermal', {});
    expect(last(worker.projectForPrint, 2)).toEqual({});
    await engine.projectForPrint(document, 'thermal', { records: { indices: [0] } });
    expect(last(worker.projectForPrint, 2)).toEqual({ records: { indices: [0] }, ...filled });
    // A batch always fills records; the language or date the caller names stays.
    await engine.materialize(document, { records: { indices: [0] }, locale: 'fr' });
    expect(last(worker.materialize, 1)).toEqual({ records: { indices: [0] }, locale: 'fr', currentDate: hostToday() });
    await engine.materializeZoneBatch(document, { records: { indices: [0] }, zones: ['z'], currentDate: '2026-01-02' });
    expect(last(worker.materializeZoneBatch, 1)).toEqual({
      records: { indices: [0] },
      zones: ['z'],
      locale: 'de-CH',
      currentDate: '2026-01-02',
    });
    // A zone plan fills none.
    await engine.planZoneBatch(document, { recordCount: 1, zones: ['z'] });
    expect(last(worker.planZoneBatch, 1)).toEqual({ recordCount: 1, zones: ['z'] });
  });

  it('prints a job in parts, each filled with the one language and date of the job', async () => {
    vi.stubGlobal('navigator', { language: 'fr-FR' });
    const { worker, engine } = make();
    const rows = Array.from({ length: 2 * PRINT_PART_DOCUMENTS + 1 }, (_, index) => ({ name: `Item ${index}` }));
    await expect(engine.planPrint({ template: document, records: { rows } }, 'ql-1100', { copies: 1 })).resolves.toBe(
      plan,
    );
    const fills = [...worker.renderPrintPart.mock.calls.map((call) => call[3]), worker.planPrintPart.mock.calls[0][3]];
    expect(fills).toHaveLength(3);
    expect(fills[0]).toEqual({ locale: 'fr-FR', currentDate: hostToday() });
    for (const fill of fills) expect(fill).toBe(fills[0]);
    expect(worker.dropPrint).not.toHaveBeenCalled();
  });
});

describe("the editor's Engine reaches each host", () => {
  it('calls the inline host for its synchronous methods, and the worker for the same calls asynchronously', async () => {
    const { worker, inline, engine } = make(workerCalls(), inlineCalls());
    expect(engine.evaluate('{{a}}', { record: { a: 'b' } })).toBe('inline');
    expect(engine.fields(document)).toEqual({ inputs: ['a'], derived: [] });
    expect(engine.resolveRecord(document, { a: 'b' })).toEqual({ a: 'inline' });
    expect(inline!.evaluate).toHaveBeenCalledWith('{{a}}', { record: { a: 'b' } });
    expect(engine.templates.inline?.evaluate('{{a}}', { record: {} })).toBe('inline');
    const call = { signal: new AbortController().signal };
    await expect(engine.templates.worker.evaluate('{{a}}', { record: {} }, call)).resolves.toBe('worker');
    expect(worker.evaluate).toHaveBeenCalledWith('{{a}}', { record: {} }, call);
    expect(worker.fields).not.toHaveBeenCalled();
    expect(engine.buildInfo).toBe(BUILD);
  });

  it('throws engine.unknown for a synchronous method without an inline host, and for measureText until E4-15', () => {
    const { engine } = make();
    expect(engine.templates.inline).toBeUndefined();
    for (const call of [
      () => engine.evaluate('{{a}}', { record: {} }),
      () => engine.fields(document),
      () => engine.resolveRecord(document, {}),
      () => engine.measureText({} as never),
      () => make(workerCalls(), inlineCalls()).engine.measureText({} as never),
    ]) {
      const error = thrown(call);
      expect(isEngineError(error)).toBe(true);
      expect(error.code).toBe('engine.unknown');
    }
  });

  it("puts a font in the inline host's store, a copy, then the worker's, and anything else in the worker's alone", async () => {
    const { worker, inline, engine } = make(workerCalls(), inlineCalls());
    const font = new Uint8Array([1, 2, 3]);
    await engine.putResource('a'.repeat(64), 'font/ttf', font);
    const [sha256, mediaType, bytes] = inline!.putResource.mock.calls[0] as [string, string, Uint8Array];
    expect([sha256, mediaType, [...bytes]]).toEqual(['a'.repeat(64), 'font/ttf', [1, 2, 3]]);
    // The worker's copy is transferred, so the inline host keeps its own.
    expect(bytes).not.toBe(font);
    expect(worker.putResource).toHaveBeenCalledWith('a'.repeat(64), 'font/ttf', font, undefined);
    await engine.putResource('b'.repeat(64), 'image/png', font);
    expect(inline!.putResource).toHaveBeenCalledTimes(1);
    expect(worker.putResource).toHaveBeenCalledTimes(2);
  });

  it("keeps the same list in both stores, the worker's answer standing where the inline host refuses it", async () => {
    const { worker, inline, engine } = make(workerCalls(), inlineCalls());
    await engine.retainResources(['a'.repeat(64)]);
    expect(inline!.retainResources).toHaveBeenCalledWith(['a'.repeat(64)]);
    expect(worker.retainResources).toHaveBeenCalledWith(['a'.repeat(64)], undefined);
    inline!.retainResources.mockImplementation(() => {
      throw { version: 1, code: 'request.invalid_json', message: 'The request is not valid JSON.' };
    });
    worker.retainResources.mockRejectedValueOnce({ version: 1, code: 'request.invalid_json', message: 'x' });
    await expect(engine.retainResources(['A'])).rejects.toMatchObject({ code: 'request.invalid_json' });
  });

  it("rejects with the worker's EngineError as it is", async () => {
    const worker = workerCalls();
    const error = { version: 1, code: 'render.too_large', message: 'The page is too large to draw.' };
    worker.renderPage.mockRejectedValue(error);
    const { engine } = make(worker);
    await expect(engine.renderPage(document, 'p', { dpi: 203, profile: 'thermal' })).rejects.toBe(error);
  });
});

describe("the editor's Engine in one host reads a resource held without its data from the page's index", () => {
  const require = createRequire(import.meta.url);
  const sdkRoot = join(dirname(realpathSync(require.resolve('@makersbrain/studio-sdk/node'))), '../../../..');
  /** A converted golden with one image, which prints on the QL-1100 (an E2-02 plan record prints it there). */
  const golden = JSON.parse(
    readFileSync(join(sdkRoot, 'tools/convert-v5/fixtures/expected/media-rectangle.mbs.json'), 'utf8'),
  ) as StudioDocument;
  const images = (golden.resources ?? []).filter((resource) => resource.mediaType.startsWith('image/'));
  /** The golden as the editor holds it: each resource's bytes in the page's index, the document without them. */
  const detached = {
    ...golden,
    resources: (golden.resources ?? []).map((resource) => {
      const { dataBase64: _data, ...rest } = resource as typeof resource & { dataBase64?: string };
      return rest;
    }),
  } as StudioDocument;
  const options: JobOptions = { copies: 1, streaming: false, lzo: false, batch: true };
  const engine = () =>
    createLocalEngine(studioNode as unknown as StudioSdkWasm, {
      printers: () => printerNode as unknown as PrinterSdkWasm,
    });
  const print = (source: PrintSource) => engine().planPrint(source, 'ql-1100', options);
  const rows = [{ name: 'a' }, { name: 'b' }];
  /** More documents than one part sends, so that the parts before the last go through `renderPrintPart`. */
  const batch = (document: StudioDocument) => Array.from({ length: PRINT_PART_DOCUMENTS + 1 }, () => document);

  it('prints a template and a batch of 17 as it prints them from documents that carry the data (E3-21b review)', async () => {
    expect(images).toHaveLength(1);
    expect(detached.resources!.some((resource) => 'dataBase64' in resource)).toBe(false);
    for (const resource of golden.resources ?? [])
      resourceData.putText(resource.sha256, (resource as { dataBase64: string }).dataBase64, resource.mediaType);
    // The documents without their data print first, before any call could leave the image in the module's store.
    const fromIndex = {
      template: await print({ template: detached, records: { rows } }),
      batch: await print({ documents: batch(detached) }),
    };
    const carried = {
      template: await print({ template: golden, records: { rows } }),
      batch: await print({ documents: batch(golden) }),
    };
    expect(fromIndex.template.totalBytes).toBeGreaterThan(0);
    expect(fromIndex).toEqual(carried);
  });
});
