// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from 'vitest';
import {
  CANVAS_PX_PER_MM,
  drawnEllipsePlacement,
  drawnLinePlacement,
  drawnPathPlacement,
  drawnRadialPlacement,
  drawnPlacement,
  hitTestElement,
  spiralPathCommands,
  box3dPathCommands,
  dipPenPathCommands,
  pressureOutlineCommands,
  pointerDelta,
  pointerRotation,
  resizedBounds,
} from '../../src/core/geometry/canvas-geometry.js';
import { shapePathData, shapeVertices } from '../../src/core/geometry/shape-geometry.js';
import { transformFromMm } from '../../src/model/units.js';
import { activePage, defaultDocument, withPageElements, type ShapeElement } from '../../src/model/model.js';
import { selectionBounds } from '../../src/core/geometry/zones.js';
import { resizeElements } from '../../src/core/commands.js';

const base = { id: 'x', name: 'x', visible: true, locked: false } as const;

it('preserves the opposite resize edge and centers aspect-constrained side handles', () => {
  const bounds = { x: 10, y: 20, width: 10, height: 5 };
  expect(resizedBounds(bounds, { x: 2, y: 0 }, true, 'e')).toEqual({ x: 10, y: 19.5, width: 12, height: 6 });
  expect(resizedBounds(bounds, { x: 0, y: -2 }, true, 'n')).toEqual({ x: 8, y: 18, width: 14, height: 7 });
  expect(resizedBounds(bounds, { x: 2, y: 3 }, true, 'se')).toEqual({ x: 10, y: 20, width: 16, height: 8 });
  expect(resizedBounds(bounds, { x: 2, y: 0 }, true, 'e', true)).toEqual({ x: 8, y: 19, width: 14, height: 7 });
  expect(resizedBounds(bounds, { x: 100, y: 100 }, false, 'nw')).toEqual({ x: 19.9, y: 24.9, width: 0.1, height: 0.1 });
});

it('resizes a level line with a handle along its length and leaves it on its row (story E3-52)', () => {
  const rule: ShapeElement = {
    ...base,
    id: 'rule',
    type: 'line',
    transform: { x: 5000, y: 9999, width: 20000, height: 2, rotation: 0 },
    stroke: { paint: { type: 'solid', color: '#000000' }, width: 300 },
  };
  const document = withPageElements(defaultDocument(), [rule]);
  // The bounds the selection overlay gives the handles: the line's box, 0.002 mm high, to the last bit of its bottom less
  // its top.
  const bounds = selectionBounds(document, ['rule'])!;
  expect(bounds).toMatchObject({ x: 5, y: 9.999, width: 20 });
  expect(bounds.height).toBeCloseTo(0.002, 9);
  for (const handle of ['e', 'se', 'ne'] as const) {
    const resized = resizedBounds(bounds, { x: 4, y: 0 }, false, handle);
    expect(resized, handle).toEqual({ ...bounds, width: 24 });
    const [line] = activePage(resizeElements(['rule'], resized).apply(document)).elements;
    expect(line.transform, handle).toEqual({ ...rule.transform, width: 24000 });
  }
  const west = resizedBounds(bounds, { x: 4, y: 0 }, false, 'w');
  expect(activePage(resizeElements(['rule'], west).apply(document)).elements[0].transform).toEqual({
    ...rule.transform,
    x: 9000,
    width: 16000,
  });
});

it('resizes a box of no width with a handle along its height and keeps its width (story E3-52)', () => {
  // A line in a box 2 µm wide and 12 mm tall, as another writer may save a drawn line upright: its selection bounds
  // are 0.002 mm wide, which the south and north handles leave so, rather than raise them to 0.1 mm.
  const upright: ShapeElement = {
    ...base,
    id: 'upright',
    type: 'line',
    transform: { x: 5000, y: 2000, width: 2, height: 12000, rotation: 0 },
    stroke: { paint: { type: 'solid', color: '#000000' }, width: 300 },
  };
  const bounds = selectionBounds(withPageElements(defaultDocument(), [upright]), ['upright'])!;
  expect(bounds).toMatchObject({ x: 5, y: 2, height: 12 });
  expect(bounds.width).toBeCloseTo(0.002, 9);
  expect(resizedBounds(bounds, { x: 0, y: 4 }, false, 's')).toEqual({ ...bounds, height: 16 });
  expect(resizedBounds(bounds, { x: 0, y: 4 }, false, 'n')).toEqual({ ...bounds, y: 6, height: 8 });
});

it('keeps click placement, drag minimum size, and tenth-millimetre rounding', () => {
  expect(drawnPlacement({ x: 1.23, y: 2.27 }, { x: 1.6, y: 2.4 })).toEqual({ at: { x: 1.2, y: 2.3 } });
  expect(drawnPlacement({ x: 4.26, y: 3.27 }, { x: 2.12, y: 3.3 })).toEqual({
    at: { x: 2.1, y: 3.3 },
    size: { width: 2.1, height: 0.5 },
  });
});

