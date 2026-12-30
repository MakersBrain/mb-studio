// SPDX-License-Identifier: AGPL-3.0-or-later
import { downloadBytes } from './browser-files.js';
import { pageShape, type LabelDocument, type Resource } from '../model/model.js';
import type { StudioDocument } from '../model/generated.js';
import { canonicalDocument } from '../model/canonical.js';
import { ContinuousMediaError, continuousSettings, isResolvedLabelDocument } from '../core/continuous.js';
import { emptyCarry, type V5Carry } from '../core/v5-carry.js';
import { readFileBytes, resourceData } from '../core/resource-data.js';
import { usedFaces } from '../core/template/layout.js';
import { fromV6Document, v6FileDocument } from '../core/v6-document.js';
import type { StoredDocumentCodec } from '../persistence/database.js';
import { MAX_FLAT_FILE_BYTES, readFlatFile, type DocumentValidator } from './flat-file.js';
import { isEngineError } from '../engine/engine.js';
import { fileChangedError, isFileReadError } from '../engine/package-host.js';
import {
  STUDIO_FILE_EXTENSIONS,
  STUDIO_FILE_MEDIA_TYPES,
  STUDIO_FILE_TYPES,
  flatFileDocument,
  flatFileSize,
  readStudioFile,
  studioFileErrorText,
  writeFlatStudioFile,
  writeStudioFile,
  type OpenedStudioFile,
  type StudioFileEngine,
  type StudioFileKind,
  type StudioFileWriteOptions,
} from './studio-file.js';

/**
 * The Studio files the editor opens and saves (story E3-23): a `.mbs` package or a `.mbs.json` flat file of v6
 * (`studio-file.ts`). `serializeDocument`, `parseDocument` and `parseDocumentStrict` write and read a v6 flat file;
 * the v5 forms they had until the switch are in `v5-file.ts`, for the tests and tools that still read v5 until E3-25.
 */
interface FileSystemFileHandle {
  readonly name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<{
    write(data: Blob | string): Promise<void>;
    close(): Promise<void>;
    abort(reason?: unknown): Promise<void>;
  }>;
}
interface PickerWindow extends Window {
  showOpenFilePicker?: (options: unknown) => Promise<FileSystemFileHandle[]>;
  showSaveFilePicker?: (options: unknown) => Promise<FileSystemFileHandle>;
}

/** Refuses a continuous label of fit-content length that was not prepared: its length is known once it is. */
function assertResolved(document: LabelDocument) {
  if (
    pageShape(document) === 'continuous' &&
    continuousSettings(document).lengthMode === 'fit-content' &&
    !isResolvedLabelDocument(document)
  )
    throw new ContinuousMediaError(
      'continuous.unresolved_document',
      'Fit-content continuous labels must be prepared before serialization.',
    );
}

/**
 * The v6 flat file of `document` (story E3-23): its canonical text (`writeFlatStudioFile`), each resource's bytes from
 * the page's index. Rejects with `ResourceDataMissingError` while the design uses a resource the index lacks, and with
 * `format.flat_file_too_large` over 16 MiB.
 */
export async function serializeDocument(document: LabelDocument, data = resourceData): Promise<string> {
  assertResolved(document);
  return new TextDecoder().decode(await writeFlatStudioFile(document, data));
}
/**
 * Reads a v6 flat file's text without checking it: the model of its document, in the canonical shape, its resources'
 * bytes put into the page's index, or `data`, unchecked. `parseDocumentStrict` checks it first.
 */
export function parseDocument(text: string, data = resourceData): LabelDocument {
  return flatFileDocument(canonicalDocument(JSON.parse(text) as StudioDocument), data, false);
}
/** Reads a v6 flat file's text as `readFlatFile` reads a file: rejects with its `EngineError` for any other. */
export async function parseDocumentStrict(
  text: string,
  engine: DocumentValidator,
  data = resourceData,
): Promise<LabelDocument> {
  return flatFileDocument(await readFlatFile(new TextEncoder().encode(text), engine), data);
}

/**
 * The name to suggest for a new file of `title`, of `kind`: a package (`.mbs`) unless a flat file is asked for. Only
 * suggested on export or creation: file handles and Drive ids opened stay linked to their own names. A title that
 * ends in a Studio extension, as a file's name does, loses it first.
 */
export function studioFileName(title: string, suffix = '', kind: StudioFileKind = 'package') {
  const stem = title
    .trim()
    .replace(/\.(?:mbs(?:\.json)?|json)$/i, '')
    .trimEnd();
  return (stem || 'Untitled') + suffix + STUDIO_FILE_EXTENSIONS[kind];
}

