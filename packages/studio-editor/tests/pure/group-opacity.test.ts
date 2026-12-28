// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import {
  activePage,
  defaultDocument,
  effectiveOpacity,
  isEffectivelyVisible,
  withPageElements,
  type GroupElement,
  type LabelDocument,
  type LabelElement,
} from '../../src/model/model.js';
import { transformFromMm } from '../../src/model/units.js';

const base = (id: string, opacity?: number) => ({
  id,
  name: id,
  transform: transformFromMm({ x: 1, y: 2, width: 5, height: 5, rotation: 0 }),
  visible: true,
  locked: false,
  ...(opacity === undefined ? {} : { opacity }),
});
const rectangle = (id: string, opacity?: number): LabelElement => ({ ...base(id, opacity), type: 'rectangle' });
const group = (id: string, children: string[], opacity?: number): GroupElement => ({
  ...base(id, opacity),
  type: 'group',
  children,
});
function documentOf(elements: LabelElement[]): LabelDocument {
  return withPageElements(defaultDocument(), elements);
}
const opacityOf = (document: LabelDocument, id: string) =>
  effectiveOpacity(
    document,
    activePage(document).elements.find((element) => element.id === id)!,
  );

/**
 * Groups multiply their opacity into their elements' (story E4-49, decision 9), as v5 does (`effective_opacity` in
 * mb-studio-render's `v5/render.rs`) and the engine's scene (E4-04): in whole permille, each product truncated.
 */
describe('effectiveOpacity', () => {
  it('multiplies an element at 50 % in a group at 50 % to 25 %', () => {
    const document = documentOf([rectangle('child', 500), group('group', ['child'], 500)]);
    expect(opacityOf(document, 'child')).toBe(250);
  });

  it('keeps an element outside any group, or in groups without an opacity, at its own', () => {
    const document = documentOf([
      rectangle('alone', 420),
      rectangle('opaque'),
      rectangle('inside', 333),
      group('plain', ['inside']),
      group('outer', ['plain']),
    ]);
    expect(opacityOf(document, 'alone')).toBe(420);
    expect(opacityOf(document, 'opaque')).toBe(1000);
    expect(opacityOf(document, 'inside')).toBe(333);
  });

  it('truncates the product at each level, nearest group first', () => {
    // 333 x 777 = 258.741, truncated to 258; 258 x 555 = 143.19, truncated to 143. The exact product, 143.594, would
    // round to 144.
    const document = documentOf([
      rectangle('child', 333),
      group('inner', ['child'], 777),
      group('outer', ['inner'], 555),
    ]);
    expect(opacityOf(document, 'child')).toBe(143);
    // A group is drawn nowhere, but the rule reads the same for it: 777 x 555 = 431.235, truncated to 431.
    expect(opacityOf(document, 'inner')).toBe(431);
    // Nearest first: 999 x 999 = 998.001, truncated to 998, then 998 x 3 = 2.994, truncated to 2. Outer first would
    // give 999 x 3 = 2.997, truncated to 2, then 999 x 2 = 1.998, truncated to 1.
    const order = documentOf([rectangle('child', 999), group('inner', ['child'], 999), group('outer', ['inner'], 3)]);
    expect(opacityOf(order, 'child')).toBe(2);
  });

  it('makes everything in a zero-opacity group transparent, however deep', () => {
    const document = documentOf([
      rectangle('child', 800),
      rectangle('grandchild', 1000),
      group('inner', ['grandchild'], 900),
      group('clear', ['child', 'inner'], 0),
    ]);
    expect(opacityOf(document, 'child')).toBe(0);
    expect(opacityOf(document, 'grandchild')).toBe(0);
  });

  it('leaves visibility to isEffectivelyVisible: a hidden group hides its elements and keeps their opacity', () => {
    const document = documentOf([rectangle('child', 500), { ...group('hidden', ['child'], 500), visible: false }]);
    const child = activePage(document).elements[0];
    expect(isEffectivelyVisible(document, child)).toBe(false);
    // Shown again, the group's elements are at the opacity they had.
    expect(effectiveOpacity(document, child)).toBe(250);
  });

  it('reads no group past the 32nd, as v5 stops after 32', () => {
    // `group-1` holds the element, `group-n` holds `group-(n-1)`.
    const chain = (depth: number, clear: number) =>
      documentOf([
        rectangle('child', 800),
        ...Array.from({ length: depth }, (_, index) =>
          group(`group-${index + 1}`, [index ? `group-${index}` : 'child'], index + 1 === clear ? 0 : undefined),
        ),
      ]);
    // A transparent 32nd group still reaches the element; a transparent 33rd does not.
    expect(opacityOf(chain(33, 32), 'child')).toBe(0);
    expect(opacityOf(chain(33, 33), 'child')).toBe(800);
    expect(opacityOf(chain(40, 40), 'child')).toBe(800);
  });

  it('clamps an opacity outside 0 to 1,000', () => {
    const document = documentOf([rectangle('child', 1200), group('group', ['child'], 500)]);
    expect(opacityOf(document, 'child')).toBe(500);
    // Unclamped, two negatives would multiply to 100. Each counts as 0, as v5's unsigned permille cannot go below it.
    const negative = documentOf([rectangle('child', -200), group('group', ['child'], -500)]);
    expect(opacityOf(negative, 'child')).toBe(0);
  });
});
