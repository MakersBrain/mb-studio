// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from 'vitest';
import fixture from './fixtures/sdk-v5-text.mbs.json';
import {
  assertStudioDocument,
  defaultProfile,
  activePage,
  emptyLayout,
  fromSdkDocument,
  parseDocument,
  removeElements,
  serializeDocument,
  type Font,
  type LabelData,
  type LabelDocument,
  type ResourceOrigin,
} from '../src/index.js';
import { printRaster } from '../src/core/raster.js';
import { emptyCarry } from '../src/core/v5-carry.js';
import { emptyLayoutCarry } from '../src/core/template/layout.js';
import { adoptResource } from '../src/core/resource-data.js';
import { FontTable } from '../src/core/text/faces.js';

/** Embeds a font `id` in `document`, with a file of its own. */
function addFont(document: LabelDocument, id: string): Font {
  const font: Font = { id, family: id, weight: 400, style: 'normal', source: { resource: `sha-${id}` } };
  // The document holds no bytes (story E3-20): they go into the page's index.
  document.resources.push(
    adoptResource({
      sha256: `sha-${id}`,
      name: id,
      mediaType: 'font/ttf',
      byteLength: 1,
      dataBase64: btoa(id),
    }),
  );
  document.fonts.push(font);
  return font;
}

/** An SVG of `id` on the page and in the resources, with `origin`. */
function addArt(document: LabelDocument, id: string, origin?: ResourceOrigin) {
  document.resources.push(
    adoptResource({
      sha256: id,
      name: id,
      mediaType: 'image/svg+xml',
      byteLength: 1,
      dataBase64: btoa(id),
      ...(origin && { origin }),
    }),
  );
  activePage(document).elements.push({
    type: 'svg',
    id,
    name: id,
    resource: id,
    transform: activePage(document).elements[0].transform,
    visible: true,
    locked: false,
  });
}

/**
 * C3 of the Sheets contract (story E3-15): the reusable copy has the pages and the stories they show, the resources
 * keyed by hash, the data without records, the default profile's raster set to the dither the label prints with
 * (`printRaster`), and a new id.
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
  // Another program's dither is the profile's raster, and the carry keeps the file's own value (story E3-14).
  defaultProfile(document).raster = { dither: 'threshold', threshold: 119 };
  const carry = emptyCarry();
  carry.document.exact = {
    dither: {
      value: { dither: 'threshold', threshold: 119 },
      exact: { algorithm: 'threshold', threshold: 119, extra: 'private-source' },
    },
  };
  // The template the file held, with what today's editor does not read, and an extension of the editor's it keeps.
  carry.document.template = {
    value: structuredClone(data),
    exact: {
      fields: ['name', 'copies'],
      fieldLabels: { name: 'Customer name', removed: 'private-label' },
      quantityField: 'copies',
      derived: [{ name: 'greeting', expression: 'Hello {{name}}', sample: 'private-preview' }],
      currentRecord: 1,
      records,
      cache: 'private-rows',
    },
  };
  carry.document.extensions = {
    order: ['vendor:source', 'makersbrain.other:cache'],
    held: { 'makersbrain.other:cache': 'private-extension' },
  };
  addFont(document, 'unused-font');
  addArt(document, 'kept', { key: 'browser::private-origin', source: 'browser' });
  addArt(document, 'removed');
  const source = removeElements(['removed']).apply(document);
  const before = await serializeDocument(source, carry);
  const layout = emptyLayout(source);
  const encoded = await serializeDocument(layout, emptyLayoutCarry(layout, carry));
  for (const value of [
    'private-',
    'vendor:source',
    'makersbrain.other:cache',
    'removed',
    btoa('removed'),
    'unused-font',
    btoa('unused-font'),
  ]) {
    expect(before).toContain(value);
    expect(JSON.stringify(layout)).not.toContain(value);
    expect(encoded).not.toContain(value);
  }
  expect(await serializeDocument(source, carry)).toBe(before);
  // 1. The pages, with every element, and the stories they show.
  expect(layout.pages.map((page) => page.elements.map((element) => element.id))).toEqual(
    source.pages.map((page) => page.elements.map((element) => element.id)),
  );
  expect(layout.stories.map((story) => story.id)).toEqual([source.stories[0].id]);
  // 2. The resources keyed by hash, without their origins.
  expect(layout.resources).toEqual([{ sha256: 'kept', name: 'kept', mediaType: 'image/svg+xml', byteLength: 1 }]);
  // 3. The data without records.
  expect(layout.data).toEqual({ ...data, records: [], previewRecord: 0 });
  // 4. The raster the label prints with, in the default profile; no extension.
  expect(defaultProfile(layout).raster).toEqual(printRaster(source));
  expect(defaultProfile(layout).raster).toEqual({ dither: 'threshold', threshold: 119 });
  expect(layout.extensions).toBeUndefined();
  // And a new id.
  expect(layout.id).not.toBe(source.id);
  assertStudioDocument(layout);
  expect(JSON.parse(encoded).extensions['makersbrain.render:dither']).toEqual({
    algorithm: 'threshold',
    threshold: 119,
  });
  const reopened = parseDocument(encoded);
  expect(reopened.resources.map((item) => item.sha256)).toEqual(['kept']);
  expect(reopened.stories[0]).toMatchObject({ text: 'Hello {{name}}' });
  // v5 writes a field without a label with its key as the label, which reads back as the field's label.
  expect(reopened.data).toEqual({ ...layout.data, fields: [data.fields[0], { key: 'copies', label: 'copies' }] });
});

it("sets the copy's raster to the dither of an image, which v5 prints the whole label with", () => {
  const document = parseDocument(JSON.stringify(fixture));
  defaultProfile(document).raster = { dither: 'threshold', threshold: 119 };
  addArt(document, 'art');
  activePage(document).elements.push({
    type: 'image',
    id: 'photo',
    name: 'Photo',
    resource: 'art',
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

it('keeps canonical, implicit and outlined font references and regenerates vector fallbacks once', async () => {
  const doc = fromSdkDocument(fixture);
  const text = activePage(doc).elements[0];
  if (text.type !== 'text') throw new Error('Expected text fixture');
  doc.resources = [];
  doc.fonts = [];
  for (const id of ['explicit', 'implicit', 'outline', 'unused']) addFont(doc, id);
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
  const input = JSON.parse(await serializeDocument(doc, emptyCarry()));
  const state = input.extensions['makersbrain.editor:state'];
  state.fonts[0].rowCache = 'private-font-cache';
  state.elements.vector.fallback.rowCache = 'private-path-cache';
  state.elements.vector.fallback.commands[0].sample = 'private-command-cache';
  const source = parseDocument(JSON.stringify(input));
  expect(await serializeDocument(source, emptyCarry())).toContain('private-path-cache');
  const layout = emptyLayout(source);
  expect(await serializeDocument(layout, emptyCarry())).not.toContain('private-');
  // Reopened, the hidden text names the font its v5 field names, as before E3-12: no font of the built-in face is left.
  expect(layout.fonts.map((item) => item.id)).toEqual(['explicit', 'implicit', 'outline']);
  expect(layout.resources.map((item) => item.sha256)).toEqual(['sha-explicit', 'sha-implicit', 'sha-outline']);
  const encoded = JSON.parse(await serializeDocument(layout, emptyCarry()));
  expect(encoded.elements[0].fontResource).toBe('explicit');
  expect(encoded.elements[1].fontResource).toBe('implicit');
  expect(encoded.resources.map((r: { id: string }) => r.id)).toEqual([
    'explicit',
    'implicit',
    'outline',
    'thermal-svg-vector',
  ]);
});
