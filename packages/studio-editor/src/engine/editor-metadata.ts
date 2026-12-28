// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  paintIndex,
  parentGroup,
  storyOf,
  uuid,
  type Bounds,
  type Constraint,
  type ContinuousMediaSettingsV1,
  type DitherSettings,
  type FillGradient,
  type FillPattern,
  type Id,
  type LabelDocument,
  type LabelElement,
  type TextRun,
  type ResourceOrigin,
} from '../model/model.js';
import { fromMicrometres, fromMillidegrees, fromPermille, type TransformMm } from '../model/units.js';
import { allFieldNames, resolvedRecords } from '../core/template/derived.js';
import { ditherSetting, gradientSetting, isRecord, patternSetting } from '../core/document-settings.js';
import { portableOrigin, resourceOrigin } from '../core/resources.js';
import { exactValue, type ExactForm, type V5Carry, type V5ElementCarry } from '../core/v5-carry.js';
import type { V5Resource, V5StateFont, WrittenResources } from '../core/v5-resources.js';
import { printsAsSvg } from './thermal-svg.js';
import { isPainted, toV4Painted, type V4Painted, type V4Path, type V4Shape } from '../core/v5-paint.js';
import { toV4Text, type V4Text } from '../core/v5-text.js';

/* The setting validators live in core; this module keeps exporting them. */
export { ditherSetting, gradientSetting, isRecord, patternSetting } from '../core/document-settings.js';
/* The portable resource origins live in core; this module keeps exporting them. */
export { portableOrigin, portableOrigins, portableResource, resourceOrigin } from '../core/resources.js';

/**
 * A shape the SDK receives as a drawing, kept whole in the editor state so the editor can read it back. It keeps the
 * v4 element's shape, with the `zIndex` and `groupId` that the model no longer holds (story E3-09): its place in the
 * paint order and the group that lists it; the v4 units (story E3-10): its transform in millimetres and degrees and its
 * opacity as a fraction; and the v4 paint (story E3-11, `toV4Painted`): CSS colours and millimetres.
 */
type EditableFallback = ShapeFallback | PathFallback;
interface V4Fields {
  zIndex: number;
  groupId?: Id;
  transform: TransformMm;
  opacity?: number;
}
interface ShapeFallback extends Omit<V4Shape, 'transform' | 'opacity'>, V4Fields {}
interface PathFallback extends Omit<V4Path, 'transform' | 'opacity'>, V4Fields {}

export interface EditorMetadata {
  id: string;
  createdAt: string;
  modifiedAt: string;
  template?: LabelDocument['template'];
  continuousSettings?: ContinuousMediaSettingsV1;
  mediaLayout?: {
    bleedMm?: number;
    safeArea?: Bounds;
    showCutLine?: boolean;
    registrationMarks?: boolean;
    paperColor?: string;
  };
  /** The fonts, each a resource of the file with its face (story E3-13: the model's `Font` and its resource). */
  fonts: V5StateFont[];
  resourceNames: Record<string, string>;
  /**
   * Asset key and source of inserted resources, by resource id. Optional and additive: written only when a
   * resource records an origin, ignored by older readers, and absent from documents saved before asset sources.
   */
  resourceOrigins?: Record<string, ResourceOrigin>;
  elements: Record<
    string,
    {
      name: string;
      visible?: boolean;
      locked?: boolean;
      fontFamily?: string;
      fontWeight?: number;
      letterSpacing?: number;
      lineHeight?: number;
      textPathId?: string;
      textPathOffset?: number;
      /** Exact editor runs (family, weight, any CSS colour, unrounded millimetres). */
      runs?: TextRun[];
      fit?: string;
      fitToBox?: boolean;
      dither?: DitherSettings;
      invert?: boolean;
      fillGradient?: FillGradient;
      fillPattern?: FillPattern;
      /** Paint of rectangles, ellipses, triangles and lines: the SDK only carries their stroke width and fill flag. */
      paint?: ShapePaint;
      opacity?: number;
      constraints?: Constraint[];
      fallback?: EditableFallback;
    }
  >;
}
/**
 * The paint the editor state keeps for rectangles, ellipses, triangles and lines, in the v4 form (story E3-11): CSS
 * colours and millimetres.
 */
