// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import * as studioNode from '@makersbrain/studio-sdk/node';
import { describe, expect, it } from 'vitest';
import { resolveRecord } from '../src/core/template/derived.js';
import { emptyCarry } from '../src/core/v5-carry.js';
import type { ZoneBatchPlan } from '../src/engine/materialization.js';
import { type StudioSdkWasm } from '../src/engine/printer-sdk-adapter.js';
import { fromSdkDocument, toSdkDocument } from '../src/engine/sdk-document.js';
import { activePage, storyOf, type LabelDocument } from '../src/model/model.js';
import { zoneFromMm } from './helpers/page.js';
import { studioMethods } from './helpers/studio-methods.js';
import { parseV5Document } from '../src/formats/v5-file.js';

/**
 * Story E3-22 (decision 16 of the E3 stories): the batch of the `template` golden with its records, with zones and
 * without, gives through the engine's methods (`materialize`, `planZoneBatchV6` and `materializeZoneBatchV6`, which the
 * adapter's materializer calls) the pages the v5 module's `materializeRecord` and `materializeZoneBatch` gave, and the
 * batch panel the plan its `planZoneBatch` gave.
 *
 * The v5 path is the adapter's before this story, rebuilt here: the record's derived columns computed in TypeScript,
 * then the v5 function on the template written as v5 (`toSdkDocument`), and each page read back (`fromSdkDocument`)
 * without the template's editor state, with its fitted QR codes, and without data. The two give the same pages, the
 * same texts and codes, the same raster of each page, and the same v5 file of each page.
 */
const require = createRequire(import.meta.url);
const sdkRoot = join(dirname(realpathSync(require.resolve('@makersbrain/studio-sdk/node'))), '../../../..');
/** The module, with the v5 calls the editor no longer makes (story E3-21b), which it still exports, to compare with. */
const studio = studioNode as unknown as StudioSdkWasm & {
  materializeRecord(documentJson: string, recordJson: string, optionsJson: string): string;
  materializeZoneBatch(documentJson: string, recordsJson: string, optionsJson: string): string;
  planZoneBatch(documentJson: string, requestJson: string): string;
};
const engine = studioMethods(studio);
const OPTIONS = { locale: 'en', currentDate: '2026-12-29' };

/** The corpus's v5 template, as the editor opens it, with a third record. */
function template(): LabelDocument {
  const document = parseV5Document(
    readFileSync(join(sdkRoot, 'tools/convert-v5/fixtures/v5/template.mbs.json'), 'utf8'),
  );
  document.data!.records.push({ name: 'Gamma', price: '3.75', qty: '1' });
  return document;
}

/** The template with two zones, the left and right halves of its label, its elements placed in them. */
function zoned(): LabelDocument {
  const document = template();
  const page = activePage(document);
  page.zones = [
    zoneFromMm({ id: 'left', name: 'Left', x: 0, y: 0, width: 30, height: 22 }),
    zoneFromMm({ id: 'right', name: 'Right', x: 30, y: 0, width: 30, height: 22 }),
  ];
  page.elements = page.elements.map((element, index) => ({
    ...element,
    constraints: { ...element.constraints, zone: index < 2 ? 'left' : 'right' },
  }));
  return document;
}

/** The template as the v5 module took it: written as v5, with the bytes of its resources, which it has none of. */
const v5Json = (document: LabelDocument) => JSON.stringify(toSdkDocument(document, emptyCarry()));

/** A page the v5 module gave, read back as the adapter read it before this story. */
function v5Page(value: unknown, source: LabelDocument, zones = false): LabelDocument {
  const canonical = structuredClone(value) as { extensions?: Record<string, Record<string, unknown>> };
  const state = canonical.extensions?.['makersbrain.editor:state'];
  if (state) {
    const { id: _id, template: _template, elements: _elements, ...rest } = state;
    canonical.extensions!['makersbrain.editor:state'] = rest;
  }
  const document = fromSdkDocument(canonical);
  const fitted = new Set(
    activePage(source)
      .elements.filter((element) => element.type === 'qr-code' && element.fitToBox)
      .map((element) => element.id),
  );
  for (const element of activePage(document).elements) {
    const id = zones ? element.id.replace(/:record:\d+:zone:.*$/, '') : element.id;
    if (element.type === 'qr-code' && fitted.has(id)) element.fitToBox = true;
  }
  delete document.data;
  return document;
}

/** The template's records with their derived columns computed in TypeScript, as the v5 path sent them. */
const resolved = (document: LabelDocument) =>
  document.data!.records.map((record) => resolveRecord(document.data, record, OPTIONS));

type EditorState = Record<string, unknown> & {
  elements?: Record<string, Record<string, unknown>>;
  mediaLayout?: Record<string, unknown>;
};

/**
 * The texts and codes of a page, element by element, and its v5 file without its id and dates. The editor state of
 * that file differs in what the v5 path lost and does not print: the v5 module's pages had none of the template's
 * editor state, so each element was named after its type and had no opacity, and the label no bleed; the engine's
 * keep the template's names, its opacity of 1 and its bleed of 0. So the state is compared without them, and the
 * names apart (`names`).
 */
