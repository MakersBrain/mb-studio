// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  activePage,
  assertStudioDocument,
  documentDpi,
  storyOf,
  type Bounds,
  type Constraint,
  type DitherSettings,
  type Id,
  type LabelDocument,
  type LabelElement,
  type LineBox,
  type Story,
  type TextElement,
  type TextRun,
  type Transform,
  isEffectivelyLocked,
  isEffectivelyVisible,
  paintIndex,
  parentGroup,
} from '../model/model.js';
import {
  encodeEditorMetadata,
  decodeEditorMetadata,
  ditherSetting,
  completeEditorMetadata,
  restoreElementMetadata,
  restoreTemplate,
  isRecord,
  v4Units,
} from './editor-metadata.js';
import {
  fromMicrometres,
  fromPermille,
  toMicrometres,
  toMillidegrees,
  toPermille,
  type Micrometres,
} from '../model/units.js';
import { printsAsSvg, thermalSvgResource } from './thermal-svg.js';
import { fromV4Painted, isPainted, toV4Painted, type V4Painted } from '../core/v5-paint.js';
import { thermalQrResource } from './thermal-qr.js';
import { fromSdkColour, sdkColour } from '../core/colour.js';
import { emptyCarry, exactValue, type V5Carry, type V5ElementCarry } from '../core/v5-carry.js';
import { sdkConstraints, v4Constraints, type ConstraintsForm } from '../core/v5-constraints.js';
import { toV4Template, v4FieldNames } from '../core/v5-data.js';
import { fileExtensions, fileForm, toV6Model } from '../core/v5-model.js';
import { drawnLineBox, linesInFileBoxes, readLine, writtenLines } from '../core/v5-line.js';
import { lineDrawing } from '../core/geometry/line-geometry.js';
import {
  normalizeV4Runs,
  readTexts,
  toV4Text,
  v4Faces,
  v4RunFontId,
  v4TextFontId,
  type V4Faces,
  type V4Text,
} from '../core/v5-text.js';
import { isBuiltinFont } from '../core/text/faces.js';
import {
  readResourceReference,
  readResources,
  resourceHashes,
  writeResources,
  type ResourceTexts,
  type V5Resource,
} from '../core/v5-resources.js';
import { resourceTexts, resourceData as pageResourceData } from '../core/resource-data.js';
import { usedFaces } from '../core/template/layout.js';
import type { Resource } from '../model/model.js';
import { runsDrawing } from './text-runs-svg.js';
import { rasterHintOf, readV5Media, toV5Media, type V5Media } from '../core/v5-media.js';
import { preferredImageDither } from '../core/raster.js';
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
  media: V5Media;
  coordinateSystem: { unit: 'micrometre'; origin: 'top-left'; rounding: 'half-away-from-zero' };
  elements: Record<string, unknown>[];
  resources: SdkResource[];
  fields: { key: string; label: string }[];
  extensions: Record<string, unknown>;
}
/** Millimetres the model still holds (fonts, crops) as v5 micrometres; transforms and the page are micrometres. */
const mm = (value: number) => Math.sign(value) * Math.floor(Math.abs(value) * 1000 + 0.5);
const fromMm = (value: number) => value / 1000;
/**
 * A v5 length as the model's whole micrometres. A file holds integers; another value is rounded as the editor before
 * story E3-10 rounded it when it read the file into millimetres and saved it again.
 */
