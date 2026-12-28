// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  assertV4Document,
  defaultDocument,
  type Bounds,
  type DitherSettings,
  type LabelDocument,
  type LabelElement,
  type TextElement,
  type TextRun,
  isEffectivelyLocked,
  isEffectivelyVisible,
  paintIndex,
  parentGroup,
} from '../model/model.js';
import { allFieldNames } from '../core/template/derived.js';
import {
  encodeEditorMetadata,
  decodeEditorMetadata,
  ditherSetting,
  textFontId,
  runFontId,
  completeEditorMetadata,
  restoreElementMetadata,
  restoreTemplate,
  isRecord,
  v4Units,
} from './editor-metadata.js';
import { fromPermille, toMicrometres, toMillidegrees, toPermille, type Micrometres } from '../model/units.js';
import { printsAsSvg, thermalSvgResource } from './thermal-svg.js';
import { fromV4Painted, isPainted, toV4Painted, type V4Painted } from '../core/v5-paint.js';
import { thermalQrResource } from './thermal-qr.js';
import { fromSdkColour, sdkColour } from '../core/colour.js';
import { normalizeRuns } from '../core/text/text-runs.js';
import type { V5Carry } from '../core/v5-carry.js';
import {
  readResourceReference,
  readResources,
  resourceHashes,
  writeResources,
  type V5Resource,
} from '../core/v5-resources.js';
import { runsDrawing } from './text-runs-svg.js';
export interface SdkBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface SdkResource {
  id: string;
  mediaType: string;
  sha256: string;
  dataBase64: string;
}
/** v5 is v4 plus optional colour, opacity and text-spacing fields; agents that predate it read only v4. */
export type SdkVersion = 4 | 5;
export interface SdkDocument {
  version: SdkVersion;
  name: string;
  media: {
    width: number;
    height: number;
    unit: 'micrometre';
    dpi: number;
    orientation: 'portrait' | 'landscape';
    printableBounds: SdkBounds;
    shape: 'rectangle' | 'round';
    continuous: boolean;
    zones: { id: string; bounds: SdkBounds; cloneOf?: string | null }[];
    background?: string;
  };
  coordinateSystem: { unit: 'micrometre'; origin: 'top-left'; rounding: 'half-away-from-zero' };
  elements: Record<string, unknown>[];
  resources: SdkResource[];
  fields: { key: string; label: string }[];
  extensions: Record<string, unknown>;
}
/** Millimetres the model still holds (fonts, crops, media, zones) as v5 micrometres; transforms are micrometres. */
const mm = (value: number) => Math.sign(value) * Math.floor(Math.abs(value) * 1000 + 0.5);
const fromMm = (value: number) => value / 1000;
/**
 * A v5 length as the model's whole micrometres. A file holds integers; another value is rounded as the editor before
 * story E3-10 rounded it when it read the file into millimetres and saved it again.
 */
const micrometres = (value: unknown): Micrometres => toMicrometres(Number(value) / 1000);
const bounds = (value: Bounds): SdkBounds => ({
  x: mm(value.x),
  y: mm(value.y),
  width: mm(value.width),
  height: mm(value.height),
});
const fromBounds = (value: SdkBounds): Bounds => ({
  x: fromMm(value.x),
  y: fromMm(value.y),
  width: fromMm(value.width),
  height: fromMm(value.height),
});
/** The canvas draws text with a CSS line height of 1.2 unless the element sets one. */
const defaultLineHeight = 1.2;
const lineHeightPermille = (value: number | undefined) => Math.round((value ?? defaultLineHeight) * 1000);
/** v5's `opacityPermille` of an opacity as a fraction (`v4Units`): left out when opaque. */
const opacityPermille = (value: number | undefined) =>
  value !== undefined && value < 1 ? Math.round(Math.max(0, value) * 1000) : undefined;
/** Leaves a field out when it has no value, so documents only carry what they use. */
const optional = <T>(key: string, value: T | undefined): Record<string, T> =>
  value === undefined ? {} : { [key]: value };
/**
 * The fields every v5 element has. The transform is in v5's units already (story E3-10); the opacity is written from
 * the fraction `opacity` the v4 units give (`v4Units`), as the writer before E3-10 wrote it.
 */
