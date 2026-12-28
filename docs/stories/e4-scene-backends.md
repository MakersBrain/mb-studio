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
parley fork at `29fd529`. Paths in mb-studio are under
`packages/studio-editor/src/` unless they start with `apps/`, `docs/` or
`tests/`. Where the plan or another document disagrees with the code, the
stories follow the code and Appendix D records the difference.

E4 starts while E3 is still being built. On 2026-12-28 E3-12, E3-52, E3-51
and the SDK's ellipse fix are in progress, and E3-14 and everything after it
wait. The SDK stories below need only what the SDK already has (E3-01 to
E3-06's SDK halves); the mb-studio stories wait for the E3 stories each
names.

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
  settled 2026-12-28). Question 3 asks which other differences between the
  canvas and the print join the one re-baseline.
- **parley, carried in a MakersBrain fork.** S2 chose parley 0.14. The owner
  decided on 2026-12-28 (plan 9) that E4 pins a MakersBrain fork branch,
  linebender/parley#999's head plus the one-line first-opportunity fix and
  its test, through the workspace `[patch.crates-io]`, without waiting for
  upstream, returns to upstream once a parley release carries both, and
  that no mb-studio-render release ships text layout to crate users until
  then. The fork exists: `https://github.com/MakersBrain/parley`, branch
  `makersbrain/soft-hyphen-first-opportunity`, commit
  `29fd529c2a32b1a7af5052aa7cf28c822a4256b5` (#999's head `8c1b36c` plus one
  commit with the fix and the regression test
  `soft_hyphen_first_opportunity_stays_in_box_with_overflow_wrap`;
  `parley_tests` pass, 275 and 1 ignored). Proposing the fix upstream is the
  owner's own step and does not block E4.
- **One paragraph per keystroke.** S2's keystroke gate passed on a flagship
  phone. E4 lays out one paragraph per keystroke with a layout cache per
  paragraph, and a mid-range Android phone runs the S2 harness during E4,
  before E4 commits to the engine-driven text editor (plan 9; E4-36).
- **krilla for the PDF, with an overprint patch** (spike S4): krilla 0.8.2
  with `default-features = false` and `raster-images`, plus
  `spikes/s4/patches/krilla-0.8.2-overprint.diff` (90 lines, adding
  `Surface::push_overprint(fill, stroke)`) on mb-printer-sdk's branch
  `spike/s4-pdf-backend` (`064af98`). Fonts are subset with ToUnicode; the
  engine checks the OS/2 `fsType` and draws as outlines a font whose value is
  2 (restricted) or that sets bit 8 (no subsetting) or bit 9 (bitmap only),
  for X5. Spots are Separation colours with an 8-bit tint. PDF/A-3b is
  possible; PDF/X and output intents wait for E9. S4's first E4 story sets
  up the fork with a separations test and offers the patch upstream; if
  upstream has not taken it by the end of E4 the fork stays, reviewed at
  E6b.
- **Module sizes** (spike S3). The module that opens a document, with
  parley and krilla and without the PDF import, measured 1,429,655 bytes
  brotli after LTO and `wasm-opt -Oz`. Build with LTO, one codegen unit,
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

1. Labels unchanged, except as the story says. Thermal printing through Web
   Bluetooth, WebUSB, Web Serial, the local agent and the cloud gives the
   same plan bytes as the E2-02 records (mb-studio-sdk
   `fixtures/thermal-plan/records.json`, 397 records), except the records
   E4-22's re-baseline lists. La Poste printing, label sheets, data batches
   and the Google Sheets pages work as before.
2. CI of every repository the story touches passes as it runs today.
   mb-studio: `npm test`, `npm run check`, lint with the warning cap not
   raised, `npm run format:check`, `npm run test:package`,
   `npm run check:workflows`, the browser suite, the `engines` job and the
   visual baselines. mb-studio-sdk: `rust-and-packages` and
   `npm-wasm-runtime`, with the archive test (`cargo package`) and the
   crate boundary check. mb-printer-sdk: `ci.yml`, including
   `tests/engine_api.rs`, which needs a docs row for every export.
3. Two runs of the same input give the same bytes, for every backend.
4. Every new engine error code joins mb-studio-sdk's
   `fixtures/engine-errors.json` and mb-studio's `STUDIO_ERROR_CODES`
   (`engine/studio-errors.ts:21`), and every new or changed export gets its
   row in `docs/engine-api.md` (mb-studio-sdk) or
   `docs/printer-client-api.md` (mb-printer-sdk).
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
| Thermal byte identity | E2-02's records and the converted goldens' `.thermal.json`, with the re-baseline list `fixtures/thermal-plan/rebaseline-e4.json` | E4-16, E4-22 |
| Module size ceilings | `scripts/wasm-size-ceilings.json` in mb-studio-sdk | E4-03 |
| Parley and krilla forks | the workspace `[patch.crates-io]` of mb-studio-sdk; Appendix B | E4-01, E4-02 |

## Order

```text
Track A, scene and dots       E4-04 -> E4-05 -> E4-06; E4-04 -> E4-07, E4-08
(mb-studio-sdk)               E4-16 -> E4-17 (needs E4-05 to E4-08, E4-11, E4-12)
                              E4-17 -> E4-18 -> E4-19
Track B, text                 E4-01 -> E4-09 -> E4-10 -> E4-12 -> E4-13
(mb-studio-sdk)               E4-10 -> E4-11, E4-14
Track C, printer module       E4-20 (now)
(mb-printer-sdk)
Track D, files                E4-02 -> E4-23 (needs E4-05) -> E4-24 (needs E4-12)
(mb-studio-sdk)               E4-23 -> E4-25 (needs E4-20) -> E4-26 -> E4-27 -> E4-28
                              E4-29 (needs E4-05, E4-07, E4-08) -> E4-30 (needs E4-12)
Track E, editor               E4-36 (owner, now); E4-40 (spike, now)
(mb-studio)                   after E3: E4-15, E4-21 -> E4-22 + E4-37 (one release)
                              E4-37 -> E4-38, E4-39; E4-31, E4-32, E4-33, E4-34, E4-35
                              E4-36 + E4-40 + question 1 -> E4-41 -> E4-42 -> E4-43, E4-44
Closing                       E4-03 (first); E4-45 and E4-46 last
```

- **Can start now** (SDK or spike work that needs nothing from E3 still
  being built): E4-01, E4-02's patch branch (the fork itself is an owner
  step), E4-03, E4-04, E4-16, E4-20, E4-36 (the owner's phone run) and
  E4-40 (a spike on a kept branch). Then, inside the SDK tracks, E4-05 to
  E4-14, E4-17 to E4-19 and E4-23 to E4-30 as their E4 predecessors land.
  E4-05 rebases on the ellipse fix and E3-52's line rule, both in progress.
- **Waits for E3:** every mb-studio story. E4-15 and E4-37 need the editor
  to hold v6 text frames and stories (E3-12) and to evaluate templates in
  the engine (E3-22); E4-21, E4-22, E4-31 and E4-32 need the previews,
  exports and prints to go through the v6 engine (E3-21) and the switch to
  v6 files (E3-23); E4-33 needs E3-29 and E3-35; E4-35 needs E3-06's
  mb-studio half.
- **One release for print and canvas.** The canvas and the print must
  break the same lines, so E4-22, which prints outline text through the
  engine, and E4-37, which draws it on the canvas from the engine's lines,
  ship in the same mb-studio release.
- **Three agents** fit the SDK work: one on tracks A and C, one on track B,
  one on track D. A fourth starts track E's spike and joins the editor
  stories when E3 allows.
- **Questions:** seven, at the end, each with a recommended answer. The
  stories that read a decision are E4-41 to E4-44 (question 1), E4-35
  (question 2), E4-08, E4-17 and E4-22 (question 3), E4-05 (question 4),
  E4-27 (question 5), E4-30 (question 6) and E4-19 (question 7).

## Stories

### E4-01 Pin parley from the MakersBrain fork

As the Studio developer, I want mb-studio-render to depend on parley through
the MakersBrain fork, behind a feature, so that every layout story builds on
the soft hyphen fixes the owner decided to carry.

- **Repository:** mb-studio-sdk.
- **Serves:** A, B, labels unchanged (outline text).
- **Tasks:**
  1. Add `parley = { version = "0.14", optional = true, default-features =
     false }` to `crates/mb-studio-render/Cargo.toml`, with only the
     features a layout over fonts we register needs (no system font
     discovery), behind a new feature `text-layout`. `mb-studio-wasm`'s
     `studio` feature turns it on.
  2. Add to the workspace `Cargo.toml`:

     ```toml
     [patch.crates-io]
     parley = { git = "https://github.com/MakersBrain/parley", rev = "29fd529c2a32b1a7af5052aa7cf28c822a4256b5" }
     ```

     plus every sibling crate of the fork's workspace that the build pulls
     from crates.io (`fontique`, `parley_engine`, `parley_data` and
     `parley_emoji` are its members at that rev; keep exactly those that
     `cargo tree -i <name>` shows), each from the same URL and rev. The
     branch is `makersbrain/soft-hyphen-first-opportunity`; a comment above
     the patch names it, #999 and the return condition below.
  3. Give `parley`, `parley_engine`, `harfrust`, `read-fonts` and
     `icu_segmenter` `opt-level = 3` in `[profile.wasm-release]` (S3; E2
     left it to E4, E2 stories `:525`).
  4. Add the two soft hyphen tests in the workspace, in a test file the
     archive leaves out (the `exclude` list of
     `crates/mb-studio-render/Cargo.toml:22`): #999's case (a soft hyphen
     at a line end draws a hyphen and counts its width) and the
     first-opportunity case (S2's narrow-box corpus, 8 to 17 mm boxes, no
     line passes its box except the two-in-a-row frame that E4-09
     collapses). Both fail if the patch is removed.
  5. Add `text-layout` to CI's wasm32 build and clippy matrix (S2: "CI's
     wasm32 builds and lints do not enable `text-layout` yet").
  6. The release guard: `scripts/check_release.py` (or the release job)
     refuses to publish `mb-studio-render` to crates.io while the workspace
     patches parley, because `cargo package` drops `[patch]` and the
     archive would build against crates.io's 0.14.0 without the fixes
     (S2, "How E4 depends on it"). The npm packages are built in the
     workspace and carry the fork.
  7. Record parley's crates in the dependency inventory with the fork's
     URL and rev (Apache-2.0 OR MIT; `parley_emoji` MIT; `harfrust` MIT).
