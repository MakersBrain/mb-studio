// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Resources by hash and fonts by source (story E3-13) against the resources of a v5 file, which are by id. Deleted with
 * the carry in E3-25.
 *
 * A v5 file lists its resources by id, and the editor state (`makersbrain.editor:state`) lists the fonts, each a
 * resource with a face: `sdkDocument` (`engine/sdk-document.ts`) writes the other resources first, in the model's
 * order, then the fonts, then the drawings it generates. The model keeps one resource per SHA-256, with the name and
 * origin of the first id that holds those bytes (W6), and a `Font` for each font of the editor state, named by its v5
 * id, whose `source` is its resource. Text, runs and outlined paths name a font by id, as they named the font resource.
 *
 * The carry keeps each id of the file (`V5Carry.resources`) and the id each image and SVG named, so that saving writes
 * the resources the file held, in its order, under their ids, names and origins, as long as the document holds their
 * bytes, and each font of the editor state as the file wrote it while it is unchanged. A resource the document gains is
 * written after them, under an id made from its hash, as is an image or SVG that names bytes no id of the file held.
 *
 * A resource that text names as its face without a font of the editor state, which only other programs write, stays a
 * resource until E3-12 gives text a font for every face: text and runs name it by its SHA-256, which the writer turns
 * back into the id, so that text without a face of its own never takes it as the font of its family (`textFontId`).
 * An outlined path names the face it was drawn with by id, as before (`sourceFontResourceId`).
 */
import type { Font, Id, LabelDocument, LabelElement, Resource, ResourceOrigin, TextRun } from '../model/model.js';
import { base64ByteLength, fontHash } from './resources.js';
import { exactValue, type V5Carry, type V5ResourceEntry } from './v5-carry.js';

/**
 * A resource as a v5 file lists it, with the name and origin the editor state gives its id. `dataBase64` is `null` in
 * a document the browser stores, where the blob store keeps the bytes (story E3-19).
 */
export interface V5Resource {
  id: Id;
  name: string;
  mediaType: string;
  sha256: string;
  dataBase64: string | null;
  origin?: ResourceOrigin;
}
/**
 * The base64 the v5 writer writes for each resource (story E3-20), since the document holds no bytes: the text a file
 * holds, or `null` for a stored document whose bytes the blob store keeps. Undefined leaves the resource out: one that
 * nothing in the document uses, whose bytes the browser could not read back (`documentTexts`, engine/sdk-document.ts).
 */
export type ResourceTexts = (resource: Resource) => string | null | undefined;
/**
 * A font as the editor state of a v5 file lists it (`fonts`), and as the model held it before E3-13: its v5 resource id,
 * name, bytes and face. The keys are in the order the editor writes them. `data` is `null` in a document the browser
 * stores, as `dataBase64` is (story E3-19); the type declares a file's editor state, which the corpus check covers
 * (tools/convert-v5-corpus), so it leaves that out.
 */
export interface V5StateFont {
  id: string;
  name: string;
  mimeType: string;
  sha256: string;
  data: string;
  family: string;
  weight: number;
  style: 'normal' | 'italic';
  origin?: ResourceOrigin;
}

/** The SHA-256 of each id of `resources`; an id listed twice names the bytes of its first entry. */
export function resourceHashes(resources: readonly Pick<V5Resource, 'id' | 'sha256'>[]): Map<Id, string> {
  const hashes = new Map<Id, string>();
  for (const resource of resources) if (!hashes.has(resource.id)) hashes.set(resource.id, resource.sha256);
  return hashes;
}

/**
 * The first two ids of `resources` that declare one SHA-256 over different data, which the model, keeping one resource
 * per SHA-256, would read as one: the second id would be saved with the first one's bytes. Undefined when there are
 * none. A file the Studio module validates cannot have them, as it checks each resource's hash.
 */
