// SPDX-License-Identifier: AGPL-3.0-or-later
import type { FontFile, LabelDocument, Resource, TemplateData } from '../model/model.js';
import { base64ByteLength, portableOrigins, portableResource, resourceOrigin } from '../core/resources.js';
import type { CarriedDocument, V5Carry } from '../core/v5-carry.js';
import { blobData, markStorable, resourceBlob, storableResources } from './blob-store.js';

/** The bytes of each blob read in one call, as `blobData` gives them, each read once. */
type BlobReads = Map<string, ReturnType<typeof blobData>>;

const DB_NAME = 'makersbrain-studio';
/**
 * Version 1, which every build before story E3-19 wrote, has the seven stores below other than `blobs`; version 2 adds
 * `blobs`. An upgrade only adds the stores a database lacks, so it keeps every store and entry of an older version.
 */
const DB_VERSION = 2;
export type StoreName =
  'documents' | 'autosaves' | 'templates' | 'assets' | 'recent' | 'preferences' | 'jobs' | 'blobs';
export interface PersistedJob {
  id: string;
  documentId: string;
  createdAt: string;
  state: string;
  route: string;
  resumable: boolean;
  details?: unknown;
}
export interface RecentItem {
  id: string;
  kind: 'document' | 'template' | 'asset';
  openedAt: string;
}
/**
 * The shape of the stored preferences, by key. Persistence does not know it: the layer that owns the preferences
 * fills this interface in by module augmentation (src/preferences.ts declares `editor: EditorPreferences`).
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- filled in by module augmentation
export interface StoredPreferences {}
type Preferences = StoredPreferences extends { editor: infer P } ? P : unknown;
const stores: StoreName[] = ['documents', 'autosaves', 'templates', 'assets', 'recent', 'preferences', 'jobs', 'blobs'];
/**
 * How `documents` and `autosaves` hold a document (story E3-07): the v5 file's JSON value, which the editor's changes
 * to its in-memory model never break. `formats/files.ts` gives the editor's (`storedDocuments`): this layer cannot
 * import the engine, which writes v5.
 *
 * Since story E3-19 the bytes of the document's resources are kept once, by SHA-256, in the store `blobs`, and the
 * stored value holds the rest of the file: `detach` takes the bytes out, `detached` names them and `attach` puts them
 * back, so that `decode(attach(detach(encode(document))))` reads the same document as `decode(encode(document))`.
 */
