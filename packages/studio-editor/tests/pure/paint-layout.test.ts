// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import {
  CSS_PIXEL,
  STRAIGHT_ALPHA_PARTS,
  backgroundLayout,
  elementPaintLayout,
  layOutPaint,
  linearEnds,
  pathBox,
  patternTile,
  radialEllipse,
  svgPaintServer,
  svgStops,
  type LaidOutPaint,
  type PaintLayout,
  type PaintPoint,
  type PaintRect,
  type TileCommand,
} from '../../src/core/paint-layout.js';
import type { LabelElement, Paint, PathCommand } from '../../src/model/model.js';
import { sdkText } from '../helpers/package/sdk.js';

/**
 * Story E4-50, task 1: the canvas and the SVG export lay out a gradient or a pattern as mb-studio-sdk's scene does
 * (`crates/mb-studio-render/src/scene/paint.rs`, E4-06; decisions 17 and 18 of the E4 stories). The figures of the
 * first block are those of the scene's own tests; the second holds every paint of the shape sampler's `paints` page to
 * the scene fixture at the pin (`crates/mb-studio-render/fixtures/scene/sampler/shape-sampler.json`).
 */
const rect = (x: number, y: number, width: number, height: number): PaintRect => ({ x, y, width, height });
const css = (r: PaintRect): PaintLayout => ({ reading: 'css', rect: r });
const unit = (r: PaintRect): PaintLayout => ({ reading: 'unit-square', rect: r });
const at = (x: number, y: number): PaintPoint => ({ x, y });
/** The offset along a linear gradient of a point, from 0 to 1. */
const offsetAlong = ({ start, end }: { start: PaintPoint; end: PaintPoint }, p: PaintPoint) => {
  const [ax, ay] = [end.x - start.x, end.y - start.y];
  return ((p.x - start.x) * ax + (p.y - start.y) * ay) / (ax * ax + ay * ay);
};

