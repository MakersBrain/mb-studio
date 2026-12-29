// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Where a gradient or a pattern lies in its element (story E4-50), as mb-studio-sdk's scene lays it out
 * (`crates/mb-studio-render/src/scene/paint.rs`, story E4-06), which is how every output prints it from E4-22 on
 * (decisions 17 and 18 of the E4 stories). The canvas (`ui/canvas/ElementLayer.svelte`, `PageView.svelte`) and the
 * SVG export (`formats/svg-export.ts`) both draw paints from here, as SVG paint servers (`svgPaintServer`).
 *
 * A gradient is read in one of two ways, by the element's type:
 *
 * - **Every type but a path, and a page's background**: CSS's reading of the element's box (the page's bleed box). A
 *   linear gradient points up at 0 and turns clockwise; its line runs through the box's centre, as long as it takes for
 *   the perpendiculars through its ends to reach two opposite corners. A radial gradient is a circle from the centre
 *   to the farthest corner.
 * - **A path**: SVG's `objectBoundingBox` reading of the box its geometry spans (`pathBox`). The vector from the left
 *   edge to the right one of that box's unit square turns clockwise about the square's centre, and the square is then
 *   stretched to the box, so the angle is kept in the square and not on the page. A radial gradient is the ellipse
 *   inscribed in the box.
 *
 * A pattern is a square tile laid out in the same box as the canvas's CSS once drew it (`patternTile`).
 *
 * Lengths are micrometres, and points are rounded to whole nanometres as the scene rounds them (`coordinate`), so that,
 * given an element's box on the page, the figures are those of the SDK's scene fixtures. Colours between two stops mix
 * with straight alpha, as the print and every backend mix them (decision 17): `svgStops` adds stops where a renderer
 * that mixes premultiplied would stray from that.
 */
import type { ColorRef, LabelElement, Paint, PathCommand } from '../model/model.js';
import { BLACK, colourAlpha, colourHex, opaqueHex } from './colour.js';

/** An upright rectangle, in micrometres. */
export interface PaintRect {
  x: number;
  y: number;
  width: number;
  height: number;
}
/** A point, in micrometres. */
export interface PaintPoint {
  x: number;
  y: number;
}
/** How a gradient or a pattern is laid out, and in which box (see the module's documentation). */
export interface PaintLayout {
  reading: 'css' | 'unit-square';
  rect: PaintRect;
}
/** One command of a pattern's marks, in micrometres from the tile's top-left corner. */
export type TileCommand =
  | { kind: 'M' | 'L'; to: PaintPoint }
  | { kind: 'C'; control1: PaintPoint; control2: PaintPoint; to: PaintPoint }
  | { kind: 'Z' };
/** A pattern's square tile, repeated across and down from `origin`, its top-left corner. */
export interface PaintTile {
  origin: PaintPoint;
  size: number;
  /** What the foreground fills in one tile, nonzero, as closed subpaths that do not overlap; the tile clips them. */
  marks: TileCommand[];
}
/** A gradient stop: its offset in permille, never before an earlier stop's, and its colour. */
export interface PaintStop {
  offset: number;
  color: ColorRef;
}
/** A paint laid out on the page, as the scene's `Paint` holds it. */
export type LaidOutPaint =
  | { type: 'solid'; color: ColorRef }
  | { type: 'axial'; start: PaintPoint; end: PaintPoint; stops: PaintStop[] }
  | { type: 'elliptical'; centre: PaintPoint; radiusX: number; radiusY: number; stops: PaintStop[] }
  | {
      type: 'pattern';
      pattern: 'dots' | 'diagonal' | 'grid';
      foreground: ColorRef;
      background: ColorRef;
      tile: PaintTile;
    };

/** A CSS pixel, 1/96 inch, in micrometres: the canvas draws a pattern's dot at least this far across from its centre. */
export const CSS_PIXEL = 25_400 / 96;
/** The side of a pattern's tile as it is drawn, in micrometres: its scale, permille of 1 mm, from 0.5 to 20 mm. */
export const PATTERN_SIZES = [500, 20_000] as const;
/** How far along its tangent a cubic curve's control point lies from each end of a quarter circle, per radius. */
const KAPPA = 0.5522847498307934;

