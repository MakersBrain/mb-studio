// SPDX-License-Identifier: AGPL-3.0-or-later
import * as printerNode from '@makersbrain/printer-sdk/node';
import { describe, expect, it } from 'vitest';
import {
  activePage,
  ContinuousMediaError,
  continuousLimitsForPrinter,
  continuousSettings,
  defaultContinuousSettings,
  defaultDocument,
  documentLayoutFingerprint,
  fromSdkDocument,
  isResolvedLabelDocument,
  printableBoundsForResizedMedia,
  safeAreaForResizedMedia,
  resolveContinuousBatch,
  resolveContinuousDocument,
  resolutionStamp,
  prepareDocumentForOutput,
  serializeDocument,
  toSdkDocument,
  validateContinuousMedia,
  type DocumentMeasurement,
} from '../src/index.js';
import { emptyCarry } from '../src/core/v5-carry.js';
import { updatePageSetup } from '../src/core/page-setup.js';
import {
  defaultProfile,
  pageSizeMm,
  printableBoundsMm,
  withPageElements,
  withProfile,
  type ContinuousMediaSettingsV1,
} from '../src/model/model.js';
import { withElements } from './helpers/text.js';
import { transformFromMm } from '../src/model/units.js';
import { setPage } from './helpers/page.js';
import { createPrinterMethods, type PrinterSdkWasm } from '../src/engine/printer-sdk-adapter.js';

const measurement = (bottom: number, top = 3): DocumentMeasurement => ({
  layoutVersion: 'test-layout-v1',
  elements: [
    { instanceId: 'item', sourceElementId: 'item', bounds: { x: 2, y: top, width: 10, height: bottom - top } },
  ],
});

const fitContent: ContinuousMediaSettingsV1 = {
  version: 1,
  lengthMode: 'fit-content',
  fixedLengthMm: 30,
  leadingMarginMm: 2,
  trailingMarginMm: 3,
  batchLengthMode: 'per-record',
};
function continuous(settings: ContinuousMediaSettingsV1 = fitContent) {
  return setPage(defaultDocument('2026-01-01T00:00:00Z'), { shape: 'continuous', continuous: settings });
}

describe('canvas safe area', () => {
  it('repairs the guide on an older resized label without modifying its printable bounds', () => {
    const document = setPage(defaultDocument(), {
      width: 40,
      height: 30,
      bleedMm: 0,
      registrationMarks: false,
      printableBounds: { x: 0, y: 0, width: 30, height: 20 },
      safeArea: { x: 0, y: 0, width: 30, height: 20 },
    });
    expect(safeAreaForResizedMedia(document, 40, 30)).toEqual({ x: 0, y: 0, width: 40, height: 30 });
    expect(printableBoundsMm(document)).toEqual({ x: 0, y: 0, width: 30, height: 20 });
  });

  it('preserves independent safe margins and falls back to printer insets when no guide was authored', () => {
    const document = setPage(defaultDocument(), {
      printableBounds: { x: 0, y: 0, width: 48, height: 28 },
      safeArea: { x: 2, y: 3, width: 44, height: 22 },
    });
    expect(safeAreaForResizedMedia(document, 40, 60)).toEqual({ x: 2, y: 3, width: 34, height: 52 });
    delete document.pages[0].safeArea;
    expect(safeAreaForResizedMedia(document, 40, 60)).toEqual({ x: 0, y: 0, width: 38, height: 58 });
  });
});

