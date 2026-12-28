// SPDX-License-Identifier: AGPL-3.0-or-later
import { addElement } from './commands.js';
import {
  activePage,
  pageSizeMm,
  uuid,
  type Bounds,
  type LabelElement,
  type PathCommand,
  type PathElement,
  type Point,
} from '../model/model.js';
import { fromMicrometres, toMicrometres, toThousandths, transformFromMm } from '../model/units.js';
import type { EditorPort } from './editor-port.js';
import { visibleLabelArea } from './view.js';
import { generatedPathCommands } from './geometry/canvas-geometry.js';
import { NO_HEIGHT } from './geometry/line-geometry.js';
import { BLACK, cssColour, hexColour } from './colour.js';
import { solidPaint, toolGenerator } from './paint.js';
import { newText } from './text/stories.js';

export const insertTypes = [
  'text',
  'rectangle',
  'ellipse',
  'triangle',
  'polygon',
  'star',
  'spiral',
  'box3d',
  'dipPen',
  'pen',
  'pencil',
  'nodes',
  'path',
  'line',
  'barcode',
  'qr-code',
] as const;
export type InsertType = (typeof insertTypes)[number];
/** Letter keys that arm a drawing tool from the keyboard. */
export const toolKeys: Partial<Record<InsertType, string>> = { rectangle: 'R', ellipse: 'E', text: 'T', line: 'L' };
export const toolForKey = (key: string): InsertType | undefined =>
  (Object.keys(toolKeys) as InsertType[]).find((type) => toolKeys[type] === key.toUpperCase());
export const insertLabels: Record<InsertType, string> = {
  text: 'Text',
  rectangle: 'Rectangle',
  ellipse: 'Ellipse',
  triangle: 'Triangle',
  polygon: 'Polygon',
  star: 'Star',
  spiral: 'Spiral',
  box3d: '3D Box',
  dipPen: 'Dip pen',
  path: 'Bezier path',
  pen: 'Pen',
  pencil: 'Pencil',
  nodes: 'Nodes',
  line: 'Line',
  barcode: 'Barcode',
  'qr-code': 'QR',
};
/** Geometry tools arm the canvas by default; click-drag creates their geometry. */
export const drawOnlyTypes: InsertType[] = [
  'rectangle',
  'ellipse',
  'triangle',
  'polygon',
  'star',
  'spiral',
  'box3d',
  'dipPen',
  'pen',
  'pencil',
  'nodes',
  'path',
  'line',
];

/** Per-tool creation defaults: what a new shape, path or pen stroke starts with. */
export interface ToolDefaults {
  strokeWidth: number;
  fillDefault: boolean;
  fillColor: string;
  penAngleSnap: number;
  showNodeHandles: boolean;
  sides: number;
  innerRadius: number;
  rounded: number;
  randomAmount: number;
  randomSeed: number;
  shapeMode: 'polygon' | 'star';
  turns: number;
  divergence: number;
  spiralInnerRadius: number;
  spiralReverse: boolean;
  boxPerspective: 'one-point' | 'two-point';
  boxVanishingX: number;
  boxVanishingY: number;
  boxDepth: number;
  boxSecondVanishingX: number;
  boxSecondVanishingY: number;
  dipWidth: number;
  dipThinning: number;
  dipAngle: number;
  dipMass: number;
  dipFixation: number;
  pressureSensitive: boolean;
  minWidth: number;
  maxWidth: number;
  pencilSmoothing: number;
  pencilCap: 'butt' | 'round' | 'square';
}

/** The tool defaults a new editor starts with. */
export const defaultToolDefaults = (): ToolDefaults => ({
  strokeWidth: 0.3,
  fillDefault: false,
  fillColor: '#000000',
  penAngleSnap: 15,
  showNodeHandles: true,
  sides: 6,
  innerRadius: 0.45,
  rounded: 0,
  randomAmount: 0,
  randomSeed: 1,
  shapeMode: 'polygon',
  turns: 3,
  divergence: 1,
  spiralInnerRadius: 0,
  spiralReverse: false,
  boxPerspective: 'one-point',
  boxVanishingX: 0.5,
  boxVanishingY: 0.05,
  boxDepth: 1,
  boxSecondVanishingX: 1.5,
  boxSecondVanishingY: 0.5,
  dipWidth: 4,
  dipThinning: 10,
  dipAngle: 30,
  dipMass: 2,
  dipFixation: -90,
  pressureSensitive: false,
  minWidth: 0.5,
  maxWidth: 2,
  pencilSmoothing: 15,
  pencilCap: 'round',
});

export interface InsertSize {
  width: number;
  height: number;
}
const round = (value: number) => Math.round(value * 100) / 100;

/**
 * Where a new element goes: centred in the visible part of the label, and
 * cascaded by one grid step whenever an element of the same kind already sits
 * exactly there, so repeated inserts never pile up invisibly. The cascade wraps
 * back to the area's top-left when it would leave the area.
 */
