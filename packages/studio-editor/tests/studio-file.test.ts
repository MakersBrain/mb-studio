// SPDX-License-Identifier: AGPL-3.0-or-later
import 'fake-indexeddb/auto';
import { createHash } from 'node:crypto';
import {
  mkdtempSync,
  openAsBlob,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import * as printerNode from '@makersbrain/printer-sdk/node';
import * as studioNode from '@makersbrain/studio-sdk/node';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { ResourceData, canonicalBytes, fileReadError } from '../src/core/resource-data.js';
import { fromV6Document, v6FileDocument } from '../src/core/v6-document.js';
import { createLocalEngine, type EditorEngine } from '../src/engine/editor-engine.js';
import { crashedError, isEngineError, type EngineError } from '../src/engine/engine.js';
import { PACKAGE_CLOSED, fileChangedError, isFileReadError, packageClosedError } from '../src/engine/package-host.js';
import { crc32 } from '../src/engine/zip/crc32.js';
import { openPackage } from '../src/engine/package/reader.js';
import { blobSource } from '../src/engine/package/source.js';
import {
  createPrinterMethods,
  parseBuildInfo,
  type PrinterSdkWasm,
  type StudioSdkWasm,
} from '../src/engine/printer-sdk-adapter.js';
import { ResourceDataMissingError } from '../src/engine/sdk-document.js';
import { createWorkerSdk, serveEngine } from '../src/engine/worker-sdk.js';
import { canonicalDocument, canonicalDocumentJson, canonicalJson, readFlatFile } from '../src/formats/flat-file.js';
import {
  NO_THERMAL_OUTPUT,
  STUDIO_FILE_TYPES,
  copyPackageResources,
  hasThermalOutput,
  morePagesNotice,
  openedFileNotices,
  readStudioFile,
  reopenPackage,
  studioFileErrorText,
  studioFileKind,
  writeStudioFile,
  type StudioFileEngine,
} from '../src/formats/studio-file.js';
import type { StudioDocument } from '../src/model/generated.js';
import { defaultDocument, withPage, type ImageElement, type LabelDocument } from '../src/model/model.js';
import { EditorDatabase } from '../src/persistence/database.js';
import { storedDocuments } from '../src/formats/files.js';
import { contractTables } from './helpers/package/sdk.js';

/**
 * Story E3-23: the v6 files the editor opens and saves (`formats/studio-file.ts`), through the editor's engine in one
 * host (`createLocalEngine`, whose package calls run in the same host) and through the engine worker over a channel
 * (`serveEngine`). The files come from the checkout the linked Studio SDK package is built from, as in
 * flat-file.test.ts: the converter's 22 goldens, the five valid v6 fixtures of E1-05 and the package fixtures of E1-06.
 */

const require = createRequire(import.meta.url);
const studioSdkRoot = join(dirname(realpathSync(require.resolve('@makersbrain/studio-sdk/node'))), '../../../..');
const studio = studioNode as unknown as StudioSdkWasm;
// Node's `DecompressionStream` accepts bytes after a final deflate block: the reader's floor is the browsers' (E3-17).
const engine: EditorEngine = createLocalEngine(studio, {}, { checkFloor: false });
const sdkFile = (path: string) => new Uint8Array(readFileSync(join(studioSdkRoot, path)));
const sdkFiles = (folder: string, pattern: RegExp) =>
  readdirSync(join(studioSdkRoot, folder))
    .filter((name) => pattern.test(name))
    .sort()
    .map((name) => `${folder}/${name}`);
const text = async (blob: Blob) => new TextDecoder().decode(await blob.arrayBuffer());
const GENERATOR = '0.1.0-test';

const GOLDENS = [
  ...sdkFiles('tools/convert-v5/fixtures/expected', /\.mbs\.json$/),
  ...sdkFiles('fixtures/v6/converted', /\.mbs\.json$/),
];
const VALID = sdkFiles('fixtures/v6/valid', /\.json$/);
/** The three fixtures that hold more than the editor shows before E3-33 to E3-39. */
const PARTLY_SHOWN = ['leaflet-a5.json', 'shape-sampler-sheets.json', 'sticker-print-and-cut.json'].map(
  (name) => `fixtures/v6/valid/${name}`,
);

/** A rejection as an `EngineError`, after checking that it is one. */
async function refusal(promise: Promise<unknown>): Promise<EngineError> {
  const error = await promise.then(
    () => {
      throw new Error('expected a refusal');
    },
    (reason: unknown) => reason,
  );
  expect(isEngineError(error), String(error)).toBe(true);
  return error as EngineError;
}

/** The canonical form of a flat file's bytes: what the canonical writer writes for the document they hold. */
const canonical = (bytes: Uint8Array) =>
  canonicalDocumentJson(canonicalDocument(JSON.parse(new TextDecoder().decode(bytes)) as StudioDocument));

/** A package of `path`, a flat v6 file, as Studio saves it: read as a flat file, then saved as a package. */
async function packageOf(path: string, data = new ResourceData()): Promise<Blob> {
  const opened = await readStudioFile(new Blob([sdkFile(path)]), engine, data);
  return writeStudioFile(opened.document, 'package', { engine, generatorVersion: GENERATOR, data });
}

/** The bytes of each resource of `document` in `data`, by hash. */
async function bytesOf(document: Pick<LabelDocument, 'resources'>, data: ResourceData) {
  return Object.fromEntries(
    await Promise.all(document.resources.map(async ({ sha256 }) => [sha256, await data.bytes(sha256)] as const)),
  );
}

describe('the model of a v6 file (E3-23)', () => {
  it.each(GOLDENS)('reads and writes %s through the model as its bytes', async (path) => {
    const bytes = sdkFile(path);
    const file = await readFlatFile(bytes, engine);
    const bare = { ...file, resources: file.resources?.map(({ dataBase64: _bytes, ...resource }) => resource) };
    const model = fromV6Document(bare);
    // The fields the model always holds are filled, and left out again.
    for (const page of model.pages) for (const element of page.elements) expect(typeof element.name).toBe('string');
    expect(Array.isArray(model.stories) && Array.isArray(model.resources) && Array.isArray(model.fonts)).toBe(true);
    for (const [index, resource] of (bare.resources ?? []).entries())
      expect(model.resources[index]).toEqual({ ...resource, name: resource.name ?? '' });
    expect(canonicalDocumentJson(v6FileDocument(model))).toBe(canonicalDocumentJson(bare));
  });

  it('fills a Z command without values and the data without records, and leaves them out again', async () => {
    const file = await readFlatFile(sdkFile('fixtures/v6/valid/shape-sampler-sheets.json'), engine);
    const model = fromV6Document(file);
    const commands = model.pages.flatMap((page) =>
      page.elements.flatMap((element) => (element.type === 'path' ? element.commands : [])),
    );
    expect(commands.filter((command) => command.kind === 'Z').every((command) => Array.isArray(command.values))).toBe(
      true,
    );
    expect(canonicalDocumentJson(v6FileDocument(model))).toBe(canonicalDocumentJson(file));
  });

  it('writes an element named with the empty string as one without a name, which v6 reads alike', () => {
    const document = defaultDocument('2026-12-29T00:00:00.000Z');
    const named = withPage(document, {
      elements: [
        {
          id: 'box',
          name: '',
          visible: true,
          locked: false,
          type: 'rectangle',
          transform: { x: 1000, y: 1000, width: 5000, height: 5000, rotation: 0 },
        } as LabelDocument['pages'][number]['elements'][number],
      ],
    });
    const written = v6FileDocument(named);
    expect(written.pages[0].elements[0]).not.toHaveProperty('name');
    expect(fromV6Document(written).pages[0].elements[0].name).toBe('');
  });
});

describe('opening and saving a flat file (E3-23, task 1 and the first criterion)', () => {
  it.each(GOLDENS)('opens %s by its content and saves it back as its bytes', async (path) => {
    const bytes = sdkFile(path);
    const data = new ResourceData();
    // No name: the reader is chosen by the bytes.
    const file = new Blob([bytes]);
    expect(await studioFileKind(file)).toBe('flat');
    const opened = await readStudioFile(file, engine, data);
    expect(opened.kind).toBe('flat');
    expect(opened.package).toBeUndefined();
    // The bytes are in the index, checked, and the document holds none.
    for (const resource of opened.document.resources) {
      expect(resource).not.toHaveProperty('dataBase64');
      expect(data.has(resource.sha256)).toBe(true);
      if (!data.rawText(resource.sha256)) expect(data.checked(resource.sha256)).toBe(true);
    }
    const saved = await writeStudioFile(opened.document, 'flat', { engine, generatorVersion: GENERATOR, data });
    expect(saved.type).toBe('application/json');
    expect(await text(saved)).toBe(new TextDecoder().decode(bytes));
  });

  it.each(VALID)('saves %s, written by hand, in the canonical form', async (path) => {
    const bytes = sdkFile(path);
    const data = new ResourceData();
    const opened = await readStudioFile(new Blob([bytes]), engine, data);
    const saved = await writeStudioFile(opened.document, 'flat', { engine, generatorVersion: GENERATOR, data });
    expect(await text(saved)).toBe(canonical(bytes));
  });

  it('refuses a design over 16 MiB as a flat file, which the caller offers as a package', async () => {
    const data = new ResourceData();
    const document = defaultDocument('2026-12-29T00:00:00.000Z');
    const bytes = new Uint8Array(13 * 1024 * 1024).map((_, index) => (index * 7919) & 255);
    const sha256 = await sha256Hex(bytes);
    data.putBytes(sha256, bytes, 'application/octet-stream', true);
    const large: LabelDocument = {
      ...document,
      resources: [{ sha256, name: 'large', mediaType: 'application/octet-stream', byteLength: bytes.length }],
    };
    const error = await refusal(writeStudioFile(large, 'flat', { engine, generatorVersion: GENERATOR, data }));
    expect(error.code).toBe('format.flat_file_too_large');
    // The same design saves as a package.
    const saved = await writeStudioFile(large, 'package', { engine, generatorVersion: GENERATOR, data });
    expect(saved.size).toBeGreaterThan(bytes.length);
  });

  it('refuses to save a design that uses a resource the index lacks, and leaves out one nothing uses', async () => {
    const data = new ResourceData();
    const sha256 = 'ab'.repeat(32);
    const document: LabelDocument = {
      ...defaultDocument('2026-12-29T00:00:00.000Z'),
      resources: [{ sha256, name: 'gone', mediaType: 'image/png', byteLength: 10 }],
    };
    const saved = await writeStudioFile(document, 'flat', { engine, generatorVersion: GENERATOR, data });
    expect(JSON.parse(await text(saved))).not.toHaveProperty('resources');
    const image = imageElement(sha256);
    await expect(
      writeStudioFile(withPage(document, { elements: [image] }), 'flat', {
        engine,
        generatorVersion: GENERATOR,
        data,
      }),
    ).rejects.toBeInstanceOf(ResourceDataMissingError);
  });
});

describe('opening any v5 or v4 file (E3-23, the third criterion)', () => {
  // The converter's 18 corpus documents in v5, and the v4 and v5 fixtures of E1.
  const OLD = [
    ...sdkFiles('fixtures/v4/valid', /\.json$/),
    ...sdkFiles('fixtures/v5/valid', /\.json$/),
    ...sdkFiles('tools/convert-v5/fixtures/v5', /\.mbs\.json$/),
  ];

  it('finds old files', () => {
    expect(OLD).toHaveLength(20);
  });

  it.each(OLD)('refuses %s with the old-format message and puts nothing into the index', async (path) => {
    const data = new ResourceData();
    const error = await refusal(readStudioFile(new Blob([sdkFile(path)]), engine, data));
    expect(error.code).toBe('format.old_studio_file');
    expect(studioFileErrorText(error, 'label.mbs.json')).toBe(
      'label.mbs.json uses an older Studio format and cannot be opened.',
    );
    expect(data.hashes()).toEqual([]);
  });

  it("gives E3-16's messages for the flat reader's other refusals, and E3-17's for a package's", async () => {
    const notStudio = await refusal(readStudioFile(new Blob(['{"format": "other"}']), engine, new ResourceData()));
    expect(studioFileErrorText(notStudio, 'a.json')).toBe('a.json is not a Studio file.');
    const invalid = await refusal(
      readStudioFile(new Blob(['{"format": "makersbrain.studio", "version": 6}']), engine, new ResourceData()),
    );
    expect(studioFileErrorText(invalid, 'b.mbs.json')).toBe('b.mbs.json is not a valid Studio document.');
    // A zip that is no Studio package goes to the package reader, by its first bytes.
    const zip = sdkFile('fixtures/package/invalid/' + firstInvalidPackage());
    const refused = await refusal(readStudioFile(new Blob([zip]), engine, new ResourceData()));
    expect(studioFileErrorText(refused, 'c.mbs')).toMatch(/^Could not open c\.mbs: /);
    expect(studioFileErrorText({ version: 1, code: 'browser.package_unsupported', message: 'x' }, 'd.mbs')).toBe(
      'This browser cannot open Studio designs (.mbs) safely. Update it, or open a .mbs.json file.',
    );
    expect(studioFileErrorText({ version: 1, code: 'engine.crashed', message: 'x' }, 'e.mbs')).toBeUndefined();
    expect(studioFileErrorText(new Error('x'), 'e.mbs')).toBeUndefined();
  });
});

/** The first package of E1-06's invalid fixtures, which are all zips. */
function firstInvalidPackage(): string {
  return readdirSync(join(studioSdkRoot, 'fixtures/package/invalid'))
    .filter((name) => name.endsWith('.mbs'))
    .sort()[0];
}

const PNG = (() => {
  const file = JSON.parse(
    new TextDecoder().decode(sdkFile('fixtures/v6/converted/product-label.mbs.json')),
  ) as StudioDocument;
  const resource = file.resources![0];
  return { bytes: canonicalBytes(resource.dataBase64!)!, sha256: resource.sha256, mediaType: resource.mediaType };
})();

function imageElement(resource: string): ImageElement {
  return {
    id: 'photo',
    name: 'Photo',
    visible: true,
    locked: false,
    type: 'image',
    resource,
    fit: 'contain',
    transform: { x: 2000, y: 2000, width: 20000, height: 12000, rotation: 0 },
  } as ImageElement;
}

async function sha256Hex(bytes: Uint8Array<ArrayBuffer>) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** The 73-byte PNG of `label-thermal.json`, a second image. */
const LOGO = (() => {
  const file = JSON.parse(new TextDecoder().decode(sdkFile('fixtures/v6/valid/label-thermal.json'))) as StudioDocument;
  const resource = file.resources![0];
  return { bytes: canonicalBytes(resource.dataBase64!)!, sha256: resource.sha256, mediaType: resource.mediaType };
})();

/**
 * A design of two pages, as E3-33 will make them: the first with the photo, the second with the logo, which the first
 * page does not use, their bytes in `data`.
 */
function twoPages(data: ResourceData): LabelDocument {
  const design = studioDesign(data);
  data.putBytes(LOGO.sha256, LOGO.bytes, LOGO.mediaType, true);
  const [first] = design.pages;
  return {
    ...design,
    pages: [first, { ...first, id: 'page-2', elements: [{ ...imageElement(LOGO.sha256), id: 'logo' }] }],
    resources: [
      ...design.resources,
      { sha256: LOGO.sha256, name: 'logo.png', mediaType: LOGO.mediaType, byteLength: LOGO.bytes.length },
    ],
  };
}

/** A design made in Studio: a new document with an image, its bytes in `data`. */
function studioDesign(data: ResourceData): LabelDocument {
  data.putBytes(PNG.sha256, PNG.bytes, PNG.mediaType, true);
  const document = defaultDocument('2026-12-29T00:00:00.000Z');
  return {
    ...withPage(document, { elements: [imageElement(PNG.sha256)] }),
    resources: [{ sha256: PNG.sha256, name: 'photo.png', mediaType: PNG.mediaType, byteLength: PNG.bytes.length }],
  };
}

describe('saving and opening a package (E3-23, the first criterion)', () => {
  it('saves a design made in Studio as a .mbs that opens again with the same document.json and resources', async () => {
    const data = new ResourceData();
    const design = studioDesign(data);
    const saved = await writeStudioFile(design, 'package', { engine, generatorVersion: GENERATOR, data });
    expect(saved.type).toBe('application/vnd.makersbrain.studio+zip');
    expect(await studioFileKind(saved)).toBe('package');
    // The package as the reader of E3-17 reads it: its document.json is the design's canonical document.
    const read = await openPackage(blobSource(saved), {
      mode: 'eager',
      checkFloor: false,
      validate: (json) => engine.validate(json, { container: 'package' }),
    });
    const documentEntry = read.entries().find((entry) => entry.role === 'document')!;
    expect(documentEntry).toBeDefined();
    expect(canonicalDocumentJson(read.document)).toBe(canonicalDocumentJson(v6FileDocument(design)));
    // Opened again in a page of its own, with nothing in its index.
    const other = new ResourceData();
    const opened = await readStudioFile(saved, engine, other);
    expect(opened.kind).toBe('package');
    expect(canonicalDocumentJson(v6FileDocument(opened.document))).toBe(canonicalDocumentJson(v6FileDocument(design)));
    expect(await bytesOf(opened.document, other)).toEqual(await bytesOf(design, data));
    // The image is on the first page: its bytes were checked at the open.
    expect(other.checked(PNG.sha256)).toBe(true);
    // Saved again, unchanged, it gives the same package.
    const again = await writeStudioFile(opened.document, 'package', {
      engine,
      generatorVersion: GENERATOR,
      opened: opened.package,
      data: other,
    });
    expect(new Uint8Array(await again.arrayBuffer())).toEqual(new Uint8Array(await saved.arrayBuffer()));
    await engine.packages.closePackage(opened.package!.info.id);
  });

  it('opens a package whose resources another zip tool deflated, reading the first page whole', async () => {
    const data = new ResourceData();
    const file = new Blob([sdkFile('fixtures/package/valid/resaved-with-deflate.mbs')]);
    const opened = await readStudioFile(file, engine, data);
    expect(opened.package!.slices.size).toBe(0);
    for (const item of opened.package!.info.firstPage)
      expect(data.checked(opened.document.resources[item].sha256)).toBe(true);
    const copy = await copyPackageResources(opened.package!, { engine, data });
    expect(copy.refused).toEqual([]);
    for (const resource of opened.document.resources) expect(data.checked(resource.sha256)).toBe(true);
    // Saved as Studio saves, every resource stored.
    const saved = await writeStudioFile(opened.document, 'package', {
      engine,
      generatorVersion: GENERATOR,
      opened: opened.package,
      data,
    });
    const reopened = await readStudioFile(saved, engine, new ResourceData());
    expect(reopened.package!.slices.size).toBe(opened.document.resources.length);
    expect(canonicalDocumentJson(v6FileDocument(reopened.document))).toBe(
      canonicalDocumentJson(v6FileDocument(opened.document)),
    );
    await engine.packages.closePackage(opened.package!.info.id);
    await engine.packages.closePackage(reopened.package!.info.id);
  });
});

describe('the designs the editor shows only part of (E3-23, task 2 and the second criterion)', () => {
  it.each(PARTLY_SHOWN)('opens %s on its first page and saves its other pages and profiles back', async (path) => {
    const bytes = sdkFile(path);
    const before = JSON.parse(canonical(bytes)) as StudioDocument;
    for (const kind of ['flat', 'package'] as const) {
      const data = new ResourceData();
      const file = kind === 'flat' ? new Blob([bytes]) : await packageOf(path);
      const opened = await readStudioFile(file, engine, data);
      expect(opened.kind).toBe(kind);
      expect(opened.document.pages).toHaveLength(before.pages.length);
      // An edit on the first page, the one the editor shows.
      const [first] = opened.document.pages;
      const edited = withPage(opened.document, {
        elements: first.elements.map((element, index) =>
          index === 0 ? { ...element, transform: { ...element.transform, x: element.transform.x + 1000 } } : element,
        ),
      });
      for (const as of ['flat', 'package'] as const) {
        const saved = await writeStudioFile(edited, as, {
          engine,
          generatorVersion: GENERATOR,
          opened: opened.package,
          data,
        });
        const after = (await readStudioFile(saved, engine, new ResourceData())).document;
        const written = JSON.parse(canonicalDocumentJson(v6FileDocument(after))) as StudioDocument;
        expect(canonicalJson(written.pages.slice(1)), `${path} ${kind} as ${as}`).toBe(
          canonicalJson(before.pages.slice(1)),
        );
        expect(canonicalJson(written.outputs)).toBe(canonicalJson(before.outputs));
        expect(written.defaultOutput).toBe(before.defaultOutput);
        expect(written.pages[0].elements[0].transform.x).toBe(before.pages[0].elements[0].transform.x + 1000);
      }
      if (opened.package) await engine.packages.closePackage(opened.package.info.id);
    }
  });

  it('says so in the status line, and has no thermal output for the sticker', async () => {
    const notices = await Promise.all(
      PARTLY_SHOWN.map(async (path) => {
        const { document } = await readStudioFile(new Blob([sdkFile(path)]), engine, new ResourceData());
        return [document.pages.length, hasThermalOutput(document), openedFileNotices(document)] as const;
      }),
    );
    expect(notices).toEqual([
      [2, false, [morePagesNotice(2), NO_THERMAL_OUTPUT]],
      [2, false, [morePagesNotice(2), NO_THERMAL_OUTPUT]],
      [1, false, [NO_THERMAL_OUTPUT]],
    ]);
    expect(morePagesNotice(2)).toBe('Showing page 1 of 2. The other pages are kept and saved with the design.');
    expect(NO_THERMAL_OUTPUT).toBe(
      'This design has no thermal output. Its other outputs are kept and saved with it. It cannot be printed on a label printer yet.',
    );
    const label = await readStudioFile(
      new Blob([sdkFile('fixtures/v6/valid/label-thermal.json')]),
      engine,
      new ResourceData(),
    );
    expect(openedFileNotices(label.document)).toEqual([]);
  });

  it('names both kinds in the file pickers, with the story’s copy', () => {
    expect(STUDIO_FILE_TYPES).toEqual({
      package: {
        description: 'MakersBrain Studio design',
        accept: { 'application/vnd.makersbrain.studio+zip': ['.mbs'] },
      },
      flat: { description: 'MakersBrain Studio flat file', accept: { 'application/json': ['.mbs.json'] } },
    });
  });
});

describe('a v6 line (E3-23, the last criterion)', () => {
  const LINES = GOLDENS.filter((path) => /\/(colours|common|elements|shapes-drawn)\.mbs\.json$/.test(path));

  it.each(LINES)('opens the lines of %s with their boxes as stored and writes no lineBoxes', async (path) => {
    const bytes = sdkFile(path);
    const file = JSON.parse(new TextDecoder().decode(bytes)) as StudioDocument;
    const data = new ResourceData();
    const { document } = await readStudioFile(new Blob([bytes]), engine, data);
    expect(document.lineBoxes).toBeUndefined();
    const lines = (doc: { pages: StudioDocument['pages'] }) =>
      doc.pages.flatMap((page) => page.elements.filter((element) => element.type === 'line'));
    expect(lines(document).length).toBeGreaterThan(0);
    expect(lines(document).map((line) => line.transform)).toEqual(lines(file).map((line) => line.transform));
    const saved = await text(await writeStudioFile(document, 'flat', { engine, generatorVersion: GENERATOR, data }));
    expect(saved).not.toContain('lineBoxes');
    expect(saved).toBe(new TextDecoder().decode(bytes));
  });

  it('keeps a line whose box has a height, rotated, dashed and capped, as stored', async () => {
    const file = JSON.parse(
      new TextDecoder().decode(sdkFile('tools/convert-v5/fixtures/expected/elements.mbs.json')),
    ) as StudioDocument;
    const line = file.pages[0].elements.find((element) => element.type === 'line')!;
    const tall = {
      ...line,
      transform: { ...line.transform, height: 8000, rotation: 30 },
      stroke: { ...(line as { stroke: object }).stroke, cap: 'round', dash: 'dashed' },
    };
    const elements = file.pages[0].elements.map((element) => (element === line ? tall : element));
    const document = { ...file, pages: [{ ...file.pages[0], elements }, ...file.pages.slice(1)] };
    const bytes = new TextEncoder().encode(canonicalDocumentJson(canonicalDocument(document as StudioDocument)));
    const data = new ResourceData();
    const opened = await readStudioFile(new Blob([bytes]), engine, data);
    expect(opened.document.pages[0].elements.find((element) => element.id === line.id)!.transform).toEqual(
      tall.transform,
    );
    const saved = await writeStudioFile(opened.document, 'flat', { engine, generatorVersion: GENERATOR, data });
    expect(new Uint8Array(await saved.arrayBuffer())).toEqual(bytes);
  });
});

describe('copying a package’s resources in the background (E3-23, task 1; S7)', () => {
  /** A database that keeps copies of the blobs it is given, as the blob store does. */
  const store = () => {
    const blobs = new Map<string, Blob>();
    return {
      blobs,
      async storeBlobs(hashes: Iterable<string>, data: ResourceData) {
        const stored = new Map<string, Blob>();
        for (const sha256 of hashes) {
          const blob = data.checked(sha256) ? data.blob(sha256) : undefined;
          if (!blob) continue;
          const copy = new Blob([await blob.arrayBuffer()], { type: blob.type });
          blobs.set(sha256, copy);
          stored.set(sha256, copy);
        }
        return stored;
      },
    };
  };

  it('takes stored resources as slices of the file, checks them, and moves them to the blob store', async () => {
    const data = new ResourceData();
    const file = await packageOf('fixtures/v6/valid/leaflet-a5.json');
    const opened = await readStudioFile(file, engine, data);
    const pkg = opened.package!;
    const hashes = opened.document.resources.map((resource) => resource.sha256);
    expect(pkg.slices.size).toBe(hashes.length);
    const firstPage = new Set(pkg.info.firstPage.map((item) => hashes[item]));
    expect(firstPage.size).toBeGreaterThan(0);
    for (const sha256 of hashes) {
      // The first page's, checked at the open, as the worker's bytes; the rest as slices of the file, unchecked.
      expect(data.blob(sha256) === pkg.slices.get(sha256)).toBe(!firstPage.has(sha256));
      expect(data.checked(sha256)).toBe(firstPage.has(sha256));
    }
    for (const sha256 of firstPage) expect(await sha256Hex((await data.bytes(sha256))!)).toBe(sha256);
    const database = store();
    const copy = await copyPackageResources(pkg, {
      engine,
      data,
      database: { storeBlobs: (list) => database.storeBlobs(list, data) },
    });
    expect(copy.refused).toEqual([]);
    expect([...copy.stored].sort()).toEqual([...hashes].sort());
    for (const sha256 of hashes) {
      expect(data.checked(sha256)).toBe(true);
      expect(data.blob(sha256)).toBe(database.blobs.get(sha256));
    }
    await engine.packages.closePackage(pkg.info.id);
  });

  it('keeps the bytes a check on the page reads of a slice of the file, before the copy and after a reopen', async () => {
    const source = new ResourceData();
    const file = await writeStudioFile(twoPages(source), 'package', {
      engine,
      generatorVersion: GENERATOR,
      data: source,
    });
    const data = new ResourceData();
    const opened = await readStudioFile(file, engine, data);
    // The logo, on the second page, is a slice of the file until it is checked: an autosave checks it on the page.
    const slice = opened.package!.slices.get(LOGO.sha256)!;
    expect(data.blob(LOGO.sha256)).toBe(slice);
    expect(await data.check(LOGO.sha256)).toBe(true);
    expect(data.blob(LOGO.sha256)).not.toBe(slice);
    expect(await sha256Hex((await data.bytes(LOGO.sha256))!)).toBe(LOGO.sha256);
    // After a save over the file and a reopen, the logo is a slice of the saved file, and a check keeps its bytes too.
    const other = new ResourceData();
    const again = await readStudioFile(file, engine, other);
    const saved = await writeStudioFile(again.document, 'package', {
      engine,
      generatorVersion: GENERATOR,
      opened: again.package,
      data: other,
    });
    const next = await reopenPackage(again.package!, saved, engine, other);
    const moved = next.slices.get(LOGO.sha256)!;
    expect(other.blob(LOGO.sha256)).toBe(moved);
    expect(await other.check(LOGO.sha256)).toBe(true);
    expect(other.blob(LOGO.sha256)).not.toBe(moved);
    // A resource the index let go meanwhile comes back from the saved file as a slice of it, kept the same way.
    const third = new ResourceData();
    const reread = await readStudioFile(saved, engine, third);
    third.retain(third.hashes());
    third.retain(third.hashes().filter((sha256) => sha256 !== LOGO.sha256));
    expect(third.has(LOGO.sha256)).toBe(false);
    const last = await reopenPackage(reread.package!, saved, engine, third);
    const back = last.slices.get(LOGO.sha256)!;
    expect(third.blob(LOGO.sha256)).toBe(back);
    expect(await third.check(LOGO.sha256)).toBe(true);
    expect(third.blob(LOGO.sha256)).not.toBe(back);
    await engine.packages.closePackage(opened.package!.info.id);
    await engine.packages.closePackage(next.info.id);
    await engine.packages.closePackage(last.info.id);
  });

  it('refuses a damaged resource in the background and on save, and keeps the rest', async () => {
    const source = new ResourceData();
    const design = twoPages(source);
    const good = new Uint8Array(
      await (
        await writeStudioFile(design, 'package', { engine, generatorVersion: GENERATOR, data: source })
      ).arrayBuffer(),
    );
    const data = new ResourceData();
    const probe = await readStudioFile(new Blob([good]), engine, new ResourceData());
    const pkg = probe.package!.info;
    // The logo, which the first page does not use, one byte of it changed in the file.
    const victim = pkg.resources.find((resource) => resource.span && !pkg.firstPage.includes(resource.item))!;
    expect(victim.sha256).toBe(LOGO.sha256);
    await engine.packages.closePackage(pkg.id);
    const damaged = good.slice();
    damaged[victim.span![0]] ^= 0xff;
    // A lazy open reads no resource of another page: the package opens.
    const opened = await readStudioFile(new Blob([damaged]), engine, data);
    const copy = await copyPackageResources(opened.package!, { engine, data });
    expect(copy.refused.map(({ sha256, error }) => [sha256, error.code])).toEqual([
      [victim.sha256, 'package.crc_mismatch'],
    ]);
    // The index holds the damaged bytes checked as failing, and every other resource checked.
    expect(data.checked(victim.sha256)).toBe(false);
    for (const resource of opened.document.resources)
      if (resource.sha256 !== victim.sha256) expect(data.checked(resource.sha256)).toBe(true);
    // A save refuses the damaged bytes, as a package and as a flat file.
    const asPackage = await refusal(
      writeStudioFile(opened.document, 'package', {
        engine,
        generatorVersion: GENERATOR,
        opened: opened.package,
        data,
      }),
    );
    expect(asPackage.code).toBe('package.crc_mismatch');
    const asFlat = await refusal(
      writeStudioFile(opened.document, 'flat', { engine, generatorVersion: GENERATOR, data }),
    );
    expect(asFlat.code).toBe('format.resource_data_mismatch');
    await engine.packages.closePackage(opened.package!.info.id);
    // Damaged on the first page, the open itself is refused.
    const first = pkg.resources.find((resource) => resource.sha256 === PNG.sha256)!;
    const broken = good.slice();
    broken[first.span![0] + 100] ^= 0xff;
    const index = new ResourceData();
    const error = await refusal(readStudioFile(new Blob([broken]), engine, index));
    expect(error.code).toBe('package.crc_mismatch');
    expect(studioFileErrorText(error, 'broken.mbs')).toBe(
      "Could not open broken.mbs: An entry's data does not match its CRC-32.",
    );
  });

  it('opens the saved file after a save to the same handle, and moves the index to it', async () => {
    const data = new ResourceData();
    const file = await packageOf('fixtures/v6/valid/leaflet-a5.json');
    const opened = await readStudioFile(file, engine, data);
    const saved = await writeStudioFile(opened.document, 'package', {
      engine,
      generatorVersion: GENERATOR,
      opened: opened.package,
      data,
    });
    const before = await bytesOf(opened.document, data);
    const next = await reopenPackage(opened.package!, saved, engine, data);
    // The old package is let go.
    expect((await refusal(engine.packages.checkPackageResources(opened.package!.info.id, [0]))).code).toBe(
      PACKAGE_CLOSED,
    );
    // The slices move to the saved file, unchecked; the first page's bytes, the worker's, need no file and stay.
    const firstPage = new Set(opened.package!.info.firstPage.map((item) => opened.document.resources[item].sha256));
    for (const resource of opened.document.resources) {
      expect(data.blob(resource.sha256) === next.slices.get(resource.sha256)).toBe(!firstPage.has(resource.sha256));
      expect(data.checked(resource.sha256)).toBe(firstPage.has(resource.sha256));
    }
    expect(await bytesOf(opened.document, data)).toEqual(before);
    const copy = await copyPackageResources(next, { engine, data });
    expect(copy.refused).toEqual([]);
    for (const resource of opened.document.resources) expect(data.checked(resource.sha256)).toBe(true);
    await engine.packages.closePackage(next.info.id);
  });
});

describe('the package calls through the engine worker (E3-23)', () => {
  const { port1, port2 } = new MessageChannel();
  const dispatcher = serveEngine(() => ({ studio, checkPackageFloor: false }), port2);
  const sdk = createWorkerSdk(port1, {
    ...createPrinterMethods(printerNode as unknown as PrinterSdkWasm),
    buildInfo: parseBuildInfo(studio.buildInfo()),
  });
  afterAll(() => {
    dispatcher.close();
    port1.close();
    port2.close();
  });
  const worker: StudioFileEngine = sdk.engine;

  it('opens, checks, copies and saves a package in the worker, and maps its refusals', async () => {
    const data = new ResourceData();
    const design = studioDesign(data);
    const saved = await writeStudioFile(design, 'package', { engine: worker, generatorVersion: GENERATOR, data });
    const other = new ResourceData();
    const opened = await readStudioFile(saved, worker, other);
    expect(canonicalDocumentJson(v6FileDocument(opened.document))).toBe(canonicalDocumentJson(v6FileDocument(design)));
    expect(await bytesOf(opened.document, other)).toEqual(await bytesOf(design, data));
    const copy = await copyPackageResources(opened.package!, { engine: worker, data: other });
    expect(copy.refused).toEqual([]);
    const again = await writeStudioFile(opened.document, 'package', {
      engine: worker,
      generatorVersion: GENERATOR,
      opened: opened.package,
      data: other,
    });
    expect(new Uint8Array(await again.arrayBuffer())).toEqual(new Uint8Array(await saved.arrayBuffer()));
    await worker.packages.closePackage(opened.package!.info.id);
    // A closed package is refused as such; a refusal of the reader crosses as an EngineError with a pointer.
    expect((await refusal(worker.packages.readPackageResource(opened.package!.info.id, 0))).code).toBe(PACKAGE_CLOSED);
    const zip = sdkFile('fixtures/package/invalid/' + firstInvalidPackage());
    const refused = await refusal(worker.packages.openPackage(new Blob([zip])));
    expect(refused.code).toMatch(/^package\./);
    const missing = await refusal(
      worker.packages.writePackage(new TextEncoder().encode(canonicalDocumentJson(v6FileDocument(design))), {
        generatorVersion: GENERATOR,
      }),
    );
    expect(missing.code).toBe('format.resource_data_missing');
  });
});

/**
 * `bytes`, a package, with the stored entry whose data starts at `start` changed at `at` bytes into it, and that
 * entry's CRC-32 written again in its local header and the central directory: only the SHA-256 tells the bytes are not
 * the resource's (`package.resource_hash`).
 */
function withHashOnlyDamage(bytes: Uint8Array<ArrayBuffer>, start: number, at: number): Uint8Array<ArrayBuffer> {
  const damaged = bytes.slice();
  const view = new DataView(damaged.buffer);
  let end = damaged.length - 22;
  while (view.getUint32(end, true) !== 0x06054b50) end--;
  const count = view.getUint16(end + 10, true);
  let entry = view.getUint32(end + 16, true);
  for (let index = 0; index < count; index++) {
    const local = view.getUint32(entry + 42, true);
    const dataStart = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    if (dataStart === start) {
      const size = view.getUint32(entry + 20, true);
      damaged[start + at] ^= 0xff;
      const crc = crc32(damaged.subarray(start, start + size));
      view.setUint32(entry + 16, crc, true);
      view.setUint32(local + 14, crc, true);
      return damaged;
    }
    entry +=
      46 + view.getUint16(entry + 28, true) + view.getUint16(entry + 30, true) + view.getUint16(entry + 32, true);
  }
  throw new Error('No entry starts there.');
}

/** A design whose first page shows the photo, with `count` resources of other bytes that no page uses. */
function withOffPage(data: ResourceData, count: number): LabelDocument {
  const design = studioDesign(data);
  const extra = Array.from({ length: count }, (_, index) => {
    const bytes = new Uint8Array(4096).map((_, at) => (at * 31 + index * 97 + 7) & 255);
    return { bytes, name: `extra-${index}.bin` };
  });
  return {
    ...design,
    resources: [
      ...design.resources,
      ...extra.map(({ bytes, name }) => {
        const sha256 = sha256Sync(bytes);
        data.putBytes(sha256, bytes, 'application/octet-stream', true);
        return { sha256, name, mediaType: 'application/octet-stream', byteLength: bytes.length };
      }),
    ],
  };
}
const sha256Sync = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

/** `engine` with its package calls watched: the ids it opened and closed. */
function watched(base: StudioFileEngine) {
  const openedIds: string[] = [];
  const closedIds: string[] = [];
  const packages = {
    ...base.packages,
    async openPackage(file: Blob) {
      const info = await base.packages.openPackage(file);
      openedIds.push(info.id);
      return info;
    },
    async closePackage(id: string) {
      closedIds.push(id);
      return base.packages.closePackage(id);
    },
  };
  return { engine: { ...base, packages } as StudioFileEngine, openedIds, closedIds };
}

describe("the review's cases (E3-23)", () => {
  // Read by the flat reader, by their first bytes; and the file Node's DecompressionStream accepts (E3-17).
  const NOT_PACKAGES = ['empty-file.mbs', 'mimetype-after-prefix.mbs', 'not-a-zip.mbs'];
  const NODE_KNOWN = ['deflate-trailing-bytes.mbs'];
  const invalid = contractTables().invalid.filter(
    (row) => !NOT_PACKAGES.includes(row.file) && !NODE_KNOWN.includes(row.file),
  );

  it.each(invalid.map((row) => [row.file, row] as const))(
    'refuses invalid/%s with its contract code and "Could not open", and leaves the index empty',
    async (file, row) => {
      const data = new ResourceData();
      const error = await refusal(
        readStudioFile(new Blob([sdkFile(`fixtures/package/invalid/${file}`)]), engine, data),
      );
      expect({ code: error.code, item: error.details?.item ?? null }).toEqual({ code: row.code, item: row.item });
      expect(studioFileErrorText(error, 'x.mbs')).toMatch(/^Could not open x\.mbs: /);
      expect(data.hashes()).toEqual([]);
    },
  );

  it('reads the zips that are no packages by their first bytes with the flat reader', async () => {
    for (const file of NOT_PACKAGES)
      expect(await studioFileKind(new Blob([sdkFile(`fixtures/package/invalid/${file}`)])), file).toBe('flat');
  });

  it('closes a package whose open is refused, leaves the index empty, and opens the good copy next with good bytes', async () => {
    const source = new ResourceData();
    const good = new Uint8Array(
      await (
        await writeStudioFile(twoPages(source), 'package', { engine, generatorVersion: GENERATOR, data: source })
      ).arrayBuffer(),
    );
    const probe = await readStudioFile(new Blob([good]), engine, new ResourceData());
    const photo = probe.package!.info.resources.find((resource) => resource.sha256 === PNG.sha256)!;
    await engine.packages.closePackage(probe.package!.info.id);
    const broken = good.slice();
    broken[photo.span![0] + 100] ^= 0xff;
    const { engine: watching, openedIds, closedIds } = watched(engine);
    const data = new ResourceData();
    const error = await refusal(readStudioFile(new Blob([broken]), watching, data));
    expect(error.code).toBe('package.crc_mismatch');
    expect(data.hashes()).toEqual([]);
    expect(closedIds).toEqual(openedIds);
    expect((await refusal(engine.packages.checkPackageResources(openedIds[0], [0]))).code).toBe(PACKAGE_CLOSED);
    // The good backup, in the same page.
    const opened = await readStudioFile(new Blob([good]), engine, data);
    expect(data.checked(PNG.sha256)).toBe(true);
    expect(data.blob(PNG.sha256)).not.toBe(opened.package!.slices.get(PNG.sha256));
    expect(await sha256Hex((await data.bytes(PNG.sha256))!)).toBe(PNG.sha256);
    const database = { storeBlobs: (hashes: Iterable<string>) => storeCopies(hashes, data) };
    const copy = await copyPackageResources(opened.package!, { engine, data, database });
    expect(copy.refused).toEqual([]);
    expect([...copy.stored].sort()).toEqual([PNG.sha256, LOGO.sha256].sort());
    const flat = await writeStudioFile(opened.document, 'flat', { engine, generatorVersion: GENERATOR, data });
    expect(flat.size).toBeGreaterThan(0);
    await engine.packages.closePackage(opened.package!.info.id);
    // The same where the damaged copy left its slice before the fix, as a damaged entry of the index would be.
    const left = new ResourceData();
    left.put(PNG.sha256, new Blob([broken.subarray(photo.span![0], photo.span![1])], { type: PNG.mediaType }));
    const again = await readStudioFile(new Blob([good]), engine, left);
    expect(left.checked(PNG.sha256)).toBe(true);
    expect(await sha256Hex((await left.bytes(PNG.sha256))!)).toBe(PNG.sha256);
    await engine.packages.closePackage(again.package!.info.id);
  });

  it('keeps the resources checked before a refused one, and the ones after it', async () => {
    const source = new ResourceData();
    const design = withOffPage(source, 3);
    const good = new Uint8Array(
      await (
        await writeStudioFile(design, 'package', { engine, generatorVersion: GENERATOR, data: source })
      ).arrayBuffer(),
    );
    const data = new ResourceData();
    const probe = await readStudioFile(new Blob([good]), engine, new ResourceData());
    const offPage = probe
      .package!.info.resources.filter((resource) => !probe.package!.info.firstPage.includes(resource.item))
      .sort((a, b) => a.span![0] - b.span![0]);
    await engine.packages.closePackage(probe.package!.info.id);
    expect(offPage).toHaveLength(3);
    const damaged = good.slice();
    damaged[offPage[1].span![0] + 10] ^= 0xff;
    const opened = await readStudioFile(new Blob([damaged]), engine, data);
    const copy = await copyPackageResources(opened.package!, { engine, data });
    expect(copy.refused.map(({ sha256, error }) => [sha256, error.code])).toEqual([
      [offPage[1].sha256, 'package.crc_mismatch'],
    ]);
    expect(data.checked(offPage[0].sha256)).toBe(true);
    expect(data.checked(offPage[2].sha256)).toBe(true);
    await engine.packages.closePackage(opened.package!.info.id);
  });

  it('refuses in the background bytes whose CRC-32 matches but whose SHA-256 does not, and on save', async () => {
    const source = new ResourceData();
    const good = new Uint8Array(
      await (
        await writeStudioFile(twoPages(source), 'package', { engine, generatorVersion: GENERATOR, data: source })
      ).arrayBuffer(),
    );
    const probe = await readStudioFile(new Blob([good]), engine, new ResourceData());
    const logo = probe.package!.info.resources.find((resource) => resource.sha256 === LOGO.sha256)!;
    await engine.packages.closePackage(probe.package!.info.id);
    const data = new ResourceData();
    const opened = await readStudioFile(new Blob([withHashOnlyDamage(good, logo.span![0], 20)]), engine, data);
    const copy = await copyPackageResources(opened.package!, { engine, data });
    expect(copy.refused).toEqual([
      {
        sha256: LOGO.sha256,
        error: expect.objectContaining({ code: 'package.resource_hash', details: { item: 1, field: '/resources' } }),
      },
    ]);
    expect(data.checked(LOGO.sha256)).toBe(false);
    const options = { engine, generatorVersion: GENERATOR, opened: opened.package, data };
    expect((await refusal(writeStudioFile(opened.document, 'package', options))).code).toBe('package.resource_hash');
    expect((await refusal(writeStudioFile(opened.document, 'flat', options))).code).toBe(
      'format.resource_data_mismatch',
    );
    await engine.packages.closePackage(opened.package!.info.id);
  });

  it('stops the copy where the design is replaced during the check, and stores only what the open checked', async () => {
    const source = new ResourceData();
    const file = await writeStudioFile(twoPages(source), 'package', {
      engine,
      generatorVersion: GENERATOR,
      data: source,
    });
    const data = new ResourceData();
    const opened = await readStudioFile(file, engine, data);
    const controller = new AbortController();
    const replacing: StudioFileEngine = {
      ...engine,
      packages: {
        ...engine.packages,
        async checkPackageResources(id, items) {
          const bytes = await engine.packages.checkPackageResources(id, items);
          controller.abort();
          return bytes;
        },
      },
    };
    const storeBlobs = vi.fn(async (_hashes: Iterable<string>) => new Map<string, Blob>());
    const copy = await copyPackageResources(opened.package!, {
      engine: replacing,
      data,
      database: { storeBlobs },
      signal: controller.signal,
    });
    expect(copy).toEqual({ stored: [], refused: [] });
    expect(data.checked(LOGO.sha256)).toBe(false);
    // The photo, on the first page, before the check of the logo; nothing after it.
    expect(storeBlobs.mock.calls.map(([hashes]) => [...hashes])).toEqual([[PNG.sha256]]);
    await engine.packages.closePackage(opened.package!.info.id);
  });

  it('gives the new file’s slice to a resource the index let go before a save to the same handle', async () => {
    const data = new ResourceData();
    const source = new ResourceData();
    const file = await writeStudioFile(twoPages(source), 'package', {
      engine,
      generatorVersion: GENERATOR,
      data: source,
    });
    const opened = await readStudioFile(file, engine, data);
    const saved = await writeStudioFile(opened.document, 'package', {
      engine,
      generatorVersion: GENERATOR,
      opened: opened.package,
      data,
    });
    // The logo's bytes went, as when the design no longer used it.
    data.retain([PNG.sha256]);
    data.retain([PNG.sha256]);
    expect(data.has(LOGO.sha256)).toBe(false);
    const next = await reopenPackage(opened.package!, saved, engine, data);
    expect(data.blob(LOGO.sha256)).toBe(next.slices.get(LOGO.sha256));
    expect(data.checked(LOGO.sha256)).toBe(false);
    await engine.packages.closePackage(next.info.id);
  });

  it('keeps the bytes of a save and of a copy into the blob store while a list lets them go', async () => {
    const data = new ResourceData();
    const design = twoPages(data);
    const saving = writeStudioFile(design, 'package', { engine, generatorVersion: GENERATOR, data });
    data.retain([]);
    data.retain([]);
    expect(data.has(PNG.sha256)).toBe(true);
    expect((await saving).size).toBeGreaterThan(0);
    expect(data.has(PNG.sha256)).toBe(false);
    // The blob store's copy pins the hashes it is asked for.
    const index = new ResourceData();
    const database = new EditorDatabase(storedDocuments, { resources: index, locks: null });
    index.putBytes(PNG.sha256, PNG.bytes, PNG.mediaType, true);
    const storing = database.storeBlobs([PNG.sha256]);
    index.retain([]);
    index.retain([]);
    expect([...(await storing).keys()]).toEqual([PNG.sha256]);
  });

  it('moves the index to the blob store’s copies with the real database, off the opened file', async () => {
    const data = new ResourceData();
    const database = new EditorDatabase(storedDocuments, { resources: data, locks: null });
    const source = new ResourceData();
    const file = await writeStudioFile(twoPages(source), 'package', {
      engine,
      generatorVersion: GENERATOR,
      data: source,
    });
    const opened = await readStudioFile(file, engine, data);
    const copy = await copyPackageResources(opened.package!, { engine, data, database });
    expect([...copy.stored].sort()).toEqual([PNG.sha256, LOGO.sha256].sort());
    for (const sha256 of [PNG.sha256, LOGO.sha256]) {
      expect(data.checked(sha256)).toBe(true);
      expect(data.blob(sha256)).not.toBe(opened.package!.slices.get(sha256));
      expect(await database.blob(sha256)).toBeDefined();
    }
    await engine.packages.closePackage(opened.package!.info.id);
  });

  it.each(GOLDENS)('saves %s through a package, as its bytes flat and as the same package again', async (path) => {
    const bytes = sdkFile(path);
    const source = new ResourceData();
    const flat = await readStudioFile(new Blob([bytes]), engine, source);
    const pkg = await writeStudioFile(flat.document, 'package', { engine, generatorVersion: GENERATOR, data: source });
    const data = new ResourceData();
    const opened = await readStudioFile(pkg, engine, data);
    await copyPackageResources(opened.package!, { engine, data });
    const saved = await writeStudioFile(opened.document, 'flat', { engine, generatorVersion: GENERATOR, data });
    expect(await text(saved)).toBe(new TextDecoder().decode(bytes));
    const again = await writeStudioFile(opened.document, 'package', {
      engine,
      generatorVersion: GENERATOR,
      opened: opened.package,
      data,
    });
    expect(new Uint8Array(await again.arrayBuffer())).toEqual(new Uint8Array(await pkg.arrayBuffer()));
    await engine.packages.closePackage(opened.package!.info.id);
  });
});

/** The blob store's copies of the checked bytes of `hashes`, as `EditorDatabase.storeBlobs` gives them. */
async function storeCopies(hashes: Iterable<string>, data: ResourceData) {
  const stored = new Map<string, Blob>();
  for (const sha256 of hashes) {
    const blob = data.checked(sha256) ? data.blob(sha256) : undefined;
    if (blob) stored.set(sha256, new Blob([await blob.arrayBuffer()], { type: blob.type }));
  }
  return stored;
}

describe('a file that changed on disk since it was opened (E3-23)', () => {
  const folder = mkdtempSync(join(tmpdir(), 'studio-file-'));
  afterAll(() => rmSync(folder, { recursive: true, force: true }));
  /** Writes `bytes` to `name` again, with a later time, as another program saving over the file does. */
  const overwrite = (path: string, bytes: Uint8Array) => {
    writeFileSync(path, bytes);
    const later = new Date(Date.now() + 5000);
    utimesSync(path, later, later);
  };

  it('refuses the copy and both saves with file.changed before the copy, and saves from the store after it', async () => {
    const source = new ResourceData();
    const bytes = new Uint8Array(
      await (
        await writeStudioFile(twoPages(source), 'package', { engine, generatorVersion: GENERATOR, data: source })
      ).arrayBuffer(),
    );
    for (const when of ['before', 'after'] as const) {
      const path = join(folder, `${when}.mbs`);
      writeFileSync(path, bytes);
      const data = new ResourceData();
      const opened = await readStudioFile(await openAsBlob(path), engine, data);
      const options = { engine, generatorVersion: GENERATOR, opened: opened.package, data };
      const database = { storeBlobs: (hashes: Iterable<string>) => storeCopies(hashes, data) };
      if (when === 'before') {
        overwrite(path, bytes);
        const copied = await refusal(copyPackageResources(opened.package!, { engine, data, database }));
        expect(copied).toEqual(fileChangedError());
        expect(await refusal(writeStudioFile(opened.document, 'package', options))).toEqual(fileChangedError());
        expect(await refusal(writeStudioFile(opened.document, 'flat', options))).toEqual(fileChangedError());
        expect(fileChangedError().message).toBe('The file changed while loading. Open it again.');
      } else {
        await copyPackageResources(opened.package!, { engine, data, database });
        overwrite(path, bytes);
        const saved = await writeStudioFile(opened.document, 'package', options);
        // Every byte of it reads: none is a slice of the file that changed.
        expect(new Uint8Array(await saved.arrayBuffer())).toEqual(bytes);
        expect(await text(await writeStudioFile(opened.document, 'flat', options))).toContain(PNG.sha256);
      }
      await engine.packages.closePackage(opened.package!.info.id);
    }
  });

  it('saves the resources the open checked from their bytes, not from a file that changed since', async () => {
    const source = new ResourceData();
    const bytes = new Uint8Array(
      await (
        await writeStudioFile(studioDesign(source), 'package', { engine, generatorVersion: GENERATOR, data: source })
      ).arrayBuffer(),
    );
    const path = join(folder, 'checked.mbs');
    writeFileSync(path, bytes);
    const data = new ResourceData();
    const opened = await readStudioFile(await openAsBlob(path), engine, data);
    // Every resource is on the first page: the open checked each and keeps the worker's bytes, none a slice.
    for (const { sha256 } of opened.document.resources) {
      expect(data.checked(sha256)).toBe(true);
      expect(data.blob(sha256)).not.toBe(opened.package!.slices.get(sha256));
    }
    overwrite(path, bytes);
    const options = { engine, generatorVersion: GENERATOR, opened: opened.package, data };
    const saved = await writeStudioFile(opened.document, 'package', options);
    expect(new Uint8Array(await saved.arrayBuffer())).toEqual(bytes);
    await engine.packages.closePackage(opened.package!.info.id);
  });

  it('refuses the copy with file.changed where the blob store cannot read the bytes it copies', async () => {
    const source = new ResourceData();
    const file = await writeStudioFile(studioDesign(source), 'package', {
      engine,
      generatorVersion: GENERATOR,
      data: source,
    });
    const data = new ResourceData();
    const opened = await readStudioFile(file, engine, data);
    const storeBlobs = async (): Promise<Map<string, Blob>> => {
      throw new DOMException('The file could not be read.', 'NotReadableError');
    };
    expect(await refusal(copyPackageResources(opened.package!, { engine, data, database: { storeBlobs } }))).toEqual(
      fileChangedError(),
    );
    await engine.packages.closePackage(opened.package!.info.id);
  });
});

describe('the background check in calls of 8 MiB (E3-23)', () => {
  it('checks at most 8 MiB a call, a larger resource alone, and stops between calls once replaced', async () => {
    const MiB = 1024 * 1024;
    const source = new ResourceData();
    const design = studioDesign(source);
    const sizes = [3 * MiB, 3 * MiB, 3 * MiB, 9 * MiB];
    const extra = sizes.map((size, index) => {
      const bytes = new Uint8Array(size).map((_, at) => (at * 13 + index * 101) & 255);
      const sha256 = sha256Sync(bytes);
      source.putBytes(sha256, bytes, 'application/octet-stream', true);
      return { sha256, name: `big-${index}.bin`, mediaType: 'application/octet-stream', byteLength: size };
    });
    const file = await writeStudioFile({ ...design, resources: [...design.resources, ...extra] }, 'package', {
      engine,
      generatorVersion: GENERATOR,
      data: source,
    });
    const calls: number[][] = [];
    const counting = (abortAfter?: AbortController): StudioFileEngine => ({
      ...engine,
      packages: {
        ...engine.packages,
        async checkPackageResources(id, items) {
          calls.push([...items]);
          const bytes = await engine.packages.checkPackageResources(id, items);
          abortAfter?.abort();
          return bytes;
        },
      },
    });
    const data = new ResourceData();
    const opened = await readStudioFile(file, engine, data);
    const copy = await copyPackageResources(opened.package!, { engine: counting(), data });
    expect(copy.refused).toEqual([]);
    const bytesOfCall = (items: number[]) =>
      items.reduce((sum, item) => sum + opened.document.resources[item].byteLength, 0);
    // In the file's order: each call takes the resources that come to 8 MiB at most, or one alone, and the next
    // resource would pass 8 MiB.
    expect(calls).toHaveLength(3);
    for (const [index, items] of calls.entries()) {
      expect(items.length === 1 || bytesOfCall(items) <= 8 * MiB).toBe(true);
      if (index + 1 < calls.length) expect(bytesOfCall([...items, calls[index + 1][0]])).toBeGreaterThan(8 * MiB);
    }
    expect(calls.flat().sort()).toEqual(
      extra.map((resource) => opened.document.resources.findIndex(({ sha256 }) => sha256 === resource.sha256)).sort(),
    );
    for (const resource of extra) expect(data.checked(resource.sha256)).toBe(true);
    await engine.packages.closePackage(opened.package!.info.id);
    // Replaced after the first call: no other call runs.
    calls.length = 0;
    const replaced = new ResourceData();
    const again = await readStudioFile(file, engine, replaced);
    const controller = new AbortController();
    const stopped = await copyPackageResources(again.package!, {
      engine: counting(controller),
      data: replaced,
      signal: controller.signal,
    });
    expect(stopped).toEqual({ stored: [], refused: [] });
    expect(calls).toHaveLength(1);
    await engine.packages.closePackage(again.package!.info.id);
  });
});

describe('the first page in calls of 8 MiB (E3-23)', () => {
  it('checks the first page at the open in calls of 8 MiB at most, and keeps every resource of it checked', async () => {
    const MiB = 1024 * 1024;
    const source = new ResourceData();
    const design = studioDesign(source);
    // Images on the first page whose bytes come to 15 MiB: the open reads them in two calls, not one.
    const big = [5 * MiB, 5 * MiB, 5 * MiB].map((size, index) => {
      const bytes = new Uint8Array(size).map((_, at) => (at * 7 + index * 31) & 255);
      bytes.set(PNG.bytes.subarray(0, 8));
      const sha256 = sha256Sync(bytes);
      source.putBytes(sha256, bytes, 'image/png', true);
      return { sha256, name: `big-${index}.png`, mediaType: 'image/png', byteLength: size };
    });
    const [page] = design.pages;
    const file = await writeStudioFile(
      {
        ...design,
        pages: [
          {
            ...page,
            elements: [
              ...page.elements,
              ...big.map((resource, index) => ({ ...imageElement(resource.sha256), id: `big-${index}` })),
            ],
          },
        ],
        resources: [...design.resources, ...big],
      },
      'package',
      { engine, generatorVersion: GENERATOR, data: source },
    );
    const calls: number[][] = [];
    const counting: StudioFileEngine = {
      ...engine,
      packages: {
        ...engine.packages,
        async checkPackageResources(id, items) {
          calls.push([...items]);
          return engine.packages.checkPackageResources(id, items);
        },
      },
    };
    const data = new ResourceData();
    const opened = await readStudioFile(file, counting, data);
    const { firstPage } = opened.package!.info;
    expect(firstPage).toHaveLength(4);
    expect(calls.flat()).toEqual(firstPage);
    expect(calls.length).toBeGreaterThan(1);
    // Each call 8 MiB at most, or one resource alone.
    for (const items of calls)
      if (items.length > 1)
        expect(items.reduce((sum, item) => sum + opened.document.resources[item].byteLength, 0)).toBeLessThanOrEqual(
          8 * MiB,
        );
    for (const resource of opened.document.resources) {
      expect(data.checked(resource.sha256)).toBe(true);
      expect(data.blob(resource.sha256)).not.toBe(opened.package!.slices.get(resource.sha256));
      // Its bytes by hash: an element-wise comparison of 15 MiB takes seconds.
      expect(sha256Sync((await data.bytes(resource.sha256))!)).toBe(resource.sha256);
    }
    await engine.packages.closePackage(opened.package!.info.id);
  });
});

describe('a package whose worker stopped during the open (E3-23)', () => {
  /** `engine`, whose first page's check finds the worker stopped `times` times. */
  function stopping(times: number) {
    const { engine: watching, openedIds, closedIds } = watched(engine);
    let left = times;
    const stops: StudioFileEngine = {
      ...watching,
      packages: {
        ...watching.packages,
        async checkPackageResources(id, items) {
          if (left-- > 0) throw packageClosedError();
          return watching.packages.checkPackageResources(id, items);
        },
      },
    };
    return { engine: stops, openedIds, closedIds };
  }

  it('opens again in the next worker, once, and says a second stop as any stopped call', async () => {
    const source = new ResourceData();
    const file = await writeStudioFile(studioDesign(source), 'package', {
      engine,
      generatorVersion: GENERATOR,
      data: source,
    });
    const once = stopping(1);
    const data = new ResourceData();
    const opened = await readStudioFile(file, once.engine, data);
    expect(once.openedIds).toHaveLength(2);
    expect(once.closedIds).toEqual([once.openedIds[0]]);
    expect(opened.package!.info.id).toBe(once.openedIds[1]);
    expect(data.checked(PNG.sha256)).toBe(true);
    await engine.packages.closePackage(opened.package!.info.id);
    const twice = stopping(2);
    const empty = new ResourceData();
    expect(await refusal(readStudioFile(file, twice.engine, empty))).toEqual(crashedError());
    expect(twice.closedIds).toEqual(twice.openedIds);
    expect(empty.hashes()).toEqual([]);
  });
});

describe("the second review's cases (E3-23)", () => {
  const folder = mkdtempSync(join(tmpdir(), 'studio-file-b-'));
  afterAll(() => rmSync(folder, { recursive: true, force: true }));
  const overwrite = (path: string, bytes: Uint8Array) => {
    writeFileSync(path, bytes);
    const later = new Date(Date.now() + 5000);
    utimesSync(path, later, later);
  };
  const packageBytes = async (design: (data: ResourceData) => LabelDocument) => {
    const source = new ResourceData();
    return new Uint8Array(
      await (
        await writeStudioFile(design(source), 'package', { engine, generatorVersion: GENERATOR, data: source })
      ).arrayBuffer(),
    );
  };

  it('refuses with file.changed an open whose file changed after it was picked, flat or package', async () => {
    const flat = sdkFile(GOLDENS[0]);
    const pkg = await packageBytes(studioDesign);
    for (const [name, bytes] of [
      ['picked.mbs.json', flat],
      ['picked.mbs', pkg],
    ] as const) {
      const path = join(folder, name);
      writeFileSync(path, bytes);
      const picked = await openAsBlob(path);
      overwrite(path, bytes);
      const data = new ResourceData();
      expect(await refusal(readStudioFile(picked, engine, data)), name).toEqual(fileChangedError());
      expect(data.hashes()).toEqual([]);
    }
  });

  it('maps a file that went away (NotFoundError) to file.changed, in the worker and on the page', async () => {
    class GoneBlob extends Blob {
      override slice(): Blob {
        return {
          size: 1,
          arrayBuffer: () => Promise.reject(new DOMException('The file is gone.', 'NotFoundError')),
        } as unknown as Blob;
      }
    }
    const gone = new GoneBlob([new Uint8Array(64)]);
    expect(isFileReadError(new DOMException('x', 'NotFoundError'))).toBe(true);
    expect(isFileReadError(new DOMException('x', 'NotReadableError'))).toBe(true);
    expect(isFileReadError(new DOMException('x', 'AbortError'))).toBe(false);
    expect(isFileReadError(new TypeError('x'))).toBe(false);
    expect(await refusal(engine.packages.openPackage(gone))).toEqual(fileChangedError());
    expect(await refusal(readStudioFile(gone, engine, new ResourceData()))).toEqual(fileChangedError());
  });

  it("maps a read Firefox aborts to file.changed: the worker's reads, the first bytes, a flat file's and a save's", async () => {
    // Firefox rejects every failed read of a Blob with AbortError, where Chromium says NotReadableError.
    const aborted = () => new DOMException('The operation was aborted. ', 'AbortError');
    /** A file whose reads abort once `broken`, or, where `whole`, whose read of itself does but slices still read. */
    class AbortingFile extends Blob {
      broken = false;
      constructor(
        parts: BlobPart[],
        readonly whole = false,
      ) {
        super(parts);
      }
      override arrayBuffer(): Promise<ArrayBuffer> {
        return this.broken || this.whole ? Promise.reject(aborted()) : super.arrayBuffer();
      }
      override slice(...args: Parameters<Blob['slice']>): Blob {
        if (!this.broken) return super.slice(...args);
        return { size: 1, arrayBuffer: () => Promise.reject(aborted()) } as unknown as Blob;
      }
    }
    const mapped = fileReadError(aborted());
    expect(mapped).toBeInstanceOf(DOMException);
    expect((mapped as DOMException).name).toBe('NotReadableError');
    expect(isFileReadError(mapped)).toBe(true);
    const other = new TypeError('x');
    expect(fileReadError(other)).toBe(other);
    // The package reader's source, as the worker reads the picked file.
    const broken = new AbortingFile([await packageBytes(twoPages)]);
    broken.broken = true;
    expect(
      await blobSource(broken)
        .read(0, 1)
        .catch((error: unknown) => (error as Error).name),
    ).toBe('NotReadableError');
    expect(await refusal(engine.packages.openPackage(broken))).toEqual(fileChangedError());
    // The first bytes, which choose the reader.
    expect(await refusal(readStudioFile(broken, engine, new ResourceData()))).toEqual(fileChangedError());
    // A flat file, whose first bytes read and whose whole does not.
    const flat = new AbortingFile([sdkFile('fixtures/v6/valid/label-thermal.json')], true);
    expect(await studioFileKind(flat)).toBe('flat');
    expect(await refusal(readStudioFile(flat, engine, new ResourceData()))).toEqual(fileChangedError());
    // A package whose file changes after its open: the background copy, in the package host, and a save from it.
    const file = new AbortingFile([await packageBytes(twoPages)]);
    const data = new ResourceData();
    const opened = await readStudioFile(file, engine, data);
    file.broken = true;
    expect(await refusal(copyPackageResources(opened.package!, { engine, data }))).toEqual(fileChangedError());
    expect(data.checked(LOGO.sha256)).toBe(false);
    expect(
      await refusal(
        writeStudioFile(opened.document, 'package', {
          engine,
          generatorVersion: GENERATOR,
          opened: opened.package,
          data,
        }),
      ),
    ).toEqual(fileChangedError());
    await engine.packages.closePackage(opened.package!.info.id);
    // The package writer, reading a resource the page holds as a slice of another picked file.
    const held = new ResourceData();
    const design = twoPages(held);
    const slice = new AbortingFile([LOGO.bytes]);
    slice.broken = true;
    // Checked, so that the writer, not a check before it, reads the slice.
    expect(held.rebase(LOGO.sha256, slice, true, true)).toBe(true);
    expect(
      await refusal(writeStudioFile(design, 'package', { engine, generatorVersion: GENERATOR, data: held })),
    ).toEqual(fileChangedError());
  });

  it('keeps no open package for an open it refuses', async () => {
    const id = '00000000-0000-4000-8000-000000000023';
    const uuid = vi.spyOn(globalThis.crypto, 'randomUUID').mockReturnValue(id);
    try {
      const missing = new Blob([sdkFile('fixtures/package/invalid/resource-missing.mbs')]);
      expect((await refusal(engine.packages.openPackage(missing))).code).toBe('package.missing_resource');
      expect(uuid).not.toHaveBeenCalled();
      expect((await refusal(engine.packages.checkPackageResources(id, [0]))).code).toBe(PACKAGE_CLOSED);
    } finally {
      uuid.mockRestore();
    }
  });

  it('opens a package again from the file a save wrote over the one it came from, and copies from there', async () => {
    const bytes = await packageBytes(twoPages);
    const path = join(folder, 'uploaded.mbs');
    writeFileSync(path, bytes);
    const data = new ResourceData();
    const opened = await readStudioFile(await openAsBlob(path), engine, data);
    // Saved over the same file, as the save picker may be pointed at the file an Upload read.
    const saved = await writeStudioFile(opened.document, 'package', {
      engine,
      generatorVersion: GENERATOR,
      opened: opened.package,
      data,
    });
    overwrite(path, new Uint8Array(await saved.arrayBuffer()));
    const stale = await opened
      .package!.file.slice(0, 1)
      .arrayBuffer()
      .then(
        () => 'reads',
        (error: unknown) => (error as Error).name,
      );
    expect(stale).toBe('NotReadableError');
    expect(await refusal(copyPackageResources(opened.package!, { engine, data }))).toEqual(fileChangedError());
    const next = await reopenPackage(opened.package!, await openAsBlob(path), engine, data);
    const copy = await copyPackageResources(next, { engine, data });
    expect(copy.refused).toEqual([]);
    expect(data.checked(LOGO.sha256)).toBe(true);
    expect(await sha256Hex((await data.bytes(LOGO.sha256))!)).toBe(LOGO.sha256);
    // A reopen from a file that no longer reads says file.changed, not the browser's own error.
    const gone = await openAsBlob(path);
    overwrite(path, bytes);
    expect(await refusal(reopenPackage(next, gone, engine, data))).toEqual(fileChangedError());
    await engine.packages.closePackage(next.info.id);
    // As where the browser's own read error reaches the page.
    const raw: StudioFileEngine = {
      ...engine,
      packages: {
        ...engine.packages,
        openPackage: () => Promise.reject(new DOMException('The file could not be read.', 'NotReadableError')),
      },
    };
    expect(await refusal(reopenPackage(next, gone, raw, data))).toEqual(fileChangedError());
  });

  it('stores nothing once the design is replaced after the check, before the copy into the store', async () => {
    const source = new ResourceData();
    const good = new Uint8Array(
      await (
        await writeStudioFile(withOffPage(source, 2), 'package', { engine, generatorVersion: GENERATOR, data: source })
      ).arrayBuffer(),
    );
    const probe = await readStudioFile(new Blob([good]), engine, new ResourceData());
    const offPage = probe.package!.info.resources.filter(
      (resource) => !probe.package!.info.firstPage.includes(resource.item),
    );
    expect(offPage).toHaveLength(2);
    await engine.packages.closePackage(probe.package!.info.id);
    const damaged = good.slice();
    damaged[offPage[0].span![0] + 10] ^= 0xff;
    for (const when of ['after the worker', 'settling the refused one'] as const) {
      const controller = new AbortController();
      // The design is replaced while the page checks the refused resource's bytes, after every call.
      class Replacing extends ResourceData {
        override async check(sha256: string) {
          const checked = await super.check(sha256);
          if (when === 'settling the refused one') controller.abort();
          return checked;
        }
      }
      const data = new Replacing();
      const opened = await readStudioFile(new Blob([damaged]), engine, data);
      // Or as the worker's call that checked the good one ends, before the page stores it.
      const replacing: StudioFileEngine = {
        ...engine,
        packages: {
          ...engine.packages,
          async checkPackageResources(id, items) {
            const bytes = await engine.packages.checkPackageResources(id, items);
            if (when === 'after the worker') controller.abort();
            return bytes;
          },
        },
      };
      const storeBlobs = vi.fn(async (hashes: Iterable<string>) => {
        const asked = [...hashes];
        return new Map(asked.map((sha256) => [sha256, new Blob([], { type: 'x' })]));
      });
      const copy = await copyPackageResources(opened.package!, {
        engine: replacing,
        data,
        database: { storeBlobs },
        signal: controller.signal,
      });
      expect(controller.signal.aborted).toBe(true);
      expect(copy.stored).toEqual([]);
      // The first page's bytes, which the open checked, are stored first; then the good one's call, unless the design
      // was replaced as it ended; never the refused one, and nothing after the replacement.
      const firstPage = opened.package!.info.firstPage.map((item) => opened.document.resources[item].sha256);
      expect(storeBlobs.mock.calls.map(([hashes]) => [...hashes])).toEqual(
        when === 'after the worker' ? [firstPage] : [firstPage, [offPage[1].sha256]],
      );
      await engine.packages.closePackage(opened.package!.info.id);
    }
  });
});

describe('a package whose worker stopped (E3-23)', () => {
  it('is closed: its check and copy say so, and a save falls back to the page’s bytes', async () => {
    const ports: MessagePort[] = [];
    const dispatchers: { close(): void }[] = [];
    const start = () => {
      const { port1, port2 } = new MessageChannel();
      dispatchers.push(serveEngine(() => ({ studio, checkPackageFloor: false }), port2));
      ports.push(port1, port2);
      return port1;
    };
    const first = start();
    const sdk = createWorkerSdk(
      first,
      {
        ...createPrinterMethods(printerNode as unknown as PrinterSdkWasm),
        buildInfo: parseBuildInfo(studio.buildInfo()),
      },
      { startWorker: () => start() },
    );
    try {
      const worker: StudioFileEngine = sdk.engine;
      const source = new ResourceData();
      const saved = await writeStudioFile(twoPages(source), 'package', {
        engine: worker,
        generatorVersion: GENERATOR,
        data: source,
      });
      const data = new ResourceData();
      const opened = await readStudioFile(saved, worker, data);
      // The worker stops, as an error event says.
      first.dispatchEvent(new Event('error'));
      expect((await refusal(worker.packages.checkPackageResources(opened.package!.info.id, [1]))).code).toBe(
        PACKAGE_CLOSED,
      );
      expect((await refusal(copyPackageResources(opened.package!, { engine: worker, data }))).code).toBe(
        PACKAGE_CLOSED,
      );
      const again = await writeStudioFile(opened.document, 'package', {
        engine: worker,
        generatorVersion: GENERATOR,
        opened: opened.package,
        data,
      });
      expect(new Uint8Array(await again.arrayBuffer())).toEqual(new Uint8Array(await saved.arrayBuffer()));
    } finally {
      for (const dispatcher of dispatchers) dispatcher.close();
      for (const port of ports) port.close();
    }
  });
});
