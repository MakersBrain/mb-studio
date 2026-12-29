// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The scene's own reading of a page (mb-studio-sdk's `fixtures/scene/`, story E4-06), evaluated pixel by pixel, for
 * browser tests that hold a drawing of the page to it (story E4-50): where each shape's fill and outline lie, as
 * `scene/outline.rs` places them, and the colour its paint gives at a point, as `scene/paint.rs` lays it out and every
 * backend mixes it, with straight alpha. A pixel is compared only inside a shape and away from every edge, of the
 * shape, of a dash, of a pattern's mark or of a hard stop, as E4-06's review probe compared them.
 */

/** A point or a length, in micrometres. */
export interface Point {
  x: number;
  y: number;
}
interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}
type Colour = string;
type Stops = { offset: number; colour: Colour }[];
type MarkCommand = { M: Point } | { L: Point } | { C: [Point, Point, Point] } | 'Z';
export type ScenePaint =
  | { type: 'solid'; colour: Colour }
  | { type: 'axial'; start: Point; end: Point; stops: Stops }
  | { type: 'elliptical'; centre: Point; radiusX: Point; radiusY: Point; focus: Point; stops: Stops }
  | {
      type: 'pattern';
      pattern: string;
      foreground: Colour;
      background: Colour;
      tile: { origin: Point; size: number; marks: MarkCommand[] };
    };
type Geometry =
  | { kind: 'rect'; radius: number }
  | { kind: 'ellipse' }
  | { kind: 'triangle' }
  | { kind: 'polygon'; points: Point[] }
  | { kind: 'path'; commands: MarkCommand[]; fillRule: 'nonzero' | 'evenodd' }
  | { kind: 'line'; from: Point; to: Point };
export interface SceneShape {
  type: 'shape';
  bounds: Rect;
  geometry: Geometry;
  fill?: ScenePaint;
  stroke?: { paint: ScenePaint; width: number; dash?: number[]; cap: string; join: string };
  alpha: number;
}
export interface SceneGroup {
  type: 'group';
  element: number;
  transform?: { kind: 'rotate'; millidegrees: number; centre: Point };
  items: SceneShape[];
}
/** One page of a scene fixture. */
export interface ScenePage {
  page: string;
  scene: { size: { width: number; height: number }; items: SceneGroup[] };
}

/** A colour as straight red, green, blue from 0 to 255 and alpha from 0 to 1. */
type Rgba = [number, number, number, number];
const rgba = (colour: Colour): Rgba => {
  const hex = colour.replace('#', '');
  const channel = (at: number) => parseInt(hex.slice(at, at + 2), 16);
  return [channel(0), channel(2), channel(4), hex.length === 8 ? channel(6) / 255 : 1];
};
const mix = (a: Rgba, b: Rgba, t: number): Rgba => a.map((value, index) => value + (b[index] - value) * t) as Rgba;
/** `top` over `under`, straight. */
function over(top: Rgba, under: Rgba): Rgba {
  const alpha = top[3] + under[3] * (1 - top[3]);
  if (alpha === 0) return [0, 0, 0, 0];
  const channel = (index: number) => (top[index] * top[3] + under[index] * under[3] * (1 - top[3])) / alpha;
  return [channel(0), channel(1), channel(2), alpha];
}

/** A gradient's colour at `t` from 0 to 1, padded past its ends, mixed straight between its stops. */
function gradientAt(stops: Stops, t: number): Rgba {
  const at = Math.max(0, Math.min(1, t)) * 1000;
  if (at <= stops[0].offset) return rgba(stops[0].colour);
  for (let index = 1; index < stops.length; index += 1) {
    const [before, after] = [stops[index - 1], stops[index]];
    if (at < after.offset)
      return mix(rgba(before.colour), rgba(after.colour), (at - before.offset) / (after.offset - before.offset));
  }
  return rgba(stops.at(-1)!.colour);
}

