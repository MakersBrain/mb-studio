// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * A small zip writer and the matching central-directory reader (story E3-18, task 3), S7's own code and no library:
 * fflate's streaming `Zip` writes general-purpose bit 3 in every local header and clears it in the central directory,
 * which P9 of mb-studio-sdk's `schema/studio-package.md` refuses, and its `zipSync` needs every entry in memory (S7,
 * "Options rejected"). The `.mbs` package writer (`engine/package/writer.ts`) is built on it, and E5's formats that
 * write several files reuse it (E5-13 to E5-15).
 *
 * - `writeZip` takes entries in and gives a `Blob` out: for each entry a new local header, then its data, stored or
 *   deflated with `CompressionStream('deflate-raw')`, then the central directory and the end record, all new header
 *   bytes but the data. A stored `Blob` whose CRC-32 the caller gives is copied without being read, so a save reuses
 *   slices of the file it opened and a 500 MB archive is never one buffer. It writes no data descriptor, no extra
 *   field, no comment and no ZIP64, and refuses an archive that would need ZIP64.
 * - `readZipDirectory` reads what `writeZip` writes, and any zip within the same subset: the end record, the central
 *   directory and each entry's local header, through ranges of a source (`size`, `read(offset, length)`, the package
 *   reader's `PackageSource`), and `readZipEntry` one entry's data, inflated and held to its CRC-32. It refuses with a
 *   `ZipFormatError` whose message quotes nothing of the archive. It is not the `.mbs` reader, which checks every rule
 *   of the package contract in the contract's order with the contract's codes (`engine/package/reader.ts`).
 */
import { crc32 } from './crc32.js';

/** One entry to write. */
export interface ZipEntryInput {
  /** The entry's name. A name outside ASCII is written as UTF-8 with general-purpose bit 11 set. */
  readonly name: string;
  /** The entry's bytes, uncompressed. */
  readonly data: Blob | Uint8Array;
  /**
   * `store` (the default) or `deflate`. A deflated entry is stored instead when deflating does not make it smaller,
   * or makes it more than `maxRatio` times smaller.
   */
  readonly compression?: 'store' | 'deflate';
  /**
   * For a deflated entry, the raw deflate of `data` when the caller has made it already (to know the archive's size
   * before writing it, `zipArchiveSize`): used in place of deflating `data` again, under the same rule.
   */
  readonly deflated?: Uint8Array;
  /**
   * The CRC-32 of `data`, which the caller has checked. A stored entry with it is copied without being read; without
   * it the writer reads the bytes and computes it.
   */
  readonly crc32?: number;
}

export interface ZipWriteOptions {
  /**
   * The largest ratio of an entry's size to its deflated size: an entry that would deflate more is stored. Zip has no
   * such limit (the default, `Infinity`); a `.mbs` package's is 100 (P10 and P19).
   */
  readonly maxRatio?: number;
  /** The time written in every header, in UTC, clamped to what a DOS date holds. Default 1980-01-01 00:00:00. */
  readonly modified?: Date;
  /** The deflater, raw deflate without a header. Default `CompressionStream('deflate-raw')`. */
  readonly deflate?: (data: Uint8Array) => Promise<Uint8Array>;
  /** The media type of the `Blob`. */
  readonly type?: string;
}

/** An entry as written. */
export interface ZipWrittenEntry {
  readonly name: string;
  /** 0, stored, or 8, deflated. */
  readonly method: 0 | 8;
  readonly crc32: number;
  readonly compressedSize: number;
  readonly size: number;
  readonly localOffset: number;
  /** Where the entry's data starts in the archive, after its local header. */
  readonly dataOffset: number;
}

export interface WrittenZip {
  readonly blob: Blob;
  readonly entries: ZipWrittenEntry[];
}

/** The most a field without ZIP64 holds. */
const MAX_U32 = 0xffffffff;
const MAX_U16 = 0xffff;
/** Unix (3) in the high byte, zip specification 2.0 in the low byte, as mb-studio-sdk's fixture writer marks them. */
const MADE_BY_UNIX = (3 << 8) | 20;
/** A regular file, `rw-r--r--`. */
const REGULAR_FILE = (0o100644 << 16) >>> 0;
/** General-purpose bit 11: the name is UTF-8. */
const UTF8_NAME = 0x0800;

