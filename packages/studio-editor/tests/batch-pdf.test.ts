// SPDX-License-Identifier: AGPL-3.0-or-later
import * as printerNode from '@makersbrain/printer-sdk/node';
import * as studioNode from '@makersbrain/studio-sdk/node';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it, vi } from 'vitest';
import type { EngineError } from '../src/engine/engine.js';
import { pageSizeMm, defaultDocument, type LabelDocument } from '../src/model/model.js';
import { exportBatchPdf } from '../src/output/print/batch-pdf.js';
import { createPrinterSdk, type PrinterSdkWasm, type StudioSdkWasm } from '../src/engine/printer-sdk-adapter.js';
import { setPage } from './helpers/page.js';

// The adapter's export, through the v6 engine since story E3-21.
const engine = createPrinterSdk(studioNode as unknown as StudioSdkWasm, printerNode as unknown as PrinterSdkWasm);

function label(width: number) {
  return setPage(defaultDocument(), { width });
}

describe('studio editor batch PDF', () => {
  it('keeps label order and physical dimensions across SDK requests and renders each row once', async () => {
    const exportPdf = vi.fn(async (documents: LabelDocument[]) => engine.exportPdf(documents));
    const jobs = Array.from({ length: 101 }, (_, index) => ({
      document: label(20 + (index % 3)),
      copies: index === 99 ? 2 : 1,
    }));
    const pdf = await PDFDocument.load((await exportBatchPdf({ exportPdf }, jobs)).bytes);
    expect(exportPdf.mock.calls.map(([docs]) => docs.length)).toEqual([100, 1]);
    expect(pdf.getPages().map((page) => Math.round((page.getWidth() * 25.4) / 72))).toEqual(
      jobs.flatMap(({ document, copies }) => Array(copies).fill(pageSizeMm(document).width)),
    );
  });

  // Story E2-30: 300 records, three chunks of 100 pages.
  const records = () =>
    Array.from({ length: 300 }, (_, index) => ({ document: label(20 + (index % 7)), copies: index === 0 ? 2 : 1 }));
  const nodeExport = () =>
    vi.fn(async (documents: LabelDocument[], _call?: { signal?: AbortSignal }) => engine.exportPdf(documents));

  it('reports progress that only rises to the total, and gives the same bytes as without it', async () => {
    const jobs = records();
    const plain = await exportBatchPdf({ exportPdf: nodeExport() }, jobs);
    const progress: { done: number; total: number }[] = [];
    const exportPdf = nodeExport();
    const signal = new AbortController().signal;
    const reported = await exportBatchPdf({ exportPdf }, jobs, { signal, onProgress: (step) => progress.push(step) });
    expect(Buffer.from(reported.bytes).equals(Buffer.from(plain.bytes))).toBe(true);
    expect(exportPdf.mock.calls.map(([docs, call]) => [docs.length, call?.signal])).toEqual([
      [100, signal],
      [100, signal],
      [100, signal],
    ]);
    expect(progress).toEqual([
      { done: 101, total: 301 },
      { done: 201, total: 301 },
      { done: 301, total: 301 },
    ]);
  });

  it('reports the whole export once when it takes a single request', async () => {
    const progress: { done: number; total: number }[] = [];
    await exportBatchPdf({ exportPdf: nodeExport() }, records().slice(1, 4), {
      onProgress: (step) => progress.push(step),
    });
    expect(progress).toEqual([{ done: 3, total: 3 }]);
  });

  it('stops within one chunk after an abort, between chunks or during one', async () => {
    const between = new AbortController();
    const first = nodeExport();
    const stopped = exportBatchPdf({ exportPdf: first }, records(), {
      signal: between.signal,
      onProgress: () => between.abort(),
    });
    await expect(stopped).rejects.toMatchObject({ name: 'AbortError' });
    expect(first).toHaveBeenCalledOnce();

    const during = new AbortController();
    const second = nodeExport();
    second.mockImplementation(async (documents) => {
      if (second.mock.calls.length === 2) during.abort();
      return engine.exportPdf(documents);
    });
    await expect(exportBatchPdf({ exportPdf: second }, records(), { signal: during.signal })).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(second).toHaveBeenCalledTimes(2);
    await expect(
      exportBatchPdf({ exportPdf: second }, records(), { signal: AbortSignal.abort() }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(second).toHaveBeenCalledTimes(2);
  });

  it("rejects with the signal's reason when the chunk under way is cancelled, in one request or several", async () => {
    // An SDK call cancelled by the signal rejects with its own error, as the engine worker's proxy does.
    const cancelling = (controller: AbortController) =>
      vi.fn(async (_documents: LabelDocument[], call?: { signal?: AbortSignal }) => {
        controller.abort();
        if (call?.signal?.aborted) throw new DOMException('The call was cancelled.', 'AbortError');
        throw new Error('The signal did not reach the call.');
      });
    // Each reason is read once the export has rejected: the abort happens during the chunk.
    const single = new AbortController();
    const one = await exportBatchPdf({ exportPdf: cancelling(single) }, records().slice(1, 4), {
      signal: single.signal,
    }).catch((error: unknown) => error);
    expect(one).toBe(single.signal.reason);
    const several = new AbortController();
    const chunked = await exportBatchPdf({ exportPdf: cancelling(several) }, records(), {
      signal: several.signal,
    }).catch((error: unknown) => error);
    expect(chunked).toBe(several.signal.reason);
    // Another failure keeps its own error.
    const failing = vi.fn(async () => {
      throw new Error('PDF render failed');
    });
    await expect(
      exportBatchPdf({ exportPdf: failing }, records(), { signal: new AbortController().signal }),
    ).rejects.toThrow('PDF render failed');
  });

  it('goes on when a progress callback throws', async () => {
    const data = await exportBatchPdf({ exportPdf: nodeExport() }, records(), {
      onProgress: () => {
        throw new Error('ignored');
      },
    });
    expect((await PDFDocument.load(data.bytes)).getPageCount()).toBe(301);
  });

  it("gives every chunk's notices in the order of the chunks, each once (story E4-24)", async () => {
    const notice = (code: string, font: string): EngineError => ({
      version: 1,
      code,
      message: `Text in {font} was turned into shapes (${code}).`,
      details: { font },
    });
    const outlined = notice('export.font_outlined', 'Display Serif');
    const unembeddable = notice('export.font_unembeddable', 'Label Script');
    const otherFamily = notice('export.font_outlined', 'Label Script');
    const chunks = [[outlined, unembeddable], [unembeddable, otherFamily], [outlined]];
    let call = 0;
    const several = vi.fn(async (documents: LabelDocument[]) => ({
      ...(await engine.exportPdf(documents)),
      notices: chunks[call++],
    }));
    const file = await exportBatchPdf({ exportPdf: several }, records());
    expect(several).toHaveBeenCalledTimes(3);
    expect(file.notices).toEqual([outlined, unembeddable, otherFamily]);
    expect((await PDFDocument.load(file.bytes)).getPageCount()).toBe(301);
    const single = vi.fn(async (documents: LabelDocument[]) => ({
      ...(await engine.exportPdf(documents)),
      notices: [outlined, outlined],
    }));
    expect((await exportBatchPdf({ exportPdf: single }, records().slice(1, 4))).notices).toEqual([outlined]);
    // Without notices, none.
    expect((await exportBatchPdf({ exportPdf: nodeExport() }, records().slice(1, 4))).notices).toEqual([]);
  });

  it('rejects empty jobs, invalid quantities and more than 1,000 pages before rendering', async () => {
    const exportPdf = vi.fn();
    const document = label(30);
    await expect(exportBatchPdf({ exportPdf }, [])).rejects.toThrow('at least one label');
    for (const copies of [0, -1, 1.5, NaN, Infinity]) {
      await expect(exportBatchPdf({ exportPdf }, [{ document, copies }])).rejects.toThrow('positive whole number');
    }
    const limit = Array.from({ length: 10 }, () => ({ document, copies: 100 }));
    await expect(exportBatchPdf({ exportPdf }, [...limit, { document, copies: 1 }])).rejects.toThrow('1,000');
    expect(exportPdf).not.toHaveBeenCalled();
  });
});
