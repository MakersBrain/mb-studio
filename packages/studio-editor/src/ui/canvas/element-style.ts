// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * How the canvas draws an element: its box and CSS paint, the clip of polygons and stars, the click area of
 * triangles, the SVG outlines of shapes in millimetres, and the SVG path data of paths, including a path in label
 * space for text set along it.
 */
import { CANVAS_PX_PER_MM } from '../../core/geometry/canvas-geometry.js';
import { shapeOutline, shapePathData, shapeVertices } from '../../core/geometry/shape-geometry.js';
import { elementRootBounds } from '../../core/geometry/zones.js';
import { colourHex } from '../../core/colour.js';
import { paintColour, strokeWidthMm } from '../../core/paint.js';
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
import { fromMicrometres, fromMillidegrees, fromPermille, fromThousandths, transformInMm } from '../../model/units.js';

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
  // A rectangle or an ellipse draws a solid fill in its SVG drawing (`svgFill`), the CSS background only a gradient or
  // a pattern.
  const background =
    shape?.fill && !(shape.fill.type === 'solid' && (shape.type === 'rectangle' || shape.type === 'ellipse'))
      ? fillPaint(shape.fill)
      : 'transparent';
  const visual = shape
    ? `--mb-fill:${background};--mb-stroke:${shape.stroke ? colourHex(paintColour(shape.stroke.paint)) : 'transparent'};--mb-stroke-scale:${strokeWidthMm(shape) * pxPerMm};--mb-radius:${(shape.type === 'rectangle' ? fillRadius(shape) : 0) * pxPerMm}px;--mb-polygon:${polygonClip(shape)};`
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
/** The colour the canvas fills an element's SVG outline with, `none` when it is not filled. */
export const fillColour = (element: PaintedElement): string =>
  element.fill ? colourHex(paintColour(element.fill)) : 'none';
/**
 * The colour a rectangle or an ellipse fills its SVG drawing with: a solid fill, which the drawing places as exactly
 * as its outline, where a CSS background is rounded to whole pixels before the zoom. A gradient or a pattern is drawn
 * by the CSS background instead (`styleFor`).
 */
export const svgFill = (element: PaintedElement): string =>
  element.fill?.type === 'solid' ? colourHex(element.fill.color) : 'none';
/** The colour the canvas strokes an element's SVG outline with, `none` without an outline. */
export const strokeColour = (element: PaintedElement): string =>
  element.stroke ? colourHex(paintColour(element.stroke.paint)) : 'none';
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
/** The radius of a rectangle's filled corners, which meet the outer edge of its outline. */
function fillRadius(element: ShapeElement): number {
  const radius = cornerRadiusMm(element);
  return radius > 0 ? radius + strokeWidthMm(element) / 2 : 0;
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
/** A fill as CSS paint: a colour, a gradient, or a pattern drawn with gradients. */
export function fillPaint(paint: Paint): string {
  if (paint.type === 'pattern') {
    const scale = Math.max(0.5, Math.min(20, fromThousandths(paint.scale ?? 1000))) * pxPerMm;
    const foreground = colourHex(paint.foreground);
    const background = colourHex(paint.background);
    if (paint.pattern === 'dots')
      return `radial-gradient(circle,${foreground} 0 ${Math.max(1, scale * 0.12)}px,transparent ${Math.max(1, scale * 0.13)}px) 0 0 / ${scale}px ${scale}px,${background}`;
    if (paint.pattern === 'diagonal')
      return `repeating-linear-gradient(45deg,${background} 0 ${scale * 0.4}px,${foreground} ${scale * 0.4}px ${scale * 0.6}px)`;
    return `repeating-linear-gradient(0deg,transparent 0 ${scale * 0.9}px,${foreground} ${scale * 0.9}px ${scale}px),repeating-linear-gradient(90deg,${background} 0 ${scale * 0.9}px,${foreground} ${scale * 0.9}px ${scale}px)`;
  }
  if (paint.type === 'solid' || paint.stops.length < 2) return colourHex(paintColour(paint));
  const stops = paint.stops
    .map((stop) => `${colourHex(stop.color)} ${Math.max(0, Math.min(100, stop.offset / 10))}%`)
    .join(',');
  return paint.type === 'radial'
    ? `radial-gradient(circle,${stops})`
    : `linear-gradient(${fromMillidegrees(paint.angle ?? 0)}deg,${stops})`;
}
export function polygonClip(element: PaintedElement): string {
  if (element.type !== 'polygon' && element.type !== 'star') return 'none';
  const points = shapeVertices(shapeOutline(element)).map(
    ([x, y]) => `${(x * 100).toFixed(2)}% ${(y * 100).toFixed(2)}%`,
  );
  return `polygon(${points.join(',')})`;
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
