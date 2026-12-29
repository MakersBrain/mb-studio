// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * How the canvas draws an element: its box, the click area of triangles, the SVG drawings of shapes in millimetres and
 * the paints they fill and stroke with, and the SVG path data of paths, including a path in label space for text set
 * along it; and a page's background where it is a gradient or a pattern.
 */
import { CANVAS_PX_PER_MM } from '../../core/geometry/canvas-geometry.js';
import { shapeOutline, shapePathData } from '../../core/geometry/shape-geometry.js';
import { elementRootBounds } from '../../core/geometry/zones.js';
import { colourHex } from '../../core/colour.js';
import { paintColour, strokeWidthMm } from '../../core/paint.js';
import {
  backgroundLayout,
  elementPaintLayout,
  layOutPaint,
  svgPaintServer,
  type SvgPaintServer,
} from '../../core/paint-layout.js';
import { sameValue } from '../../core/same-value.js';
import {
  activePage,
  effectiveOpacity,
  type LabelDocument,
  type LabelElement,
  type Paint,
  type PathCommand,
  type Point,
  type ShapeElement,
  type ShapeNumbers,
} from '../../model/model.js';
import { fromMicrometres, fromPermille, toMicrometres, transformInMm } from '../../model/units.js';

const pxPerMm = CANVAS_PX_PER_MM;
type PaintedElement = Extract<
  LabelElement,
  { type: 'line' | 'rectangle' | 'ellipse' | 'triangle' | 'polygon' | 'star' | 'path' }
>;
type PathElement = Extract<LabelElement, { type: 'path' }>;

/**
 * `rank` is the element's place in the paint order, its index in the document's list, below the canvas chrome.
 * `offset` and `preview` are in millimetres. Groups are not drawn, so the element's opacity is its own times its
 * groups' (`effectiveOpacity`), as it prints (story E4-49).
 */
export const styleFor = (
  document: LabelDocument,
  element: LabelElement,
  offset: Point,
  preview: Point | undefined,
  rank: number,
) => {
  const delta = preview ?? { x: 0, y: 0 };
  const box = transformInMm(element.transform);
  const shape =
    element.type === 'line' ||
    element.type === 'rectangle' ||
    element.type === 'ellipse' ||
    element.type === 'triangle' ||
    element.type === 'polygon' ||
    element.type === 'star' ||
    element.type === 'path'
      ? element
      : undefined;
  // Every fill and outline is drawn by the shape's SVG drawing (`drawingPaints`, story E4-50); a line's outline is its
  // span, which these two give its colour and its width.
  const visual = shape
    ? `--mb-stroke:${shape.stroke ? colourHex(paintColour(shape.stroke.paint)) : 'transparent'};--mb-stroke-scale:${strokeWidthMm(shape) * pxPerMm};`
    : '';
  const left = (box.x + offset.x + delta.x) * pxPerMm;
  const top = (box.y + offset.y + delta.y) * pxPerMm;
  // A shape's element sits on whole pixels and its transform moves it the rest of the way. Chrome rounds the place of
  // an element with a transform to whole pixels, before the canvas's zoom, which would draw the shape up to half a
  // pixel times the zoom off its box (story E3-11). Text keeps its place, and the visual baselines with it.
  const [x, y, shift] = shape
    ? [Math.floor(left), Math.floor(top), `translate(${left - Math.floor(left)}px,${top - Math.floor(top)}px) `]
    : [left, top, ''];
  // A line is drawn across the middle of its box, which `--mb-middle` gives in pixels from its top (story E3-52).
  const middle = element.type === 'line' ? `--mb-middle:${(box.height * pxPerMm) / 2}px;` : '';
  return `${visual}${middle}left:${x}px;top:${y}px;width:${box.width * pxPerMm}px;height:${box.height * pxPerMm}px;transform:${shift}rotate(${box.rotation}deg);opacity:${fromPermille(effectiveOpacity(document, element))};z-index:${rank}`;
};
/** A fill or an outline as a shape's SVG drawing paints it. */
export interface DrawingPaint {
  /** The drawing's `fill` or `stroke`: a colour, `url(#id)` of `server`, or `none`. */
  paint: string;
  /** The gradient or the pattern `paint` names, for the drawing's `<defs>` under the id `paint` names. */
  server?: { id: string; server: SvgPaintServer };
}
/**
 * The fill and the outline of a shape's SVG drawing on the canvas (story E4-50), as it prints and exports: a solid as
 * its colour, a gradient or a pattern as an SVG paint server laid out as the scene lays it out (`core/paint-layout.ts`,
 * decisions 17 and 18 of the E4 stories), in the drawing's millimetres for every type but a path, whose drawing is its
 * box's unit square (`viewBox="0 0 1 1"`), so that its paint server maps millimetres to it. The outline's paint is
 * laid out as the fill's. `id` is unique on the page: the fill's server takes `<id>-fill` and the outline's
 * `<id>-stroke`. Every fill is drawn once, by the drawing, a solid one included: no CSS background is drawn under it.
 */
