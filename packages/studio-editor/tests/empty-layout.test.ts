// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from 'vitest';
import fixture from './fixtures/sdk-v5-text.mbs.json';
import {
  assertStudioDocument,
  defaultProfile,
  activePage,
  emptyLayout,
  parseDocument,
  removeElements,
  serializeDocument,
  type Font,
  type LabelData,
  type LabelDocument,
  type ResourceOrigin,
} from '../src/index.js';
import { printRaster } from '../src/core/raster.js';
import type { StudioDocument } from '../src/model/generated.js';
import { adoptResource } from '../src/core/resource-data.js';
import { FontTable } from '../src/core/text/faces.js';

/**
 * A resource of the bytes of `id`, under their SHA-256 and length, which a v6 file checks (story E3-23); its bytes go
 * into the page's index, as the document holds none (story E3-20).
 */
async function fileOf(id: string, mediaType: string, origin?: ResourceOrigin) {
  const bytes = new TextEncoder().encode(id);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  const sha256 = [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return adoptResource({
    sha256,
    name: id,
    mediaType,
    byteLength: bytes.length,
    dataBase64: btoa(id),
    ...(origin && { origin }),
  });
}

/** Embeds a font `id` in `document`, with a file of its own. */
async function addFont(document: LabelDocument, id: string): Promise<Font> {
  const file = await fileOf(id, 'font/ttf');
  const font: Font = { id, family: id, weight: 400, style: 'normal', source: { resource: file.sha256 } };
  document.resources.push(file);
  document.fonts.push(font);
  return font;
}

/** An SVG of `id` on the page and in the resources, with `origin`; returns its resource. */
async function addArt(document: LabelDocument, id: string, origin?: ResourceOrigin) {
  const file = await fileOf(id, 'image/svg+xml', origin);
  document.resources.push(file);
  activePage(document).elements.push({
    type: 'svg',
    id,
    name: id,
    resource: file.sha256,
    transform: activePage(document).elements[0].transform,
    visible: true,
    locked: false,
  });
  return file;
}

/**
 * C3 of the Sheets contract (story E3-15): the reusable copy has the pages and the stories they show, the resources
 * keyed by hash, the data without records, the default profile's raster set to the dither the label prints with
 * (`printRaster`), and a new id. Since story E3-23 the copy is written as a v6 flat file, from the v6 fixture.
 */
it('makes the reusable copy C3 describes, and drops deleted art, unused fonts, private extras and row values', async () => {
  const document = parseDocument(JSON.stringify(fixture));
  const records = [{ name: 'private-row' }, { name: 'private-row-2' }];
  const data: LabelData = {
    fields: [{ key: 'name', label: 'Customer name' }, { key: 'copies' }],
    quantityField: 'copies',
    derived: [{ name: 'greeting', expression: 'Hello {{name}}' }],
    previewRecord: 1,
    records,
  };
  document.data = data;
  document.extensions = { 'vendor:source': { rows: records } };
  // A story no frame shows.
  document.stories.push({ ...document.stories[0], id: 'unshown', text: 'Not on the label' });
  defaultProfile(document).raster = { dither: 'threshold', threshold: 119 };
  await addFont(document, 'unused-font');
  const kept = await addArt(document, 'kept', { key: 'browser::private-origin', source: 'browser' });
  await addArt(document, 'removed');
  const source = removeElements(['removed']).apply(document);
  const before = await serializeDocument(source);
  const layout = emptyLayout(source);
  const encoded = await serializeDocument(layout);
  for (const value of ['private-', 'vendor:source', 'removed', btoa('removed'), 'unused-font', btoa('unused-font')]) {
    expect(before).toContain(value);
    expect(JSON.stringify(layout)).not.toContain(value);
    expect(encoded).not.toContain(value);
  }
  expect(await serializeDocument(source)).toBe(before);
  // 1. The pages, with every element, and the stories they show.
  expect(layout.pages.map((page) => page.elements.map((element) => element.id))).toEqual(
    source.pages.map((page) => page.elements.map((element) => element.id)),
  );
  expect(layout.stories.map((story) => story.id)).toEqual([source.stories[0].id]);
  // 2. The resources keyed by hash, without their origins.
  expect(layout.resources).toEqual([{ sha256: kept.sha256, name: 'kept', mediaType: 'image/svg+xml', byteLength: 4 }]);
  // 3. The data without records.
  expect(layout.data).toEqual({ ...data, records: [], previewRecord: 0 });
  // 4. The raster the label prints with, in the default profile; no extension.
  expect(defaultProfile(layout).raster).toEqual(printRaster(source));
  expect(defaultProfile(layout).raster).toEqual({ dither: 'threshold', threshold: 119 });
  expect(layout.extensions).toBeUndefined();
  // And a new id.
  expect(layout.id).not.toBe(source.id);
  assertStudioDocument(layout);
  const reopened = parseDocument(encoded);
  expect(reopened.resources.map((item) => item.sha256)).toEqual([kept.sha256]);
  expect(reopened.stories[0]).toMatchObject({ text: 'Hello {{name}}' });
  expect(defaultProfile(reopened).raster).toEqual({ dither: 'threshold', threshold: 119 });
  // v6 keeps a field without a label as it is.
  expect(reopened.data).toEqual(layout.data);
});

it("sets the copy's raster to the dither of an image, which v5 prints the whole label with", async () => {
  const document = parseDocument(JSON.stringify(fixture));
  defaultProfile(document).raster = { dither: 'threshold', threshold: 119 };
  const art = await addArt(document, 'art');
  activePage(document).elements.push({
    type: 'image',
    id: 'photo',
    name: 'Photo',
    resource: art.sha256,
    fit: 'contain',
    rasterHint: { dither: 'floyd-steinberg', threshold: 140 },
    transform: activePage(document).elements[0].transform,
    visible: true,
    locked: false,
  });
  const layout = emptyLayout(document);
  expect(defaultProfile(document).raster).toEqual({ dither: 'threshold', threshold: 119 });
  expect(defaultProfile(layout).raster).toEqual({ dither: 'floyd-steinberg', threshold: 140 });
  expect(defaultProfile(layout).raster).toEqual(printRaster(document));
  expect(layout.extensions).toBeUndefined();
});

it('keeps canonical, implicit and outlined font references, and leaves out an unused font', async () => {
  const doc = parseDocument(JSON.stringify(fixture));
  const text = activePage(doc).elements[0];
  if (text.type !== 'text') throw new Error('Expected text fixture');
  doc.resources = [];
  doc.fonts = [];
  for (const id of ['explicit', 'implicit', 'outline', 'unused']) await addFont(doc, id);
  // Text in the family `implicit` without its file, which prints in the embedded face of that family (story E3-12).
  const implicit = new FontTable(doc.fonts).builtin('implicit', 400);
  doc.fonts.push(implicit);
  const story = doc.stories[0];
  doc.stories = [
    { ...story, defaults: { ...story.defaults, font: 'explicit' } },
    { ...story, id: 'hidden', defaults: { ...story.defaults, font: implicit.id } },
  ];
  activePage(doc).elements.push(
    { ...text, id: 'hidden', story: 'hidden', visible: false },
    {
      type: 'path',
      id: 'vector',
      name: 'Vector',
      outlinedText: { text: 'Hello', font: 'outline' },
      transform: text.transform,
      visible: true,
      locked: false,
      stroke: { paint: { type: 'solid', color: '#000000' }, width: 100 },
      commands: [
        { kind: 'M', values: [0, 0] },
        { kind: 'L', values: [1, 1] },
      ],
    },
  );
  const source = parseDocument(await serializeDocument(doc));
  const layout = emptyLayout(source);
  expect(layout.fonts.map((item) => item.id)).toEqual(['explicit', 'implicit', 'outline', implicit.id]);
  expect(layout.resources.map((item) => item.name)).toEqual(['explicit', 'implicit', 'outline']);
  const encoded = JSON.parse(await serializeDocument(layout)) as StudioDocument;
  expect(encoded.stories!.map((item) => item.defaults.font)).toEqual(['explicit', implicit.id]);
  expect(encoded.fonts!.map((item) => item.id)).toEqual(['explicit', 'implicit', 'outline', implicit.id]);
  expect(encoded.resources!.map((item) => item.name)).toEqual(['explicit', 'implicit', 'outline']);
  expect(JSON.stringify(encoded)).not.toContain('unused');
});