describe('the scene’s own figures', () => {
  it('lays a CSS gradient up at 0, right at 90, and at 45 from corner to corner', () => {
    const box = rect(0, 0, 2000, 1000);
    expect(linearEnds(0, css(box))).toEqual({ start: at(1000, 1000), end: at(1000, 0) });
    expect(linearEnds(90_000, css(box))).toEqual({ start: at(0, 500), end: at(2000, 500) });
    expect(linearEnds(-90_000, css(box))).toEqual({ start: at(2000, 500), end: at(0, 500) });
    // `(w + h) / √2` long through the centre, 750 each way along (1, -1) / √2.
    const ends = linearEnds(45_000, css(box));
    expect(ends).toEqual({ start: at(250, 1250), end: at(1750, -250) });
    // The bottom-left corner lies on offset 0's perpendicular and the top-right one on offset 1000's.
    expect(offsetAlong(ends, at(0, 1000))).toBeCloseTo(0, 12);
    expect(offsetAlong(ends, at(2000, 0))).toBeCloseTo(1, 12);
  });

  it('turns a path’s gradient in the unit square of its box', () => {
    const box = rect(100, 200, 2000, 1000);
    expect(linearEnds(0, unit(box))).toEqual({ start: at(100, 200), end: at(2100, 200) });
    expect(linearEnds(90_000, unit(box))).toEqual({ start: at(2100, 200), end: at(2100, 1200) });
    const ends = linearEnds(45_000, unit(box));
    const half = Math.SQRT1_2;
    // `rotate(45 .5 .5)` turns the vector from (0, 0) to (1, 0) about the square's centre.
    for (const [x, y, expected] of [
      [0.5, 0.5 - half, 0],
      [0.5 + half, 0.5, 1],
      [0, 1, 0.5],
      [1, 0, 0.5],
      [0, 0, 0.5 - half],
      [1, 1, 0.5 + half],
    ])
      expect(offsetAlong(ends, at(100 + 2000 * x, 200 + 1000 * y))).toBeCloseTo(expected, 5);
  });

  it('draws a radial gradient to the farthest corner, or in the ellipse inscribed in a path’s box', () => {
    const box = rect(0, 0, 6000, 8000);
    expect(radialEllipse(css(box))).toEqual({ centre: at(3000, 4000), radiusX: 5000, radiusY: 5000 });
    expect(radialEllipse(unit(box))).toEqual({ centre: at(3000, 4000), radiusX: 3000, radiusY: 4000 });
  });

  it('sizes a tile at its scale from 0.5 to 20 mm, so 30 mm is drawn at 20', () => {
    const box = rect(1000, 2000, 9000, 7000);
    const size = (scale: number) => patternTile('grid', scale, box).size;
    expect([size(1), size(500), size(2500), size(20_000), size(30_000), size(100_000)]).toEqual([
      500, 500, 2500, 20_000, 20_000, 20_000,
    ]);
    expect(patternTile('diagonal', 1000, box).size).toBe(848.528);
  });

  it('draws a dot a CSS pixel, 264.583 µm, across up to a 2 mm tile, and 625 µm at 5 mm', () => {
    const radius = (scale: number) => {
      const tile = patternTile('dots', scale, rect(0, 0, 9000, 7000));
      const first = tile.marks[0] as Extract<TileCommand, { kind: 'M' | 'L' }>;
      return first.to.x - tile.size / 2;
    };
    expect(CSS_PIXEL).toBeCloseTo(264.583333, 6);
    expect(radius(1000)).toBeCloseTo(264.583, 9);
    expect(radius(2000)).toBeCloseTo(264.583, 9);
    // 0.12 s is 252 and 0.13 s 273: halfway between a pixel and 273.
    expect(radius(2100)).toBeCloseTo(268.792, 9);
    expect(radius(5000)).toBeCloseTo(625, 9);
    expect(radius(20_000)).toBeCloseTo(2500, 9);
    // From the box's top-left corner.
    expect(patternTile('dots', 2000, rect(1000, 2000, 9000, 7000)).origin).toEqual(at(1000, 2000));
  });

  it('lays diagonal tiles of 2,545.584 µm at 3 mm from the box’s bottom-left corner', () => {
    const tile = patternTile('diagonal', 3000, rect(105_000, 105_000, 20_000, 10_000));
    expect(tile.origin).toEqual(at(105_000, 115_000));
    expect(tile.size).toBe(2545.584);
    // A third of the tile along the diagonal, the rest across the top-right corner.
    expect(tile.marks).toEqual([
      { kind: 'M', to: at(1697.056, 0) },
      { kind: 'L', to: at(2545.584, 0) },
      { kind: 'L', to: at(2545.584, 848.528) },
      { kind: 'Z' },
      { kind: 'M', to: at(0, 0) },
      { kind: 'L', to: at(2545.584, 2545.584) },
      { kind: 'L', to: at(1697.056, 2545.584) },
      { kind: 'L', to: at(0, 848.528) },
      { kind: 'Z' },
    ]);
  });

  it('counts a grid from the box’s bottom edge, a line along each tile’s top and down its right side', () => {
    const tile = patternTile('grid', 3000, rect(155_000, 105_000, 20_000, 14_000));
    expect(tile.origin).toEqual(at(155_000, 119_000));
    expect(tile.size).toBe(3000);
    expect(tile.marks).toEqual([
      { kind: 'M', to: at(0, 0) },
      { kind: 'L', to: at(3000, 0) },
      { kind: 'L', to: at(3000, 300) },
      { kind: 'L', to: at(0, 300) },
      { kind: 'Z' },
      { kind: 'M', to: at(2700, 300) },
      { kind: 'L', to: at(3000, 300) },
      { kind: 'L', to: at(3000, 3000) },
      { kind: 'L', to: at(2700, 3000) },
      { kind: 'Z' },
    ]);
  });

  it('lays a page’s background out in its bleed box', () => {
    expect(backgroundLayout({ width: 50_000, height: 30_000 }, 3000)).toEqual(css(rect(-3000, -3000, 56_000, 36_000)));
  });
});

