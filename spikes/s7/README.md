<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# Spike S7: the zip package, lazy reads from disk and from Drive

Plan 10.3, S7: which library reads and writes the `.mbs` package, how fast a 50 MB package opens lazily from disk
and from Drive, and what saving costs. The decision record is `docs/spikes/s7-zip-package.md` on `main`. This folder
is not part of the product build: it has its own `package.json`, its own Cargo workspace (`rust/`) and writes only to
`out/` (ignored by git). The measurements quoted in the record are in `evidence/`.

## What is here

- `src/package-reader.ts`: a lazy reader that follows `mb-studio-sdk/schema/studio-package.md` (steps 1 to 9, rules
  P1 to P18, the limits) over a `ByteSource`: the central directory first, then one entry at a time. It is held to the
  reference reader's 83 fixture rows (`tools/conformance-node.mjs`, `run-probes.mjs`) and to its results on 3,315
  generated packages (`tools/diff-test.mjs`). `inflate-fflate.ts` swaps `DecompressionStream` for fflate's `Inflate`.
- `src/source.ts`: byte sources: `BlobSource` (`File` and `Blob.slice`), `BytesSource` (memory), `HttpRangeSource`
  (`fetch` with `Range`, refuses anything but 206).
- `src/package-writer.ts`: a writer that composes the new package as a `Blob` of header buffers and slices of the
  opened file, so unchanged entries are copied without being read or inflated (P19's order and storage). Only an entry
  checked in this session is copied unread; any other is read and checked against its SHA-256 first.
- `src/first-page.ts`: time to first page: steps 1 to 5, the mimetype, `document.json` with the v6 validation, and
  the resources of page 1 checked (CRC-32, SHA-256).
- `src/bench.ts`, `bench/index.html`, `src/bench-worker.ts`: the browser side, as `window.s7`.
- `rust/`: the Studio module (`mb-studio-wasm`, unchanged) built alone (`wasm-base`), with the zip crate
  (`wasm-zip`), with rc-zip (`wasm-rczip`) and with the SDK's reference reader (`wasm-ref`); `check/` runs the
  reference reader natively over packages (`s7-check`) and writes the differential test's packages with the reference
  reader's results (`diff-cases`, from the independent review of the record).
- `tools/`: generators, runners and servers (below). `tools/serve.mjs` is the page server and a Drive-like media
  server (another origin, HTTP/2 over TLS, CORS as Drive answered on 2026-12-26, simulated round trip and bandwidth).
- `drive-check/`: the page the product owner runs against the real Drive with their own token.

## Setup

The clones sit side by side: `mb-studio` (this branch) and `mb-studio-sdk` at the commit in
`.github/studio-sdk-ref` (16d268b). The SDK's `scripts/build_wasm_packages.sh` installs wasm-bindgen 0.2.127 into
`mb-studio-sdk/.tools/wasm-bindgen`; `tools/build-wasm.sh` uses that copy (or `WASM_BINDGEN`).

Every tool runs in the shared dev shells: `tools/web.sh <command>` (Node 22, Playwright's browsers) and
`tools/rust.sh <command>` (Rust 1.98.0 first on `PATH`, `cargo reapi`, binaryen 129). The spike pins
`playwright-core` 1.59.1 because it drives the browser builds the web shell carries (chromium-1217, firefox-1511,
webkit-2272); the repository's `npm run test:engines` needs Docker.

```sh
cd spikes/s7
tools/web.sh npm ci
tools/rust.sh sh ../tools/build-wasm.sh base zip ref rczip      # out/wasm/<variant>/
tools/rust.sh cargo reapi -- build --release -p s7-check
tools/web.sh npm run table                                       # out/contract-table.json
tools/web.sh npm run generate                                    # out/package-20p.mbs, out/package-1004.mbs
tools/web.sh npm run build                                       # out/bench/
rust/target/release/diff-cases out/diff/cases 40 > out/diff/ref.jsonl   # 3,315 packages, 76 MB
```

## Measurements

Each command prints JSON lines; the file named is where `evidence/` keeps them. Ports: 47101 (pages), 47102 (the
Drive-like server); the side runs use 47111 to 47116. The servers start and stop with each runner. Browser names:
`chromium`, `firefox`, `webkit` (Playwright's builds) and `chromium-shell` (the web shell's own Chromium 156).

| Command                                                                                                                                                                                       | Evidence                                               |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| `tools/web.sh npm run conformance`                                                                                                                                                            | `conformance-node.jsonl`                               |
| `tools/web.sh node tools/diff-test.mjs node,chromium,firefox,webkit,chromium-shell`                                                                                                           | `diff-test.jsonl`                                      |
| `tools/web.sh node --expose-gc tools/reader-memory.mjs` (three times; the long-names case over an in-memory buffer and over a `Blob`; and the same tool over `40220cc`'s reader, buffer only) | `reader-memory.jsonl`, `reader-memory-40220cc.jsonl`   |
| `tools/web.sh node tools/quota.mjs`                                                                                                                                                           | `drive-quota.jsonl`                                    |
| the review's run of its own harness over `40220cc`'s reader, summarised                                                                                                                       | `diff-test-40220cc-review.txt`                         |
| `tools/web.sh node tools/writer-damaged.mjs` (and over `9086b31`'s reader, which marked an entry checked before its SHA-256)                                                                  | `writer-damaged.jsonl`, `writer-damaged-9086b31.jsonl` |
| `tools/web.sh npm run sizes`                                                                                                                                                                  | `sizes.jsonl`                                          |
| `tools/web.sh npm run memory` (writes `out/node-saved-*.mbs`)                                                                                                                                 | `node-memory.jsonl`                                    |
| `rust/target/release/s7-check out/package-20p.mbs out/package-1004.mbs out/node-saved-*.mbs`                                                                                                  | `reference-check.jsonl`                                |
| `tools/web.sh node tools/run-open.mjs chromium 1,4,6 5`                                                                                                                                       | `open-chromium.jsonl`                                  |
| `tools/web.sh node tools/run-open.mjs firefox,webkit 1 5`                                                                                                                                     | `open-firefox-webkit.jsonl`                            |
| `PERSISTENT=1 tools/web.sh node tools/run-open.mjs chromium 1,4,6 5 lazy-opfs,lazy-file`                                                                                                      | `open-persistent-chromium.jsonl`                       |
| `PERSISTENT=1 tools/web.sh node tools/run-open.mjs firefox 1 5 lazy-opfs,lazy-file`                                                                                                           | `open-persistent-firefox.jsonl`                        |
| `tools/web.sh node tools/run-probes.mjs chromium,firefox,webkit,chromium-shell`                                                                                                               | `probes.jsonl`                                         |
| `tools/web.sh node tools/run-open.mjs chromium 1,4,6 5 lazy-file,lazy-file-parallel,worker` (after the review's fixes)                                                                        | `open-chromium-after-review.jsonl`                     |
| `tools/web.sh node tools/run-open.mjs firefox,webkit 1 5 lazy-file,lazy-file-parallel` (after the review's fixes)                                                                             | `open-firefox-webkit-after-review.jsonl`               |
| `PERSISTENT=1 tools/web.sh node tools/run-probes.mjs chromium,firefox,webkit`                                                                                                                 | `probes-persistent.jsonl`                              |
| `PERSISTENT=1 tools/web.sh node tools/run-save.mjs chromium 1,4,6 5`                                                                                                                          | `save-chromium.jsonl`                                  |
| `PERSISTENT=1 tools/web.sh node tools/run-save.mjs firefox,webkit 1 5`                                                                                                                        | `save-firefox-webkit.jsonl`                            |
| `tools/web.sh node tools/run-save.mjs chromium 1,4,6 5` (off the record, an earlier build of the bench)                                                                                       | `save-chromium-offrecord.jsonl`                        |
| `tools/web.sh node tools/run-save.mjs firefox,webkit 1 5` (off the record, an earlier build of the bench)                                                                                     | `save-firefox-webkit-offrecord.jsonl`                  |
| `tools/web.sh node tools/run-drive.mjs chromium 3 whole`                                                                                                                                      | `drive-chromium.jsonl`                                 |
| the same, before the cache modes were per browser (stopped)                                                                                                                                   | `drive-chromium-cache-default-partial.jsonl`           |
| `tools/web.sh node tools/run-drive.mjs firefox,webkit 1`                                                                                                                                      | `drive-firefox-webkit.jsonl`                           |
| `ONLY=cold-parallel-head128k,cold-unpinned-check tools/web.sh node tools/run-drive.mjs chromium 3`                                                                                            | `drive-unpinned-chromium.jsonl`                        |
| `ONLY=cold-parallel-head128k,cold-unpinned-check tools/web.sh node tools/run-drive.mjs firefox,webkit 1`                                                                                      | `drive-unpinned-firefox-webkit.jsonl`                  |
| `ONLY=cold-unpinned-replaced tools/web.sh node tools/run-drive.mjs chromium,firefox,webkit 1` (the file replaced after three media requests)                                                  | `drive-replaced.jsonl`                                 |
| `PORT=47111 DRIVE_PORT=47112 tools/web.sh node tools/run-preflight.mjs chromium,firefox,webkit` (and `PORT=47113 DRIVE_PORT=47114 DRIVE_TLS=0`)                                               | `preflight-cache.jsonl`                                |
| `PORT=47115 DRIVE_PORT=47116 [MEDIA_CACHE_CONTROL=...] tools/web.sh node tools/run-parallel.mjs chromium,firefox,webkit`                                                                      | `parallel-ranges.jsonl`                                |
| `tools/web.sh node tools/library-fixtures.mjs`                                                                                                                                                | `library-fixtures.jsonl`                               |
| `PORT=47111 DRIVE_PORT=47112 MEDIA_CACHE_CONTROL='private, max-age=0' tools/web.sh node tools/run-drive-check-mock.mjs upload`                                                                | `drive-check-mock.json`                                |
| the same with `REVISION_MEDIA=refuse` and without `upload`                                                                                                                                    | `drive-check-mock-revision-refused.json`               |
| `tools/web.sh sh tools/drive-cors-probe.sh`                                                                                                                                                   | `drive-cors-probe.txt`                                 |
| `tools/web.sh sh tools/drive-cors-probe-more.sh` (after the review: resource keys, uploads)                                                                                                   | `drive-cors-probe-more.txt`                            |
| the owner, by hand, in Chrome 159 on a Mac, uploading, through an HTTPS copy of the page reached over Tailscale (saved at `lazyOpenNoStore2`, before `done`)                                  | `drive-real-mac-chrome.json`                           |
| the same in Firefox 156 on the Mac (saved at `lazyOpenNoStore1`, before `done`)                                                                                                               | `drive-real-mac-firefox.json`                          |
| `TOKEN_FILE=... tools/web.sh node tools/run-drive-check-real.mjs chromium upload`                                                                                                             | `drive-real-workstation-chromium-upload.json`          |
| `TOKEN_FILE=... tools/web.sh node tools/run-drive-check-real.mjs chromium <file id file> whole` (a file uploaded about an hour earlier)                                                       | `drive-real-workstation-chromium-settled.json`         |
| `CDP=http://127.0.0.1:9222 TOKEN_FILE=... tools/web.sh node tools/run-drive-check-real.mjs cdp <file id file> whole` (Chrome 159 on a Pixel 9 Pro, Wi-Fi; the same file)                      | `drive-real-android-chrome.json`                       |
| `RENAME=1 TOKEN_FILE=... tools/web.sh node tools/drive-version-check.mjs` (create, v3 update, v2 `newRevision=false` write, rename)                                                           | `drive-version-check.jsonl`                            |

`evidence/gen-package.json` is the generator's report, `build-wasm.txt` the module sizes as built and
`crate-trees.txt` the Rust crates each zip library pulls in, with their licences.

`PERSISTENT=1` gives every page its own on-disk profile. A fresh Playwright context is off the record: Chromium keeps
its IndexedDB and origin private file system in memory there, so writes measure memory, not disk.

## Real Drive (the product owner)

The Drive-like server copies the headers Drive sent to a browser origin without a token. What Drive sends with a
valid token, a 206 included, only a real token shows. The check uploads the package itself, so the narrow
`drive.file` scope is enough. The report it shows and saves leaves out the token, the file ID, the upload session's
`upload_id` and `session_crd`, and every response's `X-GUploader-UploadID` (`<redacted>`), so it can be committed once
its `origin` is checked: a private or Tailscale address there becomes `"<private address>"`.

1. Generate and build as above, then `tools/web.sh node tools/serve.mjs`.
2. Get an access token for Drive API v3 with the scope `https://www.googleapis.com/auth/drive.file`, for example in
   the OAuth 2.0 Playground (https://developers.google.com/oauthplayground): step 1, enter the scope, authorise;
   step 2, exchange the code; copy the access token (it lasts an hour).
3. Open `http://127.0.0.1:47101/drive-check/` in Chrome (then Firefox, and Safari on a Mac if possible), paste the
   token, leave the file ID empty and pick `out/package-20p.mbs`. The page uploads it (a resumable upload in chunks of
   8 MiB, about 50 MB), then reads it with ranges. After the upload the page puts the new file's ID in the file ID
   field, so a second run (another browser, the phone) can skip the upload. Tick "Also time one download of the whole
   file" once.
4. Wait for `"done": true` at the end of the report before saving it. The page rewrites the report after every step,
   and a run took two to about three and a half minutes on 2026-12-27; a report saved earlier stops where the run was
   (the two Mac reports of that day did). A top-level `"error"` also ends the run; a step's own `error`
   (`rangeMultiple`'s) does not. Save the result as `evidence/drive-real-<browser>.json`.
5. Or let `tools/run-drive-check-real.mjs` drive the page in one of Playwright's browsers. It reads the token and the
   file ID from files, so that neither appears on a command line, waits for `done` or a top-level `error`, and prints
   the report the page shows as one JSON line (format it before committing it). A file ID comes from the file ID
   field after an upload, or from the file's link in Drive.

   ```sh
   TOKEN_FILE=<token file> tools/web.sh node tools/run-drive-check-real.mjs chromium upload
   TOKEN_FILE=<token file> tools/web.sh node tools/run-drive-check-real.mjs chromium <file id file> whole
   ```

6. On a phone, the page must be a secure context (`crypto.subtle`). Android: connect the phone by USB with USB
   debugging on, run `adb reverse tcp:47101 tcp:47101` (adb from the `android` dev shell or Android's platform tools)
   and open `http://localhost:47101/drive-check/` in Chrome on the phone. The phone run of 2026-12-27 used no cable:
   with Wireless debugging on, `adb pair <phone's Tailscale address>:<pairing port>` with the code the phone shows,
   then `adb connect <phone's Tailscale address>:<port>`; then, with Chrome open on the phone, the runner drives it
   through Chrome's DevTools socket and opens the page in a new tab:

   ```sh
   adb reverse tcp:47101 tcp:47101
   adb forward tcp:9222 localabstract:chrome_devtools_remote
   CDP=http://127.0.0.1:9222 TOKEN_FILE=<token file> tools/web.sh node tools/run-drive-check-real.mjs cdp <file id file> whole
   ```

   iPhone, or Android without adb: `HOST=0.0.0.0 PAGE_TLS=1 tools/web.sh node tools/serve.mjs`, open
   `https://<computer's LAN address>:47101/drive-check/` on the phone (same network), accept the warning about the
   self-signed certificate, and paste a token and the file ID there.
7. Afterwards, delete `s7-check-package-20p.mbs` from Drive and revoke the token: in the Playground, or with
   `curl -d token=<the token> https://oauth2.googleapis.com/revoke`, or under "Third-party apps and services" in the
   Google Account.

The check passes when:

- `uploadSession.locationReadable` is true and every chunk but the last answers 308 (`upload.chunks`); record
  whether `rangeReadable` is true on a 308 (a resumed upload needs it);
- `rangeFirst100` answers 206 with 100 bytes, `parallel8*` answer 206 eight times, and the `lazyOpen*` runs finish
  without an error with `unchanged: true`;
- `rangeWithResourceKeysHeader` is not a network error (the header passes Drive's preflight).

Record also: `revisionReadable` and `headRevision.keepForever` (Google: "You can only download blob file content
revisions that are marked as "Keep Forever"", so whether an open may pin the head revision depends on this);
`rangeMultiple` (several ranges in one request would cut step 5's quota cost); `contentRangeReadable` (the design
does not need it); `redirected`; the `cache-control` the media responses carry; `mediaRequests` and `quotaUnits` of
the lazy opens; and the times of the `parallel8*` runs: Chromium queued same-URL range requests behind its HTTP cache
with `default` and `no-cache` against the mock. When a lazy open starts again, `moved` says which value moved:
`versionFrom`, `versionTo` and `headRevisionMoved`.

The runs of 2026-12-27 are the five `drive-real-*.json` files in the table above, and the record's section "Real
Drive and phone runs (2026-12-27)" reads them: Chrome 159 and Firefox 156 on a Mac by hand, each uploading its own
copy, through an HTTPS copy of the page reached over Tailscale; Playwright's headless Chromium 147 on the workstation
through the runner, once uploading and once, with the whole download, on a file uploaded about an hour earlier; and
Chrome 159 on a Pixel 9 Pro over Wi-Fi through the runner and CDP, on that file, with the whole download. The two Mac
reports come from the page before `moved` and the redaction of `session_crd` and `X-GUploader-UploadID`: they were
redacted the same way before they were committed, and their restarts do not say which value moved. Safari was not run.

`drive-version-check.jsonl` is the version check of the same day (`tools/drive-version-check.mjs`, without a
browser): a small JSON file created with a multipart upload, updated with a v3 media PATCH as Studio's `update` does,
written again with a v2 `newRevision=false` upload, then renamed, with `version`, the head revision and the SHA-256
polled every 2 s for a minute after each step. Its output names the file `<file>` and gives the head revisions and
checksums only as aliases.
