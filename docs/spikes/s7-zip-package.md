<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# Spike S7: the zip package, lazy reads from disk and from Drive

Decision record for spike S7 of the [universal editor
plan](../universal-editor-plan.md#103-spikes). Spike code: branch
`spike/s7-zip-package` of `mb-studio`, folder `spikes/s7/` (its own
`package.json` and Cargo workspace, outside the product build), with logs in
`spikes/s7/evidence/` and the commands in `spikes/s7/README.md`: commit
`40220cc` for the first version of this record, `9086b31` and `b444490`
for the fixes an independent review and its re-check asked for, and
`139332c` for the real-Drive and phone runs of 2026-12-27, and `3b7d198`
for the Drive version check of the same day. It builds the
Studio module from mb-studio-sdk `16d268b`, the commit in
`.github/studio-sdk-ref`, and reads the package contract,
`schema/studio-package.md`, and its fixtures from there. The test packages (50
MB of generated JPEGs) are not committed; `npm run generate` writes them
again. Run on 2026-12-26 and, after the review, on 2026-12-27 (UTC), on a
24-thread desktop (i7-13700K) shared with other work; each log line carries
the load average. The real-Drive runs, on 2026-12-27, also used a Mac and an
Android phone
([Real Drive and phone runs](#real-drive-and-phone-runs-2026-12-27)).

The review reran the measurements in its own clone (they reproduced) and
wrote a differential test of 3,306 packages with the reference reader's
results. That test found three faults in the reader that the 83 fixtures
miss: the order of refusals in `parallel` mode, JSON that a duplicate member
hides, and deep nesting. The review also showed that the record's claim that
an open can pin Drive's head revision was wrong, and asked for the quota, the
browser floor, the writer's copies and the reader's memory to be measured.
This version answers each point; the review's generator and harness are now
part of the spike
(`rust/check/src/bin/diff-cases.rs`, `tools/diff-test.mjs`).

## Question

Zip package: fflate in TypeScript or the zip crate in WASM. Reading parts of a
Drive file with HTTP range requests. Done when a 50 MB package is opened
lazily from disk and from Drive. The spike was also asked for: the added bytes
and where they land, lazy reading, write speed and peak memory, licence and
maintenance, the fit with the engine worker and its resource store; time to
first page from disk (input `File`, File System Access) with and without CPU
throttling; whether Drive v3 honours `Range` from a browser with a bearer
token, and the round trips of a lazy open; X6's limits and which library
enforces them before inflating; and what saving costs, next to autosave under
100 ms and saving to Drive.

## Answer

Read and write the package **in TypeScript in the engine worker, with no zip
library**: a lazy reader over a byte source (`Blob.slice` of the opened `File`,
or `fetch` with `Range` for Drive) that makes the contract's checks itself and
inflates its two deflated entries, `document.json` and `meta.json`, with the
browser's `DecompressionStream('deflate-raw')`; SHA-256 from `crypto.subtle`;
and a writer that builds the new package as a `Blob` of new header bytes and
slices of the opened file, so entries checked in the session are copied
without being read again. The spike's reader and writer are 5,900 bytes
brotli in the engine worker's chunk and add nothing to the Studio module.
They return the reference reader's result for all 83 fixture rows in Chromium
147 and 156, Firefox 148 and WebKit 26.4, and for 3,218 of the differential
test's 3,315 packages in each of them; the other 97 are deflate streams with
a distance before the start of the output, which the reference inflates and
the browsers' zlib refuses (an SDK follow-up). `deflate-raw` sets the floor:
Chrome 103, Firefox 113, Safari 16.4.

No library, because the contract's checks are most of a reader and none of the
three candidates makes them: of the 68 invalid fixtures, fflate's `unzipSync`
refuses 9, the zip crate 22 and rc-zip 21, each with its own error and never
the contract's code, and all three accept duplicate names, `..` and absolute
names, local headers whose CRC-32, sizes or name disagree with the central
directory, a deflated `mimetype`, and entries compressed 222 and 136 times,
which they inflate. What a library adds is inflate and CRC-32, which the
browser covers. fflate's `Inflate` cannot see bytes after the final block
(P11), its streaming `Zip` writes packages that P9 refuses, and its other API
takes the whole file. The zip crate would add 41.5 KB brotli to every load of
the Studio module (rc-zip 143 KB) and still need the contract's checks around
it; to read lazily it would need synchronous range reads under `Read + Seek`,
which block the worker.

From disk the first page takes 47 ms in Chromium, 168 ms at 4x CPU throttling
and 250 ms at 6x, 59 ms in Firefox and 45 ms in WebKit, and reads 2.86 MB of
the 50.2 MB file. "First page" here is steps 1 to 5, `document.json` read
and validated by the Studio module, and page 1's four resources read and
checked, on the page's main thread: it leaves out `putResource` (17, 60 and
90 ms more at 1x, 4x and 6x), the notices and rendering. CDP's throttling
slows only the main thread, so the same open in a dedicated worker stays at
44 to 47 ms "at 6x"; a phone is the real measure. About half of the time is
the v6 validation. A `FileSystemFileHandle` reads like an input `File`. A
save to the same handle makes the old `File` unreadable, so the reader then
moves to the new file.

From Drive, range reads work from a page with a bearer token. On the real
Drive on 2026-12-27, in Chrome and Firefox on a Mac, Chromium on Linux and
Chrome on an Android phone (Safari not covered), `files.get` media answered
ranges with 206, eight parallel ranges and the lazy opens worked, and a
resumable upload exposed `Location` and each 308 its `Range`. Drive exposes
`Content-Length` but not `Content-Range` on a 206, so the size comes from the
file's metadata. **Do not pin the head revision**: Google documents revision
content only for revisions marked "Keep Forever", which an open would have to
write first (at most 200 per file, counted against storage); the real Drive
served it without, but that is undocumented and can change. Read
`files/{id}?alt=media` and check **`headRevisionId` and the size, not
`version`**, after the open and before each later batch of reads: in the one
run that recorded it, Drive moved `version` from 1 to 2 within 40 s of a
resumable create with the content unchanged, and every check on that fresh
file then started the open again for nothing (the Mac runs started again the
same way, without saying which value moved). A later check moved it by one
within 3 s of a small multipart create and of a v3 media update alike. Use
**`no-store`** for every request, as Studio's Drive client already does: with
`default` or `no-cache` Chromium runs requests for one URL one at a time, and
an open with `no-cache` took 30 to 36 s on the real Drive against 3.2 to 6.5 s
with `no-store`.
Firefox showed no difference in one sample, though against the mock its
`no-store` costs a preflight per request; WebKit was measured only against the
mock. Several ranges in one request fail with a network error. Against a
Drive-like server at 80 ms and 20 Mbit/s the first page shows 1.9 s after the
metadata request starts, the version check included, against 20.4 s for
today's whole download; at 300 ms and 20 Mbit/s about 3.7 s (the cold open,
3.1 s, plus the check's two round trips; 3.6 s with a warm connection). The
real Drive is slower than that model: the four `rangeFirst100*` waited 1.0 to
1.8 s for their first byte (every ranged read 0.87 to 1.84 s), whatever the
bandwidth, so the first page took 3.2 to 7.3 s with `no-store` after a
metadata request of 0.5 to 1 s (4.5 to 7.4 s with it and the check where the
open did not start again, against the mock's 1.9 s), while the whole 50 MB
took 2.5 to 3 s on the runs' fast links. A Drive open should therefore make as
few sequential requests as it can (at most two waves after the metadata
request, where the spike's reader took 3 or 4 in most real-Drive opens), and
reopening an unchanged file should read a local copy keyed by
`headRevisionId`, not Drive. No first open from Drive met X2's 3 s in these
runs; the product owner decided on 2026-12-27 that X2's 3 s covers opening
from disk and reopening from the local copy, not a first open from Drive (E3
question 15). Each
ranged read is a media request that costs 200 of the 325,000 quota units a
user may spend a minute: about 5,600 for this package (5,605 to 6,405 on the
real Drive), but about 200,000 for a package at X3's size with 1,000 large
images, because step 5 reads each local header. **The gates before E3 ships
Drive packages (the switch release) passed on 2026-12-27:** the check against
the real Drive with the product owner's token (`spikes/s7/drive-check/`) and a
phone; Safari was not run, and the gate did not require it.

Saving costs little when the unchanged entries are copied as slices: with
every resource checked earlier in the session (the background copy of plan
5.1), the 50 MB package is built in 8 ms and written to the origin private
file system in 46 ms in Chromium (58 ms in all at 6x), with a peak of 33 to
39 MB in Node against 216 MB for fflate's `zipSync` and 351 MB for the zip
crate. A resource the session has not checked is read and checked against its
SHA-256 before it is copied (204 ms for build and write at 1x when none had
been checked), so a damaged entry never reaches a saved package. Autosave
stays as plan 5.1 has it, in IndexedDB: the structure in 1 to 2 ms and a new
image in 6 to 24 ms in Chromium (19 and 37 ms in WebKit). A Drive
save uploads the whole package with a resumable upload, and first needs every
resource of a lazily opened file.

## Evidence

The test package, `out/package-20p.mbs` (`evidence/gen-package.json`): 20 A5
pages, one JPEG per page in the E2-42 record's mixed sizes (0.57 to 4.19 MB,
49,975,566 bytes in all, drawn by Chromium from a fixed seed), a logo PNG on
every page and two DejaVu Sans faces; `document.json` is the SDK's
`fixtures/v6/valid/leaflet-a5.json` repeated ten times (108,154 bytes, deflated
to 6,366). 50,188,116 bytes, 27 entries. `out/package-1004.mbs` adds 977 small
resources of 1 KiB to reach P10's 1,004 entries (51,451,012 bytes). Both were
written by the spike's writer, and the reference reader accepts them with no
notice and its writer rules pass (`evidence/reference-check.jsonl`).

The browsers are Playwright's builds in the web dev shell: Chromium
147.0.7727.15 (headless shell), Firefox 148.0.2 and WebKit 26.4, driven by
playwright-core 1.59.1, and, for the fixture tables, the probes and the
differential test, the web shell's own Chromium 156.0.8078.47
(`chromium-shell`). The repository's Playwright 1.62.1 set (Chromium 156,
Firefox 153, WebKit 26.5) runs in Docker, which this spike did not use, so
Firefox 153 and WebKit 26.5 were not run. CPU throttling is CDP's
`Emulation.setCPUThrottlingRate`, which slows the page's main thread only, as
S3 found; the worker runs below are therefore unthrottled. Times are medians
of five runs in fresh browser contexts unless the row says otherwise.

### Conformance

`tools/conformance-node.mjs` and `run-probes.mjs` run the spike's reader over
the SDK's `fixtures/package/` and compare each result with the reference
reader's `VALID` (15) and `INVALID` (68) tables of
`crates/mb-studio-render/tests/package_contract.rs` (code and item, notices
included). Each read takes every resource the document names, as the
reference test does. `evidence/probes.jsonl` and `conformance-node.jsonl`,
after the review's fixes:

| Reader | Chromium 147 | Chromium 156 | Firefox 148 | WebKit 26.4 | Node 22.23 |
| --- | --- | --- | --- | --- | --- |
| `DecompressionStream`, step 5 at open | 83/83 | 83/83 | 83/83 | 83/83 | 82/83 |
| `DecompressionStream`, step 5 beside the content (`parallel`) | 83/83 | 83/83 | 83/83 | 83/83 | 82/83 |
| fflate `Inflate`, step 5 at open | 82/83 | 82/83 | 82/83 | 82/83 | 82/83 |
| `DecompressionStream`, step 5 when an entry is read | 81/83 | 81/83 | 81/83 | 81/83 | 80/83 |

The one failure of fflate is `deflate-trailing-bytes.mbs`: fflate's `Inflate`
stops at the final block and does not report how much input it used, so bytes
after it go unseen. The browsers' `DecompressionStream` refuse them ("Extra
bytes past the end" in WebKit; `probes.jsonl`, `trailingBytes`); Node's
accepts them. Checking local headers only when an entry is read (the last
row) lets `data-into-directory.mbs` and `overlapping-entries.mbs` through with
notices, because entries never read are never checked: step 5 must stay
before step 6, as the contract orders it.

### The differential test

The 83 fixtures pin one package per rule. The review's generator
(`rust/check/src/bin/diff-cases.rs`, run as `diff-cases out/diff/cases 40`)
writes 3,315 packages and the reference reader's result for each: the
contract's built cases of `package_contract.rs` that are not 500 MB (12),
crafted deflate streams and JSON (23, nine of them added for the fixes
below), and 40 seeded mutants of each committed fixture but the empty file
(82 times 40 is 3,280: flipped bytes, edited header fields, truncations,
insertions). `tools/diff-test.mjs`
reads each package whole in `open` and in `parallel` mode and compares code
and item, or the notices (`evidence/diff-test.jsonl`):

| Runtime | Rows | Agree, `open` | Agree, `parallel` | Diverge |
| --- | --- | --- | --- | --- |
| Chromium 147, Chromium 156, Firefox 148, WebKit 26.4 (each) | 3,315 | 3,218 | 3,218 | 97: the reference says `size_mismatch` (95) or `crc_mismatch` (2), the browser `malformed` |
| Node 22.23 | 3,315 | 3,210 | 3,210 | the same 97, and 8 with bytes after the final block |
| review's run over `40220cc`, each browser | 3,306 | 3,201 | 3,179 | 105 and 127 |

The review's run over `40220cc` (`evidence/diff-test-40220cc-review.txt`)
found three faults, now fixed:

- **`parallel` mode reported the content's refusal before P1's tiling
  check.** `first-page.ts` ran the tiling check only after the content had
  succeeded, so 22 mutants that P1 refuses as `malformed` (16 of them
  mutants of `bytes-before-directory.mbs` and `overlapping-entries.mbs`) got
  the content's refusal instead: 15 another code, such as `crc_mismatch` on
  item 0, and 7 `malformed` with an entry's item, where P1's has none. The
  order now lives in the reader, `afterStep5` in `src/package-reader.ts`: a
  local-header refusal first, then the tiling check, then the content's
  refusal, which is the order of `open` mode; the
  tables and the differential test run in both modes.
- **JSON that a duplicate member hides.** `JSON.parse` keeps the last of a
  repeated member, as P13 says, but P13 also refuses a lone surrogate escape
  and a number that is not finite anywhere in the text, and serde_json, which
  the reference uses, sees them in the member that is dropped. The reader
  now scans the text for both before `JSON.parse` (`scanJson`); a dropped
  integer beyond 2^53 - 1 stays accepted on both sides, since the reference
  checks integers on the value it keeps.
- **Nesting.** serde_json refuses JSON nested 128 levels or more (its
  recursion limit), and the reader threw an uncaught `RangeError` (Firefox:
  `InternalError: too much recursion`) on 30,000 levels in `meta.json` and
  100,000 in a stored `document.json`, instead of a `PackageError`. The reader
  now refuses 128 levels or more before parsing; crafted cases at 127 and 128
  levels agree with the reference. P13 does not state this bound (an SDK
  follow-up).

The 97 divergences are the same in every browser and in both modes. Each is a
deflate stream that Python's zlib also refuses with "invalid distance too far
back": a back-reference before the start of the output, which RFC 1951 does
not allow. The reference's inflater (flate2 over miniz_oxide) does not
refuse it and goes on, so the reference reports the size or CRC-32 that
follows. The browsers are right by the RFC; the reference should refuse
these as `malformed` (an SDK follow-up). P11's choice between codes also
depends on the engine: for a stream with bytes after its end, whether the
browser hands over the output it decoded before it errors changed in
Firefox 145 ([bug 1990921](https://bugzilla.mozilla.org/show_bug.cgi?id=1990921),
"DecompressionStream behaves differently from Chrome when reached the stream
end with extra data") and in WebKit in February 2026
([bug 299541](https://bugs.webkit.org/show_bug.cgi?id=299541), after the
Compression specification was clarified), so an older engine can say
`malformed` where these say `size_mismatch`. Either refuses the package;
only the code differs.

The floor: `DecompressionStream` with `deflate-raw` is in Chrome and Chrome
for Android 103, Firefox 113 and Safari 16.4 (MDN's browser-compat-data
8.1.14, `api.DecompressionStream.DecompressionStream.deflate-raw`), and
`CompressionStream` the same. X1 names no versions and the PWA's build
targets ES2022 (`apps/pwa/vite.config.ts:185` at `68cbc74`). Node's
`DecompressionStream` accepts trailing bytes, so an engine can be wrong
about P11 without failing anything else.

### Size and where it lands

esbuild 0.25.12, minified, ES2022 (the PWA's target), gzip -9 and brotli
quality 11, window 24 (`evidence/sizes.jsonl`, measured from the source at
`b444490`). The Studio module variants are built as the SDK's
`scripts/build_wasm_packages.sh` builds it (Rust 1.98.0, `wasm-release`,
wasm-bindgen 0.2.127, `wasm-opt -Oz` from binaryen 129;
`evidence/build-wasm.txt`).

| Code | Raw | gzip | brotli | Lands in |
| --- | --- | --- | --- | --- |
| spike reader (`DecompressionStream`) | 14,004 | 5,525 | 5,081 | engine worker chunk |
| spike reader and writer | 16,670 | 6,411 | 5,900 | engine worker chunk |
| spike reader with fflate `Inflate` | 19,055 | 7,797 | 7,145 | engine worker chunk |
| fflate `unzipSync` and `zipSync` | 13,397 | 6,405 | 5,800 | engine worker chunk |
| fflate, whole module | 33,392 | 12,799 | 11,527 | |
| Studio module, unchanged | 3,226,687 | 1,229,367 | 898,079 | |
| added by the reference reader's code | 40,698 | 16,355 | 13,461 | Studio module |
| added by zip 9.10 (`deflate-flate2`) | 121,475 | 54,165 | 41,501 | Studio module |
| added by rc-zip 5.4 (`deflate`) | 277,902 | 175,027 | 143,233 | Studio module |

The review's fixes added 448 bytes brotli to the reader and writer (5,452
before). The WebAssembly figures vary by about 1 KB brotli between builds: the
review's build of the reference reader's code added 12,408 bytes where this
one added 13,461. The Studio module already links flate2, miniz_oxide and
crc32fast, so the crates add their zip code only (`evidence/crate-trees.txt`).
Every load of the Studio module would carry those bytes, the inline host's
included, while the TypeScript reader is imported only by
`apps/pwa/src/app/engine-worker.ts`. fflate 0.8.4 is already a PWA dependency,
for the Excel reader's worker
(`packages/studio-editor/src/data/workers/excel.ts` at `68cbc74`); that worker
is not the engine worker, so reusing it would not share bytes.

Licences and upkeep (crates.io and the npm registry, 2026-12-26): fflate
0.8.4, MIT, released 2026-12-07 after 0.8.3 in May 2026 and 0.8.2 in February
2024, one maintainer; zip 9.10.1, MIT, released 2026-12-22 (zip-rs, frequent
releases); rc-zip 5.4.1, Apache-2.0 OR MIT, released 2025-11-19, which pulls
chrono, encoding_rs, chardetng, oem_cp, oval, ownable, tracing and winnow into
the module. The spike's code is AGPL-3.0-or-later like the editor.

### Lazy open from disk

`tools/run-open.mjs` picks the package in an `<input type="file">` and times
`src/first-page.ts` on the page's main thread: steps 1 to 5 (a 64 KiB tail
read, the central directory, then the 27 local headers in one batch of
parallel reads), the mimetype, `document.json` inflated, parsed under P13 and
validated by the Studio module's `validate` with `{"container":"package"}`
(E2-40), then page 1's resources (a photo, the logo and the two fonts,
2,788,790 bytes) read, CRC-32 and SHA-256 checked. It does not put the
resources into the Studio module, read the notices or draw anything.
Milliseconds, `evidence/open-chromium.jsonl`, `open-firefox-webkit.jsonl` and
`open-persistent-*.jsonl` (reader at `40220cc`):

| Variant | Chromium 1x | 4x | 6x | Firefox | WebKit |
| --- | --- | --- | --- | --- | --- |
| lazy, input `File`: total | 47.2 | 168.3 | 250.0 | 59 | 45 |
| of which steps 1 to 5 | 5.1 | 22.0 | 28.8 | 5 | 6 |
| of which `document.json` (validation) | 30.2 (24.2) | 108.3 (95.5) | 159.7 (142.5) | 44 (40) | 30 (20) |
| of which page 1's resources | 9.3 | 40.3 | 56.9 | 9 | 8 |
| lazy, `FileSystemFileHandle.getFile()` (origin private file system, on-disk profile) | 45.5 | 167.8 | 257.8 | 57 | not available |
| lazy, in a dedicated worker (CDP throttling does not reach it) | 46.0 | 44.8 | 43.6 | 56 | 51 |
| lazy, plus decoding page 1's images (`createImageBitmap`) | 86.3 | 234.5 | 300.0 | 98 | 118 |
| `file.arrayBuffer()` first, then the same reads in memory | 59.4 | 208.4 | 315.3 | 110 | 61 |
| fflate `unzipSync` of the whole file, no checks, no validation | 48.0 | 183.9 | 276.7 | 87 | 59 |
| zip crate in the module: whole file in, page 1 read, no checks, no validation | 47.5 | 172.7 | 260.3 | 95 | 55 |
| reference reader in the module: whole file, every resource hashed | 366 | 1,464 | 2,194 | 1,763 | 381 |
| 1,004 entries, one read per local header | 220.1 | 651.5 | 965.1 | 152 | 107 |
| 1,004 entries, local-header reads merged across gaps up to 64 KiB | 63.7 | 230.5 | 349.5 | 107 | 66 |

After the review's fixes (`open-chromium-after-review.jsonl`,
`open-firefox-webkit-after-review.jsonl`) the lazy open took 46.7, 169.3 and
252.7 ms in Chromium, 59 ms in Firefox and 38 ms in WebKit, in `parallel`
mode 46.7, 175.6 and 256.1 ms, and in the worker 46.8, 44.4 and 44.6 ms: the
fixes do not change the timings.

The lazy reader read 2,864,949 bytes (5.7 % of the file) in 32 reads. The
whole-file readers grow memory by the file and more: driven with the whole
package in a `Cursor<Vec<u8>>` (`rust/wasm-zip/src/lib.rs`), the zip crate
grew the module's memory by 53,018,624 bytes and the reference reader by
102,170,624, and WebAssembly memory does not shrink. fflate and the zip crate
are as fast as the lazy reader here only because they make none of the
contract's checks and skip the validation (24 ms of the lazy reader's 47 ms);
on this desktop a 50 MB file read takes 18 to 21 ms, which a phone's storage
will not match. With 1,004 entries step 5 makes 1,004 reads of about 100
bytes; merging the reads of entries closer than 64 KiB makes 26 and saves
156 ms at 1x and 616 ms at 6x (`lazy-1004-merge64k`). CRC-32 in JavaScript
(slice-by-8, `src/crc32.ts`) runs at 42 ms per 50 MB in Chromium 147, 33 in
Chromium 156, 38 in Firefox and 28 in WebKit, and SHA-256 in `crypto.subtle`
at 43 to 45 ms (`probes.jsonl`, `crcSpeed`).

`putResource` (E2-35) fed from the reader (`probes.jsonl`, `putResources`, on
the page): page 1's four resources (2.79 MB) took 17 ms in Chromium (60 ms at
4x, 90 ms at 6x), 96 ms in Firefox and 17 ms in WebKit, against 7 ms for the
reader to read and check them; all 23 resources (50.2 MB) took 280 ms
(1,091 and 1,636 ms at 4x and 6x), 1,551 ms and 286 ms, and grew the module's
memory by 50.8 MB. The store hashes the bytes again with Rust's SHA-256, which
the reader has already checked with `crypto.subtle`.

