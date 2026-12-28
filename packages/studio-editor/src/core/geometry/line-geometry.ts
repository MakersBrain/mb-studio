// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * A line's box (story E3-52). The editor reads a line as the segment across the middle of its box, as long as the box
 * is wide, turned with the box about its centre: the canvas draws it there, its endpoint handles and clicks are there,
 * and the drawing the v5 writer makes of a dashed or capped line strokes it there. The SDK draws a line itself along
 * the diagonal of its box instead, from the top-left corner to the bottom-right one, which is the same segment only
 * when the box has no height. So a line's box has no height wherever the editor makes one or reads one the SDK drew,
 * and the v5 writer writes every line, once edited, with a box of no height (`flatLineBox`), whatever the model's box:
 * the SDK and the drawing then both print the segment the canvas shows (`core/v5-line.ts`).
 *
 * v5 and v6 refuse a box 0 high (`umPositive`), so a box of no height is 1 or 2 micrometres high, whichever keeps its
 * centre on the centre of the box it replaces: a box's centre lies on whole micrometres or halfway between them,
 * according to whether its height is even or odd. Every printer resolution draws such a box one dot high, on the row
 * of its centre.
 */
import type { Transform } from '../../model/model.js';
import { toMillidegrees, type Micrometres } from '../../model/units.js';

/** The greatest height of a box of no height, in micrometres: 1 or 2 keeps any centre (see above). */
export const NO_HEIGHT: Micrometres = 2;

/** Whether a line's box has no height (`NO_HEIGHT`). */
export const hasNoHeight = (transform: Pick<Transform, 'height'>): boolean => transform.height <= NO_HEIGHT;

/** The height of no height that keeps the centre of a box `height` high: 1 for an odd height, 2 for an even one. */
const flatHeight = (height: Micrometres): Micrometres => (Math.abs(height) % 2 === 1 ? 1 : 2);

/**
 * The box of no height with the centre, width and rotation of `transform`: the segment across its middle, which the
 * SDK draws as a line one dot high. A box of no height is returned as it is.
 */
export function flatLineBox(transform: Transform): Transform {
  if (hasNoHeight(transform) && transform.height >= 1) return transform;
  const height = flatHeight(transform.height);
  return { ...transform, y: transform.y + (transform.height - height) / 2, height };
}

/**
 * The line the SDK draws for a line whose box is `transform`: the diagonal from the box's top-left corner to its
 * bottom-right one, turned with the box, as a box of no height about the same centre. Its width is the diagonal's
 * length and its rotation the box's plus the diagonal's angle, in whole micrometres and millidegrees: the length is
 * the whole number nearest the diagonal whose parity is the width's, so that the centre stays exactly where it was,
 * and the angle is rounded half away from zero, as the model rounds every angle. A box of no height is returned as it
 * is. Both are computed in binary64 with the operations the converter repeats (`tools/convert-v5`, mb-studio-sdk), so
 * the two give the same line.
 */
export function diagonalLine(transform: Transform): Transform {
  if (hasNoHeight(transform)) return transform;
  const { width, height } = transform;
  const parity = Math.abs(width) % 2;
  const diagonal = Math.sqrt(width * width + height * height);
  const length = 2 * Math.floor((diagonal - parity) / 2 + 0.5) + parity;
  const turned = transform.rotation + toMillidegrees((Math.atan2(height, width) * 180) / Math.PI);
  const flat = flatHeight(height);
  return {
    x: transform.x + (width - length) / 2,
    y: transform.y + (height - flat) / 2,
    width: length,
    height: flat,
    // A rotation stays within v5's and v6's range, -360 to 360 degrees.
    rotation: turned > 360_000 ? turned - 360_000 : turned,
  };
}

/**
 * The box the v5 writer draws a line in when the SDK prints it as a drawing (`thermalSvgResource`), whose drawing it
 * cuts to the box: a box of no height is made as tall as the line's stroke, about the same centre, so that the stroke
 * prints whole. Another box is returned as it is, so the drawings of lines the editor made before story E3-52 keep
 * their bytes; a stroke wider than such a box is cut to it, as before.
 */
export function drawingLineBox(transform: Transform, strokeWidth: Micrometres): Transform {
  if (!hasNoHeight(transform)) return transform;
  const stroke = Math.max(transform.height, Math.ceil(strokeWidth));
  const height = (stroke - transform.height) % 2 === 0 ? stroke : stroke + 1;
  return { ...transform, y: transform.y - (height - transform.height) / 2, height };
}

/**
 * How many times its box's size the drawing of a line in a box as tall as its stroke (`drawingLineBox`) declares, for
 * the SDK to print its outline whole. The SDK rasterizes a drawing at the size it declares, at 96 dpi, and scales the
 * raster into its box; an outline no wider than one such pixel, 0.2646 mm, it draws as a faint hairline, which a box
 * that thin loses, so a 0.1 to 0.25 mm dashed or capped line printed nothing. Such an outline's drawing declares 8
 * times its size (768 dpi, finer than a 300 dpi printer's dots twice over), or the smallest whole number of times
 * above that which makes the outline wider than a pixel, and prints whole rows where the SDK places its box, as it
 * places a solid line of that width: at most a dot from the outline, since the SDK rounds a box's centre to a dot. A
 * wider outline keeps its size (1), so its print does not change.
 */
export function drawingScale(strokeWidth: Micrometres): number {
  const stroke = Math.ceil(strokeWidth);
  if (stroke <= 0 || stroke * 96 > 25_400) return 1;
  return Math.max(8, Math.floor(25_400 / (96 * stroke)) + 1);
}

/**
 * The drawing the v5 writer makes of a drawn line it writes in the box `transform`: in a box as tall as its stroke
 * (`drawingLineBox`), declared `drawingScale` times that box's size, when the box has no height and the stroke is
 * taller; otherwise undefined, and the drawing goes in `transform` at its own size, as before story E3-52.
 */
export function lineDrawing(
  transform: Transform,
  strokeWidth: Micrometres,
): { box: Transform; scale: number } | undefined {
  const box = drawingLineBox(transform, strokeWidth);
  return box.height === transform.height ? undefined : { box, scale: drawingScale(strokeWidth) };
}
