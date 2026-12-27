// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Drive quota of a lazy open. Google's limits page (read 2026-12-27): a media download (`files.get` or
 * `revisions.get` with `alt=media`) costs 200 quota units, a metadata `files.get` 5, and a user may spend 325,000 units
 * a minute per project. Each ranged read of the reader is one media request.
 *
 * - Measured: the first page of out/package-20p.mbs and out/package-1004.mbs as the Drive runs open it (step 5 beside
 *   the content, a 128 KiB head read), over a counting source in Node, with local-header reads merged across gaps of
 *   0, 64 KiB and 1 MiB.
 * - Computed: step 5 alone for a package at X3's size, 1,000 resources of 500,000 bytes (500 MB), with the reader's
 *   merge rule (ranges sorted, joined when the gap is at most the merge gap).
 * - The background copy of a whole package in ranges of 8 and 32 MiB.
 *
 *   node tools/quota.mjs
 */
import { openAsBlob } from 'node:fs';
import { resolve } from 'node:path';
import { firstPage } from '../src/first-page.ts';
import { BlobSource } from '../src/source.ts';
import { root } from './lib.mjs';

const MEDIA = 200;
const METADATA = 5;
const PER_MINUTE = 325_000;
const gaps = [0, 64 * 1024, 1024 * 1024];

for (const name of ['package-20p.mbs', 'package-1004.mbs']) {
  const file = await openAsBlob(resolve(root, 'out', name));
  for (const mergeGap of gaps) {
    const source = new BlobSource(file);
    const result = await firstPage(source, { localHeaders: 'parallel', head: 128 * 1024, mergeGap });
    const requests = result.reads;
    // Metadata before the open, the version check after it.
    const units = requests * MEDIA + 2 * METADATA;
    console.log(
      JSON.stringify({
        kind: 'measured first page',
        package: name,
        bytes: file.size,
        entries: result.entries,
        mergeGap,
        mediaRequests: requests,
        bytesRead: result.bytesRead,
        quotaUnits: units,
        shareOfMinute: +(units / PER_MINUTE).toFixed(3),
      }),
    );
  }
}

// X3's package: 1,000 resources of 500,000 bytes after the four fixed entries, names of 74 bytes, as P19 lays them out.
const entries = [];
let offset = 0;
for (const [nameLength, size] of [
  [8, 38],
  [13, 100_000],
  [9, 300],
  [13, 20_000],
  ...Array.from({ length: 1000 }, () => [74, 500_000]),
]) {
  entries.push({ offset, nameLength });
  offset += 30 + nameLength + size;
}
for (const mergeGap of [0, 64 * 1024, 1024 * 1024]) {
  const ranges = entries.map((e) => [e.offset, 30 + e.nameLength + 64]);
  const merged = [];
  for (const [at, length] of ranges) {
    const last = merged.at(-1);
    if (last && at <= last[0] + last[1] + mergeGap) last[1] = Math.max(last[1], at + length - last[0]);
    else merged.push([at, length]);
  }
  const bytesRead = merged.reduce((sum, [, length]) => sum + length, 0);
  console.log(
    JSON.stringify({
      kind: 'computed step 5',
      package: 'X3: 1,000 resources of 500,000 bytes',
      bytes: offset,
      mergeGap,
      mediaRequests: merged.length,
      bytesRead,
      quotaUnits: merged.length * MEDIA,
      shareOfMinute: +((merged.length * MEDIA) / PER_MINUTE).toFixed(3),
    }),
  );
}
for (const [label, size] of [
  ['package-20p.mbs', 50_188_116],
  ['X3: 500 MB', 500_000_000],
]) {
  for (const chunk of [8, 32].map((mib) => mib * 1024 * 1024)) {
    const requests = Math.ceil(size / chunk);
    console.log(
      JSON.stringify({
        kind: 'computed background copy',
        package: label,
        chunk,
        mediaRequests: requests,
        quotaUnits: requests * MEDIA,
        perResourceInstead: label.startsWith('X3') ? 1000 * MEDIA : 23 * MEDIA,
      }),
    );
  }
}
