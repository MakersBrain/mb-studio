// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The in-memory model of version 4 as a build before story E3-07 stored it in IndexedDB, read into today's model so
 * that `storedDocuments` (files.ts) converts such an entry to the v5 file it was (`checkStoredEntries` in
 * tools/convert-v5-corpus/check.ts). The stored form is frozen, and E3-08 to E3-15 change the model: each story that
 * renames or moves a field the writer reads maps the stored field here, from the types below, never from `model.ts`.
 */
import type { LabelDocument } from '../model/model.js';

/** A barcode as it was stored: the v4 names, before story E3-08 gave the model the v6 ones. */
interface StoredBarcode {
  type: 'barcode';
  value: string;
  symbology: 'code128' | 'ean13' | 'upca' | 'code39';
  showText: boolean;
}
/** A QR code as it was stored, before story E3-08. */
interface StoredQr {
  type: 'qr';
  value: string;
}

/** Today's element for a stored one: the fields each story renamed, mapped as the writer read them before. */
function readStoredElement(element: unknown): unknown {
  if (!element || typeof element !== 'object') return element;
  const stored = element as { type?: unknown };
  if (stored.type === 'barcode') {
    const { value, symbology, showText, ...rest } = stored as StoredBarcode;
    return { ...rest, data: value, symbology: symbology === 'upca' ? 'upc-a' : symbology, humanReadable: showText };
  }
  if (stored.type === 'qr') {
    const { value, ...rest } = stored as StoredQr;
    return { ...rest, type: 'qr-code', data: value };
  }
  return element;
}

/**
 * Today's model for an entry stored in the old form (`version: 4`), without changing the entry. Only the input is
 * typed, by the frozen types above: the rest of the entry is taken as stored, so the cast to `LabelDocument` is not
 * checked, and `checkStoredEntries`, which converts each corpus entry and compares it with its v5 file, is the only
 * guard on the result. That guard cannot see a change to the paint order: every corpus entry's `zIndex` values are
 * already in array order and contiguous from 0.
 */
export function readStoredModel(value: object): LabelDocument {
  const stored = value as { elements?: unknown };
  return (
    Array.isArray(stored.elements) ? { ...stored, elements: stored.elements.map(readStoredElement) } : stored
  ) as LabelDocument;
}
