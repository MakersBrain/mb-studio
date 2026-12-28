// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The resources and fonts of a document the browser stored before E3-07 (`version: 4`), read with frozen types: that
 * model named resources and fonts by id, and images and SVGs by `resourceId`. `storedDocuments` (`formats/files.ts`)
 * converts such an entry through it. A function of the frozen types only, so that it moves as is into the single
 * reader of stored entries when there is one.
 */
import type { Id, LabelDocument, LabelElement, ResourceOrigin } from '../model/model.js';
import {
  readResourceReference,
  readResources,
  resourceHashes,
  type V5Resource,
  type V5StateFont,
} from '../core/v5-resources.js';
import type { V5Carry } from '../core/v5-carry.js';

/**
 * The model of E3-13 for a document the browser stored before E3-07 (`version: 4`), whose resources and fonts have
 * ids: read as `fromSdkDocument` reads the v5 file the editor wrote for it then, with `carry` receiving the ids, so
 * that `toSdkDocument` with that carry writes that file (`storedDocuments`, `formats/files.ts`).
 */
export function liftStoredResources(entry: object, carry: V5Carry): LabelDocument {
  // Only the input is typed, by the frozen types below, as in `readStoredModel` (stored-model.ts).
  const value = entry as StoredResources;
  const plain: V5Resource[] = value.resources.map((resource) => ({
    id: resource.id,
    name: resource.name,
    mediaType: resource.mimeType,
    sha256: resource.sha256,
    dataBase64: resource.data,
    ...(resource.origin ? { origin: resource.origin } : {}),
  }));
  const hashes = resourceHashes(plain);
  const elements = value.elements.map((element) => {
    if ((element.type !== 'image' && element.type !== 'svg') || typeof element.resourceId !== 'string')
      return element as unknown as LabelElement;
    const { resourceId, ...rest } = element;
    return { ...rest, resource: readResourceReference(element.id, resourceId, hashes, carry) } as LabelElement;
  });
  return { ...(value as unknown as LabelDocument), ...readResources(plain, value.fonts, elements, carry) };
}

/**
 * The resources, fonts and elements of a document as the editor's model held them before E3-13, frozen here: the
 * browser stored that model before E3-07.
 */
export interface StoredResources {
  resources: { id: Id; name: string; mimeType: string; sha256: string; data: string; origin?: ResourceOrigin }[];
  fonts: V5StateFont[];
  elements: ({ id: Id; type: string; resourceId?: unknown } & Record<string, unknown>)[];
}
