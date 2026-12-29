// SPDX-License-Identifier: AGPL-3.0-or-later
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as studioNode from '@makersbrain/studio-sdk/node';
import { describe, expect, it } from 'vitest';
import {
  PACKAGE_GENERATOR_NAME,
  PACKAGE_LIMITS,
  PACKAGE_MIMETYPE,
  PACKAGE_WRITE_ERRORS,
  blobSource,
  bytesSource,
  isPackageError,
  openPackage,
  openedPackageResources,
  packageDocumentJson,
  packageMetaJson,
  writePackage,
  type BlobPackageSource,
  type OpenPackageOptions,
  type PackageResourceSources,
  type PackageSinks,
  type StudioSdkWasm,
  type WritePackageInput,
  type WrittenPackage,
} from '../src/engine/index.js';
import { isEngineError } from '../src/engine/engine.js';
import {
  deflateRaw,
  readZipDirectory,
  readZipEntry,
  writeZip,
  zipArchiveSize,
  zipSource,
  ZipFormatError,
} from '../src/engine/zip/archive.js';
import { crc32 } from '../src/engine/zip/crc32.js';
import { FLAT_FILE_ERRORS, readFlatFile } from '../src/formats/flat-file.js';
import type { Resource, StudioDocument } from '../src/model/generated.js';
import { sha256Hex } from './helpers/package/fixtures.js';
import { sdkFile } from './helpers/package/sdk.js';
import { checkWriterRules } from './helpers/package/writer-rules.js';
import { png } from './helpers/package/zip-writer.js';
import { studioMethods } from './helpers/studio-methods.js';

/**
 * Story E3-18: the `.mbs` package writer (`engine/package/writer.ts`) and the generic zip module under it
 * (`engine/zip/archive.ts`), against P19 of mb-studio-sdk's contract at the pin. The packages the writer makes of the
 * flat fixtures `label-thermal.json` and `leaflet-a5.json` keep the writer rules (a port of `check_writer_rules`) and
 * are read back by the eager reader of E3-17 with no notice; a document written then read gives the same
 * `document.json` and resource bytes; a package opened lazily, changed in its title and saved keeps every resource,
 * copied as slices of the opened file without being read again once checked; a document of 10,000 near-identical
 * elements keeps `document.json` stored; and a package with a resource corrupted on disk refuses the save with that
 * resource's refusal. `tests/browser/package-writer.spec.ts` writes and reads in the browsers.
 *
 * `MB_PACKAGE_WRITER_DIR=<folder>` also writes the packages these tests make to a folder, for mb-studio-sdk's
 * reference reader to read (`tests/package_folder.rs`, or `scripts/package-reference.sh <folder>` at a pin without it),
 * as the story's reference run does.
 */

const methods = studioMethods(studioNode as unknown as StudioSdkWasm);
const validate = (json: Uint8Array) => methods.engine.validate(json, { container: 'package' });
const engine = { validate: methods.engine.validate };
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const VERSION = '0.1.0-test';

/** Writes `bytes` to the reference run's folder, when one is named. */
function keep(name: string, bytes: Uint8Array) {
  const folder = process.env.MB_PACKAGE_WRITER_DIR;
  if (!folder) return;
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, `${name}.mbs`), bytes);
}

const bytesOf = async (written: WrittenPackage) => new Uint8Array(await written.blob.arrayBuffer());

/** A flat v6 fixture of the pinned SDK, as the flat file reader of E3-16 reads it: resources with `dataBase64`. */
const fixture = (name: string) => readFlatFile(sdkFile(`fixtures/v6/valid/${name}.json`), engine);

/** The resources' bytes, from their `dataBase64`, by SHA-256. */
const resourceBytes = (document: StudioDocument) =>
  new Map(
    (document.resources ?? []).map((resource) => [
      resource.sha256,
      new Uint8Array(Buffer.from(resource.dataBase64!, 'base64')),
    ]),
  );

/** Opens a package, collecting the bytes of each resource the reader checks and hands on. */
async function open(source: Uint8Array | BlobPackageSource, options: Partial<OpenPackageOptions> = {}) {
  const blobs = new Map<string, Uint8Array>();
  const sinks: PackageSinks = { putBlob: (resource, bytes) => void blobs.set(resource.sha256, bytes) };
  const opened = await openPackage(source instanceof Uint8Array ? bytesSource(source) : source, {
    validate,
    checkFloor: false,
    mode: 'eager',
    sinks,
    ...options,
  });
  return { opened, blobs };
}

/** The raw bytes of each entry, by name, read with the generic zip reader. */
async function entryBytes(bytes: Uint8Array): Promise<Map<string, Uint8Array>> {
  const source = zipSource(bytes);
  const entries = await readZipDirectory(source);
  return new Map(
    await Promise.all(entries.map(async (entry) => [entry.name, await readZipEntry(source, entry)] as const)),
  );
}

