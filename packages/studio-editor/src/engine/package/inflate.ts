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
 * Inflates the raw deflate stream of entry `item`, which `input` gives in pieces, to exactly `size` bytes (P11): output
 * past `size` is refused with `package.size_mismatch` as soon as it appears, and nothing after it is read; a stream
 * that cannot be decoded, ends before its final block or leaves bytes after it (the stream errors) is
 * `package.malformed`. Output short of `size` comes back short, for the caller's size check. A piece is read only when
 * the stream has taken the one before, so the input is never held whole; an error of `input` (the source's read) is
 * thrown as it is.
 */
export async function inflateRaw(input: AsyncIterable<Uint8Array>, size: number, item: number): Promise<Uint8Array> {
  const stream = new DecompressionStream('deflate-raw');
  const writer = stream.writable.getWriter();
  const reader = stream.readable.getReader();
  const pieces = input[Symbol.asyncIterator]();
  let writeFailed = false;
  let source: { error: unknown } | undefined;
  const pump = (async () => {
    for (;;) {
      let next: IteratorResult<Uint8Array>;
      try {
        next = await pieces.next();
      } catch (error) {
        source = { error };
        await writer.abort(error).catch(() => undefined);
        return;
      }
      if (next.done) break;
      const piece = next.value;
      for (let at = 0; at < piece.length; at += INFLATE_SLICE)
        await writer.write(piece.subarray(at, at + INFLATE_SLICE) as Uint8Array<ArrayBuffer>);
    }
    await writer.write(new Uint8Array(0));
    await writer.close();
  })().catch(async () => {
    writeFailed = true;
    await pieces.return?.();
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
    if (source) throw source.error;
    throw new PackageError('package.malformed', item);
  }
  await pump;
  if (source) throw source.error;
  if (writeFailed) throw new PackageError('package.malformed', item);
  return produced === size ? out : out.subarray(0, produced);
}

/** `inflateRaw` of a stream held whole. */
export function inflateBytes(raw: Uint8Array, size: number, item: number): Promise<Uint8Array> {
  return inflateRaw(
    (async function* () {
      yield raw;
    })(),
    size,
    item,
  );
}