/** A path as closed or open polylines, its curves flattened. */
interface Polyline {
  points: Point[];
  closed: boolean;
}
const CURVE_STEPS = 48;
function flatten(commands: MarkCommand[]): Polyline[] {
  const lines: Polyline[] = [];
  let current: Polyline | undefined;
  let at: Point = { x: 0, y: 0 };
  for (const command of commands) {
    if (command === 'Z') {
      if (current) {
        current.closed = true;
        at = current.points[0];
        current = undefined;
      }
      continue;
    }
    if ('M' in command) {
      current = { points: [command.M], closed: false };
      lines.push(current);
      at = command.M;
      continue;
    }
    if (!current) {
      current = { points: [at], closed: false };
      lines.push(current);
    }
    if ('L' in command) {
      current.points.push(command.L);
      at = command.L;
    } else {
      const [p1, p2, p3] = command.C;
      const p0 = at;
      for (let step = 1; step <= CURVE_STEPS; step += 1) {
        const t = step / CURVE_STEPS;
        const u = 1 - t;
        const [a, b, c, d] = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
        current.points.push({
          x: a * p0.x + b * p1.x + c * p2.x + d * p3.x,
          y: a * p0.y + b * p1.y + c * p2.y + d * p3.y,
        });
      }
      at = p3;
    }
  }
  return lines;
}
/** The winding number of `p` about the polylines, each closed as a fill closes it. */
function winding(lines: Polyline[], p: Point): number {
  let count = 0;
  for (const { points } of lines)
    for (let index = 0; index < points.length; index += 1) {
      const a = points[index];
      const b = points[(index + 1) % points.length];
      if (a.y <= p.y) {
        if (b.y > p.y && (b.x - a.x) * (p.y - a.y) - (p.x - a.x) * (b.y - a.y) > 0) count += 1;
      } else if (b.y <= p.y && (b.x - a.x) * (p.y - a.y) - (p.x - a.x) * (b.y - a.y) < 0) count -= 1;
    }
  return count;
}
/** The segments of the polylines, each closed one with its closing segment, or every one when `asFilled`. */
function segments(lines: Polyline[], asFilled: boolean): [Point, Point][] {
  return lines.flatMap(({ points, closed }) => {
    const count = closed || asFilled ? points.length : points.length - 1;
    return Array.from({ length: Math.max(0, count) }, (_, index): [Point, Point] => [
      points[index],
      points[(index + 1) % points.length],
    ]);
  });
}
/** How far `p` lies from the segment, and where along it the nearest point is, from 0 to 1. */
function nearest([a, b]: [Point, Point], p: Point): { distance: number; t: number } {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const length = dx * dx + dy * dy;
  const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length));
  return { distance: Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy)), t };
}

/** The colour a paint gives at a point of the page, with straight alpha (`paint.rs`). */
export function paintAt(paint: ScenePaint, p: Point): Rgba {
  if (paint.type === 'solid') return rgba(paint.colour);
  if (paint.type === 'axial') {
    const [ax, ay] = [paint.end.x - paint.start.x, paint.end.y - paint.start.y];
    return gradientAt(paint.stops, ((p.x - paint.start.x) * ax + (p.y - paint.start.y) * ay) / (ax * ax + ay * ay));
  }
  if (paint.type === 'elliptical') {
    // The document's radial gradients are upright, their focus at their centre.
    const [dx, dy] = [(p.x - paint.centre.x) / paint.radiusX.x, (p.y - paint.centre.y) / paint.radiusY.y];
    return gradientAt(paint.stops, Math.hypot(dx, dy));
  }
  const { origin, size, marks } = paint.tile;
  const local = {
    x: (((p.x - origin.x) % size) + size) % size,
    y: (((p.y - origin.y) % size) + size) % size,
  };
  const background = rgba(paint.background);
  return winding(markLines(marks), local) !== 0 ? over(rgba(paint.foreground), background) : background;
}
const markCache = new WeakMap<MarkCommand[], Polyline[]>();
function markLines(marks: MarkCommand[]): Polyline[] {
  let lines = markCache.get(marks);
  if (!lines) markCache.set(marks, (lines = flatten(marks)));
  return lines;
}

