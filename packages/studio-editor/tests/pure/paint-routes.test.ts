// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as studioNode from '@makersbrain/studio-sdk/node';
import { toSdkDocument, toThermalDocument } from '../../src/engine/sdk-document.js';
import { emptyCarry, moduleCarry, type V5Carry } from '../../src/core/v5-carry.js';
import { patchElement } from '../../src/core/commands.js';
import { booleanElements } from '../../src/core/geometry/boolean-operations.js';
import { solidPaint, strokeWith } from '../../src/core/paint.js';
import { heldFill, heldStrokeWidth, keepRemovedFill } from '../../src/core/v5-paint.js';
import {
  withPageElements,
  activePage,
  defaultDocument,
  type LabelDocument,
  type LabelElement,
  type RectangleElement,
  type ShapeElement,
} from '../../src/model/model.js';
import { transformFromMm } from '../../src/model/units.js';
import { parseV5Document, serializeV5Document } from '../../src/formats/v5-file.js';

/**
 * A v5 file as the build before story E3-11 saved it: filled shapes without an outline colour (A `#cccccc` 0.3 mm,
 * B `silver` 0.5 mm, F an ellipse `rgb(200, 200, 200)` 0.3 mm), one with a black outline (C), unfilled ones (D, G) and
 * a rounded one (E). v5 printed no outline on A, B and F.
 */
const file = readFileSync(new URL('../fixtures/older-paints.mbs.json', import.meta.url), 'utf8');

function open() {
  const carry = emptyCarry();
  return { document: parseV5Document(file, carry), carry };
}
/** The dots the printer module prints for `document` written with `carry`; it throws when it refuses the document. */
const page = (document: LabelDocument, carry: V5Carry) =>
  Array.from(studioNode.renderMonoPage(JSON.stringify(toThermalDocument(document, carry))).pixels);
/** The errors of the module's check of the document the adapter validates, prints and exports with. */
const errors = (document: LabelDocument, carry: V5Carry) =>
  JSON.parse(studioNode.validateDocument(JSON.stringify(toSdkDocument(document, carry)))) as string[];
/**
 * What the two routes print: the adapter's calls into the module, written without the carry (`moduleCarry`), and the
 * file the editor saves, written with it. Both must print the same, and the module must accept both.
 */
function routes(document: LabelDocument, carry: V5Carry) {
  expect(errors(document, moduleCarry())).toEqual([]);
  expect(errors(document, carry)).toEqual([]);
  const module = page(document, moduleCarry());
  expect(page(document, carry)).toEqual(module);
  return module;
}
const without = (document: LabelDocument, id: string): LabelDocument =>
  withPageElements(
    document,
    activePage(document).elements.filter((element) => element.id !== id),
  );
const shape = (document: LabelDocument, id: string) =>
  activePage(document).elements.find((element) => element.id === id) as ShapeElement;
/** The drawing the module receives for element `id`, as text. */
function drawing(document: LabelDocument, carry: V5Carry, id: string): string {
  const thermal = toThermalDocument(document, carry) as unknown as {
    resources: { id: string; dataBase64: string }[];
  };
  const resource = thermal.resources.find((candidate) => candidate.id === `thermal-svg-${id}`);
  return resource ? atob(resource.dataBase64) : '';
}

