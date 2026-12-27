// SPDX-License-Identifier: AGPL-3.0-or-later
/** P11 with the browser's `DecompressionStream('deflate-raw')` (spike S7: no zip or inflate library). */
import { PackageError } from './errors.js';

/**
 * Input is fed in slices this large. The reader sees the output only after the browser has inflated a slice, and one
 * slice can inflate to about 1,032 times its size (16.9 MB), so P11's bound holds for what the reader keeps, while the
 * browser may produce up to one slice's output past the declared size before the reader stops it.
 */
export const INFLATE_SLICE = 16 * 1024;

/**
 * Inflates the raw deflate stream `raw` of entry `item` to exactly `size` bytes (P11): output past `size` is refused
 * with `package.size_mismatch` as soon as it appears, and nothing after it is examined; a stream that cannot be
 * decoded, ends before its final block or leaves bytes after it (the stream errors) is `package.malformed`. Output
 * short of `size` comes back short, for the caller's size check.
 */
export async function inflateRaw(raw: Uint8Array, size: number, item: number): Promise<Uint8Array> {
  const stream = new DecompressionStream('deflate-raw');
  const writer = stream.writable.getWriter();
  const reader = stream.readable.getReader();
  let writeFailed = false;
  const pump = (async () => {
    for (let at = 0; at < raw.length; at += INFLATE_SLICE)
      await writer.write(raw.subarray(at, at + INFLATE_SLICE) as Uint8Array<ArrayBuffer>);
    await writer.close();
  })().catch(() => {
    writeFailed = true;
  });
  const out = new Uint8Array(size);
  let produced = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (produced + value.length > size) {
        await reader.cancel().catch(() => undefined);
        await pump;
        throw new PackageError('package.size_mismatch', item);
      }
      out.set(value, produced);
      produced += value.length;
    }
  } catch (error) {
    if (error instanceof PackageError) throw error;
    await pump;
    throw new PackageError('package.malformed', item);
  }
  await pump;
  if (writeFailed) throw new PackageError('package.malformed', item);
  return produced === size ? out : out.subarray(0, produced);
}
