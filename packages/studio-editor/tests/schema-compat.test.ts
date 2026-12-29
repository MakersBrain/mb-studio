// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import fixtureJson from './fixtures/sdk-v5-text.mbs.json';
import { sdkText } from './helpers/package/sdk.js';
import {
  defaultProfile,
  activePage,
  defaultDocument,
  fromSdkDocument,
  pageSizeMm,
  parseDocument,
  serializeDocument,
  pageZones,
  toSdkDocument,
  type ResourceFile,
  type SdkDocument,
} from '../src/index.js';
import { emptyCarry } from '../src/core/v5-carry.js';
import type { StudioDocument } from '../src/model/generated.js';

/**
 * The v5 file the fixture was converted from, as the v5 corpus at the pinned Studio SDK commit holds it, byte for byte
 * the fixture before story E3-23: the v5 reader and writer, which E3-25 deletes, are tested on it until then.
 */
const v5Fixture = JSON.parse(sdkText('tools/convert-v5/fixtures/v5/sdk-v5-text.mbs.json')) as SdkDocument;
describe('mb-printer-sdk document compatibility', () => {
  // The fixture is the converted golden of mb-printer-sdk's v5 file since story E3-23 (`known-files.test.ts`).
  it('reads canonical micrometres and writes them without geometry drift', async () => {
    const fixture = fixtureJson as unknown as StudioDocument;
    const editor = parseDocument(JSON.stringify(fixture));
    expect(pageSizeMm(editor)).toEqual({ width: 63.5, height: 33.9 });
    expect(activePage(editor).size).toEqual({ width: 63_500, height: 33_900 });
    // The model holds v6's micrometres and millidegrees as they are (story E3-10).
    expect(activePage(editor).elements[0].transform).toMatchObject({
      x: 1_250,
      y: 2_500,
      width: 30_000,
      height: 8_000,
      rotation: 15_000,
    });
    const encoded = JSON.parse(await serializeDocument(editor)) as StudioDocument;
    expect(encoded.pages[0].size).toEqual(fixture.pages[0].size);
    expect(encoded.pages[0].elements[0].transform).toEqual(fixture.pages[0].elements[0].transform);
    expect(encoded.outputs).toEqual(fixture.outputs);
    expect(encoded.extensions?.['fixture:source']).toBe('mb-printer-sdk');
  });
});
describe('image rendering metadata', () => {
  it('round-trips non-destructive image inversion and emits the SDK render extension', () => {
    const document = defaultDocument('2026-01-01T00:00:00Z');
    const photo: ResourceFile = {
      sha256: 'hash',
      name: 'photo.png',
      mediaType: 'image/png',
      byteLength: 1,
      dataBase64: 'AA==',
    };
    document.resources = [photo];
    activePage(document).elements = [
      {
        id: 'picture',
        name: 'Picture',
        type: 'image',
        resource: 'hash',
        fit: 'contain',
        rasterHint: { dither: 'atkinson', threshold: 128, invert: true },
        transform: { x: 0, y: 0, width: 20_000, height: 20_000, rotation: 0 },
        visible: true,
        locked: false,
      },
    ];
    const encoded = toSdkDocument(document, emptyCarry());
    expect(encoded.extensions['makersbrain.render:images']).toEqual({ picture: { invert: true } });
    const decoded = fromSdkDocument(encoded);
    expect(activePage(decoded).elements[0]).toMatchObject({
      id: 'picture',
      type: 'image',
      rasterHint: { invert: true },
    });
    expect(decoded.extensions).toBeUndefined();
  });
});