describe('continuous media resolution', () => {
  it('resolves measured content without mutating the authored document', () => {
    const source = continuous();
    const result = resolveContinuousDocument(source, measurement(20), {
      minimumLengthMm: 10,
      maximumLengthMm: 100,
      source: 'printer',
      printerModel: 'test',
    });
    expect(result.resolvedLengthMm).toBe(23);
    expect(pageSizeMm(result.document).height).toBe(23);
    expect(printableBoundsMm(result.document).height).toBe(23);
    expect(pageSizeMm(source).height).toBe(30);
    expect(isResolvedLabelDocument(result.document)).toBe(true);
    // The stamp names the page and the profile it was resolved for (story E3-14).
    expect(resolutionStamp(result.document)).toMatchObject({
      layoutVersion: 'test-layout-v1',
      qualifiedPrinterModel: 'test',
      pageId: 'page-1',
      profileId: 'thermal',
    });
    expect(isResolvedLabelDocument(structuredClone(result.document))).toBe(false);
  });

  it('preserves printable top and bottom insets', () => {
    const source = setPage(continuous(), { printableBounds: { x: 1, y: 2, width: 48, height: 25 } });
    const result = resolveContinuousDocument(source, measurement(20), {
      minimumLengthMm: 10,
      maximumLengthMm: 100,
      source: 'printer',
    });
    expect(printableBoundsMm(result.document)).toEqual({ x: 1, y: 2, width: 48, height: 18 });
  });

  it('preserves every printable inset when authored media is resized', () => {
    const source = setPage(continuous(), {
      width: 50,
      height: 30,
      printableBounds: { x: 1, y: 2, width: 46, height: 23 },
    });

    expect(printableBoundsForResizedMedia(source, 60, 40)).toEqual({
      x: 1,
      y: 2,
      width: 56,
      height: 33,
    });
  });

  it('never clamps oversized content down to the maximum', () => {
    const source = continuous();
    expect(() =>
      resolveContinuousDocument(source, measurement(99), {
        minimumLengthMm: 10,
        maximumLengthMm: 100,
        source: 'printer',
      }),
    ).toThrowError(
      expect.objectContaining({ code: 'continuous.content_exceeds_maximum' } satisfies Partial<ContinuousMediaError>),
    );
  });

  it('uses the effective preferred range and minimum for empty content', () => {
    const source = continuous({ ...fitContent, preferredMinimumLengthMm: 15, preferredMaximumLengthMm: 80 });
    const result = resolveContinuousDocument(
      source,
      { layoutVersion: 'test', elements: [] },
      { minimumLengthMm: 10, maximumLengthMm: 100, source: 'printer' },
    );
    expect(result.resolvedLengthMm).toBe(15);
    expect(result.warnings).toContainEqual(expect.objectContaining({ code: 'continuous.empty_content' }));
  });

  /** An empty fit-content label with the margins `leading` and `trailing`, 2 and 2 mm by default. */
  function emptyLabel(leading?: number, trailing?: number) {
    const settings = { ...defaultContinuousSettings(defaultDocument()), lengthMode: 'fit-content' as const };
    return continuous({
      ...settings,
      leadingMarginMm: leading ?? settings.leadingMarginMm,
      trailingMarginMm: trailing ?? settings.trailingMarginMm,
    });
  }
  const nothing: DocumentMeasurement = { layoutVersion: 'test', elements: [] };

  it('makes an empty label as long as its margins, and no shorter than the minimum', () => {
    // Generic export limits, 0.1 to 1,000 mm, while no printer is selected: the default margins make 4 mm, not 0.1.
    const result = resolveContinuousDocument(emptyLabel(), nothing);
    expect(result.naturalLengthMm).toBe(4);
    expect(result.resolvedLengthMm).toBe(4);
    expect(pageSizeMm(result.document).height).toBe(4);
    expect(result.warnings).toContainEqual({
      code: 'continuous.empty_content',
      severity: 'information',
      message: 'This label is empty, so it is as long as its margins.',
    });
    expect(resolveContinuousDocument(emptyLabel(1.25, 0.5), nothing).resolvedLengthMm).toBe(1.75);
    // Rounded to the micrometre: 0.1 + 0.2 is 0.30000000000000004.
    expect(resolveContinuousDocument(emptyLabel(0.1, 0.2), nothing).naturalLengthMm).toBe(0.3);
    // Margins exactly as long as the minimum make the label as long as its margins.
    const tied = resolveContinuousDocument(emptyLabel(), nothing, {
      minimumLengthMm: 4,
      maximumLengthMm: 100,
      source: 'printer',
    });
    expect(tied.resolvedLengthMm).toBe(4);
    expect(tied.warnings).toContainEqual(
      expect.objectContaining({ message: 'This label is empty, so it is as long as its margins.' }),
    );
    // Without margins it keeps the minimum, and says so.
    const bare = resolveContinuousDocument(emptyLabel(0, 0), nothing);
    expect(bare.naturalLengthMm).toBe(0);
    expect(bare.resolvedLengthMm).toBe(0.1);
    expect(bare.warnings).toContainEqual({
      code: 'continuous.empty_content',
      severity: 'information',
      message: 'The empty continuous label uses its minimum length.',
    });
  });

  it('refuses an empty label whose margins are longer than the maximum, naming the margins', () => {
    const short = setPage(emptyLabel(), {
      continuous: { ...continuousSettings(emptyLabel()), preferredMaximumLengthMm: 3 },
    });
    expect(() => resolveContinuousDocument(short, nothing)).toThrowError(
      expect.objectContaining({
        code: 'continuous.content_exceeds_maximum',
        message: 'The margins require 4.000 mm, exceeding the 3.000 mm maximum.',
      } satisfies Partial<ContinuousMediaError>),
    );
    expect(() => resolveContinuousDocument(emptyLabel(600, 600), nothing)).toThrowError(
      'The margins require 1200.000 mm, exceeding the 1000.000 mm maximum.',
    );
    // A label with content still names its content.
    expect(() => resolveContinuousDocument(short, measurement(2, 1))).toThrowError(
      'Content requires 4.000 mm, exceeding the 3.000 mm maximum.',
    );
  });

  it('makes an empty label as long as its margins on each printer, or its minimum where that is longer', async () => {
    const printers = await createPrinterMethods(printerNode as unknown as PrinterSdkWasm).printerDefinitions();
    const lengths = (source: ReturnType<typeof emptyLabel>) =>
      Object.fromEntries(
        printers.map((printer) => [
          printer.id,
          resolveContinuousDocument(source, nothing, continuousLimitsForPrinter(printer)).resolvedLengthMm,
        ]),
      );
    const brother = (id: string) => id.startsWith('ql-');
    expect(printers.filter((printer) => brother(printer.id))).toHaveLength(3);
    // 4 mm where most printers made 1 mm; the QL printers keep their 25.4 mm.
    for (const [id, length] of Object.entries(lengths(emptyLabel()))) expect(length, id).toBe(brother(id) ? 25.4 : 4);
    for (const [id, length] of Object.entries(lengths(emptyLabel(0, 0))))
      expect(length, id).toBe(brother(id) ? 25.4 : 1);
  });

  it('warns instead of expanding fixed labels whose content crosses the cut line', () => {
    const source = continuous({ ...fitContent, lengthMode: 'fixed', fixedLengthMm: 30 });
    const result = resolveContinuousDocument(source, measurement(35), {
      minimumLengthMm: 10,
      maximumLengthMm: 100,
      source: 'printer',
    });
    expect(result.resolvedLengthMm).toBe(30);
    expect(result.warnings).toContainEqual(expect.objectContaining({ code: 'continuous.content_after_cut_line' }));
  });

  it('resolves a batch per record or to the longest result', () => {
    const first = continuous();
    const second = continuous();
    const limits = { minimumLengthMm: 10, maximumLengthMm: 100, source: 'printer' as const };
    expect(
      resolveContinuousBatch([first, second], [measurement(20), measurement(30)], 'per-record', limits).map(
        (item) => item.resolvedLengthMm,
      ),
    ).toEqual([23, 33]);
    const uniform = resolveContinuousBatch(
      [first, second],
      [measurement(20), measurement(30)],
      'uniform-longest',
      limits,
    );
    expect(uniform.map((item) => item.resolvedLengthMm)).toEqual([33, 33]);
    expect(uniform.every((item) => continuousSettings(item.document).lengthMode === 'fit-content')).toBe(true);
  });

  it('keeps canonical Y as feed direction in portrait and landscape', () => {
    // v6 has no orientation (story E3-14): a portrait page is taller than wide.
    const lengths = ([30, 60] as const).map((width) => {
      const source = setPage(continuous(), { width });
      return resolveContinuousDocument(source, measurement(20), {
        minimumLengthMm: 10,
        maximumLengthMm: 100,
        source: 'printer',
      }).resolvedLengthMm;
    });
    expect(lengths).toEqual([23, 23]);
  });

  it('rounds resolved millimetres to the canonical micrometre grid', () => {
    const source = continuous();
    const result = resolveContinuousDocument(source, measurement(20.1236), {
      minimumLengthMm: 10,
      maximumLengthMm: 100,
      source: 'printer',
    });
    expect(result.resolvedLengthMm).toBe(23.124);
    expect(toSdkDocument(result.document, emptyCarry()).media.height).toBe(23_124);
  });

  it('exposes authored validation without requiring a measurement', () => {
    const source = continuous();
    expect(validateContinuousMedia(source, { minimumLengthMm: 10, maximumLengthMm: 100, source: 'printer' })).toEqual(
      [],
    );
    source.pages[0].size.width = 0;
    expect(() => validateContinuousMedia(source)).toThrowError(
      expect.objectContaining({ code: 'continuous.invalid_width' }),
    );
  });
});

