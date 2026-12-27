// SPDX-License-Identifier: AGPL-3.0-or-later
/** The zip fields and names the `.mbs` reader checks (mb-studio-sdk `schema/studio-package.md`), from spike S7. */
import type { PackageEntryRole } from './reader.js';

export const u16 = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8);
export const u32 = (b: Uint8Array, at: number) =>
  (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24)) >>> 0;

export function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

export const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** Names of up to this many bytes are keyed by their bytes; longer names by their SHA-256. */
const SHORT_NAME = 256;

/**
 * P8's set of names. Each name is keyed by a short string whatever its length: a name of up to 256 bytes by its bytes
 * read as Latin-1, a longer one by its SHA-256. The spike keyed each name by `name.join(',')`, four bytes of string per
 * name byte, and 1,004 names of 65,535 bytes grew memory by 282 MB. The hash must be one that no package can collide:
 * with FNV-1a and a byte comparison within each bucket, 1,004 names of 65,535 bytes built to share one hash took 55 s
 * to refuse (the review of E3-17).
 */
export class NameSet {
  private readonly known = new Set<string>();
  /** Adds `name`; false when an equal name is in the set already. Keeps no reference to `name`. */
  async add(name: Uint8Array): Promise<boolean> {
    const key = name.length <= SHORT_NAME ? `n${String.fromCharCode(...name)}` : `h${await sha256Hex(name)}`;
    if (this.known.has(key)) return false;
    this.known.add(key);
    return true;
  }
  /** The keys, for tests. */
  keys(): string[] {
    return [...this.known];
  }
}

const RESOURCE_NAME = /^resources\/([0-9a-f]{64})$/;
/** An entry's role, and a resource entry's SHA-256. The name's bytes are read as Latin-1, so only ASCII matches. */
export function roleOf(name: Uint8Array): { role: PackageEntryRole; hash?: string } {
  // No defined name is longer than 74 bytes, so a longer one is never decoded.
  if (name.length > 80) return { role: 'unknown' };
  const text = String.fromCharCode(...name);
  if (text === 'mimetype') return { role: 'mimetype' };
  if (text === 'document.json') return { role: 'document' };
  if (text === 'meta.json') return { role: 'meta' };
  if (text === 'thumbnail.png') return { role: 'thumbnail' };
  const match = RESOURCE_NAME.exec(text);
  return match ? { role: 'resource', hash: match[1] } : { role: 'unknown' };
}

/** P6: empty, absolute, `\`, `:`, NUL or `..` anywhere. */
export function unsafeName(name: Uint8Array): boolean {
  if (name.length === 0 || name[0] === 0x2f) return true;
  for (let i = 0; i < name.length; i++) {
    const byte = name[i];
    if (byte === 0x5c || byte === 0x3a || byte === 0) return true;
    if (byte === 0x2e && name[i + 1] === 0x2e) return true;
  }
  return false;
}

/**
 * P6: an Info-ZIP Unicode Path field (0x7075) whose name differs from the header name. The extra field is a run of
 * records (ID, length, data); a record that runs past the end ends the walk.
 */
export function renames(extra: Uint8Array, name: Uint8Array): boolean {
  let at = 0;
  while (at + 4 <= extra.length) {
    const id = u16(extra, at);
    const length = u16(extra, at + 2);
    if (at + 4 + length > extra.length) return false;
    if (id === 0x7075) {
      // Version (1 byte), CRC-32 of the header name (4 bytes), the name.
      const data = extra.subarray(at + 4, at + 4 + length);
      if (data.length < 5 || !equalBytes(data.subarray(5), name)) return true;
    }
    at += 4 + length;
  }
  return false;
}

/** P7: made on Unix, with the file type of a symbolic link. */
export const isSymlink = (madeBy: number, external: number) =>
  madeBy >> 8 === 3 && ((external >>> 16) & 0o170000) === 0o120000;

/** The flag bits P9 compares: encrypted (0), data descriptor (3), strong encryption (6). */
export const COMPARED_FLAGS = 0x49;

/** P18: a PNG signature, then an `IHDR` chunk whose width and height are 1 to `side` pixels. */
export function isThumbnail(png: Uint8Array, side: number): boolean {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52];
  if (png.length < 24 || signature.some((byte, i) => png[i] !== byte)) return false;
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const [width, height] = [view.getUint32(16), view.getUint32(20)];
  return width >= 1 && width <= side && height >= 1 && height <= side;
}

/** The lowercase hexadecimal SHA-256 of `data`. */
export async function sha256Hex(data: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data as Uint8Array<ArrayBuffer>));
  let hex = '';
  for (const byte of digest) hex += byte.toString(16).padStart(2, '0');
  return hex;
}
