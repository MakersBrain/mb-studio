// SPDX-License-Identifier: AGPL-3.0-or-later
import { readdirSync, readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as studioNode from '@makersbrain/studio-sdk/node';
import { describe, expect, it, vi } from 'vitest';
import { isEngineError, type EngineError, type ValidationResult } from '../src/engine/engine.js';
import { type StudioSdkWasm } from '../src/engine/printer-sdk-adapter.js';
import {
  FLAT_FILE_ERRORS,
  MAX_FLAT_FILE_BYTES,
  canonicalDocument,
  canonicalDocumentJson,
  canonicalJson,
  compareCodePoints,
  flatFileError,
  flatFileErrorText,
  readFlatFile,
  takeResourceData,
  writeFlatFile,
  type DocumentValidator,
  type FlatFileErrorCode,
} from '../src/formats/flat-file.js';
import { DEFAULTS_ROOT, SCHEMA_DEFAULTS, type DefaultsNode } from '../src/model/generated-defaults.js';
import type { StudioDocument } from '../src/model/generated.js';
import { studioMethods } from './helpers/studio-methods.js';

/**
 * Story E3-16: the flat file reader and its canonical writer. The files come from the checkout the linked Studio SDK
 * package is built from, as in engine-validate.test.ts; in CI, the checkout at `.github/studio-sdk-ref`. `validate` is
 * the Studio module's own, in one host (`createLocalEngine`, through `studioMethods`), so the reader sees the results the engine gives.
 */

const require = createRequire(import.meta.url);
const studioSdkRoot = join(dirname(realpathSync(require.resolve('@makersbrain/studio-sdk/node'))), '../../../..');
const studio = studioNode as unknown as StudioSdkWasm;
const engine: DocumentValidator = { validate: studioMethods(studio).engine.validate };
const sdkFile = (path: string) => new Uint8Array(readFileSync(join(studioSdkRoot, path)));
const sdkFiles = (folder: string, pattern: RegExp) =>
  readdirSync(join(studioSdkRoot, folder))
    .filter((name) => pattern.test(name))
    .sort()
    .map((name) => `${folder}/${name}`);
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));

/**
 * The converter's goldens: its 18 corpus documents and the four known files, in its canonical form. When E3-46 moves
 * the corpus to `fixtures/v6/corpus/` and deletes `tools/convert-v5`, these folders follow it.
 */
const GOLDENS = [
  ...sdkFiles('tools/convert-v5/fixtures/expected', /\.mbs\.json$/),
  ...sdkFiles('fixtures/v6/converted', /\.mbs\.json$/),
];
/**
 * The valid v6 fixtures of E1-05, written by hand and not in the canonical form: their keys are in schema order, they
 * leave out the schema defaults the canonical form writes, and `shape-sampler-sheets.json` writes the empty `values`
 * of a `Z` command, which it leaves out.
 */
const VALID = sdkFiles('fixtures/v6/valid', /\.json$/);

async function read(path: string) {
  return readFlatFile(sdkFile(path), engine);
}

/** What `validate` returns for a document value: the document as the Rust types write it, or the errors. */
async function validated(document: unknown): Promise<ValidationResult> {
  return engine.validate(encode(document), { container: 'flat' });
}

/**
 * The module's document with each number that is one unit in the last place from the writer's at the same place
 * replaced by the writer's. The Studio module reads some path coordinates one unit in the last place off
 * (mb-studio-sdk's `tools/convert-v5/README.md`, "Reading numbers exactly"), so its documents are compared with the
 * writer's on everything but those digits.
 */
function adopt(module: unknown, mine: unknown): unknown {
  if (typeof module === 'number')
    return typeof mine === 'number' && Math.abs(module - mine) <= Math.abs(mine) * Number.EPSILON ? mine : module;
  const at = (key: string | number) =>
    typeof mine === 'object' && mine !== null ? (mine as Record<string, unknown>)[key] : undefined;
  if (Array.isArray(module)) return module.map((item, index) => adopt(item, at(index)));
  if (typeof module === 'object' && module !== null)
    return Object.fromEntries(Object.entries(module).map(([key, item]) => [key, adopt(item, at(key))]));
  return module;
}

