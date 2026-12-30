// SPDX-License-Identifier: AGPL-3.0-or-later
import 'fake-indexeddb/auto';
import { execFileSync } from 'node:child_process';
import { IDBFactory } from 'fake-indexeddb';
import * as studioNode from '@makersbrain/studio-sdk/node';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  withPageElements,
  activePage,
  EditorDatabase,
  JobJournal,
  createAutosaver,
  ResourceDataMissingError,
  addResource,
  createEditorStore,
  defaultDocument,
  documentTexts,
  readStoredAsset,
  serializeDocument,
  storedDocuments,
  toSdkDocument,
  type Font,
  type LabelDocument,
  type PersistedJob,
  type ResourceFile,
  type StoredDocumentCodec,
  type StoreName,
} from '../src/index.js';
import { emptyCarry, type V5Carry } from '../src/core/v5-carry.js';
import type { ResourceTexts } from '../src/core/v5-resources.js';
import { ResourceData, adoptResource, resourceData } from '../src/core/resource-data.js';
import { detachedResources } from '../src/formats/stored-resources.js';
import {
  blobSource,
  blobStoreResources,
  isPackageError,
  openPackage,
  writePackage,
  type PackageSinks,
  type StudioSdkWasm,
} from '../src/engine/index.js';
import { isEngineError } from '../src/engine/engine.js';
import type { StudioDocument } from '../src/model/generated.js';
import { readFlatFile } from '../src/formats/flat-file.js';
import { sdkDir, sdkFile, sdkRef, sdkText } from './helpers/package/sdk.js';
import { FakeLocks } from './helpers/fake-locks.js';
import { studioMethods } from './helpers/studio-methods.js';
import { parseV5Document, serializeV5Document, storedV5Documents } from '../src/formats/v5-file.js';

/**
 * Stories E3-19 and E3-20: the blob store. `EditorDatabase` keeps the bytes of a stored document's resources once, by
 * SHA-256, in the store `blobs` of version 2 of the database, and stores the rest of the v5 file's value with `null` in
 * their place. Since E3-20 the document the editor holds has no bytes: the page's index (`core/resource-data.ts`) holds
 * them, and reading a stored document to open it puts the store's blobs into that index, so a stored document reads
 * back as the file it was, its bytes beside it. An autosave writes only the blobs that are new; the blobs no stored
 * document or autosave names and no tab holds are deleted when the library changes, never one that a write in flight
 * names; the upgrade from version 1 keeps every store and entry; and E3-18's package writer reads the store through
 * `blobStoreResources`.
 */

// Each test has a browser profile of its own.
beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
});

/**
 * A tab of the editor: its database, the index of bytes it opens designs into and writes them from, and the Web Locks
 * it shares with the other tabs of its origin (`null`, a browser without them).
 */
function tab(locks: FakeLocks | null = null, data = new ResourceData()) {
  return { data, database: new EditorDatabase(storedV5Documents, { resources: data, locks }) };
}
const hex = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
const sha256 = async (bytes: Uint8Array<ArrayBuffer>) =>
  hex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
/** `length` bytes that differ with `seed`. */
const someBytes = (seed: number, length = 96) => Uint8Array.from({ length }, (_, index) => (index * 31 + seed) & 255);
/** The base64 of each resource `resource` made, by SHA-256. */
const textOf = new Map<string, string>();
/** The bytes of a resource as a file holds them, which `textOf` keeps by hash. */
async function resource(name: string, bytes: Uint8Array<ArrayBuffer>, mediaType = 'image/png'): Promise<ResourceFile> {
  const file = {
    sha256: await sha256(bytes),
    name,
    mediaType,
    byteLength: bytes.length,
    dataBase64: Buffer.from(bytes).toString('base64'),
  };
  textOf.set(file.sha256, file.dataBase64);
  return file;
}
/** The bytes of the files `resource` made, as the v5 writer takes them. */
const fileTexts: ResourceTexts = (item) => textOf.get(item.sha256) ?? '';
/**
 * A design showing each image resource of `resources`, with `fonts`: the document holds no bytes, and `data`, when
 * given, holds them, as the editor's index holds those of a file it opens.
 */
function design(title: string, resources: ResourceFile[], fonts: Font[] = [], data?: ResourceData): LabelDocument {
  const document = defaultDocument('2030-01-01T00:00:00.000Z');
  const labelled = {
    ...document,
    title,
    resources: resources.map((item) =>
      data ? adoptResource(item, data) : (({ dataBase64: _, ...rest }) => rest)(item),
    ),
    fonts,
  };
  return withPageElements(
    labelled,
    resources
      .filter((item) => item.mediaType.startsWith('image/'))
      .map((item, index) => ({
        id: `image-${index}`,
        name: item.name,
        type: 'image' as const,
        visible: true,
        locked: false,
        transform: { x: 1000 + index * 1000, y: 1000, width: 10_000, height: 10_000, rotation: 0 },
        resource: item.sha256,
        fit: 'contain' as const,
      })),
  );
}
const fontOf = (file: ResourceFile): Font => ({
  id: 'face',
  family: 'Face',
  weight: 400,
  style: 'normal',
  source: { resource: file.sha256 },
});
const blobKeys = async (database: EditorDatabase) =>
  (await database.entries<Blob>('blobs')).map((entry) => String(entry.key)).sort();
const blobBytes = async (database: EditorDatabase, hash: string) =>
  new Uint8Array(await (await database.blob(hash))!.arrayBuffer());
/** The hashes stored entries name that the blob store lacks: always none. */
async function missingBlobs(database: EditorDatabase) {
  const blobs = new Set(await blobKeys(database));
  const named = [
    ...(await database.entries<unknown>('documents')).map((entry) => detachedResources(entry.value)),
    ...(await database.entries<{ document: unknown }>('autosaves')).map((entry) =>
      detachedResources(entry.value.document),
    ),
  ].flat();
  return named.filter((hash) => !blobs.has(hash));
}
/**
 * The v5 corpus `npm run check:v5-corpus` checks, at the Studio SDK pin: `<name>.mbs.json`, the file, and
 * `<name>.editor.json`, what a build before E3-07 stored for it. (The check's own reader, in tools/convert-v5-corpus,
 * runs in the pure project only.)
 */
const CORPUS = 'tools/convert-v5/fixtures/v5';
const corpusNames = () =>
  execFileSync('git', ['-C', sdkDir, 'ls-tree', '--name-only', `${sdkRef}:${CORPUS}`], { encoding: 'utf8' })
    .split('\n')
    .filter((name) => name.endsWith('.mbs.json'))
    .map((name) => name.slice(0, -'.mbs.json'.length));
const corpusFile = (name: string) => sdkText(`${CORPUS}/${name}`);
/** What reading the v5 file of `document` gives, as an entry stored with its bytes reads (story E3-07). */
function asRead(document: LabelDocument) {
  const { document: read, carry } = storedV5Documents.decode(toSdkDocument(document, emptyCarry(), fileTexts));
  return { document: read, carry };
}
/** What opening the stored `document` gives: what reading its file gives, with every resource's bytes read. */
const asOpened = (document: LabelDocument) => ({ ...asRead(document), missing: [] });
/** The value the editor stores for `document`: its v5 file's, with `null` in place of every resource's bytes. */
const withoutBytes = (document: LabelDocument) => storedV5Documents.encode(document, emptyCarry(), () => null);
/**
 * Stores `document` as another tab of the same browser would have, with its bytes in the blob store (or `other` bytes
 * under its image's hash), without this page checking them.
 */
async function storeElsewhere(database: EditorDatabase, document: LabelDocument, other?: Uint8Array<ArrayBuffer>) {
  await database.put('documents', document.id, withoutBytes(document));
  for (const item of document.resources) {
    const bytes = other ?? Uint8Array.from(Buffer.from(textOf.get(item.sha256)!, 'base64'));
    await database.put('blobs', item.sha256, new Blob([bytes], { type: item.mediaType }));
  }
}
/** The index's next two lists in use: the first keeps what was put since the one before (`ResourceData.retain`). */
function letGo(data: ResourceData, keep: string[] = []) {
  data.retain(keep);
  data.retain(keep);
}

