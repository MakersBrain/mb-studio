// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import {
  activePage,
  defaultDocument,
  withPageElements,
  type LabelDocument,
  type LabelElement,
} from '../src/model/model.js';
import { transformFromMm } from '../src/model/units.js';
import { styleFor } from '../src/ui/canvas/element-style.js';
import { CANVAS_PX_PER_MM } from '../src/core/geometry/canvas-geometry.js';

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
