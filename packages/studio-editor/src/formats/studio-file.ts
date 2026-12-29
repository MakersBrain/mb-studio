// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The v6 files the editor opens and saves (story E3-23): a `.mbs` package (E3-17's reader, E3-18's writer, which run
 * in the engine worker, `engine/package-host.ts`) or a `.mbs.json` flat file (E3-16's reader and writer, on the page).
 *
 * - **Open** (`readStudioFile`) chooses the reader by the file's first bytes, a zip's or not, never by its name. A flat
 *   file's resource bytes go into the page's index (`core/resource-data.ts`) checked, since `validate` checked them
 *   against their hashes and lengths. A package opens lazily: the first page's resources are read and checked in the
 *   engine worker, as the reader's `firstPage` reads them (S7, "Lazy open from disk"), and only then does the index
 *   take each resource the package stores (method 0) as a slice of the opened file, unread, so that a refused open
 *   leaves nothing in it, and the first page's as the checked bytes the worker gives.
 * - **After a package opens**, `copyPackageResources` checks the rest of its resources in the engine worker, in the
 *   background, takes the checked bytes the worker gives for each in place of its slice, and copies them into the
 *   blob store (`EditorDatabase.storeBlobs`), moving the index to the store's copies, which a save, a Drive save and
 *   offline use need (S7, "Consequences for the plan"). The bytes are the worker's, not the file's: some browsers keep
 *   a slice in IndexedDB as a reference to the file (Chromium's private windows), which a change on disk breaks, so
 *   the design must no longer need the file once its bytes are checked. The check reads at most 8 MiB a call
 *   (`PACKAGE_CHECK_BYTES`), and each call's bytes are stored before the next, so that the page holds one call's bytes
 *   at most and a preview's render waits one call at most, as between a batch export's chunks (E2-30); it stops
 *   between calls once the design is replaced. Until a resource is checked, the design reads it from the opened file.
 * - **Save** (`writeStudioFile`) writes the open design as either kind: `v6FileDocument` of the document, with the
 *   index's bytes of each resource. A package copies from the open package only the resources the index still holds
 *   as its slices, which the worker checked or checks first, and takes the rest from the index. A flat file over
 *   16 MiB is refused with `format.flat_file_too_large`, the caller's cue to offer a package. A file the browser no
 *   longer reads, because it changed on disk since it was opened, is refused with `file.changed` (E3-28's "The file
 *   changed while loading. Open it again."), on the page and in the worker alike.
 * - **After a save to the same file handle**, the browser no longer reads the old `File` (S7): `reopenPackage` opens
 *   the saved file and moves the index's slices of the old one to it.
 *
 * Nothing here shows anything: the app gives the messages (`studioFileErrorText`, `openedFileNotices`).
 */
import { canonicalBytes, resourceData as pageResourceData, type ResourceData } from '../core/resource-data.js';
import { fromV6Document, v6FileDocument } from '../core/v6-document.js';
import type { EditorEngine } from '../engine/editor-engine.js';
import { crashedError, isEngineError, type EngineError } from '../engine/engine.js';
import { PACKAGE_CLOSED, fileChangedError, isFileReadError, type OpenedPackageInfo } from '../engine/package-host.js';
import {
  PACKAGE_NOTICES,
  PACKAGE_REFUSALS,
  PACKAGE_UNSUPPORTED_BROWSER,
  packageOpenMessage,
  type PackageErrorCode,
} from '../engine/package/errors.js';
import { PACKAGE_MIMETYPE } from '../engine/package/reader.js';
import { readFileBytes } from '../engine/package/source.js';
import { outputDocument } from '../engine/output-document.js';
import { canonicalDocumentJson } from '../model/canonical.js';
import type { Sha256, StudioDocument } from '../model/generated.js';
import type { LabelDocument } from '../model/model.js';
import type { EditorDatabase } from '../persistence/database.js';
import { flatFileErrorText, readFlatFile, writeFlatFile } from './flat-file.js';

/** The two kinds of Studio file: a `.mbs` package and a `.mbs.json` flat file. */
export type StudioFileKind = 'package' | 'flat';

/** Each kind's extension. */
export const STUDIO_FILE_EXTENSIONS = { package: '.mbs', flat: '.mbs.json' } as const satisfies Record<
  StudioFileKind,
  string
>;

/** Each kind's media type: the package contract's, and JSON's, which a download of a flat file uses. */
export const STUDIO_FILE_MEDIA_TYPES = {
  package: PACKAGE_MIMETYPE,
  flat: 'application/json',
} as const satisfies Record<StudioFileKind, string>;

/** A type of the browser's file pickers (`showOpenFilePicker`, `showSaveFilePicker`). */
export interface StudioFilePickerType {
  description: string;
  accept: Record<string, string[]>;
}

/** Each kind's type in the file pickers, with E3-23's English copy. */
export const STUDIO_FILE_TYPES = {
  package: { description: 'MakersBrain Studio design', accept: { [PACKAGE_MIMETYPE]: ['.mbs'] } },
  flat: { description: 'MakersBrain Studio flat file', accept: { 'application/json': ['.mbs.json'] } },
} as const satisfies Record<StudioFileKind, StudioFilePickerType>;

/**
 * What a file input accepts: both extensions and both media types, and `.json`, which a flat file downloaded under
 * another name keeps.
 */
export const STUDIO_FILE_ACCEPT = `.mbs,.mbs.json,.json,${PACKAGE_MIMETYPE},application/json`;

/** The zip signatures a file can start with: a local header, an empty archive's end record, a spanning marker. */
const ZIP_SIGNATURES = [
  [0x50, 0x4b, 0x03, 0x04],
  [0x50, 0x4b, 0x05, 0x06],
  [0x50, 0x4b, 0x07, 0x08],
];

/**
 * The kind of `file` by its first bytes: a package when they are a zip's, a flat file otherwise, whatever its name.
 * A zip that is no package is refused by the package reader, and anything else by the flat reader.
 */
export async function studioFileKind(file: Blob): Promise<StudioFileKind> {
  const head = new Uint8Array(await readFileBytes(file.slice(0, 4)));
  return ZIP_SIGNATURES.some((signature) => signature.every((byte, index) => head[index] === byte))
    ? 'package'
    : 'flat';
}

/** A package the editor opened, as the engine worker keeps it open. */
export interface OpenedPackageFile {
  /** The open package, in the engine worker. */
  readonly info: OpenedPackageInfo;
  /** The file it was opened from. */
  readonly file: Blob;
  /** The slice of `file` the index took for each resource the package stores, by SHA-256. */
  readonly slices: ReadonlyMap<Sha256, Blob>;
}

/** A file `readStudioFile` opened. */
export interface OpenedStudioFile {
  readonly kind: StudioFileKind;
  /** The design, as the editor holds it (`fromV6Document`); its resources' bytes are in the index. */
  readonly document: LabelDocument;
  /** For a package: the open package, which a save copies resources from and `closePackage` lets go. */
  readonly package?: OpenedPackageFile;
}

/** What opening and saving a file takes of the editor's engine. */
export type StudioFileEngine = Pick<EditorEngine, 'validate' | 'packages'>;

/**
 * Opens `file` as the module's comment says. Rejects with an `EngineError`: a flat file's (`FLAT_FILE_ERRORS`), a
 * package's refusal (`studioFileErrorText` gives the message of both), or the engine's own.
 */
export async function readStudioFile(
  file: Blob,
  engine: StudioFileEngine,
  data: ResourceData = pageResourceData,
): Promise<OpenedStudioFile> {
  try {
    return await readFile(file, engine, data);
  } catch (error) {
    // Every read of the file, the first bytes that choose the reader among them, refuses a file that changed on disk
    // since it was picked as the copy and the saves do; Firefox's `AbortError` for it is a `NotReadableError` by then
    // (`readFileBytes`).
    throw isFileReadError(error) ? fileChangedError() : error;
  }
}

async function readFile(file: Blob, engine: StudioFileEngine, data: ResourceData): Promise<OpenedStudioFile> {
  if ((await studioFileKind(file)) === 'flat')
    return { kind: 'flat', document: flatFileDocument(await readFlatFile(file, engine), data) };
  try {
    return await openPackageFile(file, engine, data);
  } catch (error) {
    if (!isEngineError(error) || error.code !== PACKAGE_CLOSED) throw error;
  }
  // The worker that opened the package stopped during the open: the open runs again in the next one, and a worker
  // that stops again says so as any stopped call does, never that the package closed.
  try {
    return await openPackageFile(file, engine, data);
  } catch (error) {
    throw isEngineError(error) && error.code === PACKAGE_CLOSED ? crashedError() : error;
  }
}

async function openPackageFile(file: Blob, engine: StudioFileEngine, data: ResourceData): Promise<OpenedStudioFile> {
  const info = await engine.packages.openPackage(file);
  try {
    // The first page's resources, read and checked now in the worker, as the reader's `firstPage` reads them: a
    // refusal refuses the open before the index takes anything, and the canvas shows the page at once, from the
    // checked bytes the worker gives, which no longer depend on the file. They come in calls of 8 MiB at most, as the
    // background check's, each call's bytes kept as Blobs at once, so that the page's heap holds one call's.
    const resources = info.document.resources ?? [];
    const firstPage: Blob[] = [];
    for (let at = 0; at < info.firstPage.length;) {
      const batch = checkBatch(info.firstPage.slice(at), resources);
      firstPage.push(...ownBlobs(batch, await engine.packages.checkPackageResources(info.id, batch), resources));
      at += batch.length;
    }
    const slices = adoptPackageSlices(info, file, data);
    const opened: OpenedPackageFile = { info, file, slices };
    adoptChecked(opened, info.firstPage, firstPage, data);
    return { kind: 'package', document: fromV6Document(info.document), package: opened };
  } catch (error) {
    await engine.packages.closePackage(info.id).catch(() => {});
    throw isFileReadError(error) ? fileChangedError() : error;
  }
}

/**
 * The editor's model of `document`, a flat file's document, its resources' bytes put into `data`
 * (`adoptFlatResources`): `checked` where `readFlatFile` read it, whose `validate` checked them, and unchecked for a
 * document read without the check (`parseDocument`), which the index checks when they are first used.
 */
export function flatFileDocument(
  document: StudioDocument,
  data: ResourceData = pageResourceData,
  checked = true,
): LabelDocument {
  return fromV6Document(adoptFlatResources(document, data, checked));
}

/**
 * `document` without its resources' bytes, which go into `data`: checked bytes where `checked`, as `validate` checked
 * them against their hashes and lengths and accepts only canonical base64 (the module decodes it strictly), which has
 * one reading; else the text as it is, which the index checks when it is first used.
 */
function adoptFlatResources(document: StudioDocument, data: ResourceData, checked: boolean): StudioDocument {
  if (!document.resources) return document;
  const resources = document.resources.map(({ dataBase64, ...resource }) => {
    if (dataBase64 === undefined) return resource;
    const bytes = checked ? canonicalBytes(dataBase64) : undefined;
    if (bytes) data.putBytes(resource.sha256, bytes, resource.mediaType, true);
    else if (!checked) data.putText(resource.sha256, dataBase64, resource.mediaType);
    return resource;
  });
  return { ...document, resources };
}

/** Puts a slice of `file` into `data` for each resource the package stores, unchecked; returns them by hash. */
function adoptPackageSlices(info: OpenedPackageInfo, file: Blob, data: ResourceData): Map<Sha256, Blob> {
  const slices = new Map<Sha256, Blob>();
  const resources = info.document.resources ?? [];
  for (const { item, span } of info.resources) {
    if (!span) continue;
    const resource = resources[item];
    const slice = file.slice(span[0], span[1], resource.mediaType);
    data.put(resource.sha256, slice, false, true);
    slices.set(resource.sha256, slice);
  }
  return slices;
}

/** The checked `bytes` of the resources `items`, which the engine worker gave, as Blobs of their media types. */
function ownBlobs(
  items: readonly number[],
  bytes: readonly Uint8Array[],
  resources: readonly { mediaType: string }[],
): Blob[] {
  return items.map(
    (item, index) => new Blob([bytes[index] as Uint8Array<ArrayBuffer>], { type: resources[item].mediaType }),
  );
}

/**
 * Puts into `data`, checked, the Blobs `blobs` of the resources `items` of `opened`, made of the bytes the engine
 * worker has just checked (`checkPackageResources`, `ownBlobs`): in place of the slice of the file the index holds,
 * and of whatever bytes it holds for the hash unchecked, as those a refused open of a damaged copy left. The design
 * then no longer reads the file for them: a slice of a file that changed on disk no longer reads, and some browsers
 * store a slice in IndexedDB as a reference to the file, not a copy (Chromium's private windows, S7). Text the index
 * holds, which only a v5 file leaves, stays.
 */
function adoptChecked(opened: OpenedPackageFile, items: readonly number[], blobs: readonly Blob[], data: ResourceData) {
  const resources = opened.info.document.resources ?? [];
  items.forEach((item, index) => {
    const { sha256 } = resources[item];
    const slice = opened.slices.get(sha256);
    if (slice && data.blob(sha256) === slice) data.rebase(sha256, blobs[index], true);
    else if (!data.checked(sha256) && (!slice || data.rawText(sha256) === undefined))
      data.put(sha256, blobs[index], true);
  });
}

/** What `copyPackageResources` did. */
export interface PackageCopy {
  /** The hashes the blob store holds now, which the index reads from there. */
  readonly stored: readonly Sha256[];
  /** The resources the worker refused, with the refusal: their bytes in the file are not the ones the design names. */
  readonly refused: readonly { sha256: Sha256; error: EngineError }[];
}

/** What `copyPackageResources` takes beside the package. */
export interface PackageCopyOptions {
  engine: StudioFileEngine;
  data?: ResourceData;
  /** The browser's database; without one, the resources are checked and stay in the index, as Blobs of their own. */
  database?: Pick<EditorDatabase, 'storeBlobs'>;
  /** Stops the copy between its steps, once the design is replaced. */
  signal?: AbortSignal;
}

/**
 * Checks the resources of `opened` not checked yet, in the engine worker, and copies them into the blob store, as the
 * module's comment says. A resource the worker refuses is checked on the page too, so that the index never stores its
 * bytes; the rest go on. Rejects only where the file can no longer be read at all (`file.changed`), or the package is
 * closed.
 */
export async function copyPackageResources(
  opened: OpenedPackageFile,
  options: PackageCopyOptions,
): Promise<PackageCopy> {
  try {
    return await copyResources(opened, options);
  } catch (error) {
    throw isFileReadError(error) ? fileChangedError() : error;
  }
}

async function copyResources(
  opened: OpenedPackageFile,
  { engine, data = pageResourceData, database, signal }: PackageCopyOptions,
): Promise<PackageCopy> {
  const resources = opened.info.document.resources ?? [];
  const byEntry = new Map(opened.info.resources.map((resource) => [resource.entry, resource.item]));
  // Stored entries in the file's order, so that the worker merges their reads, then the deflated ones.
  const pending = opened.info.resources
    .filter(({ sha256 }) => !data.checked(sha256))
    .sort((a, b) => (a.span?.[0] ?? Infinity) - (b.span?.[0] ?? Infinity) || a.item - b.item)
    .map(({ item }) => item);
  const refused: { sha256: Sha256; error: EngineError }[] = [];
  const stored: Sha256[] = [];
  /** Moves the checked bytes of `hashes` to the blob store, and the index to its copies; none once replaced. */
  const store = async (hashes: readonly Sha256[]) => {
    if (!database || signal?.aborted || !hashes.length) return;
    const blobs = await database.storeBlobs(hashes);
    for (const [sha256, blob] of blobs) {
      if (data.blob(sha256) !== blob) data.rebase(sha256, blob, true);
      if (data.blob(sha256) === blob && !stored.includes(sha256)) stored.push(sha256);
    }
  };
  const checkedOf = (items: readonly number[]) =>
    items.map((item) => resources[item].sha256).filter((sha256) => data.checked(sha256));
  // The bytes the index holds checked already first, the first page's that the open kept in memory among them.
  await store(checkedOf(resources.map((_, item) => item)));
  while (pending.length && !signal?.aborted) {
    const batch = checkBatch(pending, resources);
    let bytes: Uint8Array[];
    try {
      bytes = await engine.packages.checkPackageResources(opened.info.id, batch);
    } catch (error) {
      // The worker checks in order: those before the refused one passed, and are checked again, for their bytes, with
      // the rest.
      const failed = isEngineError(error) ? refusedItem(error, byEntry) : undefined;
      const at = failed === undefined ? -1 : batch.indexOf(failed);
      if (at < 0) throw error;
      pending.splice(at, 1);
      refused.push({ sha256: resources[failed!].sha256, error: error as EngineError });
      continue;
    }
    pending.splice(0, batch.length);
    if (signal?.aborted) break;
    adoptChecked(opened, batch, ownBlobs(batch, bytes, resources), data);
    // Stored at once, so that the page holds the bytes of one call in memory at most, not the whole package's.
    await store(checkedOf(batch));
  }
  if (signal?.aborted) return { stored, refused };
  // The index's view of a refused resource's bytes, settled on the page, so that it never goes to the blob store.
  for (const { sha256 } of refused) await data.check(sha256);
  // Those the page checked meanwhile, as an autosave does.
  await store(checkedOf(resources.map((_, item) => item)).filter((sha256) => !stored.includes(sha256)));
  return { stored, refused };
}

/** The most bytes one call of the background check reads, as the module's comment says: the reader's longest read. */
const PACKAGE_CHECK_BYTES = 8 * 1024 * 1024;

/** The first resources of `pending` whose bytes come to `PACKAGE_CHECK_BYTES` at most, or the first one alone. */
function checkBatch(pending: readonly number[], resources: readonly { byteLength: number }[]): number[] {
  let bytes = resources[pending[0]].byteLength;
  let end = 1;
  while (end < pending.length && bytes + resources[pending[end]].byteLength <= PACKAGE_CHECK_BYTES)
    bytes += resources[pending[end++]].byteLength;
  return pending.slice(0, end);
}

/** The resource a refusal of step 8 names: by its index in `resources`, or by its entry's index in the zip. */
function refusedItem(error: EngineError, byEntry: ReadonlyMap<number, number>): number | undefined {
  const item = error.details?.item;
  if (item === undefined) return undefined;
  return error.details?.field === '/resources' ? item : byEntry.get(item);
}

/**
 * Opens `file` in place of `previous`: the package just saved over the file `previous` was opened from, whose old
 * `File` the browser no longer reads (S7), or `previous`'s own file once the worker that held it stopped. Moves each
 * slice of the old file the index still holds to the same resource in the new one, unchecked until
 * `copyPackageResources` checks it, and lets `previous` go. Rejects with `file.changed` where `file` no longer reads.
 */
export async function reopenPackage(
  previous: OpenedPackageFile,
  file: Blob,
  engine: StudioFileEngine,
  data: ResourceData = pageResourceData,
): Promise<OpenedPackageFile> {
  try {
    return await reopen(previous, file, engine, data);
  } catch (error) {
    throw isFileReadError(error) ? fileChangedError() : error;
  }
}

async function reopen(
  previous: OpenedPackageFile,
  file: Blob,
  engine: StudioFileEngine,
  data: ResourceData,
): Promise<OpenedPackageFile> {
  const info = await engine.packages.openPackage(file);
  await engine.packages.closePackage(previous.info.id).catch(() => {});
  const resources = info.document.resources ?? [];
  const slices = new Map<Sha256, Blob>();
  for (const { item, span } of info.resources) {
    if (!span) continue;
    const resource = resources[item];
    const slice = file.slice(span[0], span[1], resource.mediaType);
    slices.set(resource.sha256, slice);
    const old = previous.slices.get(resource.sha256);
    if (old && data.blob(resource.sha256) === old) data.rebase(resource.sha256, slice, false, true);
    else if (!data.has(resource.sha256)) data.put(resource.sha256, slice, false, true);
  }
  return { info, file, slices };
}

/** What `writeStudioFile` takes beside the design. */
export interface StudioFileWriteOptions {
  engine: StudioFileEngine;
  /** `meta.json`'s `generator.version`: the build's version. */
  generatorVersion: string;
  /** The package the design was opened from, whose resources a package copies as slices. */
  opened?: OpenedPackageFile;
  data?: ResourceData;
}

/**
 * Writes `document` as a file of `kind`, as the module's comment says. Rejects with `ResourceDataMissingError` while
 * the design uses a resource the index lacks (a resource nothing uses is left out, as every output leaves it out), and
 * with an `EngineError`: the flat writer's (`format.flat_file_too_large` over 16 MiB, `format.resource_data_mismatch`
 * for bytes that are not the resource's), the package writer's, or `file.changed` where the bytes of a resource are
 * still the opened file's, which the browser no longer reads.
 */
export async function writeStudioFile(
  document: LabelDocument,
  kind: StudioFileKind,
  options: StudioFileWriteOptions,
): Promise<Blob> {
  try {
    return await writeFile(document, kind, options);
  } catch (error) {
    throw isFileReadError(error) ? fileChangedError() : error;
  }
}

async function writeFile(
  document: LabelDocument,
  kind: StudioFileKind,
  { engine, generatorVersion, opened, data = pageResourceData }: StudioFileWriteOptions,
): Promise<Blob> {
  if (kind === 'flat') {
    const bytes = await writeFlatStudioFile(document, data);
    return new Blob([bytes as Uint8Array<ArrayBuffer>], { type: STUDIO_FILE_MEDIA_TYPES.flat });
  }
  const file = v6FileDocument(outputDocument(document, data));
  const resources = file.resources ?? [];
  const release = data.pin(resources.map((resource) => resource.sha256));
  try {
    await data.settled(resources.map((resource) => resource.sha256));
    const blobs: Record<Sha256, Blob> = {};
    for (const { sha256, mediaType } of resources) {
      const blob = data.blob(sha256);
      if (blob) blobs[sha256] = blob;
      else {
        const bytes = await data.bytes(sha256);
        if (bytes) blobs[sha256] = new Blob([bytes], { type: mediaType });
      }
    }
    // The resources the index still holds as slices of the opened file are copied from the open package, which the
    // worker checked or checks first; the rest come from `blobs`, the blob store's copies once the background copy
    // ran. A package written from slices holds them unread, so the file must still be readable: one byte tells.
    const fromOpened = opened
      ? resources
          .map(({ sha256 }) => sha256)
          .filter((sha256) => opened.slices.has(sha256) && data.blob(sha256) === opened.slices.get(sha256))
      : [];
    if (opened && fromOpened.length) await readFileBytes(opened.file.slice(0, 1));
    const json = new TextEncoder().encode(canonicalDocumentJson(file));
    const written = await engine.packages.writePackage(json, {
      generatorVersion,
      blobs,
      ...(opened && { opened: opened.info.id, fromOpened }),
    });
    return written.type === STUDIO_FILE_MEDIA_TYPES.package
      ? written
      : new Blob([written], { type: STUDIO_FILE_MEDIA_TYPES.package });
  } finally {
    release();
  }
}

/**
 * The flat file of `document`, as `writeStudioFile` writes it, without the engine: the canonical bytes of
 * `v6FileDocument`, each resource's bytes from `data`, and the text the index holds unchecked, for a document read
 * without the check (`flatFileDocument`), as it was. Rejects as `writeStudioFile` rejects for a flat file, with
 * `file.changed` where bytes are still slices of an opened file the browser no longer reads.
 */
export async function writeFlatStudioFile(
  document: LabelDocument,
  data: ResourceData = pageResourceData,
): Promise<Uint8Array> {
  const file = v6FileDocument(outputDocument(document, data));
  const resources = file.resources ?? [];
  const release = data.pin(resources.map((resource) => resource.sha256));
  try {
    // The bytes of a hash that a damaged copy put first are those that hash to it, once weighed.
    await data.settled(resources.map((resource) => resource.sha256));
    const withText = resources.map((resource) => {
      const text = data.rawText(resource.sha256);
      return text === undefined ? resource : { ...resource, dataBase64: text };
    });
    const blobs = new Map<Sha256, Blob>();
    for (const { sha256 } of resources) {
      const blob = data.blob(sha256);
      if (blob) blobs.set(sha256, blob);
    }
    return await writeFlatFile({ ...file, resources: withText }, blobs);
  } catch (error) {
    throw isFileReadError(error) ? fileChangedError() : error;
  } finally {
    release();
  }
}

/**
 * The bytes the flat file of `document` takes (`writeFlatStudioFile`), counted without writing it: the canonical text
 * without the resources' bytes, and the length of each one's base64 as `data` gives it, or of its bytes' base64.
 */
export function flatFileSize(document: LabelDocument, data: ResourceData = pageResourceData): number {
  const file = v6FileDocument(outputDocument(document, data));
  let added = 0;
  const resources = (file.resources ?? []).map((resource) => {
    added += data.textLength(resource.sha256) ?? Math.ceil(resource.byteLength / 3) * 4;
    return { ...resource, dataBase64: '' };
  });
  return new TextEncoder().encode(canonicalDocumentJson({ ...file, resources })).byteLength + added;
}

const isPackageCode = (code: string): code is PackageErrorCode =>
  code === PACKAGE_UNSUPPORTED_BROWSER || Object.hasOwn(PACKAGE_REFUSALS, code) || Object.hasOwn(PACKAGE_NOTICES, code);

/**
 * What the editor says when the file `name` does not open: E3-16's copy for a flat file's refusals, among them an
 * older Studio file's ("{name} uses an older Studio format and cannot be opened."), and E3-17's for a package's
 * ("Could not open {name}: " and the contract's message, or the browser floor's message alone). Undefined for any
 * other error, which the caller reports as it reports other failures.
 */
export function studioFileErrorText(error: unknown, name: string): string | undefined {
  if (!isEngineError(error)) return undefined;
  const { code } = error;
  return flatFileErrorText(error, name) ?? (isPackageCode(code) ? packageOpenMessage(name, { code }) : undefined);
}

/** Whether `document` has a thermal output, which the label printers print. */
export const hasThermalOutput = (document: Pick<LabelDocument, 'outputs'>): boolean =>
  document.outputs.some((output) => output.kind === 'thermal');

/** Why **Print** is disabled for a design without a thermal output, as its title and in the status line. */
export const NO_THERMAL_OUTPUT =
  'This design has no thermal output. Its other outputs are kept and saved with it. It cannot be printed on a label printer yet.';

/**
 * Refuses a document without a thermal output with `NO_THERMAL_OUTPUT` (story E3-23, question 21): each print route
 * calls it before it records a job or sends anything, so that a control that misses such a design fails plainly
 * rather than putting its page on a label printer.
 */
export function assertThermalOutput(document: Pick<LabelDocument, 'outputs'>): void {
  if (!hasThermalOutput(document)) throw new Error(NO_THERMAL_OUTPUT);
}

/** What the status line says of a design the editor shows only part of: more than one page. */
export const morePagesNotice = (pages: number) =>
  `Showing page 1 of ${pages}. The other pages are kept and saved with the design.`;

/** What the status line says once `document` opens: its pages beyond the first, and a missing thermal output. */
export function openedFileNotices(document: Pick<LabelDocument, 'pages' | 'outputs'>): string[] {
  const notices: string[] = [];
  if (document.pages.length > 1) notices.push(morePagesNotice(document.pages.length));
  if (!hasThermalOutput(document)) notices.push(NO_THERMAL_OUTPUT);
  return notices;
}
