// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The reader's own memory, in Node (run with --expose-gc):
 *
 * - `long-names`: from the independent review of the S7 record: a 65.8 MB file of 1,004 central-directory entries
 *   with 65,535-byte names and nothing else; how much the reader allocates before it refuses the file (no local
 *   headers). Peak resident set sampled every millisecond. `bytes`: the file as an in-memory buffer (`BytesSource`,
 *   whose reads are views); `blob`: the same bytes as a Blob (`BlobSource`, as a File), whose reads copy the 65.8 MB
 *   central directory into memory first.
 * - `every-page`: out/package-20p.mbs opened and every resource read, as a session that visits every page would; the
 *   bytes the reader's cache still holds afterwards (a resource's reads are dropped once it has been read).
 *
 *   node --expose-gc tools/reader-memory.mjs
 */
import { openAsBlob } from 'node:fs';
import { resolve } from 'node:path';
import { PackageReader } from '../src/package-reader.ts';
import { BlobSource, BytesSource } from '../src/source.ts';
import { root } from './lib.mjs';

const mb = (bytes) => Math.round(bytes / 1e5) / 10;

{
  const n = 1004;
  const nameLength = 65535;
  const directory = new Uint8Array(n * (46 + nameLength));
  const view = new DataView(directory.buffer);
  for (let i = 0; i < n; i++) {
    const at = i * (46 + nameLength);
    view.setUint32(at, 0x02014b50, true);
    view.setUint16(at + 28, nameLength, true);
    directory.fill(0x61, at + 46, at + 46 + nameLength);
    for (let digit = 0, rest = i; digit < 4; digit++, rest = Math.floor(rest / 10))
      directory[at + 46 + digit] = 0x30 + (rest % 10);
  }
  const file = new Uint8Array(directory.length + 22);
  file.set(directory, 0);
  const end = new DataView(file.buffer, directory.length);
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, n, true);
  end.setUint16(10, n, true);
  end.setUint32(12, directory.length, true);
  end.setUint32(16, 0, true);
  const blob = new Blob([file]);
  for (const source of ['bytes', 'blob']) {
    globalThis.gc?.();
    await new Promise((r) => setTimeout(r, 50));
    const before = process.memoryUsage().rss;
    let peak = before;
    const timer = setInterval(() => (peak = Math.max(peak, process.memoryUsage().rss)), 1);
    const start = performance.now();
    let result;
    try {
      await PackageReader.open(source === 'bytes' ? new BytesSource(file) : new BlobSource(blob));
      result = 'accepted';
    } catch (error) {
      result = error.code ?? String(error);
    }
    clearInterval(timer);
    peak = Math.max(peak, process.memoryUsage().rss);
    console.log(
      JSON.stringify({
        case: 'long-names',
        source,
        fileMB: mb(file.length),
        result,
        ms: Math.round(performance.now() - start),
        rssBeforeMB: mb(before),
        peakRssMB: mb(peak),
        riseMB: mb(peak - before),
      }),
    );
  }
}

{
  const file = await openAsBlob(resolve(root, 'out/package-20p.mbs'));
  const reader = await PackageReader.open(new BlobSource(file), { localHeaders: 'open' });
  await reader.checkMimetype();
  const { document } = await reader.readDocument();
  let read = 0;
  for (let item = 0; item < document.resources.length; item++) read += (await reader.readResource(item)).length;
  const cached = reader.cache.chunks.reduce((sum, chunk) => sum + chunk.bytes.length, 0);
  console.log(
    JSON.stringify({
      case: 'every-page',
      resources: document.resources.length,
      resourceBytesRead: read,
      cacheChunks: reader.cache.chunks.length,
      cacheBytesHeld: cached,
    }),
  );
}