/** Each pair of numbers that differs between two JSON values of the same shape. */
function numberDifferences(a: unknown, b: unknown, found: [number, number][] = []): [number, number][] {
  if (typeof a === 'number' && typeof b === 'number') {
    if (a !== b) found.push([a, b]);
  } else if (typeof a === 'object' && a !== null && typeof b === 'object' && b !== null)
    for (const key of Object.keys(a))
      numberDifferences((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key], found);
  return found;
}

/** A rejection as an `EngineError`, after checking that it is one. */
async function refusal(promise: Promise<unknown>): Promise<EngineError> {
  const error = await promise.then(
    () => {
      throw new Error('expected a refusal');
    },
    (reason: unknown) => reason,
  );
  expect(isEngineError(error), JSON.stringify(error)).toBe(true);
  return error as EngineError;
}

describe('reading then writing a flat file (E3-16)', () => {
  it('finds every file', () => {
    expect(GOLDENS.filter((path) => path.startsWith('tools/'))).toHaveLength(18);
    expect(GOLDENS.filter((path) => path.startsWith('fixtures/v6/converted/'))).toHaveLength(4);
    expect(VALID).toHaveLength(5);
  });

  it.each(GOLDENS)('gives the bytes of %s exactly', async (path) => {
    const bytes = sdkFile(path);
    const document = await readFlatFile(bytes, engine);
    expect(document).toMatchObject({ format: 'makersbrain.studio', version: 6 });
    expect(text(await writeFlatFile(document))).toBe(text(bytes));
    expect(await writeFlatFile(document)).toEqual(bytes);
  });

  it.each(GOLDENS)('gives the bytes of %s from the document without its data and the blobs', async (path) => {
    const bytes = sdkFile(path);
    const document = await readFlatFile(new Blob([bytes]), engine);
    const split = takeResourceData(document);
    expect(split.document.resources?.every((resource) => resource.dataBase64 === undefined) ?? true).toBe(true);
    expect([...split.blobs.keys()]).toEqual((document.resources ?? []).map((resource) => resource.sha256));
    for (const resource of split.document.resources ?? []) {
      const blob = split.blobs.get(resource.sha256)!;
      expect([blob.size, blob.type]).toEqual([resource.byteLength, resource.mediaType]);
    }
    expect(text(await writeFlatFile(split.document, split.blobs))).toBe(text(bytes));
    // The document read is left as it was.
    expect(text(await writeFlatFile(document))).toBe(text(bytes));
  });

  it.each(VALID)('writes %s in the canonical form, as the Rust types write it', async (path) => {
    const bytes = sdkFile(path);
    const written = await writeFlatFile(await readFlatFile(bytes, engine));
    // Not the fixture's bytes (see VALID): the module's document, defaults filled, in the canonical form.
    expect(text(written)).not.toBe(text(bytes));
    const result = await engine.validate(bytes, { container: 'flat' });
    if (!result.valid) throw new Error(`${path} does not validate`);
    expect(text(written)).toBe(canonicalJson(adopt(result.document, JSON.parse(text(written)))));
    // The canonical bytes read and write back to themselves.
    expect(await writeFlatFile(await readFlatFile(written, engine))).toEqual(written);
  });

  it('reads the document validate returns, with the numbers it reads one unit in the last place off', async () => {
    const differences: Record<string, number> = {};
    for (const path of [...GOLDENS, ...VALID]) {
      const bytes = sdkFile(path);
      const result = await engine.validate(bytes, { container: 'flat' });
      if (!result.valid) throw new Error(`${path} does not validate`);
      const document = await readFlatFile(bytes, engine);
      expect(document, path).toEqual(adopt(result.document, document));
      const found = numberDifferences(document, result.document);
      for (const [mine, module] of found) {
        expect(Math.abs(mine - module), path).toBeLessThanOrEqual(Math.abs(mine) * Number.EPSILON);
        expect(text(bytes)).toContain(String(mine));
      }
      if (found.length) differences[path] = found.length;
    }
    // The 47 numbers of the converter's `tests/exact_read.rs`, all in one corpus file.
    expect(differences).toEqual({ 'tools/convert-v5/fixtures/expected/shapes-drawn.mbs.json': 47 });
  });
});

