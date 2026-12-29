// SPDX-License-Identifier: AGPL-3.0-or-later
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as studioNode from '@makersbrain/studio-sdk/node';
import {
  copyElements,
  duplicateElements,
  EditorStore,
  emptyLayout,
  emptyLayoutCarry,
  emptyCarry,
  pasteElements,
  patchElement,
  setLocked,
  toSdkDocument,
  toThermalDocument,
  type LabelDocument,
  type LabelElement,
  type ShapeElement,
  type Transform,
  type V5Carry,
} from '../src/index.js';
import { moduleCarry } from '../src/core/v5-carry.js';
import { activePage, withPageElements } from '../src/model/model.js';
import { exportSvg } from '../src/formats/svg-export.js';
import { insertElement } from '../src/core/insert.js';
import { resizeElement, resizeElements } from '../src/core/commands.js';
import { drawnLinePlacement } from '../src/core/geometry/canvas-geometry.js';
import { drawingScale } from '../src/core/geometry/line-geometry.js';
import { engineDocument } from '../src/engine/engine-document.js';
import { printPages } from '../src/engine/module-engine.js';
import { type StudioSdkWasm } from '../src/engine/printer-sdk-adapter.js';
import { documentTexts } from '../src/engine/sdk-document.js';
import { studioMethods } from './helpers/studio-methods.js';
import { parseV5Document, serializeV5Document, storedV5Documents } from '../src/formats/v5-file.js';

/**
 * Story E3-52. A v5 file with one line the SDK draws itself, in a 12 by 12 mm box with a 0.3 mm outline: the line of
 * E3-11's review, which printed the box's diagonal (484 dots), and which the canvas showed near the top of its box.
 */
function file(transform: { x: number; y: number; width: number; height: number; rotationMillidegrees?: number }) {
  const value = {
    version: 5,
    name: 'A line',
    media: {
      width: 50000,
      height: 30000,
      unit: 'micrometre',
      dpi: 203,
      orientation: 'landscape',
      printableBounds: { x: 0, y: 0, width: 50000, height: 30000 },
      shape: 'rectangle',
      continuous: false,
      zones: [],
    },
    coordinateSystem: { unit: 'micrometre', origin: 'top-left', rounding: 'half-away-from-zero' },
    elements: [
      {
        id: 'line',
        type: 'line',
        transform: { rotationMillidegrees: 0, ...transform },
        zOrder: 0,
        visible: true,
        locked: false,
        groupId: null,
        constraints: null,
        strokeWidth: 300,
        strokeColor: '#000000',
      },
    ],
    resources: [],
    fields: [],
    extensions: {},
  };
  return JSON.stringify(value, null, 2) + '\n';
}

/** The file as the editor saves it: with its editor state, which a hand-written file lacks. */
async function saved(text: string) {
  const carry = emptyCarry();
  return serializeV5Document(parseV5Document(text, carry), carry);
}
async function open(transform = { x: 2000, y: 2000, width: 12000, height: 12000 }) {
  const text = await saved(file(transform));
  const carry = emptyCarry();
  return { text, document: parseV5Document(text, carry), carry };
}
/** The dots the module prints for `document` written with `carry`, and their count. */
function page(document: LabelDocument, carry: V5Carry) {
  const { pixels } = studioNode.renderMonoPage(JSON.stringify(toThermalDocument(document, carry)));
  const bits = Array.from(pixels);
  return { bits, black: bits.reduce((sum, byte) => sum + byte.toString(2).replaceAll('0', '').length, 0) };
}
/** What both routes print: the adapter's calls into the module, without the carry, and the saved file, with it. */
function routes(document: LabelDocument, carry: V5Carry) {
  expect(JSON.parse(studioNode.validateDocument(JSON.stringify(toSdkDocument(document, carry))))).toEqual([]);
  const module = page(document, moduleCarry());
  expect(page(document, carry).bits).toEqual(module.bits);
  return module.black;
}
const line = (document: LabelDocument, id = 'line') =>
  activePage(document).elements.find((element) => element.id === id) as ShapeElement;
/** The transform of `id` in the v5 file `document` saves as with `carry`. */
async function savedBox(document: LabelDocument, carry: V5Carry, id = 'line') {
  const value = JSON.parse(await serializeV5Document(document, carry)) as {
    elements: { id: string; transform: Record<string, number> }[];
  };
  return value.elements.find((element) => element.id === id)!.transform;
}
const moved = (transform: Transform, change: Partial<Transform>): Partial<LabelElement> => ({
  transform: { ...transform, ...change },
});