/**
 * PR 137 made an empty fit-content label as long as its margins. v6 defaults both margins to 0 where the editor has
 * always given a label 2 mm each, so the profile holds both margins of every label the editor reads or makes
 * continuous (story E3-14): existing files and new labels keep their lengths, and only a v6 file can leave them out.
 */
describe('the margins of an empty continuous label', () => {
  const nothing: DocumentMeasurement = { layoutVersion: 'test', elements: [] };
  const fit = (document: ReturnType<typeof defaultDocument>, carry = emptyCarry()) =>
    updatePageSetup({ continuous: { ...continuousSettings(document), lengthMode: 'fit-content' } }, carry).apply(
      document,
    );

  it('keeps the margins of a v5 file', () => {
    const carry = emptyCarry();
    const read = fromSdkDocument(JSON.parse(JSON.stringify(toSdkDocument(continuous(), emptyCarry()))), carry);
    expect(defaultProfile(read).media?.continuous).toMatchObject({ leadingMargin: 2_000, trailingMargin: 3_000 });
    expect(resolveContinuousDocument(read, nothing).resolvedLengthMm).toBe(5);
  });

  it('gives a continuous v5 file without roll settings margins of 2 mm, and writes none back', () => {
    const file = JSON.parse(JSON.stringify(toSdkDocument(continuous(), emptyCarry())));
    delete file.extensions['makersbrain.editor:state'].continuousSettings;
    const carry = emptyCarry();
    const read = fromSdkDocument(file, carry);
    expect(continuousSettings(read)).toEqual({ ...defaultContinuousSettings(read), fixedLengthMm: 30 });
    expect(defaultProfile(read).media?.continuous).toMatchObject({ leadingMargin: 2_000, trailingMargin: 2_000 });
    expect(carry.document.rollDefaults).toBe(true);
    // Saved unedited, the file still has no roll settings; resolved, it is written with those it printed with.
    const state = (document: typeof read) =>
      toSdkDocument(document, carry).extensions['makersbrain.editor:state'] as { continuousSettings?: unknown };
    expect(state(read).continuousSettings).toBeUndefined();
    const resolved = resolveContinuousDocument(read, measurement(20));
    expect(state(resolved.document).continuousSettings).toEqual(defaultContinuousSettings(read));
    // Its defaults follow its height, as they did, and switched to fit content it is as long as its margins.
    const taller = updatePageSetup({ height: 40 }, carry).apply(read);
    expect(continuousSettings(taller).fixedLengthMm).toBe(40);
    expect(state(taller).continuousSettings).toBeUndefined();
    expect(resolveContinuousDocument(fit(read, carry), nothing).resolvedLengthMm).toBe(4);
  });

  it('gives a new label made continuous margins of 2 mm', () => {
    const made = updatePageSetup({ shape: 'continuous' }, emptyCarry()).apply(defaultDocument());
    expect(defaultProfile(made).media?.continuous).toEqual({
      lengthMode: 'fixed',
      fixedLength: 30_000,
      leadingMargin: 2_000,
      trailingMargin: 2_000,
      batchLength: 'per-record',
    });
    expect(resolveContinuousDocument(fit(made), nothing).resolvedLengthMm).toBe(4);
    // As Home and the printer panels make one: without roll settings of its own, the same margins.
    const carry = emptyCarry();
    const home = updatePageSetup({ shape: 'continuous', rollDefaults: true }, carry).apply(defaultDocument());
    expect(carry.document.rollDefaults).toBe(true);
    expect(defaultProfile(home).media?.continuous).toEqual(defaultProfile(made).media?.continuous);
    expect(resolveContinuousDocument(fit(home, carry), nothing).resolvedLengthMm).toBe(4);
  });

  it('takes v6 margins of 0 from a profile that leaves them out', () => {
    const bare = withProfile(continuous(), {
      media: { continuous: { lengthMode: 'fit-content', batchLength: 'per-record' } },
    });
    expect(continuousSettings(bare)).toMatchObject({ leadingMarginMm: 0, trailingMarginMm: 0 });
    expect(resolveContinuousDocument(bare, nothing).resolvedLengthMm).toBe(0.1);
  });
});

