// SPDX-License-Identifier: AGPL-3.0-or-later
import * as printerNode from '@makersbrain/printer-sdk/node';
import * as studioNode from '@makersbrain/studio-sdk/node';
import { describe, expect, it } from 'vitest';
import {
  checkCorpus,
  packedRaster,
  readCommittedCorpus,
  type CorpusModules,
  type V6Corpus,
} from '../../../../tools/v6-corpus/check.js';
import type { PrinterSdkWasm, StudioSdkWasm } from '../../src/engine/printer-sdk-adapter.js';

/**
 * `npm run check:v6-corpus` (story E3-21, task 6): every converted golden that mb-studio-sdk has committed at
 * `.github/studio-sdk-ref`, opened with the flat reader and sent as the outputs send it, prints the raster of its
 * thermal record through `renderPage` and the plan of each E2-02 plan record through `planPrint`; and the check fails
 * when one pixel of a raster or one byte of a plan differs. It reads the corpus from the sibling checkouts, as the
 * check does.
 */
const committed = readCommittedCorpus();
const modules: CorpusModules = {
  studio: studioNode as unknown as StudioSdkWasm,
  printers: printerNode as unknown as PrinterSdkWasm,
};
/** The corpus with only the golden `name`, and so only the plan records of that golden alone. */
const only = (name: string): V6Corpus => ({
  ...committed,
  goldens: new Map([[name, committed.goldens.get(name)!]]),
});

describe('check:v6-corpus', () => {
  it('prints the 18 goldens and the 284 plan records of the corpus byte for byte', async () => {
    const result = await checkCorpus(committed, modules);
    expect(result.problems).toEqual([]);
    expect([committed.goldens.size, result.rasters, result.plans]).toEqual([18, 18, 284]);
  }, 60_000);

  it('fails when one pixel of a raster differs', async () => {
    const flipped: CorpusModules = {
      ...modules,
      studio: {
        ...modules.studio,
        renderPage(document, page, options) {
          const image = modules.studio.renderPage(document, page, options);
          const pixels = new Uint8Array(image.pixels);
          // The first pixel, black for white or white for black.
          pixels.fill(pixels[0] === 0 ? 255 : 0, 0, 3);
          return { ...image, pixels };
        },
      },
    };
    const result = await checkCorpus(only('elements'), flipped);
    expect(result.problems).toHaveLength(1);
    expect(result.problems[0]).toMatch(/^elements: renderPage gives .*, not the raster of its thermal record/);
  }, 60_000);

  it('fails when one byte of a plan differs', async () => {
    let changed = false;
    const oneByte: CorpusModules = {
      ...modules,
      printers: {
        ...modules.printers,
        plan(model, pages, options) {
          const plan = modules.printers.plan(model, pages, options);
          if (changed) return plan;
          // One byte of the first write of the first plan.
          const action = plan.actions.find((item) => 'bytes' in item && item.bytes instanceof Uint8Array) as
            { bytes: Uint8Array } | undefined;
          if (!action) return plan;
          changed = true;
          action.bytes = Uint8Array.from(action.bytes, (value, index) => (index === 0 ? value ^ 1 : value));
          return plan;
        },
      },
    };
    const result = await checkCorpus(only('elements'), oneByte);
    expect(changed).toBe(true);
    expect(result.problems).toHaveLength(1);
    expect(result.problems[0]).toMatch(/: planPrint gives \{"length":\d+,"sha256":"[0-9a-f]{64}"\}, not the recorded/);
  }, 60_000);

  it('packs a raster as the thermal records do, and names a pixel that is neither black nor white', () => {
    const black = [0, 0, 0, 255];
    const white = [255, 255, 255, 255];
    // Nine dots across, two rows: the second byte of each row holds the ninth dot.
    const pixels = new Uint8Array([...black, ...Array(7).fill(white).flat(), ...black, ...Array(9).fill(white).flat()]);
    const raster = packedRaster(9, 2, pixels);
    expect(raster).toMatchObject({ width: 9, height: 2, black: 2 });
    const grey = new Uint8Array(pixels);
    grey.set([128, 128, 128, 255], 4 * 4);
    expect(packedRaster(9, 2, grey)).toEqual({ pixel: 4 });
  });
});