describe('the blob store (stories E3-19 and E3-20)', () => {
  it('stores a document without its resource bytes, keeps them once by SHA-256, and opens the same document back', async () => {
    const { data, database } = tab();
    const image = await resource('logo.png', someBytes(1));
    const file = await resource('Face.ttf', someBytes(2), 'font/ttf');
    const document = design('Two resources', [image, file], [fontOf(file)], data);
    await database.saveDocument(document, emptyCarry());
    const stored = (await database.get('documents', document.id)) as ReturnType<typeof toSdkDocument>;
    // The v5 file's value, with null in place of each resource's bytes and of the editor state font's.
    expect(stored.resources.map((item) => [item.sha256, item.dataBase64])).toEqual([
      [image.sha256, null],
      [file.sha256, null],
    ]);
    const state = stored.extensions['makersbrain.editor:state'] as { fonts: { data: unknown }[] };
    expect(state.fonts.map((font) => font.data)).toEqual([null]);
    expect(detachedResources(stored).sort()).toEqual([image.sha256, file.sha256].sort());
    // Byte for byte the file's value, keys in their order, but for the bytes.
    expect(JSON.stringify(stored)).toBe(JSON.stringify(withoutBytes(document)));
    expect(JSON.stringify(stored)).not.toContain(image.dataBase64);
    // Each resource's bytes once, as a Blob of its media type.
    expect(await blobKeys(database)).toEqual([image.sha256, file.sha256].sort());
    expect((await database.blob(image.sha256))?.type).toBe('image/png');
    expect((await database.blob(file.sha256))?.type).toBe('font/ttf');
    expect(await blobBytes(database, image.sha256)).toEqual(someBytes(1));
    expect(await blobBytes(database, file.sha256)).toEqual(someBytes(2));
    expect(await database.blob('0'.repeat(64))).toBeUndefined();
    // Opened in another tab, it is the same document, and that tab's index holds the store's bytes.
    const other = tab();
    const opened = await other.database.getDocument(document.id);
    expect(opened).toEqual(asOpened(document));
    expect(JSON.stringify(opened)).not.toContain(image.dataBase64);
    expect(other.data.blob(image.sha256)).toBeInstanceOf(Blob);
    expect(await other.data.text(image.sha256)).toBe(image.dataBase64);
    expect(await other.data.text(file.sha256)).toBe(file.dataBase64);
    // Saved to a file from there, it is the file reading it gives.
    const read = asRead(document);
    expect(await serializeV5Document(opened!.document, opened!.carry, other.data)).toBe(
      JSON.stringify(toSdkDocument(read.document, read.carry, fileTexts), null, 2) + '\n',
    );
    expect(await other.database.listDocuments()).toEqual([asRead(document)]);
    // An autosave is stored the same way.
    await database.autosave(document, emptyCarry());
    const draft = (await database.get('autosaves', document.id)) as { document: unknown };
    expect(draft.document).toEqual(stored);
    expect(await database.latestAutosave()).toMatchObject(asOpened(document));
    expect(await missingBlobs(database)).toEqual([]);
  });

  it('writes only the blobs that are new', async () => {
    const { data, database } = tab();
    const puts = vi.spyOn(IDBObjectStore.prototype, 'put');
    const blobPuts = () => puts.mock.contexts.filter((store) => (store as IDBObjectStore).name === 'blobs').length;
    try {
      const image = await resource('a.png', someBytes(3));
      const document = design('Edited', [image], [], data);
      await database.autosave(document, emptyCarry());
      expect(blobPuts()).toBe(1);
      for (let edit = 0; edit < 3; edit++)
        await database.autosave({ ...document, title: `Edit ${edit}` }, emptyCarry());
      expect(blobPuts()).toBe(1);
      // The library's save of the same design writes no blob either.
      await database.saveDocument(document, emptyCarry());
      expect(blobPuts()).toBe(1);
      // A new image is the one new blob.
      const second = await resource('b.png', someBytes(4));
      await database.autosave(design('Edited', [image, second], [], data), emptyCarry());
      expect(blobPuts()).toBe(2);
      expect(await blobKeys(database)).toEqual([image.sha256, second.sha256].sort());
    } finally {
      puts.mockRestore();
    }
  });

  it('stores one blob for the same image in two designs', async () => {
    const { data, database } = tab();
    const image = await resource('photo.png', someBytes(5));
    // The same bytes inserted in two designs: two resource objects with one SHA-256.
    const first = design('First', [image], [], data);
    const second = design('Second', [{ ...image, name: 'photo copy.png' }], [], data);
    await database.saveDocument(first, emptyCarry());
    await database.saveDocument(second, emptyCarry());
    await database.autosave(second, emptyCarry());
    expect(await blobKeys(database)).toEqual([image.sha256]);
    for (const id of [first.id, second.id])
      expect(detachedResources(await database.get('documents', id))).toEqual([image.sha256]);
    expect((await database.listDocuments()).map((item) => item.document.title).sort()).toEqual(['First', 'Second']);
  });

  it('stores the bytes a resource carries itself, as a caller outside the editor gives them', async () => {
    const { data, database } = tab();
    const image = await resource('carried.png', someBytes(6));
    const document = design('Carried', [image]);
    await database.saveDocument({ ...document, resources: [image] }, emptyCarry());
    expect(await blobKeys(database)).toEqual([image.sha256]);
    expect(await missingBlobs(database)).toEqual([]);
    expect(await data.text(image.sha256)).toBe(image.dataBase64);
    expect(await tab().database.getDocument(document.id)).toEqual(asOpened(document));
  });

  it('keeps in the stored entry the bytes it cannot check, as before E3-19', async () => {
    const { data, database } = tab();
    const zero = Uint8Array.of(0);
    const named = await resource('named.png', someBytes(6));
    const wrong = await sha256(someBytes(7));
    const stray = await resource('stray.png', zero);
    textOf.set('h-not-a-hash', named.dataBase64);
    textOf.set(wrong, named.dataBase64);
    // The bytes of its SHA-256, in base64 that is not the canonical form ("AA==" is).
    textOf.set(stray.sha256, 'AB==');
    const resources: ResourceFile[] = [
      // Not a SHA-256.
      { ...named, sha256: 'h-not-a-hash', name: 'fake.png' },
      // A SHA-256 of other bytes.
      { ...named, sha256: wrong, name: 'wrong.png' },
      { ...stray, dataBase64: 'AB==' },
    ];
    const document = design('Unchecked', resources, [], data);
    await database.saveDocument(document, emptyCarry());
    const stored = (await database.get('documents', document.id)) as ReturnType<typeof toSdkDocument>;
    expect(stored).toEqual(toSdkDocument(document, emptyCarry(), fileTexts));
    expect(stored.resources.map((item) => item.dataBase64)).toEqual([named.dataBase64, named.dataBase64, 'AB==']);
    expect(await blobKeys(database)).toEqual([]);
    // Opened in another tab, the index holds each text as the entry held it.
    const other = tab();
    const opened = (await other.database.getDocument(document.id))!;
    expect(opened).toEqual(asOpened(document));
    expect(await other.data.text(stray.sha256)).toBe('AB==');
    // Saved again, they are still checked, and stay in the entry.
    await other.database.saveDocument(opened.document, emptyCarry());
    expect(detachedResources(await database.get('documents', document.id))).toEqual([]);
    expect(await database.get('documents', document.id)).toEqual(
      toSdkDocument(opened.document, emptyCarry(), fileTexts),
    );
    expect(await blobKeys(database)).toEqual([]);
  });

  it('reads an entry stored before E3-19 with its bytes, and moves them to the blob store at its next save', async () => {
    const { data, database } = tab();
    const image = await resource('logo.png', someBytes(8));
    const document = design('Stored by E3-07', [image]);
    // What E3-07 to E3-18 stored: the v5 file's value, bytes included.
    await database.put('documents', document.id, toSdkDocument(document, emptyCarry(), fileTexts));
    expect(await database.listDocuments()).toEqual([asRead(document)]);
    expect(data.hashes()).toEqual([]);
    const opened = (await database.getDocument(document.id))!;
    expect(opened).toEqual(asOpened(document));
    expect(await data.text(image.sha256)).toBe(image.dataBase64);
    expect(await database.get('documents', document.id)).toEqual(toSdkDocument(document, emptyCarry(), fileTexts));
    expect(await blobKeys(database)).toEqual([]);
    await database.saveDocument(opened.document, emptyCarry());
    expect(detachedResources(await database.get('documents', document.id))).toEqual([image.sha256]);
    expect(await blobKeys(database)).toEqual([image.sha256]);
  });

  it('opens a design whose blob is missing without those bytes, names them, and writes it once they are not used', async () => {
    const { data, database } = tab();
    const [kept, gone] = await Promise.all([resource('kept.png', someBytes(9)), resource('gone.png', someBytes(10))]);
    const document = design('Lost bytes', [kept, gone], [], data);
    await database.saveDocument(document, emptyCarry());
    await database.delete('blobs', gone.sha256);
    // Listed as stored, and opened with the resource the store lacks, which the editor shows as a missing asset.
    expect(await database.listDocuments()).toHaveLength(1);
    const other = tab();
    const opened = (await other.database.getDocument(document.id))!;
    expect(opened.missing).toEqual([gone.sha256]);
    expect(opened.document.resources.map((item) => item.sha256)).toEqual([kept.sha256, gone.sha256]);
    expect(other.data.has(gone.sha256)).toBe(false);
    expect(other.data.has(kept.sha256)).toBe(true);
    // No file, export or print request is written while an element shows it.
    await expect(serializeV5Document(opened.document, opened.carry, other.data)).rejects.toBeInstanceOf(
      ResourceDataMissingError,
    );
    // An autosave keeps naming the blob, so the design opens the same way again.
    await other.database.autosave(opened.document, opened.carry);
    const draft = (await database.get<{ document: unknown }>('autosaves', document.id))!;
    expect(detachedResources(draft.document).sort()).toEqual([kept.sha256, gone.sha256].sort());
    expect((await tab().database.latestAutosave())?.missing).toEqual([gone.sha256]);
    // Once its image is deleted, the resource nothing uses is left out of the file and of the stored entry.
    const edited = withPageElements(
      opened.document,
      activePage(opened.document).elements.filter((item) => item.id !== 'image-1'),
    );
    const file = JSON.parse(await serializeV5Document(edited, opened.carry, other.data)) as { resources: unknown[] };
    expect(file.resources).toHaveLength(1);
    await other.database.saveDocument(edited, opened.carry);
    expect(detachedResources(await database.get('documents', document.id))).toEqual([kept.sha256]);
    expect((await tab().database.getDocument(document.id))?.missing).toEqual([]);
  });

  it('checks the bytes of a blob when it opens a design, once per page, and leaves out bytes that are not its own', async () => {
    const { data, database } = tab();
    const image = await resource('kept.png', someBytes(11, 4096));
    const document = design('Checked bytes', [image]);
    // Stored by another tab: this page has not checked these bytes.
    await storeElsewhere(database, document);
    const digest = vi.spyOn(crypto.subtle, 'digest');
    try {
      const read = (await database.getDocument(document.id))!.document;
      expect(read).toEqual(asRead(document).document);
      expect(digest).toHaveBeenCalledOnce();
      // A second open of the same design, in this index or another of the page, and the next autosave hash nothing.
      expect((await database.getDocument(document.id))!.document).toEqual(read);
      expect(await tab().database.getDocument(document.id)).toBeDefined();
      await database.autosave({ ...read, title: 'Edited' }, emptyCarry());
      expect(digest).toHaveBeenCalledOnce();
      expect(data.checked(image.sha256)).toBe(true);
    } finally {
      digest.mockRestore();
    }
    // Other bytes under a SHA-256 this page has not checked, which no write of the editor stores, never reach a
    // document it opens: it opens without them.
    const other = design('Other bytes', [await resource('other.png', someBytes(12, 4096))]);
    await storeElsewhere(database, other, someBytes(13, 4096));
    const opened = (await database.getDocument(other.id))!;
    expect(opened.missing).toEqual([other.resources[0].sha256]);
    expect(data.has(other.resources[0].sha256)).toBe(false);
    expect(detachedResources(await database.get('documents', other.id))).toEqual([other.resources[0].sha256]);
  });

  it('stores the good bytes of a hash saved at once after a second file brings them over a damaged first form', async () => {
    // Large enough that checking the forms takes a while: the write and the file come before it ends.
    const image = await resource('second.png', someBytes(61, 1 << 20));
    const damaged = someBytes(62, 1 << 20);
    const { data, database } = tab();
    data.putText(image.sha256, Buffer.from(damaged).toString('base64'), 'image/png');
    const document = design('Second form', [image]);
    data.putText(image.sha256, textOf.get(image.sha256)!, 'image/png');
    const [, file] = await Promise.all([
      database.saveDocument(document, emptyCarry()),
      serializeV5Document(document, emptyCarry(), data),
    ]);
    expect(await blobBytes(database, image.sha256)).toEqual(someBytes(61, 1 << 20));
    expect((JSON.parse(file) as { resources: { dataBase64: string }[] }).resources[0].dataBase64).toBe(
      textOf.get(image.sha256),
    );
    // Hashing two forms of 1 MiB takes about 2 s alone and over 5 s on a loaded CI runner.
  }, 30_000);

  it('replaces a damaged blob once the same image is inserted again, in this page and in the next', async () => {
    const image = await resource('again.png', someBytes(51, 4096));
    const damaged = someBytes(52, 4096);
    const document = design('Damaged blob', [image]);
    const { data, database } = tab();
    // A damaged profile: other bytes of the same length under the image's hash.
    await storeElsewhere(database, document, damaged);
    const opened = (await database.getDocument(document.id))!;
    expect(opened.missing).toEqual([image.sha256]);
    // The user inserts the same image file again, as the notice asks, and the design is saved: the good bytes replace
    // the damaged ones.
    adoptResource(image, data);
    await database.saveDocument(opened.document, opened.carry);
    expect(await blobBytes(database, image.sha256)).toEqual(someBytes(51, 4096));
    // The design is closed and opened again in this page, which takes the blob as checked, and in another.
    letGo(data);
    expect(data.has(image.sha256)).toBe(false);
    const reopened = (await database.getDocument(document.id))!;
    expect(reopened.missing).toEqual([]);
    expect(new Uint8Array(await data.blob(image.sha256)!.arrayBuffer())).toEqual(someBytes(51, 4096));
    expect((await tab().database.getDocument(document.id))!.missing).toEqual([]);
  });

  it('marks checked only the blobs a write stored, once it ends', async () => {
    const image = await resource('refused.png', someBytes(53, 4096));
    const document = design('Damaged elsewhere', [image]);
    const { data, database } = tab();
    // Another tab's entry names the image's blob, which holds other bytes of the same length.
    await storeElsewhere(database, document, someBytes(54, 4096));
    // This page saves another design with the image, and the browser refuses the blob: the damaged one stays.
    adoptResource(image, data);
    const original = IDBObjectStore.prototype.put;
    const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
      this: IDBObjectStore,
      value: unknown,
      key?: IDBValidKey,
    ) {
      if (value instanceof Blob) throw new DOMException('Blobs are refused here', 'DataCloneError');
      return original.call(this, value, key);
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await database.saveDocument({ ...design('Saved here', [image]), id: 'saved-here' }, emptyCarry());
    } finally {
      put.mockRestore();
      warn.mockRestore();
    }
    expect(await blobBytes(database, image.sha256)).toEqual(someBytes(54, 4096));
    // The page did not store those bytes, so it does not take the damaged blob for them.
    letGo(data);
    expect((await database.getDocument(document.id))!.missing).toEqual([image.sha256]);
    expect(data.has(image.sha256)).toBe(false);
  });

  it('keeps the check when the editor opens the design, so its next autosave hashes nothing', async () => {
    const { data, database } = tab();
    const document = design('Opened', [await resource('opened.png', someBytes(19, 4096))]);
    await storeElsewhere(database, document);
    const digest = vi.spyOn(crypto.subtle, 'digest');
    try {
      const read = (await database.getDocument(document.id))!;
      expect(digest).toHaveBeenCalledOnce();
      // The editor's history keeps a copy of the document, with resources of its own.
      const editor = createEditorStore(defaultDocument());
      editor.replace(read.document, read.carry);
      expect(editor.document.resources[0]).not.toBe(read.document.resources[0]);
      await database.autosave(editor.document, editor.carry);
      expect(digest).toHaveBeenCalledOnce();
      const stored = (await database.get<{ document: unknown }>('autosaves', document.id))!;
      expect(detachedResources(stored.document)).toEqual([document.resources[0].sha256]);
      expect(data.hashes()).toEqual([document.resources[0].sha256]);
    } finally {
      digest.mockRestore();
    }
  });

  it('lists the library without reading a byte, and keeps the blobs of a listed design saved without opening it', async () => {
    const { data, database } = tab();
    const image = await resource('listed.png', someBytes(16, 4096));
    const document = design('Listed', [image]);
    await storeElsewhere(database, document);
    const digest = vi.spyOn(crypto.subtle, 'digest');
    const reads = (['arrayBuffer', 'text', 'bytes', 'stream'] as const)
      .filter((name) => name in Blob.prototype)
      .map((name) => vi.spyOn(Blob.prototype as unknown as Record<string, () => unknown>, name));
    try {
      const [listed] = await database.listDocuments();
      // Named, with the size of the blob the store keeps; no byte read, hashed or kept in the index.
      expect(listed.document).toEqual(asRead(document).document);
      expect(listed.document.resources[0].byteLength).toBe(4096);
      for (const read of reads) expect(read).not.toHaveBeenCalled();
      expect(digest).not.toHaveBeenCalled();
      expect(data.hashes()).toEqual([]);
      // A design saved from the list keeps naming the blob, which stays.
      await database.saveDocument({ ...listed.document, title: 'Saved from the list' }, listed.carry);
      expect(digest).not.toHaveBeenCalled();
      expect(detachedResources(await database.get('documents', document.id))).toEqual([image.sha256]);
      await database.collectBlobs();
      expect(await blobKeys(database)).toEqual([image.sha256]);
      // Opening it reads and checks its bytes.
      expect((await database.getDocument(document.id))?.missing).toEqual([]);
      expect(digest).toHaveBeenCalledOnce();
    } finally {
      digest.mockRestore();
      for (const read of reads) read.mockRestore();
    }
  });

  it('checks again at the next save the bytes it read where it could not check them', async () => {
    const { data, database } = tab();
    const image = await resource('unchecked.png', someBytes(14, 4096));
    const document = design('Read unchecked', [image]);
    await storeElsewhere(database, document);
    // A page without `crypto.subtle` reads the bytes unchecked.
    vi.stubGlobal('crypto', { getRandomValues: crypto.getRandomValues.bind(crypto), subtle: undefined });
    let read: LabelDocument;
    try {
      read = (await database.getDocument(document.id))!.document;
    } finally {
      vi.unstubAllGlobals();
    }
    expect(await data.text(image.sha256)).toBe(image.dataBase64);
    expect(data.checked(image.sha256)).toBe(false);
    const digest = vi.spyOn(crypto.subtle, 'digest');
    await database.autosave({ ...read, title: 'Checked now' }, emptyCarry());
    expect(digest).toHaveBeenCalledOnce();
    digest.mockRestore();
    const stored = (await database.get<{ document: unknown }>('autosaves', document.id))!;
    expect(detachedResources(stored.document)).toEqual([image.sha256]);
  });

  it('stores the bytes in the entry, as before E3-19, where the browser refuses to store a Blob, and keeps them in memory', async () => {
    // Some private windows refuse Blob values: at once (a thrown DataCloneError) or when the request fails.
    for (const refusal of ['throws', 'fails'] as const) {
      globalThis.indexedDB = new IDBFactory();
      const { data, database } = tab();
      const image = await resource(`${refusal}.png`, someBytes(17 + (refusal === 'fails' ? 1 : 0), 4096));
      const document = design(`Refused ${refusal}`, [image], [], data);
      const put = IDBObjectStore.prototype.put;
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const spy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
        this: IDBObjectStore,
        ...args: Parameters<IDBObjectStore['put']>
      ) {
        if (!(args[0] instanceof Blob)) return put.apply(this, args);
        if (refusal === 'throws') throw new DOMException('Blobs are not supported here.', 'DataCloneError');
        // A request that fails: adding a key the store already holds.
        put.call(this, 'taken', args[1]);
        return this.add('again', args[1]);
      });
      try {
        await database.autosave(document, emptyCarry());
        await database.saveDocument({ ...document, title: 'Saved too' }, emptyCarry());
        expect(warn, refusal).toHaveBeenCalledOnce();
      } finally {
        spy.mockRestore();
        warn.mockRestore();
      }
      const stored = (await database.get<{ document: unknown }>('autosaves', document.id))!;
      expect(detachedResources(stored.document), refusal).toEqual([]);
      expect(stored.document, refusal).toEqual(toSdkDocument(document, emptyCarry(), fileTexts));
      expect(detachedResources(await database.get('documents', document.id)), refusal).toEqual([]);
      expect(await blobKeys(database), refusal).toEqual([]);
      // The open design's bytes stay in this page's index, in memory, its only copy beside the entries.
      expect(data.blob(image.sha256), refusal).toBeInstanceOf(Blob);
      expect(await data.text(image.sha256), refusal).toBe(image.dataBase64);
      // Another tab reads the entry's bytes into its index.
      const other = tab();
      expect((await other.database.latestAutosave())?.document, refusal).toEqual(asRead(document).document);
      expect(await other.data.text(image.sha256), refusal).toBe(image.dataBase64);
    }
  });

  it('tries a Blob once per page where the browser refuses them, whichever of its databases writes', async () => {
    // WebKit at times never ends a write that tries a Blob again after refusing one, which holds up every later read
    // and write of its stores: the app's autosaves and a Library panel's saves, through databases of their own.
    const { data, database } = tab();
    const library = new EditorDatabase(storedV5Documents, { resources: data, locks: null });
    const image = await resource('once.png', someBytes(57, 4096));
    const document = design('Refused once', [image], [], data);
    const put = IDBObjectStore.prototype.put;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    let tried = 0;
    const spy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
      this: IDBObjectStore,
      ...args: Parameters<IDBObjectStore['put']>
    ) {
      if (!(args[0] instanceof Blob)) return put.apply(this, args);
      tried += 1;
      throw new DOMException('Blobs are not supported here.', 'DataCloneError');
    });
    try {
      await database.autosave(document, emptyCarry());
      await library.saveDocument({ ...document, title: 'Saved from the library' }, emptyCarry());
      await new EditorDatabase(storedV5Documents, { resources: data, locks: null }).saveDocument(
        { ...document, id: 'another', title: 'Saved from the next library' },
        emptyCarry(),
      );
      expect(tried).toBe(1);
      expect(warn).toHaveBeenCalledOnce();
    } finally {
      spy.mockRestore();
      warn.mockRestore();
    }
    expect(detachedResources(await database.get('documents', document.id))).toEqual([]);
    expect(detachedResources(await database.get('documents', 'another'))).toEqual([]);
    expect(await blobKeys(database)).toEqual([]);
    // Another page tries again: the refusal is its browser's, which may store Blobs now.
    const other = tab();
    const next = design('Stored as a blob', [await resource('next.png', someBytes(58, 4096))], [], other.data);
    await other.database.saveDocument(next, emptyCarry());
    expect(detachedResources(await other.database.get('documents', next.id))).toEqual([next.resources[0].sha256]);
  });

  it('tries a Blob once where the browser refuses them, when two databases of the page write at the same moment', async () => {
    // As an autosave and a Library save started together, before the page knows that its browser refuses Blobs: the
    // second waits for the first one's try (WebKit at times never ends a write that tries a Blob after a refusal).
    const { data, database } = tab();
    const library = new EditorDatabase(storedV5Documents, { resources: data, locks: null });
    const image = await resource('at-once.png', someBytes(59, 4096));
    const document = design('Refused at once', [image], [], data);
    const put = IDBObjectStore.prototype.put;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    let tried = 0;
    const spy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
      this: IDBObjectStore,
      ...args: Parameters<IDBObjectStore['put']>
    ) {
      if (!(args[0] instanceof Blob)) return put.apply(this, args);
      tried += 1;
      throw new DOMException('Blobs are not supported here.', 'DataCloneError');
    });
    try {
      await Promise.all([
        database.autosave(document, emptyCarry()),
        library.saveDocument({ ...document, title: 'Saved from the library at once' }, emptyCarry()),
        // A document without resources stores no blob, and waits for no other write.
        library.saveDocument({ ...design('No images', []), id: 'plain' }, emptyCarry()),
      ]);
      expect(tried).toBe(1);
      expect(warn).toHaveBeenCalledOnce();
    } finally {
      spy.mockRestore();
      warn.mockRestore();
    }
    // Both are stored with their bytes, and the store holds no blob.
    const autosaved = await database.get<{ document: unknown }>('autosaves', document.id);
    expect(detachedResources(autosaved?.document)).toEqual([]);
    expect(detachedResources(await database.get('documents', document.id))).toEqual([]);
    expect(await database.get('documents', 'plain')).toBeDefined();
    expect(await blobKeys(database)).toEqual([]);
  });

  it('lets another database of the page try a Blob once the write that was trying one fails', async () => {
    // The autosave fails, here for want of room, having neither stored nor refused a Blob: the Library save waiting
    // for its try goes on, and tries one.
    const { data, database } = tab();
    const library = new EditorDatabase(storedV5Documents, { resources: data, locks: null });
    const document = design('Failed first', [await resource('failed.png', someBytes(65, 4096))], [], data);
    const put = IDBObjectStore.prototype.put;
    let tried = 0;
    const spy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
      this: IDBObjectStore,
      ...args: Parameters<IDBObjectStore['put']>
    ) {
      if (args[0] instanceof Blob) tried += 1;
      if (this.name === 'autosaves') throw new DOMException('The quota is exceeded.', 'QuotaExceededError');
      return put.apply(this, args);
    });
    try {
      const writes = Promise.allSettled([
        database.autosave(document, emptyCarry()),
        library.saveDocument({ ...document, title: 'Saved from the library' }, emptyCarry()),
      ]);
      const hung = new Promise<never>((_, fail) => setTimeout(() => fail(new Error('The Library save hung.')), 3000));
      const results = await Promise.race([writes, hung]);
      expect(results.map((result) => result.status)).toEqual(['rejected', 'fulfilled']);
      expect(tried).toBe(2);
    } finally {
      spy.mockRestore();
    }
    expect(detachedResources(await database.get('documents', document.id))).toEqual([document.resources[0].sha256]);
  });

  it('stores writes in the order they were made, even when the first checks new bytes', async () => {
    const { data, database } = tab();
    const document = design('First', [await resource('big.png', someBytes(10, 1 << 20))], [], data);
    const first = database.autosave(document, emptyCarry());
    const later = database.autosave(
      withPageElements({ ...document, resources: [], title: 'Later', modifiedAt: '2030-01-02T00:00:00.000Z' }, []),
      emptyCarry(),
    );
    await Promise.all([first, later]);
    expect((await database.latestAutosave())?.document.title).toBe('Later');
  });

  it('keeps the bytes of the document it writes in the index until the write ends', async () => {
    const { data, database } = tab();
    const image = await resource('pinned.png', someBytes(26, 4096));
    const document = design('Pinned', [image], [], data);
    letGo(data, [image.sha256]);
    const written = database.autosave(document, emptyCarry());
    // The design is closed while its autosave is in flight: the index lets go of its bytes once the write ends.
    letGo(data);
    expect(data.has(image.sha256)).toBe(true);
    await written;
    expect(data.has(image.sha256)).toBe(false);
    expect(await blobKeys(database)).toEqual([image.sha256]);
  });
});