const common = (element: LabelElement, document: LabelDocument, opacity: number | undefined) => {
  const transform = element.type === 'group' ? { ...element.transform, x: 0, y: 0, rotation: 0 } : element.transform;
  return {
    id: element.id,
    transform: {
      x: transform.x,
      y: transform.y,
      width: transform.width,
      height: transform.height,
      rotationMillidegrees: transform.rotation,
    },
    // The list is the paint order (story E3-09): v5's zOrder is the place in it, and groupId the group that lists it.
    zOrder: paintIndex(document, element.id),
    visible: isEffectivelyVisible(document, element),
    locked: isEffectivelyLocked(document, element),
    groupId: parentGroup(document, element.id)?.id ?? null,
    constraints:
      element.constraints || rendersContained(element)
        ? {
            preserveAspect:
              rendersContained(element) || (element.constraints?.some((item) => item.kind === 'aspect') ?? false),
            zone: String(element.constraints?.find((item) => item.kind === 'zone')?.value ?? '') || null,
          }
        : null,
    ...optional('opacityPermille', opacityPermille(opacity)),
  };
};
/** The canvas always letterboxes SVGs and contain-fit images, so the printer must keep the same ratio instead of stretching artwork to the element box. */
const rendersContained = (element: LabelElement): boolean =>
  element.type === 'svg' || (element.type === 'image' && element.fit === 'contain');
/**
 * Writes SDK document v5; pass the result through `downgradeSdkDocument` for a reader that only knows v4. `carry` holds
 * what the file holds and the model has no place for (story E3-07, `core/v5-carry.ts`): pass the carry kept beside the
 * document, or `emptyCarry()` for a document that has none. Transforms are written as the model holds them, in v5's
 * micrometres and millidegrees; the editor state's opacities, its thermal fallbacks and their drawings in the v4 units
 * (`v4Units`, story E3-10).
 */
export function toSdkDocument(document: LabelDocument, carry: V5Carry): SdkDocument {
  return sdkDocument(document, carry, false);
}

/**
 * Only convert fitted QR codes after record substitution. Files keep the editable QR data. The thermal input holds the
 * editor state too, so it takes the carry as `toSdkDocument` does.
 */
export function toThermalDocument(document: LabelDocument, carry: V5Carry): SdkDocument {
  return sdkDocument(document, carry, true);
}

const version5ElementFields = [
  'color',
  'fillColor',
  'strokeColor',
  'opacityPermille',
  'letterSpacing',
  'lineHeightPermille',
  'fontStyle',
  'underline',
  'runs',
];
/**
 * The same document for an SDK that only reads v4: colours, opacity and text spacing are left out,
 * so it prints in black at full strength. The editor state extension still carries them.
 */
export function downgradeSdkDocument(sdk: SdkDocument): SdkDocument {
  if (sdk.version === 4) return sdk;
  const { background: _background, ...media } = sdk.media;
  const drawings: SdkResource[] = [];
  return {
    ...sdk,
    version: 4,
    media,
    elements: sdk.elements.map((element) => {
      // Styled runs would collapse to one style and reflow, so they travel as a drawing of
      // their outlines. Only text whose runs all have no embedded face falls back to plain text.
      const drawing = element.type === 'text' && element.runs ? runsDrawing(element, sdk.resources) : undefined;
      if (drawing) {
        while ([...sdk.resources, ...drawings].some((resource) => resource.id === drawing.id)) drawing.id += '-runs';
        drawings.push({
          id: drawing.id,
          mediaType: drawing.mediaType,
          sha256: drawing.sha256,
          dataBase64: drawing.dataBase64,
        });
        const { id, transform, zOrder, visible, locked, groupId, constraints } = element;
        return { id, transform, zOrder, visible, locked, groupId, constraints, type: 'svg', resource: drawing.id };
      }
      const copy = { ...element };
      for (const field of version5ElementFields) delete copy[field];
      // v4 needs a visible outline on every shape; v5 allows a fill without one.
      if (copy.fill === true && copy.strokeWidth === 0) copy.strokeWidth = 1;
      return copy;
    }),
    resources: [...sdk.resources, ...drawings],
  };
}

