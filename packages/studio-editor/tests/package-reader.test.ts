// SPDX-License-Identifier: AGPL-3.0-or-later
import * as studioNode from '@makersbrain/studio-sdk/node';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_MERGE_LIMIT,
  DEFAULT_READ_CHUNK,
  DEFAULT_TAIL,
  PACKAGE_LIMITS,
  PACKAGE_NOTICES,
  PACKAGE_REFUSALS,
  PACKAGE_UNSUPPORTED_BROWSER,
  PACKAGE_UNSUPPORTED_BROWSER_MESSAGE,
  PackageError,
  blobSource,
  bytesSource,
  checkDeflateFloor,
  fileHandleSource,
  isPackageError,
  openPackage,
  packageOpenMessage,
  type OpenPackageOptions,
  type OpenedPackage,
  type PackageResource,
  type PackageSource,
  type PackageWireError,
  type StudioSdkWasm,
  type ValidationResult,
} from '../src/engine/index.js';
import { MAX_JSON_DEPTH, parseStrictJson } from '../src/engine/package/json.js';
import { NameSet, equalBytes } from '../src/engine/package/zip.js';
import {
  CRAFTED_OUTCOMES,
  MARKER,
  builtCases,
  differentialCases,
  directoryBoundPackages,
  fnv1a,
  fnvCollisionPackage,
  labelParts,
  longName,
  longNamePackages,
  pagesPackage,
  paddedDocumentPackage,
  type Outcome,
} from './helpers/package/cases.js';
import { contractTables, sdkFolder, sdkText } from './helpers/package/sdk.js';
import { studioMethods } from './helpers/studio-methods.js';

/**
 * Story E3-17: the `.mbs` package reader (`engine/package/`) against mb-studio-sdk's contract at the pin
 * (`schema/studio-package.md`, `tests/package_contract.rs`, read with `git show` as E1-06 reads the schema): the
 * results of the tables `VALID` and `INVALID` over every committed fixture, and of the seven built cases, in eager and
 * lazy mode; the fixed messages; P13's hardening; the seams for the stories that wire the reader (the validator, the
 * sinks of E3-19 and E3-04, the sources of E3-23 and E3-28); the lazy reader's reads; its memory; and the browser
 * floor. `tests/package-differential.test.ts` runs the 3,315 packages of S7's differential test, and
 * `tests/browser/package-reader.spec.ts` the tables in Chromium, Firefox and WebKit.
 *
 * Node's `DecompressionStream` accepts bytes after a final deflate block, so these tests open packages without the
 * browser floor (`checkFloor: false`), and `deflate-trailing-bytes.mbs` is listed and skipped here.
 */

const methods = studioMethods(studioNode as unknown as StudioSdkWasm);
const validate = (json: Uint8Array) => methods.engine.validate(json, { container: 'package' });
/** The fixture Node reads otherwise than the contract and the browsers: its `DecompressionStream` ignores the bytes. */
const NODE_KNOWN = ['deflate-trailing-bytes.mbs'];

type Mode = Pick<OpenPackageOptions, 'mode' | 'localHeaders'>;
const MODES: Mode[] = [
  { mode: 'eager', localHeaders: 'first' },
  { mode: 'lazy', localHeaders: 'first' },
  { mode: 'eager', localHeaders: 'beside' },
  { mode: 'lazy', localHeaders: 'beside' },
];

/** Every report a read made, on the wire, for the check that none repeats the package. */
let reports: PackageWireError[] = [];

/** What the reader gives for a package: in lazy mode, after reading every resource, as the eager mode does at open. */
async function outcome(source: PackageSource | Uint8Array, mode: Mode = MODES[0]): Promise<Outcome> {
  try {
    const opened = await openPackage(source instanceof Uint8Array ? bytesSource(source) : source, {
      validate,
      checkFloor: false,
      ...mode,
    });
    if (mode.mode === 'lazy') await opened.loadResources((opened.document.resources ?? []).map((_, item) => item));
    const notices = await opened.notices();
    reports.push(...notices);
    return {
      accepted: true,
      notices: notices.map((notice) => ({ code: notice.code, item: notice.details?.item ?? null })),
    };
  } catch (error) {
    if (!isPackageError(error)) throw error;
    reports.push(error.wire());
    return { accepted: false, code: error.code, item: error.details?.item ?? null };
  }
}