/** A tab of the v6 editor, whose database stores the v6 form (`storedDocuments`, story E3-23). */
function v6Tab(data = new ResourceData()) {
  return { data, database: new EditorDatabase(storedDocuments, { resources: data, locks: null }) };
}

describe('the v6 stored form (story E3-23)', () => {
  it('stores the v6 document without the bytes the blob store keeps, and opens the same document back', async () => {
    const { data, database } = v6Tab();
    const image = await resource('logo.png', someBytes(81));
    const file = await resource('Face.ttf', someBytes(82), 'font/ttf');
    const document = design('Stored v6', [image, file], [fontOf(file)], data);
    await database.saveDocument(document, emptyCarry());
    const stored = (await database.get('documents', document.id)) as StudioDocument;
    expect(stored).toMatchObject({ format: 'makersbrain.studio', version: 6, title: 'Stored v6' });
    // The v6 file's document, each resource without `dataBase64`: its bytes are the blob store's.
    expect(stored.resources!.map((item) => [item.sha256, 'dataBase64' in item])).toEqual([
      [image.sha256, false],
      [file.sha256, false],
    ]);
    expect(JSON.stringify(stored)).not.toContain(image.dataBase64);
    expect(storedDocuments.detached(stored).sort()).toEqual([image.sha256, file.sha256].sort());
    expect(await blobKeys(database)).toEqual([image.sha256, file.sha256].sort());
    // Opened in another tab, it is the same document, that tab's index holding the store's bytes, and its file is the
    // same file.
    const other = v6Tab();
    const opened = await other.database.getDocument(document.id);
    const read = {
      ...document,
      resources: document.resources.map((item) => {
        const { dataBase64: _, ...rest } = item as typeof item & { dataBase64?: string };
        return rest;
      }),
    };
    expect(opened?.document).toEqual(read);
    expect(opened?.missing).toEqual([]);
    expect(await other.data.text(image.sha256)).toBe(image.dataBase64);
    expect(await serializeDocument(opened!.document, other.data)).toBe(await serializeDocument(document, data));
    expect((await other.database.listDocuments()).map((item) => item.document)).toEqual([read]);
    // An autosave is stored the same way.
    await database.autosave(document, emptyCarry());
    const draft = (await database.get('autosaves', document.id)) as { document: unknown };
    expect(draft.document).toEqual(stored);
    expect((await other.database.latestAutosave())?.document).toEqual(read);
    // The clean-up of a tab that holds none of them keeps the blobs a stored v6 document names, and deletes them once
    // none does.
    await v6Tab().database.collectBlobs();
    expect(await blobKeys(database)).toEqual([image.sha256, file.sha256].sort());
    await database.removeDocument(document.id);
    await database.delete('autosaves', document.id);
    await v6Tab().database.collectBlobs();
    expect(await blobKeys(database)).toEqual([]);
  });

  it('keeps the bytes in the entry where the browser refuses Blobs, and leaves out a resource nothing uses', async () => {
    const { data, database } = v6Tab();
    const image = await resource('kept.png', someBytes(83));
    const unused = await resource('Unused.ttf', someBytes(84), 'font/ttf');
    // A font file that no text and no font names any more, whose bytes the page lost.
    const document = design('Refused', [image], [], data);
    document.resources = [...document.resources, (({ dataBase64: _, ...rest }) => rest)(unused)];
    const original = IDBObjectStore.prototype.put;
    const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
      this: IDBObjectStore,
      value: unknown,
      key?: IDBValidKey,
    ) {
      if (value instanceof Blob) throw new DOMException('Blobs are refused here', 'DataCloneError');
      return original.call(this, value, key);
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await database.saveDocument(document, emptyCarry());
    } finally {
      put.mockRestore();
      warn.mockRestore();
    }
    const stored = (await database.get('documents', document.id)) as StudioDocument;
    expect(stored.resources).toEqual([expect.objectContaining({ sha256: image.sha256, dataBase64: image.dataBase64 })]);
    expect(storedDocuments.detached(stored)).toEqual([]);
    const opened = await v6Tab().database.getDocument(document.id);
    expect(opened?.document).toEqual({ ...document, resources: document.resources.slice(0, 1) });
  });

  it('opens no value of another form, as a v5 entry no build stores after the clear of story E3-24', async () => {
    const { database } = v6Tab();
    const v5 = toSdkDocument(design('Stored by v5', []), emptyCarry(), fileTexts);
    await database.put('documents', 'v5', v5);
    await database.put('autosaves', 'v5', { document: v5, savedAt: '2030-01-05T00:00:00.000Z' });
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      expect(await database.listDocuments()).toEqual([]);
      expect(await database.getDocument('v5')).toBeUndefined();
      expect(await database.latestAutosave()).toBeUndefined();
    } finally {
      error.mockRestore();
      warn.mockRestore();
    }
    expect(() => storedDocuments.decode(v5)).toThrow('Not a stored v6 document.');
    expect(storedDocuments.detached(v5)).toEqual([]);
  });
});