describe('a line whose box has a height (story E3-52)', () => {
  it('reads as the diagonal it prints, and keeps its bytes and its dots while unedited', async () => {
    const { text, document, carry } = await open();
    // 16.97 mm at 45 degrees about the box's centre (8, 8) mm, in a box of no height.
    expect(line(document).transform).toEqual({ x: -485, y: 7999, width: 16970, height: 2, rotation: 45000 });
    expect(document.lineBoxes?.line.box).toEqual({ x: 2000, y: 2000, width: 12000, height: 12000, rotation: 0 });
    expect(await serializeV5Document(document, carry)).toBe(text);
    // Both routes print the file's box, its diagonal, as before.
    expect(routes(document, carry)).toBe(484);
    // Without it, as once the line is edited, they print the line the model holds: the same place, other dots. Since
    // mb-studio-sdk#47 (E3-21b, decision 19) the turn keeps the end nearest the left edge: 390 dots, where it was 374.
    const { lineBoxes: _boxes, ...edited } = document;
    expect(routes(edited, carry)).toBe(390);
  });

  it.each([
    ['moved', (shape: ShapeElement) => moved(shape.transform, { x: shape.transform.x + 1000 })],
    ['lengthened', (shape: ShapeElement) => moved(shape.transform, { width: shape.transform.width + 2000 })],
    ['turned', (shape: ShapeElement) => moved(shape.transform, { rotation: 30000 })],
    ['given a height', (shape: ShapeElement) => moved(shape.transform, { y: shape.transform.y - 2499, height: 5000 })],
    ['outlined wider', (shape: ShapeElement) => ({ stroke: { ...shape.stroke!, width: 600 } })],
    [
      'coloured',
      (shape: ShapeElement) => ({ stroke: { ...shape.stroke!, paint: { type: 'solid', color: '#333333' } } }),
    ],
    ['dashed', (shape: ShapeElement) => ({ stroke: { ...shape.stroke!, dash: 'dashed' } })],
    ['given round caps', (shape: ShapeElement) => ({ stroke: { ...shape.stroke!, cap: 'round' } })],
    ['made translucent', () => ({ opacity: 600 })],
  ] as const)('prints the same dots on both routes once %s', async (_edit, change) => {
    const { document, carry } = await open();
    const edited = patchElement('line', change(line(document)) as Partial<LabelElement>).apply(document);
    // An edit: the line is no longer written in its file's box, 12 mm high, but in a box of no height or, drawn, in a
    // box as tall as its outline, at most 0.6 mm.
    expect((await savedBox(edited, carry)).height).toBeLessThanOrEqual(600);
    const black = routes(edited, carry);
    expect(black).toBeGreaterThan(100);
    // Saved and reopened, the line is where it was, and prints the same.
    const text = await serializeV5Document(edited, carry);
    const again = emptyCarry();
    const reopened = parseV5Document(text, again);
    const { y, height, ...rest } = line(edited).transform;
    const { y: y2, height: height2, ...rest2 } = line(reopened).transform;
    expect(rest2).toEqual(rest);
    expect(2 * y2 + height2).toBe(2 * y + height);
    expect(page(reopened, again).bits).toEqual(page(edited, carry).bits);
  });

  it.each([
    ['renamed', patchElement('line', { name: 'Rule' })],
    ['locked', setLocked(['line'], true)],
    ['given a constraint', patchElement('line', { constraints: { preserveAspect: true } })],
  ] as const)('keeps its box and its dots once %s, which leaves its print as it is', async (_change, command) => {
    const { document, carry } = await open();
    const changed = command.apply(document);
    expect(await savedBox(changed, carry)).toEqual({
      x: 2000,
      y: 2000,
      width: 12000,
      height: 12000,
      rotationMillidegrees: 0,
    });
    expect(routes(changed, carry)).toBe(484);
    // Saved and reopened, it is the same diagonal, with the file's box.
    const again = emptyCarry();
    const reopened = parseV5Document(await serializeV5Document(changed, carry), again);
    expect(line(reopened).transform).toEqual(line(document).transform);
    expect(reopened.lineBoxes).toEqual(document.lineBoxes);
    expect(routes(reopened, again)).toBe(484);
  });

  it('writes a line the SDK draws itself in a box of no height once edited, and a drawn one in a box as tall as its outline', async () => {
    const { document, carry } = await open();
    const shape = line(document);
    const native = patchElement('line', moved(shape.transform, { x: shape.transform.x + 1000 })).apply(document);
    expect(await savedBox(native, carry)).toEqual({
      x: 515,
      y: 7999,
      width: 16970,
      height: 2,
      rotationMillidegrees: 45000,
    });
    // The diagonal drawn turned about its middle, a millimetre to the right: no longer the box's diagonal.
    expect(routes(native, carry)).toBe(390);
    const dashed = patchElement('line', { stroke: { ...shape.stroke!, dash: 'dashed' } }).apply(document);
    // The 0.3 mm outline, about the same centre; the drawing is cut to this box.
    expect(await savedBox(dashed, carry)).toEqual({
      x: -485,
      y: 7850,
      width: 16970,
      height: 300,
      rotationMillidegrees: 45000,
    });
    // The whole 0.3 mm outline, dashed, where a box of no height would cut the drawing to a one-dot row. Since
    // mb-studio-sdk#47 (E3-21b, decision 19) the turn keeps the dashes past the left edge before it: 187, where it was 178.
    expect(routes(dashed, carry)).toBe(187);
  });

  it('saves its bytes again after undo, and the edit after redo', async () => {
    const { text, document, carry } = await open();
    const editor = new EditorStore(document, carry);
    editor.execute(patchElement('line', moved(line(document).transform, { rotation: 10000 })));
    expect(await serializeV5Document(editor.document, editor.carry)).not.toBe(text);
    const black = routes(editor.document, editor.carry);
    editor.undo();
    expect(await serializeV5Document(editor.document, editor.carry)).toBe(text);
    expect(page(editor.document, editor.carry).black).toBe(484);
    editor.redo();
    expect(routes(editor.document, editor.carry)).toBe(black);
  });

  it('gives a duplicate and a pasted copy the line they print, and the original keeps its bytes', async () => {
    const { text, document, carry } = await open();
    const editor = new EditorStore(document, carry);
    editor.execute(duplicateElements(['line']));
    const copy = activePage(editor.document).elements[1].id;
    // A millimetre right and down, in a box of no height.
    expect(await savedBox(editor.document, editor.carry, copy)).toEqual({
      x: 515,
      y: 8999,
      width: 16970,
      height: 2,
      rotationMillidegrees: 45000,
    });
    // Pasted in place, the copy is renamed, an edit: it is written as the line it prints too.
    copyElements(editor.document, ['line'], editor.carry);
    const {
      elements: [pasted],
    } = pasteElements({ x: 0, y: 0 }, editor.carry);
    const withPaste = withPageElements(editor.document, [...activePage(editor.document).elements, pasted]);
    expect(await savedBox(withPaste, editor.carry, pasted.id)).toEqual({
      x: -485,
      y: 7999,
      width: 16970,
      height: 2,
      rotationMillidegrees: 45000,
    });
    routes(withPageElements(withPaste, activePage(withPaste).elements.slice(1)), editor.carry);
    expect(await savedBox(withPaste, editor.carry)).toEqual(await savedBox(document, carry));
    expect(await serializeV5Document(document, carry)).toBe(text);
  });

  it('keeps its box in the empty layout a template is saved from, which prints it as the file did', async () => {
    const { document, carry } = await open();
    const layout = emptyLayout(document);
    expect(layout.lineBoxes).toEqual(document.lineBoxes);
    expect(layout.lineBoxes).not.toBe(document.lineBoxes);
    const layoutCarry = emptyLayoutCarry(layout, carry);
    expect(await savedBox(layout, layoutCarry)).toEqual(await savedBox(document, carry));
    expect(routes(layout, layoutCarry)).toBe(484);
  });

  it('is exported to SVG along the diagonal of its box, where it prints, as the canvas draws it', async () => {
    const { document } = await open();
    const svg = new TextDecoder().decode(await exportSvg(document));
    const number = '(-?[\\d.]+)';
    const [angle, cx, cy] = new RegExp(`rotate\\(${number} ${number} ${number}\\)`).exec(svg)!.slice(1).map(Number);
    const ends = new RegExp(`<line x1="${number}" y1="${number}" x2="${number}" y2="${number}"`).exec(svg)!;
    const [x1, y1, x2, y2] = ends.slice(1).map(Number);
    const turned = (x: number, y: number) => {
      const radians = (angle * Math.PI) / 180;
      return [
        cx + (x - cx) * Math.cos(radians) - (y - cy) * Math.sin(radians),
        cy + (x - cx) * Math.sin(radians) + (y - cy) * Math.cos(radians),
      ];
    };
    // From the box's corner (2, 2) mm to (14, 14) mm, where it drew (2, 8) to (14, 8) mm before.
    for (const [value, expected] of [
      [turned(x1, y1), [2, 2]],
      [turned(x2, y2), [14, 14]],
    ])
      for (const axis of [0, 1]) expect(value[axis]).toBeCloseTo(expected[axis], 3);
  });

  it('is read so from a browser entry stored before E3-07', async () => {
    const { text, document } = await open();
    const stored = storedV5Documents.decode(JSON.parse(text));
    expect(stored.document).toEqual(document);
    expect(await serializeV5Document(stored.document, stored.carry)).toBe(text);
  });

  it('keeps a line from the line tool before E3-52, in a 0.5 mm box, where it printed', async () => {
    // 20 mm long, drawn level: the SDK printed it 0.5 mm lower at its end than at its start.
    const { text, document, carry } = await open({ x: 5000, y: 9750, width: 20000, height: 500 });
    expect(line(document).transform).toEqual({ x: 4997, y: 9999, width: 20006, height: 2, rotation: 1432 });
    expect(await serializeV5Document(document, carry)).toBe(text);
    expect(routes(document, carry)).toBeGreaterThan(0);
  });
});

