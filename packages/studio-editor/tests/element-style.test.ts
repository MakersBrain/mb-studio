// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import {
  activePage,
  defaultDocument,
  pageSizeMm,
  withPageElements,
  type LabelDocument,
  type LabelElement,
} from '../src/model/model.js';
import { transformFromMm } from '../src/model/units.js';
import { createDrawingPaints, drawingPaints, pageBackgroundPaint, styleFor } from '../src/ui/canvas/element-style.js';
import { CANVAS_PX_PER_MM } from '../src/core/geometry/canvas-geometry.js';
import { backgroundLayout, layOutPaint, svgPaintServer } from '../src/core/paint-layout.js';
import { resolveContinuousDocument } from '../src/output/continuous-media.js';
import { setPage } from './helpers/page.js';

const base = (id: string, opacity?: number) => ({
  id,
  name: id,
  transform: transformFromMm({ x: 1, y: 2, width: 5, height: 5, rotation: 0 }),
  visible: true,
  locked: false,
  ...(opacity === undefined ? {} : { opacity }),
});
function documentOf(elements: LabelElement[]): LabelDocument {
  return withPageElements(defaultDocument(), elements);
}
/** The CSS opacity the canvas gives the element `id`. */
function canvasOpacity(document: LabelDocument, id: string): string | undefined {
  const elements = activePage(document).elements;
  const rank = elements.findIndex((element) => element.id === id);
  return /(?:^|;)opacity:([^;]*)/.exec(styleFor(document, elements[rank], { x: 0, y: 0 }, undefined, rank))?.[1];
}

/** Groups are not drawn on the canvas, so each element shows its own opacity times its groups' (story E4-49). */
describe('canvas opacity through groups', () => {
  it('shows a child at 50 % in a group at 50 % at 25 %', () => {
    const document = documentOf([
      { ...base('child', 500), type: 'rectangle' },
      { ...base('group', 500), type: 'group', children: ['child'] },
    ]);
    expect(canvasOpacity(document, 'child')).toBe('0.25');
  });

  it('truncates at each level, as the print does', () => {
    const document = documentOf([
      { ...base('child', 333), type: 'ellipse' },
      { ...base('inner', 777), type: 'group', children: ['child'] },
      { ...base('outer', 555), type: 'group', children: ['inner'] },
    ]);
    expect(canvasOpacity(document, 'child')).toBe('0.143');
  });

  it('keeps an element outside any group at its own opacity', () => {
    const document = documentOf([
      { ...base('alone', 500), type: 'rectangle' },
      { ...base('opaque'), type: 'rectangle' },
    ]);
    expect(canvasOpacity(document, 'alone')).toBe('0.5');
    expect(canvasOpacity(document, 'opaque')).toBe('1');
  });

  it('shows nothing of an element in a zero-opacity group', () => {
    const document = documentOf([
      { ...base('child', 800), type: 'rectangle' },
      { ...base('clear', 0), type: 'group', children: ['child'] },
    ]);
    expect(canvasOpacity(document, 'child')).toBe('0');
  });
});

/** A line is drawn across the middle of its box, which `--mb-middle` gives in pixels from its top (story E3-52). */
describe('the middle of a line on the canvas', () => {
  /** The `--mb-middle` the canvas gives the element `id`, in pixels, or undefined when it gives none. */
  function canvasMiddle(document: LabelDocument, id: string): number | undefined {
    const elements = activePage(document).elements;
    const rank = elements.findIndex((element) => element.id === id);
    const value = /(?:^|;)--mb-middle:([^;]*)px/.exec(
      styleFor(document, elements[rank], { x: 0, y: 0 }, undefined, rank),
    )?.[1];
    return value === undefined ? undefined : Number(value);
  }
  const line = (id: string, height: number): LabelElement => ({
    ...base(id),
    type: 'line',
    transform: transformFromMm({ x: 2, y: 8, width: 12, height, rotation: 0 }),
    stroke: { paint: { type: 'solid', color: '#000000' }, width: 300 },
  });

  it('is half the box down for a line whose box has a height, as a Height typed for it gives it', () => {
    const document = documentOf([line('tall', 4), line('flat', 0.002), { ...base('box'), type: 'rectangle' }]);
    expect(canvasMiddle(document, 'tall')).toBeCloseTo(2 * CANVAS_PX_PER_MM, 9);
    expect(canvasMiddle(document, 'flat')).toBeCloseTo(0.001 * CANVAS_PX_PER_MM, 9);
    expect(canvasMiddle(document, 'box')).toBeUndefined();
  });
});

/**
 * Each shape's SVG drawing paints its fill and outline as they print (story E4-50): a gradient or a pattern is a paint
 * server laid out as the scene lays it out, in the drawing's millimetres, and no CSS background is drawn under it.
 */