/**
 * Whether `name` is a Studio file's, of either kind or of `kind`: Drive's library lists flat files alone until E3-28
 * reads packages there, and never treats unrelated JSON as a Studio file.
 */
export function isStudioFileName(name: string, kind?: StudioFileKind) {
  if (kind === 'flat') return /\.mbs\.json$/i.test(name);
  if (kind === 'package') return /\.mbs$/i.test(name);
  return /\.mbs(?:\.json)?$/i.test(name);
}

/** The kind a file of `name` is saved as: a flat file for `.mbs.json`, a package for `.mbs`, else undefined. */
export function studioFileKindOfName(name: string): StudioFileKind | undefined {
  return isStudioFileName(name, 'flat') ? 'flat' : isStudioFileName(name, 'package') ? 'package' : undefined;
}

/** The file pickers' types: both kinds, `first` first. */
export function studioFileTypes(first: StudioFileKind = 'package') {
  return first === 'package'
    ? [STUDIO_FILE_TYPES.package, STUDIO_FILE_TYPES.flat]
    : [STUDIO_FILE_TYPES.flat, STUDIO_FILE_TYPES.package];
}
/** The open picker's types: a package or a flat file, which the open tells apart by content. */
export const labelFileTypes = studioFileTypes();

/** A file `openDocument` opened: the file, its name and handle, and an empty carry, which v6 files never need. */
export interface OpenedDocumentFile extends OpenedStudioFile {
  readonly carry: V5Carry;
  readonly name: string;
  readonly handle?: FileSystemFileHandle;
  /** The file's `lastModified` where it has a handle: a save to the handle passes it back (`SaveDocumentOptions`). */
  readonly modified?: number;
  /** The file's content fingerprint where it has a handle, passed back with `modified` (`fileFingerprint`). */
  readonly fingerprint?: FileFingerprint;
}

/**
 * What tells a file's content apart, cheaply (story E3-23, question 20): its size and a SHA-256 of a flat file whole,
 * or of a package from the start of its zip central directory to its end, which holds every entry's name, sizes and
 * CRC-32, so that a package of 500 MB is never hashed whole.
 */
export interface FileFingerprint {
  size: number;
  sha256: string;
}

/**
 * The fingerprint of `file`, read as a file of `kind` (`FileFingerprint`). A read that fails rejects as
 * `readFileBytes` says: a file that changed on disk is a `NotReadableError` in every browser.
 */
export async function fileFingerprint(file: Blob, kind: StudioFileKind): Promise<FileFingerprint> {
  const from = kind === 'package' ? await centralDirectoryStart(file) : 0;
  return { size: file.size, sha256: await sha256(await readFileBytes(file.slice(from))) };
}

/**
 * Where the zip central directory of `file` starts, by its end record (and the zip64 one where the offset does not fit
 * in 32 bits); the last 64 KiB where no end record is found, as in a file that is no zip.
 */
async function centralDirectoryStart(file: Blob): Promise<number> {
  const tailStart = Math.max(0, file.size - (22 + 0xffff));
  const tail = new DataView(await readFileBytes(file.slice(tailStart)));
  const fallback = Math.max(0, file.size - 0x10000);
  for (let at = tail.byteLength - 22; at >= 0; at--) {
    if (tail.getUint32(at, true) !== 0x06054b50) continue;
    const offset = tail.getUint32(at + 16, true);
    if (offset !== 0xffffffff) return offset <= file.size ? offset : fallback;
    // Zip64: the locator before the end record names the zip64 end record, which holds the offset.
    if (at < 20 || tail.getUint32(at - 20, true) !== 0x07064b50) return fallback;
    const record = Number(tail.getBigUint64(at - 12, true));
    if (record + 56 > file.size) return fallback;
    const zip64 = new DataView(await readFileBytes(file.slice(record, record + 56)));
    if (zip64.getUint32(0, true) !== 0x06064b50) return fallback;
    const start = Number(zip64.getBigUint64(48, true));
    return start <= file.size ? start : fallback;
  }
  return fallback;
}

/**
 * A save the user stopped (story E3-23): the save picker closed without a choice, whose `AbortError` is its `cause`.
 * Nothing was written, and the editor says nothing. Any other `AbortError` is no cancel, and is said: a read the
 * browser aborted, or a write it stopped (`SaveStoppedError`).
 */
export class SaveCancelledError extends Error {
  constructor(cause: unknown) {
    super('The save was cancelled.', { cause });
    this.name = 'SaveCancelledError';
  }
}

