// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Element settings read from untrusted saved values (dither, gradient and pattern fills), and the font resources a
 * text element prints with. Pure functions of the document; engine/editor-metadata.ts re-exports them.
 */
import type { DitherSettings, FillGradient, FillPattern, Font, TextElement, TextRun } from '../model/model.js';

/**
 * The fonts a text element is matched against: a document's, or those of a file's editor state. Matching reads only
 * the id and the face. A font id names a document font (story E3-13); text that matches none prints in the SDK's
 * built-in 8x8 face, the font `BITMAP_FONT` (`model/model.ts`).
 */
export interface FontFaces {
  fonts: readonly Pick<Font, 'id' | 'family' | 'weight' | 'style'>[];
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/** Every font a text element prints with, by id: its own and its runs'. */
export function textFontIds(document: FontFaces, element: TextElement): string[] {
  const ids = [textFontId(document, element), ...(element.runs ?? []).map((run) => runFontId(document, element, run))];
  return [...new Set(ids.filter((id): id is string => !!id))];
}
/** The font a run prints with, by id, by the same match as its element's. */
export function runFontId(document: FontFaces, element: TextElement, run: TextRun) {
  if (run.fontFamily === undefined) {
    // Same family and weight; a run that changes only italic takes the face of its own style.
    const style = run.fontStyle ?? element.fontStyle ?? 'normal';
    const own = textFontId(document, element);
    if (style === (document.fonts.find((font) => font.id === own)?.style ?? element.fontStyle ?? 'normal')) return own;
    return (
      document.fonts.find(
        (font) => font.family === element.fontFamily && font.weight === element.fontWeight && font.style === style,
      )?.id ?? own
    );
  }
  return textFontId(document, {
    ...element,
    fontFamily: run.fontFamily,
    fontWeight: run.fontWeight ?? 400,
    fontResourceId: run.fontResourceId,
    fontStyle: run.fontStyle ?? element.fontStyle,
  });
}
/** The font a text element prints with, by id; the same implicit font match for template pruning and SDK output. */
export function textFontId(document: FontFaces, element: TextElement) {
  return (
    element.fontResourceId ??
    document.fonts.find(
      (font) =>
        font.family === element.fontFamily &&
        font.weight === element.fontWeight &&
        font.style === (element.fontStyle ?? 'normal'),
    )?.id ??
    document.fonts.find((font) => font.family === element.fontFamily && font.weight === element.fontWeight)?.id
  );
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