/** Every object of a document the table reaches, with its shape's name and its path. */
function* shapedObjects(
  value: unknown,
  node: DefaultsNode | undefined,
  path: (string | number)[] = [],
): Generator<{ value: Record<string, unknown>; shape: string; path: (string | number)[] }> {
  if (node === undefined || typeof value !== 'object' || value === null) return;
  if (typeof node === 'string') {
    const object = value as Record<string, unknown>;
    yield { value: object, shape: node, path };
    for (const [key, child] of Object.entries(SCHEMA_DEFAULTS[node]!.children ?? {}))
      yield* shapedObjects(object[key], child, [...path, key]);
  } else if ('items' in node) {
    if (Array.isArray(value))
      for (const [index, item] of value.entries()) yield* shapedObjects(item, node.items, [...path, index]);
  } else {
    const tag = (value as Record<string, unknown>)[node.tag];
    if (typeof tag === 'string' && Object.hasOwn(node.variants, tag))
      yield* shapedObjects(value, node.variants[tag], path);
  }
}

/** Every object and array of a JSON value, with its path. */
function* containers(
  value: unknown,
  path: (string | number)[] = [],
): Generator<{ value: object; path: (string | number)[] }> {
  if (typeof value !== 'object' || value === null) return;
  yield { value, path };
  for (const [key, child] of Object.entries(value))
    yield* containers(child, [...path, Array.isArray(value) ? Number(key) : key]);
}

/** A deep copy of `document` with `change` made to the object at `path`. */
function changed(
  document: StudioDocument,
  path: (string | number)[],
  change: (object: Record<string, unknown>) => void,
): StudioDocument {
  const copy = structuredClone(document) as unknown as Record<string, unknown>;
  change(path.reduce<Record<string, unknown>>((node, key) => node[key] as Record<string, unknown>, copy));
  return copy as unknown as StudioDocument;
}

type ChangeKind = 'removed' | 'emptied' | 'added';
interface Change {
  path: (string | number)[];
  key: string;
  kind: ChangeKind;
  change: (object: Record<string, unknown>) => void;
}

describe('the canonical shape against the Studio module (E3-16)', () => {
  // Each one-member change of each file: where the module still accepts the document, the writer writes what the
  // Rust types write for it. Removing a member proves the defaults of every field the files hold; emptying an array,
  // or adding an empty array or map the table leaves out, proves which ones are left out.
  const accepted = new Set<string>();
  const refused = new Set<string>();
  const counts: Record<ChangeKind, number> = { removed: 0, emptied: 0, added: 0 };

  it.each([...GOLDENS, ...VALID])('writes every accepted change of %s as the Studio module does', async (path) => {
    const document = await read(path);
    const shapes = new Map<string, string>();
    const changes: Change[] = [];
    for (const { value, shape, path: at } of shapedObjects(document, DEFAULTS_ROOT)) {
      shapes.set(at.join('/'), shape);
      for (const key of SCHEMA_DEFAULTS[shape]!.omitEmpty ?? [])
        if (!(key in value))
          changes.push({
            path: at,
            key,
            kind: 'added',
            change: (object) => (object[key] = key === 'extensions' ? {} : []),
          });
    }
    for (const { value, path: at } of containers(document)) {
      if (Array.isArray(value)) continue;
      for (const [key, child] of Object.entries(value)) {
        if (key === 'dataBase64') continue;
        changes.push({ path: at, key, kind: 'removed', change: (object) => delete object[key] });
        if (Array.isArray(child) && child.length)
          changes.push({ path: at, key, kind: 'emptied', change: (object) => (object[key] = []) });
      }
    }
    // One change of each kind per member of each shape, or of each place for an object the table does not reach:
    // the 1,000 path commands of a drawing are one place.
    const seen = new Set<string>();
    for (const { path: at, key, change, kind } of changes) {
      const shape = shapes.get(at.join('/'));
      const place = shape ?? at.map((step) => (typeof step === 'number' ? '*' : step)).join('/');
      if (seen.has(`${kind} ${place} ${key}`)) continue;
      seen.add(`${kind} ${place} ${key}`);
      const variant = changed(document, at, change);
      const result = await validated(variant);
      const entry = `${kind} ${shape}.${key}`;
      if (!result.valid) {
        if (shape) refused.add(entry);
        continue;
      }
      counts[kind]++;
      if (shape) accepted.add(entry);
      const where = `${path} ${kind} /${[...at, key].join('/')}`;
      const mine = canonicalDocumentJson(variant);
      expect(mine, where).toBe(canonicalJson(adopt(result.document, JSON.parse(mine))));
    }
  });

  it('proves every default and every array or map the table leaves out', () => {
    // A default is proved by removing its member. An array or map is proved by emptying or adding it, or else shown
    // to have no empty form the module accepts (its schema asks for at least one item): leaving it out then only
    // turns a document the module refuses into one it accepts.
    const left = (shape: string, key: string) => ['emptied', 'added'].map((kind) => `${kind} ${shape}.${key}`);
    const unproved = Object.entries(SCHEMA_DEFAULTS).flatMap(([shape, { defaults, omitEmpty }]) => [
      ...Object.keys(defaults ?? {})
        .filter((key) => !accepted.has(`removed ${shape}.${key}`))
        .map((key) => `default ${shape}.${key}`),
      ...(omitEmpty ?? [])
        .filter((key) => !left(shape, key).some((entry) => accepted.has(entry) || refused.has(entry)))
        .map((key) => `left out ${shape}.${key}`),
    ]);
    expect(unproved).toEqual([]);
    const neverEmpty = Object.entries(SCHEMA_DEFAULTS).flatMap(([shape, { omitEmpty }]) =>
      (omitEmpty ?? [])
        .filter((key) => !left(shape, key).some((entry) => accepted.has(entry)))
        .map((key) => `${shape}.${key}`),
    );
    expect(neverEmpty.sort()).toEqual(['outputProfile.pages', 'story.frames', 'story.runs']);
    expect(Math.min(...Object.values(counts))).toBeGreaterThan(0);
  });
});

