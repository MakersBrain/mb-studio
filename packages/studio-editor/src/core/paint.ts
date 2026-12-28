// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The paints of shapes and paths as the model holds them since story E3-11, v6's (`ShapePaintFields`): helpers the
 * canvas, the inspector, the commands and the exports share.
 */
import type { ColorRef, Paint, PathGenerator, ShapePaintFields, Stroke } from '../model/model.js';
import { fromMicrometres, fromThousandths, toMicrometres, type Micrometres } from '../model/units.js';
import { BLACK, TRANSPARENT, colourHex, svgPaint } from './colour.js';
import type { ToolDefaults } from './insert.js';

/** A solid paint of `color`. */
export const solidPaint = (color: ColorRef): Paint => ({ type: 'solid', color });

/**
 * The colour a paint shows where one colour stands for it, as a colour picker or a CSS border does: a solid's colour,
 * a gradient's first stop's, a pattern's foreground.
 */
export function paintColour(paint: Paint): ColorRef {
  if (paint.type === 'solid') return paint.color;
  if (paint.type === 'pattern') return paint.foreground;
  return paint.stops[0]?.color ?? BLACK;
}

/** The stroke's width in millimetres, 0 without a stroke. */
export const strokeWidthMm = (element: ShapePaintFields): number =>
  element.stroke ? fromMicrometres(element.stroke.width) : 0;

/**
 * The element's stroke with `change`, or a new black stroke `width` micrometres wide with it when it has none, as an
 * outline the inspector edits starts.
 */
export function strokeWith(element: ShapePaintFields, change: Partial<Stroke>, width: Micrometres): Stroke {
  return { ...(element.stroke ?? { paint: solidPaint(BLACK), width }), ...change };
}

/** A stroke `millimetres` wide, rounded once to micrometres, as a typed width is stored (story E3-11). */
export const strokeWidthFrom = (millimetres: number): Micrometres => toMicrometres(Math.max(0, millimetres));

/**
 * A path generator in the editor's units, as the tool settings and the generator fields show it and as the editor held
 * it before story E3-11: millimetres, degrees, a percentage for the dip pen's thinning, and fractions of the box.
 */
export type EditorGenerator =
  | { kind: 'spiral'; turns: number; divergence: number; innerRadius: number; reverse: boolean }
  | {
      kind: 'box3d';
      perspective: 'one-point' | 'two-point';
      vanishingX: number;
      vanishingY: number;
      depth: number;
      secondVanishingX: number;
      secondVanishingY: number;
      faceFills?: string[];
    }
  | {
      kind: 'dipPen';
      widthMm: number;
      thinning: number;
      angle: number;
      mass: number;
      fixation: number;
      pressureSensitive?: boolean;
      minWidth?: number;
      maxWidth?: number;
    };

/** The largest length v6 allows, in micrometres. */
const MAX_UM = 100_000_000;
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/**
 * A generator in the model's units from the editor's (S4, story E3-11): each value times its scale, rounded once half
 * away from zero, and clamped to the v6 range, as the converter writes it (`generator_value`,
 * `tools/convert-v5/src/pages.rs`, mb-studio-sdk); a value that is not a number takes the editor's default. A face
 * fill is read as resvg read it, `none` or a missing one as transparent.
 */