describe('the box a path’s paints are laid out in', () => {
  const bounds = rect(0, 0, 100, 100);
  const command = (kind: PathCommand['kind'], ...values: number[]) => ({ kind, values }) as PathCommand;

  it('spans the curves’ extremes, not their control points', () => {
    // From (10, 50) to (90, 50) through (50, 10): the curve turns at y 30.
    expect(
      pathBox([command('M', 0.1, 0.5), command('Q', 0.5, 0.1, 0.9, 0.5), command('L', 0.9, 0.6), command('Z')], bounds),
    ).toEqual(rect(10, 30, 80, 30));
    // From (0, 0) to (30, 0) through (0, 40) and (30, 40): it bulges to y 30.
    expect(pathBox([command('M', 0, 0), command('C', 0, 0.4, 0.3, 0.4, 0.3, 0)], bounds)).toEqual(rect(0, 0, 30, 30));
  });

  it('is the element’s box where the geometry spans no width or no height', () => {
    expect(pathBox([command('M', 0, 0.05), command('L', 0.3, 0.05)], bounds)).toEqual(bounds);
    expect(pathBox([], bounds)).toEqual(bounds);
  });

  it('starts a curve after a close at the subpath’s start, as the scene does', () => {
    // A box 20 mm square at (10, 10) mm. Each curve leaves (15, 15) mm, where the close went back to, and not (20,
    // 15) mm, where the line ended: from there the quadratic would turn at x 16.667 mm and the cubic at 13.431 mm. The
    // boxes are the scene's: mb-studio-sdk's `build_page_by_id` at 32fe1ef, run natively on these paths with gradients
    // at 0 and 90, gives their ends at the boxes' corners.
    const box = rect(10_000, 10_000, 20_000, 20_000);
    const closed = [command('M', 0.5, 0.5), command('L', 1, 0.5), command('Z')];
    expect(pathBox([...closed, command('Q', 0, 1, 0.5, 0.5)], box)).toEqual(rect(15_000, 20_000, 15_000, 5000));
    expect(pathBox([...closed, command('C', 0, 1, 0, 1, 0.5, 0.5)], box)).toEqual(rect(12_500, 20_000, 17_500, 7500));
    // A line after a close spans only its end, wherever it starts.
    expect(pathBox([command('M', 0, 0), command('L', 1, 0), command('Z'), command('L', 0, 1)], box)).toEqual(box);
  });

  it('finds the extreme of a quadratic curve written as a cubic, whose cubic term is all but 0', () => {
    // A quadratic from y 0.643 through 1.394 to 0.216 of a box 103,908 µm high, raised to a cubic: its controls lie two
    // thirds of the way to the quadratic's. Placed on whole nanometres, its cubic term is -3e-11 where it is 0, and
    // the usual form of the roots, `(-b ± √(b² - 4ac)) / 2a`, put its lowest point 2,455 µm too high.
    const [y0, qy, y2] = [0.643, 1.394, 0.216];
    const bounds = rect(0, 178_223, 100_000, 103_908);
    const box = pathBox(
      [command('M', 0, y0), command('C', 1 / 3, y0 + (2 / 3) * (qy - y0), 2 / 3, y2 + (2 / 3) * (qy - y2), 1, y2)],
      bounds,
    );
    // The quadratic's extreme: y0 - (y0 - qy)² / (y0 - 2 qy + y2).
    const lowest = y0 - (y0 - qy) ** 2 / (y0 - 2 * qy + y2);
    expect(box.y + box.height).toBeCloseTo(bounds.y + bounds.height * lowest, 1);
  });
});

/** A paint of the scene fixture, as its JSON holds it. */
type ScenePaint =
  | { type: 'solid'; colour: string }
  | { type: 'axial'; start: PaintPoint; end: PaintPoint; stops: { offset: number; colour: string }[] }
  | {
      type: 'elliptical';
      centre: PaintPoint;
      radiusX: PaintPoint;
      radiusY: PaintPoint;
      focus: PaintPoint;
      stops: { offset: number; colour: string }[];
    }
  | {
      type: 'pattern';
      pattern: string;
      foreground: string;
      background: string;
      tile: { origin: PaintPoint; size: number; marks: (string | Record<string, PaintPoint | PaintPoint[]>)[] };
    };
interface SceneShape {
  type: 'shape';
  fill?: ScenePaint;
  stroke?: { paint: ScenePaint };
}
const sampler = JSON.parse(sdkText('fixtures/v6/sampler/shape-sampler.mbs.json')) as {
  pages: { id: string; elements: (LabelElement & { fill?: Paint; stroke?: { paint: Paint } })[] }[];
};
const scene = JSON.parse(sdkText('crates/mb-studio-render/fixtures/scene/sampler/shape-sampler.json')) as {
  pages: { page: string; scene: { items: { element: number; items: SceneShape[] }[] } }[];
};