/**
 * The printable form of a text element's runs: SDK fields, faces as font resources, by the id `idOf` gives a face
 * (`WrittenResources.faceOf`).
 */
function sdkRuns(document: FacesOf, element: TextElement, idOf = (face: string | undefined) => face) {
  const runs = normalizeRuns(element);
  if (!runs) return undefined;
  const own = textFontId(document, element);
  return runs.map((run) => {
    // A run names its face only when it prints in another one; null is the built-in face (`BITMAP_FONT`).
    const face = runFontId(document, element, run);
    return {
      text: run.text,
      ...(face !== own ? { fontResource: idOf(face) ?? null } : {}),
      ...optional('fontSize', run.fontSize !== undefined ? mm(run.fontSize) : undefined),
      ...optional('color', sdkColour(run.color)),
      ...optional('fontStyle', run.fontStyle),
      ...optional('underline', run.underline),
      ...optional('letterSpacing', run.letterSpacing !== undefined ? mm(run.letterSpacing) : undefined),
    };
  });
}
/** The faces text is matched against: the document's fonts, or the fonts of a file's editor state. */
type FacesOf = { fonts: readonly Face[] };
type Face = Pick<LabelDocument['fonts'][number], 'id' | 'family' | 'weight' | 'style'>;
/** Editor runs from SDK runs written by another program: faces from the label's fonts. */
function editorRuns(value: unknown, fonts: readonly Face[]): TextRun[] | undefined {
  if (!Array.isArray(value) || !value.length) return undefined;
  return value.map((raw: Record<string, unknown>) => {
    const font = fonts.find((item) => item.id === raw.fontResource);
    return {
      text: String(raw.text ?? ''),
      ...(font ? { fontFamily: font.family, fontWeight: font.weight, fontResourceId: font.id } : {}),
      ...(raw.fontResource === null ? { fontFamily: 'sans-serif', fontWeight: 400 } : {}),
      ...optional('fontSize', number(raw.fontSize) !== undefined ? fromMm(number(raw.fontSize)!) : undefined),
      ...optional('color', fromSdkColour(raw.color)),
      ...optional('fontStyle', raw.fontStyle === 'italic' || raw.fontStyle === 'normal' ? raw.fontStyle : undefined),
      ...optional('underline', typeof raw.underline === 'boolean' ? raw.underline : undefined),
      ...optional(
        'letterSpacing',
        number(raw.letterSpacing) !== undefined ? fromMm(number(raw.letterSpacing)!) : undefined,
      ),
    };
  });
}

