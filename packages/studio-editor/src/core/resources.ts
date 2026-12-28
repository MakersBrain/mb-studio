// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Resources by hash and the fonts that name them (story E3-13), and resource origins as they leave the open document:
 * in files and in browser storage the account part of an origin key is left out. Pure functions of the document;
 * engine/editor-metadata.ts re-exports the origin functions.
 */
import {
  uuid,
  type FaceResource,
  type Face,
  type Font,
  type Id,
  type LabelDocument,
  type Resource,
  type ResourceFile,
  type ResourceOrigin,
} from '../model/model.js';
import { isRecord } from './document-settings.js';

/** The SHA-256 of the resource that holds a font's bytes; undefined for a built-in face, which has none. */
export const fontHash = (font: Font): string | undefined =>
  'resource' in font.source ? font.source.resource : undefined;
/**
 * The resources an image or SVG can show, for the inspector's Resource list: an SVG's of its media type, an image's all
 * but the font files, which the document's resources hold since E3-13 and no image shows; and the one it shows now.
 */
export function shownResources(
  document: Pick<LabelDocument, 'resources' | 'fonts'>,
  element: { type: 'image' | 'svg'; resource: string },
): Resource[] {
  const faces = new Set(document.fonts.map(fontHash));
  const shows = (resource: Resource) =>
    element.type === 'svg'
      ? resource.mediaType === 'image/svg+xml'
      : !resource.mediaType.startsWith('font/') && !faces.has(resource.sha256);
  return document.resources.filter((resource) => shows(resource) || resource.sha256 === element.resource);
}
/** The document's resource with these bytes. */
export function resourceByHash(
  document: Pick<LabelDocument, 'resources'>,
  sha256: string | undefined,
): Resource | undefined {
  return sha256 === undefined ? undefined : document.resources.find((resource) => resource.sha256 === sha256);
}
/**
 * A font with the resource that holds its bytes, as a canvas face or the outliner reads it; undefined without one. The
 * bytes are the index's (`core/resource-data.ts`, story E3-20).
 */
export function fontFile(document: Pick<LabelDocument, 'resources'>, font: Font | undefined): FaceResource | undefined {
  const resource = font && resourceByHash(document, fontHash(font));
  return font && resource ? { ...resource, family: font.family, weight: font.weight, style: font.style } : undefined;
}
/** The document's fonts that have a file, each with it: the faces a canvas or an image registers. */
export function fontFiles(document: Pick<LabelDocument, 'resources' | 'fonts'>): FaceResource[] {
  return document.fonts.flatMap((font) => fontFile(document, font) ?? []);
}
/** The document font `id`, if the document has one. */
export const fontById = (document: Pick<LabelDocument, 'fonts'>, id: Id | undefined): Font | undefined =>
  id === undefined ? undefined : document.fonts.find((font) => font.id === id);
/** The document font whose bytes are `sha256`, the first if several are. */
export const fontByHash = (document: Pick<LabelDocument, 'fonts'>, sha256: string): Font | undefined =>
  document.fonts.find((font) => fontHash(font) === sha256);
/** A new document font for a font file, named `id`; `addFont` embeds it with the file's resource. */
export const fontOf = (file: Face & Pick<Resource, 'sha256'>, id: Id = uuid()): Font => ({
  id,
  family: file.family,
  weight: file.weight,
  style: file.style,
  source: { resource: file.sha256 },
});
/** The resource of a font file, without the face, with its bytes where it has them. */
export function resourceOf(file: ResourceFile): ResourceFile;
export function resourceOf(file: Resource): Resource;
export function resourceOf(file: Resource | ResourceFile): Resource | ResourceFile;
export function resourceOf(file: Resource | ResourceFile): Resource {
  const { sha256, name, mediaType, byteLength, origin } = file;
  const data = 'dataBase64' in file && typeof file.dataBase64 === 'string' ? { dataBase64: file.dataBase64 } : {};
  return { sha256, name, mediaType, byteLength, ...(origin ? { origin } : {}), ...data };
}
/** The length of the bytes standard base64 holds, padded or not, read from its length alone. */
export function base64ByteLength(data: string): number {
  const padding = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((data.length * 3) / 4) - padding);
}

/**
 * An origin as a v5 file's editor state or another writer can hold it: a key and any lower-case source. The model holds
 * only the sources v6 knows (`ResourceOrigin`, `modelOrigin`); a v5 file's other origins ride in the carry.
 */
export interface StoredOrigin {
  key: string;
  source: string;
}
/**
 * The origin as saved in a file: the account part of the key is left empty (`drive::fileId`), so a shared
 * design never names the Drive account or connection it was assembled from.
 */
export function portableOrigin<T extends StoredOrigin>(origin: T | undefined): T | undefined {
  const valid = resourceOrigin(origin);
  if (!valid) return undefined;
  const first = valid.key.indexOf(':');
  const second = first < 0 ? -1 : valid.key.indexOf(':', first + 1);
  if (second < 0 || second === first + 1) return (valid.key === origin?.key ? origin : valid) as T;
  return { key: valid.key.slice(0, first + 1) + valid.key.slice(second), source: valid.source } as T;
}
/** A resource with its origin made portable; the same object when there is nothing to strip. */
export function portableResource<T extends Resource>(resource: T): T {
  if (!resource.origin) return resource;
  const origin = portableOrigin(resource.origin);
  if (origin === resource.origin) return resource;
  const { origin: _full, ...rest } = resource;
  return (origin ? { ...rest, origin } : rest) as T;
}
/**
 * A document whose resource origins no longer name the account, for browser storage. Full keys stay only in memory,
 * in the open document.
 */
export function portableOrigins<T extends Pick<LabelDocument, 'resources'>>(document: T): T {
  return { ...document, resources: document.resources.map(portableResource) };
}
/** A valid origin, or undefined; documents from other writers may carry anything here. */
export function resourceOrigin(value: unknown): StoredOrigin | undefined {
  if (!isRecord(value) || typeof value.key !== 'string' || typeof value.source !== 'string') return undefined;
  if (!value.key || value.key.length > 2048 || !/^[a-z][a-z0-9-]*$/.test(value.source)) return undefined;
  return { key: value.key, source: value.source };
}
const MODEL_SOURCES: ReadonlySet<string> = new Set<ResourceOrigin['source']>([
  'browser',
  'drive',
  'library',
  'external',
  'team',
]);
/**
 * A valid origin whose source v6 knows (`browser`, `drive`, `library`, `external` or `team`), as the model holds it
 * (story E3-15), or undefined: the converter drops another source's origin (`resource.origin_dropped`).
 */
export function modelOrigin(value: unknown): ResourceOrigin | undefined {
  const origin = resourceOrigin(value);
  return origin && MODEL_SOURCES.has(origin.source) ? (origin as ResourceOrigin) : undefined;
}