export function conflictingHashes(
  resources: readonly Pick<V5Resource, 'id' | 'sha256' | 'dataBase64'>[],
): [Id, Id] | undefined {
  const first = new Map<string, Pick<V5Resource, 'id' | 'dataBase64'>>();
  for (const resource of resources) {
    const seen = first.get(resource.sha256);
    if (!seen) first.set(resource.sha256, resource);
    else if (seen.dataBase64 !== resource.dataBase64) return [seen.id, resource.id];
  }
  return undefined;
}

/**
 * The SHA-256 an image or SVG names, read from the v5 id `id` through `hashes`; `carry` receives the id. An id no
 * resource has stays as it is, so that a reference that resolved nothing still resolves nothing, and is written back.
 */
export function readResourceReference(
  elementId: Id,
  id: string,
  hashes: ReadonlyMap<Id, string>,
  carry: V5Carry | undefined,
): string {
  const sha256 = hashes.get(id);
  if (sha256 === undefined) return id;
  if (carry) (carry.elements[elementId] ??= {}).resource = { value: sha256, exact: id };
  return sha256;
}

/**
 * The model's resources and fonts for the resources of a v5 file and the fonts of its editor state, `plain` being
 * the resources that are neither such a font nor a drawing the editor generated, in the file's order, and the
 * document's elements, already read, with the faces their text names by a resource's id named by its SHA-256 instead.
 * `carry` receives every id. The model holds no bytes (story E3-20): `data` receives the base64 of each SHA-256, the
 * first the file holds, for the caller to keep in the index of `core/resource-data.ts`. A resource whose bytes a stored
 * document leaves to the blob store (`null`) has the byte length 0 here, which the database gives from the blob.
 */
export function readResources(
  plain: readonly V5Resource[],
  stateFonts: readonly V5StateFont[],
  elements: readonly LabelElement[],
  carry: V5Carry | undefined,
  data?: Map<string, string>,
): Pick<LabelDocument, 'resources' | 'fonts' | 'elements'> {
  const resources: Resource[] = [];
  const byHash = new Map<string, Resource>();
  const take = (item: V5Resource): Resource => {
    let resource = byHash.get(item.sha256);
    if (!resource) {
      const text = typeof item.dataBase64 === 'string' ? item.dataBase64 : undefined;
      resource = {
        sha256: item.sha256,
        name: item.name,
        mediaType: item.mediaType,
        byteLength: text === undefined ? 0 : base64ByteLength(text),
        ...(item.origin ? { origin: structuredClone(item.origin) } : {}),
      };
      if (text !== undefined && data && !data.has(item.sha256)) data.set(item.sha256, text);
      byHash.set(item.sha256, resource);
      resources.push(resource);
    }
    return resource;
  };
  const keep = (item: V5Resource, font?: V5StateFont) => {
    const resource = take(item);
    carry?.resources.push({
      id: item.id,
      sha256: item.sha256,
      name: { value: resource.name, exact: item.name },
      mediaType: { value: resource.mediaType, exact: item.mediaType },
      origin: { value: structuredClone(resource.origin), exact: structuredClone(item.origin) },
      ...(font
        ? {
            font: true as const,
            // The object without its bytes, which the resource holds: its keys in order, and others' keys.
            state: { value: fontState(font, resource), exact: structuredClone({ ...font, data: '' }) },
          }
        : {}),
    });
  };
  for (const item of plain) keep(item);
  const fonts: Font[] = [];
  for (const font of stateFonts) {
    const { id, name, mimeType, sha256, data, origin } = font;
    keep({ id, name, mediaType: mimeType, sha256, dataBase64: data, ...(origin ? { origin } : {}) }, font);
    fonts.push({ id, family: font.family, weight: font.weight, style: font.style, source: { resource: sha256 } });
  }
  // A face named by the id of a resource that no font of the editor state is: named by the resource's hash.
  const faces = new Map<Id, string>();
  const fontIds = new Set(fonts.map((font) => font.id));
  for (const item of plain) if (!faces.has(item.id) && !fontIds.has(item.id)) faces.set(item.id, item.sha256);
  const face = <T extends { fontResourceId?: string }>(item: T): T => {
    const sha256 = item.fontResourceId === undefined ? undefined : faces.get(item.fontResourceId);
    return sha256 === undefined ? item : { ...item, fontResourceId: sha256 };
  };
  const read = elements.map((element) => {
    if (element.type !== 'text') return element;
    const sha256 = element.fontResourceId === undefined ? undefined : faces.get(element.fontResourceId);
    if (sha256 !== undefined && carry)
      (carry.elements[element.id] ??= {}).face = { value: sha256, exact: element.fontResourceId! };
    const runs = element.runs?.map((run: TextRun) => face(run));
    return { ...face(element), ...(runs ? { runs } : {}) };
  });
  return { elements: read, resources, fonts };
}