it('preserves external canonical fonts, fields, and render policy without editor metadata', () => {
  const fixture = structuredClone(v5Fixture);
  fixture.resources = [
    { id: 'font', mediaType: 'font/ttf', sha256: 'hash', dataBase64: 'AA==' },
    { id: 'photo', mediaType: 'image/png', sha256: 'photo-hash', dataBase64: 'AA==' },
  ];
  fixture.elements[0].fontResource = 'font';
  fixture.elements.push({
    type: 'image',
    id: 'picture',
    transform: { x: 32000, y: 2500, width: 10000, height: 10000, rotationMillidegrees: 0 },
    zOrder: 1,
    visible: true,
    locked: false,
    groupId: null,
    constraints: { preserveAspect: true, zone: 'right' },
    resource: 'photo',
    crop: null,
  });
  fixture.media.zones = [
    { id: 'left', bounds: { x: 0, y: 0, width: 30000, height: 33900 }, cloneOf: null },
    { id: 'right', bounds: { x: 33500, y: 0, width: 30000, height: 33900 }, cloneOf: 'left' },
  ];
  fixture.fields = [{ key: 'name', label: 'Customer name' }];
  fixture.extensions = {
    'makersbrain.render:dither': { algorithm: 'bayer', threshold: 117, futureMode: 'preserve-me-too' },
    'makersbrain.render:images': { picture: { invert: true, futureMode: 'preserve-me' } },
    'fixture:source': { producer: 'sdk', revision: 4 },
  };
  const carry = emptyCarry();
  // The model holds no bytes (story E3-20): the reader gives them beside it.
  const texts = new Map<string, string>();
  const decoded = fromSdkDocument(fixture, carry, texts);
  // A font resource no font of the editor state is: E3-12 gives it a font under the resource's id, which text names.
  expect(activePage(decoded).elements[0]).toMatchObject({ type: 'text', story: decoded.stories[0].id });
  expect(decoded.stories[0].defaults.font).toBe('font');
  expect(decoded.fonts).toContainEqual(expect.objectContaining({ id: 'font', source: { resource: 'hash' } }));
  expect(activePage(decoded).elements[1]).toMatchObject({
    type: 'image',
    resource: 'photo-hash',
    rasterHint: { dither: 'bayer', threshold: 117, invert: true },
    constraints: { preserveAspect: true, zone: 'right' },
  });
  // The page holds v6 zones, their bounds in micrometres (story E3-14).
  expect(pageZones(decoded)).toEqual([
    { id: 'left', name: 'left', bounds: { x: 0, y: 0, width: 30_000, height: 33_900 } },
    { id: 'right', name: 'right', bounds: { x: 33_500, y: 0, width: 30_000, height: 33_900 }, cloneOf: 'left' },
  ]);
  expect(decoded.data).toMatchObject({ fields: [{ key: 'name', label: 'Customer name' }], records: [] });
  // The file's dither is the profile's raster, its own value in the carry for the next save (story E3-14). The
  // document's extensions are other programs' (story E3-15): the carry keeps the editor's own, written back below.
  expect(decoded.extensions).toEqual({ 'fixture:source': fixture.extensions['fixture:source'] });
  expect(Object.keys(carry.document.extensions?.held ?? {})).toEqual(['makersbrain.render:images']);
  expect(defaultProfile(decoded).raster).toEqual({ dither: 'bayer', threshold: 117 });
  const encoded = toSdkDocument(decoded, carry, (resource) => texts.get(resource.sha256)!);
  expect(encoded.elements[0].fontResource).toBe('font');
  expect(encoded.fields).toEqual(fixture.fields);
  expect(encoded.media.zones).toEqual(fixture.media.zones);
  expect(encoded.elements[1].constraints).toEqual(fixture.elements[1].constraints);
  expect(encoded.extensions['makersbrain.render:dither']).toEqual({
    algorithm: 'bayer',
    threshold: 117,
    futureMode: 'preserve-me-too',
  });
  expect(encoded.extensions['makersbrain.render:images']).toEqual({
    picture: { invert: true, futureMode: 'preserve-me' },
  });
  expect(encoded.extensions['fixture:source']).toEqual({ producer: 'sdk', revision: 4 });
  // The dither, the profile's raster since story E3-14, is written back where the file held it.
  expect(Object.keys(encoded.extensions)).toEqual([
    'makersbrain.render:dither',
    'makersbrain.render:images',
    'fixture:source',
    'makersbrain.editor:state',
  ]);
  const moved = structuredClone(fixture);
  moved.extensions = {
    'fixture:source': fixture.extensions['fixture:source'],
    'makersbrain.render:dither': fixture.extensions['makersbrain.render:dither'],
    'vendor:other': true,
  };
  const movedCarry = emptyCarry();
  const movedTexts = new Map<string, string>();
  const reread = fromSdkDocument(moved, movedCarry, movedTexts);
  const rewritten = toSdkDocument(reread, movedCarry, (resource) => movedTexts.get(resource.sha256)!);
  expect(Object.keys(rewritten.extensions)).toEqual([
    'fixture:source',
    'makersbrain.render:dither',
    'vendor:other',
    'makersbrain.editor:state',
  ]);
  const picture = activePage(decoded).elements[1];
  if (picture.type !== 'image') throw new Error('expected image');
  picture.rasterHint = { ...picture.rasterHint, invert: false };
  // The file's render extension is the carry's since story E3-15, as the editor's own keys are no longer the model's.
  expect(
    toSdkDocument(decoded, carry, (resource) => texts.get(resource.sha256)!).extensions['makersbrain.render:images'],
  ).toEqual({
    picture: { futureMode: 'preserve-me' },
  });
});