/** A `BlobPackageSource` that counts the bytes the reader asks of it. */
function countingSource(blob: Blob) {
  const source = blobSource(blob);
  const counted = { reads: 0, bytes: 0 };
  return {
    counted,
    source: {
      blob,
      size: source.size,
      read(offset: number, length: number) {
        counted.reads++;
        counted.bytes += length;
        return source.read(offset, length);
      },
    } satisfies BlobPackageSource,
  };
}

/**
 * A PNG of `width` by `height` grey pixels in 16 levels, pseudo-random from `seed`, its pixels in a stored deflate
 * block: any deflater makes it about half its size, smaller whatever its version and well inside the ratio of 100.
 */
function noisyPng(width: number, height: number, seed: number): Uint8Array {
  const be32 = (value: number) =>
    Uint8Array.of(value >>> 24, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff);
  const join = (...parts: Uint8Array[]) => {
    const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
    let at = 0;
    for (const part of parts) {
      out.set(part, at);
      at += part.length;
    }
    return out;
  };
  const chunk = (kind: string, body: Uint8Array) => {
    const typed = join(encoder.encode(kind), body);
    return join(be32(body.length), typed, be32(crc32(typed)));
  };
  // Each row starts with its filter byte, 0; a linear congruential generator gives the pixels.
  const rows = new Uint8Array((width + 1) * height);
  let state = seed >>> 0;
  for (let at = 0; at < rows.length; at++) {
    if (at % (width + 1) === 0) continue;
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    rows[at] = state >>> 28;
  }
  expect(rows.length).toBeLessThan(0x10000);
  let a = 1;
  let b = 0;
  for (const byte of rows) {
    a = (a + byte) % 65_521;
    b = (b + a) % 65_521;
  }
  const stored = join(
    Uint8Array.of(1, rows.length & 0xff, rows.length >> 8, ~rows.length & 0xff, (~rows.length >> 8) & 0xff),
    rows,
  );
  const zlib = join(Uint8Array.of(0x78, 0x01), stored, be32(((b << 16) | a) >>> 0));
  return join(
    Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
    chunk('IHDR', join(be32(width), be32(height), Uint8Array.of(8, 0, 0, 0, 0))),
    chunk('IDAT', zlib),
    chunk('IEND', new Uint8Array(0)),
  );
}

/** The label with two images whose bytes deflate to about half, `noisyPng`, in place of its own small PNG. */
async function deflatableResources(): Promise<StudioDocument> {
  const label = await fixture('label-thermal');
  const resources: Resource[] = [noisyPng(64, 32, 1), noisyPng(48, 40, 2)].map((image) => ({
    sha256: sha256Hex(image),
    mediaType: 'image/png',
    byteLength: image.length,
    dataBase64: Buffer.from(image).toString('base64'),
  }));
  const logo = label.pages[0].elements.find((element) => element.type === 'image')!;
  const elements = [
    ...label.pages[0].elements.map((element) =>
      element === logo ? { ...logo, resource: resources[0].sha256 } : element,
    ),
    { ...logo, id: 'second-image', resource: resources[1].sha256 },
  ];
  return { ...label, resources, pages: [{ ...label.pages[0], elements }, ...label.pages.slice(1)] };
}

/** A copy of the label with one more image resource and an element showing it, so the package has two resources. */
async function twoResources(): Promise<StudioDocument> {
  const label = await fixture('label-thermal');
  const image = png(40, 30);
  const sha256 = sha256Hex(image);
  const resources: Resource[] = [
    ...label.resources!,
    { sha256, mediaType: 'image/png', byteLength: image.length, dataBase64: Buffer.from(image).toString('base64') },
  ];
  const logo = label.pages[0].elements.find((element) => element.type === 'image')!;
  const elements = [...label.pages[0].elements, { ...logo, id: 'second-image', resource: sha256 }];
  return { ...label, resources, pages: [{ ...label.pages[0], elements }, ...label.pages.slice(1)] };
}

/**
 * `document` with its first page holding 10,000 near-identical paths (the document limit), which differ in their ids
 * only: 16 MB of `document.json`, under the 16 MiB limit, which deflate at its default level makes about 127 times
 * smaller. The label's 10,000 copies of its border rectangle deflate to almost exactly 100 times smaller in Node, and
 * under 100 in Chromium, too close to the ratio to tell the writer's choice.
 */