function sdkDocument(document: LabelDocument, carry: V5Carry, thermal: boolean): SdkDocument {
  assertV4Document(document);
  // The resources by id, with the ids, names and origins of the file the carry keeps (story E3-13).
  const written = writeResources(document, carry);
  const units = new Map(document.elements.map((element) => [element.id, v4Units(element, carry.elements[element.id])]));
  // Shapes and paths in the v4 form, with the paint the file held while unedited (story E3-11).
  const painted = new Map(
    document.elements
      .filter(isPainted)
      .map((element) => [element.id, toV4Painted(element, carry.elements[element.id])]),
  );
  const generatedResources = [...painted.values()].filter(printsAsSvg).map((element) => {
    const { transform, opacity } = units.get(element.id)!;
    return thermalSvgResource(element, { width: transform.width, height: transform.height, opacity: opacity ?? 1 });
  });
  const allResources: V5Resource[] = [...written.resources, ...generatedResources];
  const generatedByElement = new Map(
    generatedResources.map((resource) => [resource.id.replace(/^thermal-svg-/, ''), resource]),
  );
  const metadata = encodeEditorMetadata(document, allResources, written, carry);
  const images = document.elements.filter((element) => element.type === 'image');
  const preservedDither = document.extensions?.['makersbrain.render:dither'];
  const preferred =
    images.find((element) => element.dither?.algorithm === 'floyd-steinberg') ??
    images.find((element) => element.dither?.algorithm === 'atkinson') ??
    images.find((element) => element.dither?.algorithm === 'bayer') ??
    images.find((element) => element.dither);
  const thermalDither = mergeDither(preservedDither, preferred?.dither);
  const imageRendering = mergeImageRendering(document.extensions?.['makersbrain.render:images'], images);
  const elements = document.elements.map((element) => {
    const base = common(element, document, units.get(element.id)!.opacity);
    const drawing = generatedByElement.get(element.id);
    if (drawing) {
      // The drawing carries the element's opacity itself, which also keeps it on v4 agents.
      const { opacityPermille: _opacity, ...rest } = base as typeof base & { opacityPermille?: number };
      return { ...rest, type: 'svg', resource: drawing.id };
    }
    switch (element.type) {
      case 'text':
        return {
          ...base,
          type: 'text',
          text: element.text,
          // null is the SDK's built-in 8x8 face (`BITMAP_FONT`).
          fontResource: written.faceOf(element.id, textFontId(document, element)) ?? null,
          fontSize: mm(element.fontSize),
          horizontalAlign: element.horizontalAlign,
          verticalAlign: element.verticalAlign,
          overflow: element.overflow,
          // Text paths only exist in SVG export; the editor state keeps them.
          ...optional('color', sdkColour(element.color)),
          ...optional('fontStyle', element.fontStyle === 'italic' ? 'italic' : undefined),
          ...optional('underline', element.underline ? true : undefined),
          ...optional('letterSpacing', element.letterSpacing ? mm(element.letterSpacing) : undefined),
          lineHeightPermille: lineHeightPermille(element.lineHeight),
          ...optional(
            'runs',
            sdkRuns(document, element, (face) => written.faceOf(element.id, face)),
          ),
        };
      case 'image':
        return {
          ...base,
          type: 'image',
          resource: written.idOf(element),
          crop: element.crop ? bounds(element.crop) : null,
        };
      case 'svg':
        return { ...base, type: 'svg', resource: written.idOf(element) };
      case 'line': {
        const shape = painted.get(element.id)!;
        return {
          ...base,
          type: 'line',
          strokeWidth: mm(shape.strokeWidth),
          ...optional('strokeColor', sdkColour(shape.strokeColor)),
        };
      }
      case 'rectangle':
      case 'ellipse':
      case 'triangle': {
        const shape = painted.get(element.id)!;
        return {
          ...base,
          type: element.type,
          strokeWidth: mm(shape.strokeWidth),
          fill: shape.filled,
          ...optional('fillColor', shape.filled ? sdkColour(shape.fillColor) : undefined),
          ...optional('strokeColor', sdkColour(shape.strokeColor)),
        };
      }
      case 'polygon':
      case 'star':
      case 'path':
        throw new Error(`${element.type} ${element.id} has no SVG drawing`);
      case 'barcode':
        return {
          ...base,
          type: 'barcode',
          data: element.data,
          symbology: element.symbology,
          humanReadable: element.humanReadable,
          ...optional('color', sdkColour(element.color)),
        };
      case 'qr-code':
        if (thermal && element.fitToBox && base.visible) {
          const { width, height } = base.transform;
          const dots = Math.round((Math.min(width, height) * document.media.dpi) / 25400);
          const resource = thermalQrResource(element, dots);
          while (allResources.some((existing) => existing.id === resource.id)) resource.id += '-qr';
          allResources.push(resource);
          return {
            ...base,
            type: 'svg',
            resource: resource.id,
            constraints: { ...base.constraints, preserveAspect: true },
          };
        }
        // Only written when set: older SDKs reject unknown element fields.
        return {
          ...base,
          type: 'qr-code',
          data: element.data,
          errorCorrection: element.errorCorrection,
          ...(element.quietZone !== undefined ? { quietZone: element.quietZone } : {}),
          ...optional('color', sdkColour(element.color)),
        };
      case 'group':
        return { ...base, type: 'group', children: element.children };
    }
  });
  return {
    version: 5,
    name: document.title,
    media: {
      width: mm(document.media.width),
      height: mm(document.media.height),
      unit: 'micrometre',
      dpi: document.media.dpi,
      orientation: document.media.orientation,
      printableBounds: bounds(document.media.printableBounds),
      shape: document.media.shape === 'round' ? 'round' : 'rectangle',
      continuous: document.media.shape === 'continuous',
      zones: (document.media.zones ?? []).map((zone) => ({
        id: zone.id,
        bounds: bounds(zone),
        cloneOf: zone.cloneOf ?? null,
      })),
      ...optional('background', sdkColour(document.media.background)),
    },
    coordinateSystem: { unit: 'micrometre', origin: 'top-left', rounding: 'half-away-from-zero' },
    elements,
    resources: allResources.map((resource) => ({
      id: resource.id,
      mediaType: resource.mediaType,
      sha256: resource.sha256,
      dataBase64: resource.dataBase64,
    })),
    fields: allFieldNames(document.template).map((key) => ({
      key,
      label: document.template?.fieldLabels?.[key] ?? key,
    })),
    extensions: {
      ...(document.extensions ?? {}),
      'makersbrain.render:dither': thermalDither,
      ...(Object.keys(imageRendering).length ? { 'makersbrain.render:images': imageRendering } : {}),
      'makersbrain.editor:state': metadata,
    },
  };
}
/**
 * The fields every element has. The transform is read as v5 holds it, in micrometres and millidegrees (story E3-10);
 * the opacity is read as a fraction, as the editor state holds it, which `inPermille` turns into the model's permille.
 */