/** Rounds half away from zero, as Rust's `f64::round`; a negative zero becomes zero. */
const roundHalfAway = (value: number): number => Math.sign(value) * Math.round(Math.abs(value)) + 0;
/** A length or coordinate as the scene holds it, rounded to whole nanometres (`coordinate` in `scene/build.rs`). */
export const coordinate = (micrometres: number): number => roundHalfAway(micrometres * 1000) / 1000;
const point = (x: number, y: number): PaintPoint => ({ x: coordinate(x), y: coordinate(y) });

/** The sine and cosine of an angle in millidegrees, clockwise on the page, exact at each quarter turn. */
function sinCos(millidegrees: number): [number, number] {
  const turned = ((millidegrees % 360_000) + 360_000) % 360_000;
  if (turned === 0) return [0, 1];
  if (turned === 90_000) return [1, 0];
  if (turned === 180_000) return [0, -1];
  if (turned === 270_000) return [-1, 0];
  const radians = (turned / 1000) * (Math.PI / 180);
  return [Math.sin(radians), Math.cos(radians)];
}

/** Where offset 0 and offset 1,000 of a linear gradient at `angle`, in millidegrees, lie (`paint::linear`). */
export function linearEnds(angle: number, layout: PaintLayout): { start: PaintPoint; end: PaintPoint } {
  const [sin, cos] = sinCos(angle);
  const { x, y, width, height } = layout.rect;
  if (layout.reading === 'css') {
    // Through the centre, pointing up at 0 and turning clockwise, `|w sin| + |h cos|` long.
    const half = (width * Math.abs(sin) + height * Math.abs(cos)) / 2;
    const [cx, cy, dx, dy] = [x + width / 2, y + height / 2, sin * half, -cos * half];
    return { start: point(cx - dx, cy - dy), end: point(cx + dx, cy + dy) };
  }
  // SVG's vector from (0, 0) to (1, 0) of the unit square, turned by `rotate(angle .5 .5)` and stretched to the box:
  // the offset changes along `g = (cos / w, sin / h)`, so it is 1,000 at `start + g / |g|²`.
  const start = { x: x + width * (0.5 - 0.5 * cos + 0.5 * sin), y: y + height * (0.5 - 0.5 * sin - 0.5 * cos) };
  const [gx, gy] = [cos / width, sin / height];
  const length = gx * gx + gy * gy;
  return { start: point(start.x, start.y), end: point(start.x + gx / length, start.y + gy / length) };
}

/**
 * A radial gradient's centre, which is its focus too, and its radii (`paint::radial`): a circle to the box's farthest
 * corner for CSS, the ellipse inscribed in the box for a path.
 */
export function radialEllipse(layout: PaintLayout): { centre: PaintPoint; radiusX: number; radiusY: number } {
  const { x, y, width, height } = layout.rect;
  const centre = point(x + width / 2, y + height / 2);
  if (layout.reading === 'css') {
    const radius = coordinate(Math.hypot(width, height) / 2);
    return { centre, radiusX: radius, radiusY: radius };
  }
  return { centre, radiusX: coordinate(width / 2), radiusY: coordinate(height / 2) };
}

/** A closed polygon through `corners`. */
const polygon = (corners: [number, number][]): TileCommand[] => [
  ...corners.map(([x, y], index): TileCommand => ({ kind: index ? 'L' : 'M', to: point(x, y) })),
  { kind: 'Z' },
];