describe('continuous settings serialization', () => {
  it('keeps editor settings in metadata while canonical media stays strict', () => {
    const source = continuous();
    const canonical = toSdkDocument(source, emptyCarry());
    expect(canonical.media).not.toHaveProperty('continuousSettings');
    expect(
      (canonical.extensions['makersbrain.editor:state'] as { continuousSettings?: unknown }).continuousSettings,
    ).toEqual(fitContent);
    expect(continuousSettings(fromSdkDocument(canonical))).toEqual(fitContent);
    expect(defaultProfile(fromSdkDocument(canonical)).media?.continuous).toEqual(
      defaultProfile(source).media?.continuous,
    );
  });

  it('rejects unresolved fit-content JSON and serializes a prepared document', async () => {
    const source = continuous();
    await expect(serializeDocument(source, emptyCarry())).rejects.toThrowError(
      expect.objectContaining({ code: 'continuous.unresolved_document' }),
    );
    await expect(
      serializeDocument(resolveContinuousDocument(source, measurement(20)).document, emptyCarry()),
    ).resolves.toBeTypeOf('string');
  });

  it('resolves from the current record while preserving template authoring data for JSON', async () => {
    const source = continuous();
    source.data = { fields: [{ key: 'name' }], records: [{ name: 'short' }, { name: 'long' }], previewRecord: 1 };
    withElements(source, [
      {
        id: 'text',
        name: '{{name}}',
        type: 'text',
        text: '{{name}}',
        fontFamily: 'sans-serif',
        fontSize: 3,
        fontWeight: 400,
        horizontalAlign: 'left',
        verticalAlign: 'top',
        overflow: 'auto-height',
        transform: { x: 0, y: 0, width: 20_000, height: 5_000, rotation: 0 },
        visible: true,
        locked: false,
      },
    ]);
    let measuredText = '';
    const prepared = await prepareDocumentForOutput(
      source,
      {
        materializer: {
          materializeRecord: async (document, record) => {
            const copy = structuredClone(document);
            copy.stories[0].text = record.name;
            return copy;
          },
        },
        measurer: {
          measure: async (document) => {
            measuredText = document.stories[0]?.text ?? '';
            return measurement(25);
          },
        },
      },
      { preserveTemplateSource: true },
    );
    expect(measuredText).toBe('long');
    expect(prepared.document.stories[0]).toMatchObject({ text: '{{name}}' });
    expect(prepared.document.data?.records).toHaveLength(2);
    expect(pageSizeMm(prepared.document).height).toBe(28);
    await expect(serializeDocument(prepared.document, emptyCarry())).resolves.toBeTypeOf('string');
  });

  it('normalizes invalid SDK zone graphs to the stable resolution code', async () => {
    await expect(
      prepareDocumentForOutput(continuous(), {
        measurer: {
          measure: async () => {
            throw new Error('group or zone cycle: clone-a');
          },
        },
      }),
    ).rejects.toMatchObject({ code: 'continuous.invalid_zone' });
  });
});