/** What a font of the editor state is in the model: its face, and the name, media type and origin of its resource. */
function fontState(font: Pick<Font, 'family' | 'weight' | 'style'>, resource: Resource) {
  return {
    family: font.family,
    weight: font.weight,
    style: font.style,
    name: resource.name,
    mediaType: resource.mediaType,
    origin: resource.origin,
  };
}

/** The resources of a document as its v5 file holds them. */
export interface WrittenResources {
  /** The file's resources before the drawings the editor generates: the other resources, then the fonts. */
  resources: V5Resource[];
  /** The fonts of the editor state. */
  fonts: V5StateFont[];
  /** The id an image or SVG names. */
  idOf(element: { id: Id; resource: string }): string;
  /**
   * The id a text element `elementId`, or one of its runs, names as its face `face`: a font's id, or the id of the
   * resource whose SHA-256 text names (see the module's comment).
   */
  faceOf(elementId: Id, face: string): string;
  faceOf(elementId: Id, face: string | undefined): string | undefined;
}

/**
 * The resources of `document` by id, as a v5 file holds them, with the ids, names, media types and origins `carry`
 * keeps (see the module's comment), and the bytes `data` gives each.
 */
export function writeResources(
  document: LabelDocument,
  carry: V5Carry,
  data: ResourceTexts = () => null,
): WrittenResources {
  const byHash = new Map<string, Resource>();
  for (const resource of document.resources) if (!byHash.has(resource.sha256)) byHash.set(resource.sha256, resource);
  const fontHashes = new Set(document.fonts.map(fontHash));
  const fontIds = new Set(document.fonts.map((font) => font.id));
  const resources: V5Resource[] = [];
  const written = new Map<Id, string>();
  const firstId = new Map<string, Id>();
  const add = (id: Id, resource: Resource, entry?: V5ResourceEntry) => {
    const dataBase64 = data(resource);
    if (dataBase64 === undefined) return;
    const origin = entry ? exactValue(entry.origin, resource.origin, resource.origin) : resource.origin;
    resources.push({
      id,
      name: entry ? exactValue(entry.name, resource.name, resource.name) : resource.name,
      mediaType: entry ? exactValue(entry.mediaType, resource.mediaType, resource.mediaType) : resource.mediaType,
      sha256: resource.sha256,
      dataBase64,
      ...(origin ? { origin } : {}),
    });
    if (!written.has(id)) written.set(id, resource.sha256);
    if (!firstId.has(resource.sha256)) firstId.set(resource.sha256, id);
  };
  for (const entry of carry.resources) {
    const resource = !entry.font && byHash.get(entry.sha256);
    if (resource) add(entry.id, resource, entry);
  }
  for (const resource of byHash.values()) {
    if (firstId.has(resource.sha256) || fontHashes.has(resource.sha256)) continue;
    let id = `res-${resource.sha256.slice(0, 16)}`;
    while (written.has(id) || fontIds.has(id)) id += '-r';
    add(id, resource);
  }
  const fontEntries = new Map(carry.resources.filter((entry) => entry.font).map((entry) => [entry.id, entry]));
  const fonts: V5StateFont[] = [];
  for (const font of document.fonts) {
    const sha256 = fontHash(font);
    const resource = sha256 === undefined ? undefined : byHash.get(sha256);
    // A built-in face has no resource; a font left without bytes is left out.
    const fontData = resource && data(resource);
    if (!resource || fontData === undefined) continue;
    const entry = fontEntries.get(font.id);
    const own = entry?.sha256 === resource.sha256 ? entry : undefined;
    const origin = own ? exactValue(own.origin, resource.origin, resource.origin) : resource.origin;
    const stateFont: V5StateFont = {
      id: font.id,
      name: own ? exactValue(own.name, resource.name, resource.name) : resource.name,
      mimeType: own ? exactValue(own.mediaType, resource.mediaType, resource.mediaType) : resource.mediaType,
      sha256: resource.sha256,
      data: fontData as string,
      family: font.family,
      weight: font.weight,
      style: font.style,
      ...(origin ? { origin } : {}),
    };
    // Unchanged, the font is written as the file wrote it: its keys in order, other programs' keys kept.
    const state = own?.state && exactValue(own.state, fontState(font, resource), undefined);
    fonts.push(state ? asWritten(state, stateFont) : stateFont);
    written.set(font.id, resource.sha256);
  }
  const fontIdOf = new Map<string, Id>();
  for (const font of fonts) if (!fontIdOf.has(font.sha256)) fontIdOf.set(font.sha256, font.id);
  return {
    resources: [
      ...resources,
      ...fonts.map(({ id, name, mimeType, sha256, data, origin }) => ({
        id,
        name,
        mediaType: mimeType,
        sha256,
        dataBase64: data,
        ...(origin ? { origin } : {}),
      })),
    ],
    fonts,
    idOf(element) {
      const exact = carry.elements[element.id]?.resource;
      // The id the element was read with, while it names the bytes it was read as naming and the file still holds
      // that id for them, or holds the bytes under no id at all.
      if (
        exact?.value === element.resource &&
        (written.get(exact.exact) === element.resource ||
          (!written.has(exact.exact) && !firstId.has(element.resource) && !fontIdOf.has(element.resource)))
      )
        return exact.exact;
      return firstId.get(element.resource) ?? fontIdOf.get(element.resource) ?? element.resource;
    },
    faceOf(elementId: Id, face: string | undefined) {
      if (face === undefined || fontIds.has(face)) return face as string;
      const exact = carry.elements[elementId]?.face;
      // As `idOf`: the id the text was read with, while it names the bytes it was read as naming and the file still
      // holds that id for them, or holds the bytes under no id at all, as when the text is pasted into a document
      // without them.
      if (
        exact?.value === face &&
        (written.get(exact.exact) === face || (!written.has(exact.exact) && !firstId.has(face) && !fontIdOf.has(face)))
      )
        return exact.exact;
      return firstId.get(face) ?? fontIdOf.get(face) ?? face;
    },
  };
}

/** The keys of a font of the editor state that today's editor writes. */
const STATE_FONT_KEYS = new Set(['id', 'name', 'mimeType', 'sha256', 'data', 'family', 'weight', 'style', 'origin']);
/** `font` in the key order of `state`, the font as the file wrote it, with the keys of `state` the editor does not write. */
function asWritten(state: Record<string, unknown>, font: V5StateFont): V5StateFont {
  const written = font as unknown as Record<string, unknown>;
  const value = (key: string) => (STATE_FONT_KEYS.has(key) ? written[key] : state[key]);
  const keys = [...Object.keys(state), ...Object.keys(written).filter((key) => !(key in state))];
  return Object.fromEntries(
    keys.map((key) => [key, value(key)] as const).filter(([, item]) => item !== undefined),
  ) as unknown as V5StateFont;
}
