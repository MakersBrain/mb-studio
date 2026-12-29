// SPDX-License-Identifier: AGPL-3.0-or-later
import { readdirSync, readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import * as printerNode from '@makersbrain/printer-sdk/node';
import * as studioNode from '@makersbrain/studio-sdk/node';
import { afterAll, describe, expect, it } from 'vitest';
import { ResourceData, canonicalBytes } from '../src/core/resource-data.js';
import { fromV6Document, v6FileDocument } from '../src/core/v6-document.js';
import { createLocalEngine, type EditorEngine } from '../src/engine/editor-engine.js';
import { isEngineError, type EngineError } from '../src/engine/engine.js';
import { PACKAGE_CLOSED } from '../src/engine/package-host.js';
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
    for (const sha256 of hashes) {
      expect(data.blob(sha256)).toBe(pkg.slices.get(sha256));
      expect(data.checked(sha256)).toBe(firstPage.has(sha256));
    }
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
    for (const resource of opened.document.resources) {
      expect(data.blob(resource.sha256)).toBe(next.slices.get(resource.sha256));
      expect(data.checked(resource.sha256)).toBe(false);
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