- **Acceptance criteria:**
  - `cargo tree -i parley --features text-layout` shows the git source at
    `29fd529`, and no crate of the fork's workspace comes from crates.io.
  - The two tests pass, and fail with the `[patch.crates-io]` lines
    removed.
  - `cargo package -p mb-studio-render` still passes, without the soft
    hyphen tests; the release guard fails a publish while the patch is
    there.
  - The Studio module's size change is recorded (shared criterion 6).
- **Test level:** unit, contract.
- **Size:** S.
- **Depends on:** none. The return to upstream is a later one-line change:
  when a parley release carries #999 and the fix, bump the version, drop
  the patch and the guard (Appendix B).
- **English copy:** none.

### E4-02 Fork krilla with the overprint patch

As the Studio developer, I want krilla with the overprint patch pinned from a
MakersBrain fork and a test that reads the separations back, so that special
channels print on their own plate and do not knock out the inks below.

- **Repository:** mb-studio-sdk; a new fork MakersBrain/krilla (owner step).
- **Serves:** A, B.
- **Tasks:**
  1. Owner step: create `MakersBrain/krilla` as a fork of krilla
     (`gh api repos/MakersBrain/krilla` returns 404 today). The developer
     prepares the branch `makersbrain/overprint` from the `v0.8.2` tag
     with S4's patch applied as one commit (from mb-printer-sdk's
     `spike/s4-pdf-backend`, `spikes/s4/patches/krilla-0.8.2-overprint.diff`)
     and a test in krilla's style, and pushes it once the fork exists.
  2. Pin it as for parley: `krilla = { git =
     "https://github.com/MakersBrain/krilla", rev = "<commit>" }` in the
     workspace `[patch.crates-io]`, and `krilla = { version = "0.8.2",
     optional = true, default-features = false, features =
     ["raster-images"] }` behind a feature `pdf` of mb-studio-render, on in
     the Studio module.
  3. A separations test: a page with a process fill, a spot fill that
     overprints it and a knockout spot, written by a test-only writer
     (E4-23 replaces it with the backend), rendered with Ghostscript's
     `tiffsep` device. The spot plate holds the spot; the process plates
     keep the fill under the overprinting spot and lose it under the
     knockout one. Ghostscript joins the CI job's packages and the
     `makersbrain` dev shell (it is already there if `gs --version` runs
     in it).
  4. Owner step: offer the patch upstream (S4: an upstream PR). Whether an
     agent may draft it is the owner's choice, as for parley.
- **Acceptance criteria:**
  - `cargo tree -i krilla --features pdf` shows the fork at the pinned
    commit.
  - The `tiffsep` test passes in CI and fails with the patch's call
    removed.
  - Appendix B's row for krilla names the fork, branch, commit and the
    timebox: keep the fork if upstream has not taken the patch by the end
    of E4, and review it at E6b (S4).
  - The release guard of E4-01 also covers the krilla patch.
- **Test level:** unit, contract.
- **Size:** M.
- **Depends on:** none (the fork's creation is an owner step).
- **English copy:** none.

### E4-03 Check the module sizes in CI

As the Studio developer, I want CI to fail when a WebAssembly module passes
its ceiling and to warn at S3's trigger, so that parley and krilla do not
push the editor's start past X2 without anyone noticing.

- **Repository:** mb-studio-sdk.
- **Serves:** A, B, labels unchanged.
- **Tasks:**
  1. `scripts/wasm-size-ceilings.json`: per module (`mb_studio_wasm`,
     `mb_studio_pdf`), raw and brotli (quality 11, lgwin 24, as
     `build_wasm_packages.sh:115-128` measures) ceilings: E2-05's 6.1 MB
     raw and 2.0 MB brotli for the Studio module; for the PDF module, its
     size today plus 10 %.
  2. `scripts/check_wasm_size.py` reads the built packages after
     `build_wasm_packages.sh`, fails above a ceiling, and prints a warning
     with S3's trigger when the module that opens a document (the Studio
     module) passes 2 MB brotli. CI runs it in `npm-wasm-runtime`.
  3. Record today's sizes in the PR, built as CI builds them.
- **Acceptance criteria:**
  - The check fails on a module built 1 byte over a test ceiling and
    passes on today's.
  - No CI script or test checks module size today (`grep` over `.github`,
    `scripts` and `tests` finds none); after this story one does.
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
     `Shape { geometry, fill, stroke }`, `Image`, `GlyphRun` (filled by
     E4-12), `BitmapText` (filled by E4-11) and `Group { transform,
     opacity, clip, items }`. A shape keeps its kind as geometry
     (`Rect { radius }`, `Ellipse`, `Triangle`, `Line`, `Polygon`, `Path`):
     the dots backend draws the v5 kinds with v5's integer rules (E4-17),
     and the PDF and SVG backends write paths.
  2. Paints are resolved in the scene: a swatch reference becomes its
     colour (E3-11 left "a swatch reference draws black"), a colour keeps
     its alpha (the projection drops it, `project.rs:1124-1141`), and a
     spot colour keeps its swatch id, role and fallback for E4-26.
  3. The builder walks a materialized page in paint order, with visibility
     and locking through groups (as `project.rs:854-872` reads them), group
     transforms, rotation in millidegrees about the box centre, element
     opacity on a group, and the frame and page clips.
  4. The page background, a paint: solid, linear or radial gradient, or
     pattern (the projection refuses all but solid, `project.rs:586-590`).
     It is drawn to the bleed edge.
  5. Every page of a job, zone batch pages included, is checked against
     its profile's `printableBounds` (E3-04 left it open: "a zone batch
     page whose profile is kept does not have that profile's
     `printableBounds` checked again").
  6. Serialised scenes: a stable JSON form, and
     `crates/mb-studio-render/fixtures/scene/` with the scene of every
     corpus page (the 18 converted goldens, `fixtures/v6/valid`), written
     by `UPDATE_SCENES=1` and compared by a test.
- **Acceptance criteria:**
  - Every corpus page builds a scene; the fixtures are reviewed in the PR
    for paint order, groups and clips.
  - A swatch reference, a colour with alpha and a gradient page
    background reach the scene unchanged.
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
  3. A line is the segment through the middle of its box, after E3-52
     gives lines a box of no height; a line whose stored box has a height
     is drawn as question 4 decides.
  4. Solid fills and strokes with alpha. A zero-width stroke draws
     nothing; a shape with neither fill nor stroke draws nothing (E3-11,
     settled 2026-12-28).
- **Acceptance criteria:**
  - The scene fixtures of `shapes-drawn` and `elements` show every kind
    with the geometry above.
  - Rendered by E4-18 at 4 px per mm, each shape of the shape sampler is
    within one pixel of the canvas's drawing in the browser test E4-37 adds
    (the shape check runs there, since the canvas draws shapes in the DOM).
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
- **Acceptance criteria:**
  - The gradient, pattern and dash cases of the shape sampler build their
    scene and render in E4-18 within one pixel of the canvas.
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
     sets the renderer's limits.
- **Acceptance criteria:**
  - The `images` and `image-crop-small` goldens' scenes hold the crop in
    exact source coordinates.
  - A placed SVG reaches the PDF as vector paths (E4-23 checks it with
    `pdfimages -list`, which lists none for it).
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
     segmentation and mask (`v5/render.rs:1891-1933`). Question 3: the
     native encoder picks other masks than npm for most corpus data (plan
     handoff, left for E4), so non-fitted codes change in the one
     re-baseline.
  3. A fitted code keeps its modules snapped to whole dots at the
     profile's dpi (`qr.rs:450-491`, `:493`), so its thermal bytes stay as
     today; a code for a vector output is drawn at its box size.
  4. Barcode and QR groups carry their kind and data on the scene item,
     for the SVG backend's `data-mb` markers (E4-29).