describe('a large design (story E3-20)', () => {
  it('opens a design of 50 MB as a document that holds no byte of it', async () => {
    const { data, database } = tab();
    const image = await resource('large.png', someBytes(27, 50 * 1024 * 1024));
    const document = design('Large', [image], [], data);
    await database.saveDocument(document, emptyCarry());
    const other = tab();
    const opened = (await other.database.getDocument(document.id))!;
    // The document, its carry and its stored entry serialise to a few kilobytes; the index holds the store's Blob.
    expect(JSON.stringify(opened).length).toBeLessThan(8_192);
    expect(JSON.stringify(await database.get('documents', document.id)).length).toBeLessThan(8_192);
    const editor = createEditorStore(defaultDocument());
    editor.replace(opened.document, opened.carry);
    expect(JSON.stringify(editor.document).length).toBeLessThan(8_192);
    expect(other.data.blob(image.sha256)?.size).toBe(50 * 1024 * 1024);
    expect(opened.document.resources[0].byteLength).toBe(50 * 1024 * 1024);
  }, 60_000);
});

describe("copying an opened package's resources into the blob store (story E3-23)", () => {
  it('stores the checked bytes the index holds, gives back the stored blobs, and keeps them while the page holds them', async () => {
    const { data, database } = tab();
    const [checked, unchecked, text] = await Promise.all([
      resource('checked.png', someBytes(40)),
      resource('unchecked.png', someBytes(41)),
      resource('text.png', someBytes(42)),
    ]);
    // As a package's slices: one the engine worker checked, one it has not checked yet; and text a flat file held that
    // is not canonical base64.
    data.putBytes(checked.sha256, someBytes(40), 'image/png', true);
    data.putBytes(unchecked.sha256, someBytes(41), 'image/png');
    data.putText(text.sha256, `data:image/png;base64,${text.dataBase64}`, 'image/png');
    const stored = await database.storeBlobs([checked.sha256, unchecked.sha256, text.sha256, 'ab'.repeat(32)]);
    expect([...stored.keys()]).toEqual([checked.sha256]);
    expect(new Uint8Array(await stored.get(checked.sha256)!.arrayBuffer())).toEqual(someBytes(40));
    expect(await blobKeys(database)).toEqual([checked.sha256]);
    // No entry names it: the clean-up keeps it while the index holds it, and deletes it once the index lets it go.
    await database.collectBlobs();
    expect(await blobKeys(database)).toEqual([checked.sha256]);
    letGo(data);
    await database.collectBlobs();
    expect(await blobKeys(database)).toEqual([]);
  });

  it('stores nothing where the browser refuses Blobs, and the index keeps its own bytes', async () => {
    const { data, database } = tab();
    const image = await resource('image.png', someBytes(43));
    data.putBytes(image.sha256, someBytes(43), 'image/png', true);
    const put = IDBObjectStore.prototype.put;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const spy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
      this: IDBObjectStore,
      ...args: Parameters<IDBObjectStore['put']>
    ) {
      if (args[0] instanceof Blob) throw new DOMException('Blobs are not supported here.', 'DataCloneError');
      return put.apply(this, args);
    });
    try {
      expect(await database.storeBlobs([image.sha256])).toEqual(new Map());
      // Tried once: the next copy tries no Blob.
      expect(await database.storeBlobs([image.sha256])).toEqual(new Map());
      expect(spy).toHaveBeenCalledOnce();
      expect(warn).toHaveBeenCalledOnce();
    } finally {
      spy.mockRestore();
      warn.mockRestore();
    }
    expect(await blobKeys(database)).toEqual([]);
    expect(data.checked(image.sha256)).toBe(true);
  });
});

/** A slice of a file that changed on disk past its first byte: its first byte reads, the whole of it does not. */
class ChangedSlice extends Blob {
  override arrayBuffer(): Promise<ArrayBuffer> {
    return Promise.reject(new DOMException('The file changed.', 'NotReadableError'));
  }
}
/** A slice of a file that changed on disk, as Chromium reads it: not even its first byte reads. */
class GoneSlice extends Blob {
  override slice(): Blob {
    return new ChangedSlice([]);
  }
}
/**
 * A slice of a file that changed on disk, as Firefox reads it: Firefox rejects every failed read of a Blob with
 * `AbortError`, from its first byte, or, where `past`, past it.
 */
class AbortedSlice extends Blob {
  constructor(
    parts: BlobPart[],
    options: BlobPropertyBag,
    private readonly past = false,
  ) {
    super(parts, options);
  }
  override arrayBuffer(): Promise<ArrayBuffer> {
    return Promise.reject(new DOMException('The operation was aborted. ', 'AbortError'));
  }
  override slice(...args: Parameters<Blob['slice']>): Blob {
    return this.past ? super.slice(...args) : new AbortedSlice([], {});
  }
}
/** A blob that counts its reads in full: the write after a failed commit reads only those it tried. */
class CountedReads extends Blob {
  reads = 0;
  override arrayBuffer(): Promise<ArrayBuffer> {
    this.reads++;
    return super.arrayBuffer();
  }
}
/** A slice that reads in full, but other bytes than those checked: the file changed under it, keeping its length. */
class OtherBytes extends Blob {
  override async arrayBuffer(): Promise<ArrayBuffer> {
    return new Uint8Array(this.size).fill(7).buffer;
  }
}
/**
 * Aborts the transaction of each put of a Blob that `when` names once the put has succeeded, as a browser may abort
 * the commit of a slice of a file that changed on disk; `times` puts at most.
 */
function abortCommits(when: (blob: Blob) => boolean, times = Infinity) {
  const put = IDBObjectStore.prototype.put;
  let left = times;
  return vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: IDBObjectStore,
    ...args: Parameters<IDBObjectStore['put']>
  ) {
    const request = put.apply(this, args);
    if (args[0] instanceof Blob && when(args[0]) && left-- > 0)
      request.addEventListener('success', () => this.transaction.abort());
    return request;
  });
}
/** Whether `promise` rejects with a file read error, as the file paths report `file.changed`, and its name. */
const readFailure = (promise: Promise<unknown>) =>
  promise.then(
    () => 'resolved',
    (error: unknown) => (error instanceof DOMException ? error.name : String(error)),
  );

