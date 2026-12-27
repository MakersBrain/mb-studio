// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * A port of mb-studio-sdk's package fixture writer (`crates/mb-studio-render/tests/package_support/writer.rs` at the
 * pin `.github/studio-sdk-ref`), field by field, so that the TypeScript tests of the `.mbs` reader (story E3-17) build
 * the contract's cases byte for byte as the SDK's tests do: the seven built cases of `tests/package_contract.rs`, and
 * the packages of S7's differential test. Its deflate encoder is the SDK's own (greedy LZ77, then one fixed- or
 * dynamic-Huffman block, whichever is shorter), so no compression library is needed and the bytes never change.
 * `tests/package-differential.test.ts` holds the port to the SDK's bytes where the reference results are given.
 */
import { crc32 } from '../../../src/engine/package/crc32.js';

/** 2026-12-20 10:00:00 in MS-DOS format, the `createdAt` of the v6 fixtures. */
const DOS_TIME = 10 << 11;
const DOS_DATE = ((2026 - 1980) << 9) | (12 << 5) | 20;
/** Unix (3) in the high byte, zip specification 2.0 in the low byte. */
const MADE_BY_UNIX = (3 << 8) | 20;
/** A regular file, `rw-r--r--`. */
export const REGULAR_FILE = (0o100644 << 16) >>> 0;
/** A directory, `rwxr-xr-x`, with the MS-DOS directory bit. */
export const DIRECTORY = ((0o040755 << 16) | 0x10) >>> 0;
/** A symbolic link, `rwxrwxrwx`. */
export const SYMLINK = (0o120777 << 16) >>> 0;
export const STORED = 0;
export const DEFLATE = 8;

const encoder = new TextEncoder();
export const bytes = (text: string) => encoder.encode(text);
export const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
};

/** One entry, with every field a case may need to get wrong (writer.rs `Entry`). */
export interface ZipEntry {
  name: Uint8Array;
  /** The uncompressed bytes; the CRC-32 and the sizes come from them unless overridden. */
  data: Uint8Array;
  method: number;
  /** The compressed bytes, when they are not what `method` makes of `data`. */
  compressed?: Uint8Array;
  flags: number;
  crc?: number;
  declaredSize?: number;
  declaredCompressedSize?: number;
  localName?: Uint8Array;
  localMethod?: number;
  localFlags?: number;
  localCrc?: number;
  localSize?: number;
  localExtra: Uint8Array;
  centralExtra: Uint8Array;
  dataDescriptor: boolean;
  descriptorCrc?: number;
  external: number;
  diskStart: number;
  gapAfter: Uint8Array;
}

export function entry(name: string | Uint8Array, data: Uint8Array | string, method: number): ZipEntry {
  const nameBytes = typeof name === 'string' ? bytes(name) : name;
  return {
    name: nameBytes,
    data: typeof data === 'string' ? bytes(data) : data,
    method,
    flags: 0,
    localExtra: new Uint8Array(0),
    centralExtra: new Uint8Array(0),
    dataDescriptor: false,
    external: nameBytes.at(-1) === 0x2f ? DIRECTORY : REGULAR_FILE,
    diskStart: 0,
    gapAfter: new Uint8Array(0),
  };
}
export const stored = (name: string | Uint8Array, data: Uint8Array | string) => entry(name, data, STORED);
export const deflated = (name: string | Uint8Array, data: Uint8Array | string) => entry(name, data, DEFLATE);

const compressedBytes = (item: ZipEntry) =>
  item.compressed ?? (item.method === DEFLATE ? deflate(item.data) : item.data);

/** Archive-level fields, for the cases that break the end record (writer.rs `Archive`). */
export interface ZipArchive {
  entries: ZipEntry[];
  prefix?: Uint8Array;
  beforeDirectory?: Uint8Array;
  disk?: number;
  centralDirectoryDisk?: number;
  entriesOnDisk?: number;
  totalEntries?: number;
  zip64?: boolean;
  comment?: Uint8Array;
  trailing?: Uint8Array;
}