export interface StoredDocumentCodec {
  /** The value to store for `document`, written with `carry`. */
  encode(document: LabelDocument, carry: V5Carry): unknown;
  /**
   * The document a stored value holds, with its carry. A value in the old form, the in-memory model, is converted,
   * and `upgraded` is the value to store in its place.
   */
  decode(value: unknown): CarriedDocument & { upgraded?: unknown };
  /**
   * The value to store for the encoded `value`, without the bytes that `data` holds under the same SHA-256 with the
   * same base64, which the blob store keeps.
   */
  detach(value: unknown, data: ReadonlyMap<string, string>): unknown;
  /** The SHA-256 of each resource whose bytes a stored value leaves to the blob store. Never throws. */
  detached(value: unknown): string[];
  /**
   * The encoded value a stored value holds, with the base64 `data` gives for each SHA-256 `detached` names. Throws
   * when `data` lacks one.
   */
  attach(value: unknown, data: ReadonlyMap<string, string>): unknown;
}
/** The opens of the database that another tab's connection holds up, and who is told when that changes. */
let blockedOpens = 0;
const blockedListeners = new Set<(blocked: boolean) => void>();
function changeBlocked(change: 1 | -1) {
  const was = blockedOpens > 0;
  blockedOpens += change;
  if (blockedOpens > 0 !== was) for (const listener of blockedListeners) listener(blockedOpens > 0);
}
/** A document stored in the browser, as `listDocuments` and `getDocument` read it (story E3-07). */
export type StoredDocument = CarriedDocument;
/** The autosave `latestAutosave` reads, with the time it was saved. */
export type StoredAutosave = CarriedDocument & { savedAt: string };
export class EditorDatabase {
  #database?: Promise<IDBDatabase>;
  /**
   * The last document write of this instance, which its next one waits for, so that its writes land in the order they
   * were made. Writes of different instances, as the app's and its panels', are not ordered with each other beyond
   * IndexedDB's own order of transactions; the app autosaves through one instance.
   */
  #writes: Promise<unknown> = Promise.resolve();
  /** The last clean-up of the blob store, and the next one while it waits for it (`collectBlobs`). */
  #collection: Promise<void> = Promise.resolve();
  #nextCollection?: Promise<void>;
  /**
   * Set once the browser refuses to store a `Blob` in the blob store, as some private windows do: this instance then
   * stores documents with their bytes, as before story E3-19.
   */
  #blobsRefused = false;
  /**
   * `documents` reads and writes the stores `documents` and `autosaves`; a database for assets, preferences, records
   * or jobs alone needs none.
   */
  constructor(readonly documents?: StoredDocumentCodec) {}
  /**
   * Calls `listener` with true while an upgrade of the database waits for another tab to close its connection, and
   * with false once it goes on; at once with true if one waits now. A tab of a build before story E3-19 holds version
   * 1 open until it closes: every call of every `EditorDatabase` of this page waits until then, and nothing is lost.
   * Returns the function that stops the calls.
   */
  static onBlocked(listener: (blocked: boolean) => void): () => void {
    blockedListeners.add(listener);
    if (blockedOpens > 0) listener(true);
    return () => blockedListeners.delete(listener);
  }
  private open() {
    if (this.#database) return this.#database;
    const opened = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      let blocked = false;
      const unblock = () => {
        if (blocked) changeBlocked(-1);
        blocked = false;
      };
      request.onblocked = () => {
        if (!blocked) changeBlocked(1);
        blocked = true;
      };
      request.onupgradeneeded = () => {
        unblock();
        for (const name of stores)
          if (!request.result.objectStoreNames.contains(name)) request.result.createObjectStore(name);
      };
      request.onsuccess = () => {
        unblock();
        const db = request.result;
        // A newer build in another tab upgrades the database, or the browser closes it: let go of it, so that the
        // upgrade is not blocked, and open it again on the next call.
        const forget = () => {
          if (this.#database === opened) this.#database = undefined;
        };
        db.onversionchange = () => {
          db.close();
          forget();
        };
        db.onclose = forget;
        resolve(db);
      };
      request.onerror = () => {
        unblock();
        reject(request.error);
      };
    });
    this.#database = opened;
    opened.catch(() => {
      if (this.#database === opened) this.#database = undefined;
    });
    return opened;
  }
  async put<T>(store: StoreName, key: IDBValidKey, value: T) {
    const db = await this.open();
    const transaction = db.transaction(store, 'readwrite');
    const done = transactionComplete(transaction);
    const request = requestResult(transaction.objectStore(store).put(structuredClone(value), key));
    await Promise.all([request, done]);
  }
  async get<T>(store: StoreName, key: IDBValidKey): Promise<T | undefined> {
    const db = await this.open();
    const transaction = db.transaction(store);
    const done = transactionComplete(transaction);
    const request = requestResult(transaction.objectStore(store).get(key));
    const [value] = await Promise.all([request, done]);
    return value as T | undefined;
  }
  async delete(store: StoreName, key: IDBValidKey) {
    const db = await this.open();
    const transaction = db.transaction(store, 'readwrite');
    const done = transactionComplete(transaction);
    const request = requestResult(transaction.objectStore(store).delete(key));
    await Promise.all([request, done]);
  }
  async entries<T>(store: StoreName): Promise<{ key: IDBValidKey; value: T }[]> {
    const db = await this.open();
    const transaction = db.transaction(store);
    const done = transactionComplete(transaction);
    const objectStore = transaction.objectStore(store);
    /* Queue both requests before yielding, while the transaction is active. */ const keysRequest = requestResult(
      objectStore.getAllKeys(),
    );
    const valuesRequest = requestResult(objectStore.getAll()) as Promise<T[]>;
    const [keys, values] = await Promise.all([keysRequest, valuesRequest, done]);
    return keys.map((key, index) => ({ key, value: values[index] }));
  }
  #codec(): StoredDocumentCodec {
    if (!this.documents) throw new Error('This database was opened without a document codec.');
    return this.documents;
  }
  /**
   * Stores `document` as its v5 file's value, written with `carry` (story E3-07), with its resources' bytes in the
   * blob store (story E3-19). Resource origins are stored without their account, as in files; the open document keeps
   * full keys. The blob store is then cleaned up, as after every change to the library (`collectBlobs`).
   */
  saveDocument(document: LabelDocument, carry: V5Carry) {
    const saved = this.#storeDocument(this.#codec(), 'documents', document, carry, (value) => value);
    void saved.then(() => this.collectBlobs()).catch(() => {});
    return saved;
  }
  /**
   * The stored documents, newest first, each read with its carry, to list them. One that cannot be read, or whose bytes
   * the blob store lacks, is left out; one stored in the old form is converted and written back. The bytes the blob
   * store gives back are not checked against their SHA-256 here, which would hash every image of the library each
   * time a list is shown: open a design with `getDocument`, which checks them.
   */
  async listDocuments(): Promise<StoredDocument[]> {
    const { entries, blobs } = await this.#readEntries('documents', undefined, (value) => this.#detached(value));
    const reads: BlobReads = new Map();
    const read = await Promise.all(
      entries.map(({ key, value }) => this.#readDocument('documents', key, value, value, blobs, reads, false)),
    );
    return read
      .flatMap((item) => (item ? [{ document: item.document, carry: item.carry }] : []))
      .sort((a, b) => b.document.modifiedAt.localeCompare(a.document.modifiedAt));
  }
  /**
   * The stored document `id`, read as `listDocuments` reads it, or undefined, with the bytes the blob store gives back
   * checked against their SHA-256 (each blob once per page load, `blobData`): the read that opens a design.
   */
  async getDocument(id: string): Promise<StoredDocument | undefined> {
    const { entries, blobs } = await this.#readEntries('documents', id, (value) => this.#detached(value));
    if (!entries.length) return undefined;
    const read = await this.#readDocument('documents', id, entries[0].value, entries[0].value, blobs, new Map());
    return read && { document: read.document, carry: read.carry };
  }
  /** Removes the document `id` and its autosave, then cleans up the blob store (`collectBlobs`). */
  async removeDocument(id: string) {
    await this.delete('documents', id);
    await this.delete('autosaves', id);
    void this.collectBlobs().catch(() => {});
  }
  /** Keeps a draft of `document`, stored as `saveDocument` stores it. */
  autosave(document: LabelDocument, carry: V5Carry) {
    const savedAt = new Date().toISOString();
    return this.#storeDocument(this.#codec(), 'autosaves', document, carry, (value) => ({ document: value, savedAt }));
  }
  /** The newest draft that can be read, read as `getDocument` reads a document. */
  async latestAutosave(): Promise<StoredAutosave | undefined> {
    const { entries, blobs } = await this.#readEntries<{ document: unknown; savedAt: string }>(
      'autosaves',
      undefined,
      (value) => this.#detached(value?.document),
    );
    entries.sort((a, b) => b.value.savedAt.localeCompare(a.value.savedAt));
    const reads: BlobReads = new Map();
    for (const { key, value } of entries) {
      const read = await this.#readDocument('autosaves', key, value.document, value, blobs, reads);
      if (!read) continue;
      if (read.upgraded !== undefined)
        this.#writeBack('autosaves', key, value, { document: read.upgraded, savedAt: value.savedAt });
      return { document: read.document, carry: read.carry, savedAt: value.savedAt };
    }
    return undefined;
  }
  /**
   * The bytes the blob store keeps under `sha256` (story E3-19), or undefined. E3-18's package writer takes them as a
   * resource's source through `blobStoreResources(database)` (engine/package/writer.ts).
   */
  async blob(sha256: string): Promise<Blob | undefined> {
    const value = await this.get<unknown>('blobs', sha256);
    return value instanceof Blob ? value : undefined;
  }
  /**
   * Deletes the blobs that no stored document or autosave names (story E3-19). It runs after every change to the
   * library (`saveDocument`, `removeDocument`), in the background, and one call at a time: a call made while one runs
   * runs once more after it, and calls made meanwhile share that run.
   *
   * It reads what every entry names and deletes in one transaction over `documents`, `autosaves` and `blobs`, and every
   * write of a document stores its entry and the blobs it names in one transaction over its store and `blobs`, so
   * IndexedDB runs one entirely before the other: a write in flight either has stored its entry, which keeps its
   * blobs, or writes after the clean-up the blobs the store no longer has. The other stores name no blob: `templates`
   * holds data rows, `jobs` keeps each print request whole, bytes included (the exact submission the agent and the
   * cloud accept until C2), and `assets` keeps its own entries with their bytes. A store whose entries come to name
   * blobs joins this transaction, and so do the hashes of blobs written before an entry names them, as E3-20 and
   * E3-23 will write them. Without a document codec it deletes nothing, since it cannot tell what a document names.
   */
  collectBlobs(): Promise<void> {
    if (this.#nextCollection) return this.#nextCollection;
    const next = this.#collection
      .catch(() => {})
      .then(() => {
        this.#nextCollection = undefined;
        return this.#collect();
      });
    this.#nextCollection = next;
    this.#collection = next;
    return next;
  }
  async #collect() {
    const codec = this.documents;
    if (!codec) return;
    const db = await this.open();
    const transaction = db.transaction(['documents', 'autosaves', 'blobs'], 'readwrite');
    const done = transactionComplete(transaction);
    const named = new Set<string>();
    const name = (value: unknown) => {
      for (const sha256 of this.#detached(value)) named.add(sha256);
    };
    // Requests in one transaction complete in the order they were made, so both stores are read before the keys.
    const documents = transaction.objectStore('documents').getAll();
    documents.onsuccess = () => documents.result.forEach(name);
    const autosaves = transaction.objectStore('autosaves').getAll();
    autosaves.onsuccess = () =>
      autosaves.result.forEach((value: { document?: unknown } | undefined) => name(value?.document));
    const blobs = transaction.objectStore('blobs');
    const keys = blobs.getAllKeys();
    keys.onsuccess = () => {
      for (const key of keys.result) if (typeof key !== 'string' || !named.has(key)) blobs.delete(key);
    };
    await done;
  }
  /** The hashes a stored value leaves to the blob store, as the codec reads them; none for a value it cannot read. */
  #detached(value: unknown): string[] {
    try {
      return this.documents?.detached(value) ?? [];
    } catch {
      return [];
    }
  }
  /**
   * Stores `wrap` of `document`'s value under its id in `store` (story E3-19): the value without the bytes of each
   * resource the blob store may keep (`storableResources`), and, in the same transaction, each of those blobs that the
   * store does not hold yet. A stored entry therefore never names a blob the store lacks (see `collectBlobs`), and an
   * autosave after the first one writes only the blobs that are new. Writes wait for the one before of this instance, so
   * that a write that checks a new resource's bytes never lands after a later one.
   */
  #storeDocument(
    codec: StoredDocumentCodec,
    store: 'documents' | 'autosaves',
    document: LabelDocument,
    carry: V5Carry,
    wrap: (value: unknown) => unknown,
  ): Promise<void> {
    const value = codec.encode(portableOrigins(document), carry);
    const written = this.#writes
      .catch(() => {})
      .then(async () => {
        const storable = this.#blobsRefused ? new Map() : await storableResources(document.resources);
        const data = new Map([...storable].map(([sha256, resource]) => [sha256, resource.dataBase64]));
        const detached = codec.detach(value, data);
        const entry = structuredClone(wrap(detached));
        const db = await this.open();
        const transaction = db.transaction([store, 'blobs'], 'readwrite');
        const done = transactionComplete(transaction);
        const blobs = transaction.objectStore('blobs');
        let refused = false;
        for (const sha256 of codec.detached(detached)) {
          const resource = storable.get(sha256)!;
          const present = blobs.getKey(sha256);
          present.onsuccess = () => {
            if (present.result !== undefined) return;
            try {
              blobs.put(resourceBlob(resource), sha256).onerror = () => (refused = true);
            } catch {
              refused = true;
              transaction.abort();
            }
          };
        }
        transaction.objectStore(store).put(entry, document.id);
        try {
          await done;
        } catch (error) {
          if (!refused) throw error;
          // The browser does not store Blobs here, as some private windows refuse them: store this entry and every
          // later one with its bytes, as before E3-19.
          if (!this.#blobsRefused)
            console.warn('This browser refused to store resource bytes as blobs; storing them in each entry.');
          this.#blobsRefused = true;
          await this.put(store, document.id, wrap(value));
        }
      });
    this.#writes = written;
    return written;
  }
  /**
   * The entries of `store`, or its entry `key`, with the blobs their values name (`names`), read in one transaction, so
   * that a clean-up never deletes a blob between reading an entry and reading what it names.
   */
  async #readEntries<T = unknown>(
    store: 'documents' | 'autosaves',
    key: IDBValidKey | undefined,
    names: (value: T) => string[],
  ): Promise<{ entries: { key: IDBValidKey; value: T }[]; blobs: Map<string, Blob> }> {
    const db = await this.open();
    const transaction = db.transaction([store, 'blobs']);
    const done = transactionComplete(transaction);
    const objectStore = transaction.objectStore(store);
    const blobStore = transaction.objectStore('blobs');
    const entries: { key: IDBValidKey; value: T }[] = [];
    const blobs = new Map<string, Blob>();
    const asked = new Set<string>();
    const fetch = (value: T) => {
      for (const sha256 of names(value)) {
        if (asked.has(sha256)) continue;
        asked.add(sha256);
        const request = blobStore.get(sha256);
        request.onsuccess = () => {
          if (request.result instanceof Blob) blobs.set(sha256, request.result);
        };
      }
    };
    if (key === undefined) {
      const keys = objectStore.getAllKeys();
      const values = objectStore.getAll();
      values.onsuccess = () =>
        keys.result.forEach((item, index) => {
          entries.push({ key: item, value: values.result[index] as T });
          fetch(values.result[index] as T);
        });
    } else {
      const request = objectStore.get(key);
      request.onsuccess = () => {
        if (request.result === undefined) return;
        entries.push({ key, value: request.result as T });
        fetch(request.result as T);
      };
    }
    await done;
    return { entries, blobs };
  }
  /**
   * Reads the stored `value` of the entry `key` of `store` (`entry`, the whole entry), its bytes put back from `blobs`,
   * each made base64 once in `reads` and, with `check`, checked against its SHA-256 (`blobData`); undefined when it
   * cannot be read or a blob it names is missing or holds other bytes. An entry stored in the old form is written back
   * from `documents`; `latestAutosave` writes back its own.
   */
  async #readDocument(
    store: 'documents' | 'autosaves',
    key: IDBValidKey,
    value: unknown,
    entry: unknown,
    blobs: ReadonlyMap<string, Blob>,
    reads: BlobReads,
    check = true,
  ) {
    const codec = this.documents;
    if (!codec) return undefined;
    const data = new Map<string, string>();
    const checked = new Set<string>();
    try {
      for (const sha256 of this.#detached(value)) {
        const blob = blobs.get(sha256);
        if (!blob) return undefined;
        let pending = reads.get(sha256);
        if (!pending) reads.set(sha256, (pending = blobData(sha256, blob, check)));
        const bytes = await pending;
        if (!bytes) return undefined;
        data.set(sha256, bytes.dataBase64);
        if (bytes.checked) checked.add(sha256);
      }
    } catch {
      return undefined;
    }
    let read: (CarriedDocument & { upgraded?: unknown }) | undefined;
    try {
      read = codec.decode(codec.attach(value, data));
    } catch {
      return undefined;
    }
    // The bytes the store gave back, checked as they were read, need no check before they are stored again.
    for (const resource of read.document.resources)
      if (checked.has(resource.sha256) && data.get(resource.sha256) === resource.dataBase64) markStorable(resource);
    if (read.upgraded !== undefined && store === 'documents') this.#writeBack(store, key, entry, read.upgraded);
    return read;
  }
  /**
   * Stores `next` under `key` where an entry in the old form was read, unless a write since has replaced that entry:
   * the read and the write are one transaction, so a newer save or autosave is never overwritten. A write that fails
   * leaves the old entry, which the next read converts again. An entry in the old form holds its own bytes, and so does
   * the value it is written back as: its bytes go to the blob store when the document is next saved.
   */
  #writeBack(store: StoreName, key: IDBValidKey, read: unknown, next: unknown) {
    const unchanged = (value: unknown) => JSON.stringify(value) === JSON.stringify(read);
    void this.open()
      .then((db) => {
        const transaction = db.transaction(store, 'readwrite');
        const done = transactionComplete(transaction);
        const objectStore = transaction.objectStore(store);
        const current = objectStore.get(key);
        current.onsuccess = () => {
          if (unchanged(current.result)) objectStore.put(next, key);
        };
        return done;
      })
      .catch(() => {});
  }
  saveTemplate(id: string, template: TemplateData) {
    return this.put('templates', id, template);
  }
  /** Keeps a resource, or a font file with its face, under its hash, in the form `readStoredAsset` reads. */
  saveAsset(asset: Resource | FontFile) {
    return this.put('assets', asset.sha256, portableResource(asset));
  }
  saveJob(job: PersistedJob) {
    return this.put('jobs', job.id, job);
  }
  saveRecent(item: RecentItem) {
    return this.put('recent', `${item.kind}:${item.id}`, item);
  }
  async listRecent(limit = 20) {
    return (await this.entries<RecentItem>('recent'))
      .map((entry) => entry.value)
      .sort((a, b) => b.openedAt.localeCompare(a.openedAt))
      .slice(0, limit);
  }
  /** The editor's preferences, stored as one value under the `editor` key. */
  savePreferences(preferences: Preferences): Promise<void> {
    return this.put('preferences', 'editor', preferences);
  }
  getPreferences(): Promise<Preferences | undefined> {
    return this.get<Preferences>('preferences', 'editor');
  }
}
/**
 * A resource the `assets` store holds under its hash (story E3-13), as the model holds a resource, with the face of a
 * font file; `upgraded` when the entry was stored before E3-13, with an id, `mimeType` and `data`, and is read in the
 * new form, which the caller may store in its place. Undefined for any other entry, such as a private catalogue asset.
 */
