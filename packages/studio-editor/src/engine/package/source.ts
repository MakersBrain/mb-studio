// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Where a package's bytes come from (story E3-17, task 2). The reader asks for byte ranges, never for the whole file:
 * a `File` or a `FileSystemFileHandle`'s file answers with `Blob.slice`, and E3-28's Drive source with HTTP range
 * requests. `formats/format-adapter.ts`'s `RangeSource`, which E5's `openRange` passes on, is one.
 *
 * A read that fails rejects with its own error, never a package error: after a save to the same file handle, the old
 * `File` throws on every read (`NotReadableError` in Chromium, `AbortError` in Firefox; S7, "Lazy open from disk"),
 * so the caller opens the package again from the new file (`fileHandleSource`), and E3-28's source checks whether the
 * Drive file changed before it reports a refusal. A `Blob`'s read gives Firefox's as a `NotReadableError`, as Chromium
 * says (`readFileBytes`, core/resource-data.ts), which the editor reports as `file.changed` (story E3-23).
 */
import { readFileBytes } from '../../core/resource-data.js';

/** A package's bytes, read in ranges. */
export interface PackageSource {
  readonly size: number;
  /**
   * `length` bytes from `offset`. The reader asks only for ranges inside `size`; a source that answers with fewer
   * bytes fails the read (`RangeError`), as a file that changed would.
   */
  read(offset: number, length: number): Promise<Uint8Array>;
}

/** A source over a `File` or another `Blob`, which keeps the blob so that a writer can copy slices of it unread. */
export interface BlobPackageSource extends PackageSource {
  readonly blob: Blob;
}

/** A `File` or `Blob`, read with `Blob.slice`. */
export function blobSource(blob: Blob): BlobPackageSource {
  return {
    blob,
    size: blob.size,
    async read(offset, length) {
      return new Uint8Array(await readFileBytes(blob.slice(offset, offset + length)));
    },
  };
}

/**
 * Bytes in memory, read as views of them. The reader copies each resource into a buffer of its own, so a sink that
 * detaches what it is given never detaches these bytes.
 */
export function bytesSource(bytes: Uint8Array): PackageSource {
  return {
    size: bytes.length,
    async read(offset, length) {
      if (offset < 0 || offset + length > bytes.length) throw new RangeError('The read is outside the package.');
      return bytes.subarray(offset, offset + length);
    },
  };
}

/**
 * The file a `FileSystemFileHandle` holds now. After a save to the handle the previous `File` cannot be read, so the
 * package is opened again from this source.
 */
export async function fileHandleSource(handle: { getFile(): Promise<File> }): Promise<BlobPackageSource> {
  return blobSource(await handle.getFile());
}
