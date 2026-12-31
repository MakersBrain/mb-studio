<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# E4 stories: the scene and the backends

Epic E4 is phase 4 of the [universal editor plan](../universal-editor-plan.md),
in release 1.0. It gives the engine one drawing of each page, the scene, and
draws every output from it: the RGBA raster for previews and thumbnails, the
dots a thermal printer prints, the vector PDF and the SVG. Text in an outline
font is laid out by parley (spike S2) on the canvas, in print and in every
file, so the three no longer break lines three ways. When E4 is done the
editor's TypeScript drawing paths (`formats/svg-export.ts`,
`ui/canvas/print-image.ts` and `output/print/batch-pdf.ts`) are deleted, the
engine draws every v6 element kind natively, and the projection onto v5 is
left only for the local agent and the cloud until C2.

E4 is mostly an engine epic. Stories that change only engine code are
written for the developer who does the work and serve the workflow whose
output they draw, or "labels unchanged". Stories that change what makers see
are written for the maker (decision D2): a maker or small workshop using
Studio standalone, without a MakersBrain login. Each story names the workflow
it serves (decision D1: A, a card, flyer or leaflet exported as a vector PDF;
B, price tags from inventory data, n-up on A4; or "labels unchanged"; C and D
are release 1.1's and no E4 story serves them alone). Stories are in English
(decision D7); a story that shows text gives its English copy, and French
comes in E7's batch.

Every claim about the code was checked on 2026-12-28 against mb-studio at
`ac891d1` (`origin/main`), mb-studio-sdk at `e1d7730` and mb-printer-sdk at
`d7d1a3b` (the commits mb-studio pins in `.github/studio-sdk-ref` and
`.github/printer-sdk-ref`), mb-printer-cli at `c36e0f2` (its `main`), the
spike branches of mb-printer-sdk named in Appendix B, and the MakersBrain
forks of parley at `29fd529` and krilla at `cff03cf`. Paths in mb-studio are under
`packages/studio-editor/src/` unless they start with `apps/`, `docs/` or
`tests/`. Where the plan or another document disagrees with the code, the
stories follow the code and Appendix D records the difference. The thirteen
questions at the end were decided on 2026-12-28, and the stories carry the
decisions ("Decisions on the open questions").

E4 starts while E3 is still being built. On 2026-12-28 E3-12, E3-52, E3-51
and the SDK's ellipse fix are in progress, and E3-14 and everything after it
wait. The SDK stories below need only what the SDK already has (E3-01 to
E3-06's SDK halves); the mb-studio stories wait for the E3 stories each
names. Two SDK changes in progress move what E4 tests against: the ellipse
fix (mb-studio-sdk `fix/ellipse-outline`) re-records the v5 records of
`common`, `groups` and `media-round` and is being switched to a uniform
stroke band, and E3-46 deletes `tools/convert-v5` and moves the corpus and
its records to `fixtures/v6/corpus/`. E4 is written against today's layout
(`tools/convert-v5/fixtures/`); E4-16 reads the corpus through one helper,
so whichever of E3-46 and E4-16 lands second changes one path.

## Settled before these stories

- **The pipeline and its modules.** Plan 3.2: materialize, then `layout`
  (shaping and line breaking, frames, auto-height and shrink-to-fit), then
  `scene` ("pages of positioned paths, glyph runs, images and clips, with
  colours converted for the output profile"), then `impose`, then a
  `backend` (raster, pdf, svg, cut). None of `layout/`, `scene/`,
  `backend/` or `colour/` exists in `mb-studio-render` yet: its modules are
  `model`, `import`, `impose`, `project`, `store`, `template` and `v5`
  (`crates/mb-studio-render/src/lib.rs:43-63`), and the crate doc names the
  rest as future work (`lib.rs:7-8`). The cut backend is E6b's (S10).
- **Byte identity, and its one exception** (plan 3.2, decided 2026-12-21):
  thermal output stays byte-identical for text in `bitmap-8x8` and for
  every element that is not text, checked against the SDK's packed-raster
  fixtures; text in an outline font is laid out by the new engine and its
  fixtures are re-baselined once, in phase 4, and stay byte-identical from
  then on. Two deliberate breaks land before E4: E3-11's "print matches the
  canvas everywhere" for edited shapes, and the ellipse outline fix (plan 9,
  settled 2026-12-28). A third deliberate change to v5 lands during E4, after
  E4-16: the Code 39 fix (mb-studio-sdk #54, merged 2026-12-29) puts v5's
  Code 39 table in the standard's order, so that every Code 39 starts and
  stops with `*`, where it printed `%`. It re-records the v5 records of the
  labels with a Code 39 (`elements.thermal.json`'s `editor`, `saved` and `v6`
  rasters, and the plan records of `v5/elements`, `golden/codes` and
  `thermal-plan/tape-12mm`), the scene path's records of them (the
  `elements` page and three records of `engine-scene.json`), and the
  `elements` page of `engine-v6.json`, which holds `renderPage` to the v5
  record until E4-22; the scene path draws the fixed table
  too, so `rebaseline-e4.json` gains nothing. Decision 3 adds four other
  differences between the canvas and the print to the one re-baseline:
  unfitted QR codes, 96 dpi drawings, `cover` images and crops. Decision 17
  adds a fifth, gradients and patterns laid out as the canvas lays them out,
  on the one corpus page those drawings already change. Decision 19 keeps
  the bitmap face's cells in a story that mixes it with an outline face, but
  moves them with the lines parley lays out, so such a story is re-baselined
  with outline text. Decision 21 makes a line feed in text in the bitmap face
  without runs start a new line, as it does on the canvas, in styled text and
  in outline text, where v5 prints it as an empty cell or a space: a
  deliberate break of the face's byte identity, as E3-11's was for edited
  shapes, which changes no corpus record. In the code, the
  thermal records are records of v5 (`fixtures/v6/converted/README.md`: they
  "never change, because they record v5"), and v5 changes in E4 only by the
  Code 39 fix. So the v5 records stay as they are, apart from that fix's; E4
  adds records of the scene path, and the re-baseline is the list of records
  where the scene path differs from its reference: the v5 record, or, for the
  two goldens that print their `v6` raster on purpose (`images` and
  `image-crop-small`), that raster and its 18 plans in
  `fixtures/engine-print.json` ("Thermal records", below).
- **parley, carried in a MakersBrain fork.** S2 chose parley 0.14. The owner
  decided on 2026-12-28 (plan 9) that E4 pins a MakersBrain fork branch,
  linebender/parley#999's head plus the one-line first-opportunity fix and
  its test, through the workspace `[patch.crates-io]`, without waiting for
  upstream, returns to upstream once a parley release carries both, and
  that no mb-studio-render release ships text layout to crate users until
  then. The fork exists: `https://github.com/MakersBrain/parley`, branch
  `makersbrain/soft-hyphen-first-opportunity`, commit
  `29fd529c2a32b1a7af5052aa7cf28c822a4256b5` (#999's head `8c1b36c`, which
  sits on about 30 commits after `v0.14.0`, plus one commit with the fix
  and the regression test
  `soft_hyphen_first_opportunity_stays_in_box_with_overflow_wrap`;
  `parley_tests` pass, 275 and 1 ignored). Proposing the fix upstream is the
  owner's own step and does not block E4.
- **One paragraph per keystroke.** S2's keystroke gate passed on a flagship
  phone. E4 lays out one paragraph per keystroke with a layout cache per
  paragraph, and a mid-range Android phone runs the S2 harness during E4,
  before E4 commits to the engine-driven text editor (plan 9; E4-36).
- **krilla for the PDF, with an overprint switch** (spike S4): krilla 0.8.2
  with `default-features = false` and `raster-images`, plus S4's patch
  (`spikes/s4/patches/krilla-0.8.2-overprint.diff` on mb-printer-sdk's
  branch `spike/s4-pdf-backend`, `064af98`). The fork exists:
  `https://github.com/MakersBrain/krilla`, branch `makersbrain/overprint`,
  commit `cff03cf408d9c4997906ed38386faed07ebf9a92`, one commit on krilla
  0.8.2 (`3ffdf05`) adding `Surface::push_overprint(fill, stroke)`, ended
  with `pop` (its commit message calls it `set_overprint`); it has no test
  of its own. Fonts are subset with ToUnicode; the engine checks the OS/2
  `fsType` and draws as outlines a font whose usage bits (0 to 3) are 2,
  restricted, or that sets bit 8 (no subsetting) or bit 9 (bitmap only),
  for X5. Spots are Separation colours with an 8-bit tint. PDF/A-3b is
  possible; PDF/X and output intents wait for E9. Offering the change
  upstream is an owner step; if upstream has not taken it by the end of E4
  the fork stays, reviewed at E6b.
- **Module sizes** (spike S3). The module that opens a document, with
  parley and krilla and without the PDF import, measured 1,429,655 bytes
  brotli after LTO and `wasm-opt -Oz`, before `opt-level = 3` for parley's
  crates, which adds 40 to 46 KB. Build with LTO, one codegen unit,
  `opt-level = "s"`, `opt-level = 3` for `parley`, `parley_engine`,
  `harfrust`, `read-fonts` and `icu_segmenter`, then `wasm-opt -Oz`. Build a
  small inline module (templates and parley) only if the module that opens
  a document passes 2 MB brotli, the inline host is not ready within 300 ms
  on the reference phone, or the product wants editing before the full
  engine has downloaded. E2-05's ceiling for the Studio module is 6.1 MB
  raw and 2.0 MB brotli (mb-studio-sdk `CHANGELOG.md:143-148`).
- **X2 for text and PDF** (plan 10.6, decided 2026-12-27): as p95 at 4x CPU
  throttling in desktop Chromium, a keystroke relays out and repaints its
  frame within 16 ms, the frames in view paint within 100 ms of opening a
  page or switching a record, and all 200 frames of a page are laid out and
  drawn within 1 s; a 100-page vector PDF exports in under 30 s with
  progress shown. Imposition's 100 sheets in 30 s is E6a's own budget.
- **Dithering moves to the printer side** (plan 3.2: mb-printer-core's
  `raster/` is "the only place it happens"; E2 decision: the copy stays on
  the Studio side until phase 4, E2 stories `:221-231`). Both copies exist
  today: mb-printer-core `src/raster.rs:94-168` and mb-studio-render
  `src/v5/raster.rs:85-168`, held to the same bits by
  `crates/mb-studio-render/tests/dither_copies.rs`. The v5 copy cannot go in
  E4 (Appendix D, P1).
- **Way of working** (plan 10.7): one agent implements each story and
  another reviews it. SDK changes merge first; mb-studio then pins with
  `npm run sdk:pin -- studio` or `-- printer`, which refuses a commit that
  is not on the SDK's `main`.

## Shared acceptance criteria

These apply to every E4 story, in addition to its own criteria:

1. Labels unchanged, except as the story says. The v5 records (the E2-02
   plan records, `fixtures/thermal-plan/records.json`, and the corpus's
   `.thermal.json`) are not changed by E4. Thermal printing through Web
   Bluetooth, WebUSB, Web Serial, the local agent and the cloud gives the
   plan bytes of those records (for the 76 records of the goldens that
   print their `v6` raster on purpose, `images` and `image-crop-small`
   and, since E3-52, `colours`, `elements` and `media-continuous-fit`,
   those of `fixtures/engine-print.json`), except the records
   `fixtures/rebaseline-e4.json` lists, which give the scene records of
   `fixtures/engine-scene.json` ("Thermal records", below). La Poste
   printing, label sheets, data batches and the Google Sheets pages work as
   before.
2. CI of every repository the story touches passes as it runs today.
   mb-studio: `npm test`, `npm run check`, lint with the warning cap not
   raised, `npm run format:check`, `npm run test:package`,
   `npm run check:workflows`, the browser suite, the `engines` job and the
   visual baselines. mb-studio-sdk: the required checks `rust-and-packages`
   (which collects `rust-tests` and `rust-checks-and-packages`) and
   `npm-wasm-runtime`, with the crate boundary check, and the archive job
   (`cargo package`, then the tests in the unpacked archive) passes, with
   the feature list decision 8 gives while a fork is patched in.
   mb-printer-sdk: `ci.yml`, including `tests/engine_api.rs`, which needs a
   docs row for every export.
3. Two runs of the same input give the same bytes, for every backend.
4. Every new engine error code joins mb-studio-sdk's
   `fixtures/engine-errors.json` (`codes`) and mb-studio's
   `STUDIO_ERROR_CODES` (`engine/studio-errors.ts:21`), every new engine
   notice code joins the same file's `noticeCodes` and mb-studio's
   `STUDIO_NOTICE_CODES`, and every new or changed export gets its row in
   `docs/engine-api.md` (mb-studio-sdk) or `docs/printer-client-api.md`
   (mb-printer-sdk).
5. mb-studio-sdk keeps `schema/` and `fixtures/v4` to `fixtures/wasm`
   mirrored in `crates/mb-studio-render/`, and CI fails when they differ
   (`.github/workflows/ci.yml:165-170`). New scene fixtures live in
   `crates/mb-studio-render/fixtures/scene/` only, since no other crate
   reads them.
6. The story's own module size change is recorded in the PR: raw and brotli
   of each module, as `scripts/build_wasm_packages.sh:115-128` prints them,
   and E4-03's check passes.
7. A story that changes two repositories has one issue in each, linked
   (plan 10.7); the SDK change merges first.
8. Every new dependency has its origin, revision and licence recorded
   (`scripts/generate_dependency_inventory.py` in an SDK,
   `npm run check:licenses` in mb-studio), checked against
   AGPL-3.0-or-later (plan 9, still open: licensing). Tools run in the dev
   shells, and compiling cargo commands run as `cargo reapi -- <args>`.
9. The English copy is as written in the story, or as the review changes
   it. X4: anything a story adds to the editor works from the keyboard with
   visible focus and has screen reader names.
10. The user guide is updated for what the story changes, and the plan gets
    one dated handoff line (plan 10.7).

## Sizes and test levels

| Size | Effort for one developer |
| --- | --- |
| S | up to 1 day |
| M | 1 to 2 days |
| L | 2 to 3 days. Anything bigger is split. |

| Test level | Meaning |
| --- | --- |
| unit | `cargo test` in an SDK, Vitest in `packages/studio-editor/tests` |
| contract | fixtures both sides run: thermal records, scene fixtures, error fixtures, a shared test vector, and PDFs checked with `qpdf --check`, `pdfinfo`, `pdffonts`, `pdftotext` and a poppler render |
| browser | the Playwright suite and visual baselines, in Chromium |
| engines | the same spec in Firefox and WebKit, in CI's `engines` job |
| perf | a timing at 4x CPU throttling, the median of at least 5 runs (p95 where X2 says p95), recorded in the PR, never a required browser test |
| emulator | a print into `mb-printer-emulator`, compared byte for byte with the records |
| manual | a check on a device CI does not have, or an owner step |

## Where each contract lives

| Contract | Home | Stories |
| --- | --- | --- |
| Scene types and serialised scene fixtures | `mb-studio-render` `src/scene/`, `fixtures/scene/` | E4-04 to E4-13 |
| Text layout and `TextFrameRequest` | `src/layout/`; `measure_text` in `mb-studio-wasm`; `engine.ts:245-296`; `docs/engine-api.md:747-818` | E4-09 to E4-15 |
| Dots, RGBA, PDF and SVG backends | `src/backend/{dots,raster,pdf,svg}` | E4-17, E4-18, E4-23 to E4-30 |
| Grey pages with raster hint regions | `PrinterPage` in `engine.ts:675-682`; `raster::prepare` in mb-printer-core; `prepare` in mb-printer-wasm | E4-19, E4-20, E4-21 |
| The grey conversion | one function in mb-studio-render and one in mb-printer-core, held equal by a shared test vector (`fixtures/grey-vector.json` in both SDKs) | E4-19, E4-20 |
| Thermal byte identity | the v5 records (E2-02's and the corpus's `.thermal.json`) and `fixtures/engine-print.json`, all unchanged, the scene records `fixtures/engine-scene.json` and the list `fixtures/rebaseline-e4.json` ("Thermal records") | E4-16, E4-22 |
| Module size ceilings | `scripts/wasm-size-ceilings.json` in mb-studio-sdk | E4-03 |
| Parley and krilla forks | the workspace `[patch.crates-io]` of mb-studio-sdk; Appendix B | E4-01, E4-02 |

## Thermal records: what E4 changes

Each fixture that holds thermal output, the path it guards, and what E4
does to it. Paths are mb-studio-sdk's unless marked.

| Fixture | What it guards | E4 |
| --- | --- | --- |
| `fixtures/thermal-plan/records.json` (397 records) | v5 documents through the v5 renderer and the plan (`crates/mb-studio-render/tests/thermal_plan.rs`, reading `tools/convert-v5/fixtures/v5/`, `:96-108`) | Unchanged but for the Code 39 fix's 33 records (mb-studio-sdk #54: 3 of `v5/elements`, 7 of `golden/codes`, 23 of `thermal-plan/tape-12mm`), which it re-records because it changes v5. Of the 284 records whose documents all have a v6 conversion (the 18 corpus files), E4-16 compares 266 with this file; the 18 that name `v5/images` or `v5/image-crop-small` it compares with `fixtures/engine-print.json`, since the v6 path prints those goldens' `v6` raster on purpose and 13 of their 18 plans differ from this file (208 and 76 since E3-52: see `engine-print.json` below). The other 113 name v5-only documents (6 render goldens `golden/*`, 2 labels `thermal-plan/*`, 7 `derived/*`); `thermal_plan.rs` keeps guarding them on v5 and E4 does not compare them. |
| `tools/convert-v5/fixtures/expected/*.thermal.json` (18; `fixtures/v6/corpus/` after E3-46) | v5 rasters: `editor`, `saved`, `editorDrawings`, and a `v6` raster for `images` and `image-crop-small` (`tools/convert-v5/tests/thermal_records.rs`, `projection.rs`; `crates/mb-studio-render/tests/project.rs`) | Unchanged (the ellipse fix re-records them only because it changes v5, and the Code 39 fix, mb-studio-sdk #54, re-records `elements.thermal.json` for the same reason). E4-16 compares the scene path with `editor`, or `v6` for those two. |
| `fixtures/v6/converted/*.thermal.json` (4 copies) | the same records; the README says they never change | Unchanged. |
| `fixtures/wasm/render-goldens.json` (6 cases) | the v5 renderer | Unchanged but for the Code 39 fix's `expectedPackedSha256` of the `codes` case (mb-studio-sdk #54). |
| `fixtures/engine-v6.json` | the Studio module's v6 functions, `renderPage` of each golden held to its thermal record (`crates/mb-studio-wasm/tests/engine_v6.rs`, the Node and Chromium equivalence runs) | E4-22 re-records the `pages` entries whose scene output differs; the test holds `renderPage` to `engine-scene.json` instead of the v5 record. |
| `fixtures/engine-print.json` (18 records when E4-16 landed; 76 since E3-52) | `renderMonoPageV6` and the plan for the goldens that print their `v6` raster on purpose: `images` and `image-crop-small`, and, since E3-52's SDK half (mb-studio-sdk #34), `colours`, `elements` and `media-continuous-fit` (`crates/mb-studio-wasm/tests/engine_print.rs`; plans or error texts only, no head raster) | Unchanged but for the Code 39 fix's three `defaults v5/elements` plans (mb-studio-sdk #54, on pm241, ql-1100 and ql-1110nwb): it is E4-16's reference for those records (76 since E3-52), as `records.json` is for the others (208 since E3-52). When E4-34 removes `renderMonoPageV6`, `engine_print.rs` goes and the file stays as that reference. |
| `fixtures/engine-outputs.json`, `engine-outputs-today.json` | exports byte-equal to today's v5 PDF and PNG (`engine_outputs.rs`) | E4-25 and E4-28 re-record the exports they change (a vector PDF; a mono PDF if its writer changes). |
| `fixtures/engine-scene.json` (new) | the scene path: for each corpus page, its dots (dither, width, height, black dots, SHA-256); for each of the 284 records, its head rasters and plan as `records.json` holds them, or the error text | Written by E4-16, completed by E4-22; byte-identical from then on but for the Code 39 fix's `elements` page dots and its three `defaults v5/elements` records on pm241, ql-1100 and ql-1110nwb (mb-studio-sdk #54). |
| `fixtures/rebaseline-e4.json` (new) | the records where the scene path differs from its reference (`records.json`, or `engine-print.json` for the 76 since E3-52), each with its causes (decisions 3, 17 and 21, decision 21's being `bitmap-line-feed`) and dot count | Starts empty in E4-16; E4-22 fills it. |
| mb-studio `npm run check:v6-corpus` (E3-21 task 6) | `renderPage` and `planPrint` of each golden against the pinned SDK's thermal and plan records | E4-22 makes it read `engine-scene.json` from the pinned commit; E3-46 changes where the goldens are. |
| mb-studio `packages/studio-editor/tests/print-through-pages.test.ts:158` | the corpus's plans (v5 inputs until E3-46, then the v6 corpus through `planPrint`) | E4-22 holds it to `engine-scene.json`'s plans. |

## Order

```text
Track A, scene and dots       E4-04 -> E4-05 -> E4-06; E4-04 -> E4-07, E4-08
(mb-studio-sdk)               E4-16 -> E4-17 (needs E4-05 to E4-08, E4-11, E4-12, E4-51)
                              E4-17 -> E4-18 -> E4-19
Track B, text                 E4-01 -> E4-09 -> E4-10 -> E4-12 -> E4-13
(mb-studio-sdk)               E4-10 -> E4-11, E4-14; E4-11 + E4-12 -> E4-51
Track C, printer module       E4-20 (now)
(mb-printer-sdk)
Track D, files                E4-47 -> E4-02 -> E4-23 (needs E4-05 to E4-07) -> E4-24 (needs E4-12)
(mb-studio-sdk)               E4-23 -> E4-25 (needs E4-19), E4-26; E4-24 -> E4-27
                              E4-24 + E4-25 + E4-26 + E4-27 -> E4-28
                              E4-24 + E4-51 -> E4-52 (after E4-28; gates nothing)
                              E4-29 (needs E4-05 to E4-08) -> E4-30 (needs E4-12, E4-24)
Track E, editor               E4-36 (owner, now); E4-40 (spike, now); E4-49 and E4-50 (now)
(mb-studio)                   after E3: E4-15, E4-21 -> E4-22 + E4-37 (one release)
                              E4-21 -> E4-25's worker half; E4-28 -> E4-32
                              E4-37 -> E4-38, E4-39; E4-33 -> E4-31; E4-34, E4-35
                              E4-36 + E4-40 (the gates) -> E4-41 -> E4-42 -> E4-48, E4-43, E4-44
Closing                       E4-03 (first); E4-45 and E4-46 last
```

- **Can start now** (work that needs nothing from E3 still being built):
  E4-01 and E4-02 (E4-02's separations test waits for E4-47's tools),
  E4-03, E4-04, E4-16 (with its rebase notes), E4-20, E4-47, E4-36 (the
  owner's phone run), E4-40 (a spike on a kept branch), E4-49 and E4-50. Then,
  inside the SDK tracks, E4-05 to E4-14, E4-51, E4-17 to E4-19 and E4-23 to
  E4-30 as their E4 predecessors land, with their mb-studio halves:
  E4-19's `greyOf`, E4-24's notice, E4-27's attachment from E3-18's writer
  (merged), E4-28's offline export and E4-30's request type. Of these, only
  two parts need an E3 story still being built: E4-05 rebases on E3-52's line
  rule (and on the ellipse fix, also in progress), and E4-25's mb-studio half,
  the worker's mono export, needs E4-21 and so E3-21. Track D, the vector PDF
  export E4-28 included, does not wait for E3.
- **Waits for E3:** E4-15 and E4-37 need the editor to hold v6 text frames
  and stories (E3-12) and to evaluate templates in the engine (E3-22),
  E4-37 also the switch to v6 files (E3-23); E4-38, E4-39, E4-41 to E4-45
  and E4-48 follow E4-37. E4-21, E4-22, E4-31, E4-32 and E4-25's worker
  half need the previews, exports and prints to go through the v6 engine
  (E3-21), E4-22 and E4-31 also E3-23; E4-33 needs E3-29 and E3-35; E4-34
  follows E4-22 and E4-31; E4-35 needs E3-06's mb-studio half; E4-46 comes
  last. E3-46 moves the corpus E4-16 and E4-22 read; neither waits for it
  (each states its rebase).
- **One release for print and canvas.** The canvas and the print must
  break the same lines, so E4-22, which prints outline text through the
  engine, and E4-37, which draws it on the canvas from the engine's lines,
  ship in the same mb-studio release. Neither waits for the engine-driven
  editor (decision 1): until E4-42 switches a browser, editing there keeps
  the DOM editor, with the line jump.
- **The editor's gates** (decision 1). E4-41 starts after E4-36's phone run
  and E4-40's spike. If the mid-range phone misses the keystroke budget
  with the input proxy, the whole engine-driven editor moves to 1.1. The
  switch is per browser: a browser where E4-40 finds IME or autocorrect
  unreliable, or where E4-44's screen reader check has not passed, keeps
  the DOM editor, which stays in 1.0 anyway for text on a path. Time box:
  if E4-41 to E4-44 and E4-48 pass 15 developer days without meeting their
  criteria, the editor moves to 1.1.
- **Three agents** fit the SDK work: one on tracks A and C, one on track B,
  one on track D. A fourth starts track E's spike, E4-49 and E4-50, and joins
  the editor stories when E3 allows.
- **Decisions:** the thirteen questions at the end were decided on 2026-12-28,
  and questions 14 to 24 on 2026-12-29 ("Decisions on the open questions"). The
  stories that read a decision are E4-36, E4-37, E4-40 to E4-45 and E4-48
  (decision 1), E4-12, E4-14 and E4-35 (decision 2), E4-07, E4-08, E4-17, E4-22
  and E4-46 (decision 3), E4-05, E4-17 and E3-52 (decision 4), E4-27, E5-20 and
  E7-13a (decision 5), E4-30 and E5-15 (decision 6), E4-07, E4-19, E4-28 and
  E4-45 (decision 7), E4-01 and E4-02 (decision 8), E4-04, E4-23 and E4-49
  (decision 9), E4-09, E4-14 and E4-37 (decision 10), E4-01, E4-09, E4-46 and
  E4-48 (decision 11), Appendix A (decision 12) and E4-47 (decision 13), and
  E4-10, E4-12, E4-14, E4-22, E4-32, E4-37, E4-38, E4-42 and E4-46 (decisions 14
  to 16), E4-06, E4-22, E4-35, E4-37, E4-46 and E4-50 (decision 17), E4-06,
  E4-29, E4-31, E4-37, E4-50, E5-18 and E5-28 (decision 18), E4-11, E4-12,
  E4-14, E4-17, E4-22, E4-37, E4-46 and E4-51 (decision 19), E4-11, E4-14,
  E4-19, E4-23 and E4-37 (decision 20), E4-11, E4-22, E4-35, E4-37, E4-46 and
  E4-51 (decision 21), E4-10, E4-11, E4-12, E4-37 and E4-46 (decision 22),
  E4-14, E4-15 and E4-41 (decision 23), and E4-24, E4-46 and E4-52 (decision
  24).

## Stories

### E4-01 Pin parley from the MakersBrain fork

As the Studio developer, I want mb-studio-render to depend on parley through
the MakersBrain fork, behind a feature, so that every layout story builds on
the soft hyphen fixes the owner decided to carry.

- **Repository:** mb-studio-sdk.
- **Serves:** A, B, labels unchanged (outline text).
- **Tasks:**
  1. Add `parley = { version = "0.14", optional = true, default-features =
     false, features = ["std"] }` to `crates/mb-studio-render/Cargo.toml`:
     without parley's default `system` (no system font discovery) and
     without `complex-scripts` (decision 11). A new feature `text-layout`
     turns it on, and `mb-studio-wasm`'s `studio` feature turns that on.
  2. Add to the workspace `Cargo.toml` a patch of `parley` alone:

     ```toml
     [patch.crates-io]
     parley = { git = "https://github.com/MakersBrain/parley", rev = "29fd529c2a32b1a7af5052aa7cf28c822a4256b5" }
     ```

     The fork's `parley` takes `fontique`, `parlance`, `parley_engine`,
     `parley_data` and `parley_emoji` from its own workspace by path, so
     patching them too only adds "patch not used" warnings. A comment above
     the patch names the branch `makersbrain/soft-hyphen-first-opportunity`,
     #999 and the return condition below.
  3. Give `parley`, `parley_engine`, `harfrust`, `read-fonts` and
     `icu_segmenter` `opt-level = 3`, one
     `[profile.wasm-release.package.<name>]` table each (S3; E2 left it to
     E4, E2 stories `:525`).
  4. Add the two soft hyphen tests in the workspace, in a test file the
     archive leaves out (the `exclude` list,
     `crates/mb-studio-render/Cargo.toml:22`): #999's case (a soft hyphen
     at a line end draws a hyphen and counts its width) and the
     first-opportunity case (S2's narrow-box corpus, 8 to 17 mm boxes, no
     line passes its box except the two-in-a-row frame that E4-09
     collapses). Both fail if the patch is removed.
  5. Add `text-layout` to CI's wasm32 build and clippy matrix (S2: "CI's
     wasm32 builds and lints do not enable `text-layout` yet").
  6. The crate archive while a fork is patched in (decision 8, an engineering
     decision: option (a)). mb-studio-render is never published to crates.io
     (`publish = false`, `crates/mb-studio-render/Cargo.toml:13-15`;
     `release.yml:1-5`); releases attach its `.crate`, and CI and the release
     job package it, unpack it and run `cargo test --all-features --locked`
     there (`.github/workflows/ci.yml:154-164`, `release.yml:65-74`). `cargo
     package` drops `[patch]`, so the unpacked archive resolves crates.io's
     parley 0.14.0, without #999 and with another API (`Run::is_removed` and
     #1019's removals). While any `[patch]` is in the workspace, both archive
     steps test an explicit feature list without `text-layout` and `pdf`, the
     files only those features compile are left out of the archive, and the
     release notes say the attached crate has no text layout or PDF export
     until the forks are gone. A crate user who turns on `text-layout` or
     `pdf` in the attached crate gets a compile error that names the fork and
     the return condition, not an API error: for example a `compile_error!`
     behind the feature and a cfg that only the workspace's
     `.cargo/config.toml` sets, which the archive does not carry.
     mb-printer-cli takes mb-studio-render by path with `v5` and `import-pdf`,
     where this workspace's `[patch]` does not apply, so it keeps
     `text-layout` and `pdf` off, or adds the same patch to its own workspace.
     The release script is `scripts/check_release_version.sh`; nothing else
     changes there.
  7. Record parley's crates in the dependency inventory with the fork's
     URL and rev (Apache-2.0 OR MIT; `parley_emoji` MIT; `harfrust` MIT).
- **Acceptance criteria:**
  - `cargo tree -i parley --features text-layout` shows the git source at
    `29fd529`, and no crate of the fork's workspace comes from crates.io.
  - The two tests pass, and fail with the `[patch.crates-io]` lines
    removed.
  - The archive job passes in `ci.yml` and `release.yml` with the feature
    list without `text-layout` and `pdf`, and building the unpacked archive
    with `--features text-layout` fails with the message that names the
    fork.
  - The Studio module's size change is recorded (shared criterion 6).
- **Test level:** unit, contract.
- **Size:** S.
- **Depends on:** none. The return to upstream is a later
  change: when a parley release carries #999 and the fix, bump the
  version, drop the patch and restore the archive's `--all-features` test
  (Appendix B).
- **English copy:** none.

### E4-02 Pin krilla from the MakersBrain fork

As the Studio developer, I want krilla with the overprint switch pinned from
the MakersBrain fork and a test that reads the separations back, so that
special channels print on their own plate and do not knock out the inks
below.

- **Repository:** mb-studio-sdk.
- **Serves:** A, B.
- **Tasks:**
  1. Pin the fork in the workspace `[patch.crates-io]`: `krilla = { git =
     "https://github.com/MakersBrain/krilla", rev =
     "cff03cf408d9c4997906ed38386faed07ebf9a92" }` (branch
     `makersbrain/overprint`), and add `krilla = { version = "0.8.2",
     optional = true, default-features = false, features =
     ["raster-images"] }` behind a feature `pdf` of mb-studio-render, on in
     the Studio module.
  2. The fork has no test of its own, so the SDK gets one: a page with a
     process fill, a spot fill that overprints it (`push_overprint(true,
     true)`, then `pop`) and a knockout spot, written by a test-only writer
     (E4-23 replaces it with the backend) and rendered with Ghostscript's
     `tiffsep` device. The spot plate holds the spot; the process plates
     keep the fill under the overprinting spot and lose it under the
     knockout one.
  3. E4-01's archive rule (decision 8, option (a)) covers `pdf` too:
     crates.io's krilla 0.8.2 has no `push_overprint`, so the archive is
     tested without `pdf`, and turning it on gives E4-01's message.
  4. Owner step: offer the change upstream (S4), with a message that names
     `push_overprint`.
- **Acceptance criteria:**
  - `cargo tree -i krilla --features pdf` shows the fork at `cff03cf`.
  - The `tiffsep` test passes in the `rust-tests` job and fails
    with the `push_overprint` call removed.
  - The archive job passes without `pdf`.
  - Appendix B's row names the timebox: keep the fork if upstream has not
    taken the change by the end of E4, and review it at E6b (S4).
- **Test level:** unit, contract.
- **Size:** S.
- **Depends on:** E4-47 (Ghostscript in CI).
- **English copy:** none.

### E4-03 Check the module sizes in CI

As the Studio developer, I want CI to fail when a WebAssembly module passes
its ceiling and to warn at S3's trigger, so that parley and krilla do not
push the editor's start past X2 without anyone noticing.

- **Repository:** mb-studio-sdk.
- **Serves:** A, B, labels unchanged.
- **Tasks:**
  1. `scripts/wasm-size-ceilings.json`: raw and brotli ceilings for the
     modules `scripts/build_wasm_packages.sh` writes, the files the npm
     package ships (`pkg/web/mb_studio_wasm_bg.wasm` and
     `mb_studio_pdf_bg.wasm`): the `wasm-release` profile (LTO, one codegen
     unit, `opt-level = "s"`, E4-01's `opt-level = 3` for parley's crates),
     built as a cdylib, then `wasm-opt -Oz`. The Studio module's ceiling is
     E2-05's 6.1 MB raw and 2.0 MB brotli; the PDF module's is its size
     today plus 10 %.
  2. CI already runs the script through `npm run build` (`ci.yml:265`),
     whose brotli step (quality 11, window 24,
     `build_wasm_packages.sh:115-128`) only prints. Make it also write
     `target/wasm-sizes.json`, and `scripts/check_wasm_size.py` reads it,
     fails above a ceiling and warns with S3's trigger when the Studio
     module passes 2 MB brotli.
  3. Record today's sizes in the PR. When parley and krilla are in, the
     module carries two copies of the font readers (krilla 0.8.2's skrifa
     0.42 and read-fonts 0.39, and the fork's read-fonts 0.47; with `std`
     alone the fork brings no skrifa, and `cargo tree -d` lists read-fonts
     0.39 and 0.47 and font-types 0.11 and 0.12); the record names their share until
     krilla moves up.
- **Acceptance criteria:**
  - The check fails on a module built 1 byte over a test ceiling and
    passes on today's.
  - No CI script or test checks module size today (`grep` over `.github`,
    `scripts` and `tests` finds none); after this story one does, in
    `npm-wasm-runtime`.
- **Test level:** unit, contract.
- **Size:** S.
- **Depends on:** none.
- **English copy:** none.

### E4-04 Build the page scene

As the Studio developer, I want one scene per page built from the
materialized document, so that every backend draws the same page and tests
can compare scenes instead of pixels (plan 3.2).

- **Repository:** mb-studio-sdk.
- **Serves:** A, B, labels unchanged.
- **Tasks:**
  1. `src/scene/`: `PageScene { size, trim (rectangle or round, W1),
     bleed, background, items }` in micrometres as `f64`, with items
     `Shape { geometry, fill, stroke, alpha }`, `Image`, `GlyphRun` (filled
     by E4-12), `BitmapText` (filled by E4-11) and `Group { transform,
     clip, items }`. A shape keeps its kind as geometry (`Rect { radius }`,
     `Ellipse`, `Triangle`, `Line`, `Polygon`, `Path`): the dots backend
     draws the v5 kinds with v5's integer rules (E4-17), and the PDF and
     SVG backends write paths.
  2. Paints are resolved in the scene as the projection resolves them: a
     swatch reference becomes its swatch's colour (`project.rs:29`,
     `:1124-1141`), and a spot colour keeps its swatch id, role and
     fallback for E4-26. A colour keeps its alpha, which the projection
     drops (`:1124-1141`).
  3. Opacity multiplies down the chain of groups (`schema/studio-v6.md:137`:
     "Opacities multiply down the chain of groups"; v5 does the same,
     `v5/render.rs:845-869`). The scene holds one group per element
     placement, the compositing unit: every backend draws an element's
     items as one and composites them once at the element's alpha, its
     opacity multiplied down its v6 groups, as v5 and the canvas draw an
     element, and never composites a v6 group on its own or across
     elements. A group of the document carries no opacity of its own in the
     scene (only a group inside a placed SVG's items does, the SVG's own,
     E4-07) (decision 9, which E1 question 11, S8, had already settled;
     amended on 2026-12-30 after E4-04's review).
  4. The builder walks a materialized page in paint order, with visibility
     and locking through groups (as `project.rs:854-872` reads them), group
     transforms, rotation in millidegrees about the box centre, and the
     frame and page clips.
  5. The page background, a paint: solid, linear or radial gradient, or
     pattern (the projection refuses all but solid, `project.rs:586-590`).
     It is drawn to the bleed edge.
  6. Every page of a job, zone batch pages included, is checked against
     its profile's `printableBounds` (E3-04 left it open: "a zone batch
     page whose profile is kept does not have that profile's
     `printableBounds` checked again").
  7. Serialised scenes: a stable JSON form, and
     `crates/mb-studio-render/fixtures/scene/` with the scene of every page
     of two sets, the 18 converted goldens and the five documents of
     `fixtures/v6/valid` (`label-thermal`, `leaflet-a5`,
     `price-tags-batch`, `shape-sampler-sheets`,
     `sticker-print-and-cut`), written by `UPDATE_SCENES=1` and compared by
     a test.
- **Acceptance criteria:**
  - Every page of both sets builds a scene; the fixtures are reviewed in
    the PR for paint order, groups and clips.
  - In the `groups` golden, each child's alpha in the scene is its own
    opacity times its groups', and no group item has an opacity.
  - A colour with alpha reaches the scene unchanged, and a gradient page
    background keeps its stops and their alpha, laid out in the bleed box as
    E4-06 lays out a shape's paint in its box.
  - The scene builder makes no `project.unsupported` refusal; what it
    cannot draw yet is a typed error of its own until the story that draws
    it lands, and none is left after E4-13.
- **Test level:** unit, contract.
- **Size:** L.
- **Depends on:** none (uses E3-03's materialize, merged).
- **English copy:** none.

### E4-05 Draw shapes with solid paints

As a maker, I want every shape kind drawn by the engine itself, outline
inside its box as the canvas draws it, so that what I see is what prints.

- **Repository:** mb-studio-sdk.
- **Serves:** A, B, labels unchanged.
- **Tasks:**
  1. Geometry for every v6 shape kind: rectangle with corner radius (at
     most half the shorter side, as the canvas, `element-style.ts:94-98`),
     ellipse, triangle (apex at the top centre), line, polygon, star and
     path.
  2. Strokes as the canvas draws them (E3-11's rule): a rectangle's and an
     ellipse's outline lies inside the box by half its width
     (`element-style.ts:80-92`); a triangle's, polygon's and star's is
     centred on its edges (`element-style.ts:104-142`); caps and joins as
     the schema's `stroke.cap` and `stroke.join`.
  3. A line is the segment through the middle of its box, from the middle of
     its left edge to the middle of its right edge, turned with the box about
     its centre, whatever its cap, dash or height, as the projection
     (`project/drawing.rs` `line_box`) and the canvas (`--mb-middle`,
     `element-style.ts`) draw it. E3-52, as decision 4 amends it, writes
     every line the editor edits with a box of no height. v5's diagonal is
     not read here: the converter (`printed_line`) and the editor's reader of
     v5 and stored v4 files (`diagonalLine`) turn a v5 line into a box of no
     height along it (decision 4).
  4. Solid fills and strokes with alpha. A zero-width stroke draws
     nothing; a shape with neither fill nor stroke draws nothing (E3-11,
     settled 2026-12-28).
  5. The schema's `line` gets a description (`schema/studio-v6.schema.json`
     `$defs/line`, its mirror in `crates/mb-studio-render/schema/`, and
     `schema/studio-v6.md`): a line is the segment through the middle of its
     box, whatever its outline; writers write it in a box of no height; a box
     with a height draws the same segment (decision 4). `studio-v6.md`'s v5
     table gets a row for a v5 line whose box has a height: a line of no
     height along the diagonal v5 drew (`printed_line`).
- **Acceptance criteria:**
  - A line in a 12 by 12 mm box is drawn through its middle whether it is
    solid and butt-capped, dashed or round-capped, as the canvas draws it,
    and its segment lies on the middle of the box the projection writes for
    it: (2, 8) to (14, 8) mm for the box at (2, 2) mm, whose projected box
    is (2000, 7999, 12000, 2) µm.
  - The scene fixtures of `shapes-drawn` and `elements` show every kind
    with the geometry above.
  - Rendered by E4-18 at the canvas's scale (3.78 px per mm at 100 %; E4-37
    compares at 200 %, 192 dpi), each shape of the shape sampler
    (`fixtures/v6/sampler/shape-sampler.mbs.json`) is within one pixel of the
    canvas's drawing in the browser test E4-37 adds (the shape check runs there,
    since the canvas draws shapes in the DOM).
- **Test level:** unit, contract.
- **Size:** M.
- **Depends on:** E4-04; the ellipse fix and E3-52 (rebase on them).
- **English copy:** none.

### E4-06 Draw gradients, patterns and dashes

As a maker, I want gradient fills and outlines, patterns and dashed or dotted
outlines printed as I drew them, so that a design with them exports as a
vector PDF and prints without being turned into a picture first.

- **Repository:** mb-studio-sdk.
- **Serves:** A, B.
- **Tasks:**
  1. Linear and radial gradients in the scene, for fills and for strokes
     (the projection refuses a stroke that is not solid,
     `project.rs:1067-1070`, `drawing.rs:283-285`), with the stops' alpha.
  2. Pattern fills as the schema defines them (`dots`, `diagonal` and
     `grid`, a foreground, a background and a scale), as a tile the
     backends repeat.
  3. Dashes in millimetres, as the canvas (`element-style.ts:149-152`) and
     the projection (`drawing.rs:305-308`) draw them: dashed 3 mm on and
     2 mm off, dotted 0.6 mm on and 1.4 mm off, not scaled to the width.
  4. (Added by decision 18, after this story merged as mb-studio-sdk #41.)
     The schema's `paint` gets descriptions (`schema/studio-v6.schema.json`
     `$defs/paint`, its mirror in `crates/mb-studio-render/schema/`, and
     `schema/studio-v6.md`), in a follow-up pull request: a gradient's
     `angle` in both of the canvas's readings, the radial gradient's circle
     or ellipse, straight-alpha mixing between stops, and a pattern's tile
     and the range its scale is drawn in.
- **Acceptance criteria:**
  - The gradient, pattern and dash cases of the shape sampler build their scene
    and render in E4-18 within one pixel of the canvas. Leave out of the pixel
    comparison, until mb-studio fixes the canvas, the cases where the canvas
    differs: gradient or pattern triangles, polygons and stars (Appendix A):
    `linear-triangle`, `radial-polygon`, `linear-star`, `diagonal-triangle`,
    `grid-polygon`, `dots-star`; a path's radial gradient (`path-radial`) and
    pattern (`path-pattern`); gradient and pattern outlines (E3-11's limit):
    every `outline-*` case and `path-gradient-outline`; E4-05's line, linecap
    and path-dash defects: `dashed-line`, `dotted-line-round`,
    `dashed-line-square`, `outline-linear-line`, `dotted-rectangle-round`,
    `dotted-pattern-fill`, `dashed-path`, `dotted-path-two-squares`; the
    crossings of `grid-translucent`.
  - A gradient stroke is drawn as a gradient, where the canvas shows
    E3-11's limit (Appendix A).
- **Test level:** unit, contract.
- **Size:** M.
- **Depends on:** E4-05.
- **English copy:** none.

### E4-07 Draw images and placed SVGs

As a maker, I want a placed picture cropped and fitted exactly as on the
canvas, and a placed SVG kept as vectors, so that the PDF stays sharp and the
crop is not rounded to whole source pixels.

- **Repository:** mb-studio-sdk.
- **Serves:** A, B, labels unchanged.
- **Tasks:**
  1. Images: PNG and JPEG decoded once per resource hash (WebP, GIF and EXIF
     orientation are E5-11's), the crop in permille kept exact (the
     projection rounds it to whole source pixels, `project.rs:1026-1041`,
     `:1270-1279`), and `fit` as written: `contain`, `cover` (drawn as a
     stretch today, `project.rs:628-632`) and `stretch`. Alpha is kept.
  2. The image's `rasterHint` travels with the item: its `dither`,
     `threshold` and `invert` reach the dots backend (E4-17), which
     returns the image's area for E4-20.
  3. A placed SVG becomes scene items from its usvg tree (paths, gradients,
     images, clips, opacity), never a raster first. External references
     stay refused, as today (`v5/resources.rs:103-125`); usvg has no text
     (resvg is built without `text`), so text in a placed SVG is left out
     and reported, as today.
  4. The decoded-pixel limit per image stays 25 megapixels until E4-19
     raises it to 50 (decision 7).
  5. The scene is exact for every backend, and the dots backend draws `cover`
     and the crop exactly too (decision 3, causes (e) and (f)). That changes
     the `images` golden (a `cover` image) and `image-crop-small` (a 40 by 30
     source cropped at 250 and 500 permille, a 7.5 pixel offset that
     `crop_axis` rounds, `project.rs:1270-1279`), which join the re-baseline
     (E4-22).
- **Acceptance criteria:**
  - The `images` and `image-crop-small` goldens' scenes hold the crop in
    exact source coordinates and the `cover` fit.
  - A placed SVG reaches the PDF as vector paths (E4-23 checks it with
    `pdfimages -list`, which lists none for it but the PNG and JPEG images it
    embeds).
- **Test level:** unit, contract.
- **Size:** M.
- **Depends on:** E4-04.
- **English copy:** none.

### E4-08 Draw barcodes and QR codes

As a maker, I want barcodes and QR codes drawn by the engine with the same
modules the canvas shows, so that a scanned code matches what I designed on
every output.

- **Repository:** mb-studio-sdk.
- **Serves:** B, labels unchanged.
- **Tasks:**
  1. Barcodes as rectangles: Code128, Code39, EAN-13 and UPC-A with the v5
     encoders (`v5/render.rs:1752-1889`), and the human-readable line in
     the bitmap face as v5 draws it, so thermal stays byte-identical.
  2. QR codes with one matrix everywhere: the npm-identical encoder of
     `project/qr.rs` (E3-02's port, `qr.rs:38-86`, `:442`) for every QR
     code, fitted or not, instead of the `qrcode` crate's own
     segmentation and mask (`v5/render.rs:1891-1933`), as decision 3,
     cause (a), settles. Checked with qrcode 0.14 against
     `npm-qrcode.json`: `{{qr}}` at level M and `{{reference}}` give the
     same matrix, so `example-label` and `product-label` do not change. The
     corpus QR codes whose npm matrix differs from the qrcode crate's are
     `common` M (`common`), `hidden` M (`groups`, inside a hidden group, never
     drawn), `https://makersbrain.com/l` L and `https://makersbrain.com/m` M
     (`elements`), `{{name}}` M (`template`, fitted, so the editor already
     prints the npm matrix), and `https://example.com/p/MUG-001` M
     (`fixtures/v6/valid/label-thermal.json`, which has no thermal record). Only
     `common`'s `qr-zone` and `elements`' `qr-l` and `qr-m` change printed dots:
     480 and 1,628 grey dots, which are 324 and 1,628 mono dots under the
     records' dithers (Auto and Threshold(160)). E4-22 checks that each
     re-baselined code decodes.
  3. A fitted code keeps its modules snapped to whole dots at the
     profile's dpi (`qr.rs:450-491`, `:493`), so its thermal bytes stay as
     today. A fitted QR code in a scene with a dpi keeps the opaque white square
     v5 pastes the editor's drawing in (decoded on white), drawn under its
     modules when the code is upright. When it is turned, v5 merges the drawing
     darken-only, so the scene draws no square, and no modules when they print
     white. In a scene without a dpi a code is drawn at its box size, a QR
     code as `formats/svg-export.ts` draws it; a barcode is not drawn as that
     file draws it, since it reads the bar pattern as run lengths (E4-08's
     review). A barcode's modules share the box's
     width, and its human-readable line takes min(h/4, 4 mm), set in the bitmap
     face on a dot a tenth of that band. A QR code's modules and quiet zone
     share the box's shorter side, centred, fitted or not.
  4. Barcode and QR groups carry their kind and data on the scene item,
     for the SVG backend's `data-mb` markers (E4-29).
  5. The scene refuses data a barcode type cannot encode with `scene.barcode`,
     empty or too-long QR data with `scene.qr`, and a fitted QR code with fewer
     dots than its modules and quiet zone with `scene.qr_too_small`, whose
     `SceneError::dots` gives the dots it needs. `scene.code_pending` goes.
     These codes are internal; E4-19 maps them to the engine's `render.barcode`,
     `render.qr` and `render.qr_too_small`.
- **Acceptance criteria:**
  - Every corpus QR code has the matrix of
    `crates/mb-studio-render/fixtures/qr/npm-qrcode.json`
    for its data.
  - The `atelier-products` fitted QR code prints the same bytes as its
    record.
- **Test level:** unit, contract.
- **Size:** M.
- **Depends on:** E4-04.
- **English copy:** none.

### E4-09 Lay out paragraphs with parley

As a maker, I want my text broken into lines by one engine, with justified
text, line spacing and soft hyphens as I set them, so that the canvas, the
print and every file show the same lines.

- **Repository:** mb-studio-sdk.
- **Serves:** A, B, labels unchanged (outline text, re-baselined in E4-22).
- **Tasks:**
  1. `src/layout/`, behind `text-layout`: a font store from the document's
     font resources (TrueType, OpenType, WOFF and WOFF2, unwrapped with
     wuff as v5 does, `sfnt_bytes`, `v5/render.rs:1507-1520`), and a
     parley font context that holds only those fonts, with no system font
     discovery. Every outline face, DejaVu Sans included, is a resource (W7,
     `schema/studio-v6.md:305`).
  2. One parley layout per paragraph (a line feed separates paragraphs),
     from the story's runs after the record's values are in place: font,
     size in micrometres (never rounded to dots, plan 3.2), colour,
     italic, underline and letter spacing.
  3. Paragraph settings: `align` (`left`, `center`, `right`, `justify`)
     and `lineHeight` in permille with the ascent and descent centred as
     in CSS; with `lineHeight` absent from both the paragraph and the
     defaults, the v4 layout the schema describes (lines one font size
     apart, the first baseline one font size below the top). A
     paragraph's own settings override the defaults (the projection
     refuses both `justify` and per-paragraph settings,
     `project.rs:894-911`).
  4. Breaking as the canvas does today, `overflow-wrap: anywhere`, which
     the first-opportunity fix needs (S2). A soft hyphen breaks with the
     engine's hyphen glyph (U+2010, else U+002D, else none, #999), and two
     or more soft hyphens in a row collapse to one on input (S2: such runs
     still pass the box in 8 to 11 mm frames).
  5. The cache: a paragraph's layout is kept under a key of its text, its
     runs' styles, the width it is laid out at, its scale and its fonts'
     hashes, in a bounded cache of the module instance (each host has its
     own, S3), so a keystroke lays out one paragraph (plan 9).
  6. A character that no font of its run has draws that face's `.notdef`;
     there is no fallback across fonts in 1.0, as in v5, and the canvas shows
     the same box (E4-37, decision 10). Latin, Greek and Cyrillic are the
     scripts 1.0 supports, and parley's `complex-scripts` breaking stays off
     (decision 11): CJK text breaks between characters, and right-to-left text
     is laid out by parley but not tested.
- **Acceptance criteria:**
  - S2's 200-frame set is laid out with the fork and its lines kept as a
    fixture (`spikes/s2/textlayout/src/parley_impl.rs` on mb-printer-sdk's
    `spike/s2-text-layout`, `3398782`, ported). S2 used crates.io's parley
    0.14.0, and the fork is 0.14.0 plus about 30 commits (#983, #998,
    #1012, #1019 and others, then #999 and the fix), so S2's own lines are
    kept beside it as a recorded diff, each differing line listed with the
    commit between `v0.14.0` and `29fd529` that changes it.
  - A justified paragraph's lines, except the last, have the frame's
    width within 1 µm.
  - A second layout of an unchanged paragraph is a cache hit (a counter
    test), and a keystroke in a 200-frame page lays out one paragraph.
- **Test level:** unit, contract.
- **Size:** L.
- **Depends on:** E4-01.
- **English copy:** none.

### E4-10 Fit text frames

As a maker, I want a text frame to clip, shrink or grow as I set it, with its
inset and vertical alignment, so that text set to shrink fits its box at once
instead of after seconds.

- **Repository:** mb-studio-sdk.
- **Serves:** A, B, labels unchanged.
- **Tasks:**
  1. `layout::layout_frame(frame, story, fonts, context)`: the frame's
     content box is its box less `inset` on each side (the projection
     refuses an inset, `project.rs:650-652`), and `verticalAlign` places
     the lines in it. A frame that clips is clipped at its box, not at its
     content box: the inset moves the lines and decides which are kept,
     and clips nothing (decision 22).
  2. `overflow`: `no-wrap` (one line per paragraph), `word-wrap`, `clip`
     (lines whose baseline lies inside the content box are kept, as v5
     keeps them, `v5/render.rs:1350-1358`, and drawn clipped to the
     frame), `shrink-to-fit` (one line per paragraph, as `no-wrap`; it
     never wraps, decision 14) and `auto-height`.
  3. `shrink-to-fit` searches the largest scale in permille, at most 1000,
     at which the story fits, by bisection on one scale of every run's
     size, in at most 11 layouts; v5 steps down one dot at a time, which
     takes seconds on a large body (E3-04, left open). The story fits when
     every line is as narrow as the content box, no line after the first
     has its baseline below it, and its text height is as short as it:
     from the top of its first line's text to the lowest bottom of any
     line's text, a line's text being its largest size tall and centred in
     its line box (decision 16). Without `lineHeight` that is the story's
     height; with it, the story's height less the half-leading above its
     first line and below its last (at a line height of 1000 or more; below
     it, the lowest bottom of any line's text). One line fits when its
     largest size is as short as the content box, as v5 tests a text without
     runs
     (`text_embedded`) and the canvas tests every text (`text-fit.ts`,
     `fittedFontSize` and `runsFit`); v5's text with runs counts whole line
     boxes (`runs.rs`), and such a frame bound by its height takes the
     canvas's size. `TextMetrics.scale` reports the scale.
  4. `auto-height`: `TextMetrics.height` is the story's height plus both
     insets, the size the editor gives the frame (E4-38) and the size the scene
     draws. An auto-height frame's height is `TextMetrics.height` whether that
     is taller or shorter than its stored box.
  5. `TextMetrics.overflows` is true when a line is dropped, the story was
     shrunk, or a frame that clips keeps a line wider than its content box.
  6. For the editor's shrink-to-fit fallback (E4-40's record): a layout at
     a scale the caller gives, one layout, so that a keystroke in a frame
     whose search misses the keystroke budget, such as a story of many
     paragraphs, lays out at the frame's current scale and the search runs
     when typing pauses. E4-40 measured the fallback on `body-shrink`, a
     frame that wraps, which `shrink-to-fit` never does (decision 14).
- **Acceptance criteria:**
  - Each overflow mode and vertical alignment has a scene fixture, and so
    does a one-line shrink-to-fit frame bound by its height.
  - Shrink-to-fit of a 5,000-word story, in 50 paragraphs of 100 words,
    into an A6 frame takes under 50 ms natively and gives the same scale
    on two runs. The same words as one paragraph, a single unwrapped line,
    are timed and reported, not held to 50 ms (decision 15).
  - A frame with an inset lays out at its width less both insets.
  - A one-line frame bound by its height keeps the size the canvas shows
    and v5 prints a text without runs at (decision 16): "Mug" at 4 mm in a
    30 x 4 mm frame fits at 1000 with `lineHeight` 1200, 1100 or absent,
    with runs or without, and a 5 mm size with `lineHeight` 600 shrinks to
    800. Without runs, such frames at 1000 to 1200 permille are within one
    dot of v5's dot stepping at 203 dpi.
  - At the scale the search finds, no line is dropped, at line heights
    from 500 to 2000 permille.
- **Test level:** unit, contract.
- **Size:** M.
- **Depends on:** E4-09.
- **English copy:** none.

### E4-11 Keep the bitmap face on whole dots

As a maker printing thermal labels, I want text in the bitmap face to print
exactly as it does today, so that my labels do not change.

- **Repository:** mb-studio-sdk.
- **Serves:** labels unchanged.
- **Tasks:**
  1. Lay out `bitmap-8x8` as v5 does, in whole dots at the request's dpi:
     sizes rounded to dots with a minimum of 8 (`v5/render.rs:89-96`,
     `:961`), an integer scale `(size / 8).max(1)`, a cell of `8 x scale`
     plus the letter spacing in dots, ASCII only, a character without a
     glyph advancing one cell, and the cell's bottom as the baseline
     (`render.rs:1623-1742`; `v5/render/runs.rs:211-232`, `:628-666`), with
     v5's breakers (`wrap`, `render.rs:1719-1742`; `build_lines`,
     `runs.rs:424-551`) and its shrink-to-fit one dot at a time.
     A line feed in a story without runs stays v5's in this story: an
     empty cell, or white space between words when the frame wraps. E4-51
     makes it start a paragraph (decision 21).
  2. Move these functions into `src/bitmap.rs` and have v5 call them, so
     the two cannot drift while v5 lives (until C2). They live outside
     `src/layout/`, which the crate archive leaves out and v5 builds
     without (decision 8); `src/bitmap/frame.rs` reads a v6 story and frame
     into them, and `layout/bitmap.rs` gives their lines as a
     `FrameLayout`.
  3. The scene item `BitmapText` holds the cells that light a dot, one
     item per colour, scale and slant in v5's order of grey passes, with
     its underline rules, its italic slant and its clip in dots: the
     frame's box placed on dots as v5 places a box, its inset included
     (decision 22), which it carries whatever the frame's overflow, as v5
     clips every text frame; `BitmapText::rectangles` gives the lit dots as
     rectangles. The dots backend sets them (E4-17), and the RGBA, PDF and
     SVG backends draw each rectangle at its size in micrometres (E4-18,
     E4-23, E4-29). The face is laid out on the scene's dots, or, in a
     scene without a dpi (a profile that has none, such as a `pdf` or
     `label-sheet` profile), on the dots of decision 20's dpi: the
     document's default profile's dpi, else its first `thermal` profile's,
     else 300. The scene then keeps no dpi of its own, so codes stay as
     E4-08 draws them, and each `BitmapText` carries that dpi's dot. A
     layout without a dpi refuses the face (`layout.bitmap_no_dpi`).
  4. A story that mixes the bitmap face with an outline face (the `text`
     golden's stories `runs` and `runs-shared-face`, and the `resources`
     golden's `shared-face`) is E4-51's (decision 19). Until it lands, such
     a story is `layout.bitmap_pending` and `scene.text_pending`.
- **Acceptance criteria:**
  - Every text frame in the bitmap face of the converted goldens (every
    frame of every golden but the stories of `text` and `resources` that
    mix faces, and `text`'s frame on a path (E4-13)), drawn from its
    scene to dots alone on its page, gives the dots v5 prints for it, at
    its opacity, and its layout gives the cells its scene draws. The
    record byte for byte through E4-16's test is E4-17's criterion, and
    the PDF's cells E4-23's: neither backend exists yet.
  - Through a profile without a dpi, the face is laid out at decision 20's
    dpi: `label-thermal` with a `pdf` profile added gives the `BitmapText`
    items of its thermal scene, at the 203 dpi dot, in a scene with no dpi
    of its own; with a `pdf` profile alone it is laid out at 300 dpi; a
    `SceneOptions::dpi` given wins.
  - A frame with an inset lays its cells out in its content box and clips
    them at its box, as E4-12 clips a frame in an outline face (decision
    22).
- **Test level:** unit, contract.
- **Size:** M.
- **Depends on:** E4-10 (the frame entry point), E4-16.
- **English copy:** none.

### E4-12 Draw text in the scene

As a maker, I want my text drawn in its colour, underlined and slanted as I
set it, so that a coloured headline does not print black.

- **Repository:** mb-studio-sdk.
- **Serves:** A, B, labels unchanged.
- **Tasks:**
  1. Glyph runs from the layout: the font's resource hash, size in
     micrometres, glyph ids and positions in micrometres, and clusters
     mapping glyphs to the text, which the PDF writes as ToUnicode.
  2. The run's colour, resolved from its swatch. (Only the cloud's v4
     downgrade prints text black: through `engine/text-runs-svg.ts:72-73`
     today, and through the engine's glyph paths after E4-35, decision 2.)
  3. Underline from the face's `post` table, as v5 (`render.rs:1571-1594`).
  4. A run set italic in a face whose `style` is `normal` is slanted by
     213/1000, as v5 (`render.rs:1333-1340`); a document italic face is
     used where the run names it. An `auto-height` frame turns about the
     centre of its box as the document gives it, as v5 (`rotate_layer`)
     and the canvas do.
  5. Glyph outlines come from the font with the read-fonts that parley's
     fork brings (0.47), through its font model, which skrifa 0.50 wraps
     for unhinted outlines (`scene::GlyphOutlines`), so the dots, RGBA, PDF
     and SVG backends draw the same curves; krilla keeps its own skrifa
     0.42, on read-fonts 0.39, for subsetting until it moves up (E4-03
     records the duplicate).
  6. A frame is drawn clipped to its box, its inset included (decision
     22), in every overflow but `auto-height` (E4-10's
     `FrameLayout::clipped`), as v5 clips text (`render.rs`,
     `draw_embedded_line`). A one-line shrink-to-fit frame bound by its
     height keeps the size v5 prints (decision 16), so its descenders can
     fall below the box, and they are clipped as v5 clips them.
- **Acceptance criteria:**
  - The `text` golden's runs in `font-demo` and `font-demo-italic` and the
    `resources` golden's `shared-face` story build glyph runs whose text,
    from the clusters, equals the story's. The stories that also have runs
    in the bitmap face (`text`'s `runs` and `runs-shared-face`, and
    `shared-face`) are built with those runs set in the outline face;
    E4-51 builds them as they are (decision 19).
  - A red run is red in the RGBA render and in the PDF (`pdftoppm`).
  - E4-10's shrink-to-fit frame bound by its height builds glyph runs at
    the size v5 prints it, within one dot at 203 dpi, and is clipped to its
    box (decision 16).
- **Test level:** unit, contract.
- **Size:** M.
- **Depends on:** E4-10.
- **English copy:** none.

### E4-13 Set text along a path

As a maker, I want text set along a curve to print along it, so that a round
label's arched name prints as I see it.

- **Repository:** mb-studio-sdk.
- **Serves:** A, labels unchanged.
- **Tasks:**
  1. A frame with `path` lays its story out on one line, its line feeds
     as spaces and its alignment ignored, and places each glyph along the
     path element it names, from `offset` in permille of the path's
     length, each glyph turned to the path's tangent at the middle of its
     character, as SVG `textPath` does on the canvas
     (`ui/canvas/ElementLayer.svelte:361-390`). Each run keeps its own
     face, size, colour, letter spacing, italic and underline, and spaces
     are kept, as the SVG export draws them (`white-space: pre`); the
     canvas's defaults-only `textPath`, which collapses spaces, is E4-37's
     to align.
  2. Text in the bitmap face stays straight (E1 decision T8), as does a
     story that mixes it with an outline face (decision 19).
  3. Glyphs past the path's end are not drawn, and `overflows` is set.
- **Acceptance criteria:**
  - The projection prints such text straight today (`project.rs:643-653`);
    after this story the scene's glyphs lie on the path within 1 µm of
    their tangent point.
  - Rendered by E4-18 at 4 px per mm, a text on a circle is within one
    pixel of the canvas's `textPath` in the browser test of E4-37, the
    canvas setting it in micrometre user units with one `<tspan>` per run
    and `white-space: pre`. Until then, mb-studio-sdk's
    `fixtures/scene/text-path/chromium.json` holds the scene's glyphs
    within 1 µm and 0.01 degrees of Chromium's `textPath`.
- **Test level:** unit, contract.
- **Size:** M.
- **Depends on:** E4-12.
- **English copy:** none.

### E4-14 Measure text in the engine

As the Studio developer, I want the engine's `measure_text` export, as E2-41
defined it, to return the lines and the pieces the canvas draws, so that the
canvas and the print use one layout.

- **Repository:** mb-studio-sdk.
- **Serves:** A, B, labels unchanged.
- **Tasks:**
  1. `measure_text(request_json)` in `mb-studio-wasm`, wrapping
     `layout::layout_frame`, with E2-41's request and errors
     (`docs/engine-api.md:771-818`: `request.invalid_json`,
     `request.too_large`, `document.invalid` with `details.field`,
     `template.*`, and `resource.missing` with the field
     `/fonts/<i>/source/resource`). It is synchronous, for the inline host.
     The request takes an optional `scale`, in permille from 1 to 1000, which
     lays a shrink-to-fit frame out at that scale in one layout (E4-10's
     `FrameContext::scale`, the editor's fallback of E4-40). The
     layout's own errors (E4-09) join them. Five can come from a request for
     a valid document, and each gets its case in `fixtures/engine-errors.json` and in mb-studio's
     `STUDIO_ERROR_CODES`, with `details.field` the font's source
     (`/fonts/<i>/source/resource`, or `/fonts/<i>/source/builtin` for the
     bitmap face): `resource.missing`, the code the store's readers give;
     `layout.font_unreadable`; `layout.font_too_large`; `layout.bitmap_pending`,
     until E4-11 lays out the bitmap face alone and E4-51 beside an outline
     face (decision 19), which removes the code (index 55 unused); and
     `layout.out_of_range`, which only a request's fixed scale outside 1 to
     1000 reaches (E4-10 clamps the content width at 0, so an inset never
     does).
     `layout.unknown_font`, `layout.story_runs` and `resource.hash_mismatch` (a
     document's `dataBase64` without its resource's hash), which validation
     refuses first, map to `document.invalid` with `details.field`.
     The request also takes `table`, the option of task 6.
  2. The record is evaluated as `materialize` evaluates it: its fields,
     then `derived` in order, with the locale and date (E3-03's evaluator).
     The derived columns, which only the editor computes today, are
     computed here (plan handoff, 2026-12-24).
  3. The result adds, to each `TextLine`, its pieces (S2's piece mode, one
     per run on the line): the UTF-16 range, x and width in micrometres,
     the run's index, the extra word spacing of a justified line, and the
     character the line ends with at a soft hyphen (U+2010, U+002D or
     none). A run of characters that no font of its run has is a piece of
     its own, marked `missing`, so that the canvas draws it with its
     fallback face and the text inspector shows its notice (E4-37, decision
     10). `engine.ts`'s `TextLine` gains `pieces`; `TextMetrics` gains
     only `story`, present when the request has a record: the story filled
     with it, in whose text and runs the pieces' offsets and run indices
     count, since filling drops and merges runs; and `table`, when the
     request asks for it (task 6; `engine.ts:245-261`). A run of control
     characters, such as a tab, which the scene draws as nothing (E4-12),
     is a piece of its own marked `control`, never `missing`, and a
     ligature that spans two runs stays in the piece of its first
     character, which holds its glyph. E4-35 builds the agent route's v5
     text from the same pieces (decision 2). A piece in the bitmap face,
     alone (E4-11) or beside an outline face (E4-51), also carries what
     the canvas needs to draw its cells as the engine draws them (E4-37,
     decision 19): its dot in micrometres, its scale, its cells' advance in
     dots, its slant and underline rule in dots, and each character's eight
     rows of bits (`BitmapCell`), none for a character outside ASCII. The
     request's `dpi` is decision 20's for the profile the canvas shows, and
     `docs/engine-api.md` says so (task 5). `layout.bitmap_no_dpi` does not
     reach the module: a `builtin` font without `dpi` is `document.invalid`
     with `/dpi` before the layout (E2-41).
  4. The fonts come from the module's store (`putResource`); a missing one
     is `resource.missing`.
  5. Update `docs/engine-api.md` (`:66`, `:747-818`) and its "Open for E2
     and E4" section (`:960`).
  6. An option of the request adds the editor's table (E4-40's record): per
     line its UTF-16 range, its box's top and height, baseline, x, width
     and paragraph; per cluster, in visual order, its UTF-16 range, line, x,
     advance and flags (right-to-left, whitespace, word start, end of a
     soft-wrapped line, ligature continuation); and the number of layouts.
     With the fork's soft hyphen fix (E4-01) the hyphen's width belongs to
     the soft hyphen's cluster. E4-41 builds the editor's helpers on it.
     The option is `table: true`, and the table covers the lines the frame
     keeps, those of `lines`. Its flags also mark a cluster its face lacks
     and a control character. The number of layouts is the paragraphs the
     call laid out, a shrink-to-fit search's included (`layouts`), beside
     those it took from the engine's cache (`cached`). The lines, `layouts`
     and `cached` are in the JSON; the clusters cross beside it as one
     `Float64Array`, six numbers a cluster in the table's order (start,
     end, line, x, advance, flags), never as JSON (decision 23): the export
     returns `{ metrics, clusters }` and `cells`, the bitmap pieces' rows as
     a `Uint8Array` (mb-studio-sdk #49), `metrics` the JSON of
     `TextMetrics` and `clusters` present only with `table: true`. A
     follow-up pull
     request to #45 makes this change, before E4-15.
- **Acceptance criteria:**
  - Each error has its case in `fixtures/engine-errors.json`. A request
    for each of E4-10's 20 fixture frames returns the lines `layouts.json`
    holds, and a request for every golden's text frame returns what
    `layout_frame` gives the frame in its materialized document: its lines
    for the frame in the corpus's stand-in face, and `layout.bitmap_pending`
    for the 39 in the bitmap face, until E4-11 for the 36 all in the face
    and E4-51 for the 3 that mix faces.
  - A frame with a character that no font of its run has returns it as a
    `missing` piece.
  - On S2's keystroke set at 4x in Chromium, `measureText` for the edited
    frame has a p95 under 6 ms, the layout share of the 16 ms keystroke
    budget (S2 measured 5.5 ms for layout and repaint). E4-14 measured
    2.20 ms at the p95 (3.43 ms on a loaded machine).
  - With `table: true`, `metrics` holds the table's lines, `layouts` and
    `cached` and no cluster, and `clusters` holds six numbers a cluster
    equal to those of `fixtures/engine-text.json`, its lengths read
    through `Math.fround`; without it, `clusters` is absent (decision 23).
  - On S2's keystroke set at 4x in Chromium, the call with `table: true`,
    the request written, the clusters taken and the result read, is timed
    in rounds alternating with the call without it, and both are
    reported: with the table its p95 is under 6 ms, and the difference of
    the medians, which decision 23 measured at about 0.2 ms, is given.
  - The p95 of `measureText` searching each of S2's 45 shrink-to-fit
    frames, without a fixed scale, at 4x in Chromium, is reported; above
    6 ms, a closed-form first probe for E4-10's search becomes a story
    (decision 15). E4-14 reported 1.07 ms (2.22 ms on a loaded machine):
    no probe story.
  - For each frame in the bitmap face of the corpus, the dots drawn from
    its pieces are those of the scene's `BitmapText::rectangles` for it;
    for the stories that mix faces, once E4-51 has landed.
- **Test level:** unit, contract, perf.
- **Size:** M.
- **Depends on:** E4-10.
- **English copy:** none.

### E4-15 Measure text on the editor's inline host

As the Studio developer, I want `Engine.measureText` to work on the page's
inline host, so that the canvas can lay out a frame within one keystroke.

- **Repository:** mb-studio.
- **Serves:** A, B, labels unchanged.
- **Tasks:**
  1. `StudioSdkWasm` gains `measureText` (`engine/printer-sdk-adapter.ts:94-142`
     has none), and the inline host implements `Engine.measureText`
     (`engine/inline-host.ts:13` says the store is "empty until
     `measureText` arrives in E4").
  2. The inline host puts each font resource of the open document into
     its store when the document opens and when a font is added, and keeps
     them with `retainResources` (E2 stories `:1669`: inline store fonts
     arrive with `measureText`).
  3. Errors map to `EngineError` as the other inline calls do.
  4. `measureText` runs on the inline host only (`InlineMethod`,
     `engine.ts:641`; `WorkerInlineMethod`, `:646`, leaves it out). The
     worker's warm-up, which makes the inline host's calls once before the
     module is posted, adds a `measureText` call
     (`engine/worker-sdk.ts:402-407`: "E4 adds `measureText` there"), so the
     page's first layout does not stall.
  5. `engine.ts` types the editor's table as decision 23 sets it:
     `TextFrameRequest` gains `table?: boolean`, and `TextMetrics` gains
     `table?: TextTable`, whose `lines` are objects (`TextTableLine`:
     `start`, `end`, `top`, `height`, `baseline`, `x`, `width`,
     `paragraph`), whose `clusters` are a `Float64Array` of six numbers a
     cluster, and which has `layouts` and `cached`. Constants beside it
     name the six offsets (start, end, line, x, advance, flags), the
     stride of 6 and the flag bits (1 right to left, 2 space, 4 word
     start, 8 soft wrap, 16 ligature continuation, 32 missing, 64
     control). The inline host builds `TextMetrics` from the export's
     `{ metrics, clusters }` and `cells`, the bitmap pieces' rows as a
     `Uint8Array` (mb-studio-sdk #49): it parses `metrics` and sets
     `table.clusters` to `clusters`, never copying them into objects or a
     JSON array.
- **Acceptance criteria:**
  - A Vitest test lays out a frame of the corpus through the inline host
    and gets the lines E4-14 returns natively.
  - The same test lays the frame out with `table: true` and gets the
    table `fixtures/engine-text.json` holds, its clusters a
    `Float64Array` (decision 23).
  - A browser test opens a design with an embedded font and measures a
    frame before the first paint finishes, and the first `measureText`
    call on the page takes no longer than the tenth (the warm-up worked).
- **Test level:** unit, browser.
- **Size:** M.
- **Depends on:** E4-14; E3-12 (v6 text frames and stories in the editor)
  and E3-22 (templates evaluated in the engine).
- **English copy:** none.

### E4-16 Guard thermal bytes through any print path

As the Studio developer, I want one test that prints every corpus label
through the current print path and compares the bytes with today's records,
so that E4 changes thermal output only where the re-baseline list says.

- **Repository:** mb-studio-sdk.
- **Serves:** labels unchanged.
- **Tasks:**
  1. `crates/mb-studio-render/tests/thermal_identity.rs` draws each page
     through one function, `thermal_page(document, page)`, which returns
     the packed mono page or the error text. Today it is the v6 path: the
     projection and v5, and the `v6` raster for `images` and
     `image-crop-small`; E4-17 points it at the scene. The test compares
     the 18 converted goldens' pages with their `.thermal.json` `editor`
     raster, or `v6` for those two.
  2. It replays the 284 E2-02 plan records whose documents all have a v6
     conversion as `thermal_plan.rs` plays them: each record's model, its
     options text and its call, `single` or `batch` (38 batch records, 20
     of them with two documents), with the pages from `thermal_page`,
     fitted to the head and planned through
     `mb_printer_core::page::plan_pages` with the printer module's limits
     and error texts. `thermal_plan.rs`'s case list and planning step move
     to `tests/support/`, so both tests run the same code. Each record's
     head rasters and plan are compared, or, for the 133 records that hold an
     error (127 of the 266 and 6 of the 18, whose reference is
     `engine-print.json`), the error text.
  3. The reference for 266 of those records is
     `fixtures/thermal-plan/records.json`. For the 18 that name
     `v5/images` or `v5/image-crop-small` it is `fixtures/engine-print.json`
     (the plan or its error text; that file holds no head raster),
     because the v6 path prints those goldens' `v6` raster on purpose (E1
     question 4) and 13 of the 18 plans differ from `records.json`
     (`image-crop-small` on the M02 Pro is "canvas is too large" there and
     a 23,153-byte plan in `engine-print.json`). The other 113 records
     name v5-only documents (render goldens, two `thermal-plan` labels and
     seven derived documents); `thermal_plan.rs` keeps guarding them on
     v5, and this test names them as not compared. As records they are 63
     that name a render golden, 36 that name a `thermal-plan` label, 8
     that name only derived documents, 4 that name a corpus file and a
     derived document, and 2 that name a label and a derived document.
     Since E3-52's SDK half (mb-studio-sdk #34) gave `colours`, `elements`
     and `media-continuous-fit` a `v6` raster on purpose, the test reads that
     choice from the records: it compares 208 records with `records.json` and 76
     with `engine-print.json`, the records of the five goldens with a `v6`
     raster (amended on 2026-12-30).
  4. It writes what the current path gives to `fixtures/engine-scene.json`
     (`UPDATE_SCENE_RECORDS=1`): each page's dots as dither, width, height,
     black dots and SHA-256, and each record's head rasters and plan in
     `records.json`'s form, or its error text. It never writes
     `records.json`, the `.thermal.json` files or `engine-print.json`.
  5. `fixtures/rebaseline-e4.json` lists the records allowed to differ from
     their reference, each with its cause (decision 3) and its dot count.
     It starts empty; E4-22 fills it.
  6. While both paths exist, the test also runs the projection path and,
     for each record that differs, names the element kinds on the page and
     writes a before and after PNG under `target/`.
  7. The corpus is read through one helper, today `tools/convert-v5/fixtures/`,
     so E3-46's move to `fixtures/v6/corpus/` changes one path, in whichever
     lands second. The test is left out of the archive like the other
     tests that need mb-printer-core (`Cargo.toml:22`).
- **Acceptance criteria:**
  - On today's code all 284 compared records pass, 266 against
    `records.json` and 18 against `engine-print.json`, the error records
    with the same error text; the list is empty, and `engine-scene.json`
    equals the references it was compared with.
  - Changing one dot of one golden's output, or one record's model or
    call, fails the test with the record's name.
- **Test level:** unit, contract.
- **Size:** M.
- **Depends on:** none. It rebases on the ellipse fix (`fix/ellipse-outline`,
  which re-records `common`, `groups` and `media-round`) and on E3-46, if
  either lands first.
- **English copy:** none.

### E4-17 Draw the scene to dots

As a maker printing thermal labels, I want the engine to print every element
from the scene with today's dot rules, so that labels stay as they are and
shapes v5 could not draw print sharp at the printer's resolution.

- **Repository:** mb-studio-sdk.
- **Serves:** labels unchanged, B.
- **Tasks:**
  1. `backend::dots` draws a scene into an 8-bit grey raster at the
     profile's dpi. The v5 primitives move into it and v5 calls them, so
     the two cannot drift until C2: the rectangle's inset rule
     (`v5/render.rs:1257-1272`), the ellipse after its fix, the triangle
     (`:1293-1310`), the line (`:1230-1255`), which joins two dots: v5 gives it
     its box's corners, the scene the ends of its segment through the middle of
     its box (decision 4), nearest-neighbour images (`:1182-1229`), the barcodes
     and QR codes (E4-08), the bitmap cells (E4-11), grey from colour by v5's
     `rec709_luma` (`v5/resources.rs:80-82`), opacity multiplied down the groups
     and blended back (`render.rs:845-869`) and rotation on a layer by CORDIC
     (`:553-607`, `:1081-1129`).
  2. What v5 never drew natively (polygons, stars, paths, rounded
     rectangles, gradients, patterns, dashes and caps other than butt),
     which the projection sends as an SVG sized in millimetres
     (`project/drawing.rs:441-444`) that v5 rasterises at 96 dpi and
     scales by nearest neighbour (`v5/resources.rs:103-150`,
     `render.rs:1052-1073`), is drawn from its scene paths at the profile's
     dpi with tiny-skia (already in the module through resvg), without
     anti-aliasing, as v5 draws its native shapes: each dot is inside or
     outside the path, never a partly covered edge (decision 3, cause
     (c)). Fitted QR codes are already drawn in dots (`project/qr.rs:450-491`)
     and stay as they are. A placed SVG, which v5 rasterises at its own size in
     CSS pixels and scales by nearest neighbour (`v5/resources.rs`,
     `decode_svg`), is drawn from its scene items the same way (cause (c),
     E4-07).
  3. Outline glyph runs are drawn from their outlines (E4-12) with
     tiny-skia into the grey raster, anti-aliased: glyphs keep their
     coverage (decision 3).
  4. An image is composited over what is below with v5's integer rule,
     `(luma * alpha + below * (255 - alpha) + 127) / 255` with v5's
     `rec709_luma` (`v5/resources.rs:80-101`, `flatten_on_white`, where
     `below` is always 255). Over white it gives v5's grey exactly, so no
     corpus record changes; over ink it shows the ink, as the canvas does,
     where v5 painted white (cause (d)).
  5. `cover` and the crop are drawn exactly (decision 3, causes (e) and
     (f)); QR codes take the npm-identical matrix (cause (a), E4-08).
  6. The result is a grey page with its regions: each image area whose
     `rasterHint` differs from the profile's `raster` setting, with that
     hint's `dither` and `threshold`. `invert` is applied in the grey
     render (E6a Appendix C). The Studio module does not dither on this
     path.
  7. `thermal_page` (E4-16) now draws through the scene and dithers with
     mb-printer-core's `raster::prepare` (E4-20); until E4-20 merges, with
     the v5 copy, whose bits are the same (`tests/dither_copies.rs`).
- **Acceptance criteria:**
  - E4-16's test passes for every compared record not in the re-baseline
    list, and each listed record's change is shown before and after in
    the PR.
  - Every converted golden whose text is all in the bitmap face (all but
    `text` and `resources`) gives its record byte for byte through the
    scene, or is listed only for causes other than `outline-text` that its
    page holds (E4-16's test; moved from E4-11).
  - In the `groups` golden, whose children overlap under a translucent
    group, those children's dots equal its v5 record's (its one SVG
    drawing aside, cause (c)).
  - A page whose images all use the profile's setting has an empty region
    list.
  - A black star at full opacity gives only black and white dots before
    dithering, with no grey edge; a glyph run keeps grey edges.
  - A line in a 12 by 12 mm box, solid with butt caps, prints dot for dot as
    the projection prints it, across the middle of its box (decision 4). No
    corpus record holds such a line, so E4-16's records do not guard it.
- **Test level:** unit, contract.
- **Size:** L.
- **Depends on:** E4-16, E4-05, E4-06, E4-07, E4-08, E4-11, E4-12,
  E4-51.
- **English copy:** none.

### E4-18 Draw the scene in colour

As a maker, I want previews, thumbnails and PNG files drawn in colour, smooth
and transparent where my design is, so that they look like the canvas.

- **Repository:** mb-studio-sdk.
- **Serves:** A, B.
- **Tasks:**
  1. `backend::raster` draws a scene into RGBA, sRGB with straight alpha,
     rows top to bottom without padding (the `RgbaImage` contract,
     `engine.ts:321-328`), anti-aliased, with tiny-skia 0.11: shapes,
     gradients, patterns, dashes, images, glyph runs, bitmap cells and
     clips, each element's group drawn as one and composited once at the
     element's alpha (E4-04, decision 9), never per v6 group or across
     elements. A placed SVG's own group opacity (`Group::opacity`, E4-07) is
     the exception: its items are drawn as one and composited at that
     opacity, as SVG, resvg and the canvas draw a placed SVG. Colours
     between a gradient's stops mix with straight alpha, as the scene and
     every backend mix them (decision 17).
  2. Where nothing is drawn the pixels are transparent; `paperColor` is
     never drawn, since the schema says it is "never printed", and the
     caller shows it.
  3. Spot colours follow the profile's `colour.spots`
     (`studio-v6.schema.json:800`): `process` draws each ink spot in its
     fallback colour and leaves out the special roles (cut, white,
     varnish, foil, score, perforation, engrave), `omit` leaves every spot
     out, and `separate` draws each spot in its swatch's `color` for the
     screen.
  4. A `grey` profile is drawn in RGBA and converted with v5's
     `rec709_luma`, which E4-19 makes the grey conversion shared with the
     printer module.
- **Acceptance criteria:**
  - Each corpus page's render at 4 px per mm has a reviewed PNG fixture,
    compared within a tolerance of 1 in 255 per channel.
  - Two runs give the same pixels.
- **Test level:** unit, contract.
- **Size:** L.
- **Depends on:** E4-17 (shares the scene walk).
- **English copy:** none.

### E4-19 Render pages through the scene

As the Studio developer, I want `renderPage` to draw through the scene in
colour, for a profile in the document or a modified copy of one, so that the
editor's previews, thumbnails and E7's proof all come from the engine.

- **Repository:** mb-studio-sdk, then mb-studio.
- **Serves:** A, B, labels unchanged.
- **Tasks:**
  1. `renderPage` (`crates/mb-studio-wasm/src/v6.rs:575-626`, which
     expands the 1-bit render to black and white today) draws through the
     scene and `backend::raster` for colour and grey profiles.
  2. A new export `renderGreyPage` returns a mono profile's page as a grey
     `PrinterPage` with its regions (E4-17), for the worker to prepare
     (E4-21).
  3. `RenderOptions.profile` takes an `OutputProfile` as well as an id
     (`engine.ts:299-315`; E7 Appendix B asks for a modified copy of an
     output that is not in the document).
  4. The grey conversion is v5's `rec709_luma`, `(2126 r + 7152 g + 722 b)
     / 10000` truncated (`v5/resources.rs:80-82`), in one function of
     mb-studio-render, held equal to mb-printer-core's (E4-20) by
     `fixtures/grey-vector.json`, about 1,000 colours and their grey, kept
     in both SDKs and shipped in `@makersbrain/studio-sdk`.
  5. mb-studio: the same conversion in TypeScript, `greyOf(r, g, b)` in
     `engine/grey.ts`, exported for E7-09 and tested against the vector.
  6. The renderer's limits (decision 7) replace v5's 25 megapixels per image
     and 100 pages per call (`v5/limits.rs:47-50`): 200 pages per document
     (X3); no limit on pages per call, since exports and prints go one page at
     a time (E4-28); at most 50 megapixels (50,000,000 pixels) per decoded
     image, refused with `render.resource` as the 25 are today
     (`docs/engine-api.md:158-160`); and 128 MiB per rendered page, as today
     (`crates/mb-studio-wasm/src/v6.rs:594-600`, `render.too_large`). Each is
     lowered if E4-45 finds the phone cannot hold it; the image limit goes
     back to 25 megapixels if E4-45's 50-megapixel run fails.
  7. The job limit is the one the editor counts: 1,000 labels including copies
     (`packages/studio-editor/src/output/print/quantities.ts:3`,
     `maxBatchLabels`), each page of a multi-page design counted (E3-37). The
     engine refuses a larger job with a typed error before it draws a page, a
     new code with the count and the limit in `details` (shared criterion 4);
     today it counts records only (`request.too_many_documents` over 1,000
     records).
  8. The decoded-image cache (E4-07's one decode per resource hash) is bounded
     in bytes, least recently used out first, at 256 MiB to start, which holds
     one 50-megapixel image as RGBA (200 MB); E4-45 checks it on the phone.
  9. mb-studio: an image over 50 megapixels is refused when it is placed, from
     the size in its header, with the message below, so the maker learns it at
     once and not at export.
  10. mb-studio: the `RgbaImage` comment "Black and white and opaque until
      E4 draws colour" goes; `docs/engine-api.md:71` and `:162-177` say what
      `renderPage` draws, and `:155-161` the limits.
  11. Text in the bitmap face through a profile without a dpi is laid out
      at decision 20's dpi, by the scene (E4-11). `RenderOptions.dpi` is
      the raster's resolution only and does not become the scene's dpi, as
      the projection's does today (`crates/mb-studio-wasm/src/v6.rs:660-668`),
      so a preview or thumbnail at any zoom breaks the lines its PDF
      breaks, and its codes are drawn as E4-08 draws them without a dpi.
- **Acceptance criteria:**
  - `renderPage` of the `atelier-products` golden in an sRGB profile
    returns colour pixels equal to E4-18's fixture.
  - `renderPage` of `label-thermal` through a `pdf` profile added to it, at
    96 and at 300 dpi, draws its title in the cells of its 203 dpi thermal
    scene: the same lines and the same lit dots, each at its size in
    pixels (decision 20).
  - The grey vector passes in both SDKs and in mb-studio's `greyOf`.
  - A modified profile passed as an object renders with its own colour
    space.
  - A 50-megapixel image renders and one pixel more is refused with
    `render.resource`; a job of 1,001 labels, copies and pages counted, is
    refused with the new code; placing a 51-megapixel PNG in the editor
    shows the message and adds nothing.
  - Decoding images totalling over 256 MiB keeps the cache within its
    bound (a counter test).
- **Test level:** unit, contract.
- **Size:** L (with decision 7's limits).
- **Depends on:** E4-18.
- **English copy:** placing an image over the limit: "This image is
  {megapixels} megapixels. Studio takes images up to 50 megapixels."

### E4-20 Dither in the printer module

As the Studio developer, I want mb-printer-core to prepare grey and colour
pages for a mono printer, with an image's own dithering kept to its area, so
that dithering happens in one place, as plan 3.2 says.

- **Repository:** mb-printer-sdk.
- **Serves:** labels unchanged, B.
- **Tasks:**
  1. mb-printer-core: `RgbaRaster`, a `PrinterPage` with `rgba`, `grey`
     and `mono` forms and its media, and `raster::prepare(pages,
     settings)`, which turns each page into a packed mono page. None of
     these exist today (`src/raster.rs` has `GrayRaster` `:5`,
     `MonoRaster` `:11` and `PackedMonoRaster` `:358`).
  2. A colour page is converted to grey with the shared conversion, v5's
     `rec709_luma` truncated, held by `fixtures/grey-vector.json` (E4-19).
  3. A page is dithered with its `raster` settings, and each region with
     its own `dither` and `threshold`, inside its rectangle only. A page
     with no regions dithers exactly as `GrayRaster::dither` does today
     (`raster.rs:94-168`).
  4. mb-printer-wasm exports `prepare(pages, raster)`, typed for
     TypeScript, with its row in `docs/printer-client-api.md`
     (`tests/engine_api.rs:2-10` needs it). `plan` still takes mono pages
     only (`wasm/bindings.rs:596-597`).
  5. `docs/printer-client-api.md`: `:51` describes the new export, "Open
     for E2 and E4" (`:274-281`) closes raster hints, and `:288`, which
     puts `executePlan` "near line 670", points at `bindings.rs:852`.
  6. Fixture cases in `page-plans.json` for a grey page, a colour page and
     a page with two regions.
- **Acceptance criteria:**
  - For every E2-02 record, `prepare` of the grey page that v5 dithers
    today gives the same packed bytes as the record.
  - The grey vector passes.
  - A region's dithering does not change any pixel outside it.
- **Test level:** unit, contract.
- **Size:** L.
- **Depends on:** none.
- **English copy:** none.

### E4-21 Prepare pages in the editor

As the Studio developer, I want `PrinterClient.prepare` and the engine
worker to compose the two modules, so that a thermal preview, print or mono
export renders grey in the Studio module and dithers in the printer module.

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:**
  1. The printer module's adapter implements `PrinterClient.prepare`
     (`engine.ts:739`; the comment at `:723-724` says it waits for E4).
  2. The engine worker composes, page by page: `renderGreyPage` (E4-19),
     then `prepare` with the profile's `raster` and the job's
     `JobOptions.raster` (ignored by `planPrint` today,
     `engine.ts:685-711`), then the plan, the RGBA proof or the mono PDF.
  3. `renderPage` with a mono profile returns the prepared dots as RGBA,
     so the proof equals the plan's packed page byte for byte (E7-18).
- **Acceptance criteria:**
  - `print.test.ts`, `print-through-pages.test.ts` and the print browser
    specs pass unchanged.
  - The proof of each golden equals its packed page.
- **Test level:** unit, browser.
- **Size:** M.
- **Depends on:** E4-19, E4-20; E3-21.
- **English copy:** none.

### E4-22 Print through the scene, and re-baseline once

As a maker, I want my labels printed by the engine that lays out the canvas,
so that the text I see is the text that prints.

- **Repository:** mb-studio-sdk, then mb-studio.
- **Serves:** labels unchanged, except the re-baselined records.
- **Tasks:**
  1. mb-studio-sdk: `planPrint`'s pages, `renderPage` with a thermal
     profile and `export` of a thermal or `image` profile's PNG and PDF
     draw through the scene, `backend::dots` and `prepare`. The engine no
     longer calls the projection's thermal form (`renderMonoPageV6` and
     `project_page` for print).
  2. The one re-baseline, in the scene records only: every compared record
     whose scene output differs from its reference (v5's record, or
     `engine-print.json` for the 76 since E3-52; outline-font text, the
     `text` golden's `runs` story among it, whose italic run in the
     document italic face `font-demo-italic` v5 slants by 213/1000 and the
     scene draws as the face is (E4-12 task 4); decision 3's causes:
     unfitted QR codes, 96 dpi drawings, `cover` images and crops, and decision
     17's: gradients and patterns laid out as the canvas lays them out) is
     listed in `fixtures/rebaseline-e4.json` with its causes (decisions 3, 17
     and 21) and dot count, and
     its scene output is kept in `fixtures/engine-scene.json`. Each gets a
     before and after PNG in the PR. The v5 records
     (`fixtures/thermal-plan/records.json`, the corpus's `.thermal.json`,
     `fixtures/v6/converted/`, `fixtures/wasm/render-goldens.json`) are not
     touched, since v5 does not change, and nor is `fixtures/engine-print.json`,
     E4-16's reference for the 76 since E3-52. Two layout changes of E4-10
     have no corpus record: a shrink-to-fit frame with runs bound by its height
     prints at the size the canvas shows, larger than v5's text with runs
     printed it (decision 16), and a text without runs in a frame that does not
     wrap prints one line per paragraph, as the canvas shows it, where v5 drew
     its paragraphs on one line. A record that shows either is listed under
     `outline-text`, and the release notes name both (E4-46). Decision 17's
     cause is `paint-layout`: it joins `CAUSES` in `tests/thermal_identity.rs`
     and the description of `rebaseline-e4.json`. It adds no record to the list:
     `shapes-drawn`, the one corpus page with a gradient or pattern (elements 0
     to 4), and its five records that print are listed for 96 dpi drawings
     already, and give both causes. A story that mixes the bitmap face with an
     outline face (the `text` golden's `runs` and `runs-shared-face`, the
     `resources` golden's `shared-face`; E4-51) is listed under `outline-text`:
     its bitmap characters keep v5's cells but move with the lines parley lays
     out (decision 19). No cause and no record are added for it. Decision 21's
     cause is `bitmap-line-feed`: a line feed in text in the bitmap face without
     runs starts a paragraph from E4-51, where v5 printed it as an empty cell
     or, in a frame that wraps, a space. It joins `CAUSES` in
     `tests/thermal_identity.rs` and the description of `rebaseline-e4.json`,
     and adds no record: no corpus document or record value has such a line
     feed. A record that shows it is listed under it, never under
     `outline-text`.
  3. The engine fixture that guards the engine path is re-recorded where
     the scene changes it: the `pages` of `fixtures/engine-v6.json`, with
     `engine_v6.rs` holding `renderPage` to `engine-scene.json` (table
     "Thermal records").
  4. mb-studio: pin; `npm run check:v6-corpus` (E3-21 task 6) reads
     `engine-scene.json` from the pinned commit for the rasters and plans
     it compares; `packages/studio-editor/tests/print-through-pages.test.ts:158` holds its plans
     to the same file; the visual baselines and print tests that hold
     outline text are updated. This lands in the same release as E4-37,
     and neither waits for E4-41 to E4-44 or E4-48 (decision 1).
  5. Print each golden into `mb-printer-emulator` and compare with its
     scene record.
  6. mb-printer-cli is not changed: it renders v5 documents with
     `mb_studio_render::v5` until C2 (`Cargo.toml:41`, `src/raster.rs`).
  7. Every QR code in a re-baselined record decodes to its data from its
     printed dots at the profile's dpi (decision 3), read by a QR decoder
     taken as a dev-dependency (for example `rqrr`, its licence recorded in
     the dependency inventory) from the dots E4-16 writes.
- **Acceptance criteria:**
  - E4-16's test passes with the list; every compared record outside it is
    byte-identical to its reference, the bitmap face and the shapes v5
    drew natively among them.
  - `git diff` of the PR shows no change to a v5 record or to
    `engine-print.json`.
  - The emulator prints every golden byte for byte as its scene record.
  - Every re-baselined QR code decodes to its data at its profile's dpi.
  - `shapes-drawn` and its five records that print list `paint-layout`
    beside `drawing-96dpi`; `thermal_identity.rs` refuses `paint-layout`
    on a page or record whose documents print no gradient or pattern.
  - The PR's before and after PNGs of `shapes-drawn` show elements 0 to 4
    laid out as the canvas lays them out (decision 17): the linear
    gradient black at the bottom-left corner, the radial one a circle to
    the farthest corner, the diagonal stripes from top left to bottom
    right.
  - The plan's handoff line gives the number of records re-baselined for
    each cause.
  - A one-line shrink-to-fit frame bound by its height, without runs and
    with `lineHeight` 1200, prints at the size v5 printed it, within one
    dot (decision 16).
  - A page or record whose documents print text only in the bitmap face is
    not listed under `outline-text`; `thermal_identity.rs` refuses it.
  - `thermal_identity.rs` refuses `bitmap-line-feed` on a page or record
    whose documents, with the record's values in place, have no story in
    the bitmap face without runs whose text holds a line feed (decision
    21).
- **Test level:** unit, contract, browser, emulator.
- **Size:** L.
- **Depends on:** E4-17, E4-21; E3-21, E3-23. It works on
  whichever corpus layout the SDK has (before or after E3-46).
- **English copy:** none.

### E4-23 Write PDF pages with krilla

As a maker, I want a PDF of my card or leaflet drawn as vectors at its exact
size, with its bleed and trim, so that a print shop or my office printer
prints it sharp.

- **Repository:** mb-studio-sdk.
- **Serves:** A, B.
- **Tasks:**
  1. `backend::pdf`, behind the `pdf` feature: one PDF page per scene page
     at its physical size, with the trim box at the trim and the media and
     bleed boxes at the bleed.
  2. Shapes as paths, fills and strokes with alpha, linear and radial
     gradients as shadings, patterns as tiling patterns, dashes, clips,
     placed SVGs as their vector items and bitmap cells as rectangles.
     Each element's group is composited once at the element's alpha (E4-04,
     decision 9), never per v6 group or across elements: every backend, the
     dots one included, combines opacity the same way, and isolated v6
     groups would come only as one change to all of them and the canvas
     (decision 9's follow-up). A placed SVG's own group opacity
     (`Group::opacity`, E4-07) is a transparency group at that opacity, as
     SVG composites it. Colours between a gradient's stops mix with
     straight alpha, as the scene and every backend mix them (decision 17).
     The PDF draws bitmap text as its
     dots' outline 1/128 of a dot inside, on the exact grid of the layout
     dpi, so that a renderer that fills every touched pixel (poppler without
     anti-aliasing) lights exactly the cells of the thermal print.
  3. Images embedded once per resource hash in the document: a JPEG passed
     through without decoding where krilla allows, others compressed
     without loss, the crop as a clip.
  4. `/ViewerPreferences << /PrintScaling /None >>` is written if E6a-01
     decides so; if krilla cannot write it, the fork carries a small patch
     (E4-02). Not written: E6a-01 has not decided. If it decides yes, krilla
     needs a fork patch.
  5. The output is deterministic: no creation time unless the request
     gives one, and the document id from a hash of the content.
  6. E4-02's separations test moves onto `backend::pdf` once spot colours
     have their own plates and overprint (E4-26). Until then
     `tests/separations.rs` keeps E4-02's writer.
- **Acceptance criteria:**
  - Each corpus page's PDF passes `qpdf --check`, has the boxes above in
    `pdfinfo -box`, and its poppler render at 4 px per mm is within a
    tolerance of E4-18's render. Until E4-18 lands, the renders are
    compared with a test-only reference, the scene written as SVG and drawn
    by resvg (`tests/pdf_pages/reference.rs`), within the tolerance in
    `tests/pdf_pages.rs`. E4-18 replaces the reference with its render.
  - A placed SVG adds no image but those it embeds (`pdfimages -list`), and an
    image used on ten pages is embedded once.
  - The `groups` golden's poppler render matches E4-18's render where its
    translucent children overlap.
  - The PDF checks run in the CI job E4-47 equips.
  - A label in the bitmap face, exported through a `pdf` profile without a
    dpi added beside its thermal profile, shows the cells of its thermal
    print: poppler's render of the PDF at the thermal profile's dpi,
    without anti-aliasing, gives the dots v5 prints for its frames in the
    face, its other elements hidden as in E4-11's test (`label-thermal`
    and E4-11's sampler; decision 20; moved from E4-11).
- **Test level:** unit, contract.
- **Size:** L.
- **Depends on:** E4-02, E4-05, E4-06, E4-07, E4-47.
- **English copy:** none.

### E4-24 Embed fonts in the PDF, or draw them as outlines

As a maker, I want the text in my PDF to be real text I can select and
search, except in a font whose licence forbids embedding, which the export
draws as shapes and tells me about.

- **Repository:** mb-studio-sdk, then mb-studio for the notice.
- **Serves:** A, B.
- **Tasks:**
  1. Glyph runs become text in subset fonts with ToUnicode from the
     clusters (E4-12), each font embedded once per document; colour,
     underline, synthetic italic (a skewed text matrix) and text on a
     path as positioned glyphs. Text in the bitmap face stays rectangles
     of dots; E4-52 lays invisible text over them (decision 24).
  2. X5: read the font's OS/2 `fsType`. A font whose usage bits
     (`fsType & 0x000E`; bit 0 is reserved) are 2, a restricted licence,
     or that sets bit 8
     (`0x0100`, no subsetting) or bit 9 (`0x0200`, bitmap embedding only)
     is drawn as outlines (S4's rule); preview and print (4) and editable
     (8) fonts are embedded in a PDF. No code reads `fsType` today (`grep`
     over the SDKs and mb-studio finds none).
  3. The export reports each outlined font as the notice
     `export.font_outlined` with the family in `details.font`. `Engine.export`
     returns `{ bytes, notices }` instead of bytes alone (`engine.ts:584`),
     and E5's adapters copy the notices into `ExportResult.notices`
     (`formats/format-adapter.ts:225-233`). `Engine.export` returns
     `{ bytes, notices }` from E4-24. The notice is returned by the PDF
     backend (`PdfFile.notices`); the export's own notices stay empty
     until E4-28 writes its PDFs with `backend::pdf` (until then it writes
     v5's raster pages, which embed no font), and E4-28 holds the notice
     at the wasm level. The notice codes are listed apart from the error
     codes, under `noticeCodes` in `fixtures/engine-errors.json`, and in
     mb-studio's `STUDIO_NOTICE_CODES`. A font whose licence allows
     embedding but which the PDF cannot embed, as krilla cannot read or
     subset it, is drawn as outlines too, with its own notice,
     `export.font_unembeddable`, "Text in {font} was turned into shapes,
     because the font could not be embedded."
  4. mb-studio shows the notice after the export.
- **Acceptance criteria:**
  - `pdftotext` of each corpus PDF gives the text of its stories in outline
    faces, in order, and `pdffonts` lists every font as embedded and subset.
    Text in the built-in bitmap face, a barcode's human-readable line
    included, is drawn as rectangles of dots (E4-11, E4-23) and gives no
    text until E4-52 (decision 24).
  - Test fonts with `fsType` 2, `0x0102` and `0x0200` are drawn as
    outlines (`pdffonts` lists no font for them) and the export returns the
    notice; fonts with 0, 4 and 8 are embedded.
- **Test level:** unit, contract, browser.
- **Size:** M.
- **Depends on:** E4-23, E4-12.
- **English copy:** the notice: "Text in {font} was turned into shapes,
  because the font does not allow embedding." (`export.font_outlined`)
  and "Text in {font} was turned into shapes, because the font could not
  be embedded." (`export.font_unembeddable`).

### E4-25 Write PDFs in sRGB, grey and mono

As a maker, I want a PDF in the colour space my output asks for, and a thermal
label's PDF to show the dots it prints, so that the PDF is what I get.

- **Repository:** mb-studio-sdk, then mb-studio.
- **Serves:** A, B, labels unchanged.
- **Tasks:**
  1. An `srgb` profile writes colours in sRGB; a `grey` profile converts
     them with the shared grey conversion (E4-19), so the PDF's grey
     equals the preview's.
  2. A `mono` profile (every thermal profile) writes each page as its
     prepared dots, one 1-bit image at the profile's dpi, as today's
     raster PDF does (`v5/export.rs:171-222`). mb-studio-sdk: a new Studio
     export, `writeMonoPdf(pages, options)` (Rust
     `backend::pdf::mono_pages`), writes packed pages at their physical
     size, with its row in `docs/engine-api.md`. E6a-04b calls the same
     export for mono sheets (E6a Appendix C). If its writer is krilla
     rather than today's, `fixtures/engine-outputs.json` is re-recorded
     for it.
  3. A `cmyk` profile is refused with a typed error until E9, a new code
     if none fits (shared criterion 4).
  4. mb-studio: the engine worker composes a mono export (E4-21): grey
     page, `prepare`, then `writeMonoPdf`.
- **Acceptance criteria:**
  - `writeMonoPdf` of a thermal golden's packed pages (E4-16's
    `thermal_page`) holds images equal to its records.
  - A grey PDF's poppler render equals E4-18's grey render within a
    tolerance of 1 in 255.
  - In mb-studio, each golden's mono export through the worker holds the
    same images.
- **Test level:** unit, contract.
- **Size:** M.
- **Depends on:** the SDK half (tasks 1 to 3) on E4-23 and on E4-19 for
  the grey conversion; `writeMonoPdf` itself needs only E4-23. The
  mb-studio half (task 4) on E4-21, and through it on E3-21. E4-28 needs
  only the SDK half.
- **English copy:** none.

### E4-26 Keep spot channels on their own plates

As a maker sending a design with a white ink, foil or a cut line to a print
shop, I want each spot channel kept as a named separation, so that the shop
gets it on its own plate.

- **Repository:** mb-studio-sdk.
- **Serves:** A.
- **Tasks:**
  1. With `colour.spots: separate`, a spot swatch becomes a Separation
     colour space with the swatch's `spot.name` and its `color` as the
     alternate, and a tint of 8 bits (S4).
  2. Spots of the special roles (cut, white, varnish, foil, score,
     perforation, engrave) overprint, with the krilla patch's
     `push_overprint` (E4-02); ink spots knock out.
  3. `process` and `omit` follow the schema (`studio-v6.schema.json:800`).
  4. If the patched krilla cannot be used, S4's 1.0 rule applies: special
     channels are left out of `separate` and the export warns.
  5. E4-02's separations test, `tests/separations.rs`, which keeps E4-02's
     writer until now, moves onto `backend::pdf` (E4-23's task 6, moved
     here).
- **Acceptance criteria:**
  - Ghostscript's `tiffsep` shows each spot on its plate, the process
    plates keep the ink under an overprinting special spot, and they lose
    it under an ink spot.
  - `process` leaves the special roles out and `omit` every spot.
- **Test level:** unit, contract.
- **Size:** M.
- **Depends on:** E4-23, E4-02, E4-47.
- **English copy:** none.

### E4-27 Attach the Studio package to the PDF

As a maker, I want a PDF I export with the design included to open again in
Studio with everything editable, so that the PDF is the only file I need to
keep.

- **Repository:** mb-studio-sdk, then mb-studio.
- **Serves:** A, B.
- **Tasks:**
  1. `ExportRequest` gains an attachment (the `.mbs` bytes and its name),
     which mb-studio's package writer gives (E3-18). The engine writes it
     as an embedded file in the EmbeddedFiles name tree, with `/Subtype`
     `application/vnd.makersbrain.studio+zip` and a name ending `.mbs`,
     which is all E5-22 reads; E5-22 does not need `/AFRelationship
     /Source`.
  2. The PDF claims PDF/A-3b when krilla's validation passes, which X5's
     outlines make possible for every font; otherwise it is written without
     the claim. krilla writes `/AF` and the relationship only for PDF 2.0 or
     PDF/A-3, so only a PDF that claims PDF/A-3b has them. The story confirms
     that krilla writes the sRGB output intent PDF/A needs (`/OutputIntents`
     with `/S /GTS_PDFA1` and an sRGB ICC profile), which is not E9's PDF/X
     intent; if it does not, the PDF goes without the claim and the PR says
     so.
  3. Which exports attach it (decision 5): "Include the Studio design" is an
     option on Export PDF and on exports through a `pdf` output, off by
     default. It is an export option, not a profile field, so the schema does
     not change. PDFs of `page-print` (system print), `label-sheet` and
     `thermal` profiles never carry it, and the engine refuses an attachment
     with them (a typed error, shared criterion 4). Reason: the package
     carries full font files and every data record.
  4. Fonts: the option is disabled, with its reason, when the design uses a
     font whose usage bits (`fsType & 0x000E`; bit 0 is reserved) are not 0
     or 8, or that sets bit 9 (`0x0200`, bitmap embedding only), read as
     E4-24 reads them. A new
     engine call, `fontEmbedding(document)`, returns each font resource's
     family and `fsType` for the dialog, and the engine refuses an attachment
     for such a design (the same typed error, with `details.font`).
  5. When the option is ticked and the design has data records, the dialog
     says that the PDF includes the design, its data and its fonts (E5-20
     carries the option, E7-13a draws it).
- **Acceptance criteria:**
  - `qpdf --show-attachment` extracts bytes equal to the package; an export
    without the option has no EmbeddedFiles tree.
  - A PDF of each corpus design that claims PDF/A-3b passes krilla's validator
    and has the sRGB output intent; a manual veraPDF run is recorded once in
    the PR.
  - For a design with a font of `fsType` 4 or `0x0200`, `fontEmbedding`
    reports it and an export request with an attachment is refused; with
    `fsType` 0, 8 or `0x0100` it is accepted.
  - A `page-print`, `label-sheet` or `thermal` PDF never carries the package.
- **Test level:** unit, contract, manual.
- **Size:** M.
- **Depends on:** E4-24. Its mb-studio half passes E3-18's
  package writer's bytes (`writePackage`, merged:
  `packages/studio-editor/src/engine/package/writer.ts`).
- **English copy:** shown by E5-20's option and E7-13a's dialog: the option
  "Include the Studio design"; its description "The PDF reopens in Studio with
  everything editable. Fonts are included."; when disabled, "A font in this
  design does not allow it."; when ticked for a design with data records,
  "This PDF includes the design, its data and its fonts."

### E4-28 Export a PDF of any length

As a maker, I want to export a 100-page PDF, or every record of my data, in
one go with a progress bar I can cancel, so that I do not have to split it.

- **Repository:** mb-studio-sdk, then mb-studio.
- **Serves:** A, B.
- **Blocker (from E4-24):** Some fonts with malformed CFF or CFF2 tables
  still panic krilla's subsetter (subsetter 0.2.6, which writes CFF2
  outlines with write-fonts 0.48) as krilla writes the document, which
  E4-24's gates do not catch. E4-24 draws a face with malformed colour
  bitmap strike sizes as outlines before krilla draws it (mb-studio-sdk
  #56), but colour bitmap tables malformed otherwise may still panic krilla
  as it draws a bitmap glyph. A panic in the engine traps the module.
  Before the PDF export goes through `backend::pdf`, E4-28 pins
  MakersBrain forks of subsetter, write-fonts and krilla that return an
  error where they panic on such tables, so that krilla refuses the face
  and `write_pdf` draws it as outlines with `export.font_unembeddable`;
  and the host recovers when the engine traps during an export: the
  export fails with an engine error and the trapped module is not used
  again (`docs/engine-api.md`), as the PDF module already recovers with
  its guarded panic hook and a fresh instance for each call (E3-51).
  E4-28 commits a release-build fuzz test of the export over changed CFF,
  CFF2 and colour bitmap faces, made from openly licensed faces with a
  fixed seed and run in a manual or scheduled job, at least as large as
  E4-24's review pass (about seven million faces); it finds no panic.
- **Tasks:**
  1. `Engine.export` with `pdf` through a `pdf`, `page-print`, `thermal`
     or `image` profile writes pages one at a time: materialize, scene,
     PDF page, then drop the page, with images and fonts written once per
     document. A `label-sheet` profile keeps E3's sheet path until
     E6a-04b replaces it. It returns the PDF backend's notices
     (`PdfFile.notices`, mapped by `Notice::from_pdf`) as the export's
     `notices`, with a test that a font whose `fsType` forbids embedding
     gives `export.font_outlined` from `exportDocument`. It writes with
     `write_pdf`, which writes the document again with a face krilla
     refuses as outlines, or does the same around its own `PdfWriter`.
  2. v5's 100 pages per call (`v5/limits.rs:50`, `export.rs:362-372`) no
     longer applies; the job limit of 1,000 labels, copies and pages
     counted, and E4-19's limits do (decision 7).
  3. Progress in pages through `EngineCall`, and cancellation within one
     page.
  4. The Studio module carries krilla and is precached with the app, so
     the export works offline (S3; E6a-09 asks for it).
  5. mb-studio-sdk's `docs/engine-api.md` (`:72`, `:319-399`) and
     mb-studio's `ExportRequest` comment in `engine.ts` say what `export`
     writes.
  6. This story owns X2's PDF measurement (E4-45 records it). CDP's CPU
     throttling slows only the page's main thread, not a worker (S3), so
     the 30 s budget at 4x is measured with the export run on the page's
     own module instance, and the worker gets a budget of its own,
     unthrottled on the desktop reference machine: 7.5 s, a quarter of
     30 s. The owner's phone run (E4-45) times the worker on the phone.
- **Acceptance criteria:**
  - X2: a 100-page vector PDF of the leaflet corpus with images and text
    exports in under 30 s at 4x on the page, and in under 7.5 s
    unthrottled in the worker, with rising progress.
  - Cancelling at page 50 stops within one page and frees the memory.
  - Peak memory of the 100-page export stays under 2 times that of a
    10-page export.
- **Test level:** unit, contract, browser, perf.
- **Size:** L.
- **Depends on:** E4-24, E4-25's SDK half, E4-26, E4-27.
- **English copy:** none.

### E4-29 Write SVG pages

As a maker, I want an SVG of a page that design tools open as editable
vectors, with my codes still recognisable, so that I can finish a design
elsewhere and bring it back.

- **Repository:** mb-studio-sdk.
- **Serves:** A.
- **Tasks:**
  1. `backend::svg`: one SVG per page (the prototype's SVG format,
     "Editable vector files, one per page.", `single-inspector.html`),
     sized in millimetres.
  2. Shapes as SVG elements with fills, strokes and dashes; gradients and
     patterns in `<defs>`; clips. Each top-level element group is the
     compositing unit (decision 9 after E4-04's review): its `<g>` carries
     the element's alpha as `opacity`; a colour's alpha is its
     `fill-opacity`, `stroke-opacity` or `stop-opacity`; a placed SVG's own
     group opacity is a `<g opacity>` inside its element's. Colours between
     a gradient's stops mix with straight alpha, as the scene and every
     backend mix them (decision 17).
  3. Images as `<image>` with a data URL of their bytes, the crop as a
     nested viewport; a placed SVG as an `<image>` data URL or a
     re-serialised usvg tree, never its markup inline (E5-15).
  4. `data-mb` markers on QR and barcode groups with the attributes
     today's export writes (`formats/svg-export.ts:168-203`: the kind, the
     data, its template expression where it has one, the error
     correction, quiet zone and fit, or the symbology and human-readable
     line), so today's import reads them back
     (`formats/imports.ts:274-320`).
  5. `export` with `svg` is no longer refused
     (`crates/mb-studio-wasm/src/outputs.rs:268-273`).
- **Acceptance criteria:**
  - Each corpus page's SVG, and the shape sampler's `paints` page, rendered
    by resvg is within E4-23's tolerance of poppler's render of the PDF
    backend's page of the same scene, until E4-18's raster backend exists,
    after which E4-18's render is the reference; every gradient is written
    in `userSpaceOnUse` units from the scene's page-space end points,
    whatever the element type (decision 18).
  - The SVG of a page with a QR code and a barcode gives back both with
    their data when today's reader's rules (`formats/imports.ts`, one code
    per graphic) read each code's group; a page of one code is read whole.
  - No exported SVG contains `<script>`, an external reference or the
    markup of a placed SVG.
- **Test level:** unit, contract.
- **Size:** M.
- **Depends on:** E4-05, E4-06, E4-07, E4-08.
- **English copy:** none.

### E4-30 Keep text in SVG, or convert it to outlines

As a maker, I want to choose whether an SVG keeps my text as text or turns it
into shapes, so that I can edit it elsewhere or be sure it looks the same.

- **Repository:** mb-studio-sdk, then mb-studio (the request type).
- **Serves:** A.
- **Tasks:**
  1. `ExportRequest.svgText`: `keep` or `outlines` (the prototype's SVG
     option "Text", "Keep as text" or "Convert to outlines"); the default is
     `outlines` (decision 6: cutting and engraving software asks for
     outlines).
  2. `keep`: piece mode, one `<text>` per line piece at the engine's x and
     baseline, with `word-spacing` on justified lines (S2), the family
     names kept, and each font embedded as an `@font-face` subset only
     when its usage bits are installable (0) or editable (8) and it sets
     neither bit 8 (`0x0100`, no subsetting) nor bit 9 (`0x0200`, bitmap
     embedding only), since an SVG is an editable file and the face is a
     subset. Any other font is drawn as outlines, with E4-24's notice
     (decision 6).
  3. `outlines`: every glyph as a path, the same curves as the PDF.
- **Acceptance criteria:**
  - In Chromium, an SVG with kept text lands within 1 px of its outlined
    twin at 100 % (S2 measured 0.88 px for piece mode).
  - An outlined SVG has no `<text>` element, and an export that does not
    set `svgText` is outlined.
  - With `keep`, fonts of `fsType` 0 and 8 are embedded, and fonts of 4,
    `0x0100` and `0x0200` are drawn as outlines with the notice.
- **Test level:** unit, contract, browser.
- **Size:** M.
- **Depends on:** E4-29, E4-12, E4-24.
- **English copy:** "Convert to outlines" (the default) and "Keep as text"
  (the prototype's, shown by E7's export dialog).

### E4-31 Export SVG, print images and the mapping preview through the engine

As a maker, I want the SVG and the print shop PNG I export, and the preview of
a data mapping, drawn by the engine, so that they show my text wrapped and
fitted as the print does.

- **Repository:** mb-studio.
- **Serves:** A, B.
- **Tasks:**
  1. **Export SVG** (`apps/pwa/src/App.svelte:406-415`) calls
     `Engine.export` with `svg` and the profile's page. Export SVG no
     longer clips a round page to its trim; the bleed shows, as in the PDF.
  2. **Export print PNG** (`App.svelte:417-427`) calls `Engine.export`
     with `png` through the current output at 300 DPI in colour, bleed
     included, as `exportPrintPng` does today (`ui/canvas/print-image.ts:20`,
     `:38-44`); the PNG's resolution chunk comes from the engine.
  3. The data mapping preview (`ui/data/DataMapping.svelte:89`) draws the
     mapped record with `renderPage`.
  4. Delete `formats/svg-export.ts` (345 lines; it wraps no text, ignores
     crops and draws gradient strokes solid, `:138-161`, `:275-285`) and
     `ui/canvas/print-image.ts` (159 lines; text through a
     `foreignObject`), their exports (`src/index.ts:34-35` for
     `exportPrintPng` and `PrintImage`, `src/index.ts:40` and
     `formats/index.ts:17` for `exportSvg`), their entries in
     `packages/studio-editor/tests/fixtures/root-exports.json:149-150`, and
     their tests; `tests/browser/print-shop.spec.ts:103` tests the
     engine's PNG. The removal is recorded as a breaking change in the
     package's changelog.
- **Acceptance criteria:**
  - The three paths give the engine's output in browser tests, and no
    import of `svg-export` or `print-image` is left.
  - The print shop PNG of a leaflet page has the page size plus bleed at
    300 DPI and its text wrapped as the canvas shows it.
  - Export SVG and the print shop PNG of the shape sampler's `paints` page,
    now from the engine, meet E4-50's comparison with the scene's paints.
- **Test level:** unit, browser.
- **Size:** M.
- **Depends on:** E4-19, E4-29, E4-30, E4-33 (which moves the last user of
  `svg-export.ts` off it); E3-21, E3-23. E4-31 depends on E5-15's reader
  change (each `data-mb` group, a barcode's drawn line, a fitted QR code's
  white square), or carries it.
- **English copy:** the status lines stay as today ("Exported SVG.",
  "Exported print PNG: {width} × {height} pixels at {dpi} DPI.").

### E4-32 Export a data batch as one PDF

As a maker exporting labels for 1,000 records, I want one PDF from one
export, so that it does not take seconds of merging in the browser.

- **Repository:** mb-studio.
- **Serves:** B, labels unchanged (data batches).
- **Tasks:**
  1. The batch panel (`ui/components/BatchPanel.svelte:227`) and the
     Google Sheets review (`apps/pwa/src/integrations/google-sheets/Review.svelte:233`)
     export one PDF with one `Engine.export` call for every record and its
     copies (E4-28), with progress and cancel.
  2. Delete `output/print/batch-pdf.ts`, which merges chunks of 100 pages
     or 4 MiB with pdf-lib, its exports (`src/index.ts:100`,
     `output/index.ts:32`), `exportBatchPdf` in
     `packages/studio-editor/tests/fixtures/root-exports.json:147`, and
     `packages/studio-editor/tests/batch-pdf.test.ts`.
  3. pdf-lib leaves production code: nothing outside tests imports it once
     `batch-pdf.ts` is gone. Tests still read PDFs with it
     (`packages/studio-editor/tests/quantities.test.ts` and
     `resource-store.test.ts`, and the browser specs `tests/browser/data-view`,
     `stored-documents`, `google-sheets` and `editor`), so it moves from `dependencies` to `devDependencies` of
     `packages/studio-editor/package.json` (`:150`), and its notices leave
     `packages/studio-editor/THIRD_PARTY_NOTICES.md:24-26` and the root
     `THIRD_PARTY_NOTICES.md`: `pdf-lib` and its two packages (`:25-27`),
     and `pako` (`:28`) with its zlib sentence (`:57`), since only pdf-lib
     pulls `pako` in (`package-lock.json`).
  4. The asset-catalog prototype also imports pdf-lib
     (`integrations/asset-catalog/inspector-output.mjs:2`,
     `test-inspector.mjs:9`). It is not deployed and keeps working with
     pdf-lib as a dev dependency, so it is left as it is; the PR names
     it.
- **Acceptance criteria:**
  - A 1,000-record batch exports as one PDF with rising progress.
  - `npm ls pdf-lib --omit=dev` finds nothing, and the production build
    holds no pdf-lib code.
  - The Sheets review's export gives the same pages as before, one PDF.
  - The PR reports the 1,000-record export's time for a design whose
    frames shrink to fit, and for the same design with those frames set to
    `no-wrap`; if the first is slower by a tenth or more, a closed-form
    first probe for E4-10's search becomes a story (decision 15).
- **Test level:** unit, browser.
- **Size:** M.
- **Depends on:** E4-28; E3-21.
- **English copy:** none new.

### E4-33 Draw page thumbnails with the engine

As a maker, I want the Pages panel and the file's thumbnail drawn by the
engine, so that they show the page as it prints.

- **Repository:** mb-studio.
- **Serves:** A, B.
- **Tasks:**
  1. E3-29's save thumbnail (at most 1,024 px on its longest side and
     512 KiB, P18) and E3-35's Pages panel thumbnails, both drawn with
     `svg-export.ts` until E4, call `renderPage` at the size each needs,
     with the page's paper colour under the pixels.
  2. The panel redraws a thumbnail at most once a second, as E3-35 does,
     from the worker.
- **Acceptance criteria:**
  - A save writes a `thumbnail.png` that passes P18, and the panel shows
    each page's thumbnail from `renderPage`.
- **Test level:** unit, browser.
- **Size:** S.
- **Depends on:** E4-19; E3-29, E3-35.
- **English copy:** none.

### E4-34 Retire what the scene replaced

As the Studio developer, I want the code and the notes that waited for E4
removed, so that no one keeps a path the engine no longer takes.

- **Repository:** mb-studio-sdk, then mb-studio.
- **Serves:** labels unchanged.
- **Tasks:**
  1. The engine's calls into the projection's thermal form go
     (`renderMonoPageV6` and the print use of `project_page`); its form
     for the agent and the cloud stays until C2 (E3-06,
     `docs/engine-api.md:252`, "The print form until C2"). With
     `renderMonoPageV6`, `crates/mb-studio-wasm/tests/engine_print.rs` and
     the equivalence run's check of `fixtures/engine-print.json` go; the
     file stays as E4-16's reference for its 18 records.
  2. E3-21 task 7's code, for a design that is valid but cannot be
     previewed until E4 draws it, is no longer returned: it leaves
     `fixtures/engine-errors.json` and `STUDIO_ERROR_CODES`, and the
     preview's message goes.
  3. Every comment and document line that says "until E4" or "E4 adds"
     is updated (`grep -rn "E4"` in both repositories, each hit read).
- **Acceptance criteria:**
  - No v6 document is refused for drawing; the corpus previews and
    prints without that code.
  - The grep finds no stale "until E4".
- **Test level:** unit, contract.
- **Size:** S.
- **Depends on:** E4-22, E4-31.
- **English copy:** none.

### E4-35 Print the engine's lines through the agent and the cloud

As a maker printing through the local agent or the cloud, I want my text
printed with the same lines as through Bluetooth, so that the route does not
change the label.

- **Repository:** mb-studio-sdk, then mb-studio.
- **Serves:** labels unchanged (outline text, gradients and patterns, every
  route).
- **Tasks:**
  1. Agent route (v5, the projection's print form for the agent, E3-06): each
     line piece of an outline text frame, from E4-14's pieces, becomes its own
     native v5 text element (decision 2). It holds the piece's text, with the
     line's hyphen character at a soft-hyphen break; its box starts at the
     engine's x and is placed so that v5's first baseline
     (`v5/render.rs:1408-1418`) falls on the engine's baseline; its overflow
     is `no-wrap` (`v5/document.rs:323`); and its run's sizes are multiplied
     by the frame's shrink scale (`TextMetrics.scale`). A justified line may
     be split at its spaces, one element per word, to keep the engine's word
     spacing. v5 splits paragraphs at line feeds (`render.rs:1489`) and a
     piece holds none, so each element is one line. Bitmap text stays as
     today, except a frame in the bitmap face whose story has no runs and
     holds a line feed (decision 21): each of its lines, from E4-14's
     pieces, becomes its own native v5 text element in the face,
     `no-wrap`, its box on the line's dots and its size its piece's scale
     times 8 dots, so that v5, which prints such a line feed on one line,
     prints the engine's lines. The cloud's v4 downgrade takes the same
     elements.
  2. Not an SVG on the agent route: v5 pastes an SVG resource as an opaque
     white rectangle, since `decode_svg` fills its pixmap white
     (`v5/resources.rs:131`) and `paste_scaled` sets every pixel of the box
     (`v5/render.rs:1210-1225`). It would erase what lies under the frame and
     lose white text.
  3. Cloud route (v4): the projection's print form also returns, for each
     outline frame, an SVG drawing of the engine's glyph paths (E4-12) at the
     printer's dots, one SVG unit to one dot as fitted QR codes are
     (`project/qr.rs:450-491`), black as the v4 downgrade prints text today.
     mb-studio's v4 downgrade places it, and `engine/text-runs-svg.ts`
     (`runsDrawing`, which E3-06 moves to `output/print/v4-downgrade.ts`) is
     deleted, with `opentype.js` once E4-39 has removed its other user.
  4. The emulator check: on `mb-printer-emulator`, each golden with outline
     text printed through the agent route and through Web Bluetooth gives the
     same number of lines, the same text on each line, and each baseline
     within one dot. Differences in glyph dots (v5 draws the glyphs with its
     own shaping and rasteriser) are recorded with their cause, not failed.
  5. The agent's and the cloud's forms lay out gradients and patterns as
     the scene does (decision 17), so that the route does not turn a
     gradient. The projection's drawings (`project/drawing.rs:443-485`)
     take their end points, radii and tiles from `scene::paint`. Every
     kind but a path uses `userSpaceOnUse` units of the drawing's
     millimetres; a path's `objectBoundingBox` gradient already matches,
     and its pattern takes the scene's tile in the box its geometry spans.
     A gradient or pattern outline, which the projection refuses today
     (`drawing.rs:332-334`, `project.rs:1080-1082`), is drawn as a drawing
     with the fill's layout, as the scene draws it. The projection's tests
     that hold its drawings to v5's records
     (`tools/convert-v5/tests/projection.rs`, `tests/project.rs`) expect
     `shapes-drawn`'s new drawings of elements 0 to 4, with cause
     `paint-layout`, and nothing else changes.
- **Acceptance criteria:**
  - The emulator check passes for every golden with outline text.
  - A white text frame over a filled shape prints white through the agent
    route, with no white rectangle around it.
  - A justified paragraph and a shrunk frame keep the engine's lines and scale
    on the agent route.
  - No import of `text-runs-svg` is left.
  - The projection's drawings of the shape sampler's gradient and pattern
    cases, rendered by resvg, match E4-18's render of the scene within
    E4-50's tolerance (4/255 per channel, away from edges).
  - A frame in the bitmap face without runs whose text holds a line feed
    prints through the agent route with the lines and text it has through
    Web Bluetooth, each line's cells within one dot (decision 21).
- **Test level:** unit, contract, emulator.
- **Size:** M.
- **Depends on:** E4-22, E4-14; E3-06's mb-studio half.
- **English copy:** none.

### E4-36 Run the S2 harness on a mid-range phone (owner)

As the product owner, I want the text budgets measured on a mid-range Android
phone before E4 builds the engine-driven editor, as decided on 2026-12-28.

- **Repository:** none changed; the record goes to
  `docs/spikes/s2-text-layout.md` in mb-studio.
- **Serves:** A, B.
- **Tasks:**
  1. Owner step: run the S2 harness (`spikes/s2/web/phone-run.sh` and
     `run-phone.mjs` on mb-printer-sdk's `spike/s2-text-layout`,
     `3398782`) on a mid-range Android phone over adb, at 1x, on the
     phone's own screen size, which the flagship run did not use.
  2. The developer records the three budgets (keystroke 16 ms, frames in
     view 100 ms, 200 frames 1 s, as p95), the device model and the
     Chrome version, and adds a dated handoff line.
- **Acceptance criteria:**
  - The record states whether each budget passes. If the keystroke misses
    after the fixes S2 lists (`opt-level = 3`, one paragraph per
    keystroke, coalesced keystrokes), and again with E4-40's input proxy on
    the same phone, the whole engine-driven editor moves to 1.1 (decision
    1); E4-22 and E4-37 ship either way.
- **Test level:** manual.
- **Size:** S.
- **Depends on:** a phone (owner).
- **English copy:** none.

### E4-37 Draw text frames from the engine's lines

As a maker, I want the canvas to show my text with the lines, hyphens and
spacing the print has, so that nothing reflows when I print.

- **Repository:** mb-studio.
- **Serves:** A, B, labels unchanged.
- **Tasks:**
  1. A text frame not being edited is drawn as one SVG `<text>` per piece
     at the engine's x and baseline, with `word-spacing` on justified
     lines and the line's hyphen character from the piece (U+2010, U+002D
     or none; S2 says the canvas must not always draw U+2010), instead of
     the DOM spans of `ui/canvas/ElementLayer.svelte:227-241`.
     Each frame is clipped at its box, its inset included, where the
     engine's layout says (`clipped`: every overflow but `auto-height`;
     decision 22), one-line shrink-to-fit frames included,
     which `text-fit.ts`'s `clipsText` leaves unclipped today; so a
     descender the print clips is clipped on the canvas too (decision 16).
  2. Fonts are registered as `FontFace` from the same bytes the engine lays
     out with (`ui/canvas/text-fit.ts:134-155` does it today). A character the
     frame's fonts lack shows as the engine draws it (decision 10): a
     `.notdef` box from Adobe NotDef (SIL Open Font License 1.1), last in each
     frame's `font-family`, so the browser never substitutes a system font;
     E4-14 gives such characters a `missing` piece of their own. The face and
     its licence file sit beside DejaVu's
     (`packages/studio-editor/assets/fonts/`), and the third-party notices
     name it.
  3. On opening a page or switching a record, the frames in view are laid
     out and drawn first and the rest in idle time (S2).
  4. A keystroke re-measures only the edited frame; the engine relays out
     only the edited paragraph (E4-09).
  5. While a frame is being edited, the DOM editor
     (`ui/canvas/overlays/TextEditOverlay.svelte`) stays until E4-42 switches
     that browser, so lines can jump when editing starts and ends (S2: 8 of
     120 wrapping frames). It stays in 1.0 for text on a path and on any
     browser that decision 1's gates keep on it.
  6. The text inspector shows the notice below while the selected frame has a
     `missing` piece (decision 10).
  7. A browser test compares, for each corpus page and the shape sampler's
     two pages, the canvas with `renderPage` at 200 %: text, and the shapes
     and text on a path of E4-05, E4-06 and E4-13. Group opacity is
     E4-49's, and gradients and patterns are E4-50's: CSS's reading of the
     box for every kind but a path, SVG's `objectBoundingBox` reading of the
     box a path's geometry spans (decision 18); E4-37 changes neither. A
     case the canvas is known to draw otherwise is listed in the test with
     its reason and the story that removes it, and a listed case that
     matches fails until its entry goes, so the list only shrinks. Until
     E4-50 lands, the list holds the cases of E4-06's review (mb-studio-sdk
     #41, "For E4-37 and E4-18"):
     - a gradient or pattern triangle, polygon or star in one colour;
     - a path's radial gradient drawn linear;
     - a path's pattern drawn solid;
     - gradient and pattern outlines in one colour;
     - premultiplied mixing (`shapes-drawn`'s element 0);
     - a translucent pattern's crossings.

     After E4-50 it holds a line's outline paint (the canvas draws a line
     as a span, E4-05's item 5), and E4-05's own list as its review left
     it.
  8. Text in the bitmap face, a frame of its own or runs beside an outline
     face (E4-11, E4-51), is drawn as its cells, not as `<text>`: each
     character's eight rows of bits from its piece (E4-14), at the piece's
     scale, on dots of the piece's dot size, slanted and underlined as the
     engine draws them, in the run's colour (one SVG path per piece, for
     example). The canvas passes `measureText` decision 20's dpi for the
     default profile: its dpi, else the first `thermal` profile's, else
     300 (`documentDpi` gives the first and the last). Until this story
     the canvas draws the face in its family's browser font (decision 19).
  9. The canvas sets a frame along a path as mb-studio-sdk's
     `fixtures/scene/text-path/chromium.html` does: micrometre user units,
     a `<tspan>` per run, `white-space: pre`, line feeds as spaces; a frame
     in the bitmap face is drawn straight in its box (E4-13).
  10. Before the shape comparison, the canvas strokes a path with the same
      width in both directions (E4-05's review): today a 1.5 mm outline
      reads as 1.125 mm across a 20 by 15 mm box's height. E4-50 already
      fills a triangle, polygon or star with its SVG path alone, so a
      rounded polygon's fill follows its rounded outline and a translucent
      fill is painted once.
- **Acceptance criteria:**
  - Each glyph lands within 1 px of the engine's render at 200 % (S2: 0.88
    px at 100 %).
  - X2 at 4x, p95: a keystroke relays out and repaints its frame within
    16 ms; the frames in view paint within 100 ms; all 200 frames of a
    page are laid out and drawn within 1 s.
  - This story ships in the same release as E4-22, without waiting for
    E4-41 to E4-44 or E4-48 (decision 1).
  - A frame with a character its fonts lack shows the `.notdef` box on
    the canvas, as in the engine's render, and the notice.
  - The gradient and pattern cases of the shape sampler and `shapes-drawn`'s
    elements 0 to 4 match the engine's render within E4-50's tolerance, or
    are listed with their reason.
  - Every frame in the bitmap face of the corpus, and the `text` and
    `resources` goldens' stories that mix faces, show on the canvas at
    200 % the dots `renderPage` draws for them, each lit dot within 1 px,
    with no glyph of a browser font (decision 19).
  - A frame in the bitmap face without runs whose text holds a line feed
    shows one line per paragraph, as `renderPage` draws it (decision 21),
    and a frame with an inset is clipped at its box (decision 22).
- **Test level:** browser, perf.
- **Size:** L.
- **Depends on:** E4-15, E4-13, E4-51; E3-12, E3-22, E3-23.
- **English copy:** the text inspector's notice, "Some characters in this
  text are not in {font}." (decision 10)

### E4-38 Size frames from the engine

As a maker, I want a frame set to shrink or grow to use the engine's
measurement, and a growing frame to really grow in my design, so that the
canvas, the inspector and the print agree on its size.

- **Repository:** mb-studio.
- **Serves:** A, B.
- **Tasks:**
  1. Shrink-to-fit shows `TextMetrics.scale`, and auto-height uses
     `TextMetrics.height`, instead of `text-fit.ts`'s 2D canvas measure,
     CSS wrapping and one linear scale (`text-fit.ts:98-111`).
  2. Auto-height changes the frame's height in the document, in the same
     history step as the edit that caused it; today it does not resize
     the frame.
  3. Delete `text-fit.ts`'s measuring and its own record merging.
- **Acceptance criteria:**
  - Typing into an auto-height frame grows it, and one undo removes the
    text and the growth together.
  - The inspector shows the frame's new height.
  - A one-line shrink-to-fit frame bound by its height shows at the size
    `text-fit.ts` gave it, the frame's height, with runs or without, at
    `lineHeight` 1200 (decision 16).
- **Test level:** unit, browser.
- **Size:** M.
- **Depends on:** E4-37.
- **English copy:** none.

### E4-39 Convert text to outlines with the engine

As a maker, I want **Convert to outlines** to give the shapes of the lines I
see, so that converting does not move my text.

- **Repository:** mb-studio-sdk, then mb-studio.
- **Serves:** A.
- **Tasks:**
  1. A synchronous `outlineText(TextFrameRequest)` export returns the
     frame's glyph outlines as path data in micrometres, grouped by run
     colour (E4-12's curves).
  2. **Convert to outlines** (`ui/inspector/TextSection.svelte:138`)
     replaces the frame with those paths, as it does today with
     opentype.js (`core/text/text-outline.ts`), which is deleted.
- **Acceptance criteria:**
  - The converted paths render within 1 px of the frame they replace.
  - No import of `text-outline` is left.
- **Test level:** unit, browser.
- **Size:** S.
- **Depends on:** E4-37.
- **English copy:** none new.

### E4-40 Spike: text input on an engine-drawn canvas

As the Studio developer, I want to know how to take typing, IME composition,
touch selection and screen readers on a canvas whose text the engine draws,
so that E4-41 to E4-44 and E4-48 are sized on evidence.

- **Repository:** mb-studio (a decision record in
  `docs/spikes/e4-40-text-input.md`; the harness on a kept branch, as for
  E2-41).
- **Serves:** A, B.
- **Tasks:**
  1. An input proxy: `EditContext` where the browser has it (Chromium),
     otherwise a hidden `textarea` kept under the caret; the caret and
     selection drawn from the engine's cluster positions, using the S2
     harness's module.
  2. Measure in Chromium, Firefox and WebKit on Linux: typing, dead keys,
     a desktop IME (ibus or fcitx) and where its candidate window opens,
     undo, and the keystroke cost with the proxy, also in a shrink-to-fit
     frame. Owner step: Gboard on a mid-range Android phone (predictive
     text and autocorrect, voice input, touch handles) and Safari on
     iPadOS or iOS (Japanese and Chinese keyboards), as E6a-01's device
     rows.
  3. Write the decision: the proxy per browser, what the engine must
     return for carets and selections, what a screen reader reads, the
     sizes of E4-41 to E4-44 and E4-48, and the scope below. Per browser,
     it says whether IME and autocorrect are reliable through the proxy: a
     browser where they are not keeps the DOM editor, with the line jump,
     and the record says so (decision 1). It gives the phone's keystroke
     p95 with the proxy: if it misses 16 ms, the whole editor moves to 1.1.
- **Scope of the engine-driven editor**, which the record confirms or
  moves:
  - In scope: IME composition and its candidate window placed at the
    caret (E4-48); autocorrect and predictive text where the proxy
    receives them as text replacements (E4-48), otherwise turned off on
    that browser, recorded; auto-height while typing (E4-42).
  - Fallback: shrink-to-fit while typing lays out at the frame's current
    scale on each keystroke and searches the new scale when typing pauses,
    if the search does not fit in the 16 ms budget.
  - Deferred to 1.1: editing text set along a path on the canvas; such a
    frame keeps today's editor, with the jump.
- **Acceptance criteria:**
  - The record covers every browser above, or names one not measured,
    and each scope item, and ends with the gate's result per browser and
    for the phone (decision 1).
- **Test level:** manual, browser.
- **Size:** M.
- **Depends on:** none (device rows: the owner).
- **English copy:** none.

### E4-41 Place the caret and selection from the engine

As a maker, I want to click, drag and double-click in a frame and see the
caret and selection on the lines the print has, so that editing happens on
the real layout.

- **Repository:** mb-studio.
- **Serves:** A, B.
- **Tasks:**
  1. Helpers in TypeScript on E4-14's table, which each keystroke's
     `measureText` call returns with the frame's lines (`table: true`,
     E4-40's record), not on parley's cursor and selection model, so that
     a pointer move, a drag or a caret move makes no engine call: a point
     to an offset, caret and selection rectangles (the caret's affinity at
     a soft wrap), cluster, word and paragraph boundaries, and Home, End,
     Up and Down by the engine's lines. They read the clusters from the
     table's `Float64Array` through `engine.ts`'s named offsets and flag
     bits, with at most an index per layout, never an object per cluster
     (decision 23). The table covers every line the frame keeps.
     Right-to-left text carries a direction bit only, no level and no
     affinity at a change of direction, which decision 11 allows.
  2. Editor: draw the caret (blinking unless the system asks for reduced
     motion) and the selection on the engine-drawn frame; click, drag,
     double-click (word), triple-click (paragraph) and Shift-click.
- **Acceptance criteria:**
  - Clicking at any glyph's edge in the corpus puts the caret at that
    cluster boundary.
  - A selection across a justified line covers the engine's glyphs.
  - A click, a drag, a double click and each arrow, Home and End key make
    no `measureText` call (a spy on the inline host counts none).
- **Test level:** unit, browser.
- **Size:** L.
- **Depends on:** E4-37, E4-40, E4-36 (decision 1's gates).
- **Time box:** if E4-41 to E4-44 and E4-48 have taken 15 developer days
  without meeting their criteria, the engine-driven editor moves to 1.1 and
  the DOM editor stays everywhere (decision 1).
- **English copy:** none.

### E4-42 Type through the input proxy

As a maker, I want to type and delete on the canvas without the lines
jumping, so that what I edit is what prints.

- **Repository:** mb-studio.
- **Serves:** A, B.
- **Tasks:**
  1. The input proxy of E4-40 replaces the `contenteditable` of
     `ui/components/RichTextEditor.svelte:378-399`, mounted by
     `TextEditOverlay.svelte:73`: typing, Backspace and Delete with their
     word forms, Enter for a new paragraph, and the run styling the editor
     has today (bold, italic, underline).
  2. A keystroke relays out the edited paragraph and repaints the frame;
     an auto-height frame grows as you type (E4-38); a shrink-to-fit frame
     follows E4-40's fallback if its search misses the budget, as a story
     of many paragraphs can (shrink-to-fit never wraps, decision 14;
     E4-40 measured the fallback on a wrapping frame, `body-shrink`).
  3. Edits commit through `patchElement` as today
     (`TextEditOverlay.svelte:53-63`), one history step per typing burst.
  4. A frame set along a path keeps today's editor (E4-40, deferred).
  5. The engine editor replaces the DOM editor per browser, behind one switch
     each: only where E4-40's record says go, E4-48's composition passes and
     E4-44's screen reader check passes (decision 1). Elsewhere the DOM editor
     stays, with the line jump. The switch also chooses the proxy, EditContext
     or the textarea, so that it can force the textarea where a device row
     fails with EditContext (E4-40's record).
- **Acceptance criteria:**
  - No line moves when editing starts or ends, in the 120 wrapping frames
    S2 used.
  - X2 at 4x: a keystroke with the proxy relays out and repaints within
    16 ms p95.
  - A browser whose switch is off edits with the DOM editor, and its
    tests pass as today.
- **Test level:** unit, browser, engines, perf.
- **Size:** L.
- **Depends on:** E4-41.
- **English copy:** none.

### E4-43 Select by touch, copy and paste, and move by keyboard

As a maker on a phone or with a keyboard, I want to select text with handles,
use the clipboard and move by word and line, so that editing works as in any
text field.

- **Repository:** mb-studio.
- **Serves:** A, B.
- **Tasks:**
  1. Touch: a long press selects a word; handles of at least 44 px (X4)
     drag the selection; the system's copy and paste menu works through
     the proxy, or, where the owner's phone shows it does not, Studio draws
     its own Cut, Copy and Paste menu beside the handles, on the Clipboard
     API (E4-40's record).
  2. Clipboard: copy, cut and paste plain text, and runs with their
     styles inside Studio, as `RichTextEditor.svelte` does today.
  3. Keyboard: arrows, Home and End, word moves with the platform's
     modifier, Shift to extend, Up and Down by the engine's lines.
- **Acceptance criteria:**
  - Each action has a browser test; touch is tested with Playwright's
    touch emulation and once on the owner's phone (manual).
- **Test level:** browser, manual.
- **Size:** L, with Studio's own menu (E4-40's record); M if the owner's
  phone shows the system's menu, with Paste, working through the proxy.
- **Depends on:** E4-42.
- **English copy:** none.

### E4-44 Read the engine-drawn editor with a screen reader

As a maker using a screen reader, I want the text I edit and the selection
read to me, so that the new editor is as accessible as the old one.

- **Repository:** mb-studio.
- **Serves:** A, B.
- **Tasks:**
  1. The proxy is a named multi-line text box holding the paragraph's
     text and the selection, so screen readers read and follow them; a
     style change is announced. Its name replaces the `contenteditable`'s
     `aria-label="Edit text"` (`RichTextEditor.svelte:383`).
     With EditContext (E4-40's record) the proxy is a transparent layer over
     the drawing, holding a visually hidden copy of the text with the DOM
     selection in it, since Chromium gives a screen reader the DOM text under
     an EditContext's element, not its text. That copy is a cost on each key:
     with its DOM selection set at once, a forced layout of 4.0 ms a key at 4x
     in S2's frame and 17.6 ms in a story of 5,287 characters; set after the
     frame has painted, 0.3 and 3.9 ms. So the proxy sets the copy's selection
     after the frame and holds only the edited paragraph. If TalkBack's or
     VoiceOver's touch exploration needs it, the copy's lines are laid over
     the drawn ones, as the EditContext specification asks of a canvas
     editor.
  2. Check with Orca on Linux and, as an owner step, VoiceOver and
     TalkBack; axe runs in the browser test.
  3. This is a gate (decision 1): on each browser, the engine editor replaces
     the DOM editor only after this check passes there (Orca with Chromium and
     Firefox, VoiceOver with Safari, TalkBack with Chrome on Android).
- **Acceptance criteria:**
  - The checks are recorded, and axe reports no violation in the editing
    state.
  - E4-42's switch is on only for the browsers whose check is recorded as
    passed.
- **Test level:** browser, manual.
- **Size:** M; L if TalkBack's or VoiceOver's touch exploration needs the
  copy's lines laid over the drawn ones (E4-40's record).
- **Depends on:** E4-42.
- **English copy:** the text box's name: "Text: {frame name}", or "Text"
  when the frame has no name.

### E4-45 Record X2 for E4

As the Studio developer, I want E4's budgets recorded on the finished code,
so that 1.0's X2 check starts from known numbers.

- **Repository:** mb-studio.
- **Serves:** A, B.
- **Tasks:**
  1. Perf specs, run with `MB_STUDIO_PERF=1` at 4x as
     `tests/browser/stored-documents-perf.spec.ts` is: the keystroke, the
     frames in view and the 200 frames (E4-37, E4-42), and a thumbnail.
     The 100-page PDF is measured by E4-28, which owns it; this story
     records its numbers.
  2. The module sizes from E4-03, against S3's numbers, and the inline
     host's time to ready.
  3. Owner step: on the mid-range phone of E4-36, rerun the keystroke with the
     E4 build if E4-36 measured the spike's, time the 100-page PDF in the
     worker, and record peak memory with a 50-megapixel image (decision 7). If
     the phone cannot hold it, E4-19's image limit goes back to 25 megapixels;
     any other limit the phone cannot hold is lowered the same way.
- **Acceptance criteria:**
  - Each X2 budget E4 owns is recorded as passed or missed, with the
    numbers, in the plan's handoff.
  - The 50-megapixel run is recorded, with the image limit kept or
    lowered.
- **Test level:** perf, manual.
- **Size:** M.
- **Depends on:** E4-28, E4-37 (and E4-42 and E4-48, unless decision 1's gates
  move the editor to 1.1).
- **English copy:** none.

### E4-46 Update the guides and the docs

As a maker, I want the user guide to say what changed in text and exports, so
that I know why a label's text moved once and how to export SVG and PDF.

- **Repository:** mb-studio, mb-studio-sdk, mb-printer-sdk.
- **Serves:** A, B, labels unchanged.
- **Tasks:**
  1. User guide: text (justify, line spacing, soft hyphens, shrink, which keeps
     the lines as typed and fits one line by its size, so that in a tight box
     its descenders can be clipped (decisions 14 and 16), and auto-height); the
     scripts 1.0 lays out, Latin, Greek and Cyrillic, with CJK breaking between
     characters and right-to-left text not tested (decision 11); the one change
     to labels, for outline text, including a shrink-to-fit frame with styled
     text that fills its height, which prints at the size the canvas shows
     (decision 16), decision 3's four causes (unfitted QR codes, 96 dpi
     drawings, `cover` images and crops) and decision 17's gradients and
     patterns, which print as the canvas shows them (a gradient on a shape runs
     where the canvas shows it, and patterns take the canvas's dots, stripes and
     lines), which the release notes name too, as they do for the exports that
     change with them; the printer font (8 × 8), which the canvas draws in its
     dots from this release, as the label prints it, and which a PDF lays out
     on the label printer's dots (decisions 19 and 20); a line feed in
     printer-font text without styled words, which now starts a new line, as
     the canvas showed it, where the label printed a blank or a space
     (decision 21); the vector PDF (selectable text, fonts drawn as shapes
     when their licence says so, text in the label printer's font and a
     barcode's human-readable line drawn as dots, which cannot be searched or
     copied until E4-52 lands (decision 24), and the Studio design included
     only when asked, decision 5); SVG with outlines by default or kept
     text (decision 6); and the editor's new text editing on the browsers it
     reaches.
  2. `docs/engine-api.md`, `docs/printer-client-api.md`,
     `schema/studio-v6.md` and the schema's font description (which puts
     `font8x8` in mb-printer-core, Appendix D), the description of a text
     frame's `inset`, the space between its box and the box its lines are
     laid out in, which clips nothing (decision 22), the converted fixtures'
     README ("Printing them in E4"), both SDKs' changelogs and third-party
     notices (parley, krilla, their forks), and plan 3.2's checklist.
- **Acceptance criteria:**
  - Each document names the code it describes as it is after E4.
- **Test level:** manual (review).
- **Size:** M.
- **Depends on:** the user-facing stories.
- **English copy:** in the guide.

### E4-47 Give the SDK's PDF checks their tools

As the Studio developer, I want Ghostscript, poppler's tools and qpdf where
the PDF tests run, so that the PDF criteria of E4 can be checked in CI and in
the dev shell.

- **Repository:** mb-studio-sdk (CI).
- **Serves:** A, B.
- **Tasks:**
  1. Today neither the `makersbrain` nor the `web` shell has `gs`,
     `pdfinfo`, `pdffonts`, `pdftotext`, `pdftoppm` or `pdfimages` (each
     `command -v` fails in `nix develop`), `qpdf` comes only from the
     host's PATH, and the SDK's CI installs none of them.
  2. The SDK's `rust-tests` job (`ci.yml:28`), whose
     `cargo test --workspace --all-features --locked` (`:68`) runs the PDF
     tests (E4-02, E4-23 to E4-28), installs with apt `ghostscript`,
     `poppler-utils` and `qpdf` first. `rust-and-packages`
     (`:185-201`) only collects the two Rust jobs' outcomes, so it is not
     changed.
  3. The shared dev shell does not change (decision 13). For local runs, the
     SDK's testing notes name `nix shell nixpkgs#ghostscript
     nixpkgs#poppler-utils nixpkgs#qpdf -c ...` inside the dev shell; if `nix
     shell` is refused, the PDF tests run in CI only. The owner may ask for
     the shell change later.
- **Acceptance criteria:**
  - `rust-tests` runs a test that calls each tool and passes.
  - A PDF test without its tools skips locally with the `nix shell` line; it
    fails under `MB_STUDIO_REQUIRE_PDF_TOOLS`, which CI sets.
- **Test level:** contract.
- **Size:** S.
- **Depends on:** none.
- **English copy:** none.

### E4-48 Compose text with an IME, and take autocorrect

As a maker typing Japanese, Chinese or with a phone keyboard, I want
composition, the candidate list and autocorrect to work on the canvas, so
that I can type my language there.

- **Repository:** mb-studio.
- **Serves:** A, B.
- **Tasks:**
  1. IME composition drawn from the engine's layout of the composing text,
     underlined, and committed as one edit.
  2. The candidate window opens at the caret: `EditContext`'s control and
     selection bounds where the proxy is `EditContext`, the hidden
     `textarea` moved to the caret elsewhere.
  3. Autocorrect, predictive text and voice input arrive as text
     replacements through the proxy and are applied to the story; on a
     browser where E4-40 found they cannot, they are turned off and the
     record says so.
  4. The Android gate for Latin text too: Gboard sends ordinary Latin words
     through composition, so this story gates the editor on Android for every
     script. A failure that affects only CJK IMEs does not block, since CJK is
     not a 1.0 script (decision 11); it is recorded.
- **Acceptance criteria:**
  - A browser test drives a composition (CDP's `Input.imeSetComposition`
    in Chromium, composition events on the `textarea` in Firefox and
    WebKit) and checks the committed text, and that the bounds given to
    `EditContext` (`updateControlBounds`, `updateSelectionBounds`), or the
    `textarea`'s position, lie within one line of the caret.
  - Playwright cannot see the candidate window itself: in a desktop IME
    (ibus or fcitx) and on the owner's phone it opens within one line of
    the caret (manual).
  - On the owner's phone, an autocorrected word replaces the typed one,
    and Latin words typed with Gboard commit once each (manual).
- **Test level:** browser, engines, manual.
- **Size:** L.
- **Depends on:** E4-42.
- **English copy:** none.

### E4-49 Show group opacity on the canvas

As a maker, I want a translucent group to look translucent on the canvas, as
it prints, so that what I see matches the print.

- **Repository:** mb-studio.
- **Serves:** A, B.
- **Tasks:**
  1. Groups are not drawn on the canvas (`ui/canvas/ElementLayer.svelte:68`),
     and each element's CSS opacity is its own only
     (`ui/canvas/element-style.ts:56`), while the schema and v5 multiply
     opacities down the chain of groups. Each element's CSS opacity
     becomes its own times its groups', the rule E4-04 gives the scene
     (decision 9).
  2. Decision 9's follow-up, for later: a story that adds a group's own
     opacity to the editor first switches every backend and the canvas to
     isolated group compositing, in one change. Until then groups multiply
     everywhere.
- **Acceptance criteria:**
  - A child at 50 % in a group at 50 % shows at 25 % on the canvas (a
    unit test of `element-style.ts`); once E4-37's comparison exists, it
    covers the `groups` golden.
- **Test level:** unit, browser.
- **Size:** S.
- **Depends on:** none.
- **English copy:** none.

### E4-50 Draw gradients and patterns on the canvas as they print

As a maker, I want every gradient and pattern on the canvas drawn as it
prints and exports, on every shape, so that a gradient star or a dotted path
does not show one flat colour.

- **Repository:** mb-studio.
- **Serves:** A, B.
- **Tasks:**
  1. A TypeScript module lays out a gradient or pattern as E4-06's scene
     does (`scene/paint.rs`; decision 18):
     - every kind but a path, and the page background: CSS's reading of its
       box, which gives the gradient line's end points, the circle to the
       farthest corner and the tile;
     - a path: SVG's `objectBoundingBox` reading of the box its geometry
       spans, and the tile in that box.

     Its unit tests hold the scene's own figures:
     - the CSS line at 0, 90 and 45;
     - the radial radius;
     - a dot of 264.583 µm up to a 2 mm tile and 625 µm at 5 mm;
     - the diagonal tile of 2,545.584 µm from the bottom-left corner;
     - the grid from the bottom edge;
     - 30 mm drawn at 20.
  2. Each shape's SVG drawing (`ui/canvas/ElementLayer.svelte`) paints its
     fill and outline:
     - a gradient as an SVG gradient in the drawing's millimetres
       (`userSpaceOnUse`), or for a path, in the drawing's millimetres from
       the layout of the box its geometry spans, mapped to the drawing's
       unit square, which is SVG's `objectBoundingBox` reading and gives the
       element's box where the geometry spans no width or no height, as the
       scene does, with a `radialGradient` for a radial one;
     - a pattern as an SVG `pattern` of the tile's marks over its
       background.

     The CSS background goes (`--mb-fill`, `fillPaint`), and so does the
     first stop's colour over it (`fillColour`), so every fill, solid ones
     included, is drawn once, by the drawing. The element keeps its click
     area. A line's outline stays its span (E4-05's item 5).
  3. A page background that is a gradient or a pattern is drawn in the
     bleed box; `PageView.svelte:70` draws only a solid one.
  4. `formats/svg-export.ts` writes each gradient and pattern with the
     same layout: `userSpaceOnUse` units for every kind but a path, and a
     pattern's tiles from the element's box. Export SVG, the print shop PNG
     (`ui/canvas/print-image.ts`), the data mapping preview and the
     thumbnails, once E3-29 and E3-35 draw them through it, then show them
     as the canvas does, until
     E4-31 and E4-33 replace it. `engine/thermal-svg.ts` is not changed:
     the thermal print changes at E4-22 (decision 17).
- **Acceptance criteria:**
  - A browser test draws the gradient and pattern cases of the SDK's shape
    sampler (`fixtures/v6/sampler/shape-sampler.mbs.json`, page `paints`)
    at 200 %. It compares each pixel inside each shape, away from its edges,
    with the scene's paint at that point
    (`fixtures/scene/sampler/shape-sampler.json`, evaluated in the test),
    within 4/255 per channel, as E4-06's review probe did. This includes
    the triangle, polygon, star, path radial, path pattern, gradient
    outline and translucent cases. Pixels within 1.5 px of a dash or of a
    pattern's tile edge and marks are left out, as are a line's outline
    (E4-05's item 5) and the canvas's path outline beyond its narrower
    side.
  - Between two stops whose colour and alpha both differ, the canvas mixes
    with straight alpha: a rectangle with `shapes-drawn`'s element 0
    gradient (`#000000` to `#ffffff80` at 45°) shows about 159 at its
    centre over white, within 4/255; CSS's premultiplied mix gives 128 in
    Chromium. The drawing adds stops between such pairs, so that an engine
    that mixes SVG gradients premultiplied stays within the tolerance.
  - The SVG export of the same page meets the same tolerance drawn by
    Chromium from an image, as the print shop PNG and the data mapping
    preview draw it. Drawn by resvg, its gradients meet it too. resvg
    repeats a pattern's tile at whole pixels (`render_pattern_pixmap`), so
    its patterns are reported, not held, until E4-31 draws the export from
    the scene.
  - The visual baselines change only where a gradient or pattern is drawn.
- **Test level:** unit, browser.
- **Size:** M.
- **Depends on:** E4-06 (mb-studio-sdk #41), through the SDK pin.
- **English copy:** none.

### E4-51 Lay out the bitmap face beside an outline face

As a maker printing a converted label, I want text that mixes the printer
font with an embedded font laid out as one paragraph, each printer-font
character on whole dots, so that a label with one styled word prints and
shows as one layout.

- **Repository:** mb-studio-sdk.
- **Serves:** labels unchanged, except the re-baselined records (decision
  19) and a line feed in text in the bitmap face without runs (decision
  21).
- **Tasks:**
  1. `layout::layout_frame` lays out a story that mixes `bitmap-8x8` with
     an outline face with parley, as E4-09 and E4-10 lay out outline text:
     one paragraph per line feed, line breaking, alignment, line height,
     the frame's overflow and vertical alignment, and shrink-to-fit as
     decisions 14 to 16 have it, a bitmap run's size scaled with the
     others and then rounded as below. `layout.bitmap_pending` goes.
  2. Each bitmap run's characters are inline boxes of whole cells at the
     frame's dpi, by E4-11's rules (`src/bitmap.rs`): the size rounded to
     dots with a minimum of 8, the scale `(size / 8).max(1)`, a cell
     `8 x scale` dots wide plus the letter spacing in dots, a character
     outside ASCII taking its cell and drawing nothing, the cell standing
     on the line's baseline. A line breaks inside a bitmap run only where
     its text has a break opportunity, as an outline run does: one box
     per piece of the run between the break opportunities of the
     paragraph's text (UAX #14, as parley breaks outline text); a word
     joiner and parley's line break override keep a box beside outline
     text where that text has none; in a paragraph with right-to-left
     text each stretch of boxes stands between two U+200E marks, so it
     reads left to right in its order; a piece wider than a frame that
     wraps is a box per character, so it breaks between its cells as an
     outline word breaks between its clusters. The white space that ends
     a line's last box hangs past the line, as an outline line's does. A
     line's height counts a bitmap run as a span whose ascent is its
     cell's height and whose descent is 0, as E4-11's layout reports it.
  3. Each box's left edge, and the baseline under it, are rounded to the
     nearest dot of the frame's content box, placed on dots as E4-11
     places it, so that every cell prints on whole dots; outline glyphs
     keep parley's x and, on a line with a cell, move with its rounded
     baseline by under half a dot; the outline clusters beside a box give
     or take the rounding so a line's clusters tile it.
  4. The layout gives each bitmap character a cluster of its own at its
     cell, in a span of the face `bitmap-8x8`, as E4-11's layout does, so
     that E4-14's pieces and E4-41's caret read it as text.
  5. The scene draws such a frame with E4-12's glyph runs for its outline
     runs and E4-11's `BitmapText` for its bitmap runs (cells, slant and
     underline rules in dots), in the order of the runs, clipped as E4-12
     clips a frame, at the scene's dpi or, without one, decision 20's.
     Without `text-layout` (the crate archive) it stays
     `scene.text_pending`, as outline text does.
  6. A story without runs in the bitmap face has one paragraph per line
     feed (decision 21), as a story with runs has in v5 and E4-11 and every
     story has in E4-09. Each paragraph is laid out by E4-11's rules for a
     text without runs (`plain` and `wrap` in `src/bitmap.rs`, which v5
     keeps calling unchanged): wrapped alone, or its first characters that
     whole cells hold when the frame does not wrap. Its lines follow the
     paragraph before, an empty paragraph is one empty line, and a
     paragraph's own `align` and `lineHeight` override the defaults', as
     with runs. Shrink-to-fit steps the scale down as v5 does until the
     widest paragraph fits across by v5's count (its characters times 8
     times the scale) and the lines fit down as decision 16 has it: from
     the first line's cell top to the last line's baseline no taller than
     the content box, and no line dropped. A story without a line feed is
     laid out as E4-11 lays it out, dot for dot. `src/bitmap/frame.rs`
     (`plain_frame`) and `layout/bitmap.rs` give one paragraph per line
     feed, so that E4-14's pieces and E4-41's caret start a line after it.
- **Acceptance criteria:**
  - The `text` golden's stories `runs` and `runs-shared-face` and the
    `resources` golden's `shared-face` build without a pending entry.
    Their glyph runs and cells give back the story's text in order, and in
    `runs` each run's size, colour and slant and the underline under its
    last run: E4-12's test, without setting the bitmap runs in the outline
    face.
  - Each bitmap character is drawn with v5's cell for its run, at 203 and
    at 300 dpi: the same bits, scale, slant and underline in dots, on
    whole dots, wherever parley places it.
  - In a sampler frame, a bitmap run longer than the frame's width,
    between two outline runs, breaks only at its spaces.
  - The scene fixtures of `text` and `resources` change only in those
    three frames.
  - Every frame in the bitmap face whose text has no line feed, in the
    corpus and in E4-11's sampler, gives the items E4-11 gives it, in
    every overflow mode.
  - E4-11's sampler frames without runs whose text holds a line feed put
    each paragraph on lines of its own. In a top-aligned frame without a
    line height, `A\n\nB C` gives three lines, `A`, an empty one and
    `B C`, one cell height apart, each with the cells v5 prints for its
    paragraph alone, in a `no-wrap` frame and in a `word-wrap` frame wide
    enough for `A B C`.
  - A shrink-to-fit frame without runs of two paragraphs takes the largest
    scale at which the wider fits across and both lines fit down; one of
    one paragraph keeps v5's scale.
- **Limits:** a justified line does not stretch the spaces in the face; a
  form feed or U+2028 in a run in the face is a cell; in a paragraph with
  right-to-left text, a U+200E of the text's own has a break opportunity
  before it, and the white space ending a line's last box does not hang.
- **Test level:** unit, contract.
- **Size:** M.
- **Depends on:** E4-11, E4-12.
- **English copy:** none.

### E4-52 Make the printer font's text searchable in the PDF

As a maker, I want the text I set in the label printer's font, and a
barcode's human-readable line, to be text I can search, select and copy in my
PDF, while it still shows as the printer's dots.

- **Repository:** mb-studio-sdk (and a patch on the MakersBrain krilla fork).
- **Serves:** A, B, labels unchanged.
- **Scope:** Each `BitmapText` carries its text: for each line, its
  characters with their cells, spaces included, and for a story that mixes
  faces, the clusters E4-51 gives. The PDF backend writes that text in text
  rendering mode 3 (invisible), in one small embedded font that draws
  nothing (a glyphless font, as OCR tools lay over scans), with ToUnicode.
  The text is written where the cells are and in paint order, each glyph as
  wide and as tall as its cell, so that a selection covers the cells. A
  slanted run is skewed as E4-24's synthetic italic is. Underlines are not
  text. Only characters whose cells can show on the page give text, as only
  they light dots. krilla gets invisible text from a patch on the
  MakersBrain fork (at `cff03cf`, `Surface::draw_glyphs` paints glyphs with
  neither a fill nor a stroke black, `surface.rs:350-363`), not from a fill
  at zero opacity. The font's licence goes into `NOTICE.md`, and its bytes
  into E4-03's module ceilings. The dots backend, the SVG backend and mono
  PDFs (E4-25) do not change.
- **Acceptance criteria:**
  - `pdftotext` of each corpus PDF gives all its stories' text in order,
    bitmap face included, and every barcode's human-readable line. This is
    E4-24's first criterion, widened to the whole corpus: the 18 converted
    goldens and the 5 valid v6 fixtures.
  - Poppler's render of every corpus page is identical to its render before
    this story, so E4-11's and E4-23's cell comparisons still hold.
  - `pdftotext -bbox` gives each upright word in the bitmap face a box
    within one dot of the box its cells span.
  - A mixed story (E4-51), a slanted run and an underlined run extract their
    text once, in order, with no character missing or repeated. Characters
    clipped off by the frame's box give no text.
  - `pdffonts` lists the font that carries this text once per document,
    embedded and subset. A thermal (mono) PDF is unchanged: one image per
    page, and no text.
  - A PDF with the Studio design included (E4-27) still passes krilla's
    PDF/A-3b validation.
  - Every thermal record stays byte-identical.
- **Test level:** unit, contract.
- **Size:** M.
- **Depends on:** E4-24, E4-51. Built after E4-28 in track D. Nothing
  depends on it. If E4 closes first, it moves to 1.1.
- **English copy:** none.

## Summary

| Story | Title | Repository | Size | Depends on |
| --- | --- | --- | --- | --- |
| E4-01 | Pin parley from the MakersBrain fork | mb-studio-sdk | S | none |
| E4-02 | Pin krilla from the MakersBrain fork | mb-studio-sdk | S | E4-47 |
| E4-03 | Check the module sizes in CI | mb-studio-sdk | S | none |
| E4-04 | Build the page scene | mb-studio-sdk | L | none |
| E4-05 | Draw shapes with solid paints | mb-studio-sdk | M | E4-04; ellipse fix, E3-52 |
| E4-06 | Draw gradients, patterns and dashes | mb-studio-sdk | M | E4-05 |
| E4-07 | Draw images and placed SVGs | mb-studio-sdk | M | E4-04 |
| E4-08 | Draw barcodes and QR codes | mb-studio-sdk | M | E4-04 |
| E4-09 | Lay out paragraphs with parley | mb-studio-sdk | L | E4-01 |
| E4-10 | Fit text frames | mb-studio-sdk | M | E4-09 |
| E4-11 | Keep the bitmap face on whole dots | mb-studio-sdk | M | E4-10, E4-16 |
| E4-12 | Draw text in the scene | mb-studio-sdk | M | E4-10 |
| E4-13 | Set text along a path | mb-studio-sdk | M | E4-12 |
| E4-14 | Measure text in the engine | mb-studio-sdk | M | E4-10 |
| E4-15 | Measure text on the editor's inline host | mb-studio | M | E4-14; E3-12, E3-22 |
| E4-16 | Guard thermal bytes through any print path | mb-studio-sdk | M | none (rebases on the ellipse fix and E3-46) |
| E4-17 | Draw the scene to dots | mb-studio-sdk | L | E4-16, E4-05 to E4-08, E4-11, E4-12, E4-51 |
| E4-18 | Draw the scene in colour | mb-studio-sdk | L | E4-17 |
| E4-19 | Render pages through the scene | mb-studio-sdk, mb-studio | L | E4-18 |
| E4-20 | Dither in the printer module | mb-printer-sdk | L | none |
| E4-21 | Prepare pages in the editor | mb-studio | M | E4-19, E4-20; E3-21 |
| E4-22 | Print through the scene, and re-baseline once | mb-studio-sdk, mb-studio | L | E4-17, E4-21; E3-21, E3-23 |
| E4-23 | Write PDF pages with krilla | mb-studio-sdk | L | E4-02, E4-05 to E4-07, E4-47 |
| E4-24 | Embed fonts in the PDF, or draw them as outlines | mb-studio-sdk, mb-studio | M | E4-23, E4-12 |
| E4-25 | Write PDFs in sRGB, grey and mono | mb-studio-sdk, mb-studio | M | SDK half: E4-23, E4-19; mb-studio half: E4-21 (E3-21) |
| E4-26 | Keep spot channels on their own plates | mb-studio-sdk | M | E4-23, E4-02, E4-47 |
| E4-27 | Attach the Studio package to the PDF | mb-studio-sdk, mb-studio | M | E4-24 (E3-18, merged) |
| E4-28 | Export a PDF of any length | mb-studio-sdk, mb-studio | L | E4-24, E4-25's SDK half, E4-26, E4-27 |
| E4-29 | Write SVG pages | mb-studio-sdk | M | E4-05 to E4-08 |
| E4-30 | Keep text in SVG, or convert it to outlines | mb-studio-sdk, mb-studio | M | E4-29, E4-12, E4-24 |
| E4-31 | Export SVG, print images and the mapping preview through the engine | mb-studio | M | E4-19, E4-29, E4-30, E4-33; E3-21, E3-23 |
| E4-32 | Export a data batch as one PDF | mb-studio | M | E4-28; E3-21 |
| E4-33 | Draw page thumbnails with the engine | mb-studio | S | E4-19; E3-29, E3-35 |
| E4-34 | Retire what the scene replaced | mb-studio-sdk, mb-studio | S | E4-22, E4-31 |
| E4-35 | Print the engine's lines through the agent and the cloud | mb-studio-sdk, mb-studio | M | E4-22, E4-14; E3-06 |
| E4-36 | Run the S2 harness on a mid-range phone (owner) | none (a record in mb-studio) | S | a phone |
| E4-37 | Draw text frames from the engine's lines | mb-studio | L | E4-15, E4-13, E4-51; E3-12, E3-22, E3-23 |
| E4-38 | Size frames from the engine | mb-studio | M | E4-37 |
| E4-39 | Convert text to outlines with the engine | mb-studio-sdk, mb-studio | S | E4-37 |
| E4-40 | Spike: text input on an engine-drawn canvas | mb-studio | M | none (device rows: the owner) |
| E4-41 | Place the caret and selection from the engine | mb-studio | L | E4-37, E4-40, E4-36 (decision 1's gates) |
| E4-42 | Type through the input proxy | mb-studio | L | E4-41 |
| E4-43 | Select by touch, copy and paste, and move by keyboard | mb-studio | L (M if the system's menu works, E4-40) | E4-42 |
| E4-44 | Read the engine-drawn editor with a screen reader | mb-studio | M (L if touch exploration needs the copy over the drawn lines, E4-40) | E4-42 |
| E4-45 | Record X2 for E4 | mb-studio | M | E4-28, E4-37 (E4-42, E4-48 unless moved to 1.1) |
| E4-46 | Update the guides and the docs | mb-studio, mb-studio-sdk, mb-printer-sdk | M | the user-facing stories |
| E4-47 | Give the SDK's PDF checks their tools | mb-studio-sdk (CI) | S | none |
| E4-48 | Compose text with an IME, and take autocorrect | mb-studio | L | E4-42 |
| E4-49 | Show group opacity on the canvas | mb-studio | S | none |
| E4-50 | Draw gradients and patterns on the canvas as they print | mb-studio | M | E4-06 |
| E4-51 | Lay out the bitmap face beside an outline face | mb-studio-sdk | M | E4-11, E4-12 |
| E4-52 | Make the printer font's text searchable in the PDF | mb-studio-sdk | M | E4-24, E4-51 |

| Size | Stories | Count |
| --- | --- | --- |
| S | E4-01, E4-02, E4-03, E4-33, E4-34, E4-36, E4-39, E4-47, E4-49 | 9 |
| M | E4-05, E4-06, E4-07, E4-08, E4-10, E4-11, E4-12, E4-13, E4-14, E4-15, E4-16, E4-21, E4-24, E4-25, E4-26, E4-27, E4-29, E4-30, E4-31, E4-32, E4-35, E4-38, E4-40, E4-44, E4-45, E4-46, E4-50, E4-51, E4-52 | 29 |
| L | E4-04, E4-09, E4-17, E4-18, E4-19, E4-20, E4-22, E4-23, E4-28, E4-37, E4-41, E4-42, E4-43, E4-48 | 14 |

That is 52 stories, about 66 to 109 developer days, counted as in E0 to E3 (S as
one day, M as one to two, L as two to three). E4-19 became L with decision 7's
limits, and E4-43 with E4-40's record. The engine-driven editor (E4-40 to E4-44
and E4-48: 2 M and 4 L) is 10 to 16 of them, built as decision 1 accepts it and
gated by E4-36 and E4-40; if a gate or its time box moves it to 1.1, E4 is 46
stories and about 56 to 93 days. E4-36 is an owner story, and E4-02, E4-40,
E4-43, E4-44, E4-45 and E4-48 have owner steps. Eleven stories change more than
one of the four repositories and need linked issues (shared criterion 7): E4-19,
E4-22, E4-24, E4-25, E4-27, E4-28, E4-30, E4-34, E4-35 and E4-39 change
mb-studio-sdk and then mb-studio, and E4-46 changes all three; E4-20 is
mb-printer-sdk's alone and E4-21 takes it into mb-studio. No story changes
mb-printer-cli (Appendix D, P1).

The chains below follow each story's own dependencies, counting E4-25's SDK
half for E4-28. The longest chain that needs nothing from E3 is E4-01, E4-09,
E4-10, E4-11 or E4-12, E4-51, E4-17, E4-18, E4-19, E4-25 and E4-28 (1 S, 4 M
and 5 L), about 15 to 24 days, ending in the vector PDF export. The longest
chains are about 16 to 26 days, and each waits for E3 at its end: that one
with E4-32 or E4-45 after it (E4-32 waits for E3-21, E4-45 for E4-37); and
the print path's, the same up to E4-19, then E4-21, E4-22 and E4-35, waiting
for E3-21 from E4-21, with E4-37 shipping beside E4-22. The engine-driven
editor's chain, E4-01, E4-09, E4-10, E4-14, E4-15, E4-37, E4-41, E4-42, E4-48
and E4-45 (1 S, 4 M and 5 L), is about 15 to 24 days, waiting for E3-12,
E3-22 and E3-23 from E4-15; E4-37's other predecessors, E4-13 and E4-51, are
as far along. Without the editor the longest stay at 16 to 26 days. Tracks
A, C and D (scene and dots, printer module, files) fit beside the editor,
with three agents in the SDKs and one on track E.

**Can start now:** E4-01, E4-02, E4-03, E4-04, E4-16, E4-20, E4-47, E4-36
(owner), E4-40 (spike), E4-49 and E4-50. E4-05 to E4-14, E4-51, E4-17 to
E4-19 and E4-23 to E4-30 follow inside the SDKs as their E4 predecessors land,
with their mb-studio halves (E4-27's on E3-18's merged writer). Only two parts
need an E3 story still being built: E4-05, which rebases on E3-52 (and on the
ellipse fix), and E4-25's mb-studio half, which needs E4-21 and so E3-21. The
other mb-studio stories wait for E3 (see Order).

## Appendix A: what the plan left for E4, and where each went

Every "Open for E4", "left for E4" and "until E4" item of the plan's handoff
list (`universal-editor-plan.md:1329` onwards) and of section 9:

| Item | Where in the plan | Story, or why out of scope |
| --- | --- | --- |
| Per-image raster hints ("Open for E2 and E4") | `:1811`; mb-studio-sdk `docs/engine-api.md:960`; mb-printer-sdk `docs/printer-client-api.md:274-281` | E4-17 (regions), E4-20 (`prepare`), E4-21 |
| measuring `measureText`, on-page printing, store eviction and cancellation (same item) | `:1811` | settled in E2 (E2-41, E2-45a, E2-47, E2-30); `measureText` itself is E4-14 and E4-15 |
| The converted fixtures "for E4" | `:1874`; `fixtures/v6/converted/README.md` | E4-16, E4-22 |
| Dithering stays on the Studio side until phase 4 | `:1915` | E4-20, E4-21; the v5 copy stays until C2 (Appendix D, P1) |
| E4 builds `measureText`, with the derived columns | `:2241` | E4-14 |
| Until E4 the engine draws v6 by projecting onto v5 | `:2323` | E4-17, E4-19, E4-22, E4-34 |
| E5 waits for E4's backends | `:2370` | Appendix C |
| E4 owns the page thumbnails and the 30 s target | `:2395` | E4-33; E4-28 and E4-45 |
| E6a waits for E4's PDF backend and export | `:2417`, `:2419` | E4-23 to E4-28; Appendix C |
| X2's 100-page PDF is E4's | `:2447`; plan 10.6 | E4-28, E4-45 |
| Non-solid page background, text inset, `justify` and paragraph settings refused until E4 | `:2541` | E4-04, E4-09, E4-10 |
| The soft hyphen gate; the engine-driven editor still to size | `:2566`, `:2659-2664`; S2 follow-up 4 | E4-01, E4-09; E4-40 to E4-44 and E4-48, built as decision 1 accepts, with its gates |
| The native QR encoder's masks (left for E4) | `:2740` | E4-08 (decision 3, cause (a)); E4-22 checks each re-baselined code decodes |
| Shrink-to-fit with runs steps one dot at a time (E3-04, open) | `:3235-3236` | E4-10 |
| A zone batch page's `printableBounds` not checked again (E3-04, open) | `:3236-3237` | E4-04 |
| Batch exports stop at 100 pages; a 1,000-label sheet takes about 8 s | `:3297-3299` | batch: E4-28, E4-32. The sheet is E6a's (E6a-04b replaces the raster sheet path; imposition keeps its own budget, plan 9) |
| A swatch reference draws black | `:3604-3605` | Out of scope: the projection already resolves swatches (`project.rs:29`, `:1124-1141`), and the scene does the same (E4-04); "draws black" is the editor's model and canvas until they have swatches (E3, E7) |
| The projection's limits: no gradient stroke, alpha dropped from a native shape's colours | `:3606-3608` | E4-04, E4-06 |
| A gradient triangle, polygon or star shows its first stop's colour on the canvas | `:3617-3618` | E4-50 (decision 17): the canvas draws every gradient and pattern in the shape's SVG drawing with the scene's layout, as E4-06 prints it, a path's radial gradient and pattern included. The canvas still does not draw from the scene (plan 9). |
| The line whose box has a height | `:3613-3616` | E3-52, amended by decision 4: the editor writes every line it edits with a box of no height. Decision 4, changed on 2026-12-29: every v6 line is the segment through the middle of its box, whatever its outline, as the projection and the canvas draw it; E4-05 draws it there and describes it in the schema |
| A mid-range phone runs S2 during E4; one paragraph per keystroke with a cache | plan 9, 2026-12-28 | E4-36; E4-09 |
| The MakersBrain parley fork; no crate release with text layout until upstream | plan 9, 2026-12-28 | E4-01, Appendix B |
| The canvas must draw the engine's hyphen character (S2) | S2, "How E4 depends on it" | E4-14, E4-37 |
| S2 follow-up 5, the run spans' `display: flex` | S2 follow-ups | Done on `main` (`02893e1`, `ElementLayer.svelte:446-473`); Appendix D.2 |
| The 3D box face fills printed without the element's opacity | E1 Appendix D, P14 | Decided in E1 (P14). No corpus record changes: the two 3D boxes of `shapes-drawn` are at opacity 1000. E4-04 keeps the element's opacity |
| Group opacity: the canvas ignores it, the schema and v5 multiply it | found in E4's review; `element-style.ts:56`, `ElementLayer.svelte:68`, `studio-v6.md:137` | E4-04, E4-23, E4-49 (decision 9, already settled by E1 question 11, S8) |
| E3-46 moves the corpus and its records to `fixtures/v6/corpus/` | E3 stories `:2742-2788` | E4-16, E4-22 (rebase notes) |
| The v5 dithering copy, kept "on both sides until phase 4" | E2 stories `:221-231` | Out of scope: it stays until C2, with `tests/dither_copies.rs` (decision 12; Appendix D, P1) |
| The crate archive while a fork is patched in | `ci.yml:154-164`, `release.yml:65-74` | E4-01, E4-02 (decision 8, option (a)) |
| The renderer's own limits | E1 question 10, P13 | E4-19 (decision 7); E4-45 checks them on the phone |
| `parley`'s `opt-level = 3` | E2 stories `:525`; S3 | E4-01 |
| v5 keeps 8 MiB per resource until E4 | E2 stories `:1708` | already raised to 50 MB for v6 by E3-04 (E3 stories, E3-04 task 5); v5's own limit stays until C2 |
| `svg` export refused until E4 | `crates/mb-studio-wasm/src/outputs.rs:268-273` | E4-29 |
| Thumbnails through `svg-export.ts` until E4 (E3-29, E3-35) | E3 stories `:2093-2098`, `:2386-2387`, `:3104` | E4-33 |
| E3-21's code for "valid but not drawable until E4" | E3 stories `:1544-1549` | E4-34 |
| Cut files, `CutContour`, the cutters' marks | plan 6.2, S10 | Out of scope: E6b (1.1), with E5-30 taking the scene |
| CMYK, ICC conversion, PDF/X and output intents | plan 4.3, phase 9; S4 | Out of scope: E9. E4-25 refuses a `cmyk` profile |
| WebP, GIF and EXIF orientation in every backend | E5-11 | Out of scope: E5-11's, on E4-07's one decoder |
| The 100 imposed sheets in 30 s | plan 9 | Out of scope: E6a-04b and E6a-11 |
| The DOM text editor | decision 1 | Stays in 1.0 for text on a path and on each browser that E4-40's or E4-44's gate keeps on it; the whole engine-driven editor moves to 1.1 if the phone misses the keystroke budget with the proxy or E4-41 to E4-44 and E4-48 pass their 15-day time box |
| Isolated group opacity | decision 9 | Out of scope: a later story that adds a group's own opacity to the editor first switches every backend and the canvas to isolated compositing, in one change |

## Appendix B: dependencies, forks and spike branches

| What | Where | Notes |
| --- | --- | --- |
| parley 0.14 | `https://github.com/MakersBrain/parley` (public fork of linebender/parley), branch `makersbrain/soft-hyphen-first-opportunity`, commit `29fd529c2a32b1a7af5052aa7cf28c822a4256b5` | linebender/parley `v0.14.0` plus about 30 commits (#983, #998, #1012, #1019 and others), #999's head `8c1b36c`, and one commit: the change `prev_boundary.is_some() \|\| style.overflow_wrap != OverflowWrap::Normal` and the test `soft_hyphen_first_opportunity_stays_in_box_with_overflow_wrap` (`parley_tests`: 275 passed, 1 ignored). E4-01 patches `parley` alone; it takes `fontique`, `parlance`, `parley_engine`, `parley_data` and `parley_emoji` from the fork's workspace by path. Features used: `std`, not `system` (the default) and not `complex-scripts` (decision 11). Apache-2.0 OR MIT (`parley_emoji` MIT). Return: when a parley release carries #999 and the fix, bump the version, drop the patch and restore the archive's `--all-features` test. Proposing the fix upstream is the owner's step. |
| krilla 0.8.2 | `https://github.com/MakersBrain/krilla` (fork of LaurenzV/krilla), branch `makersbrain/overprint`, commit `cff03cf408d9c4997906ed38386faed07ebf9a92` | One commit on krilla 0.8.2 (`3ffdf05`, the commit crates.io's 0.8.2 was published from): S4's patch, line for line. `Surface::push_overprint(fill, stroke)`, ended with `pop`, in `surface.rs`, `content.rs` and `graphics/graphics_state.rs`. Its commit message names it `set_overprint`. The fork's `krilla` takes no other crate from its workspace. No test in the fork; E4-02 added one in the SDK, `crates/mb-studio-render/tests/separations.rs` (Ghostscript `tiffsep`). E4-02 patches `krilla` alone, behind mb-studio-render's `pdf` feature, which the Studio module turns on. `default-features = false`, `raster-images`. Timebox (S4): offering the change upstream is the owner's step; keep the fork if upstream has not taken the change by the end of E4, and review it at E6b. Return: when a krilla release can set overprint, bump the version, drop the patch and test the crate archive with `pdf` again (with `--all-features` once no fork is left). MIT OR Apache-2.0. |
| tiny-skia 0.11.4, usvg and resvg 0.45.1 | already in the Studio module (`Cargo.lock:1665`, `:1783`); resvg without `text` | E4-07, E4-17, E4-18. usvg has no fonts, so text in a placed SVG is not drawn, as today. |
| skrifa and read-fonts | today only through hayro in the PDF module (`Cargo.lock:1311`, `:1545`); the fork's parley brings read-fonts 0.47 (no skrifa with `std` alone), krilla 0.8.2 skrifa 0.42 and read-fonts 0.39 | The scene uses parley's (E4-12, E4-24); krilla subsets with its own. The duplicate is recorded by E4-03 until krilla moves up. |
| wuff 0.2.9 | already a dependency | WOFF and WOFF2 for the font store (E4-09) |
| rustybuzz 0.20.1, fontdue 0.9.4, font8x8 0.3.1, qrcode 0.14.1, barcoders 2 | already, for v5 | stay until C2; the scene uses v5's barcode encoders and font8x8 (E4-08, E4-11) and, as decision 3 settles, the npm-identical QR port (`project/qr.rs`) instead of `qrcode`'s own masks |
| mb-printer-core as a dev-dependency | `crates/mb-studio-render/Cargo.toml:124`, `crates/mb-studio-wasm/Cargo.toml:71`, `tools/convert-v5/Cargo.toml:54`, at `fb3c2e7` | moves to the commit that adds `raster::prepare` (E4-20) for E4-16 and E4-17; `scripts/check_printer_core_revision.py` checks it is on mb-printer-sdk's `main` |
| Ghostscript, poppler's tools, qpdf | not in the `makersbrain` or `web` shell (qpdf only on the host's PATH), not in the SDK's CI | E4-47 installs them with apt in the `rust-tests` job; local runs use `nix shell nixpkgs#ghostscript nixpkgs#poppler-utils nixpkgs#qpdf` (decision 13: the shared shell does not change) |
| Adobe NotDef | `https://github.com/adobe-fonts/adobe-notdef`, SIL Open Font License 1.1 | E4-37: the canvas's fallback face for characters a frame's fonts lack (decision 10), kept in `packages/studio-editor/assets/fonts/` with its licence and named in the third-party notices |
| A QR decoder, as a dev-dependency | for example `rqrr` | E4-22: every re-baselined QR code decodes from its dots (decision 3); its licence recorded in the inventory |
| S2 harness | mb-printer-sdk `spike/s2-text-layout` at `3398782` (`spikes/s2/textlayout/`, `spikes/s2/web/run.mjs`, `run-phone.mjs`, `phone-run.sh`), built on crates.io's parley 0.14.0 | E4-09's line fixture, E4-36, E4-40 |
| S2 soft hyphen evidence | mb-printer-sdk `spike/s2-soft-hyphen` at `ce49ea3` (`outputs/src/shy.rs`) | E4-01's tests |
| S4 spike | mb-printer-sdk `spike/s4-pdf-backend` at `064af98` (`spikes/s4/common/src/lib.rs`, with its `fsType` check, and `spikes/s4/with-krilla/`) | E4-02, E4-23, E4-24, E4-26 |
| S3 spike | mb-printer-sdk `spike/s3-wasm-size` | E4-03's ceilings |

## Appendix C: what E5, E6a and E7 need from E4

Each row is a contract E4 delivers; the later epic's stories build on it.

| Epic and story | Needs | Delivered by |
| --- | --- | --- |
| E5-11, E5-13, E5-14 | The RGBA raster for `renderPage` and PNG export | E4-18, E4-19 |
| E5-11 | One image decoder used by every backend, to which it adds WebP, GIF and EXIF orientation | E4-07 |
| E5-11, E5-20 | `Engine.export` with the vector PDF | E4-28 |
| E5-13 | `PrinterClient.prepare` for grey and RGBA pages; `print-image.ts` removed | E4-20, E4-21; E4-31 removes `print-image.ts`, so E5-13 need not |
| E5-15 | An SVG backend that writes a placed SVG as an `<image>` data URL or a re-serialised usvg tree, never inline markup; `data-mb` markers for QR and barcode groups; outlines by default, or kept text (decision 6) | E4-29, E4-30 |
| E5-19 | `layout::layout_frame` behind `measureText` | E4-10, E4-14 |
| E5-22 | The package attached with its `/Subtype` media type and a name ending `.mbs`, when the maker includes it (decision 5: off by default) | E4-27 |
| E5-30 | The scene, with spot roles kept, for the cut backend (1.1) | E4-04, E4-26 |
| E5 (all adapters) | Export notices | E4-24's `{ bytes, notices }` |
| E6a-04b, E6a-05 | The page scene and `renderPage` for any output | E4-04, E4-19 |
| E6a-04b | The krilla PDF for sRGB, grey and spots | E4-23 to E4-26 |
| E6a-04b | Mono by composition: the Studio module renders grey at the profile's dpi, mb-printer-wasm dithers, the Studio module writes the dots into the PDF, and the worker composes the two | E4-19 (`renderGreyPage`), E4-20 (`prepare`: E6a-04b need not add it), E4-25 (`writeMonoPdf`), E4-21 |
| E6a-04b | `rasterHint` areas: the grey render returns each image area whose hint differs, and applies `invert` | E4-17, with areas from the first version |
| E6a-01, E6a-09 | `/ViewerPreferences /PrintScaling /None` if E6a-01 asks; the PDF backend precached | E4-23; E4-28 |
| E6a-09, E6a-10 | `Engine.export` pdf with pages, records, copies, progress and cancellation | E4-28 |
| E7 (Appendix B) | `renderPage` through a profile, also a modified copy not in the document | E4-19 |
| E7 | Page thumbnails | E4-19, E4-33 |
| E7-09 | The grey conversion, in TypeScript, with a shared test vector | E4-19 (v5's `rec709_luma`; `fixtures/grey-vector.json`, shipped in `@makersbrain/studio-sdk`; `greyOf` in mb-studio's `engine/grey.ts`) |
| E7-18 | A thermal proof raster equal to the plan's packed page byte for byte | E4-21 |
| E7 | Export progress and cancellation | E4-28 |
| E7 | Spot channels per profile | E4-18, E4-26 |
| E7 | The 100-page PDF in 30 s | E4-28, E4-45 |
| E7's export dialog | The SVG text option, outlines by default (decision 6); the PDF's "Include the Studio design", off by default, with its disabled reason and data note (decision 5) | E4-30, E4-27 |

## Appendix D: where the plan and other documents disagree with the code

### D.1 The plan

| # | The plan says | The code |
| --- | --- | --- |
| P1 | Phase 4: "Move dithering to `mb-printer-core`"; 3.2: `raster/` is "the only place it happens". | The editor's path moves (E4-20, E4-21), but the copy in mb-studio-render stays until C2: v5's `render_with_limits` dithers inside the Studio module (`src/v5/render.rs:114-122`), mb-printer-cli renders v5 with `mb_studio_render::v5::raster::Dither` (`src/raster.rs:4-51`, `Cargo.toml:41` at `c36e0f2`), and the agent and cloud take v5 and v4 documents (E3-06). `tests/dither_copies.rs` keeps the two equal until then (decision 12). |
| P2 | Phase 4: "Delete `svg-export.ts` and `text-runs-svg.ts`". | `svg-export.ts` goes (E4-31). `text-runs-svg.ts`'s only export, `runsDrawing`, is the drawing of the cloud's v4 downgrade (`engine/sdk-document.ts:271` in `downgradeSdkDocument`, used by `cloud.ts:144`, `:190` and `local-api.ts:334`), which E3-06 moves to `output/print/v4-downgrade.ts` (not there yet: E3-06's mb-studio half has not landed) and C2 deletes. E4-35 deletes it (decision 2): the cloud's drawing then comes from the engine's glyph paths, and the agent gets native v5 text per line piece. |
| P3 | Phase 4 names two TypeScript paths. | Three more draw outputs in TypeScript: `ui/canvas/print-image.ts` (the print shop PNG, text through a `foreignObject`, `App.svelte:417-427`), `output/print/batch-pdf.ts` (pdf-lib merging chunks of 100 pages, `BatchPanel.svelte:227`, Sheets `Review.svelte:233`) and the mapping preview's use of `exportSvg` (`DataMapping.svelte:89`). E4-31 and E4-32 take them. |
| P4 | 3.2: thermal output stays byte-identical "for every element that is not text", and the outline-text "fixtures are re-baselined once". | The thermal records are records of v5 (`fixtures/v6/converted/README.md`: they "never change, because they record v5"; `records.json` holds v5 documents rendered by v5, `tests/thermal_plan.rs`), and v5 does not change in E4. E4 leaves them and adds scene records ("Thermal records"). Besides outline text, the scene differs from v5 for unfitted QR codes, shapes v5 draws through an SVG at 96 dpi (`v5/resources.rs:103-150`, `project/drawing.rs:441-444`), `cover` images (`project.rs:628-632`) and rounded crops (`:1270-1279`), which decision 3 re-baselines with outline text, and gradients and patterns, which v5's drawings lay out otherwise than the canvas (`project/drawing.rs:443-485`), which decision 17 adds. |
| P5 | 3.2: the PDF backend supports "output intents (section 4)". | S4: PDF/X and print output intents wait for E9; E4 writes sRGB and grey. |
| P6 | 3.2: "The render package is large because of fonts, hayro and resvg." | S3 measured hayro at 59 % of the module after brotli, and hayro is now its own lazily loaded module (`mb_studio_pdf`, `scripts/build_wasm_packages.sh:108`; `CHANGELOG.md:158-161`); no font is compiled in except `font8x8` (W7). |
| P7 | 10.6: X2 is measured "at 4x CPU throttling in desktop Chromium". | S3 found that CDP throttling slows only the page's main thread; workers run at full speed. The 100-page PDF runs in the worker, so a "4x" worker timing is a 1x timing. E4-28 measures on the page at 4x and gives the worker its own unthrottled budget. |
| P8 | Handoff `:2395`: "E4 owns the page thumbnails". | No code draws a thumbnail: the package writer accepts one (`writer.ts:105-106`), only tests call it, and E3-29 and E3-35 are not built. E4-33 waits for them. |
| P9 | 3.3: `renderPage(document, page, { dpi, profile, record })`. | `RenderOptions.profile` is an id only (`engine.ts:299-315`); E7 needs an `OutputProfile` too. E4-19. |
| P10 | Plan 9: "No mb-studio-render release ships text layout to crate users until then." | mb-studio-render is never published (`publish = false`, `Cargo.toml:13-15`; `release.yml:1-5`); releases attach its `.crate`, and CI and the release test the unpacked archive with `--all-features` (`ci.yml:154-164`, `release.yml:65-74`). Since `cargo package` drops `[patch]`, that archive resolves crates.io's parley and krilla, which lack the forks' changes. E4-01 and E4-02 (decision 8, option (a)). |
| P11 | E3-46 keeps the goldens and their records "as the v6 corpus that E3-01, E3-02 and E4 test against". | 113 of the 397 E2-02 records name documents with no v6 form (render goldens, two `thermal-plan` labels, seven derived documents); E4-16 compares the 284 others and leaves those to `thermal_plan.rs` on v5. |

### D.2 The SDK documents and code comments

| # | The document says | The code |
| --- | --- | --- |
| S1 | mb-printer-sdk `docs/printer-client-api.md:51`: `prepare(pages, raster_json)` wraps `raster::prepare`. | Neither exists: mb-printer-wasm has 11 exports (`src/wasm/bindings.rs`: `printerCapabilities` `:702` to `executePlan` `:852`), none of them `prepare`, and mb-printer-core has no `raster::prepare`, `RgbaRaster` or `PrinterPage`. E4-20. |
| S2 | `docs/printer-client-api.md:288` puts `executePlan` "near line 670". | It is at `bindings.rs:852`. E4-20 fixes the line. |
| S3 | The schema's `builtin` font description (`studio-v6.schema.json:700-701`): "font8x8 in mb-printer-core". | Since the split it is in mb-studio-render (`src/v5/render.rs:8`, `v5/render/runs.rs:16`). E4-46. |
| S4 | S2 follow-up 5: fix the run spans' `display: flex` rule on `main`. | Fixed (`02893e1`, "fix(canvas): keep styled text runs on one line"; `ElementLayer.svelte:446-473`). |
| S5 | S2, "How E4 depends on it": a `[patch.crates-io]` pin to the #999 commit; its line counts come from crates.io's parley 0.14.0. | Superseded by the decision of 2026-12-28 and the fork at `29fd529`, which is 0.14.0 plus about 30 commits as well as #999 and the fix, so E4-09 records S2's lines as a diff. |
| S6 | `docs/engine-api.md:71`: `renderPage` wraps `scene` and `backend::raster`, "`v5::render::render_with_limits` until E4". | Today it expands the 1-bit v5 render to black and white RGBA (`crates/mb-studio-wasm/src/v6.rs:575-626`). E4-19. |
| S7 | v5 draws a line along its box's diagonal (`render.rs:903-911`, `:1230-1255`); the projection's drawing puts it at mid-height (`drawing.rs:335-340`). | Since E3-52 the projection writes every v6 line across the middle of its box (`line_box`), and the converter and the editor read a v5 line as its diagonal in a box of no height (`printed_line`, `diagonalLine`); amended by decision 4, the editor writes every line it edits with a box of no height. The scene draws every v6 line through the middle (decision 4, changed on 2026-12-29). |
| S8 | The krilla fork's commit message: `Surface::set_overprint(fill, stroke)`. | The method is `push_overprint`, ended with `pop` (`surface.rs` in `cff03cf`). The upstream offer corrects the message (E4-02). |
| S9 | The schema multiplies opacity down the chain of groups (`studio-v6.md:137`), as v5 does (`render.rs:845-869`). | The canvas does not draw groups (`ElementLayer.svelte:68`) and gives each element its own opacity only (`element-style.ts:56`). E4-49. |
| S10 | `engine/worker-sdk.ts:402-407`: "E4 adds `measureText` there", to the warm-up. | E4-15 adds it; `measureText` is inline only (`engine.ts:641`, `:646`). |

### D.3 The prototype

| # | The prototype | The code |
| --- | --- | --- |
| R1 | The SVG format offers "Text": "Keep as text" or "Convert to outlines" (`single-inspector.html`, the `svg` format entry). | `ExportRequest` has no such field (`engine.ts:336-363`). E4-30 adds `svgText`. |

## Questions for the product owner

Each question has a recommended answer and the reason for it.

1. **Does E4 build the engine-driven text editor, or accept the line jump
   (S2 follow-up 4)?** With engine lines on the canvas (E4-37), typing still
   happens in a `contenteditable` that breaks lines its own way, so lines
   jump when editing starts and ends (S2: 8 of 120 wrapping frames).
   Recommended: build it in E4 (E4-40 to E4-44 and E4-48, about 9 to 15
   days), after the mid-range phone run (E4-36) and the input spike
   (E4-40), with the scope E4-40 sets: IME composition and its candidate
   window, autocorrect where the proxy receives it, and auto-height while
   typing in scope; shrink-to-fit searching its scale when typing pauses
   as the fallback; editing text set along a path deferred to 1.1. If the
   phone misses the keystroke budget with the proxy, or the spike finds no
   reliable IME on Android, 1.0 ships with the jump (E4-37 alone) and the
   editor moves to 1.1. Reason: InDesign, Illustrator, Affinity, Figma and
   Canva all edit on the final layout, and a frame that reflows on every
   click into it undermines the "what you see prints" promise E4 exists
   for; the browser's editor cannot be made to break like parley.
2. **Do the local agent and the cloud print the engine's lines (E4-35)?**
   Until C2 they take v5 and v4 documents (E3-06), so after E4-22 a label
   with outline text would print with the old v5 lines through the agent
   and the old TypeScript lines through the cloud, and with the engine's
   lines through Bluetooth, USB and serial. Recommended: yes, draw each
   outline text frame for those routes as an SVG of the engine's glyph
   paths at the printer's dots (M). Reason: the decision of 2026-12-28 that
   the print matches the canvas everywhere; it also lets E4 delete
   `text-runs-svg.ts`.
3. **Which differences between v5 and the scene join the one re-baseline
   (E4-07, E4-08, E4-17, E4-22)?** The plan keeps everything but outline
   text byte-identical. Checked on the corpus, these differ, each to be
   listed with its records in `rebaseline-e4.json`:
   - (a) QR codes not fitted to dots: the npm-identical matrix the canvas
     shows changes the `common` and `elements` goldens (`example-label`
     and `product-label` match). Avoidable by keeping the `qrcode` crate's
     matrix for thermal output, which prints other modules than the canvas
     shows.
   - (c) Shapes v5 prints through an SVG at 96 dpi, scaled by nearest
     neighbour: 26 drawings in 5 goldens (`common` 1, `elements` 3,
     `groups` 1, `shapes-drawn` 20, `text` 1). Fitted QR codes are already
     drawn in dots and do not change. Avoidable only by emulating 96 dpi and
     nearest-neighbour scaling in the dots backend. A placed SVG is printed the
     same way: v5 rasterises it at its own size in CSS pixels, 96 dpi, and
     scales it by nearest neighbour (`v5/resources.rs`, `decode_svg`), while the
     scene keeps it as vectors (E4-07), so the placed SVGs of `common` (2) and
     `elements` (1) change too.
   - (e) `cover` images: v5 stretches them (`project.rs:628-632`); the
     `images` golden has one. Avoidable by stretching in dots only, unlike
     the canvas.
   - (f) Crops: `crop_axis` rounds to whole source pixels
     (`project.rs:1270-1279`), so `image-crop-small` (a 7.5 pixel offset)
     changes. Avoidable by rounding in dots only.
   - (g) Group opacity: no change if question 9 multiplies, as v5 does.
   - No record changes for (b), a 3D box's face opacity (decided in E1
     P14; the two boxes of `shapes-drawn` are at opacity 1000), or for
     (d), image transparency (the dots backend composites with v5's
     integer rule, which gives v5's grey over white, and no corpus image
     covers ink).

   Recommended: accept (a), (c), (e) and (f) in the one re-baseline, with
   outline text. Reason: avoiding them means printing other QR modules,
   coarser shapes and other crops than the canvas shows, against the
   decision that the print matches the canvas everywhere; they touch seven
   goldens (`common`, `elements`, `groups`, `shapes-drawn`, `text`,
   `images`, `image-crop-small`) and the plan records that print them.
4. **What does a line whose stored box has a height mean in the scene
   (E4-05)?** v5 prints a native line along its box's diagonal, and its
   drawing of a dashed or round-capped line at mid-height. Since E3-52 the
   projection writes every v6 line across the middle of its box
   (`project/drawing.rs` `line_box`), the canvas draws every line there
   (`--mb-middle`), and the diagonal is read only from v5 and stored v4
   files, by the editor (`readLine`, `diagonalLine`) and the converter
   (`printed_line`), each into a box of no height. Recommended on
   2026-12-28: the scene follows E3-52 exactly (a solid, butt-capped line is
   its box's diagonal; any other line runs through the middle of its box),
   and the schema's description of `line` says so. That took E3-52's
   reading of v5 files for a reading of v6. Corrected on 2026-12-29
   (decision 4): every v6 line is the segment through the middle of its box,
   whatever its cap, dash or height. Reason: every unedited file keeps its
   bytes, and every line prints where the canvas shows it, only if the scene
   draws what the projection and the canvas draw.
5. **Which PDFs carry the Studio package, and do they claim PDF/A-3b
   (E4-27)?** Recommended: every PDF exported from a `pdf` output or from
   Export PDF carries it, unless the maker turns it off in E7's export
   dialog; system print, label sheet and thermal PDFs do not. A PDF claims
   PDF/A-3b when krilla's validation passes, and only such a PDF has `/AF`
   and the `Source` relationship (krilla writes them only for PDF 2.0 and
   PDF/A-3), which E5-22 does not need. Reason: plan 3.2 wants a PDF that
   reopens with full editing, and E5-22 depends on it; a print PDF is
   thrown away and would only grow by the package's size.
6. **Does an SVG keep its text by default, and which fonts does it embed
   (E4-30)?** Recommended: keep as text by default, with the family names
   kept, embedding a subset `@font-face` only for fonts whose usage bits
   allow editing, installable (0) or editable (8); preview and print (4)
   and restricted (2) fonts are drawn as outlines with the notice. A PDF,
   which is not edited, also embeds preview and print fonts (E4-24).
   Reason: the prototype lists "Keep as text" first and calls the format
   "Editable vector files", and `fsType` 4 allows embedding only in a
   document that is viewed and printed, not edited.
7. **What are the renderer's limits (E1 question 10)?** Recommended: X3 for
   the document (200 pages, 1,000 records per job); no limit on pages per
   call for exports and prints, which E4 writes one page at a time; at most
   50 megapixels per decoded image; and 128 MiB per rendered page as today
   (`crates/mb-studio-wasm/src/v6.rs:594-600`, about an A4 page at 590 DPI),
   each lowered if E4-45 finds the phone cannot hold them. Reason: E1
   decided that the renderer's limits follow in E4, measured against X2,
   and v5's 25 megapixels per image and 100 pages per call (`limits.rs:47-50`)
   refuse files that X3 accepts.
8. **What does an SDK release attach while a fork is patched in (E4-01,
   E4-02)?** `cargo package` drops `[patch]`, so the attached `.crate`, and
   the archive tests of CI and the release, build against crates.io's
   parley 0.14.0 and krilla 0.8.2, without #999, the fix or
   `push_overprint`. Recommended: (a) keep attaching the `.crate`, test it
   without `text-layout` and `pdf`, leave out the files only those
   features compile, and say in the release notes that the attached crate
   has no text layout or PDF export until the forks are gone. Reason:
   crate users keep a crate that builds and passes its tests, with the v5
   and import paths they have today, as plan 9's rule asks; the npm
   packages, built in the workspace, carry the forks. (b), attaching no
   `.crate`, would take those paths away.
9. **How does opacity combine through groups (E4-04, E4-23, E4-49)?**
   Recommended: multiply, as the schema (`studio-v6.md:137`) and v5 do:
   each item is drawn with its own opacity times its groups', and no
   backend composites a group in isolation; the canvas does the same
   (E4-49). Reason: the thermal print already works this way, so the
   `groups` golden keeps its bytes. Isolated groups, as many design tools
   draw them, would make the PDF and the canvas differ from the thermal
   print where children overlap, and would change the schema's rule.
10. **What shows for a character the frame's fonts do not have?** The
    engine draws the face's `.notdef`, with no fallback across fonts
    (E4-09); the canvas today falls back to a browser font, so the screen
    shows letters where the print shows boxes. Recommended: the canvas
    draws `.notdef` too, through a small fallback face last in each frame's
    font list (E4-37), and the text inspector says "Some characters in
    this text are not in {font}." Reason: it is exactly the mismatch
    between canvas and print that E4 removes, and the notice tells the
    maker why.
11. **Which scripts does 1.0 lay out?** parley's `complex-scripts` feature
    adds dictionary breaking for CJK, Thai, Khmer, Lao and Myanmar, at a
    cost in module size. Recommended: 1.0 supports Latin, Greek and
    Cyrillic, with `complex-scripts` off; CJK text breaks between
    characters, right-to-left text is laid out by parley but not tested,
    and the user guide says so (E4-46). Reason: S2 tested one Latin
    family, D2's makers write in European languages first, and the module
    is near S3's trigger.
12. **Does E4 delete the v5 dithering copy?** E2 kept the copy "on both
    sides until phase 4", with a test that the two give the same bits (E2
    stories `:221-231`). Recommended: no, it is out of scope for E4 and
    goes with v5 in C2. Reason: mb-printer-cli dithers with
    `mb_studio_render::v5::raster::Dither` (`src/raster.rs:4-51`) and v5's
    renderer dithers inside the Studio module; removing the copy means
    moving the CLI to mb-printer-core and v5 to grey output, which is C2's
    work. The equality test stays until then.
13. **May E4-47 add the PDF tools to the shared `makersbrain` dev shell?**
    Ghostscript, poppler's tools and qpdf are not in the shell, and E4's
    PDF criteria need them. Recommended: yes, add `ghostscript`,
    `poppler_utils` and `qpdf` to the `makersbrain` shell. Reason: every
    tool runs in a dev shell, and the shell is shared, so the change is the
    owner's to allow; the SDK's CI job is ours and gets them either way.
14. **Does `shrink-to-fit` ever wrap (E4-10, E4-40, E4-42)?** E4-40's record
    typed into `body-shrink`, a frame that shrinks and wraps, built with a
    flag of the spike's harness, and E4-10's task 6 spoke of "a frame that
    wraps". v6 has no such field, and v5, the canvas, the cloud's drawing,
    S2 and E4-35's agent route all shrink without wrapping, one line per
    paragraph. Recommended by E4-10's review: keep it unwrapped, and treat
    a shrink that wraps as a possible later `overflow` value.
15. **Does E4-10's search start from a closed-form probe?** The bisection
    takes at most 11 layouts: 50 paragraphs of 5,000 words shrink into A6
    in 29 ms, the same words as one 33,000-character paragraph in 65 ms,
    and label-0 in 136 µs. A closed-form first probe cuts a one-line
    frame's layouts to about three, but cannot keep both the bound and the
    exact answer when the estimate misses. Recommended by E4-10's review:
    not now; revisit if E4-14's or E4-32's timings show the search.
16. **Does shrink-to-fit fit a story's line boxes or its size in the
    frame's height (E4-10)?** E4-10 fitted the line boxes, as v5's text
    with runs does (`runs.rs`). v5's text without runs, which is how
    single-style text prints, and the canvas, for every text, fit the size
    (`text_embedded`, `text-fit.ts`). With Studio's line height of 1200, a
    one-line label bound by its height would print and show up to 17 %
    smaller after E4-22 and E4-37, and no corpus record would show it.
    Recommended by E4-10's review: the line boxes, recording the change.
17. **Do gradients and patterns print as the canvas lays them out (E4-06,
    E4-22)?** Today's print reads every kind as SVG in the box's unit
    square (`project/drawing.rs:443-485`, mb-studio's
    `engine/thermal-svg.ts:73-77`):
    - angle 0 runs left to right;
    - a radial gradient is the inscribed ellipse;
    - diagonal stripes run "/" every 0.71 of the tile;
    - grid lines lie along each tile's top and left edges, from its
      top-left corner;
    - dots have a radius of 0.12 of the tile.

    The canvas reads every kind but a path as CSS (`element-style.ts:181-199`):
    - 0 points up;
    - a radial gradient reaches the farthest corner;
    - stripes run "\" every 0.6 of the tile;
    - grid lines are counted from the bottom-left corner;
    - a dot is at least a CSS pixel in radius.

    E4-06's scene follows the canvas. In the corpus only `shapes-drawn`'s
    elements 0 to 4 are affected, on records already re-baselined for 96 dpi
    drawings. Recommended by E4-06's review: print as the scene lays them
    out from E4-22, recorded as a cause of its own (`paint-layout`), with
    mb-printer-cli's v5 path unchanged until C2.
18. **What does a gradient's `angle` mean (E4-06, E4-29, E5-18, E5-28)?**
    The schema says only "Linear gradients only."
    - The canvas reads it for shapes as CSS: 0 points up, and a radial
      gradient runs from the centre to the farthest corner.
    - It reads it for paths in SVG's `objectBoundingBox` unit square: 0
      points right, the angle is sheared in a box that is not square, and a
      radial gradient is the inscribed ellipse.
    - mb-studio's SVG export reads every kind the second way
      (`formats/svg-export.ts:314-326`).

    Recommended by E4-06's review: keep both readings, since changing either
    would move existing designs, and describe both in the schema so that
    importers and the SVG export map angles by the element type.
19. **Where does E4-11's fourth task go, and how does a story that mixes
    the bitmap face with an outline face print and show (E4-11, E4-12,
    E4-17, E4-22, E4-37)?** The task lays such a story out with parley,
    each bitmap run an inline box of its cells, and needs E4-12's glyph
    runs, built in parallel. Its note "no corpus file does" is wrong: the
    `text` golden's stories `runs` and `runs-shared-face` and the
    `resources` golden's `shared-face` mix the faces, and E4-12's
    criterion names two of them, which E4-12 checks with the bitmap runs
    set in the outline face. Until the task is done, those goldens cannot
    print through the scene (E4-17, E4-22). v5 prints them with its own
    run code; the canvas draws every run in a browser font. Options: (a) a
    new story after E4-12 and before E4-17; (b) fold it into E4-12; (c) a
    second E4-11 pull request after E4-12. Recommended by E4-11's author:
    (a).
20. **At which dpi is the bitmap face laid out in a scene whose profile has
    none (E4-11, E4-19, E4-23)?** A `pdf`, `page-print`, `label-sheet` or
    `cut` profile may leave out its dpi, and the face's sizes and line
    breaks depend on it. E4-11 refuses such a page with
    `scene.bitmap_no_dpi` unless the caller passes `SceneOptions::dpi`.
    Options: (a) keep the refusal, and have E4-19 and E4-23 pass the dpi of
    the profile whose print the PDF should match; (b) fall back to the
    document's first profile that has a dpi; (c) a fixed default such as
    203. Recommended by E4-11's author: (a).
21. **Does a line feed in text in the bitmap face without runs start a new
    line (E4-11, E4-22, E4-37)?** v5 prints it on its line: an empty cell
    when the frame does not wrap, white space between words when it wraps
    (`v5/render.rs`, `text` and `wrap`), and E4-11 keeps that rule
    (`src/bitmap.rs`, `plain`). The canvas (`white-space: pre` or
    `pre-wrap`), the schema ("A line feed separates paragraphs"), template
    evaluation, the runs path in v5 and E4-11, E4-09's outline layout and
    InDesign, Illustrator, Affinity, Figma and Canva all break the line
    there. No corpus document has the case. Options: (A) keep v5's rule:
    labels stay byte-identical, and from E4-37 the canvas shows the line
    feed as the print does; (B) a deliberate, listed break, as E3-11's: a
    line feed starts a paragraph in bitmap text too, which changes the
    print of any user label with such text when the print moves to the
    scene. Recommended by E4-11's review: (B).
22. **With an inset, which box clips a text frame (E4-10, E4-11, E4-12,
    E4-37)?** E4-11 clips text in the bitmap face at the content box, the
    frame's box less its inset (`BitmapText::clip`); E4-10 and E4-12 clip
    outline text at the frame's box (`FrameLayout::clipped`, the group's
    `Clip::Rect`). They differ only with an inset, which the projection
    refuses. Recommended by E4-11's review: the frame's box for both.
23. **How do the clusters of `measureText`'s editor table cross into
    JavaScript (E4-14, E4-15, E4-41)?** E4-14 returns the table in the
    JSON, a line and a cluster each as an object (`{start, end, line, x,
    advance, flags}`). Its review measured, on S2's keystroke set at 4x in
    Chrome for Testing 147, a keystroke with the JSON going from 1.64 to
    1.85 ms at the median to 2.87 to 2.93 ms, its p95 from about 2.1 to
    3.3 to 3.7 ms, and the result from 2.4 KB to 55 KB; E4-40's spike,
    which wrote one `f32` buffer, measured 0.1 ms. The editor asks for the
    table on every keystroke. Options: (a) keep the objects; (b) the
    clusters as a flat array of numbers in the JSON; (c) a typed array
    beside the JSON; (d) the table only for the edited paragraph or the
    visible lines. Recommended by E4-14's review: decide, before E4-15
    pins the TypeScript types, whether the clusters become a flat numeric
    array.
24. **Does E4-24's `pdftotext` criterion cover text in the bitmap face?**
    E4-24's first criterion says "`pdftotext` of each corpus PDF gives its
    stories' text in order". Text in the built-in bitmap face (the label
    printer's 8x8 font) is drawn in a vector PDF as rectangles of dots
    (E4-11, E4-23), so it gives no text. So does every barcode's
    human-readable line, which E4-08 sets in that face. The record of
    decisions 19 and 20 left this open, to be settled before E4-24 started.
    It was not. E4-24's pull request limits the criterion to text in
    outline faces, and its review recommends accepting that, with a later
    story for invisible text (render mode 3) over the dots. The options
    were:
    - (a) accept the narrowing as an amendment, with a follow-up story for
      invisible text over bitmap runs;
    - (b) require invisible text over bitmap runs inside E4-24 now;
    - (c) accept the narrowing with no follow-up.

## Decisions on the open questions

On 2026-12-28 the product owner had an agent take the thirteen questions on
their behalf. Questions 1, 3, 4, 7, 9, 10, 11 and 12 were accepted as
recommended, with the conditions below; question 8 was taken as an
engineering decision; questions 2, 5, 6 and 13 were changed. Each answer is
now the decision, and the stories it touches are amended.

On 2026-12-29 an agent took questions 14 to 16, raised by E4-10's review
(mb-studio-sdk #39), on the owner's behalf: 14 and 15 were accepted as
recommended, and 16 was changed. On 2026-12-29 an agent also took questions 17
and 18, raised by E4-06's review (mb-studio-sdk #41), on the owner's behalf:
both were accepted as recommended, 17 with conditions and a new story, E4-50,
and 18 widened to the radial gradient and the pattern.

On 2026-12-29 an agent also took questions 19 and 20, raised by E4-11's
pull request (mb-studio-sdk #43), on the owner's behalf: 19 was accepted as
recommended, with a condition for the canvas and a new story, E4-51, and 20
was changed.

On 2026-12-29 an agent also took questions 21 and 22, raised by E4-11's
review (mb-studio-sdk #43), on the owner's behalf: both were accepted as
recommended, 21 with conditions for the agent and cloud routes and a cause
of its own in the re-baseline.

On 2026-12-29 an agent also took question 23, raised by E4-14's review
(mb-studio-sdk #45), on the owner's behalf: accepted, the clusters
becoming a typed array beside the JSON rather than a JSON array.

The same day an agent took question 24, raised by E4-24's pull request and
its review: accepted as recommended, with a new story, E4-52.

1. **The engine-driven text editor (E4-36, E4-37, E4-40 to E4-45, E4-48).**
   Decided: build E4-40 to E4-44 and E4-48 in E4, gated by E4-36 and E4-40.
   Reason: every design tool the editor follows edits on the final layout, and
   the line jump undermines what E4 is for. Conditions: E4-22 and E4-37 ship
   without waiting for the editor stories. The fallback is per browser: the
   DOM editor stays in 1.0 anyway, for text on a path, and a browser where
   E4-40 finds IME or autocorrect unreliable keeps it, with the line jump, and
   the record says so. If the mid-range phone misses the keystroke budget with
   the input proxy, the whole editor moves to 1.1. Gboard sends ordinary Latin
   words through composition, so E4-48 is the Android gate for Latin too; a
   failure that affects only CJK IMEs does not block, because CJK is not a 1.0
   script. E4-44 is a gate: on each browser, the engine editor replaces the
   DOM editor only after the screen reader check passes there. Time box: if
   E4-41 to E4-44 and E4-48 pass 15 developer days without meeting their
   criteria, the editor moves to 1.1.
2. **The agent and the cloud print the engine's lines (E4-35).** Decided: yes,
   with a different mechanism on the agent route. Agent (v5): each line piece
   from E4-14 becomes its own native v5 text element at the engine's x and
   baseline, with `no-wrap`, the engine's shrink scale applied to the sizes,
   and the hyphen character at soft-hyphen breaks; a justified line may be
   split at its spaces. Reason: v5 pastes an SVG resource as an opaque white
   rectangle (`decode_svg` fills white, `v5/resources.rs:131`; `paste_scaled`
   sets every pixel, `v5/render.rs:1210-1225`), which would erase what lies
   under the frame and lose white text, while v5 has `NoWrap`
   (`v5/document.rs:323`) and splits paragraphs at line feeds
   (`render.rs:1489`). Cloud (v4): an SVG drawing of the outlines, black as
   today, built from the engine's glyph paths; `text-runs-svg.ts` is deleted.
   Conditions: E4-35's emulator check compares the number of lines, each
   line's text and each baseline to within one dot; differences in glyph dots
   are recorded, not failed. E4-35 stays M.
3. **The re-baseline (E4-07, E4-08, E4-16, E4-17, E4-22, E4-46).** Decided:
   (a), (c), (e) and (f) join the one re-baseline with outline text; (c)
   includes the placed SVGs of `common` and `elements`, which E4-07 keeps as
   vectors; under decision 9, (g) changes no record. Reason: avoiding them
   prints other QR modules, coarser shapes and other crops than the canvas
   shows. Conditions: every re-baselined QR code decodes to its data from its
   printed dots at the profile's dpi, with a decoder as a dev-dependency
   (E4-22). The dots backend draws scene paths without anti-aliasing, as v5
   draws native shapes, and glyphs keep their coverage (E4-17). E4-46's guide
   and the release notes name all four causes.
4. **A line whose stored box has a height (E4-05, E3-52).** Changed on
   2026-12-29 by an owner decision taken by an agent: every v6 line is the
   segment through the middle of its box, whatever its cap, dash or height,
   in the scene as in the projection (`line_box`) and on the canvas. The
   schema's `line` description says so, and that writers write a line in a
   box of no height. v5's diagonal is read only where v5 becomes v6 or the
   editor's model: the converter (`printed_line`) and the editor's reader of
   v5 and stored v4 files (`readLine`, `diagonalLine`), each of which writes
   a box of no height along it. Reason: the projection and the canvas already
   draw every v6 line through the middle, so the print matches the canvas and
   no file or record changes; no v6 writer writes a height that means a
   diagonal (v6 is unreleased, and the converter has written native lines
   flat since E3-52); a line's cap or dash must not move it; and a writer
   that makes a line's box as tall as its outline, as `pptx_to_label.py`
   does, gets a level line. The decision of 2026-12-28 read a solid,
   butt-capped line in a box with a height as its diagonal, taking E3-52's
   reading of v5 files for v6. Conditions: E3-52 stays amended so that the
   editor writes every line it edits with a box of no height, drawn lines
   (dashed or round-capped) included (`e3-editor-v6.md`, E3-52 task 5); a
   test holds the scene's segment to the middle of the box the projection
   writes (E4-05), and the print of a solid line in a tall box to the
   projection's dots (E4-17).
5. **The Studio package in a PDF (E4-27, E5-20, E7-13a).** Changed: "Include
   the Studio design" is an option on Export PDF and on `pdf` outputs, off by
   default; system print, label sheet and thermal PDFs never carry it;
   PDF/A-3b is claimed only when krilla's validation passes. Reason: the
   package carries full font files and every data record, so it must not be
   attached by default. Conditions: the option is disabled, with its reason,
   when the design uses a font whose usage bits are not 0 or 8, or that sets
   bit 9. When it is ticked and the design has data records, the dialog says
   the PDF includes the design, its data and its fonts. E4-27 confirms that
   krilla writes the sRGB output intent PDF/A needs, which is not E9's PDF/X
   intent. The strings are in E4-27's and E7-13a's English copy.
6. **Text in SVG (E4-30, E5-15).** Changed: SVG export defaults to "Convert to
   outlines", and "Keep as text" is the other choice. Reason: cutting and
   engraving software asks for outlines. Condition: "Keep as text" embeds a
   subset `@font-face` only for fonts whose usage bits are 0 or 8 and that set
   neither bit 8 (no subsetting) nor bit 9 (bitmap only); other fonts become
   outlines, with E4-24's notice.
7. **The renderer's limits (E4-19, E4-28, E4-45).** Decided: 200 pages per
   document, no per-call page limit, 50 megapixels per decoded image and 128
   MiB per rendered page, each lowered if E4-45 finds the phone cannot hold
   it. Reason: E1 left the renderer's limits to E4, measured against X2, and
   v5's refuse files X3 accepts. Conditions: the job limit is the one the code
   counts, 1,000 labels including copies (`output/print/quantities.ts:3`),
   counting each page of a multi-page design (E3-37), and the engine enforces
   it with a typed error. The editor checks the 50-megapixel limit when an
   image is placed. The decoded-image cache is bounded in bytes. E4-45 records
   peak memory with a 50-megapixel image on the phone; if that fails, the
   limit returns to 25 megapixels.
8. **The crate archive while a fork is patched in (E4-01, E4-02).** Decided,
   as an engineering decision: (a), test the attached `.crate` without
   `text-layout` and `pdf` and say so in the release notes. Reason: crate
   users keep a crate that builds and passes its tests, with the v5 and import
   paths they have today. Conditions: mb-printer-cli takes mb-studio-render by
   path with `v5` and `import-pdf`, where the workspace `[patch]` does not
   apply, so it keeps `text-layout` and `pdf` off, or adds the same patch. A
   crate user who turns on either feature in the attached crate gets a message
   naming the fork, not an API error.
9. **Opacity through groups (E4-04, E4-23, E4-49).** Decided: multiply, as E1
   question 11 (S8) had already settled. Reason: the schema and the thermal
   print already work this way. The question's framing is corrected: isolated
   groups would apply to every backend, the dots one included, not make the
   PDF and the canvas differ from the thermal print. Follow-up: a story that
   adds group opacity to the editor first switches every backend and the
   canvas to isolated group compositing, in one change.
10. **A character the frame's fonts lack (E4-09, E4-14, E4-37).** Decided: the
    canvas draws `.notdef` through Adobe NotDef (SIL Open Font License), and
    the text inspector says "Some characters in this text are not in {font}."
    Reason: it removes a mismatch between canvas and print, and the notice
    says why. Conditions: a missing character is its own piece in E4-14's
    pieces, and the font's licence is recorded.
11. **Scripts in 1.0 (E4-01, E4-09, E4-46, E4-48).** Decided: Latin, Greek and
    Cyrillic, with `complex-scripts` off, and the guide says so. Reason: S2
    tested one Latin family, D2's makers write in European languages first,
    and the module is near S3's trigger.
12. **The v5 dithering copy (Appendix A).** Decided: it stays until C2, and
    `tests/dither_copies.rs` stays. Reason: mb-printer-cli and v5's renderer
    still dither with it, and moving them is C2's work.
13. **The PDF tools (E4-47).** Changed: no change to the shared dev shell.
    Reason: CI is ours and installs the tools with apt, and a local run needs
    nothing permanent. Conditions: for local runs, E4-47 names `nix shell
    nixpkgs#ghostscript nixpkgs#poppler-utils nixpkgs#qpdf -c ...`; if `nix
    shell` is refused, the PDF tests run in CI only. The owner may ask for the
    shell change later.
14. **`shrink-to-fit` never wraps (E4-10, E4-40, E4-42).** Decided: as
    recommended. A shrink-to-fit frame lays out one line per paragraph and
    scales every run's size alike until its lines fit. A shrink that wraps,
    as slide tools' "shrink text on overflow", is not in 1.0; if makers ask
    for it, a later schema version adds it as a new `overflow` value, with
    its own story, and `shrink-to-fit` keeps its meaning. Reason: every
    path that prints or shows shrink-to-fit today keeps the lines as typed,
    so wrapping would change every label that shrinks for its width (24 of
    S2's 45 shrink-to-fit frames); and a new value is additive where a new
    meaning for this one would change files silently. Condition: E4-10's
    fixed scale stays, for frames whose search misses the keystroke budget,
    such as a story of many paragraphs.
15. **No closed-form first probe in E4-10's search.** Decided: as
    recommended. The search stays a bisection, exact in at most 11
    layouts; the 5,000-word acceptance is the story in 50 paragraphs, and
    the same words as one unwrapped line are reported, not held to 50 ms.
    Reason: typing lays out at a fixed scale and searches on a pause, a
    typical label's search takes 136 µs natively, and an estimate checked
    by layouts cannot keep both the bound and the exact answer. Condition:
    E4-14 reports the search's p95 on S2's 45 shrink-to-fit frames at 4x,
    and E4-32 the batch export's time with and without shrink-to-fit
    frames; above 6 ms, or a tenth slower, a closed-form first probe
    becomes a story.
16. **Shrink-to-fit fits the size, not the line boxes (E4-10, E4-12, E4-22,
    E4-37, E4-38).** Changed: a story fits when every line is as narrow as
    the content box, no line after the first has its baseline below it,
    and its text height is as short as it: from the top of its first
    line's text to the lowest bottom of any line's text, each line's text
    its largest size tall and centred in its line box. One line fits when
    its largest size is as short as the box; without `lineHeight` nothing
    changes. Reason: single-style text, most labels, prints through v5's
    text without runs, which fits the size, at the line height of 1200
    that Studio and the converter write, and the canvas fits the size for
    every text; the line boxes would make such a label 17 % smaller in
    print and on the canvas, and no record would show it. v5's text with
    runs, the one path that fits line boxes, already prints such frames
    smaller than the canvas shows, and moves to the canvas's size. E4-11
    keeps v5's line-box rule for runs all in the bitmap face, so their
    bytes stay v5's (recorded on 2026-12-30, after E4-11's review).
    Conditions: shrink-to-fit frames are clipped to their box in the scene
    and on the canvas, as v5 clips them (E4-12, E4-37), so a tight frame's
    descenders show clipped as they print; E4-12 and E4-22 hold a tight
    one-line frame to v5's size, and E4-38 to the size `text-fit.ts` gave
    it; the guide says that shrink fits one line by its size (E4-46).
17. **Gradients and patterns print as the canvas lays them out (E4-06,
    E4-22, E4-35, E4-37, E4-46, E4-50).** Decided: as recommended. From
    E4-22 the thermal print, and every output as it moves to the scene,
    lays out a gradient or pattern as E4-06's scene does, which is the
    canvas's layout: CSS's reading of the box for every kind but a path,
    SVG's `objectBoundingBox` reading of the box a path's geometry spans,
    and the canvas's tiles for every pattern. In E4-22 it is the
    re-baseline's fifth cause, `paint-layout`. It adds no record:
    `shapes-drawn`, the one corpus page with a gradient or pattern, and its
    five records that print are listed for 96 dpi drawings already.
    mb-printer-cli is not changed until C2. Reason: the print matches the
    canvas (E3-11's rule). A gradient the canvas shows running upward
    prints running to the right today, stripes print mirrored and small
    dots at less than half their radius, and the scene already lays paints
    out as the canvas does. Conditions:
    - Colours between stops keep straight-alpha mixing, as today's print,
      the PDF and every backend mix them; the canvas's premultiplied CSS
      mixing is its difference.
    - The canvas draws every gradient and pattern with this layout, on
      triangles, polygons, stars and paths too, which it shows in one
      colour today (E4-50).
    - The agent's and the cloud's drawings take the same layout (E4-35).
    - The guide and the release notes name the cause (E4-46).
18. **A gradient's `angle` keeps both of the canvas's readings, and the
    schema says so (E4-06, E4-29, E4-31, E4-37, E4-50, E5-18, E5-28).**
    Decided: as recommended, widened.
    - For every element type but `path`, and a page's `background`, the
      angle is CSS's in the element's box (the bleed box), and a radial
      gradient is a circle to the farthest corner.
    - For a `path` it turns SVG's `objectBoundingBox` vector in the unit
      square of the box its geometry spans, and a radial gradient is the
      ellipse inscribed in it.
    - The schema's `paint` says so, with straight-alpha mixing, the
      pattern's tiles and the 0.5 to 20 mm a scale is drawn at, as does
      `studio-v6.md`. No document changes.

    Reason: changing either reading would move every existing design that
    uses it, on the canvas and in print. Both map exactly to SVG and PDF.
    A later schema that wants one reading adds a field or value rather than
    change this one's meaning, as decision 14 does for `overflow`.
    Conditions:
    - mb-studio's SVG export, which reads every kind the path way, is a
      live defect in Export SVG, the print shop PNG, the data mapping
      preview and the thumbnails. E4-50 fixes it with the canvas's layout,
      and E4-31 and E4-33 replace it.
    - E5-18 and E5-28 map an angle in the reading of the element type they
      create.
    - Any later conversion between a shape and a path that keeps a gradient
      converts its angle.
19. **A story that mixes the bitmap face with an outline face (E4-11,
    E4-12, E4-14, E4-17, E4-22, E4-37, E4-46, E4-51).** Decided: as
    recommended, (a). E4-51 lays such a story out with parley after E4-11
    and E4-12, and E4-17 waits for it. Its outline runs are glyph runs;
    each bitmap run's characters are inline boxes of whole cells at the
    output's dpi, on whole dots, breaking only where the text allows. Such
    a story does not keep v5's bytes: E4-22 lists it under `outline-text`,
    adding no cause or record, and each bitmap character keeps v5's cell.
    Reason: E4-12 is complete for outline text and in review; a second
    E4-11 pull request would wait for E4-12 and turn track B round; and
    outline text is laid out by the new engine and re-baselined once (plan
    3.2), so a story with outline runs moves anyway. Condition: from E4-37
    the canvas draws text in the bitmap face as its cells, alone or mixed,
    from E4-14's pieces, since today it shows a browser font where the
    label prints dots, the mismatch decision 10 removed for missing
    characters; E4-46 names the change.
20. **The bitmap face in a scene without a dpi (E4-11, E4-14, E4-19, E4-23,
    E4-37).** Changed: (b), amended. A profile with its own dpi lays the
    face out on its own dots. A profile without one lays it out at the dpi
    the canvas shows it at: the document's default profile's dpi, else its
    first `thermal` profile's, else 300. The scene applies this itself and
    refuses nothing, so `scene.bitmap_no_dpi` goes. The rule touches only
    the face: the scene keeps no dpi of its own, so codes stay as E4-08
    draws them. `renderPage`'s `dpi` is the raster's resolution only
    (E4-19), and the canvas passes `measureText` the same dpi (E4-37).
    Reason: the dpi decides the face's sizes and line breaks, so every
    output not drawn in dots must use the canvas's, or a PDF reflows text
    the maker placed. Refusing refuses valid documents, and a dpi passed by
    each caller splits one rule among five callers and puts every code of
    the page on dots. The default profile comes first because the canvas
    shows it, the thermal profile next because the face is the label
    printer's font (E3-05's label sheets already pick it), and 300 last
    because both repositories draw a profile without a dpi at 300 today. A
    print shop's PDF of a thermal label then shows the label's own cells,
    sharp, with the canvas's line breaks.
21. **A line feed in text in the bitmap face without runs starts a
    paragraph (E4-11, E4-22, E4-35, E4-37, E4-46, E4-51).** Decided: as
    recommended, (B). From E4-51 a story without runs in the face has one
    paragraph per line feed, as every other story has; each paragraph
    keeps v5's rules for a text without runs, and a story without a line
    feed keeps v5's bytes. E4-11 keeps v5's rule. It is a deliberate break
    of the face's byte identity, as E3-11's was for edited shapes; it
    changes no corpus record. Reason: the canvas shows the break today; the
    schema, template evaluation, the runs path and the outline layout all
    break there, so that one styled word already moves the same text onto
    two lines in v5; every design tool the editor follows starts a new
    line at a return; and keeping v5's rule would make the canvas, from
    E4-37, and the editor's caret show an Enter as an empty cell or a
    space. Conditions: E4-22 lists it under a cause of its own,
    `bitmap-line-feed`, never `outline-text`; the agent and the cloud print
    such a frame line by line (E4-35); the guide and the release notes name
    it (E4-46); mb-printer-cli keeps v5's rule for v5 files until C2.
22. **A text frame clips at its box, not at its inset (E4-10, E4-11, E4-12,
    E4-37, E4-46).** Decided: as recommended. Every text frame that clips,
    in the bitmap face or an outline face, clips at its box; the inset
    moves the lines into the content box, which still decides which lines
    are kept, and clips nothing. E4-11's `BitmapText::clip` becomes the
    frame's box placed on dots. Reason: E4-10, E4-12 and decision 16
    already say "its box", as E4-10's code does; the canvas's text box is
    the frame's box, and CSS's `overflow: hidden` clips at the padding box,
    so an inset drawn as padding clips there too; no design tool clips
    glyphs at a frame's inset; and nothing printed changes, since the
    projection refuses an inset and no corpus frame has one.
23. **The editor's table crosses as a typed array (E4-14, E4-15,
    E4-41).** Decided: (c). `measureText` returns `{ metrics, clusters }`:
    `metrics` the JSON of `TextMetrics`, whose `table`, with `table:
    true`, holds the lines, `layouts` and `cached`; `clusters`, only with
    `table: true`, one `Float64Array` of six numbers a cluster in the
    table's order (start, end, line, x, advance, flags). A follow-up pull
    request to E4-14 makes the change before E4-15, which types it
    (`TextTable.clusters`, with named offsets and flag bits); E4-41's
    helpers read it with no object per cluster, and E4-41 has no engine
    task. The table covers every line the frame keeps; no option narrows
    it to a paragraph or to the lines in view. Reason: the editor asks for
    the table on every keystroke and composition update, to draw the caret
    and give the input proxy its bounds, while a caret move, click or drag
    reads the table it holds and calls nothing, so the wire's cost falls
    wholly on the 16 ms keystroke and on decision 1's phone gate. On S2's
    keystroke frame at 4x the table adds about 1.0 to 1.8 ms at the median
    and 55 KB as JSON objects, 0.6 to 1.4 ms and 25 KB as a JSON array of
    numbers, which the engine API's rule for bulk data forbids (plan 8.3),
    and about 0.2 ms as a typed array; in a story of eight such
    paragraphs, about 10, 6 and 1 ms. A narrower table saves nothing on
    S2's frame, one paragraph whose lines are all in view, and would make
    a caret move out of the paragraph call the engine. Conditions: the
    follow-up lands before E4-15 starts; `Float64Array` holds every value
    exactly, so the JSON's lengths equal the array's after `Math.fround`,
    and tests compare a piece's x with a cluster's that way; E4-14's
    timings report the call with the table; if E4-42 finds a keystroke in
    a story of many paragraphs over its budget, it narrows the whole
    result, lines, pieces and table together, as its own change.
24. **Text in the bitmap face gives no PDF text until E4-52 (E4-24, E4-46,
    E4-52).** Decided: as recommended. E4-24's `pdftotext` criterion covers
    text in outline faces. Text in the bitmap face, a barcode's
    human-readable line included, is drawn as dots and gives no text. A
    new story, E4-52, lays invisible text (render mode 3, with ToUnicode)
    over the dots so that it can be searched, selected and copied. It is
    built after E4-28 in track D, gates nothing, and moves to 1.1 if E4
    closes first. Reason: users of design tools expect the text they typed
    to be text in a PDF, so the gap needs a story. But a thermal PDF is
    one image per page anyway, few vector PDFs hold this text, and doing it
    inside E4-24 would change the scene's `BitmapText`, patch krilla and
    add a font, holding up the vector PDF export. Condition: until E4-52
    lands, E4-46's guide says that text in the label printer's font, and a
    barcode's human-readable line, cannot be searched or copied in a PDF.
