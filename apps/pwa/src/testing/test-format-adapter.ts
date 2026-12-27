// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The format adapter written for the import notice's browser test (story E5-25), loaded only by the test host
 * `ImportNoticeHost.svelte`. No adapter of the editor has notice copy yet: each format's story writes its own. This one
 * takes `.mbtest` files, which it opens as an editable design and places whole, as the SVG adapter will. Opening returns
 * four notices of two codes, one under each of the notice's lists, so the counts show; placing returns none.
 */
import type { EngineError } from '@makersbrain/studio-editor/engine';
import type { ContentAdapter, OpenResult } from '@makersbrain/studio-editor/formats';

const notice = (code: string, message: string): EngineError => ({ version: 1, code, message });
const recoloured = notice('test.colour_converted', 'A test colour became a swatch.');
const dropped = notice('test.filter_dropped', 'A test filter was left out.');

/** The design a `.mbtest` file opens as: one empty page, 40 × 20 mm, titled "Test card". */
function design(): OpenResult['document'] {
  const now = new Date().toISOString();
  return {
    format: 'makersbrain.studio',
    version: 6,
    id: crypto.randomUUID(),
    title: 'Test card',
    createdAt: now,
    modifiedAt: now,
    pages: [{ id: crypto.randomUUID(), size: { width: 40_000, height: 20_000 }, elements: [] }],
    resources: [],
    outputs: [],
  };
}

export const testFormatAdapter: ContentAdapter = {
  id: 'test-notice',
  extensions: ['mbtest'],
  mimeTypes: [],
  fidelity: 'editable',
  runsIn: 'main',
  notice: {
    summary: 'Test drawings become designs you can edit.',
    keeps: ['Test shapes and their colours', 'Test pages, one page each'],
    changes: ['Test layers become groups'],
    leavesOut: ['Test comments'],
    place: true,
    codes: { 'test.colour_converted': 'changes', 'test.filter_dropped': 'left-out' },
  },
  open: () =>
    Promise.resolve({
      document: design(),
      blobs: new Map(),
      fidelity: 'editable',
      notices: [recoloured, dropped, dropped, dropped],
    }),
  import: () =>
    Promise.resolve({
      pages: [{ sourcePage: 1, size: { width: 40_000, height: 20_000 }, elements: [] }],
      resources: [],
      fidelity: 'placed',
      notices: [],
    }),
};