function manyElements(document: StudioDocument): StudioDocument {
  const border = document.pages[0].elements.find((element) => element.type === 'rectangle')!;
  const { cornerRadius: _, ...shape } = border as typeof border & { cornerRadius?: number };
  const commands = [{ kind: 'M', values: [0, 0] }, ...Array.from({ length: 6 }, () => ({ kind: 'L', values: [0, 0] }))];
  const elements = Array.from({ length: 10_000 }, (_, index) => ({
    ...shape,
    type: 'path',
    id: `r${index}`,
    commands,
  }));
  return {
    ...document,
    pages: [{ ...document.pages[0], elements: elements as StudioDocument['pages'][number]['elements'] }],
    stories: [],
    fonts: [],
    resources: [],
  };
}

describe('the package writer (P19)', () => {
  it.each(['label-thermal', 'leaflet-a5'])(
    'writes %s.json as a package the writer rules and the eager reader accept with no notice',
    async (name) => {
      const document = await fixture(name);
      const written = await writePackage({ document, generatorVersion: VERSION });
      const bytes = await bytesOf(written);
      keep(name, bytes);
      expect(written.blob.type).toBe(PACKAGE_MIMETYPE);
      expect(await checkWriterRules(bytes, validate)).toBeUndefined();
      const { opened, blobs } = await open(bytes);
      expect(await opened.notices()).toEqual([]);
      // The same canonical document.json, which holds no dataBase64, and the same resource bytes.
      const entries = await entryBytes(bytes);
      expect(entries.get('document.json')).toEqual(packageDocumentJson(document));
      expect(decoder.decode(entries.get('document.json'))).not.toContain('dataBase64');
      expect(packageDocumentJson(opened.document)).toEqual(packageDocumentJson(document));
      expect(blobs).toEqual(resourceBytes(document));
      // P12: the 38 bytes at offset 38, the name at 30.
      expect(decoder.decode(bytes.subarray(30, 38))).toBe('mimetype');
      expect(decoder.decode(bytes.subarray(38, 76))).toBe(PACKAGE_MIMETYPE);
      // P17: the generator, the document's version and times.
      expect(JSON.parse(decoder.decode(entries.get('meta.json')))).toEqual({
        generator: { name: PACKAGE_GENERATOR_NAME, version: VERSION },
        schemaVersion: 6,
        createdAt: document.createdAt,
        modifiedAt: document.modifiedAt,
      });
      // The text is deflated within the ratio; everything else stored.
      expect(written.entries.map((entry) => [entry.name, entry.method])).toEqual([
        ['mimetype', 0],
        ['document.json', 8],
        ['meta.json', 8],
        ...[...resourceBytes(document).keys()].sort().map((hash) => [`resources/${hash}`, 0]),
      ]);
    },
  );

  it('writes the thumbnail after meta.json, and the resources in hash order, once each', async () => {
    const document = await twoResources();
    // The same resource twice, which the schema refuses, still makes one entry.
    const twice = { ...document, resources: [...document.resources!, document.resources![0]] };
    const thumbnail = png(64, 48);
    const written = await writePackage({ document: twice, generatorVersion: VERSION, thumbnail });
    const hashes = document.resources!.map((resource) => resource.sha256).sort();
    expect(hashes[0]).not.toBe(document.resources![0].sha256);
    expect(written.entries.map((entry) => entry.name)).toEqual([
      'mimetype',
      'document.json',
      'meta.json',
      'thumbnail.png',
      ...hashes.map((hash) => `resources/${hash}`),
    ]);
    const bytes = await bytesOf(await writePackage({ document, generatorVersion: VERSION, thumbnail }));
    keep('label-thumbnail', bytes);
    expect(await checkWriterRules(bytes, validate)).toBeUndefined();
    expect((await entryBytes(bytes)).get('thumbnail.png')).toEqual(thumbnail);
  });

  it('refuses a thumbnail outside P18 rather than write one the reader ignores', async () => {
    const document = await fixture('label-thermal');
    for (const thumbnail of [png(1025, 1), encoder.encode('not a png'), new Uint8Array(PACKAGE_LIMITS.thumbnail + 1)])
      await expect(writePackage({ document, generatorVersion: VERSION, thumbnail })).rejects.toThrow(RangeError);
  });

  it('stores the document.json of 10,000 near-identical elements, which deflate would make over 100 times smaller', async () => {
    const document = manyElements(await fixture('label-thermal'));
    const json = packageDocumentJson(document);
    expect(json.length).toBeLessThan(PACKAGE_LIMITS.document);
    const deflated = await deflateRaw(json);
    // CompressionStream at its default level makes it more than 100 times smaller: P10 would refuse it deflated.
    expect(json.length).toBeGreaterThan(PACKAGE_LIMITS.ratio * deflated.length);
    const written = await writePackage({ document, generatorVersion: VERSION });
    const entry = written.entries.find((item) => item.name === 'document.json')!;
    expect([entry.method, entry.compressedSize, entry.size]).toEqual([0, json.length, json.length]);
    const bytes = await bytesOf(written);
    keep('many-elements', bytes);
    expect(await checkWriterRules(bytes, validate)).toBeUndefined();
    // A document that deflates within the ratio is deflated.
    const label = await writePackage({ document: await fixture('label-thermal'), generatorVersion: VERSION });
    expect(label.entries.find((item) => item.name === 'document.json')!.method).toBe(8);
  });

  it('deflates the text at a ratio of 100 and stores it past 100, whatever the deflater gives', async () => {
    const document = await fixture('label-thermal');
    const size = packageDocumentJson(document).length;
    const method = async (deflatedLength: number) => {
      const deflate = async (data: Uint8Array) =>
        data.length === size ? new Uint8Array(deflatedLength) : deflateRaw(data);
      const written = await writePackage({ document, generatorVersion: VERSION, deflate });
      return written.entries.find((item) => item.name === 'document.json')!.method;
    };
    expect(size % 100).not.toBe(0);
    const atRatio = Math.ceil(size / PACKAGE_LIMITS.ratio);
    expect([await method(atRatio), await method(atRatio - 1), await method(size - 1), await method(size)]).toEqual([
      8, 0, 8, 0,
    ]);
  });

  it('writes the resources from the sources given, asked in order, before their dataBase64', async () => {
    const document = await twoResources();
    const [first, second] = document.resources!;
    const bytes = resourceBytes(document);
    const asked: string[] = [];
    const withoutData = {
      ...document,
      resources: document.resources!.map((resource) => ({ ...resource, dataBase64: undefined })),
    };
    const written = await writePackage({
      document: withoutData,
      generatorVersion: VERSION,
      resources: [
        (resource) => {
          asked.push(`store ${resource.sha256 === first.sha256 ? 'first' : 'second'}`);
          // E3-19's blob store: a Blob, checked when the writer reads it.
          return resource.sha256 === first.sha256 ? new Blob([bytes.get(first.sha256)!]) : undefined;
        },
        (resource) => {
          asked.push(`checked ${resource.sha256 === first.sha256 ? 'first' : 'second'}`);
          // Bytes this session checked: copied unread, with the CRC-32 given.
          const data = bytes.get(resource.sha256)!;
          return { data, crc32: crc32(data) };
        },
      ],
    });
    expect(asked.sort()).toEqual(['checked second', 'store first', 'store second']);
    expect(await checkWriterRules(await bytesOf(written), validate)).toBeUndefined();
    // A lookup's answer wins over dataBase64.
    const replaced = await writePackage({
      document: { ...document, resources: [{ ...second, dataBase64: Buffer.from('wrong').toString('base64') }] },
      generatorVersion: VERSION,
      resources: (resource) => bytes.get(resource.sha256),
    });
    expect((await entryBytes(await bytesOf(replaced))).get(`resources/${second.sha256}`)).toEqual(
      bytes.get(second.sha256),
    );
  });

  it('refuses a package the reader would refuse for its size (P10) before it asks for a resource, from the bytes in memory and each resource’s byteLength', async () => {
    const document = await fixture('label-thermal');
    const resource = (index: number, byteLength = 1): Resource => ({
      sha256: index.toString(16).padStart(64, '0'),
      mediaType: 'image/png',
      byteLength,
    });
    // Every source the writer would read comes from this lookup, which counts the resources asked of it.
    let asked = 0;
    const lookup: PackageResourceSources = () => void asked++;
    const outcome = async (input: Omit<WritePackageInput, 'generatorVersion' | 'resources'>) => {
      asked = 0;
      const result = await writePackage({ ...input, generatorVersion: VERSION, resources: lookup }).then(
        () => 'written',
        (error: unknown) =>
          isPackageError(error)
            ? `${error.code} ${JSON.stringify(error.details ?? {})}`
            : isEngineError(error)
              ? error.code
              : String(error),
      );
      return `${result}, ${asked} asked`;
    };
    const many = { ...document, resources: Array.from({ length: 1_001 }, (_, index) => resource(index)) };
    // 1,001 resources and the three fixed entries are 1,004: allowed, and the first resource then has no bytes.
    expect(await outcome({ document: many })).toBe('format.resource_data_missing, 1 asked');
    expect(await outcome({ document: many, thumbnail: png(8, 8) })).toBe('package.too_many_entries {}, 0 asked');
    const large = { ...document, resources: [resource(1), resource(2, PACKAGE_LIMITS.resource + 1)] };
    expect(await outcome({ document: large })).toBe('package.entry_too_large {"item":4}, 0 asked');
    const long = { ...document, title: 'x'.repeat(PACKAGE_LIMITS.document) };
    expect(await outcome({ document: long })).toBe('package.entry_too_large {"item":1}, 0 asked');

    // Nine resources of 50 MiB and a tenth of `last` bytes put the package's size, or the total, at a limit or one
    // byte past it. A deflater that does not pay stores the two JSON entries; one that pays 100 times shrinks the
    // package below the total.
    const stores = async (data: Uint8Array) => new Uint8Array(data.length);
    const shrinks = async (data: Uint8Array) => new Uint8Array(Math.ceil(data.length / PACKAGE_LIMITS.ratio));
    const ten = (last: number) => ({
      ...document,
      resources: Array.from({ length: 10 }, (_, index) =>
        resource(index + 1, index < 9 ? PACKAGE_LIMITS.resource : last),
      ),
    });
    // The bytes of the package beside the resources' data, with the JSON entries stored: headers, mimetype and JSON.
    const beside = (doc: StudioDocument) =>
      zipArchiveSize(
        ['mimetype', 'document.json', 'meta.json', ...doc.resources!.map((item) => `resources/${item.sha256}`)].map(
          (name) => ({ name, compressedSize: 0 }),
        ),
      ) +
      PACKAGE_MIMETYPE.length +
      packageDocumentJson(doc).length +
      packageMetaJson(doc, VERSION).length;
    const json = (doc: StudioDocument) => packageDocumentJson(doc).length + packageMetaJson(doc, VERSION).length;
    const nine = 9 * PACKAGE_LIMITS.resource;
    // `last` has eight digits whichever of these it is, so document.json keeps its length.
    const draft = ten(10_000_000);
    const atSize = (size: number) => ten(size - beside(draft) - nine);
    const atTotal = (total: number) => ten(total - PACKAGE_MIMETYPE.length - json(draft) - nine);
    expect(beside(atSize(PACKAGE_LIMITS.package))).toBe(beside(draft));
    expect(await outcome({ document: atSize(PACKAGE_LIMITS.package + 1), deflate: stores })).toBe(
      'package.too_large {}, 0 asked',
    );
    expect(await outcome({ document: atSize(PACKAGE_LIMITS.package), deflate: stores })).toBe(
      'format.resource_data_missing, 1 asked',
    );
    // Past the total, the package is still within its size: document.json deflated saves more than every header.
    expect(packageDocumentJson(draft).length * 0.99).toBeGreaterThan(beside(draft) - json(draft) + 1);
    expect(await outcome({ document: atTotal(PACKAGE_LIMITS.total + 1), deflate: shrinks })).toBe(
      'package.total_too_large {}, 0 asked',
    );
    expect(await outcome({ document: atTotal(PACKAGE_LIMITS.total), deflate: shrinks })).toBe(
      'format.resource_data_missing, 1 asked',
    );
  });

  it('refuses a resource without bytes, or with bytes that do not match it, with the flat writer’s codes', async () => {
    for (const code of Object.keys(PACKAGE_WRITE_ERRORS) as (keyof typeof PACKAGE_WRITE_ERRORS)[])
      expect(PACKAGE_WRITE_ERRORS[code]).toBe(FLAT_FILE_ERRORS[code]);
    const document = await fixture('label-thermal');
    const resource = document.resources![0];
    const bare = { ...document, resources: [{ ...resource, dataBase64: undefined }] };
    const real = resourceBytes(document).get(resource.sha256)!;
    const wrong = new Uint8Array(real);
    wrong[10] ^= 1;
    const cases: [Parameters<typeof writePackage>[0], string][] = [
      [{ document: bare, generatorVersion: VERSION }, 'format.resource_data_missing'],
      [{ document: bare, generatorVersion: VERSION, resources: () => wrong }, 'format.resource_data_mismatch'],
      [
        { document: bare, generatorVersion: VERSION, resources: () => new Blob([real, real]) },
        'format.resource_data_mismatch',
      ],
      [
        { document: bare, generatorVersion: VERSION, resources: () => ({ data: real.subarray(1), crc32: 0 }) },
        'format.resource_data_mismatch',
      ],
    ];
    for (const [input, code] of cases) {
      const error = await writePackage(input).then(
        () => undefined,
        (reason: unknown) => reason,
      );
      expect(isEngineError(error) && error.code, code).toBe(code);
    }
  });
});