describe('the paints of a shape’s drawing', () => {
  const gradient = {
    type: 'linear' as const,
    angle: 90_000,
    stops: [
      { offset: 0, color: '#000000' },
      { offset: 1000, color: '#ffffff' },
    ],
  };
  const sized = (id: string) => ({
    ...base(id),
    transform: transformFromMm({ x: 3, y: 4, width: 20, height: 10, rotation: 0 }),
  });

  it('lays a rectangle’s gradient out in its box, in millimetres from its corner', () => {
    const element = { ...sized('box'), type: 'rectangle' as const, fill: gradient };
    const paints = drawingPaints(element, 'p-0');
    expect(paints.fill.paint).toBe('url(#p-0-fill)');
    expect(paints.fill.server).toEqual({
      id: 'p-0-fill',
      server: { kind: 'linearGradient', x1: 0, y1: 5, x2: 20, y2: 5, transform: undefined, stops: expect.any(Array) },
    });
    expect(paints.stroke).toEqual({ paint: 'none' });
    expect(styleFor(documentOf([element]), element, { x: 0, y: 0 }, undefined, 0)).not.toContain('--mb-fill');
  });

  it('paints a solid fill and outline as their colours, without a server', () => {
    const element = {
      ...sized('solid'),
      type: 'star' as const,
      points: 5,
      fill: { type: 'solid' as const, color: '#2E5E4E80' },
      stroke: { paint: { type: 'solid' as const, color: '#000000' }, width: 500 },
    };
    expect(drawingPaints(element, 'p-1')).toEqual({ fill: { paint: '#2E5E4E80' }, stroke: { paint: '#000000' } });
  });

  it('maps a path’s millimetres to its drawing’s unit square, and lays its outline out as its fill', () => {
    const element = {
      ...sized('path'),
      type: 'path' as const,
      commands: [
        { kind: 'M' as const, values: [0, 0] as [number, number] },
        { kind: 'L' as const, values: [1, 0.5] as [number, number] },
        { kind: 'L' as const, values: [0, 0.5] as [number, number] },
        { kind: 'Z' as const, values: [] as [] },
      ],
      stroke: { paint: gradient, width: 500 },
    };
    const paints = drawingPaints(element, 'p-2');
    expect(paints.fill).toEqual({ paint: 'none' });
    // The geometry spans the box's top half: angle 90 is the unit square's vertical, stretched to 5 mm.
    expect(paints.stroke.server?.server).toMatchObject({ x1: 20, y1: 0, x2: 20, y2: 5, transform: 'scale(0.05 0.1)' });
  });

  const dots = { type: 'pattern' as const, pattern: 'dots' as const, foreground: '#000000', background: '#ffffff' };
  const both = () => ({
    ...sized('both'),
    type: 'rectangle' as const,
    fill: gradient,
    stroke: { paint: { ...dots, scale: 2000 }, width: 500 },
  });

  it('gives a gradient fill and a pattern outline servers of their own ids', () => {
    const paints = drawingPaints(both(), 'p-3');
    // The drawing's <defs> are keyed by id: two servers under one id would stop the canvas drawing.
    expect([paints.fill.server?.id, paints.stroke.server?.id]).toEqual(['p-3-fill', 'p-3-stroke']);
    expect([paints.fill.paint, paints.stroke.paint]).toEqual(['url(#p-3-fill)', 'url(#p-3-stroke)']);
    expect(paints.fill.server?.server.kind).toBe('linearGradient');
    expect(paints.stroke.server?.server.kind).toBe('pattern');
  });

  it('gives back the same paints for a moved copy of the element, and lays them out again when they change', () => {
    const paintsOf = createDrawingPaints();
    const first = paintsOf(both(), 'p-4');
    // Every command copies the page, and a move changes only the box's place.
    const moved = structuredClone(both());
    moved.transform.x += 5000;
    expect(paintsOf(moved, 'p-4')).toBe(first);
    const wider = structuredClone(moved);
    wider.transform.width += 1000;
    const resized = paintsOf(wider, 'p-4');
    expect(resized).not.toBe(first);
    expect(resized.fill.server?.server).toMatchObject({ x1: 0, x2: 21 });
    const repainted = { ...wider, stroke: { ...wider.stroke, paint: { ...dots, scale: 3000 } } };
    expect(paintsOf(repainted, 'p-4').stroke.server?.server).toMatchObject({ size: 3 });
    expect(paintsOf(repainted, 'p-5')).not.toBe(paintsOf(repainted, 'p-4'));
  });
});

/** A page's gradient or pattern background, drawn by an SVG in its bleed box (story E4-50). */
describe('the canvas’s page background', () => {
  const gradient = {
    type: 'linear' as const,
    stops: [
      { offset: 0, color: '#2E5E4E' },
      { offset: 1000, color: '#FFFFFF' },
    ],
  };
  const fixed = (lengthMm: number) =>
    setPage(defaultDocument('2026-12-29T00:00:00Z'), {
      width: 40,
      height: 30,
      bleedMm: 1,
      shape: 'continuous',
      continuous: {
        version: 1,
        lengthMode: 'fixed',
        fixedLengthMm: lengthMm,
        leadingMarginMm: 2,
        trailingMarginMm: 3,
        batchLengthMode: 'per-record',
      },
    });

  it('lays a continuous label’s background out at the length it is shown at, the length the print resolves', () => {
    const document = fixed(80);
    activePage(document).background = gradient;
    const resolved = resolveContinuousDocument(document).document;
    // The canvas shows the prepared page, 80 mm long, where the label is stored 30 mm long.
    expect([pageSizeMm(document).height, pageSizeMm(resolved).height]).toEqual([30, 80]);
    const shown = pageBackgroundPaint(document, pageSizeMm(resolved).height, 'page-bg');
    const page = activePage(resolved);
    const printed = layOutPaint(gradient, backgroundLayout(page.size, page.bleed ?? 0));
    if (printed.type === 'solid') throw new Error('A gradient of two stops is laid out as a gradient');
    expect(shown?.server?.server).toEqual(svgPaintServer(printed));
    // Up at 0, as CSS reads the bleed box: from its bottom edge, 81 mm down, to its top, 1 mm above the page.
    expect(shown).toEqual({
      paint: 'url(#page-bg)',
      server: { id: 'page-bg', server: expect.objectContaining({ x1: 20, y1: 81, x2: 20, y2: -1 }) },
    });
  });

  it('leaves a solid background, or none, to the page’s own colour', () => {
    const document = fixed(80);
    expect(pageBackgroundPaint(document, 30, 'page-bg')).toBeUndefined();
    activePage(document).background = { type: 'solid', color: '#F4E9DF' };
    expect(pageBackgroundPaint(document, 30, 'page-bg')).toBeUndefined();
  });
});