export function generatorFromEditor(generator: EditorGenerator): PathGenerator | undefined {
  const scaled = (value: unknown, fallback: number, scale: number, min: number, max: number) => {
    const times = (finite(value) ? value : fallback) * scale;
    return Math.max(min, Math.min(max, Math.sign(times) * Math.floor(Math.abs(times) + 0.5) + 0));
  };
  switch (generator.kind) {
    case 'spiral':
      return {
        kind: 'spiral',
        turns: scaled(generator.turns, 3, 1000, 1, 1_000_000),
        divergence: scaled(generator.divergence, 1, 1000, 1, 100_000),
        innerRadius: scaled(generator.innerRadius, 0, 1000, 0, 1000),
        reverse: generator.reverse === true,
      };
    case 'box3d':
      return {
        kind: 'box3d',
        perspective: generator.perspective === 'two-point' ? 'two-point' : 'one-point',
        // Both points, as the editor keeps both whatever the perspective.
        vanishing: [
          {
            x: scaled(generator.vanishingX, 0.5, 1000, -1000, 2000),
            y: scaled(generator.vanishingY, 0.05, 1000, -1000, 2000),
          },
          {
            x: scaled(generator.secondVanishingX, 1.5, 1000, -1000, 2000),
            y: scaled(generator.secondVanishingY, 0.5, 1000, -1000, 2000),
          },
        ],
        depth: scaled(generator.depth, 1, 1000, 50, 2000),
        ...(Array.isArray(generator.faceFills)
          ? {
              faceFills: generator.faceFills.map((fill) => {
                // A face without a fill prints none.
                if (fill === null || fill === undefined) return TRANSPARENT;
                const paint = svgPaint(String(fill), 'fill');
                return paint === 'none' ? TRANSPARENT : paint === 'unparsed' ? BLACK : paint.colour;
              }),
            }
          : {}),
      };
    case 'dipPen':
      return {
        kind: 'dipPen',
        width: scaled(generator.widthMm, 4, 1000, 1, MAX_UM),
        thinning: scaled(generator.thinning, 10, 10, 0, 1000),
        angle: scaled(generator.angle, 30, 1000, -360_000, 360_000),
        mass: scaled(generator.mass, 2, 1000, 200, 10_000),
        fixation: scaled(generator.fixation, -90, 1000, -180_000, 180_000),
        ...(typeof generator.pressureSensitive === 'boolean' ? { pressureSensitive: generator.pressureSensitive } : {}),
        ...(finite(generator.minWidth) ? { minWidth: scaled(generator.minWidth, 0, 1000, 0, MAX_UM) } : {}),
        ...(finite(generator.maxWidth) ? { maxWidth: scaled(generator.maxWidth, 1, 1000, 1, MAX_UM) } : {}),
      };
    default:
      return undefined;
  }
}

/** A generator in the editor's units, exactly: the model's thousandths divided back. Face fills are hex. */
export function generatorToEditor(generator: PathGenerator): EditorGenerator {
  const from = fromThousandths;
  switch (generator.kind) {
    case 'spiral':
      return {
        kind: 'spiral',
        turns: from(generator.turns),
        divergence: from(generator.divergence),
        innerRadius: from(generator.innerRadius),
        reverse: generator.reverse,
      };
    case 'box3d': {
      const [first, second] = generator.vanishing;
      return {
        kind: 'box3d',
        perspective: generator.perspective,
        vanishingX: from(first?.x ?? 500),
        vanishingY: from(first?.y ?? 50),
        depth: from(generator.depth),
        secondVanishingX: from(second?.x ?? 1500),
        secondVanishingY: from(second?.y ?? 500),
        ...(generator.faceFills ? { faceFills: generator.faceFills.map((fill) => colourHex(fill)) } : {}),
      };
    }
    case 'dipPen':
      return {
        kind: 'dipPen',
        widthMm: from(generator.width),
        thinning: generator.thinning / 10,
        angle: from(generator.angle),
        mass: from(generator.mass),
        fixation: from(generator.fixation),
        ...(generator.pressureSensitive !== undefined ? { pressureSensitive: generator.pressureSensitive } : {}),
        ...(generator.minWidth !== undefined ? { minWidth: from(generator.minWidth) } : {}),
        ...(generator.maxWidth !== undefined ? { maxWidth: from(generator.maxWidth) } : {}),
      };
  }
}

/**
 * The generator a new spiral, 3D box or dip pen gets from the tool defaults, in the model's units (story E3-11). A
 * drawn one (`drawn`) takes the spiral's direction and the dip pen's pressure settings too, as the canvas draws it.
 */
export function toolGenerator(
  defaults: ToolDefaults,
  kind: 'spiral' | 'box3d' | 'dipPen',
  drawn = false,
): PathGenerator {
  const generator =
    kind === 'spiral'
      ? generatorFromEditor({
          kind,
          turns: defaults.turns,
          divergence: defaults.divergence,
          innerRadius: defaults.spiralInnerRadius,
          reverse: drawn ? defaults.spiralReverse : false,
        })
      : kind === 'box3d'
        ? generatorFromEditor({
            kind,
            perspective: defaults.boxPerspective,
            vanishingX: defaults.boxVanishingX,
            vanishingY: defaults.boxVanishingY,
            depth: defaults.boxDepth,
            secondVanishingX: defaults.boxSecondVanishingX,
            secondVanishingY: defaults.boxSecondVanishingY,
            faceFills: ['#ffffff', '#e8e8e8', '#d0d0d0', '#b8b8b8'],
          })
        : generatorFromEditor({
            kind,
            widthMm: defaults.dipWidth,
            thinning: defaults.dipThinning,
            angle: defaults.dipAngle,
            mass: defaults.dipMass,
            fixation: defaults.dipFixation,
            ...(drawn
              ? {
                  pressureSensitive: defaults.pressureSensitive,
                  minWidth: defaults.minWidth,
                  maxWidth: defaults.maxWidth,
                }
              : {}),
          });
  return generator!;
}
