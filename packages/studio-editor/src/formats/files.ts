// SPDX-License-Identifier: AGPL-3.0-or-later
import { downloadBytes } from './browser-files.js';
import type { LabelDocument } from '../model/model.js';
import { fromSdkDocument, toSdkDocument } from '../engine/sdk-document.js';
import { ContinuousMediaError, continuousSettings, isResolvedLabelDocument } from '../core/continuous.js';
import { emptyCarry, type V5Carry } from '../core/v5-carry.js';
import { liftStoredResources } from './stored-resources.js';
import type { StoredDocumentCodec } from '../persistence/database.js';
import { readStoredModel } from './stored-model.js';

interface FileSystemFileHandle {
  getFile(): Promise<File>;
  createWritable(): Promise<{ write(data: Blob | string): Promise<void>; close(): Promise<void> }>;
}
interface PickerWindow extends Window {
  showOpenFilePicker?: (options: unknown) => Promise<FileSystemFileHandle[]>;
  showSaveFilePicker?: (options: unknown) => Promise<FileSystemFileHandle>;
}
/** The v5 file of `document`, written with the carry kept beside it (story E3-07, `core/v5-carry.ts`). */
export const serializeDocument = (document: LabelDocument, carry: V5Carry) => {
  if (
    document.media.shape === 'continuous' &&
    continuousSettings(document).lengthMode === 'fit-content' &&
    !isResolvedLabelDocument(document)
  )
    throw new ContinuousMediaError(
      'continuous.unresolved_document',
      'Fit-content continuous labels must be prepared before serialization.',
    );
  return JSON.stringify(toSdkDocument(document, carry), null, 2) + '\n';
};
/** Reads a v5 file; `carry`, when given, receives what the model has no place for (`fromSdkDocument`). */
export function parseDocument(text: string, carry?: V5Carry): LabelDocument {
  return fromSdkDocument(JSON.parse(text) as unknown, carry);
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
  return fromSdkDocument(canonical, carry);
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
  const contents = serializeDocument(document, carry);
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
 * version 4 that the editor stored until E3-07, is converted with the same writer when it is read. That writer reads
 * today's model, so the entry is first read into it by `readStoredModel` (stored-model.ts), which keeps the stored
 * form frozen: a story that renames or moves a field the writer reads maps it there, or converts such entries with a
 * frozen copy of the writer from before its change. `checkStoredEntries` (tools/convert-v5-corpus/check.ts) checks.
 * E3-13 then reads the old model's resources and fonts, which have ids, as `fromSdkDocument` reads those of the v5
 * file the writer of E3-07 made of them (`liftStoredResources`, stored-resources.ts), into the carry the writer then
 * takes.
 */
export const storedDocuments: StoredDocumentCodec = {
  encode: (document, carry) => toSdkDocument(document, carry),
  decode(value) {
    const legacy = !!value && typeof value === 'object' && (value as { version?: unknown }).version === 4;
    const read = emptyCarry();
    // The code renames (E3-08), then the resources by hash (E3-13), each over the stored form.
    const stored = legacy ? toSdkDocument(liftStoredResources(readStoredModel(value as object), read), read) : value;
    const carry = emptyCarry();
    return { document: fromSdkDocument(stored, carry), carry, ...(legacy ? { upgraded: stored } : {}) };
  },
};