describe('a write whose bytes no longer read, or whose commit fails (story E3-23)', () => {
  /** Whether the page still stores Blobs: a copy of other bytes stores one. */
  async function storesBlobs(data: ResourceData, database: EditorDatabase, seed: number) {
    const bytes = someBytes(seed);
    const hash = await sha256(bytes);
    data.putBytes(hash, bytes, 'image/png', true);
    return (await database.storeBlobs([hash])).get(hash) instanceof Blob;
  }

  it('refuses a copy whose first byte no longer reads before it writes, and goes on storing Blobs', async () => {
    const { data, database } = v6Tab();
    const bytes = someBytes(140);
    const hash = await sha256(bytes);
    data.put(hash, new GoneSlice([bytes], { type: 'image/png' }), true);
    const put = vi.spyOn(IDBObjectStore.prototype, 'put');
    try {
      expect(await readFailure(database.storeBlobs([hash]))).toBe('NotReadableError');
      expect(put).not.toHaveBeenCalled();
    } finally {
      put.mockRestore();
    }
    expect(await storesBlobs(data, database, 141)).toBe(true);
  });

  it('deletes a stored copy that does not read back, and refuses the copy', async () => {
    const { data, database } = v6Tab();
    const bytes = someBytes(142);
    const hash = await sha256(bytes);
    data.putBytes(hash, bytes, 'image/png', true);
    // Chromium stores a slice of a file that changes meanwhile without an error; its copy does not read.
    const slice = Blob.prototype.slice;
    let committed = false;
    const put = IDBObjectStore.prototype.put;
    const puts = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
      this: IDBObjectStore,
      ...args: Parameters<IDBObjectStore['put']>
    ) {
      const request = put.apply(this, args);
      request.addEventListener('success', () => (committed = true));
      return request;
    });
    const slices = vi.spyOn(Blob.prototype, 'slice').mockImplementation(function (
      this: Blob,
      ...args: Parameters<Blob['slice']>
    ) {
      return committed ? new ChangedSlice([]) : slice.apply(this, args);
    });
    try {
      expect(await readFailure(database.storeBlobs([hash]))).toBe('NotReadableError');
      expect(puts).toHaveBeenCalledOnce();
    } finally {
      slices.mockRestore();
      puts.mockRestore();
    }
    expect(await blobKeys(database)).toEqual([]);
    expect(await storesBlobs(data, database, 143)).toBe(true);
  });

  it('reads every blob of a commit that failed in full: one that does not read is the file changed, not Blobs refused', async () => {
    const { data, database } = v6Tab();
    const [good, changed] = [someBytes(144), someBytes(145)];
    const [goodHash, changedHash] = [await sha256(good), await sha256(changed)];
    data.putBytes(goodHash, good, 'image/png', true);
    data.put(changedHash, new ChangedSlice([changed], { type: 'image/png' }), true);
    // As Firefox: the requests succeed, and the commit aborts.
    const aborting = abortCommits((blob) => blob.size > 0);
    try {
      expect(await readFailure(database.storeBlobs([goodHash, changedHash]))).toBe('NotReadableError');
    } finally {
      aborting.mockRestore();
    }
    expect(await blobKeys(database)).toEqual([]);
    expect(await storesBlobs(data, database, 146)).toBe(true);
  });

  it('reads in full the blobs it tried where the browser refuses one, the one refused among them, and no other', async () => {
    const { data, database } = v6Tab();
    const [first, changed, never] = [someBytes(147), someBytes(148), someBytes(162)];
    const [firstHash, changedHash, neverHash] = [await sha256(first), await sha256(changed), await sha256(never)];
    data.putBytes(firstHash, first, 'image/png', true);
    data.put(changedHash, new ChangedSlice([changed], { type: 'image/png' }), true);
    const untried = new CountedReads([never], { type: 'image/png' });
    data.put(neverHash, untried, true);
    const put = IDBObjectStore.prototype.put;
    // The changed one's put throws, and the transaction aborts before the last one is tried.
    const spy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
      this: IDBObjectStore,
      ...args: Parameters<IDBObjectStore['put']>
    ) {
      if (args[0] instanceof ChangedSlice) throw new DOMException('Blobs are not supported here.', 'DataCloneError');
      return put.apply(this, args);
    });
    try {
      expect(await readFailure(database.storeBlobs([firstHash, changedHash, neverHash]))).toBe('NotReadableError');
    } finally {
      spy.mockRestore();
    }
    expect(untried.reads).toBe(0);
    expect(await storesBlobs(data, database, 149)).toBe(true);
  });

  it('rejects at once a commit the browser refuses for its quota: it reads no blob in full, and writes no copy', async () => {
    const { data, database } = v6Tab();
    const bytes = someBytes(163);
    const hash = await sha256(bytes);
    const blob = new CountedReads([bytes], { type: 'image/png' });
    data.put(hash, blob, true);
    const quota = new DOMException('The quota has been exceeded.', 'QuotaExceededError');
    const put = IDBObjectStore.prototype.put;
    const puts = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
      this: IDBObjectStore,
      ...args: Parameters<IDBObjectStore['put']>
    ) {
      const request = put.apply(this, args);
      request.addEventListener('success', () => {
        Object.defineProperty(this.transaction, 'error', { configurable: true, get: () => quota });
        this.transaction.abort();
      });
      return request;
    });
    try {
      expect(await readFailure(database.storeBlobs([hash]))).toBe('QuotaExceededError');
      expect(puts).toHaveBeenCalledOnce();
    } finally {
      puts.mockRestore();
    }
    expect(blob.reads).toBe(0);
    expect(await blobKeys(database)).toEqual([]);
  });

  it('rejects at once a commit that failed with no blob tried, every one already stored', async () => {
    const { data, database } = v6Tab();
    const bytes = someBytes(164);
    const hash = await sha256(bytes);
    data.putBytes(hash, bytes, 'image/png', true);
    await database.storeBlobs([hash]);
    const blob = new CountedReads([bytes], { type: 'image/png' });
    data.rebase(hash, blob, true);
    const get = IDBObjectStore.prototype.get;
    let commits = 0;
    const failing = vi.spyOn(IDBObjectStore.prototype, 'get').mockImplementation(function (
      this: IDBObjectStore,
      ...args: Parameters<IDBObjectStore['get']>
    ) {
      const request = get.apply(this, args);
      if (this.transaction.mode === 'readwrite') {
        commits++;
        request.addEventListener('success', () => this.transaction.abort());
      }
      return request;
    });
    try {
      expect(await readFailure(database.storeBlobs([hash]))).toBe('Error: IndexedDB transaction aborted');
    } finally {
      failing.mockRestore();
    }
    // One write, not tried again.
    expect(commits).toBe(1);
    expect(blob.reads).toBe(0);
  });

  it('writes once more every blob of a commit that failed before it tried them all, the untried as they were', async () => {
    const { data, database } = v6Tab();
    const [first, second] = [someBytes(165), someBytes(166)];
    const [firstHash, secondHash] = [await sha256(first), await sha256(second)];
    data.putBytes(firstHash, first, 'image/png', true);
    // The second, never tried, is never read in full: the second write writes it as it is.
    const untried = new CountedReads([second], { type: 'image/png' });
    data.put(secondHash, untried, true);
    // The commit fails before the second is tried: the browser has not answered its lookup when the first put's
    // success aborts it.
    const [get, put] = [IDBObjectStore.prototype.get, IDBObjectStore.prototype.put];
    let failing = true;
    const lookups = vi.spyOn(IDBObjectStore.prototype, 'get').mockImplementation(function (
      this: IDBObjectStore,
      ...args: Parameters<IDBObjectStore['get']>
    ) {
      if (failing && this.transaction.mode === 'readwrite' && args[0] === secondHash) return {} as IDBRequest;
      return get.apply(this, args);
    });
    const puts = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
      this: IDBObjectStore,
      ...args: Parameters<IDBObjectStore['put']>
    ) {
      const request = put.apply(this, args);
      if (failing && args[1] === firstHash)
        request.addEventListener('success', () => {
          failing = false;
          this.transaction.abort();
        });
      return request;
    });
    let stored: Map<string, Blob>;
    try {
      stored = await database.storeBlobs([firstHash, secondHash]);
      expect(failing).toBe(false);
    } finally {
      lookups.mockRestore();
      puts.mockRestore();
    }
    expect(untried.reads).toBe(0);
    expect([...stored.keys()].sort()).toEqual([firstHash, secondHash].sort());
    expect(await blobBytes(database, firstHash)).toEqual(first);
    expect(await blobBytes(database, secondHash)).toEqual(second);
  });

  it('stores a copy of the bytes once more where every blob of a commit that failed reads in full', async () => {
    const { data, database } = v6Tab();
    const bytes = someBytes(150);
    const hash = await sha256(bytes);
    data.putBytes(hash, bytes, 'image/png', true);
    const aborting = abortCommits(() => true, 1);
    let stored: Map<string, Blob>;
    try {
      stored = await database.storeBlobs([hash]);
      expect(aborting).toHaveBeenCalledTimes(2);
    } finally {
      aborting.mockRestore();
    }
    expect(new Uint8Array(await stored.get(hash)!.arrayBuffer())).toEqual(bytes);
    expect(await blobBytes(database, hash)).toEqual(bytes);
  });

  it('refuses bytes that read in full but no longer hash, and rejects as the browser did where the second commit fails', async () => {
    const { data, database } = v6Tab();
    const [other, kept] = [someBytes(151), someBytes(152)];
    const [otherHash, keptHash] = [await sha256(other), await sha256(kept)];
    data.put(otherHash, new OtherBytes([other], { type: 'image/png' }), true);
    data.putBytes(keptHash, kept, 'image/png', true);
    const aborting = abortCommits(() => true);
    try {
      expect(await readFailure(database.storeBlobs([otherHash]))).toBe('NotReadableError');
      expect(await readFailure(database.storeBlobs([keptHash]))).toBe('Error: IndexedDB transaction aborted');
    } finally {
      aborting.mockRestore();
    }
    expect(await blobKeys(database)).toEqual([]);
    expect(await storesBlobs(data, database, 153)).toBe(true);
  });

  it('refuses a document whose bytes no longer read, before and after its commit fails, and goes on storing Blobs', async () => {
    const { data, database } = v6Tab();
    const cases = [
      ['before', GoneSlice, 154],
      ['after', ChangedSlice, 155],
    ] as const;
    for (const [when, Slice, seed] of cases) {
      const image = await resource(`${when}.png`, someBytes(seed));
      const document = design(when, [image], [], data);
      data.put(image.sha256, new Slice([someBytes(seed)], { type: 'image/png' }), true);
      const put = vi.spyOn(IDBObjectStore.prototype, 'put');
      const aborting = when === 'after' ? abortCommits((blob) => blob instanceof ChangedSlice) : put;
      try {
        expect(await readFailure(database.saveDocument(document, emptyCarry()))).toBe('NotReadableError');
        expect(await readFailure(database.autosave(document, emptyCarry()))).toBe('NotReadableError');
        if (when === 'before') expect(put).not.toHaveBeenCalled();
      } finally {
        aborting.mockRestore();
        put.mockRestore();
      }
      expect(await database.get('documents', document.id)).toBeUndefined();
      expect(await database.get('autosaves', document.id)).toBeUndefined();
    }
    expect(await blobKeys(database)).toEqual([]);
    expect(await storesBlobs(data, database, 156)).toBe(true);
  });

  it('says a read that Firefox aborts is the file changed, at its first byte or past it, and goes on storing Blobs', async () => {
    const { data, database } = v6Tab();
    for (const [past, seed] of [
      [false, 158],
      [true, 159],
    ] as const) {
      const bytes = someBytes(seed);
      const hash = await sha256(bytes);
      data.put(hash, new AbortedSlice([bytes], { type: 'image/png' }, past), true);
      const aborting = abortCommits((blob) => blob instanceof AbortedSlice);
      try {
        expect(await readFailure(database.storeBlobs([hash]))).toBe('NotReadableError');
      } finally {
        aborting.mockRestore();
      }
    }
    const image = await resource('aborted.png', someBytes(160));
    const document = design('aborted', [image], [], data);
    data.put(image.sha256, new AbortedSlice([someBytes(160)], { type: 'image/png' }), true);
    expect(await readFailure(database.saveDocument(document, emptyCarry()))).toBe('NotReadableError');
    expect(await database.get('documents', document.id)).toBeUndefined();
    expect(await blobKeys(database)).toEqual([]);
    expect(await storesBlobs(data, database, 161)).toBe(true);
  });

  it('stores a document whose commit failed before it tried every blob with all of them, reading only those tried', async () => {
    const { data, database } = v6Tab();
    const [tried, untried] = [
      await resource('tried.png', someBytes(167)),
      await resource('untried.png', someBytes(168)),
    ];
    const document = design('Partial', [tried, untried], [], data);
    expect(await data.check(tried.sha256)).toBe(true);
    // The second, never tried, is never read in full: the second write writes it as it is.
    const counted = new CountedReads([someBytes(168)], { type: 'image/png' });
    data.put(untried.sha256, counted, true);
    // The commit fails before the second is tried: the browser has not answered its lookup when the first put's
    // success aborts it.
    const [get, put] = [IDBObjectStore.prototype.get, IDBObjectStore.prototype.put];
    let failing = true;
    const lookups = vi.spyOn(IDBObjectStore.prototype, 'get').mockImplementation(function (
      this: IDBObjectStore,
      ...args: Parameters<IDBObjectStore['get']>
    ) {
      if (failing && this.transaction.mode === 'readwrite' && args[0] === untried.sha256) return {} as IDBRequest;
      return get.apply(this, args);
    });
    const puts = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
      this: IDBObjectStore,
      ...args: Parameters<IDBObjectStore['put']>
    ) {
      const request = put.apply(this, args);
      if (failing && args[1] === tried.sha256)
        request.addEventListener('success', () => {
          failing = false;
          this.transaction.abort();
        });
      return request;
    });
    try {
      await database.saveDocument(document, emptyCarry());
      expect(failing).toBe(false);
    } finally {
      lookups.mockRestore();
      puts.mockRestore();
    }
    expect(counted.reads).toBe(0);
    // The entry names both blobs, and the store holds both.
    expect(await database.get('documents', document.id)).toBeDefined();
    expect(await missingBlobs(database)).toEqual([]);
    expect(await blobBytes(database, tried.sha256)).toEqual(someBytes(167));
    expect(await blobBytes(database, untried.sha256)).toEqual(someBytes(168));
  });

  it('stores a document once more, with copies of its bytes, where its commit failed and every blob reads', async () => {
    const { data, database } = v6Tab();
    const image = await resource('again.png', someBytes(157));
    const document = design('Again', [image], [], data);
    expect(await data.check(image.sha256)).toBe(true);
    const aborting = abortCommits(() => true, 1);
    try {
      await database.saveDocument(document, emptyCarry());
      // The blob and the entry, twice.
      expect(aborting.mock.calls.filter(([value]) => value instanceof Blob)).toHaveLength(2);
    } finally {
      aborting.mockRestore();
    }
    expect(await database.get('documents', document.id)).toBeDefined();
    expect(await blobBytes(database, image.sha256)).toEqual(someBytes(157));
  });
});