- **Acceptance criteria:**
  - Every corpus QR code has the matrix of `R/fixtures/qr/npm-qrcode.json`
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
     wuff as v5 does, `v5/render.rs:1361-1374`), and a parley font context
     that holds only those fonts, with no system font discovery. Every
     outline face, DejaVu Sans included, is a resource (W7,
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
     there is no fallback across fonts in 1.0, as in v5.
- **Acceptance criteria:**
  - The lines of S2's 200-frame set equal the spike's parley lines
    (`spikes/s2/textlayout/src/parley_impl.rs` on mb-printer-sdk's
    `spike/s2-text-layout`, `3398782`), carried over as a fixture, except
    where the first-opportunity fix changes them, each such line listed.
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
     the lines in it.
  2. `overflow`: `no-wrap` (one line per paragraph), `word-wrap`, `clip`
     (lines whose baseline lies inside the content box are kept, as v5
     keeps them, `v5/render.rs:1350-1358`, and drawn clipped to the
     frame), `shrink-to-fit` and `auto-height`.
  3. `shrink-to-fit` searches the largest scale in permille, at most 1000,
     at which the story fits, by bisection on one scale of every run's
     size, in at most 11 layouts; v5 steps down one dot at a time, which
     takes seconds on a large body (E3-04, left open). `TextMetrics.scale`
     reports it.
  4. `auto-height`: `TextMetrics.height` is the story's height plus both
     insets, the size the editor gives the frame (E4-38) and the size the
     scene draws.
  5. `TextMetrics.overflows` is true when a line is dropped or the story
     was shrunk.
- **Acceptance criteria:**
  - Each overflow mode and vertical alignment has a scene fixture.
  - Shrink-to-fit of a 5,000-word story into an A6 frame takes under 50 ms
    natively and gives the same scale on two runs.
  - A frame with an inset lays out at its width less both insets.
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
  2. Move these functions into `layout/bitmap.rs` and have v5 call them,
     so the two cannot drift while v5 lives (until C2).
  3. The scene item `BitmapText` holds the cells; the dots backend sets
     them, and the PDF and SVG backends draw each lit cell as a rectangle
     at its size in micrometres.
  4. A story that mixes the bitmap face with an outline face (no corpus
     file does) is laid out by parley, each bitmap run an inline box of
     its cells.
- **Acceptance criteria:**
  - Every converted golden whose text is all in the bitmap face (all but
    `text` and `resources`) prints its record byte for byte through the
    scene (E4-16's test).
  - A PDF of a bitmap label shows the same cells as its thermal print
    (a render at the profile's dpi, compared by pixel).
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
  2. The run's colour, resolved from its swatch (today's TypeScript path
     forces black, `engine/text-runs-svg.ts:44-149`).
  3. Underline from the face's `post` table, as v5 (`render.rs:1571-1594`).
  4. A run set italic in a face whose `style` is `normal` is slanted by
     213/1000, as v5 (`render.rs:1333-1340`); a document italic face is
     used where the run names it.
  5. Glyph outlines come from the font with skrifa, the reader krilla
     uses, so the dots, RGBA, PDF and SVG backends draw the same curves.
- **Acceptance criteria:**
  - The `text` golden's runs (`font-demo`, `font-demo-italic`) and the
    `resources` golden's `shared-face` story build glyph runs whose text,
    from the clusters, equals the story's.
  - A red run is red in the RGBA render and in the PDF (`pdftoppm`).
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
  1. A frame with `path` lays its story out on one line and places each
     glyph along the path element it names, from `offset` in permille of
     the path's length, each glyph turned to the path's tangent at its
     centre, as SVG `textPath` does on the canvas
     (`ui/canvas/ElementLayer.svelte:349-375`).
  2. Text in the bitmap face stays straight (E1 decision T8).
  3. Glyphs past the path's end are not drawn, and `overflows` is set.
- **Acceptance criteria:**
  - The projection prints such text straight today (`project.rs:643-653`);
    after this story the scene's glyphs lie on the path within 1 µm of
    their tangent point.
  - Rendered by E4-18 at 4 px per mm, a text on a circle is within one
    pixel of the canvas's `textPath` in the browser test of E4-37.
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
     `/fonts/<i>/source/resource`). It is synchronous, for the inline
     host.
  2. The record is evaluated as `materialize` evaluates it: its fields,
     then `derived` in order, with the locale and date (E3-03's evaluator).
     The derived columns, which only the editor computes today, are
     computed here (plan handoff, 2026-12-24).
  3. The result adds, to each `TextLine`, its pieces (S2's piece mode, one
     per run on the line): the UTF-16 range, x and width in micrometres,
     the run's index, the extra word spacing of a justified line, and the
     character the line ends with at a soft hyphen (U+2010, U+002D or
     none). `engine.ts`'s `TextLine` gains `pieces`; `TextMetrics` is
     otherwise unchanged (`engine.ts:245-261`).
  4. The fonts come from the module's store (`putResource`); a missing one
     is `resource.missing`.
  5. Update `docs/engine-api.md` (`:66`, `:747-818`) and its "Open for E2
     and E4" section (`:960`).
- **Acceptance criteria:**
  - Each error has its case in `fixtures/engine-errors.json`, and a
    request for every golden's text frames returns the lines E4-10's
    fixtures hold.
  - On S2's keystroke set at 4x in Chromium, `measureText` for the edited
    frame has a p95 under 6 ms, the layout share of the 16 ms keystroke
    budget (S2 measured 5.5 ms for layout and repaint).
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
  4. The worker host keeps no `measureText` (`engine/worker-sdk.ts:407`
     says E4 adds it inline only).
- **Acceptance criteria:**
  - A Vitest test lays out a frame of the corpus through the inline host
    and gets the lines E4-14 returns natively.
  - A browser test opens a design with an embedded font and measures a
    frame before the first paint finishes.
- **Test level:** unit, browser.
- **Size:** M.
- **Depends on:** E4-14; E3-12 (v6 text frames and stories in the editor)
  and E3-22 (templates evaluated in the engine).
- **English copy:** none.

### E4-16 Guard thermal bytes through any print path

As the Studio developer, I want one test that prints every corpus label
through the current print path and compares the bytes with the records, so
that E4 changes thermal output only where the re-baseline list says.

- **Repository:** mb-studio-sdk.
- **Serves:** labels unchanged.
- **Tasks:**
  1. `crates/mb-studio-render/tests/thermal_identity.rs` runs the 18
     converted goldens (`tools/convert-v5/fixtures/expected/*.thermal.json`)
     and the 397 E2-02 plan records (`fixtures/thermal-plan/records.json`,
     today checked by `tests/thermal_plan.rs`) through one function,
     `print_page(document, page, profile, record)`, and compares the
     packed bytes. Today it calls the projection and v5; E4-17 points it
     at the scene.
  2. `fixtures/thermal-plan/rebaseline-e4.json` lists the records allowed
     to differ, each with its reason (one of question 3's causes) and the
     number of dots that change. It starts empty; E4-22 fills it.
  3. While both paths exist, the test also runs the projection path and,
     for each record that differs, names the element kinds on the page and
     writes a before and after PNG under `target/`.
  4. The test is left out of the archive like the other tests that need
     mb-printer-core (`Cargo.toml:22`).
- **Acceptance criteria:**
  - On today's code every record passes and the list is empty.
  - Changing one dot of one golden's output fails the test with the
    record's name.
- **Test level:** unit, contract.
- **Size:** M.
- **Depends on:** none.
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
     (`:1293-1310`), the line (`:1230-1255`), nearest-neighbour images
     (`:1182-1229`), the barcodes and QR codes (E4-08), the bitmap cells
     (E4-11), grey from colour by Rec.709 luma (`:758-781`), opacity by
     blending back (`:845-869`) and rotation on a layer by CORDIC
     (`:553-607`, `:1081-1129`).
  2. What v5 never drew natively (polygons, stars, paths, rounded
     rectangles, gradients, patterns, dashes and caps other than butt),
     which the projection sends as an SVG sized in millimetres
     (`project/drawing.rs:441-444`) that v5 rasterises at 96 dpi and
     scales to the box by nearest neighbour (`v5/resources.rs:103-150`,
     `render.rs:1052-1073`), is drawn from its scene paths at the
     profile's dpi, with tiny-skia (already in the module through resvg).
  3. Outline glyph runs are drawn from their outlines (E4-12) with
     tiny-skia into the grey raster.
  4. An image's transparent areas let what is below show, as on the
     canvas; v5 flattens an image on white and overwrites the pixels below
     (`v5/resources.rs:51-102`, `render.rs:1182-1229`). Question 3.
  5. The result is a grey page with its regions: each image area whose
     `rasterHint` differs from the profile's `raster` setting, with that
     hint's `dither` and `threshold`. `invert` is applied in the grey
     render (E6a Appendix C). The Studio module does not dither on this
     path.
  6. `print_page` (E4-16) now draws through the scene and dithers with
     mb-printer-core's `raster::prepare` (E4-20); until E4-20 merges, with
     the v5 copy, whose bits are the same (`tests/dither_copies.rs`).
- **Acceptance criteria:**
  - E4-16's test passes for every record not in the re-baseline list, and
    each listed record's change is shown before and after in the PR.
  - A page whose images all use the profile's setting gives one region
    list that is empty.
- **Test level:** unit, contract.
- **Size:** L.
- **Depends on:** E4-16, E4-05, E4-06, E4-07, E4-08, E4-11, E4-12.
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
     gradients, patterns, dashes, images, glyph runs, bitmap cells,
     opacity groups and clips.
  2. Where nothing is drawn the pixels are transparent; `paperColor` is
     never drawn, since the schema says it is "never printed", and the
     caller shows it.
  3. Spot colours follow the profile's `colour.spots`
     (`studio-v6.schema.json:800`): `process` draws each ink spot in its
     fallback colour and leaves out the special roles (cut, white,
     varnish, foil, score, perforation, engrave), `omit` leaves every spot
     out, and `separate` draws each spot in its swatch's `color` for the
     screen.
  4. A `grey` profile is drawn in RGBA and converted with the shared grey
     conversion (E4-19).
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
  4. The grey conversion is one function in mb-studio-render, held equal to
     mb-printer-core's (E4-20) by `fixtures/grey-vector.json`, about 1,000
     colours and their grey, kept in both SDKs; mb-studio's E7-09 reads
     the same vector.
  5. The renderer's limits, as question 7 decides, replace v5's 25
     megapixels per image and 100 pages per call (`v5/limits.rs:47-50`),
     with today's typed errors.
  6. mb-studio: the `RgbaImage` comment "Black and white and opaque until
     E4 draws colour" goes; `docs/engine-api.md:71` and `:162-177` say what
     `renderPage` draws.
- **Acceptance criteria:**
  - `renderPage` of the `atelier-products` golden in an sRGB profile
    returns colour pixels equal to E4-18's fixture.
  - The grey vector passes in both SDKs.
  - A modified profile passed as an object renders with its own colour
    space.
- **Test level:** unit, contract.
- **Size:** M.
- **Depends on:** E4-18; question 7.
- **English copy:** none.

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
  2. A colour page is converted to grey with the shared conversion
     (`fixtures/grey-vector.json`, E4-19).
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
     `engine.ts:685-717`), then the plan, the RGBA proof or the mono PDF.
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
  2. The one re-baseline: the records whose page holds outline-font text,
     plus question 3's causes, are written again and listed in
     `rebaseline-e4.json` with their reason and dot count. That covers the
     converted goldens' `.thermal.json`, `fixtures/thermal-plan/records.json`,
     `fixtures/engine-print.json`, `fixtures/engine-v6.json` and
     `fixtures/wasm/render-goldens.json`. Each changed record gets a before
     and after PNG in the PR.
  3. mb-studio: pin, and update the visual baselines and print tests that
     hold outline text. This lands in the same release as E4-37.
  4. Print each golden into `mb-printer-emulator` and compare with the new
     records.
  5. mb-printer-cli is not changed: it renders v5 documents with
     `mb_studio_render::v5` until C2 (`Cargo.toml:41`, `src/raster.rs`).
- **Acceptance criteria:**
  - E4-16's test passes with the list; every record outside it is
    byte-identical, the bitmap face and the shapes v5 drew natively among
    them.
  - The emulator prints every golden byte for byte as its new record.
  - The plan's handoff line gives the number of records re-baselined for
    each cause.
- **Test level:** unit, contract, browser, emulator.
- **Size:** L.
- **Depends on:** E4-17, E4-21; E3-23; question 3.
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
     opacity as transparency groups, placed SVGs as their vector items and
     bitmap cells as rectangles.
  3. Images embedded once per resource hash in the document: a JPEG passed
     through without decoding where krilla allows, others compressed
     without loss, the crop as a clip.
  4. `/ViewerPreferences << /PrintScaling /None >>` is written if E6a-01
     decides so; if krilla cannot write it, the fork carries a small patch
     (E4-02).
  5. The output is deterministic: no creation time unless the request
     gives one, and the document id from a hash of the content.
  6. E4-02's test-only writer goes; its separations test uses this
     backend.
- **Acceptance criteria:**
  - Each corpus page's PDF passes `qpdf --check`, has the boxes above in
    `pdfinfo -box`, and its poppler render at 4 px per mm is within a
    tolerance of E4-18's render.
  - A placed SVG adds no image (`pdfimages -list`), and an image used on
    ten pages is embedded once.
- **Test level:** unit, contract.
- **Size:** L.
- **Depends on:** E4-02, E4-05, E4-06, E4-07.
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
     path as positioned glyphs.
  2. X5: read the font's OS/2 `fsType`. A font whose value is 2
     (restricted licence) or that sets bit 8 (no subsetting) or bit 9
     (bitmap embedding only) is drawn as outlines (S4's rule). No code
     reads `fsType` today (`grep` over the SDKs and mb-studio finds none).
  3. The export reports each outlined font as the notice
     `export.font_outlined` with the family in `details.font`. `Engine.export`
     returns `{ bytes, notices }` instead of bytes alone (`engine.ts:584`),
     and E5's adapters copy the notices into `ExportResult.notices`
     (`formats/format-adapter.ts:225-233`).
  4. mb-studio shows the notice after the export.
- **Acceptance criteria:**
  - `pdftotext` of each corpus PDF gives its stories' text in order, and
    `pdffonts` lists every font as embedded and subset.
  - A test font with `fsType` 2 is drawn as outlines (`pdffonts` lists no
    font for it) and the export returns the notice.
- **Test level:** unit, contract, browser.
- **Size:** M.
- **Depends on:** E4-23, E4-12.
- **English copy:** the notice: "Text in {font} was turned into shapes,
  because the font does not allow embedding."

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
     raster PDF does (`v5/export.rs:171-222`). The engine worker composes
     it (E4-21): grey page, `prepare`, then a new Studio export that
     writes the dots into the PDF (E6a Appendix C).
  3. A `cmyk` profile is refused with a typed error until E9, a new code
     if none fits (shared criterion 4).
- **Acceptance criteria:**
  - A thermal golden's mono PDF holds images equal to its records.
  - A grey PDF's poppler render equals E4-18's grey render within a
    tolerance of 1 in 255.
- **Test level:** unit, contract.
- **Size:** M.
- **Depends on:** E4-23, E4-21.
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
- **Acceptance criteria:**
  - Ghostscript's `tiffsep` shows each spot on its plate, the process
    plates keep the ink under an overprinting special spot, and they lose
    it under an ink spot.
  - `process` leaves the special roles out and `omit` every spot.
- **Test level:** unit, contract.
- **Size:** M.
- **Depends on:** E4-23, E4-02.
- **English copy:** none.

### E4-27 Attach the Studio package to the PDF

As a maker, I want a PDF I exported to open again in Studio with everything
editable, so that the PDF is the only file I need to keep.

- **Repository:** mb-studio-sdk, then mb-studio.
- **Serves:** A, B.
- **Tasks:**
  1. `ExportRequest` gains an attachment (the `.mbs` bytes and its name),
     which mb-studio's package writer gives (E3-18). The engine writes it
     as an embedded file in the EmbeddedFiles name tree, with `/Subtype`
     `application/vnd.makersbrain.studio+zip`, a name ending `.mbs`, and
     the relationship `Source` (S4; E5-22 reads it).
  2. The PDF claims PDF/A-3b when krilla's validation passes, which X5's
     outlines make possible for every font; otherwise it is written
     without the claim (question 5).
  3. Which exports attach it, as question 5 decides.
- **Acceptance criteria:**
  - `qpdf --show-attachment` extracts bytes equal to the package.
  - A PDF of each corpus design that claims PDF/A-3b passes krilla's
    validator; a manual veraPDF run is recorded once in the PR.
- **Test level:** unit, contract, manual.
- **Size:** M.
- **Depends on:** E4-24; E3-18; question 5.
- **English copy:** none.

### E4-28 Export a PDF of any length

As a maker, I want to export a 100-page PDF, or every record of my data, in
one go with a progress bar I can cancel, so that I do not have to split it.

- **Repository:** mb-studio-sdk, then mb-studio.
- **Serves:** A, B.
- **Tasks:**
  1. `Engine.export` with `pdf` through a `pdf`, `page-print`, `thermal`
     or `image` profile writes pages one at a time: materialize, scene,
     PDF page, then drop the page, with images and fonts written once per
     document. A `label-sheet` profile keeps E3's sheet path until
     E6a-04b replaces it.
  2. v5's 100 pages per call (`v5/limits.rs:50`, `export.rs:362-372`) no
     longer applies; X3's 1,000 records per job and question 7's limits
     do.
  3. Progress in pages through `EngineCall`, and cancellation within one
     page.
  4. The Studio module carries krilla and is precached with the app, so
     the export works offline (S3; E6a-09 asks for it).
  5. mb-studio: `docs/engine-api.md` (`:72`, `:319-399`) and
     `engine.ts`'s `ExportRequest` comment say what `export` writes.
- **Acceptance criteria:**
  - X2: a 100-page vector PDF of the leaflet corpus with images and text
    exports in under 30 s at 4x, with rising progress (see E4-45 for how
    a worker is throttled).
  - Cancelling at page 50 stops within one page and frees the memory.
  - Peak memory of the 100-page export stays under 2 times that of a
    10-page export.
- **Test level:** unit, contract, browser, perf.
- **Size:** L.
- **Depends on:** E4-24, E4-25, E4-26, E4-27.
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
     patterns in `<defs>`; clips and opacity groups.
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
  - Each corpus page's SVG rendered by resvg is within a tolerance of
    E4-18's render.
  - The SVG of a page with a QR code and a barcode, imported by today's
    reader, gives back both with their data.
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
     option "Text", "Keep as text" or "Convert to outlines"); default as
     question 6 decides.
  2. `keep`: piece mode, one `<text>` per line piece at the engine's x and
     baseline, with `word-spacing` on justified lines (S2), the family
     names kept, and each font embedded as an `@font-face` subset where
     `fsType` allows (question 6). A font that may not be embedded is
     drawn as outlines with E4-24's notice.
  3. `outlines`: every glyph as a path, the same curves as the PDF.
- **Acceptance criteria:**
  - In Chromium, an SVG with kept text lands within 1 px of its outlined
    twin at 100 % (S2 measured 0.88 px for piece mode).
  - An outlined SVG has no `<text>` element.
- **Test level:** unit, contract, browser.
- **Size:** M.
- **Depends on:** E4-29, E4-12, E4-24; question 6.
- **English copy:** "Keep as text", "Convert to outlines" (the prototype's,
  shown by E7's export dialog).

### E4-31 Export SVG, print images and the mapping preview through the engine

As a maker, I want the SVG and the print shop PNG I export, and the preview of
a data mapping, drawn by the engine, so that they show my text wrapped and
fitted as the print does.

- **Repository:** mb-studio.
- **Serves:** A, B.
- **Tasks:**
  1. **Export SVG** (`apps/pwa/src/App.svelte:406-415`) calls
     `Engine.export` with `svg` and the profile's page.
  2. **Export print PNG** (`App.svelte:417-427`) calls `Engine.export`
     with `png` through the current output at 300 DPI in colour, bleed
     included, as `exportPrintPng` does today (`ui/canvas/print-image.ts:20`,
     `:38-44`); the PNG's resolution chunk comes from the engine.
  3. The data mapping preview (`ui/data/DataMapping.svelte:89`) draws the
     mapped record with `renderPage`.
  4. Delete `formats/svg-export.ts` (345 lines; it wraps no text, ignores
     crops and draws gradient strokes solid, `:138-161`, `:275-285`) and
     `ui/canvas/print-image.ts` (159 lines; text through a
     `foreignObject`), their exports (`src/index.ts:40`,
     `formats/index.ts:17`) and their tests; `tests/browser/print-shop.spec.ts:103`
     tests the engine's PNG. The removal is recorded as a breaking change
     in the package's changelog.
- **Acceptance criteria:**
  - The three paths give the engine's output in browser tests, and no
    import of `svg-export` or `print-image` is left.
  - The print shop PNG of a leaflet page has the page size plus bleed at
    300 DPI and its text wrapped as the canvas shows it.
- **Test level:** unit, browser.
- **Size:** M.
- **Depends on:** E4-19, E4-29, E4-30, E4-33 (which moves the last user of
  `svg-export.ts` off it); E3-21, E3-23.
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
     `output/index.ts:32`) and the `pdf-lib` dependency, which nothing
     else imports (`package.json:150`).
- **Acceptance criteria:**
  - A 1,000-record batch exports as one PDF with rising progress, and
    `npm ls pdf-lib` finds nothing.
  - The Sheets review's export gives the same pages as before, one PDF.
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
     `docs/engine-api.md:252`, "The print form until C2").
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
- **Serves:** labels unchanged (outline text, every route).
- **Tasks:**
  1. The projection's form for the agent and the cloud (E3-06) draws each
     frame of outline-font text as an SVG resource of the engine's glyph
     paths, sized in dots at the profile's dpi, one SVG unit to one dot as
     fitted QR codes are (`project/qr.rs:450-491`), so v5's SVG path,
     which rasterises at the SVG's own size (`v5/resources.rs:103-150`),
     draws it without scaling. Bitmap text stays native.
  2. mb-studio: the v4 downgrade for the cloud uses the same drawing;
     `engine/text-runs-svg.ts` (`runsDrawing`, which E3-06 moves to
     `output/print/v4-downgrade.ts`) is deleted, and `opentype.js` with it
     once E4-39 has removed its other user.
- **Acceptance criteria:**
  - On `mb-printer-emulator`, a golden with outline text printed through
    the agent route and through Web Bluetooth gives the same dots, or the
    difference is recorded with its cause.
  - No import of `text-runs-svg` is left.
- **Test level:** unit, contract, emulator.
- **Size:** M.
- **Depends on:** E4-22; E3-06's mb-studio half; question 2.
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
    keystroke, coalesced keystrokes), question 1's fallback applies.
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
  2. Fonts are registered as `FontFace` from the same bytes the engine
     lays out with (`ui/canvas/text-fit.ts:134-155` does it today).
  3. On opening a page or switching a record, the frames in view are laid
     out and drawn first and the rest in idle time (S2).
  4. A keystroke re-measures only the edited frame; the engine relays out
     only the edited paragraph (E4-09).
  5. While a frame is being edited, the DOM editor
     (`ui/canvas/overlays/TextEditOverlay.svelte`) stays until E4-42, so
     lines can jump when editing starts and ends (S2: 8 of 120 wrapping
     frames; question 1).
  6. A browser test compares, for each corpus page, the canvas with
     `renderPage` at 200 %: text, and the shapes and text on a path of
     E4-05, E4-06 and E4-13.
