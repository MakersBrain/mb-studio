// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { activePage, type ShapeElement } from '../src/model/model.js';
import { storedDefault } from './helpers/stored.js';
import { storedV5Documents } from '../src/formats/v5-file.js';
import { readStoredEntry } from '../src/formats/stored-model.js';
import { toSdkDocument } from '../src/engine/sdk-document.js';

/**
 * A document as a build before story E3-07 stored it in IndexedDB: the in-memory model of version 4, whose code
 * elements had the names story E3-08 replaced (`qr`, `value`, `upca`, `showText`).
 */
function storedEntry() {
  const common = {
    zIndex: 0,
    visible: true,
    locked: false,
    transform: { x: 1, y: 1, width: 30, height: 12, rotation: 0 },
  };
  return {
    ...storedDefault('2030-01-01T00:00:00Z'),
    elements: [
      { ...common, id: 'upc', name: 'UPC', type: 'barcode', value: '036000291452', symbology: 'upca', showText: false },
      { ...common, id: 'bars', name: 'Bars', type: 'barcode', value: '{{sku}}', symbology: 'code128', showText: true },
      {
        ...common,
        id: 'qr',
        name: 'QR',
        type: 'qr',
        value: '{{link}}',
        errorCorrection: 'H',
        quietZone: 2,
        fitToBox: true,
        color: '#303030',
      },
      { ...common, id: 'box', name: 'Box', type: 'rectangle', strokeWidth: 0.3, filled: false },
    ],
  };
}

describe('entries stored before E3-07 with code elements (story E3-08)', () => {
  it('read into the v6 names, the rest of each element kept and the entry unchanged', () => {
    const entry = storedEntry();
    const before = structuredClone(entry);
    const { document: model, carry } = readStoredEntry(entry);
    expect(entry).toEqual(before);
    // The carry keeps each element's keys as stored, before the renames (story E3-09's first step).
    expect(carry.elements.upc.fallbackKeys).toEqual(Object.keys(before.elements[0]));
    expect(carry.elements.qr.fallbackKeys).toContain('value');
    const [upc, bars, qr, box] = activePage(model).elements;
    // The transform in micrometres (story E3-10, the step after the renames).
    const transform = { x: 1_000, y: 1_000, width: 30_000, height: 12_000, rotation: 0 };
    expect(upc).toEqual({
      ...before.elements[0],
      transform,
      zIndex: undefined,
      value: undefined,
      showText: undefined,
      data: '036000291452',
      symbology: 'upc-a',
      humanReadable: false,
    });
    expect(Object.keys(upc)).not.toContain('value');
    expect(Object.keys(upc)).not.toContain('showText');
    expect(bars).toMatchObject({ type: 'barcode', data: '{{sku}}', symbology: 'code128', humanReadable: true });
    expect(qr).toEqual({
      ...before.elements[2],
      transform,
      zIndex: undefined,
      value: undefined,
      type: 'qr-code',
      data: '{{link}}',
    });
    expect(Object.keys(qr)).not.toContain('value');
    // The paint in v6's form (story E3-11, the step after the units): a black outline 0.3 mm wide, unfilled.
    const { strokeWidth: _width, filled: _filled, ...plain } = before.elements[3] as Record<string, unknown>;
    expect(box).toEqual({
      ...plain,
      transform,
      zIndex: undefined,
      stroke: { paint: { type: 'solid', color: '#000000' }, width: 300 },
    });
    expect(Object.keys(box)).not.toContain('zIndex');
  });

  it('convert to the v5 file the writer before E3-08 wrote, and open with the v6 names', () => {
    const { document, upgraded } = storedV5Documents.decode(storedEntry());
    const file = upgraded as { elements: Record<string, unknown>[]; extensions: Record<string, unknown> };
    expect(file.elements.slice(0, 3)).toMatchObject([
      { id: 'upc', type: 'barcode', data: '036000291452', symbology: 'upc-a', humanReadable: false },
      { id: 'bars', type: 'barcode', data: '{{sku}}', symbology: 'code128', humanReadable: true },
      { id: 'qr', type: 'qr-code', data: '{{link}}', errorCorrection: 'H', quietZone: 2, color: '#303030' },
    ]);
    const state = file.extensions['makersbrain.editor:state'] as { elements: Record<string, { fitToBox?: boolean }> };
    expect(state.elements.qr.fitToBox).toBe(true);
    expect(activePage(document).elements.slice(0, 3)).toMatchObject([
      { type: 'barcode', data: '036000291452', symbology: 'upc-a', humanReadable: false },
      { type: 'barcode', data: '{{sku}}', symbology: 'code128', humanReadable: true },
      { type: 'qr-code', data: '{{link}}', errorCorrection: 'H', quietZone: 2, fitToBox: true },
    ]);
  });
});