describe('saving a package that was opened', () => {
  it('reads back every resource unchanged after a change of title, copying checked entries without reading them', async () => {
    const document = await twoResources();
    const first = await bytesOf(await writePackage({ document, generatorVersion: VERSION }));
    const { counted, source } = countingSource(new Blob([first]));
    const { opened } = await open(source, { mode: 'lazy' });
    await opened.loadResources(opened.document.resources!.map((_, item) => item));
    expect(
      opened
        .entries()
        .filter((entry) => entry.role === 'resource')
        .every((entry) => entry.checked),
    ).toBe(true);
    const reads = { ...counted };
    const changed = { ...opened.document, title: 'A new title' };
    const written = await writePackage({
      document: changed,
      generatorVersion: VERSION,
      resources: openedPackageResources(opened),
    });
    // Checked at open: copied as slices of the opened file, never read again.
    expect(counted).toEqual(reads);
    const saved = await bytesOf(written);
    keep('label-resaved', saved);
    expect(await checkWriterRules(saved, validate)).toBeUndefined();
    const { opened: again, blobs } = await open(saved);
    expect(again.document.title).toBe('A new title');
    expect(blobs).toEqual(resourceBytes(document));
    expect(packageDocumentJson(again.document)).toEqual(packageDocumentJson(changed));
  });

  it('checks an entry not read yet before it copies it, and a package from bytes in memory too', async () => {
    const document = await twoResources();
    const first = await bytesOf(await writePackage({ document, generatorVersion: VERSION }));
    const { counted, source } = countingSource(new Blob([first]));
    const { opened } = await open(source, { mode: 'lazy' });
    expect(opened.entries().some((entry) => entry.checked)).toBe(false);
    const before = counted.bytes;
    const written = await writePackage({
      document: { ...opened.document, title: 'Changed' },
      generatorVersion: VERSION,
      resources: openedPackageResources(opened),
    });
    // Each resource was read once, to be checked.
    const sizes = document.resources!.reduce((sum, resource) => sum + resource.byteLength, 0);
    expect(counted.bytes - before).toBeGreaterThanOrEqual(sizes);
    expect(
      opened
        .entries()
        .filter((entry) => entry.role === 'resource')
        .every((entry) => entry.checked),
    ).toBe(true);
    expect((await open(await bytesOf(written))).blobs).toEqual(resourceBytes(document));
    // A source without a Blob (Drive, E3-28) gives the checked bytes.
    const { opened: inMemory } = await open(first, { mode: 'lazy' });
    const fromBytes = await writePackage({
      document: inMemory.document,
      generatorVersion: VERSION,
      resources: openedPackageResources(inMemory),
    });
    expect(await checkWriterRules(await bytesOf(fromBytes), validate)).toBeUndefined();
  });

  it('writes stored, from its checked bytes, a resource another zip tool deflated', async () => {
    const document = await deflatableResources();
    const bytes = resourceBytes(document);
    // The package as another zip tool might write it: the same entries, the resources deflated too.
    const other = await writeZip(
      [
        { name: 'mimetype', data: encoder.encode(PACKAGE_MIMETYPE) },
        { name: 'document.json', data: packageDocumentJson(document), compression: 'deflate' },
        { name: 'meta.json', data: packageMetaJson(document, 'another tool'), compression: 'deflate' },
        ...[...bytes.keys()]
          .sort()
          .map((hash) => ({ name: `resources/${hash}`, data: bytes.get(hash)!, compression: 'deflate' as const })),
      ],
      { maxRatio: PACKAGE_LIMITS.ratio },
    );
    expect(other.entries.filter((entry) => entry.name.startsWith('resources/')).map((entry) => entry.method)).toEqual([
      8, 8,
    ]);
    for (const mode of ['lazy', 'eager'] as const) {
      const { opened } = await open(blobSource(other.blob), { mode });
      const saved = await bytesOf(
        await writePackage({
          document: { ...opened.document, title: `Saved after a ${mode} open` },
          generatorVersion: VERSION,
          resources: openedPackageResources(opened),
        }),
      );
      expect(await checkWriterRules(saved, validate), mode).toBeUndefined();
      expect((await open(saved)).blobs, mode).toEqual(bytes);
    }
  });

  it('copies slices of the Blob the reader opened, even when the source’s blob is replaced afterwards', async () => {
    const document = await twoResources();
    const written = await writePackage({ document, generatorVersion: VERSION });
    const good = await bytesOf(written);
    const target = written.entries.find((entry) => entry.name.startsWith('resources/'))!;
    const bad = new Uint8Array(good);
    bad[target.dataOffset + 20] ^= 0xff;
    const plain = blobSource(new Blob([good]));
    const source: { blob: Blob; size: number; read: BlobPackageSource['read'] } = { ...plain };
    const { opened } = await open(source);
    expect(opened.blob).toBe(plain.blob);
    // Bytes of the same size, but not the bytes the reader checked.
    source.blob = new Blob([bad]);
    const saved = await bytesOf(
      await writePackage({
        document: { ...opened.document, title: 'Swapped' },
        generatorVersion: VERSION,
        resources: openedPackageResources(opened),
      }),
    );
    expect((await open(saved)).blobs).toEqual(resourceBytes(document));
    // A blob of another size than the source's is not the file the reader reads, and is never sliced.
    const { opened: odd } = await open({ ...plain, blob: new Blob([good, new Uint8Array(1)]) });
    expect(odd.blob).toBeUndefined();
  });

  it('refuses the save of a package with a resource corrupted on disk with that resource’s refusal, and writes nothing', async () => {
    const document = await twoResources();
    const written = await writePackage({ document, generatorVersion: VERSION });
    const good = await bytesOf(written);
    const target = written.entries.find((entry) => entry.name.startsWith('resources/'))!;
    const index = written.entries.indexOf(target);
    const hash = target.name.slice('resources/'.length);
    const item = document.resources!.findIndex((resource) => resource.sha256 === hash);

    // One byte flipped on disk: the central directory's CRC-32 no longer matches (P11).
    const flipped = new Uint8Array(good);
    flipped[target.dataOffset + 20] ^= 0xff;
    // The bytes and their CRC-32 replaced alike: only the SHA-256 of the name catches it (P15).
    const rehashed = await bytesOf(
      await writePackage({
        document,
        generatorVersion: VERSION,
        resources: (resource) => {
          if (resource.sha256 !== hash) return undefined;
          const data = new Uint8Array(resourceBytes(document).get(hash)!);
          data[20] ^= 0xff;
          return { data, crc32: crc32(data) };
        },
      }),
    );
    for (const [damaged, expected] of [
      [flipped, { code: 'package.crc_mismatch', details: { item: index } }],
      [rehashed, { code: 'package.resource_hash', details: { item, field: 'resources' } }],
    ] as const) {
      const { opened } = await open(blobSource(new Blob([damaged])), { mode: 'lazy' });
      const outputs: Blob[] = [];
      const error = await writePackage({
        document: { ...opened.document, title: 'Changed' },
        generatorVersion: VERSION,
        resources: openedPackageResources(opened),
      }).then(
        (result) => void outputs.push(result.blob),
        (reason: unknown) => reason,
      );
      expect(isPackageError(error), String(error)).toBe(true);
      expect({ code: (error as { code: string }).code, details: (error as { details: unknown }).details }).toEqual(
        expected,
      );
      expect(outputs).toEqual([]);
    }
  });
});

