// SPDX-License-Identifier: AGPL-3.0-or-later
import 'fake-indexeddb/auto';
import { execFileSync } from 'node:child_process';
import { IDBFactory } from 'fake-indexeddb';
import * as studioNode from '@makersbrain/studio-sdk/node';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  EditorDatabase,
  JobJournal,
  createEditorStore,
  defaultDocument,
  parseDocument,
  readStoredAsset,
  storedDocuments,
  toSdkDocument,
  type Font,
  type LabelDocument,
  type PersistedJob,
  type Resource,
  type StoredDocumentCodec,
} from '../src/index.js';
import { emptyCarry } from '../src/core/v5-carry.js';
import { attachResourceData, detachedResources } from '../src/formats/stored-resources.js';
import {
  blobSource,
  blobStoreResources,
  createStudioMethods,
  isPackageError,
  openPackage,
  writePackage,
  type PackageSinks,
  type StudioSdkWasm,
} from '../src/engine/index.js';
import { isEngineError } from '../src/engine/engine.js';
import { readFlatFile } from '../src/formats/flat-file.js';
import { sdkDir, sdkFile, sdkRef, sdkText } from './helpers/package/sdk.js';

/**
 * Story E3-19: the blob store. `EditorDatabase` keeps the bytes of a stored document's resources once, by SHA-256, in
 * the store `blobs` of version 2 of the database, and stores the rest of the v5 file's value with `null` in their
 * place; reading puts them back, so a stored document reads back as the file it was. An autosave writes only the blobs
 * that are new; the blobs no stored document or autosave names are deleted when the library changes, never one that a
 * write in flight names; the upgrade from version 1 keeps every store and entry; and E3-18's package writer reads the
 * store through `blobStoreResources`.
 */

// Each test has a browser profile of its own.
beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
});

const hex = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
const sha256 = async (bytes: Uint8Array<ArrayBuffer>) =>
  hex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