/**
 * An entry whose transforms and opacities a v4 model held unrounded, in millimetres, degrees and fractions: a dashed
 * rectangle, which the writer printed as a drawing with the element as its thermal fallback, and a plain one.
 */
function unroundedEntry() {
  const common = { visible: true, locked: false, strokeWidth: 0.3, filled: false };
  return {
    ...storedDefault('2030-01-01T00:00:00Z'),
    elements: [
      {
        zIndex: 0,
        id: 'dashed',
        name: 'Dashed',
        type: 'rectangle',
        ...common,
        transform: { x: 1.23456, y: -0.0005, width: 30.0004, height: 12, rotation: 12.3456 },
        strokeDash: 'dashed',
        opacity: 0.12345,
      },
      {
        zIndex: 1,
        id: 'plain',
        name: 'Plain',
        type: 'rectangle',
        ...common,
        transform: { rotation: -0.0005, x: 2, y: -3.25, width: 4, height: 5 },
        opacity: 0.5,
      },
    ],
  };
}

describe('entries stored before E3-07 in millimetres, degrees and fractions (story E3-10)', () => {
  it('read into micrometres, millidegrees and permille, with each value they round in the carry', () => {
    const entry = unroundedEntry();
    const before = structuredClone(entry);
    const { document, carry } = readStoredEntry(entry);
    expect(entry).toEqual(before);
    const [dashed, plain] = activePage(document).elements;
    // Lengths as `mm()` wrote them, half away from zero; millidegrees and permille as `Math.round` did.
    expect(dashed.transform).toEqual({ x: 1_235, y: -1, width: 30_000, height: 12_000, rotation: 12_346 });
    expect(dashed.opacity).toBe(123);
    expect(carry.elements.dashed.transform).toEqual({ value: dashed.transform, exact: before.elements[0].transform });
    expect(carry.elements.dashed.exact).toEqual({ opacity: { value: 123, exact: 0.12345 } });
    // Each value keeps its place: the transform its keys' order, the element its keys' order.
    expect(Object.keys(plain.transform)).toEqual(['rotation', 'x', 'y', 'width', 'height']);
    expect(plain.transform).toEqual({ rotation: 0, x: 2_000, y: -3_250, width: 4_000, height: 5_000 });
    // The paint keys become `stroke` where the first of them was (story E3-11).
    expect(Object.keys(dashed)).toEqual(['id', 'name', 'type', 'visible', 'locked', 'stroke', 'transform', 'opacity']);
    expect((dashed as ShapeElement).stroke).toEqual({
      paint: { type: 'solid', color: '#000000' },
      width: 300,
      dash: 'dashed',
    });
    // `Math.round` gave -0.0005 degrees no millidegree: the carry keeps the rotation it rounded.
    expect(carry.elements.plain.transform?.exact).toEqual(before.elements[1].transform);
    expect(plain.opacity).toBe(500);
    expect(carry.elements.plain.exact).toBeUndefined();
  });

  it('convert to the v5 file the writer before E3-10 wrote, the thermal fallback in the stored units', () => {
    const entry = unroundedEntry();
    const { document, carry, upgraded } = storedV5Documents.decode(entry);
    const file = upgraded as {
      elements: Record<string, unknown>[];
      resources: { id: string; dataBase64: string }[];
      extensions: Record<string, { elements: Record<string, { opacity?: number; fallback: Record<string, unknown> }> }>;
    };
    expect(file.elements.map((element) => [element.type, element.transform, element.opacityPermille])).toEqual([
      ['svg', { x: 1_235, y: -1, width: 30_000, height: 12_000, rotationMillidegrees: 12_346 }, undefined],
      ['rectangle', { x: 2_000, y: -3_250, width: 4_000, height: 5_000, rotationMillidegrees: 0 }, 500],
    ]);
    const state = file.extensions['makersbrain.editor:state'].elements;
    expect(state.dashed.opacity).toBe(0.12345);
    expect(state.plain.opacity).toBe(0.5);
    // The fallback is the element as it was stored, in its key order, with its unrounded transform and opacity.
    const fallback = state.dashed.fallback;
    expect(fallback.transform).toEqual(entry.elements[0].transform);
    expect(fallback.opacity).toBe(0.12345);
    expect(Object.keys(fallback)).toEqual(Object.keys(entry.elements[0]));
    // The drawing is sized from the stored millimetres.
    const drawing = atob(file.resources.find((resource) => resource.id === 'thermal-svg-dashed')!.dataBase64);
    expect(drawing).toContain('viewBox="0 0 30 12"');
    expect(drawing).toContain('opacity="0.123"');
    // Opened, the editor holds what the file holds, as it did before E3-10: the fallback's transform is the file's.
    expect(activePage(document).elements[0].transform).toEqual({
      x: 1_235,
      y: -1,
      width: 30_000,
      height: 12_000,
      rotation: 12_346,
    });
    expect(carry.elements.dashed.exact?.opacity).toEqual({ value: 123, exact: 0.12345 });
    expect(carry.elements.dashed.transform).toBeUndefined();
  });
});

