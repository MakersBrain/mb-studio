// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The flat Studio file, `.mbs.json` (story E3-16): a v6 document in one JSON file, with each resource's bytes inline
 * as `dataBase64` (rule 7 of mb-studio-sdk's `schema/studio-v6.md`). Nothing opens or saves through it until E3-23
 * switches the editor to v6; E5-08 then wraps it as the `mbs-json` format adapter.
 *
 * - `readFlatFile` refuses a file over 16 MiB before reading it; then, from the parsed JSON, an older Studio file (an
 *   object with `version` 4 or 5 and a `coordinateSystem` member, the test of `docs/v6-schema/README.md`, "The team's
 *   Drive files", step 1) and any other JSON without `"format": "makersbrain.studio"`. It sends the rest to
 *   `Engine.validate` as a flat file (E2-40) and resolves with the document `validate` returns, the schema's defaults
 *   filled, but with the file's own numbers (see the function). It rejects with an `EngineError` of
 *   `FLAT_FILE_ERRORS`, whose message quotes nothing of the file; `flatFileErrorText` gives the sentence to show with
 *   the file's name. A rejection of `validate` itself, such as a cancelled call or a stopped worker, passes as it is.
 * - `writeFlatFile` writes the canonical bytes of the document in memory, never the bytes a file was opened from (the
 *   open point of E2-40, decided here). Each resource carries `dataBase64`: its own, or else the bytes of `blobs`,
 *   checked against its SHA-256 and byte length. A file over 16 MiB is refused, as the reader refuses it.
 * - `canonicalDocumentJson` writes the canonical form of a document as it is, with or without `dataBase64`: a
 *   package's `document.json` (E3-18) is that form without `dataBase64`. The form is the one mb-studio-sdk's converter
 *   writes, which its goldens record (row H6, `tools/convert-v5/src/canonical.rs`): every scalar with a schema default
 *   written and every empty optional array or map left out (`model/generated-defaults.ts`, generated from the pinned
 *   schema), keys sorted by code point at every level, and the layout of `JSON.stringify(value, null, 2)` with a
 *   final newline. JavaScript sorts strings by UTF-16 code unit, which differs for keys outside the Basic
 *   Multilingual Plane, and puts integer-like keys first in every object, so the layout is written here, with
 *   `JSON.stringify` for each string and number.
 * - `takeResourceData` moves each resource's `dataBase64` into a `Blob`: the pair the format adapters' `open` returns
 *   (`formats/format-adapter.ts`, `OpenResult`), which `writeFlatFile` takes back.
 */
import { MAX_DOCUMENT_BYTES } from '../engine/document-methods.js';
import type { Engine, EngineCall, EngineError } from '../engine/engine.js';
import { DEFAULTS_ROOT, SCHEMA_DEFAULTS, type DefaultsNode, type DefaultsShape } from '../model/generated-defaults.js';
import type { Resource, Sha256, StudioDocument } from '../model/generated.js';

/** The most bytes a flat file may have: 16 MiB, `MAX_DOCUMENT_BYTES` of `mb_studio_render::model` (E1 question 10). */
export const MAX_FLAT_FILE_BYTES = MAX_DOCUMENT_BYTES;

/** Every code the flat file reader and writer reject with, with its fixed English message. */
export const FLAT_FILE_ERRORS = {
  'format.old_studio_file': 'The file uses an older Studio format and cannot be opened.',
  'format.not_studio_file': 'The file is not a Studio file.',
  'format.invalid_studio_file': 'The file is not a valid Studio document.',
  'format.flat_file_too_large': 'The file is larger than 16 MiB, the limit for a .mbs.json file.',
  'format.resource_data_missing': 'A resource of the design has no bytes to write.',
  'format.resource_data_mismatch': "A resource's bytes do not match its SHA-256 or byte length.",
} as const satisfies Record<string, string>;
export type FlatFileErrorCode = keyof typeof FLAT_FILE_ERRORS;

/** The `EngineError` of a flat file code. */
export function flatFileError(code: FlatFileErrorCode): EngineError {
  return { version: 1, code, message: FLAT_FILE_ERRORS[code] };
}

/** The sentences the editor shows when a flat file does not open (story E3-16, English copy), with the file's name. */
const OPEN_TEXTS: Partial<Record<string, (name: string) => string>> = {
  'format.old_studio_file': (name) => `${name} uses an older Studio format and cannot be opened.`,
  'format.not_studio_file': (name) => `${name} is not a Studio file.`,
  'format.invalid_studio_file': (name) => `${name} is not a valid Studio document.`,
  'format.flat_file_too_large': (name) => `${name} is larger than 16 MiB, the limit for a .mbs.json file.`,
};

/** The sentence to show for a refusal of `readFlatFile`, naming the file; `undefined` for any other error. */
export function flatFileErrorText(error: EngineError, name: string): string | undefined {
  return Object.hasOwn(OPEN_TEXTS, error.code) ? OPEN_TEXTS[error.code]!(name) : undefined;
}

/** What the reader needs of the engine: `validate`, through the worker or in one host. */
export type DocumentValidator = Pick<Engine, 'validate'>;

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value) as unknown;
  return prototype === Object.prototype || prototype === null;
};