describe('the generic zip module', () => {
  it('writes stored, deflated and copied entries that its directory reader reads back', async () => {
    const text = encoder.encode('{"a": 1}\n'.repeat(200));
    const kept = new Blob([encoder.encode('kept as it is')]);
    const written = await writeZip(
      [
        { name: 'plain.txt', data: encoder.encode('plain') },
        { name: 'text.json', data: text, compression: 'deflate' },
        { name: 'kept.bin', data: kept, crc32: crc32(encoder.encode('kept as it is')) },
        { name: 'café/naïve.txt', data: encoder.encode('utf-8') },
        { name: 'tiny', data: encoder.encode('x'), compression: 'deflate' },
      ],
      { modified: new Date(Date.UTC(2026, 11, 28, 9, 30, 10)), type: 'application/zip' },
    );
    expect(written.blob.type).toBe('application/zip');
    expect(written.entries.map((entry) => [entry.name, entry.method])).toEqual([
      ['plain.txt', 0],
      ['text.json', 8],
      ['kept.bin', 0],
      ['café/naïve.txt', 0],
      // Deflate would not make it smaller.
      ['tiny', 0],
    ]);
    const source = zipSource(written.blob);
    const read = await readZipDirectory(source);
    expect(read.map((entry) => [entry.name, entry.method, entry.flags, entry.dataOffset])).toEqual(
      written.entries.map((entry) => [
        entry.name,
        entry.method,
        entry.name.startsWith('café') ? 0x800 : 0,
        entry.dataOffset,
      ]),
    );
    expect(decoder.decode(await readZipEntry(source, read[1]))).toBe(decoder.decode(text));
    expect(decoder.decode(await readZipEntry(source, read[2]))).toBe('kept as it is');
  });

  it('stores an entry deflate would make more than maxRatio times smaller', async () => {
    const zeros = new Uint8Array(100_000);
    const loose = await writeZip([{ name: 'zeros', data: zeros, compression: 'deflate' }]);
    const strict = await writeZip([{ name: 'zeros', data: zeros, compression: 'deflate' }], { maxRatio: 100 });
    expect(loose.entries[0].method).toBe(8);
    expect(loose.entries[0].size).toBeGreaterThan(100 * loose.entries[0].compressedSize);
    expect(strict.entries[0].method).toBe(0);
  });

  it('gives the size of the archive it writes before writing it', async () => {
    const entries = [
      { name: 'plain.txt', data: encoder.encode('plain') },
      { name: 'text.json', data: encoder.encode('{"a": 1}\n'.repeat(200)), compression: 'deflate' as const },
      { name: 'café/naïve.txt', data: encoder.encode('utf-8') },
    ];
    const written = await writeZip(entries);
    expect(zipArchiveSize(written.entries)).toBe(written.blob.size);
    expect(zipArchiveSize([])).toBe((await writeZip([])).blob.size);
  });

  it('writes at most 65,534 entries, as an end record that counts 65,535 marks ZIP64', async () => {
    const entries = (count: number) =>
      Array.from({ length: count }, (_, index) => ({ name: `${index}`, data: new Uint8Array(0), crc32: 0 }));
    await expect(writeZip(entries(65_535))).rejects.toThrow(RangeError);
    const written = await writeZip(entries(65_534));
    const bytes = new Uint8Array(await written.blob.arrayBuffer());
    expect((await readZipDirectory(zipSource(bytes))).length).toBe(65_534);
  }, 60_000);

  it('reads an entry that declares 4 GiB over a few bytes of stream without allocating its declared size', async () => {
    const written = await writeZip([{ name: 'a', data: new Uint8Array(1000), compression: 'deflate' }]);
    const bytes = new Uint8Array(await written.blob.arrayBuffer());
    const view = new DataView(bytes.buffer);
    // The declared size, 0xFFFFFFFE, in the local header and the central directory alike.
    view.setUint32(22, 0xfffffffe, true);
    view.setUint32(bytes.length - 22 - (46 + 1) + 24, 0xfffffffe, true);
    let reads = 0;
    const plain = zipSource(bytes);
    const source = {
      size: plain.size,
      read: (offset: number, length: number) => (reads++, plain.read(offset, length)),
    };
    const [entry] = await readZipDirectory(source);
    expect([entry.size, entry.compressedSize]).toEqual([0xfffffffe, written.entries[0].compressedSize]);
    expect(entry.compressedSize).toBeLessThan(16);
    // With a limit, it refuses before it reads the entry.
    reads = 0;
    await expect(readZipEntry(source, entry, { maxSize: 16 * 1024 * 1024 })).rejects.toThrow(
      'A zip entry is larger than the reader takes.',
    );
    await expect(readZipEntry(source, entry, { maxRatio: 100 })).rejects.toThrow(
      'A zip entry is deflated more than the reader takes.',
    );
    expect(reads).toBe(0);
    // Without one, the output grows as the stream inflates: never the 4 GiB declared, sampled at every turn of the
    // event loop while it inflates.
    const start = process.memoryUsage().arrayBuffers;
    let peak = start;
    let inflating = true;
    const sample = () => {
      peak = Math.max(peak, process.memoryUsage().arrayBuffers);
      if (inflating) setImmediate(sample);
    };
    sample();
    const refused = readZipEntry(source, entry).finally(() => (inflating = false));
    await expect(refused).rejects.toThrow("A zip entry's data is not its declared size.");
    expect(peak - start).toBeLessThan(64 * 1024 * 1024);
  });

  it('refuses what needs ZIP64 and archives it cannot read, quoting nothing', async () => {
    const good = new Uint8Array(
      await (await writeZip([{ name: 'a.txt', data: encoder.encode('secret-7f3a') }])).blob.arrayBuffer(),
    );
    const truncated = good.subarray(0, good.length - 5);
    const wrongLocal = new Uint8Array(good);
    wrongLocal[30] = 'b'.charCodeAt(0);
    const wrongCrc = new Uint8Array(good);
    wrongCrc[14] ^= 1;
    const centralCrc = good.length - 22 - 46 - 5 + 16;
    wrongCrc[centralCrc] ^= 1;
    for (const bytes of [encoder.encode('not a zip at all, long enough'), truncated, wrongLocal]) {
      const error = await readZipDirectory(zipSource(bytes)).then(
        () => undefined,
        (reason: unknown) => reason,
      );
      expect(error).toBeInstanceOf(ZipFormatError);
      expect(String(error)).not.toContain('7f3a');
    }
    const source = zipSource(wrongCrc);
    const [entry] = await readZipDirectory(source);
    await expect(readZipEntry(source, entry)).rejects.toThrow("A zip entry's data does not match its CRC-32.");
  });

  it('writes the same bytes for the same entries', async () => {
    const document = await fixture('label-thermal');
    const one = await bytesOf(await writePackage({ document, generatorVersion: VERSION }));
    const two = await bytesOf(await writePackage({ document, generatorVersion: VERSION }));
    expect(one).toEqual(two);
    // The headers carry the document's modifiedAt (2026-12-20 10:00:00 UTC) as a DOS time.
    const view = new DataView(one.buffer, one.byteOffset);
    expect([view.getUint16(10, true), view.getUint16(12, true)]).toEqual([
      10 << 11,
      ((2026 - 1980) << 9) | (12 << 5) | 20,
    ]);
  });
});