/**
 * A write the browser stopped without the user (story E3-23), whose `AbortError` is its `cause`: Chromium aborts
 * `createWritable` where it cannot make the file's swap copy, and a writable's `close` where Safe Browsing or a
 * security policy blocks the file, as it does a download. The browser leaves the file as it was; the status line says
 * so with E7-14's "Stopped. Nothing was written.", so that a save never fails silently.
 */
export class SaveStoppedError extends Error {
  constructor(cause: unknown) {
    super('Stopped. Nothing was written.', { cause });
    this.name = 'SaveStoppedError';
  }
}

const aborted = (error: unknown) => error instanceof DOMException && error.name === 'AbortError';
/** `error` as the save picker rejects with it: an `AbortError` is the save cancelled. */
const cancelled = (error: unknown): unknown => (aborted(error) ? new SaveCancelledError(error) : error);
/** `error` as `createWritable`, a write or a writable's `close` rejects with it: an `AbortError` is a write stopped. */
const stopped = (error: unknown): unknown => (aborted(error) ? new SaveStoppedError(error) : error);

/**
 * Save found the file it would write over changed since the design was opened from it or last saved to it: both its
 * `lastModified` and its content (story E3-23, question 20). Nothing was written; the editor asks whether to replace
 * the file or save the design as a new one.
 */
export class FileChangedSinceError extends Error {
  readonly fileName: string;
  constructor(fileName: string) {
    super(`${fileName} has changed since it was opened or last saved.`);
    this.name = 'FileChangedSinceError';
    this.fileName = fileName;
  }
}

/**
 * The message of an error of a file or of the engine: an `EngineError` is a plain value with its own `message`. The
 * browser's refusal to read a file that changed on disk or went away (`isFileReadError`), which no Studio path should
 * let through, says so as `file.changed` does, never in the browser's words (story E3-23).
 */
export const fileErrorMessage = (error: unknown): string =>
  isFileReadError(error)
    ? fileChangedError().message
    : error instanceof Error
      ? error.message
      : isEngineError(error)
        ? error.message
        : String(error);

/**
 * A file `openDocument` could not read: `message` is the sentence to show, naming the file (`studioFileErrorText`,
 * the old-format message of E3-16 among them), or the engine's or the browser's own message; `cause` is the error.
 */
export class StudioFileOpenError extends Error {
  readonly fileName: string;
  /** Whether `message` is a Studio file's refusal (`studioFileErrorText`), not an error of the engine or the browser. */
  readonly refused: boolean;
  constructor(fileName: string, cause: unknown) {
    const text = studioFileErrorText(cause, fileName);
    super(text ?? fileErrorMessage(cause), { cause });
    this.name = 'StudioFileOpenError';
    this.fileName = fileName;
    this.refused = text !== undefined;
  }
}

/**
 * Reads `file`, or the one the user picks when none is given (`readStudioFile`, story E3-23). `beforeCheck` runs once
 * a file is chosen, before it is read: not when the picker is cancelled (story E2-47). Rejects with a
 * `StudioFileOpenError` once a file is chosen, with the picker's own error before.
 */
export async function openDocument(
  file: File | undefined,
  engine: StudioFileEngine,
  beforeCheck?: () => void,
): Promise<OpenedDocumentFile> {
  let handle: FileSystemFileHandle | undefined;
  if (!file && typeof window !== 'undefined' && (window as PickerWindow).showOpenFilePicker)
    [handle] = await (window as PickerWindow).showOpenFilePicker!({ types: labelFileTypes, multiple: false });
  const selected = file ?? (await handle?.getFile());
  if (!selected) throw new Error('No file selected');
  beforeCheck?.();
  try {
    const opened = await readStudioFile(selected, engine);
    return {
      ...opened,
      carry: emptyCarry(),
      name: selected.name,
      ...(handle && {
        handle,
        modified: selected.lastModified,
        fingerprint: await fileFingerprint(selected, opened.kind).catch((error: unknown) => {
          throw isFileReadError(error) ? fileChangedError() : error;
        }),
      }),
    };
  } catch (error) {
    throw new StudioFileOpenError(selected.name, error);
  }
}