/**
 * Story E3-21b, decision 19 of the E3 stories: the review line of E3-52 once edited, as the model holds it (a 16.97 mm
 * line at 45 degrees in a box of no height), through the editor's print: `engineDocument`, then the engine's page of a
 * print (`printPages`, `renderMonoPageV6`), at 203 dpi; and its measure through the adapter. Figures in dots, from the
 * top left, and in millimetres, a dot being 25.4 / 203 mm.
 */
describe("the review line through the editor's print (story E3-21b)", () => {
  const studio = studioNode as unknown as StudioSdkWasm;
  const DOT_MM = 25.4 / 203;
  /** The dots of `document`'s print page, as `[column, row]`, row by row. */
  async function dots(document: LabelDocument) {
    const [page] = printPages(studio, { documents: [engineDocument(document, await documentTexts(document))] });
    const stride = Math.ceil(page.width / 8);
    const found: [number, number][] = [];
    for (let row = 0; row < page.height; row++)
      for (let column = 0; column < page.width; column++)
        if (page.pixels[row * stride + (column >> 3)] & (0x80 >> (column & 7))) found.push([column, row]);
    return found;
  }
  /** A dot's top or left edge in millimetres, in whole micrometres cut down, as the measure and decision 19 give it. */
  const mm = (dot: number) => Math.floor(dot * DOT_MM * 1000) / 1000;
  /** What the criterion reads of the line's print and measure. */
  async function figures() {
    const { document } = await open();
    const { lineBoxes: _boxes, ...edited } = document;
    const printed = await dots(edited);
    const [firstColumn, firstRow] = printed[0];
    const inkLeft = Math.min(...printed.map(([column]) => column));
    // The same line 1 mm to the right.
    const shape = line(edited);
    const moved = patchElement('line', { transform: { ...shape.transform, x: shape.transform.x + 1000 } }).apply(
      edited,
    );
    const movedDots = await dots(moved);
    const measured = (await studioMethods(studio).measure(edited)).elements.find(
      (element) => element.sourceElementId === 'line',
    )!;
    return {
      dots: printed.length,
      firstRow,
      firstRowStart: [mm(firstColumn), mm(firstRow)],
      inkStart: [mm(inkLeft), mm(firstRow)],
      measureStart: [Number(measured.bounds.x.toFixed(3)), Number(measured.bounds.y.toFixed(3))],
      movedEightLeft: JSON.stringify(movedDots.map(([column, row]) => [column - 8, row])) === JSON.stringify(printed),
    };
  }

  // mb-studio-sdk#47 draws a rotated v5 part whole. Before it, at 499590d, the turn lost the end nearest the left
  // edge: 374 dots, whose first row, row 19, started at (2.377, 2.377) mm and whose ink started at (2.252, 2.377) mm.
  it('prints its top-left end where the canvas shows it, 390 dots, as the same line 1 mm right (decision 19)', async () => {
    expect(await figures()).toEqual({
      dots: 390,
      // Its first row, row 15, starts at dot 15, (1.876, 1.876) mm, where the canvas's drawing starts.
      firstRow: 15,
      firstRowStart: [1.876, 1.876],
      // v5's square brush, 3 dots wide for 0.3 mm, reaches one dot further left in row 16.
      inkStart: [1.751, 1.876],
      measureStart: [1.751, 1.876],
      movedEightLeft: true,
    });
  });
});