const encoder = new TextEncoder();

/** Raw deflate (RFC 1951) with the browser's, or Node's, `CompressionStream`. */
export async function deflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** The bytes of `data`, read once. */
const bytesOf = async (data: Blob | Uint8Array): Promise<Uint8Array> =>
  data instanceof Uint8Array ? data : new Uint8Array(await data.arrayBuffer());

const sizeOf = (data: Blob | Uint8Array) => (data instanceof Uint8Array ? data.byteLength : data.size);

/** A date and time in MS-DOS format, in UTC: from 1980-01-01 00:00:00 to 2107-12-31 23:59:58, two-second steps. */
export function dosDateTime(date: Date): { date: number; time: number } {
  const ms = Math.min(Math.max(date.getTime(), Date.UTC(1980, 0, 1)), Date.UTC(2107, 11, 31, 23, 59, 58));
  const at = Number.isFinite(ms) ? new Date(ms) : new Date(Date.UTC(1980, 0, 1));
  return {
    date: ((at.getUTCFullYear() - 1980) << 9) | ((at.getUTCMonth() + 1) << 5) | at.getUTCDate(),
    time: (at.getUTCHours() << 11) | (at.getUTCMinutes() << 5) | (at.getUTCSeconds() >> 1),
  };
}

/**
 * Whether `writeZip` writes an entry of `size` bytes with `compression: 'deflate'` deflated, when deflate makes it
 * `deflatedSize` bytes: only when that is smaller, and no more than `maxRatio` times smaller.
 */
export function writesDeflated(size: number, deflatedSize: number, maxRatio = Infinity): boolean {
  return deflatedSize < size && size <= maxRatio * deflatedSize;
}

/**
 * The size of the archive `writeZip` writes for entries of these names and sizes as written (the data's size, or its
 * deflated size where `writesDeflated`): a local header and a central-directory record per entry, and the end record.
 */
export function zipArchiveSize(entries: readonly { readonly name: string; readonly compressedSize: number }[]): number {
  let size = 22;
  for (const entry of entries) size += 30 + 46 + 2 * encoder.encode(entry.name).length + entry.compressedSize;
  return size;
}

/**
 * Writes `entries`, in their order, as one zip `Blob`. Each entry's data is either its `Blob` or bytes as given (a
 * stored entry with `crc32`), or new bytes (a deflated entry); the headers are new. Throws a `RangeError` for an
 * archive that would need ZIP64 (65,535 entries or more, as an end record holding 65,535 marks ZIP64, or a size or
 * offset of 4 GiB or more) and for a name longer than 65,535 bytes.
 */
