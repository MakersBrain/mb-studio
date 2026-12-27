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
 * bytes. A resource the document gains is written after them, under an id made from its hash, as is an image or SVG
 * that names bytes no id of the file held. A resource that text names as its face without a font of the editor state,
 * which only other programs write, becomes a font too, so that every face is a font, and is still written among the
 * other resources.
 */
import type { Font, Id, LabelDocument, LabelElement, Resource, ResourceOrigin } from '../model/model.js';
import { base64ByteLength, fontHash } from './resources.js';
import { exactValue, type V5Carry, type V5ResourceEntry } from './v5-carry.js';

/** A resource as a v5 file lists it, with the name and origin the editor state gives its id. */
export interface V5Resource {
  id: Id;
  name: string;
  mediaType: string;
  sha256: string;
  dataBase64: string;
  origin?: ResourceOrigin;
}
/**
 * A font as the editor state of a v5 file lists it (`fonts`), and as the model held it before E3-13: its v5 resource id,
 * name, bytes and face. The keys are in the order the editor writes them.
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
 * the resources that are neither such a font nor a drawing the editor generated, in the file's order. `elements` are
 * the document's, already read, for the faces their text names. `carry` receives every id.
 */
export function readResources(
  plain: readonly V5Resource[],
  stateFonts: readonly V5StateFont[],
  elements: readonly LabelElement[],
  carry: V5Carry | undefined,
): Pick<LabelDocument, 'resources' | 'fonts'> {
  const resources: Resource[] = [];
  const byHash = new Map<string, Resource>();
  const take = (item: V5Resource): Resource => {
    let resource = byHash.get(item.sha256);
    if (!resource) {
      resource = {
        sha256: item.sha256,
        name: item.name,
        mediaType: item.mediaType,
        byteLength: base64ByteLength(item.dataBase64),
        ...(item.origin ? { origin: structuredClone(item.origin) } : {}),
        dataBase64: item.dataBase64,
      };
      byHash.set(item.sha256, resource);
      resources.push(resource);
    }
    return resource;
  };
  const keep = (item: V5Resource, font: boolean) => {
    const resource = take(item);
    carry?.resources.push({
      id: item.id,
      sha256: item.sha256,
      name: { value: resource.name, exact: item.name },
      mediaType: { value: resource.mediaType, exact: item.mediaType },
      origin: { value: structuredClone(resource.origin), exact: structuredClone(item.origin) },
      ...(font ? { font: true as const } : {}),
    });
  };
  for (const item of plain) keep(item, false);
  const fonts: Font[] = [];
  for (const font of stateFonts) {
    const { id, name, mimeType, sha256, data, origin } = font;
    keep({ id, name, mediaType: mimeType, sha256, dataBase64: data, ...(origin ? { origin } : {}) }, true);
    fonts.push({ id, family: font.family, weight: font.weight, style: font.style, source: { resource: sha256 } });
  }
  // A face named by id that no font of the editor state is: a resource only text names.
  const byId = new Map<Id, V5Resource>();
  for (const item of plain) if (!byId.has(item.id)) byId.set(item.id, item);
  for (const element of elements)
    for (const face of facesOf(element)) {
      const item = byId.get(face.id);
      if (!item || fonts.some((font) => font.id === face.id)) continue;
      fonts.push({
        id: face.id,
        family: item.name.replace(/\.[^.]+$/, '').slice(0, 128) || face.id,
        weight: face.weight,
        style: face.style,
        source: { resource: item.sha256 },
      });
    }
  return { resources, fonts };
}

/** The faces an element names by id: a text's and its runs', with the weight and style each is set in, and a path's. */
function facesOf(element: LabelElement): { id: Id; weight: number; style: 'normal' | 'italic' }[] {
  const weight = (value: number | undefined) =>
    Number.isFinite(value) ? Math.min(900, Math.max(100, Math.round(value!))) : 400;
  if (element.type === 'path')
    return element.sourceFontResourceId ? [{ id: element.sourceFontResourceId, weight: 400, style: 'normal' }] : [];
  if (element.type !== 'text') return [];
  const faces = element.fontResourceId
    ? [{ id: element.fontResourceId, weight: weight(element.fontWeight), style: element.fontStyle ?? 'normal' }]
    : [];
  for (const run of element.runs ?? [])
    if (run.fontResourceId)
      faces.push({
        id: run.fontResourceId,
        weight: weight(run.fontWeight ?? element.fontWeight),
        style: run.fontStyle ?? element.fontStyle ?? 'normal',
      });
  return faces;
}

/** The resources of a document as its v5 file holds them. */
export interface WrittenResources {
  /** The file's resources before the drawings the editor generates: the other resources, then the fonts. */
  resources: V5Resource[];
  /** The fonts of the editor state. */
  fonts: V5StateFont[];
  /** The id an image or SVG names. */
  idOf(element: { id: Id; resource: string }): string;
}

/**
 * The resources of `document` by id, as a v5 file holds them, with the ids, names, media types and origins `carry`
 * keeps (see the module's comment).
 */
export function writeResources(document: LabelDocument, carry: V5Carry): WrittenResources {
  const byHash = new Map<string, Resource>();
  for (const resource of document.resources) if (!byHash.has(resource.sha256)) byHash.set(resource.sha256, resource);
  const fontHashes = new Set(document.fonts.map(fontHash));
  const fontIds = new Set(document.fonts.map((font) => font.id));
  const resources: V5Resource[] = [];
  const written = new Map<Id, string>();
  const firstId = new Map<string, Id>();
  const add = (id: Id, resource: Resource, entry?: V5ResourceEntry) => {
    const origin = entry ? exactValue(entry.origin, resource.origin, resource.origin) : resource.origin;
    resources.push({
      id,
      name: entry ? exactValue(entry.name, resource.name, resource.name) : resource.name,
      mediaType: entry ? exactValue(entry.mediaType, resource.mediaType, resource.mediaType) : resource.mediaType,
      sha256: resource.sha256,
      dataBase64: resource.dataBase64,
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
    // A built-in face has no resource; a font only text named is written among the other resources.
    if (!resource || written.has(font.id)) continue;
    const entry = fontEntries.get(font.id);
    const own = entry?.sha256 === resource.sha256 ? entry : undefined;
    const origin = own ? exactValue(own.origin, resource.origin, resource.origin) : resource.origin;
    fonts.push({
      id: font.id,
      name: own ? exactValue(own.name, resource.name, resource.name) : resource.name,
      mimeType: own ? exactValue(own.mediaType, resource.mediaType, resource.mediaType) : resource.mediaType,
      sha256: resource.sha256,
      data: resource.dataBase64,
      family: font.family,
      weight: font.weight,
      style: font.style,
      ...(origin ? { origin } : {}),
    });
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
  };
}
