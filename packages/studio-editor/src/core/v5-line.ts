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
 * centre, and the drawing declares a size at which the SDK draws a thin outline whole (`lineDrawing`), while the editor
 * state's line has no height; the reader reads such a line back as it was written (`drawnLineBox`). A drawn line of no
 * height that another writer saved in another box, such as its own box of no height with the drawing at that size,
 * gets an entry too, and keeps that box and drawing while unedited.
 */
import { activePage, withPageElements } from '../model/model.js';
import type { Id, LabelDocument, LabelElement, LineBox, ShapeElement, Transform } from '../model/model.js';
import type { Micrometres } from '../model/units.js';
import { RESOLVED_LABEL_DOCUMENT, resolutionStamp } from './continuous.js';
import { exactValue } from './v5-carry.js';
import { diagonalLine, flatLineBox, hasNoHeight, lineDrawing } from './geometry/line-geometry.js';

/**
 * The line as its box's entry compares it: what its print depends on, its kind, box, outline (paint, width, dash, cap
 * and join) and opacity. Its name, lock, visibility and constraints leave the print as it is.
 */
function compared(element: LabelElement): LineBox['line'] {
  const { type, transform, opacity } = element as ShapeElement;
  const stroke = 'stroke' in element ? element.stroke : undefined;
  return { type, transform, ...(stroke ? { stroke } : {}), ...(opacity === undefined ? {} : { opacity }) };
}

const sameBox = (a: Transform, b: Transform): boolean =>
  a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height && a.rotation === b.rotation;

/**
 * The box the v5 writer writes the drawing of a drawn line in when the line has no entry: the box of no height through
 * the middle of the model's box (`flatLineBox`), made as tall as its stroke (`lineDrawing`).
 */
function drawnBox(line: ShapeElement): Transform {
  const box = flatLineBox(line.transform);
  return lineDrawing(box, line.stroke?.width ?? 0)?.box ?? box;
}

/**
 * A line as the model holds it, read from a v5 file whose box for it is `file`: a line the SDK printed itself (`drawn`
 * false) as the diagonal of its box, in a box of no height; a drawn line as it is. `element` is the line as the reader
 * gives it to the model, in the file's box but for a drawn line the editor state holds with no height
 * (`drawnLineBox`), so the entry compares the line the model holds. When the line's box in the file is not the one the
 * writer would write for the model's line, `boxes` gets the file's box under its id: a box with a height, and the box
 * of a drawn line of no height that is not the box as tall as its stroke that the writer would draw it in, such as a
 * box of no height another writer drew it in. Any other element is returned as it is.
 */
export function readLine<T extends LabelElement>(
  element: T,
  drawn: boolean,
  boxes: Record<Id, LineBox>,
  file: Transform = element.transform,
): T {
  if (element.type !== 'line') return element;
  const entry = (line: LabelElement): LineBox => ({
    line: structuredClone(compared(line)),
    box: structuredClone(file),
  });
  if (hasNoHeight(element.transform)) {
    if (drawn && !sameBox(drawnBox(element as ShapeElement), file)) boxes[element.id] = entry(element);
    return element;
  }
  const line = drawn ? element : { ...element, transform: diagonalLine(element.transform) };
  boxes[element.id] = entry(line);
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

/** Whether the v5 writer writes `line` in its file's box, `entry` being its entry: while the line is as it was read. */
const keepsFileBox = (line: LabelElement, entry: LineBox | undefined): boolean =>
  exactValue(entry && { value: entry.line, exact: true }, compared(line), false);

/**
 * The box the v5 writer writes `line` in, `entry` being the line's entry in `LabelDocument.lineBoxes`: the file's while
 * the line is as it was read, otherwise the model's box with no height, whose middle the line crosses. A drawn line's
 * drawing is placed in that box, or in the box as tall as its stroke (`lineDrawing`) when the line is not in its file's
 * box (`linesInFileBoxes`).
 */
export function writtenLineBox(line: LabelElement, entry: LineBox | undefined): Transform {
  return keepsFileBox(line, entry) ? structuredClone(entry!.box) : flatLineBox(line.transform);
}

/**
 * The ids of the lines of `document` that the v5 writer writes in their file's box (`writtenLineBox`): a drawn one
 * among them keeps its drawing as the file had it, in that box at its own size.
 */
export const linesInFileBoxes = (document: LabelDocument): Set<Id> =>
  new Set(
    activePage(document)
      .elements.filter((element) => element.type === 'line' && keepsFileBox(element, document.lineBoxes?.[element.id]))
      .map((element) => element.id),
  );

/** `document` with each line in the box the v5 writer writes it in (`writtenLineBox`). */
export function writtenLines(document: LabelDocument): LabelDocument {
  const page = activePage(document);
  if (!page.elements.some((element) => element.type === 'line')) return document;
  const written = withPageElements(
    document,
    page.elements.map((element) =>
      element.type === 'line'
        ? { ...element, transform: writtenLineBox(element, document.lineBoxes?.[element.id]) }
        : element,
    ),
  );
  // A copy keeps the resolution stamp of a document resolved for output (`toV5Media`), which a spread drops.
  const stamp = resolutionStamp(document);
  if (stamp) Object.defineProperty(written, RESOLVED_LABEL_DOCUMENT, { value: stamp, enumerable: false });
  return written;
}
