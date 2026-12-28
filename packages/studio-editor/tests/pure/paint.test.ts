// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { cssColour, hexColour, opaqueHex, colourAlpha, sdkColour, svgPaint } from '../../src/core/colour.js';
import { generatorFromEditor, generatorToEditor, strokeWidthFrom, strokeWith } from '../../src/core/paint.js';
import {
  fromV4Painted,
  heldFill,
  keepRemovedFill,
  toV4Painted,
  v4PrintsAsSvg,
  type V4Painted,
} from '../../src/core/v5-paint.js';
import { copyCarryEntries, emptyCarry } from '../../src/core/v5-carry.js';
import type {
  Paint,
  PathElement,
  RectangleElement,
  ShapeElement,
  StarElement,
  TriangleElement,
} from '../../src/model/model.js';

/**
 * Story E3-11 (W4): shapes and paths hold v6's paints, colours as hex, lengths in micrometres and fractions in
 * permille. A v5 file's paint is read as it printed, as the converter of mb-studio-sdk reads it
 * (`tools/convert-v5/src/paints.rs`), and the text it held stays in the carry while the model keeps the value read.
 */
const hex = (text: string) => {
  const colour = cssColour(text);
  return colour && hexColour(colour);
};
const base = {
  id: 'a',
  name: 'a',
  visible: true,
  locked: false,
  transform: { x: 0, y: 0, width: 10_000, height: 10_000, rotation: 0 },
};
const solid = (color: string) => ({ type: 'solid' as const, color });

describe('colours as svgtypes reads them', () => {
  it('reads names, functions and hex into #rrggbb, with the alpha when it is not opaque', () => {
    expect(hex('red')).toBe('#ff0000');
    expect(hex('RED')).toBe('#ff0000');
    expect(hex(' navy ')).toBe('#000080');
    expect(hex('rgb(61, 59, 58)')).toBe('#3d3b3a');
    expect(hex('rgb(10%, 20%, 30%)')).toBe('#1a334d');
    // 0.5 of 255 is 127.5, which rounds to 128.
    expect(hex('rgba(255, 0, 0, 0.5)')).toBe('#ff000080');
    expect(hex('hsl(120, 100%, 50%)')).toBe('#00ff00');
    expect(hex('#c63')).toBe('#cc6633');
    expect(hex('#33669980')).toBe('#33669980');
    expect(hex('transparent')).toBe('#00000000');
    expect(hex('not-a-colour')).toBeUndefined();
  });

  it('reads a paint as resvg did: none, black for currentColor, the fallback of a url, and what it cannot read', () => {
    expect(svgPaint('none', 'fill')).toBe('none');
    expect(svgPaint('context-stroke', 'stroke')).toBe('none');
    expect(svgPaint('currentColor', 'stroke')).toEqual({ colour: '#000000' });
    expect(svgPaint('inherit', 'fill')).toEqual({ colour: '#000000' });
    expect(svgPaint('inherit', 'stroke')).toBe('none');
    expect(svgPaint('url(#g) red', 'fill')).toEqual({ colour: '#ff0000' });
    expect(svgPaint('url(#g)', 'fill')).toBe('none');
    expect(svgPaint('bogus', 'fill')).toBe('unparsed');
  });

  it('reads a url as svgtypes does (`parse_func_iri`), with the fallback after it', () => {
    // svgtypes' own cases (`funciri.rs`, `paint.rs`) and the edges of its reading, each with a fallback colour that
    // shows whether the url was read: an unquoted link ends at a space or `)`, so it may hold a tab.
    const read = [
      'url(#id)',
      'url(#1)',
      '    url(    #id    )   ',
      "url('#id')",
      "url(' #id ')",
      'url("#id")',
      'url(" #id ")',
      'url(#a\t)',
      'url(#a\tb)',
      "url('#a\tb')",
      "url('#a b')",
    ];
    for (const link of read) expect(svgPaint(`${link} red`, 'fill'), link).toEqual({ colour: '#ff0000' });
    expect(svgPaint(' url(#qwe) none ', 'fill')).toBe('none');
    expect(svgPaint(' url(#qwe) currentColor ', 'fill')).toEqual({ colour: '#000000' });
    // Refused: no `#`, an empty link, a quote in the link or one unpaired, something before `)`, no `)`.
    const refused = [
      'url(id)',
      'url(#)',
      "url(' # ')",
      "url(#a'b)",
      'url(\'#a")',
      "url('#a)",
      'url(#a b)',
      "url('#a' b)",
    ];
    for (const link of [...refused, 'url(#a']) expect(svgPaint(`${link} red`, 'fill'), link).toBe('unparsed');
  });

  it('reads a long colour in time proportional to its length', () => {
    const long = 200_000;
    const texts = [
      `url('#${' '.repeat(long)}x`,
      `url(#a${'\t'.repeat(long)}x`,
      `url(#a${' '.repeat(long)}`,
      `url(${' '.repeat(long)}x`,
      `rgb(1${' '.repeat(long)}`,
      `rgba(1${', '.repeat(long)}x`,
      `${'1'.repeat(long)}x`,
    ];
    const start = performance.now();
    for (const text of texts) {
      expect(svgPaint(text, 'fill')).toBe('unparsed');
      expect(cssColour(text)).toBeUndefined();
      expect(sdkColour(text)).toBeUndefined();
    }
    // A regular expression whose repeats overlapped took 1.8 s for 40,000 spaces, and grew with their square.
    expect(performance.now() - start).toBeLessThan(1000);
  });

  it('shows a colour picker the colour without its alpha, and gives the alpha apart', () => {
    expect(opaqueHex('#FF000080')).toBe('#ff0000');
    expect(colourAlpha('#ff000080')).toBeCloseTo(128 / 255);
    expect(colourAlpha('#ff0000')).toBe(1);
    expect(opaqueHex({ swatch: 'brand' })).toBe('#000000');
  });
});