const sdkCommon = (
  raw: Record<string, unknown>,
  saved: ReturnType<typeof restoreElementMetadata>,
): Omit<LabelElement, 'type'> => {
  const transform = raw.transform as SdkBounds & { rotationMillidegrees?: number };
  const constraints = saved.constraints;
  return {
    id: String(raw.id),
    name: saved.name,
    transform: {
      x: micrometres(transform.x),
      y: micrometres(transform.y),
      width: micrometres(transform.width),
      height: micrometres(transform.height),
      rotation: toMillidegrees(Number(transform.rotationMillidegrees ?? 0) / 1000),
    },
    visible: saved.visible,
    locked: saved.locked,
    ...(constraints ? { constraints } : {}),
    ...optional(
      'opacity',
      lossless(saved.opacity, raw.opacityPermille, opacityPermille, (value) =>
        typeof value === 'number' ? value / 1000 : undefined,
      ),
    ),
  } as Omit<LabelElement, 'type'>;
};
/**
 * The element with its opacity, read as a fraction, in permille (story E3-10). When permille rounds the fraction, the
 * carry keeps it as the exact form of the editor state's `opacity`, so the file saves it as it was read.
 */
function inPermille(element: LabelElement, carry: V5Carry | undefined): LabelElement {
  const fraction = element.opacity;
  if (fraction === undefined) return element;
  const opacity = toPermille(fraction);
  if (carry && fromPermille(opacity) !== fraction) {
    const entry = (carry.elements[element.id] ??= {});
    entry.exact = { ...entry.exact, opacity: { value: opacity, exact: fraction } };
  }
  return { ...element, opacity };
}
/**
 * A shape or path read from its v4 form, with the v6 paint the print gave it (story E3-11, `fromV4Painted`): `drawn`
 * tells whether the file printed it as a drawing. The carry, when given, keeps the v4 values the model's would not
 * write back. An element of another type is returned as it is.
 */
function withV6Paint(element: V4Painted, drawn: boolean, carry: V5Carry | undefined): LabelElement {
  if (!isPainted(element as unknown as LabelElement)) return element as unknown as LabelElement;
  const read = fromV4Painted(element, drawn);
  if (carry && read.forms) carry.elements[element.id] = { ...carry.elements[element.id], paint: read.forms };
  return read.element;
}
/**
 * The editor state keeps exact editor values (any CSS colour, unrounded millimetres); the SDK
 * fields keep their printable form. The saved value wins while it still encodes to the SDK
 * field, so a document changed by another program reads back with that program's change.
 */
const lossless = <T>(
  saved: T | undefined,
  sdkValue: unknown,
  encode: (value: T | undefined) => unknown,
  decode: (value: unknown) => T | undefined,
): T | undefined => (sdkValue === undefined || encode(saved) === sdkValue ? saved : decode(sdkValue));
const number = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : undefined);
/**
 * Saved editor runs win while they still print as the document's runs; otherwise another
 * program changed them and the document's runs are read instead.
 */