/** What `saveDocument` takes beside the design. */
export interface SaveDocumentOptions extends StudioFileWriteOptions {
  /** The kind to write: the picker's choice, by the extension of the name chosen, wins where there is one. */
  kind: StudioFileKind;
  /** The handle to write to; the save picker opens without one. */
  existing?: FileSystemFileHandle;
  /** The name the picker or the download suggests; `studioFileName` of the title by default. */
  suggestedName?: string;
  /** A file whose folder the save picker opens in, where it opens. */
  startIn?: FileSystemFileHandle;
  /**
   * The `lastModified` of the file behind `existing` when the design was opened from it or last saved to it
   * (`OpenedDocumentFile`, `SavedDocumentFile`), with its `fingerprint`. Where the file has another time now, its
   * content is compared with `fingerprint`: the same content (a sync client or a network drive moved the time) is
   * written over; other content, or a file that does not read, means another program, tab, device or person saved over
   * it, and the save rejects with `FileChangedSinceError`, writing nothing (question 20). A file the browser can no
   * longer find opens the save picker with its name. Without `modified`, the save writes over the file unchecked, as
   * Replace does.
   */
  modified?: number;
  /** The content fingerprint of the file behind `existing`, taken with `modified` (`fileFingerprint`). */
  fingerprint?: FileFingerprint;
  /**
   * Called once the handle to write through is known, before its writable is created: from then on, until the save
   * has ended, the file may no longer read as it did. A download, and a save that fails or is cancelled before that,
   * never call it.
   */
  beforeWrite?(): void;
}

/** What `saveDocument` wrote: the kind, and the handle where it wrote through one (undefined for a download). */
export interface SavedDocumentFile {
  kind: StudioFileKind;
  handle?: FileSystemFileHandle;
  /** The `lastModified` of the file written through `handle`, for the next save to it (`SaveDocumentOptions`). */
  modified?: number;
  /** The fingerprint of what was written through `handle`, for the next save to it (`SaveDocumentOptions`). */
  fingerprint?: FileFingerprint;
}

/** The `lastModified` of the file behind `handle`, undefined where the browser cannot read it. */
async function lastModified(handle: FileSystemFileHandle): Promise<number | undefined> {
  try {
    return (await handle.getFile()).lastModified;
  } catch {
    return undefined;
  }
}

/**
 * Writes `document` as a file of `options.kind` (`writeStudioFile`): to `existing`, unless the file changed since
 * (`modified`, `fingerprint`), or to the file the save picker gives, which offers both kinds, the asked one first, and
 * writes the kind of the name chosen; or, without a picker, as a download of the kind's media type.
 *
 * The file is written before any picker opens: the browser creates or empties the file picked as the picker returns,
 * so a refusal after it (`format.flat_file_too_large`, a package's, `file.changed`, `ResourceDataMissingError`, a
 * worker that stopped) would leave an empty file where the user chose. The picker offers the flat type only where the
 * flat file fits, and a name of the other kind writes that kind once picked. A write that fails is aborted, so the
 * browser leaves the file as it was; one that cannot read the opened file rejects with `file.changed`. The picker
 * closed without a choice rejects with `SaveCancelledError`, and a write the browser stopped with `SaveStoppedError`.
 *
 * The fingerprint of what is written is taken before the write: a package written over the file it was opened from
 * holds slices of that file, which no longer read once the write replaced it.
 */
export async function saveDocument(document: LabelDocument, options: SaveDocumentOptions): Promise<SavedDocumentFile> {
  const {
    existing,
    modified,
    fingerprint,
    startIn,
    suggestedName = studioFileName(document.title, '', options.kind),
    beforeWrite,
    ...write
  } = options;
  assertResolved(document);
  const built: Partial<Record<StudioFileKind, Blob>> = {
    [options.kind]: await writeStudioFile(document, options.kind, write),
  };
  // Another program or tab saved over the file since: the editor asks (question 20). A file gone opens the picker.
  const state = existing ? await fileState(existing, options.kind, modified, fingerprint) : 'unchanged';
  if (state === 'changed') throw new FileChangedSinceError(existing!.name);
  let handle = state === 'gone' ? undefined : existing;
  if (!handle && typeof window !== 'undefined' && (window as PickerWindow).showSaveFilePicker) {
    const flatFits = options.kind === 'flat' || flatFileSize(document, write.data) <= MAX_FLAT_FILE_BYTES;
    handle = await (window as PickerWindow).showSaveFilePicker!({
      suggestedName: state === 'gone' && existing ? existing.name : suggestedName,
      // A design too large for a flat file offers the package type alone, and no "All files" that would name another.
      ...(flatFits
        ? { types: studioFileTypes(options.kind) }
        : { types: [STUDIO_FILE_TYPES.package], excludeAcceptAllOption: true }),
      ...(startIn && { startIn }),
    }).catch((error: unknown) => {
      throw cancelled(error);
    });
  }
  const kind = (handle && handle !== existing && studioFileKindOfName(handle.name)) || options.kind;
  const contents = built[kind] ?? (await writeStudioFile(document, kind, write));
  if (handle) {
    const writtenFingerprint = await fileFingerprint(contents, kind).catch((error: unknown) => {
      throw isFileReadError(error) ? fileChangedError() : error;
    });
    beforeWrite?.();
    const writable = await handle.createWritable().catch((error: unknown) => {
      throw stopped(error);
    });
    try {
      await writable.write(contents);
      await writable.close();
    } catch (error) {
      await Promise.resolve()
        .then(() => writable.abort())
        .catch(() => {});
      throw isFileReadError(error) ? fileChangedError() : stopped(error);
    }
    const written = await lastModified(handle);
    return { kind, handle, ...(written !== undefined && { modified: written, fingerprint: writtenFingerprint }) };
  }
  const bytes = await readFileBytes(contents).catch((error: unknown) => {
    throw isFileReadError(error) ? fileChangedError() : error;
  });
  downloadBytes(new Uint8Array(bytes), {
    filename: suggestedName,
    mimeType: STUDIO_FILE_MEDIA_TYPES[kind],
  });
  return { kind };
}

