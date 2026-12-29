// SPDX-License-Identifier: AGPL-3.0-or-later
import type { FontFile, LabelData, LabelDocument, ResourceFile } from '../model/model.js';
import { storedData } from '../core/v5-data.js';
import { base64ByteLength, modelOrigin, portableOrigins, portableResource } from '../core/resources.js';
import type { CarriedDocument, V5Carry } from '../core/v5-carry.js';
import type { ResourceTexts } from '../core/v5-resources.js';
import { adoptDocument, resourceData, sha256Hex, type ResourceData } from '../core/resource-data.js';
import { usedFaces } from '../core/template/layout.js';
import { blobChecked, markChecked, wasChecked } from './blob-store.js';
import { COLLECT_LOCK, leasedHashes, leasesOf, pageLocks, withLock, type BlobLocks } from './blob-leases.js';

const DB_NAME = 'makersbrain-studio';
/**
 * Version 1, which every build before story E3-19 wrote, has the seven stores below other than `blobs`; version 2 adds
 * `blobs`. An upgrade adds the stores a database lacks. Version 3 is the first build of the v6 editor (stories E3-23
 * and E3-24): its upgrade of an older database clears what holds v5 designs or points at them (`V5_CONTENT`), and
 * keeps every other store and entry.
 */
const DB_VERSION = 3;
/**
 * The stores the upgrade to version 3 clears (story E3-24): the designs a v5 build kept, their autosaves, their data
 * rows, the recent list that names them, and the blobs of their resources. `assets`, `preferences` (with the asset
 * favourites and recents) and `jobs` (requests already sent) stay.
 */
const V5_CONTENT: StoreName[] = ['documents', 'autosaves', 'templates', 'recent', 'blobs'];
/** The key the Sheets dialog keeps the last library template under in localStorage, which names a cleared design. */
const SHEETS_LAYOUT_KEY = 'makersbrain.sheets.layout';
/**
 * The key in `preferences` of the record that the clear of story E3-24 ran in this browser profile, and whether its
 * notice has shown.
 */
export const FORMAT_SWITCH_KEY = 'format-switch';
/** The record under `FORMAT_SWITCH_KEY`. */
export interface FormatSwitchRecord {
  /** When the clear ran. */
  clearedAt: string;
  /** Whether the editor has shown its notice: it shows once. */
  noticeShown: boolean;
}
/**
 * The notice the editor shows once in Home after the clear (story E3-24, English copy), with "OK".
 */
export const formatSwitchNotice =
  'Studio now uses a new file format. Designs kept in this browser were removed, because they used the old format. ' +
  'Open your saved files to keep working. Your assets and settings are still here.';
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
 * How `documents` and `autosaves` hold a document (story E3-07): a file's JSON value, which the editor's changes to its
 * in-memory model never break; the v5 file's until story E3-23, the v6 document since. `formats/files.ts` gives the
 * editor's (`storedDocuments`): this layer cannot import the formats layer.
 *
 * Since story E3-19 the bytes of the document's resources are kept once, by SHA-256, in the store `blobs`, and the
 * stored value holds the rest of the file, without the bytes the store keeps (`detached` names them).
 * Since story E3-20 the document holds no bytes: the database gives the writer each resource's bytes, `null` where the
 * store keeps them, and the reader gives back the bytes a stored value holds itself, which the database keeps in the
 * page's index (`core/resource-data.ts`) with the store's blobs.
 */