describe('cleaning up the blob store (stories E3-19 and E3-20)', () => {
  it('deletes the blobs no stored document or autosave names when the library changes, and keeps print jobs whole', async () => {
    const { data, database } = tab();
    // Another tab of a browser without Web Locks, which holds nothing.
    const library = tab();
    const [x, y, z] = await Promise.all([1, 2, 3].map((seed) => resource(`${seed}.png`, someBytes(20 + seed))));
    const a = design('A', [x], [], data);
    const b = design('B', [y], [], data);
    const draft = design('Draft only', [z], [], data);
    await database.saveDocument(a, emptyCarry());
    await database.saveDocument(b, emptyCarry());
    await database.autosave(b, emptyCarry());
    await database.autosave(draft, emptyCarry());
    // A print of B, whose journal keeps the request it sent, bytes included.
    const job = await new JobJournal(database).begin(b, 'usb', 'job-b', {
      kind: 'direct-print',
      request: { document: toSdkDocument(b, emptyCarry(), fileTexts) },
    });
    await library.database.collectBlobs();
    expect(await blobKeys(database)).toEqual([x.sha256, y.sha256, z.sha256].sort());

    await database.removeDocument(b.id);
    await library.database.collectBlobs();
    expect(await blobKeys(database)).toEqual([x.sha256, z.sha256].sort());
    expect(await database.get<PersistedJob>('jobs', 'job-b')).toEqual(job);
    expect(JSON.stringify(await database.get('jobs', 'job-b'))).toContain(y.dataBase64);

    // A blob only an autosave names stays.
    await database.removeDocument(a.id);
    await library.database.collectBlobs();
    expect(await blobKeys(database)).toEqual([z.sha256]);
    expect(await missingBlobs(database)).toEqual([]);
  });

  it('keeps the blobs the page still holds, and deletes them in the next clean-up once it lets them go', async () => {
    const { data, database } = tab();
    const [old, replacement] = await Promise.all([
      resource('old.png', someBytes(30)),
      resource('new.png', someBytes(31)),
    ]);
    const document = design('Replaced image', [old], [], data);
    await database.saveDocument(document, emptyCarry());
    await database.saveDocument(
      { ...design('Replaced image', [replacement], [], data), id: document.id },
      emptyCarry(),
    );
    // The page still holds the old image, which undo brings back: the clean-up after the save keeps it.
    await database.collectBlobs();
    expect(await blobKeys(database)).toEqual([old.sha256, replacement.sha256].sort());
    letGo(data, [replacement.sha256]);
    expect(data.hashes()).toEqual([replacement.sha256]);
    await database.collectBlobs();
    expect(await blobKeys(database)).toEqual([replacement.sha256]);
  });

  it('keeps the blobs another tab holds, until it lets them go', async () => {
    const locks = new FakeLocks();
    const editor = tab(locks);
    const library = tab(locks);
    const image = await resource('shared.png', someBytes(32, 4096));
    const document = design('Open in another tab', [image], [], editor.data);
    await editor.database.saveDocument(document, emptyCarry());
    // The editor tab opens the design, so its index holds the store's blob, and its lease says so to every tab.
    const opened = (await editor.database.getDocument(document.id))!;
    expect(locks.heldNames()).toContain(`makersbrain-studio:blob:${image.sha256}`);
    // The library tab removes the design: its clean-up keeps the blob the editor tab holds.
    await library.database.removeDocument(document.id);
    await library.database.collectBlobs();
    expect(await blobKeys(library.database)).toEqual([image.sha256]);
    // The editor still reads the bytes, and its autosave names a blob the store holds.
    expect(await editor.data.text(image.sha256)).toBe(image.dataBase64);
    await editor.database.autosave(opened.document, opened.carry);
    expect(await missingBlobs(editor.database)).toEqual([]);
    await editor.database.removeDocument(document.id);
    // Once the editor tab lets go of the bytes, as when its design is closed, the next clean-up deletes the blob.
    letGo(editor.data);
    await vi.waitFor(() => expect(locks.heldNames()).not.toContain(`makersbrain-studio:blob:${image.sha256}`));
    await library.database.collectBlobs();
    expect(await blobKeys(library.database)).toEqual([]);
  });

  it('keeps the blobs another tab asked to hold, before the browser grants it the lease', async () => {
    const lease = (sha256: string) => `makersbrain-studio:blob:${sha256}`;
    const locks = new FakeLocks({ defer: (name) => name.startsWith('makersbrain-studio:blob:') });
    const editor = tab(locks);
    const library = tab(locks);
    const image = await resource('asked.png', someBytes(34, 4096));
    const document = design('Asked for', [image], [], editor.data);
    await editor.database.saveDocument(document, emptyCarry());
    // The editor tab's index holds the bytes, and the lease it asked for is still pending.
    expect((await locks.query()).pending.map(({ name }) => name)).toContain(lease(image.sha256));
    expect(locks.heldNames()).not.toContain(lease(image.sha256));
    // The library tab removes the design: its clean-up keeps the blob a pending lease names.
    await library.database.removeDocument(document.id);
    await library.database.collectBlobs();
    expect(await blobKeys(library.database)).toEqual([image.sha256]);
    locks.grant();
    await vi.waitFor(() => expect(locks.heldNames()).toContain(lease(image.sha256)));
  });

  it('opens a design only once the browser grants the leases on its bytes', async () => {
    const locks = new FakeLocks({ defer: (name) => name.startsWith('makersbrain-studio:blob:') });
    const editor = tab(locks);
    const image = await resource('granted.png', someBytes(35, 4096));
    const document = design('Granted', [image]);
    await storeElsewhere(editor.database, document);
    let opened = false;
    const opening = editor.database.getDocument(document.id).then((result) => {
      opened = true;
      return result;
    });
    // The bytes are read and checked, and the lease asked for; the open waits for it, holding the clean-up lock.
    await vi.waitFor(async () =>
      expect((await locks.query()).pending.map(({ name }) => name)).toContain(
        `makersbrain-studio:blob:${image.sha256}`,
      ),
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(opened).toBe(false);
    expect(locks.heldNames()).toContain('makersbrain-studio:blobs');
    locks.grant();
    expect((await opening)!.missing).toEqual([]);
    expect(locks.heldNames()).not.toContain('makersbrain-studio:blobs');
  });

  it('runs no clean-up between reading a design to open it and holding its bytes', async () => {
    const locks = new FakeLocks();
    const editor = tab(locks);
    const library = tab(locks);
    const image = await resource('opening.png', someBytes(33, 4096));
    const document = design('Opening', [image]);
    await storeElsewhere(library.database, document);
    // The library tab removes the design while the editor tab reads it: the clean-up it starts then waits.
    const transaction = IDBDatabase.prototype.transaction;
    let cleanup: Promise<void> | undefined;
    let cleaned = false;
    const spy = vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function (
      this: IDBDatabase,
      ...args: Parameters<IDBDatabase['transaction']>
    ) {
      const made = transaction.apply(this, args);
      if (!cleanup && [args[0]].flat().includes('blobs') && args[1] !== 'readwrite')
        cleanup = library.database
          .delete('documents', document.id)
          .then(() => library.database.collectBlobs())
          .then(() => void (cleaned = true));
      return made;
    });
    // The editor tab checks the blob it read once the clean-up has run, or waits for the lock it needs.
    const subtleDigest = crypto.subtle.digest.bind(crypto.subtle);
    const digest = vi.spyOn(crypto.subtle, 'digest').mockImplementation(async (...args) => {
      await vi.waitFor(async () => {
        const { pending = [] } = await locks.query();
        if (!cleaned && !pending.some(({ name }) => name === 'makersbrain-studio:blobs')) throw new Error('Not yet.');
      });
      return subtleDigest(...args);
    });
    let opened;
    try {
      opened = await editor.database.getDocument(document.id);
      await cleanup;
    } finally {
      spy.mockRestore();
      digest.mockRestore();
    }
    expect(cleanup).toBeDefined();
    expect(opened?.missing).toEqual([]);
    expect(await blobKeys(library.database)).toEqual([image.sha256]);
    expect(await editor.data.text(image.sha256)).toBe(image.dataBase64);
  });

  it('keeps a blob that only the undo and redo history of an open design names', async () => {
    const locks = new FakeLocks();
    resourceData.clear();
    // The editor tab, with the page's own index, which the editor's commands put bytes into.
    const editor = tab(locks, resourceData);
    const library = tab(locks);
    const image = await resource('undone.png', someBytes(34, 4096));
    const store = createEditorStore(design('Undone', []));
    store.execute(addResource(image));
    await editor.database.autosave(store.document, store.carry);
    expect(await blobKeys(editor.database)).toEqual([image.sha256]);
    // Undone and autosaved: no stored entry names the image, which redo brings back.
    store.undo();
    await editor.database.autosave(store.document, store.carry);
    expect(await missingBlobs(editor.database)).toEqual([]);
    // What the retainer gives the index (engine/resource-retainer.ts): the document's hashes and its history's.
    const inUse = () => [...store.document.resources.map((item) => item.sha256), ...store.historyHashes()];
    letGo(resourceData, inUse());
    expect(resourceData.has(image.sha256)).toBe(true);
    await library.database.collectBlobs();
    expect(await blobKeys(library.database)).toEqual([image.sha256]);
    // Redone, the design names the image again, whose bytes the index and the store still hold.
    store.redo();
    await editor.database.autosave(store.document, store.carry);
    expect((await library.database.latestAutosave())?.missing).toEqual([]);
    resourceData.clear();
  });

  it('writes again a blob a clean-up deleted while a document that names it is still open', async () => {
    // Without Web Locks, another tab's clean-up cannot tell what this tab holds.
    const editor = tab();
    const library = tab();
    const image = await resource('kept.png', someBytes(40));
    const document = design('Open in another tab', [image], [], editor.data);
    await editor.database.autosave(document, emptyCarry());
    expect(await blobKeys(editor.database)).toEqual([image.sha256]);
    // Another tab removes the design, and its clean-up deletes the blob; this tab still has the design open.
    await library.database.removeDocument(document.id);
    await library.database.collectBlobs();
    expect(await blobKeys(editor.database)).toEqual([]);
    await editor.database.autosave({ ...document, title: 'Still open' }, emptyCarry());
    expect(await blobKeys(editor.database)).toEqual([image.sha256]);
    expect((await editor.database.latestAutosave())?.document.title).toBe('Still open');
  });

  it('never deletes a blob that an autosave in flight names, wherever the clean-up starts', async () => {
    const other = tab();
    // A clean-up started by another tab at each step of the write: before it, while it checks the new bytes, while it
    // encodes the value, and after it.
    const steps = ['before', 'checking', 'encoding', 'after'] as const;
    // Each clean-up started is awaited after the step: `collectBlobs` runs one at a time, so the last call waits for it.
    const start = (): void => {
      other.database.collectBlobs().catch(() => {});
    };
    for (const step of steps) {
      const codec: StoredDocumentCodec = {
        ...storedV5Documents,
        encode(document, carry, data) {
          if (step === 'encoding') start();
          return storedV5Documents.encode(document, carry, data);
        },
      };
      const data = new ResourceData();
      const database = new EditorDatabase(codec, { resources: data, locks: null });
      const image = await resource(`${step}.png`, someBytes(50 + steps.indexOf(step), 1 << 18));
      const document = design(step, [image], [], data);
      if (step === 'before') start();
      const written = database.autosave(document, emptyCarry());
      if (step === 'checking') start();
      await written;
      if (step === 'after') start();
      await other.database.collectBlobs();
      expect(await missingBlobs(database), step).toEqual([]);
      expect(await blobKeys(database), step).toContain(image.sha256);
      expect((await database.latestAutosave())?.document.title, step).toBe(step);
    }
  });

  it('never runs a clean-up between storing a blob and storing the entry that names it', async () => {
    // A clean-up started by another tab the moment the write puts its blob: were the blob and the entry two
    // transactions, it would run between them, delete the blob, and leave the entry naming a blob the store lacks.
    const other = tab();
    await other.database.getPreferences();
    const { data, database } = tab();
    const image = await resource('in-flight.png', someBytes(13, 4096));
    const document = design('In flight', [image], [], data);
    let collection: Promise<void> | undefined;
    const put = IDBObjectStore.prototype.put;
    const spy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
      this: IDBObjectStore,
      ...args: Parameters<IDBObjectStore['put']>
    ) {
      if (this.name === 'blobs') collection ??= other.database.collectBlobs();
      return put.apply(this, args);
    });
    try {
      await database.autosave(document, emptyCarry());
      await collection;
    } finally {
      spy.mockRestore();
    }
    expect(collection).toBeDefined();
    const stored = (await database.get<{ document: unknown }>('autosaves', document.id))!;
    expect(detachedResources(stored.document)).toEqual([image.sha256]);
    expect(await database.blob(image.sha256)).toBeInstanceOf(Blob);
    expect(await missingBlobs(database)).toEqual([]);
  });

  it('stores a blob and the entry that names it in one transaction, which a clean-up made meanwhile waits for', async () => {
    // Another tab's clean-up, made the moment the write makes its transaction over the blob store: IndexedDB runs it
    // after every transaction made before it over the same stores. Were the blob and the entry two transactions, with
    // or without a yield between them, it would run between them and delete the blob.
    const { data, database } = tab();
    await database.getPreferences();
    const other = await new Promise<IDBDatabase>((done, fail) => {
      const request = indexedDB.open('makersbrain-studio');
      request.onsuccess = () => done(request.result);
      request.onerror = () => fail(request.error);
    });
    const image = await resource('same-moment.png', someBytes(15, 4096));
    const document = design('Same moment', [image], [], data);
    let cleanup: Promise<void> | undefined;
    const transaction = IDBDatabase.prototype.transaction;
    const spy = vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function (
      this: IDBDatabase,
      ...args: Parameters<IDBDatabase['transaction']>
    ) {
      const made = transaction.apply(this, args);
      const scope = [args[0]].flat();
      if (!cleanup && this !== other && args[1] === 'readwrite' && scope.includes('blobs')) {
        // What `collectBlobs` does, in a transaction made now.
        const clean = transaction.call(other, ['documents', 'autosaves', 'blobs'], 'readwrite');
        const named = new Set<string>();
        const documents = clean.objectStore('documents').getAll();
        documents.onsuccess = () =>
          documents.result.forEach((value) => detachedResources(value).forEach((hash) => named.add(hash)));
        const autosaves = clean.objectStore('autosaves').getAll();
        autosaves.onsuccess = () =>
          autosaves.result.forEach((value: { document: unknown }) =>
            detachedResources(value.document).forEach((hash) => named.add(hash)),
          );
        const keys = clean.objectStore('blobs').getAllKeys();
        keys.onsuccess = () => {
          for (const key of keys.result) if (!named.has(String(key))) clean.objectStore('blobs').delete(key);
        };
        cleanup = new Promise((done) => (clean.oncomplete = () => done()));
      }
      return made;
    });
    try {
      await database.autosave(document, emptyCarry());
      await cleanup;
    } finally {
      spy.mockRestore();
      other.close();
    }
    expect(cleanup).toBeDefined();
    expect(await database.blob(image.sha256)).toBeInstanceOf(Blob);
    expect(await missingBlobs(database)).toEqual([]);
  });

  it('deletes nothing without a document codec, which it needs to tell what a document names', async () => {
    const { data, database } = tab();
    await database.saveDocument(design('Kept', [await resource('kept.png', someBytes(60))], [], data), emptyCarry());
    await database.put('documents', (await database.listDocuments())[0].document.id, { version: 99 });
    await new EditorDatabase(undefined, { resources: new ResourceData(), locks: null }).collectBlobs();
    expect(await blobKeys(database)).toHaveLength(1);
  });
});

