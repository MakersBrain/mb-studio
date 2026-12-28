// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * How the canvas draws an element: its box and CSS paint, the clip of polygons and stars, and the
 * SVG path data of paths, including a path in label space for text set along it.
 */
import { CANVAS_PX_PER_MM } from '../../core/geometry/canvas-geometry.js';
import { shapeOutline, shapePathData, shapeVertices } from '../../core/geometry/shape-geometry.js';
import { elementRootBounds } from '../../core/geometry/zones.js';
import { colourHex } from '../../core/colour.js';
import { paintColour, strokeWidthMm } from '../../core/paint.js';
import type { LabelDocument, LabelElement, Paint, PathCommand, Point, ShapeElement } from '../../model/model.js';
import { fromMicrometres, fromMillidegrees, fromPermille, fromThousandths, transformInMm } from '../../model/units.js';

const pxPerMm = CANVAS_PX_PER_MM;
type PaintedElement = Extract<
  LabelElement,
  { type: 'line' | 'rectangle' | 'ellipse' | 'triangle' | 'polygon' | 'star' | 'path' }
>;
type PathElement = Extract<LabelElement, { type: 'path' }>;

/**
 * `rank` is the element's place in the paint order, its index in the document's list, below the canvas chrome.
 * `offset` and `preview` are in millimetres.
 */
export const styleFor = (element: LabelElement, offset: Point, preview: Point | undefined, rank: number) => {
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
  const visual = shape
    ? `--mb-fill:${shape.fill ? fillPaint(shape.fill) : 'transparent'};--mb-stroke:${shape.stroke ? colourHex(paintColour(shape.stroke.paint)) : 'transparent'};--mb-stroke-width:${strokeWidthMm(shape) * pxPerMm}px;--mb-stroke-style:${shape.stroke?.dash === 'dashed' ? 'dashed' : shape.stroke?.dash === 'dotted' ? 'dotted' : 'solid'};--mb-stroke-cap:${shape.stroke?.cap ?? 'butt'};--mb-stroke-join:${shape.stroke?.join ?? 'miter'};--mb-radius:${fromMicrometres(Math.max(0, ('cornerRadius' in shape ? shape.cornerRadius : 0) ?? 0)) * pxPerMm}px;--mb-polygon:${polygonClip(shape)};`
    : '';
  return `${visual}left:${(box.x + offset.x + delta.x) * pxPerMm}px;top:${(box.y + offset.y + delta.y) * pxPerMm}px;width:${box.width * pxPerMm}px;height:${box.height * pxPerMm}px;transform:rotate(${box.rotation}deg);opacity:${fromPermille(element.opacity ?? 1000)};z-index:${rank}${element.type === 'line' ? ';height:1px;transform-origin:50% 50%' : ''}`;
};
/** The colour the canvas fills an element's SVG outline with, `none` when it is not filled. */
export const fillColour = (element: PaintedElement): string =>
  element.fill ? colourHex(paintColour(element.fill)) : 'none';
/** The colour the canvas strokes an element's SVG outline with, `none` without an outline. */
export const strokeColour = (element: PaintedElement): string =>
  element.stroke ? colourHex(paintColour(element.stroke.paint)) : 'none';
/**
 * The outline the canvas draws a triangle, polygon or star with, in a drawing 1 unit square. A triangle fills its box,
 * its apex at the top centre, as it prints (`engine/thermal-svg.ts` and the SDK's own triangle) and exports.
 */
export function shapeOutlineD(element: ShapeElement): string {
  return element.type === 'triangle' ? 'M0.5 0L1 1L0 1Z' : shapePathData(shapeOutline(element));
}
/**
 * The dashes of an element's SVG outline on the canvas, whose drawing is 1 unit across its longer side: the lengths
 * the thermal drawing prints (`engine/thermal-svg.ts`, 3 mm on and 2 mm off, or 0.6 mm and 1.4 mm), `none` for a solid
 * outline or none.
 */
export function strokeDashArray(element: PaintedElement): string {
  const dash = element.stroke?.dash;
  if (dash !== 'dashed' && dash !== 'dotted') return 'none';
  const unit = fromMicrometres(Math.max(element.transform.width, element.transform.height));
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
  if (element.type !== 'text' || !element.textPathId) return undefined;
  const path = document.elements.find((item) => item.id === element.textPathId);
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
