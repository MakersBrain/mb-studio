// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The in-memory model of version 4 as a build before story E3-07 stored it in IndexedDB, read into today's model and a
 * carry, so that `storedDocuments` (files.ts) converts such an entry to the v5 file it was. The stored form is frozen,
 * and E3-08 to E3-15 change the model: each story that renames or moves a field the writer reads adds a step here,
 * over the frozen types below, never over `model.ts`. The steps run in a fixed order on one carry, each from what the
 * one before gave, and each adds to an element's carry entry without replacing what an earlier step put there.
 *
 * Two guards check the result, since the cast to `LabelDocument` is not checked: `checkStoredEntries`
 * (tools/convert-v5-corpus/check.ts) converts each corpus entry and compares it with its v5 file, and
 * `tests/paint-order.test.ts` converts an entry whose `zIndex` values have gaps, a repeat and an order unlike the
 * array's, which no corpus entry has: every one has them in array order and contiguous from 0.
 */
import { emptyCarry, type V5Carry, type V5ElementCarry } from '../core/v5-carry.js';
import { readResourceReference, readResources, resourceHashes, type V5Resource } from '../core/v5-resources.js';
import { fromV4Painted, v4PrintsAsSvg, type V4Painted } from '../core/v5-paint.js';
import { readLine, withLineBoxes } from '../core/v5-line.js';
import { readTexts, v4Faces, type V4Text } from '../core/v5-text.js';
import { rasterHintOf, readV5Media, type V5MediaLayout } from '../core/v5-media.js';
import { toV6Model } from '../core/v5-model.js';
import type {
  ContinuousMediaSettingsV1,
  DitherSettings,
  LabelDocument,
  LabelElement,
  LineBox,
  ResourceOrigin,
} from '../model/model.js';
import { toMicrometres } from '../model/units.js';

/** An element as it was stored: the fields some story moved. The others are today's, until a story moves them. */
interface StoredElement {
  id: string;
  type: string;
  /** Millimetres and degrees, before story E3-10 gave the model micrometres and millidegrees. */
  transform?: { x: number; y: number; width: number; height: number; rotation: number };
  /** A fraction from 0 to 1, before story E3-10 gave the model permille. */
  opacity?: number;
  /** The paint order, lowest first; the writer of the time wrote it as `zOrder`. */
  zIndex: number;
  /** The group that lists the element, which repeated the group's `childIds`. */
  groupId?: string;
  /** A group's children. */
  childIds?: string[];
}
/** A barcode as it was stored: the v4 names, before story E3-08 gave the model the v6 ones. */
interface StoredBarcode extends StoredElement {
  type: 'barcode';
  value: string;
  symbology: 'code128' | 'ean13' | 'upca' | 'code39';
  showText: boolean;
}
/** A QR code as it was stored, before story E3-08. */
interface StoredQr extends StoredElement {
  type: 'qr';
  value: string;
}

/**
 * A shape or path as it was stored, before story E3-11 gave the model v6 paints: the paint in CSS colours, millimetres
 * and fractions, and a path's generator in the editor's units.
 */
interface StoredShape extends StoredElement {
  type: 'line' | 'rectangle' | 'ellipse' | 'triangle' | 'polygon' | 'star' | 'path';
  strokeWidth: number;
  filled: boolean;
  fillColor?: string;
  strokeColor?: string;
  strokeDash?: 'solid' | 'dashed' | 'dotted';
  strokeCap?: 'butt' | 'round' | 'square';
  strokeJoin?: 'miter' | 'round' | 'bevel';
  fillGradient?: {
    type: 'linear' | 'radial';
    angle: number;
    stops: { offset: number; color: string; opacity?: number }[];
  };
  fillPattern?: { type: 'dots' | 'diagonal' | 'grid'; foreground: string; background: string; scale: number };
  cornerRadius?: number;
  /** A polygon's sides or a star's points. */
  sides?: number;
  innerRadius?: number;
  rounded?: number;
  randomAmount?: number;
  randomSeed?: number;
  generator?: { kind: 'spiral' | 'box3d' | 'dipPen' } & Record<string, unknown>;
}
const shapeTypes = new Set(['line', 'rectangle', 'ellipse', 'triangle', 'polygon', 'star', 'path']);
const isShape = (element: StoredElement): element is StoredShape => shapeTypes.has(element.type);