export async function writeZip(entries: readonly ZipEntryInput[], options: ZipWriteOptions = {}): Promise<WrittenZip> {
  // 0xFFFF in the end record's counts means "see the ZIP64 record", which readZipDirectory and P3 refuse.
  if (entries.length >= MAX_U16) throw new RangeError('A zip archive without ZIP64 holds at most 65,534 entries.');
  const { date, time } = dosDateTime(options.modified ?? new Date(Date.UTC(1980, 0, 1)));
  const maxRatio = options.maxRatio ?? Infinity;
  const deflate = options.deflate ?? deflateRaw;
  const parts: (Blob | Uint8Array)[] = [];
  const central: Uint8Array[] = [];
  const written: ZipWrittenEntry[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = encoder.encode(entry.name);
    if (name.length > MAX_U16) throw new RangeError('A zip entry name is at most 65,535 bytes.');
    const flags = /^[\x20-\x7e]*$/.test(entry.name) ? 0 : UTF8_NAME;
    let method: 0 | 8 = 0;
    let data: Blob | Uint8Array = entry.data;
    let crc = entry.crc32;
    const size = sizeOf(entry.data);
    if (entry.compression === 'deflate') {
      const bytes = await bytesOf(entry.data);
      crc ??= crc32(bytes);
      const deflated = entry.deflated ?? (await deflate(bytes));
      // Stored when deflate does not pay, or would beat the ratio a reader allows.
      if (writesDeflated(size, deflated.length, maxRatio)) {
        method = 8;
        data = deflated;
      } else data = bytes;
    } else if (crc === undefined) {
      const bytes = await bytesOf(entry.data);
      crc = crc32(bytes);
      data = bytes;
    }
    const compressed = sizeOf(data);
    if (size >= MAX_U32 || compressed >= MAX_U32 || offset >= MAX_U32)
      throw new RangeError('A zip archive without ZIP64 holds less than 4 GiB.');
    const version = method === 8 ? 20 : 10;
    const local = new Uint8Array(30 + name.length);
    const l = new DataView(local.buffer);
    l.setUint32(0, 0x04034b50, true);
    l.setUint16(4, version, true);
    l.setUint16(6, flags, true);
    l.setUint16(8, method, true);
    l.setUint16(10, time, true);
    l.setUint16(12, date, true);
    l.setUint32(14, crc, true);
    l.setUint32(18, compressed, true);
    l.setUint32(22, size, true);
    l.setUint16(26, name.length, true);
    local.set(name, 30);
    const header = new Uint8Array(46 + name.length);
    const c = new DataView(header.buffer);
    c.setUint32(0, 0x02014b50, true);
    c.setUint16(4, MADE_BY_UNIX, true);
    c.setUint16(6, version, true);
    c.setUint16(8, flags, true);
    c.setUint16(10, method, true);
    c.setUint16(12, time, true);
    c.setUint16(14, date, true);
    c.setUint32(16, crc, true);
    c.setUint32(20, compressed, true);
    c.setUint32(24, size, true);
    c.setUint16(28, name.length, true);
    c.setUint32(38, REGULAR_FILE, true);
    c.setUint32(42, offset, true);
    header.set(name, 46);
    written.push({
      name: entry.name,
      method,
      crc32: crc,
      compressedSize: compressed,
      size,
      localOffset: offset,
      dataOffset: offset + local.length,
    });
    parts.push(local, data);
    central.push(header);
    offset += local.length + compressed;
  }
  const directorySize = central.reduce((sum, header) => sum + header.length, 0);
  if (offset >= MAX_U32 || offset + directorySize >= MAX_U32)
    throw new RangeError('A zip archive without ZIP64 holds less than 4 GiB.');
  const end = new Uint8Array(22);
  const e = new DataView(end.buffer);
  e.setUint32(0, 0x06054b50, true);
  e.setUint16(8, entries.length, true);
  e.setUint16(10, entries.length, true);
  e.setUint32(12, directorySize, true);
  e.setUint32(16, offset, true);
  const blob = new Blob([...parts, ...central, end] as BlobPart[], options.type ? { type: options.type } : {});
  return { blob, entries: written };
}

/** Where `readZipDirectory` reads from: the package reader's `PackageSource` is one. */
export interface ZipSource {
  readonly size: number;
  read(offset: number, length: number): Promise<Uint8Array>;
}

/** A source over a `Blob` or bytes. */
export function zipSource(data: Blob | Uint8Array): ZipSource {
  return data instanceof Uint8Array
    ? { size: data.byteLength, read: async (offset, length) => data.subarray(offset, offset + length) }
    : {
        size: data.size,
        read: async (offset, length) => new Uint8Array(await data.slice(offset, offset + length).arrayBuffer()),
      };
}

/** One entry of a zip archive, from its central directory and local header. */
export interface ZipDirectoryEntry {
  /** The name's bytes, as the header holds them. */
  readonly nameBytes: Uint8Array;
  /** The name read as UTF-8, with U+FFFD for bytes that are not. */
  readonly name: string;
  readonly method: number;
  readonly flags: number;
  readonly crc32: number;
  readonly compressedSize: number;
  readonly size: number;
  readonly localOffset: number;
  /** Where the entry's data starts, after its local header. */
  readonly dataOffset: number;
}