/**
 * The tile of a pattern with `scale`, permille of 1 mm, laid out in `rect` as the canvas's CSS background laid it out
 * (`paint::tile`), with the tile's side `s` the scale in micrometres within `PATTERN_SIZES`:
 *
 * - **dots**: tiles `s` wide from the box's top-left corner, a dot at the centre of each, its radius halfway along
 *   CSS's blur from `max(1px, 0.12 s)` to `max(1px, 0.13 s)`: a CSS pixel for tiles up to 2.035 mm, `s / 8` from
 *   2.205 mm;
 * - **diagonal**: stripes from top left to bottom right, 0.2 `s` wide every 0.6 `s` across, counted from the box's
 *   bottom-left corner: tiles `0.6 √2 s` wide from that corner, each with a stripe along its diagonal, below it, and
 *   one across its top-right corner;
 * - **grid**: lines 0.1 `s` wide every `s`, counted from the box's bottom-left corner: tiles `s` wide from that corner,
 *   each with a line along its top and one down its right side.
 */
export function patternTile(pattern: 'dots' | 'diagonal' | 'grid', scale: number, rect: PaintRect): PaintTile {
  const side = Math.max(PATTERN_SIZES[0], Math.min(PATTERN_SIZES[1], scale));
  const bottomLeft = point(rect.x, rect.y + rect.height);
  if (pattern === 'dots') {
    const radius = (Math.max(CSS_PIXEL, 0.12 * side) + Math.max(CSS_PIXEL, 0.13 * side)) / 2;
    const [c, k] = [side / 2, radius * KAPPA];
    const at = (x: number, y: number) => point(c + x, c + y);
    return {
      origin: point(rect.x, rect.y),
      size: side,
      // Four cubic curves from its rightmost point, clockwise on the page.
      marks: [
        { kind: 'M', to: at(radius, 0) },
        { kind: 'C', control1: at(radius, k), control2: at(k, radius), to: at(0, radius) },
        { kind: 'C', control1: at(-k, radius), control2: at(-radius, k), to: at(-radius, 0) },
        { kind: 'C', control1: at(-radius, -k), control2: at(-k, -radius), to: at(0, -radius) },
        { kind: 'C', control1: at(k, -radius), control2: at(radius, -k), to: at(radius, 0) },
        { kind: 'Z' },
      ],
    };
  }
  if (pattern === 'diagonal') {
    const size = coordinate(0.6 * Math.SQRT2 * side);
    // The stripe along the diagonal is a third of the tile across and the one in the corner the rest of it, so that
    // each meets the next tile's other stripe exactly.
    const third = coordinate(size / 3);
    const rest = coordinate(size - third);
    return {
      origin: bottomLeft,
      size,
      marks: [
        ...polygon([
          [rest, 0],
          [size, 0],
          [size, third],
        ]),
        ...polygon([
          [0, 0],
          [size, size],
          [rest, size],
          [0, third],
        ]),
      ],
    };
  }
  const line = coordinate(0.1 * side);
  return {
    origin: bottomLeft,
    size: side,
    marks: [
      ...polygon([
        [0, 0],
        [side, 0],
        [side, line],
        [0, line],
      ]),
      ...polygon([
        [side - line, line],
        [side, line],
        [side, side],
        [side - line, side],
      ]),
    ],
  };
}