describe('a line the editor makes (story E3-52)', () => {
  it('has a box of no height across the segment drawn, which both routes print', async () => {
    const placed = drawnLinePlacement({ x: 5, y: 10 }, { x: 25, y: 10 });
    expect(placed).toEqual({ at: { x: 5, y: 9.999 }, size: { width: 20, height: 0.002 }, rotation: 0 });
    const { document, carry } = await open();
    const editor = new EditorStore(withPageElements(document, []), carry);
    const drawn = insertElement(editor, 'line', placed);
    expect(drawn.transform).toEqual({ x: 5000, y: 9999, width: 20000, height: 2, rotation: 0 });
    const inserted = insertElement(editor, 'line');
    expect([inserted.transform.width, inserted.transform.height]).toEqual([12000, 2]);
    // 20 mm by the 0.3 mm outline of the tool's defaults, on both routes, dashed or not.
    const black = routes(editor.document, editor.carry);
    expect(black).toBeGreaterThan(0);
    editor.execute(patchElement(drawn.id, { stroke: { ...(drawn as ShapeElement).stroke!, dash: 'dashed' } }));
    expect(routes(editor.document, editor.carry)).toBeGreaterThan(0);
    expect(await savedBox(editor.document, editor.carry, drawn.id)).toMatchObject({
      height: (drawn as ShapeElement).stroke!.width,
    });
  });
});