export function readStoredAsset(value: unknown): { asset: Resource | FontFile; upgraded: boolean } | undefined {
  if (!value || typeof value !== 'object' || 'visibility' in value) return undefined;
  const item = value as Record<string, unknown>;
  const upgraded = typeof item.mimeType === 'string' && typeof item.data === 'string';
  const mediaType = upgraded ? item.mimeType : item.mediaType;
  const dataBase64 = upgraded ? item.data : item.dataBase64;
  if (typeof item.sha256 !== 'string' || typeof mediaType !== 'string' || typeof dataBase64 !== 'string')
    return undefined;
  const origin = resourceOrigin(item.origin);
  const resource: Resource = {
    sha256: item.sha256,
    name: typeof item.name === 'string' ? item.name : item.sha256,
    mediaType,
    byteLength: Number.isSafeInteger(item.byteLength) ? Number(item.byteLength) : base64ByteLength(dataBase64),
    ...(origin ? { origin } : {}),
    dataBase64,
  };
  const face =
    typeof item.family === 'string'
      ? {
          family: item.family,
          weight: Number.isFinite(item.weight) ? Number(item.weight) : 400,
          style: item.style === 'italic' ? ('italic' as const) : ('normal' as const),
        }
      : undefined;
  return { asset: face ? { ...resource, ...face } : resource, upgraded };
}
const requestResult = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
const transactionComplete = (transaction: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB transaction aborted'));
    transaction.onerror = () => {
      /* onabort carries the final transaction error */
    };
  });