export function drawingPaints(
  element: Exclude<PaintedElement, { type: 'line' }>,
  id: string,
): { fill: DrawingPaint; stroke: DrawingPaint } {
  const { width, height } = element.transform;
  const layout = elementPaintLayout(element, { x: 0, y: 0, width, height });
  // A path of no width or no height draws nothing to map to.
  const scale = element.type === 'path' && width && height ? `scale(${1000 / width} ${1000 / height})` : undefined;
  const drawn = (paint: Paint | undefined, suffix: string): DrawingPaint => {
    if (!paint) return { paint: 'none' };
    const laid = layOutPaint(paint, layout);
    if (laid.type === 'solid') return { paint: colourHex(laid.color) };
    const server = { id: `${id}-${suffix}`, server: svgPaintServer(laid, scale) };
    return { paint: `url(#${server.id})`, server };
  };
  return { fill: drawn(element.fill, 'fill'), stroke: drawn(element.stroke?.paint, 'stroke') };
}
/**
 * `drawingPaints`, which gives back the paints it gave a drawing's `id` last while what they are laid out from is the
 * same: the element's type, fill, outline paint, width, height and, for a path, its commands. Every command copies the
 * page, and a move gives each moved element a new place, neither of which changes a drawing's paints, which are laid out
 * in its own box; the same paints then leave its `<defs>` as they are.
 */
export function createDrawingPaints(): typeof drawingPaints {
  const kept = new Map<string, { from: unknown[]; paints: ReturnType<typeof drawingPaints> }>();
  return (element, id) => {
    const from = [
      element.type,
      element.fill,
      element.stroke?.paint,
      element.transform.width,
      element.transform.height,
      element.type === 'path' ? element.commands : undefined,
    ];
    const last = kept.get(id);
    if (last && sameValue(last.from, from)) return last.paints;
    const paints = drawingPaints(element, id);
    kept.set(id, { from, paints });
    return paints;
  };
}
/**
 * A page's background where it is a gradient or a pattern, as the canvas draws it under the page's content (story
 * E4-50): laid out as CSS reads the page's bleed box, at the height the page is shown at, `heightMm`, in millimetres
 * from the page's corner. A continuous label is shown at the length its preparation resolved, the page the print lays
 * its background out on (`resolveContinuousMedia`). A solid background, or none, is the page's own CSS background, and
 * gives `undefined`.
 */
export function pageBackgroundPaint(document: LabelDocument, heightMm: number, id: string): DrawingPaint | undefined {
  const page = activePage(document);
  const paint = page.background;
  if (!paint || paint.type === 'solid') return undefined;
  const size = { width: page.size.width, height: toMicrometres(heightMm) };
  const laid = layOutPaint(paint, backgroundLayout(size, page.bleed ?? 0));
  if (laid.type === 'solid') return { paint: colourHex(laid.color) };
  return { paint: `url(#${id})`, server: { id, server: svgPaintServer(laid) } };
}
/**
 * The drawing a shape's outline is drawn in on the canvas: its box in millimetres, so that the outline's width, dashes
 * and corners are in millimetres and drawn at the zoom, as the SVG scales them, unlike a CSS border.
 */
export function outlineViewBox(element: LabelElement): string {
  const box = transformInMm(element.transform);
  return `0 0 ${box.width} ${box.height}`;
}
/**
 * Where a rectangle's or ellipse's outline runs, in millimetres: inside its box by half its width, as both routes
 * print it (the SDK's own rectangle, and `engine/thermal-svg.ts`), with the rectangle's corner radius as the drawing
 * gives it.
 */
