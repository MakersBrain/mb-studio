// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * A port of the parts of mb-studio-sdk's package fixtures (`tests/package_support/fixtures.rs` at the pin) that the
 * built cases need: a flat v6 fixture split into `document.json`, `meta.json` and its resources, and the entries a
 * conforming writer makes of them. Node only.
 */
import { createHash } from 'node:crypto';
import { sdkText } from './sdk.js';
import { bytes, deflated, png, stored, type ZipEntry } from './zip-writer.js';

export const MIMETYPE = 'application/vnd.makersbrain.studio+zip';
/** In every entry name and every byte a fixture adds, so a test can assert that no report repeats the package. */
export const MARKER = 'USERDATA-7f3a';

export const sha256Hex = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');

/** A flat v6 fixture split into the parts of a package (fixtures.rs `Parts`). */
export interface Parts {
  /** The flat file, with `dataBase64`. */
  flat: Uint8Array;
  /** The same text without the `dataBase64` lines: `document.json`. */
  document: Uint8Array;
  meta: Uint8Array;
  /** `[sha256, bytes]`, sorted by hash. */
  resources: [string, Uint8Array][];
}

/** `fixtures/v6/valid/<name>.json` of the SDK's crate, split as `Parts::load` splits it. */
export function loadParts(name: string): Parts {
  const flat = sdkText(`crates/mb-studio-render/fixtures/v6/valid/${name}.json`);
  const all = flat.split('\n');
  if (all.at(-1) === '') all.pop();
  const lines: string[] = [];
  const resources: [string, Uint8Array][] = [];
  let hash: string | undefined;
  for (const line of all) {
    const trimmed = line.trimStart();
    if (trimmed.startsWith('"sha256": "')) hash = trimmed.slice(11, 11 + 64);
    if (trimmed.startsWith('"dataBase64": "')) {
      // The flat fixtures write `dataBase64` as the last member of its resource, so the line before loses its comma.
      const previous = lines.pop()!;
      if (!previous.endsWith(',')) throw new Error('a comma to remove');
      lines.push(previous.slice(0, -1));
      const encoded = trimmed.slice(15, -1);
      resources.push([hash!, new Uint8Array(Buffer.from(encoded, 'base64'))]);
      hash = undefined;
      continue;
    }
    lines.push(line);
  }
  resources.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const document = `${lines.join('\n')}\n`;
  return { flat: bytes(flat), document: bytes(document), meta: metaJson(JSON.parse(document)), resources };
}

/** `meta.json` for a document, with `modifiedAt` replaced when given. */
export function metaJson(document: { createdAt: string; modifiedAt: string }, modifiedAt?: string): Uint8Array {
  return bytes(
    '{\n  "generator": { "name": "mb-studio-render package fixtures", "version": "1" },\n  "schemaVersion": 6,\n' +
      `  "createdAt": "${document.createdAt}",\n  "modifiedAt": "${modifiedAt ?? document.modifiedAt}"\n}\n`,
  );
}

/**
 * The entries a conforming writer produces, in its order: `mimetype`, `document.json` and `meta.json` (both
 * deflated), the thumbnail if any, then the resources in hash order, stored.
 */
export function partsEntries(parts: Parts, thumbnail?: Uint8Array): ZipEntry[] {
  const entries = [
    stored('mimetype', MIMETYPE),
    deflated('document.json', parts.document),
    deflated('meta.json', parts.meta),
  ];
  if (thumbnail) entries.push(stored('thumbnail.png', thumbnail));
  for (const [hash, data] of parts.resources) entries.push(stored(`resources/${hash}`, data));
  return entries;
}

/** The thumbnail of the thermal label: 10 by 6 pixels, its page's shape. */
export const labelThumbnail = () => png(10, 6);

/**
 * JSON as serde_json writes a `Value` without `preserve_order`, which is how the SDK's tests write a document they
 * changed: members sorted by name, integers only (the label has no other numbers), compact or pretty.
 */
export function serdeJson(value: unknown, pretty = false, indent = ''): string {
  if (value === null || typeof value === 'boolean') return String(value);
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) throw new Error('serdeJson writes integers only.');
    return String(value);
  }
  if (typeof value === 'string') return JSON.stringify(value);
  const inner = `${indent}  `;
  const join = (items: string[], open: string, close: string) =>
    items.length === 0
      ? `${open}${close}`
      : pretty
        ? `${open}\n${items.map((item) => inner + item).join(',\n')}\n${indent}${close}`
        : `${open}${items.join(',')}${close}`;
  if (Array.isArray(value))
    return join(
      value.map((item) => serdeJson(item, pretty, inner)),
      '[',
      ']',
    );
  const object = value as Record<string, unknown>;
  const keys = Object.keys(object).sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
  return join(
    keys.map((key) => `${JSON.stringify(key)}:${pretty ? ' ' : ''}${serdeJson(object[key], pretty, inner)}`),
    '{',
    '}',
  );
}
