// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The bytes of the resources the editor has open (story E3-20). The document holds each resource as v6 metadata
 * (`Resource`: hash, name, media type, byte length and origin) and no bytes; this index keeps the bytes by SHA-256, and
 * every reader asks it: the canvas for an object URL, the engine worker for the `Blob` it puts into its store, the
 * writers of files, exports and print requests for base64, and the browser's database for the blobs it stores.
 *
 * What it keeps of a hash is one of:
 * - a `Blob` of the bytes, of the resource's media type. The browser's blob store gives one for a design it opens,
 *   backed by its database rather than by memory; the bytes a file, an import or an asset source hands over become
 *   one. Their base64 is their canonical base64 (padded, of the standard alphabet and nothing else), which is the text
 *   a file held, so a writer gives back the file's text;
 * - the base64 text a file held, as it was, where it is not the canonical base64 of any bytes (a `data:` prefix, line
 *   breaks, missing padding): a writer gives it back as it was, and it never goes to the blob store.
 *
 * Bytes are checked against their hash at most once (`check`), and only checked bytes go to the blob store. The first
 * bytes put under a hash are kept: a checked entry is never replaced, since bytes that hash to a SHA-256 are the only
 * bytes it can name, and an unchecked one only by checked bytes, or by any bytes once its own failed their check, which
 * only a damaged file's do; `rebase` only moves an entry to another blob of the same bytes, as a package's resource
 * moves from the opened file to the blob store (story E3-23). Other text for an unchecked hash, as a second file
 * holding it gives, has the first form checked: it stays if its bytes hash to the SHA-256, and the new text, if its
 * bytes do, replaces it otherwise, so a damaged file opened first does not damage a good one opened after it. `text`, `bytes` and `check` wait for that.
 * So one hash has one form in a page: a file that held the same bytes as other base64 text than the design opened
 * before it, which the Studio module reads alike, is written with the first one's text, as story E3-13 writes the
 * second of two such resources of one file.
 *
 * Where the browser refuses to store a `Blob` in its database (WebKit's ephemeral contexts, story E3-19), there is no
 * blob store to read a design back from: the blobs here, held in memory, are the open design's only copy of its bytes,
 * and the stored documents hold them as base64.
 *
 * The index keeps a hash while it is in use (`retain`): by an open document or its undo and redo history, a running
 * job, or a write in flight (`pin`). That list comes from the resource retainer (engine/resource-retainer.ts), which
 * sends the same list to the engine (E2-47), and the browser's database keeps every blob the index holds from its
 * clean-up (persistence/blob-leases.ts). A hash put since the last list survives that list once, so that bytes put for a
 * document that no list names yet, as a stamp being printed, are not dropped before it does. The object URL of a hash
 * is made when it is first asked for and revoked when the index lets the hash go or replaces its bytes.
 */
import type { Resource, ResourceFile } from '../model/model.js';

const SHA256 = /^[0-9a-f]{64}$/;
/** The bytes of `entry`'s blob: a slice of an opened file reads as `readFileBytes` says, Firefox's refusal included. */
const readOf = (entry: { blob?: Blob; file?: true }): Promise<ArrayBuffer> =>
  entry.file ? readFileBytes(entry.blob!) : entry.blob!.arrayBuffer();

interface Entry {
  mediaType: string;
  blob?: Blob;
  text?: string;
  /** Whether the bytes hash to the SHA-256 they are kept under; undefined until checked. Text is never checked. */
  checked?: boolean;
  /**
   * Whether `blob` is a slice of a file the user opened (story E3-23), which a change on disk makes unreadable and
   * some browsers store in IndexedDB as a reference to the file, not a copy: a check keeps the bytes it read instead.
   */
  file?: true;
  checking?: Promise<boolean>;
  /** For text, whether its bytes, read leniently, hash to the SHA-256: asked once other text for it comes. */
  matching?: Promise<boolean>;
  /** While other text for an unchecked hash is weighed against this entry (`putText`). */
  settling?: Promise<void>;
  url?: string;
}

/** The hashes the index started and stopped keeping, and those whose bytes it replaced (`put`). */
export interface ResourceDataChange {
  added: readonly string[];
  removed: readonly string[];
  replaced?: readonly string[];
}

export class ResourceData {
  readonly #entries = new Map<string, Entry>();
  readonly #pins = new Map<string, number>();
  /** The hashes put since the last list, which survive it once. */
  #fresh = new Set<string>();
  /** The last list, while one has come: a pin released later drops a hash it does not name. */
  #kept: Set<string> | undefined;
  readonly #listeners = new Set<(change: ResourceDataChange) => void>();

  /** Whether the index holds bytes or text for `sha256`. */
  has(sha256: string): boolean {
    return this.#entries.has(sha256);
  }
  /** Every hash the index holds. */
  hashes(): string[] {
    return [...this.#entries.keys()];
  }
  /**
   * Keeps `blob`, the bytes of `sha256`, `checked` where they are known to hash to it: bytes hashed by the caller, or
   * read back from the blob store after a check. A checked entry is kept as it is. `file` says that `blob` is a slice
   * of a file the user opened, which a check replaces by the bytes it reads (`check`).
   */
  put(sha256: string, blob: Blob, checked = false, file = false): void {
    const entry = this.#entries.get(sha256);
    if (entry && entry.blob === blob) {
      if (checked) entry.checked = true;
      return;
    }
    if (entry && (entry.checked === true || (!checked && entry.checked !== false))) return;
    this.#set(sha256, { mediaType: blob.type, blob, ...(checked ? { checked } : {}), ...(file && { file }) });
  }
  /**
   * Moves the bytes of `sha256` to `blob`, which holds them elsewhere (story E3-23): the blob store's copy of a resource
   * of an opened package, which the index held as a slice of the file, or the same resource in the package saved over
   * that file, whose old `File` the browser no longer reads. Only a blob of the same size as the one kept moves, and
   * `checked` says whether `blob` is checked: the blob store's copy is, the saved file's slice is not until it is
   * checked again. Returns whether the entry moved; one of text, or of a blob of another size, stays. `file` says, as
   * for `put`, that `blob` is a slice of a file the user opened.
   */
  rebase(sha256: string, blob: Blob, checked: boolean, file = false): boolean {
    const entry = this.#entries.get(sha256);
    if (!entry?.blob || entry.blob === blob || entry.blob.size !== blob.size) return false;
    this.#set(sha256, { mediaType: entry.mediaType, blob, ...(checked ? { checked } : {}), ...(file && { file }) });
    return true;
  }
  /** Keeps `bytes` under `sha256` as a `Blob` of `mediaType` (`put`). */
  putBytes(sha256: string, bytes: Uint8Array, mediaType: string, checked = false): void {
    const entry = this.#entries.get(sha256);
    if (entry && (entry.checked === true || (!checked && entry.checked !== false))) return;
    this.put(sha256, new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mediaType }), checked);
  }
  /**
   * Keeps the base64 `text` a file, the browser's database or the engine gave for `sha256`: canonical text as its
   * bytes, unchecked, any other text as it is, unless the index holds the hash already (`put`).
   */
  putText(sha256: string, text: string, mediaType: string): void {
    const entry = this.#entries.get(sha256);
    if (entry && entry.checked === undefined && entry.text !== text) {
      this.#weigh(sha256, entry, text, mediaType);
      return;
    }
    if (entry && entry.checked !== false) return;
    const bytes = canonicalBytes(text);
    this.#set(sha256, bytes ? { mediaType, blob: new Blob([bytes], { type: mediaType }) } : { mediaType, text });
  }
  /**
   * Other `text` for the unchecked `entry` of `sha256`: the entry stays if its bytes hash to `sha256`, else `text` comes
   * in if its bytes do; neither does, and the entry stays. Where the page cannot hash, the entry stays.
   */
  #weigh(sha256: string, entry: Entry, text: string, mediaType: string) {
    const subtle = globalThis.crypto?.subtle;
    if (!subtle || !SHA256.test(sha256)) return;
    const before = entry.settling;
    const settling: Promise<void> = (async () => {
      await before;
      if (this.#entries.get(sha256) !== entry || (await this.#matches(sha256, entry, subtle))) return;
      const bytes = lenientBytes(text);
      if (!bytes || (await sha256Hex(bytes, subtle)) !== sha256 || this.#entries.get(sha256) !== entry) return;
      const canonical = canonicalBytes(text);
      this.#set(
        sha256,
        canonical
          ? { mediaType, blob: new Blob([canonical], { type: mediaType }), checked: true }
          : { mediaType, text, matching: Promise.resolve(true) },
      );
    })()
      .catch(() => {})
      .finally(() => {
        if (entry.settling === settling) entry.settling = undefined;
      });
    entry.settling = settling;
  }
  /** Whether the bytes of `entry` hash to `sha256`: its blob checked (`check`), or its text read leniently. */
  #matches(sha256: string, entry: Entry, subtle: SubtleCrypto): Promise<boolean> {
    if (entry.blob) return this.#check(sha256, entry);
    return (entry.matching ??= (async () => {
      const bytes = lenientBytes(entry.text!);
      return !!bytes && (await sha256Hex(bytes, subtle)) === sha256;
    })());
  }
  /** The entry of `sha256` once other text for it has been weighed (`putText`). */
  async #settled(sha256: string): Promise<Entry | undefined> {
    let entry = this.#entries.get(sha256);
    while (entry?.settling) {
      await entry.settling;
      entry = this.#entries.get(sha256);
    }
    return entry;
  }
  #set(sha256: string, next: Entry) {
    const previous = this.#entries.get(sha256);
    if (previous?.url && previous.blob) URL.revokeObjectURL(previous.url);
    this.#entries.set(sha256, next);
    this.#fresh.add(sha256);
    this.#notify(previous ? { added: [], removed: [], replaced: [sha256] } : { added: [sha256], removed: [] });
  }
  /**
   * Waits until other text put for each of `hashes` has been weighed (`putText`), so that `blob` and `rawText` give
   * the bytes that won: a writer of files reads them after this.
   */
  async settled(hashes: Iterable<string>): Promise<void> {
    await Promise.all([...hashes].map((sha256) => this.#settled(sha256)));
  }
  /** The bytes of `sha256` as a `Blob`; undefined where the index holds none, or holds text that is not canonical. */
  blob(sha256: string): Blob | undefined {
    return this.#entries.get(sha256)?.blob;
  }
  /** The text kept for `sha256` where it is not canonical base64, which a reader of bytes sends as it is. */
  rawText(sha256: string): string | undefined {
    return this.#entries.get(sha256)?.text;
  }
  /** Whether the bytes of `sha256` are checked against it. */
  checked(sha256: string): boolean {
    return this.#entries.get(sha256)?.checked === true;
  }
  /**
   * Checks the bytes of `sha256` against it, once: true when they hash to it. False for text that is not canonical,
   * for a hash the index lacks, and where the page has no `crypto.subtle` (a page served over plain HTTP), whose bytes
   * then stay unchecked.
   */
  async check(sha256: string): Promise<boolean> {
    const entry = await this.#settled(sha256);
    return entry ? this.#check(sha256, entry) : false;
  }
  #check(sha256: string, entry: Entry): Promise<boolean> {
    if (!entry.blob) return Promise.resolve(false);
    if (entry.checked !== undefined) return Promise.resolve(entry.checked);
    const subtle = globalThis.crypto?.subtle;
    if (!subtle || !SHA256.test(sha256)) return Promise.resolve(false);
    return (entry.checking ??= (async () => {
      const bytes = new Uint8Array(await readOf(entry));
      const ok = (await sha256Hex(bytes, subtle)) === sha256;
      entry.checked = ok;
      // A slice of an opened file gives way to the bytes just read, which no change on disk breaks, and which the blob
      // store copies rather than refers to (story E3-23).
      if (ok && entry.file && this.#entries.get(sha256) === entry)
        this.#set(sha256, {
          mediaType: entry.mediaType,
          blob: new Blob([bytes], { type: entry.blob!.type }),
          checked: true,
        });
      return ok;
    })());
  }
  /** The base64 of `sha256` as a file holds it: the text kept, or the canonical base64 of the bytes. */
  async text(sha256: string): Promise<string | undefined> {
    const entry = await this.#settled(sha256);
    if (!entry) return undefined;
    if (entry.text !== undefined) return entry.text;
    return base64Of(new Uint8Array(await readOf(entry)));
  }
  /**
   * The length of the base64 `text` gives for `sha256` as a JSON string holds it, quotes left out, read without the
   * bytes: what a file of the design weighs for it.
   */
  textLength(sha256: string): number | undefined {
    const entry = this.#entries.get(sha256);
    if (!entry) return undefined;
    if (entry.text !== undefined) return JSON.stringify(entry.text).length - 2;
    return Math.ceil(entry.blob!.size / 3) * 4;
  }
  /** The bytes of `sha256`: those kept, or those of the text kept, read leniently; undefined where there are none. */
  async bytes(sha256: string): Promise<Uint8Array<ArrayBuffer> | undefined> {
    const entry = await this.#settled(sha256);
    if (!entry) return undefined;
    if (entry.blob) return new Uint8Array(await readOf(entry));
    return lenientBytes(entry.text!);
  }
  /**
   * A URL of the bytes of `sha256` that an image or a font face loads: an object URL of the blob, made once and revoked
   * when the index lets the hash go, or a data URL of the text kept, as the canvas showed every resource before E3-20.
   */
  url(sha256: string): string | undefined {
    const entry = this.#entries.get(sha256);
    if (!entry) return undefined;
    if (entry.blob) return (entry.url ??= URL.createObjectURL(entry.blob));
    return `data:${entry.mediaType};base64,${entry.text}`;
  }
  /**
   * Keeps only the hashes of `keep` (the list of hashes in use), those pinned, and those put since the last list; lets
   * the others go, revoking their object URLs. Returns the hashes let go.
   */
  retain(keep: Iterable<string>): string[] {
    const kept = new Set(keep);
    const removed: string[] = [];
    for (const sha256 of [...this.#entries.keys()])
      if (!kept.has(sha256) && !this.#pins.has(sha256) && !this.#fresh.has(sha256)) removed.push(sha256);
    this.#fresh = new Set();
    this.#kept = kept;
    this.#remove(removed);
    return removed;
  }
  /**
   * Keeps `hashes` until the returned function is called, whatever the lists say: a write in flight, which stores the
   * bytes of a document that may already have been replaced. Once released, a hash the last list did not name goes.
   */
  pin(hashes: Iterable<string>): () => void {
    const pinned = [...new Set(hashes)];
    for (const sha256 of pinned) this.#pins.set(sha256, (this.#pins.get(sha256) ?? 0) + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const free: string[] = [];
      for (const sha256 of pinned) {
        const count = (this.#pins.get(sha256) ?? 1) - 1;
        if (count > 0) this.#pins.set(sha256, count);
        else {
          this.#pins.delete(sha256);
          if (this.#kept && !this.#kept.has(sha256) && !this.#fresh.has(sha256)) free.push(sha256);
        }
      }
      this.#remove(free);
    };
  }
  /** Calls `listener` with the hashes added and removed, at once with those the index holds; returns the stop. */
  subscribe(listener: (change: ResourceDataChange) => void): () => void {
    this.#listeners.add(listener);
    if (this.#entries.size) listener({ added: this.hashes(), removed: [] });
    return () => this.#listeners.delete(listener);
  }
  /** Lets every hash go, as a page that closes would: for tests. */
  clear(): void {
    this.#fresh = new Set();
    this.#pins.clear();
    this.#kept = undefined;
    this.#remove([...this.#entries.keys()]);
  }
  #remove(hashes: string[]) {
    const removed = hashes.filter((sha256) => {
      const entry = this.#entries.get(sha256);
      if (!entry) return false;
      if (entry.url && entry.blob) URL.revokeObjectURL(entry.url);
      return this.#entries.delete(sha256);
    });
    if (removed.length) this.#notify({ added: [], removed });
  }
  #notify(change: ResourceDataChange) {
    for (const listener of this.#listeners) listener(change);
  }
}

/** The page's index: every open document's resource bytes. */
export const resourceData = new ResourceData();

/**
 * `resource` without its bytes, which go into the index first, where it carries them (a `ResourceFile`); a resource
 * without bytes as it is. What adds a resource to a document calls it (`addResource`, `addFont`).
 */
export function adoptResource<T extends Resource>(resource: T | (T & ResourceFile), data = resourceData): T {
  if (!('dataBase64' in resource) || typeof resource.dataBase64 !== 'string') return resource;
  data.putText(resource.sha256, resource.dataBase64, resource.mediaType);
  const { dataBase64: _bytes, ...rest } = resource;
  return rest as unknown as T;
}

/** `document` with the bytes of each resource that carries them moved into the index (`adoptResource`). */
export function adoptDocument<T extends { resources: readonly Resource[] }>(document: T, data = resourceData): T {
  return document.resources.some((resource) => 'dataBase64' in resource)
    ? { ...document, resources: document.resources.map((resource) => adoptResource(resource, data)) }
    : document;
}

/**
 * Keeps in `data` the base64 `texts` gives by SHA-256 for the resources of `document`, of their media types: what a
 * reader of a file gives (`fromSdkDocument`).
 */
export function adoptTexts(
  document: { resources: readonly Resource[] },
  texts: ReadonlyMap<string, string>,
  data = resourceData,
): void {
  for (const { sha256, mediaType } of document.resources) {
    const text = texts.get(sha256);
    if (text !== undefined) data.putText(sha256, text, mediaType);
  }
}

/** The base64 of each of `resources` the index holds, by SHA-256, as a file holds it (`ResourceData.text`). */
export async function resourceTexts(
  resources: Iterable<Pick<Resource, 'sha256'>>,
  data = resourceData,
): Promise<Map<string, string>> {
  const texts = new Map<string, string>();
  for (const { sha256 } of resources) {
    if (texts.has(sha256)) continue;
    const text = await data.text(sha256);
    if (text !== undefined) texts.set(sha256, text);
  }
  return texts;
}

/**
 * The bytes of `resource`: those it carries itself, as a resource an asset source or an import hands over does, read
 * as the Studio module reads base64, else those the index holds; undefined where there are none.
 */
export async function resourceBytes(
  resource: Resource | ResourceFile,
  data = resourceData,
): Promise<Uint8Array<ArrayBuffer> | undefined> {
  if ('dataBase64' in resource && typeof resource.dataBase64 === 'string') return lenientBytes(resource.dataBase64);
  return data.bytes(resource.sha256);
}

/** The `Blob` of each of `resources` the index holds, by SHA-256, as the flat and package writers take them. */
export function resourceBlobs(resources: Iterable<Pick<Resource, 'sha256'>>, data = resourceData): Map<string, Blob> {
  const blobs = new Map<string, Blob>();
  for (const { sha256 } of resources) {
    const blob = data.blob(sha256);
    if (blob) blobs.set(sha256, blob);
  }
  return blobs;
}

/** `resource` with its bytes from the index, in base64; undefined where the index holds none. */
export async function resourceFile<T extends Resource>(
  resource: T,
  data = resourceData,
): Promise<(T & ResourceFile) | undefined> {
  const dataBase64 = await data.text(resource.sha256);
  return dataBase64 === undefined ? undefined : { ...resource, dataBase64 };
}

/** The canonical base64 of `bytes`. */
export function base64Of(bytes: Uint8Array): string {
  const native = (bytes as Uint8Array & { toBase64?: () => string }).toBase64;
  if (native) return native.call(bytes);
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  return btoa(binary);
}

/** The bytes of canonical base64 `text`; undefined for any other text. */
export function canonicalBytes(text: string): Uint8Array<ArrayBuffer> | undefined {
  if (text.length % 4) return undefined;
  const fromBase64 = (Uint8Array as unknown as { fromBase64?: (text: string) => Uint8Array<ArrayBuffer> }).fromBase64;
  if (fromBase64) {
    // The native decoder skips white space and accepts stray bits; the canonical text is what it encodes back.
    let bytes: Uint8Array<ArrayBuffer>;
    try {
      bytes = fromBase64(text);
    } catch {
      return undefined;
    }
    return base64Of(bytes) === text ? bytes : undefined;
  }
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(text)) return undefined;
  let binary: string;
  try {
    binary = atob(text);
  } catch {
    return undefined;
  }
  if (btoa(binary) !== text) return undefined;
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

/** The bytes of base64 text as the Studio module reads it: after a `data:...,` prefix, white space left out. */
function lenientBytes(text: string): Uint8Array<ArrayBuffer> | undefined {
  const payload = text.startsWith('data:') && text.includes(',') ? text.slice(text.indexOf(',') + 1) : text;
  try {
    const binary = atob(payload.replace(/\s/g, ''));
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
    return bytes;
  } catch {
    return undefined;
  }
}

/**
 * `error` as a failed read of a picked file's bytes rejects with it (story E3-23): Firefox rejects every failed read of
 * a `Blob` with `AbortError`, where Chromium says `NotReadableError`, which `isFileReadError` takes as `file.changed`,
 * so Firefox's is a `NotReadableError` too. Only a read of a file's bytes says so: the save picker's `AbortError` is a
 * save cancelled, and a writable's a write stopped (`SaveCancelledError`, `SaveStoppedError`, formats/files.ts).
 */
export function fileReadError(error: unknown): unknown {
  return error instanceof DOMException && error.name === 'AbortError'
    ? new DOMException(error.message, 'NotReadableError')
    : error;
}

/** The bytes of `blob`, a picked file or a slice of one; a read that fails rejects as `fileReadError` says. */
export async function readFileBytes(blob: Blob): Promise<ArrayBuffer> {
  try {
    return await blob.arrayBuffer();
  } catch (error) {
    throw fileReadError(error);
  }
}

/** The SHA-256 of `bytes` as 64 lower-case hex digits. */
export async function sha256Hex(bytes: Uint8Array<ArrayBuffer>, subtle = globalThis.crypto.subtle): Promise<string> {
  const digest = new Uint8Array(await subtle.digest('SHA-256', bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
}