/** The fixture's marks as the layout writes them. */
const marks = (commands: (string | Record<string, PaintPoint | PaintPoint[]>)[]): TileCommand[] =>
  commands.map((command) => {
    if (command === 'Z') return { kind: 'Z' };
    const [kind, value] = Object.entries(command as Record<string, PaintPoint | PaintPoint[]>)[0];
    if (kind === 'C') {
      const [control1, control2, to] = value as PaintPoint[];
      return { kind: 'C', control1, control2, to };
    }
    return { kind: kind as 'M' | 'L', to: value as PaintPoint };
  });
/** The fixture's paint as `layOutPaint` lays it out, with the stops' colours as the document holds them. */
function expected(paint: ScenePaint, document: Paint): LaidOutPaint {
  if (paint.type === 'axial') return { type: 'axial', start: paint.start, end: paint.end, stops: stops(document) };
  if (paint.type === 'elliptical') {
    // The document's radial gradient is upright and has its focus at its centre.
    expect(paint.radiusX.y).toBe(0);
    expect(paint.radiusY.x).toBe(0);
    expect(paint.focus).toEqual(paint.centre);
    return {
      type: 'elliptical',
      centre: paint.centre,
      radiusX: paint.radiusX.x,
      radiusY: paint.radiusY.y,
      stops: stops(document),
    };
  }
  if (paint.type === 'pattern' && document.type === 'pattern')
    return {
      type: 'pattern',
      pattern: document.pattern,
      foreground: document.foreground,
      background: document.background,
      tile: { origin: paint.tile.origin, size: paint.tile.size, marks: marks(paint.tile.marks) },
    };
  throw new Error(`unexpected paint ${paint.type}`);
}
const stops = (paint: Paint) => (paint.type === 'linear' || paint.type === 'radial' ? paint.stops : []);
/** Every number of `value` rounded to a thousandth of a nanometre, so that the last bit of a sine does not count. */
const rounded = (value: unknown): unknown =>
  typeof value === 'number'
    ? Math.round(value * 1e6) / 1e6 + 0
    : Array.isArray(value)
      ? value.map(rounded)
      : value && typeof value === 'object'
        ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, rounded(item)]))
        : value;

describe('the shape sampler’s paints page', () => {
  const page = sampler.pages.find((item) => item.id === 'paints')!;
  const items = scene.pages.find((item) => item.page === 'paints')!.scene.items;

  it('lays out every gradient and pattern, fill and outline, as the scene fixture holds it', () => {
    let compared = 0;
    for (const group of items) {
      const element = page.elements[group.element];
      const shape = group.items.at(-1)!;
      const t = element.transform;
      const layout = elementPaintLayout(
        { ...element, commands: element.type === 'path' ? element.commands : [] } as LabelElement,
        rect(t.x, t.y, t.width, t.height),
      );
      for (const [document, laid] of [
        [element.fill, shape.fill],
        [element.stroke?.paint, shape.stroke?.paint],
      ] as const) {
        if (!document || !laid || document.type === 'solid') continue;
        expect(rounded(layOutPaint(document, layout)), element.id).toEqual(rounded(expected(laid, document)));
        compared += 1;
      }
    }
    // The page's 41 gradient and pattern fills and its 9 gradient and pattern outlines.
    expect(compared).toBe(50);
  });
});

