// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The `.mbs` package writer (story E3-18): P19 of mb-studio-sdk `schema/studio-package.md` at the pin
 * `.github/studio-sdk-ref`, from spike S7 (`spikes/s7/src/package-writer.ts`), on the generic zip writer of
 * `engine/zip/archive.ts`. It runs where the reader runs, in the engine worker.
 *
 * It writes, in this order: `mimetype` (the 38 bytes of P12, stored), `document.json` (the canonical bytes of E3-16,
 * `model/canonical.ts`, without `dataBase64`), `meta.json` (P17: the generator, `schemaVersion` and the document's
 * times), `thumbnail.png` when the caller gives one (E3-29, stored), then one `resources/<sha256>` per resource in hash
 * order, stored. `document.json` and `meta.json` are deflated with `CompressionStream('deflate-raw')`, but stored where
 * deflate would make them more than 100 times smaller, so that no package of its own breaks P10's ratio, or where
 * deflate does not make them smaller.
 *
 * The package is a `Blob` of new header bytes and the entries' data: a resource unchanged since the package was
 * opened is a slice of the opened file, copied without being read again, with its CRC-32 from the central directory
 * (`openedPackageResources`), so a 500 MB package is never one buffer. A slice is copied unread only when this session
 * has checked its CRC-32 and SHA-256 (the reader's `PackageEntry.checked`: read at open, by a page, or by E3-23's
 * background copy); any other resource is read and checked first, so a corrupt source never becomes a saved package
 * that Studio would then refuse (P19). Every resource is resolved and checked before anything is built, so a save that
 * fails writes nothing.
 *
 * Where each resource's bytes come from is the caller's `PackageResourceSources`: `openedPackageResources` for the
 * package the document was opened from, and E3-19's blob store, which gives a `Blob` by SHA-256 (checked here when it
 * is read) or `CheckedResourceBytes` (copied unread, for bytes the store has checked). A resource that no source gives
 * is written from its `dataBase64`, as a document read from a flat file holds it.
 *
 * It rejects with the reader's `PackageError` when a slice of the opened file fails its check (the refusal the reader
 * gives for it: `package.crc_mismatch`, `package.resource_hash`, and the others of step 8), with the `EngineError`s of
 * `PACKAGE_WRITE_ERRORS` when a resource has no bytes or bytes that do not match it, and with the contract's refusals
 * of P10 (`package.entry_too_large`, `package.too_many_entries`, `package.total_too_large`, `package.too_large`) for a
 * package the reader would refuse for its size. A thumbnail outside P18 is a `RangeError`, a mistake of the caller.
 */
import { canonicalDocumentJson, canonicalJson } from '../../model/canonical.js';
import type { Resource, StudioDocument } from '../../model/generated.js';
import type { EngineError } from '../engine.js';
import { writeZip, type ZipEntryInput, type ZipWrittenEntry } from '../zip/archive.js';
import { crc32 } from '../zip/crc32.js';
import { PackageError } from './errors.js';
import { PACKAGE_LIMITS, PACKAGE_MIMETYPE, type OpenedPackage } from './reader.js';
import type { BlobPackageSource } from './source.js';
import { isThumbnail, sha256Hex } from './zip.js';

/** `meta.json`'s `generator.name` (P17). */
export const PACKAGE_GENERATOR_NAME = 'MakersBrain Studio';

/**
 * The writer's own refusals: a resource with no bytes to write, and bytes that do not match the resource's SHA-256 or
 * `byteLength`. They are the flat file writer's codes and messages (`formats/flat-file.ts`, `FLAT_FILE_ERRORS`), which
 * the layer rules keep this module from importing; `tests/package-writer.test.ts` holds them equal.
 */
export const PACKAGE_WRITE_ERRORS = {
  'format.resource_data_missing': 'A resource of the design has no bytes to write.',
  'format.resource_data_mismatch': "A resource's bytes do not match its SHA-256 or byte length.",
} as const satisfies Record<string, string>;
export type PackageWriteErrorCode = keyof typeof PACKAGE_WRITE_ERRORS;

const writeError = (code: PackageWriteErrorCode): EngineError => ({
  version: 1,
  code,
  message: PACKAGE_WRITE_ERRORS[code],
});

/** A resource's bytes whose CRC-32 and SHA-256 this session has checked: the writer copies them without reading. */
export interface CheckedResourceBytes {
  /** The bytes: a slice of the opened file, a blob the blob store checked, or bytes in memory. */
  readonly data: Blob | Uint8Array;
  /** The CRC-32 of `data`, as checked. */
  readonly crc32: number;
}