export type ShapePaint = Pick<
  V4Shape,
  'fillColor' | 'strokeColor' | 'strokeDash' | 'strokeCap' | 'strokeJoin' | 'cornerRadius'
>;
const paintedTypes = new Set(['rectangle', 'ellipse', 'triangle', 'line']);
function shapePaint(element: V4Painted | undefined): ShapePaint | undefined {
  if (!element || !paintedTypes.has(element.type)) return undefined;
  const shape = element as V4Shape;
  const paint: ShapePaint = {
    ...(shape.fillColor !== undefined ? { fillColor: shape.fillColor } : {}),
    ...(shape.strokeColor !== undefined ? { strokeColor: shape.strokeColor } : {}),
    ...(shape.strokeDash !== undefined ? { strokeDash: shape.strokeDash } : {}),
    ...(shape.strokeCap !== undefined ? { strokeCap: shape.strokeCap } : {}),
    ...(shape.strokeJoin !== undefined ? { strokeJoin: shape.strokeJoin } : {}),
    ...(shape.cornerRadius !== undefined ? { cornerRadius: shape.cornerRadius } : {}),
  };
  return Object.keys(paint).length ? paint : undefined;
}
const colour = (value: unknown) => (typeof value === 'string' && value.length <= 64 ? value : undefined);
function paintSetting(value: unknown): ShapePaint | undefined {
  if (!isRecord(value)) return undefined;
  const pick = <T extends string>(item: unknown, allowed: readonly T[]) =>
    allowed.includes(item as T) ? (item as T) : undefined;
  const paint: ShapePaint = {
    fillColor: colour(value.fillColor),
    strokeColor: colour(value.strokeColor),
    strokeDash: pick(value.strokeDash, ['solid', 'dashed', 'dotted'] as const),
    strokeCap: pick(value.strokeCap, ['butt', 'round', 'square'] as const),
    strokeJoin: pick(value.strokeJoin, ['miter', 'round', 'bevel'] as const),
    cornerRadius:
      Number.isFinite(value.cornerRadius) && Number(value.cornerRadius) >= 0 ? Number(value.cornerRadius) : undefined,
  };
  for (const key of Object.keys(paint) as (keyof ShapePaint)[]) if (paint[key] === undefined) delete paint[key];
  return Object.keys(paint).length ? paint : undefined;
}
/**
 * The SDK materialises records itself, so it receives derived columns as plain
 * values; the definitions ride along so the editor can restore them on read.
 */
function flattenTemplate(template: LabelDocument['template']): LabelDocument['template'] {
  if (!template?.derived?.length) return template;
  return { ...template, fields: allFieldNames(template), records: resolvedRecords(template, { lenient: true }) };
}
export function restoreTemplate<T extends NonNullable<LabelDocument['template']>>(template: T): T {
  const derived = template.derived ?? [];
  if (!derived.length) return template;
  const names = new Set(derived.map((item) => item.name));
  return {
    ...template,
    fields: template.fields.filter((field) => !names.has(field)),
    records: template.records.map((record) =>
      Object.fromEntries(Object.entries(record).filter(([key]) => !names.has(key))),
    ),
  };
}
/**
 * The editor state of `document`, whose file lists `allResources`, with the editor state fonts `written` gives (story
 * E3-13, `core/v5-resources.ts`). Each element's state takes the exact forms its entry in `carry` keeps (story E3-07,
 * `core/v5-carry.ts`) while the element still holds the value each was read as. A text frame is written in its v4 form
 * (story E3-12): the one `texts` gives by its id, else `toV4Text`'s.
 */
