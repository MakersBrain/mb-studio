// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The canonical form of a Studio v6 document (story E3-16), which the flat file writer (`formats/flat-file.ts`) and
 * the package writer (`engine/package/writer.ts`, story E3-18) both write: a flat `.mbs.json` file is this form with
 * each resource's `dataBase64`, a package's `document.json` the same form without it. It lives in the model layer, which
 * every other layer may import, because the layer rules keep the engine from importing the formats layer.
 *
 * The form is the one mb-studio-sdk's converter writes, which its goldens record (row H6,
 * `tools/convert-v5/src/canonical.rs`): every scalar with a schema default written and every empty optional array or
 * map left out (`model/generated-defaults.ts`, generated from the pinned schema), keys sorted by code point at every
 * level, and the layout of `JSON.stringify(value, null, 2)` with a final newline. JavaScript sorts strings by UTF-16
 * code unit, which differs for keys outside the Basic Multilingual Plane, and puts integer-like keys first in every
 * object, so the layout is written here, with `JSON.stringify` for each string and number.
 */
import { DEFAULTS_ROOT, SCHEMA_DEFAULTS, type DefaultsNode, type DefaultsShape } from './generated-defaults.js';
import type { StudioDocument } from './generated.js';

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value) as unknown;
  return prototype === Object.prototype || prototype === null;
};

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