function contents(page: LabelDocument) {
  const elements = activePage(page).elements.map((element) =>
    element.type === 'text'
      ? { id: element.id, text: storyOf(page, element)?.text }
      : element.type === 'qr-code' || element.type === 'barcode'
        ? { id: element.id, data: element.data }
        : { id: element.id },
  );
  const v5 = toSdkDocument(page, emptyCarry()) as unknown as { extensions: Record<string, EditorState> };
  const state = v5.extensions['makersbrain.editor:state'];
  for (const key of ['id', 'createdAt', 'modifiedAt']) delete state[key];
  for (const element of Object.values(state.elements ?? {})) {
    delete element.name;
    if (element.opacity === 1) delete element.opacity;
  }
  if (state.mediaLayout?.bleedMm === 0) delete state.mediaLayout.bleedMm;
  return { elements, v5 };
}

/** The names of a page's elements. */
const names = (page: LabelDocument) => activePage(page).elements.map((element) => element.name);

/** The raster of each page, through its thermal profile. */
const rasters = (pages: LabelDocument[]) => Promise.all(pages.map((page) => engine.render(page)));

async function expectSamePages(engineRun: LabelDocument[], v5Run: LabelDocument[], source: LabelDocument) {
  expect(engineRun).toHaveLength(v5Run.length);
  expect(engineRun.map(contents)).toEqual(v5Run.map(contents));
  // The v5 pages named each element after its type; the engine's keep the template's names.
  expect(v5Run.map(names)).toEqual(v5Run.map((page) => activePage(page).elements.map((element) => element.type)));
  const own = new Map(activePage(source).elements.map((element) => [element.id, element.name]));
  for (const page of engineRun)
    for (const element of activePage(page).elements)
      expect(element.name).toBe(own.get(element.id.replace(/:record:\d+:zone:.*$/, '')));
  const [engineRasters, v5Rasters] = await Promise.all([rasters(engineRun), rasters(v5Run)]);
  for (const [index, raster] of engineRasters.entries()) {
    expect([raster.width, raster.height], `page ${index}`).toEqual([v5Rasters[index].width, v5Rasters[index].height]);
    expect(Buffer.from(raster.rgba).equals(Buffer.from(v5Rasters[index].rgba)), `page ${index}`).toBe(true);
  }
}

describe('the batch of the template golden through the engine (E3-22)', () => {
  it("gives without zones the pages the v5 module's materializeRecord gave, record by record", async () => {
    const document = template();
    const engineRun = await Promise.all(
      document.data!.records.map((record) => engine.materializeRecord(document, record, OPTIONS)),
    );
    const v5Run = resolved(document).map((record) =>
      v5Page(
        JSON.parse(studio.materializeRecord(v5Json(document), JSON.stringify(record), JSON.stringify(OPTIONS))),
        document,
      ),
    );
    expect(engineRun.map((page) => storyOf(page, activePage(page).elements[2] as never)?.text)).toEqual([
      'Alpha at 1.00',
      'Beta at 2.50',
      'Gamma at 3.75',
    ]);
    await expectSamePages(engineRun, v5Run, document);
  });

  it("gives with zones the pages the v5 module's materializeZoneBatch gave, and the plan its planZoneBatch gave", async () => {
    const document = zoned();
    const zoneIds = ['left', 'right'];
    const records = document.data!.records;
    const engineRun = await engine.materializeZoneBatch(document, records, { ...OPTIONS, zoneIds });
    const v5Pages = JSON.parse(
      studio.materializeZoneBatch(
        v5Json(document),
        JSON.stringify(resolved(document)),
        JSON.stringify({ ...OPTIONS, zoneIds }),
      ),
    ) as unknown[];
    const v5Run = v5Pages.map((page) => v5Page(page, document, true));
    // Three records in two zones: two pages, the second with its right half empty.
    expect(engineRun).toHaveLength(2);
    const texts = (page: LabelDocument) =>
      contents(page).elements.map((element) => ('text' in element ? element.text : element.data));
    expect(engineRun.map(texts)).toEqual([
      ['Alpha', '1.00 EUR', 'Alpha at 1.00', 'Alpha', 'Beta', '2.50 EUR', 'Beta at 2.50', 'Beta'],
      ['Gamma', '3.75 EUR', 'Gamma at 3.75', 'Gamma'],
    ]);
    await expectSamePages(engineRun, v5Run, document);

    for (const recordCount of [1, 2, 3, 8]) {
      const plan = await engine.planZoneBatch(document, { recordCount, zoneIds });
      const v5Plan = JSON.parse(
        studio.planZoneBatch(v5Json(document), JSON.stringify({ recordCount, zoneIds })),
      ) as ZoneBatchPlan;
      expect(plan, `${recordCount} records`).toEqual(v5Plan);
    }
  });
});
