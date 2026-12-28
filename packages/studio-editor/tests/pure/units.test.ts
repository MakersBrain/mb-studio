// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import {
  alignElements,
  alignElementsToBounds,
  distributeElements,
  moveElements,
  resizeElements,
  rotateElements,
  rotateSelection,
} from '../../src/core/commands.js';
import { snapMove } from '../../src/core/geometry/snapping.js';
import {
  withPageElements,
  activePage,
  defaultDocument,
  type LabelDocument,
  type LabelElement,
} from '../../src/model/model.js';
import {
  fromMicrometres,
  fromMillidegrees,
  fromPermille,
  toMicrometres,
  toMillidegrees,
  toPermille,
  transformFromMm,
  transformInMm,
} from '../../src/model/units.js';

/** What the v5 writer before story E3-10 saved for a length the model held in millimetres (`mm()`). */
const savedBefore = (millimetres: number) => Math.sign(millimetres) * Math.floor(Math.abs(millimetres) * 1000 + 0.5);
/** What it saved for a rotation in degrees and an opacity below 1. */
const savedRotationBefore = (degrees: number) => Math.round(degrees * 1000);

const shape = (id: string, x: number, y: number, width = 5, height = 5): LabelElement => ({
  id,
  name: id,
  type: 'rectangle',
  transform: transformFromMm({ x, y, width, height, rotation: 0 }),
  visible: true,
  locked: false,
  stroke: { paint: { type: 'solid', color: '#000000' }, width: 200 },
});
const label = (...elements: LabelElement[]): LabelDocument => withPageElements(defaultDocument(), elements);
const transformOf = (document: LabelDocument, id: string) =>
  activePage(document).elements.find((element) => element.id === id)!.transform;

describe('model units (story E3-10)', () => {
  it('rounds half away from zero to whole micrometres, millidegrees and permille', () => {
    expect([0.0005, -0.0005, 0.0015, -0.0025, 0.0004, 12.345, -3.2].map(toMicrometres)).toEqual([
      1, -1, 2, -3, 0, 12_345, -3_200,
    ]);
    // A negative value that rounds to nothing is zero, not negative zero.
    expect(Object.is(toMicrometres(-0.0004), 0)).toBe(true);
    expect(toMillidegrees(359.9996)).toBe(360_000);
    expect(toMillidegrees(-0.1)).toBe(-100);
    expect(toMillidegrees(0.0005)).toBe(1);
    expect(toMillidegrees(-0.0005)).toBe(-1);
    expect([0, 1, 0.5, 0.0005, 0.9995, 1.2, -0.1].map(toPermille)).toEqual([0, 1000, 500, 1, 1000, 1000, 0]);
  });

  it('reads them back as the millimetres, degrees and fractions the v5 reader gave', () => {
    expect(fromMicrometres(12_345)).toBe(12.345);
    expect(fromMicrometres(-1)).toBe(-0.001);
    expect(fromMillidegrees(15_000)).toBe(15);
    expect(fromPermille(700)).toBe(0.7);
    for (const micrometres of [0, 1, -1, 999, 1_001, 12_345, -54_321, 1_234_567])
      expect(toMicrometres(fromMicrometres(micrometres))).toBe(micrometres);
    const transform = { x: -1_250, y: 2_500, width: 30_000, height: 8_001, rotation: 359_999 };
    expect(transformInMm(transform)).toEqual({ x: -1.25, y: 2.5, width: 30, height: 8.001, rotation: 359.999 });
    expect(transformFromMm(transformInMm(transform))).toEqual(transform);
  });

  it('rounds lengths as the v5 writer before E3-10 did, and rotations except on a negative half', () => {
    // A fixed pseudo-random sweep, negative values and values a hair from a half included.
    let seed = 7;
    const next = () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
    for (let index = 0; index < 2_000; index++) {
      const value = (next() - 0.5) * 400 + (index % 3 === 0 ? 0.0005 : 0);
      expect(toMicrometres(value)).toBe(savedBefore(value) + 0);
      expect(toMillidegrees(value)).toBe(savedRotationBefore(value) + 0);
    }
    // `Math.round` rounds a negative half towards zero: -0.0005 degrees was saved as 0, and is now -1 millidegree.
    expect(savedRotationBefore(-0.0005) + 0).toBe(0);
    expect(toMillidegrees(-0.0005)).toBe(-1);
  });
});