describe('a v4 shape read into the model', () => {
  it('reads a shape v5 printed with sdkColour, and drops the outline it never printed', () => {
    const held: V4Painted = { ...base, type: 'rectangle', strokeWidth: 0.4, filled: true, fillColor: 'navy' };
    const { element, forms } = fromV4Painted(held, false);
    expect(element).toEqual({ ...base, type: 'rectangle', fill: solid('#000080') });
    // The carry writes the element back as it was held; without it, the model's own form.
    expect(toV4Painted(element, { paint: forms })).toEqual(held);
    expect(toV4Painted(element, undefined)).toEqual({ ...held, strokeWidth: 0, fillColor: '#000080' });
  });

  it('keeps an explicit black outline of a filled shape, which v5 prints, and leaves out one black prints anyway', () => {
    const filled = fromV4Painted(
      { ...base, type: 'rectangle', strokeWidth: 0.4, strokeColor: 'black', filled: true, fillColor: '#336699' },
      false,
    ).element;
    expect(filled.stroke).toEqual({ paint: solid('#000000'), width: 400 });
    expect(toV4Painted(filled, undefined)).toMatchObject({ strokeWidth: 0.4, strokeColor: '#000000' });
    const unfilled = { ...base, type: 'rectangle' as const, stroke: { paint: solid('#000000'), width: 300 } };
    expect(toV4Painted(unfilled, undefined)).not.toHaveProperty('strokeColor');
    expect(toV4Painted(unfilled, undefined)).toMatchObject({ strokeWidth: 0.3, filled: false, fillColor: '#000000' });
  });

  it('reads a drawing’s colours as resvg read them, an unread fill as black, and writes back the text it held', () => {
    const held: V4Painted = {
      ...base,
      type: 'star',
      strokeWidth: 0.6,
      strokeColor: 'rgb(255, 0, 0)',
      filled: true,
      fillColor: 'not-a-colour',
      sides: 5,
      innerRadius: 0.45,
    };
    const { element, forms } = fromV4Painted(held, true);
    expect(element).toEqual({
      ...base,
      type: 'star',
      stroke: { paint: solid('#ff0000'), width: 600 },
      fill: solid('#000000'),
      points: 5,
      innerRadius: 450,
    });
    // Each colour's form holds where it was read: in a drawing.
    expect(forms).toEqual({
      strokeColor: { value: { paint: solid('#ff0000'), at: { drawn: true } }, exact: 'rgb(255, 0, 0)' },
      fillColor: { value: { fill: solid('#000000'), at: { drawn: true } }, exact: 'not-a-colour' },
    });
    expect(toV4Painted(element, { paint: forms })).toEqual(held);
    // An edit of the fill writes its hex and keeps the stroke's text; an edit of the stroke's width keeps both texts.
    expect(toV4Painted({ ...(element as StarElement), fill: solid('#00ff00') }, { paint: forms })).toMatchObject({
      strokeColor: 'rgb(255, 0, 0)',
      fillColor: '#00ff00',
    });
    const wider = { ...element, stroke: { ...element.stroke!, width: 800 } };
    expect(toV4Painted(wider, { paint: forms })).toEqual({ ...held, strokeWidth: 0.8 });
  });

  it('keeps a colour’s text once the shape prints another way only where it is read there as the model’s colour', () => {
    const held: V4Painted = {
      ...base,
      type: 'rectangle',
      strokeWidth: 0.4,
      strokeColor: 'red',
      filled: true,
      fillColor: 'aliceblue',
    };
    const { element, forms } = fromV4Painted(held, false);
    // The SDK drew it: `red` as red, `aliceblue`, a name it does not know, as black.
    expect(element).toMatchObject({ stroke: { paint: solid('#ff0000') }, fill: solid('#000000') });
    // Dashed, it is drawn, where SVG reads `red` as red too but `aliceblue` as a light blue: the stroke keeps its
    // text, the fill is written as the black it printed.
    const dashed = { ...element, stroke: { ...element.stroke!, dash: 'dashed' as const } };
    expect(v4PrintsAsSvg(toV4Painted(dashed, { paint: forms }))).toBe(true);
    expect(toV4Painted(dashed, { paint: forms })).toMatchObject({ strokeColor: 'red', fillColor: '#000000' });
    // Another colour is written as its hex.
    const blue = { ...dashed, stroke: { ...dashed.stroke, paint: solid('#0000ff') } };
    expect(toV4Painted(blue, { paint: forms })).toMatchObject({ strokeColor: '#0000ff' });
    // `garbage` is black on both routes, but neither reads it: they fall back on black, which the converter reports,
    // so the drawn shape is written with the black it printed.
    const garbage = fromV4Painted({ ...held, fillColor: 'garbage' }, false);
    expect(garbage.element.fill).toEqual(solid('#000000'));
    const drawn = { ...garbage.element, stroke: { ...garbage.element.stroke!, dash: 'dashed' as const } };
    expect(toV4Painted(drawn, { paint: garbage.forms })).toMatchObject({ strokeColor: 'red', fillColor: '#000000' });
    // A fill colour under a gradient prints nothing: once the gradient is edited, it is written as its first stop's.
    const gradient = fromV4Painted(
      {
        ...base,
        type: 'triangle',
        strokeWidth: 0.2,
        filled: true,
        fillColor: 'black',
        fillGradient: {
          type: 'radial',
          angle: 0,
          stops: [
            { offset: 0, color: '#ffffff' },
            { offset: 1, color: '#000000' },
          ],
        },
      },
      true,
    );
    const fill = gradient.element.fill as Extract<Paint, { stops: unknown }>;
    const red = {
      ...(gradient.element as TriangleElement),
      fill: { ...fill, stops: [{ ...fill.stops[0], color: '#ff0000' }, fill.stops[1]] },
    };
    expect(toV4Painted(red, { paint: gradient.forms })).toMatchObject({ fillColor: '#ff0000' });
  });

  it('reads a drawn line whose stroke is not a colour as a transparent stroke, as the converter does', () => {
    const { element } = fromV4Painted(
      { ...base, type: 'line', strokeWidth: 0.3, strokeColor: 'bogus', strokeCap: 'round', filled: false },
      true,
    );
    expect(element.stroke).toEqual({ paint: solid('#00000000'), width: 300, cap: 'round' });
    expect(element).not.toHaveProperty('fill');
  });

  it('reads a gradient into permille offsets, millidegrees and the stop opacity as alpha', () => {
    const held: V4Painted = {
      ...base,
      type: 'path',
      commands: [],
      strokeWidth: 0.2,
      filled: true,
      fillGradient: {
        type: 'linear',
        angle: 405.0004,
        stops: [
          { offset: 0.5, color: 'red', opacity: 0.5 },
          { offset: 0.25, color: '#fff' },
        ],
      },
    };
    const { element, forms } = fromV4Painted(held, true);
    // Offsets read non-decreasing, as SVG reads them; one turn more draws the same angle.
    expect(element.fill).toEqual({
      type: 'linear',
      angle: 45_000,
      stops: [
        { offset: 500, color: '#ff000080' },
        { offset: 500, color: '#ffffff' },
      ],
    });
    expect(toV4Painted(element, { paint: forms })).toEqual(held);
  });

  it('reads pattern scales, corner radii and fractions in their v6 units, each rounded once', () => {
    const { element } = fromV4Painted(
      {
        ...base,
        type: 'rectangle',
        strokeWidth: 0.2,
        filled: true,
        fillPattern: { type: 'grid', foreground: 'none', background: 'white', scale: 2.0004 },
        cornerRadius: 1.2345,
      },
      true,
    );
    expect(element).toMatchObject({
      fill: { type: 'pattern', pattern: 'grid', foreground: '#00000000', background: '#ffffff', scale: 2000 },
      cornerRadius: 1_235,
    });
    const polygon = fromV4Painted(
      {
        ...base,
        type: 'polygon',
        strokeWidth: 0.2,
        filled: false,
        sides: 30,
        rounded: 0.5,
        randomAmount: 0.1234,
        randomSeed: -1,
      },
      true,
    ).element as ShapeElement;
    // Clamped to what the editor draws.
    expect(polygon).toMatchObject({ sides: 24, rounded: 450, randomAmount: 123, randomSeed: 4_294_967_295 });
  });
});