const RESOURCE_CODES = [
  'package.data_base64',
  'package.missing_resource',
  'package.resource_length',
  'package.resource_hash',
];
/** Each report as the contract writes it: its code's message, `details` of `item` and `field` only, nothing else. */
function expectSafeReports() {
  for (const report of reports) {
    const text = JSON.stringify(report);
    expect(text).not.toContain(MARKER);
    expect(Object.keys(report).sort()).toEqual(
      report.details ? ['code', 'details', 'message', 'version'] : ['code', 'message', 'version'],
    );
    expect(report.message).toBe(
      PACKAGE_REFUSALS[report.code as keyof typeof PACKAGE_REFUSALS] ??
        PACKAGE_NOTICES[report.code as keyof typeof PACKAGE_NOTICES],
    );
    if (report.details) {
      expect(Number.isInteger(report.details.item)).toBe(true);
      expect(report.details.field).toBe(RESOURCE_CODES.includes(report.code) ? 'resources' : undefined);
    }
  }
  reports = [];
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the contract tables', () => {
  const tables = contractTables();
  const files = { valid: sdkFolder('fixtures/package/valid'), invalid: sdkFolder('fixtures/package/invalid') };
  const bytesOf = (kind: 'valid' | 'invalid', file: string) => files[kind].find(([name]) => name === file)![1];

  it('cover every committed fixture, and the codes are the contract table of codes', () => {
    expect(tables.valid.map((row) => row.file).sort()).toEqual(files.valid.map(([name]) => name));
    expect(tables.invalid.map((row) => row.file).sort()).toEqual(files.invalid.map(([name]) => name));
    expect(files.valid).toHaveLength(15);
    expect(files.invalid).toHaveLength(68);
    // "Errors and notices" of studio-package.md: code, kind, rules, message.
    const rows = [
      ...sdkText('schema/studio-package.md').matchAll(
        /^\| `(package\.[a-z0-9_]+)` \| (refusal|notice) \| [^|]+ \| (.+) \|$/gm,
      ),
    ];
    expect(rows.filter((row) => row[2] === 'refusal').map((row) => [row[1], row[3]])).toEqual(
      Object.entries(PACKAGE_REFUSALS),
    );
    expect(rows.filter((row) => row[2] === 'notice').map((row) => [row[1], row[3]])).toEqual(
      Object.entries(PACKAGE_NOTICES),
    );
  });

  describe.each(MODES)('$mode, local headers $localHeaders', (mode) => {
    it.each(tables.valid.map((row) => [row.file, row] as const))(
      'accepts valid/%s with its notices',
      async (file, row) => {
        expect(await outcome(bytesOf('valid', file), mode)).toEqual({ accepted: true, notices: row.notices });
        expectSafeReports();
      },
    );
    it.each(tables.invalid.map((row) => [row.file, row] as const))(
      'refuses invalid/%s with its code',
      async (file, row) => {
        if (NODE_KNOWN.includes(file)) return;
        expect(await outcome(bytesOf('invalid', file), mode)).toEqual({
          accepted: false,
          code: row.code,
          item: row.item,
        });
        expectSafeReports();
      },
    );
  });

  it.skip.each(NODE_KNOWN)(
    'refuses invalid/%s (Node: its DecompressionStream accepts the trailing bytes)',
    () => undefined,
  );
});

