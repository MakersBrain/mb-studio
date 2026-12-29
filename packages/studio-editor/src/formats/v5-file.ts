// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The v5 file and stored forms the editor wrote until story E3-23, kept for the tests and tools that still read and
 * write v5 (the v5 corpus check, the carry's tests) until E3-25 deletes them with `engine/sdk-document.ts`. Nothing
 * the editor opens or saves goes through this module: `files.ts` reads and writes v6.
 */
import { pageShape, type LabelDocument } from '../model/model.js';
import { documentTexts, fromSdkDocument, toSdkDocument } from '../engine/sdk-document.js';
import { ContinuousMediaError, continuousSettings, isResolvedLabelDocument } from '../core/continuous.js';
import { emptyCarry, type V5Carry } from '../core/v5-carry.js';
import { adoptTexts, resourceData } from '../core/resource-data.js';
import type { StoredDocumentCodec } from '../persistence/database.js';
import { readStoredEntry } from './stored-model.js';
import { detachedResources } from './stored-resources.js';

/**
 * The v5 file of `document`, written with the carry kept beside it (story E3-07, `core/v5-carry.ts`), with each
 * resource's bytes from the page's index (story E3-20): the base64 the file it was read from held, or the canonical
 * base64 of its bytes. Rejects with `ResourceDataMissingError` (engine/sdk-document.ts) when the index lacks one.
 * What the editor saved until story E3-23; tests and tools read it until E3-25.
 */
export async function serializeV5Document(document: LabelDocument, carry: V5Carry, data = resourceData) {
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
export function parseV5Document(text: string, carry?: V5Carry, data = resourceData): LabelDocument {
  return readV5Document(JSON.parse(text) as unknown, carry, data);
}
/** The document of a v5 file's value, its bytes kept in `data` (`adoptTexts`). */
function readV5Document(value: unknown, carry: V5Carry | undefined, data = resourceData): LabelDocument {
  const texts = new Map<string, string>();
  const document = fromSdkDocument(value, carry, texts);
  adoptTexts(document, texts, data);
  return document;
}
export interface CanonicalDocumentValidator {
  validateCanonical(value: unknown): Promise<{ valid: boolean; errors: string[] }>;
}
/** Reads a v5 file checked with the v5 file check (`validateCanonical`). */
export async function parseV5DocumentStrict(
  text: string,
  validator: CanonicalDocumentValidator,
  carry?: V5Carry,
): Promise<LabelDocument> {
  const canonical = JSON.parse(text) as unknown;
  const result = await validator.validateCanonical(canonical);
  if (!result.valid) throw new Error(`Document validation failed: ${result.errors.join('; ')}`);
  return readV5Document(canonical, carry);
}

/**
 * How the browser stored documents in `documents` and `autosaves` until story E3-23 (story E3-07,
 * `persistence/database.ts`), which tests and tools still read until E3-25: the v5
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
export const storedV5Documents: StoredDocumentCodec = {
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
