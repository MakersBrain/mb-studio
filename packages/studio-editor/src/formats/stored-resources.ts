// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The resource bytes of a stored document (story E3-19), for `storedDocuments` (files.ts). The browser keeps each
 * resource's bytes once, in the blob store of `EditorDatabase` (persistence/database.ts), and stores the v5 file's
 * value with `null` in place of the bytes the store keeps: the `dataBase64` of a resource and the `data` of a font of
 * the editor state (`makersbrain.editor:state`), each in the place its key had, so that putting the bytes back gives
 * the file's value with its keys in their order. Every other key and value of the file is stored as it is. Since story
 * E3-20 the writer writes that `null` itself, for each resource whose bytes the database gives none
 * (`ResourceTexts`, core/v5-resources.ts), and the reader leaves such a resource's bytes to the database.
 *
 * A v5 file always holds its bytes as base64 text, so `null` there can only mean the blob store holds them. The
 * drawings the editor generates for printing keep their bytes in the entry, since only the document's own resources go
 * to the store; so does any value that is not a v5 file's, such as an entry a build before E3-07 stored.
 */
const STATE = 'makersbrain.editor:state';
type Item = Record<string, unknown>;
const isItem = (value: unknown): value is Item => !!value && typeof value === 'object' && !Array.isArray(value);

/** The SHA-256 of each resource and editor state font whose bytes the stored `value` leaves to the blob store. */
export function detachedResources(value: unknown): string[] {
  if (!isItem(value) || value.version !== 5 || !Array.isArray(value.resources)) return [];
  const state = isItem(value.extensions) && isItem(value.extensions[STATE]) ? value.extensions[STATE] : undefined;
  const hashes = new Set<string>();
  const add = (items: unknown, key: string) => {
    if (!Array.isArray(items)) return;
    for (const item of items as unknown[])
      if (isItem(item) && item[key] === null && typeof item.sha256 === 'string') hashes.add(item.sha256);
  };
  add(value.resources, 'dataBase64');
  add(state?.fonts, 'data');
  return [...hashes];
}