describe('cancelled output preparation (E2-30)', () => {
  /** A measurer whose calls wait until the test settles them, recording each call's signal. */
  function heldMeasurer() {
    const calls: { signal?: AbortSignal; resolve: (value: DocumentMeasurement) => void }[] = [];
    return {
      calls,
      measurer: {
        measure: (_document: unknown, call?: { signal?: AbortSignal }) =>
          new Promise<DocumentMeasurement>((resolve, reject) => {
            calls.push({ signal: call?.signal, resolve });
            call?.signal?.addEventListener('abort', () => reject(new DOMException('cancelled', 'AbortError')));
          }),
      },
    };
  }

  it('passes the signal to the materialization and rejects with an AbortError', async () => {
    const source = continuous();
    source.data = { fields: [], records: [{ name: 'a' }], previewRecord: 0, derived: [] } as never;
    const controller = new AbortController();
    const signals: (AbortSignal | undefined)[] = [];
    const preparing = prepareDocumentForOutput(
      source,
      {
        materializer: {
          materializeRecord: async (document, _record, _options, call) => {
            signals.push(call?.signal);
            controller.abort();
            call?.signal?.throwIfAborted();
            return document;
          },
        },
      },
      { signal: controller.signal },
    );
    await expect(preparing).rejects.toMatchObject({ name: 'AbortError' });
    expect(signals).toEqual([controller.signal]);
  });

  it('cancels a measurement no other preparation waits for, and measures again next time', async () => {
    const { calls, measurer } = heldMeasurer();
    const controller = new AbortController();
    const document = continuous();
    const first = prepareDocumentForOutput(document, { measurer }, { signal: controller.signal });
    await Promise.resolve();
    expect(calls).toHaveLength(1);
    controller.abort();
    await expect(first).rejects.toMatchObject({ name: 'AbortError' });
    expect(calls[0].signal?.aborted).toBe(true);

    const second = prepareDocumentForOutput(document, { measurer });
    await Promise.resolve();
    expect(calls).toHaveLength(2);
    calls[1].resolve(measurement(25));
    expect((await second).resolvedLengthMm).toBe(28);
  });

  it('keeps a measurement another preparation waits for, and gives it the result', async () => {
    const { calls, measurer } = heldMeasurer();
    const controller = new AbortController();
    const document = continuous();
    const cancelled = prepareDocumentForOutput(document, { measurer }, { signal: controller.signal });
    const kept = prepareDocumentForOutput(document, { measurer });
    await Promise.resolve();
    expect(calls).toHaveLength(1);
    controller.abort();
    await expect(cancelled).rejects.toMatchObject({ name: 'AbortError' });
    expect(calls[0].signal?.aborted).toBe(false);
    calls[0].resolve(measurement(25));
    expect((await kept).resolvedLengthMm).toBe(28);
  });

  it('rejects at once for a signal that has already fired', async () => {
    const { calls, measurer } = heldMeasurer();
    await expect(
      prepareDocumentForOutput(continuous(), { measurer }, { signal: AbortSignal.abort() }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(calls).toHaveLength(0);
  });
});

describe('layout fingerprint', () => {
  it('is stable across key order and memoised settings, and changes when layout changes', () => {
    const base = defaultDocument('2026-01-01T00:00:00Z');
    activePage(base).elements = [
      {
        id: 'a',
        name: 'a',
        type: 'rectangle',
        transform: { x: 1_000, y: 1_000, width: 5_000, height: 5_000, rotation: 0 },
        visible: true,
        locked: false,
        stroke: { paint: { type: 'solid', color: '#000000' }, width: 200 },
      },
    ];
    const reordered = JSON.parse(
      JSON.stringify({
        ...base,
        pages: [
          {
            ...activePage(base),
            elements: activePage(base).elements.map((item) => ({
              id: item.id,
              transform: item.transform,
              name: item.name,
              type: item.type,
              visible: item.visible,
              locked: item.locked,
              stroke: { paint: { type: 'solid', color: '#000000' }, width: 200 },
            })),
          },
        ],
      }),
    ) as typeof base;
    expect(documentLayoutFingerprint(reordered)).toBe(documentLayoutFingerprint(base));
    expect(documentLayoutFingerprint(base)).toMatch(/^[0-9a-f]{16}$/);
    const element = activePage(base).elements[0];
    const moved = withPageElements(base, [{ ...element, transform: { ...element.transform, x: 2 } }]);
    expect(documentLayoutFingerprint(moved)).not.toBe(documentLayoutFingerprint(base));
    // The default profile is part of the layout: its dpi and roll settings change what is laid out.
    expect(documentLayoutFingerprint(withProfile(base, { dpi: 300 }))).not.toBe(documentLayoutFingerprint(base));
    expect(continuousSettings(base)).toBe(continuousSettings(base));
  });

  it('tells apart two records the engine filled, whose stories differ in their text only (story E3-22)', () => {
    const template = withElements(continuous(), [
      {
        id: 'name',
        name: 'name',
        type: 'text',
        text: '{{name}}',
        fontFamily: 'sans-serif',
        fontSize: 4,
        fontWeight: 400,
        horizontalAlign: 'left',
        verticalAlign: 'top',
        overflow: 'auto-height',
        transform: transformFromMm({ x: 1, y: 1, width: 20, height: 10, rotation: 0 }),
        visible: true,
        locked: false,
      },
    ]);
    const filled = (text: string) => ({
      ...template,
      stories: template.stories.map((story) => ({ ...story, text })),
    });
    expect(documentLayoutFingerprint(filled('Short'))).not.toBe(
      documentLayoutFingerprint(filled('A very long shipping description')),
    );
    expect(documentLayoutFingerprint(filled('Short'))).toBe(documentLayoutFingerprint(filled('Short')));
  });
});