describe('the built cases', () => {
  const tables = contractTables();
  const cases = builtCases();
  /** A file of `size` zero bytes, read without holding them. */
  const zeros = (size: number): PackageSource => ({ size, read: async (_offset, length) => new Uint8Array(length) });

  it('are the contract table BUILT', () => {
    expect(tables.built.map((row) => row.test).sort()).toEqual(Object.keys(cases).sort());
    expect(tables.built).toHaveLength(7);
  });
  it.each(tables.built.map((row) => [row.test, row] as const))('%s', async (test, row) => {
    const codes = new Set<string>();
    for (const item of cases[test]) {
      const got = await outcome(item.bytes ?? zeros(item.size!));
      expect(got, item.name).toEqual(item.outcome);
      if (got.accepted) for (const notice of got.notices) codes.add(notice.code);
      else codes.add(got.code);
    }
    expect([...codes].sort()).toEqual([...row.codes].sort());
    expectSafeReports();
  });
  it('reads the 50 MiB resource of resource_size_limit whole', async () => {
    const at = cases.resource_size_limit.find((item) => item.name === 'built-resource-size-at-limit')!;
    const opened = await openPackage(bytesSource(at.bytes!), { validate, checkFloor: false });
    const item = opened.document.resources!.length - 1;
    expect((await opened.readResource(item)).length).toBe(PACKAGE_LIMITS.resource);
  });
});

describe('reports', () => {
  it('are the safe wire error: a code, its fixed message, and details of item and field', () => {
    expect(new PackageError('package.malformed').wire()).toEqual({
      version: 1,
      code: 'package.malformed',
      message: 'The package is not a readable zip file.',
    });
    expect(new PackageError('package.crc_mismatch', 4).wire().details).toEqual({ item: 4 });
    expect(new PackageError('package.resource_hash', 0).wire().details).toEqual({ item: 0, field: 'resources' });
    expect(new PackageError('package.malformed')).toBeInstanceOf(Error);
  });
  it("say which file did not open, in the story's English copy", () => {
    expect(packageOpenMessage('label.mbs', { code: 'package.zip64' })).toBe(
      'Could not open label.mbs: The package uses ZIP64, which Studio packages never need.',
    );
    expect(packageOpenMessage('label.mbs', { code: PACKAGE_UNSUPPORTED_BROWSER })).toBe(
      'This browser cannot open Studio designs (.mbs) safely. Update it, or open a .mbs.json file.',
    );
  });
});

describe("P13's reading of JSON", () => {
  const json = (text: string) => parseStrictJson(new TextEncoder().encode(text));

  it('refuses on the raw text what JSON.parse would drop: a lone surrogate or 1e400 in a repeated member', () => {
    expect(json('{"z": "\\ud800", "z": 1}')).toBeUndefined();
    expect(json('{"z": "\\udc00", "z": 1}')).toBeUndefined();
    expect(json('{"z": "\\ud800\\u0041", "z": 1}')).toBeUndefined();
    expect(json('{"z": 1e400, "z": 1}')).toBeUndefined();
    expect(json('{"z": -1e400}')).toBeUndefined();
    expect(json('{"z": "\\ud83d\\ude00"}')).toEqual({ z: '\u{1f600}' });
    // Underflow is a finite number, as serde_json reads it; a dropped unsafe integer is not in the value.
    expect(json('{"z": 1e-400, "z": 1}')).toEqual({ z: 1 });
    expect(json('{"z": 9007199254740993, "z": 1}')).toEqual({ z: 1 });
  });
  it('refuses integers past 2^53 - 1 in the value, and reads 6.0 as 6', () => {
    expect(json('{"z": 9007199254740993}')).toBeUndefined();
    expect(json('{"z": 9007199254740992.5}')).toBeUndefined();
    expect(json('{"z": -9007199254740991}')).toEqual({ z: -9007199254740991 });
    expect(json('{"z": 6.0}')).toEqual({ z: 6 });
    expect(json('{"z": 0.5}')).toEqual({ z: 0.5 });
  });
  it('refuses nesting of 128 levels or more without overflowing the stack', () => {
    const nested = (levels: number) => `${'['.repeat(levels)}${']'.repeat(levels)}`;
    expect(MAX_JSON_DEPTH).toBe(127);
    expect(json(nested(127))).toBeDefined();
    expect(json(nested(128))).toBeUndefined();
    expect(json(nested(100_000))).toBeUndefined();
    expect(json(`{"a": "${'['.repeat(500)}"}`)).toEqual({ a: '['.repeat(500) });
  });
  it('refuses a byte-order mark and bytes that are not UTF-8', () => {
    expect(parseStrictJson(Uint8Array.of(0xef, 0xbb, 0xbf, 0x7b, 0x7d))).toBeUndefined();
    expect(parseStrictJson(Uint8Array.of(0x22, 0xff, 0x22))).toBeUndefined();
    expect(json('{"a": 1, "a": 2}')).toEqual({ a: 2 });
  });

  it('gives the crafted packages of S7 their codes, a package error and never a RangeError', async () => {
    const seen: string[] = [];
    for (const item of differentialCases()) {
      if (!item.name.startsWith('crafted-')) {
        if (seen.length) break;
        continue;
      }
      seen.push(item.name);
      for (const mode of MODES) expect(await outcome(item.bytes, mode), item.name).toEqual(CRAFTED_OUTCOMES[item.name]);
    }
    expect(seen.sort()).toEqual(Object.keys(CRAFTED_OUTCOMES).sort());
    expectSafeReports();
  });
});