/**
 * Whether the file behind `existing` is as the design left it at its open or last save (`modified`, `fingerprint`):
 * 'unchanged' where its time is the same, or its content is though the time moved, or there is no time to compare;
 * 'gone' where the browser can no longer find it; 'changed' otherwise, a file that does not read among them. The
 * content is read only once the time has moved.
 */
async function fileState(
  existing: FileSystemFileHandle,
  kind: StudioFileKind,
  modified: number | undefined,
  fingerprint: FileFingerprint | undefined,
): Promise<'unchanged' | 'changed' | 'gone'> {
  if (modified === undefined) return 'unchanged';
  try {
    const file = await existing.getFile();
    if (file.lastModified === modified) return 'unchanged';
    if (!fingerprint || file.size !== fingerprint.size) return 'changed';
    const now = await fileFingerprint(file, kind);
    return now.sha256 === fingerprint.sha256 ? 'unchanged' : 'changed';
  } catch (error) {
    return error instanceof DOMException && error.name === 'NotFoundError' ? 'gone' : 'changed';
  }
}
export async function sha256(data: ArrayBuffer) {
  const digest = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Whether a stored value is a v6 document, as `storedDocuments` writes one. */
const isStoredV6 = (value: unknown): value is StudioDocument =>
  !!value &&
  typeof value === 'object' &&
  (value as { format?: unknown }).format === 'makersbrain.studio' &&
  (value as { version?: unknown }).version === 6;

/**
 * How the browser stores documents in `documents` and `autosaves` since story E3-23 (`persistence/database.ts`): the
 * v6 flat file's document value (`v6FileDocument`), each resource with the base64 the database gives it, and none
 * where the blob store keeps its bytes (`detached` names those). A resource the database gives nothing for, whose bytes
 * the index lacks and which nothing uses, is left out, with the font faces made from it, as files leave it out. The
 * carry is not stored: a v6 document needs none, and reads back with an empty one. A value of any other form, as a v5
 * one a build before the switch stored, is not read (E3-24 clears those).
 */
export const storedDocuments: StoredDocumentCodec = {
  encode(document, _carry, data) {
    const file = v6FileDocument(document);
    const dropped = new Set<string>();
    const resources = (file.resources ?? []).flatMap((resource) => {
      const text = data(resource as Resource);
      if (text === undefined) {
        dropped.add(resource.sha256);
        return [];
      }
      return [text === null ? resource : { ...resource, dataBase64: text }];
    });
    if (!dropped.size) return { ...file, resources };
    const used = usedFaces(document).resources;
    for (const sha256 of dropped) if (used.has(sha256)) dropped.delete(sha256);
    return {
      ...file,
      resources,
      fonts: (file.fonts ?? []).filter((font) => !('resource' in font.source) || !dropped.has(font.source.resource)),
    };
  },
  decode(value, data) {
    if (!isStoredV6(value)) throw new Error('Not a stored v6 document.');
    const resources = (value.resources ?? []).map(({ dataBase64, ...resource }) => {
      if (dataBase64 !== undefined) data?.set(resource.sha256, dataBase64);
      return resource;
    });
    return { document: fromV6Document({ ...value, resources }), carry: emptyCarry() };
  },
  detached: (value) =>
    isStoredV6(value)
      ? (value.resources ?? []).filter((resource) => resource.dataBase64 === undefined).map(({ sha256 }) => sha256)
      : [],
};