/** The runbook's test for an older Studio file: a JSON object with `version` 4 or 5 and a `coordinateSystem`. */
const isOlderStudioFile = (value: unknown) =>
  isPlainObject(value) && (value.version === 4 || value.version === 5) && Object.hasOwn(value, 'coordinateSystem');

/**
 * Reads a flat file: the document `Engine.validate` returns for it, with the schema's defaults filled, each resource's
 * `dataBase64` as the file holds it and the file's numbers. Rejects with an `EngineError` of `FLAT_FILE_ERRORS`, or
 * with the rejection of `validate`.
 */
export async function readFlatFile(
  file: Blob | Uint8Array,
  engine: DocumentValidator,
  call?: EngineCall,
): Promise<StudioDocument> {
  const size = file instanceof Uint8Array ? file.byteLength : file.size;
  if (size > MAX_FLAT_FILE_BYTES) throw flatFileError('format.flat_file_too_large');
  const bytes = file instanceof Uint8Array ? file : new Uint8Array(await file.arrayBuffer());
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    // Not JSON at all: `validate` refuses it too (`document.not_json`), so it is not sent.
    throw flatFileError('format.invalid_studio_file');
  }
  if (isOlderStudioFile(value)) throw flatFileError('format.old_studio_file');
  if (!isPlainObject(value) || value.format !== 'makersbrain.studio') throw flatFileError('format.not_studio_file');
  const result = await engine.validate(bytes, { container: 'flat' }, call);
  if (!result.valid)
    throw flatFileError(
      result.errors.some((error) => error.code === 'document.too_large')
        ? 'format.flat_file_too_large'
        : 'format.invalid_studio_file',
    );
  // The document `validate` returns, with the file's own numbers: the module reads some path coordinates one unit in
  // the last place away from the file's (serde_json without `float_roundtrip`, mb-studio-sdk's
  // `tools/convert-v5/README.md`, "Reading numbers exactly"), and `JSON.parse` reads them exactly, so the writer gives
  // the file's digits back. Everything else is the same value: the bytes passed `validate`, and the defaults are
  // filled as it fills them (tests/flat-file.test.ts compares the two).
  return canonicalDocument(value as unknown as StudioDocument);
}

/**
 * Writes a flat file: the canonical bytes of `document`, each resource with its `dataBase64`, its own or else that
 * of its bytes in `blobs`, which are checked against the resource's SHA-256 and byte length first. Rejects with an
 * `EngineError` of `FLAT_FILE_ERRORS`: a resource with no bytes, bytes that do not match, or a file over 16 MiB; and
 * with the `TypeError` of `canonicalJson` for a value the file cannot hold, such as a string that is not well-formed
 * Unicode, which the reader would refuse.
 */
export async function writeFlatFile(
  document: StudioDocument,
  blobs?: ReadonlyMap<Sha256, Blob | Uint8Array>,
): Promise<Uint8Array> {
  const resources = document.resources ?? [];
  const missing = resources.filter((resource) => resource.dataBase64 === undefined);
  // The base64 alone of the missing bytes may already be too large: refused before any is read or encoded.
  const added = missing.reduce((total, resource) => total + Math.ceil(resource.byteLength / 3) * 4, 0);
  if (added > MAX_FLAT_FILE_BYTES) throw flatFileError('format.flat_file_too_large');
  const filled = missing.length
    ? { ...document, resources: await Promise.all(resources.map((resource) => withData(resource, blobs))) }
    : document;
  const bytes = new TextEncoder().encode(canonicalDocumentJson(filled));
  if (bytes.byteLength > MAX_FLAT_FILE_BYTES) throw flatFileError('format.flat_file_too_large');
  return bytes;
}

async function withData(resource: Resource, blobs: ReadonlyMap<Sha256, Blob | Uint8Array> | undefined) {
  if (resource.dataBase64 !== undefined) return resource;
  const source = blobs?.get(resource.sha256);
  if (source === undefined) throw flatFileError('format.resource_data_missing');
  // A length that does not match is refused before a blob is read.
  const size = source instanceof Uint8Array ? source.byteLength : source.size;
  if (size !== resource.byteLength) throw flatFileError('format.resource_data_mismatch');
  const bytes = source instanceof Uint8Array ? new Uint8Array(source) : new Uint8Array(await source.arrayBuffer());
  if ((await sha256Hex(bytes)) !== resource.sha256) throw flatFileError('format.resource_data_mismatch');
  return { ...resource, dataBase64: encodeBase64(bytes) };
}

/**
 * Moves each resource's `dataBase64` into a `Blob` of its media type, keyed by its SHA-256: the document without
 * resource bytes and the bytes beside it, as a format adapter's `open` returns them. `validate` has checked the bytes
 * of a document `readFlatFile` returns against their hashes and lengths; nothing is checked here.
 */