/** A source that records every read. */
function counting(bytes: Uint8Array) {
  const source = bytesSource(bytes);
  const reads: [number, number][] = [];
  return {
    reads,
    source: {
      size: source.size,
      read(offset: number, length: number) {
        reads.push([offset, length]);
        return source.read(offset, length);
      },
    } satisfies PackageSource,
  };
}

describe('the seams for the stories that wire the reader', () => {
  const labelBytes = () => sdkFolder('fixtures/package/valid').find(([name]) => name === 'label-thermal.mbs')![1];

  it("hand document.json's bytes to the validator, and open the document it returns", async () => {
    const seen: Uint8Array[] = [];
    const document = { marker: 'the validator' } as unknown as ValidationResult & { valid: true };
    const opened = await openPackage(bytesSource(labelBytes()), {
      validate: (json) => {
        seen.push(json.slice());
        return { valid: true, document: document as never };
      },
      checkFloor: false,
    });
    expect(new TextDecoder().decode(seen[0])).toBe(new TextDecoder().decode(labelParts().document));
    expect(opened.document).toBe(document);
  });
  it('refuse a document the validator refuses as document_invalid, and do not validate one with dataBase64', async () => {
    await expect(
      openPackage(bytesSource(labelBytes()), {
        validate: () => ({ valid: false, errors: [] }),
        checkFloor: false,
      }),
    ).rejects.toMatchObject({ code: 'package.document_invalid' });
    const withData = sdkFolder('fixtures/package/invalid').find(([name]) => name === 'document-data-base64.mbs')![1];
    const validator = vi.fn(validate);
    await expect(openPackage(bytesSource(withData), { validate: validator, checkFloor: false })).rejects.toMatchObject({
      code: 'package.data_base64',
      details: { item: 0, field: 'resources' },
    });
    expect(validator).not.toHaveBeenCalled();
  });

  /** The calls of both sinks: `[sink, item, sha256, byteLength]`. */
  function sinks() {
    const calls: [string, number, string, number][] = [];
    const record = (sink: string) => async (resource: PackageResource, bytes: Uint8Array) => {
      expect(bytes.length).toBe(resource.byteLength);
      calls.push([sink, resource.item, resource.sha256, bytes.length]);
    };
    return { calls, sinks: { putBlob: record('blob'), putResource: record('engine') } };
  }

  it('eager: every resource goes to the blob store at open, none to the engine', async () => {
    const { calls, sinks: given } = sinks();
    const { bytes, document } = pagesPackage(3, 1000);
    await openPackage(bytesSource(bytes), { validate, checkFloor: false, mode: 'eager', sinks: given });
    expect(calls).toEqual(
      document.resources.map((resource, item) => ['blob', item, resource.sha256, resource.byteLength]),
    );
  });
  it('lazy: the first page goes to both sinks at open, then each page loaded, and readResource to neither', async () => {
    const { calls, sinks: given } = sinks();
    const { bytes, document } = pagesPackage(3, 1000);
    const opened = await openPackage(bytesSource(bytes), {
      validate,
      checkFloor: false,
      firstPage: 0,
      sinks: given,
    });
    const at = (item: number): [string, number, string, number][] => [
      ['blob', item, document.resources[item].sha256, document.resources[item].byteLength],
      ['engine', item, document.resources[item].sha256, document.resources[item].byteLength],
    ];
    // The label's logo (0) and the first image (1) are on the first page, in the order of their data in the file.
    const first = opened.pageResources(0);
    const position = (item: number) =>
      opened.entries().find((entry) => entry.hash === document.resources[item].sha256)!.dataStart;
    expect([...first].sort()).toEqual([0, 1]);
    expect(position(first[0])).toBeLessThan(position(first[1]));
    expect(calls).toEqual(first.flatMap(at));
    calls.length = 0;
    await opened.loadPage(2);
    expect(calls).toEqual(at(3));
    calls.length = 0;
    expect((await opened.readResource(2)).length).toBe(1000);
    expect(calls).toEqual([]);
    expect(
      opened
        .entries()
        .filter((entry) => entry.checked)
        .map((entry) => entry.hash)
        .sort(),
    ).toEqual([0, 1, 2, 3].map((item) => document.resources[item].sha256).sort());
  });
  it('lazy: a resource refusal of P15 comes when its page is loaded', async () => {
    const hash = sdkFolder('fixtures/package/invalid').find(([name]) => name === 'resource-hash.mbs')![1];
    const opened = await openPackage(bytesSource(hash), { validate, checkFloor: false });
    await expect(opened.loadPage(0)).rejects.toMatchObject({
      code: 'package.resource_hash',
      details: { item: 0, field: 'resources' },
    });
    await expect(openPackage(bytesSource(hash), { validate, checkFloor: false, firstPage: 0 })).rejects.toMatchObject({
      code: 'package.resource_hash',
    });
  });
  it('fail the call whose sink rejects, with its error', async () => {
    const full = new Error('The blob store is full.');
    const opened = await openPackage(bytesSource(labelBytes()), {
      validate,
      checkFloor: false,
      sinks: { putBlob: () => Promise.reject(full) },
    });
    await expect(opened.loadPage(0)).rejects.toBe(full);
  });
  it('give each resource in a buffer of its own, which putResource may detach, whatever the source', async () => {
    const { bytes } = pagesPackage(3, 100_000);
    const before = bytes.slice();
    const seen: number[] = [];
    const opened = await openPackage(bytesSource(bytes), {
      validate,
      checkFloor: false,
      firstPage: 0,
      sinks: {
        putResource: (resource, data) => {
          expect(data.byteOffset).toBe(0);
          expect(data.byteLength).toBe(data.buffer.byteLength);
          // The engine worker's store takes the bytes: their buffer is detached.
          structuredClone(data.buffer, { transfer: [data.buffer as ArrayBuffer] });
          expect(data.byteLength).toBe(0);
          seen.push(resource.item);
        },
      },
    });
    for (let page = 1; page < opened.document.pages.length; page++) await opened.loadPage(page);
    expect(seen.length).toBeGreaterThan(3);
    expect(bytes).toEqual(before);
  });
  it("give each entry's place, role and size for a writer", async () => {
    const opened = await openPackage(bytesSource(labelBytes()), { validate, checkFloor: false });
    const entries = opened.entries();
    expect(entries.map((entry) => entry.role)).toEqual(['mimetype', 'document', 'meta', 'thumbnail', 'resource']);
    expect(entries[0]).toMatchObject({ index: 0, method: 0, localOffset: 0, dataStart: 38, end: 76, size: 38 });
    for (let i = 1; i < entries.length; i++) expect(entries[i].localOffset).toBe(entries[i - 1].end);
    expect(entries[4].hash).toBe(labelParts().resources[0][0]);
    expect(entries.every((entry) => !entry.checked)).toBe(true);
  });
});