/** A resource as it was stored, before story E3-13 keyed resources by hash: by id, with the v4 field names. */
interface StoredResource {
  id: string;
  name: string;
  mimeType: string;
  sha256: string;
  data: string;
  origin?: ResourceOrigin;
}
/** A font as it was stored, before story E3-13: a resource with its face, as the v5 editor state still lists it. */
interface StoredFont extends StoredResource {
  family: string;
  weight: number;
  style: 'normal' | 'italic';
}
/** An image or SVG as it was stored, before story E3-13: it named its resource by id. */
interface StoredArtwork extends StoredElement {
  type: 'image' | 'svg';
  resourceId?: unknown;
}
/** An image as it was stored, before story E3-14 gave it v6's `rasterHint`: its own dither and inversion. */
interface StoredImage extends StoredElement {
  type: 'image';
  dither?: DitherSettings;
  invert?: boolean;
}
/** A box in millimetres, as the stored media held its boxes. */
interface StoredBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}
/** The media as it was stored, before story E3-14 split it into a page and an output profile: millimetres. */
interface StoredMedia {
  width: number;
  height: number;
  dpi: number;
  orientation: 'portrait' | 'landscape';
  printableBounds: StoredBounds;
  shape: 'rectangle' | 'round' | 'continuous';
  bleedMm?: number;
  safeArea?: StoredBounds;
  showCutLine?: boolean;
  registrationMarks?: boolean;
  zones?: (StoredBounds & { id: string; name: string; cloneOf?: string })[];
  continuousSettings?: ContinuousMediaSettingsV1;
  background?: string;
  paperColor?: string;
}

const isElement = (value: unknown): value is StoredElement => !!value && typeof value === 'object';
/** The carry entry of `id`, made when no step made it yet: a step adds to it, never replaces it. */
function entryOf(carry: V5Carry, id: string): V5ElementCarry {
  return (carry.elements[id] ??= {});
}

/**
 * Step 1, story E3-09: the order of each element's fields as stored, before any step renames one. The writer of the
 * time kept the element whole as the thermal fallback of a shape it printed as a drawing, so the file it saved held
 * the fallback's keys in that order (`fallbackKeys`, `core/v5-carry.ts`), with `zIndex` and `groupId` among them.
 */
function keyOrder(elements: readonly unknown[], carry: V5Carry): void {
  for (const element of elements)
    if (isElement(element)) entryOf(carry, element.id).fallbackKeys = Object.keys(element);
}

/**
 * Step 2, story E3-09: the paint order and the groups. The writer of the time wrote each `zIndex` as the element's
 * `zOrder` and kept the array order, and the v5 reader paints by a stable sort on `zOrder`; so the elements take the
 * stable sort on `zIndex`, ties in array order, the order `v5PaintOrder` (`engine/sdk-document.ts`) gives that file.
 * A group's `childIds` become its `children`, in their order; `zIndex` and `groupId` go.
 */
function paintOrder(elements: readonly unknown[]): unknown[] {
  const rank = (element: unknown) => (isElement(element) && Number.isFinite(element.zIndex) ? element.zIndex : 0);
  return elements
    .map((element, index) => ({ element, index }))
    .sort((a, b) => rank(a.element) - rank(b.element) || a.index - b.index)
    .map(({ element }) => {
      if (!isElement(element)) return element;
      const { zIndex: _zIndex, groupId: _groupId, childIds, ...rest } = element;
      return element.type === 'group' ? { ...rest, children: [...(childIds ?? [])] } : rest;
    });
}

/** Step 3, story E3-08: the v6 names of the code elements, mapped as the writer read the v4 ones. */
function codeNames(element: unknown): unknown {
  if (!isElement(element)) return element;
  if (element.type === 'barcode') {
    const { value, symbology, showText, ...rest } = element as StoredBarcode;
    return { ...rest, data: value, symbology: symbology === 'upca' ? 'upc-a' : symbology, humanReadable: showText };
  }
  if (element.type === 'qr') {
    const { value, ...rest } = element as StoredQr;
    return { ...rest, type: 'qr-code', data: value };
  }
  return element;
}

