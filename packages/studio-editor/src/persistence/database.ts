// SPDX-License-Identifier: AGPL-3.0-or-later
import type { FontFile, LabelDocument, Resource, TemplateData } from '../model/model.js';
import { base64ByteLength, portableOrigins, portableResource, resourceOrigin } from '../core/resources.js';
import type { CarriedDocument, V5Carry } from '../core/v5-carry.js';

const DB_NAME = 'makersbrain-studio';
const DB_VERSION = 1;
export type StoreName = 'documents' | 'autosaves' | 'templates' | 'assets' | 'recent' | 'preferences' | 'jobs';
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
const stores: StoreName[] = ['documents', 'autosaves', 'templates', 'assets', 'recent', 'preferences', 'jobs'];
/**
 * How `documents` and `autosaves` hold a document (story E3-07): the v5 file's JSON value, which the editor's changes
 * to its in-memory model never break. `formats/files.ts` gives the editor's (`storedDocuments`): this layer cannot
 * import the engine, which writes v5.
 */
export interface StoredDocumentCodec {
  /** The value to store for `document`, written with `carry`. */
  encode(document: LabelDocument, carry: V5Carry): unknown;
  /**
   * The document a stored value holds, with its carry. A value in the old form, the in-memory model, is converted,
   * and `upgraded` is the value to store in its place.
   */
  decode(value: unknown): CarriedDocument & { upgraded?: unknown };
}
/** A document stored in the browser, as `listDocuments` and `getDocument` read it (story E3-07). */
export type StoredDocument = CarriedDocument;
/** The autosave `latestAutosave` reads, with the time it was saved. */
export type StoredAutosave = CarriedDocument & { savedAt: string };
export class EditorDatabase {
  #database?: Promise<IDBDatabase>;
  /**
   * `documents` reads and writes the stores `documents` and `autosaves`; a database for assets, preferences, records
   * or jobs alone needs none.
   */
  constructor(readonly documents?: StoredDocumentCodec) {}
  private open() {
    return (this.#database ??= new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        for (const name of stores)
          if (!request.result.objectStoreNames.contains(name)) request.result.createObjectStore(name);
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    }));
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
   * Stores `document` as its v5 file's value, written with `carry` (story E3-07). Resource origins are stored without
   * their account, as in files; the open document keeps full keys.
   */
  saveDocument(document: LabelDocument, carry: V5Carry) {
    return this.put('documents', document.id, this.#codec().encode(portableOrigins(document), carry));
  }
  /**
   * The stored documents, newest first, each read with its carry. One that cannot be read is left out; one stored in
   * the old form is converted and written back.
   */
  async listDocuments(): Promise<StoredDocument[]> {
    return (await this.entries<unknown>('documents'))
      .flatMap(({ key, value }) => {
        const read = this.#readDocument(key, value);
        return read ? [read] : [];
      })
      .sort((a, b) => b.document.modifiedAt.localeCompare(a.document.modifiedAt));
  }
  /** The stored document `id`, read as `listDocuments` reads it, or undefined. */
  async getDocument(id: string): Promise<StoredDocument | undefined> {
    const value = await this.get<unknown>('documents', id);
    return value === undefined ? undefined : this.#readDocument(id, value);
  }
  async removeDocument(id: string) {
    await this.delete('documents', id);
    await this.delete('autosaves', id);
  }
  /** Keeps a draft of `document`, stored as `saveDocument` stores it. */
  autosave(document: LabelDocument, carry: V5Carry) {
    return this.put('autosaves', document.id, {
      document: this.#codec().encode(portableOrigins(document), carry),
      savedAt: new Date().toISOString(),
    });
  }
  /** The newest draft that can be read, read as `listDocuments` reads a document. */
  async latestAutosave(): Promise<StoredAutosave | undefined> {
    const entries = (await this.entries<{ document: unknown; savedAt: string }>('autosaves')).sort((a, b) =>
      b.value.savedAt.localeCompare(a.value.savedAt),
    );
    for (const { key, value } of entries) {
      const read = this.#read(value.document);
      if (!read) continue;
      if (read.upgraded !== undefined)
        this.#writeBack('autosaves', key, value, { document: read.upgraded, savedAt: value.savedAt });
      return { document: read.document, carry: read.carry, savedAt: value.savedAt };
    }
    return undefined;
  }
  #read(value: unknown) {
    try {
      return this.#codec().decode(value);
    } catch {
      return undefined;
    }
  }
  #readDocument(key: IDBValidKey, value: unknown): StoredDocument | undefined {
    const read = this.#read(value);
    if (!read) return undefined;
    if (read.upgraded !== undefined) this.#writeBack('documents', key, value, read.upgraded);
    return { document: read.document, carry: read.carry };
  }
  /**
   * Stores `next` under `key` where an entry in the old form was read, unless a write since has replaced that entry:
   * the read and the write are one transaction, so a newer save or autosave is never overwritten. A write that fails
   * leaves the old entry, which the next read converts again.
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