describe('sources', () => {
  const labelBytes = () => sdkFolder('fixtures/package/valid').find(([name]) => name === 'label-thermal.mbs')![1];

  it('read a File or Blob in slices', async () => {
    const file = new File([labelBytes() as Uint8Array<ArrayBuffer>], 'label.mbs');
    const source = blobSource(file);
    expect(source.blob).toBe(file);
    expect(await source.read(0, 8)).toEqual(labelBytes().subarray(0, 8));
    expect(await outcome(source)).toEqual({ accepted: true, notices: [] });
  });
  it("reject with the source's own error when a read fails, as an old File does after a save", async () => {
    const stale = new DOMException('The requested file could not be read.', 'NotReadableError');
    const source: PackageSource = { size: labelBytes().length, read: () => Promise.reject(stale) };
    await expect(openPackage(source, { validate, checkFloor: false })).rejects.toBe(stale);
    // The caller opens the handle's new file.
    let file = new File([new Uint8Array(10)], 'label.mbs');
    const handle = { getFile: async () => file };
    file = new File([labelBytes() as Uint8Array<ArrayBuffer>], 'label.mbs');
    expect(await outcome(await fileHandleSource(handle))).toEqual({ accepted: true, notices: [] });
  });
  it('refuse a short read as an error of the source, not of the package', async () => {
    const bytes = labelBytes();
    const source: PackageSource = {
      size: bytes.length,
      read: async (offset, length) => bytes.slice(offset, offset + length - 1),
    };
    await expect(openPackage(source, { validate, checkFloor: false })).rejects.toBeInstanceOf(RangeError);
  });
});