describe('an older file whose filled shapes printed no outline (story E3-11)', () => {
  const filled = [
    ['filled-plain', 300],
    ['filled-named', 500],
    ['filled-ellipse', 300],
  ] as const;

  it('saves its bytes and prints the same on both routes while unedited', async () => {
    const { document, carry } = open();
    expect(await serializeV5Document(document, carry)).toBe(file);
    routes(document, carry);
    // The model holds what printed: a fill, no outline; the carry keeps the width the file held.
    for (const [id, width] of filled) {
      expect(shape(document, id).stroke).toBeUndefined();
      expect(shape(document, id).fill?.type).toBe('solid');
      expect(heldStrokeWidth(shape(document, id), carry.elements[id])).toBe(width);
    }
    expect(shape(document, 'filled-outline').stroke).toEqual({ paint: solidPaint('#000000'), width: 300 });
  });

  it.each(filled)('prints nothing for %s once unticked, on both routes, and after saving and reopening', async (id) => {
    const { document, carry } = open();
    const unticked = patchElement(id, { fill: undefined } as Partial<LabelElement>).apply(document);
    expect(routes(unticked, carry)).toEqual(page(without(document, id), carry));
    // The shape is drawn, a drawing of nothing, since v5 refuses an unfilled shape without an outline.
    expect(drawing(unticked, carry, id)).toContain('fill="none" stroke="black" stroke-width="0"');
    const reopenedCarry = emptyCarry();
    const reopened = parseV5Document(await serializeV5Document(unticked, carry), reopenedCarry);
    expect(shape(reopened, id)).toMatchObject({ visible: true });
    expect(shape(reopened, id).fill).toBeUndefined();
    expect(shape(reopened, id).stroke).toBeUndefined();
    expect(routes(reopened, reopenedCarry)).toEqual(page(without(document, id), carry));
  });

  it('keeps the fill Filled removed beside the document, and writes it in no file', async () => {
    const { document, carry } = open();
    const unticked = patchElement('filled-plain', { fill: undefined } as Partial<LabelElement>).apply(document);
    const saved = await serializeV5Document(unticked, carry);
    keepRemovedFill(carry, shape(document, 'filled-plain'));
    expect(heldFill(shape(unticked, 'filled-plain'), carry.elements['filled-plain'])).toEqual(solidPaint('#cccccc'));
    expect(await serializeV5Document(unticked, carry)).toBe(saved);
    expect(saved).not.toContain('removedFill');
  });

  it.each(filled.slice(0, 2))('draws %s with rounded corners without an outline, on both routes', (id) => {
    const { document, carry } = open();
    const rounded = patchElement(id, { cornerRadius: 1000 } as Partial<LabelElement>).apply(document);
    routes(rounded, carry);
    // The saved file keeps the colour's text (`silver`), the module input its hex: both draw no outline.
    expect(drawing(rounded, carry, id)).toContain('stroke-width="0"');
    expect(drawing(rounded, moduleCarry(), id)).toContain('stroke-width="0"');
  });

  it('keeps no outline in a union whose first shape had none, on both routes', () => {
    for (const [id] of filled) {
      const { document, carry } = open();
      const command = booleanElements([id, 'other'], 'union');
      const united = command.apply(document);
      const result = activePage(united).elements.find(
        (element) => !activePage(document).elements.some((old) => old.id === element.id),
      );
      expect((result as unknown as ShapeElement).stroke).toBeUndefined();
      routes(united, carry);
    }
  });

  it.each(filled)('gives %s an outline as wide as the file held when a stroke setting is chosen', (id, width) => {
    const { document, carry } = open();
    const element = shape(document, id);
    const stroke = strokeWith(element, { paint: solidPaint('#ff0000') }, heldStrokeWidth(element, carry.elements[id])!);
    expect(stroke).toEqual({ paint: solidPaint('#ff0000'), width });
    const edited = patchElement(id, { stroke } as Partial<LabelElement>).apply(document);
    routes(edited, carry);
    const written = toSdkDocument(edited, moduleCarry()).elements.find((candidate) => candidate.id === id);
    expect(written).toMatchObject({ strokeWidth: width, strokeColor: '#ff0000', fill: true });
    // With an outline of its own, the shape has no held width any more, though the carry keeps the file's.
    expect(heldStrokeWidth(shape(edited, id), carry.elements[id])).toBeUndefined();
  });

  it('starts an outline from the given width when the file held none', () => {
    const { document, carry } = open();
    const element = shape(document, 'unfilled');
    expect(heldStrokeWidth(element, carry.elements.unfilled)).toBeUndefined();
    // A line always has a stroke: the shape here is a rectangle.
    const unstroked = { ...(element as RectangleElement), stroke: undefined };
    expect(heldStrokeWidth(unstroked, undefined)).toBeUndefined();
    expect(strokeWith(unstroked, { dash: 'dashed' }, 250)).toEqual({
      paint: solidPaint('#000000'),
      width: 250,
      dash: 'dashed',
    });
  });
});

describe('a line or an unfilled shape without an outline (story E3-11)', () => {
  it('is drawn, which prints nothing, where v5 refuses the shape itself', async () => {
    const document = defaultDocument('2030-01-01T00:00:00Z');
    const base = {
      visible: true,
      locked: false,
      transform: transformFromMm({ x: 2, y: 2, width: 20, height: 10, rotation: 0 }),
    };
    activePage(document).elements = [
      { ...base, id: 'bare', name: 'Bare', type: 'rectangle' },
      { ...base, id: 'thin', name: 'Thin', type: 'ellipse', stroke: { paint: solidPaint('#000000'), width: 0 } },
      { ...base, id: 'line', name: 'Line', type: 'line', stroke: { paint: solidPaint('#000000'), width: 0 } },
      // A line never fills, but its fill does not make v5 accept it.
      { ...base, id: 'filled-line', name: 'Filled line', type: 'line', fill: solidPaint('#000000') },
    ] as LabelElement[];
    const blank = page(withPageElements(document, []), emptyCarry());
    expect(routes(document, emptyCarry())).toEqual(blank);
    const written = toSdkDocument(document, emptyCarry()).elements;
    expect(written.map((element) => element.type)).toEqual(['svg', 'svg', 'svg', 'svg']);
    // Reopened, each prints what it printed: a stroke 0 wide without a colour is none, as the converter reads it.
    const carry = emptyCarry();
    const reopened = parseV5Document(await serializeV5Document(document, emptyCarry()), carry);
    expect(activePage(reopened).elements.map((element) => [element.type, (element as ShapeElement).stroke])).toEqual([
      ['rectangle', undefined],
      ['ellipse', undefined],
      ['line', { paint: solidPaint('#000000'), width: 0 }],
      ['line', { paint: solidPaint('#000000'), width: 0 }],
    ]);
  });
});