/**
 * An entry whose shape held its paint in the v4 form, its colours as CSS text: a dashed rectangle, which the writer
 * printed as a drawing with the element as its thermal fallback, with a transform in unrounded millimetres.
 */
function paintedEntry() {
  return {
    ...storedDefault('2030-01-01T00:00:00Z'),
    elements: [
      {
        zIndex: 0,
        id: 'badge',
        name: 'Badge',
        type: 'rectangle',
        visible: true,
        locked: false,
        transform: { x: 1.23456, y: 2, width: 30, height: 12, rotation: 0 },
        strokeWidth: 0.4,
        strokeColor: 'rgb(255, 0, 0)',
        strokeDash: 'dashed',
        filled: true,
        fillColor: 'navy',
      },
    ],
  };
}

describe('entries stored before E3-07 with paints in the v4 form (story E3-11)', () => {
  it('read into v6 paints, the stored colours added to what the earlier steps put in the carry', () => {
    const entry = paintedEntry();
    const before = structuredClone(entry);
    const { document, carry } = readStoredEntry(entry);
    expect(entry).toEqual(before);
    const [badge] = activePage(document).elements as ShapeElement[];
    // The colours as resvg read them from the drawing, each paint field where the first field it stands for was.
    expect(badge.stroke).toEqual({ paint: { type: 'solid', color: '#ff0000' }, width: 400, dash: 'dashed' });
    expect(badge.fill).toEqual({ type: 'solid', color: '#000080' });
    expect(Object.keys(badge)).toEqual(['id', 'name', 'type', 'visible', 'locked', 'transform', 'stroke', 'fill']);
    // Step 6 adds to the element's entry: the key order of step 1 and the transform of step 5 stay.
    expect(carry.elements.badge.fallbackKeys).toEqual(Object.keys(before.elements[0]));
    expect(carry.elements.badge.transform).toEqual({ value: badge.transform, exact: before.elements[0].transform });
    expect(carry.elements.badge.paint).toEqual({
      strokeColor: {
        value: { paint: { type: 'solid', color: '#ff0000' }, at: { drawn: true } },
        exact: 'rgb(255, 0, 0)',
      },
      fillColor: { value: { fill: { type: 'solid', color: '#000080' }, at: { drawn: true } }, exact: 'navy' },
    });
  });

  it('read a drawn shape’s colours as resvg read them, and those of a shape the SDK drew as v5 printed them', () => {
    const rectangle = (id: string, zIndex: number) => ({
      zIndex,
      id,
      name: id,
      type: 'rectangle',
      visible: true,
      locked: false,
      transform: { x: 1, y: 1 + zIndex * 6, width: 10, height: 5, rotation: 0 },
    });
    const entry = {
      ...paintedEntry(),
      elements: [
        {
          ...rectangle('drawn', 0),
          strokeWidth: 0.3,
          strokeColor: 'rgba(0, 0, 255, 0.5)',
          strokeDash: 'dotted',
          filled: true,
          fillColor: 'rgba(255, 0, 0, 0.5)',
        },
        { ...rectangle('native', 1), strokeWidth: 0.5, filled: true, fillColor: 'rgba(255, 0, 0, 0.5)' },
      ],
    };
    const { document, carry } = readStoredEntry(entry);
    const [drawn, native] = activePage(document).elements as ShapeElement[];
    // The drawing kept each colour's alpha; v5 printed the shape it drew itself opaque, and with no outline
    // colour, no outline.
    expect(drawn.fill).toEqual({ type: 'solid', color: '#ff000080' });
    expect(drawn.stroke).toEqual({ paint: { type: 'solid', color: '#0000ff80' }, width: 300, dash: 'dotted' });
    expect(native.fill).toEqual({ type: 'solid', color: '#ff0000' });
    expect(native.stroke).toBeUndefined();
    // The width the file held stays in the carry, written while the shape stays filled and the SDK's own.
    expect(carry.elements.native.paint?.strokeWidth).toEqual({
      value: { lacks: { drawn: false } },
      exact: 0.5,
    });
  });

  it('convert to the v5 file the writer before E3-11 wrote, the colours as stored', () => {
    const entry = paintedEntry();
    const { upgraded } = storedV5Documents.decode(entry);
    const file = upgraded as {
      resources: { id: string; dataBase64: string }[];
      extensions: Record<string, { elements: Record<string, { fallback: Record<string, unknown> }> }>;
    };
    const fallback = file.extensions['makersbrain.editor:state'].elements.badge.fallback;
    expect(fallback).toMatchObject({ strokeWidth: 0.4, strokeColor: 'rgb(255, 0, 0)', fillColor: 'navy' });
    expect(Object.keys(fallback)).toEqual(Object.keys(entry.elements[0]));
    const drawing = atob(file.resources.find((resource) => resource.id === 'thermal-svg-badge')!.dataBase64);
    expect(drawing).toContain('fill="navy" stroke="rgb(255, 0, 0)"');
  });
});