describe('the lazy reader', () => {
  const { bytes, document } = pagesPackage();
  /** Where each resource entry's data lies, by index in the document's resources. */
  const dataRanges = async () => {
    const opened = await openPackage(bytesSource(bytes), { validate, checkFloor: false });
    return document.resources.map((resource) => {
      const entry = opened.entries().find((item) => item.hash === resource.sha256)!;
      return [entry.dataStart, entry.dataStart + entry.compressed] as const;
    });
  };
  const touched = (reads: [number, number][], ranges: (readonly [number, number])[]) =>
    ranges.flatMap(([start, end], item) =>
      reads.some(([offset, length]) => offset < end && offset + length > start) ? [item] : [],
    );

  it('opens 20 pages and 50 MB of images without reading a resource entry, then reads only what a page needs', async () => {
    expect(document.pages).toHaveLength(20);
    expect(bytes.length).toBeGreaterThan(50_000_000);
    const ranges = await dataRanges();
    const { reads, source } = counting(bytes);
    const opened = await openPackage(source, { validate, checkFloor: false });
    expect(touched(reads, ranges)).toEqual([]);
    // The tail, the central directory, step 5's local headers and the first entries' data, in a handful of reads.
    expect(reads.length).toBeLessThanOrEqual(25);
    expect(reads.reduce((sum, [, length]) => sum + length, 0)).toBeLessThan(200_000);
    reads.length = 0;
    await opened.loadPage(7);
    // The eighth page holds the eighth image, after the label's logo.
    expect(opened.pageResources(7)).toEqual([8]);
    expect(touched(reads, ranges)).toEqual([8]);
  });
  it("with a first page, reads that page's resources and no other at open", async () => {
    const ranges = await dataRanges();
    const { reads, source } = counting(bytes);
    const opened = await openPackage(source, { validate, checkFloor: false, firstPage: 0, localHeaders: 'beside' });
    expect(touched(reads, ranges)).toEqual([...opened.pageResources(0)].sort((a, b) => a - b));
  });
  it('reads a small package in one read when the head reaches the tail', async () => {
    const label = sdkFolder('fixtures/package/valid').find(([name]) => name === 'label-thermal.mbs')![1];
    const { reads, source } = counting(label);
    const opened = await openPackage(source, { validate, checkFloor: false, head: 64 * 1024 });
    expect(reads).toEqual([[0, label.length]]);
    // The resource is read again: the reader keeps no byte once the package is open.
    await opened.loadPage(0);
    const logo = opened.entries()[4];
    expect(reads.slice(1)).toEqual([[logo.dataStart, logo.compressed]]);
  });
  it('merges the reads of local headers that lie within 64 KiB', async () => {
    const many = builtCases().entry_count_limit[0].bytes!;
    const merged = counting(many);
    await openPackage(merged.source, { validate, checkFloor: false });
    const single = counting(many);
    await openPackage(single.source, { validate, checkFloor: false, mergeGap: 0, tail: 22 });
    expect(merged.reads.length).toBeLessThan(10);
    expect(single.reads.length).toBeGreaterThan(1_000);
  });
});