A `File` from `FileSystemFileHandle.getFile()` stays readable while a
`createWritable()` on the same handle is open, and throws on every read after
`close()`: `NotReadableError` in Chromium 147 and 156, `AbortError` in Firefox
(`probes.jsonl`, `staleFile`). Playwright's WebKit build has no
`navigator.storage.getDirectory`, so the handle rows have no WebKit figure.

### The reader's memory

The reader at `40220cc` kept every byte it read in its cache, resources
included, and keyed P8's duplicate check with `name.join(',')`, about four
bytes of string per name byte. It now drops a resource's reads once the
resource has been read (its bytes go to the caller), keeps names as views of
the central directory, and buckets names by length and an FNV-1a hash
before comparing bytes. `tools/reader-memory.mjs` in Node 22.23.4, three runs
each (`evidence/reader-memory.jsonl`, and the same tool over the old reader,
`reader-memory-40220cc.jsonl`):

| Case | `40220cc` | now |
| --- | --- | --- |
| 1,004 directory entries with 65,535-byte names (65.8 MB, the review's case), in-memory source: peak resident set rise before the refusal | 282 MB, 590 ms | 0.2 MB, 240 ms |
| the same as a `Blob`, as a `File` would be | | 131.7 MB, 263 ms |
| every resource of `package-20p.mbs` read: bytes the cache still holds | 50,240,702 | 72,295 |

The in-memory source (`BytesSource`) hands out views of its buffer; a `Blob`
read copies the 65.8 MB central directory out first, and in Node the rise is
about twice its size: the reader cannot refuse such a file before it has
read the directory, so a `File` costs memory in proportion to its
directory.

### Lazy open from Drive

What Drive answers a page, probed with curl on 2026-12-26 at 23:19 UTC from
origin `http://localhost:47100`, without a valid token and with a file ID that
does not exist (`tools/drive-cors-probe.sh`, `evidence/drive-cors-probe.txt`):

- the preflight for `GET files/{id}?alt=media` with `authorization` and
  `range`: HTTP/2 200, `access-control-allow-origin` the origin,
  `access-control-allow-methods: DELETE,GET,HEAD,OPTIONS,PATCH,POST,PUT`,
  `access-control-allow-headers: authorization,range`,
  `access-control-max-age: 3600`;
- a ranged GET without a token: 403 from the media server
  (`x-guploader-uploadid`), `cache-control: private, max-age=0`,
  `access-control-expose-headers: Content-Length, Date, Server,
  Transfer-Encoding, X-GUploader-UploadID, X-Google-Trace, date, server, vary`:
  no `Content-Range`;
- with an invalid token: 401, `www-authenticate: Bearer ... invalid_token`,
  both for `files.get` and `revisions.get` with `alt=media`.

And on 2026-12-27 at 00:42 UTC (`tools/drive-cors-probe-more.sh`,
`evidence/drive-cors-probe-more.txt`): the preflight of a ranged GET that
also sends `X-Goog-Drive-Resource-Keys`, as Studio does for files shared with
a resource key, answers `access-control-allow-headers:
authorization,range,x-goog-drive-resource-keys`; the preflight of a resumable
upload's `POST` allows `authorization`, `content-type` and the
`x-upload-content-*` headers; the `POST` with an invalid token answers 401
and exposes no `Location`; a chunk `PUT` to a session that does not exist
answers 404, its preflight without CORS headers. Whether a successful `POST`
exposes `Location`, and a 308 `Range`, only a real token shows. Studio's
asset library already reads `Location` from the page for uploads over
5,000,000 bytes (`start.headers.get('Location')` at
`apps/pwa/src/integrations/google-drive/storage.ts:183` at `68cbc74`, in the
resumable branch of lines 176 to 190), which suggests it does.

Google documents the ranges: "Partial download involves downloading only a
specified portion of a file. You can specify the portion of the file you want
to download by using a byte range with the `Range` header. For example,
`Range: bytes=500-999`", and "Similar to files.get, the revisions.get method
also accepts the acknowledgeAbuse query parameter and the Range header". The
same section restricts revisions: "You can only download blob file content
revisions that are marked as "Keep Forever"" and "If you want to download a
revision, set it to "Keep Forever" first"
([Download and export files](https://developers.google.com/workspace/drive/api/guides/manage-downloads),
read 2026-12-27). The revisions guide adds: "Up to 200 revisions can be set
to "Keep Forever" and they count towards your storage limit"
([Manage file revisions](https://developers.google.com/workspace/drive/api/guides/manage-revisions)).
So pinning the head revision would mean a `revisions.update` on every open
that finds it not kept, a write with a quota, on files a viewer may not be
allowed to change. The reader instead reads `files/{id}?alt=media` and checks
`headRevisionId` and the size after the open and before each later batch of
reads (the first version of this record said `version`, which the real Drive
moves without a content change; see
[Real Drive and phone runs](#real-drive-and-phone-runs-2026-12-27)); a
change between reads is detected, not prevented, and the open starts again.
The check must also run when the open fails: a file replaced mid-open
usually fails one of the reader's checks (CRC-32, a local header, P1's
tiling) before the open ends, and the user would be told the package is
refused when it only changed. With the mock replacing the 20-page file by
another package after three media requests (`serve.mjs`, `replaceAfter`;
`evidence/drive-replaced.jsonl`, one run per link and engine), every open in
Chromium, Firefox and WebKit was refused with `package.malformed`, found
`version` moved, started again and showed the new file's first page.
If a 206 carries the same exposed headers as the 403, `Content-Range` is
unreadable and `Content-Length` gives only the part's length, so the reader
takes the file's size from `files.get`'s `size`, which Studio's Drive client
already requests (`index.ts:68`).

`tools/serve.mjs` serves the package as Drive does from another origin, over
HTTP/2 with TLS (self-signed, accepted by the browser), with Drive's preflight
and exposed headers, 206 with `Content-Range`, 416 past the end, `files.get`
metadata, `revisions.get` media (refused with 403 when `REVISION_MEDIA=refuse`)
and resumable uploads, a simulated round trip before each response's first
byte (preflights included) and one shared download link. The `Location` and
`Range` headers it exposes on uploads are a guess.

**Cache mode.** The fetch cache mode decides whether requests can run in
parallel (`evidence/preflight-cache.jsonl`, `parallel-ranges.jsonl`: eight
ranged GETs of one URL with `Authorization` at 80 ms):

| Engine | `no-store` | `default` | `no-cache` | `reload` |
| --- | --- | --- | --- | --- |
| Chromium 147 | 173 ms, 9 preflights | 657 ms, 1 preflight | 744 ms, 9 preflights | 173 ms, 9 preflights |
| Firefox 148 | 180 ms, 9 preflights | 94 ms, 1 preflight | 97 ms, 1 preflight | 186 ms, 9 preflights |
| WebKit 26.4 | 86 ms, 1 preflight | 89 ms, 1 preflight | 88 ms, 1 preflight | 88 ms, 1 preflight |

Chromium and Firefox skip their preflight cache for the modes that bypass the
HTTP cache, so each request costs a preflight first; Chromium's HTTP cache
appears to let one request at a time use a URL's entry, so with `default` and
`no-cache` the eight wait for each other. The response's `Cache-Control`
(none, Drive's `private, max-age=0`, or `no-store`) changes none of this.
Studio's Drive client uses `no-store` for every request today (line 167). The
spike's reader uses `no-store` in Chromium, `no-cache` in Firefox and
`default` in WebKit.

**Time to first page** (`evidence/drive-chromium.jsonl`, three runs per row;
`drive-firefox-webkit.jsonl`, one; reader at `40220cc`): the reader as from
disk, with a 128 KiB read of the file's head beside the tail read (the
mimetype, `document.json`, `meta.json` and the thumbnail), and step 5 run
beside the reads of steps 6 to 8 (`localHeaders: 'parallel'`). "Cold" is a
new context: the metadata request, then the open of the head revision, every
preflight included. 2.99 MB are read in 28 requests, in two waves.

Milliseconds to the first page. Chromium uses `no-store`, Firefox `no-cache`
and WebKit `default`; "step 5 first" checks every local header before
`document.json` is read, as the disk runs do; "`default`" is Chromium with the
other cache mode.

| Link (round trip, down) | Chromium cold (metadata) | Chromium warm | step 5 first | `default` | Firefox cold, warm | WebKit cold, warm | Whole download |
| --- | --- | --- | --- | --- | --- | --- | --- |
| local, unshaped | 68 (7) | 41 | 51 | 39 | 98, 60 | 96, 31 | |
| 80 ms, 20 Mbit/s | 1,763 (169) | 1,563 | 1,742 | 3,474 | 1,682, 1,428 | 1,686, 1,397 | 20,357 |
| 80 ms, 5 Mbit/s | 5,338 (168) | 5,144 | 5,332 | 6,917 | 5,275, 5,019 | 5,279, 4,983 | 80,752 |
| 300 ms, 20 Mbit/s | 3,076 (609) | 2,441 | 3,064 | 9,862 | 2,779, 1,867 | 2,780, 1,831 | |
| 300 ms, 5 Mbit/s | 6,669 (608) | 6,030 | 6,648 | 13,062 | 6,384, 5,452 | 6,390, 5,416 | |

Without the pinned revision (`evidence/drive-unpinned-chromium.jsonl`, three
runs; `drive-unpinned-firefox-webkit.jsonl`, one; after the fixes): the cold
open of `files/{id}?alt=media`, then a `files.get` of `version` and
`headRevisionId` that must match the first, run in the same context after a
cold open of the revision. The check is one more request, with a preflight
for its URL, so two round trips (165 ms at 80 ms, 605 ms at 300 ms):

| Link (round trip, down) | Chromium revision, files + check | Firefox | WebKit |
| --- | --- | --- | --- |
| 80 ms, 20 Mbit/s | 1,762, 1,888 | 1,666, 1,762 | 1,677, 1,727 |
| 80 ms, 5 Mbit/s | 5,350, 5,484 | 5,280, 5,364 | 5,274, 5,320 |
| 300 ms, 20 Mbit/s | 3,080, 3,649 | 2,783, 3,091 | 2,790, 3,042 |
| 300 ms, 5 Mbit/s | 6,666, 7,242 | 6,375, 6,676 | 6,384, 6,636 |
| 80 ms, 20 Mbit/s, 1,004 entries | 3,625, 3,935 | 2,433, 2,607 | 1,897, 1,919 |
| 300 ms, 20 Mbit/s, 1,004 entries | 9,569, 10,610 | 5,697, 6,004 | 3,220, 3,467 |

Each request costs Chromium a preflight with `no-store` (29 for the 29
requests of a cold open), so a wave costs two round trips there and one in
Firefox and WebKit. A cold open in Firefox and WebKit makes three preflights:
one for the metadata URL and one for each of the two requests of the first
wave, which leave before either preflight has come back. Repeating the first
metadata request's exact URL for the check would save its preflight in
Firefox and WebKit.

Today Studio downloads the whole file (`open()`, line 279 onwards): at 80 ms
and 20 Mbit/s that took 20.4 s to the first page and at 5 Mbit/s 80.8 s. The
first page's own bytes set the floor: 2.79 MB take 1.1 s at 20 Mbit/s and 4.5
s at 5 Mbit/s whatever the reader, so X2's 3 s holds on a link of about 10
Mbit/s or better for a page like this one against this server. The real
Drive adds about a second before each request's first byte, which the mock
does not model, and no first open from it met 3 s
([Real Drive and phone runs](#real-drive-and-phone-runs-2026-12-27)).
With 1,004 entries, step 5's 967 header reads cost Chromium a preflight each:
merging reads across gaps up to 64 KiB (28 requests) cut a warm open from
3,086 to 2,214 ms at 80 ms and from 8,060 to 3,526 ms at 300 ms, and in
Firefox from 2,184 to 1,952 ms and from 4,070 to 2,611 ms; in WebKit, which
sent no preflights, reading the 0.9 MB of gaps cost more than it saved (1,582
to 1,948 ms at 80 ms).

**Quota.** Google's limits page: a download with `alt=media`, of
`files.get` or `revisions.get`, costs 200 quota units, a metadata
`files.get` 5, and a user may spend 325,000 units a minute in one project;
past it Drive answers "403: User rate limit exceeded" or "429: Rate limit
exceeded", to be retried with exponential backoff
([Usage limits](https://developers.google.com/workspace/drive/api/guides/limits),
read 2026-12-27). Each ranged read is one media request. `tools/quota.mjs`
counts them for the opens above and computes step 5 for a package at X3's
size (`evidence/drive-quota.jsonl`; the mock's request log agrees, 28 media
requests for the 20-page open):

| Open | Merge gap | Media requests | Bytes read | Units | Share of a user's minute |
| --- | --- | --- | --- | --- | --- |
| 20 pages, first page | 0 | 28 | 2.99 MB | 5,610 | 1.7 % |
| 1,004 entries, first page | 0 | 967 | 3.27 MB | 193,410 | 60 % |
| 1,004 entries, first page | 64 KiB | 26 | 4.17 MB | 5,210 | 1.6 % |
| X3: 1,000 resources of 500,000 bytes, step 5 (computed) | 64 KiB | 1,001 | 0.19 MB | 200,200 | 62 % |
| the same | 1 MiB | 1 | 499.7 MB | 200 | 0.1 % |

Merging helps when entries are small and does nothing for large ones: their
local headers lie 500 KB apart, so either one request each or the whole file.
A background copy of the whole package in 32 MiB ranges is 15 requests for
500 MB (3,000 units), against 1,000 when each resource is fetched alone.

The harness for the real Drive, `spikes/s7/drive-check/`, was run against the
mock to test it, once uploading the package (`evidence/drive-check-mock.json`)
and once with the mock refusing revision media
(`drive-check-mock-revision-refused.json`). It uploads the package with a
resumable upload in chunks of 8 MiB, with the token on every request as
`storage.ts` sends it, and checks each chunk's status (308, then 200), whether
`Location` is readable after the `POST` and `Range` after each 308; or it
takes a file ID. Then it reports the status, the readable headers and
`redirected` of ranged reads of `files.get` media (with and without
`X-Goog-Drive-Resource-Keys`, a suffix range, a range past the end, two ranges
in one request) and of `revisions.get` media with the revision's
`keepForever`; eight parallel ranges in three cache modes; and four lazy opens
of `files.get` media with the version check, their media requests and quota
units, and one of the revision if it is readable. The token stays in the page
and goes only to `https://www.googleapis.com`; the report it shows and saves
replaces the token, the file ID and the session's `upload_id` with
`<redacted>`, wherever they appear (the `upload_id` also in an
`X-GUploader-UploadID` header, which the mock now sends as Drive's media
server may; checked against the mock), and since `139332c` also the
session's `session_crd` and every `X-GUploader-UploadID`; the README asks
the owner to revoke the token afterwards.

### Real Drive and phone runs (2026-12-27)

The product owner's gates ran on 2026-12-27 against the real Drive with a
`drive.file` token, which has since been revoked; the test files are in the
owner's Drive trash. Five reports, each the JSON the page
`spikes/s7/drive-check/` shows, are in `spikes/s7/evidence/` at `139332c`
(README, "Real Drive"). The token, file IDs, the upload sessions'
`upload_id` and `session_crd` and every `X-GUploader-UploadID` read
`<redacted>`, and the Mac runs' private page origin reads
`<private address>`.

| Report | Browser and device | File | Run |
| --- | --- | --- | --- |
| `drive-real-mac-chrome.json` | Chrome 159 on a Mac, by hand, the page over HTTPS through Tailscale | its own upload | saved before the end, after `lazyOpenNoStore2` |
| `drive-real-mac-firefox.json` | Firefox 156, the same Mac | its own upload | saved before the end, after `lazyOpenNoStore1` |
| `drive-real-workstation-chromium-upload.json` | Playwright's headless Chromium 147 on the Linux workstation, through `tools/run-drive-check-real.mjs` | a fresh upload | complete, no whole download |
| `drive-real-workstation-chromium-settled.json` | the same | a file uploaded about an hour earlier (`version` already 2) | complete, with the whole download |
| `drive-real-android-chrome.json` | Chrome 159 on a Pixel 9 Pro, Wi-Fi, driven over adb and CDP; the page at `http://localhost:47101` through `adb reverse`, a secure context | the settled file | complete, with the whole download |

The Mac reports come from the page before two fixes of the same day: it did
not redact `session_crd` and `X-GUploader-UploadID`, which were redacted
before the reports were committed, and a lazy open that started again did
not record which value had moved (`moved`). Safari was not run, and the
gate did not require it; no WebKit engine ran against the real Drive, so
Safari is not covered here. Each report is a single run.

What the runs measured. "Lazy open" is the first page as `firstPage`
measures it: steps 1 to 5, the mimetype, `document.json` without the v6
validation (the page leaves it out, `validateMs: 0`), and page 1's four
resources read and checked, 2.99 MB in 28 to 32 media requests; it starts
after the metadata request and ends before the check. The figure in
brackets is its waves of requests (`roundTrips`: reads that overlap in time
share a wave). For an open that started again, the time is the second
attempt's, and "with the check" runs from the first attempt to the end of
the last check.

| | Mac, Chrome | Mac, Firefox | Workstation, upload | Workstation, settled | Android Chrome |
| --- | --- | --- | --- | --- | --- |
| Upload, 50.2 MB in six requests | 7.0 s | 6.2 s | 4.0 s | | |
| Metadata request | 0.66 s | 0.97 s | 0.71 s | 0.51 s | 0.71 s |
| First byte of one media request (the four `rangeFirst100*`) | 1.42 to 1.84 s | 1.13 to 1.82 s | 1.02 to 1.55 s | 1.02 to 1.62 s | 1.03 to 1.40 s |
| Eight parallel ranges, `no-store`, `default`, `no-cache` | 2.1, 11.3, 9.6 s | 1.5, 1.4, 1.5 s | 1.5, 9.2, 8.3 s | 1.4, 8.1, 7.9 s | 1.4, 8.2, 8.7 s |
| Lazy open, `no-store` | 6.5 (4), 7.3 (6) s | 5.6 (4) s | 6.3 (4), 3.7 (3) s | 6.5 (4), 6.0 (4) s | 3.2 (2), 4.0 (3) s |
| The same with the check | 17.8, 11.9 s, started again | 9.9 s, started again | 13.6, 7.9 s, started again | 6.9, 6.3 s | 3.8, 4.5 s |
| Lazy open, `no-cache` | | | 33.8, 30.1 s, started again (66.0, 62.3 s with the check) | 32.8, 32.0 s | 32.3, 36.3 s |
| Lazy open of the head revision, `no-store` | | | 5.1 (3) s | 6.7 (5) s | 5.5 (4) s |
| Media requests per open (quota units) | 62, 60 (12,410, 12,010) | 58 (11,610) | 57 to 62 (11,410 to 12,410) | 30 to 32 (6,005 to 6,405) | 28 to 31 (5,605 to 6,205) |
| Whole download, 50.2 MB (first byte) | | | | 3.0 s (1.24 s) | 2.5 s (1.18 s) |

Findings:

- **The gates pass** in every browser that ran. In the three uploads (Mac
  Chrome, Mac Firefox, the workstation) the session's `Location` was
  readable after the `POST`, each of the five 8 MiB chunks before the last
  answered 308 with `Range` readable (`bytes=0-8388607` up to
  `bytes=0-41943039`), and the last answered 200. Everywhere
  `rangeFirst100` answered 206 with 100 bytes, each `parallel8*` run eight
  206s, `rangeWithResourceKeysHeader` 206 (the header passes Drive's
  preflight), and every lazy open finished without an error with
  `unchanged: true`. A suffix range and an open-ended range answered 206, a
  range past the end 416. The phone passes too; it read the settled file,
  so it did not test the upload.
- **`version` is the wrong change check.** In the fresh-upload run on the
  workstation, the only run whose page recorded `moved`, the metadata request
  found `version` 1, and the check after every lazy open found 2 with the same
  `headRevisionId` (`moved: {"versionFrom": "1", "versionTo": "2",
  "headRevisionMoved": false}`), within 40 s of the upload: each open started
  again for nothing. The Mac runs, also fresh uploads at `version` 1, started
  every lazy open again in the same way, which is consistent with this, but
  their page did not say which value moved. On the file uploaded an hour
  earlier, `version` was 2 from the start and nothing started again, on the
  workstation or the phone. Starting again doubled the media requests and the
  quota (57 to 62 requests and 11,410 to 12,410 units, against 28 to 32 and
  5,605 to 6,405) and took 1.5 to 2.5 times as long as one open and its check.
  Google's reference says why: `version` "reflects every change made to the
  file on the server, even those not visible to the user" ([Files
  resource](https://developers.google.com/workspace/drive/api/reference/rest/v3/files),
  read 2026-12-27). Every upload of these runs was a 50 MB resumable create.
  A separate check without a browser (`tools/drive-version-check.mjs`,
  `evidence/drive-version-check.jsonl`, run once with `RENAME=1`) answers for
  the other writes: a small multipart create and a v3 media `PATCH` update,
  as Studio's `update()` sends it, both moved `version` by one within 3 s,
  the head revision unchanged, and the update's response already held the
  head revision that later reads gave; a rename moved only `version`; a v2
  upload with `newRevision=false`, which Google documents as replacing the
  head revision's content, still made a new head revision, with a new
  SHA-256. The harness reads the metadata once and gives that `version` to
  every lazy open, so every open of a run started
  again; an app that reads the metadata at each open would start again only
  for an open soon after a save, but also after any change that moves
  `version` and leaves the content alone, such as a rename or a sharing
  change. So E3 compares `headRevisionId` and the size, not `version`.
  Studio's `open()` reads fresh metadata first and compares `version` after
  its whole download (`checkVersion`,
  `apps/pwa/src/integrations/google-drive/index.ts:202-209` at `03dba96`), so
  an open that starts within seconds of creating or updating a file can
  report "The file changed while loading. Open it again." when `version`
  moves during the download and the content did not change. Its `update()`
  makes the same comparison against the previous save's metadata
  (`index.ts:335`; `session.svelte.ts:313-316` keeps that metadata), and
  that metadata is the write's response, whose `version` Drive moves within
  3 s: every save to Drive after the first in a session is refused as a
  conflict.
- **Drive's time to first byte, not the bandwidth, sets the open's time.** The
  four `rangeFirst100*` waited 1.0 to 1.8 s for their first byte (every ranged
  read 0.87 to 1.84 s; the four took 1.0 to 1.6 s on the workstation and the
  phone, 1.1 to 1.8 s on the Mac). With `default`, whose preflight is cached,
  the fastest request came at most 0.2 s sooner than with `no-store` (sooner
  in 4 of the 5 runs, by 0.08 to 0.19 s), so most of the wait is Drive's; the
  whole 50.2 MB then arrived in 1.3 to 1.7 s more. The lazy open of the first
  page with `no-store` took 3.7 to 6.5 s on the workstation (6.0 and 6.5 s, in
  four waves, on the settled file), 5.6 to 7.3 s on the Mac and 3.2 to 4.0 s
  on the phone, plus the metadata request before it (0.5 to 1.0 s) and the
  check after it (0.3 to 0.8 s): 4.5 to 7.4 s with both where the open did not
  start again. The Drive-like server gave the same span 1,888 ms in Chromium
  at 80 ms and 20 Mbit/s (above): it has no server latency. The head
  revision's open took 5.1 to 6.7 s. On these links the whole download, 2.5 s
  on the phone and 3.0 s on the workstation, was faster than the lazy open.
  For E3: cut the sequential requests of a Drive open. For example, the
  metadata request, the tail as a suffix range, which Drive answers with 206
  without the size, and the head can leave together; the source then checks
  that the tail's end-of-central-directory record places the end of the file
  at the metadata's `size`, and treats a mismatch as a change (start again),
  not a refusal. A 64 KiB tail may not hold the central directory of a package
  of 1,004 entries, which then takes one more read. Keep a local copy of an
  opened package keyed by `headRevisionId` and size, so that reopening an
  unchanged file reads no package bytes from Drive (from disk the first page
  took 47 ms); and consider downloading the whole file when it is small or the
  link is fast.
- **X2 from Drive.** X2's "open a 20-page document with 50 MB of images in
  under 3 s" holds from disk (47 ms here) and would hold from a local copy,
  but no first open from Drive met it in these runs: the fastest was the
  phone's 3.2 s lazy open after a 0.7 s metadata request, 6 of the 9
  `no-store` lazy opens took over 5 s before the metadata request, and the
  whole download alone took 2.5 to 3.0 s. What sets the time is the waves of
  requests that wait for one another, each about a second on the real Drive:
  the spike's reader took 2 to 6 waves after the metadata request (3 or 4 in 7
  of the 9 `no-store` opens), and 2 against the mock at 80 ms. Whether X2's 3
  s applies to a first open from Drive was E3 question 15; this record does
  not amend X2. The product owner decided on 2026-12-27, with the recommended
  answer: keep X2's 3 s for
  opening from disk and for reopening from the local copy (the same
  `headRevisionId`); give a first open from Drive no fixed seconds target in
  1.0; instead, E3-28 reaches the first page within two waves after the
  metadata request against a mock Drive that waits 1 s before each first byte,
  and E3-48 records the real time on the phone.
- **`no-store` is required in Chromium**, Android Chrome included. Eight
  parallel ranges of one URL took 1.4 to 2.1 s with `no-store` and 7.9 to 11.3
  s with `default` or `no-cache`, about eight first-byte waits in a row, and a
  lazy open with `no-cache` took 30.1 to 36.3 s against 3.2 to 6.5 s with
  `no-store` in the same runs. This is the queueing the mock showed (Chromium
  runs same-URL requests through its HTTP cache one at a time), each request
  now waiting for Drive's second instead of the mock's 80 ms. Firefox showed
  no difference in one sample (1.4 to 1.5 s in the three modes), though
  against the mock its `no-store` costs a preflight per request; WebKit was
  measured only against the mock. Keeping `no-store` in every engine, as
  Studio's Drive client already sends (`index.ts:167`), is what Chromium needs
  and the simplest choice for the others.
- **Several ranges in one request fail.** `rangeMultiple`
  (`bytes=0-99,1000-1099`) was a network error in Chromium (`TypeError:
  Failed to fetch`, desktop and Android) and Firefox (`NetworkError when
  attempting to fetch resource.`); the page cannot see why. Step 5's remote
  cost cannot be cut that way, which answers part of the SDK's follow-up 4.
- **Revisions without "Keep Forever" are readable**, against Google's
  documentation quoted above: `headRevision.keepForever` was false and
  `rangeRevision` answered 206 with 100 bytes (`revisionReadable: true`) on
  the fresh uploads and on the file uploaded an hour earlier, in every
  browser, and the lazy open of the head revision worked in the three
  complete runs.
  The reader keeps the unpinned default, since an undocumented behaviour can
  change.
- **Other observations.** The 206s carry `cache-control: private,
  max-age=0, must-revalidate` and the 416 `private, max-age=0`;
  `redirected` was false on every response. A 206's readable headers are
  `cache-control`, `content-disposition`, `content-length`, `content-type`,
  `date`, `expires`, `server`, `vary` and `x-guploader-uploadid`:
  `Content-Range` is not readable (`contentRangeReadable: false`), but it is
  on the 416 (`bytes */50188116`), so the size keeps coming from `files.get`.
  The upload session's response exposes `location` among its ten readable
  headers; the 308 chunks took 0.31 to 0.82 s each, the last chunk 1.3 to
  2.1 s. An open costs 28 to 32 media requests and its check, 5,605 to
  6,405 units (the mock counted 28 requests): up to four of them are 30-byte
  local-header reads whose number varies between runs on the same file
  (`bytesRead`). The check took 0.33 to 0.83 s.

### X6: limits, names and zip features

The reader makes every check of the contract itself, from the central
directory, before it inflates anything (steps 1 to 5). While it inflates, it
stops reading output past the declared size (P11); the browser inflates one
16 KiB slice of input at a time, which can produce up to about 16.9 MB (1,032
times the slice, deflate's largest ratio) before
the reader sees it, so the browser's own memory is bounded by the slice, not
by the declared size plus one byte. What the libraries would do on their own,
from `tools/library-fixtures.mjs` (`evidence/library-fixtures.jsonl`: each
library opens each fixture and reads every entry, in its own process):

| Contract rule (fixtures) | fflate `unzipSync` | zip 9.10 | rc-zip 5.4 | Spike reader |
| --- | --- | --- | --- | --- |
| P10 ratio above 100 with real data (`compression-ratio.mbs`, `document-deflated-past-ratio.mbs`) | inflates it | inflates it | inflates it | refuses from the central directory |
| P11 data past or short of the declared size, CRC-32 (`inflates-past-declared-size.mbs`, `inflates-short-of-declared-size.mbs`, `lying-declared-size.mbs`, `stored-size-mismatch.mbs`, `crc-mismatch.mbs`) | accepts all five: `unzipSync` checks neither | refuses | refuses | refuses, output bounded |
| P11 bytes after the final deflate block (`deflate-trailing-bytes.mbs`) | accepts | accepts | the spike's driver looped | refuses (browsers) |
| P6 `..`, absolute, `\`, `:`, empty and NUL names, Unicode Path fields (`name-*.mbs`) | accepts | accepts all but NUL | accepts all but NUL | refuses |
| P8 duplicate names | accepts | accepts | accepts | refuses |
| P3 ZIP64 (`zip64.mbs`, `zip64-size.mbs`) | accepts both | accepts one | accepts one | refuses |
| P4 encryption (`encrypted.mbs`, `encrypted-strong.mbs`, `encrypted-aes.mbs`) | refuses AES only | refuses two | refuses AES only | refuses |
| P9 local headers against the central directory, data descriptors (`local-*-mismatch.mbs`, `data-descriptor-mismatch.mbs`) | accepts | accepts | refuses the method only | refuses |
| P1 gaps, overlaps, bytes before the directory, a fake end record, trailing bytes | accepts | refuses overlaps and data into the directory, as CRC errors | the same | refuses |
| P2 one disk (`multiple-disks.mbs`, `entry-on-disk-1.mbs`, `entries-on-disk-mismatch.mbs`) | accepts | refuses two | accepts | refuses |
| P12 `mimetype` rules (`mimetype-*.mbs`) | accepts | accepts | accepts | refuses |
| P7 symbolic links | accepts | accepts | accepts | refuses |

P10's entry count and totals are built cases, too large to commit; they were
not run against the libraries, and the spike reader agrees with the
reference on 12 of them in the differential test (all but the 500 MB
package).

The libraries refuse what breaks their own parsing (truncated files, corrupt
deflate, some CRC and size mismatches) with their own messages, so a product
built on any of them still needs the contract's checks in its own code, and
needs the central directory's raw fields, local headers and offsets that
fflate's `unzipSync` does not expose. The zip crate exposes most of them and
reads through `Read + Seek`; the spike drove it with the whole package in a
`Cursor<Vec<u8>>` and with its default archive-offset search
(`ArchiveOffset::Known(0)` was not set, which may change the row for bytes
before the directory). rc-zip's state machines ask for reads by offset, which
fits range requests (three reads to open the 20-page package), but it decodes
names through encoding detection (chardetng, oem_cp), where P6 and P8 compare
bytes. Two valid fixtures fail the libraries by design (corrupt data in
entries a package reader never reads), and `odd-names.mbs` fails in the zip
crate and rc-zip because of the spike's own name handling, not theirs.

### Saving

`tools/run-save.mjs` opens the package, changes the document's title and
writes the whole package again, then writes it with `createWritable()` to the
origin private file system and reads it back with the reader (`verifySaved`).
On-disk profiles (`PERSISTENT=1`): Playwright's default contexts are off the
record, where Chromium keeps the origin private file system and IndexedDB in
memory (`save-*-offrecord.jsonl` for comparison, from `40220cc`). The spike
writer copies a resource as a slice with the CRC-32 of the central directory
only when the session has read and checked it (`Entry.checked`, set by
`readResource` once P11 and then the SHA-256 of step 8 have passed); any other
resource, never read or read and refused, is read and checked against its
SHA-256 first (`checkResource` in `src/package-writer.ts`).
`tools/writer-damaged.mjs` flips one byte of a resource the session does not
read, and in a second case also rewrites its CRC-32 so that only the hash is
wrong and the session reads it and refuses it with `package.resource_hash`: in
both the save stops ("its bytes do not match its name; not copied") instead of
writing a package Studio would refuse (`evidence/writer-damaged.jsonl`). At
`9086b31` the flag was set after the CRC-32, so the second case was written
(`writer-damaged-9086b31.jsonl`). Milliseconds, build plus write, after the
fixes (`evidence/save-chromium.jsonl`, `save-firefox-webkit.jsonl`):

| Writer | Chromium 1x | 4x | 6x | Firefox | WebKit (build only) |
| --- | --- | --- | --- | --- | --- |
| spike writer, every resource checked earlier in the session (untimed) | 8.2 + 45.8 | 13.9 + 34.3 | 23.7 + 33.8 | 5 + 534 | 3 |
| spike writer, no resource checked before: each read and hashed | 170.6 + 30.4 | 456.1 + 34.5 | 952.1 + 34.0 | 232 + 403 | 110 |
| fflate `zipSync`, every entry read into memory | 186.7 + 51.0 | 675.8 + 55.1 | 1,020.4 + 53.9 | 246 + 50 | 190 |
| zip crate `raw_copy_file`, whole file in the module | 144.9 + 52.5 | 502.0 + 50.1 | 749.8 + 51.4 | 364 + 52 | 167 |
| fflate streaming `Zip` | refused by P9 | | | | |

The spike writer's output is read back with no notice; fflate's streaming
`Zip` writes general-purpose bit 3 (data descriptor) in every local header
and clears it in the central directory (`node_modules/fflate/esm/browser.js`,
line 1880 of 0.8.4: `(c < 0 && 8)`), so the reader refuses it with
`package.local_header_mismatch` on entry 0, as P9 and P12 require. Firefox
reads the source file's slices while it writes the composed `Blob` (534 ms,
against 50 ms for fflate's result already in memory). The zip crate grew the
module's memory by 102,170,624 bytes for the rewrite.

Peak memory in Node 22.23.4 (`tools/node-memory.mjs`, one process per writer,
the rise of `VmHWM` over the process after loading, three runs,
`evidence/node-memory.jsonl`), with the outputs checked by the reference
reader (`reference-check.jsonl`). The first row passes the central
directory's CRC-32 as checked, standing for a session that checked every
resource, which the process does not repeat:

| Writer | Time | Peak rise |
| --- | --- | --- |
| reading the file into memory, for scale | 23 to 26 ms | 50.7 to 50.8 MB |
| spike writer, every resource checked before | 87 to 104 ms | 33.4 to 38.8 MB |
| spike writer, each resource read and hashed | 175 to 213 ms | 44.7 to 46.1 MB |
| fflate `zipSync` | 251 to 265 ms | 166.4 to 216.7 MB |
| zip crate `raw_copy_file` | 192 to 203 ms | 351.1 to 351.6 MB |

**Autosave** (`run-save.mjs`, three runs of seven puts each, on-disk
profiles), medians:

| Put into IndexedDB | Chromium 1x | 4x | 6x | Firefox | WebKit |
| --- | --- | --- | --- | --- | --- |
| the document object (`document.json` of 108,154 bytes) | 0.9 | 1.3 | 2.1 | 2 | 19 |
| a new image as a `Blob` (2,599,813 bytes, sliced from the opened file) | 5.6 | 23.5 | 21.2 | 6 | 37 |
| all 23 resources (50.2 MB) as `Blob`s, one transaction | 14.4 | 24.8 | 30.7 | 124 | 1,322 |
| today's autosave: the document with every resource as base64 (encoding not timed) | 177 | 476 | 694 | 1,229 | 576 |

**Saving to Drive.** Drive's uploads replace a file's whole content, so a save
sends the whole package. Google's upload guide recommends simple uploads for
"a small media file (5 MB or less)", multipart for "a small file (5 MB or
less) along with metadata", and resumable uploads "for large files (greater
than 5 MB)"; it states no hard limit for the first two. Chunks are "multiples
of 256 KB" except the last, and "a resumable session URI expires after one
week" ([Upload file
data](https://developers.google.com/workspace/drive/api/guides/manage-uploads),
read 2026-12-26). Studio's document client `create()` uses multipart and
`update()` a simple `PATCH` (`index.ts:317` and `:337`); its asset library
already switches to a resumable upload above 5,000,000 bytes
(`storage.ts:162`). Against the mock at 80 ms and 20 Mbit/s up, the resumable
upload of the 50 MB package took 20.5 s in one `PUT` and 21.0 s in six chunks
of 8 MiB (`drive-chromium.jsonl`, `upload-resumable`). The writer needs every
resource's bytes, checked, so after a lazy open from Drive the editor must
fetch the rest of the package (47.2 MB, 19 s at 20 Mbit/s) before it can
save.

### Commands

From `spikes/s7/` on the spike branch; its README lists them all, with the
evidence file each one writes.

```sh
tools/web.sh npm ci
tools/rust.sh sh ../tools/build-wasm.sh base zip ref rczip
tools/rust.sh cargo reapi -- build --release -p s7-check
tools/web.sh npm run table && tools/web.sh npm run generate && tools/web.sh npm run build
rust/target/release/diff-cases out/diff/cases 40 > out/diff/ref.jsonl
tools/web.sh npm run conformance && tools/web.sh npm run sizes && tools/web.sh npm run memory
tools/web.sh node tools/diff-test.mjs node,chromium,firefox,webkit,chromium-shell
tools/web.sh node --expose-gc tools/reader-memory.mjs
tools/web.sh node tools/writer-damaged.mjs
tools/web.sh node tools/quota.mjs
tools/web.sh node tools/library-fixtures.mjs
tools/web.sh node tools/run-open.mjs chromium 1,4,6 5
tools/web.sh node tools/run-open.mjs firefox,webkit 1 5
tools/web.sh node tools/run-probes.mjs chromium,firefox,webkit,chromium-shell
PERSISTENT=1 tools/web.sh node tools/run-save.mjs chromium 1,4,6 5
tools/web.sh node tools/run-drive.mjs chromium 3 whole
ONLY=cold-parallel-head128k,cold-unpinned-check tools/web.sh node tools/run-drive.mjs chromium 3
PORT=47115 DRIVE_PORT=47116 tools/web.sh node tools/run-parallel.mjs chromium,firefox,webkit
PORT=47111 DRIVE_PORT=47112 tools/web.sh node tools/run-drive-check-mock.mjs upload
TOKEN_FILE=<token file> tools/web.sh node tools/run-drive-check-real.mjs chromium upload
RENAME=1 TOKEN_FILE=<token file> tools/web.sh node tools/drive-version-check.mjs
tools/web.sh sh tools/drive-cors-probe.sh && tools/web.sh sh tools/drive-cors-probe-more.sh
```

`tools/web.sh` and `tools/rust.sh` enter the shared `web` and `makersbrain`
dev shells; Rust 1.98.0, as the SDK pins.

## Options rejected

- **fflate in the worker.** Its `unzipSync` reads the whole file and inflates
  every entry; its streaming `Unzip` (the Excel reader's) walks local headers
  from the start of the file, so it cannot read the central directory first
  or a range of a Drive file; its `Inflate` misses trailing bytes (P11); its
  streaming `Zip` writes packages the contract refuses, and its `zipSync`
  needs every entry in memory (216 MB peak). The parts that work, `Inflate`
  and `deflateSync`, are what `DecompressionStream` and `CompressionStream`
  already do in every target browser.
- **The zip crate in the Studio module.** The contract's checks would have to
  be written around it anyway; it adds 41.5 KB brotli to every load of the
  module, the inline host's included; and reading lazily through its
  `Read + Seek` would take synchronous range reads (`FileReaderSync` from
  disk, synchronous requests to Drive) that block the engine worker while
  they wait. Driven as the spike drove it, with the whole package in memory,
  it grew the module's memory by 53 MB to open and 102 MB to rewrite, next to
  E2-47's 256 MiB store. It stays the SDK tests' cross-check, as it is today.
- **rc-zip in the module.** Its sans-I/O design fits range reads, but 143 KB
  brotli, a dependency tree eight crates wide, and name decoding the contract
  does not want.
- **The reference reader compiled for the browser.** 13.5 KB brotli and
  conformant by definition, but it takes the whole package as one slice
  (`reader.rs`), and reading the whole package with every resource hashed in
  Rust took 366 ms at 1x, where hashing the same 50 MB with `crypto.subtle`
  alone takes 44 ms (not a like-for-like comparison: the first also reads and
  checks everything). Turning it into a lazy reader means writing the same
  state machine in Rust behind a range callback across the worker boundary;
  and it inflates invalid back-references the browsers refuse.
- **Pinning Drive's head revision** (`revisions/{headRevisionId}?alt=media`),
  as the first version of this record said: Drive serves revision content
  only for revisions kept forever, so each open would first write
  `keepForever`, a change with a 200-revision limit that counts against the
  owner's storage. The real Drive served the head revision without it on
  2026-12-27, against Google's documentation; an open does not rely on
  that, since an undocumented behaviour can change.
- **Several ranges in one request** (`Range: bytes=0-99,1000-1099`), which
  would let step 5 read many local headers for one request's quota: the
  real Drive's answer is a network error in Chromium and Firefox.
- **The access token in the URL** (`access_token=`), which would make a ranged
  GET a simple request with no preflight: tokens in URLs end up in logs and
  history.

## Consequences for the plan

- 5.1, "Load lazily": confirmed, with the reader in TypeScript in the engine
  worker and no zip library. E3's first package story moves the spike's
  reader and writer into `packages/studio-editor` (persistence or a
  `package/` module the engine worker imports) and runs the SDK's `VALID`
  and `INVALID` tables and the differential test (`diff-cases` writes the
  3,315 packages in 0.25 s and Node checks them in 1.4 s here) in Vitest
  and in the three Playwright engines, as the acceptance check, with the 97
  known divergences listed until the SDK settles them. fflate stays for the
  Excel reader only.
- The engine worker checks the browser once at start: `DecompressionStream`
  with `deflate-raw` exists, inflates a small valid stream, and errors on the
  same stream with a junk byte after it. If not (an engine older than Chrome
  103, Firefox 113 or Safari 16.4, or one that ignores trailing bytes as
  Node's does), Studio says packages cannot be opened in this browser rather
  than read them without P11.
- 5.1, "Store resources as blobs": confirmed. Autosave never writes the
  package: the structure and new blobs go to IndexedDB as planned. After an
  open, the editor copies the package's resources into the blob store in the
  background, checking each (slices of the `File` from disk; from Drive, a
  few large ranges, not one request per resource), which a save, a Drive save
  and offline use need. The writer copies a slice unread only for a resource
  checked in the session.
- 5.1, "Send resources to WASM once": the reader feeds `putResource` page by
  page, never the whole package, since X3 allows 500 MB packages and E2-47's
  store stops at 256 MiB; the reader itself keeps no resource bytes.
- 5.1, "Set limits": the reader enforces P10 from the central directory before
  it reads any entry data; no library helps.
- E3's performance checks need a measurable proxy, because worker timings
  under CDP throttling are not throttled: the reader on the page's main
  thread at 4x in Chromium, `putResource` included (168 + 60 ms here; the
  draft E3 stories of PR #99 set E3-17's bound at under 300 ms), and the
  phone run of E3-48 for X2 itself.
- Drive (E3): read ranges of `files/{id}?alt=media` with `no-store` in every
  engine (Chromium needs it; Firefox showed no difference in one sample, and
  WebKit was measured only against the mock), take the size from `files.get`,
  and check `headRevisionId` and the size, not `version`, after the open,
  after any refusal or read error of an unpinned open, and before each later
  batch of reads, starting again once if they moved and only then reporting a
  refusal; a save's conflict check compares the same values. Drive moved
  `version` without a content change within 40 s of a resumable create and
  within 3 s of a multipart create and of a v3 update, and moves it on any
  other change to the file, a rename included. Do not pin a revision, though
  the real Drive served one without `keepForever`. Make as few sequential requests
  as the open allows, since each waits about a second for Drive: at most two
  waves after the metadata request, against a mock Drive that waits 1 s before
  each first byte (the metadata request, a suffix range for the tail, checked
  against the metadata's size, and the head can leave together); record the
  open's time; keep a local copy of an opened package keyed by
  `headRevisionId` and size so that a reopen of an unchanged file does not go
  to Drive; and consider the whole download for a small file or a fast link.
  Several ranges in one request are not an option. Count media requests: merge
  local-header reads across gaps of at least 64 KiB, copy the rest of a
  package in ranges of 8 to 32 MiB, and handle 403 `userRateLimitExceeded` and
  429 with exponential backoff. Save packages with resumable uploads, as
  `storage.ts` already does above 5 MB, and a save after a lazy open waits for
  the rest of the package.
- After a save to the same file handle, the reader re-opens the new file from
  the writer's directory; reads of the old `File` fail.
- The contract needs changes the SDK decides (below); the reader follows
  the reference until then.
- 10.6 X6: this record's table is the list; the contract holds the rules and
  the reader makes them all.
- 10.3: S7 is done from disk, from a Drive-like server and, on 2026-12-27,
  from the real Drive and on a phone: the gates before E3 ships Drive
  packages (the switch release) passed, Safari not covered. X2's 3 s covers
  opening from disk and reopening from the local copy, not a first open from
  Drive (E3 question 15, decided on 2026-12-27).

**Follow-ups for mb-studio-sdk** (for the SDK owner; no issues opened):

1. P13 and nesting: serde_json refuses JSON nested 128 levels or more, which
   P13 does not say, and readers in other languages hit their own limits
   (a `RangeError` in every browser at 30,000). Proposed: P13 states a depth
   (127 levels accepted, 128 refused) and fixtures at both sides, in
   `meta.json` and `document.json`.
2. P11 and invalid back-references: the reference does not refuse a distance
   before the start of the output (flate2 over miniz_oxide) and reports
   `size_mismatch` or `crc_mismatch`, where RFC 1951 and the browsers' zlib
   refuse the stream; 97 of the differential test's packages differ only in
   this. Proposed: the reference refuses these as `malformed`, with a
   fixture. Also: on a stored block of exactly the declared size followed by
   an invalid block, the reference reads the invalid block's header and
   refuses with `malformed` (`crafted-overflow-exact-then-invalid-*`), where
   P11 says nothing past the declared size plus one byte is examined; and
   which of `malformed` and `size_mismatch` a reader reports for a stream
   with bytes after its end depends on the engine version, so the contract
   could say either is a conformant refusal.
3. `putResource` hashes again bytes the engine worker's reader has just
   checked with `crypto.subtle` (E2-35's store): whether it may skip that.
4. Step 5 for remote packages: at X3's size step 5 costs one Drive request per
   entry (about 200,000 quota units, 62 % of a user's minute). Whether the
   contract may let a reader of a remote package defer the local headers of
   entries it has not read, and P1's tiling, until the background copy has
   read the whole file, at the price of refusing an open package late.
   Part answered on 2026-12-27: the real Drive answers several ranges in one
   request with a network error in Chromium and Firefox, so a multipart
   range cannot cut this cost; merged reads and deferring remain.

## Limits of the evidence

- The real Drive ran once per browser on 2026-12-27: single runs, from two
  places (the workstation, and the Mac and the phone on their own links), with
  up to 1.7 times between two opens of one run. The two Mac reports stop
  before the end. `moved` was recorded in one run only, and every upload of
  those runs was a 50 MB resumable create; the version check covered a small
  multipart create, a v3 update, a v2 `newRevision=false` write and a rename,
  once each, on one small file. The harness gave the first metadata
  request's `version` to every lazy open, so
  the restarts it shows are more frequent than an app's would be. The page
  left the v6 validation out of its lazy opens. Safari, and any WebKit engine,
  did not run against the real Drive. The mock has no server latency;
  connection setup (DNS, TCP, TLS) is not simulated, and its link model is one
  shared queue without TCP slow start or loss.
- One phone, a Pixel 9 Pro (not a mid-range phone), and only for the
  real-Drive check: no disk open ran on it. Desktop CPU throttling slows only
  the page's main thread; worker runs are unthrottled, and a phone's storage
  reads more slowly than this desktop's page cache, which favours the
  whole-file readers here.
- The repository's Playwright set was not run: Firefox 153 and WebKit 26.5
  only through their older builds; Chromium 156 through the web shell's
  build, for the tables, probes and differential test, not the timings.
- Firefox and WebKit timers have 1 ms resolution, and their wave counts from
  disk are not meaningful; WebKit is Playwright's Linux build (no origin
  private file system), not Safari. Their Drive rows are single runs;
  Chromium's are medians of three. The unpinned Drive rows ran after a cold
  open in the same context, so their connection and some preflights were
  warm.
- That Chromium runs same-URL requests one at a time under `default` and
  `no-cache` is inferred from the timings and the server's request log, not
  from Chromium's source; the real Drive's timings agree (eight ranges took
  about eight first-byte waits).
- `putResource` was timed on the page's main thread, not in the engine
  worker, and with the spike's build of the unchanged Studio module.
- rc-zip's row for trailing deflate bytes is empty because the spike's driver
  looped on that fixture (it gave rc-zip's entry reader an output buffer of
  exactly the declared size), not because of rc-zip.
- IndexedDB and origin-private-file-system writes went to the page cache with
  no fsync; the Chromium figures for 50 MB of `Blob`s (14 ms) do not show when
  the bytes reached the disk.
- Peak memory was measured in Node, not in a browser page.
- One document shape: 20 photo pages. Text-heavy documents with a larger
  `document.json` would spend more in the validation, which the Studio module
  owns. The quota figures for X3's size are computed from a layout, not read.
- The differential test's mutants are seeded and random: they cover what 40
  mutants of each fixture reach, not every combination.

## Follow-ups

- Done on 2026-12-27, except Safari: the product owner's run of
  `spikes/s7/drive-check/` with a `drive.file` token in Chrome and Firefox
  and on a phone, with the results in `spikes/s7/evidence/` at `139332c`
  ([Real Drive and phone runs](#real-drive-and-phone-runs-2026-12-27)).
  Every pass condition held: `Location` readable and every chunk but the
  last answered 308; 206 for `files.get` media; eight parallel ranges; lazy
  opens without error and with the file unchanged; the resource-keys header
  accepted. Drive never answered a range with 200, so the fallback to the
  whole download was not exercised. The token is revoked and the test files
  are in the owner's Drive trash.
- Decided by the product owner on 2026-12-27, as E3 question 15, with the
  recommended answer (above, "X2 from Drive"): X2's 3 s covers opening from
  disk and reopening from the local copy; a first open from Drive gets E3-28's
  bound of two waves and E3-48's recorded phone time instead.
- Today's app compares `version` too, which the real Drive moves without a
  content change (code of E2 and earlier, outside this record; the fix is
  pull request #104): `checkVersion` after a download and `update()`'s
  conflict check (`apps/pwa/src/integrations/google-drive/index.ts:202-209`,
  `:335`), the library's offline copies, keyed by the file's id and
  `version` (`cache.ts:38`), and the library's check before it uses one,
  which throws `invalid()` when `version` differs (`library.svelte.ts:196`).
- E3 package story: the reader and writer, the tables and the differential
  test in three engines, the worker's start check, merged reads of local
  headers, `no-store`, the `headRevisionId` and size check for opens and
  saves, the first page within two waves after the metadata request with the
  open's time recorded, a local copy keyed by `headRevisionId`, quota
  handling, resumable Drive saves, and the background copy into the blob
  store.
- The SDK follow-ups above.