/**
 * An entry whose media held what story E3-14 splits: a continuous roll with its settings, a bleed, a safe area, Show
 * cut line, registration marks, paper and background colours and zones, in millimetres; the dither of another program's
 * file in its extensions; and an image with its own dither and inversion.
 */
function mediaEntry() {
  const stored = storedDefault('2030-01-01T00:00:00Z');
  return {
    ...stored,
    media: {
      ...stored.media,
      width: 62,
      height: 40.0004,
      dpi: 300,
      orientation: 'portrait' as const,
      shape: 'continuous' as const,
      printableBounds: { x: 1, y: 0, width: 60, height: 40.0004 },
      safeArea: { x: 2, y: 2, width: 58, height: 36.0004 },
      bleedMm: 0.5,
      showCutLine: true,
      registrationMarks: false,
      paperColor: 'ivory',
      background: '#f5f0e6',
      zones: [{ id: 'left', name: 'Left', x: 0, y: 0, width: 31, height: 40 }],
      continuousSettings: {
        version: 1 as const,
        lengthMode: 'fit-content' as const,
        fixedLengthMm: 40,
        leadingMarginMm: 3,
        trailingMarginMm: 4,
        batchLengthMode: 'uniform-longest' as const,
      },
    },
    elements: [
      {
        id: 'photo',
        name: 'Photo',
        type: 'image',
        zIndex: 0,
        visible: true,
        locked: false,
        transform: { x: 1, y: 1, width: 20, height: 20, rotation: 0 },
        resourceId: 'r1',
        fit: 'contain',
        dither: { algorithm: 'atkinson', threshold: 90 },
        invert: true,
      },
    ],
    resources: [{ id: 'r1', name: 'a.png', mimeType: 'image/png', sha256: 'f'.repeat(64), data: 'AAAA' }],
    extensions: {
      'vendor:first': 1,
      'makersbrain.render:dither': { algorithm: 'bayer', threshold: 117, mode: 'other' },
      'vendor:last': 2,
    },
  };
}