describe('memory', () => {
  /** What the reader holds after the open: bytes read, and views of entry names. */
  const held = (opened: OpenedPackage) => {
    const reader = opened as unknown as { cache: { held: number }; entryList: { name?: Uint8Array }[] };
    return { bytes: reader.cache.held, names: reader.entryList.filter((entry) => entry.name).length };
  };
  const files = longNamePackages();

  it('keys a short name by its bytes and a long one by its SHA-256', async () => {
    const names = new NameSet();
    for (let index = 0; index < 1_004; index++) expect(await names.add(longName(index))).toBe(true);
    expect(await names.add(longName(17))).toBe(false);
    expect(Math.max(...names.keys().map((key) => key.length))).toBe(65);
    const short = new TextEncoder().encode('resources/' + 'a'.repeat(64));
    expect(await names.add(short)).toBe(true);
    expect(await names.add(short.slice())).toBe(false);
    expect(names.keys()).toContain('n' + 'resources/' + 'a'.repeat(64));
  });
  it('refuses 1,004 long names that share one FNV-1a hash within a few seconds', async () => {
    const started = performance.now();
    const refused = fnvCollisionPackage();
    const built = performance.now() - started;
    // The names are different and share one hash, as the review built them.
    const view = new DataView(refused.buffer);
    const first = refused.subarray(46, 46 + 65_535);
    const second = refused.subarray(46 * 2 + 65_535, 46 * 2 + 65_535 * 2);
    expect(view.getUint32(0, true)).toBe(0x02014b50);
    expect(equalBytes(first, second)).toBe(false);
    expect(fnv1a(first)).toBe(fnv1a(second));
    const opened = performance.now();
    expect(await outcome(refused)).toEqual({ accepted: false, code: 'package.malformed', item: null });
    const elapsed = performance.now() - opened;
    // The reference reader takes 0.13 s, the reader 0.2 s on a desktop; FNV-1a keys took 55 s.
    expect(elapsed, `built in ${Math.round(built)} ms, refused in ${Math.round(elapsed)} ms`).toBeLessThan(5_000);
  });
  it('reads a long deflate stream in pieces of 1 MiB, never whole', async () => {
    // 20 MB of empty stored blocks before document.json's deflate stream, which the reference reader accepts.
    const padded = paddedDocumentPackage();
    const { reads, source } = counting(padded);
    const opened = await openPackage(source, { validate, checkFloor: false, mode: 'eager' });
    expect(await opened.notices()).toEqual([]);
    expect(reads.reduce((sum, [, length]) => sum + length, 0)).toBeGreaterThan(20_000_000);
    expect(Math.max(...reads.map(([, length]) => length))).toBeLessThanOrEqual(DEFAULT_READ_CHUNK);
  });
  it('refuses a central directory too short or too long for its entries before reading it', async () => {
    const { short, long } = directoryBoundPackages();
    expect(await outcome(short)).toEqual({ accepted: false, code: 'package.malformed', item: null });
    const { reads, source } = counting(long);
    expect(await outcome(source)).toEqual({ accepted: false, code: 'package.malformed', item: null });
    // The tail alone: the 196,652 bytes the end record claims for one entry's record are never read.
    expect(reads).toEqual([[long.length - DEFAULT_TAIL, DEFAULT_TAIL]]);
  });
  it('loads resources in reads of at most 8 MiB, each dropped once its resources are handed on', async () => {
    const { bytes, document } = pagesPackage();
    const { reads, source } = counting(bytes);
    let most = 0;
    const opened = await openPackage(source, {
      validate,
      checkFloor: false,
      sinks: {
        putBlob: () => {
          most = Math.max(most, held(opened).bytes);
        },
      },
    });
    // In the document's order, which is not the file's (the resources are written by hash), about one read each.
    const items = document.resources.map((_, item) => item);
    reads.length = 0;
    await opened.loadResources(items);
    expect(reads.length).toBeGreaterThan(items.length / 2);
    expect(reads.length).toBeLessThanOrEqual(items.length);
    // In the file's order, 50 MB of images merged three at a time.
    const position = (item: number) =>
      opened.entries().find((entry) => entry.hash === document.resources[item].sha256)!.dataStart;
    reads.length = 0;
    await opened.loadResources([...items].sort((a, b) => position(a) - position(b)));
    expect(reads.length).toBeGreaterThanOrEqual(7);
    expect(reads.length).toBeLessThanOrEqual(10);
    expect(Math.max(...reads.map(([, length]) => length))).toBeLessThanOrEqual(DEFAULT_MERGE_LIMIT);
    // The reader never held more than one merged read, and holds nothing after.
    expect(most).toBeLessThanOrEqual(DEFAULT_MERGE_LIMIT);
    expect(held(opened).bytes).toBe(0);
    // In eager mode each resource is read in pieces of at most 1 MiB.
    const eager = counting(bytes);
    await openPackage(eager.source, { validate, checkFloor: false, mode: 'eager' });
    expect(Math.max(...eager.reads.map(([, length]) => length))).toBeLessThanOrEqual(DEFAULT_READ_CHUNK);
  });
  it('refuses the long-name file of S7 (1,004 directory entries, nothing else) as malformed', async () => {
    expect(files.refused.length).toBeGreaterThan(65_000_000);
    expect(await outcome(files.refused)).toEqual({ accepted: false, code: 'package.malformed', item: null });
    expectSafeReports();
  });
  it('holds no byte and no name once a package is open, and no resource once it is read', async () => {
    const label = sdkFolder('fixtures/package/valid').find(([name]) => name === 'label-thermal.mbs')![1];
    for (const source of [pagesPackage(3, 100_000).bytes, label]) {
      const opened = await openPackage(bytesSource(source), { validate, checkFloor: false, firstPage: 0 });
      expect(held(opened)).toEqual({ bytes: 0, names: 0 });
      await opened.loadPage(opened.document.pages.length - 1);
      await opened.notices();
      expect(held(opened)).toEqual({ bytes: 0, names: 0 });
    }
    // 999 unknown entries with long names: the directory alone is 65 MB.
    expect(files.valid.length).toBeGreaterThan(130_000_000);
    const opened = await openPackage(bytesSource(files.valid), { validate, checkFloor: false });
    expect(held(opened)).toEqual({ bytes: 0, names: 0 });
    expect(await opened.notices()).toHaveLength(999);
  });
});