- **Acceptance criteria:**
  - Each glyph lands within 1 px of the engine's render at 200 % (S2: 0.88
    px at 100 %).
  - X2 at 4x, p95: a keystroke relays out and repaints its frame within
    16 ms; the frames in view paint within 100 ms; all 200 frames of a
    page are laid out and drawn within 1 s.
  - This story ships in the same release as E4-22.
- **Test level:** browser, perf.
- **Size:** L.
- **Depends on:** E4-15, E4-13; E3-12, E3-22, E3-23.
- **English copy:** none.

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
so that E4-41 to E4-44 are sized on evidence.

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
     a desktop IME (ibus or fcitx), undo, and the keystroke cost with the
     proxy. Owner step: Gboard on a mid-range Android phone (predictive
     text, voice input, touch handles) and Safari on iPadOS or iOS
     (Japanese and Chinese keyboards), as E6a-01's device rows.
  3. Write the decision: the proxy per browser, what the engine must
     return for carets and selections, what a screen reader reads, and
     the sizes of E4-41 to E4-44.
- **Acceptance criteria:**
  - The record covers every browser above, or names one not measured.
- **Test level:** manual, browser.
- **Size:** M.
- **Depends on:** none (device rows: the owner).
- **English copy:** none.

### E4-41 Place the caret and selection from the engine