/** The rows the module prints for `document` written with `carry` that hold a dot, each with its bytes. */
function inkedRows(document: LabelDocument, carry: V5Carry) {
  return pageRows(studioNode.renderMonoPage(JSON.stringify(toThermalDocument(document, carry))));
}
/** The inked rows of a mono page, as `inkedRows` gives them. */
function pageRows({ width, height, pixels }: { width: number; height: number; pixels: Uint8Array }) {
  const stride = Math.ceil(width / 8);
  const rows = new Map<number, string>();
  for (let row = 0; row < height; row++) {
    const bytes = pixels.slice(row * stride, (row + 1) * stride);
    if (bytes.some((byte) => byte)) rows.set(row, Buffer.from(bytes).toString('hex'));
  }
  return rows;
}
/** The editor state's line and the drawing element of `id` in the v5 file `text`. */
function drawnParts(text: string, id = 'line') {
  const value = JSON.parse(text) as {
    elements: { id: string; type: string; transform: Record<string, number> }[];
    extensions: Record<string, { elements: Record<string, { fallback: { transform: Record<string, number> } }> }>;
  };
  return {
    fallback: value.extensions['makersbrain.editor:state'].elements[id].fallback.transform,
    drawing: value.elements.find((element) => element.id === id)!,
  };
}

/**
 * A file an editor before E3-52 saved with a drawn line in the 12 by 12 mm box: the line of `open` with `stroke`, which
 * printed across the middle of its box, as the editor state and its drawing both held that box.
 */
async function openDrawn(stroke: Partial<NonNullable<ShapeElement['stroke']>>) {
  const { document } = await open();
  const shape = line(document);
  const drawn: ShapeElement = {
    ...shape,
    transform: { x: 2000, y: 2000, width: 12000, height: 12000, rotation: 0 },
    stroke: { ...shape.stroke!, ...stroke },
  };
  const read = { type: drawn.type, transform: drawn.transform, stroke: drawn.stroke };
  const text = await serializeV5Document(
    { ...withPageElements(document, [drawn]), lineBoxes: { line: { line: read, box: drawn.transform } } },
    emptyCarry(),
  );
  const carry = emptyCarry();
  return { text, document: parseV5Document(text, carry), carry };
}

