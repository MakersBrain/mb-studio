// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The paints of shapes and paths between the model and v5 (story E3-11). The model holds v6 paints: a `fill` paint and
 * a `stroke`, hex colours, widths, radii and scales in micrometres, polygon and star fractions in permille, and path
 * generators in thousandths (`ShapePaintFields`, `PathGenerator`). A v5 file holds what the editor held before: CSS
 * colours, millimetres and fractions, which its editor state keeps (`paint`, `fillGradient`, `fillPattern`, and the
 * whole element as the thermal fallback of a shape printed as a drawing), which `thermalSvgResource` draws, and from
 * which the SDK's own shape fields are written. Until E3-25 deletes the v5 writer, it writes them from the v4 form this
 * module gives (`toV4Painted`).
 *
 * - **Reading** (`fromV4Painted`) gives the v6 paint the converter gives (`tools/convert-v5/src/paints.rs`,
 *   mb-studio-sdk): the paint as it printed. A shape printed as a drawing has its colours read as resvg read them
 *   (`svgPaint`), with their alpha; a shape the SDK printed itself has them read as v5 read them (`sdkColour`), opaque.
 *   A colour neither reads is what printed: black for a fill, a gradient stop or a face, no stroke for a drawing's
 *   stroke, transparent for a drawn line's, and for a shape the SDK printed, a black outline when unfilled and none
 *   when filled. A filled shape the SDK printed without a stroke colour has no outline, as it printed none, and a
 *   stroke 0 wide without a colour is none. Unlike the converter, the model keeps each stroke's dash, cap and join as
 *   the file held them (absent stays absent, a rectangle's join is kept), keeps a 3D box's face fills whole, and keeps
 *   absent polygon and star fields absent, so the canvas shows what it showed.
 * - **The carry.** Where the v4 form written from the model would differ from the file's, the element's carry entry
 *   keeps the file's value as an exact form (`paint`, `core/v5-carry.ts`), by v4 key, with the model value it depends
 *   on: the fill for `filled`, `fillColor`, `fillGradient` and `fillPattern`; the stroke's paint for `strokeColor`, its
 *   width, dash, cap and join for theirs; and the field itself for the others. So an unedited colour saves its text,
 *   and an edited one what the editor writes for the new colour. A colour's text also depends on where it was read
 *   (`colourAt`): `aliceblue` or `#cccccc80` reads as black on a shape the SDK drew and as itself in a drawing, so the
 *   text is written only while the shape prints the same way, and the model's hex once it is drawn, made the SDK's own,
 *   or filled or unfilled under such an outline. The fields of a paint the shape lacks depend on whether the shape is
 *   drawn instead (`lacking`): a filled shape's outline width without a colour is written while the shape stays the
 *   SDK's own, and once it is unfilled or drawn, the shape has no outline, as the canvas shows it. A line or an
 *   unfilled shape left without an outline is drawn, which prints nothing, since v5 refuses it (`v5RefusesOutline`).
 * - **Writing** (`toV4Painted`) gives the v4 form: each exact form while the model still holds its value, otherwise the
 *   model's value in the v4 units, its colours as hex. A black stroke is written without a colour, as the editor wrote
 *   a new shape, where that prints the same: on a line, an unfilled shape or a drawing. On a filled shape the SDK
 *   prints itself, the colour is written, since v5 outlines such a shape only when it names one.
 */
import type {
  Constraint,
  FillGradient,
  FillPattern,
  LabelElement,
  Paint,
  PathElement,
  PathGenerator,
  RectangleElement,
  ShapeElement,
  ShapeNumbers,
  Stroke,
} from '../model/model.js';
import { fromThousandths, toMicrometres, toThousandths } from '../model/units.js';
import { BLACK, TRANSPARENT, colourHex, cssColour, hexColour, sdkColour, svgPaint } from './colour.js';
import { exactValue, type ExactForm, type V5Carry, type V5ElementCarry } from './v5-carry.js';
import { v4Constraints, type ConstraintsForm } from './v5-constraints.js';
import { sameValue } from './same-value.js';
import { generatorFromEditor, generatorToEditor, type EditorGenerator } from './paint.js';

/** The paint fields of a shape or path as the editor held them before story E3-11: millimetres and CSS colours. */
export interface V4Paint {
  strokeWidth: number;
  filled: boolean;
  fillColor?: string;
  strokeColor?: string;
  strokeDash?: 'solid' | 'dashed' | 'dotted';
  strokeCap?: 'butt' | 'round' | 'square';
  strokeJoin?: 'miter' | 'round' | 'bevel';
  fillGradient?: FillGradient;
  fillPattern?: FillPattern;
}
/** A shape's other fields as the editor held them before story E3-11: millimetres and fractions. */
export interface V4ShapeFields {
  cornerRadius?: number;
  sides?: number;
  innerRadius?: number;
  rounded?: number;
  randomAmount?: number;
  randomSeed?: number;
}
/** A path generator as the editor held it before story E3-11, in the editor's units (`EditorGenerator`). */
export type V4Generator = EditorGenerator;
type V6Key =
  'fill' | 'stroke' | 'cornerRadius' | 'sides' | 'points' | 'innerRadius' | 'rounded' | 'randomAmount' | 'constraints';
/** A shape as the editor held it before story E3-11, as the v5 writer still writes it. */
export interface V4Shape extends Omit<ShapeElement, V6Key | 'randomSeed'>, V4Paint, V4ShapeFields {
  /** The constraints as a v4 list (story E3-15, `core/v5-constraints.ts`). */
  constraints?: Constraint[];
}
/** A path as the editor held it before story E3-11, as the v5 writer still writes it. */
export interface V4Path extends Omit<PathElement, V6Key | 'generator' | 'outlinedText'>, V4Paint {
  generator?: V4Generator;
  constraints?: Constraint[];
  /** The text the path was outlined from and the id of its font, the model's `outlinedText` (story E3-15). */
  sourceText?: string;
  sourceFontResourceId?: string;
}
export type V4Painted = V4Shape | V4Path;
/** A shape or path of the model. */
export type Painted = ShapeElement | PathElement;

const paintedTypes = new Set(['line', 'rectangle', 'ellipse', 'triangle', 'polygon', 'star', 'path']);
/** Whether `element` has a fill and a stroke: a shape or a path. */
export function isPainted(element: LabelElement): element is Painted {
  return paintedTypes.has(element.type);
}

/**
 * Whether the SDK receives the v4 element as a drawing: shapes it has no element for, and shapes whose paint it cannot
 * draw (gradients, patterns, dashes, rounded corners or line ends). Plain shapes stay its own, so they print as before.
 */
export function v4PrintsAsSvg(element: { type: string } & Partial<V4Paint> & V4ShapeFields): boolean {
  if (element.type === 'polygon' || element.type === 'star' || element.type === 'path') return true;
  if (!['rectangle', 'ellipse', 'triangle', 'line'].includes(element.type)) return false;
  return (
    (!!element.filled && (!!element.fillPattern || (element.fillGradient?.stops.length ?? 0) >= 2)) ||
    (element.strokeDash !== undefined && element.strokeDash !== 'solid') ||
    (element.type === 'rectangle' && writerMicrometres(element.cornerRadius) >= 1) ||
    (element.type === 'line' && element.strokeCap !== undefined && element.strokeCap !== 'butt') ||
    v5RefusesOutline(element)
  );
}

/**
 * Whether v5 refuses the shape the SDK would draw itself (`validate`, mb-studio-sdk `v5/document.rs`): a line, or an
 * unfilled rectangle, ellipse or triangle, whose outline the writer rounds (`mm`) under a micrometre. Such a shape
 * prints nothing in v6, and a drawing of it prints nothing (`stroke-width="0"`, `fill="none"`), so the writer draws
 * it, as the projection hides it (`project.rs`). The model gives one when a shape loses its fill and has no stroke.
 */
function v5RefusesOutline(element: { type: string } & Partial<V4Paint>): boolean {
  return (element.type === 'line' || !element.filled) && writerMicrometres(element.strokeWidth) < 1;
}

/**
 * A length in millimetres as the v5 writer rounds it to micrometres (`mm`, `engine/sdk-document.ts`): half away from
 * zero, 0 when absent or not a number. A corner radius under half a micrometre is no radius: the model holds it as 0,
 * the shape is the SDK's own on both routes, as v6 holds it (story E3-11).
 */
function writerMicrometres(millimetres: unknown): number {
  const value = finite(millimetres) ? millimetres : 0;
  return Math.sign(value) * Math.floor(Math.abs(value) * 1000 + 0.5);
}

/**
 * Whether the model's `element` prints as a drawing, from its own fields: what `v4PrintsAsSvg` gives for the v4 form
 * written without the carry.
 */
function modelPrintsAsSvg(element: Painted): boolean {
  const fill = element.fill;
  return v4PrintsAsSvg({
    type: element.type,
    filled: fill !== undefined,
    ...(fill?.type === 'pattern' ? { fillPattern: v4Pattern(fill) } : {}),
    ...(fill?.type === 'linear' || fill?.type === 'radial' ? { fillGradient: v4Gradient(fill) } : {}),
    strokeWidth: element.stroke ? fromThousandths(element.stroke.width) : 0,
    strokeDash: element.stroke?.dash,
    strokeCap: element.stroke?.cap,
    cornerRadius: element.type === 'rectangle' ? fromThousandths((element as RectangleElement).cornerRadius ?? 0) : 0,
  });
}

/**
 * The model value a v4 stroke field stands for while the shape has no stroke, or a fill field while it has no fill:
 * where the shape stands (`lacks`), whether it prints as a drawing. The v4 fields of a paint that printed nothing print
 * nothing only there: a filled rectangle v5 drew with an outline 0.3 mm wide and no colour prints none, but the same
 * fields print a black outline once the shape is drawn, or unfilled, which draws it too, since it then has neither
 * fill nor outline (`v5RefusesOutline`). So their exact forms are written only while the shape stays as it was read
 * (story E3-11). Whether it is filled adds nothing: a rectangle, ellipse or triangle without a stroke is the SDK's own
 * only while filled, and a drawing's stroke fields without a stroke print nothing filled or not.
 */
function lacking(element: Painted): { lacks: { drawn: boolean } } {
  return { lacks: { drawn: modelPrintsAsSvg(element) } };
}

/** Where a shape prints, or a file printed it: as a drawing or as the SDK's own shape, filled or not. */
interface PrintContext {
  drawn: boolean;
  filled: boolean;
}
/** The v4 colour fields, whose text the SDK and a drawing can read as different colours. */
const colourKeys = new Set<string>(['strokeColor', 'fillColor', 'fillGradient', 'fillPattern']);
/**
 * Where a colour of `key` is read, which decides what it is: in a drawing, as svgtypes reads it (`svgPaint`), or by
 * the SDK (`sdkColour`), which also outlines a shape whose outline colour it cannot read only while the shape is
 * unfilled. The exact form of a colour holds where the file printed it (`at`), and is written only where the shape
 * prints the same way (story E3-11): once a shape is drawn, made the SDK's own, or filled or unfilled under such an
 * outline, the writer writes the model's hex, which prints there as the canvas shows it. `aliceblue` is a fill on a
 * drawing but black on a shape the SDK drew; `transparent` is no fill on a drawing and black for the SDK.
 */
function colourAt(key: V4Key, at: PrintContext): { drawn: boolean; filled?: boolean } {
  return at.drawn ? { drawn: true } : key === 'strokeColor' ? { drawn: false, filled: at.filled } : { drawn: false };
}

/** The v4 keys this module converts, in the order a new element's v4 form lists the paint ones. */
const strokeKeys = ['strokeWidth', 'strokeColor', 'strokeDash', 'strokeCap', 'strokeJoin'] as const;
const fillKeys = ['filled', 'fillColor', 'fillGradient', 'fillPattern'] as const;
const shapeKeys = [
  'cornerRadius',
  'sides',
  'innerRadius',
  'rounded',
  'randomAmount',
  'randomSeed',
  'generator',
] as const;
type V4Key = (typeof strokeKeys)[number] | (typeof fillKeys)[number] | (typeof shapeKeys)[number];
const v4Keys: readonly V4Key[] = [...strokeKeys, ...fillKeys, ...shapeKeys];
const paintKeys = new Set<string>([...strokeKeys, ...fillKeys]);

/**
 * The model value each v4 key is written from, which its exact form is compared with. A paint the shape lacks gives
 * where the shape stands instead (`lacking`), and a colour comes with where it prints (`at`, `colourAt`).
 */
function modelValue(element: Painted, key: V4Key, at: PrintContext): unknown {
  const shape = element as ShapeElement & ShapeNumbers;
  const stroke = element.stroke;
  switch (key) {
    case 'strokeWidth':
      return stroke ? stroke.width : lacking(element);
    case 'strokeColor':
      return stroke ? { paint: stroke.paint, at: colourAt(key, at) } : lacking(element);
    case 'strokeDash':
      return stroke ? stroke.dash : lacking(element);
    case 'strokeCap':
      return stroke ? stroke.cap : lacking(element);
    case 'strokeJoin':
      return stroke ? stroke.join : lacking(element);
    case 'filled':
      return element.fill ?? lacking(element);
    case 'fillColor':
    case 'fillGradient':
    case 'fillPattern':
      return element.fill ? { fill: element.fill, at: colourAt(key, at) } : lacking(element);
    case 'sides':
      return element.type === 'star' ? shape.points : shape.sides;
    case 'generator':
      return (element as PathElement).generator;
    default:
      return shape[key];
  }
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
/** The largest length v6 allows, in micrometres. */
const MAX_UM = 100_000_000;
const solid = (color: string): Paint => ({ type: 'solid', color });

/** A colour of a drawing used as a fill (`drawn_fill_colour`): as resvg read it, black when unread, none transparent. */
function drawnFillColour(text: string): string {
  const paint = svgPaint(text, 'fill');
  return paint === 'none' ? TRANSPARENT : paint === 'unparsed' ? BLACK : paint.colour;
}
/** A colour of a drawing used as a stroke: as resvg read it, transparent when none or unread. */
function drawnStrokeColour(text: string): string {
  const paint = svgPaint(text, 'stroke');
  return typeof paint === 'object' ? paint.colour : TRANSPARENT;
}

/** The fill as it printed: `fillColor` through `sdkColour` for a shape the SDK printed, the drawing's otherwise. */
function readFill(element: V4Painted, drawn: boolean): Paint | undefined {
  if (!element.filled) return undefined;
  if (!drawn) {
    const hex = element.fillColor === undefined ? undefined : sdkColour(String(element.fillColor));
    return solid(hex && /^#[0-9a-f]{6}$/.test(hex) ? hex : BLACK);
  }
  const pattern = element.fillPattern;
  if (pattern)
    return {
      type: 'pattern',
      pattern: pattern.type,
      // The dots are filled, the lines of the other patterns stroked.
      foreground:
        pattern.type === 'dots'
          ? drawnFillColour(String(pattern.foreground))
          : drawnStrokeColour(String(pattern.foreground)),
      background: drawnFillColour(String(pattern.background)),
      scale: toThousandths(clamp(finite(pattern.scale) ? pattern.scale : 1, 0.5, 20)),
    };
  const gradient = element.fillGradient;
  if (gradient && Array.isArray(gradient.stops) && gradient.stops.length >= 2) {
    let previous = 0;
    const stops = gradient.stops.map((stop) => {
      // SVG reads the offsets non-decreasing.
      const offset = Math.max(previous, toThousandths(clamp(finite(stop.offset) ? stop.offset : 0, 0, 1)));
      previous = offset;
      const colour = stop.color === 'currentColor' ? undefined : cssColour(String(stop.color));
      return {
        offset,
        color: hexColour(colour ?? { red: 0, green: 0, blue: 0, alpha: 255 }, finite(stop.opacity) ? stop.opacity : 1),
      };
    });
    return gradient.type === 'radial'
      ? { type: 'radial', stops }
      : // One turn more or less draws the same; the converter rounds the angle with `Math.round`.
        {
          type: 'linear',
          angle: (Math.round((finite(gradient.angle) ? gradient.angle : 0) * 1000) % 360000) + 0,
          stops,
        };
  }
  const paint = svgPaint(String(element.fillColor ?? 'black'), 'fill');
  return paint === 'none' ? undefined : solid(paint === 'unparsed' ? BLACK : paint.colour);
}

/** The stroke as it printed (`native_stroke` and `drawn_stroke` of the converter), its dash, cap and join as held. */
function readStroke(element: V4Painted, drawn: boolean): Stroke | undefined {
  const width = Math.min(MAX_UM, toMicrometres(Math.max(0, finite(element.strokeWidth) ? element.strokeWidth : 0)));
  const style = {
    ...(element.strokeDash !== undefined ? { dash: element.strokeDash } : {}),
    ...(element.strokeCap !== undefined ? { cap: element.strokeCap } : {}),
    ...(element.strokeJoin !== undefined ? { join: element.strokeJoin } : {}),
  };
  const line = element.type === 'line';
  if (!drawn) {
    const named = element.strokeColor === undefined ? undefined : sdkColour(String(element.strokeColor));
    const hex = named && /^#[0-9a-f]{6}$/.test(named) ? named : undefined;
    if (!line && !hex && (element.filled || width === 0)) return undefined;
    return { paint: solid(hex ?? BLACK), width, ...style };
  }
  const paint = svgPaint(String(element.strokeColor ?? 'black'), 'stroke');
  if (typeof paint !== 'object') return line ? { paint: solid(TRANSPARENT), width, ...style } : undefined;
  if (!line && width === 0 && element.strokeColor === undefined) return undefined;
  return { paint: solid(paint.colour), width, ...style };
}

/** A fraction as permille, clamped to what the editor draws, as the converter writes it. */
const permilleIn = (value: unknown, min: number, max: number) =>
  finite(value) ? clamp(toThousandths(value), min, max) : undefined;

function readGenerator(generator: V4Generator | undefined): PathGenerator | undefined {
  return generator && typeof generator === 'object' ? generatorFromEditor(generator) : undefined;
}

/** The model value of each v4 key that is not paint, under the model key it goes to. */
function readShapeField(element: V4Painted, key: V4Key): [string, unknown] | undefined {
  const shape = element as V4Shape;
  switch (key) {
    case 'cornerRadius':
      return finite(shape.cornerRadius)
        ? ['cornerRadius', clamp(toMicrometres(shape.cornerRadius), 0, MAX_UM)]
        : undefined;
    case 'sides':
      return finite(shape.sides)
        ? [element.type === 'star' ? 'points' : 'sides', clamp(Math.round(shape.sides), 3, 24)]
        : undefined;
    case 'innerRadius':
      return ['innerRadius', permilleIn(shape.innerRadius, 100, 900)];
    case 'rounded':
      return ['rounded', permilleIn(shape.rounded, 0, 450)];
    case 'randomAmount':
      return ['randomAmount', permilleIn(shape.randomAmount, 0, 450)];
    case 'randomSeed':
      return finite(shape.randomSeed) ? ['randomSeed', shape.randomSeed >>> 0] : undefined;
    case 'generator':
      return ['generator', readGenerator((element as V4Path).generator)];
    default:
      return undefined;
  }
}

/**
 * The model element of a v4 shape or path (story E3-11), with the exact forms its carry entry keeps (`paint`): the
 * v4 values the model's would not write back. `drawn` tells whether the file printed it as a drawing. The model's
 * fields take the place of the v4 ones: `stroke` where the first stroke field was, `fill` where the first fill field
 * was.
 */
export function fromV4Painted(
  element: V4Painted,
  drawn: boolean,
): { element: Painted; forms: Partial<Record<V4Key, ExactForm>> | undefined } {
  const fill = readFill(element, drawn);
  const stroke = readStroke(element, drawn);
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(element)) {
    if ((strokeKeys as readonly string[]).includes(key)) {
      if (stroke && !Object.hasOwn(result, 'stroke')) result.stroke = stroke;
    } else if ((fillKeys as readonly string[]).includes(key)) {
      if (fill && !Object.hasOwn(result, 'fill')) result.fill = fill;
    } else if ((shapeKeys as readonly string[]).includes(key)) {
      const field = readShapeField(element, key as V4Key);
      if (field && field[1] !== undefined) result[field[0]] = field[1];
    } else result[key] = value;
  }
  if (stroke && !Object.hasOwn(result, 'stroke')) result.stroke = stroke;
  if (fill && !Object.hasOwn(result, 'fill')) result.fill = fill;
  const model = result as unknown as Painted;
  const written = toV4Painted(model, undefined, element) as unknown as Record<string, unknown>;
  const held = element as unknown as Record<string, unknown>;
  const forms: Partial<Record<V4Key, ExactForm>> = {};
  const read: PrintContext = { drawn, filled: !!element.filled };
  for (const key of v4Keys)
    if (JSON.stringify(written[key]) !== JSON.stringify(held[key]))
      forms[key] = { value: structuredClone(modelValue(model, key, read)), exact: structuredClone(held[key]) };
  return { element: model, forms: Object.keys(forms).length ? forms : undefined };
}

/** The colour of a paint a v4 colour field holds: a solid's, a gradient's first stop's, a pattern's foreground. */
function paintHex(paint: Paint): string {
  if (paint.type === 'solid') return colourHex(paint.color);
  if (paint.type === 'pattern') return colourHex(paint.foreground);
  return paint.stops.length ? colourHex(paint.stops[0].color) : BLACK;
}
function v4Gradient(paint: Paint): FillGradient | undefined {
  if (paint.type !== 'linear' && paint.type !== 'radial') return undefined;
  return {
    type: paint.type,
    angle: fromThousandths(paint.angle ?? 0),
    stops: paint.stops.map((stop) => {
      const hex = colourHex(stop.color);
      return {
        offset: fromThousandths(stop.offset),
        color: hex.slice(0, 7),
        ...(hex.length === 9 ? { opacity: parseInt(hex.slice(7), 16) / 255 } : {}),
      };
    }),
  };
}
function v4Pattern(paint: Paint): FillPattern | undefined {
  if (paint.type !== 'pattern') return undefined;
  return {
    type: paint.pattern,
    foreground: colourHex(paint.foreground),
    background: colourHex(paint.background),
    scale: fromThousandths(paint.scale ?? 1000),
  };
}
function v4Generator(generator: PathGenerator | undefined): V4Generator | undefined {
  return generator && generatorToEditor(generator);
}

/** The v4 value of `key` the model's `element` writes, without the carry. `strokeColor` is `strokeColour`'s. */
function writtenValue(element: Painted, key: V4Key): unknown {
  const shape = element as ShapeElement & ShapeNumbers;
  const fill = element.fill;
  const milli = (value: number | undefined) => (value === undefined ? undefined : fromThousandths(value));
  switch (key) {
    case 'strokeWidth':
      return element.stroke ? fromThousandths(element.stroke.width) : 0;
    case 'strokeDash':
      return element.stroke?.dash;
    case 'strokeCap':
      return element.stroke?.cap;
    case 'strokeJoin':
      return element.stroke?.join;
    case 'filled':
      return fill !== undefined;
    case 'fillColor':
      // An unfilled shape keeps the colour a new shape gets, as the editor wrote it.
      return fill ? paintHex(fill) : BLACK;
    case 'fillGradient':
      return fill && v4Gradient(fill);
    case 'fillPattern':
      return fill && v4Pattern(fill);
    case 'cornerRadius':
    case 'innerRadius':
    case 'rounded':
    case 'randomAmount':
      return milli(shape[key]);
    case 'sides':
      return element.type === 'star' ? shape.points : shape.sides;
    case 'randomSeed':
      return shape.randomSeed;
    case 'generator':
      return v4Generator((element as PathElement).generator);
    default:
      return undefined;
  }
}

/**
 * The stroke colour the v4 form writes for `stroke`: none without a stroke; black without a colour where black is what
 * prints without one (a line, an unfilled shape, a drawing), as the editor wrote a new shape; otherwise the hex.
 */
function strokeColour(type: string, stroke: Stroke | undefined, rest: Partial<V4Paint> & V4ShapeFields) {
  if (!stroke) return undefined;
  const hex = paintHex(stroke.paint);
  const nativeFilled =
    !!rest.filled && ['rectangle', 'ellipse', 'triangle'].includes(type) && !v4PrintsAsSvg({ type, ...rest });
  return hex === BLACK && !nativeFilled ? undefined : hex;
}

/**
 * The v4 form of a model shape or path (story E3-11): the element with its v6 paint fields replaced by the v4 ones,
 * which the editor state, the thermal fallback, the drawing and the SDK's shape fields are written from. Each v4 value
 * is the exact form `entry` keeps (`paint`) while the model still holds the value it was read as, otherwise the
 * model's, in millimetres, fractions and hex. The v4 fields take the place of the model's: the paint ones where the
 * first of `stroke` and `fill` is (after `type` when it has neither), the others where theirs are, and fields only
 * the carry holds at the end. `held`, for `fromV4Painted`, stands in for the carry: the v4 element read, whose fill
 * and drawing decide how a black stroke is written.
 */
export function toV4Painted(element: Painted, entry: V5ElementCarry | undefined, held?: V4Painted): V4Painted {
  const forms = entry?.paint;
  let printed: PrintContext = { drawn: false, filled: false };
  const value = (key: V4Key, written: unknown) => {
    const form = forms?.[key];
    return form ? exactValue(form, modelValue(element, key, printed), written) : written;
  };
  const values: Partial<Record<V4Key, unknown>> = {};
  for (const key of v4Keys) if (!colourKeys.has(key)) values[key] = value(key, writtenValue(element, key));
  // Where the shape prints, from the fields that decide it, so each colour's exact form is written only there.
  const fill = element.fill;
  printed = {
    drawn: v4PrintsAsSvg({
      ...(values as Partial<V4Paint> & V4ShapeFields),
      type: element.type,
      ...(fill?.type === 'pattern' ? { fillPattern: v4Pattern(fill) } : {}),
      ...(fill?.type === 'linear' || fill?.type === 'radial' ? { fillGradient: v4Gradient(fill) } : {}),
    }),
    filled: !!values.filled,
  };
  for (const key of ['fillColor', 'fillGradient', 'fillPattern'] as const)
    values[key] = value(key, writtenValue(element, key));
  const context = (held ?? values) as Partial<V4Paint> & V4ShapeFields;
  values.strokeColor = value('strokeColor', strokeColour(element.type, element.stroke, context));
  // A colour's text held where the shape printed elsewhere is still written where the route the shape prints by now
  // reads it, and reads it as the model's colour: `red` or `#333` stays once an edit draws a shape the SDK drew, and
  // prints the same; `aliceblue`, black on a shape the SDK drew, does not, nor does `garbage` or `rebeccapurple`, which
  // that route cannot read and fills in black, as the converter reports. Only the colour field the model's paint is
  // read from qualifies: a fill colour under a gradient or a pattern prints nothing, and is written as the paint's
  // colour, and a gradient or pattern is drawn wherever it is held.
  for (const key of ['strokeColor', 'fillColor'] as const) {
    const form = forms?.[key];
    const text = form?.exact;
    if (typeof text !== 'string') continue;
    if (key === 'fillColor' && element.fill?.type !== 'solid') continue;
    const reads = printed.drawn
      ? typeof svgPaint(text, key === 'strokeColor' ? 'stroke' : 'fill') === 'object'
      : /^#[0-9a-f]{6}$/.test(sdkColour(text) ?? '');
    if (!reads) continue;
    const candidate = { ...values, type: element.type, [key]: text } as V4Painted;
    if (v4PrintsAsSvg(candidate as Partial<V4Paint> & V4ShapeFields & { type: string }) !== printed.drawn) continue;
    const read =
      key === 'strokeColor' ? readStroke(candidate, printed.drawn)?.paint : readFill(candidate, printed.drawn);
    const model = key === 'strokeColor' ? element.stroke?.paint : element.fill;
    // The text holds, as an exact form holds its model value, while the colour read from it is the model's.
    if (model && read) values[key] = exactValue({ value: model, exact: text }, read, values[key]);
  }
  const result: Record<string, unknown> = {};
  const put = (key: V4Key) => {
    if (values[key] !== undefined && !Object.hasOwn(result, key)) result[key] = values[key];
  };
  const putPaint = () => {
    for (const key of [...strokeKeys, ...fillKeys]) put(key);
  };
  const keys = Object.keys(element);
  const paintAt = keys.findIndex((key) => key === 'stroke' || key === 'fill');
  for (const [index, [key, field]] of Object.entries(element).entries()) {
    if (key === 'stroke' || key === 'fill') {
      if (index === paintAt) putPaint();
    } else if (key === 'points') put('sides');
    else if ((shapeKeys as readonly string[]).includes(key)) put(key as V4Key);
    // The v4 forms of story E3-15's fields, with what the carry keeps of the file's while the model's are those read.
    else if (key === 'name') result.name = exactValue(entry?.exact?.name, element.name, element.name);
    else if (key === 'constraints') {
      const list = v4Constraints(element.constraints, entry?.exact?.constraints as ConstraintsForm | undefined);
      if (list) result.constraints = list;
    } else if (key === 'outlinedText' && element.type === 'path' && element.outlinedText) {
      const outlined = element.outlinedText;
      result.sourceText = outlined.text;
      const font = exactValue(entry?.outlinedFont, outlined, outlined.font);
      if (font !== undefined) result.sourceFontResourceId = font;
    } else {
      result[key] = field;
      if (key === 'type' && paintAt < 0) putPaint();
    }
  }
  // A font the file named for a path with no text, which v6 has no place for.
  const font = entry?.outlinedFont;
  if (element.type === 'path' && !element.outlinedText && font && sameValue(font.value, undefined))
    result.sourceFontResourceId = font.exact;
  if (!Object.hasOwn(result, 'filled')) putPaint();
  for (const key of v4Keys) put(key);
  return result as unknown as V4Painted;
}

/**
 * The width, in micrometres, of the outline a file gave a shape that printed none (story E3-11): a filled rectangle,
 * ellipse or triangle the SDK drew without an outline colour, or a drawing whose stroke was `none`. The model holds no
 * stroke for it, as it printed none; the inspector gives it an outline this wide when a stroke setting is chosen, as
 * the build before then printed the outline at the width the file held. Undefined when the element has a stroke or
 * the file held no width for it.
 */
export function heldStrokeWidth(element: Painted, entry: V5ElementCarry | undefined): number | undefined {
  if (element.stroke) return undefined;
  const exact = entry?.paint?.strokeWidth?.exact;
  return finite(exact) && exact > 0 ? Math.min(MAX_UM, toMicrometres(exact)) : undefined;
}

const lacks = (value: unknown) => typeof value === 'object' && value !== null && 'lacks' in value;
/**
 * The fill ticking Filled gives a shape without one (story E3-11): the fill the Filled box removed this session
 * (`removedFill`), else the colour, gradient or pattern an older file held for the unfilled shape, read as it prints
 * once filled, as the build before filled the shape with it. Undefined when there is neither, for the tool's colour.
 */
export function heldFill(element: Painted, entry: V5ElementCarry | undefined): Paint | undefined {
  if (entry?.removedFill) return structuredClone(entry.removedFill);
  const forms = entry?.paint;
  const unused = (key: 'fillColor' | 'fillGradient' | 'fillPattern') =>
    forms?.[key] && lacks(forms[key].value) ? forms[key] : undefined;
  const colour = unused('fillColor');
  const gradient = unused('fillGradient');
  const pattern = unused('fillPattern');
  if (!colour && !gradient && !pattern) return undefined;
  const filled = {
    type: element.type,
    filled: true,
    fillColor: colour ? (colour.exact as string | undefined) : BLACK,
    fillGradient: gradient?.exact as FillGradient | undefined,
    fillPattern: pattern?.exact as FillPattern | undefined,
  };
  const drawn = v4PrintsAsSvg({
    ...filled,
    strokeWidth: element.stroke ? fromThousandths(element.stroke.width) : 0,
    strokeDash: element.stroke?.dash,
    strokeCap: element.stroke?.cap,
    cornerRadius: element.type === 'rectangle' ? fromThousandths((element as RectangleElement).cornerRadius ?? 0) : 0,
  });
  return readFill(filled as unknown as V4Painted, drawn);
}
/** Keeps the fill the Filled box removes from `element` for the session, for `heldFill` (story E3-11). */
export function keepRemovedFill(carry: V5Carry, element: Painted): void {
  if (element.fill) (carry.elements[element.id] ??= {}).removedFill = structuredClone(element.fill);
}

/** Whether `key` is a v4 paint field (the stroke's and the fill's). */
export const isV4PaintKey = (key: string): boolean => paintKeys.has(key);