describe('entries stored before E3-07 with the media of version 4 (story E3-14)', () => {
  it('read into the first page and a thermal profile, the rest in the carry, and the entry unchanged', () => {
    const entry = mediaEntry();
    const before = structuredClone(entry);
    const { document, carry } = readStoredEntry(entry);
    expect(entry).toEqual(before);
    expect(document).not.toHaveProperty('media');
    expect(document).not.toHaveProperty('elements');
    expect(document.extensions).toEqual({ 'vendor:first': 1, 'vendor:last': 2 });
    const { elements, ...page } = activePage(document);
    expect(page).toEqual({
      id: 'page-1',
      size: { width: 62_000, height: 40_000 },
      bleed: 500,
      safeArea: { x: 2_000, y: 2_000, width: 58_000, height: 36_000 },
      background: { type: 'solid', color: '#f5f0e6' },
      zones: [{ id: 'left', name: 'Left', bounds: { x: 0, y: 0, width: 31_000, height: 40_000 } }],
    });
    expect(elements[0]).toMatchObject({
      type: 'image',
      rasterHint: { dither: 'atkinson', threshold: 90, invert: true },
    });
    expect(elements[0]).not.toHaveProperty('dither');
    expect(elements[0]).not.toHaveProperty('invert');
    expect(document.outputs).toEqual([
      {
        id: 'thermal',
        name: 'Thermal 62 × 40 mm, 300 dpi',
        kind: 'thermal',
        colour: { space: 'mono' },
        dpi: 300,
        raster: { dither: 'bayer', threshold: 117 },
        media: {
          printableBounds: { x: 1_000, y: 0, width: 60_000, height: 40_000 },
          continuous: {
            lengthMode: 'fit-content',
            fixedLength: 40_000,
            leadingMargin: 3_000,
            trailingMargin: 4_000,
            batchLength: 'uniform-longest',
          },
        },
        marks: { registration: 'none' },
      },
    ]);
    // What v6 has no place for, and what it holds rounded, the carry keeps for the next save.
    expect(carry.document).toMatchObject({ orientation: 'portrait', showCutLine: true });
    expect(carry.document.exact?.safeArea?.exact).toEqual({ x: 2, y: 2, width: 58, height: 36.0004 });
    // A paper colour v6 cannot hold, a CSS name, is the carry's alone; the canvas shows it (`shownPaperColour`).
    expect(carry.document.exact?.paperColor?.exact).toBe('ivory');
    expect(carry.document.exact?.dither?.exact).toEqual({ algorithm: 'bayer', threshold: 117, mode: 'other' });
  });

  it('convert to the v5 file the writer before E3-14 wrote, whose media the next save writes again', () => {
    const { document, upgraded, carry } = storedV5Documents.decode(mediaEntry());
    const file = upgraded as {
      media: Record<string, unknown>;
      extensions: Record<string, Record<string, unknown>>;
    };
    expect(file.media).toMatchObject({
      width: 62_000,
      height: 40_000,
      dpi: 300,
      orientation: 'portrait',
      shape: 'rectangle',
      continuous: true,
      printableBounds: { x: 1_000, y: 0, width: 60_000, height: 40_000 },
      background: '#f5f0e6',
      zones: [{ id: 'left', bounds: { x: 0, y: 0, width: 31_000, height: 40_000 } }],
    });
    const state = file.extensions['makersbrain.editor:state'];
    expect(state.mediaLayout).toEqual({
      bleedMm: 0.5,
      safeArea: { x: 2, y: 2, width: 58, height: 36.0004 },
      showCutLine: true,
      registrationMarks: false,
      paperColor: 'ivory',
    });
    expect(state.continuousSettings).toEqual(mediaEntry().media.continuousSettings);
    // The dither stays where the entry held it among the extensions.
    expect(Object.keys(file.extensions)).toEqual([
      'vendor:first',
      'makersbrain.render:dither',
      'vendor:last',
      'makersbrain.render:images',
      'makersbrain.editor:state',
    ]);
    // The image's dither over the file's, whose other keys stay, as the writer has always merged them.
    expect(file.extensions['makersbrain.render:dither']).toEqual({
      algorithm: 'atkinson',
      threshold: 90,
      mode: 'other',
    });
    const again = toSdkDocument(document, carry, () => 'AAAA');
    const againState = again.extensions['makersbrain.editor:state'] as Record<string, unknown>;
    expect(JSON.stringify(again.media)).toBe(JSON.stringify(file.media));
    expect(JSON.stringify(againState.mediaLayout)).toBe(JSON.stringify(state.mediaLayout));
    expect(JSON.stringify(againState.continuousSettings)).toBe(JSON.stringify(state.continuousSettings));
  });
});