describe('a drawn line whose box has a height (story E3-52, amended by E4 decision 4)', () => {
  it.each([
    ['dashed', { dash: 'dashed' }],
    ['dotted', { dash: 'dotted' }],
    ['round-capped', { cap: 'round' }],
    ['square-capped', { cap: 'square' }],
  ] as const)(
    'keeps its box while unedited or renamed and, %s, saves with a box of no height through its middle once moved, printing its rows there',
    async (_kind, stroke) => {
      const { text, document, carry } = await openDrawn(stroke);
      const box = { x: 2000, y: 2000, width: 12000, height: 12000, rotation: 0 };
      expect(drawnParts(text).drawing.type).toBe('svg');
      expect(line(document).transform).toEqual(box);
      expect(document.lineBoxes?.line.box).toEqual(box);
      expect(await serializeV5Document(document, carry)).toBe(text);
      const unedited = inkedRows(document, carry);
      expect(routes(document, carry)).toBeGreaterThan(100);
      // Renamed, it keeps its box and its print.
      const renamed = patchElement('line', { name: 'Rule' }).apply(document);
      expect(drawnParts(await serializeV5Document(renamed, carry)).drawing.transform).toEqual(
        drawnParts(text).drawing.transform,
      );
      expect(inkedRows(renamed, carry)).toEqual(unedited);
      // Moved a millimetre right, eight dots at 203 dpi, an edit.
      const edited = patchElement('line', moved(box, { x: 3000 })).apply(document);
      const saved = await serializeV5Document(edited, carry);
      const { fallback, drawing } = drawnParts(saved);
      // The line: 12 mm long through the middle of its old box, at (3, 8) mm, with no height.
      expect(fallback).toEqual({ x: 3, y: 7.999, width: 12, height: 0.002, rotation: 0 });
      // Its drawing as tall as the 0.3 mm outline about the same centre, since v5 cuts a drawing to its box.
      expect(drawing.transform).toEqual({ x: 3000, y: 7850, width: 12000, height: 300, rotationMillidegrees: 0 });
      routes(edited, carry);
      // Where it printed, eight dots right: rows 63 and 64, dot for dot, the 0.3 mm outline's 2.4 dots, and no other
      // row. Scaled into its 12 mm box, the drawing also printed rows 65 and 67, below the outline; drawn in the
      // outline's box, it no longer does.
      const printed = inkedRows(edited, carry);
      expect([...printed.keys()]).toEqual([63, 64]);
      expect([...unedited.keys()]).toEqual([63, 64, 65, 67]);
      const right = (bytes: string) => `00${bytes.slice(0, -2)}`;
      for (const [row, bytes] of printed) expect(bytes, `row ${row}`).toBe(right(unedited.get(row)!));
      // Reopened, it has no height and saves the same bytes.
      const again = emptyCarry();
      const reopened = parseV5Document(saved, again);
      expect(line(reopened).transform).toEqual({ x: 3000, y: 7999, width: 12000, height: 2, rotation: 0 });
      expect(reopened.lineBoxes).toBeUndefined();
      expect(await serializeV5Document(reopened, again)).toBe(saved);
      expect(inkedRows(reopened, again)).toEqual(printed);
    },
  );

  /** The dots of a row `inkedRows` gives. */
  const dots = (bytes: string) =>
    [...Buffer.from(bytes, 'hex')].reduce((sum, byte) => sum + byte.toString(2).replaceAll('0', '').length, 0);
  const DOT = 25400 / 203;
  it.each([
    [100, 'dashed', { dash: 'dashed' }, { 64: 62 }],
    [100, 'round-capped', { cap: 'round' }, { 64: 96 }],
    [150, 'dashed', { dash: 'dashed' }, { 64: 62 }],
    [150, 'round-capped', { cap: 'round' }, { 64: 96 }],
    [200, 'dashed', { dash: 'dashed' }, { 63: 65, 64: 62 }],
    [200, 'round-capped', { cap: 'round' }, { 63: 96, 64: 96 }],
    [250, 'dashed', { dash: 'dashed' }, { 63: 65, 64: 62 }],
    [250, 'round-capped', { cap: 'round' }, { 63: 96, 64: 96 }],
  ] as const)(
    'prints whole rows where the SDK places a %s µm outline, %s, once moved',
    async (width, _kind, stroke, expected) => {
      const { document, carry } = await openDrawn({ ...stroke, width });
      const unedited = inkedRows(document, carry);
      const box = { x: 2000, y: 2000, width: 12000, height: 12000, rotation: 0 };
      const edited = patchElement('line', moved(box, { x: 3000 })).apply(document);
      const saved = await serializeV5Document(edited, carry);
      // The drawing as tall as the outline, which it declares 8 times its size, for the SDK's 96 dpi raster to hold
      // the outline whole rather than as a hairline, which printed nothing.
      expect(drawnParts(saved).drawing.transform).toMatchObject({ y: 8000 - width / 2, height: width });
      expect(drawingScale(width)).toBe(8);
      routes(edited, carry);
      const printed = inkedRows(edited, carry);
      // Each row whole: the line's dots across its 12 mm, dashed or not.
      expect(Object.fromEntries([...printed].map(([row, bytes]) => [row, dots(bytes)]))).toEqual(expected);
      // The rows of the outline's box where the SDK places it, rounding its centre to a dot as for a solid line, so a
      // row may lie a dot from the outline at another place. Here each is a row the outline, from 8 - width / 2 to
      // 8 + width / 2 mm, covers; scaled into its 12 mm box, the drawing printed rows below it.
      const covered = (row: number) => row * DOT < 8000 + width / 2 && (row + 1) * DOT > 8000 - width / 2;
      expect([...printed.keys()].every(covered)).toBe(true);
      expect([...unedited.keys()].some((row) => !covered(row))).toBe(true);
    },
  );

  it('declares its drawing at its own size once its outline is wider than a 96 dpi pixel', () => {
    expect([0, 30, 33, 34, 100, 264, 265, 300, 600].map(drawingScale)).toEqual([1, 9, 9, 8, 8, 8, 1, 1, 1]);
  });
});