/**
 * The upgrades of the browser's database: to version 2, which adds `blobs` (story E3-19), and to version 3, the first
 * start of the v6 editor, which clears what holds v5 designs or points at them and keeps the rest (story E3-24).
 */
describe('the database upgrades (stories E3-19 and E3-24)', () => {
  const versionOne = ['documents', 'autosaves', 'templates', 'assets', 'recent', 'preferences', 'jobs'];
  const versionTwo = [...versionOne, 'blobs'];
  /** The stores the upgrade to version 3 clears; it keeps the others. */
  const cleared = ['documents', 'autosaves', 'templates', 'recent', 'blobs'];
  /**
   * Opens the database at `version`, created with the stores of version 1, or of version 2 from version 2, when it
   * does not exist; the connection lets go on `versionchange` where `letsGo`, as a build since E3-19 does.
   */
  const openRaw = (version?: number, letsGo = true) =>
    new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('makersbrain-studio', version);
      request.onupgradeneeded = () => {
        for (const name of version && version >= 2 ? versionTwo : versionOne)
          if (!request.result.objectStoreNames.contains(name)) request.result.createObjectStore(name);
      };
      request.onsuccess = () => {
        if (letsGo) request.result.onversionchange = () => request.result.close();
        resolve(request.result);
      };
      request.onerror = () => reject(request.error);
    });
  /** Every entry of `store`, key and value, read with the raw API. */
  const rawEntries = (db: IDBDatabase, store: string) =>
    new Promise<[IDBValidKey, unknown][]>((resolve, reject) => {
      const transaction = db.transaction(store);
      const keys = transaction.objectStore(store).getAllKeys();
      const values = transaction.objectStore(store).getAll();
      transaction.oncomplete = () => resolve(keys.result.map((key, index) => [key, values.result[index]]));
      transaction.onerror = () => reject(transaction.error);
    });

  /**
   * One entry of each form a build before E3-19 stored in each store of version 1, which every such build wrote: the
   * in-memory model before E3-07, the v5 file's value with its bytes from E3-07, assets before and after E3-13, and
   * the records, recent list, preferences and print jobs.
   */
  async function seeds() {
    const image = await resource('logo.png', someBytes(70));
    const file = await resource('Face.ttf', someBytes(71), 'font/ttf');
    const stored = design('Stored by E3-07', [image, file], [fontOf(file)]);
    const v5 = toSdkDocument(stored, emptyCarry(), fileTexts);
    // Exactly what a build before E3-07 stored for the corpus file `images`: the model, with ids, `mimeType` and `data`.
    const model = JSON.parse(corpusFile('images.editor.json')) as { id: string };
    const savedAt = '2030-01-05T00:00:00.000Z';
    return {
      documents: [
        [model.id, model],
        [stored.id, v5],
      ],
      autosaves: [
        [model.id, { document: model, savedAt: '2030-01-04T00:00:00.000Z' }],
        [stored.id, { document: v5, savedAt }],
      ],
      templates: [[stored.id, { fields: ['name'], records: [{ name: 'Ada' }], currentRecord: 0 }]],
      assets: [
        // Before E3-13: an id, `mimeType` and `data`; a font with its face.
        [
          'h-before',
          {
            id: 'r1',
            name: 'Old.png',
            mimeType: 'image/png',
            sha256: 'h-before',
            data: 'AAAA',
            origin: { key: 'browser::x', source: 'browser' },
          },
        ],
        [
          'h-face',
          {
            id: 'f1',
            name: 'Face.ttf',
            mimeType: 'font/ttf',
            sha256: 'h-face',
            data: 'AAAA',
            family: 'Face',
            weight: 700,
            style: 'italic',
          },
        ],
        // Since E3-13.
        [image.sha256, { ...image }],
        // A private catalogue asset.
        [
          'catalogue:mine',
          { id: 'mine', visibility: 'private', sha256: 'h-mine', mediaType: 'image/png', name: 'Mine' },
        ],
      ],
      recent: [[`document:${stored.id}`, { id: stored.id, kind: 'document', openedAt: savedAt }]],
      preferences: [
        ['editor', { gridSize: 2, showGrid: true, theme: 'dark' }],
        ['asset-favorites', ['browser:bundled/x']],
        ['asset-recents', ['browser:bundled/y']],
      ],
      jobs: [
        [
          'job-1',
          {
            id: 'job-1',
            documentId: stored.id,
            createdAt: savedAt,
            state: 'outcome-unknown',
            route: 'usb',
            resumable: true,
            details: { lastCompletedAction: 3, snapshot: { kind: 'direct-print', request: { document: v5 } } },
          },
        ],
      ],
    } satisfies Record<string, [IDBValidKey, unknown][]>;
  }

  /** A localStorage of the page, in memory: the Sheets dialog's last template and another key. */
  function pageStorage() {
    const values = new Map<string, string>([
      ['makersbrain.sheets.layout', JSON.stringify({ kind: 'library', id: 'stored' })],
      ['mb-studio:view', 'editor'],
    ]);
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => void values.set(key, value),
      removeItem: (key: string) => void values.delete(key),
    };
    vi.stubGlobal('localStorage', storage);
    return values;
  }

  /** Seeds a database of `version` with `seeded`, the way the build before stored it. */
  async function seed(version: 1 | 2, seeded: Record<string, [IDBValidKey, unknown][]>) {
    const before = await openRaw(version);
    const names = Object.keys(seeded).filter((name) => before.objectStoreNames.contains(name));
    const transaction = before.transaction(names, 'readwrite');
    for (const name of names) for (const [key, value] of seeded[name]) transaction.objectStore(name).put(value, key);
    await new Promise((done) => (transaction.oncomplete = done));
    before.close();
  }

  it.each([1, 2] as const)(
    'clears the v5 designs of a version %i database once, keeps every other store and entry, and says so once',
    async (version) => {
      const storage = pageStorage();
      try {
        const seeded: Record<string, [IDBValidKey, unknown][]> = await seeds();
        if (version === 2) seeded.blobs = [[(await resource('kept.png', someBytes(72))).sha256, new Blob(['bytes'])]];
        await seed(version, seeded);

        const database = new EditorDatabase(storedDocuments);
        expect(await database.formatSwitchNoticePending()).toBe(true);
        const after = await openRaw();
        expect(after.version).toBe(3);
        expect([...after.objectStoreNames].sort()).toEqual([...versionTwo].sort());
        for (const store of cleared) expect(await rawEntries(after, store), store).toEqual([]);
        for (const store of ['assets', 'jobs']) {
          const sorted = [...seeded[store]].sort(([a], [b]) => String(a).localeCompare(String(b)));
          // Byte for byte, keys in their order.
          expect(JSON.stringify(await rawEntries(after, store)), store).toBe(JSON.stringify(sorted));
        }
        // The preferences, with the asset favourites and recents, and the marker of the clear.
        const preferences = new Map(await rawEntries(after, 'preferences'));
        expect(preferences.get('format-switch')).toEqual({ clearedAt: expect.any(String), noticeShown: false });
        preferences.delete('format-switch');
        expect([...preferences]).toEqual(
          [...seeded.preferences].sort(([a], [b]) => String(a).localeCompare(String(b))),
        );
        after.close();
        // The Sheets dialog's last template named a cleared design; every other key stays.
        expect([...storage.keys()]).toEqual(['mb-studio:view']);

        // What is kept reads as it did, and nothing that was cleared comes back.
        expect(await database.listDocuments()).toEqual([]);
        expect(await database.latestAutosave()).toBeUndefined();
        expect(await database.listRecent()).toEqual([]);
        const assets = (await database.entries<unknown>('assets')).map((entry) => readStoredAsset(entry.value));
        expect(assets.filter(Boolean)).toHaveLength(3);
        expect(await database.getPreferences()).toEqual({ gridSize: 2, showGrid: true, theme: 'dark' });
        expect((await new JobJournal(database).recover()).map((job) => job.id)).toEqual(['job-1']);

        // The notice shows once: after it shows, neither this page nor the next start shows it again, and the next
        // start clears nothing.
        await database.formatSwitchNoticeShown();
        expect(await database.formatSwitchNoticePending()).toBe(false);
        await database.saveDocument(design('Made in v6', []), emptyCarry());
        storage.set('makersbrain.sheets.layout', 'kept now');
        const next = new EditorDatabase(storedDocuments);
        expect(await next.formatSwitchNoticePending()).toBe(false);
        expect((await next.listDocuments()).map((item) => item.document.title)).toEqual(['Made in v6']);
        expect(storage.get('makersbrain.sheets.layout')).toBe('kept now');
      } finally {
        vi.unstubAllGlobals();
      }
    },
  );

  it('shows no notice in a profile no older build used', async () => {
    const database = new EditorDatabase();
    expect(await database.formatSwitchNoticePending()).toBe(false);
    const after = await openRaw();
    expect(after.version).toBe(3);
    expect(await rawEntries(after, 'preferences')).toEqual([]);
    after.close();
    await database.formatSwitchNoticeShown();
    expect(await database.get('preferences', 'format-switch')).toBeUndefined();
  });

  it('closes the connection of a tab of the older build, which can open version 2 or 1 no more', async () => {
    const seeded = await seeds();
    await seed(2, { documents: seeded.documents });
    // A tab of the v5 build has the database open; the upgrade closes its connection (`versionchange`).
    const older = await openRaw(2);
    let closed = false;
    older.onversionchange = () => {
      older.close();
      closed = true;
    };
    await new EditorDatabase().listDocuments();
    expect(closed).toBe(true);
    // Its next open, at the version it knows, fails: it cannot store a v5 design again (story E3-24).
    await expect(openRaw(2)).rejects.toMatchObject({ name: 'VersionError' });
    // A build before E3-19, after a rollback, likewise.
    await expect(openRaw(1)).rejects.toMatchObject({ name: 'VersionError' });
    const after = await openRaw();
    expect(await rawEntries(after, 'documents')).toEqual([]);
    after.close();
  });

  it('says while a tab of a build before E3-19 holds version 1 open, and goes on once it closes', async () => {
    const older = await openRaw(1, false);
    const seeded = older.transaction('preferences', 'readwrite');
    seeded.objectStore('preferences').put({ theme: 'dark' }, 'editor');
    await new Promise((done) => (seeded.oncomplete = done));
    const changes: boolean[] = [];
    const stop = EditorDatabase.onBlocked((blocked) => changes.push(blocked));
    try {
      const database = new EditorDatabase(storedV5Documents);
      const first = database.getPreferences();
      const second = new EditorDatabase().listRecent();
      let settled = false;
      first.then(
        () => (settled = true),
        () => (settled = true),
      );
      await vi.waitFor(() => expect(changes).toEqual([true]));
      await new Promise((done) => setTimeout(done, 20));
      expect(settled).toBe(false);
      // A listener that comes now is told at once.
      const late: boolean[] = [];
      const stopLate = EditorDatabase.onBlocked((blocked) => late.push(blocked));
      expect(late).toEqual([true]);
      stopLate();
      older.close();
      expect(await first).toEqual({ theme: 'dark' });
      expect(await second).toEqual([]);
      expect(changes).toEqual([true, false]);
      expect(late).toEqual([true]);
    } finally {
      stop();
    }
  });

  it('lets a newer build upgrade the database while this one has it open', async () => {
    const database = new EditorDatabase(storedV5Documents);
    await database.getPreferences();
    // Without letting go of its connection on `versionchange`, this open would wait for the tab to close.
    const newer = await openRaw(4);
    expect(newer.version).toBe(4);
    newer.close();
    // This build cannot open version 4: each call fails, and stores nothing.
    await expect(database.getPreferences()).rejects.toMatchObject({ name: 'VersionError' });
  });
});