class Out {
  parts: Uint8Array[] = [];
  length = 0;
  push(part: Uint8Array) {
    this.parts.push(part);
    this.length += part.length;
  }
  u16(value: number) {
    this.push(Uint8Array.of(value & 0xff, (value >>> 8) & 0xff));
  }
  u32(value: number) {
    this.push(Uint8Array.of(value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff));
  }
  u64(value: number) {
    this.u32(value % 0x100000000);
    this.u32(Math.floor(value / 0x100000000));
  }
  bytes() {
    return concat(...this.parts);
  }
}

const len16 = (length: number) => {
  if (length > 0xffff) throw new RangeError('a zip field of 16 bits');
  return length;
};

/** The archive's bytes (writer.rs `Archive::build`). */
export function build(archive: ZipArchive): Uint8Array {
  const out = new Out();
  const central = new Out();
  if (archive.prefix) out.push(archive.prefix);
  for (const item of archive.entries) {
    const compressed = compressedBytes(item);
    const crc = item.crc ?? crc32(item.data);
    const size = item.declaredSize ?? item.data.length;
    const compressedSize = item.declaredCompressedSize ?? compressed.length;
    const flags = item.flags | (item.dataDescriptor ? 0x08 : 0);
    const needed = item.method === STORED ? 10 : 20;
    const offset = out.length;
    const localName = item.localName ?? item.name;
    out.u32(0x04034b50);
    out.u16(needed);
    out.u16(item.localFlags ?? flags);
    out.u16(item.localMethod ?? item.method);
    out.u16(DOS_TIME);
    out.u16(DOS_DATE);
    if (item.dataDescriptor) {
      out.u32(0);
      out.u32(0);
      out.u32(0);
    } else {
      out.u32(item.localCrc ?? crc);
      out.u32(compressedSize);
      out.u32(item.localSize ?? size);
    }
    out.u16(len16(localName.length));
    out.u16(len16(item.localExtra.length));
    out.push(localName);
    out.push(item.localExtra);
    out.push(compressed);
    if (item.dataDescriptor) {
      out.u32(0x08074b50);
      out.u32(item.descriptorCrc ?? crc);
      out.u32(compressedSize);
      out.u32(size);
    }
    out.push(item.gapAfter);

    central.u32(0x02014b50);
    central.u16(MADE_BY_UNIX);
    central.u16(needed);
    central.u16(flags);
    central.u16(item.method);
    central.u16(DOS_TIME);
    central.u16(DOS_DATE);
    central.u32(crc);
    central.u32(compressedSize);
    central.u32(size);
    central.u16(len16(item.name.length));
    central.u16(len16(item.centralExtra.length));
    central.u16(0);
    central.u16(item.diskStart);
    central.u16(0);
    central.u32(item.external);
    central.u32(offset);
    central.push(item.name);
    central.push(item.centralExtra);
  }
  if (archive.beforeDirectory) out.push(archive.beforeDirectory);
  const centralOffset = out.length;
  const centralSize = central.length;
  for (const part of central.parts) out.push(part);
  const count = archive.totalEntries ?? len16(archive.entries.length);
  const disk = archive.disk ?? 0;
  const centralDirectoryDisk = archive.centralDirectoryDisk ?? 0;
  if (archive.zip64) {
    const recordOffset = out.length;
    out.u32(0x06064b50);
    out.u64(44);
    out.u16((3 << 8) | 45);
    out.u16(45);
    out.u32(disk);
    out.u32(centralDirectoryDisk);
    out.u64(count);
    out.u64(count);
    out.u64(centralSize);
    out.u64(centralOffset);
    out.u32(0x07064b50);
    out.u32(0);
    out.u64(recordOffset);
    out.u32(1);
  }
  out.u32(0x06054b50);
  if (archive.zip64) {
    for (let i = 0; i < 4; i++) out.u16(0xffff);
    out.u32(0xffffffff);
    out.u32(0xffffffff);
  } else {
    out.u16(disk);
    out.u16(centralDirectoryDisk);
    out.u16(archive.entriesOnDisk ?? count);
    out.u16(count);
    out.u32(centralSize);
    out.u32(centralOffset);
  }
  const comment = archive.comment ?? new Uint8Array(0);
  out.u16(len16(comment.length));
  out.push(comment);
  if (archive.trailing) out.push(archive.trailing);
  return out.bytes();
}