/**
 * Files the editor before E3-52 (main at 3d2f412) saved with a dashed or round-capped drawn line in a box of no height,
 * 2 µm or, for `w200-h1-dashed`, 1 µm high, its drawing that size: 0.03, 0.1, 0.2 and 0.3 mm wide. Each with what that
 * editor's module printed, the SHA-256 of the page's pixels to 16 hexadecimal digits and the dots of each inked row: the
 * thinner four nothing, the SDK's 96 dpi raster of so thin a box losing the outline, and the 0.3 mm line row 64. Last,
 * the dots of each row each prints once moved a millimetre right, by today's rules.
 */
const here = dirname(fileURLToPath(import.meta.url));
const FLAT_LINES = [
  ['w30-h2-dashed', 30, 'ff6698a6e831ffcf', {}, { 64: 63 }],
  ['w100-h2-dashed', 100, 'ff6698a6e831ffcf', {}, { 64: 62 }],
  ['w100-h2-round', 100, 'ff6698a6e831ffcf', {}, { 64: 96 }],
  ['w200-h1-dashed', 200, 'ff6698a6e831ffcf', {}, { 63: 65, 64: 62 }],
  ['w300-h2-dashed', 300, 'c2cf4d20301b9cbe', { 64: 31 }, { 63: 65, 64: 61 }],
] as const;