/** `length` bytes that differ with `seed`. */
const someBytes = (seed: number, length = 96) => Uint8Array.from({ length }, (_, index) => (index * 31 + seed) & 255);
async function resource(name: string, bytes: Uint8Array<ArrayBuffer>, mediaType = 'image/png'): Promise<Resource> {
  return {
    sha256: await sha256(bytes),
    name,
    mediaType,
    byteLength: bytes.length,
    dataBase64: Buffer.from(bytes).toString('base64'),
  };
}
/** A design showing each image resource of `resources`, with `fonts`. */
function design(title: string, resources: Resource[], fonts: Font[] = []): LabelDocument {
  const document = defaultDocument('2030-01-01T00:00:00.000Z');
  return {
    ...document,
    title,
    resources,
    fonts,
    elements: resources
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
  };
}
const fontOf = (file: Resource): Font => ({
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
  const { document: read, carry } = storedDocuments.decode(toSdkDocument(document, emptyCarry()));
  return { document: read, carry };
}
/**
 * Stores `document` as another tab of the same browser would have, with its bytes in the blob store (or `other` bytes
 * under its image's hash), without this page checking them.
 */
async function storeElsewhere(database: EditorDatabase, document: LabelDocument, other?: Uint8Array<ArrayBuffer>) {
  const value = storedDocuments.detach(toSdkDocument(document, emptyCarry()), dataOf(document.resources));
  await database.put('documents', document.id, value);
  for (const item of document.resources) {
    const bytes = other ?? Uint8Array.from(Buffer.from(item.dataBase64, 'base64'));
    await database.put('blobs', item.sha256, new Blob([bytes], { type: item.mediaType }));
  }
}
/** The base64 of each resource, by SHA-256, as `attach` takes it. */
const dataOf = (resources: Resource[]) => new Map(resources.map((item) => [item.sha256, item.dataBase64]));

describe('the blob store (story E3-19)', () => {
  it('stores a document without its resource bytes, keeps them once by SHA-256, and reads the same document back', async () => {
    const database = new EditorDatabase(storedDocuments);
    const image = await resource('logo.png', someBytes(1));
    const file = await resource('Face.ttf', someBytes(2), 'font/ttf');
    const document = design('Two resources', [image, file], [fontOf(file)]);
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
    // Putting the bytes back gives the file's value, keys in their order.
    expect(JSON.stringify(attachResourceData(stored, dataOf([image, file])))).toBe(
      JSON.stringify(toSdkDocument(document, emptyCarry())),
    );
    expect(JSON.stringify(stored)).not.toContain(image.dataBase64);
    // Each resource's bytes once, as a Blob of its media type.
    expect(await blobKeys(database)).toEqual([image.sha256, file.sha256].sort());
    expect((await database.blob(image.sha256))?.type).toBe('image/png');
    expect((await database.blob(file.sha256))?.type).toBe('font/ttf');
    expect(await blobBytes(database, image.sha256)).toEqual(someBytes(1));
    expect(await blobBytes(database, file.sha256)).toEqual(someBytes(2));
    expect(await database.blob('0'.repeat(64))).toBeUndefined();
    // Read back as the same document.
    expect(await database.getDocument(document.id)).toEqual(asRead(document));
    expect(await database.listDocuments()).toEqual([asRead(document)]);
    // An autosave is stored the same way.
    await database.autosave(document, emptyCarry());
    const draft = (await database.get('autosaves', document.id)) as { document: unknown };
    expect(draft.document).toEqual(stored);
    expect(await database.latestAutosave()).toMatchObject(asRead(document));
    expect(await missingBlobs(database)).toEqual([]);
  });

  it('writes only the blobs that are new', async () => {
    const database = new EditorDatabase(storedDocuments);
    const puts = vi.spyOn(IDBObjectStore.prototype, 'put');
    const blobPuts = () => puts.mock.contexts.filter((store) => (store as IDBObjectStore).name === 'blobs').length;
    try {
      const image = await resource('a.png', someBytes(3));
      const document = design('Edited', [image]);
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
      await database.autosave(design('Edited', [image, second]), emptyCarry());
      expect(blobPuts()).toBe(2);
      expect(await blobKeys(database)).toEqual([image.sha256, second.sha256].sort());
    } finally {
      puts.mockRestore();
    }
  });

  it('stores one blob for the same image in two designs', async () => {
    const database = new EditorDatabase(storedDocuments);
    const image = await resource('photo.png', someBytes(5));
    // The same bytes inserted in two designs: two resource objects with one SHA-256.
    const first = design('First', [image]);
    const second = design('Second', [{ ...image, name: 'photo copy.png' }]);
    await database.saveDocument(first, emptyCarry());
    await database.saveDocument(second, emptyCarry());
    await database.autosave(second, emptyCarry());
    expect(await blobKeys(database)).toEqual([image.sha256]);
    for (const id of [first.id, second.id])
      expect(detachedResources(await database.get('documents', id))).toEqual([image.sha256]);
    expect((await database.listDocuments()).map((item) => item.document.title).sort()).toEqual(['First', 'Second']);
  });

  it('keeps in the stored entry the bytes it cannot check, as before E3-19', async () => {
    const database = new EditorDatabase(storedDocuments);
    const zero = Uint8Array.of(0);
    const named = await resource('named.png', someBytes(6));
    const resources: Resource[] = [
      // Not a SHA-256.
      { ...named, sha256: 'h-not-a-hash', name: 'fake.png' },
      // A SHA-256 of other bytes.
      { ...named, sha256: await sha256(someBytes(7)), name: 'wrong.png' },
      // The bytes of its SHA-256, in base64 that is not the canonical form ("AA==" is).
      { ...(await resource('stray.png', zero)), dataBase64: 'AB==' },
    ];
    const document = design('Unchecked', resources);
    await database.saveDocument(document, emptyCarry());
    const stored = (await database.get('documents', document.id)) as ReturnType<typeof toSdkDocument>;
    expect(stored).toEqual(toSdkDocument(document, emptyCarry()));
    expect(stored.resources.map((item) => item.dataBase64)).toEqual([named.dataBase64, named.dataBase64, 'AB==']);
    expect(await blobKeys(database)).toEqual([]);
    expect(await database.getDocument(document.id)).toEqual(asRead(document));
    // Read back and saved again, they are still checked, and stay in the entry.
    await database.saveDocument((await database.getDocument(document.id))!.document, emptyCarry());
    expect(detachedResources(await database.get('documents', document.id))).toEqual([]);
    expect(await blobKeys(database)).toEqual([]);
  });

  it('reads an entry stored before E3-19 with its bytes, and moves them to the blob store at its next save', async () => {
    const database = new EditorDatabase(storedDocuments);
    const image = await resource('logo.png', someBytes(8));
    const document = design('Stored by E3-07', [image]);
    // What E3-07 to E3-18 stored: the v5 file's value, bytes included.
    await database.put('documents', document.id, toSdkDocument(document, emptyCarry()));
    expect(await database.getDocument(document.id)).toEqual(asRead(document));
    expect(await database.get('documents', document.id)).toEqual(toSdkDocument(document, emptyCarry()));
    expect(await blobKeys(database)).toEqual([]);
    await database.saveDocument((await database.getDocument(document.id))!.document, emptyCarry());
    expect(detachedResources(await database.get('documents', document.id))).toEqual([image.sha256]);
    expect(await blobKeys(database)).toEqual([image.sha256]);
  });

  it('leaves out a document whose blob is missing, and keeps its entry', async () => {
    const database = new EditorDatabase(storedDocuments);
    const document = design('Lost bytes', [await resource('gone.png', someBytes(9))]);
    await database.saveDocument(document, emptyCarry());
    const [hash] = await blobKeys(database);
    await database.delete('blobs', hash);
    expect(await database.getDocument(document.id)).toBeUndefined();
    expect(await database.listDocuments()).toEqual([]);
    expect(detachedResources(await database.get('documents', document.id))).toEqual([hash]);
  });

  it('checks the bytes of a blob when it opens a design, once per page, and leaves out one that holds other bytes', async () => {
    const database = new EditorDatabase(storedDocuments);
    const image = await resource('kept.png', someBytes(11, 4096));
    const document = design('Checked bytes', [image]);
    // Stored by another tab: this page has not checked these bytes.
    await storeElsewhere(database, document);
    const digest = vi.spyOn(crypto.subtle, 'digest');
    try {
      const read = (await database.getDocument(document.id))!.document;
      expect(read).toEqual(asRead(document).document);
      expect(digest).toHaveBeenCalledOnce();
      // A second open of the same design, and the next autosave, hash nothing.
      expect((await database.getDocument(document.id))!.document).toEqual(read);
      expect(await new EditorDatabase(storedDocuments).getDocument(document.id)).toBeDefined();
      await database.autosave({ ...read, title: 'Edited' }, emptyCarry());
      expect(digest).toHaveBeenCalledOnce();
    } finally {
      digest.mockRestore();
    }
    // Other bytes under a SHA-256 this page has not checked, which no write of the editor stores, never reach a
    // document it opens.
    const other = design('Other bytes', [await resource('other.png', someBytes(12, 4096))]);
    await storeElsewhere(database, other, someBytes(13, 4096));
    expect(await database.getDocument(other.id)).toBeUndefined();
    expect(detachedResources(await database.get('documents', other.id))).toEqual([other.resources[0].sha256]);
  });

  it('keeps the check when the editor opens the design, so its next autosave hashes nothing', async () => {
    const database = new EditorDatabase(storedDocuments);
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
    } finally {
      digest.mockRestore();
    }
  });

  it('lists the library without hashing its images, and checks them when a listed design is saved', async () => {
    const database = new EditorDatabase(storedDocuments);
    const image = await resource('listed.png', someBytes(16, 4096));
    const document = design('Listed', [image]);
    await storeElsewhere(database, document);
    const digest = vi.spyOn(crypto.subtle, 'digest');
    try {
      const [listed] = await database.listDocuments();
      expect(listed.document).toEqual(asRead(document).document);
      expect(digest).not.toHaveBeenCalled();
      // A design taken from the list is not marked as checked: saving it checks its bytes.
      await database.saveDocument({ ...listed.document, title: 'Saved from the list' }, listed.carry);
      expect(digest).toHaveBeenCalledOnce();
      // Then this page knows them: listing and opening hash nothing more.
      await database.listDocuments();
      await database.getDocument(document.id);
      expect(digest).toHaveBeenCalledOnce();
    } finally {
      digest.mockRestore();
    }
  });

  it('checks again at the next save the bytes it read where it could not check them', async () => {
    const database = new EditorDatabase(storedDocuments);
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
    expect(read.resources[0].dataBase64).toBe(image.dataBase64);
    const digest = vi.spyOn(crypto.subtle, 'digest');
    await database.autosave({ ...read, title: 'Checked now' }, emptyCarry());
    expect(digest).toHaveBeenCalledOnce();
    digest.mockRestore();
    const stored = (await database.get<{ document: unknown }>('autosaves', document.id))!;
    expect(detachedResources(stored.document)).toEqual([image.sha256]);
  });

  it('stores the bytes in the entry, as before E3-19, where the browser refuses to store a Blob', async () => {
    // Some private windows refuse Blob values: at once (a thrown DataCloneError) or when the request fails.
    for (const refusal of ['throws', 'fails'] as const) {
      globalThis.indexedDB = new IDBFactory();
      const database = new EditorDatabase(storedDocuments);
      const image = await resource(`${refusal}.png`, someBytes(17 + (refusal === 'fails' ? 1 : 0), 4096));
      const document = design(`Refused ${refusal}`, [image]);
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
      expect(stored.document, refusal).toEqual(toSdkDocument(document, emptyCarry()));
      expect(detachedResources(await database.get('documents', document.id)), refusal).toEqual([]);
      expect(await blobKeys(database), refusal).toEqual([]);
      expect((await database.latestAutosave())?.document, refusal).toEqual(asRead(document).document);
    }
  });

  it('stores writes in the order they were made, even when the first checks new bytes', async () => {
    const database = new EditorDatabase(storedDocuments);
    const document = design('First', [await resource('big.png', someBytes(10, 1 << 20))]);
    const first = database.autosave(document, emptyCarry());
    const later = database.autosave(
      { ...document, resources: [], elements: [], title: 'Later', modifiedAt: '2030-01-02T00:00:00.000Z' },
      emptyCarry(),
    );
    await Promise.all([first, later]);
    expect((await database.latestAutosave())?.document.title).toBe('Later');
  });
});