/**
 * Step 4, story E3-13: the resources by hash and the fonts by source. The model of the time named its resources and
 * fonts by id, and each image and SVG its resource by `resourceId`. They are read as `fromSdkDocument` reads the v5
 * file the writer of the time made of them (`readResources`, `core/v5-resources.ts`), and the ids go into the carry:
 * every resource's (`resources`) and each image's and SVG's (`resource`). Since story E3-12 a text face that names a
 * resource no font is gets a font of its own, as there.
 */
function resourcesByHash(
  stored: { resources?: unknown; fonts?: unknown },
  elements: readonly unknown[],
  carry: V5Carry,
  data: Map<string, string>,
): { elements: LabelElement[]; resources: LabelDocument['resources']; fonts: LabelDocument['fonts'] } {
  const resources = (Array.isArray(stored.resources) ? stored.resources : []) as StoredResource[];
  const fonts = (Array.isArray(stored.fonts) ? stored.fonts : []) as StoredFont[];
  const plain: V5Resource[] = resources.map((resource) => ({
    id: resource.id,
    name: resource.name,
    mediaType: resource.mimeType,
    sha256: resource.sha256,
    dataBase64: resource.data,
    ...(resource.origin ? { origin: resource.origin } : {}),
  }));
  const hashes = resourceHashes(plain);
  const named = elements.map((element) => {
    if (!isElement(element) || (element.type !== 'image' && element.type !== 'svg')) return element;
    const { resourceId, ...rest } = element as StoredArtwork;
    if (typeof resourceId !== 'string') return element;
    return { ...rest, resource: readResourceReference(element.id, resourceId, hashes, carry) };
  });
  const read = readResources(plain, fonts, v4Faces(named as (LabelElement | V4Text)[]), carry, data);
  return { ...read, elements: named as LabelElement[] };
}

/**
 * Step 5, story E3-10: the transform in micrometres and millidegrees and the opacity in permille, rounded as the writer
 * of the time wrote them to v5 (`mm()` for lengths, `Math.round` for millidegrees and permille). The writer also kept
 * the stored values themselves, unrounded, in the editor state: the opacity, and the transform and the opacity of a
 * thermal fallback. Where the rounding changes a value the carry keeps it, so the writer writes it as it was stored.
 * Each value keeps its key's place in the element, and the transform its keys' order.
 */
function units(element: unknown, carry: V5Carry): unknown {
  if (!isElement(element)) return element;
  const micrometres = (value: number) => Math.sign(value) * Math.floor(Math.abs(value) * 1000 + 0.5) + 0;
  const thousandths = (value: number) => Math.round(value * 1000) + 0;
  const result: Record<string, unknown> = { ...element };
  const { transform, opacity } = element;
  if (transform && typeof transform === 'object') {
    const model = Object.fromEntries(
      Object.entries(transform).map(([key, value]) => [
        key,
        typeof value !== 'number' ? value : key === 'rotation' ? thousandths(value) : micrometres(value),
      ]),
    );
    result.transform = model;
    const stored: Record<string, unknown> = transform;
    if (Object.entries(model).some(([key, value]) => typeof value === 'number' && value / 1000 !== stored[key]))
      entryOf(carry, element.id).transform = { value: model as never, exact: structuredClone(transform) };
  }
  if (typeof opacity === 'number') {
    const permille = thousandths(Math.max(0, Math.min(1, opacity)));
    result.opacity = permille;
    if (permille / 1000 !== opacity) {
      const entry = entryOf(carry, element.id);
      entry.exact = { ...entry.exact, opacity: { value: permille, exact: opacity } };
    }
  }
  return result;
}

/**
 * Step 6, story E3-11: the paints of shapes and paths in their v6 forms, read as the v5 file the writer of the time
 * saved for the entry would be (`fromV4Painted`, `core/v5-paint.ts`): as printed, the colours of a shape that writer
 * drew read as resvg read them and those of a shape the SDK printed as v5 read them, and the lengths, fractions and
 * generator values in the v6 units. Where the model's paint would not write the stored value back, the carry keeps it
 * (`paint`), so the writer writes the paint as it was stored. Each paint field takes the place of the first stored field
 * it stands for.
 */