/** How a renderer draws a shape's outline, where it differs from the scene. */
export interface Drawing {
  /**
   * The outline of a rectangle or an ellipse centred on its box's edge, its fill the whole box, as `formats/svg-export.ts`
   * draws them until E4-29, where the scene insets both by half the outline's width.
   */
  centredBoxOutline?: boolean;
  /**
   * A path's outline as wide, everywhere, as it is across its box's longer side: the canvas draws a path in its box's
   * unit square stretched to the box, so its outline is that much narrower along the box's shorter side.
   */
  stretchedPathOutline?: boolean;
}
/** Which of a shape's layers a point lies in, or `undefined` where it lies near an edge. */
export interface Layers {
  fill: boolean;
  stroke: boolean;
}
const KAPPA = 0.5522847498307934;
/** The path a shape is filled and outlined along (`Shape::outline`), as `drawing` draws it. */
function outlineOf(shape: SceneShape, drawing: Drawing): MarkCommand[] {
  const width = drawing.centredBoxOutline ? 0 : (shape.stroke?.width ?? 0);
  const { x, y, width: w, height: h } = shape.bounds;
  const inner = { x: x + width / 2, y: y + width / 2, width: w - width, height: h - width };
  const at = (px: number, py: number) => ({ x: px, y: py });
  const geometry = shape.geometry;
  if (geometry.kind === 'rect') {
    if (inner.width <= 0 || inner.height <= 0) return [];
    const [right, bottom] = [inner.x + inner.width, inner.y + inner.height];
    const rx = Math.max(0, Math.min(geometry.radius, inner.width / 2));
    const ry = Math.max(0, Math.min(geometry.radius, inner.height / 2));
    if (rx === 0 || ry === 0)
      return [
        { M: at(inner.x, inner.y) },
        { L: at(right, inner.y) },
        { L: at(right, bottom) },
        { L: at(inner.x, bottom) },
        'Z',
      ];
    const [kx, ky] = [rx * KAPPA, ry * KAPPA];
    return [
      { M: at(inner.x + rx, inner.y) },
      { L: at(right - rx, inner.y) },
      { C: [at(right - rx + kx, inner.y), at(right, inner.y + ry - ky), at(right, inner.y + ry)] },
      { L: at(right, bottom - ry) },
      { C: [at(right, bottom - ry + ky), at(right - rx + kx, bottom), at(right - rx, bottom)] },
      { L: at(inner.x + rx, bottom) },
      { C: [at(inner.x + rx - kx, bottom), at(inner.x, bottom - ry + ky), at(inner.x, bottom - ry)] },
      { L: at(inner.x, inner.y + ry) },
      { C: [at(inner.x, inner.y + ry - ky), at(inner.x + rx - kx, inner.y), at(inner.x + rx, inner.y)] },
      'Z',
    ];
  }
  if (geometry.kind === 'ellipse') {
    if (inner.width <= 0 || inner.height <= 0) return [];
    const [cx, cy, rx, ry] = [inner.x + inner.width / 2, inner.y + inner.height / 2, inner.width / 2, inner.height / 2];
    const [kx, ky] = [rx * KAPPA, ry * KAPPA];
    return [
      { M: at(cx + rx, cy) },
      { C: [at(cx + rx, cy + ky), at(cx + kx, cy + ry), at(cx, cy + ry)] },
      { C: [at(cx - kx, cy + ry), at(cx - rx, cy + ky), at(cx - rx, cy)] },
      { C: [at(cx - rx, cy - ky), at(cx - kx, cy - ry), at(cx, cy - ry)] },
      { C: [at(cx + kx, cy - ry), at(cx + rx, cy - ky), at(cx + rx, cy)] },
      'Z',
    ];
  }
  if (geometry.kind === 'triangle') return [{ M: at(x + w / 2, y) }, { L: at(x + w, y + h) }, { L: at(x, y + h) }, 'Z'];
  if (geometry.kind === 'polygon')
    return [...geometry.points.map((point, index) => (index ? { L: point } : { M: point })), 'Z'];
  if (geometry.kind === 'path') return geometry.commands;
  return [{ M: geometry.from }, { L: geometry.to }];
}