export interface StoredDocumentCodec {
  /**
   * The value to store for `document`, written with `carry`, each resource with the base64 `data` gives it, `null`
   * where the blob store keeps its bytes.
   */
  encode(document: LabelDocument, carry: V5Carry, data: ResourceTexts): unknown;
  /**
   * The document a stored value holds, with its carry. A value in the old form, the in-memory model, is converted,
   * and `upgraded` is the value to store in its place. `data`, when given, receives the base64 the value holds itself
   * for each SHA-256; a resource whose bytes the blob store keeps has the byte length 0, which the database gives.
   */
  decode(value: unknown, data?: Map<string, string>): CarriedDocument & { upgraded?: unknown };
  /** The SHA-256 of each resource whose bytes a stored value leaves to the blob store. Never throws. */
  detached(value: unknown): string[];
}
/** What `EditorDatabase` takes beside its codec; the page's own by default, which a test replaces. */
export interface EditorDatabaseOptions {
  /** The index of resource bytes the database reads documents into and writes them from. */
  resources?: ResourceData;
  /** The Web Locks the blob store's clean-up keeps other tabs' blobs by (`blob-leases.ts`); `null` for none. */
  locks?: BlobLocks | null;
  /**
   * How long, in milliseconds, a transaction may run before the page says that the browser's storage stopped
   * responding (`EditorDatabase.onStalled`): 15 seconds by default. A value that is not a number from 0 to
   * 2,147,483,647 (2³¹ - 1, about 24.8 days), such as `Infinity`, sets no limit: a browser's timer would wait 0
   * milliseconds instead of it.
   */
  stallMs?: number;
}
/** The opens of the database that another tab's connection holds up, and who is told when that changes. */
let blockedOpens = 0;
const blockedListeners = new Set<(blocked: boolean) => void>();
function changeBlocked(change: 1 | -1) {
  const was = blockedOpens > 0;
  blockedOpens += change;
  if (blockedOpens > 0 !== was) for (const listener of blockedListeners) listener(blockedOpens > 0);
}
/** The transactions of this page that have run longer than their time limit and not ended, and who is told. */
let stalledTransactions = 0;
const stalledListeners = new Set<(stalled: boolean) => void>();
function changeStalled(change: 1 | -1) {
  const was = stalledTransactions > 0;
  stalledTransactions += change;
  if (stalledTransactions > 0 !== was) for (const listener of stalledListeners) listener(stalledTransactions > 0);
}
/**
 * What the editor says while a transaction of the browser's database has run far longer than it should and not ended
 * (`EditorDatabase.onStalled`): the latest changes may not be stored until the page is reloaded, which loses what is
 * not stored, so the design is exported first.
 */
export const storageStalledNotice =
  "This browser's storage stopped responding. Export the design to keep your latest changes, then reload the page.";
/**
 * The indexes of resource bytes, one per page, whose browser refused to store a `Blob` in the blob store, as some
 * private windows do: every database of that page then stores documents with their bytes, as before story E3-19. Not
 * each database for itself, nor two at once (`tryBlobsAlone`): WebKit at times never ends a write that tries a Blob
 * again after refusing one, which then holds up every later read and write of its stores, the library's list and saves
 * too.
 */
const blobsRefused = new WeakSet<ResourceData>();
/** The indexes, one per page, whose browser stored a `Blob` in the blob store: their writes no longer take turns. */
const blobsStored = new WeakSet<ResourceData>();
/**
 * The write of each page that may try a `Blob` first, while it runs (`tryBlobsAlone`). Two databases of a page
 * writing at the same moment, as an autosave and a Library save, would otherwise both try a Blob before either learnt
 * that the browser refuses them.
 */
const blobTrials = new WeakMap<ResourceData, Promise<void>>();
/**
 * Until the browser of `data`'s page has stored or refused a `Blob`, the writes of its databases that may try one take
 * turns: this waits for the one running, then makes the caller's write the one running, unless the browser's answer is
 * known by then. Returns the function that ends the caller's turn, to call however its write ends, or undefined when
 * it takes none.
 */
/**
 * The error a failed read of a Blob's bytes gives the caller: the file changed on disk or went away (story E3-23).
 * Chromium says `NotReadableError` or `NotFoundError`, which the file paths report as `file.changed`; Firefox rejects
 * every failed read of a Blob with `AbortError`, which is made a `NotReadableError` here, since a Blob the database
 * reads holds bytes or a slice of a file, and nothing else fails its read.
 */
function readError(error: DOMException): DOMException {
  return error.name === 'NotReadableError' || error.name === 'NotFoundError'
    ? error
    : new DOMException(`The bytes no longer read: ${error.message}`, 'NotReadableError');
}
/**
 * Rejects with the read error of the first of `blobs` it no longer reads (`readError`): a slice of a file that changed
 * on disk since it was opened (story E3-23). Chromium stores such a Blob without an error, and the stored copy does
 * not read either, so a write checks its blobs first, and the copies it reads back. That is no refusal of Blobs: the
 * page keeps storing them, and the caller gets a `NotReadableError` or `NotFoundError`, which the file paths report as
 * `file.changed`. Resolves where every blob reads.
 */
async function throwIfUnreadable(blobs: Iterable<Blob>): Promise<void> {
  for (const blob of blobs) {
    const failure = await blob
      .slice(0, 1)
      .arrayBuffer()
      .then(
        () => undefined,
        (error: unknown) => error,
      );
    if (failure instanceof DOMException) throw readError(failure);
  }
}
/**
 * Whether a write whose commit failed reads the blobs it tried in full, and writes once more where the browser refused
 * none (`readInFull`, story E3-23): not one that tried no blob, nor one the browser refused for its quota, which the
 * same bytes would meet again, after reading and copying every one of them at each autosave.
 */
const retryable = (attempt: { put: readonly unknown[]; error: unknown }): boolean =>
  attempt.put.length > 0 && !(attempt.error instanceof DOMException && attempt.error.name === 'QuotaExceededError');