it('converts pointer deltas at the current zoom and snaps rotations to fifteen degrees', () => {
  expect(pointerDelta({ x: 4, y: 5 }, { x: 4 + CANVAS_PX_PER_MM * 6, y: 5 - CANVAS_PX_PER_MM * 4 }, 2)).toEqual({
    x: 3,
    y: -2,
  });
  expect(pointerRotation({ x: 10, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, 1, false)).toBe(90);
  expect(pointerRotation({ x: 10, y: 1 }, { x: 0, y: 0 }, { x: 0, y: 0 }, 1, true)).toBe(90);
});

it('draws lines from endpoints and ellipses from their centre', () => {
  // A box of no height across the segment (story E3-52): its middle is the segment's middle.
  expect(drawnLinePlacement({ x: 2, y: 3 }, { x: 5, y: 7 })).toMatchObject({
    at: { x: 1, y: 4.999 },
    size: { width: 5, height: 0.002 },
    rotation: expect.closeTo(53.13, 1),
  });
  expect(drawnEllipsePlacement({ x: 10, y: 10 }, { x: 13, y: 12 })).toEqual({
    at: { x: 7, y: 8 },
    size: { width: 6, height: 4 },
  });
  const path = drawnPathPlacement({ x: 8, y: 4 }, { x: 2, y: 4.1 });
  expect(path).toMatchObject({
    at: { x: 2, y: 4 },
    size: { width: 6, height: 0.5 },
  });
  expect(path.commands.map(({ kind }) => kind)).toEqual(['M', 'C']);
  expect(drawnRadialPlacement({ x: 10, y: 10 }, { x: 13, y: 10 })).toMatchObject({
    at: { x: 7, y: 7 },
    size: { width: 6, height: 6 },
    rotation: 90,
  });
});

it('hit-tests strokes instead of the rectangular bounds, including rotation', () => {
  const line = {
    ...base,
    type: 'line' as const,
    transform: transformFromMm({ x: 10, y: 10, width: 10, height: 0.5, rotation: 45 }),
    stroke: { paint: { type: 'solid' as const, color: '#000000' }, width: 300 },
  };
  expect(hitTestElement(line, { x: 15, y: 10.25 }, 0.4)).toBe(true);
  expect(hitTestElement(line, { x: 15, y: 8 }, 0.4)).toBe(false);
  // A level line from 10 to 20 mm, in a box of no height (story E3-52): hit along it and at its ends, not beyond.
  const level = { ...line, transform: transformFromMm({ x: 10, y: 9.999, width: 10, height: 0.002, rotation: 0 }) };
  expect(hitTestElement(level, { x: 19.9, y: 10.1 }, 0.4)).toBe(true);
  expect(hitTestElement(level, { x: 20.3, y: 10 }, 0.4)).toBe(true);
  expect(hitTestElement(level, { x: 25, y: 10 }, 0.4)).toBe(false);
  expect(hitTestElement(level, { x: 5, y: 10 }, 0.4)).toBe(false);
  const path = {
    ...base,
    type: 'path' as const,
    transform: transformFromMm({ x: 0, y: 0, width: 10, height: 10, rotation: 0 }),
    stroke: { paint: { type: 'solid' as const, color: '#000000' }, width: 200 },
    commands: [
      { kind: 'M' as const, values: [0, 0] as [number, number] },
      { kind: 'C' as const, values: [0.25, 0, 0.75, 1, 1, 1] as [number, number, number, number, number, number] },
    ],
  };
  expect(hitTestElement(path, { x: 5, y: 5 }, 0.5)).toBe(true);
  expect(hitTestElement(path, { x: 5, y: 0 }, 0.2)).toBe(false);
});

it('hit-tests a triangle against the triangle it draws, apex at the top centre of its box', () => {
  // A 30 x 20 mm box at (5, 5): apex (20, 5), base from (5, 25) to (35, 25).
  const triangle = {
    ...base,
    type: 'triangle' as const,
    transform: transformFromMm({ x: 5, y: 5, width: 30, height: 20, rotation: 0 }),
    stroke: { paint: { type: 'solid' as const, color: '#000000' }, width: 600 },
  };
  const filled = { ...triangle, fill: { type: 'solid' as const, color: '#000000' } };
  for (const shape of [triangle, filled]) {
    // The base and a slanted side, where the outline lies, hit; so does the outer half of the outline.
    expect(hitTestElement(shape, { x: 20, y: 24.9 }, 0.2), 'base').toBe(true);
    expect(hitTestElement(shape, { x: 20, y: 25.25 }, 0.2), 'outer half of the base').toBe(true);
    expect(hitTestElement(shape, { x: 27.5, y: 15 }, 0.2), 'right side').toBe(true);
    // The top corners of the box are outside the triangle.
    expect(hitTestElement(shape, { x: 6.8, y: 7 }, 0.2), 'top left corner').toBe(false);
    expect(hitTestElement(shape, { x: 33.2, y: 7 }, 0.2), 'top right corner').toBe(false);
    expect(hitTestElement(shape, { x: 20, y: 26 }, 0.2), 'below the base').toBe(false);
  }
  // Inside, away from the outline: the filled triangle is hit, the unfilled one is not. The point lies below the base
  // of the triangle inscribed in the box's shorter side, which the hit test once used.
  expect(hitTestElement(filled, { x: 20, y: 22 }, 0.2)).toBe(true);
  expect(hitTestElement(triangle, { x: 20, y: 22 }, 0.2)).toBe(false);
  expect(hitTestElement(filled, { x: 20, y: 17 }, 0.2)).toBe(true);
  expect(hitTestElement(triangle, { x: 20, y: 17 }, 0.2)).toBe(false);
});

it('generates bounded spiral commands with stable parameter effects', () => {
  const defaultSpiral = spiralPathCommands();
  const tighter = spiralPathCommands(5, 2, 0.2, true);
  expect(defaultSpiral[0]).toMatchObject({ kind: 'M', values: [0.5, 0.5] });
  expect(defaultSpiral.length).toBeGreaterThan(100);
  expect(tighter.length).toBeGreaterThan(defaultSpiral.length);
  expect(tighter.at(-1)?.kind).toBe('L');
  for (const command of tighter)
    for (const value of command.values) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(1);
    }
});