As a maker, I want to click, drag and double-click in a frame and see the
caret and selection on the lines the print has, so that editing happens on
the real layout.

- **Repository:** mb-studio-sdk, then mb-studio.
- **Serves:** A, B.
- **Tasks:**
  1. Engine: a synchronous call (or a `measureText` option, as E4-40
     decides) returning each line's cluster boundaries with their x and
     direction, and helpers for a point to an offset, word and paragraph
     boundaries, and caret and selection rectangles, from parley's
     cursor and selection model.
  2. Editor: draw the caret (blinking unless the system asks for reduced
     motion) and the selection on the engine-drawn frame; click, drag,
     double-click (word), triple-click (paragraph) and Shift-click.
- **Acceptance criteria:**
  - Clicking at any glyph's edge in the corpus puts the caret at that
    cluster boundary.
  - A selection across a justified line covers the engine's glyphs.
- **Test level:** unit, browser.
- **Size:** L.
- **Depends on:** E4-37, E4-40, E4-36; question 1.
- **English copy:** none.

### E4-42 Type and compose through the input proxy

As a maker, I want to type, delete and compose text in any language on the
canvas without the lines jumping, so that what I edit is what prints.

- **Repository:** mb-studio.
- **Serves:** A, B.
- **Tasks:**
  1. The input proxy of E4-40 replaces the `contenteditable` of
     `ui/components/RichTextEditor.svelte:378-399`, mounted by
     `TextEditOverlay.svelte:73`: typing, Backspace and Delete with their
     word forms, Enter for a new paragraph, and the run styling commands
     (bold by face, italic, underline) the editor has today.
  2. IME composition drawn from the engine's layout of the composing
     text, underlined.
  3. Edits commit through `patchElement` as today
     (`TextEditOverlay.svelte:53-63`), one history step per typing burst.
- **Acceptance criteria:**
  - No line moves when editing starts or ends, in the 120 wrapping frames
    S2 used.
  - X2 at 4x: a keystroke with the proxy relays out and repaints within
    16 ms p95.
  - A composition in a desktop IME commits the right text.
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
     the proxy.
  2. Clipboard: copy, cut and paste plain text, and runs with their
     styles inside Studio, as `RichTextEditor.svelte` does today.
  3. Keyboard: arrows, Home and End, word moves with the platform's
     modifier, Shift to extend, Up and Down by the engine's lines.
- **Acceptance criteria:**
  - Each action has a browser test; touch is tested with Playwright's
    touch emulation and once on the owner's phone (manual).
- **Test level:** browser, manual.
- **Size:** M.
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
     style change is announced.
  2. Check with Orca on Linux and, as an owner step, VoiceOver and
     TalkBack; axe runs in the browser test.
- **Acceptance criteria:**
  - The checks are recorded, and axe reports no violation in the editing
    state.
- **Test level:** browser, manual.
- **Size:** M.
- **Depends on:** E4-42.
- **English copy:** the text box's name: "Text: {frame name}", or "Text"
  when the frame has no name.

### E4-45 Measure X2 for E4