/**
 * Reads each of `blobs`, by SHA-256, in full, after a write of them failed (story E3-23): a commit can fail on a slice
 * of a file that changed on disk past its first byte, which `throwIfUnreadable` passes. Rejects with the read error of
 * the first that no longer reads in full (`readError`), or with a `NotReadableError` for one whose bytes no longer
 * hash to it: the file changed, as `throwIfUnreadable` says, and no refusal of Blobs. Else gives, where `copy`,
 * a copy in memory of each, which the write tries once more: a copy holds bytes, never a reference to a file. Only a
 * write that failed reads its blobs so, those it tried alone, one at a time.
 */
async function readInFull(blobs: Iterable<[string, Blob]>, copy: boolean): Promise<Map<string, Blob>> {
  const copies = new Map<string, Blob>();
  for (const [sha256, blob] of blobs) {
    const bytes = await blob.arrayBuffer().then(
      (buffer) => new Uint8Array(buffer),
      (error: unknown) => {
        throw error instanceof DOMException ? readError(error) : error;
      },
    );
    if ((await sha256Hex(bytes)) !== sha256)
      throw new DOMException('The bytes changed since they were checked.', 'NotReadableError');
    if (copy) copies.set(sha256, new Blob([bytes], { type: blob.type }));
  }
  return copies;
}
async function tryBlobsAlone(data: ResourceData): Promise<(() => void) | undefined> {
  for (;;) {
    if (blobsRefused.has(data) || blobsStored.has(data)) return undefined;
    const running = blobTrials.get(data);
    if (!running) break;
    await running;
  }
  let end!: () => void;
  const trial = new Promise<void>((resolve) => (end = resolve));
  blobTrials.set(data, trial);
  return () => {
    if (blobTrials.get(data) === trial) blobTrials.delete(data);
    end();
  };
}
/** A document stored in the browser, as `listDocuments` reads it (story E3-07). */
export type StoredDocument = CarriedDocument;
/**
 * A stored document read to open it (`getDocument`), its bytes in the page's index (story E3-20). `missing` names each
 * resource whose bytes the blob store lacks or holds damaged, which the document keeps without bytes: the editor shows
 * it as a missing asset, and the app says so.
 */
export type OpenedDocument = CarriedDocument & { missing: string[] };
/**
 * What the editor says when it opens the design `title` with resources it could not read (`OpenedDocument.missing`,
 * story E3-20). A file, an export or a print of it is refused until they are replaced or deleted
 * (`ResourceDataMissingError`, engine/sdk-document.ts).
 */
export const missingBytesNotice = (title: string) =>
  `Some images or fonts of ${title} could not be read from this browser. Replace or delete them before printing or exporting.`;