/**
 * Where the writer takes one resource's bytes from: a `Blob` or bytes, which the writer reads once and holds to the
 * resource's SHA-256 and `byteLength` before it computes their CRC-32 (E3-19's blob store, or bytes in memory), or
 * `CheckedResourceBytes`, which it copies unread.
 */
export type PackageResourceSource = Blob | Uint8Array | CheckedResourceBytes;

/**
 * Gives the source of a resource of the document, or `undefined` when it has none; the writer then asks the next
 * lookup, and last takes the resource's own `dataBase64`. A lookup that rejects fails the save.
 */
export type PackageResourceSources = (
  resource: Resource,
) => PackageResourceSource | undefined | Promise<PackageResourceSource | undefined>;

export interface WritePackageInput {
  /** The document to write. Its resources' `dataBase64`, if any, never reaches `document.json`. */
  readonly document: StudioDocument;
  /** The build's version, `meta.json`'s `generator.version` (P17). */
  readonly generatorVersion: string;
  /** `thumbnail.png` (E3-29): a PNG of 1 to 1,024 pixels a side, of at most 512 KiB (P18). */
  readonly thumbnail?: Blob | Uint8Array;
  /** Where the resources' bytes come from, asked in order. */
  readonly resources?: PackageResourceSources | readonly PackageResourceSources[];
  /** The deflater, raw deflate. Default `CompressionStream('deflate-raw')`. */
  readonly deflate?: (data: Uint8Array) => Promise<Uint8Array>;
}

export interface WrittenPackage {
  /** The package, of the media type `application/vnd.makersbrain.studio+zip`. */
  readonly blob: Blob;
  /** Every entry as written, in the package's order. */
  readonly entries: ZipWrittenEntry[];
}

const encoder = new TextEncoder();
const isChecked = (source: PackageResourceSource): source is CheckedResourceBytes =>
  !(source instanceof Blob) && !(source instanceof Uint8Array);
const sizeOf = (data: Blob | Uint8Array) => (data instanceof Uint8Array ? data.byteLength : data.size);