As the Studio developer, I want E4's budgets measured on the finished code,
so that 1.0's X2 check starts from known numbers.

- **Repository:** mb-studio.
- **Serves:** A, B.
- **Tasks:**
  1. Perf specs, run with `MB_STUDIO_PERF=1` at 4x as
     `tests/browser/stored-documents-perf.spec.ts` is: the keystroke, the
     frames in view and the 200 frames (E4-37, E4-42), the 100-page PDF
     (E4-28) and a thumbnail.
  2. S3 found that CDP throttling slows only the page's main thread, not
     workers. The PDF time is therefore measured with the export run on
     the page's own module instance at 4x, or in the worker with its own
     target throttled where Chromium allows it; the record says which.
  3. The module sizes from E4-03, against S3's numbers, and the inline
     host's time to ready.
  4. Owner step: if E4-36 measured the spike build, rerun the keystroke on
     the same phone with the E4 build.
- **Acceptance criteria:**
  - Each X2 budget E4 owns is recorded as passed or missed, with the
    numbers, in the plan's handoff.
- **Test level:** perf, manual.
- **Size:** M.
- **Depends on:** E4-28, E4-37 (E4-42 if built).
- **English copy:** none.

### E4-46 Update the guides and the docs

As a maker, I want the user guide to say what changed in text and exports, so
that I know why a label's text moved once and how to export SVG and PDF.

- **Repository:** mb-studio, mb-studio-sdk, mb-printer-sdk.
- **Serves:** A, B, labels unchanged.
- **Tasks:**
  1. User guide: text (justify, line spacing, soft hyphens, shrink and
     auto-height), the one change to labels with outline text, the vector
     PDF (selectable text, fonts drawn as shapes when their licence says
     so, reopening a PDF in Studio), SVG with kept text or outlines, and
     the editor's new text editing if built.
  2. `docs/engine-api.md`, `docs/printer-client-api.md`,
     `schema/studio-v6.md` and the schema's font description (which puts
     `font8x8` in mb-printer-core, Appendix D), the converted fixtures'
     README ("Printing them in E4"), both SDKs' changelogs and third-party
     notices (parley, krilla, their forks), and plan 3.2's checklist.
- **Acceptance criteria:**
  - Each document names the code it describes as it is after E4.
- **Test level:** manual (review).
- **Size:** M.
- **Depends on:** the user-facing stories.
- **English copy:** in the guide.

## Summary

| Story | Title | Repository | Size | Depends on |
| --- | --- | --- | --- | --- |
| E4-01 | Pin parley from the MakersBrain fork | mb-studio-sdk | S | none |
| E4-02 | Fork krilla with the overprint patch | mb-studio-sdk, MakersBrain/krilla (owner creates) | M | none |
| E4-03 | Check the module sizes in CI | mb-studio-sdk | S | none |
| E4-04 | Build the page scene | mb-studio-sdk | L | none |
| E4-05 | Draw shapes with solid paints | mb-studio-sdk | M | E4-04; ellipse fix, E3-52; question 4 |
| E4-06 | Draw gradients, patterns and dashes | mb-studio-sdk | M | E4-05 |
| E4-07 | Draw images and placed SVGs | mb-studio-sdk | M | E4-04 |
| E4-08 | Draw barcodes and QR codes | mb-studio-sdk | M | E4-04; question 3 |
| E4-09 | Lay out paragraphs with parley | mb-studio-sdk | L | E4-01 |
| E4-10 | Fit text frames | mb-studio-sdk | M | E4-09 |
| E4-11 | Keep the bitmap face on whole dots | mb-studio-sdk | M | E4-10, E4-16 |
| E4-12 | Draw text in the scene | mb-studio-sdk | M | E4-10 |
| E4-13 | Set text along a path | mb-studio-sdk | M | E4-12 |
| E4-14 | Measure text in the engine | mb-studio-sdk | M | E4-10 |
| E4-15 | Measure text on the editor's inline host | mb-studio | M | E4-14; E3-12, E3-22 |
| E4-16 | Guard thermal bytes through any print path | mb-studio-sdk | M | none |
| E4-17 | Draw the scene to dots | mb-studio-sdk | L | E4-16, E4-05 to E4-08, E4-11, E4-12; question 3 |
| E4-18 | Draw the scene in colour | mb-studio-sdk | L | E4-17 |
| E4-19 | Render pages through the scene | mb-studio-sdk, mb-studio | M | E4-18; question 7 |
| E4-20 | Dither in the printer module | mb-printer-sdk | L | none |
| E4-21 | Prepare pages in the editor | mb-studio | M | E4-19, E4-20; E3-21 |
| E4-22 | Print through the scene, and re-baseline once | mb-studio-sdk, mb-studio | L | E4-17, E4-21; E3-23; question 3 |
| E4-23 | Write PDF pages with krilla | mb-studio-sdk | L | E4-02, E4-05 to E4-07 |
| E4-24 | Embed fonts in the PDF, or draw them as outlines | mb-studio-sdk, mb-studio | M | E4-23, E4-12 |
| E4-25 | Write PDFs in sRGB, grey and mono | mb-studio-sdk, mb-studio | M | E4-23, E4-21 |
| E4-26 | Keep spot channels on their own plates | mb-studio-sdk | M | E4-23, E4-02 |
| E4-27 | Attach the Studio package to the PDF | mb-studio-sdk, mb-studio | M | E4-24; E3-18; question 5 |
| E4-28 | Export a PDF of any length | mb-studio-sdk, mb-studio | L | E4-24 to E4-27 |
| E4-29 | Write SVG pages | mb-studio-sdk | M | E4-05 to E4-08 |
| E4-30 | Keep text in SVG, or convert it to outlines | mb-studio-sdk, mb-studio | M | E4-29, E4-12, E4-24; question 6 |
| E4-31 | Export SVG, print images and the mapping preview through the engine | mb-studio | M | E4-19, E4-29, E4-30, E4-33; E3-21, E3-23 |
| E4-32 | Export a data batch as one PDF | mb-studio | M | E4-28; E3-21 |
| E4-33 | Draw page thumbnails with the engine | mb-studio | S | E4-19; E3-29, E3-35 |
| E4-34 | Retire what the scene replaced | mb-studio-sdk, mb-studio | S | E4-22, E4-31 |
| E4-35 | Print the engine's lines through the agent and the cloud | mb-studio-sdk, mb-studio | M | E4-22; E3-06; question 2 |
| E4-36 | Run the S2 harness on a mid-range phone (owner) | none (a record in mb-studio) | S | a phone |
| E4-37 | Draw text frames from the engine's lines | mb-studio | L | E4-15, E4-13; E3-12, E3-22, E3-23 |
| E4-38 | Size frames from the engine | mb-studio | M | E4-37 |
| E4-39 | Convert text to outlines with the engine | mb-studio-sdk, mb-studio | S | E4-37 |
| E4-40 | Spike: text input on an engine-drawn canvas | mb-studio | M | none (device rows: the owner) |
| E4-41 | Place the caret and selection from the engine | mb-studio-sdk, mb-studio | L | E4-37, E4-40, E4-36; question 1 |
| E4-42 | Type and compose through the input proxy | mb-studio | L | E4-41 |
| E4-43 | Select by touch, copy and paste, and move by keyboard | mb-studio | M | E4-42 |
| E4-44 | Read the engine-drawn editor with a screen reader | mb-studio | M | E4-42 |
| E4-45 | Measure X2 for E4 | mb-studio | M | E4-28, E4-37 (E4-42 if built) |
| E4-46 | Update the guides and the docs | mb-studio, mb-studio-sdk, mb-printer-sdk | M | the user-facing stories |

| Size | Stories | Count |
| --- | --- | --- |
| S | E4-01, E4-03, E4-33, E4-34, E4-36, E4-39 | 6 |
| M | E4-02, E4-05, E4-06, E4-07, E4-08, E4-10, E4-11, E4-12, E4-13, E4-14, E4-15, E4-16, E4-19, E4-21, E4-24, E4-25, E4-26, E4-27, E4-29, E4-30, E4-31, E4-32, E4-35, E4-38, E4-40, E4-43, E4-44, E4-45, E4-46 | 29 |
| L | E4-04, E4-09, E4-17, E4-18, E4-20, E4-22, E4-23, E4-28, E4-37, E4-41, E4-42 | 11 |

That is 46 stories, about 57 to 97 developer days, counted as in E0 to E3
(S as one day, M as one to two, L as two to three). The engine-driven editor
(E4-40 to E4-44: 3 M and 2 L) is 7 to 12 of them; with question 1 answered
the other way, E4 is 41 stories and about 50 to 85 days. E4-35 (M) depends
on question 2. E4-36 is an owner story, and E4-02, E4-40, E4-43, E4-44 and
E4-45 have owner steps. Twelve stories change more than one repository and
need linked issues (shared criterion 7): E4-19, E4-22, E4-24, E4-25, E4-27,
E4-28, E4-30, E4-34, E4-35, E4-39 and E4-41 change mb-studio-sdk and then
mb-studio, and E4-46 changes all three; E4-20 is mb-printer-sdk's alone and
E4-21 takes it into mb-studio. No story changes mb-printer-cli (Appendix D,
P1).