/**
 * A v5 file as the build before story E3-11 saved it, with colours the SDK and a drawing read differently: fills
 * `#cccccc80` (alpha), `transparent` and `rebeccapurple` (a name the SDK does not know) on filled rectangles with a
 * black outline, outlines `transparent` and `garbage` on unfilled rectangles, and an outline `transparent` on a filled
 * ellipse. v5 drew them as the SDK's own shapes, which print each such colour as black or as none.
 */
const colours = readFileSync(new URL('../fixtures/older-colours.mbs.json', import.meta.url), 'utf8');

describe('an older file’s colours, once its shape prints another way (story E3-11)', () => {
  function openColours() {
    const carry = emptyCarry();
    return { document: parseV5Document(colours, carry), carry };
  }
  const ids = ['alpha-fill', 'clear-fill', 'named-fill', 'clear-stroke', 'garbage-stroke', 'clear-ring'];
  const edits: [string, (element: ShapeElement) => Partial<ShapeElement>][] = [
    ['rounded corners', () => ({ cornerRadius: 1000 })],
    ['a dashed outline', (element) => ({ stroke: strokeWith(element, { dash: 'dashed' }, 300) })],
    ['a fill', () => ({ fill: solidPaint('#ffffff') })],
    ['no fill', () => ({ fill: undefined })],
    [
      'a gradient',
      () => ({
        fill: {
          type: 'linear',
          angle: 0,
          stops: [
            { offset: 0, color: '#000000' },
            { offset: 1000, color: '#ffffff' },
          ],
        },
      }),
    ],
  ];

  it('saves its bytes and prints the same on both routes while unedited', async () => {
    const { document, carry } = openColours();
    expect(await serializeV5Document(document, carry)).toBe(colours);
    routes(document, carry);
  });

  it.each(ids.flatMap((id) => edits.map(([name, edit]) => [id, name, edit] as const)))(
    'prints %s the same on both routes, and reopened, after %s',
    async (id, _name, edit) => {
      const { document, carry } = openColours();
      const edited = patchElement(id, edit(shape(document, id)) as Partial<LabelElement>).apply(document);
      const printed = routes(edited, carry);
      const reopenedCarry = emptyCarry();
      const reopened = parseV5Document(await serializeV5Document(edited, carry), reopenedCarry);
      expect(routes(reopened, reopenedCarry)).toEqual(printed);
    },
  );

  it('writes the colour’s text where it prints as the model’s colour, the model’s hex elsewhere', () => {
    const { document, carry } = openColours();
    const written = (edited: LabelDocument, id: string) =>
      toSdkDocument(edited, carry).elements.find((element) => element.id === id) as unknown as Record<string, unknown>;
    const fill = (edited: LabelDocument, id: string) =>
      (
        toSdkDocument(edited, carry).extensions?.['makersbrain.editor:state'] as {
          elements: Record<string, { paint?: Record<string, unknown> }>;
        }
      ).elements[id].paint;
    // Unedited, the editor state keeps the text; moved, the shape still prints as it did, so it keeps it too.
    expect(fill(document, 'named-fill')).toMatchObject({ fillColor: 'rebeccapurple' });
    const moved = patchElement('named-fill', {
      transform: { ...shape(document, 'named-fill').transform, x: 1000 },
    } as Partial<LabelElement>).apply(document);
    expect(fill(moved, 'named-fill')).toMatchObject({ fillColor: 'rebeccapurple' });
    // Rounded, it is drawn. SVG reads `#cccccc80` with its alpha and `transparent` as no fill, where the SDK read an
    // opaque grey and black, so the hex is written; it cannot read `rebeccapurple` either (svgtypes knows no such
    // name) and fills it in black, which prints the same, but the converter would report it, so the hex is written.
    expect(shape(document, 'named-fill').fill).toEqual(solidPaint('#000000'));
    for (const id of ['alpha-fill', 'clear-fill', 'named-fill']) {
      const rounded = patchElement(id, { cornerRadius: 1000 } as Partial<LabelElement>).apply(document);
      expect(fill(rounded, id)?.fillColor).toMatch(/^#[0-9a-f]{6}$/);
    }
    // Filled, an unfilled shape's outline that the SDK read as black is written as black, which prints the same.
    const ticked = patchElement('garbage-stroke', { fill: solidPaint('#ffffff') } as Partial<LabelElement>).apply(
      document,
    );
    expect(written(ticked, 'garbage-stroke')).toMatchObject({ fill: true, strokeColor: '#000000' });
  });
});