/** A zip archive outside what `readZipDirectory` reads. The message names the kind of fault, never the archive's bytes. */
export class ZipFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ZipFormatError';
  }
}

const u16 = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8);
const u32 = (b: Uint8Array, at: number) => (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24)) >>> 0;
const decoder = new TextDecoder();

async function readExactly(source: ZipSource, offset: number, length: number): Promise<Uint8Array> {
  if (offset < 0 || length < 0 || offset + length > source.size)
    throw new ZipFormatError('The zip archive ends before a record it declares.');
  const bytes = await source.read(offset, length);
  if (bytes.length !== length) throw new RangeError('The zip source returned fewer bytes than it was asked for.');
  return bytes;
}

/**
 * The entries of a zip archive, in central-directory order: the end record (searched from the end, over at most the
 * last 22 + 65,535 bytes), the central directory and each entry's local header. Refuses, with a `ZipFormatError`, an
 * archive split over disks, one with ZIP64 or encryption, records that run past their place, and a local header whose
 * name, method or sizes differ from the central directory's.
 */
export async function readZipDirectory(source: ZipSource): Promise<ZipDirectoryEntry[]> {
  const size = source.size;
  if (size < 22) throw new ZipFormatError('The file is too short to be a zip archive.');
  const search = Math.min(size, 22 + MAX_U16);
  const tail = await readExactly(source, size - search, search);
  let end = -1;
  for (let at = search - 22; at >= 0; at--)
    if (u32(tail, at) === 0x06054b50 && at + 22 + u16(tail, at + 20) === search) {
      end = at;
      break;
    }
  if (end < 0) throw new ZipFormatError('The file has no zip end record.');
  const [disk, directoryDisk, onDisk, total] = [4, 6, 8, 10].map((at) => u16(tail, end + at));
  const [directorySize, directoryOffset] = [u32(tail, end + 12), u32(tail, end + 16)];
  if (
    (end >= 20 && u32(tail, end - 20) === 0x07064b50) ||
    [disk, directoryDisk, onDisk, total].includes(MAX_U16) ||
    [directorySize, directoryOffset].includes(MAX_U32)
  )
    throw new ZipFormatError('The zip archive uses ZIP64.');
  if (disk !== 0 || directoryDisk !== 0 || onDisk !== total)
    throw new ZipFormatError('The zip archive is split across disks.');
  if (directoryOffset + directorySize !== size - search + end)
    throw new ZipFormatError('The zip central directory is not where the end record says.');
  const directory = await readExactly(source, directoryOffset, directorySize);
  const entries: ZipDirectoryEntry[] = [];
  let at = 0;
  for (let index = 0; index < total; index++) {
    if (at + 46 > directory.length || u32(directory, at) !== 0x02014b50)
      throw new ZipFormatError('The zip central directory holds fewer entries than it declares.');
    const nameLength = u16(directory, at + 28);
    const next = at + 46 + nameLength + u16(directory, at + 30) + u16(directory, at + 32);
    if (next > directory.length) throw new ZipFormatError('A zip central-directory record runs past the directory.');
    const flags = u16(directory, at + 8);
    if (flags & 0x41) throw new ZipFormatError('The zip archive has an encrypted entry.');
    const nameBytes = directory.slice(at + 46, at + 46 + nameLength);
    const entry = {
      nameBytes,
      name: decoder.decode(nameBytes),
      method: u16(directory, at + 10),
      flags,
      crc32: u32(directory, at + 16),
      compressedSize: u32(directory, at + 20),
      size: u32(directory, at + 24),
      localOffset: u32(directory, at + 42),
    };
    if (u16(directory, at + 34) !== 0) throw new ZipFormatError('The zip archive is split across disks.');
    if ([entry.compressedSize, entry.size, entry.localOffset].includes(MAX_U32))
      throw new ZipFormatError('The zip archive uses ZIP64.');
    const local = await readExactly(source, entry.localOffset, Math.min(30, directoryOffset - entry.localOffset));
    if (local.length < 30 || u32(local, 0) !== 0x04034b50)
      throw new ZipFormatError('A zip local header is not where the central directory says.');
    const dataOffset = entry.localOffset + 30 + u16(local, 26) + u16(local, 28);
    const localName = await readExactly(source, entry.localOffset + 30, u16(local, 26));
    const described = !(u16(local, 6) & 0x08);
    if (
      u16(local, 8) !== entry.method ||
      localName.length !== nameBytes.length ||
      localName.some((byte, i) => byte !== nameBytes[i]) ||
      (described && (u32(local, 14) !== entry.crc32 || u32(local, 18) !== entry.compressedSize)) ||
      (described && u32(local, 22) !== entry.size)
    )
      throw new ZipFormatError('A zip local header differs from the central directory.');
    if (dataOffset + entry.compressedSize > directoryOffset)
      throw new ZipFormatError('A zip entry runs into the central directory.');
    entries.push({ ...entry, dataOffset });
    at = next;
  }
  if (at !== directory.length) throw new ZipFormatError('The zip central directory holds more than it declares.');
  return entries;
}