function textWithRuns(
  element: TextElement,
  saved: TextRun[] | undefined,
  raw: unknown,
  fonts: readonly Face[],
): TextElement {
  const same = saved && JSON.stringify(sdkRuns({ fonts }, { ...element, runs: saved })) === JSON.stringify(raw);
  const runs = same ? saved : editorRuns(raw, fonts);
  const normal = runs ? normalizeRuns({ ...element, runs }) : undefined;
  return normal ? { ...element, runs: normal } : element;
}
/**
 * The elements of a v5 file in the order they paint: a stable sort on `zOrder`, ties kept in array order, as the v5
 * renderer sorts them (`sort_by_key`, mb-studio-sdk `src/v5/render.rs:162`) and the converter orders them. Real files
 * have gaps and repeats in `zOrder`, and an array order that differs from it (story E3-09).
 */
export function v5PaintOrder<T extends Record<string, unknown>>(elements: readonly T[]): T[] {
  const key = (element: T) => (Number.isFinite(element.zOrder) ? Number(element.zOrder) : 0);
  return [...elements].sort((a, b) => key(a) - key(b));
}
/**
 * Reads SDK document v5. The carry, when given, receives what the file holds and the model has no place for (story E3-07,
 * `core/v5-carry.ts`); a caller that keeps the document keeps that carry beside it and writes the document with it.
 * Since E3-09 the elements are listed in paint order (`v5PaintOrder`), each group's `children` as the file lists them,
 * and the carry keeps the key order of each thermal fallback, which held the `zIndex` and `groupId` the model dropped.
 * Resources go into the model by hash and fonts by source, and their ids into the carry (story E3-13,
 * `core/v5-resources.ts`). Since E3-10 the model holds each transform in micrometres and millidegrees, as the file does,
 * and each opacity in permille, with the fraction the editor state held in the carry when permille rounds it
 * (`inPermille`).
 */
