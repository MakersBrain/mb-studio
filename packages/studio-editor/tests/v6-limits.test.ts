// SPDX-License-Identifier: AGPL-3.0-or-later
import * as printerNode from '@makersbrain/printer-sdk/node';
import * as studioNode from '@makersbrain/studio-sdk/node';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it, vi } from 'vitest';
import type { EngineError } from '../src/engine/engine.js';
import { combinedRuns, V6_DOCUMENT_LIMITS } from '../src/engine/engine-document.js';
import { createPrinterSdk, type PrinterSdkWasm, type StudioSdkWasm } from '../src/engine/printer-sdk-adapter.js';
import type { SheetDefinition } from '../src/engine/sdk-types.js';
import { activePage, defaultDocument, type LabelDocument, type LabelElement } from '../src/model/model.js';
import { exportBatchPdf } from '../src/output/print/batch-pdf.js';

/**
 * Story E3-21: the batch and sheet PDFs send several labels as one combined document (`combinedDocument`), which the
 * engine reads within its limits (`V6_DOCUMENT_LIMITS`: 200 pages, 10,000 elements, 1,000 resources), where the v5
 * module counted each label on its own. The outputs split their labels in runs within them (`combinedRuns`).
 */
const studio = studioNode as unknown as StudioSdkWasm;
const printers = printerNode as unknown as PrinterSdkWasm;

/** A label with `count` small rectangles. */
function label(count: number): LabelDocument {
  const document = defaultDocument();
  activePage(document).elements = Array.from({ length: count }, (_, index): LabelElement => ({
    id: `r${index}`,
    name: `r${index}`,
    visible: true,
    locked: false,
    type: 'rectangle',
    transform: {
      x: 1_000 + (index % 40) * 1_000,
      y: 1_000 + Math.floor(index / 40) * 1_000,
      width: 500,
      height: 500,
      rotation: 0,
    },
    stroke: { paint: { type: 'solid', color: '#000000' }, width: 100 },
  }));
  return document;
}

/** An A4 grid of 24 slots of the default label, 3 across and 8 down. */
const GRID: SheetDefinition = {
  kind: 'grid',
  id: 'a4-24',
  paperWidthUm: 210_000,
  paperHeightUm: 297_000,
  rows: 8,
  columns: 3,
  labelWidthUm: 50_000,
  labelHeightUm: 30_000,
  marginLeftUm: 20_000,
  marginTopUm: 15_000,
  gapXUm: 5_000,
  gapYUm: 3_000,
  fillOrder: 'row-major',
};

const pageCount = async (data: Uint8Array) => (await PDFDocument.load(data)).getPageCount();

describe('combinedRuns (story E3-21)', () => {
  const page = (elements: number) => ({ elements: Array.from({ length: elements }) }) as never;
  const document = (pages: number[], hashes: string[] = []) =>
    ({
      pages: pages.map(page),
      resources: hashes.map((sha256) => ({ sha256 })),
    }) as unknown as LabelDocument;

  it('closes a run before the next item would pass the pages, the elements or the distinct resources', () => {
    expect(V6_DOCUMENT_LIMITS).toEqual({ pages: 200, elements: 10_000, resources: 1_000 });
    // Pages: every page of a document counts, the ones no output prints too.
    const twoPages = Array.from({ length: 101 }, () => document([1, 1]));
    expect(combinedRuns(twoPages, (item) => [item]).map((run) => run.length)).toEqual([100, 1]);
    // Elements, on all pages of the run together.
    const heavy = Array.from({ length: 3 }, () => document([4_000]));
    expect(combinedRuns(heavy, (item) => [item]).map((run) => run.length)).toEqual([2, 1]);
    // Resources: a hash shared by the run's documents counts once.
    const shared = Array.from({ length: 5 }, () => document([1], ['a'.repeat(64)]));
    expect(combinedRuns(shared, (item) => [item])).toHaveLength(1);
    const distinct = Array.from({ length: 3 }, (_, index) =>
      document(
        [1],
        Array.from({ length: 400 }, (_, hash) => `${index}-${hash}`),
      ),
    );
    expect(combinedRuns(distinct, (item) => [item]).map((run) => run.length)).toEqual([2, 1]);
    // At most `maxItems` items.
    expect(
      combinedRuns(
        Array.from({ length: 5 }, () => document([1])),
        (item) => [item],
        2,
      ).map((run) => run.length),
    ).toEqual([2, 2, 1]);
  });

  it('puts an item past a limit on its own in a run alone, for the engine to refuse', () => {
    const items = [document([1]), document([10_001]), document([1])];
    expect(combinedRuns(items, (item) => [item]).map((run) => run.length)).toEqual([1, 1, 1]);
  });
});

