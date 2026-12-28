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
