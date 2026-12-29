// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The `.mbs` packages the editor opens and saves (story E3-23), served where the reader of story E3-17 and the writer
 * of story E3-18 run: in the engine worker, beside the `Engine`'s methods (`engine-methods.ts`), or in the host that
 * calls them for tests and tools (`createLocalEngine`). They are not `Engine` methods: mb-studio-sdk's contract knows
 * nothing of files.
 *
 * - `openPackage` opens a package lazily (the reader's steps 1 to 7: the end record, the central directory, every
 *   local header, `mimetype` and `document.json`, which `validate` checks with `container: 'package'`) and keeps it
 *   open under an id. It reads no resource. It gives the document, in the canonical shape with the file's own numbers,
 *   as the flat reader gives one (`formats/flat-file.ts`, `readFlatFile`), and where each resource's bytes lie in the
 *   file where the entry is stored, so that the page takes them as slices of the file it holds, unread.
 * - `checkPackageResources` reads and checks resources of an open package (step 8: CRC-32 and SHA-256), gives their
 *   checked bytes, and reports a refusal of step 8 with its code; `readPackageResource` gives one resource's checked
 *   bytes. The page runs the check at the open, for the first page, and in the background after it
 *   (`copyPackageResources`, `formats/studio-file.ts`), as S7's record asks ("Consequences for the plan"), and keeps the
 *   bytes it is given, so that the design no longer needs the file once they are checked.
 * - `writePackage` writes a document as a package: each resource the page names (`fromOpened`) from the open package
 *   it was opened from (`openedPackageResources`: a checked entry as a slice, an unchecked one checked first), else
 *   from the `Blob` the page gives for its hash, which the writer reads once and holds to the hash. The page names the
 *   resources it still holds as slices of the opened file: once the background copy moved one to the blob store, its
 *   bytes come from there, so that a save no longer reads a file that may have changed on disk.
 * - `closePackage` lets an open package go, once the editor no longer holds a document read from it.
 *
 * A refusal of the reader or the writer crosses as an `EngineError` (`packageEngineError`): the contract's code and
 * fixed message, `details.item` as the contract gives it, and `details.field` `/resources` where the contract writes
 * `"resources"` (story E3-17's `errors.ts`: a package error is not an `EngineError` until it is mapped). A file the
 * browser can no longer read, because it changed on disk or went away since it was opened, crosses as
 * `file.changed` (`fileChangedError`), as the page reports its own reads of it.
 */
import { canonicalDocument } from '../model/canonical.js';
import type { Sha256, StudioDocument } from '../model/generated.js';
import { isEngineError, type EngineError, type ValidationResult } from './engine.js';
import { unknownError } from './host.js';
import { PackageError, isPackageError } from './package/errors.js';
import { openPackage, type OpenedPackage } from './package/reader.js';
import { blobSource } from './package/source.js';
import { openedPackageResources, writePackage, type PackageResourceSources } from './package/writer.js';

/** Where a resource of an open package lies, as `openPackage` gives it. */
export interface PackageResourceInfo {
  /** The resource's index in `document.resources`. */
  readonly item: number;
  readonly sha256: Sha256;
  /** Its entry's index in the zip's central directory, which `details.item` of a CRC-32 or size refusal names. */
  readonly entry: number;
  /**
   * Where its bytes lie in the file, `[start, end)`, where its entry is stored: the page slices its own `File` there.
   * Absent where another zip tool deflated it: `checkPackageResources` and `readPackageResource` give its bytes.
   */
  readonly span?: readonly [start: number, end: number];
}

/** A package `openPackage` opened. */
export interface OpenedPackageInfo {
  /** The open package's id, for the calls that read or copy it, and `closePackage`. */
  readonly id: string;
  /** The document, validated: the canonical shape (`canonicalDocument`) of `document.json` with its own numbers. */
  readonly document: StudioDocument;
  /** One entry for each resource of the document, in its order. */
  readonly resources: readonly PackageResourceInfo[];
  /** The resources the first page needs, by index (the reader's `pageResources(0)`), in the order of their data. */
  readonly firstPage: readonly number[];
}

/** What `writePackage` takes beside the document. */
export interface WritePackageOptions {
  /** `meta.json`'s `generator.version` (P17): the build's version. */
  readonly generatorVersion: string;
  /** The open package the document was read from, whose entries are copied as slices. */
  readonly opened?: string;
  /**
   * The resources copied from `opened`, by SHA-256: those the page still holds as slices of the opened file. Every
   * other resource comes from `blobs`. Absent: every resource the open package has.
   */
  readonly fromOpened?: readonly Sha256[];
  /** The bytes of each resource, by SHA-256, where the open package has none: the page's index (`resourceBlobs`). */
  readonly blobs?: Readonly<Record<Sha256, Blob>>;
}

/** The package methods (story E3-23), as the module's comment describes them. */
export interface PackageMethods {
  /** Opens `file` lazily, as the module's comment says; rejects with the refusal of steps 1 to 7. */
  openPackage(file: Blob): Promise<OpenedPackageInfo>;
  /** The checked bytes of one resource (step 8). */
  readPackageResource(id: string, item: number): Promise<Uint8Array>;
  /**
   * Reads and checks `items` (step 8), in their order, and gives their checked bytes in the same order; rejects with the
   * first refusal, for the item it names.
   */
  checkPackageResources(id: string, items: readonly number[]): Promise<Uint8Array[]>;
  /** Writes a package of the canonical `document.json` bytes `json`; rejects as `writePackage` rejects. */
  writePackage(json: Uint8Array, options: WritePackageOptions): Promise<Blob>;
  /** Lets the open package `id` go; an id that names none is ignored. */
  closePackage(id: string): Promise<void>;
}

/** The code of the error the package calls reject with for an id that names no open package. */
export const PACKAGE_CLOSED = 'package.closed';

/** The error for an id that names no open package: the worker that held it stopped, or the page closed it. */
export const packageClosedError = (): EngineError => ({
  version: 1,
  code: PACKAGE_CLOSED,
  message: 'The package is no longer open.',
});

/** The code of the error for a file the browser can no longer read: it changed on disk, or went away. */
export const FILE_CHANGED = 'file.changed';

/**
 * The error for a file the browser can no longer read since it was opened, as the module's comment says, with E3-28's
 * English copy for a file that changed while it was read, the nearest the stories give.
 */
export const fileChangedError = (): EngineError => ({
  version: 1,
  code: FILE_CHANGED,
  message: 'The file changed while loading. Open it again.',
});

/**
 * Whether `error` is the browser's refusal to read a `File`, or a slice of one, that changed on disk or went away since
 * it was picked (`NotReadableError`, `NotFoundError`), as Node's `fs.openAsBlob` refuses too.
 */
export const isFileReadError = (error: unknown): boolean =>
  error instanceof DOMException && (error.name === 'NotReadableError' || error.name === 'NotFoundError');

/** A package refusal as an `EngineError`, as the module's comment says. */
export function packageEngineError(error: PackageError): EngineError {
  const details = error.details && {
    ...(error.details.item !== undefined && { item: error.details.item }),
    ...(error.details.field !== undefined && { field: `/${error.details.field}` }),
  };
  return {
    version: 1,
    code: error.code,
    message: error.message,
    ...(details && Object.keys(details).length && { details }),
  };
}

/**
 * `error` as the package calls reject with it: an `EngineError`, a package refusal mapped, a file the browser no longer
 * reads as `file.changed`, anything else unknown.
 */
const asEngineError = (error: unknown): EngineError =>
  isEngineError(error)
    ? error
    : isPackageError(error)
      ? packageEngineError(error)
      : isFileReadError(error)
        ? fileChangedError()
        : unknownError();

/** What the package methods take. */
export interface PackageHostOptions {
  /**
   * Check the reader's browser floor before an open (`checkDeflateFloor`, the default). Node's `DecompressionStream`
   * accepts bytes after a final deflate block, so its tests turn it off, as the reader's do.
   */
  checkFloor?: boolean;
}

const decoder = new TextDecoder();

/** An id for an open package that no other open package of any worker of the page has. */
function newId(count: number): string {
  return globalThis.crypto?.randomUUID?.() ?? `package-${Date.now().toString(36)}-${count}`;
}

/**
 * The package methods over `validate`, the engine's `validate` of a package's `document.json` (E2-40), in the host
 * that calls them. The open packages are kept here, by id, until `closePackage`.
 */
export function createPackageMethods(
  validate: (json: Uint8Array) => Promise<ValidationResult>,
  options: PackageHostOptions = {},
): PackageMethods {
  const open = new Map<string, OpenedPackage>();
  let count = 0;
  const opened = (id: string): OpenedPackage => {
    const found = open.get(id);
    if (!found) throw packageClosedError();
    return found;
  };
  const guarded =
    <A extends unknown[], R>(method: (...args: A) => Promise<R>) =>
    async (...args: A): Promise<R> => {
      try {
        return await method(...args);
      } catch (error) {
        throw asEngineError(error);
      }
    };
  return {
    openPackage: guarded(async (file: Blob) => {
      const pkg = await openPackage(blobSource(file), {
        mode: 'lazy',
        checkFloor: options.checkFloor,
        // The document with the file's own numbers, as the flat reader keeps them: the module reads some path
        // coordinates one unit in the last place away (`readFlatFile`), and the reader keeps the document `validate`
        // returns, so it is given this one once `validate` accepts the bytes.
        async validate(json) {
          const result = await validate(json);
          if (!result.valid) return result;
          return { valid: true, document: canonicalDocument(JSON.parse(decoder.decode(json)) as StudioDocument) };
        },
      });
      const entries = new Map(
        pkg
          .entries()
          .filter((entry) => entry.role === 'resource')
          .map((entry) => [entry.hash, entry]),
      );
      const resources = (pkg.document.resources ?? []).map((resource, item): PackageResourceInfo => {
        // The lazy reader refuses a resource without an entry only when it reads it (step 8): the open refuses it
        // here, as the eager reader does, whatever page uses it.
        const entry = entries.get(resource.sha256);
        if (!entry) throw new PackageError('package.missing_resource', item);
        return {
          item,
          sha256: resource.sha256,
          entry: entry.index,
          // A stored entry's data is the resource's bytes, which step 5 placed and the length check holds.
          ...(entry.method === 0 && { span: [entry.dataStart, entry.dataStart + entry.compressed] as const }),
        };
      });
      const id = newId(++count);
      open.set(id, pkg);
      return { id, document: pkg.document, resources, firstPage: pkg.pageResources(0) };
    }),
    readPackageResource: guarded(async (id: string, item: number) => opened(id).readResource(item)),
    checkPackageResources: guarded(async (id: string, items: readonly number[]) => {
      const bytes: Uint8Array[] = [];
      await opened(id).loadResources(items, { take: (index, data) => (bytes[index] = data) });
      return bytes;
    }),
    writePackage: guarded(async (json: Uint8Array, write: WritePackageOptions) => {
      const document = JSON.parse(decoder.decode(json)) as StudioDocument;
      const from = write.opened === undefined ? undefined : open.get(write.opened);
      const lookups: PackageResourceSources[] = [];
      if (from) {
        const copied = openedPackageResources(from);
        const named = write.fromOpened && new Set(write.fromOpened);
        lookups.push(named ? (resource) => (named.has(resource.sha256) ? copied(resource) : undefined) : copied);
      }
      if (write.blobs) {
        const blobs = write.blobs;
        lookups.push((resource) => (Object.hasOwn(blobs, resource.sha256) ? blobs[resource.sha256] : undefined));
      }
      const written = await writePackage({ document, generatorVersion: write.generatorVersion, resources: lookups });
      return written.blob;
    }),
    async closePackage(id: string) {
      open.delete(id);
    },
  };
}
