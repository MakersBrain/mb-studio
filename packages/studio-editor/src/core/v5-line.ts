// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * A line's box between the model and v5 (story E3-52). Deleted with the carry in E3-25.
 *
 * A v5 file's line whose box has a height prints the box's diagonal when the SDK draws it, while the editor reads a
 * line as the segment across the middle of its box (`core/geometry/line-geometry.ts`). So the model holds such a line
 * as the line it prints, the diagonal, in a box of no height about the same centre (`diagonalLine`), as the converter
 * does (`tools/convert-v5`, mb-studio-sdk). A line the v5 writer drew, being dashed, dotted or capped, already prints
 * the segment across the middle of its box, and the model holds its box as the file does.
 *
 * The document keeps the file's box of each such line with the line as the model read it (`LabelDocument.lineBoxes`),
 * and the v5 writer writes that box while the line is as it was read, on every route: the save, the preview, the
 * print, the exports and the measurement of a fit-content label, which the engine worker runs on the document alone.
 * So an unedited file saves and prints byte for byte. Renaming, locking or hiding a line, or giving it a constraint,
 * leaves its print as it is, and its box with it. Once its box, outline (paint, width, dash, cap or join) or opacity
 * changes, the writer writes it with a box of no height through the middle of the box the model holds (`flatLineBox`),
 * drawn lines included: a line the SDK draws then prints the segment the canvas shows, and a drawn line prints where
 * it did. The drawing of a drawn line is cut to its element's box, so that box is as tall as the stroke, about the same
 * centre (`drawingLineBox`), while the editor state's line has no height; the reader reads such a line back as it was
 * written (`drawnLineBox`).
 */
import type { Id, LabelDocument, LabelElement, LineBox, ShapeElement, Transform } from '../model/model.js';
import type { Micrometres } from '../model/units.js';
import { exactValue } from './v5-carry.js';
import { diagonalLine, flatLineBox, hasNoHeight } from './geometry/line-geometry.js';

/**
 * The line as its box's entry compares it: what its print depends on, its kind, box, outline (paint, width, dash, cap
 * and join) and opacity. Its name, lock, visibility and constraints leave the print as it is.
 */
function compared(element: LabelElement): LineBox['line'] {
  const { type, transform, opacity } = element as ShapeElement;
  const stroke = 'stroke' in element ? element.stroke : undefined;
  return { type, transform, ...(stroke ? { stroke } : {}), ...(opacity === undefined ? {} : { opacity }) };
}

/**
 * A line as the model holds it, read from a v5 file whose box for it is `element.transform`: a line the SDK printed
 * itself (`drawn` false) as the diagonal of its box, in a box of no height; a drawn line as it is. When the line's box
 * in the file is not the one the writer would write for the model's line, `boxes` gets the file's box under its id.
 * Any other element is returned as it is. `element` is the line as the reader gives it to the model, so the entry
 * compares the line the model holds.
 */
export function readLine<T extends LabelElement>(element: T, drawn: boolean, boxes: Record<Id, LineBox>): T {
  if (element.type !== 'line' || hasNoHeight(element.transform)) return element;
  const line = drawn ? element : { ...element, transform: diagonalLine(element.transform) };
  boxes[element.id] = { line: structuredClone(compared(line)), box: structuredClone(element.transform) };
  return line;
}

/** `document` with `boxes` as its line boxes, when there are any. */
export const withLineBoxes = <T extends LabelDocument>(document: T, boxes: Record<Id, LineBox>): T =>
  Object.keys(boxes).length ? { ...document, lineBoxes: boxes } : document;

/**
 * The box of a drawn line read from its drawing's box `box`, whose editor state gives the line a box `stateHeight`
 * micrometres high: the drawing's box with no height (`flatLineBox`, which undoes `drawingLineBox`) when the editor
 * state's has none, as the writer wrote it, otherwise `box`, as the editors before story E3-52 wrote it.
 */
export function drawnLineBox(box: Transform, stateHeight: Micrometres): Transform {
  return hasNoHeight({ height: stateHeight }) ? flatLineBox(box) : box;
}

/**
 * The box the v5 writer writes `line` in, `entry` being the line's entry in `LabelDocument.lineBoxes`: the file's while
 * the line is as it was read, otherwise the model's box with no height, whose middle the line crosses. A drawn line's
 * drawing is placed in that box made as tall as its stroke (`drawingLineBox`).
 */
export function writtenLineBox(line: LabelElement, entry: LineBox | undefined): Transform {
  return exactValue(entry && { value: entry.line, exact: entry.box }, compared(line), flatLineBox(line.transform));
}

/** `document` with each line in the box the v5 writer writes it in (`writtenLineBox`). */
export function writtenLines(document: LabelDocument): LabelDocument {
  if (!document.elements.some((element) => element.type === 'line')) return document;
  return {
    ...document,
    elements: document.elements.map((element) =>
      element.type === 'line'
        ? { ...element, transform: writtenLineBox(element, document.lineBoxes?.[element.id]) }
        : element,
    ),
  };
}