export interface ZipReadOptions {
  /** The largest size of an entry's data, uncompressed, that the caller takes. Default no limit. */
  readonly maxSize?: number;
  /** The largest ratio of a deflated entry's declared size to its compressed size. Default no limit. */
  readonly maxRatio?: number;
}

/**
 * One entry's data: stored, or inflated with `DecompressionStream('deflate-raw')` up to its declared size, then held
 * to its size and CRC-32. Refuses another method, data of another size or CRC-32, and a stream that cannot be read,
 * with a `ZipFormatError`; and, before reading anything, an entry whose declared size is over `maxSize`, or deflated
 * more than `maxRatio` times. It never allocates the declared size up front: the output grows as the stream gives
 * it, so an entry that declares 4 GiB over a few bytes of stream costs what the stream inflates to.
 */
export async function readZipEntry(
  source: ZipSource,
  entry: ZipDirectoryEntry,
  options: ZipReadOptions = {},
): Promise<Uint8Array> {
  // A stored entry's data is its compressed bytes, whatever size it declares.
  const largest = entry.method === 0 ? Math.max(entry.size, entry.compressedSize) : entry.size;
  if (largest > (options.maxSize ?? Infinity)) throw new ZipFormatError('A zip entry is larger than the reader takes.');
  if (entry.method === 8 && entry.size > (options.maxRatio ?? Infinity) * entry.compressedSize)
    throw new ZipFormatError('A zip entry is deflated more than the reader takes.');
  if (entry.method !== 0 && entry.method !== 8)
    throw new ZipFormatError('A zip entry uses a compression method other than stored or deflate.');
  const raw = await readExactly(source, entry.dataOffset, entry.compressedSize);
  const data = entry.method === 0 ? raw : await inflateBounded(raw, entry.size);
  if (data.length !== entry.size) throw new ZipFormatError("A zip entry's data is not its declared size.");
  if (crc32(data) !== entry.crc32) throw new ZipFormatError("A zip entry's data does not match its CRC-32.");
  return data;
}

/** Inflates `raw`, keeping the output's chunks as they come and refusing any output past `size` bytes. */
async function inflateBounded(raw: Uint8Array, size: number): Promise<Uint8Array> {
  const reader = new Blob([raw as Uint8Array<ArrayBuffer>])
    .stream()
    .pipeThrough(new DecompressionStream('deflate-raw'))
    .getReader();
  const chunks: Uint8Array[] = [];
  let produced = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (produced + value.length > size) {
        await reader.cancel().catch(() => undefined);
        throw new ZipFormatError("A zip entry's data is not its declared size.");
      }
      chunks.push(value);
      produced += value.length;
    }
  } catch (error) {
    if (error instanceof ZipFormatError) throw error;
    throw new ZipFormatError('A zip entry holds a deflate stream that cannot be read.');
  }
  if (chunks.length === 1) return chunks[0];
  const out = new Uint8Array(produced);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}