it('keeps randomized and rounded polygon vertices deterministic', () => {
  const shape = { type: 'star' as const, sides: 5, innerRadius: 0.4, rounded: 0.2, randomAmount: 0.25, randomSeed: 17 };
  expect(shapeVertices(shape)).toEqual(shapeVertices(shape));
  expect(shapeVertices({ ...shape, randomSeed: 18 })).not.toEqual(shapeVertices(shape));
  expect(shapeVertices(shape).length).toBe(30);
});

it('renders rounded polygon corners as quadratic path geometry', () => {
  const path = shapePathData({ type: 'polygon', sides: 6, rounded: 0.2, randomAmount: 0, randomSeed: 1 });
  expect(path).toContain('Q ');
  expect(path).toMatch(/Z$/);
});

it('generates a connected one-point box with shared perspective vertices', () => {
  const commands = box3dPathCommands();
  expect(commands.filter((command) => command.kind === 'M')).toHaveLength(3);
  expect(commands.filter((command) => command.kind === 'Z')).toHaveLength(1);
  const shared = commands.filter(
    (command) =>
      command.kind !== 'Z' && Math.abs(command.values[0] - 0.5) < 1e-9 && Math.abs(command.values[1] - 0.05) < 1e-9,
  );
  expect(shared.length).toBeGreaterThan(1);
});

it('generates a distinct two-point box from two vanishing points', () => {
  const one = box3dPathCommands();
  const two = box3dPathCommands(-0.5, 0.5, 0.8, 'two-point', 1.5, 0.5);
  expect(two).not.toEqual(one);
  expect(two.filter((command) => command.kind === 'M')).toHaveLength(4);
});

it('changes dip-pen outline width with thinning while remaining closed', () => {
  const light = dipPenPathCommands(10);
  const heavy = dipPenPathCommands(80);
  expect(light.at(-1)?.kind).toBe('Z');
  expect(heavy).not.toEqual(light);
  expect((heavy[1].values as number[])[1]).toBeLessThan((light[1].values as number[])[1]);
});

it('applies dip-pen angle, mass, and fixation to the outline', () => {
  const baseline = dipPenPathCommands(10, 30, 2, -90);
  expect(dipPenPathCommands(10, 70, 2, -90)).not.toEqual(baseline);
  expect(dipPenPathCommands(10, 30, 6, -90)).not.toEqual(baseline);
  expect(dipPenPathCommands(10, 30, 2, 45)).not.toEqual(baseline);
  expect(dipPenPathCommands(10, 30, 2, -90, true, 0.5, 4)).not.toEqual(baseline);
});

it('produces finite pressure outlines with a constant mouse fallback', () => {
  const outline = pressureOutlineCommands(
    [
      { x: 0, y: 0, pressure: 0 },
      { x: 10, y: 0, pressure: 1 },
      { x: 20, y: 0 },
    ],
    20,
    20,
    0.5,
    2,
  );
  expect(outline.at(-1)?.kind).toBe('Z');
  for (const command of outline) for (const value of command.values) expect(Number.isFinite(value)).toBe(true);
});
