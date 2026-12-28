// SPDX-License-Identifier: AGPL-3.0-or-later
import { downloadBytes } from './browser-files.js';
import { pageShape, type LabelDocument } from '../model/model.js';
import { documentTexts, fromSdkDocument, toSdkDocument } from '../engine/sdk-document.js';
import { ContinuousMediaError, continuousSettings, isResolvedLabelDocument } from '../core/continuous.js';
import { emptyCarry, type V5Carry } from '../core/v5-carry.js';
import { adoptTexts, resourceData } from '../core/resource-data.js';
import type { StoredDocumentCodec } from '../persistence/database.js';
import { readStoredEntry } from './stored-model.js';
import { detachedResources } from './stored-resources.js';

interface FileSystemFileHandle {
  getFile(): Promise<File>;
  createWritable(): Promise<{ write(data: Blob | string): Promise<void>; close(): Promise<void> }>;
}
interface PickerWindow extends Window {
  showOpenFilePicker?: (options: unknown) => Promise<FileSystemFileHandle[]>;
  showSaveFilePicker?: (options: unknown) => Promise<FileSystemFileHandle>;
}
/**
 * The v5 file of `document`, written with the carry kept beside it (story E3-07, `core/v5-carry.ts`), with each
 * resource's bytes from the page's index (story E3-20): the base64 the file it was read from held, or the canonical
 * base64 of its bytes. Rejects with `ResourceDataMissingError` (engine/sdk-document.ts) when the index lacks one.
 */
export async function serializeDocument(document: LabelDocument, carry: V5Carry, data = resourceData) {
  if (
    pageShape(document) === 'continuous' &&
    continuousSettings(document).lengthMode === 'fit-content' &&
    !isResolvedLabelDocument(document)
  )
    throw new ContinuousMediaError(
      'continuous.unresolved_document',
      'Fit-content continuous labels must be prepared before serialization.',
    );
  return JSON.stringify(toSdkDocument(document, carry, await documentTexts(document, data)), null, 2) + '\n';
}
/**
 * Reads a v5 file; `carry`, when given, receives what the model has no place for (`fromSdkDocument`). The model holds
 * no bytes (story E3-20): the file's go into the page's index, or `data`.
 */
export function parseDocument(text: string, carry?: V5Carry, data = resourceData): LabelDocument {
  return readDocument(JSON.parse(text) as unknown, carry, data);
}
/** The document of a v5 file's value, its bytes kept in `data` (`adoptTexts`). */
function readDocument(value: unknown, carry: V5Carry | undefined, data = resourceData): LabelDocument {
  const texts = new Map<string, string>();
  const document = fromSdkDocument(value, carry, texts);
  adoptTexts(document, texts, data);
  return document;
}
export interface CanonicalDocumentValidator {
  validateCanonical(value: unknown): Promise<{ valid: boolean; errors: string[] }>;
}
export async function parseDocumentStrict(
  text: string,
  validator: CanonicalDocumentValidator,
  carry?: V5Carry,
): Promise<LabelDocument> {
  const canonical = JSON.parse(text) as unknown;
  const result = await validator.validateCanonical(canonical);
  if (!result.valid) throw new Error(`Document validation failed: ${result.errors.join('; ')}`);
  return readDocument(canonical, carry);
}
// Only suggest a new name on export or creation. Existing file handles and Drive IDs stay linked.
export function studioFileName(title: string, suffix = '') {
  const stem = title
    .trim()
    .replace(/\.(?:mbs\.)?json$/i, '')
    .trimEnd();
  return (stem || 'Untitled') + suffix + '.mbs.json';
}

/** Drive library discovery should not treat unrelated JSON documents as Studio files. */
export function isStudioFileName(name: string) {
  return /\.mbs\.json$/i.test(name);
}

// Keep the picker broad enough to import plain JSON through the same validator.
export const labelFileTypes = [{ description: 'MakersBrain Studio', accept: { 'application/json': ['.json'] } }];
/**
 * Reads `file`, or the one the user picks when none is given, and checks it with `validator`. `beforeCheck` runs once
 * a file is chosen, before the check: not when the picker is cancelled (story E2-47). The document comes with its
 * carry (story E3-07), which the caller keeps beside it.
 */
export async function openDocument(
  file: File | undefined,
  validator: CanonicalDocumentValidator,
  beforeCheck?: () => void,
): Promise<{ document: LabelDocument; carry: V5Carry; handle?: FileSystemFileHandle }> {
  let handle: FileSystemFileHandle | undefined;
  if (!file && typeof window !== 'undefined' && (window as PickerWindow).showOpenFilePicker)
    [handle] = await (window as PickerWindow).showOpenFilePicker!({ types: labelFileTypes, multiple: false });
  const selected = file ?? (await handle?.getFile());
  if (!selected) throw new Error('No file selected');
  beforeCheck?.();
  const carry = emptyCarry();
  return { document: await parseDocumentStrict(await selected.text(), validator, carry), carry, handle };
}
export async function saveDocument(
  document: LabelDocument,
  carry: V5Carry,
  suggestedName = studioFileName(document.title),
  existing?: FileSystemFileHandle,
) {
  const contents = await serializeDocument(document, carry);
  let handle = existing;
  if (!handle && typeof window !== 'undefined' && (window as PickerWindow).showSaveFilePicker)
    handle = await (window as PickerWindow).showSaveFilePicker!({ suggestedName, types: labelFileTypes });
  if (handle) {
    const writable = await handle.createWritable();
    await writable.write(contents);
    await writable.close();
    return handle;
  }
  downloadBytes(new TextEncoder().encode(contents), { filename: suggestedName, mimeType: 'application/json' });
  return undefined;
}
export async function sha256(data: ArrayBuffer) {
  const digest = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * How the browser stores documents in `documents` and `autosaves` (story E3-07, `persistence/database.ts`): the v5
 * file's JSON value, as Save writes it, read back with its carry. A value in the old form, the in-memory model of
 * version 4 that the editor stored until E3-07, is converted when it is read: `readStoredEntry` (stored-model.ts)
 * reads it, frozen, into today's model and a carry, and today's writer writes it with that carry. A story that renames
 * or moves a field the writer reads adds a step there. `checkStoredEntries` (tools/convert-v5-corpus/check.ts) and
 * `tests/paint-order.test.ts` check the conversion.
 *
 * Since story E3-19 the database keeps the resources' bytes in its blob store: the stored value is the file's value
 * with `null` in place of each resource's base64 that the store keeps, in the place it had (`stored-resources.ts`).
 * Since story E3-20 the writer writes that `null` for each resource the database gives no base64, and the reader
 * gives the database the base64 the value holds itself, which it keeps in the page's index. An entry in the old form
 * holds its bytes in its resources, and is written back with them.
 */
export const storedDocuments: StoredDocumentCodec = {
  encode: (document, carry, data) => toSdkDocument(document, carry, data),
  decode(value, data) {
    const legacy = !!value && typeof value === 'object' && (value as { version?: unknown }).version === 4;
    const entry = legacy ? readStoredEntry(value as object) : undefined;
    const stored = entry
      ? toSdkDocument(entry.document, entry.carry, (resource) => entry.data.get(resource.sha256) ?? '')
      : value;
    const carry = emptyCarry();
    return { document: fromSdkDocument(stored, carry, data), carry, ...(legacy ? { upgraded: stored } : {}) };
  },
  detached: detachedResources,
};