describe('the stroke the inspector edits', () => {
  it('stores a typed width in micrometres, rounded once half away from zero', () => {
    expect(strokeWidthFrom(0.3)).toBe(300);
    expect(strokeWidthFrom(0.0005)).toBe(1);
    expect(strokeWidthFrom(-1)).toBe(0);
  });

  it('gives an element without an outline a black one, and keeps the rest of an existing one', () => {
    expect(strokeWith({}, { width: 500 }, 300)).toEqual({ paint: solid('#000000'), width: 500 });
    expect(strokeWith({}, { dash: 'dashed' }, 300)).toEqual({ paint: solid('#000000'), width: 300, dash: 'dashed' });
    const stroke = { paint: solid('#ff0000'), width: 200, cap: 'round' as const };
    expect(strokeWith({ stroke }, { width: 400 }, 300)).toEqual({ ...stroke, width: 400 });
  });
});

describe('where a v4 shape prints', () => {
  it('takes a corner radius under half a micrometre as none, as the model and the writer round it', () => {
    const rounded = (cornerRadius: number) =>
      v4PrintsAsSvg({ type: 'rectangle', filled: true, fillColor: '#cccccc', strokeWidth: 0.3, cornerRadius });
    expect(rounded(0.0004)).toBe(false);
    expect(rounded(0.0005)).toBe(true);
    expect(rounded(-0.0004)).toBe(false);
    const { element } = fromV4Painted(
      { ...base, type: 'rectangle', filled: true, fillColor: '#cccccc', strokeWidth: 0.3, cornerRadius: 0.0004 },
      false,
    );
    expect((element as RectangleElement).cornerRadius ?? 0).toBe(0);
  });
});