export function encodeEditorMetadata(
  document: LabelDocument,
  allResources: V5Resource[],
  written: Pick<WrittenResources, 'fonts'>,
  carry: V5Carry,
  texts?: ReadonlyMap<Id, V4Text>,
): EditorMetadata {
  return {
    id: document.id,
    createdAt: document.createdAt,
    modifiedAt: document.modifiedAt,
    template: flattenTemplate(document.template),
    continuousSettings: document.media.continuousSettings,
    mediaLayout: {
      ...(Number.isFinite(document.media.bleedMm) ? { bleedMm: Math.max(0, document.media.bleedMm!) } : {}),
      ...(document.media.safeArea ? { safeArea: structuredClone(document.media.safeArea) } : {}),
      ...(document.media.showCutLine !== undefined ? { showCutLine: document.media.showCutLine } : {}),
      ...(document.media.registrationMarks !== undefined
        ? { registrationMarks: document.media.registrationMarks }
        : {}),
      ...(document.media.paperColor ? { paperColor: document.media.paperColor } : {}),
    },
    fonts: written.fonts.map((font) => {
      const origin = portableOrigin(font.origin);
      return origin === font.origin ? font : { ...font, origin };
    }),
    resourceNames: Object.fromEntries(allResources.map((resource) => [resource.id, resource.name])),
    ...originsOf(allResources),
    elements: Object.fromEntries(
      document.elements.map((element) => [
        element.id,
        elementState(document, element, carry.elements[element.id], texts),
      ]),
    ),
  };
}
type ElementState = EditorMetadata['elements'][string];
/**
 * The editor state of one element. A shape or path is written in its v4 form (story E3-11, `toV4Painted`), with the
 * paint its carry entry keeps while unedited, and a text frame in its v4 form (story E3-12, `toV4Text`).
 */
function elementState(
  document: LabelDocument,
  element: LabelElement,
  entry: V5ElementCarry | undefined,
  texts: ReadonlyMap<Id, V4Text> | undefined,
): ElementState {
  const v4 = isPainted(element) ? toV4Painted(element, entry) : undefined;
  const paint = shapePaint(v4);
  const text =
    element.type === 'text'
      ? (texts?.get(element.id) ??
        toV4Text(
          element,
          storyOf(document, element) ?? { id: element.story, defaults: { font: '', size: 4000 }, text: '' },
          document.fonts,
          entry,
        ))
      : undefined;
  return withExactForms(element, entry, {
    name: element.name,
    visible: element.visible,
    locked: element.locked,
    ...(text
      ? {
          fontFamily: text.fontFamily,
          fontWeight: text.fontWeight,
          letterSpacing: text.letterSpacing,
          lineHeight: text.lineHeight,
          textPathId: text.textPathId,
          textPathOffset: text.textPathOffset,
          ...(text.runs?.length ? { runs: structuredClone(text.runs) } : {}),
        }
      : {}),
    ...(element.type === 'image' ? { fit: element.fit, dither: element.dither, invert: element.invert } : {}),
    ...(element.type === 'qr-code' && element.fitToBox ? { fitToBox: true } : {}),
    ...(v4?.fillGradient ? { fillGradient: structuredClone(v4.fillGradient) } : {}),
    ...(v4?.fillPattern ? { fillPattern: structuredClone(v4.fillPattern) } : {}),
    ...(paint ? { paint } : {}),
    ...(element.opacity !== undefined ? { opacity: fromPermille(element.opacity) } : {}),
    ...(v4 && printsAsSvg(v4) ? { fallback: v4Fallback(document, v4, entry) } : {}),
    constraints: element.constraints,
  });
}
/**
 * The transform and the opacity of `element` in the units the model held before story E3-10, which the thermal
 * fallback, its drawing and the v5 `opacityPermille` are still written from: the transform in millimetres and degrees,
 * its keys in the order of the element's, and the opacity as a fraction. Each takes the exact form `entry` keeps
 * (`transform`, `exact.opacity`) while the element still holds the value it was read as, so a value the model rounded
 * writes as it was read.
 */
