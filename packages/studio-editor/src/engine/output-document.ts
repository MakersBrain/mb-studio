// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The resources' bytes as every output takes them (story E3-20): the files, exports, prints and previews. Moved out of
 * `sdk-document.ts` by story E3-23, so that opening and saving v6 files does not load the v5 writer, which E3-25
 * deletes; that module still exports these.
 */
import type { LabelDocument, Resource } from '../model/model.js';
import type { ResourceTexts } from '../core/v5-resources.js';
import { resourceData as pageResourceData } from '../core/resource-data.js';
import { usedFaces } from '../core/template/layout.js';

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