export function insertPlacement(
  existing: LabelElement[],
  type: InsertType | 'svg' | 'image',
  size: InsertSize,
  area: Bounds,
  step: number,
): Point {
  const stride = step > 0 && Number.isFinite(step) ? step : 1;
  const clamp = (point: Point): Point => ({
    x: round(Math.min(Math.max(area.x, point.x), Math.max(area.x, area.x + area.width - size.width))),
    y: round(Math.min(Math.max(area.y, point.y), Math.max(area.y, area.y + area.height - size.height))),
  });
  const occupied = (point: Point) =>
    existing.some(
      (item) =>
        item.type === type &&
        Math.abs(fromMicrometres(item.transform.x) - point.x) < 0.005 &&
        Math.abs(fromMicrometres(item.transform.y) - point.y) < 0.005,
    );
  let at = clamp({ x: area.x + (area.width - size.width) / 2, y: area.y + (area.height - size.height) / 2 });
  for (let attempt = 0; attempt < 400 && occupied(at); attempt++) {
    const next = { x: at.x + stride, y: at.y + stride };
    const fits =
      next.x + size.width <= area.x + area.width + 0.005 && next.y + size.height <= area.y + area.height + 0.005;
    at = fits ? clamp(next) : clamp({ x: area.x + (attempt % 7) * stride, y: area.y });
  }
  return at;
}

/** A line's box has no height (story E3-52, `line-geometry.ts`): the line is the segment across it. */
const defaultSize = (type: InsertType): InsertSize => ({
  width: type === 'text' ? 25 : 12,
  height: type === 'text' ? 7 : type === 'line' ? fromMicrometres(NO_HEIGHT) : 12,
});

/**
 * Adds a default element of the requested kind at `at` (or a sensible free spot) and selects it. `at`, `size` and
 * `rotation` are in millimetres and degrees, as the canvas gives them.
 */
export function insertElement(
  editor: EditorPort,
  type: InsertType,
  options: {
    at?: Point;
    size?: InsertSize;
    rotation?: number;
    commands?: PathCommand[];
    filled?: boolean;
    strokeCap?: 'butt' | 'round' | 'square';
    generator?: PathElement['generator'];
  } = {},
): LabelElement {
  if (type === 'nodes') throw new Error('Nodes is an editing tool and cannot insert an element.');
  const size = options.size ?? defaultSize(type);
  const at =
    options.at ??
    insertPlacement(
      activePage(editor.document).elements,
      type,
      size,
      visibleLabelArea(editor.view, pageSizeMm(editor.document)),
      editor.view.gridSize,
    );
  const base = {
    id: uuid(),
    name: insertLabels[type],
    transform: transformFromMm({
      x: at.x,
      y: at.y,
      width: size.width,
      height: size.height,
      rotation: options.rotation ?? 0,
    }),
    visible: true,
    locked: false,
  };
  // A black outline the tool's width, and a fill in the tool's colour when the tool fills (story E3-11).
  const fillColour = toolColour(editor.toolDefaults.fillColor);
  const paint = {
    stroke: { paint: solidPaint(BLACK), width: toMicrometres(Math.max(0, editor.toolDefaults.strokeWidth)) },
    ...(editor.toolDefaults.fillDefault ? { fill: solidPaint(fillColour) } : {}),
  };
  let element: LabelElement;
  if (type === 'text') {
    // New text and its story, in the editor's sans-serif (story E3-12).
    const text = newText(editor.document.fonts, base);
    editor.execute(addElement(text.frame, { stories: [text.story], fonts: text.fonts }));
    editor.select([text.frame.id]);
    return text.frame;
  } else if (type === 'barcode')
    element = { ...base, type, data: '123456789', symbology: 'code128', humanReadable: true };
  else if (type === 'qr-code') element = { ...base, type, data: 'https://makersbrain.com', errorCorrection: 'M' };
  else if (type === 'polygon')
    element = {
      ...base,
      type,
      ...paint,
      sides: editor.toolDefaults.sides,
      rounded: toThousandths(editor.toolDefaults.rounded),
      randomAmount: toThousandths(editor.toolDefaults.randomAmount),
      randomSeed: editor.toolDefaults.randomSeed,
    };
  else if (type === 'star')
    element = {
      ...base,
      type,
      ...paint,
      points: editor.toolDefaults.sides,
      innerRadius: toThousandths(editor.toolDefaults.innerRadius),
      rounded: toThousandths(editor.toolDefaults.rounded),
      randomAmount: toThousandths(editor.toolDefaults.randomAmount),
      randomSeed: editor.toolDefaults.randomSeed,
    };
  else if (
    type === 'path' ||
    type === 'pen' ||
    type === 'pencil' ||
    type === 'spiral' ||
    type === 'dipPen' ||
    type === 'box3d'
  ) {
    const generator =
      options.generator ??
      (type === 'spiral' || type === 'box3d' || type === 'dipPen'
        ? toolGenerator(editor.toolDefaults, type)
        : undefined);
    element = {
      ...base,
      type: 'path',
      stroke: {
        ...paint.stroke,
        ...(options.strokeCap !== undefined ? { cap: options.strokeCap } : {}),
      },
      ...((options.filled ?? editor.toolDefaults.fillDefault) ? { fill: solidPaint(fillColour) } : {}),
      commands:
        options.commands ??
        (generator && generator.kind !== 'dipPen'
          ? generatedPathCommands(generator)
          : [
              { kind: 'M', values: [0.05, 0.8] },
              { kind: 'C', values: [0.25, 0.05, 0.75, 0.95, 0.95, 0.2] },
            ]),
      ...(generator ? { generator } : {}),
    };
  } else if (type === 'line')
    // A line has no fill in v6 (story E3-15), whatever the tool's.
    element = { ...base, type, stroke: paint.stroke };
  else
    element = {
      ...base,
      type,
      ...paint,
    };
  editor.execute(addElement(element));
  editor.select([element.id]);
  return element;
}

/** A tool colour as the model holds colours: hex, read as CSS reads it, black when it is not a colour. */
function toolColour(text: string): string {
  const colour = cssColour(text);
  return colour ? hexColour(colour) : BLACK;
}