/** `Archive::of(entries).build()`. */
export const zip = (entries: ZipEntry[]) => build({ entries });

/** An Info-ZIP extended timestamp (`UT`) and Unix owner (`ux`) extra field, as `zip` writes on Linux. */
export function infoZipExtra(): Uint8Array {
  const out = new Out();
  out.u16(0x5455);
  out.u16(5);
  out.push(Uint8Array.of(1));
  out.u32(1_797_760_800);
  out.u16(0x7875);
  out.u16(11);
  out.push(Uint8Array.of(1, 4));
  out.u32(1000);
  out.push(Uint8Array.of(4));
  out.u32(1000);
  return out.bytes();
}

/** An Info-ZIP Unicode Path extra field (`up`, 0x7075) giving `name` for an entry whose header name is `headerName`. */
export function unicodePathExtra(headerName: Uint8Array, name: Uint8Array): Uint8Array {
  const out = new Out();
  out.u16(0x7075);
  out.u16(len16(5 + name.length));
  out.push(Uint8Array.of(1));
  out.u32(crc32(headerName));
  out.push(name);
  return out.bytes();
}

const be32 = (value: number) =>
  Uint8Array.of((value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff);

/** A PNG of `width` by `height` grey pixels, all black, for the thumbnails. */
export function png(width: number, height: number): Uint8Array {
  const chunk = (kind: string, body: Uint8Array) => {
    const typed = concat(bytes(kind), body);
    return concat(be32(body.length), typed, be32(crc32(typed)));
  };
  const header = concat(be32(width), be32(height), Uint8Array.of(8, 0, 0, 0, 0));
  const pixels = new Uint8Array((width + 1) * height);
  const zlib = concat(Uint8Array.of(0x78, 0x01), deflate(pixels), be32(adler32(pixels)));
  return concat(
    Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
    chunk('IHDR', header),
    chunk('IDAT', zlib),
    chunk('IEND', new Uint8Array(0)),
  );
}

function adler32(data: Uint8Array): number {
  let a = 1;
  let b = 0;
  for (const byte of data) {
    a = (a + byte) % 65_521;
    b = (b + a) % 65_521;
  }
  return ((b << 16) | a) >>> 0;
}

const LENGTH_BASE = [
  3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258,
];
const LENGTH_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DISTANCE_BASE = [
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145,
  8193, 12289, 16385, 24577,
];
const DISTANCE_EXTRA = [
  0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13,
];
const CODE_LENGTH_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

/** A literal byte, or a match: each of length and distance as (symbol, extra bit count, extra value). */
type Token = number | { length: [number, number, number]; distance: [number, number, number] };

const lastAtMost = (bases: number[], value: number) => {
  for (let i = bases.length - 1; i >= 0; i--) if (bases[i] <= value) return i;
  throw new RangeError('no code');
};

/** Greedy LZ77 over a 32 KiB window, checking the last 32 positions that start with the same three bytes. */
function tokens(data: Uint8Array): Token[] {
  const WINDOW = 32_768;
  const MAX_MATCH = 258;
  const CANDIDATES = 32;
  const out: Token[] = [];
  const chains = new Map<number, number[]>();
  let position = 0;
  while (position < data.length) {
    let bestLength = 0;
    let bestDistance = 0;
    if (position + 3 <= data.length) {
      const key = (data[position] << 16) | (data[position + 1] << 8) | data[position + 2];
      const chain = chains.get(key);
      if (chain) {
        for (let c = chain.length - 1, taken = 0; c >= 0 && taken < CANDIDATES; c--, taken++) {
          const start = chain[c];
          const distance = position - start;
          if (distance > WINDOW) break;
          const limit = Math.min(MAX_MATCH, data.length - position);
          let length = 0;
          while (length < limit && data[start + length] === data[position + length]) length++;
          if (length > bestLength) {
            bestLength = length;
            bestDistance = distance;
          }
        }
        chain.push(position);
      } else chains.set(key, [position]);
    }
    if (bestLength >= 3) {
      const l = lastAtMost(LENGTH_BASE, bestLength);
      const d = lastAtMost(DISTANCE_BASE, bestDistance);
      out.push({
        length: [257 + l, LENGTH_EXTRA[l], bestLength - LENGTH_BASE[l]],
        distance: [d, DISTANCE_EXTRA[d], bestDistance - DISTANCE_BASE[d]],
      });
      position += bestLength;
    } else {
      out.push(data[position]);
      position += 1;
    }
  }
  return out;
}

/** Raw deflate (RFC 1951) in one final block: the fixed or the dynamic Huffman encoding, whichever is shorter. */
export function deflate(data: Uint8Array): Uint8Array {
  const list = tokens(data);
  const fixed = fixedBlock(list);
  const dynamic = dynamicBlock(list);
  return dynamic && dynamic.length < fixed.length ? dynamic : fixed;
}

function fixedBlock(list: Token[]): Uint8Array {
  const literal = new Array<number>(288).fill(8, 0, 144).fill(9, 144, 256).fill(7, 256, 280).fill(8, 280, 288);
  const bits = new BitWriter();
  bits.put(1, 1);
  bits.put(1, 2);
  writeTokens(bits, list, canonical(literal), canonical(new Array<number>(30).fill(5)));
  return bits.finish();
}

/** At least two used symbols, so that the code is complete: the first unused ones are given a count of 1. */
function completeCode(freq: number[]) {
  for (let symbol = 0; symbol < freq.length; symbol++) {
    if (freq.filter((f) => f > 0).length >= 2) break;
    if (freq[symbol] === 0) freq[symbol] = 1;
  }
}

function dynamicBlock(list: Token[]): Uint8Array | undefined {
  const literalFreq = new Array<number>(286).fill(0);
  const distanceFreq = new Array<number>(30).fill(0);
  literalFreq[256] = 1;
  for (const token of list) {
    if (typeof token === 'number') literalFreq[token]++;
    else {
      literalFreq[token.length[0]]++;
      distanceFreq[token.distance[0]]++;
    }
  }
  completeCode(literalFreq);
  completeCode(distanceFreq);
  const literal = codeLengths(literalFreq, 15);
  const distance = codeLengths(distanceFreq, 15);
  if (!literal || !distance) return undefined;
  const lastUsed = (lengths: number[]) => {
    for (let i = lengths.length - 1; i >= 0; i--) if (lengths[i] > 0) return i;
    return 0;
  };
  const literalCount = Math.max(257, lastUsed(literal) + 1);
  const distanceCount = Math.max(1, lastUsed(distance) + 1);
  const all = [...literal.slice(0, literalCount), ...distance.slice(0, distanceCount)];
  const lengthsCode: [number, number, number][] = [];
  for (let i = 0; i < all.length;) {
    let run = 0;
    while (i + run < all.length && all[i + run] === all[i]) run++;
    if (all[i] === 0 && run >= 11) {
      run = Math.min(run, 138);
      lengthsCode.push([18, 7, run - 11]);
      i += run;
    } else if (all[i] === 0 && run >= 3) {
      run = Math.min(run, 10);
      lengthsCode.push([17, 3, run - 3]);
      i += run;
    } else {
      lengthsCode.push([all[i], 0, 0]);
      i += 1;
    }
  }
  const codeFreq = new Array<number>(19).fill(0);
  for (const [symbol] of lengthsCode) codeFreq[symbol]++;
  completeCode(codeFreq);
  const codeLengthsOfCode = codeLengths(codeFreq, 7);
  if (!codeLengthsOfCode) return undefined;
  let codeCount = 0;
  for (let i = CODE_LENGTH_ORDER.length - 1; i >= 0; i--)
    if (codeLengthsOfCode[CODE_LENGTH_ORDER[i]] > 0) {
      codeCount = i;
      break;
    }
  codeCount = Math.max(4, codeCount + 1);

  const bits = new BitWriter();
  bits.put(1, 1);
  bits.put(2, 2);
  bits.put(literalCount - 257, 5);
  bits.put(distanceCount - 1, 5);
  bits.put(codeCount - 4, 4);
  for (const symbol of CODE_LENGTH_ORDER.slice(0, codeCount)) bits.put(codeLengthsOfCode[symbol], 3);
  const codeCodes = canonical(codeLengthsOfCode);
  for (const [symbol, extraBits, extra] of lengthsCode) {
    const [code, length] = codeCodes[symbol];
    bits.putCode(code, length);
    bits.put(extra, extraBits);
  }
  writeTokens(bits, list, canonical(literal), canonical(distance));
  return bits.finish();
}

function writeTokens(bits: BitWriter, list: Token[], literal: [number, number][], distance: [number, number][]) {
  for (const token of list) {
    if (typeof token === 'number') {
      const [code, length] = literal[token];
      bits.putCode(code, length);
    } else {
      const [symbol, extraBits, extra] = token.length;
      const [code, length] = literal[symbol];
      bits.putCode(code, length);
      bits.put(extra, extraBits);
      const [dSymbol, dExtraBits, dExtra] = token.distance;
      const [dCode, dLength] = distance[dSymbol];
      bits.putCode(dCode, dLength);
      bits.put(dExtra, dExtraBits);
    }
  }
  const [code, length] = literal[256];
  bits.putCode(code, length);
}

/**
 * Huffman code lengths for `freq`, or undefined when a code would be longer than `maxBits`. Nodes merge smallest
 * count first, ties by node number, as the SDK's `BinaryHeap` of `Reverse((count, node, symbol))` does.
 */
function codeLengths(freq: number[], maxBits: number): number[] | undefined {
  const parent: number[] = [];
  const heap: [count: number, node: number][] = [];
  const leaves: number[] = [];
  freq.forEach((f, symbol) => {
    if (f > 0) {
      heap.push([f, parent.length]);
      parent.push(-1);
      leaves.push(symbol);
    }
  });
  const popMin = () => {
    let best = 0;
    for (let i = 1; i < heap.length; i++)
      if (heap[i][0] < heap[best][0] || (heap[i][0] === heap[best][0] && heap[i][1] < heap[best][1])) best = i;
    return heap.splice(best, 1)[0];
  };
  while (heap.length > 1) {
    const [fa, a] = popMin();
    const [fb, b] = popMin();
    const node = parent.length;
    parent.push(-1);
    parent[a] = node;
    parent[b] = node;
    heap.push([fa + fb, node]);
  }
  const lengths = new Array<number>(freq.length).fill(0);
  for (let leaf = 0; leaf < leaves.length; leaf++) {
    let depth = 0;
    for (let node = leaf; parent[node] !== -1; node = parent[node]) depth++;
    if (depth > maxBits) return undefined;
    lengths[leaves[leaf]] = depth;
  }
  return lengths;
}

/** Canonical Huffman codes (RFC 1951, 3.2.2) from code lengths, as (code, length). */
function canonical(lengths: number[]): [number, number][] {
  const count = new Array<number>(16).fill(0);
  for (const length of lengths) count[length]++;
  count[0] = 0;
  const next = new Array<number>(16).fill(0);
  let code = 0;
  for (let bits = 1; bits < 16; bits++) {
    code = (code + count[bits - 1]) << 1;
    next[bits] = code;
  }
  return lengths.map((length) => (length === 0 ? [0, 0] : [next[length]++, length]));
}

class BitWriter {
  private out: number[] = [];
  private buffer = 0;
  private count = 0;
  /** `count` bits of `value`, least significant first. */
  put(value: number, count: number) {
    for (let bit = 0; bit < count; bit++) {
      this.buffer |= ((value >>> bit) & 1) << this.count;
      if (++this.count === 8) {
        this.out.push(this.buffer);
        this.buffer = 0;
        this.count = 0;
      }
    }
  }
  /** A Huffman code, most significant bit first. */
  putCode(code: number, length: number) {
    for (let bit = length - 1; bit >= 0; bit--) this.put((code >>> bit) & 1, 1);
  }
  finish(): Uint8Array {
    if (this.count > 0) this.out.push(this.buffer);
    return Uint8Array.from(this.out);
  }
}