describe('cleaning up the blob store (story E3-19)', () => {
  it('deletes the blobs no stored document or autosave names when the library changes, and keeps print jobs whole', async () => {
    const database = new EditorDatabase(storedDocuments);
    const [x, y, z] = await Promise.all([1, 2, 3].map((seed) => resource(`${seed}.png`, someBytes(20 + seed))));
    const a = design('A', [x]);
    const b = design('B', [y]);
    const draft = design('Draft only', [z]);
    await database.saveDocument(a, emptyCarry());
    await database.saveDocument(b, emptyCarry());
    await database.autosave(b, emptyCarry());
    await database.autosave(draft, emptyCarry());
    // A print of B, whose journal keeps the request it sent, bytes included.
    const job = await new JobJournal(database).begin(b, 'usb', 'job-b', {
      kind: 'direct-print',
      request: { document: toSdkDocument(b, emptyCarry()) },
    });
    await database.collectBlobs();
    expect(await blobKeys(database)).toEqual([x.sha256, y.sha256, z.sha256].sort());

    await database.removeDocument(b.id);
    await database.collectBlobs();
    expect(await blobKeys(database)).toEqual([x.sha256, z.sha256].sort());
    expect(await database.get<PersistedJob>('jobs', 'job-b')).toEqual(job);
    expect(JSON.stringify(await database.get('jobs', 'job-b'))).toContain(y.dataBase64);

    // A blob only an autosave names stays.
    await database.removeDocument(a.id);
    await database.collectBlobs();
    expect(await blobKeys(database)).toEqual([z.sha256]);
    expect(await missingBlobs(database)).toEqual([]);
  });

  it('cleans up after a save to the library, in the background', async () => {
    const database = new EditorDatabase(storedDocuments);
    const [old, replacement] = await Promise.all([
      resource('old.png', someBytes(30)),
      resource('new.png', someBytes(31)),
    ]);
    const document = design('Replaced image', [old]);
    await database.saveDocument(document, emptyCarry());
    await database.saveDocument({ ...design('Replaced image', [replacement]), id: document.id }, emptyCarry());
    await vi.waitFor(async () => expect(await blobKeys(database)).toEqual([replacement.sha256]));
  });

  it('writes again a blob a clean-up deleted while a document that names it is still open', async () => {
    const editor = new EditorDatabase(storedDocuments);
    const library = new EditorDatabase(storedDocuments);
    const image = await resource('kept.png', someBytes(40));
    const document = design('Open in another tab', [image]);
    await editor.autosave(document, emptyCarry());
    expect(await blobKeys(editor)).toEqual([image.sha256]);
    // Another tab removes the design, and its clean-up deletes the blob; this tab still has the design open.
    await library.removeDocument(document.id);
    await library.collectBlobs();
    expect(await blobKeys(editor)).toEqual([]);
    await editor.autosave({ ...document, title: 'Still open' }, emptyCarry());
    expect(await blobKeys(editor)).toEqual([image.sha256]);
    expect((await editor.latestAutosave())?.document.title).toBe('Still open');
  });

  it('never deletes a blob that an autosave in flight names, wherever the clean-up starts', async () => {
    const other = new EditorDatabase(storedDocuments);
    // A clean-up started by another tab at each step of the write: before it, while it checks the new bytes, between
    // taking them out of the value and storing it, and after it.
    const steps = ['before', 'checking', 'detached', 'after'] as const;
    // Each clean-up started is awaited after the step: `collectBlobs` runs one at a time, so the last call waits for it.
    const start = (): void => {
      other.collectBlobs().catch(() => {});
    };
    for (const step of steps) {
      const codec: StoredDocumentCodec = {
        ...storedDocuments,
        detach(value, data) {
          if (step === 'detached') start();
          return storedDocuments.detach(value, data);
        },
      };
      const database = new EditorDatabase(codec);
      const image = await resource(`${step}.png`, someBytes(50 + steps.indexOf(step), 1 << 18));
      const document = design(step, [image]);
      if (step === 'before') start();
      const written = database.autosave(document, emptyCarry());
      if (step === 'checking') start();
      await written;
      if (step === 'after') start();
      await other.collectBlobs();
      expect(await missingBlobs(database), step).toEqual([]);
      expect(await blobKeys(database), step).toContain(image.sha256);
      expect((await database.latestAutosave())?.document.title, step).toBe(step);
    }
  });

  it('never runs a clean-up between storing a blob and storing the entry that names it', async () => {
    // A clean-up started by another tab the moment the write puts its blob: were the blob and the entry two
    // transactions, it would run between them, delete the blob, and leave the entry naming a blob the store lacks.
    const other = new EditorDatabase(storedDocuments);
    await other.getPreferences();
    const database = new EditorDatabase(storedDocuments);
    const image = await resource('in-flight.png', someBytes(13, 4096));
    const document = design('In flight', [image]);
    let collection: Promise<void> | undefined;
    const put = IDBObjectStore.prototype.put;
    const spy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
      this: IDBObjectStore,
      ...args: Parameters<IDBObjectStore['put']>
    ) {
      if (this.name === 'blobs') collection ??= other.collectBlobs();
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
    const database = new EditorDatabase(storedDocuments);
    await database.getPreferences();
    const tab = await new Promise<IDBDatabase>((done, fail) => {
      const request = indexedDB.open('makersbrain-studio');
      request.onsuccess = () => done(request.result);
      request.onerror = () => fail(request.error);
    });
    const image = await resource('same-moment.png', someBytes(15, 4096));
    const document = design('Same moment', [image]);
    let cleanup: Promise<void> | undefined;
    const transaction = IDBDatabase.prototype.transaction;
    const spy = vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function (
      this: IDBDatabase,
      ...args: Parameters<IDBDatabase['transaction']>
    ) {
      const made = transaction.apply(this, args);
      const scope = [args[0]].flat();
      if (!cleanup && this !== tab && args[1] === 'readwrite' && scope.includes('blobs')) {
        // What `collectBlobs` does, in a transaction made now.
        const clean = transaction.call(tab, ['documents', 'autosaves', 'blobs'], 'readwrite');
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
      tab.close();
    }
    expect(cleanup).toBeDefined();
    expect(await database.blob(image.sha256)).toBeInstanceOf(Blob);
    expect(await missingBlobs(database)).toEqual([]);
  });

  it('deletes nothing without a document codec, which it needs to tell what a document names', async () => {
    const database = new EditorDatabase(storedDocuments);
    await database.saveDocument(design('Kept', [await resource('kept.png', someBytes(60))]), emptyCarry());
    await database.put('documents', (await database.listDocuments())[0].document.id, { version: 99 });
    await new EditorDatabase().collectBlobs();
    expect(await blobKeys(database)).toHaveLength(1);
  });
});

describe('the database upgrade to version 2 (story E3-19)', () => {
  const versionOne = ['documents', 'autosaves', 'templates', 'assets', 'recent', 'preferences', 'jobs'];
  /** Opens the database at `version`, created with the stores of version 1 when it does not exist. */
  const openRaw = (version?: number) =>
    new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('makersbrain-studio', version);
      request.onupgradeneeded = () => {
        for (const name of versionOne)
          if (!request.result.objectStoreNames.contains(name)) request.result.createObjectStore(name);
      };
      request.onsuccess = () => resolve(request.result);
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
    const v5 = toSdkDocument(stored, emptyCarry());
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

  it('keeps every store and entry of a version 1 database, then reads them', async () => {
    const seeded = await seeds();
    const before = await openRaw(1);
    const transaction = before.transaction(versionOne, 'readwrite');
    for (const [store, entries] of Object.entries(seeded))
      for (const [key, value] of entries) transaction.objectStore(store).put(value, key);
    await new Promise((done) => (transaction.oncomplete = done));
    before.close();

    const database = new EditorDatabase(storedDocuments);
    await database.getPreferences();
    const after = await openRaw();
    expect(after.version).toBe(2);
    expect([...after.objectStoreNames].sort()).toEqual([...versionOne, 'blobs'].sort());
    for (const [store, entries] of Object.entries(seeded)) {
      const kept = await rawEntries(after, store);
      const sorted = [...entries].sort(([a], [b]) => String(a).localeCompare(String(b)));
      expect(kept, store).toEqual(sorted);
      // Byte for byte, keys in their order.
      expect(JSON.stringify(kept), store).toBe(JSON.stringify(sorted));
    }
    expect(await rawEntries(after, 'blobs')).toEqual([]);
    after.close();

    // Every entry still reads as it did.
    expect((await database.listDocuments()).map((item) => item.document.title).sort()).toEqual([
      'Images',
      'Stored by E3-07',
    ]);
    expect((await database.latestAutosave())?.document.title).toBe('Stored by E3-07');
    const assets = (await database.entries<unknown>('assets')).map((entry) => readStoredAsset(entry.value));
    expect(assets.filter(Boolean)).toHaveLength(3);
    expect(await database.getPreferences()).toEqual({ gridSize: 2, showGrid: true, theme: 'dark' });
    expect((await new JobJournal(database).recover()).map((job) => job.id)).toEqual(['job-1']);
    expect((await database.listRecent()).map((item) => item.id)).toHaveLength(1);
    expect((await database.entries('templates')).map((entry) => entry.value)).toEqual([
      { fields: ['name'], records: [{ name: 'Ada' }], currentRecord: 0 },
    ]);
  });

  it('refuses a build that opens version 1 afterwards, which then can change nothing', async () => {
    const seeded = await seeds();
    const before = await openRaw(1);
    const transaction = before.transaction('documents', 'readwrite');
    for (const [key, value] of seeded.documents) transaction.objectStore('documents').put(value, key);
    await new Promise((done) => (transaction.oncomplete = done));
    before.close();
    await new EditorDatabase(storedDocuments).listDocuments();
    // A build before E3-19, after a rollback: IndexedDB refuses to open the database at a lower version.
    await expect(openRaw(1)).rejects.toMatchObject({ name: 'VersionError' });
    const after = await openRaw();
    expect(await rawEntries(after, 'documents')).toHaveLength(2);
    after.close();
  });

  it('says while a tab of a build before E3-19 holds version 1 open, and goes on once it closes', async () => {
    const older = await openRaw(1);
    const seeded = older.transaction('preferences', 'readwrite');
    seeded.objectStore('preferences').put({ theme: 'dark' }, 'editor');
    await new Promise((done) => (seeded.oncomplete = done));
    const changes: boolean[] = [];
    const stop = EditorDatabase.onBlocked((blocked) => changes.push(blocked));
    try {
      const database = new EditorDatabase(storedDocuments);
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
    const database = new EditorDatabase(storedDocuments);
    await database.getPreferences();
    // Without letting go of its connection on `versionchange`, this open would wait for the tab to close.
    const newer = await openRaw(3);
    expect(newer.version).toBe(3);
    newer.close();
    // This build cannot open version 3: each call fails, and stores nothing.
    await expect(database.getPreferences()).rejects.toMatchObject({ name: 'VersionError' });
  });
});

describe('the corpus through the blob store (story E3-19)', () => {
  it('stores every corpus file with its bytes in the blob store, and reads back the same file', async () => {
    const database = new EditorDatabase(storedDocuments);
    const detached: string[] = [];
    const names = corpusNames();
    expect(names).toHaveLength(18);
    // The known files of Appendix A, which other programs wrote: the editor's first save of them is not their bytes.
    const known = new Set(['atelier-products', 'example-label', 'product-label', 'sdk-v5-text']);
    for (const name of names) {
      const text = corpusFile(`${name}.mbs.json`);
      const carry = emptyCarry();
      const document = parseDocument(text, carry);
      const value = toSdkDocument(document, carry);
      const file = JSON.stringify(value, null, 2) + '\n';
      if (!known.has(name)) expect(file, name).toBe(text);
      await database.saveDocument(document, carry);
      const stored = await database.get('documents', document.id);
      if (detachedResources(stored).length) detached.push(name);
      // The stored value is the file's value without the bytes the store keeps.
      expect(JSON.stringify(attachResourceData(stored, dataOf(document.resources)), null, 2) + '\n', name).toBe(file);
      // Read back, it is the document that reading the file gives, and saves as the same file again.
      const read = await database.getDocument(document.id);
      const { document: fromFile, carry: fileCarry } = storedDocuments.decode(value);
      expect(read, name).toEqual({ document: fromFile, carry: fileCarry });
      if (!known.has(name))
        expect(JSON.stringify(toSdkDocument(read!.document, read!.carry), null, 2) + '\n').toBe(text);
    }
    // The files with resources, whose bytes the store keeps.
    expect(detached).toEqual(expect.arrayContaining(['images', 'resources', 'text']));
    expect(await missingBlobs(database)).toEqual([]);
  });
});

describe('the package writer reads the blob store (blobStoreResources)', () => {
  const methods = createStudioMethods(studioNode as unknown as StudioSdkWasm);
  const engine = { validate: methods.validateV6 };

  it('writes a package whose resource bytes come from the blob store', async () => {
    const label = await readFlatFile(sdkFile('fixtures/v6/valid/label-thermal.json'), engine);
    const database = new EditorDatabase(storedDocuments);
    // The label's resources, kept by the blob store as a design that holds them stores them.
    const resources = label.resources!.map((item) => ({
      sha256: item.sha256,
      name: item.name ?? item.sha256,
      mediaType: item.mediaType,
      byteLength: item.byteLength,
      dataBase64: item.dataBase64!,
    }));
    await database.saveDocument(design('Holds the label resources', resources), emptyCarry());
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
      validate: (json) => methods.validateV6(json, { container: 'package' }),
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