describe('a transaction that does not end', () => {
  /**
   * Holds a write transaction over `store` open until the returned function is called, as WebKit at times never ends
   * one: every later transaction over `store`, of any connection, waits behind it.
   */
  async function hold(store: StoreName) {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('makersbrain-studio');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const transaction = db.transaction(store, 'readwrite');
    let holding = true;
    const keep = () => {
      const request = transaction.objectStore(store).get('held');
      request.onsuccess = () => holding && keep();
    };
    keep();
    const ended = new Promise((done) => (transaction.oncomplete = done));
    return async () => {
      holding = false;
      await ended;
      db.close();
    };
  }

  it('says that the storage stopped responding, keeps the writes waiting in their order, and retries none', async () => {
    const changes: boolean[] = [];
    const stop = EditorDatabase.onStalled((stalled) => changes.push(stalled));
    const data = new ResourceData();
    const database = new EditorDatabase(storedV5Documents, { resources: data, locks: null, stallMs: 50 });
    await database.getPreferences();
    const document = design('Waiting', [await resource('waiting.png', someBytes(63, 4096))], [], data);
    const put = IDBObjectStore.prototype.put;
    const written: string[] = [];
    const spy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
      this: IDBObjectStore,
      ...args: Parameters<IDBObjectStore['put']>
    ) {
      if (this.name === 'autosaves') written.push((args[0] as { document: { name: string } }).document.name);
      return put.apply(this, args);
    });
    const release = await hold('autosaves');
    const errors: unknown[] = [];
    const saved: string[] = [];
    const autosaver = createAutosaver(
      database,
      0,
      (error) => errors.push(error),
      0,
      (draft) => saved.push(draft.title),
      data,
    );
    try {
      autosaver(document, emptyCarry());
      await vi.waitFor(() => expect(changes).toEqual([true]));
      // A listener that comes now is told at once.
      const late: boolean[] = [];
      EditorDatabase.onStalled((stalled) => late.push(stalled))();
      expect(late).toEqual([true]);
      // The next draft waits behind the first, which is neither failed nor written again.
      autosaver({ ...document, title: 'Waiting longer' }, emptyCarry());
      await new Promise((done) => setTimeout(done, 150));
      expect(written).toEqual(['Waiting']);
      expect(saved).toEqual([]);
      expect(errors).toEqual([]);
      await release();
      await autosaver.flush();
      expect(changes).toEqual([true, false]);
      expect(written).toEqual(['Waiting', 'Waiting longer']);
      expect(saved).toEqual(['Waiting', 'Waiting longer']);
      expect(errors).toEqual([]);
      const stored = await database.get<{ document: { name: string } }>('autosaves', document.id);
      expect(stored?.document.name).toBe('Waiting longer');
    } finally {
      spy.mockRestore();
      stop();
    }
  });

  it('says nothing of a transaction that ends within its time limit', async () => {
    const changes: boolean[] = [];
    const stop = EditorDatabase.onStalled((stalled) => changes.push(stalled));
    try {
      const { data } = tab();
      const database = new EditorDatabase(storedV5Documents, { resources: data, locks: null, stallMs: 1000 });
      await database.saveDocument(
        design('Quick', [await resource('quick.png', someBytes(64))], [], data),
        emptyCarry(),
      );
      expect(await database.listDocuments()).toHaveLength(1);
      expect(changes).toEqual([]);
    } finally {
      stop();
    }
  });

  it('says once a stalled transaction aborts that the storage responds again', async () => {
    const changes: boolean[] = [];
    const stop = EditorDatabase.onStalled((stalled) => changes.push(stalled));
    const database = new EditorDatabase(storedV5Documents, { resources: new ResourceData(), locks: null, stallMs: 50 });
    await database.getPreferences();
    const release = await hold('preferences');
    const begun: IDBTransaction[] = [];
    const transaction = IDBDatabase.prototype.transaction;
    const spy = vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function (
      this: IDBDatabase,
      ...args: Parameters<IDBDatabase['transaction']>
    ) {
      const begins = transaction.apply(this, args);
      begun.push(begins);
      return begins;
    });
    try {
      const written = database.put('preferences', 'waiting', 1);
      written.catch(() => {});
      await vi.waitFor(() => expect(changes).toEqual([true]));
      begun.at(-1)!.abort();
      await expect(written).rejects.toBeDefined();
      await vi.waitFor(() => expect(changes).toEqual([true, false]));
    } finally {
      spy.mockRestore();
      await release();
      stop();
    }
  });

  it('sets no time limit for a value a timer cannot wait, as Infinity or more than 2³¹ - 1 milliseconds', async () => {
    // A browser waits 0 milliseconds instead of such a value, which would say at once that the storage stalled.
    const changes: boolean[] = [];
    const stop = EditorDatabase.onStalled((stalled) => changes.push(stalled));
    const databases = [Infinity, 2 ** 31, Number.NaN, -1].map(
      (stallMs) => new EditorDatabase(storedV5Documents, { resources: new ResourceData(), locks: null, stallMs }),
    );
    for (const database of databases) await database.getPreferences();
    const release = await hold('preferences');
    try {
      const writes = databases.map((database, index) => database.put('preferences', `waiting-${index}`, index));
      await new Promise((done) => setTimeout(done, 100));
      expect(changes).toEqual([]);
      await release();
      await Promise.all(writes);
      expect(await databases[0].get('preferences', 'waiting-1')).toBe(1);
      expect(changes).toEqual([]);
    } finally {
      stop();
    }
  });
});

describe('the corpus through the blob store (stories E3-19 and E3-20)', () => {
  /** `value`, a stored document's, with the bytes of `data` in place of each `null` the blob store keeps. */
  async function filled(value: unknown, data: ResourceData) {
    const copy = structuredClone(value) as {
      resources: { sha256: string; dataBase64: string | null }[];
      extensions: Record<string, { fonts?: { sha256: string; data: string | null }[] }>;
    };
    for (const item of copy.resources) item.dataBase64 ??= (await data.text(item.sha256))!;
    for (const font of copy.extensions['makersbrain.editor:state']?.fonts ?? [])
      font.data ??= (await data.text(font.sha256))!;
    return copy;
  }

  it('stores every corpus file with its bytes in the blob store, and opens back the same file', async () => {
    const detached: string[] = [];
    const names = corpusNames();
    expect(names).toHaveLength(18);
    // The known files of Appendix A, which other programs wrote: the editor's first save of them is not their bytes.
    const known = new Set(['atelier-products', 'example-label', 'product-label', 'sdk-v5-text']);
    let last: EditorDatabase | undefined;
    for (const name of names) {
      // Each file in a tab of its own: one form of each hash's bytes per index (core/resource-data.ts).
      const { data, database } = tab();
      last = database;
      const text = corpusFile(`${name}.mbs.json`);
      const carry = emptyCarry();
      const document = parseV5Document(text, carry, data);
      expect(JSON.stringify(document), name).not.toContain('dataBase64');
      // The file the editor writes, as `serializeV5Document` writes it but for a fit-content label's check.
      const fileOf = async (item: LabelDocument, itemCarry: V5Carry, itemData: ResourceData) =>
        JSON.stringify(toSdkDocument(item, itemCarry, await documentTexts(item, itemData)), null, 2) + '\n';
      const file = await fileOf(document, carry, data);
      if (!known.has(name)) expect(file, name).toBe(text);
      await database.saveDocument(document, carry);
      const stored = await database.get('documents', document.id);
      if (detachedResources(stored).length) detached.push(name);
      // The stored value is the file's value without the bytes the store keeps.
      expect(JSON.stringify(await filled(stored, data), null, 2) + '\n', name).toBe(file);
      // Opened in another tab, it is the document that reading the file gives, and saves as the same file again.
      const other = tab();
      const read = await other.database.getDocument(document.id);
      const { document: fromFile, carry: fileCarry } = storedV5Documents.decode(JSON.parse(file));
      expect(read, name).toEqual({ document: fromFile, carry: fileCarry, missing: [] });
      if (!known.has(name)) expect(await fileOf(read!.document, read!.carry, other.data), name).toBe(text);
    }
    // The files with resources, whose bytes the store keeps.
    expect(detached).toEqual(expect.arrayContaining(['images', 'resources', 'text']));
    expect(await missingBlobs(last!)).toEqual([]);
  });
});

describe('the package writer reads the blob store (blobStoreResources)', () => {
  const methods = studioMethods(studioNode as unknown as StudioSdkWasm);
  const engine = { validate: methods.engine.validate };

  it('writes a package whose resource bytes come from the blob store', async () => {
    const label = await readFlatFile(sdkFile('fixtures/v6/valid/label-thermal.json'), engine);
    const { data, database } = tab();
    // The label's resources, kept by the blob store as a design that holds them stores them.
    const resources = label.resources!.map((item) => ({
      sha256: item.sha256,
      name: item.name ?? item.sha256,
      mediaType: item.mediaType,
      byteLength: item.byteLength,
      dataBase64: item.dataBase64!,
    }));
    await database.saveDocument(design('Holds the label resources', resources, [], data), emptyCarry());
    expect(await blobKeys(database)).toEqual(resources.map((item) => item.sha256).sort());
    const withoutData = {
      ...label,
      resources: label.resources!.map(({ dataBase64: _, ...item }) => item),
    };
    const written = await writePackage({
      document: withoutData,
      generatorVersion: '0.1.0-test',
      resources: blobStoreResources(database),
    });
    const read = new Map<string, Uint8Array>();
    const sinks: PackageSinks = { putBlob: (item, bytes) => void read.set(item.sha256, bytes) };
    const opened = await openPackage(blobSource(written.blob), {
      validate: (json) => methods.engine.validate(json, { container: 'package' }),
      checkFloor: false,
      mode: 'eager',
      sinks,
    });
    expect(await opened.notices()).toEqual([]);
    for (const item of resources)
      expect(read.get(item.sha256), item.name).toEqual(new Uint8Array(Buffer.from(item.dataBase64, 'base64')));

    // A resource the store does not keep, with no bytes of its own, refuses the save.
    await database.delete('blobs', resources[0].sha256);
    const refused = await writePackage({
      document: withoutData,
      generatorVersion: '0.1.0-test',
      resources: blobStoreResources(database),
    }).catch((error: unknown) => error);
    expect(isEngineError(refused) && !isPackageError(refused) && refused.code).toBe('format.resource_data_missing');
  });
});
