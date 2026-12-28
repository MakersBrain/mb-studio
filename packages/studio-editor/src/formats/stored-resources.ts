// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The resource bytes of a stored document (story E3-19), for `storedDocuments` (files.ts). The browser keeps each
 * resource's bytes once, in the blob store of `EditorDatabase` (persistence/database.ts), and stores the v5 file's
 * value with `null` in place of the bytes the store keeps: the `dataBase64` of a resource and the `data` of a font of
 * the editor state (`makersbrain.editor:state`), each in the place its key had, so that putting the bytes back gives
 * the file's value with its keys in their order. Every other key and value of the file is stored as it is.
 *
 * A v5 file always holds its bytes as base64 text, so `null` there can only mean the blob store holds them. The
 * drawings the editor generates for printing keep their bytes in the entry, since only the document's own resources go
 * to the store; so does any value that is not a v5 file's, such as an entry a build before E3-07 stored.
 */
const STATE = 'makersbrain.editor:state';
type Item = Record<string, unknown>;
const isItem = (value: unknown): value is Item => !!value && typeof value === 'object' && !Array.isArray(value);

/** The resources and the editor state's fonts of a v5 file's value; undefined for any other value. */
function parts(value: unknown): { file: Item; resources: unknown[]; state?: Item; fonts?: unknown[] } | undefined {
  if (!isItem(value) || value.version !== 5 || !Array.isArray(value.resources)) return undefined;
  const state = isItem(value.extensions) && isItem(value.extensions[STATE]) ? value.extensions[STATE] : undefined;
  return {
    file: value,
    resources: value.resources,
    state,
    fonts: Array.isArray(state?.fonts) ? state.fonts : undefined,
  };
}

/** `file` with `resources` and the editor state's `fonts` in place of its own, its keys in their order. */
function rebuild(file: Item, state: Item | undefined, resources: unknown[], fonts: unknown[] | undefined): Item {
  const extensions = file.extensions as Item;
  return {
    ...file,
    resources,
    ...(state && fonts ? { extensions: { ...extensions, [STATE]: { ...state, fonts } } } : {}),
  };
}

/** Replaces the bytes `key` of each item for which `next` gives a value; the same array when it gives none. */
function replaced(items: unknown[], key: string, next: (item: Item) => unknown): unknown[] {
  let changed = false;
  const result = items.map((item) => {
    if (!isItem(item) || typeof item.sha256 !== 'string') return item;
    const value = next(item);
    if (value === undefined) return item;
    changed = true;
    return { ...item, [key]: value };
  });
  return changed ? result : items;
}

/**
 * The stored value of a v5 file's `value`: `null` in place of the bytes of each resource and editor state font whose
 * SHA-256 `data` holds with exactly the same base64. Any other value is returned as it is.
 */
export function detachResourceData(value: unknown, data: ReadonlyMap<string, string>): unknown {
  const found = parts(value);
  if (!found) return value;
  const detach = (key: string) => (item: Item) =>
    typeof item[key] === 'string' && data.get(item.sha256 as string) === item[key] ? null : undefined;
  const resources = replaced(found.resources, 'dataBase64', detach('dataBase64'));
  const fonts = found.fonts && replaced(found.fonts, 'data', detach('data'));
  return resources === found.resources && fonts === found.fonts
    ? value
    : rebuild(found.file, found.state, resources, fonts);
}

/** The SHA-256 of each resource and editor state font whose bytes the stored `value` leaves to the blob store. */
export function detachedResources(value: unknown): string[] {
  const found = parts(value);
  if (!found) return [];
  const hashes = new Set<string>();
  const add = (items: unknown[] | undefined, key: string) => {
    for (const item of items ?? [])
      if (isItem(item) && item[key] === null && typeof item.sha256 === 'string') hashes.add(item.sha256);
  };
  add(found.resources, 'dataBase64');
  add(found.fonts, 'data');
  return [...hashes];
}

/**
 * The v5 file's value the stored `value` holds, with the base64 `data` gives for each SHA-256 put back in place of
 * `null`. Throws when `data` lacks one: the document cannot be read without those bytes.
 */
export function attachResourceData(value: unknown, data: ReadonlyMap<string, string>): unknown {
  const found = parts(value);
  if (!found) return value;
  const attach = (key: string) => (item: Item) => {
    if (item[key] !== null) return undefined;
    const bytes = data.get(item.sha256 as string);
    if (bytes === undefined) throw new Error('A resource of this stored document is missing from the blob store.');
    return bytes;
  };
  const resources = replaced(found.resources, 'dataBase64', attach('dataBase64'));
  const fonts = found.fonts && replaced(found.fonts, 'data', attach('data'));
  return resources === found.resources && fonts === found.fonts
    ? value
    : rebuild(found.file, found.state, resources, fonts);
}