The longest chain in the SDK is E4-01, E4-09, E4-10, E4-12, E4-17, E4-18,
E4-19, E4-21 and E4-22 (1 S, 4 M and 4 L), about 13 to 21 days, with E4-37
shipping beside E4-22. With the engine-driven editor, the longest chain is
E4-01, E4-09, E4-10, E4-14, E4-15, E4-37, E4-41, E4-42, E4-43 and E4-45 (1
S, 5 M and 4 L), about 14 to 23 days, and from E4-15 on it waits for E3-12,
E3-22 and E3-23. Tracks A, C and D (scene and dots, printer module, files)
fit beside it, with three agents in the SDKs and one on track E.

**Can start now:** E4-01, E4-02's patch branch, E4-03, E4-04, E4-16, E4-20,
E4-36 (owner) and E4-40 (spike). E4-05 to E4-14, E4-17 to E4-19 and E4-23
to E4-30 follow inside the SDKs as their E4 predecessors land; none needs an
E3 story still being built except E4-05, which rebases on the ellipse fix
and E3-52. Every mb-studio story waits for E3 (see Order).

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
| The soft hyphen gate; the engine-driven editor still to size | `:2566`, `:2659-2664`; S2 follow-up 4 | E4-01, E4-09; E4-40 to E4-44 and question 1 |
| The native QR encoder's masks (left for E4) | `:2740` | E4-08, question 3 |
| Shrink-to-fit with runs steps one dot at a time (E3-04, open) | `:3235-3236` | E4-10 |
| A zone batch page's `printableBounds` not checked again (E3-04, open) | `:3236-3237` | E4-04 |
| Batch exports stop at 100 pages; a 1,000-label sheet takes about 8 s | `:3297-3299` | batch: E4-28, E4-32. The sheet is E6a's (E6a-04b replaces the raster sheet path; imposition keeps its own budget, plan 9) |
| A swatch reference draws black; the projection's limits (no gradient stroke, alpha dropped) | `:3604-3608` | E4-04, E4-06 |
| A gradient triangle, polygon or star shows its first stop's colour on the canvas | `:3617-3618` | Out of scope: the canvas draws shapes in the DOM, and whether it draws from the scene is still open (plan 9). The print is right after E4-06; the canvas fix belongs to a canvas story (E7 or later) |
| The line whose box has a height | `:3613-3616` | E3-52; the scene's reading is question 4 |
| A mid-range phone runs S2 during E4; one paragraph per keystroke with a cache | plan 9, 2026-12-28 | E4-36; E4-09 |
| The MakersBrain parley fork; no crate release with text layout until upstream | plan 9, 2026-12-28 | E4-01, Appendix B |
| The canvas must draw the engine's hyphen character (S2) | S2, "How E4 depends on it" | E4-14, E4-37 |
| S2 follow-up 5, the run spans' `display: flex` | S2 follow-ups | Done on `main` (`02893e1`, `ElementLayer.svelte:446-473`); Appendix D.2 |
| The 3D box face fills printed without the element's opacity | E1 Appendix D, P14 | E4-17, E4-22, question 3 |
| The renderer's own limits | E1 question 10, P13 | E4-19, question 7 |
| `parley`'s `opt-level = 3` | E2 stories `:525`; S3 | E4-01 |
| v5 keeps 8 MiB per resource until E4 | E2 stories `:1708` | already raised to 50 MB for v6 by E3-04 (E3 stories, E3-04 task 5); v5's own limit stays until C2 |
| `svg` export refused until E4 | `crates/mb-studio-wasm/src/outputs.rs:268-273` | E4-29 |
| Thumbnails through `svg-export.ts` until E4 (E3-29, E3-35) | E3 stories `:2093-2098`, `:2386-2387`, `:3104` | E4-33 |
| E3-21's code for "valid but not drawable until E4" | E3 stories `:1544-1549` | E4-34 |
| Cut files, `CutContour`, the cutters' marks | plan 6.2, S10 | Out of scope: E6b (1.1), with E5-30 taking the scene |
| CMYK, ICC conversion, PDF/X and output intents | plan 4.3, phase 9; S4 | Out of scope: E9. E4-25 refuses a `cmyk` profile |
| WebP, GIF and EXIF orientation in every backend | E5-11 | Out of scope: E5-11's, on E4-07's one decoder |
| The 100 imposed sheets in 30 s | plan 9 | Out of scope: E6a-04b and E6a-11 |

## Appendix B: dependencies, forks and spike branches

| What | Where | Notes |
| --- | --- | --- |
| parley 0.14 and its sibling crates | `https://github.com/MakersBrain/parley` (public fork of linebender/parley), branch `makersbrain/soft-hyphen-first-opportunity`, commit `29fd529c2a32b1a7af5052aa7cf28c822a4256b5` | #999's head `8c1b36c` plus one commit: the change `prev_boundary.is_some() \|\| style.overflow_wrap != OverflowWrap::Normal` and the test `soft_hyphen_first_opportunity_stays_in_box_with_overflow_wrap`. The fork's workspace is 0.14.0 with `fontique`, `parley`, `parley_engine`, `parley_data` and `parley_emoji`; E4-01 patches those the build uses, from the same rev. Apache-2.0 OR MIT (`parley_emoji` MIT). Return: when a parley release carries #999 and the fix, bump the version and drop the patch and E4-01's release guard. Proposing the fix upstream is the owner's step. |
| krilla 0.8.2 | to be created: `MakersBrain/krilla`, branch `makersbrain/overprint` (owner step, E4-02) | S4's 90-line patch adding `Surface::push_overprint(fill, stroke)`, from mb-printer-sdk `spike/s4-pdf-backend` (`064af98`), `spikes/s4/patches/krilla-0.8.2-overprint.diff`; call site `spikes/s4/with-krilla/src/lib.rs:145-156`. `default-features = false`, `raster-images`. Keep the fork if upstream has not taken the patch by the end of E4; review at E6b. MIT OR Apache-2.0. |
| tiny-skia 0.11.4, usvg and resvg 0.45.1 | already in the Studio module (`Cargo.lock:1665`, `:1783`); resvg without `text` | E4-07, E4-17, E4-18. usvg has no fonts, so text in a placed SVG is not drawn, as today. |
| skrifa and read-fonts | today only through hayro in the PDF module (`Cargo.lock:1311`, `:1545`); parley and krilla bring them into the Studio module | glyph outlines (E4-12) and `fsType` (E4-24) |
| wuff 0.2.9 | already a dependency | WOFF and WOFF2 for the font store (E4-09) |
| rustybuzz 0.20.1, fontdue 0.9.4, font8x8 0.3.1, qrcode 0.14.1, barcoders 2 | already, for v5 | stay until C2; the scene uses v5's barcode encoders and font8x8 (E4-08, E4-11) and the npm-identical QR port (`project/qr.rs`) instead of `qrcode`'s own masks |
| mb-printer-core as a dev-dependency | `crates/mb-studio-render/Cargo.toml:124`, `crates/mb-studio-wasm/Cargo.toml:71`, `tools/convert-v5/Cargo.toml:54`, at `fb3c2e7` | moves to the commit that adds `raster::prepare` (E4-20) for E4-16 and E4-17; `scripts/check_printer_core_revision.py` checks it is on mb-printer-sdk's `main` |
| Ghostscript | CI and the `makersbrain` shell | `tiffsep` for E4-02 and E4-26 |
| S2 harness | mb-printer-sdk `spike/s2-text-layout` at `3398782` (`spikes/s2/textlayout/`, `spikes/s2/web/run.mjs`, `run-phone.mjs`, `phone-run.sh`) | E4-09's line fixture, E4-36, E4-40 |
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
| E5-15 | An SVG backend that writes a placed SVG as an `<image>` data URL or a re-serialised usvg tree, never inline markup; `data-mb` markers for QR and barcode groups; keep text or outlines | E4-29, E4-30 |
| E5-19 | `layout::layout_frame` behind `measureText` | E4-10, E4-14 |
| E5-22 | The package attached with its `/Subtype` media type and a name ending `.mbs` | E4-27 |
| E5-30 | The scene, with spot roles kept, for the cut backend (1.1) | E4-04, E4-26 |
| E5 (all adapters) | Export notices | E4-24's `{ bytes, notices }` |
| E6a-04b, E6a-05 | The page scene and `renderPage` for any output | E4-04, E4-19 |
| E6a-04b | The krilla PDF for sRGB, grey and spots | E4-23 to E4-26 |
| E6a-04b | Mono by composition: the Studio module renders grey at the profile's dpi, mb-printer-wasm dithers, the Studio module writes the dots into the PDF, and the worker composes the two | E4-19 (`renderGreyPage`), E4-20 (`prepare`: E6a-04b need not add it), E4-25, E4-21 |
| E6a-04b | `rasterHint` areas: the grey render returns each image area whose hint differs, and applies `invert` | E4-17, with areas from the first version |
| E6a-01, E6a-09 | `/ViewerPreferences /PrintScaling /None` if E6a-01 asks; the PDF backend precached | E4-23; E4-28 |
| E6a-09, E6a-10 | `Engine.export` pdf with pages, records, copies, progress and cancellation | E4-28 |
| E7 (Appendix B) | `renderPage` through a profile, also a modified copy not in the document | E4-19 |
| E7 | Page thumbnails | E4-19, E4-33 |
| E7-09 | The grey conversion with a shared test vector | E4-19 (`fixtures/grey-vector.json`, shipped in `@makersbrain/studio-sdk`) |
| E7-18 | A thermal proof raster equal to the plan's packed page byte for byte | E4-21 |
| E7 | Export progress and cancellation | E4-28 |
| E7 | Spot channels per profile | E4-18, E4-26 |
| E7 | The 100-page PDF in 30 s | E4-28, E4-45 |
| E7's export dialog | The SVG text option | E4-30 |