describe('the fill ticking Filled gives back (story E3-11)', () => {
  const rectangle = { ...base, type: 'rectangle' as const };
  it('is the fill the box removed, which duplicate and paste copy with the entry', () => {
    const carry = emptyCarry();
    keepRemovedFill(carry, { ...rectangle, fill: solid('#cccccc') });
    expect(heldFill(rectangle, carry.elements.a)).toEqual(solid('#cccccc'));
    copyCarryEntries(carry, [['b', 'a']]);
    expect(heldFill({ ...rectangle, id: 'b' }, carry.elements.b)).toEqual(solid('#cccccc'));
    // Nothing removed, nothing kept.
    keepRemovedFill(carry, { ...rectangle, id: 'c' });
    expect(carry.elements.c).toBeUndefined();
  });

  it('is the colour or pattern an older file held for an unfilled shape, as the build before gave it back', () => {
    const colour = fromV4Painted({ ...rectangle, strokeWidth: 0.3, filled: false, fillColor: 'navy' }, false);
    expect(colour.element.fill).toBeUndefined();
    expect(heldFill(colour.element, { paint: colour.forms })).toEqual(solid('#000080'));
    const pattern = fromV4Painted(
      {
        ...rectangle,
        strokeWidth: 0.3,
        filled: false,
        fillColor: '#123456',
        fillPattern: { type: 'dots', foreground: 'black', background: 'white', scale: 2 },
      },
      false,
    );
    expect(heldFill(pattern.element, { paint: pattern.forms })).toEqual({
      type: 'pattern',
      pattern: 'dots',
      foreground: '#000000',
      background: '#ffffff',
      scale: 2000,
    });
    // Black, which the writer writes for any unfilled shape, is no colour of its own: the tool's colour is used.
    const black = fromV4Painted({ ...rectangle, strokeWidth: 0.3, filled: false, fillColor: '#000000' }, false);
    expect(heldFill(black.element, { paint: black.forms })).toBeUndefined();
    // A filled shape's colour is its fill's, not an unused one.
    const filled = fromV4Painted({ ...rectangle, strokeWidth: 0.3, filled: true, fillColor: 'navy' }, false);
    expect(heldFill({ ...filled.element, fill: undefined }, { paint: filled.forms })).toBeUndefined();
  });
});

