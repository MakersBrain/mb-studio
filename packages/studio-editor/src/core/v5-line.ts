// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The box of a line the SDK draws itself, between the model and v5 (story E3-52). Deleted with the carry in E3-25.
 *
 * A v5 file's line whose box has a height prints the box's diagonal when the SDK draws it, while the editor reads a
 * line as the segment across the middle of its box (`core/geometry/line-geometry.ts`). So the model holds such a line
 * as the line it prints, the diagonal, in a box of no height about the same centre (`diagonalLine`), as the converter
 * does (`tools/convert-v5`, mb-studio-sdk). The carry keeps the file's own box (`lineBox`, `core/v5-carry.ts`), with
 * the line the model read, so the writer writes the file's box while the line is as it was read: an unedited file
 * saves and prints byte for byte. Once the line is edited in any way, the writer writes the model's box, of no height,
 * which the SDK and the drawing print alike (`flatLineBox`, `drawingLineBox`).
 *
 * The adapter's calls into the Studio module take no carry (`moduleCarry`), so the preview, the direct print and the
 * exports draw such a line as the model holds it from the start: turned rather than along the box's diagonal, which
 * covers the same place with other dots, as the converted file will print. After any edit of the line, every route
 * prints it so.
 */
import type { LabelElement, Transform } from '../model/model.js';
import type { V5Carry, V5ElementCarry } from './v5-carry.js';
import { exactValue } from './v5-carry.js';
import { diagonalLine, flatLineBox } from './geometry/line-geometry.js';

/** The line as the carry compares it: all of it but its id, which duplicate and paste change. */
const compared = ({ id: _id, ...line }: LabelElement): Omit<LabelElement, 'id'> => line;

/**
 * A line the SDK printed itself, as the model holds it: the diagonal of its box, in a box of no height. When `carry`
 * is given and the box had a height, its entry keeps the file's box (`lineBox`). Any other element is returned as it
 * is. `element` is the line as the reader gives it to the model, so the carry compares the line the model holds.
 */
export function readNativeLine<T extends LabelElement>(element: T, carry: V5Carry | undefined): T {
  if (element.type !== 'line') return element;
  const transform = diagonalLine(element.transform);
  if (transform === element.transform) return element;
  const line = { ...element, transform };
  if (carry)
    carry.elements[element.id] = {
      ...carry.elements[element.id],
      lineBox: { value: structuredClone(compared(line)), exact: structuredClone(element.transform) },
    };
  return line;
}

/**
 * The box the writer gives a line the SDK draws itself: the file's while the line is as it was read (`lineBox`),
 * otherwise the model's box with no height, whose diagonal is the segment the canvas shows.
 */
export function nativeLineBox(element: LabelElement, entry: V5ElementCarry | undefined): Transform {
  return exactValue(entry?.lineBox, compared(element), flatLineBox(element.transform));
}