/** A shape of the scene, ready to say which of its layers each point lies in and what colour it shows there. */
export class ShapeSampler {
  readonly #shape: SceneShape;
  readonly #group: SceneGroup;
  readonly #fill: Polyline[];
  readonly #fillSegments: [Point, Point][];
  readonly #strokeSegments: { segment: [Point, Point]; start: number; length: number }[];
  readonly #openEnds: Point[];
  readonly #corners: Point[];
  readonly #strokeHalf: number;
  readonly #fillRule: 'nonzero' | 'evenodd';

  constructor(group: SceneGroup, shape: SceneShape, drawing: Drawing = {}) {
    this.#group = group;
    this.#shape = shape;
    const lines = flatten(outlineOf(shape, drawing));
    this.#fill = lines;
    this.#fillSegments = segments(lines, true);
    let travelled = 0;
    this.#strokeSegments = segments(lines, false).map((segment) => {
      const length = Math.hypot(segment[1].x - segment[0].x, segment[1].y - segment[0].y);
      const entry = { segment, start: travelled, length };
      travelled += length;
      return entry;
    });
    this.#openEnds = lines.filter((line) => !line.closed).flatMap((line) => [line.points[0], line.points.at(-1)!]);
    // The corners a dash may turn: where the outline turns by more than a few degrees.
    this.#corners = lines.flatMap(({ points, closed }) =>
      points.filter((point, index) => {
        const before = points[index - 1] ?? (closed ? points.at(-1) : undefined);
        const after = points[index + 1] ?? (closed ? points[0] : undefined);
        if (!before || !after) return false;
        const turn = Math.abs(
          Math.atan2(after.y - point.y, after.x - point.x) - Math.atan2(point.y - before.y, point.x - before.x),
        );
        return Math.min(turn, 2 * Math.PI - turn) > (8 * Math.PI) / 180;
      }),
    );
    const width = shape.stroke?.width ?? 0;
    const { width: w, height: h } = shape.bounds;
    this.#strokeHalf =
      drawing.stretchedPathOutline && shape.geometry.kind === 'path'
        ? ((width / 2) * Math.min(w, h)) / Math.max(w, h)
        : width / 2;
    this.#fillRule = shape.geometry.kind === 'path' ? shape.geometry.fillRule : 'nonzero';
  }

  /** The point of the shape's own coordinates that the page point `p` shows: the group's turn undone. */
  local(p: Point): Point {
    const transform = this.#group.transform;
    if (!transform) return p;
    const radians = (-transform.millidegrees / 1000) * (Math.PI / 180);
    const [cos, sin, c] = [Math.cos(radians), Math.sin(radians), transform.centre];
    return { x: c.x + (p.x - c.x) * cos - (p.y - c.y) * sin, y: c.y + (p.x - c.x) * sin + (p.y - c.y) * cos };
  }

  /** The page rectangle that holds the shape and its outline, turned. */
  extent(): Rect {
    const { x, y, width, height } = this.#shape.bounds;
    const grow = (this.#shape.stroke?.width ?? 0) * 2;
    const transform = this.#group.transform;
    if (!transform) return { x: x - grow, y: y - grow, width: width + 2 * grow, height: height + 2 * grow };
    const radius = Math.hypot(width, height) / 2 + grow;
    return { x: x + width / 2 - radius, y: y + height / 2 - radius, width: 2 * radius, height: 2 * radius };
  }

  /**
   * The layers the shape's local point `q` lies in, or `undefined` within `margin` of an edge: of the fill, of the
   * outline, of a dash, or of an open end's cap.
   */
  layers(q: Point, margin: number): Layers | undefined {
    const shape = this.#shape;
    let fill = false;
    if (shape.fill) {
      const edge = Math.min(...this.#fillSegments.map((segment) => nearest(segment, q).distance));
      if (edge < margin) return undefined;
      const turns = winding(this.#fill, q);
      fill = this.#fillRule === 'evenodd' ? turns % 2 !== 0 : turns !== 0;
    }
    let stroke = false;
    if (shape.stroke && this.#strokeSegments.length) {
      let best = { distance: Infinity, along: 0 };
      for (const { segment, start, length } of this.#strokeSegments) {
        const { distance, t } = nearest(segment, q);
        if (distance < best.distance) best = { distance, along: start + t * length };
      }
      const half = this.#strokeHalf;
      const fullHalf = shape.stroke.width / 2;
      if (best.distance > half - margin && best.distance < fullHalf + margin) return undefined;
      stroke = best.distance <= half - margin;
      if (stroke && this.#openEnds.some((end) => Math.hypot(q.x - end.x, q.y - end.y) < fullHalf + margin))
        return undefined;
      const dash = shape.stroke.dash;
      // A dash with round or square caps reaches past its length: the test leaves its outline out.
      if (dash?.length && shape.stroke.cap !== 'butt' && best.distance < fullHalf + margin) return undefined;
      if (stroke && dash?.length) {
        if (this.#corners.some((corner) => Math.hypot(q.x - corner.x, q.y - corner.y) < fullHalf + margin))
          return undefined;
        const period = dash.reduce((sum, value) => sum + value, 0);
        let phase = best.along % period;
        let on = true;
        for (const value of dash) {
          if (phase < value) {
            if (phase < margin || value - phase < margin) return undefined;
            break;
          }
          phase -= value;
          on = !on;
        }
        stroke = on;
      }
    }
    return fill || stroke ? { fill, stroke } : undefined;
  }

  /** The colour the shape shows at its local point `q` over white, in the layers given, from 0 to 255. */
  colour(q: Point, layers: Layers): [number, number, number] {
    let drawn: Rgba = [0, 0, 0, 0];
    if (layers.fill && this.#shape.fill) drawn = over(paintAt(this.#shape.fill, q), drawn);
    if (layers.stroke && this.#shape.stroke) drawn = over(paintAt(this.#shape.stroke.paint, q), drawn);
    drawn[3] *= this.#shape.alpha / 1000;
    const shown = over(drawn, [255, 255, 255, 1]);
    return [shown[0], shown[1], shown[2]];
  }

  /**
   * Whether `q` lies within `margin` of an edge in the paint of a layer it lies in: of a pattern's tile or of one of its
   * marks, as E4-06's review probe left them out, or of a gradient's hard stop, where its colour jumps.
   */
  nearPaintEdge(q: Point, layers: Layers, margin: number): boolean {
    const paints = [layers.fill ? this.#shape.fill : undefined, layers.stroke ? this.#shape.stroke?.paint : undefined];
    for (const paint of paints) {
      if (!paint || paint.type === 'solid') continue;
      if (paint.type === 'pattern') {
        const { origin, size, marks } = paint.tile;
        const local = {
          x: (((q.x - origin.x) % size) + size) % size,
          y: (((q.y - origin.y) % size) + size) % size,
        };
        if (Math.min(local.x, size - local.x, local.y, size - local.y) < margin) return true;
        if (segments(markLines(marks), true).some((segment) => nearest(segment, local).distance < margin)) return true;
        continue;
      }
      // A jump shows as the colours either side of `q` not averaging to its own; a slope, however steep, does.
      const centre = paintAt(paint, q);
      for (const [dx, dy] of [
        [margin, 0],
        [0, margin],
        [margin, margin],
        [margin, -margin],
      ]) {
        const ahead = paintAt(paint, { x: q.x + dx, y: q.y + dy });
        const behind = paintAt(paint, { x: q.x - dx, y: q.y - dy });
        if (
          centre.some((value, index) => Math.abs(ahead[index] + behind[index] - 2 * value) > (index < 3 ? 6 : 6 / 255))
        )
          return true;
      }
    }
    return false;
  }
}

/** The pixels of an image as straight RGBA, row by row. */
export interface Pixels {
  width: number;
  height: number;
  data: Uint8Array;
}
/** Where an image shows the page: the page's top-left corner in the image's pixels, and pixels per micrometre. */
export interface Placement {
  left: number;
  top: number;
  scale: number;
}
/** One pixel that strays from the scene's paint by more than the tolerance. */
export interface Stray {
  element: number;
  x: number;
  y: number;
  shown: number[];
  expected: number[];
}
/**
 * Compares each pixel inside the shapes of `groups`, away from their edges, with the scene's paint at its centre: the
 * pixels compared for each element and the largest difference in a channel there, and the pixels that differ by more
 * than `tolerance`. A pixel is compared
 * where every drawing of `drawings` puts it in the same layers, so that a renderer's own geometry, where it differs from
 * the scene's, is left out. `margin`, from every edge of a shape and of its paint, is in pixels.
 */
export function compareWithScene(
  image: Pixels,
  placement: Placement,
  groups: SceneGroup[],
  drawings: Drawing[],
  { tolerance = 4, margin = 1.5 }: { tolerance?: number; margin?: number } = {},
): { compared: Map<number, number>; strays: Stray[]; largest: Map<number, number> } {
  const compared = new Map<number, number>();
  const strays: Stray[] = [];
  const largest = new Map<number, number>();
  const marginUm = margin / placement.scale;
  for (const group of groups) {
    for (const shape of group.items) {
      const samplers = drawings.map((drawing) => new ShapeSampler(group, shape, drawing));
      const extent = samplers[0].extent();
      const [left, top] = [
        Math.max(0, Math.floor(placement.left + extent.x * placement.scale)),
        Math.max(0, Math.floor(placement.top + extent.y * placement.scale)),
      ];
      const [right, bottom] = [
        Math.min(image.width, Math.ceil(placement.left + (extent.x + extent.width) * placement.scale)),
        Math.min(image.height, Math.ceil(placement.top + (extent.y + extent.height) * placement.scale)),
      ];
      let count = compared.get(group.element) ?? 0;
      for (let py = top; py < bottom; py += 1)
        for (let px = left; px < right; px += 1) {
          const page = {
            x: (px + 0.5 - placement.left) / placement.scale,
            y: (py + 0.5 - placement.top) / placement.scale,
          };
          const q = samplers[0].local(page);
          const layers = samplers.map((sampler) => sampler.layers(q, marginUm));
          const first = layers[0];
          if (!first || layers.some((item) => !item || item.fill !== first.fill || item.stroke !== first.stroke))
            continue;
          if (samplers[0].nearPaintEdge(q, first, marginUm)) continue;
          const expected = samplers[0].colour(q, first);
          const at = (py * image.width + px) * 4;
          const alpha = image.data[at + 3] / 255;
          const shown = [0, 1, 2].map((channel) => image.data[at + channel] * alpha + 255 * (1 - alpha));
          const difference = Math.max(...shown.map((value, channel) => Math.abs(value - expected[channel])));
          largest.set(group.element, Math.max(largest.get(group.element) ?? 0, difference));
          count += 1;
          if (difference > tolerance)
            strays.push({
              element: group.element,
              x: px,
              y: py,
              shown: shown.map(Math.round),
              expected: expected.map((value) => Math.round(value * 10) / 10),
            });
        }
      compared.set(group.element, count);
    }
  }
  return { compared, strays, largest };
}