export function fromSdkDocument(value: unknown, carry?: V5Carry): LabelDocument {
  if (!value || typeof value !== 'object') throw new Error('Document must be an object');
  const sdk = value as Partial<SdkDocument>;
  if (
    sdk.version !== 5 ||
    !sdk.media ||
    sdk.media.unit !== 'micrometre' ||
    !sdk.coordinateSystem ||
    !Array.isArray(sdk.elements) ||
    !Array.isArray(sdk.resources)
  )
    throw new Error('Invalid canonical document: expected version 5');
  const metadata = decodeEditorMetadata(sdk.extensions?.['makersbrain.editor:state']);
  const seed = defaultDocument();
  const complete = completeEditorMetadata(metadata);
  const hashes = resourceHashes(sdk.resources);
  const globalDither = ditherSetting(sdk.extensions?.['makersbrain.render:dither']);
  const imageRendering = renderImages(sdk.extensions?.['makersbrain.render:images']);
  /** Drawings generated for printing; the editor rebuilds them from the saved element. */
  const redrawn = new Set<string>();
  const elements = v5PaintOrder(sdk.elements).map((raw) => {
    const saved = restoreElementMetadata(complete, {
      id: String(raw.id),
      name: String(raw.type),
      visible: raw.visible !== false,
      locked: raw.locked === true,
      constraints: canonicalConstraints(raw.constraints),
      dither: globalDither,
      invert: imageInvert(imageRendering[String(raw.id)]),
    });
    const base = sdkCommon(raw, saved);
    const gradient = saved.fillGradient ? { fillGradient: saved.fillGradient } : {};
    const pattern = saved.fillPattern ? { fillPattern: saved.fillPattern } : {};
    if (saved.fallback && raw.type === 'svg') {
      redrawn.add(String(raw.resource));
      // The fallback is a v4 element: its paint order and group come from the list and the groups, as for the others,
      // and its transform from the file's; its opacity, a fraction, stays when the editor state holds none.
      const { zIndex: _zIndex, groupId: _groupId, ...element } = { ...saved.fallback, ...base };
      if (carry) carry.elements[base.id] = { ...carry.elements[base.id], fallbackKeys: Object.keys(saved.fallback) };
      return withV6Paint(element as unknown as V4Painted, true, carry);
    }
    const type = String(raw.type);
    if (type === 'text') {
      const text = {
        ...base,
        type: 'text',
        text: String(raw.text ?? ''),
        fontFamily: saved.fontFamily,
        fontResourceId: typeof raw.fontResource === 'string' ? raw.fontResource : undefined,
        fontSize: fromMm(Number(raw.fontSize)),
        fontWeight: saved.fontWeight,
        horizontalAlign: raw.horizontalAlign,
        verticalAlign: raw.verticalAlign,
        overflow: raw.overflow,
        ...optional('color', fromSdkColour(raw.color)),
        ...optional('fontStyle', raw.fontStyle === 'italic' ? 'italic' : undefined),
        ...optional('underline', raw.underline === true ? true : undefined),
        letterSpacing: lossless(
          saved.letterSpacing,
          raw.letterSpacing,
          (value) => (value ? mm(value) : undefined),
          (value) => (number(value) ? fromMm(number(value)!) : undefined),
        ),
        lineHeight: lossless(saved.lineHeight, raw.lineHeightPermille, lineHeightPermille, (value) =>
          number(value) ? number(value)! / 1000 : undefined,
        ),
        textPathId: saved.textPathId,
        textPathOffset: saved.textPathOffset,
      } as TextElement;
      return textWithRuns(text, saved.runs, raw.runs, complete.fonts);
    }
    if (type === 'image') {
      return {
        ...base,
        type: 'image',
        resource: readResourceReference(base.id, String(raw.resource), hashes, carry),
        fit: saved.fit,
        ...(raw.crop ? { crop: fromBounds(raw.crop as SdkBounds) } : {}),
        dither: saved.dither,
        invert: saved.invert,
      };
    }
    if (type === 'svg')
      return { ...base, type: 'svg', resource: readResourceReference(base.id, String(raw.resource), hashes, carry) };
    if (type === 'barcode')
      return {
        ...base,
        type: 'barcode',
        data: String(raw.data ?? ''),
        symbology: raw.symbology,
        humanReadable: raw.humanReadable === true,
        ...optional('color', fromSdkColour(raw.color)),
      };
    if (type === 'qr-code' || type === 'qr')
      return {
        ...base,
        type: 'qr-code',
        data: String(raw.data ?? ''),
        errorCorrection: raw.errorCorrection,
        ...(saved.fitToBox ? { fitToBox: true } : {}),
        ...(typeof raw.quietZone === 'number' ? { quietZone: raw.quietZone } : {}),
        ...optional('color', fromSdkColour(raw.color)),
      };
    if (type === 'group') return { ...base, type: 'group', children: raw.children };
    const filled = raw.fill === true;
    const fillColor = lossless(
      saved.paint?.fillColor,
      raw.fillColor,
      (value) => (filled ? sdkColour(value) : undefined),
      fromSdkColour,
    );
    const strokeColor = lossless(saved.paint?.strokeColor, raw.strokeColor, sdkColour, fromSdkColour);
    // The v4 element the editor held, whose paint the SDK printed itself (story E3-11).
    const shape = {
      ...base,
      ...gradient,
      ...pattern,
      ...saved.paint,
      ...optional('fillColor', fillColor),
      ...optional('strokeColor', strokeColor),
      type,
      strokeWidth: fromMm(Number(raw.strokeWidth ?? 0)),
      filled: raw.fill === true,
    };
    return withV6Paint(shape as unknown as V4Painted, false, carry);
  }) as LabelElement[];
  const stateFonts = new Set(complete.fonts.map((font) => font.id));
  const read = readResources(
    sdk.resources
      .filter((resource) => !stateFonts.has(resource.id) && !redrawn.has(resource.id))
      .map((resource) => ({
        id: resource.id,
        name: complete.resourceNames[resource.id] ?? resource.id,
        mediaType: resource.mediaType,
        sha256: resource.sha256,
        dataBase64: resource.dataBase64,
        ...(complete.resourceOrigins?.[resource.id] ? { origin: complete.resourceOrigins[resource.id] } : {}),
      })),
    complete.fonts,
    // Read as fractions, as the editor state holds them, opacities are held in permille (story E3-10).
    elements.map((element) => inPermille(element, carry)),
    carry,
  );
  const zones = sdk.media.zones?.map((zone) => ({
    id: zone.id,
    name: zone.id,
    ...fromBounds(zone.bounds),
    ...(zone.cloneOf ? { cloneOf: zone.cloneOf } : {}),
  }));
  const interpreted = new Set([
    'makersbrain.editor:state',
    ...(metadata.id && metadata.elements ? ['makersbrain.render:dither', 'makersbrain.render:images'] : []),
  ]);
  const extensions = structuredClone(
    Object.fromEntries(Object.entries(sdk.extensions ?? {}).filter(([key]) => !interpreted.has(key))),
  );
  const canonicalFields = sdk.fields ?? [];
  const canonicalLabels = Object.fromEntries(canonicalFields.map((field) => [field.key, field.label]));
  const template = complete.template
    ? restoreTemplate({
        ...complete.template,
        fields: canonicalFields.length ? canonicalFields.map((field) => field.key) : complete.template.fields,
        fieldLabels: { ...(complete.template.fieldLabels ?? {}), ...canonicalLabels },
      })
    : canonicalFields.length
      ? {
          fields: canonicalFields.map((field) => field.key),
          fieldLabels: canonicalLabels,
          records: [],
          currentRecord: 0,
        }
      : undefined;
  const document: LabelDocument = {
    version: 4,
    id: complete.id,
    title: sdk.name ?? 'Untitled label',
    media: {
      width: fromMm(sdk.media.width),
      height: fromMm(sdk.media.height),
      unit: 'mm',
      dpi: sdk.media.dpi,
      orientation: sdk.media.orientation,
      printableBounds: fromBounds(sdk.media.printableBounds),
      shape: sdk.media.continuous ? 'continuous' : sdk.media.shape,
      ...(complete.mediaLayout?.bleedMm !== undefined ? { bleedMm: complete.mediaLayout.bleedMm } : {}),
      ...(complete.mediaLayout?.safeArea ? { safeArea: complete.mediaLayout.safeArea } : {}),
      ...(complete.mediaLayout?.showCutLine !== undefined ? { showCutLine: complete.mediaLayout.showCutLine } : {}),
      ...(complete.mediaLayout?.paperColor ? { paperColor: complete.mediaLayout.paperColor } : {}),
      ...(complete.mediaLayout?.registrationMarks !== undefined
        ? { registrationMarks: complete.mediaLayout.registrationMarks }
        : {}),
      ...(zones?.length ? { zones } : {}),
      ...(complete.continuousSettings ? { continuousSettings: complete.continuousSettings } : {}),
      ...optional('background', fromSdkColour(sdk.media.background)),
    },
    coordinateSystem: seed.coordinateSystem,
    ...read,
    ...(template ? { template } : {}),
    ...(Object.keys(extensions).length ? { extensions } : {}),
    createdAt: complete.createdAt,
    modifiedAt: complete.modifiedAt,
  };
  assertV4Document(document);
  return document;
}