export function takeResourceData(document: StudioDocument): { document: StudioDocument; blobs: Map<Sha256, Blob> } {
  const blobs = new Map<Sha256, Blob>();
  if (!document.resources) return { document, blobs };
  const resources = document.resources.map(({ dataBase64, ...resource }) => {
    if (dataBase64 !== undefined)
      blobs.set(resource.sha256, new Blob([decodeBase64(dataBase64)], { type: resource.mediaType }));
    return resource;
  });
  return { document: { ...document, resources }, blobs };
}

/** The canonical bytes of `document` as it is, as text: `canonicalJson` of `canonicalDocument`. */
export function canonicalDocumentJson(document: StudioDocument): string {
  return canonicalJson(canonicalDocument(document));
}

/**
 * A copy of `document` in the canonical shape: every scalar with a schema default present, every empty optional
 * array or map and every `undefined` property left out. The values are shared with `document`, which is unchanged.
 */
export function canonicalDocument(document: StudioDocument): StudioDocument {
  return visit(document, DEFAULTS_ROOT) as StudioDocument;
}

function visit(value: unknown, node: DefaultsNode | undefined): unknown {
  if (node === undefined) return value;
  if (typeof node === 'string') return visitShape(value, SCHEMA_DEFAULTS[node]!);
  if ('items' in node) return Array.isArray(value) ? value.map((item) => visit(item, node.items)) : value;
  if (!isPlainObject(value)) return value;
  const tag = value[node.tag];
  return typeof tag === 'string' && Object.hasOwn(node.variants, tag) ? visit(value, node.variants[tag]) : value;
}

const isEmpty = (value: unknown) =>
  Array.isArray(value)
    ? value.length === 0
    : isPlainObject(value) && Object.values(value).every((item) => item === undefined);

function visitShape(value: unknown, shape: DefaultsShape): unknown {
  if (!isPlainObject(value)) return value;
  const entries: [string, unknown][] = [];
  for (const [key, child] of Object.entries(value)) {
    if (child === undefined || (shape.omitEmpty?.includes(key) && isEmpty(child))) continue;
    entries.push([key, visit(child, shape.children?.[key])]);
  }
  for (const [key, fallback] of Object.entries(shape.defaults ?? {}))
    if (!Object.hasOwn(value, key) || value[key] === undefined) entries.push([key, fallback]);
  // `fromEntries` defines each key as its own property, even one named `__proto__`.
  return Object.fromEntries(entries);
}

/**
 * Orders two keys by code point, as their UTF-8 bytes and the converter's `BTreeMap` order them. `<` and the default
 * sort compare UTF-16 code units, where a code point above U+FFFF, which starts with a surrogate (U+D800 to U+DFFF),
 * sorts before U+E000 to U+FFFF.
 */
export function compareCodePoints(a: string, b: string): number {
  const length = Math.min(a.length, b.length);
  for (let index = 0; index < length; index++) {
    const left = a.charCodeAt(index);
    const right = b.charCodeAt(index);
    if (left === right) continue;
    const leftSurrogate = left >= 0xd800 && left <= 0xdfff;
    const rightSurrogate = right >= 0xd800 && right <= 0xdfff;
    if (leftSurrogate !== rightSurrogate) return leftSurrogate ? 1 : -1;
    return left - right;
  }
  return a.length - b.length;
}

/**
 * A JSON value in the canonical layout: `JSON.stringify(value, null, 2)` and a final newline, with every object's
 * keys sorted by code point and `undefined` properties left out. Throws a `TypeError` for anything a Studio file
 * cannot hold: a number that is not finite, a string or key that is not well-formed Unicode, `undefined` in an
 * array, or an object that is not plain.
 */
export function canonicalJson(value: unknown): string {
  return write(value, '') + '\n';
}

/**
 * A surrogate that is not half of a pair: with the `u` flag a pair is one code point, so only a lone one matches.
 * `JSON.stringify` writes it as an escape such as `\ud800`, which the Studio module refuses (a Rust string is
 * well-formed UTF-8), so a file holding one would not open again. `String.prototype.isWellFormed` is ES2024.
 */
const LONE_SURROGATE = /\p{Surrogate}/u;

function writeString(text: string): string {
  if (LONE_SURROGATE.test(text)) throw new TypeError('A Studio document holds well-formed Unicode strings only.');
  return JSON.stringify(text);
}

function write(value: unknown, indent: string): string {
  if (typeof value === 'string') return writeString(value);
  if (value === null || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError('A Studio document holds finite numbers only.');
    return JSON.stringify(value);
  }
  const inner = indent + '  ';
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    const items: string[] = [];
    for (let index = 0; index < value.length; index++) items.push(inner + write(value[index], inner));
    return `[\n${items.join(',\n')}\n${indent}]`;
  }
  if (isPlainObject(value)) {
    const keys = Object.keys(value)
      .filter((key) => value[key] !== undefined)
      .sort(compareCodePoints);
    if (keys.length === 0) return '{}';
    const members = keys.map((key) => `${inner}${writeString(key)}: ${write(value[key], inner)}`);
    return `{\n${members.join(',\n')}\n${indent}}`;
  }
  throw new TypeError(
    `A Studio document holds JSON values only, not ${value === undefined ? 'undefined' : typeof value}.`,
  );
}

function encodeBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  return btoa(binary);
}

function decodeBase64(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

async function sha256Hex(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
}