function paints(element: unknown, carry: V5Carry): unknown {
  if (!isElement(element) || !isShape(element)) return element;
  const shape = element as unknown as V4Painted;
  const read = fromV4Painted(shape, v4PrintsAsSvg(shape));
  if (read.forms) Object.assign((entryOf(carry, element.id).paint ??= {}), read.forms);
  return read.element;
}

/**
 * Step 7, story E3-12: each text element as a text frame and its story, read as `fromSdkDocument` reads the text of the
 * v5 file the writer of the time saved for the entry (`fromV4Text`, `core/v5-text.ts`): the face by font, the sizes in
 * micrometres, the colours as printed, the line height in permille and the path offset in permille, with a font of the
 * built-in face for each family and weight without one. Where the model would not write the stored value back, the
 * carry keeps it (`text`). The stored text element is the frozen `V4Text`, the form the v5 writer still writes.
 */
function texts(
  elements: readonly unknown[],
  fonts: LabelDocument['fonts'],
  stored: { fonts?: unknown },
  carry: V5Carry,
): { elements: LabelElement[]; stories: LabelDocument['stories']; fonts: LabelDocument['fonts'] } {
  const faces = (Array.isArray(stored.fonts) ? stored.fonts : []) as StoredFont[];
  return readTexts(elements as (LabelElement | V4Text)[], fonts, { fonts: faces }, carry);
}

/**
 * Step 8, story E3-14: the media and the elements as the first page and a thermal profile, read as `fromSdkDocument`
 * reads the media of the v5 file the writer of the time saved for the entry (`readV5Media`, `core/v5-media.ts`): its
 * size, printable bounds and zones in micrometres, rounded as that writer wrote them (`mm()`), and the editor state's
 * values as it wrote them (the bleed when finite, at least 0; the safe area; Show cut line and the registration marks
 * when set; the paper colour when not empty; the roll settings), with the orientation, Show cut line and the exact
 * values in the carry. A `makersbrain.render:dither` the entry kept, from a file without the editor state, becomes the
 * profile's raster, as there. Each image's dither and inversion become its `rasterHint`.
 */
function pageAndProfile(
  stored: { media?: unknown; extensions?: unknown },
  elements: LabelElement[],
  carry: V5Carry,
): Pick<LabelDocument, 'pages' | 'outputs' | 'extensions'> {
  const media = stored.media as StoredMedia;
  const um = (bounds: StoredBounds) => ({
    x: toMicrometres(bounds.x),
    y: toMicrometres(bounds.y),
    width: toMicrometres(bounds.width),
    height: toMicrometres(bounds.height),
  });
  const layout: V5MediaLayout = {
    ...(Number.isFinite(media.bleedMm) ? { bleedMm: Math.max(0, media.bleedMm!) } : {}),
    ...(media.safeArea ? { safeArea: structuredClone(media.safeArea) } : {}),
    ...(media.showCutLine !== undefined ? { showCutLine: media.showCutLine } : {}),
    ...(media.registrationMarks !== undefined ? { registrationMarks: media.registrationMarks } : {}),
    ...(media.paperColor ? { paperColor: media.paperColor } : {}),
  };
  const extensions = stored.extensions as Record<string, unknown> | undefined;
  const { 'makersbrain.render:dither': dither, ...others } = extensions ?? {};
  if (extensions && Object.hasOwn(extensions, 'makersbrain.render:dither')) {
    const keys = Object.keys(extensions);
    carry.document.beforeDither = keys.slice(0, keys.indexOf('makersbrain.render:dither'));
  }
  const read = readV5Media(
    {
      media: {
        width: toMicrometres(media.width),
        height: toMicrometres(media.height),
        dpi: media.dpi,
        orientation: media.orientation,
        printableBounds: um(media.printableBounds),
        shape: media.shape === 'round' ? 'round' : 'rectangle',
        continuous: media.shape === 'continuous',
      },
      zones: (media.zones ?? []).map((zone) => ({
        id: zone.id,
        name: zone.name,
        bounds: um(zone),
        ...(zone.cloneOf ? { cloneOf: zone.cloneOf } : {}),
      })),
      background: media.background,
      layout,
      continuousSettings: media.continuousSettings,
      ...(extensions && Object.hasOwn(extensions, 'makersbrain.render:dither') ? { dither: { raw: dither } } : {}),
    },
    carry,
  );
  const hinted = elements.map((element) => {
    if (element.type !== 'image') return element;
    const { dither: imageDither, invert, ...rest } = element as unknown as StoredImage;
    const hint = rasterHintOf(imageDither, invert);
    return { ...rest, ...(hint ? { rasterHint: hint } : {}) } as unknown as LabelElement;
  });
  return {
    pages: [{ ...read.page, elements: hinted }],
    outputs: [read.profile],
    ...(extensions ? { extensions: Object.keys(others).length ? others : undefined } : {}),
  };
}