describe('the canonical form (E3-16)', () => {
  it('sorts keys by code point, also outside the Basic Multilingual Plane', () => {
    const above = '\u{10000}';
    const below = '\uff61';
    // UTF-16 code units put the surrogate of U+10000 before U+FF61; code points do not.
    expect([above, below].sort()).toEqual([above, below]);
    expect([above, below].sort(compareCodePoints)).toEqual([below, above]);
    expect(canonicalJson({ [above]: 1, [below]: 2 })).toBe(`{\n  "${below}": 2,\n  "${above}": 1\n}\n`);
    // Integer-like keys come first in every JavaScript object; here they sort as text.
    expect(canonicalJson({ a: 1, 9: 2, 10: 3, B: 4 })).toBe('{\n  "10": 3,\n  "9": 2,\n  "B": 4,\n  "a": 1\n}\n');
    expect(compareCodePoints('a', 'ab')).toBeLessThan(0);
    expect(compareCodePoints('\u{10000}\u{10001}', '\u{10000}\u{10000}')).toBeGreaterThan(0);
  });

  it('sorts the keys of a record as the Studio module does', async () => {
    const document = await read('fixtures/v6/valid/label-thermal.json');
    const keys = ['\u{1d400}', '\uff61', 'a', 'B', '9', '10', 'é'];
    const record = Object.fromEntries(keys.map((key, index) => [key, `value ${index}`]));
    const withRecords = { ...document, data: { ...(document.data ?? { fields: [] }), records: [record] } };
    const raw = studio.validate(encode(withRecords), JSON.stringify({ container: 'flat' }));
    expect(JSON.parse(raw)).toMatchObject({ valid: true });
    // The module's JSON text holds the record's members in its own order.
    const moduleOrder = [...keys].sort((a, b) => raw.indexOf(`"${a}":`) - raw.indexOf(`"${b}":`));
    expect(moduleOrder).toEqual(['10', '9', 'B', 'a', 'é', '\uff61', '\u{1d400}']);
    const written = text(await writeFlatFile(withRecords as StudioDocument));
    expect([...keys].sort((a, b) => written.indexOf(`"${a}":`) - written.indexOf(`"${b}":`))).toEqual(moduleOrder);
  });

  it('writes the layout, strings and numbers as JSON.stringify does', () => {
    const value = {
      empty: { array: [], object: {} },
      numbers: [0, -0, 1, -1.5, 0.000001, 1e-7, 1e21, 123456789012345680000, 0.1 + 0.2, 9007199254740991],
      strings: ['"\\/', '\b\f\n\r\t\u0000\u001f\u007f', '\u2028\u2029', 'é\u{10000}'],
      truth: [true, false, null],
    };
    expect(canonicalJson(value)).toBe(JSON.stringify(value, null, 2) + '\n');
    expect(canonicalJson([])).toBe('[]\n');
    expect(canonicalJson({ gone: undefined, kept: 1 })).toBe('{\n  "kept": 1\n}\n');
  });

  it('refuses what is not JSON', () => {
    for (const value of [Number.NaN, Infinity, [undefined], new Date(0), new Map(), () => 1, 1n])
      expect(() => canonicalJson({ value }), String(value)).toThrow(TypeError);
  });

  it('refuses a string or key that is not well-formed Unicode, which the reader would refuse', async () => {
    const pair = '\u{1d400}';
    for (const lone of ['\ud800', '\udfff', `a${pair[1]}b`, `${pair[0]}z`, `${pair}${pair[0]}`]) {
      for (const value of [{ value: lone }, { [lone]: 1 }, [lone]])
        expect(() => canonicalJson(value), JSON.stringify(value)).toThrow(
          new TypeError('A Studio document holds well-formed Unicode strings only.'),
        );
    }
    const wellFormed = { [pair]: `${pair}\ud83d\ude00\ufffd` };
    expect(canonicalJson(wellFormed)).toBe(JSON.stringify(wellFormed, null, 2) + '\n');

    // JSON.stringify writes a lone surrogate as an escape, which the module refuses: the writer refuses it first.
    const document = await read('fixtures/v6/valid/label-thermal.json');
    const record = { name: 'Label \ud800' };
    const titled = { ...document, title: 'Label \udc00' };
    const keyed = { ...document, data: { ...(document.data ?? { fields: [] }), records: [{ ['\ud800']: 'x' }] } };
    const valued = { ...document, data: { ...(document.data ?? { fields: [] }), records: [record] } };
    for (const variant of [titled, keyed, valued] as StudioDocument[]) {
      expect(text(encode(variant))).toMatch(/\\ud[89a-f][0-9a-f]{2}/);
      expect(await refusal(readFlatFile(encode(variant), engine))).toEqual(flatFileError('format.invalid_studio_file'));
      await expect(writeFlatFile(variant)).rejects.toThrow(TypeError);
    }
  });

  it('fills defaults, leaves out empty optional arrays and maps, and keeps required ones', () => {
    const document = {
      format: 'makersbrain.studio',
      version: 6,
      id: 'doc',
      title: 'Doc',
      createdAt: '2026-12-27T00:00:00Z',
      modifiedAt: '2026-12-27T00:00:00Z',
      display: {},
      pages: [
        {
          id: 'page-1',
          size: { width: 50000, height: 30000 },
          zones: [],
          elements: [
            { type: 'ellipse', id: 'e', transform: { x: 0, y: 0, width: 1000, height: 1000 }, opacity: undefined },
          ],
        },
      ],
      stories: [],
      extensions: {},
      outputs: [{ id: 'out', name: 'Thermal', kind: 'thermal', dpi: 203, colour: { space: 'mono' } }],
      data: { fields: [], records: [] },
    } as unknown as StudioDocument;
    const frozen = structuredClone(document);
    expect(canonicalDocument(document)).toEqual({
      format: 'makersbrain.studio',
      version: 6,
      id: 'doc',
      title: 'Doc',
      createdAt: '2026-12-27T00:00:00Z',
      modifiedAt: '2026-12-27T00:00:00Z',
      display: { unit: 'mm', pxPerInch: 96 },
      pages: [
        {
          id: 'page-1',
          size: { width: 50000, height: 30000 },
          bleed: 0,
          elements: [
            {
              type: 'ellipse',
              id: 'e',
              transform: { x: 0, y: 0, width: 1000, height: 1000, rotation: 0 },
              opacity: 1000,
              visible: true,
              locked: false,
            },
          ],
        },
      ],
      outputs: [{ id: 'out', name: 'Thermal', kind: 'thermal', dpi: 203, colour: { space: 'mono', spots: 'process' } }],
      data: { fields: [], previewRecord: 0 },
    });
    expect(document).toEqual(frozen);
  });
});