export function v4Units(
  element: LabelElement,
  entry: V5ElementCarry | undefined,
): { transform: TransformMm; opacity?: number } {
  const transform = Object.fromEntries(
    Object.entries(element.transform).map(([key, value]) => [
      key,
      key === 'rotation' ? fromMillidegrees(value) : fromMicrometres(value),
    ]),
  ) as unknown as TransformMm;
  const opacityForm = entry?.exact?.opacity as ExactForm<number, number> | undefined;
  return {
    transform: exactValue(entry?.transform, element.transform, transform),
    ...(element.opacity !== undefined
      ? { opacity: exactValue(opacityForm, element.opacity, fromPermille(element.opacity)) }
      : {}),
  };
}
/**
 * The v4 element the editor state keeps for a shape printed as a drawing: the element in its v4 form (`toV4Painted`,
 * story E3-11) with its `zIndex`, its place in the paint order, and its `groupId`, the group that lists it, where a v4
 * element held them (story E3-09). Every editor that wrote v4 elements put `zIndex` just before `visible` and
 * `groupId` just after `locked`, unless a command set `groupId` later, which added it at the end. The entry's
 * `fallbackKeys` are the order the file's fallback held: the keys the element still has take that order, with any new
 * ones after them, so an unedited element keeps its bytes. The v4 form is rebuilt from the model, so its own order is
 * not the file's: since story E3-11 the file's order applies whatever the element's. Its transform and opacity are in
 * the v4 units (`v4Units`, story E3-10), which replace the model's values without moving their keys.
 */
function v4Fallback(document: LabelDocument, element: V4Painted, entry: V5ElementCarry | undefined) {
  const keys = entry?.fallbackKeys;
  const position = paintIndex(document, element.id);
  const group = parentGroup(document, element.id)?.id;
  const clone = structuredClone({
    ...element,
    ...v4Units(element as unknown as LabelElement, entry),
  }) as unknown as Record<string, unknown>;
  const fallback: Record<string, unknown> = {};
  const put = (key: string) => {
    if (key === 'zIndex') fallback.zIndex = position;
    else if (key === 'groupId') {
      if (group !== undefined) fallback.groupId = group;
    } else if (Object.hasOwn(clone, key)) fallback[key] = clone[key];
  };
  if (keys) {
    for (const key of keys) put(key);
    for (const key of Object.keys(clone)) if (!Object.hasOwn(fallback, key)) put(key);
  } else
    for (const key of Object.keys(clone)) {
      if (key === 'visible') put('zIndex');
      put(key);
      if (key === 'locked') put('groupId');
    }
  for (const key of ['zIndex', 'groupId']) if (!Object.hasOwn(fallback, key)) put(key);
  return fallback as unknown as EditableFallback;
}
/**
 * `state` with the exact forms of `entry`: each replaces the value under its key while the element's field of the same
 * name still holds the value it was read as. A key keeps its place in the state, so the bytes keep their order.
 */
function withExactForms(
  element: LabelDocument['elements'][number],
  entry: V5ElementCarry | undefined,
  state: ElementState,
): ElementState {
  if (!entry?.exact) return state;
  const fields = element as unknown as Record<string, unknown>;
  const result = { ...state } as Record<string, unknown>;
  for (const [key, form] of Object.entries(entry.exact)) result[key] = exactValue(form, fields[key], result[key]);
  return result as unknown as ElementState;
}
export function completeEditorMetadata(metadata: Partial<EditorMetadata>): EditorMetadata {
  return {
    id: metadata.id ?? uuid(),
    createdAt: metadata.createdAt ?? new Date().toISOString(),
    modifiedAt: metadata.modifiedAt ?? new Date().toISOString(),
    template: metadata.template,
    continuousSettings: metadata.continuousSettings,
    mediaLayout: metadata.mediaLayout,
    fonts: metadata.fonts ?? [],
    resourceNames: metadata.resourceNames ?? {},
    ...(metadata.resourceOrigins ? { resourceOrigins: metadata.resourceOrigins } : {}),
    elements: metadata.elements ?? {},
  };
}
function originsOf(resources: V5Resource[]): Pick<EditorMetadata, 'resourceOrigins'> {
  const entries = resources.flatMap((resource) => {
    const origin = portableOrigin(resource.origin);
    return origin ? [[resource.id, origin] as const] : [];
  });
  return entries.length ? { resourceOrigins: Object.fromEntries(entries) } : {};
}
function originRecord(value: unknown): Record<string, ResourceOrigin> {
  if (!isRecord(value)) return {};
  return Object.fromEntries(
    Object.entries(value).flatMap(([id, item]) => {
      const origin = resourceOrigin(item);
      return origin ? [[id, origin]] : [];
    }),
  );
}