describe('path generators in thousandths', () => {
  it('scales each value once and clamps it to the v6 range', () => {
    expect(
      generatorFromEditor({ kind: 'spiral', turns: 3.0004, divergence: 1, innerRadius: 0.25, reverse: true }),
    ).toEqual({ kind: 'spiral', turns: 3000, divergence: 1000, innerRadius: 250, reverse: true });
    expect(
      generatorFromEditor({
        kind: 'dipPen',
        widthMm: 4,
        thinning: 12.5,
        angle: -30,
        mass: 0.1,
        fixation: -90,
        pressureSensitive: true,
        minWidth: 0.5,
        maxWidth: 6,
      }),
    ).toEqual({
      kind: 'dipPen',
      width: 4000,
      // A percentage in tenths.
      thinning: 125,
      angle: -30_000,
      mass: 200,
      fixation: -90_000,
      pressureSensitive: true,
      minWidth: 500,
      maxWidth: 6000,
    });
    expect(
      generatorFromEditor({
        kind: 'box3d',
        perspective: 'two-point',
        vanishingX: 0.5,
        vanishingY: 3,
        depth: 1,
        secondVanishingX: 1.5,
        secondVanishingY: 0.5,
        faceFills: ['#ffffff', 'none', 'navy'],
      }),
    ).toEqual({
      kind: 'box3d',
      perspective: 'two-point',
      vanishing: [
        { x: 500, y: 2000 },
        { x: 1500, y: 500 },
      ],
      depth: 1000,
      faceFills: ['#ffffff', '#00000000', '#000080'],
    });
  });

  it('gives the editor its units back exactly', () => {
    const generator = generatorFromEditor({
      kind: 'dipPen',
      widthMm: 4,
      thinning: 10,
      angle: 30,
      mass: 2,
      fixation: -90,
    })!;
    expect(generatorToEditor(generator)).toEqual({
      kind: 'dipPen',
      widthMm: 4,
      thinning: 10,
      angle: 30,
      mass: 2,
      fixation: -90,
    });
  });

  it('keeps a generator value the thousandths round in the carry', () => {
    const held: V4Painted = {
      ...base,
      type: 'path',
      commands: [],
      strokeWidth: 0.2,
      filled: false,
      fillColor: '#000000',
      generator: { kind: 'spiral', turns: 3.0004, divergence: 1, innerRadius: 0, reverse: false },
    };
    const { element, forms } = fromV4Painted(held, true);
    expect((element as PathElement).generator).toEqual({
      kind: 'spiral',
      turns: 3000,
      divergence: 1000,
      innerRadius: 0,
      reverse: false,
    });
    expect(Object.keys(forms!)).toEqual(['generator']);
    expect(toV4Painted(element, { paint: forms })).toEqual(held);
  });
});