describe('refusing what is not a v6 flat file (E3-16)', () => {
  const NAME = 'Label.mbs.json';
  const TEXTS: Record<string, string> = {
    'format.old_studio_file': `${NAME} uses an older Studio format and cannot be opened.`,
    'format.not_studio_file': `${NAME} is not a Studio file.`,
    'format.invalid_studio_file': `${NAME} is not a valid Studio document.`,
    'format.flat_file_too_large': `${NAME} is larger than 16 MiB, the limit for a .mbs.json file.`,
  };
  /** Reads `file` with a `validate` that records its calls, and checks the refusal quotes nothing of the file. */
  async function refused(file: Blob | Uint8Array, code: FlatFileErrorCode, validates = false) {
    const validate = vi.fn(engine.validate);
    const error = await refusal(readFlatFile(file, { validate }));
    expect(error).toEqual(flatFileError(code));
    expect(error).toEqual({ version: 1, code, message: FLAT_FILE_ERRORS[code] });
    expect(flatFileErrorText(error, NAME)).toBe(TEXTS[code]);
    expect(validate).toHaveBeenCalledTimes(validates ? 1 : 0);
  }

  it('refuses every v5 file of the converter corpus as an older format, before validating it', async () => {
    const files = sdkFiles('tools/convert-v5/fixtures/v5', /^[a-z0-9-]+\.mbs\.json$/);
    expect(files).toHaveLength(18);
    for (const path of files) await refused(sdkFile(path), 'format.old_studio_file');
  });

  it('refuses every v4 document of the corpus, as the editor wrote it, as an older format', async () => {
    const files = sdkFiles('tools/convert-v5/fixtures/v5', /\.editor\.json$/);
    expect(files).toHaveLength(18);
    for (const path of files) {
      expect(JSON.parse(text(sdkFile(path)))).toMatchObject({ version: 4, coordinateSystem: expect.anything() });
      await refused(sdkFile(path), 'format.old_studio_file');
    }
  });

  it('refuses a package.json and other JSON as not a Studio file', async () => {
    const packageJson = join(dirname(fileURLToPath(import.meta.url)), '../package.json');
    expect(JSON.parse(readFileSync(packageJson, 'utf8'))).toMatchObject({ name: '@makersbrain/studio-editor' });
    await refused(new Uint8Array(readFileSync(packageJson)), 'format.not_studio_file');
    for (const value of [
      [],
      'makersbrain.studio',
      6,
      null,
      { format: 'makersbrain.label', version: 6 },
      { version: 6 },
    ])
      await refused(encode(value), 'format.not_studio_file');
    // A v6 document that has a coordinate system but version 6 is not an older file: the module decides.
    const document = JSON.parse(text(sdkFile('fixtures/v6/valid/label-thermal.json'))) as Record<string, unknown>;
    await refused(encode({ ...document, coordinateSystem: {} }), 'format.invalid_studio_file', true);
  });

  it('refuses a file over 16 MiB before reading it', async () => {
    const unread = {
      size: MAX_FLAT_FILE_BYTES + 1,
      arrayBuffer: vi.fn(),
      text: vi.fn(),
      slice: vi.fn(),
      stream: vi.fn(),
    } as unknown as Blob;
    await refused(unread, 'format.flat_file_too_large');
    expect(unread.arrayBuffer).not.toHaveBeenCalled();
    expect(unread.text).not.toHaveBeenCalled();
    expect(unread.slice).not.toHaveBeenCalled();
    expect(unread.stream).not.toHaveBeenCalled();
    await refused(new Uint8Array(MAX_FLAT_FILE_BYTES + 1), 'format.flat_file_too_large');
  });

  it('refuses every invalid v6 fixture as not a valid Studio document, through validate', async () => {
    const files = sdkFiles('fixtures/v6/invalid', /\.json$/);
    expect(files.length).toBeGreaterThan(0);
    for (const path of files) await refused(sdkFile(path), 'format.invalid_studio_file', true);
    await refused(
      sdkFile('fixtures/v6/invalid-semantic/flat-resource-without-data.json'),
      'format.invalid_studio_file',
      true,
    );
  });

  it('refuses text that is not JSON without validating it', async () => {
    for (const bytes of [
      new TextEncoder().encode('{"format": "makersbrain.studio",'),
      new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
    ])
      await refused(bytes, 'format.invalid_studio_file');
  });

  it('quotes nothing of a refused file', async () => {
    const marker = 'USERDATA-7f3a';
    const v5 = JSON.parse(text(sdkFile('tools/convert-v5/fixtures/v5/common.mbs.json'))) as Record<string, unknown>;
    const v6 = JSON.parse(text(sdkFile('fixtures/v6/marked/user-data.json'))) as Record<string, unknown>;
    const files = [
      encode({ ...v5, name: marker }),
      encode({ name: marker, version: '1.0.0' }),
      encode({ ...v6, version: 7 }),
      new TextEncoder().encode(`{"${marker}"`),
    ];
    for (const file of files) {
      const error = await refusal(readFlatFile(file, engine));
      expect(JSON.stringify(error)).not.toContain(marker);
      expect(flatFileErrorText(error, NAME)).not.toContain(marker);
    }
  });

  it('passes a rejection of validate on as it is', async () => {
    const cancelled: EngineError = { version: 1, code: 'engine.cancelled', message: 'The call was cancelled.' };
    const validate = vi.fn(async () => {
      throw cancelled;
    });
    const controller = new AbortController();
    const call = { signal: controller.signal };
    await expect(readFlatFile(sdkFile('fixtures/v6/valid/label-thermal.json'), { validate }, call)).rejects.toBe(
      cancelled,
    );
    expect(validate).toHaveBeenCalledWith(expect.any(Uint8Array), { container: 'flat' }, call);
  });

  it('gives no text for an error that is not a refusal of the reader', () => {
    expect(flatFileErrorText(flatFileError('format.resource_data_missing'), NAME)).toBeUndefined();
    expect(flatFileErrorText({ version: 1, code: 'engine.crashed', message: 'x' }, NAME)).toBeUndefined();
    expect(flatFileErrorText({ version: 1, code: 'toString', message: 'x' }, NAME)).toBeUndefined();
  });
});