function decodeBase64(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

/** The document as `document.json` holds it: the canonical bytes, without any resource's `dataBase64`. */
export function packageDocumentJson(document: StudioDocument): Uint8Array {
  const resources = document.resources?.map((resource) => {
    const copy = { ...resource };
    delete copy.dataBase64;
    return copy;
  });
  return encoder.encode(canonicalDocumentJson({ ...document, ...(resources && { resources }) }));
}

/** `meta.json` for `document` (P17): the generator, the document's `version` and its times, copied. */
export function packageMetaJson(document: StudioDocument, generatorVersion: string): Uint8Array {
  return encoder.encode(
    canonicalJson({
      generator: { name: PACKAGE_GENERATOR_NAME, version: generatorVersion },
      schemaVersion: document.version,
      createdAt: document.createdAt,
      modifiedAt: document.modifiedAt,
    }),
  );
}

/** The entry of one resource, its bytes resolved and checked. */
async function resourceEntry(resource: Resource, lookups: readonly PackageResourceSources[]): Promise<ZipEntryInput> {
  let source: PackageResourceSource | undefined;
  for (const lookup of lookups) {
    source = await lookup(resource);
    if (source !== undefined) break;
  }
  if (source === undefined && resource.dataBase64 !== undefined) source = decodeBase64(resource.dataBase64);
  if (source === undefined) throw writeError('format.resource_data_missing');
  const name = `resources/${resource.sha256}`;
  if (isChecked(source)) {
    if (sizeOf(source.data) !== resource.byteLength) throw writeError('format.resource_data_mismatch');
    return { name, data: source.data, crc32: source.crc32 };
  }
  // A length that does not match is refused before the bytes are read.
  if (sizeOf(source) !== resource.byteLength) throw writeError('format.resource_data_mismatch');
  const bytes = source instanceof Uint8Array ? source : new Uint8Array(await source.arrayBuffer());
  if ((await sha256Hex(bytes)) !== resource.sha256) throw writeError('format.resource_data_mismatch');
  // A Blob is copied as it is, so that its bytes need not stay in memory until the package is written.
  return { name, data: source, crc32: crc32(bytes) };
}

/**
 * Writes `document` as a package (P19). Rejects, before anything is built, as the module's comment says: with a
 * `PackageError` for a slice of the opened file that fails its check, an `EngineError` of `PACKAGE_WRITE_ERRORS` for a
 * resource without matching bytes, and a P10 `PackageError` for a package too large to read.
 */
export async function writePackage(input: WritePackageInput): Promise<WrittenPackage> {
  const { document } = input;
  const lookups =
    input.resources === undefined ? [] : typeof input.resources === 'function' ? [input.resources] : input.resources;
  const documentJson = packageDocumentJson(document);
  if (documentJson.length > PACKAGE_LIMITS.document) throw new PackageError('package.entry_too_large', 1);
  let thumbnail: Uint8Array | undefined;
  if (input.thumbnail !== undefined) {
    if (sizeOf(input.thumbnail) > PACKAGE_LIMITS.thumbnail)
      throw new RangeError('The thumbnail is larger than 512 KiB (P18).');
    thumbnail =
      input.thumbnail instanceof Uint8Array ? input.thumbnail : new Uint8Array(await input.thumbnail.arrayBuffer());
    if (!isThumbnail(thumbnail, PACKAGE_LIMITS.thumbnailSide))
      throw new RangeError('The thumbnail is not a PNG of 1 to 1,024 pixels a side (P18).');
  }
  // One entry per resource, in hash order (P19); the schema already refuses two resources with one hash.
  const byHash = new Map<string, Resource>();
  for (const resource of document.resources ?? [])
    if (!byHash.has(resource.sha256)) byHash.set(resource.sha256, resource);
  const resources = [...byHash.values()].sort((a, b) => (a.sha256 < b.sha256 ? -1 : a.sha256 > b.sha256 ? 1 : 0));
  const first = thumbnail ? 4 : 3;
  if (first + resources.length > PACKAGE_LIMITS.entries) throw new PackageError('package.too_many_entries');
  resources.forEach((resource, index) => {
    if (resource.byteLength > PACKAGE_LIMITS.resource) throw new PackageError('package.entry_too_large', first + index);
  });
  // Every resource resolved and checked before anything is built: a corrupt source fails the save, which writes nothing.
  const resourceEntries: ZipEntryInput[] = [];
  for (const resource of resources) resourceEntries.push(await resourceEntry(resource, lookups));
  const mimetype = encoder.encode(PACKAGE_MIMETYPE);
  const meta = packageMetaJson(document, input.generatorVersion);
  const entries: ZipEntryInput[] = [
    { name: 'mimetype', data: mimetype },
    { name: 'document.json', data: documentJson, compression: 'deflate' },
    { name: 'meta.json', data: meta, compression: 'deflate' },
    ...(thumbnail ? [{ name: 'thumbnail.png', data: thumbnail }] : []),
    ...resourceEntries,
  ];
  const total = entries.reduce((sum, entry) => sum + sizeOf(entry.data), 0);
  if (total > PACKAGE_LIMITS.total) throw new PackageError('package.total_too_large');
  const written = await writeZip(entries, {
    maxRatio: PACKAGE_LIMITS.ratio,
    modified: new Date(document.modifiedAt),
    type: PACKAGE_MIMETYPE,
    ...(input.deflate && { deflate: input.deflate }),
  });
  if (written.blob.size > PACKAGE_LIMITS.package) throw new PackageError('package.too_large');
  return written;
}

/**
 * The resources of an open package as a source for the writer: for a resource the opened document names, its entry's
 * bytes. An entry this session has checked is copied unread: a slice of the opened file where the source is a `Blob`
 * (`blobSource`, `fileHandleSource`) and the entry is stored, with the central directory's CRC-32. An entry not checked
 * yet is read and checked first with the reader's step 8 (`readResource`), which rejects with the entry's refusal,
 * such as `package.crc_mismatch` or `package.resource_hash`, so a corrupt source is never copied. An entry another zip
 * tool deflated, and any entry of a source without a `Blob` (Drive, E3-28), is written from its checked bytes, stored.
 */
export function openedPackageResources(opened: OpenedPackage): PackageResourceSources {
  const items = new Map((opened.document.resources ?? []).map((resource, item) => [resource.sha256, item]));
  const blob = (opened.source as Partial<BlobPackageSource>).blob;
  return async (resource) => {
    const item = items.get(resource.sha256);
    if (item === undefined) return undefined;
    // `entries()` is a copy taken now, so an entry checked since the package was opened counts as checked.
    const entry = opened
      .entries()
      .find((candidate) => candidate.role === 'resource' && candidate.hash === resource.sha256);
    let bytes: Uint8Array | undefined;
    if (!entry?.checked) bytes = await opened.readResource(item);
    // readResource has resolved, so the entry exists and is checked now.
    const { method, dataStart, compressed, crc } = entry!;
    if (blob && method === 0) return { data: blob.slice(dataStart, dataStart + compressed), crc32: crc };
    return { data: bytes ?? (await opened.readResource(item)), crc32: crc };
  };
}