## Appendix D: where the plan and other documents disagree with the code

### D.1 The plan

| # | The plan says | The code |
| --- | --- | --- |
| P1 | Phase 4: "Move dithering to `mb-printer-core`"; 3.2: `raster/` is "the only place it happens". | The editor's path moves (E4-20, E4-21), but the copy in mb-studio-render stays until C2: v5's `render_with_limits` dithers inside the Studio module (`src/v5/render.rs:114-122`), mb-printer-cli renders v5 with `mb_studio_render::v5::raster::Dither` (`src/raster.rs:4-51`, `Cargo.toml:41` at `c36e0f2`), and the agent and cloud take v5 and v4 documents (E3-06). `tests/dither_copies.rs` keeps the two equal until then. |
| P2 | Phase 4: "Delete `svg-export.ts` and `text-runs-svg.ts`". | `svg-export.ts` goes (E4-31). `text-runs-svg.ts`'s only export, `runsDrawing`, is the drawing of the cloud's v4 downgrade (`engine/sdk-document.ts:271` in `downgradeSdkDocument`, used by `cloud.ts:144`, `:190` and `local-api.ts:334`), which E3-06 moves to `output/print/v4-downgrade.ts` (not there yet: E3-06's mb-studio half has not landed) and C2 deletes. E4 deletes it only through E4-35 (question 2). |
| P3 | Phase 4 names two TypeScript paths. | Three more draw outputs in TypeScript: `ui/canvas/print-image.ts` (the print shop PNG, text through a `foreignObject`, `App.svelte:417-427`), `output/print/batch-pdf.ts` (pdf-lib merging chunks of 100 pages, `BatchPanel.svelte:227`, Sheets `Review.svelte:233`) and the mapping preview's use of `exportSvg` (`DataMapping.svelte:89`). E4-31 and E4-32 take them. |
| P4 | 3.2: thermal output stays byte-identical "for every element that is not text". | v5 prints what it cannot draw through the projection's SVG drawings rasterised at 96 dpi and scaled by nearest neighbour (`v5/resources.rs:103-150`, `project/drawing.rs:441-444`), prints QR codes not fitted to dots with the `qrcode` crate's masks, and paints an image's transparent areas white (`render.rs:1182-1229`). Drawing these natively, as the canvas shows them, changes their bytes. Question 3. |
| P5 | 3.2: the PDF backend supports "output intents (section 4)". | S4: PDF/X and print output intents wait for E9; E4 writes sRGB and grey. |
| P6 | 3.2: "The render package is large because of fonts, hayro and resvg." | S3 measured hayro at 59 % of the module after brotli, and hayro is now its own lazily loaded module (`mb_studio_pdf`, `scripts/build_wasm_packages.sh:108`; `CHANGELOG.md:158-161`); no font is compiled in except `font8x8` (W7). |
| P7 | 10.6: X2 is measured "at 4x CPU throttling in desktop Chromium". | S3 found that CDP throttling slows only the page's main thread; workers run at full speed. The 100-page PDF runs in the worker, so a "4x" worker timing is a 1x timing. E4-45 says how it measures. |
| P8 | Handoff `:2395`: "E4 owns the page thumbnails". | No code draws a thumbnail: the package writer accepts one (`writer.ts:105-106`), only tests call it, and E3-29 and E3-35 are not built. E4-33 waits for them. |
| P9 | 3.3: `renderPage(document, page, { dpi, profile, record })`. | `RenderOptions.profile` is an id only (`engine.ts:299-315`); E7 needs an `OutputProfile` too. E4-19. |

### D.2 The SDK documents and code comments

| # | The document says | The code |
| --- | --- | --- |
| S1 | mb-printer-sdk `docs/printer-client-api.md:51`: `prepare(pages, raster_json)` wraps `raster::prepare`. | Neither exists: mb-printer-wasm has 11 exports (`src/wasm/bindings.rs`: `printerCapabilities` `:702` to `executePlan` `:852`), none of them `prepare`, and mb-printer-core has no `raster::prepare`, `RgbaRaster` or `PrinterPage`. E4-20. |
| S2 | `docs/printer-client-api.md:288` puts `executePlan` "near line 670". | It is at `bindings.rs:852`. E4-20 fixes the line. |
| S3 | The schema's `builtin` font description (`studio-v6.schema.json:700-701`): "font8x8 in mb-printer-core". | Since the split it is in mb-studio-render (`src/v5/render.rs:8`, `v5/render/runs.rs:16`). E4-46. |
| S4 | S2 follow-up 5: fix the run spans' `display: flex` rule on `main`. | Fixed (`02893e1`, "fix(canvas): keep styled text runs on one line"; `ElementLayer.svelte:446-473`). |
| S5 | S2, "How E4 depends on it": a `[patch.crates-io]` pin to the #999 commit. | Superseded by the decision of 2026-12-28 and the fork at `29fd529` (Appendix B); the spike branches carry no `[patch]` (`spike/s2-text-layout`) or rename the git crates (`spike/s2-soft-hyphen`). |
| S6 | `docs/engine-api.md:71`: `renderPage` wraps `scene` and `backend::raster`, "`v5::render::render_with_limits` until E4". | Today it expands the 1-bit v5 render to black and white RGBA (`crates/mb-studio-wasm/src/v6.rs:575-626`). E4-19. |
| S7 | v5 draws a line along its box's diagonal (`render.rs:903-911`, `:1230-1255`); the projection's drawing puts it at mid-height (`drawing.rs:335-340`). | E3-52 reads native lines as their diagonal; the scene follows question 4. |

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
   Recommended: build it in E4 (E4-40 to E4-44, about 7 to 12 days), after
   the mid-range phone run (E4-36) and the input spike (E4-40). If the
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
3. **Which other thermal changes join the one re-baseline?** The plan keeps
   everything but outline text byte-identical, but four other prints differ
   from the canvas today. Recommended: re-baseline them in the same change
   (E4-22), each listed with its records: (a) QR codes not fitted to dots
   take the npm-identical matrix the canvas shows (left for E4, plan
   `:2740`); (b) a 3D box's face fills take the element's opacity (E1 P14);
   (c) shapes v5 printed through an SVG drawing at 96 dpi (rounded
   rectangles, polygons, stars, paths, gradients, patterns, dashes, round
   caps) are drawn at the printer's dpi: seven goldens hold such drawings
   (atelier-products 1, common 1, elements 5, groups 1, shapes-drawn 20,
   template 1, text 1); (d) an image's transparent areas show what is below
   instead of white. Everything else stays byte-identical, which E4-16
   checks. Reason: keeping them would mean drawing new shapes at 96 dpi and
   scaling them up, and printing QR codes other than the ones on screen,
   against "the print matches the canvas everywhere".
4. **What does a line whose stored box has a height mean in the scene
   (E4-05)?** v5 prints a native line along its box's diagonal; the
   projection's drawing (a dashed or round-capped line) prints it at
   mid-height; E3-52 has the editor read a native one as its diagonal and
   draws the others at mid-height. Recommended: the scene follows E3-52
   exactly (a solid, butt-capped line is its box's diagonal; any other line
   runs through the middle of its box), and the schema's description of
   `line` says so. Reason: every unedited file keeps its bytes, and every
   line prints where the canvas shows it.
5. **Which PDFs carry the Studio package, and do they claim PDF/A-3b
   (E4-27)?** Recommended: every PDF exported from a `pdf` output or from
   Export PDF carries it, unless the maker turns it off in E7's export
   dialog; system print, label sheet and thermal PDFs do not. A PDF claims
   PDF/A-3b when krilla's validation passes. Reason: plan 3.2 wants a PDF
   that reopens with full editing, and E5-22 depends on it; a print PDF is
   thrown away and would only grow by the package's size.
6. **Does an SVG keep its text by default, and with its fonts embedded
   (E4-30)?** Recommended: keep as text by default, with each font embedded
   as a subset `@font-face` where its `fsType` allows, and the family names
   kept. Reason: the prototype lists "Keep as text" first and calls the
   format "Editable vector files"; browsers show the embedded fonts, design
   tools that ignore `@font-face` use the family when it is installed, and
   outlines stay one choice away.
7. **What are the renderer's limits (E1 question 10)?** Recommended: X3 for
   the document (200 pages, 1,000 records per job); no limit on pages per
   call for exports and prints, which E4 writes one page at a time; at most
   50 megapixels per decoded image; and 128 MiB per rendered page as today
   (`crates/mb-studio-wasm/src/v6.rs:594-600`, about an A4 page at 590 DPI),
   each lowered if E4-45 finds the phone cannot hold them. Reason: E1
   decided that the renderer's limits follow in E4, measured against X2,
   and v5's 25 megapixels per image and 100 pages per call (`limits.rs:47-50`)
   refuse files that X3 accepts.

## Decisions on the open questions

None yet. The owner's answers are recorded here when given, with the date,
and the stories that read each are amended then.
