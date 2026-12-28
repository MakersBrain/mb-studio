// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Element settings read from untrusted saved values (dither, gradient and pattern fills). Pure functions;
 * engine/editor-metadata.ts re-exports them. The fonts text prints with are `core/text/stories.ts`'s since story E3-12,
 * and the match the v5 writer makes `core/v5-text.ts`'s.
 */
import type { DitherSettings, FillGradient, FillPattern } from '../model/model.js';

export function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function ditherSetting(value: unknown): DitherSettings | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const setting = value as { algorithm?: unknown; threshold?: unknown };
  if (
    typeof setting.algorithm !== 'string' ||
    !['auto', 'threshold', 'bayer', 'floyd-steinberg', 'atkinson'].includes(setting.algorithm) ||
    !Number.isInteger(setting.threshold) ||
    Number(setting.threshold) < 0 ||
    Number(setting.threshold) > 255
  )
    return undefined;
  return { algorithm: setting.algorithm as DitherSettings['algorithm'], threshold: Number(setting.threshold) };
}

/**
 * A gradient of a v5 file's editor state, as the editor held it before story E3-11 (`FillGradient`), checked field by
 * field: stops in fractions, the angle in degrees. The model holds v6 paints, which `fromV4Painted` reads it into.
 */
export function gradientSetting(value: unknown): FillGradient | undefined {
  if (!isRecord(value) || !['linear', 'radial'].includes(String(value.type)) || !Array.isArray(value.stops))
    return undefined;
  const stops = value.stops.flatMap((stop) => {
    if (!isRecord(stop) || !Number.isFinite(stop.offset) || typeof stop.color !== 'string') return [];
    return [
      {
        offset: Math.max(0, Math.min(1, Number(stop.offset))),
        color: stop.color,
        ...(Number.isFinite(stop.opacity) ? { opacity: Math.max(0, Math.min(1, Number(stop.opacity))) } : {}),
      },
    ];
  });
  return stops.length >= 2
    ? { type: value.type as FillGradient['type'], angle: Number.isFinite(value.angle) ? Number(value.angle) : 0, stops }
    : undefined;
}
/**
 * A pattern of a v5 file's editor state, as the editor held it before story E3-11 (`FillPattern`), its scale in
 * millimetres from 0.5 to 20. The model holds v6 paints, which `fromV4Painted` reads it into.
 */
export function patternSetting(value: unknown): FillPattern | undefined {
  if (
    !isRecord(value) ||
    !['dots', 'diagonal', 'grid'].includes(String(value.type)) ||
    typeof value.foreground !== 'string' ||
    typeof value.background !== 'string' ||
    !Number.isFinite(value.scale)
  )
    return undefined;
  return {
    type: value.type as FillPattern['type'],
    foreground: value.foreground,
    background: value.background,
    scale: Math.max(0.5, Math.min(20, Number(value.scale))),
  };
}