describe('the batch PDF within the engine limits (story E3-21)', () => {
  it('exports 100 labels of 101 elements in 2 calls, 99 and 1, as one PDF of 100 pages', async () => {
    const engine = createPrinterSdk(studio, printers);
    const exportPdf = vi.fn((documents: LabelDocument[], call?: { signal?: AbortSignal }) =>
      engine.exportPdf(documents, call),
    );
    const jobs = Array.from({ length: 100 }, () => ({ document: label(101), copies: 1 }));
    const pdf = await exportBatchPdf({ exportPdf }, jobs);
    expect(exportPdf.mock.calls.map(([documents]) => documents.length)).toEqual([99, 1]);
    expect(await pageCount(pdf.bytes)).toBe(100);
    expect(pdf.notices).toEqual([]);
  }, 60_000);
});

describe('the sheet PDF within the engine limits (story E3-21)', () => {
  /**
   * The adapter over the real modules, with the requests of its `exportDocument` calls kept, and the notices of
   * `notices` given with the file of each call, in order (story E4-24).
   */
  function recorded(notices: EngineError[][] = []) {
    const requests: { pages: string[]; firstSlot: number }[] = [];
    const engine = createPrinterSdk(
      {
        ...studio,
        exportDocument(document, request) {
          requests.push(JSON.parse(request) as { pages: string[]; firstSlot: number });
          const file = studio.exportDocument(document, request);
          return { ...file, notices: notices[requests.length - 1] ?? file.notices };
        },
      },
      printers,
    );
    return { engine, requests };
  }

  it('exports 201 labels from slot 5 in runs of whole sheets, the later ones from slot 0', async () => {
    // Each run's notices, which the sheet PDF gives in the order of the runs, each once (story E4-24).
    const notice = (code: string, font: string): EngineError => ({
      version: 1,
      code,
      message: 'Text in {font} was turned into shapes.',
      details: { font },
    });
    const outlined = notice('export.font_outlined', 'Display Serif');
    const unembeddable = notice('export.font_unembeddable', 'Label Script');
    const { engine, requests } = recorded([[outlined], [unembeddable, outlined]]);
    const document = defaultDocument();
    const labels = Array.from({ length: 201 }, () => document);
    const pdf = await engine.exportSheetPdf(labels, GRID, { firstSlot: 5, dpi: 300 });
    expect(pdf.notices).toEqual([outlined, unembeddable]);
    // 19 labels on the first sheet, then 24 a sheet: 8 sheets of 187 labels, then a sheet of 14.
    expect(requests.map(({ pages, firstSlot }) => [pages.length, firstSlot])).toEqual([
      [187, 5],
      [14, 0],
    ]);
    const plan = await engine.planSheet({ itemCount: 201, labelWidthUm: 50_000, labelHeightUm: 30_000 }, GRID, {
      firstSlot: 5,
      dpi: 300,
    });
    expect(await pageCount(pdf.bytes)).toBe(plan.pageCount);
    expect(plan.pageCount).toBe(9);
  }, 120_000);

  it('exports 1,000 labels as 42 sheets, in runs of at most 200 labels', async () => {
    const { engine, requests } = recorded();
    const document = defaultDocument();
    const labels = Array.from({ length: 1_000 }, () => document);
    const pdf = await engine.exportSheetPdf(labels, GRID, { firstSlot: 0, dpi: 300 });
    expect(requests.map(({ pages }) => pages.length)).toEqual([192, 192, 192, 192, 192, 40]);
    expect(requests.every(({ firstSlot }) => firstSlot === 0)).toBe(true);
    expect(await pageCount(pdf.bytes)).toBe(42);
    expect(pdf.notices).toEqual([]);
  }, 120_000);
});