/** The smallest upright rectangle round the points added to it. */
class Span {
  #low?: PaintPoint;
  #high?: PaintPoint;
  add(at: PaintPoint) {
    this.#low = this.#low ? { x: Math.min(this.#low.x, at.x), y: Math.min(this.#low.y, at.y) } : at;
    this.#high = this.#high ? { x: Math.max(this.#high.x, at.x), y: Math.max(this.#high.y, at.y) } : at;
  }
  rect(): PaintRect | undefined {
    if (!this.#low || !this.#high) return undefined;
    return { x: this.#low.x, y: this.#low.y, width: this.#high.x - this.#low.x, height: this.#high.y - this.#low.y };
  }
}
const inside = (t: number): number[] => (t > 0 && t < 1 ? [t] : []);
/** Where between its ends, strictly, a quadratic curve along one axis turns. */
function quadraticExtreme(from: number, control: number, to: number): number[] {
  const denominator = from - 2 * control + to;
  return denominator === 0 ? [] : inside((from - control) / denominator);
}
/**
 * Where between its ends, strictly, a cubic curve along one axis turns: the roots of its derivative, `a t² + b t + c`,
 * inside (0, 1). They are `q / a` and `c / q` with `q = -(b + sign(b) √(b² - 4ac)) / 2`, which subtracts no two
 * numbers that may be nearly equal, so a quadratic curve written as a cubic, where `a` is all but 0 and one root lies
 * far outside, keeps the other exact (mb-studio-sdk's fix to `paint::cubic_extremes`).
 */
function cubicExtremes(p0: number, p1: number, p2: number, p3: number): number[] {
  const a = -p0 + 3 * p1 - 3 * p2 + p3;
  const b = 2 * (p0 - 2 * p1 + p2);
  const c = p1 - p0;
  if (a === 0) return b === 0 ? [] : inside(-c / b);
  const discriminant = b * b - 4 * a * c;
  if (discriminant < 0) return [];
  const q = -(b + (b < 0 ? -1 : 1) * Math.sqrt(discriminant)) / 2;
  return q === 0 ? [] : [...inside(q / a), ...inside(c / q)];
}
const quadraticAt = (from: PaintPoint, control: PaintPoint, to: PaintPoint, t: number): PaintPoint => {
  const u = 1 - t;
  return {
    x: u * u * from.x + 2 * u * t * control.x + t * t * to.x,
    y: u * u * from.y + 2 * u * t * control.y + t * t * to.y,
  };
};
const cubicAt = (p0: PaintPoint, p1: PaintPoint, p2: PaintPoint, p3: PaintPoint, t: number): PaintPoint => {
  const u = 1 - t;
  const [a, b, c, d] = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
  return { x: a * p0.x + b * p1.x + c * p2.x + d * p3.x, y: a * p0.y + b * p1.y + c * p2.y + d * p3.y };
};

/**
 * The box a path's paints are laid out in (`paint::path_box`): the box its geometry spans in its element's box
 * `bounds`, as SVG's `objectBoundingBox` reads it (the curves' extremes, not their control points, and every point a
 * move goes to), or `bounds` itself when the geometry spans no width or no height, where SVG would paint nothing with
 * such a gradient. The commands are fractions of `bounds`, as the model holds them, placed as the scene places them.
 */
export function pathBox(commands: readonly PathCommand[], bounds: PaintRect): PaintRect {
  const at = (x: number, y: number) => point(bounds.x + x * bounds.width, bounds.y + y * bounds.height);
  const span = new Span();
  let current: PaintPoint = { x: 0, y: 0 };
  let start = current;
  for (const command of commands) {
    if (command.kind === 'M' || command.kind === 'L') {
      const to = at(...command.values);
      span.add(to);
      if (command.kind === 'M') start = to;
      current = to;
    } else if (command.kind === 'Q') {
      const [cx, cy, x, y] = command.values;
      const [control, to] = [at(cx, cy), at(x, y)];
      span.add(to);
      for (const t of [
        ...quadraticExtreme(current.x, control.x, to.x),
        ...quadraticExtreme(current.y, control.y, to.y),
      ])
        span.add(quadraticAt(current, control, to, t));
      current = to;
    } else if (command.kind === 'C') {
      const [x1, y1, x2, y2, x, y] = command.values;
      const [first, second, to] = [at(x1, y1), at(x2, y2), at(x, y)];
      span.add(to);
      for (const t of [
        ...cubicExtremes(current.x, first.x, second.x, to.x),
        ...cubicExtremes(current.y, first.y, second.y, to.y),
      ])
        span.add(cubicAt(current, first, second, to, t));
      current = to;
    } else current = start;
  }
  const rect = span.rect();
  return rect && rect.width > 0 && rect.height > 0 ? rect : bounds;
}

/**
 * How an element's paints are laid out, in its box `bounds` (unturned; the paint turns with the element): a path's in
 * the unit square of the box its geometry spans, every other type's as CSS reads its box. An outline's paint is laid
 * out as the fill's.
 */
export function elementPaintLayout(element: LabelElement, bounds: PaintRect): PaintLayout {
  return element.type === 'path'
    ? { reading: 'unit-square', rect: pathBox(element.commands, bounds) }
    : { reading: 'css', rect: bounds };
}
/** How a page's background is laid out: as CSS reads its bleed box, in micrometres from the page's corner. */
export function backgroundLayout(size: { width: number; height: number }, bleed: number): PaintLayout {
  return {
    reading: 'css',
    rect: { x: -bleed, y: -bleed, width: size.width + 2 * bleed, height: size.height + 2 * bleed },
  };
}

/** A gradient's stops in its order, each offset within 0 to 1,000 and at least the largest before it, as CSS and SVG. */
function fixedStops(stops: readonly { offset: number; color: ColorRef }[]): PaintStop[] {
  let largest = 0;
  return stops.map((stop) => {
    largest = Math.max(largest, Math.max(0, Math.min(1000, stop.offset)));
    return { offset: largest, color: stop.color };
  });
}

/**
 * A paint of the document laid out as `layout` says, as the scene's builder lays it out (`Builder::paint`). A gradient
 * with fewer than two stops, which the schema refuses, is the one colour the canvas showed for it.
 */
export function layOutPaint(paint: Paint, layout: PaintLayout): LaidOutPaint {
  if (paint.type === 'solid') return { type: 'solid', color: paint.color };
  if (paint.type === 'pattern')
    return {
      type: 'pattern',
      pattern: paint.pattern,
      foreground: paint.foreground,
      background: paint.background,
      tile: patternTile(paint.pattern, paint.scale ?? 1000, layout.rect),
    };
  if (paint.stops.length < 2) return { type: 'solid', color: paint.stops[0]?.color ?? BLACK };
  const stops = fixedStops(paint.stops);
  if (paint.type === 'radial') return { type: 'elliptical', ...radialEllipse(layout), stops };
  return { type: 'axial', ...linearEnds(paint.angle ?? 0, layout), stops };
}

/** A stop as SVG writes it: its offset from 0 to 1, its colour without alpha, and its alpha as its opacity. */
export interface SvgStop {
  offset: number;
  colour: string;
  opacity: number;
}
/**
 * How many parts each span between two stops whose colour and alpha both differ is cut into for `svgStops`: a renderer
 * that mixes premultiplied then strays from straight mixing by at most `255 / (4 × 8²)`, about 1/255, at the middle of
 * each part, where it strayed by up to 64/255 between black and transparent white.
 */
export const STRAIGHT_ALPHA_PARTS = 8;
const channels = (colour: ColorRef): [number, number, number, number] => {
  const hex = opaqueHex(colour);
  return [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) || 0).concat(colourAlpha(colour)) as [
    number,
    number,
    number,
    number,
  ];
};
const hexByte = (value: number) =>
  Math.round(Math.max(0, Math.min(255, value)))
    .toString(16)
    .padStart(2, '0');

/**
 * A gradient's stops as SVG stops, mixed with straight alpha in every renderer (decision 17). SVG gradients mix their
 * stops straight in Chromium and resvg, as the print does, while CSS mixes premultiplied; a renderer that mixes SVG
 * premultiplied would darken the span between two stops whose colour and alpha both differ. Each such span is cut into
 * `STRAIGHT_ALPHA_PARTS` parts by stops of the colour and alpha straight mixing gives there, which change nothing where
 * the renderer mixes straight. A span between two stops at the same offset, a hard edge, is left as it is.
 */
export function svgStops(stops: readonly PaintStop[]): SvgStop[] {
  const result: SvgStop[] = [];
  const push = (offset: number, [r, g, b, a]: number[]) =>
    result.push({ offset: offset / 1000, colour: `#${hexByte(r)}${hexByte(g)}${hexByte(b)}`, opacity: a });
  stops.forEach((stop, index) => {
    const here = channels(stop.color);
    const before = stops[index - 1];
    if (before && before.offset < stop.offset) {
      const from = channels(before.color);
      const colourDiffers = from.slice(0, 3).some((value, channel) => value !== here[channel]);
      if (colourDiffers && from[3] !== here[3])
        for (let part = 1; part < STRAIGHT_ALPHA_PARTS; part += 1) {
          const t = part / STRAIGHT_ALPHA_PARTS;
          push(
            before.offset + (stop.offset - before.offset) * t,
            from.map((value, channel) => value + (here[channel] - value) * t),
          );
        }
    }
    result.push({ offset: stop.offset / 1000, colour: opaqueHex(stop.color), opacity: colourAlpha(stop.color) });
  });
  return result;
}

/** A colour as SVG writes it: without alpha, and its alpha as an opacity. */
export interface SvgColour {
  colour: string;
  opacity: number;
}
const svgColour = (colour: ColorRef): SvgColour => ({ colour: opaqueHex(colour), opacity: colourAlpha(colour) });

/**
 * An SVG paint server, in user units of millimetres from the micrometres of a laid-out paint: a `linearGradient`,
 * a `radialGradient` or a `pattern`, each in `userSpaceOnUse` units. `transform`, when given, maps those millimetres to
 * the user space of the shape that uses it, as a path's drawing on the canvas needs (its user space is its box's unit
 * square), and precedes the server's own transform.
 */
export type SvgPaintServer =
  | { kind: 'linearGradient'; x1: number; y1: number; x2: number; y2: number; transform?: string; stops: SvgStop[] }
  | { kind: 'radialGradient'; cx: number; cy: number; r: number; transform?: string; stops: SvgStop[] }
  | {
      kind: 'pattern';
      x: number;
      y: number;
      size: number;
      transform?: string;
      background: SvgColour;
      foreground: SvgColour;
      /** The marks' path data, in millimetres from the tile's corner. */
      marks: string;
    };

/** Millimetres from micrometres, to the nanometre, as the scene holds its points. */
const mm = (micrometres: number): number => Math.round(micrometres * 1000) / 1_000_000 + 0;
const joinTransforms = (...parts: (string | undefined)[]) => parts.filter(Boolean).join(' ') || undefined;

/** The path data of a tile's marks, in millimetres. */
export function tileMarksPathData(marks: readonly TileCommand[]): string {
  return marks
    .map((command) =>
      command.kind === 'Z'
        ? 'Z'
        : command.kind === 'C'
          ? `C${mm(command.control1.x)} ${mm(command.control1.y)} ${mm(command.control2.x)} ${mm(command.control2.y)} ${mm(command.to.x)} ${mm(command.to.y)}`
          : `${command.kind}${mm(command.to.x)} ${mm(command.to.y)}`,
    )
    .join('');
}

/** The SVG paint server of a gradient or a pattern laid out on the page (see `SvgPaintServer`). */
export function svgPaintServer(paint: Exclude<LaidOutPaint, { type: 'solid' }>, transform?: string): SvgPaintServer {
  if (paint.type === 'pattern')
    return {
      kind: 'pattern',
      x: mm(paint.tile.origin.x),
      y: mm(paint.tile.origin.y),
      size: mm(paint.tile.size),
      transform,
      background: svgColour(paint.background),
      foreground: svgColour(paint.foreground),
      marks: tileMarksPathData(paint.tile.marks),
    };
  const stops = svgStops(paint.stops);
  if (paint.type === 'axial')
    return {
      kind: 'linearGradient',
      x1: mm(paint.start.x),
      y1: mm(paint.start.y),
      x2: mm(paint.end.x),
      y2: mm(paint.end.y),
      transform,
      stops,
    };
  const [cx, cy] = [mm(paint.centre.x), mm(paint.centre.y)];
  if (paint.radiusX === paint.radiusY)
    return { kind: 'radialGradient', cx, cy, r: mm(paint.radiusX), transform, stops };
  // An ellipse: the unit circle, scaled to its radii about its centre.
  return {
    kind: 'radialGradient',
    cx: 0,
    cy: 0,
    r: 1,
    transform: joinTransforms(transform, `translate(${cx} ${cy}) scale(${mm(paint.radiusX)} ${mm(paint.radiusY)})`),
    stops,
  };
}

/** The colour `paint` shows where one colour stands for it: a solid's, else none (it needs a paint server). */
export const solidColour = (paint: LaidOutPaint): string | undefined =>
  paint.type === 'solid' ? colourHex(paint.color) : undefined;
