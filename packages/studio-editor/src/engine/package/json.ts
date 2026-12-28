// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * P13's reading of `document.json` and `meta.json` (mb-studio-sdk `schema/studio-package.md`), as the reference
 * reader reads them with `model::parse_document_json` (serde_json). From spike S7, with the fixes of its review.
 */

const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/**
 * The deepest nesting P13's reading accepts. serde_json, which the reference reader uses, refuses JSON nested 128
 * levels or more (its recursion limit); P13 does not state a bound yet (S7's SDK follow-up 1). The bound also keeps
 * `JSON.parse` and the walks below from overflowing the stack: without it, 30,000 levels in `meta.json` threw a
 * `RangeError` (Firefox: `InternalError: too much recursion`) where a package refusal or notice was due.
 */
export const MAX_JSON_DEPTH = 127;

/**
 * What `JSON.parse` cannot show once it has kept the last of a repeated member: P13 refuses a lone surrogate escape
 * or a number that is not finite anywhere in the text, a dropped member included, as serde_json does. Also bounds the
 * nesting. False when the text breaks any of this; text that is not JSON at all is left to `JSON.parse`.
 */
function scanJson(text: string): boolean {
  const n = text.length;
  const hex = (at: number) => (at + 4 <= n ? Number.parseInt(text.slice(at, at + 4), 16) : Number.NaN);
  let depth = 0;
  for (let i = 0; i < n; i++) {
    const c = text.charCodeAt(i);
    if (c === 0x22) {
      for (i++; i < n; i++) {
        const d = text.charCodeAt(i);
        if (d === 0x22) break;
        if (d !== 0x5c) continue;
        i++;
        if (text.charCodeAt(i) !== 0x75) continue;
        const unit = hex(i + 1);
        i += 4;
        if (unit >= 0xdc00 && unit <= 0xdfff) return false;
        if (unit >= 0xd800 && unit <= 0xdbff) {
          const low = text.charCodeAt(i + 1) === 0x5c && text.charCodeAt(i + 2) === 0x75 ? hex(i + 3) : Number.NaN;
          if (!(low >= 0xdc00 && low <= 0xdfff)) return false;
          i += 6;
        }
      }
    } else if (c === 0x5b || c === 0x7b) {
      if (++depth > MAX_JSON_DEPTH) return false;
    } else if (c === 0x5d || c === 0x7d) depth--;
    else if (c === 0x2d || (c >= 0x30 && c <= 0x39)) {
      let j = i + 1;
      for (; j < n; j++) {
        const d = text.charCodeAt(j);
        if (!((d >= 0x30 && d <= 0x39) || d === 0x2e || d === 0x65 || d === 0x45 || d === 0x2b || d === 0x2d)) break;
      }
      if (!Number.isFinite(Number(text.slice(i, j)))) return false;
      i = j - 1;
    }
  }
  return true;
}

/** Every number of the value finite, and every integral one within 2^53 - 1 (P13); the depth is bounded already. */
function safeNumbers(value: unknown): boolean {
  if (typeof value === 'number')
    return Number.isFinite(value) && (!Number.isInteger(value) || Number.isSafeInteger(value));
  if (Array.isArray(value)) return value.every(safeNumbers);
  if (value && typeof value === 'object') return Object.values(value).every(safeNumbers);
  return true;
}

/**
 * P13's reading: strict UTF-8 without a byte-order mark, no lone surrogate escape and only finite numbers anywhere in
 * the text (`scanJson`), nesting below 128 levels, the last of a repeated member kept (as `JSON.parse` does), and
 * every integer of the value read within 2^53 - 1. Undefined when the bytes break any of this.
 */
export function parseStrictJson(bytes: Uint8Array): unknown {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return undefined;
  let value: unknown;
  try {
    const text = decoder.decode(bytes);
    if (!scanJson(text)) return undefined;
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  return safeNumbers(value) ? value : undefined;
}

/** Equality of two values read by `parseStrictJson`: numbers by value, strings code unit for code unit (P17). */
export function jsonEqual(a: unknown, b: unknown): boolean {
  if (typeof a !== typeof b || Array.isArray(a) !== Array.isArray(b)) return false;
  if (a === null || b === null || typeof a !== 'object') return a === b;
  if (Array.isArray(a)) {
    const other = b as unknown[];
    return a.length === other.length && a.every((item, i) => jsonEqual(item, other[i]));
  }
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  return (
    keys.length === Object.keys(right).length &&
    keys.every((key) => Object.hasOwn(right, key) && jsonEqual(left[key], right[key]))
  );
}