export function insetOutline(element: ShapeElement): { inset: number; width: number; height: number; radius: number } {
  const box = transformInMm(element.transform);
  const stroke = strokeWidthMm(element);
  return {
    inset: stroke / 2,
    width: Math.max(0, box.width - stroke),
    height: Math.max(0, box.height - stroke),
    radius: cornerRadiusMm(element),
  };
}
/** A rectangle's corner radius as the drawing gives it: at most half its shorter side (`engine/thermal-svg.ts`). */
function cornerRadiusMm(element: ShapeElement): number {
  const box = transformInMm(element.transform);
  return Math.max(
    0,
    Math.min(
      Math.min(box.width, box.height) / 2,
      fromMicrometres((element as ShapeElement & ShapeNumbers).cornerRadius ?? 0),
    ),
  );
}
/**
 * The triangle the element of a triangle takes clicks in, as percentages of its box: the triangle it draws, grown by
 * half its outline's width about its incentre, which meets the outer edges of a mitred outline. A click in a corner of
 * the box outside it reaches the shape beneath, as in Illustrator, Affinity, Figma and InDesign. It clips a child of the
 * element, not the element, whose hover mark and focus ring stay whole.
 */
export function triangleClip(element: ShapeElement): string {
  const { width, height } = transformInMm(element.transform);
  const vertices = [
    [width / 2, 0],
    [width, height],
    [0, height],
  ];
  const side = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const [a, b, c] = [side(vertices[1], vertices[2]), side(vertices[2], vertices[0]), side(vertices[0], vertices[1])];
  const perimeter = a + b + c;
  const centre = [0, 1].map(
    (axis) => (a * vertices[0][axis] + b * vertices[1][axis] + c * vertices[2][axis]) / perimeter,
  );
  const inradius = (width * height) / perimeter;
  const grow = inradius > 0 ? (inradius + strokeWidthMm(element) / 2) / inradius : 1;
  const percent = (value: number, size: number) => `${(size > 0 ? (value / size) * 100 : 0).toFixed(3)}%`;
  return `polygon(${vertices
    .map(
      ([x, y]) =>
        `${percent(centre[0] + (x - centre[0]) * grow, width)} ${percent(centre[1] + (y - centre[1]) * grow, height)}`,
    )
    .join(',')})`;
}
/**
 * The outline the canvas draws a triangle, polygon or star with, in its box in millimetres (`outlineViewBox`). A
 * triangle fills its box, its apex at the top centre, as it prints (`engine/thermal-svg.ts` and the SDK's own triangle)
 * and exports.
 */
export function shapeOutlineD(element: ShapeElement): string {
  const { width, height } = transformInMm(element.transform);
  return element.type === 'triangle'
    ? `M${width / 2} 0L${width} ${height}L0 ${height}Z`
    : shapePathData(shapeOutline(element), width, height);
}
/**
 * The dashes of an element's SVG outline on the canvas, in millimetres over `unit` (a path's drawing is 1 unit across
 * its longer side): the lengths the thermal drawing prints (`engine/thermal-svg.ts`, 3 mm on and 2 mm off, or 0.6 mm
 * and 1.4 mm), `none` for a solid outline or none.
 */
export function strokeDashArray(element: PaintedElement, unit = 1): string {
  const dash = element.stroke?.dash;
  if (dash !== 'dashed' && dash !== 'dotted') return 'none';
  const [on, off] = dash === 'dashed' ? [3, 2] : [0.6, 1.4];
  return `${on / unit} ${off / unit}`;
}
export function pathD(element: PathElement): string {
  return pathDCommands(element.commands);
}
export function pathDCommands(commands: PathCommand[]): string {
  return commands.map((command) => `${command.kind}${command.values.join(' ')}`).join(' ');
}
/** The path a text element is set along, when it names one that exists. */
export function textPathFor(document: LabelDocument, element: LabelElement): PathElement | undefined {
  if (element.type !== 'text' || !element.path) return undefined;
  const target = element.path.element;
  const path = activePage(document).elements.find((item) => item.id === target);
  return path?.type === 'path' ? path : undefined;
}
/** The path's data in label millimetres, for the text-on-path layer that spans the whole label. */
export function rootPathD(document: LabelDocument, element: PathElement): string {
  const bounds = elementRootBounds(document, element);
  return element.commands
    .map((command) => {
      if (command.kind === 'Z') return 'Z';
      const values = command.values.map((value, index) =>
        String((index % 2 ? bounds.y : bounds.x) + value * (index % 2 ? bounds.height : bounds.width)),
      );
      return `${command.kind}${values.join(' ')}`;
    })
    .join(' ');
}
