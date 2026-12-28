// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The units the model stores (story E3-10), as v6 stores them (`studio-v6.schema.json`): an element's place and size
 * in whole micrometres, its rotation in whole millidegrees and its opacity in whole permille. The canvas, the fields
 * and the geometry work in millimetres, degrees and fractions from 0 to 1, so the editor converts at those edges: out
 * of the model by a division, which gives the value the v5 reader gave before E3-10, and into it with one rounding per
 * command.
 *
 * Each conversion into the model rounds half away from zero to the precision 1,000, the rounding of the v4 model's
 * `coordinateSystem` and of the v5 writer before E3-10 (`mm()` in `engine/sdk-document.ts`), which held millimetres
 * and wrote them as micrometres this way. A length a command rounds once is therefore the value that writer saved.
 * That writer rounded rotations and opacities with `Math.round`, which differs only on a negative half: a rotation of
 * exactly -0.0005 degrees was saved as 0 and is now -1 millidegree. Opacities are never negative.
 */
import type { Bounds, BoundsUm, Millimetres, Transform } from './model.js';

/** Whole micrometres, the unit of v6 lengths (`um`). */
export type Micrometres = number;
/** Whole millidegrees, the unit of v6 angles. */
export type Millidegrees = number;
/** Whole thousandths from 0 to 1,000, the unit of v6 opacities. */
export type Permille = number;

/** Thousandths of `value`, rounded half away from zero; a negative zero becomes zero. */
const thousandths = (value: number): number => Math.sign(value) * Math.floor(Math.abs(value) * 1000 + 0.5) + 0;

/** Millimetres as whole micrometres. */
export const toMicrometres = (millimetres: Millimetres): Micrometres => thousandths(millimetres);
/** Micrometres as millimetres, exactly. */
export const fromMicrometres = (micrometres: Micrometres): Millimetres => micrometres / 1000;
/** Degrees as whole millidegrees. */
export const toMillidegrees = (degrees: number): Millidegrees => thousandths(degrees);
/** Millidegrees as degrees, exactly. */
export const fromMillidegrees = (millidegrees: Millidegrees): number => millidegrees / 1000;
/** A fraction from 0 to 1 as whole permille; a fraction outside that range is clamped to it, as v6 allows. */
export const toPermille = (fraction: number): Permille => thousandths(Math.max(0, Math.min(1, fraction)));
/** Permille as a fraction from 0 to 1, exactly. */
export const fromPermille = (permille: Permille): number => permille / 1000;
/**
 * A value as whole thousandths of it, unclamped (story E3-11): a pattern's scale, a polygon's or star's fractions and
 * a path generator's values, which v6 holds as thousandths of the editor's.
 */
export const toThousandths = (value: number): number => thousandths(value);
/** Thousandths as the value, exactly. */
export const fromThousandths = (value: number): number => value / 1000;

/** An element's transform in the units the canvas, the fields and the geometry work in: millimetres and degrees. */
export interface TransformMm {
  x: Millimetres;
  y: Millimetres;
  width: Millimetres;
  height: Millimetres;
  /** Degrees, clockwise about the box's centre. */
  rotation: number;
}

/** The transform in millimetres and degrees, exactly. */
export function transformInMm(transform: Transform): TransformMm {
  return {
    x: fromMicrometres(transform.x),
    y: fromMicrometres(transform.y),
    width: fromMicrometres(transform.width),
    height: fromMicrometres(transform.height),
    rotation: fromMillidegrees(transform.rotation),
  };
}

/** A transform in millimetres and degrees as the model stores it, each value rounded once. */
export function transformFromMm(transform: TransformMm): Transform {
  return {
    x: toMicrometres(transform.x),
    y: toMicrometres(transform.y),
    width: toMicrometres(transform.width),
    height: toMicrometres(transform.height),
    rotation: toMillidegrees(transform.rotation),
  };
}

/** A box in whole micrometres (a page's safe area, a zone's bounds, printable bounds) in millimetres, exactly. */
export function boundsInMm(bounds: BoundsUm): Bounds {
  return {
    x: fromMicrometres(bounds.x),
    y: fromMicrometres(bounds.y),
    width: fromMicrometres(bounds.width),
    height: fromMicrometres(bounds.height),
  };
}

/** A box in millimetres as the model stores it (story E3-14), each value rounded once. */
export function boundsFromMm(bounds: Bounds): BoundsUm {
  return {
    x: toMicrometres(bounds.x),
    y: toMicrometres(bounds.y),
    width: toMicrometres(bounds.width),
    height: toMicrometres(bounds.height),
  };
}