export interface Autosaver {
  /** Saves a draft of `document`, written with the carry kept beside it (story E3-07). */
  (document: LabelDocument, carry: V5Carry): void;
  flush(): Promise<void>;
  dispose(): Promise<void>;
}
/**
 * Debounces autosaves by `intervalMs`, but never waits longer than `maxWaitMs`
 * after the first unsaved change, so continuous editing still lands on disk.
 * Documents are treated as immutable; `put()` clones what it stores.
 */
export function createAutosaver(
  database: Pick<EditorDatabase, 'autosave'>,
  intervalMs = 1500,
  onError: (error: unknown) => void = () => {},
  maxWaitMs = 5000,
  onSaved: (document: LabelDocument) => void = () => {},
) {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let pending: { document: LabelDocument; carry: V5Carry } | undefined;
  let firstPendingAt: number | undefined;
  let inFlight = Promise.resolve();
  let disposed = false;
  const queue = () => {
    const draft = pending;
    pending = undefined;
    firstPendingAt = undefined;
    if (!draft) return inFlight;
    inFlight = inFlight
      .catch(() => {})
      .then(() => database.autosave(draft.document, draft.carry))
      .then(() => onSaved(draft.document));
    return inFlight;
  };
  const autosaver = ((document: LabelDocument, carry: V5Carry) => {
    if (disposed) return;
    // A quick switch to a new document must not discard the previous draft.
    if (pending && pending.document.id !== document.id) void queue().catch(onError);
    pending = { document, carry };
    const now = Date.now();
    firstPendingAt ??= now;
    if (timeout) clearTimeout(timeout);
    const delay = Math.max(0, Math.min(intervalMs, firstPendingAt + maxWaitMs - now));
    timeout = setTimeout(() => {
      timeout = undefined;
      void queue().catch(onError);
    }, delay);
  }) as Autosaver;
  autosaver.flush = async () => {
    if (timeout) {
      clearTimeout(timeout);
      timeout = undefined;
    }
    await queue();
  };
  autosaver.dispose = async () => {
    disposed = true;
    try {
      await autosaver.flush();
    } catch (error) {
      onError(error);
    }
  };
  return autosaver;
}