describe('commands round once into whole micrometres (story E3-10)', () => {
  it('returns an element to its start after a hundred nudges right then left, negative places included', () => {
    let document = label(shape('a', 0.3, 0.2));
    const start = structuredClone(transformOf(document, 'a'));
    for (let step = 0; step < 100; step++) document = moveElements(['a'], { x: 0.1, y: -0.1 }).apply(document);
    expect(transformOf(document, 'a')).toMatchObject({ x: 10_300, y: -9_800 });
    for (let step = 0; step < 100; step++) document = moveElements(['a'], { x: -0.1, y: 0.1 }).apply(document);
    expect(transformOf(document, 'a')).toEqual(start);
  });

  it('lands a drag, a resize and a rotation on the value the writer before E3-10 saved for them', () => {
    let document = label(shape('a', 1, 2), shape('b', 9.001, 4.003, 3.333, 2.5));
    document = moveElements(['a'], { x: 1.23456789, y: -4.0004999 }).apply(document);
    expect(transformOf(document, 'a')).toMatchObject({ x: savedBefore(1 + 1.23456789), y: savedBefore(2 - 4.0004999) });
    document = resizeElements(['a', 'b'], { x: 0.5, y: 0.25, width: 20.0004, height: 7.77777 }).apply(document);
    for (const element of activePage(document).elements)
      expect(Object.values(element.transform).every((value) => Number.isInteger(value))).toBe(true);
    document = rotateElements(['a'], 375.5555).apply(document);
    // The same arithmetic as before: the turn wrapped in degrees, then rounded once.
    expect(transformOf(document, 'a').rotation).toBe(savedRotationBefore(((375.5555 % 360) + 360) % 360));
  });

  it('wraps rotations into 0 to 360 degrees in millidegrees', () => {
    let document = label(shape('a', 10, 10));
    document = rotateElements(['a'], -0.1).apply(document);
    expect(transformOf(document, 'a').rotation).toBe(359_900);
    document = rotateElements(['a'], 720.0004).apply(document);
    expect(transformOf(document, 'a').rotation).toBe(0);
    document = rotateSelection(['a'], { x: 12.5, y: 12.5 }, 0.1).apply(document);
    expect(transformOf(document, 'a').rotation).toBe(100);
    document = rotateSelection(['a'], { x: 12.5, y: 12.5 }, -0.2).apply(document);
    expect(transformOf(document, 'a').rotation).toBe(359_900);
    // About its own centre an element keeps its place.
    expect(transformOf(document, 'a')).toMatchObject({ x: 10_000, y: 10_000 });
  });

  it('aligns, distributes and snaps to the values the writer before E3-10 saved', () => {
    // An odd span makes each centre a half micrometre.
    let document = label(shape('a', 0, 0, 30.001, 10.001), shape('b', 5, 4, 5, 3), shape('c', 41.333, 9, 4, 1));
    document = alignElements(['a', 'b'], 'center-x').apply(document);
    expect(transformOf(document, 'b').x).toBe(savedBefore((0 + 30.001 - 5) / 2));
    document = alignElements(['a', 'b'], 'center-y').apply(document);
    expect(transformOf(document, 'b').y).toBe(savedBefore((0 + 10.001 - 3) / 2));
    document = alignElementsToBounds(['a'], 'center-x', { x: 0, y: 0, width: 50.0003, height: 30 }).apply(document);
    expect(transformOf(document, 'a').x).toBe(savedBefore(0 + (50.0003 - 30.001) / 2 - 0));
    // Thirds of a millimetre between three boxes.
    document = distributeElements(['a', 'b', 'c'], 'horizontal').apply(document);
    for (const element of activePage(document).elements)
      expect(Object.values(element.transform).every((value) => Number.isInteger(value))).toBe(true);
    const snapped = snapMove(
      activePage(document).elements,
      new Set(['c']),
      { x: -0.4321, y: 0.1234 },
      { x: 0, y: 0, width: 50, height: 30 },
      { grid: 0.5, gridEnabled: true, threshold: 0.75, guides: [] },
      document,
    );
    const before = transformInMm(transformOf(document, 'c'));
    document = moveElements(['c'], snapped.delta).apply(document);
    expect(transformOf(document, 'c')).toMatchObject({
      x: savedBefore(before.x + snapped.delta.x),
      y: savedBefore(before.y + snapped.delta.y),
    });
  });
});