/** Canonical output carries effective group state; private metadata restores intrinsic state. */
export function restoreElementMetadata(
  metadata: EditorMetadata,
  fallback: {
    id: string;
    name: string;
    visible: boolean;
    locked: boolean;
    constraints?: Constraint[];
    dither?: DitherSettings;
    invert: boolean;
  },
) {
  const saved = metadata.elements[fallback.id] ?? { name: fallback.name };
  return {
    name: saved.name,
    visible: saved.visible ?? fallback.visible,
    locked: saved.locked ?? fallback.locked,
    constraints: saved.constraints ?? fallback.constraints,
    fontFamily: saved.fontFamily ?? 'sans-serif',
    fontWeight: saved.fontWeight ?? 400,
    letterSpacing: saved.letterSpacing,
    lineHeight: saved.lineHeight,
    textPathId: saved.textPathId,
    textPathOffset: saved.textPathOffset,
    runs: saved.runs,
    fit: saved.fit ?? 'contain',
    fitToBox: saved.fitToBox,
    dither: saved.dither ?? fallback.dither,
    invert: saved.invert === true || fallback.invert,
    fillGradient: saved.fillGradient,
    fillPattern: saved.fillPattern,
    paint: saved.paint,
    opacity: saved.opacity,
    fallback: saved.fallback,
  };
}

