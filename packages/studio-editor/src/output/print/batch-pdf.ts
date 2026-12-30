// SPDX-License-Identifier: AGPL-3.0-or-later
import { PDFDocument } from 'pdf-lib';
import type { LabelDocument } from '../../model/model.js';
import type { EngineCall, EngineError, ExportedFile } from '../../engine/engine.js';
import { combinedRuns } from '../../engine/engine-document.js';
import { holdResources } from '../../engine/resource-retainer.js';
import type { PrinterSdk } from '../../engine/sdk-types.js';
import { uniqueNotices } from '../../engine/studio-errors.js';
import { maxBatchLabels } from './quantities.js';

// The engine exports at most 100 PDF pages a call, v5's limit, until E4. Since story E3-21 no budget of document bytes
// splits a batch too: the resources cross by hash (`engine/resource-store.ts`), not in each call's JSON. The labels of
// one call go as one combined document, whose pages, elements and resources count together against the engine's
// limits (`combinedRuns`), where v5 counted each label's.
const sdkPagesPerRequest = 100;
const maxPdfBytes = 128 * 1024 * 1024;
export const maxBatchPdfPages = maxBatchLabels;

/**
 * Export resolved labels in order, preserving the SDK's physical page size and monochrome artwork.
 *
 * Each chunk is one SDK call, which the engine worker runs on its own (story E2-30): whatever the page asks for while
 * a chunk runs, a preview's render for one, runs before the next chunk starts. That holds call by call: a preview
 * that makes two calls, a measurement and then a render, may see one chunk run between them. Between chunks the
 * export stops if `call.signal` has fired, and reports the labels done so far to `call.onProgress`, a count that only
 * rises and ends at the total. The signal also cancels the chunk under way, so the export stops within one chunk;
 * whenever it fires, the export rejects with its reason. The engine keeps the labels' resources until the export
 * ends (`holdResources`, story E2-47). The chunks' notices come with the PDF, in the order of the chunks, each once
 * (story E4-24).
 */
export async function exportBatchPdf(
  sdk: Pick<PrinterSdk, 'exportPdf'>,
  jobs: readonly { document: LabelDocument; copies: number }[],
  call: EngineCall = {},
): Promise<ExportedFile> {
  const release = holdResources(sdk, jobs);
  try {
    return await exportHeld(sdk, jobs, call);
  } finally {
    release();
  }
}

async function exportHeld(
  sdk: Pick<PrinterSdk, 'exportPdf'>,
  jobs: readonly { document: LabelDocument; copies: number }[],
  call: EngineCall,
): Promise<ExportedFile> {
  if (!jobs.length) throw new Error('Choose at least one label to export.');
  let total = 0;
  for (const { copies } of jobs) {
    if (!Number.isSafeInteger(copies) || copies < 1) throw new Error('Copies must be a positive whole number.');
    total += copies;
    if (total > maxBatchPdfPages) throw new Error('Export at most 1,000 labels per PDF.');
  }
  const groups = combinedRuns(jobs, (job) => [job.document], sdkPagesPerRequest);
  const { signal } = call;
  signal?.throwIfAborted();
  const progress = (done: number) => {
    try {
      call.onProgress?.({ done, total });
    } catch {
      // Progress is advisory: a callback that throws does not stop the export.
    }
  };
  // A chunk cancelled by the signal rejects with its own error; the export rejects with the signal's reason.
  const exportChunk = async (documents: LabelDocument[]) => {
    try {
      return await sdk.exportPdf(documents, { signal });
    } catch (error) {
      signal?.throwIfAborted();
      throw error;
    }
  };

  if (total === jobs.length && groups.length === 1) {
    const file = await exportChunk(jobs.map((job) => job.document));
    if (file.bytes.byteLength > maxPdfBytes) throw new Error('PDF too large. Select fewer labels.');
    progress(total);
    return { bytes: file.bytes, notices: uniqueNotices(file.notices) };
  }

  // Render each row once. Copying repeated indices together shares the original image
  // across copies and avoids sending duplicate artwork through the SDK's JSON input.
  const output = await PDFDocument.create({ updateMetadata: false });
  let bytes = 0;
  let done = 0;
  const notices: EngineError[] = [];
  for (const rows of groups) {
    signal?.throwIfAborted();
    const { bytes: data, notices: chunkNotices } = await exportChunk(rows.map((job) => job.document));
    notices.push(...chunkNotices);
    bytes += data.byteLength;
    if (bytes > maxPdfBytes) throw new Error('PDF too large. Select fewer labels.');
    const source = await PDFDocument.load(data, { updateMetadata: false });
    if (source.getPageCount() !== rows.length) throw new Error('Incomplete batch PDF from the printer SDK.');
    const indices = rows.flatMap(({ copies }, index) => Array<number>(copies).fill(index));
    for (const page of await output.copyPages(source, indices)) output.addPage(page);
    done += indices.length;
    progress(done);
  }
  signal?.throwIfAborted();
  const data = await output.save();
  if (data.byteLength > maxPdfBytes) throw new Error('PDF too large. Select fewer labels.');
  return { bytes: data, notices: uniqueNotices(notices) };
}