/**
 * Step 9, story E3-52: a line the writer of the time left to the SDK, which drew it along its box's diagonal, as the
 * line it printed, in a box of no height about the same centre (`readLine`, `core/v5-line.ts`). `boxes` gets the box
 * the writer of the time wrote for each line whose box had a height, drawn or not, and for each drawn line whose box
 * had none that today's writer would draw in a box as tall as its stroke, in micrometres and millidegrees as step 5
 * gave it, so the writer writes it and its drawing as they were stored while the line is unedited. `stored` is the
 * element as step 4 left it, to tell whether the writer drew it; step 7 keeps the elements in their order, and step 8
 * places them on the page after this step.
 */
function lines(stored: unknown, element: unknown, boxes: Record<string, LineBox>): unknown {
  if (!isElement(stored) || stored.type !== 'line') return element;
  return readLine(element as LabelElement, v4PrintsAsSvg(stored as unknown as V4Painted), boxes);
}

/**
 * Step 10, story E3-15: the document as v6 holds it, as `fromSdkDocument` ends (`toV6Model`, `core/v5-model.ts`): the
 * template as `data`, the constraints as v6's, an outlined path's `outlinedText`, an image's crop in permille, the
 * extensions v6 allows, the title and names cut to 256 characters, a text path that names no path left out, the groups
 * without children taken out and the ids v6 does not allow replaced, the carry keeping each as stored. The stored
 * template is the model's of the time, its derived columns apart, as the reader gives it.
 */
function v6Model(document: object, carry: V5Carry): LabelDocument {
  return toV6Model(document, carry);
}

/**
 * Today's model, and the carry to write it with, for an entry stored in the old form (`version: 4`), without changing
 * the entry. Only the input is typed, by the frozen types above: the rest of the entry is taken as stored, but for the
 * fields v6 has no place for, which the last step leaves out.
 */
export function readStoredEntry(value: object): {
  document: LabelDocument;
  carry: V5Carry;
  /** The base64 of each resource by SHA-256, which the model no longer holds (story E3-20). */
  data: Map<string, string>;
} {
  const stored = value as { elements?: unknown; resources?: unknown; fonts?: unknown; media?: unknown };
  const carry = emptyCarry();
  const data = new Map<string, string>();
  if (!Array.isArray(stored.elements) || !stored.media) return { document: stored as LabelDocument, carry, data };
  keyOrder(stored.elements, carry);
  const elements = paintOrder(stored.elements).map(codeNames);
  const read = resourcesByHash(stored, elements, carry, data);
  const boxes: Record<string, LineBox> = {};
  const text = texts(
    read.elements.map((element) => paints(units(element, carry), carry)),
    read.fonts,
    stored,
    carry,
  );
  const { media: _media, elements: _elements, ...rest } = stored as Record<string, unknown>;
  const document = { ...rest, ...read, ...text } as Record<string, unknown>;
  delete document.elements;
  const lined = text.elements.map((element, index) => lines(read.elements[index], element, boxes)) as LabelElement[];
  const placed = pageAndProfile(stored, lined, carry);
  return {
    document: v6Model(withLineBoxes({ ...document, ...placed } as unknown as LabelDocument, boxes), carry),
    carry,
    data,
  };
}
