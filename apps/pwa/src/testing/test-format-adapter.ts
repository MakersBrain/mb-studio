// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The format adapter written for the import notice's browser test (story E5-25), loaded only by the test host
 * `ImportNoticeHost.svelte`. No adapter of the editor has notice copy yet: each format's story writes its own. This one
 * takes `.mbtest` files, which it opens as an editable design and places whole, as the SVG adapter will. Opening returns
 * four notices of two codes, one under each of the notice's lists, so the counts show; placing returns none.
 *
 * The file's text picks another outcome, as a real file would:
 * - `place-editable`: placing returns editable content, as a QR code or a single path an SVG holds will;
 * - `open-placed`: opening keeps the drawing whole, as an SVG past E5-16's limits will, with one notice;
 * - `open-fails`: opening rejects, while placing still works.
 */
import type { EngineError } from '@makersbrain/studio-editor/engine';
import type { ContentAdapter, Fidelity, OpenResult } from '@makersbrain/studio-editor/formats';

const notice = (code: string, message: string): EngineError => ({ version: 1, code, message });
const recoloured = notice('test.colour_converted', 'A test colour became a swatch.');
const dropped = notice('test.filter_dropped', 'A test filter was left out.');
const whole = notice('test.drawing_whole', 'The test drawing has too many shapes, so it is kept as one graphic.');
const unreadable = notice('test.unreadable', 'The test file cannot be opened as a design.');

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
    placeSummary: 'Test drawings are placed as shapes you can edit.',
    keeps: ['Test shapes and their colours', 'Test pages, one page each'],
    changes: ['Test layers become groups'],
    leavesOut: ['Test comments'],
    place: true,
    codes: {
      'test.colour_converted': 'changes',
      'test.drawing_whole': 'changes',
      'test.filter_dropped': 'left-out',
    },
  },
  async open(file) {
    const kind = await file.text();
    if (kind === 'open-fails') return Promise.reject(unreadable);
    const placed = kind === 'open-placed';
    return {
      document: design(),
      blobs: new Map(),
      fidelity: placed ? 'placed' : 'editable',
      notices: placed ? [whole] : [recoloured, dropped, dropped, dropped],
    };
  },
  async import(file) {
    const fidelity: Fidelity = (await file.text()) === 'place-editable' ? 'editable' : 'placed';
    return {
      pages: [{ sourcePage: 1, size: { width: 40_000, height: 20_000 }, elements: [] }],
      resources: [],
      fidelity,
      notices: [],
    };
  },
};
