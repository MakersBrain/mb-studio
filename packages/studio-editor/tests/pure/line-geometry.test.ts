// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import {
  diagonalLine,
  drawingLineBox,
  flatLineBox,
  hasNoHeight,
  NO_HEIGHT,
} from '../../src/core/geometry/line-geometry.js';
import type { Transform } from '../../src/model/model.js';

/** A box in micrometres and millidegrees. */
const box = (x: number, y: number, width: number, height: number, rotation = 0): Transform => ({
  x,
  y,
  width,
  height,
  rotation,
});
/** A box's centre, doubled, so that it stays a whole number. */
const centre = (transform: Transform) => [2 * transform.x + transform.width, 2 * transform.y + transform.height];

/** Story E3-52: a line is the segment across the middle of its box; the SDK draws its box's diagonal. */
describe('a line’s box', () => {
  it('has no height at 1 or 2 micrometres', () => {
    expect(NO_HEIGHT).toBe(2);
    expect([1, 2, 3, 500].map((height) => hasNoHeight({ height }))).toEqual([true, true, false, false]);
  });

  it('flattens to a box of no height about the same centre, 1 high for an odd height and 2 for an even one', () => {
    expect(flatLineBox(box(2000, 2000, 12000, 12000, 30000))).toEqual(box(2000, 7999, 12000, 2, 30000));
    expect(flatLineBox(box(2000, 2000, 12000, 12001, 30000))).toEqual(box(2000, 8000, 12000, 1, 30000));
    for (const height of [3, 500, 999, 12000])
      expect(centre(flatLineBox(box(10, 20, 3000, height)))).toEqual(centre(box(10, 20, 3000, height)));
    const flat = box(1, 2, 3000, 2);
    expect(flatLineBox(flat)).toBe(flat);
  });

  it('reads as the diagonal the SDK draws, about the same centre', () => {
    // The review's 12 by 12 mm line: 16.97 mm at 45 degrees about the box's centre (8, 8) mm.
    expect(diagonalLine(box(2000, 2000, 12000, 12000))).toEqual(box(-485, 7999, 16970, 2, 45000));
    // An odd width keeps an odd length, an odd height is 1 high, and the box's rotation adds to the diagonal's angle.
    expect(diagonalLine(box(2000, 10000, 30001, 2001, 10000))).toEqual(box(1967, 11000, 30067, 1, 13816));
    // The corpus lines (tools/convert-v5, mb-studio-sdk).
    expect(diagonalLine(box(2000, 12000, 60000, 1000))).toEqual(box(1996, 12499, 60008, 2, 955));
    expect(diagonalLine(box(44000, 12000, 12000, 8000, 15000))).toEqual(box(42789, 15999, 14422, 2, 48690));
    // A line from the line tool before story E3-52, 20 mm long in a 0.5 mm box: 20.006 mm at 1.432 degrees.
    expect(diagonalLine(box(5000, 9750, 20000, 500))).toEqual(box(4997, 9999, 20006, 2, 1432));
    // Past 360 degrees, a turn less.
    expect(diagonalLine(box(0, 0, 10000, 10000, 359000)).rotation).toBe(44000);
    for (const [width, height] of [
      [1, 3],
      [7, 1000],
      [100000, 99999],
      [3, 100000],
    ]) {
      const line = diagonalLine(box(0, 0, width, height));
      expect(centre(line)).toEqual([width, height]);
      expect(Math.abs(line.width - Math.hypot(width, height))).toBeLessThanOrEqual(1);
    }
    const flat = box(1, 2, 3000, 1);
    expect(diagonalLine(flat)).toBe(flat);
  });

  it('is drawn in a box as tall as its stroke when it has no height, about the same centre', () => {
    expect(drawingLineBox(box(1000, 4000, 8000, 2), 300)).toEqual(box(1000, 3851, 8000, 300));
    expect(drawingLineBox(box(1000, 4000, 8000, 1), 300)).toEqual(box(1000, 3850, 8000, 301));
    expect(drawingLineBox(box(1000, 4000, 8000, 2), 0)).toEqual(box(1000, 4000, 8000, 2));
    // A box with a height keeps it, as the drawings of such lines have always printed.
    const tall = box(1000, 4000, 8000, 1000);
    expect(drawingLineBox(tall, 2000)).toBe(tall);
  });
});