describe('straight-alpha stops', () => {
  const linear = (from: string, to: string): Paint => ({
    type: 'linear',
    stops: [
      { offset: 0, color: from },
      { offset: 1000, color: to },
    ],
  });
  /** A colour channel over white where a renderer mixes `stops` premultiplied, at `t`. */
  const premultipliedOverWhite = (svg: ReturnType<typeof svgStops>, t: number, channel: number) => {
    const next = svg.findIndex((stop) => stop.offset >= t);
    const [a, b] = [svg[Math.max(0, next - 1)], svg[next]];
    const f = b.offset === a.offset ? 1 : (t - a.offset) / (b.offset - a.offset);
    const value = (stop: (typeof svg)[number]) => parseInt(stop.colour.slice(1 + 2 * channel, 3 + 2 * channel), 16);
    const alpha = a.opacity + (b.opacity - a.opacity) * f;
    const premultiplied = value(a) * a.opacity + (value(b) * b.opacity - value(a) * a.opacity) * f;
    return premultiplied + 255 * (1 - alpha);
  };

  it('cuts a span whose colour and alpha both change, so premultiplied mixing stays straight within 1.5/255', () => {
    const laid = layOutPaint(linear('#000000', '#ffffff80'), css(rect(0, 0, 12_000, 8000)));
    const svg = svgStops((laid as Extract<LaidOutPaint, { type: 'axial' }>).stops);
    expect(svg).toHaveLength(STRAIGHT_ALPHA_PARTS + 1);
    expect(svg[4]).toEqual({ offset: 0.5, colour: '#808080', opacity: (1 + 128 / 255) / 2 });
    // Straight at the middle: alpha 0.751, colour 127.5, so 159.2 over white; premultiplied mixing of the two stops
    // alone gives 128.
    for (let t = 0; t <= 1; t += 1 / 64) {
      const alpha = 1 + (128 / 255 - 1) * t;
      const straight = 255 * t * alpha + 255 * (1 - alpha);
      expect(Math.abs(premultipliedOverWhite(svg, t, 0) - straight)).toBeLessThan(1.5);
    }
    expect(premultipliedOverWhite(svg, 0.5, 0)).toBeCloseTo(159.2, 0);
  });

  it('leaves a span alone where only the colour, only the alpha, or nothing changes, and at a hard edge', () => {
    const stops = (paint: Paint) =>
      svgStops((layOutPaint(paint, css(rect(0, 0, 10, 10))) as Extract<LaidOutPaint, { type: 'axial' }>).stops);
    expect(stops(linear('#2E5E4E', '#FFFFFF'))).toHaveLength(2);
    expect(stops(linear('#2E5E4E', '#2E5E4E00'))).toHaveLength(2);
    expect(
      svgStops([
        { offset: 500, color: '#000000' },
        { offset: 500, color: '#ffffff80' },
      ]),
    ).toHaveLength(2);
  });

  it('writes a stop as its colour without alpha, its alpha as an opacity, and its offset fixed up as SVG fixes it', () => {
    const laid = layOutPaint(
      {
        type: 'radial',
        stops: [
          { offset: 600, color: '#ff0000cc' },
          { offset: 200, color: '#ff0000' },
        ],
      },
      css(rect(0, 0, 3000, 4000)),
    );
    expect(svgPaintServer(laid as Exclude<LaidOutPaint, { type: 'solid' }>)).toEqual({
      kind: 'radialGradient',
      cx: 1.5,
      cy: 2,
      r: 2.5,
      transform: undefined,
      stops: [
        { offset: 0.6, colour: '#ff0000', opacity: 0.8 },
        { offset: 0.6, colour: '#ff0000', opacity: 1 },
      ],
    });
  });
});

describe('SVG paint servers', () => {
  it('writes a path’s inscribed ellipse as the unit circle scaled about its centre, after the drawing’s transform', () => {
    const laid = layOutPaint(
      {
        type: 'radial',
        stops: [
          { offset: 0, color: '#000000' },
          { offset: 1000, color: '#ffffff' },
        ],
      },
      unit(rect(1000, 2000, 6000, 4000)),
    );
    expect(svgPaintServer(laid as Exclude<LaidOutPaint, { type: 'solid' }>, 'scale(0.5 0.25)')).toMatchObject({
      kind: 'radialGradient',
      cx: 0,
      cy: 0,
      r: 1,
      transform: 'scale(0.5 0.25) translate(4 4) scale(3 2)',
    });
  });

  it('writes a pattern’s tile in millimetres from its corner, its marks over its background', () => {
    const laid = layOutPaint(
      { type: 'pattern', pattern: 'grid', foreground: '#2E5E4E80', background: '#FFFFFF00', scale: 2000 },
      css(rect(130_000, 130_000, 20_000, 15_000)),
    );
    expect(svgPaintServer(laid as Exclude<LaidOutPaint, { type: 'solid' }>)).toEqual({
      kind: 'pattern',
      x: 130,
      y: 145,
      size: 2,
      transform: undefined,
      background: { colour: '#ffffff', opacity: 0 },
      foreground: { colour: '#2e5e4e', opacity: 128 / 255 },
      marks: 'M0 0L2 0L2 0.2L0 0.2ZM1.8 0.2L2 0.2L2 2L1.8 2Z',
    });
  });
});