it('ignores malformed editor-private metadata without losing canonical extensions', () => {
  const fixture = structuredClone(v5Fixture);
  fixture.extensions = { 'makersbrain.editor:state': null, 'fixture:source': 'external' };
  expect(() => fromSdkDocument(fixture)).not.toThrow();
  const encoded = toSdkDocument(fromSdkDocument(fixture), emptyCarry());
  expect(encoded.extensions['fixture:source']).toBe('external');
});

it('carries a QR quiet zone only when it is set', () => {
  const editor = defaultDocument();
  const base = {
    name: 'QR',
    transform: { x: 1_000, y: 1_000, width: 10_000, height: 10_000, rotation: 0 },
    visible: true,
    locked: false,
  };
  activePage(editor).elements = [
    { ...base, id: 'q1', type: 'qr-code', data: 'x', errorCorrection: 'M' } as never,
    { ...base, id: 'q2', type: 'qr-code', data: 'y', errorCorrection: 'L', quietZone: 1 } as never,
  ];
  const sdk = toSdkDocument(editor, emptyCarry()) as unknown as { elements: Record<string, unknown>[] };
  expect(sdk.elements[0]).not.toHaveProperty('quietZone');
  expect(sdk.elements[1]).toMatchObject({ type: 'qr-code', quietZone: 1 });
  const back = fromSdkDocument(sdk as unknown as SdkDocument);
  expect(activePage(back).elements[0]).not.toHaveProperty('quietZone');
  expect(activePage(back).elements[1]).toMatchObject({ type: 'qr-code', quietZone: 1 });
});

it('restores child visibility and locks independently of their parent group', () => {
  const document = defaultDocument();
  const base = { transform: { x: 0, y: 0, width: 10_000, height: 10_000, rotation: 0 } };
  activePage(document).elements = [
    { ...base, id: 'group', name: 'Group', type: 'group', children: ['child'], visible: false, locked: true },
    {
      ...base,
      id: 'child',
      name: 'Child',
      type: 'rectangle',
      visible: true,
      locked: false,
      stroke: { paint: { type: 'solid', color: '#000000' }, width: 200 },
    },
  ];
  const encoded = toSdkDocument(document, emptyCarry());
  expect(encoded.elements[1]).toMatchObject({ visible: false, locked: true });
  const restored = fromSdkDocument(encoded);
  expect(activePage(restored).elements[0]).toMatchObject({ visible: false, locked: true });
  expect(activePage(restored).elements[1]).toMatchObject({ visible: true, locked: false });
  activePage(restored).elements[0].visible = true;
  activePage(restored).elements[0].locked = false;
  expect(toSdkDocument(restored, emptyCarry()).elements[1]).toMatchObject({ visible: true, locked: false });
});