export function decodeEditorMetadata(value: unknown): Partial<EditorMetadata> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const raw = value as Partial<EditorMetadata>;
  const continuousSettings = continuousMediaSettings(raw.continuousSettings);
  const mediaLayout = mediaLayoutSettings(raw.mediaLayout);
  return {
    ...(typeof raw.id === 'string' ? { id: raw.id } : {}),
    ...(typeof raw.createdAt === 'string' ? { createdAt: raw.createdAt } : {}),
    ...(typeof raw.modifiedAt === 'string' ? { modifiedAt: raw.modifiedAt } : {}),
    ...(isTemplate(raw.template) ? { template: structuredClone(raw.template) } : {}),
    ...(continuousSettings ? { continuousSettings } : {}),
    ...(mediaLayout ? { mediaLayout } : {}),
    ...(Array.isArray(raw.fonts) ? { fonts: fontResources(raw.fonts) } : {}),
    ...(isRecord(raw.resourceNames) ? { resourceNames: stringRecord(raw.resourceNames) } : {}),
    ...(isRecord(raw.resourceOrigins) ? { resourceOrigins: originRecord(raw.resourceOrigins) } : {}),
    ...(isRecord(raw.elements) ? { elements: elementMetadata(raw.elements) } : {}),
  };
}
function mediaLayoutSettings(value: unknown): EditorMetadata['mediaLayout'] | undefined {
  if (!isRecord(value)) return undefined;
  const raw = value as {
    bleedMm?: unknown;
    safeArea?: unknown;
    showCutLine?: unknown;
    registrationMarks?: unknown;
    paperColor?: unknown;
  };
  const paperColor = typeof raw.paperColor === 'string' && raw.paperColor.length <= 64 ? raw.paperColor : undefined;
  const safeArea = raw.safeArea;
  const validSafeArea =
    isRecord(safeArea) &&
    ['x', 'y', 'width', 'height'].every((key) => Number.isFinite(safeArea[key])) &&
    Number(safeArea.width) > 0 &&
    Number(safeArea.height) > 0
      ? { x: Number(safeArea.x), y: Number(safeArea.y), width: Number(safeArea.width), height: Number(safeArea.height) }
      : undefined;
  if (
    !Number.isFinite(raw.bleedMm) &&
    !validSafeArea &&
    typeof raw.showCutLine !== 'boolean' &&
    typeof raw.registrationMarks !== 'boolean' &&
    !paperColor
  )
    return undefined;
  return {
    ...(Number.isFinite(raw.bleedMm) ? { bleedMm: Math.max(0, Number(raw.bleedMm)) } : {}),
    ...(validSafeArea ? { safeArea: validSafeArea } : {}),
    ...(typeof raw.showCutLine === 'boolean' ? { showCutLine: raw.showCutLine } : {}),
    ...(typeof raw.registrationMarks === 'boolean' ? { registrationMarks: raw.registrationMarks } : {}),
    ...(paperColor ? { paperColor } : {}),
  };
}
function isTemplate(value: unknown): value is LabelDocument['template'] {
  if (
    !isRecord(value) ||
    !Array.isArray(value.fields) ||
    !value.fields.every((field) => typeof field === 'string') ||
    (value.quantityField !== undefined &&
      (typeof value.quantityField !== 'string' || !value.fields.includes(value.quantityField))) ||
    !Array.isArray(value.records) ||
    !Number.isSafeInteger(value.currentRecord)
  )
    return false;
  if (
    value.derived !== undefined &&
    (!Array.isArray(value.derived) ||
      !value.derived.every(
        (item) => isRecord(item) && typeof item.name === 'string' && typeof item.expression === 'string',
      ))
  )
    return false;
  if (
    value.fieldLabels !== undefined &&
    (!isRecord(value.fieldLabels) || !Object.values(value.fieldLabels).every((label) => typeof label === 'string'))
  )
    return false;
  return value.records.every(
    (record) => isRecord(record) && Object.values(record).every((field) => typeof field === 'string'),
  );
}
function continuousMediaSettings(value: unknown): ContinuousMediaSettingsV1 | undefined {
  if (
    !isRecord(value) ||
    value.version !== 1 ||
    !['fixed', 'fit-content'].includes(String(value.lengthMode)) ||
    !['per-record', 'uniform-longest'].includes(String(value.batchLengthMode))
  )
    return undefined;
  const numbers = ['fixedLengthMm', 'leadingMarginMm', 'trailingMarginMm'] as const;
  if (!numbers.every((key) => Number.isFinite(value[key]) && Number(value[key]) >= 0)) return undefined;
  for (const key of ['preferredMinimumLengthMm', 'preferredMaximumLengthMm'] as const)
    if (value[key] !== undefined && (!Number.isFinite(value[key]) || Number(value[key]) <= 0)) return undefined;
  return {
    version: 1,
    lengthMode: value.lengthMode as ContinuousMediaSettingsV1['lengthMode'],
    fixedLengthMm: Number(value.fixedLengthMm),
    leadingMarginMm: Number(value.leadingMarginMm),
    trailingMarginMm: Number(value.trailingMarginMm),
    ...(value.preferredMinimumLengthMm === undefined
      ? {}
      : { preferredMinimumLengthMm: Number(value.preferredMinimumLengthMm) }),
    ...(value.preferredMaximumLengthMm === undefined
      ? {}
      : { preferredMaximumLengthMm: Number(value.preferredMaximumLengthMm) }),
    batchLengthMode: value.batchLengthMode as ContinuousMediaSettingsV1['batchLengthMode'],
  };
}
function stringRecord(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
  );
}
function fontResources(value: unknown): V5StateFont[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter(
      (font): font is V5StateFont =>
        isRecord(font) &&
        typeof font.id === 'string' &&
        typeof font.name === 'string' &&
        typeof font.mimeType === 'string' &&
        typeof font.sha256 === 'string' &&
        // `null` in a document the browser stores, whose bytes the blob store keeps (story E3-19).
        (typeof font.data === 'string' || font.data === null) &&
        typeof font.family === 'string' &&
        Number.isFinite(font.weight) &&
        (font.style === 'normal' || font.style === 'italic'),
    )
    .map(({ origin, ...font }) => {
      const valid = resourceOrigin(origin);
      return valid ? { ...font, origin: valid } : font;
    });
}
function elementMetadata(value: unknown): EditorMetadata['elements'] {
  if (!isRecord(value)) return {};
  const result: EditorMetadata['elements'] = {};
  for (const [id, item] of Object.entries(value)) {
    if (!isRecord(item)) continue;
    const dither = ditherSetting(item.dither);
    const constraints = editorConstraints(item.constraints);
    const fallback = fallbackElement(item.fallback);
    const fillGradient = gradientSetting(item.fillGradient);
    const fillPattern = patternSetting(item.fillPattern);
    const paint = paintSetting(item.paint);
    result[id] = {
      name: typeof item.name === 'string' ? item.name : id,
      ...(typeof item.visible === 'boolean' ? { visible: item.visible } : {}),
      ...(typeof item.locked === 'boolean' ? { locked: item.locked } : {}),
      ...(typeof item.fontFamily === 'string' ? { fontFamily: item.fontFamily } : {}),
      ...(Number.isFinite(item.fontWeight) ? { fontWeight: Number(item.fontWeight) } : {}),
      ...(Number.isFinite(item.letterSpacing) ? { letterSpacing: Number(item.letterSpacing) } : {}),
      ...(Number.isFinite(item.lineHeight) && Number(item.lineHeight) > 0
        ? { lineHeight: Number(item.lineHeight) }
        : {}),
      ...(typeof item.textPathId === 'string' ? { textPathId: item.textPathId } : {}),
      ...(Number.isFinite(item.textPathOffset)
        ? { textPathOffset: Math.max(0, Math.min(100, Number(item.textPathOffset))) }
        : {}),
      ...(textRuns(item.runs) ? { runs: textRuns(item.runs) } : {}),
      ...(['contain', 'cover', 'stretch'].includes(String(item.fit)) ? { fit: String(item.fit) } : {}),
      ...(item.fitToBox === true ? { fitToBox: true } : {}),
      ...(dither ? { dither } : {}),
      ...(typeof item.invert === 'boolean' ? { invert: item.invert } : {}),
      ...(fillGradient ? { fillGradient } : {}),
      ...(fillPattern ? { fillPattern } : {}),
      ...(paint ? { paint } : {}),
      ...(Number.isFinite(item.opacity) ? { opacity: Math.max(0, Math.min(1, Number(item.opacity))) } : {}),
      ...(constraints ? { constraints } : {}),
      ...(fallback ? { fallback } : {}),
    };
  }
  return result;
}
/** Saved runs, field by field; anything malformed drops the runs rather than guessing. */
export function textRuns(value: unknown): TextRun[] | undefined {
  if (!Array.isArray(value) || !value.length) return undefined;
  const runs: TextRun[] = [];
  for (const item of value) {
    if (!isRecord(item) || typeof item.text !== 'string') return undefined;
    runs.push({
      text: item.text,
      ...(typeof item.fontFamily === 'string' ? { fontFamily: item.fontFamily } : {}),
      ...(Number.isFinite(item.fontWeight) ? { fontWeight: Number(item.fontWeight) } : {}),
      ...(typeof item.fontResourceId === 'string' ? { fontResourceId: item.fontResourceId } : {}),
      ...(Number.isFinite(item.fontSize) && Number(item.fontSize) > 0 ? { fontSize: Number(item.fontSize) } : {}),
      ...(typeof item.color === 'string' ? { color: item.color } : {}),
      ...(item.fontStyle === 'italic' || item.fontStyle === 'normal' ? { fontStyle: item.fontStyle } : {}),
      ...(typeof item.underline === 'boolean' ? { underline: item.underline } : {}),
      ...(Number.isFinite(item.letterSpacing) ? { letterSpacing: Number(item.letterSpacing) } : {}),
    });
  }
  return runs;
}
function fallbackElement(value: unknown): EditableFallback | undefined {
  if (
    !isRecord(value) ||
    !['polygon', 'star', 'path', 'rectangle', 'ellipse', 'triangle', 'line'].includes(String(value.type))
  )
    return undefined;
  if (typeof value.id !== 'string' || typeof value.name !== 'string' || !isRecord(value.transform)) return undefined;
  return structuredClone(value) as unknown as EditableFallback;
}
function editorConstraints(value: unknown): Constraint[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const result: Constraint[] = [];
  for (const item of value) {
    if (!isRecord(item) || !['inside-media', 'aspect', 'min-size', 'zone'].includes(String(item.kind))) continue;
    result.push({
      kind: item.kind as Constraint['kind'],
      ...(typeof item.value === 'number' || typeof item.value === 'string' ? { value: item.value } : {}),
    });
  }
  return result;
}