/** The autosave `latestAutosave` reads, as `getDocument` reads a document, with the time it was saved. */
export type StoredAutosave = OpenedDocument & { savedAt: string };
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
   * `documents` reads and writes the stores `documents` and `autosaves`; a database for assets, preferences, records
   * or jobs alone needs none.
   */
  readonly #data: ResourceData;
  readonly #locks: BlobLocks | undefined;
  readonly #stallMs: number;
  constructor(
    readonly documents?: StoredDocumentCodec,
    options: EditorDatabaseOptions = {},
  ) {
    this.#data = options.resources ?? resourceData;
    this.#locks = options.locks === null ? undefined : (options.locks ?? pageLocks());
    this.#stallMs = options.stallMs ?? 15_000;
    this.#leases();
  }
  /** This page's leases of the blobs its index holds, started once per index, by the first database made with it. */
  #leases() {
    return leasesOf(this.#data, this.#locks);
  }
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
  /**
   * Calls `listener` with true while a transaction of any `EditorDatabase` of this page has run longer than its time
   * limit (`EditorDatabaseOptions.stallMs`) without ending, and with false once every such one has ended; at once with
   * true if one has not now. WebKit at times never ends a transaction that tries a Blob it refuses, most often a try
   * after a refusal (see `blobsRefused`) but at times a page's first: every later transaction over its stores then
   * waits behind it, from any connection, a new one too, until the page is reloaded, and neither `abort()` nor closing
   * the connection ends it, nor one waiting behind it.
   * Nothing is retried, which could not land and would pile up writes behind it: the write waits, in its order, and the
   * user is told, to keep the design in a file before reloading the page (`storageStalledNotice`). Returns the
   * function that stops the calls.
   */
  static onStalled(listener: (stalled: boolean) => void): () => void {
    stalledListeners.add(listener);
    if (stalledTransactions > 0) listener(true);
    return () => stalledListeners.delete(listener);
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
      request.onupgradeneeded = (event) => {
        unblock();
        for (const name of stores)
          if (!request.result.objectStoreNames.contains(name)) request.result.createObjectStore(name);
        // The first start of the v6 build, here or in a Sheets dialog, in a profile an older build used (story E3-24).
        // The upgrade's transaction clears and records in one step, and a tab of the older build, whose connection
        // closes for the upgrade, cannot open version 2 again to store v5 designs afterwards.
        if (event.oldVersion >= 1 && event.oldVersion < 3) {
          const transaction = request.transaction!;
          for (const name of V5_CONTENT) transaction.objectStore(name).clear();
          const record: FormatSwitchRecord = { clearedAt: new Date().toISOString(), noticeShown: false };
          transaction.objectStore('preferences').put(record, FORMAT_SWITCH_KEY);
          try {
            globalThis.localStorage?.removeItem(SHEETS_LAYOUT_KEY);
          } catch {
            // A page without localStorage keeps no such key.
          }
        }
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
    const done = transactionComplete(transaction, this.#stallMs);
    const request = requestResult(transaction.objectStore(store).put(structuredClone(value), key));
    await Promise.all([request, done]);
  }
  async get<T>(store: StoreName, key: IDBValidKey): Promise<T | undefined> {
    const db = await this.open();
    const transaction = db.transaction(store);
    const done = transactionComplete(transaction, this.#stallMs);
    const request = requestResult(transaction.objectStore(store).get(key));
    const [value] = await Promise.all([request, done]);
    return value as T | undefined;
  }
  async delete(store: StoreName, key: IDBValidKey) {
    const db = await this.open();
    const transaction = db.transaction(store, 'readwrite');
    const done = transactionComplete(transaction, this.#stallMs);
    const request = requestResult(transaction.objectStore(store).delete(key));
    await Promise.all([request, done]);
  }
  async entries<T>(store: StoreName): Promise<{ key: IDBValidKey; value: T }[]> {
    const db = await this.open();
    const transaction = db.transaction(store);
    const done = transactionComplete(transaction, this.#stallMs);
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
   * The stored documents, newest first, each read with its carry, to list them. One that cannot be read is left out;
   * one stored in the old form is converted and written back. A list reads no bytes (story E3-20): its documents'
   * resources are named, with the byte length of the blob the store keeps, and their bytes stay out of the page's
   * index. Open a design with `getDocument`, which reads them.
   */
  async listDocuments(): Promise<StoredDocument[]> {
    const { entries, blobs } = await this.#readEntries('documents', undefined, (value) => this.#detached(value));
    return entries
      .flatMap(({ key, value }) => {
        const read = this.#decode('documents', key, value, value, blobs);
        return read ? [{ document: read.document, carry: read.carry }] : [];
      })
      .sort((a, b) => b.document.modifiedAt.localeCompare(a.document.modifiedAt));
  }
  /**
   * The stored document `id`, read as `listDocuments` reads it, or undefined, with its bytes in the page's index: the
   * read that opens a design (story E3-20). The blob store's bytes are checked against their SHA-256, each blob once
   * per page load (`blobChecked`); a resource whose blob is missing or holds other bytes is left without bytes and
   * named in `missing`.
   */
  async getDocument(id: string): Promise<OpenedDocument | undefined> {
    return this.#open(async () => {
      const { entries, blobs } = await this.#readEntries('documents', id, (value) => this.#detached(value));
      if (!entries.length) return undefined;
      const texts = new Map<string, string>();
      const read = this.#decode('documents', id, entries[0].value, entries[0].value, blobs, texts);
      return read && { document: read.document, carry: read.carry, ...(await this.#adopt(read, blobs, texts)) };
    });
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
    return this.#open(async () => {
      const { entries, blobs } = await this.#readEntries<{ document: unknown; savedAt: string }>(
        'autosaves',
        undefined,
        (value) => this.#detached(value?.document),
      );
      entries.sort((a, b) => b.value.savedAt.localeCompare(a.value.savedAt));
      for (const { key, value } of entries) {
        const texts = new Map<string, string>();
        const read = this.#decode('autosaves', key, value.document, value, blobs, texts);
        if (!read) continue;
        if (read.upgraded !== undefined)
          this.#writeBack('autosaves', key, value, { document: read.upgraded, savedAt: value.savedAt });
        const { missing } = await this.#adopt(read, blobs, texts);
        return { document: read.document, carry: read.carry, missing, savedAt: value.savedAt };
      }
      return undefined;
    });
  }
  /**
   * Runs a read that opens a design holding the clean-up's lock shared, until this tab holds every hash it put into
   * the index (`blob-leases.ts`): no clean-up of another tab deletes a blob between the read and the lease.
   */
  #open<T>(read: () => Promise<T>): Promise<T> {
    const leases = this.#leases();
    return withLock(this.#locks, COLLECT_LOCK, 'shared', async () => {
      const result = await read();
      await leases?.granted();
      return result;
    });
  }
  /**
   * Puts the bytes of the document `read` into the page's index: each blob of `blobs` it names, checked against its
   * SHA-256 (`blobChecked`), and the base64 the stored value held itself (`texts`). Returns the hashes left without
   * bytes, which the index lacks and the store lacks or holds damaged. Where the page cannot check, the blob is taken
   * unchecked, and goes back to the store only once the index checks it.
   */
  async #adopt(
    read: CarriedDocument,
    blobs: ReadonlyMap<string, Blob>,
    texts: ReadonlyMap<string, string>,
  ): Promise<{ missing: string[] }> {
    const missing: string[] = [];
    const types = new Map(read.document.resources.map((resource) => [resource.sha256, resource.mediaType]));
    for (const [sha256, text] of texts) this.#data.putText(sha256, text, types.get(sha256) ?? '');
    for (const sha256 of new Set(read.document.resources.map((resource) => resource.sha256))) {
      if (texts.has(sha256)) continue;
      const blob = blobs.get(sha256);
      const checked = blob ? await blobChecked(sha256, blob) : false;
      if (blob && checked !== false) this.#data.put(sha256, blob, checked === true);
      else if (!this.#data.has(sha256)) missing.push(sha256);
    }
    return { missing };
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
   * Copies the bytes the page's index holds checked for each of `hashes` into the blob store, as `#storeDocument`
   * stores a document's, and gives back the store's `Blob` of each hash it holds then (story E3-23): the resources of a
   * package the editor opened, which the index holds as slices of the opened file until they are copied (S7,
   * "Consequences for the plan"), so that the design no longer needs the file, which a save to its handle makes
   * unreadable. No entry names them yet: the clean-up keeps them while the index holds them (`collectBlobs`), and the
   * next stored document that names them keeps them after. A hash the index holds unchecked, or as text, is left out;
   * so is every hash where the browser refuses Blobs (`blobsRefused`). Runs in this instance's order of writes.
   */
  storeBlobs(hashes: Iterable<string>): Promise<Map<string, Blob>> {
    const asked = [...new Set(hashes)];
    const release = this.#data.pin(asked);
    let turn: (() => void) | undefined;
    const written = this.#writes
      .catch(() => {})
      .then(async () => {
        const stored = new Map<string, Blob>();
        if (blobsRefused.has(this.#data)) return stored;
        const checked = new Map<string, Blob>();
        for (const sha256 of asked) {
          const blob = this.#data.checked(sha256) ? this.#data.blob(sha256) : undefined;
          if (blob) checked.set(sha256, blob);
        }
        if (!checked.size) return stored;
        await throwIfUnreadable(checked.values());
        turn = await tryBlobsAlone(this.#data);
        if (blobsRefused.has(this.#data)) return stored;
        const db = await this.open();
        const write = async (candidates: ReadonlyMap<string, Blob>) => {
          const transaction = db.transaction('blobs', 'readwrite');
          const done = transactionComplete(transaction, this.#stallMs);
          const blobs = transaction.objectStore('blobs');
          const put: [string, Blob][] = [];
          let refused = false;
          for (const [sha256, blob] of candidates) {
            const present = blobs.get(sha256);
            present.onsuccess = () => {
              const value = present.result as unknown;
              if (value instanceof Blob && wasChecked(sha256, value.size)) return;
              put.push([sha256, blob]);
              try {
                blobs.put(blob, sha256).onerror = () => (refused = true);
              } catch {
                refused = true;
                transaction.abort();
              }
            };
          }
          return done.then(
            () => ({ put, failed: false as const }),
            (error: unknown) => ({ put, failed: true as const, refused, error }),
          );
        };
        let attempt = await write(checked);
        if (attempt.failed && retryable(attempt)) {
          // The blobs it tried, read in full: one that does not read is the file changed, whatever the browser said.
          const copies = await readInFull(attempt.put, !attempt.refused);
          if (!attempt.refused) attempt = await write(new Map([...checked, ...copies]));
        }
        if (attempt.failed) {
          if (!attempt.refused) throw attempt.error;
          if (!blobsRefused.has(this.#data))
            console.warn('This browser refused to store resource bytes as blobs; storing them in each entry.');
          blobsRefused.add(this.#data);
          return stored;
        }
        const { put } = attempt;
        for (const [sha256, blob] of put) markChecked(sha256, blob.size);
        if (put.length) blobsStored.add(this.#data);
        // Read back in a transaction of its own: the store's `Blob`s, which the browser keeps on disk.
        const reading = db.transaction('blobs');
        const read = transactionComplete(reading, this.#stallMs);
        const store = reading.objectStore('blobs');
        for (const sha256 of checked.keys()) {
          const request = store.get(sha256);
          request.onsuccess = () => {
            const value = request.result as unknown;
            if (value instanceof Blob && wasChecked(sha256, value.size)) stored.set(sha256, value);
          };
        }
        await read;
        // A file that changed while the write ran: the copies of its slices do not read, and go.
        const unreadable: string[] = [];
        let failure: unknown;
        for (const [sha256, blob] of stored)
          await throwIfUnreadable([blob]).catch((error: unknown) => {
            unreadable.push(sha256);
            failure ??= error;
          });
        if (unreadable.length) {
          const removing = db.transaction('blobs', 'readwrite');
          const removed = transactionComplete(removing, this.#stallMs);
          for (const sha256 of unreadable) removing.objectStore('blobs').delete(sha256);
          await removed;
          throw failure;
        }
        return stored;
      })
      .finally(() => {
        turn?.();
        release();
      });
    this.#writes = written;
    return written;
  }
  /**
   * Deletes the blobs that no stored document or autosave names and no tab holds (stories E3-19 and E3-20). It runs
   * after every change to the library (`saveDocument`, `removeDocument`), in the background, and one call at a time: a
   * call made while one runs runs once more after it, and calls made meanwhile share that run.
   *
   * It reads what every entry names and deletes in one transaction over `documents`, `autosaves` and `blobs`, and every
   * write of a document stores its entry and the blobs it names in one transaction over its store and `blobs`, so
   * IndexedDB runs one entirely before the other: a write in flight either has stored its entry, which keeps its
   * blobs, or writes after the clean-up the blobs the store no longer has. The other stores name no blob: `templates`
   * holds data rows, `jobs` keeps each print request whole, bytes included (the exact submission the agent and the
   * cloud accept until C2), and `assets` keeps its own entries with their bytes. A store whose entries come to name
   * blobs joins this transaction. Without a document codec it deletes nothing, since it cannot tell what a document
   * names.
   *
   * What the tabs hold that no entry names, as the bytes of an image that undo brings back, is kept too (story E3-20):
   * the clean-up runs under the exclusive lock of `blob-leases.ts` and keeps every hash a tab's shared lock holds or
   * asks for, and every hash this page's index holds. A later story that writes blobs before a document names them
   * holds their hashes first.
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
    this.#leases();
    await withLock(this.#locks, COLLECT_LOCK, 'exclusive', async () => {
      const held = new Set(this.#data.hashes());
      if (this.#locks) for (const sha256 of await leasedHashes(this.#locks)) held.add(sha256);
      const db = await this.open();
      const transaction = db.transaction(['documents', 'autosaves', 'blobs'], 'readwrite');
      const done = transactionComplete(transaction, this.#stallMs);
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
        for (const key of keys.result)
          if (typeof key !== 'string' || (!named.has(key) && !held.has(key))) blobs.delete(key);
      };
      await done;
    });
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
   * resource whose bytes the page's index holds checked against its SHA-256 (`ResourceData.check`, story E3-20), and,
   * in the same transaction, each of those blobs that the store does not hold yet, or holds without this page having
   * checked it, as a damaged blob the user replaced by inserting the image again. A stored entry therefore never names
   * a blob the store lacks (see `collectBlobs`), and an autosave after the first one writes only the blobs that are
   * new. Any other resource the index holds, as base64 a file held that is not canonical or bytes that fail their
   * check, keeps its base64 in the entry, as every resource did before E3-19; a resource the index holds no bytes of,
   * whose blob was missing when the design was opened, is stored naming the blob again while the document uses it, and
   * left out once it does not, as files leave it out (`documentTexts`, engine/sdk-document.ts). The index keeps the
   * document's bytes until the write ends (`pin`); bytes a resource of `document` carries itself, as from a caller
   * outside the editor, go into the index first (`adoptDocument`). Writes wait for the one before of this instance, so
   * that a write that checks a new resource's bytes never lands after a later one, and, until the page's browser has
   * stored or refused a Blob, for a write of another database of the page that may try one (`tryBlobsAlone`).
   */
  #storeDocument(
    codec: StoredDocumentCodec,
    store: 'documents' | 'autosaves',
    document: LabelDocument,
    carry: V5Carry,
    wrap: (value: unknown) => unknown,
  ): Promise<void> {
    document = adoptDocument(document, this.#data);
    const portable = portableOrigins(document);
    const release = this.#data.pin(document.resources.map((resource) => resource.sha256));
    let turn: (() => void) | undefined;
    const written = this.#writes
      .catch(() => {})
      .then(async () => {
        // A document without resources stores no blob, and takes no turn.
        if (document.resources.length) turn = await tryBlobsAlone(this.#data);
        const texts = new Map<string, string | null | undefined>();
        const stored = new Map<string, Blob>();
        const used = usedFaces(document).resources;
        for (const { sha256 } of document.resources) {
          if (texts.has(sha256)) continue;
          // Checked first: the index may settle on other bytes for the hash meanwhile (`ResourceData.putText`).
          const blob =
            !blobsRefused.has(this.#data) && (await this.#data.check(sha256)) ? this.#data.blob(sha256) : undefined;
          if (blob) {
            texts.set(sha256, null);
            stored.set(sha256, blob);
          } else texts.set(sha256, (await this.#data.text(sha256)) ?? (used.has(sha256) ? null : undefined));
        }
        await throwIfUnreadable(stored.values());
        const entry = structuredClone(wrap(codec.encode(portable, carry, (resource) => texts.get(resource.sha256)!)));
        const db = await this.open();
        const write = async (candidates: ReadonlyMap<string, Blob>) => {
          const transaction = db.transaction([store, 'blobs'], 'readwrite');
          const done = transactionComplete(transaction, this.#stallMs);
          const blobs = transaction.objectStore('blobs');
          let refused = false;
          const put: [string, Blob][] = [];
          for (const [sha256, blob] of candidates) {
            // A blob this page checked stays; one it did not, which may hold other bytes, as in a damaged profile,
            // gives way to the checked bytes. Reading a stored Blob reads none of its bytes.
            const present = blobs.get(sha256);
            present.onsuccess = () => {
              const value = present.result as unknown;
              if (value instanceof Blob && wasChecked(sha256, value.size)) return;
              put.push([sha256, blob]);
              try {
                blobs.put(blob, sha256).onerror = () => (refused = true);
              } catch {
                refused = true;
                transaction.abort();
              }
            };
          }
          transaction.objectStore(store).put(entry, document.id);
          return done.then(
            () => ({ put, failed: false as const }),
            (error: unknown) => ({ put, failed: true as const, refused, error }),
          );
        };
        let attempt = await write(stored);
        if (attempt.failed && retryable(attempt)) {
          // The blobs it tried, read in full, as `storeBlobs` does.
          const copies = await readInFull(attempt.put, !attempt.refused);
          if (!attempt.refused) attempt = await write(new Map([...stored, ...copies]));
        }
        if (!attempt.failed) {
          // Only bytes the store now holds count as checked there.
          for (const [sha256, blob] of attempt.put) markChecked(sha256, blob.size);
          if (attempt.put.length) blobsStored.add(this.#data);
        } else {
          if (!attempt.refused) throw attempt.error;
          // The browser does not store Blobs here, as some private windows refuse them: store this entry and every
          // later one of the page with its bytes, as before E3-19. The index's blobs, in memory, are then the open document's
          // only copy of its bytes.
          if (!blobsRefused.has(this.#data))
            console.warn('This browser refused to store resource bytes as blobs; storing them in each entry.');
          blobsRefused.add(this.#data);
          for (const sha256 of stored.keys()) texts.set(sha256, (await this.#data.text(sha256)) ?? null);
          await this.put(
            store,
            document.id,
            wrap(codec.encode(portable, carry, (resource) => texts.get(resource.sha256)!)),
          );
        }
      })
      .finally(() => {
        turn?.();
        release();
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
    const done = transactionComplete(transaction, this.#stallMs);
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
   * Reads the stored `value` of the entry `key` of `store` (`entry`, the whole entry), giving each resource whose
   * bytes the blob store keeps the size of its blob in `blobs`, and `texts` the base64 the value holds itself;
   * undefined when it cannot be read. An entry stored in the old form is written back from `documents`;
   * `latestAutosave` writes back its own.
   */
  #decode(
    store: 'documents' | 'autosaves',
    key: IDBValidKey,
    value: unknown,
    entry: unknown,
    blobs: ReadonlyMap<string, Blob>,
    texts?: Map<string, string>,
  ) {
    const codec = this.documents;
    if (!codec) return undefined;
    let read: (CarriedDocument & { upgraded?: unknown }) | undefined;
    try {
      read = codec.decode(value, texts);
    } catch {
      return undefined;
    }
    const detached = new Set(this.#detached(value));
    for (const resource of read.document.resources) {
      const blob = detached.has(resource.sha256) ? blobs.get(resource.sha256) : undefined;
      if (blob) resource.byteLength = blob.size;
    }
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
        const done = transactionComplete(transaction, this.#stallMs);
        const objectStore = transaction.objectStore(store);
        const current = objectStore.get(key);
        current.onsuccess = () => {
          if (unchanged(current.result)) objectStore.put(next, key);
        };
        return done;
      })
      .catch(() => {});
  }
  /**
   * Keeps a design's data rows under its id in the `templates` store, as v6's `data` (story E3-15): the store held the
   * v4 template before, which `templates` still reads.
   */
  saveTemplate(id: string, data: LabelData) {
    return this.put('templates', id, data);
  }
  /**
   * The data the `templates` store keeps, by design id, read from either form (story E3-15): v6's `data`, as
   * `saveTemplate` writes it, or the v4 template the store held before. An entry in neither form is left out.
   */
  async templates(): Promise<{ key: IDBValidKey; value: LabelData }[]> {
    return (await this.entries<unknown>('templates')).flatMap(({ key, value }) => {
      const data = storedData(value);
      return data ? [{ key, value: data }] : [];
    });
  }
  /**
   * Keeps a resource, or a font file with its face, with its bytes, under its hash, in the form `readStoredAsset`
   * reads. The `assets` store keeps each asset's bytes in its entry.
   */
  saveAsset(asset: ResourceFile | FontFile) {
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
  /** Whether the notice of story E3-24 is still to show: the clear ran in this profile, and it has not shown. */
  async formatSwitchNoticePending(): Promise<boolean> {
    const record = await this.get<FormatSwitchRecord>('preferences', FORMAT_SWITCH_KEY);
    return !!record && record.noticeShown === false;
  }
  /** Records that the notice of story E3-24 has shown, so that it never shows again in this profile. */
  async formatSwitchNoticeShown(): Promise<void> {
    const record = await this.get<FormatSwitchRecord>('preferences', FORMAT_SWITCH_KEY);
    if (record && !record.noticeShown)
      await this.put('preferences', FORMAT_SWITCH_KEY, { ...record, noticeShown: true });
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
export function readStoredAsset(value: unknown): { asset: ResourceFile | FontFile; upgraded: boolean } | undefined {
  if (!value || typeof value !== 'object' || 'visibility' in value) return undefined;
  const item = value as Record<string, unknown>;
  const upgraded = typeof item.mimeType === 'string' && typeof item.data === 'string';
  const mediaType = upgraded ? item.mimeType : item.mediaType;
  const dataBase64 = upgraded ? item.data : item.dataBase64;
  if (typeof item.sha256 !== 'string' || typeof mediaType !== 'string' || typeof dataBase64 !== 'string')
    return undefined;
  const origin = modelOrigin(item.origin);
  const resource: ResourceFile = {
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
/** The longest wait a browser's timer keeps, in milliseconds: it waits 0 instead of a longer one. */
const longestTimer = 2 ** 31 - 1;
/**
 * Settles when `transaction` ends; while it runs past `stallMs`, the page counts it as stalled (`onStalled`), unless
 * `stallMs` is a wait no timer keeps (`EditorDatabaseOptions.stallMs`).
 */
function transactionComplete(transaction: IDBTransaction, stallMs: number) {
  const done = new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB transaction aborted'));
    transaction.onerror = () => {
      /* onabort carries the final transaction error */
    };
  });
  let stalled = false;
  const timer =
    stallMs >= 0 && stallMs <= longestTimer
      ? setTimeout(() => {
          stalled = true;
          changeStalled(1);
        }, stallMs)
      : undefined;
  const end = () => {
    clearTimeout(timer);
    if (stalled) changeStalled(-1);
  };
  done.then(end, end);
  return done;
}

export interface Autosaver {
  /** Saves a draft of `document`, written with the carry kept beside it (story E3-07). */
  (document: LabelDocument, carry: V5Carry): void;
  flush(): Promise<void>;
  dispose(): Promise<void>;
}
/**
 * Debounces autosaves by `intervalMs`, but never waits longer than `maxWaitMs`
 * after the first unsaved change, so continuous editing still lands on disk. `onSaved` gets the draft stored, with the
 * carry it was written with.
 * Documents are treated as immutable; `put()` clones what it stores. The page's index keeps the bytes of a draft
 * until it is stored (`ResourceData.pin`, story E3-20), even when another design replaces it meanwhile.
 */
export function createAutosaver(
  database: Pick<EditorDatabase, 'autosave'>,
  intervalMs = 1500,
  onError: (error: unknown) => void = () => {},
  maxWaitMs = 5000,
  onSaved: (document: LabelDocument, carry: V5Carry) => void = () => {},
  data: ResourceData = resourceData,
) {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let pending: { document: LabelDocument; carry: V5Carry; release: () => void } | undefined;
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
      .finally(draft.release)
      .then(() => onSaved(draft.document, draft.carry));
    return inFlight;
  };
  const autosaver = ((document: LabelDocument, carry: V5Carry) => {
    if (disposed) return;
    // A quick switch to a new document must not discard the previous draft.
    if (pending && pending.document.id !== document.id) void queue().catch(onError);
    const release = data.pin(document.resources.map((resource) => resource.sha256));
    pending?.release();
    pending = { document, carry, release };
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
