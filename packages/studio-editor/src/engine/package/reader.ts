// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The `.mbs` package reader (story E3-17): mb-studio-sdk `schema/studio-package.md` at the pin
 * `.github/studio-sdk-ref`, rules P1 to P18 in the contract's reading order, held to the reference reader's tables
 * (`tests/package_contract.rs`) and built cases. It runs in the engine worker, which alone imports it, with no zip
 * library (spike S7): it parses the end record, the central directory and the local headers itself, inflates
 * `document.json` and `meta.json` with `DecompressionStream('deflate-raw')`, bounded to the declared size plus one
 * byte (`inflate.ts`), checks CRC-32 in JavaScript and SHA-256 with `crypto.subtle`, and reports the first refusal
 * with its code and `details`, and the notices sorted as step 9 says.
 *
 * It reads through a `PackageSource` and never asks for the whole file: the tail with the end record, the central
 * directory, every local header (step 5, merged where they lie closer than `mergeGap`), `mimetype` and
 * `document.json` at open; in `lazy` mode each resource when a page needs it, reporting P15's refusals then; in
 * `eager` mode every resource and the notices at open, as P15 asks of a reader under test.
 *
 * Step 5 stays before step 6, as the contract orders it: S7 found that checking a local header only when its entry
 * is read lets `data-into-directory.mbs` and `overlapping-entries.mbs` through. With `localHeaders: 'beside'` the
 * reads of steps 6 and 7, and of the first page, start beside step 5's, but every local header and P1's tiling check
 * are awaited before any later refusal is reported, and before any resource reaches a sink (S7's review found 22
 * mutated packages where the spike's `parallel` mode reported a content error first).
 *
 * Memory stays bounded by what is in use: once the package is open the reader drops every byte it read for steps 1 to
 * 7, entry names included, and a resource's bytes are never cached, only handed to the caller and the sinks. No read
 * is longer than `mergeLimit` but those of the tail and the central directory, which P1 bounds by the entry count
 * before it is read; an entry's data that no merged read holds is read in pieces of `readChunk` bytes, as it is
 * inflated, so a long deflate stream is never held whole; and `loadResources` drops each merged read once its
 * resources are handed on. P8's check keys a long name by its SHA-256, not by its bytes.
 *
 * The seams for the stories that come later: `validate` is `Engine.validate` with `container: 'package'` (E3-23 wires
 * the worker's Studio module); `sinks.putBlob` is E3-19's blob store and `sinks.putResource` the engine's store, page
 * by page (E3-04, task 6: the worker's `ResourceStore.putResource`); a Drive range source is a `PackageSource` (E3-28).
 */
import type { StudioDocument } from '../../model/generated.js';
import type { ValidationResult } from '../engine.js';
import { crc32 } from '../zip/crc32.js';
import { PACKAGE_NOTICES, PACKAGE_UNSUPPORTED_BROWSER, PackageError, type PackageWireError } from './errors.js';
import { checkDeflateFloor } from './floor.js';
import { inflateRaw } from './inflate.js';
import { jsonEqual, parseStrictJson } from './json.js';
import type { BlobPackageSource, PackageSource } from './source.js';
import {
  COMPARED_FLAGS,
  equalBytes,
  isObject,
  isSymlink,
  isThumbnail,
  NameSet,
  renames,
  roleOf,
  sha256Hex,
  u16,
  u32,
  unsafeName,
} from './zip.js';

/** The package's media type, which is also the `mimetype` entry's 38 bytes (P12). */
export const PACKAGE_MIMETYPE = 'application/vnd.makersbrain.studio+zip';
const MIMETYPE_BYTES = new TextEncoder().encode(PACKAGE_MIMETYPE);

/** P10, P17 and P18. */
export const PACKAGE_LIMITS = {
  /** Bytes in the file. */
  package: 500_000_000,
  /** Entries in the central directory: 1,000 resources and the four fixed entries. */
  entries: 1_004,
  /** `document.json`'s declared uncompressed size: 16 MiB, `model::MAX_DOCUMENT_BYTES`. */
  document: 16 * 1024 * 1024,
  /** A resource entry's declared uncompressed size: 50 MiB, the schema's `byteLength` maximum. */
  resource: 50 * 1024 * 1024,
  /** Declared uncompressed sizes of all entries. */
  total: 500_000_000,
  /** Uncompressed size over compressed size, for every entry. */
  ratio: 100,
  /** Above this `meta.json` is ignored, and not inflated. */
  meta: 64 * 1024,
  /** Above this `thumbnail.png` is ignored, and not inflated. */
  thumbnail: 512 * 1024,
  /** The thumbnail's largest width and height, in pixels. */
  thumbnailSide: 1_024,
} as const;

/** What an entry is, by its name. */
export type PackageEntryRole = 'mimetype' | 'document' | 'meta' | 'thumbnail' | 'resource' | 'unknown';

/**
 * Local-header and resource reads that lie closer than this are read as one (S7: 26 reads from disk for 1,004 entries,
 * not 1,004). E3-28 reads from Drive with a larger gap.
 */
export const DEFAULT_MERGE_GAP = 64 * 1024;
/**
 * Bytes read from the end of the file first. Small, so that the first read of a Studio package holds the end record
 * and the end of the central directory and no resource's data; a comment that pushes the end record further back, and
 * a central directory larger than this, take one more read each. E3-28 reads more at once from Drive.
 */
export const DEFAULT_TAIL = 1024;
/**
 * The longest merged read: local headers, and the resources `loadResources` reads, that lie within `mergeGap` of each
 * other are read as one up to this length, and an entry's whole span (header and data) is read as one, when the
 * resource is read before step 5 has reached it, up to this length. E3-28 reads more at once from Drive.
 */
export const DEFAULT_MERGE_LIMIT = 8 * 1024 * 1024;
/** The reads of an entry's data that no merged read holds, as it is inflated or copied. */
export const DEFAULT_READ_CHUNK = 1024 * 1024;
/** P1: a central-directory record takes 46 bytes, and at most three fields of up to 65,535 bytes more. */
const RECORD_MIN = 46;
const RECORD_MAX = 46 + 3 * 0xffff;

/** One entry of an open package, as the central directory and its local header give it (for E3-18's writer). */
export interface PackageEntry {
  readonly index: number;
  readonly role: PackageEntryRole;
  /** A resource entry's SHA-256: its name after `resources/`. */
  readonly hash?: string;
  readonly method: number;
  /** The central directory's CRC-32, which P11 holds the data to. */
  readonly crc: number;
  readonly compressed: number;
  readonly size: number;
  readonly localOffset: number;
  /** Where the entry's data starts, after its local header. */
  readonly dataStart: number;
  /** Where the entry ends: after its data, or after its data descriptor. */
  readonly end: number;
  /** A resource whose CRC-32 and SHA-256 this session has checked (step 8): a writer may copy it unread. */
  readonly checked: boolean;
}

/** A resource of the document, as a sink receives it. */
export interface PackageResource {
  /** Its index in `document.json`'s `resources`. */
  readonly item: number;
  readonly sha256: string;
  readonly mediaType: string;
  readonly byteLength: number;
}

/**
 * Where checked resources go. A sink gets bytes whose CRC-32 and SHA-256 the reader has checked, and only once every
 * local header and P1's tiling check have passed. `putBlob` is called first, so `putResource` may take the bytes (the
 * engine worker's store detaches them): each resource's bytes are a buffer of their own, never a view of the source's
 * or of another resource's. A sink that rejects fails the call that read the resource.
 */
export interface PackageSinks {
  /** E3-19's blob store, keyed by SHA-256: every resource the reader reads. */
  putBlob?(resource: PackageResource, bytes: Uint8Array): void | Promise<void>;
  /**
   * The engine's resource store (E2-35's `putResource`), page by page (E3-04, task 6): the resources of each page
   * the caller loads (`loadPage`, `firstPage`), never the whole package, since X3 allows 500 MB and the store stops at
   * 256 MiB (E2-47). In the engine worker it is the worker's `ResourceStore.putResource` (`resource-store.ts`), which
   * puts the bytes into the Studio module's store, so that the v6 methods read them there by their hash.
   */
  putResource?(resource: PackageResource, bytes: Uint8Array): void | Promise<void>;
}

/** P13's validation of `document.json`: `Engine.validate(json, { container: 'package' })` (E2-40). */
export type PackageValidator = (json: Uint8Array) => ValidationResult | Promise<ValidationResult>;

export interface OpenPackageOptions {
  /** P13's validation. The document it returns, with the schema's defaults filled, is the open package's. */
  validate: PackageValidator;
  /**
   * `lazy` (the default): resources are read when `loadPage`, `loadResources`, `readResource` or `firstPage` asks,
   * and P15's refusals come then. `eager`: every resource and the notices at open, as P15 asks of a reader under test;
   * every resource goes to `sinks.putBlob`, none to `sinks.putResource`.
   */
  mode?: 'lazy' | 'eager';
  /** In `lazy` mode, the page whose resources are read and put in both sinks at open. */
  firstPage?: number;
  /**
   * `first` (the default): step 5 is done before step 6 starts. `beside`: the reads of steps 6 and 7 and of the first
   * page start beside step 5's (fewer waves of requests from Drive, E3-28); the refusals come in the contract's order.
   */
  localHeaders?: 'first' | 'beside';
  /** Local-header and resource reads closer than this many bytes are read as one (default 64 KiB). */
  mergeGap?: number;
  /** The longest merged read (default 8 MiB). */
  mergeLimit?: number;
  /** The reads of an entry's data that no merged read holds (default 1 MiB). */
  readChunk?: number;
  /** Bytes read from the end of the file first (default 1 KiB, at least 22). */
  tail?: number;
  /** Bytes read from the start of the file beside the tail (default 0), hoping to cover `document.json`. */
  head?: number;
  sinks?: PackageSinks;
  /**
   * Check the browser floor first (`checkDeflateFloor`, the default): where the browser accepts bytes after a final
   * deflate block, the open is refused with `browser.package_unsupported`. Node's tests turn it off.
   */
  checkFloor?: boolean;
}

/** An open package. */
export interface OpenedPackage {
  /** The validated document, as `validate` returned it. */
  readonly document: StudioDocument;
  readonly source: PackageSource;
  /**
   * The source's `Blob` (`BlobPackageSource.blob`) as it was when the package was opened, where it has one of the
   * source's size: the file a writer copies checked entries from as slices (`openedPackageResources`, E3-18), the same
   * bytes `blobSource` reads even if the source's `blob` is replaced afterwards.
   */
  readonly blob?: Blob;
  /** Every entry, in central-directory order. */
  entries(): PackageEntry[];
  /** Step 9: the notices, sorted by item (none first), then code. Reads `meta.json` and `thumbnail.png` once. */
  notices(): Promise<PackageWireError[]>;
  /**
   * The resources page `page` needs, by index in `document.json`'s `resources`: those named inside the page, and
   * those named outside every page (fonts, swatches, stories), which any page may use. They come in the order of their
   * data in the file, which `loadResources` reads fastest.
   */
  pageResources(page: number): number[];
  /** Step 8 for one resource: its checked bytes. Calls no sink. */
  readResource(item: number): Promise<Uint8Array>;
  /**
   * Reads and checks `items`, in their order, and gives each to `putBlob`, to `putResource` where `engine`, and to
   * `take` where given, which gets its index in `items` and its checked bytes. Items that follow each other and lie
   * close in the file are read as one, up to `mergeLimit` bytes.
   */
  loadResources(
    items: readonly number[],
    options?: { engine?: boolean; take?: (index: number, bytes: Uint8Array) => void },
  ): Promise<void>;
  /** `loadResources(pageResources(page), { engine: true })`. */
  loadPage(page: number): Promise<void>;
}

/** The document as P13 reads it, before validation: what steps 8 and 9 use, as the reference reader does. */
interface ReadDocument {
  resources?: unknown;
  version?: unknown;
  createdAt?: unknown;
  modifiedAt?: unknown;
  pages?: unknown;
  [key: string]: unknown;
}
interface DocumentResource {
  sha256: string;
  mediaType: string;
  byteLength: number;
}

interface Entry {
  index: number;
  role: PackageEntryRole;
  hash?: string;
  /** A view of the central directory, until the package is open. */
  name?: Uint8Array;
  nameLength: number;
  /** A view of the central directory, until the package is open. */
  centralExtra?: Uint8Array;
  centralExtraLength: number;
  madeBy: number;
  flags: number;
  method: number;
  crc: number;
  compressed: number;
  size: number;
  diskStart: number;
  external: number;
  localOffset: number;
  /** Set by step 5, with `dataStart` and `end`. */
  localExtraLength?: number;
  dataStart?: number;
  end?: number;
  checked: boolean;
}

const NOTICE_ORDER = Object.keys(PACKAGE_NOTICES);

/**
 * Bytes read so far, by offset, so that the reads of one step are served once. A resource's bytes never stay here.
 */
class ReadCache {
  private chunks: { offset: number; bytes: Uint8Array }[] = [];
  get(offset: number, length: number): Uint8Array | undefined {
    for (const chunk of this.chunks)
      if (offset >= chunk.offset && offset + length <= chunk.offset + chunk.bytes.length)
        return chunk.bytes.subarray(offset - chunk.offset, offset - chunk.offset + length);
    return undefined;
  }
  /** The cached bytes from `offset` on, up to `end` or the end of the chunk that holds the most of them. */
  from(offset: number, end: number): Uint8Array | undefined {
    let best: { offset: number; bytes: Uint8Array } | undefined;
    for (const chunk of this.chunks)
      if (offset >= chunk.offset && offset < chunk.offset + chunk.bytes.length)
        if (!best || chunk.offset + chunk.bytes.length > best.offset + best.bytes.length) best = chunk;
    if (!best) return undefined;
    return best.bytes.subarray(offset - best.offset, Math.min(end, best.offset + best.bytes.length) - best.offset);
  }
  put(offset: number, bytes: Uint8Array) {
    this.chunks.push({ offset, bytes });
  }
  /** Drops the chunks that lie within `[from, to)`. */
  evict(from: number, to: number) {
    this.chunks = this.chunks.filter((chunk) => chunk.offset < from || chunk.offset + chunk.bytes.length > to);
  }
  clear() {
    this.chunks = [];
  }
  /** The bytes held, for tests. */
  get held(): number {
    return this.chunks.reduce((sum, chunk) => sum + chunk.bytes.length, 0);
  }
}

/** Opens a package: steps 1 to 7 (and 8 and 9 in `eager` mode) of the contract's reading order. */
export async function openPackage(source: PackageSource, options: OpenPackageOptions): Promise<OpenedPackage> {
  if (options.checkFloor !== false && !(await checkDeflateFloor())) throw new PackageError(PACKAGE_UNSUPPORTED_BROWSER);
  const reader = new PackageReader(source, options);
  await reader.open();
  return reader;
}

/** The reader behind `openPackage`. */
class PackageReader implements OpenedPackage {
  readonly source: PackageSource;
  readonly blob?: Blob;
  private readonly options: OpenPackageOptions;
  private readonly mergeGap: number;
  private readonly mergeLimit: number;
  private readonly readChunk: number;
  private readonly sinks: PackageSinks;
  private entryList: Entry[] = [];
  private readonly byHash = new Map<string, Entry>();
  private directoryOffset = 0;
  /** Bytes read for steps 1 to 7; empty once the package is open. */
  readonly cache = new ReadCache();
  private value?: ReadDocument;
  private validated?: StudioDocument;
  private noticeList?: Promise<PackageWireError[]>;

  constructor(source: PackageSource, options: OpenPackageOptions) {
    this.source = source;
    const blob = (source as Partial<BlobPackageSource>).blob;
    if (blob instanceof Blob && blob.size === source.size) this.blob = blob;
    this.options = options;
    this.mergeGap = options.mergeGap ?? DEFAULT_MERGE_GAP;
    this.mergeLimit = options.mergeLimit ?? DEFAULT_MERGE_LIMIT;
    this.readChunk = Math.max(1, options.readChunk ?? DEFAULT_READ_CHUNK);
    this.sinks = options.sinks ?? {};
  }

  get document(): StudioDocument {
    if (!this.validated) throw new Error('The package is not open.');
    return this.validated;
  }

  async open(): Promise<void> {
    const { mode = 'lazy', localHeaders = 'first', firstPage } = this.options;
    await this.readDirectory();
    const pageItems = mode === 'lazy' && firstPage !== undefined ? () => this.pageResources(firstPage) : undefined;
    let held: [number, Uint8Array][] = [];
    if (localHeaders === 'first') {
      await this.checkLocalHeaders();
      await this.checkMimetype();
      await this.readDocument();
    } else {
      // Step 5 beside steps 6 and 7 and the first page's reads: a local-header refusal first, then P1's tiling check
      // (both in `checkLocalHeaders`), then the content's refusal, which is the order of `first` mode.
      const content = async () => {
        await this.checkMimetype();
        await this.readDocument();
        if (!pageItems) return [];
        const items = pageItems();
        const read = await Promise.allSettled(items.map((item) => this.readResource(item)));
        const failed = read.find((outcome) => outcome.status === 'rejected');
        if (failed) throw failed.reason;
        return read.map((outcome, i) => [items[i], (outcome as PromiseFulfilledResult<Uint8Array>).value]);
      };
      const [headers, outcome] = await Promise.allSettled([this.checkLocalHeaders(), content()]);
      if (headers.status === 'rejected') throw headers.reason;
      if (outcome.status === 'rejected') throw outcome.reason;
      held = outcome.value as [number, Uint8Array][];
    }
    // Every read of steps 1 to 7 is done: drop the bytes and the names, which only steps 3 and 5 compare.
    this.release();
    if (mode === 'eager') {
      for (let item = 0; item < this.documentResources().length; item++) {
        const bytes = await this.readResource(item);
        await this.sinks.putBlob?.(this.resourceAt(item), bytes);
      }
      await this.notices();
    } else if (pageItems) {
      if (localHeaders === 'first') await this.loadResources(pageItems(), { engine: true });
      else for (const [item, bytes] of held.splice(0)) await this.put(item, bytes, true);
    }
  }

  entries(): PackageEntry[] {
    return this.entryList.map((entry) => ({
      index: entry.index,
      role: entry.role,
      ...(entry.hash !== undefined && { hash: entry.hash }),
      method: entry.method,
      crc: entry.crc,
      compressed: entry.compressed,
      size: entry.size,
      localOffset: entry.localOffset,
      dataStart: entry.dataStart!,
      end: entry.end!,
      checked: entry.checked,
    }));
  }

  /**
   * The reads that cover `ranges`: one where they lie closer than `mergeGap` bytes (0: never merged), up to
   * `mergeLimit` bytes. A range longer than `mergeLimit` is left out, to be read when it is needed.
   */
  private plan(ranges: [number, number][]): [number, number][] {
    const wanted = ranges
      .filter(([, length]) => length > 0 && length <= this.mergeLimit)
      .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const merged: [number, number][] = [];
    for (const [offset, length] of wanted) {
      const last = merged.at(-1);
      const end = last ? Math.max(last[0] + last[1], offset + length) : 0;
      if (last && offset < last[0] + last[1] + this.mergeGap && end - last[0] <= this.mergeLimit)
        last[1] = end - last[0];
      else merged.push([offset, length]);
    }
    return merged;
  }

  /** Reads ranges into the cache, merged as `plan` says, but those the cache holds already. */
  private async prefetch(ranges: [number, number][]): Promise<void> {
    const reads = this.plan(ranges.filter(([offset, length]) => !this.cache.get(offset, length)));
    await Promise.all(reads.map(async ([offset, length]) => this.cache.put(offset, await this.read(offset, length))));
  }

  /**
   * The bytes `[offset, offset + length)` in pieces, in order: views of what the cache holds, and reads of at most
   * `readChunk` bytes of the rest, which are not cached. A read may cover bytes the cache holds further on, so that data
   * of up to `readChunk` bytes comes in one piece.
   */
  private async *pieces(offset: number, length: number): AsyncGenerator<Uint8Array> {
    const end = offset + length;
    for (let at = offset; at < end;) {
      const piece = this.cache.from(at, end) ?? (await this.read(at, Math.min(this.readChunk, end - at)));
      yield piece;
      at += piece.length;
    }
  }

  /** A read from the source, held to its length. */
  private async read(offset: number, length: number): Promise<Uint8Array> {
    const bytes = await this.source.read(offset, length);
    if (bytes.length !== length) throw new RangeError('The package source returned fewer bytes than it was asked for.');
    return bytes;
  }

  /** Bytes from the cache, or read into it. */
  private async bytes(offset: number, length: number): Promise<Uint8Array> {
    const cached = this.cache.get(offset, length);
    if (cached) return cached;
    const bytes = await this.read(offset, length);
    this.cache.put(offset, bytes);
    return bytes;
  }

  /** Steps 1 to 4. */
  private async readDirectory(): Promise<void> {
    const size = this.source.size;
    // Step 1: the file.
    if (size > PACKAGE_LIMITS.package) throw new PackageError('package.too_large');
    if (size < 22) throw new PackageError('package.malformed');
    // Step 2: the end record, searched from the end over at most 22 + 65,535 bytes.
    const search = Math.min(size, 22 + 0xffff);
    const tail = Math.min(size, Math.max(this.options.tail ?? DEFAULT_TAIL, 22));
    const head = Math.min(size, this.options.head ?? 0);
    let bufferStart = head > 0 && head >= size - tail ? 0 : size - tail;
    await this.prefetch(
      head > 0 && bufferStart > 0
        ? [
            [bufferStart, size - bufferStart],
            [0, head],
          ]
        : [[bufferStart, size - bufferStart]],
    );
    let buffer = await this.bytes(bufferStart, size - bufferStart);
    const find = () => {
      for (let at = size - 22; at >= Math.max(bufferStart, size - search); at--)
        if (u32(buffer, at - bufferStart) === 0x06054b50 && at + 22 + u16(buffer, at - bufferStart + 20) === size)
          return at;
      return -1;
    };
    let end = find();
    if (end < 0 && bufferStart > size - search) {
      bufferStart = size - search;
      buffer = await this.bytes(bufferStart, search);
      end = find();
    }
    if (end < 0) throw new PackageError('package.malformed');
    // A ZIP64 end-record locator would be the 20 bytes before the end record.
    if (end >= 20 && end - 20 < bufferStart) {
      bufferStart = end - 20;
      buffer = await this.bytes(bufferStart, size - bufferStart);
    }
    const e = end - bufferStart;
    const [disk, directoryDisk, onDisk, total] = [
      u16(buffer, e + 4),
      u16(buffer, e + 6),
      u16(buffer, e + 8),
      u16(buffer, e + 10),
    ];
    const [directorySize, directoryOffset] = [u32(buffer, e + 12), u32(buffer, e + 16)];
    const locator = end >= 20 && u32(buffer, e - 20) === 0x07064b50;
    if (
      locator ||
      [disk, directoryDisk, onDisk, total].includes(0xffff) ||
      [directorySize, directoryOffset].includes(0xffffffff)
    )
      throw new PackageError('package.zip64');
    if (disk !== 0 || directoryDisk !== 0 || onDisk !== total) throw new PackageError('package.multiple_disks');
    if (total > PACKAGE_LIMITS.entries) throw new PackageError('package.too_many_entries');
    if (directoryOffset + directorySize !== end) throw new PackageError('package.malformed');
    // P1: a directory too short or too long for its records is refused before it is read, as parsing it would refuse it.
    if (directorySize < RECORD_MIN * total || directorySize > RECORD_MAX * total)
      throw new PackageError('package.malformed');
    this.directoryOffset = directoryOffset;
    // Step 3: the central directory, read again only where the tail did not reach its start.
    const directory =
      directoryOffset >= bufferStart
        ? buffer.subarray(directoryOffset - bufferStart, end - bufferStart)
        : await this.bytes(directoryOffset, directorySize);
    let at = 0;
    const entries: Entry[] = [];
    for (let index = 0; index < total; index++) {
      if (at + 46 > directorySize || u32(directory, at) !== 0x02014b50) throw new PackageError('package.malformed');
      const [nameLength, extraLength, commentLength] = [
        u16(directory, at + 28),
        u16(directory, at + 30),
        u16(directory, at + 32),
      ];
      const next = at + 46 + nameLength + extraLength + commentLength;
      if (next > directorySize) throw new PackageError('package.malformed');
      // Views of the directory, not copies: 1,004 names of 65,535 bytes are 66 MB already.
      const name = directory.subarray(at + 46, at + 46 + nameLength);
      entries.push({
        index,
        ...roleOf(name),
        name,
        nameLength,
        centralExtra: directory.subarray(at + 46 + nameLength, at + 46 + nameLength + extraLength),
        centralExtraLength: extraLength,
        madeBy: u16(directory, at + 4),
        flags: u16(directory, at + 8),
        method: u16(directory, at + 10),
        crc: u32(directory, at + 16),
        compressed: u32(directory, at + 20),
        size: u32(directory, at + 24),
        diskStart: u16(directory, at + 34),
        external: u32(directory, at + 38),
        localOffset: u32(directory, at + 42),
        checked: false,
      });
      at = next;
    }
    if (at !== directorySize) throw new PackageError('package.malformed');
    // Step 3, continued: each entry in order, the first failing check of the first failing entry.
    const names = new NameSet();
    for (const entry of entries) {
      const item = entry.index;
      const name = entry.name!;
      if (entry.diskStart !== 0) throw new PackageError('package.multiple_disks', item);
      if ([entry.compressed, entry.size, entry.localOffset].includes(0xffffffff))
        throw new PackageError('package.zip64', item);
      if (entry.flags & 0x41 || entry.method === 99) throw new PackageError('package.encrypted', item);
      if (entry.method !== 0 && entry.method !== 8) throw new PackageError('package.compression_method', item);
      if (unsafeName(name) || renames(entry.centralExtra!, name)) throw new PackageError('package.unsafe_name', item);
      if (isSymlink(entry.madeBy, entry.external)) throw new PackageError('package.symlink', item);
      if (!(await names.add(name))) throw new PackageError('package.duplicate_name', item);
      if (entry.method === 0 && entry.compressed !== entry.size) throw new PackageError('package.size_mismatch', item);
      const cap =
        entry.role === 'document'
          ? PACKAGE_LIMITS.document
          : entry.role === 'resource'
            ? PACKAGE_LIMITS.resource
            : Infinity;
      if (entry.size > cap) throw new PackageError('package.entry_too_large', item);
      if (entry.size > PACKAGE_LIMITS.ratio * entry.compressed)
        throw new PackageError('package.compression_ratio', item);
    }
    // Step 4: the total of declared sizes.
    if (entries.reduce((sum, entry) => sum + entry.size, 0) > PACKAGE_LIMITS.total)
      throw new PackageError('package.total_too_large');
    this.entryList = entries;
    for (const entry of entries) if (entry.hash !== undefined) this.byHash.set(entry.hash, entry);
  }

  /**
   * Step 5: each local header against the central directory, in directory order, then P1's check that the entries
   * tile the file up to the central directory. Reads each header (30 bytes, the name and the central directory's
   * extra field length) merged where they lie within `mergeGap`, then what a longer local extra field or a data
   * descriptor needs.
   */
  private async checkLocalHeaders(): Promise<void> {
    const entries = this.entryList.filter((entry) => entry.end === undefined);
    const limit = this.directoryOffset;
    const guess = (entry: Entry) =>
      Math.min(30 + entry.nameLength + entry.centralExtraLength, Math.max(0, limit - entry.localOffset));
    await this.prefetch(entries.map((entry) => [entry.localOffset, guess(entry)]));
    const more: [number, number][] = [];
    for (const entry of entries) {
      const at = entry.localOffset;
      if (at + 30 > limit) continue;
      const header = await this.bytes(at, 30);
      const length = 30 + u16(header, 26) + u16(header, 28);
      if (length > guess(entry) && at + length <= limit) more.push([at, length]);
      if (entry.flags & 0x08) more.push([at + length + entry.compressed, 16]);
    }
    await this.prefetch(more.map(([offset, length]) => [offset, Math.min(length, Math.max(0, limit - offset))]));
    for (const entry of this.entryList) await this.checkLocalHeader(entry);
    this.checkTiling();
  }

  /** P1: the entries tile the file up to the central directory, without gaps or overlaps. */
  private checkTiling(): void {
    const ranges = this.entryList
      .map((entry) => [entry.localOffset, entry.end!] as const)
      .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const tiled =
      ranges.every((range, i) => i === 0 || ranges[i - 1][1] === range[0]) &&
      (ranges.length === 0 || ranges.at(-1)![1] === this.directoryOffset);
    if (!tiled) throw new PackageError('package.malformed');
  }

  /** Step 5 for one entry: P1 (signature, inside, data and descriptor before the directory), P9, then P6. */
  private async checkLocalHeader(entry: Entry): Promise<void> {
    if (entry.end !== undefined) return;
    const limit = this.directoryOffset;
    const at = entry.localOffset;
    if (at + 30 > limit) throw new PackageError('package.malformed');
    const header = await this.bytes(at, 30);
    if (u32(header, 0) !== 0x04034b50) throw new PackageError('package.malformed');
    const [nameLength, extraLength] = [u16(header, 26), u16(header, 28)];
    const dataStart = at + 30 + nameLength + extraLength;
    const dataEnd = dataStart + entry.compressed;
    if (dataEnd > limit) throw new PackageError('package.malformed');
    let descriptor: number | undefined;
    if (entry.flags & 0x08) {
      const signed = dataEnd + 4 <= limit && u32(await this.bytes(dataEnd, 4), 0) === 0x08074b50;
      descriptor = dataEnd + (signed ? 4 : 0);
      if (descriptor + 12 > limit) throw new PackageError('package.malformed');
    }
    const variable = await this.bytes(at + 30, nameLength + extraLength);
    const localName = variable.subarray(0, nameLength);
    const localExtra = variable.subarray(nameLength);
    let values: number[];
    if (descriptor === undefined) values = [u32(header, 14), u32(header, 18), u32(header, 22)];
    else {
      const d = await this.bytes(descriptor, 12);
      values = [u32(d, 0), u32(d, 4), u32(d, 8)];
    }
    if (
      !equalBytes(localName, entry.name!) ||
      u16(header, 8) !== entry.method ||
      (u16(header, 6) & COMPARED_FLAGS) !== (entry.flags & COMPARED_FLAGS) ||
      values[0] !== entry.crc ||
      values[1] !== entry.compressed ||
      values[2] !== entry.size
    )
      throw new PackageError('package.local_header_mismatch', entry.index);
    if (renames(localExtra, entry.name!)) throw new PackageError('package.unsafe_name', entry.index);
    entry.localExtraLength = extraLength;
    entry.dataStart = dataStart;
    entry.end = descriptor === undefined ? dataEnd : descriptor + 12;
  }

  /** Where the entry after `entry` starts: the next local header, or the central directory. */
  private nextOffset(entry: Entry): number {
    let next = this.directoryOffset;
    for (const other of this.entryList)
      if (other.localOffset > entry.localOffset && other.localOffset < next) next = other.localOffset;
    return next;
  }

  /**
   * With `localHeaders: 'beside'`, an entry read before step 5 has reached it: its whole span (local header, data,
   * descriptor) in one read where it is no longer than `mergeLimit`, else its local header, its local header checked,
   * and the span ending where the next entry starts. Step 5's refusals still come first (`open`).
   */
  private async ensureLocal(entry: Entry): Promise<void> {
    if (entry.end !== undefined) return;
    const next = this.nextOffset(entry);
    const span = Math.max(0, next - entry.localOffset);
    const header = Math.min(span, 30 + entry.nameLength + entry.centralExtraLength);
    await this.prefetch([[entry.localOffset, span <= this.mergeLimit ? span : header]]);
    await this.checkLocalHeader(entry);
    if (entry.end !== next) throw new PackageError('package.malformed');
  }

  /**
   * P11: the entry's data, inflated at most one byte past the declared size, then its CRC-32. The data comes in pieces
   * (`pieces`) and goes to a buffer of the entry's own, so neither a long deflate stream nor the source's buffer is
   * held. A resource's span leaves the cache once read: the reader keeps none of its bytes.
   */
  private async readEntry(entry: Entry): Promise<Uint8Array> {
    await this.ensureLocal(entry);
    const pieces = this.pieces(entry.dataStart!, entry.compressed);
    let data: Uint8Array;
    try {
      if (entry.method === 0) {
        // Step 3 has checked that a stored entry's two sizes agree.
        data = new Uint8Array(entry.size);
        let at = 0;
        for await (const piece of pieces) {
          data.set(piece, at);
          at += piece.length;
        }
      } else data = await inflateRaw(pieces, entry.size, entry.index);
    } finally {
      if (entry.role === 'resource') this.cache.evict(entry.localOffset, entry.end!);
    }
    if (data.length !== entry.size) throw new PackageError('package.size_mismatch', entry.index);
    if (crc32(data) !== entry.crc) throw new PackageError('package.crc_mismatch', entry.index);
    return data;
  }

  private find(role: PackageEntryRole): Entry | undefined {
    return this.entryList.find((entry) => entry.role === role);
  }

  /** Step 6: P12, the `mimetype` entry's data read under P11. */
  private async checkMimetype(): Promise<void> {
    const first = this.entryList[0];
    if (!first || first.role !== 'mimetype') throw new PackageError('package.mimetype');
    if (first.localOffset !== 0 || first.method !== 0 || first.flags & 0x08 || first.centralExtraLength)
      throw new PackageError('package.mimetype');
    if (first.size !== MIMETYPE_BYTES.length) throw new PackageError('package.mimetype');
    await this.ensureLocal(first);
    if (first.localExtraLength) throw new PackageError('package.mimetype');
    if (!equalBytes(await this.readEntry(first), MIMETYPE_BYTES)) throw new PackageError('package.mimetype');
  }

  /** Step 7: P13 (present), the data under P11, P13's JSON, P14, then P13's validation. */
  private async readDocument(): Promise<void> {
    const entry = this.find('document');
    if (!entry) throw new PackageError('package.missing_document');
    const bytes = await this.readEntry(entry);
    const value = parseStrictJson(bytes);
    if (value === undefined) throw new PackageError('package.document_invalid');
    const resources = isObject(value) ? value.resources : undefined;
    if (Array.isArray(resources)) {
      const index = resources.findIndex((resource) => isObject(resource) && Object.hasOwn(resource, 'dataBase64'));
      if (index >= 0) throw new PackageError('package.data_base64', index);
    }
    const result = await this.options.validate(bytes);
    if (!result.valid) throw new PackageError('package.document_invalid');
    this.value = value as ReadDocument;
    this.validated = result.document;
  }

  private documentResources(): DocumentResource[] {
    const resources = this.value?.resources;
    return Array.isArray(resources) ? (resources as DocumentResource[]) : [];
  }

  private resourceAt(item: number): PackageResource {
    const resource = this.documentResources()[item];
    if (!resource) throw new RangeError('The document has no resource at that index.');
    return { item, sha256: resource.sha256, mediaType: resource.mediaType, byteLength: resource.byteLength };
  }

  /** Step 8 for one resource of the document: present, length, P11, then SHA-256. */
  async readResource(item: number): Promise<Uint8Array> {
    const resource = this.resourceAt(item);
    const entry = this.byHash.get(resource.sha256);
    if (!entry) throw new PackageError('package.missing_resource', item);
    if (entry.size !== resource.byteLength) throw new PackageError('package.resource_length', item);
    const data = await this.readEntry(entry);
    if ((await sha256Hex(data)) !== resource.sha256) throw new PackageError('package.resource_hash', item);
    entry.checked = true;
    return data;
  }

  private async put(item: number, bytes: Uint8Array, engine: boolean): Promise<void> {
    const resource = this.resourceAt(item);
    await this.sinks.putBlob?.(resource, bytes);
    if (engine) await this.sinks.putResource?.(resource, bytes);
  }

  async loadResources(
    items: readonly number[],
    { engine = false, take }: { engine?: boolean; take?: (index: number, bytes: Uint8Array) => void } = {},
  ): Promise<void> {
    // One merged read at a time, along `items`: a run of items whose data lie within `mergeGap` of each other, up to
    // `mergeLimit` bytes in all, is read as one, and dropped before the next run is read. Items in file order, as
    // `pageResources` gives them, take the fewest reads; a resource longer than `mergeLimit` is read in pieces.
    const rangeOf = (item: number): [number, number] | undefined => {
      const entry = this.byHash.get(this.resourceAt(item).sha256);
      return entry?.dataStart !== undefined && entry.compressed <= this.mergeLimit
        ? [entry.dataStart, entry.compressed]
        : undefined;
    };
    let held: [number, number] | undefined;
    try {
      for (let i = 0; i < items.length; i++) {
        const range = rangeOf(items[i]);
        if (range && !(held && range[0] >= held[0] && range[0] + range[1] <= held[0] + held[1])) {
          if (held) this.cache.evict(held[0], held[0] + held[1]);
          let [start, end] = [range[0], range[0] + range[1]];
          for (let j = i + 1; j < items.length; j++) {
            const next = rangeOf(items[j]);
            if (!next) break;
            const near = next[0] < end + this.mergeGap && next[0] + next[1] + this.mergeGap > start;
            const [from, to] = [Math.min(start, next[0]), Math.max(end, next[0] + next[1])];
            if (!near || to - from > this.mergeLimit) break;
            [start, end] = [from, to];
          }
          held = [start, end - start];
          this.cache.put(start, await this.read(start, end - start));
        }
        const bytes = await this.readResource(items[i]);
        await this.put(items[i], bytes, engine);
        take?.(i, bytes);
      }
    } finally {
      this.cache.clear();
    }
  }

  async loadPage(page: number): Promise<void> {
    await this.loadResources(this.pageResources(page), { engine: true });
  }

  pageResources(page: number): number[] {
    const value = this.value;
    const pages = value?.pages;
    if (!Array.isArray(pages) || !Number.isInteger(page) || page < 0 || page >= pages.length)
      throw new RangeError('The document has no page at that index.');
    const named = new Set<string>();
    const walk = (node: unknown) => {
      if (Array.isArray(node)) for (const item of node) walk(item);
      else if (isObject(node)) {
        if (typeof node.resource === 'string') named.add(node.resource);
        for (const child of Object.values(node)) walk(child);
      }
    };
    walk(pages[page]);
    // What lies outside every page (fonts, swatches, stories) may be used by any page.
    for (const [key, child] of Object.entries(value!)) if (key !== 'pages' && key !== 'resources') walk(child);
    // In the order of their data in the file, so that `loadPage` merges its reads; a resource without an entry first.
    const position = (item: number) => this.byHash.get(this.documentResources()[item].sha256)?.dataStart ?? -1;
    return this.documentResources()
      .flatMap((resource, item) => (named.has(resource.sha256) ? [item] : []))
      .sort((a, b) => position(a) - position(b) || a - b);
  }

  notices(): Promise<PackageWireError[]> {
    return (this.noticeList ??= this.readNotices());
  }

  /** Step 9: P16, P17 and P18, which never refuse the package. */
  private async readNotices(): Promise<PackageWireError[]> {
    const notices: PackageError[] = [];
    const named = new Set(this.documentResources().map((resource) => resource.sha256));
    for (const entry of this.entryList) {
      if (entry.role === 'unknown') notices.push(new PackageError('package.unknown_entry', entry.index));
      if (entry.role === 'resource' && !named.has(entry.hash!))
        notices.push(new PackageError('package.unreferenced_resource', entry.index));
    }
    const meta = this.find('meta');
    if (!meta) notices.push(new PackageError('package.meta_ignored'));
    else {
      const agrees =
        meta.size <= PACKAGE_LIMITS.meta &&
        (await this.readEntry(meta).then(
          (bytes) => this.metaAgrees(bytes),
          () => false,
        ));
      if (!agrees) notices.push(new PackageError('package.meta_ignored', meta.index));
    }
    const thumbnail = this.find('thumbnail');
    if (thumbnail) {
      const usable =
        thumbnail.size <= PACKAGE_LIMITS.thumbnail &&
        (await this.readEntry(thumbnail).then(
          (png) => isThumbnail(png, PACKAGE_LIMITS.thumbnailSide),
          () => false,
        ));
      if (!usable) notices.push(new PackageError('package.thumbnail_ignored', thumbnail.index));
    }
    this.cache.clear();
    return notices
      .sort(
        (a, b) =>
          (a.details?.item ?? -1) - (b.details?.item ?? -1) ||
          NOTICE_ORDER.indexOf(a.code) - NOTICE_ORDER.indexOf(b.code),
      )
      .map((notice) => notice.wire());
  }

  /** P17: the generator's name and version as strings, and the document's version and times, compared as JSON. */
  private metaAgrees(bytes: Uint8Array): boolean {
    const meta = parseStrictJson(bytes);
    const document = this.value!;
    if (!isObject(meta)) return false;
    const generator = meta.generator;
    return (
      isObject(generator) &&
      typeof generator.name === 'string' &&
      typeof generator.version === 'string' &&
      // A member the document lacks compares as null, as the reference reader's `document[key]` reads it.
      Object.hasOwn(meta, 'schemaVersion') &&
      jsonEqual(meta.schemaVersion, document.version ?? null) &&
      Object.hasOwn(meta, 'createdAt') &&
      jsonEqual(meta.createdAt, document.createdAt ?? null) &&
      Object.hasOwn(meta, 'modifiedAt') &&
      jsonEqual(meta.modifiedAt, document.modifiedAt ?? null)
    );
  }

  /** Drops what only steps 1 to 7 needed: every byte read, and each entry's views of the central directory. */
  private release(): void {
    this.cache.clear();
    for (const entry of this.entryList) {
      delete entry.name;
      delete entry.centralExtra;
    }
  }
}