function renderImages(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}
function imageInvert(value: unknown): boolean {
  return (
    !!value && typeof value === 'object' && !Array.isArray(value) && (value as { invert?: unknown }).invert === true
  );
}
function mergeImageRendering(
  value: unknown,
  images: Extract<LabelElement, { type: 'image' }>[],
): Record<string, unknown> {
  const result = structuredClone(renderImages(value));
  for (const image of images) {
    const saved = result[image.id];
    const entry =
      saved && typeof saved === 'object' && !Array.isArray(saved) ? { ...(saved as Record<string, unknown>) } : {};
    if (image.invert) entry.invert = true;
    else delete entry.invert;
    if (Object.keys(entry).length) result[image.id] = entry;
    else delete result[image.id];
  }
  return result;
}
function mergeDither(preserved: unknown, selected: DitherSettings | undefined): unknown {
  if (isRecord(preserved)) return { ...structuredClone(preserved), ...(selected ?? {}) };
  return selected ?? preserved ?? { algorithm: 'auto', threshold: 128 };
}
function canonicalConstraints(value: unknown): LabelElement['constraints'] | undefined {
  if (!isRecord(value)) return undefined;
  const constraints: NonNullable<LabelElement['constraints']> = [];
  if (value.preserveAspect === true) constraints.push({ kind: 'aspect' });
  if (typeof value.zone === 'string' && value.zone) constraints.push({ kind: 'zone', value: value.zone });
  return constraints;
}