describe('writing resource bytes into a flat file (E3-16)', () => {
  const productLabel = 'fixtures/v6/converted/product-label.mbs.json';

  it('takes the bytes from blobs or byte arrays, and refuses missing or mismatched bytes', async () => {
    const { document, blobs } = takeResourceData(await read(productLabel));
    const [resource] = document.resources!;
    const bytes = new Uint8Array(await blobs.get(resource.sha256)!.arrayBuffer());
    expect(await writeFlatFile(document, new Map([[resource.sha256, bytes]]))).toEqual(sdkFile(productLabel));

    expect(await refusal(writeFlatFile(document))).toEqual(flatFileError('format.resource_data_missing'));
    expect(await refusal(writeFlatFile(document, new Map()))).toEqual(flatFileError('format.resource_data_missing'));
    const changed = bytes.slice();
    changed[0] ^= 1;
    for (const wrong of [changed, new Blob([changed]), bytes.subarray(1), new Blob([bytes, new Uint8Array(1)])])
      expect(await refusal(writeFlatFile(document, new Map([[resource.sha256, wrong]])))).toEqual(
        flatFileError('format.resource_data_mismatch'),
      );
  });

  it('refuses a blob of the wrong length without reading it', async () => {
    const { document, blobs } = takeResourceData(await read(productLabel));
    const [resource] = document.resources!;
    const right = blobs.get(resource.sha256)!;
    for (const wrong of [right.slice(1), new Blob([right, new Uint8Array(1)])]) {
      const reads = [vi.spyOn(wrong, 'arrayBuffer'), vi.spyOn(wrong, 'bytes'), vi.spyOn(wrong, 'stream')];
      expect(await refusal(writeFlatFile(document, new Map([[resource.sha256, wrong]])))).toEqual(
        flatFileError('format.resource_data_mismatch'),
      );
      for (const spy of reads) expect(spy).not.toHaveBeenCalled();
    }
  });

  it('refuses a file over 16 MiB, before reading the bytes when their base64 alone is too large', async () => {
    const document = await read('fixtures/v6/valid/label-thermal.json');
    const sha256 = 'a'.repeat(64);
    const big = { sha256, mediaType: 'image/png', byteLength: Math.ceil((MAX_FLAT_FILE_BYTES * 3) / 4) + 3 };
    const blob = { arrayBuffer: vi.fn() } as unknown as Blob;
    const withBig = { ...document, resources: [...(document.resources ?? []), big] };
    expect(await refusal(writeFlatFile(withBig, new Map([[sha256, blob]])))).toEqual(
      flatFileError('format.flat_file_too_large'),
    );
    expect(blob.arrayBuffer).not.toHaveBeenCalled();
    const inline = { ...big, byteLength: 1, dataBase64: 'A'.repeat(MAX_FLAT_FILE_BYTES) };
    expect(await refusal(writeFlatFile({ ...document, resources: [inline] }))).toEqual(
      flatFileError('format.flat_file_too_large'),
    );
  });
});