describe('a drawn line of no height that another writer saved (story E3-52)', () => {
  /**
   * The outputs' print since E3-21: the page `renderMonoPageV6` draws from the document sent as v6, as the engine
   * renders a print's pages where it plans them (`printPages`, story E3-21b).
   */
  const print = async (document: LabelDocument) =>
    printPages(studioNode as unknown as StudioSdkWasm, {
      documents: [engineDocument(document, await documentTexts(document))],
    });
  const DOT = 25400 / 203;
  const dots = (bytes: string) =>
    [...Buffer.from(bytes, 'hex')].reduce((sum, byte) => sum + byte.toString(2).replaceAll('0', '').length, 0);
  const rowDots = (rows: Map<number, string>) =>
    Object.fromEntries([...rows].map(([row, bytes]) => [row, dots(bytes)]));

  it.each(FLAT_LINES)(
    'keeps its box, its drawing, its bytes and its v5 save’s print while unedited, %s, and prints its outline through v6 and once moved',
    async (name, width, printed, rows, edits) => {
      const text = readFileSync(resolve(here, `fixtures/flat-drawn-lines/${name}.mbs.json`), 'utf8');
      const file = JSON.parse(text) as { elements: unknown[]; resources: unknown[] };
      const carry = emptyCarry();
      const document = parseV5Document(text, carry);
      const box = { x: 2000, y: 7999, width: 12000, height: name.includes('-h1-') ? 1 : 2, rotation: 0 };
      expect(line(document).transform).toEqual(box);
      // The writer would draw it in a box as tall as its outline, so the document keeps the file's box.
      expect(document.lineBoxes?.line.box).toEqual(box);
      expect(await serializeV5Document(document, carry)).toBe(text);
      // The v5 save path (`toThermalDocument`) prints what that editor printed: the module receives the file's drawing
      // in the file's box.
      const thermal = toThermalDocument(document, carry);
      expect(thermal.elements).toEqual(file.elements);
      expect(thermal.resources).toEqual(file.resources);
      routes(document, carry);
      const { pixels } = studioNode.renderMonoPage(JSON.stringify(thermal));
      expect(createHash('sha256').update(pixels).digest('hex').slice(0, 16)).toBe(printed);
      expect(rowDots(inkedRows(document, carry))).toEqual(rows);
      // The outputs send v6 since E3-21, which has no place for the file's box (decision 17 of the E3 stories): the
      // print draws the line's outline, inking only rows the outline, from its middle less to more half its width,
      // covers, and at least one.
      const [page] = await print(document);
      const middle = box.y + box.height / 2;
      const covered = (row: number) => row * DOT < middle + width / 2 && (row + 1) * DOT > middle - width / 2;
      const v6 = [...pageRows(page).keys()];
      expect(v6.length, name).toBeGreaterThan(0);
      expect(
        v6.filter((row) => !covered(row)),
        name,
      ).toEqual([]);
      // Renamed, it is as it was.
      const renamed = patchElement('line', { name: 'Rule' }).apply(document);
      expect(await serializeV5Document(renamed, carry)).toContain(`"resource": "thermal-svg-line"`);
      expect(rowDots(inkedRows(renamed, carry))).toEqual(rows);
      // Moved a millimetre right, an edit, its drawing goes in a box as tall as its outline, and prints whole rows.
      const edited = patchElement('line', moved(box, { x: 3000 })).apply(document);
      const saved = await serializeV5Document(edited, carry);
      expect(drawnParts(saved).drawing.transform).toMatchObject({ x: 3000, height: width + (box.height % 2) });
      routes(edited, carry);
      expect(rowDots(inkedRows(edited, carry))).toEqual(edits);
      // Reopened, it saves the same bytes, with no entry.
      const again = emptyCarry();
      const reopened = parseV5Document(saved, again);
      expect(reopened.lineBoxes).toBeUndefined();
      expect(await serializeV5Document(reopened, again)).toBe(saved);
    },
  );
});

describe('resizing a line (story E3-52)', () => {
  const level = { x: 5000, y: 9999, width: 20000, height: 2, rotation: 0 };
  async function withLine() {
    const { document } = await open();
    const rule: ShapeElement = { ...line(document), id: 'rule', transform: level };
    const box: ShapeElement = {
      ...line(document),
      id: 'box',
      type: 'rectangle',
      transform: { x: 5000, y: 20000, width: 10000, height: 5000, rotation: 0 },
    };
    const { lineBoxes: _boxes, ...rest } = document;
    return withPageElements(rest as LabelDocument, [rule, box]);
  }

  it('keeps its height, on its row, resized alone through the selection box', async () => {
    const document = resizeElements(['rule'], { x: 5, y: 9.999, width: 40, height: 0.002 }).apply(await withLine());
    expect(line(document, 'rule').transform).toEqual({ ...level, width: 40000 });
  });

  it('keeps its height about its scaled middle, resized with other elements', async () => {
    // The selection runs from 9.999 to 25 mm; twice as tall from the same top, the line's middle at 10 mm stays 0.001
    // mm below the top, twice as far.
    const document = resizeElements(['rule', 'box'], { x: 5, y: 9.999, width: 20, height: 30.002 }).apply(
      await withLine(),
    );
    expect(line(document, 'rule').transform).toEqual({ ...level, y: 10000, width: 20000 });
    expect(line(document, 'box').transform).toEqual({ x: 5000, y: 30001, width: 10000, height: 10000, rotation: 0 });
  });

  it('takes only the width it is given, and stays on its row', async () => {
    const document = resizeElement('rule', { width: 30, height: 0.002 }).apply(await withLine());
    expect(line(document, 'rule').transform).toEqual({ ...level, width: 30000 });
    const taller = resizeElement('rule', { width: 30, height: 4.002 }).apply(await withLine());
    expect(line(taller, 'rule').transform).toEqual({ ...level, width: 30000 });
    // A drawn line of an older file, across the middle of its 12 mm box, stays there given a box of no height.
    const { document: drawn } = await openDrawn({ dash: 'dashed' });
    const box = { x: 2000, y: 2000, width: 12000, height: 12000, rotation: 0 };
    expect(line(resizeElement('line', { width: 20, height: 0.002 }).apply(drawn)).transform).toEqual({
      ...box,
      width: 20000,
    });
  });
});