const micrometres = (value: unknown): Micrometres => toMicrometres(Number(value) / 1000);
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
const common = (
  element: LabelElement,
  document: LabelDocument,
  opacity: number | undefined,
  entry: V5ElementCarry | undefined,
) => {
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
    // From the v4 list, which the carry keeps with the kinds v6 drops (story E3-15).
    constraints: sdkConstraints(
      v4Constraints(element.constraints, entry?.exact?.constraints as ConstraintsForm | undefined),
      rendersContained(element),
    ),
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
 * (`v4Units`, story E3-10). The document holds no bytes (story E3-20): `data` gives each resource's base64, from the
 * index of `core/resource-data.ts` (`documentTexts`), or what the engine worker was sent (`ownTexts`).
 */
export function toSdkDocument(document: LabelDocument, carry: V5Carry, data: ResourceTexts = noTexts): SdkDocument {
  return sdkDocument(document, carry, false, data);
}

/**
 * Only convert fitted QR codes after record substitution. Files keep the editable QR data. The thermal input holds the
 * editor state too, so it takes the carry and the bytes as `toSdkDocument` does.
 */
export function toThermalDocument(document: LabelDocument, carry: V5Carry, data: ResourceTexts = noTexts): SdkDocument {
  return sdkDocument(document, carry, true, data);
}

/**
 * The bytes a resource carries itself (`ownTexts`), as a document the engine generated does; a resource without them
 * throws `ResourceDataMissingError`, so that no writer writes a document without its bytes.
 */
const noTexts: ResourceTexts = (resource) => {
  const own = (resource as Resource & { dataBase64?: unknown }).dataBase64;
  if (typeof own !== 'string') throw new ResourceDataMissingError();
  return own;
};

/**
 * The base64 each resource carries itself, as `dataBase64`, written as it is, empty where a resource carries none: a
 * document that crossed to the engine worker (story E2-35), whose page sends each resource with an empty `dataBase64`,
 * which the Studio module reads from its store, or the text the store refused, which the worker writes back into it
 * (`engine/resource-store.ts`); or a document of the old form the browser stored before story E3-07.
 */
export const ownTexts: ResourceTexts = (resource) => {
  const data = (resource as Resource & { dataBase64?: unknown }).dataBase64;
  return typeof data === 'string' ? data : '';
};

/**
 * A resource whose bytes the index lacks, so that no file, export or print request can be written with it: the browser
 * could not read it when the design was opened (story E3-20).
 */
export class ResourceDataMissingError extends Error {
  constructor() {
    super('Some images or fonts of this design could not be read from this browser. Replace or delete them first.');
    this.name = 'ResourceDataMissingError';
  }
}

/**
 * The bytes of each resource of `document`, as the writers of files, exports and print requests take them: those a
 * resource carries itself, as a stamp the engine cut from a La Poste sheet does (`ResourceFile`), else those of the
 * index (`resourceTexts`): the text a file held, or the canonical base64 of the bytes. A resource the index lacks,
 * whose blob the browser could not read back when the design was opened, is left out where nothing in the document
 * uses it any more, as once its image is deleted or replaced; rejects with `ResourceDataMissingError` while something
 * does.
 */
export async function documentTexts(document: LabelDocument, data = pageResourceData): Promise<ResourceTexts> {
  const texts = await resourceTexts(
    document.resources.filter((resource) => !ownTexts(resource)),
    data,
  );
  const used = usedFaces(document).resources;
  const text: ResourceTexts = (resource) => {
    const found = ownTexts(resource) || texts.get(resource.sha256);
    if (found === undefined && used.has(resource.sha256)) throw new ResourceDataMissingError();
    return found;
  };
  document.resources.forEach(text);
  return text;
}

/**
 * `document` as an output or a preview takes it (story E3-20): every export, print and thermal preview starts from it,
 * so that each refuses alike a design whose bytes the browser could not read back. Rejects with
 * `ResourceDataMissingError` while the document uses a resource that carries no bytes itself and that the index
 * (`data`) lacks; leaves out such a resource where nothing uses it any more, as once its image is deleted, with the
 * font faces made from it, as the writers leave them out (`documentTexts`). Reads no bytes: it asks the index only
 * whether it holds each hash.
 */
export function outputDocument<T extends LabelDocument>(document: T, data = pageResourceData): T {
  const missing = new Set(
    document.resources
      .filter((resource) => !ownTexts(resource) && !data.has(resource.sha256))
      .map((resource) => resource.sha256),
  );
  if (!missing.size) return document;
  const used = usedFaces(document).resources;
  for (const sha256 of missing) if (used.has(sha256)) throw new ResourceDataMissingError();
  return {
    ...document,
    resources: document.resources.filter((resource) => !missing.has(resource.sha256)),
    fonts: document.fonts.filter((font) => !('resource' in font.source) || !missing.has(font.source.resource)),
  };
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

/** The printable form of a v4 text element's runs: SDK fields, faces as font resources matched against `document`'s. */
function sdkRuns(document: V4Faces, element: V4Text) {
  const runs = normalizeV4Runs(element);
  if (!runs) return undefined;
  const own = v4TextFontId(document, element);
  return runs.map((run) => {
    // A run names its face only when it prints in another one; null is the built-in face (`BITMAP_FONT`).
    const face = v4RunFontId(document, element, run);
    return {
      text: run.text,
      ...(face !== own ? { fontResource: face ?? null } : {}),
      ...optional('fontSize', run.fontSize !== undefined ? mm(run.fontSize) : undefined),
      ...optional('color', sdkColour(run.color)),
      ...optional('fontStyle', run.fontStyle),
      ...optional('underline', run.underline),
      ...optional('letterSpacing', run.letterSpacing !== undefined ? mm(run.letterSpacing) : undefined),
    };
  });
}
type Face = V4Faces['fonts'][number];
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

/**
 * The story of a text frame; a frame whose story the document lacks, which no command makes, shows an empty one in the
 * built-in face.
 */
function storyFor(document: LabelDocument, frame: TextElement): Story {
  return storyOf(document, frame) ?? { id: frame.story, defaults: { font: '', size: 4000 }, text: '' };
}
/** Each text frame of `document` in the v4 form the v5 writer writes (story E3-12, `toV4Text`), by id. */
function v4Texts(document: LabelDocument, carry: V5Carry): Map<Id, V4Text> {
  return new Map(
    activePage(document)
      .elements.filter((element) => element.type === 'text')
      .map((frame) => [frame.id, toV4Text(frame, storyFor(document, frame), document.fonts, carry.elements[frame.id])]),
  );
}

function sdkDocument(model: LabelDocument, held: V5Carry, thermal: boolean, data: ResourceTexts): SdkDocument {
  // An edit can leave a frame's path or a constraint naming an element or a zone that is gone, which v5 writes as it
  // is: the writer checks the document's form and its ids, not its references.
  assertStudioDocument(model, { references: false });
  // The file's ids and its groups without children, which the model leaves out (story E3-15, `fileForm`).
  const { document: input, carry } = fileForm(model, held);
  // Each line in the box its file gave it while it is as it was read, otherwise in a box of no height (story E3-52).
  const document = writtenLines(input);
  const page = activePage(document);
  // The resources by id, with the ids, names and origins of the file the carry keeps (story E3-13).
  const written = writeResources(document, carry, data);
  const units = new Map(page.elements.map((element) => [element.id, v4Units(element, carry.elements[element.id])]));
  // Text in the v4 form, with the fields the file held while unedited (story E3-12), matched against the fonts with a
  // file that the editor state lists, as before E3-12.
  const texts = v4Texts(document, carry);
  const faces: V4Faces = {
    fonts: document.fonts.filter((font) => !isBuiltinFont(font) && !written.plainFaces.has(font.id)),
  };
  // Shapes and paths in the v4 form, with the paint the file held while unedited (story E3-11).
  const painted = new Map(
    page.elements.filter(isPainted).map((element) => [element.id, toV4Painted(element, carry.elements[element.id])]),
  );
  // The drawing of a drawn line is cut to its element's box: a line whose box has no height is drawn in a box as tall
  // as its stroke, about the same centre, while the editor state keeps the line's own, and declares a size at which the
  // SDK draws a thin outline whole (story E3-52, `lineDrawing`). A line in its file's box keeps the file's drawing.
  const inFileBoxes = linesInFileBoxes(input);
  const drawings = new Map<string, { box: Transform; scale: number }>();
  for (const element of page.elements)
    if (element.type === 'line' && printsAsSvg(painted.get(element.id)!) && !inFileBoxes.has(element.id)) {
      const drawing = lineDrawing(element.transform, element.stroke?.width ?? 0);
      if (drawing) drawings.set(element.id, drawing);
    }
  const generatedResources = [...painted.values()].filter(printsAsSvg).map((element) => {
    const { transform, opacity } = units.get(element.id)!;
    const drawing = drawings.get(element.id);
    const box = drawing
      ? { width: fromMicrometres(drawing.box.width), height: fromMicrometres(drawing.box.height) }
      : transform;
    return thermalSvgResource(element, {
      width: box.width,
      height: box.height,
      opacity: opacity ?? 1,
      ...(drawing ? { scale: drawing.scale } : {}),
    });
  });
  const allResources: V5Resource[] = [...written.resources, ...generatedResources];
  const generatedByElement = new Map(
    generatedResources.map((resource) => [resource.id.replace(/^thermal-svg-/, ''), resource]),
  );
  const metadata = encodeEditorMetadata(document, allResources, written, carry, texts);
  const images = page.elements.filter((element) => element.type === 'image');
  // The page and the profile as v5 media (story E3-14); the label prints with the preferred image dither merged over
  // the profile's raster, or another program's dither as the file held it.
  const v5 = toV5Media(document, carry);
  const thermalDither = mergeDither(v5.dither, preferredImageDither(images));
  // The model's extensions with those the carry keeps in place (story E3-15).
  const extensions = fileExtensions(document, carry);
  const imageRendering = mergeImageRendering(extensions['makersbrain.render:images'], images);
  const template = toV4Template(document.data, carry.document.template);
  const elements = page.elements.map((element) => {
    const base = common(element, document, units.get(element.id)!.opacity, carry.elements[element.id]);
    const line = drawings.get(element.id)?.box;
    if (line)
      base.transform = {
        x: line.x,
        y: line.y,
        width: line.width,
        height: line.height,
        rotationMillidegrees: line.rotation,
      };
    const drawing = generatedByElement.get(element.id);
    if (drawing) {
      // The drawing carries the element's opacity itself, which also keeps it on v4 agents.
      const { opacityPermille: _opacity, ...rest } = base as typeof base & { opacityPermille?: number };
      return { ...rest, type: 'svg', resource: drawing.id };
    }
    switch (element.type) {
      case 'text': {
        const text = texts.get(element.id)!;
        return {
          ...base,
          type: 'text',
          text: text.text,
          // null is the SDK's built-in 8x8 face (`BITMAP_FONT`).
          fontResource: v4TextFontId(faces, text) ?? null,
          fontSize: mm(text.fontSize),
          horizontalAlign: text.horizontalAlign,
          verticalAlign: text.verticalAlign,
          overflow: text.overflow,
          // Text paths only exist in SVG export; the editor state keeps them.
          ...optional('color', sdkColour(text.color)),
          ...optional('fontStyle', text.fontStyle === 'italic' ? 'italic' : undefined),
          ...optional('underline', text.underline ? true : undefined),
          ...optional('letterSpacing', text.letterSpacing ? mm(text.letterSpacing) : undefined),
          lineHeightPermille: lineHeightPermille(text.lineHeight),
          ...optional('runs', sdkRuns(faces, text)),
        };
      }
      case 'image':
        return {
          ...base,
          type: 'image',
          resource: written.idOf(element),
          // In permille, as v5 holds it, or the file's numbers while the crop is the one read (story E3-15).
          crop: element.crop ? exactValue(carry.elements[element.id]?.crop, element.crop, { ...element.crop }) : null,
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
          const dots = Math.round((Math.min(width, height) * documentDpi(document)) / 25400);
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
    name: exactValue(carry.document.title, document.title, document.title),
    media: v5.media,
    coordinateSystem: { unit: 'micrometre', origin: 'top-left', rounding: 'half-away-from-zero' },
    elements,
    resources: allResources.map((resource) => ({
      id: resource.id,
      mediaType: resource.mediaType,
      sha256: resource.sha256,
      // `null` only in the value the browser stores, whose bytes the blob store keeps (`StoredDocumentCodec`).
      dataBase64: resource.dataBase64 as string,
    })),
    fields: (template ? v4FieldNames(template) : []).map((key) => ({
      key,
      label: template?.fieldLabels?.[key] ?? key,
    })),
    extensions: {
      ...withDitherInPlace(extensions, thermalDither, carry.document.beforeDither),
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
function textWithRuns(element: V4Text, saved: TextRun[] | undefined, raw: unknown, fonts: readonly Face[]): V4Text {
  const same = saved && JSON.stringify(sdkRuns({ fonts }, { ...element, runs: saved })) === JSON.stringify(raw);
  const runs = same ? saved : editorRuns(raw, fonts);
  const normal = runs ? normalizeV4Runs({ ...element, runs }) : undefined;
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
 * (`inPermille`). Since E3-20 the model holds no bytes: `data`, when given, receives the base64 of each resource by
 * SHA-256, for the caller that opens the document to keep in the index of `core/resource-data.ts` (`parseDocument` and
 * the browser's database do); without it, as for a list of designs, the bytes are read no further.
 */
export function fromSdkDocument(value: unknown, carry?: V5Carry, data?: Map<string, string>): LabelDocument {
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
  const complete = completeEditorMetadata(metadata);
  const hashes = resourceHashes(sdk.resources);
  const globalDither = ditherSetting(sdk.extensions?.['makersbrain.render:dither']);
  /** The file's editor state holds the elements' own dithers and inversions, which the render extensions repeat. */
  const editorWritten = !!(metadata.id && metadata.elements);
  const imageRendering = renderImages(sdk.extensions?.['makersbrain.render:images']);
  /** Drawings generated for printing; the editor rebuilds them from the saved element. */
  const redrawn = new Set<string>();
  /** The lines the SDK printed itself, read as the diagonal of their box once they are read whole (story E3-52). */
  const nativeLines = new Set<string>();
  /** The file's box of each drawn line, which the model may hold with no height (`drawnLineBox`, story E3-52). */
  const drawnBoxes = new Map<string, Transform>();
  /** The file's box of each line whose box the writer would not write for the line the model reads (story E3-52). */
  const lineBoxes: Record<string, LineBox> = {};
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
      // A drawn line the editor state holds with no height is drawn in a box as tall as its stroke (story E3-52).
      if (element.type === 'line') {
        drawnBoxes.set(base.id, base.transform);
        element.transform = drawnLineBox(base.transform, toMicrometres(saved.fallback.transform.height));
      }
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
      } as V4Text;
      return textWithRuns(text, saved.runs, raw.runs, complete.fonts) as unknown as LabelElement;
    }
    if (type === 'image') {
      // Its dither and inversion are its raster hint (story E3-14).
      const hint = rasterHintOf(saved.dither, saved.invert);
      return {
        ...base,
        type: 'image',
        resource: readResourceReference(base.id, String(raw.resource), hashes, carry),
        fit: saved.fit,
        ...(raw.crop ? { crop: fromBounds(raw.crop as SdkBounds) } : {}),
        ...(hint ? { rasterHint: hint } : {}),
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
    if (type === 'line') nativeLines.add(base.id);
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
    v4Faces(elements as unknown as (LabelElement | V4Text)[]),
    carry,
    data,
  );
  // Read as fractions, as the editor state holds them, opacities are held in permille (story E3-10); text becomes a
  // frame and its story (story E3-12).
  const texts = readTexts(
    elements.map((element) => inPermille(element, carry)),
    read.fonts,
    { fonts: complete.fonts },
    carry,
  );
  const linesRead = texts.elements.map((element) =>
    readLine(element, !nativeLines.has(element.id), lineBoxes, drawnBoxes.get(element.id)),
  );
  const zones = (sdk.media.zones ?? []).map((zone) => ({
    id: zone.id,
    name: zone.id,
    bounds: {
      x: micrometres(zone.bounds.x),
      y: micrometres(zone.bounds.y),
      width: micrometres(zone.bounds.width),
      height: micrometres(zone.bounds.height),
    },
    ...(zone.cloneOf ? { cloneOf: zone.cloneOf } : {}),
  }));
  // A file the editor wrote holds every image's dither and inversion in its editor state; another program's file keeps
  // its render extensions, and its dither becomes the profile's raster (story E3-14).
  const interpreted = new Set([
    'makersbrain.editor:state',
    'makersbrain.render:dither',
    ...(editorWritten ? ['makersbrain.render:images'] : []),
  ]);
  const extensions = structuredClone(
    Object.fromEntries(Object.entries(sdk.extensions ?? {}).filter(([key]) => !interpreted.has(key))),
  );
  if (carry && !editorWritten && sdk.extensions && Object.hasOwn(sdk.extensions, 'makersbrain.render:dither')) {
    const keys = Object.keys(sdk.extensions);
    carry.document.beforeDither = keys.slice(0, keys.indexOf('makersbrain.render:dither'));
  }
  const media = readV5Media(
    {
      media: {
        width: micrometres(sdk.media.width),
        height: micrometres(sdk.media.height),
        dpi: sdk.media.dpi,
        orientation: sdk.media.orientation,
        printableBounds: {
          x: micrometres(sdk.media.printableBounds.x),
          y: micrometres(sdk.media.printableBounds.y),
          width: micrometres(sdk.media.printableBounds.width),
          height: micrometres(sdk.media.printableBounds.height),
        },
        shape: sdk.media.shape,
        continuous: sdk.media.continuous === true,
      },
      zones,
      background: fromSdkColour(sdk.media.background),
      layout: complete.mediaLayout,
      continuousSettings: complete.continuousSettings,
      ...(!editorWritten && sdk.extensions && Object.hasOwn(sdk.extensions, 'makersbrain.render:dither')
        ? { dither: { raw: sdk.extensions['makersbrain.render:dither'] } }
        : {}),
    },
    carry,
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
  // The model as v6 holds it, the carry keeping what v6 cannot hold (story E3-15, `core/v5-model.ts`).
  const document = toV6Model(
    {
      id: complete.id,
      title: sdk.name ?? 'Untitled label',
      pages: [{ ...media.page, elements: linesRead }],
      outputs: [media.profile],
      stories: texts.stories,
      resources: read.resources,
      fonts: texts.fonts,
      ...(template ? { template } : {}),
      ...(Object.keys(extensions).length ? { extensions } : {}),
      ...(Object.keys(lineBoxes).length ? { lineBoxes } : {}),
      createdAt: complete.createdAt,
      modifiedAt: complete.modifiedAt,
    },
    carry ?? emptyCarry(),
  );
  // A v5 file can name a resource, a font or an element it does not hold, which the editor opened before E3-15 and
  // shows as missing: the reader checks the form and the ids, as it did, not the references.
  assertStudioDocument(document, { references: false });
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
    if (image.rasterHint?.invert) entry.invert = true;
    else delete entry.invert;
    if (Object.keys(entry).length) result[image.id] = entry;
    else delete result[image.id];
  }
  return result;
}
/**
 * `extensions` with `makersbrain.render:dither`: after the last of the keys `before` it still has, where another
 * program's file held it (`beforeDither`), else after all of them, as the editor has written it.
 */
function withDitherInPlace(
  extensions: Record<string, unknown>,
  dither: unknown,
  before: readonly string[] | undefined,
): Record<string, unknown> {
  const entries = Object.entries(extensions).filter(([key]) => key !== 'makersbrain.render:dither');
  let at = entries.length;
  if (before) {
    const earlier = new Set(before);
    at = 0;
    entries.forEach(([key], index) => {
      if (earlier.has(key)) at = index + 1;
    });
  }
  return Object.fromEntries([...entries.slice(0, at), ['makersbrain.render:dither', dither], ...entries.slice(at)]);
}
function mergeDither(preserved: unknown, selected: DitherSettings | undefined): unknown {
  if (isRecord(preserved)) return { ...structuredClone(preserved), ...(selected ?? {}) };
  return selected ?? preserved ?? { algorithm: 'auto', threshold: 128 };
}
/** The SDK element's constraints as the v4 list the editor state holds (story E3-15: the model's are v6's). */
function canonicalConstraints(value: unknown): Constraint[] | undefined {
  if (!isRecord(value)) return undefined;
  const constraints: Constraint[] = [];
  if (value.preserveAspect === true) constraints.push({ kind: 'aspect' });
  if (typeof value.zone === 'string' && value.zone) constraints.push({ kind: 'zone', value: value.zone });
  return constraints;
}
