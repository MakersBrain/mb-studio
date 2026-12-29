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
import { createPrinterSdk, type PrinterSdkWasm, type StudioSdkWasm } from '../../src/engine/printer-sdk-adapter.js';
import { readFlatFile } from '../../src/formats/flat-file.js';
import type { LabelDocument } from '../../src/model/model.js';
import { prepareDocumentForOutput } from '../../src/output/output-preparation.js';
import { studioMethods } from '../helpers/studio-methods.js';

/**
 * `npm run check:v6-corpus` (story E3-21, task 6): every converted golden that mb-studio-sdk has committed at
 * `.github/studio-sdk-ref`, opened with the flat reader and sent as the outputs send it, prints the raster of its
 * thermal record through `renderPage` and the plan of each E2-02 plan record through `planPrint`, and so do the goldens
 * and each v5 file through the editor's own print (the adapter's `planPrint`, over the `Engine` since story E3-21b);
 * and the check fails when one pixel of a raster or
 * one byte of a plan differs, either way. It reads the corpus from the sibling checkouts, as the check does.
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

  /** The modules with one byte changed in the first write of plan `which`, counting the module's plans from 0. */
  function oneByte(which: number): { modules: CorpusModules; changed: () => boolean } {
    let calls = 0;
    let changed = false;
    return {
      changed: () => changed,
      modules: {
        ...modules,
        printers: {
          ...modules.printers,
          plan(model, pages, options) {
            const plan = modules.printers.plan(model, pages, options);
            if (calls++ !== which) return plan;
            const action = plan.actions.find((item) => 'bytes' in item && item.bytes instanceof Uint8Array) as
              { bytes: Uint8Array } | undefined;
            if (!action) return plan;
            changed = true;
            action.bytes = Uint8Array.from(action.bytes, (value, index) => (index === 0 ? value ^ 1 : value));
            return plan;
          },
        },
      },
    };
  }

  it('fails when one byte of a plan differs', async () => {
    // The first plan is the engine's of the first record.
    const changed = oneByte(0);
    const result = await checkCorpus(only('elements'), changed.modules);
    expect(changed.changed()).toBe(true);
    expect(result.problems).toHaveLength(1);
    expect(result.problems[0]).toMatch(
      /^[^:]+: planPrint gives \{"length":\d+,"sha256":"[0-9a-f]{64}"\}, not the recorded/,
    );
  }, 60_000);

  it("fails when one byte of a plan through the editor's print differs", async () => {
    // The second plan is the editor's print of the first record's goldens, and the third of its v5 files (story
    // E3-21b): each print is checked on its own.
    for (const [which, files] of [
      [1, 'goldens'],
      [2, 'v5 files'],
    ] as const) {
      const changed = oneByte(which);
      const result = await checkCorpus(only('elements'), changed.modules);
      expect(changed.changed()).toBe(true);
      expect(result.problems).toHaveLength(1);
      expect(result.problems[0]).toMatch(
        new RegExp(
          `: through the editor's print of its ${files}, planPrint gives \\{"length":\\d+,"sha256":"[0-9a-f]{64}"\\}, not the recorded`,
        ),
      );
    }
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

describe('the continuous goldens through v6 (decision 17 of the E3 stories)', () => {
  it('are prepared for output at the lengths v6 measures', async () => {
    const sdk = createPrinterSdk(modules.studio, modules.printers);
    const validate = studioMethods(modules.studio).engine.validate;
    /**
     * The golden `name` opened with the flat reader, its resources' bytes kept, with the lists the model always holds,
     * and prepared through the adapter.
     */
    const length = async (name: string) => {
      const opened = await readFlatFile(new TextEncoder().encode(committed.goldens.get(name)!), { validate });
      const document = { stories: [], resources: [], fonts: [], ...opened } as LabelDocument;
      return (await prepareDocumentForOutput(document, { measurer: sdk })).resolvedLengthMm;
    };
    // The fit-content roll ends in a line along the diagonal of a 1.252 mm box, which v6 measures a dot taller than v5
    // drew it: 23.271 mm, not the 23.146 mm of the editor before E3-21. The fixed roll keeps its 40 mm.
    expect(await length('media-continuous-fit')).toBe(23.271);
    expect(await length('media-continuous-fixed')).toBe(40);
  }, 60_000);
});