describe('the browser floor', () => {
  /** A DecompressionStream that gives "Studio" for the probe, and with a byte after the final block errors or not. */
  const fake = (strict: boolean) =>
    class {
      readable: ReadableStream<Uint8Array>;
      writable: WritableStream<Uint8Array>;
      constructor() {
        let length = 0;
        const stream = new TransformStream<Uint8Array, Uint8Array>({
          transform(chunk) {
            length += chunk.length;
          },
          flush(controller) {
            if (length === 12 && strict) controller.error(new TypeError('Junk found after end of compressed data.'));
            else controller.enqueue(new TextEncoder().encode('Studio'));
          },
        });
        this.readable = stream.readable;
        this.writable = stream.writable;
      }
    };
  const label = () => sdkFolder('fixtures/package/valid').find(([name]) => name === 'label-thermal.mbs')![1];

  it('holds where DecompressionStream refuses bytes after the final block', async () => {
    vi.stubGlobal('DecompressionStream', fake(true));
    expect(await checkDeflateFloor()).toBe(true);
  });
  it.each([
    ['accepts bytes after the final block', fake(false)],
    ['is missing', undefined],
  ])('refuses to open packages where DecompressionStream %s, with its message', async (_, stream) => {
    vi.stubGlobal('DecompressionStream', stream);
    expect(await checkDeflateFloor()).toBe(false);
    const refusal = openPackage(bytesSource(label()), { validate });
    await expect(refusal).rejects.toMatchObject({
      code: PACKAGE_UNSUPPORTED_BROWSER,
      message: PACKAGE_UNSUPPORTED_BROWSER_MESSAGE,
    });
    await expect(refusal).rejects.toBeInstanceOf(PackageError);
  });
});
