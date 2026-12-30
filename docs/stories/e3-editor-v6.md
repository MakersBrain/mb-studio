<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# E3 stories: editor on v6, pages, profiles and the package

Epic E3 is phase 3 of the [universal editor plan](../universal-editor-plan.md).
It moves the editor onto the v6 document of E1: the generated types, pages,
output profiles, the `.mbs` zip package and a blob store by hash. Templates
are evaluated in the engine, and `sdk-document.ts`, `editor-metadata.ts`,
`thermal-svg.ts`, `thermal-qr.ts` and the TypeScript evaluator are deleted.
Every known v5 file is converted once, then the converter is deleted (D6),
and Studio says that a v5 file uses an old format. Thermal output stays
byte-identical: until E4 builds the scene, the engine draws a v6 page by
projecting it onto the v5 renderer that prints today.

E3 is the first epic that users see. Each story is written for the developer
who does the work and names the maker workflow it serves (decision D1): A to
D, or "labels unchanged" when its purpose is that today's labels survive the
switch. The maker persona (D2) is the user those workflows are for. Stories
are in English (D7). Twenty-four stories write text that users see; each
gives its English copy, and Appendix C lists every string for the French
batch before release 1.0.

Every claim about the code was checked on 2026-12-26 and 2026-12-27 against
mb-studio at `68cbc74` (`origin/main`), and against mb-studio-sdk at
`16d268b` and mb-printer-sdk at `d7d1a3b`, the commits mb-studio pins
(`.github/studio-sdk-ref`, `.github/printer-sdk-ref`). mb-infra was read at
`5ff12fa` for its Drive registration file. Three research notes mapped the
code for these stories; where they disagreed with the code, the stories
follow the code. Where the plan disagrees with the code, the stories follow
the code and Appendix D records the difference.

Paths are short where the folder is clear: `model/`, `core/`, `engine/`,
`formats/`, `output/`, `persistence/`, `sources/`, `data/` and `ui/` are
under `packages/studio-editor/src/`; `google-drive/`, `google-sheets/` and
`local-agent/` are under `apps/pwa/src/integrations/`; `App.svelte`,
`app/` and `home/` are under `apps/pwa/src/`. In mb-studio-sdk, a path
that starts with `src/` is in `crates/mb-studio-render/` unless the text
names `mb-studio-wasm`. `:N` after a file is a line in the file named last.

Spike S7 reported while these stories were reviewed: its record,
[`docs/spikes/s7-zip-package.md`](../spikes/s7-zip-package.md), is on the
branch `docs/s7-zip-package` (pull request #100, revised after its
review), with the spike's code in `spikes/s7/` of the branch
`spike/s7-zip-package` (`b444490`). The package stories follow its recommendation: no
zip library; the engine worker reads and writes the package in TypeScript,
inflating with the browser's `DecompressionStream`, hashing with
`crypto.subtle`, and saving by building a `Blob` that reuses slices of the
opened file. The findings of S7's review, which the revised record
answers, are folded in: the reader's hardening and a differential test
(E3-17), slices copied only once checked (E3-18), and Drive reads of the
file rather than a pinned revision, within Drive's quota (E3-28). The
revised record keeps the answer.

## Settled before these stories

- **E1 and E2 are done.** The v6 schema, its fixtures and the generated
  TypeScript types (`packages/studio-editor/src/model/generated.ts`, from
  mb-studio-sdk `16d268b`, internal: only `output/output-binding.ts:34`,
  `formats/format-adapter.ts:102` and `engine/engine.ts:54` import it), the
  `.mbs` package contract with its oracle (mb-studio-sdk
  `schema/studio-package.md`, rules P1 to P19, 15 valid and 68 invalid
  fixtures in `fixtures/package/`, seven cases built by the test, the
  reference reader in `crates/mb-studio-render/tests/package_support/reader.rs`
  with the tables `VALID` and `INVALID` of `tests/package_contract.rs`), the
  `Engine` and `PrinterClient` contracts (`engine/engine.ts`, exported from
  `/engine` since E2-40; the Rust side in mb-studio-sdk
  `docs/engine-api.md`), the output profile and binding contracts
  (`schema/studio-output-profile.md`, `output/output-binding.ts`), the
  Sheets template contract (C3, [README](../../integrations/google-sheets/README.md#template-contract-for-v6-c3))
  and the converter with its goldens (`tools/convert-v5`, 18 corpus
  documents with their thermal records in `tools/convert-v5/fixtures/expected/`,
  and the four known files in `fixtures/v6/converted/`).
- **The engine already has** a worker host and an inline host, the resource
  store by hash (`putResource`, `retainResources`, E2-35 and E2-47), typed
  errors, `evaluate` in the inline host (E2-39) and v6 `validate` (E2-40).
  Nothing renders a v6 document: `mb_studio_render::model` validates only,
  and every render, export and materialization takes a v5 `Document`
  (`src/v5/render.rs:97`, `:114`, `:198`), which accepts versions 4 and 5
  (`src/v5/document.rs:9-13`).
- **Product owner decisions this epic implements:**
  - D4: a document stores output intent only; the device keeps the printer
    and the route (`OutputBinding`). D5: each record produces a full copy of
    every page, n-up imposition takes single-page designs first, no duplex.
    D6: known v5 files are converted once; a v5 file opened later shows that
    it uses an old format.
  - 2026-12-21 (E1 stories, last decision): documents stored in the browser
    (the library, autosaves, the recent list and the
    `makersbrain.sheets.layout` key) are not migrated, converted or
    exported. Studio v6 clears that storage. Users start from their v6 files
    and choose Sheets library templates again.
  - E1 question 6: a binding belongs to a document and a profile; without
    one, Studio proposes the last printer used for the same profile kind and
    printer model, then asks once. E6a-07 builds bindings, with the move of
    today's printer preferences; until then E3 keeps today's one selected
    printer, and a thermal profile's `printer.model` is intent only (D4).
    E1 question 7: E3 keeps a v6 to v5 print projection in Rust for the
    local agent and the cloud, which C2 deletes. E1 question 9: the package
    is `application/vnd.makersbrain.studio+zip` with
    the extension `.mbs`, registered with Drive only. E1 question 10: flat
    files are capped at 16 MiB, so large artwork needs a package; the
    renderer's limits follow in E4.
  - E2 question 2: E3 and E4 lift the version-neutral parts of the v5 code
    (template expressions, sheet planning, the La Poste crop). E2 question 12:
    the v6 `planSheet`, `importPdf` and `importLaPoste` are built in E3.
  - C4 (E1-20): no new OAuth scope; registering the package with Drive is a
    manual step for the project owner, made with E3's release in each
    environment (`DEPLOYMENT.md`, step 2).
  - U2 (Pages panel) was accepted on 2026-12-21 with its decisions: an added
    page takes the current page's size, one history per document whose undo
    goes to the page it changes, selection per page, a shared clipboard that
    pastes in place and offers to fit when the page is too small
    ([handoff](../mb-studio-redesign-handoff.md), group 1, decisions 4 to 6).
    U1's decision 3 says every length field uses the document unit from E3.
    U6's decision 5 (group 2) says "Proof" is used everywhere once labels
    open as v6 designs, so E3 renames the preview (E3-44); the Output
    panel's Proof entry comes with U4 and U6 in E7.
  - Agreed with the E5 stories: E3-45 deletes only the parts of
    `tools/pptx-to-label` that depend on the editor and the v5 SDK; the
    Python tool and its README stay as E5's reference (E5-27 compares
    against the `<stem>.model.json` files `pptx_to_label.py` writes, E5-28
    deletes the folder). E3 owns reading
    Drive files by range (E3-17, E3-28); E5's `open` takes E3's range source
    for `.mbs`.
- **Every push to `main` deploys to GitHub Pages**
  (`.github/workflows/deploy-pages.yml:3-5`), a build without Drive, whose
  users keep designs in the browser. Staging and production, which have
  Drive and the Sheets add-on, are promoted by hand (`DEPLOYMENT.md:73-86`).
  Half-done v6 work must never reach users through `main`, which decides
  the order below.
- **Way of working** (plan 10.7): one agent implements each story and
  another reviews it. A story that changes mb-studio-sdk and mb-studio has
  one issue and one PR in each; the SDK merges first and mb-studio re-pins
  with `npm run sdk:pin`, which refuses a commit that is not on the SDK's
  `main`.

## Shared acceptance criteria

These apply to every E3 story, in addition to its own criteria:

1. **Thermal output stays byte-identical.** The E2-02 plan records
   (mb-studio-sdk `fixtures/thermal-plan/`), the corpus thermal records
   (`tools/convert-v5/fixtures/expected/*.thermal.json` and
   `fixtures/v6/converted/*.thermal.json`, and from E3-46
   `fixtures/v6/corpus/`, where question 6 keeps them), the WASM goldens
   and the protocol fixtures do not change. Four changes are intended: E3-01
   adds a `v6` raster to the `image-crop-small` record, which today records
   the error "canvas is too large" (E1 question 4), and to the `images`
   record, whose two crops of a 1,200-pixel image print other pixels once
   read in permille (E1 question 4, which the converter reports as
   `image.crop_output_changes`; added on 2026-12-27); E3-52 adds a `v6`
   raster to the `colours`, `elements` and `media-continuous-fit` records,
   whose native lines v6 holds along the diagonals v5 drew them on, in boxes
   of no height, and draws turned (recorded on 2026-12-29 with decision 17);
   and E3-43 makes new text use embedded DejaVu Sans, which changes
   documents created after it and no fixture.
2. **Nothing changes for users before E3-23, but for decisions 17 and
   19.** Until
   the switch deploys, the editor opens and saves v5 as today, and
   `npm run check:v5-corpus` passes in the form E3-07 gives it. That form
   also converts each corpus `.editor.json`, exactly what a build before
   E3-07 stored in IndexedDB, as the browser converts such an entry when it
   reads it, and compares the result with the committed v5 file
   (`checkStoredEntries` in `tools/convert-v5-corpus/check.ts`, and
   `tests/pure/v5-corpus.test.ts`). A story from E3-08 to E3-15 that changes
   the model or the v5 writer keeps it passing, for example by converting
   `version: 4` entries with a frozen copy of the writer from before its
   change (added on 2026-12-27 with E3-07). Six small visible changes are
   named where they happen: the **Layer** field shows the paint order
   (E3-09), **Show cut line** leaves the undo history (E3-14), texts show
   their `{{...}}` expressions as written until the engine's evaluator is
   ready, about 66 ms after the worker starts (E3-22), a derived column is
   computed in the browser's language and on today's date wherever it
   prints or shows, as the batch print computed it, where the single-label
   outputs, the sheet panel, the canvas and the data panels used English
   and 1970-01-01, so one with `{{@date}}`, or with `number:` or
   `decimals:` in a browser set to French, changes there, and the canvas
   shows `{{@date}}` as today's date (E3-22, decision 18), a derived column
   whose formula fails stops a batch, a sheet or an export with "A template
   expression could not be evaluated." where it gave the TypeScript
   evaluator's text, such as "unknown field: missing" (E3-22; added on
   2026-12-30), and from E3-21,
   which sends the outputs the v6 document, an unedited v5 file previews,
   exports, prints and is measured as v6 draws it, still saving byte for
   byte (decision 17): a line the SDK drew along its box's diagonal prints
   along that diagonal, turned, with its outline's own width, as an edited
   line has since E3-52, and a fit-content roll whose lowest ink is such a
   line can be one dot row longer; a dashed, dotted or capped line in a box
   of no height that an editor before E3-52 or another writer saved prints
   its outline; and an image crop outside v6's range prints clamped, as
   criterion 1's `v6` rasters show. From E3-21b, whose mb-studio-sdk
   change mb-studio pins, a rotated element prints whole, and only gains
   dots (decisions 17 and 19): what its drawing held beyond the label's
   edge before the turn prints, so a steep diagonal line near the left or
   right edge prints the end nearest it, and a rotated text, image or code
   across an edge prints what turns onto the label; a rotated line's ends
   and a rotated triangle outline's corners, from an outline 4 to 8 dots
   wide (0.5 to 1 mm at 203 dpi) by shape, length and angle, and a rotated
   rectangle outline wider than its box's shorter side, print as the same
   element prints unturned; a rotated element whose drawing starts in the
   label's first column or row prints that column or row; and a
   fit-content roll whose lowest ink is such an element can be longer,
   never shorter. A page whose rotated part needs a layer of more than the
   engine's 100 million pixels, such as an A3 page at 600 dpi with a
   background turned 45 degrees, is refused as too large, where it printed
   with its corners blank.
3. **CI passes as it runs today.** mb-studio: `npm test`, `npm run check`,
   lint with the warning cap not raised (`--max-warnings 85`),
   `npm run format:check`, `npm run test:package`, `npm run check:workflows`,
   the browser suite and the visual baselines. mb-studio-sdk: its own CI.
   A visual baseline that changes is updated in the same PR, with the reason.
4. **English copy only** (D7). Each new string is in the story's English
   copy. Where the code shows a string through `tr` or `libraryText`
   (`apps/pwa/src/locale.ts:4-17`), which pick French outside an English
   Sheets session, the story passes the English text as both arguments
   until the French batch, and Appendix C lists the string.
5. **Accessibility (X4).** Every new action works from the keyboard, every
   new touch target is at least 44 px, and pages, profiles and units have
   screen reader names.
6. **Untrusted files (X6).** A file is checked against its limits before
   anything is inflated or parsed beyond them, and no error or notice
   quotes the file's content (the rule of E2's P17).
7. **Lengths shown to users** are millimetres until E3-40 lands and the
   document's unit after it.
8. **Each user-facing story updates the section of the user guide it
   changes** (plan 10.7); E3-47 covers the rest. The plan gets one dated
   handoff line per story.
9. Tools run in the dev shell (the shared `makersbrain` and `web` profiles
   of `~/projects-caddy/nix-dev-shells`), compiling cargo commands run as
   `cargo reapi -- <args>`, and every new dependency has its licence
   recorded (`npm run check:licenses`, and the SDK's dependency inventory).
10. Owner actions (Google Cloud console changes, the Drive conversion
    window, mb-infra merges, releases and tags) are manual steps in the
    acceptance criteria. Agents prepare them and never take them.

## Sizes and test levels

| Size | Effort for one developer |
| --- | --- |
| S | up to 1 day |
| M | 1 to 2 days |
| L | 2 to 3 days. Anything bigger is split. |

| Test level | Meaning |
| --- | --- |
| unit | `cargo test` in mb-studio-sdk, Vitest in `packages/studio-editor/tests`, `node --test` for scripts |
| contract | records both sides run: the corpus thermal records, the E2-02 plan records, the package oracle's `VALID` and `INVALID` tables and built cases, the converter's goldens as canonical bytes, the engine error fixtures |
| package | `npm run test:package` against the packed editor tarball |
| browser | the Playwright suite and the visual baselines |
| perf | a timing at 4x CPU throttling in desktop Chromium: the median of at least 5 runs, recorded in the PR or by a separate perf job, never a required browser test (as in E2); X2's phone run is manual |
| release | `npm run test:pwa-release`, a production build under a sub-path with the service worker |
| emulator | a print to `mb-printer-emulator`, run by hand on a Linux machine |
| manual | an owner step, a Drive console change, or a check on a device that CI does not have |

## Where each contract lives

| Contract | Home | What E3 does with it | Stories |
| --- | --- | --- | --- |
| v6 schema and fixtures | mb-studio-sdk `schema/studio-v6.schema.json`, `fixtures/v6/` | The editor's model becomes the generated types; the schema becomes stable when E3 ships, at E3-23's merge (`VERSIONING.md:37`) | E3-08 to E3-15, E3-23, E3-26 |
| Canonical flat file | the converter's output rules (E1-12, task 4) and its goldens | The TypeScript writer produces the same bytes | E3-16 |
| `.mbs` package | `schema/studio-package.md`, `fixtures/package/`, the reference reader | The TypeScript reader runs the oracle's tables; the writer follows P19 | E3-17, E3-18 |
| `Engine` | `engine/engine.ts`, `docs/engine-api.md` | Implemented for v6 over the projection; replaces `validateV6` and `StudioValidator` | E3-01 to E3-06, E3-21, E3-21b |
| v6 to v5 projection | new, `mb_studio_render::project` | Renders v6 through the v5 code until E4; feeds the agent and the cloud until C2 | E3-01, E3-02, E3-06 |
| Output profile | `schema/studio-output-profile.md` | The document's profiles drive output; bindings stay E6a-07's (`output/output-binding.ts`) | E3-14, E3-38, E3-39 |
| Sheets template contract (C3) | `integrations/google-sheets/README.md#template-contract-for-v6-c3` | Its tests are written first; templates stay flat; packages refused | E3-27, E3-30 |
| Drive registration (C4) | `DEPLOYMENT.md` step 2, mb-infra `environments/studio-google-drive.json`, the OAuth plan | The owner registers the type per environment | E3-28, E3-32 |
| Package reader and writer | the S7 record and `spikes/s7/` | Moved into the editor package, run in the engine worker | E3-17, E3-18 |
| Format adapter | `formats/format-adapter.ts` (types only, E5) | Unchanged; E3's file code is written so E5 can wrap it | E3-16 to E3-18 |

## How the editor reaches v6

The editor's model is version 4 (`model/model.ts:279-292`); files and SDK
calls are v5, through `toSdkDocument` and `toThermalDocument`
(`engine/sdk-document.ts:113-120`). The model is read by 125 files: 106 in
the editor package (26,252 lines) and 19 in the PWA (5,107 lines), plus 68
of the 84 test files. Changing its type in one commit would be far bigger
than L, and every push to `main` deploys. E3 therefore moves in three
stages, beside an engine track.

**The engine track (E3-01 to E3-06)** gives the `Engine` its v6 methods
without a v6 renderer. A new module of `mb-studio-render`, the projection,
turns one v6 page and an output profile into the v5 document the editor
sends to print today: geometry, paint order, groups, colours, stories,
resources by hash, and the profile's dpi, media and raster settings. What
v5 cannot draw (polygons, stars, paths, gradients, patterns, dashes, rounded
corners, round caps and fitted QR codes) the editor turns into SVG drawings
today (`engine/thermal-svg.ts:13-23`, `sdk-document.ts:299-311`); the
projection draws the same SVGs in Rust. The acceptance test for the whole
track is the corpus: projecting each converted golden and rendering it gives
its thermal record's raster. E4 then replaces the projection with the scene,
behind the same `Engine` API.

**Stage 1, convergence (E3-07 to E3-15).** The in-memory model becomes the
v6 one field family at a time, on `main`, with no behaviour change. Each
step replaces part of `model.ts` with the generated types and changes every
reader of that part; `sdk-document.ts` and `editor-metadata.ts` keep
writing the same v5 files and the same thermal input, which
`check:v5-corpus` proves at every step. E3-07 first stores browser
documents as v5 file values instead of the in-memory model, so no step
breaks a user's library or autosave. After E3-15 the editor holds a
one-page `StudioDocument` and still saves v5.

A v5 file holds values the v6 model has no place for: the media's
orientation, the editor's resource ids, **Show cut line**, constraints of
the kinds `inside-media` and `min-size`, and editor-state values that v6
rounds or normalises. Saving a file opened before a step must still write
the bytes it would have written, so these values ride in a **carry** beside
the document (E3-07 defines it). The carry exists only to keep v5 files
byte-identical during the convergence, and E3-25 deletes it with
`sdk-document.ts`. It is the cost of converging on `main` (question 1);
an integration branch would not need it.

**Stage 2, the switch (E3-16 to E3-26).** The flat file reader and writer
and the package reader and writer are built and tested while unused. Then
the editor previews, exports and prints through the v6 engine (E3-21), and
its other engine calls follow (E3-21b), and it evaluates templates there
(E3-22), still saving v5. E3-23 is the switch: the editor opens and saves
v6 flat files and packages, refuses v5 files, and the four known v5 files
in the repository are replaced by their converted goldens in the same PR.
E3-24 clears the v5 browser documents in the same release. GitHub Pages
gets both at merge. Staging and production get them in the switch release
(E3-49), once Drive and Sheets handle v6 (E3-28 to E3-30), and the team's
Drive files are converted in one announced window right after the
production promote (E3-31). E3-25 and E3-26 then delete the v5 code and
give the types their Studio names.

**Stage 3, after the switch (E3-33 to E3-44).** The features users see:
pages and the Pages panel (U2), every record printing every page (D5), the
page setup and the thermal output, Home's profiles (W10), the
document's unit, saved guides (W12), embedded DejaVu Sans for new text
(W7) and the name Proof. Drive gets packages and thumbnails (E3-28,
E3-29), and the owner registers the package type (E3-32).

Question 1 asked the product owner to confirm this order against the
alternative, a long-lived integration branch merged once; the owner
confirmed it on 2026-12-27.

## Order

```text
Track A, engine            E3-01 -> E3-02 -> E3-04 -> E3-05;  E3-04 -> E3-06
(mb-studio-sdk, then        E3-03 -> E3-04;  E3-15 -> E3-06's mb-studio half
mb-studio)
Track B, convergence       E3-45 before E3-09;  E3-27 first, as the Sheets guard
(mb-studio)                E3-07 -> E3-09 -> E3-10 -> E3-11 -> E3-12 -> E3-14 -> E3-15
                           E3-07 -> E3-08 (any time after E3-07);  E3-07 -> E3-13 -> E3-12
Track C, files and         E3-16 (any time);  E3-17 (S7 reported) -> E3-18
the switch                 E3-13 + E3-07 -> E3-19 -> E3-20
                           E3-15 + E3-16 + E3-05 -> E3-21 -> E3-22 (also E3-04);  E3-21 -> E3-21b
                           E3-06 + E3-16 + E3-17 + E3-18 + E3-20 + E3-21b + E3-22 + E3-27 -> E3-23, with E3-24
                           E3-23 -> E3-25 -> E3-26
Track D, Drive, Sheets     E3-23 -> E3-28 -> E3-29;  E3-23 + E3-28 -> E3-30
and the switch release     E3-31 tool (any time);  E3-28 -> E3-32 (owner, per environment)
                           E3-23 + E3-28 to E3-30 + E3-31 tool -> E3-49 (owner) -> E3-31 run (owner)
Track E, pages, profiles   E3-26 -> E3-33 -> E3-34 -> E3-35 -> E3-36
and units                  E3-33 + E3-21 -> E3-37;  E3-23 -> E3-38 -> E3-39
                           E3-23 -> E3-40 -> E3-41;  E3-33 -> E3-42
                           E3-23 -> E3-43;  E3-21 -> E3-44
Track F, release           E3-31 run + E3-05 -> E3-46
                           E3-19 + E3-28 + E3-34 -> E3-48;  everything -> E3-47 -> E3-50 (owner)
```

- **Can start immediately:** E3-01, E3-03 (mb-studio-sdk), E3-07, E3-16,
  E3-17, E3-27 and E3-45 (mb-studio), and the tool of E3-31. Spike S7 has
  reported (its record is under review); E3-17 starts from its code.
- **E3-45 lands before E3-09.** `tools/pptx-to-label/save.mts` imports the
  model's functions (`:8-9`), which E3-09 and E3-15 change.
- **The convergence stories are sequential.** They change the same files
  (`model.ts`, `core/commands.ts`, `sdk-document.ts`, `editor-metadata.ts`,
  the canvas and the inspector), so they merge one at a time. E3-08 and
  E3-13 are the exceptions that can run beside another one.
- **The switch merges as one change and is released in one window.** E3-23
  and E3-24 merge together, and GitHub Pages serves them at once. The
  switch release (E3-49) promotes them to staging and production once
  Drive and Sheets handle v6 (E3-28 to E3-30), and the owner runs the
  Drive conversion window (E3-31) right after the production promote, as
  the runbook's step 6 says. Before it, the team runs the runbook's dry
  run and the product owner announces the window; S7's real-Drive check
  passed on 2026-12-27. Production promotes are frozen from E3-23's merge until
  E3-49; a production hotfix in that time goes on a branch from the last
  commit before the switch (E3-49, task 2).
- **Pages wait for the names.** E3-33 starts after E3-26, so the
  multi-page work does not merge against the rename of 125 files. After
  E3-15 the types are already aliases of the generated ones, so E3-33
  could start after E3-23 instead and save E3-25 and E3-26 on the longest
  chain (2 to 4 days), at the price of merging against the rename.
  Question 14 keeps the order (decided 2026-12-27).
- **Four agents.** One way to keep four busy: agent 1 takes track A, then
  E3-21, E3-21b and E3-22; agent 2 takes E3-45 and the convergence chain;
  agent 3 takes E3-16, E3-27, E3-17, E3-18, E3-19 and E3-20; agent 4 takes
  the E3-31 tool, E3-13 and E3-08 beside agent 2, then waits for the switch
  and takes track D. After E3-26, agents 1 and 2 take track E and agents 3
  and 4 the rest.

## Stories

### E3-01 Project a v6 page onto a v5 document

As the Studio developer, I want the engine to turn one page of a v6
document and one of its output profiles into the v5 document that today's
renderer draws, so that the editor can preview, export and print v6 with
the dots it prints today until E4 builds the scene.

- **Repository:** mb-studio-sdk.
- **Serves:** labels unchanged.
- **Tasks:**
  1. Add `mb_studio_render::project` (behind the `v5` feature) with one
     entry, `project_page(document, page, profile, options)`, which returns
     a `v5::Document`. It writes what the editor's `toThermalDocument`
     writes today (`packages/studio-editor/src/engine/sdk-document.ts:210-363`),
     read from v6 instead of the v4 model:
     - the page's size, round trim (`shape: round`), zones and background,
       and the profile's dpi (or `options.dpi` for a profile without one),
       `media.printableBounds` and `media.continuous`;
     - the elements in array order, as v5 `zOrder`; a group's `children`
       as v5 `children` and `groupId`; visibility, lock and opacity as the
       v5 fields;
     - colours: a swatch reference becomes the swatch's `color`, and a
       literal keeps its hex value;
     - a text frame and its story become a v5 text element with its runs,
       size, letter spacing, alignment and line height (absent stays absent:
       the v4 layout, E1 question 3); a `builtin: bitmap-8x8` font becomes
       `fontResource: null`, and an outline font its resource;
     - images and SVGs name their resource by hash; the profile's `raster`
       becomes the `makersbrain.render:dither` extension and each image's
       `rasterHint` its entry in `makersbrain.render:images`, as
       `sdk-document.ts:223-230` and `:356-361` write them;
     - an image crop is read as permille of the source (E1 question 4), so
       the projection converts it to the source's pixels, which v5 reads.
  2. `options.thermal` chooses between the two v5 forms the editor writes
     today: `toThermalDocument` for printing, PNG and PDF, which draws a
     fitted QR code (E3-02), and `toSdkDocument` for the local agent and the
     cloud, which keeps it a native code (`sdk-document.ts:113-120`,
     `:299-311`; E3-06).
  3. The projection reads no resource bytes except an image's header for
     its pixel size; resources stay in the store by hash (E2-35). E5-11
     makes one exception, for the agent and cloud form of E3-06: it turns
     WebP, GIF and EXIF-rotated JPEG images into derived PNGs, stored in
     the resource store by their derived hash, because v5 reads PNG and
     JPEG only and ignores EXIF orientation.
  4. Elements the v5 renderer cannot draw are refused with
     `project.unsupported` and the element's index until E3-02 draws them.
  5. A test projects every converted golden (the 18 corpus documents of
     `tools/convert-v5/fixtures/expected/`; the four of
     `fixtures/v6/converted/` are copies of four of them,
     `atelier-products`, `example-label`, `product-label` and
     `sdk-v5-text`) and renders it as the thermal record was made.
- **Acceptance criteria:**
  - Each golden whose thermal record has no editor drawing (`colours`,
    `example-label`, `media-continuous-fit`, `media-continuous-fixed`,
    `media-rectangle`, `media-round`, `product-label`, `resources`,
    `sdk-v5-text`) renders to its record's `editor` raster: the same width,
    height, black count and SHA-256.
  - `images`, whose record also has no editor drawing, renders to a `v6`
    raster added to its record: the editor's print document with its two
    crops of the 1,200 by 4 pixel image read in permille, which v5 read as
    pixels (E1 question 4; the converter reports both with
    `image.crop_output_changes`). Amended on 2026-12-27, when E3-01 found
    that the criterion above could not hold for `images`.
  - `image-crop-small`, whose record is today's error "canvas is too large"
    because v5 read the crop as pixels, renders the cropped quarter of the
    image; its new raster is added to the record with the E1 question 4
    reason.
  - The projection never panics on any valid v6 fixture: it returns a
    document or a typed error.
- **Test level:** unit, contract.
- **Size:** L.
- **Depends on:** none.
- **English copy:** none; `project.unsupported` is internal and replaced by
  E3-02.

### E3-02 Draw in the projection what v5 cannot draw

As the Studio developer, I want the projection to draw, as SVG resources,
every element the editor turns into an SVG drawing today, so that shapes,
gradients, patterns, dashes and fitted QR codes print the same dots after
`thermal-svg.ts` and `thermal-qr.ts` are deleted.

- **Repository:** mb-studio-sdk.
- **Serves:** labels unchanged.
- **Tasks:**
  1. Port `printsAsSvg` and `thermalSvgResource`
     (`packages/studio-editor/src/engine/thermal-svg.ts:13-72`) to Rust, in
     the projection: polygons, stars and paths always; rectangles,
     ellipses, triangles and lines when filled with a pattern or a gradient
     of at least two stops, dashed, a rectangle with rounded corners, or a
     line with round or square caps; the box3d face fills, path fill rules
     and rounded polygons and stars. The element becomes a v5 `svg`
     element whose drawing carries its opacity, as `sdk-document.ts:233-238`
     does.
  2. Port the fitted QR code (`engine/thermal-qr.ts:15-40`, used by
     `sdk-document.ts:299-311`): modules snapped to printer dots, ink snapped
     to black or white.
  3. Write the SVG text as the TypeScript does, number formatting included,
     so resvg draws the same pixels.
  4. Too few dots for a fitted QR code is the typed error
     `render.qr_too_small`, with the dots it needs in `details`; it joins
     the engine error fixtures.
- **Acceptance criteria:**
  - Every golden whose record lists editor drawings (`atelier-products`,
    `common`, `elements`, `groups`, `shapes-drawn`, `template`, `text`)
    renders to its record's `editor` raster. With E3-01 that is every
    raster record of the corpus.
  - The QR matrix the Rust encoder builds equals the editor's
    (`core/codes/encoders.ts`, the `qrcode` npm package) for every QR code
    in the corpus and the Sheets templates. If the two encoders choose
    another version or mask for some data, the story records the
    difference and the cases in the PR, because the canvas and the printer
    would then draw different modules.
  - Projecting a document with no drawn element writes no SVG resource.
- **Test level:** unit, contract.
- **Size:** L.
- **Depends on:** E3-01.
- **English copy:** the message of `render.qr_too_small`, which replaces
  `thermal-qr.ts:20`: "This QR code needs at least {dots} printer dots.
  Enlarge it or shorten its data."

### E3-03 Evaluate templates on v6 in Rust

As the Studio developer, I want the engine to fill a v6 document with a
record, compute its derived columns and list the fields its expressions
read, so that the TypeScript evaluator can be deleted (plan, phase 3).

- **Repository:** mb-studio-sdk.
- **Serves:** labels unchanged; B (data batches).
- **Tasks:**
  1. Lift the expression code out of `src/v5/template.rs` into a
     version-neutral `mb_studio_render::template` (E2 question 2), with the
     v5 functions as wrappers. The v5 tests and the equivalence goldens do
     not change.
  2. `materialize(document, record)`: a copy of the v6 document with every
     expression resolved in story texts and runs, barcode and QR `data`,
     after the record's derived columns (`data.derived`, in order) are
     computed. Today only the TypeScript computes them
     (`core/template/derived.ts:34-52`): the SDK checks that their
     expressions parse (`src/model/rules.rs:774-785`) and the v5 code reads
     the fields it is given (`src/v5/template.rs:46-87`).
  3. `fields(document)`: the field names the document's expressions read,
     in the order of `placeholderFields` and `documentInputs`
     (`core/template/placeholders.ts:5-42`), with the derived columns
     apart. The Sheets README requires that "the engine's field extraction
     must return the same names as `placeholderFields`".
  4. Quantity: `quantityField` names a field or a derived column
     (`rules.rs:787-795`); `materialize` returns the copy count it reads,
     as `reviewQuantities` does today (`output/print/quantities.ts:6-27`).
- **Acceptance criteria:**
  - For the corpus `template` golden, the Sheets templates and the
    template cases of `packages/studio-editor/tests/pure/derived.test.ts`
    and `placeholders.test.ts` (run by a test that reads their inputs),
    `materialize`, the derived values and `fields` equal what the
    TypeScript functions give.
  - An expression the TypeScript evaluator throws on gives the engine's
    `template.*` error, as E2-39 checks for `evaluate`.
- **Test level:** unit, contract.
- **Size:** L.
- **Depends on:** none.
- **English copy:** none.

### E3-04 Render, measure and materialize v6 in the engine

As the Studio developer, I want `renderPage`, `measure`, `materialize`,
`planZoneBatch` and `materializeZoneBatch` to take v6 documents, so that
the editor's previews, fit-content rolls and batches can move to v6.

- **Repository:** mb-studio-sdk, then mb-studio (one PR each).
- **Serves:** labels unchanged.
- **Tasks:**
  1. In `mb-studio-wasm`, export the five `Engine` methods of
     `engine/engine.ts:419-433` over the projection and E3-03, as
     `docs/engine-api.md` names them. `renderPage` renders the projected
     page with `render_mono_page`
     (`crates/mb-studio-wasm/src/lib.rs:1081-1100`) and returns it as
     `RgbaImage` (black and white, opaque); the page keeps its media in
     micrometres for the printer side, as E2-08 asked ("E3 keeps the media
     on the page"). A profile whose colour space is not `mono` is drawn in
     black and white too, at `RenderOptions.dpi`, because every preview and
     export of a design is 1-bit today (`App.svelte:388-399`); E4 draws
     colour.
  2. `measure` returns `MeasureResult` per page (`engine.ts:196-207`) from
     `measureDocument`'s layout, with a `layoutVersion` that changes with
     the SDK build.
  3. On the worker host, add the methods to the method table
     (`engine/document-methods.ts:40-78`) with their documents bounded by
     `boundDocument` (`:80-93`).
  4. Resources the store refused (`resource.store_full`, E2-47) travel in
     the call's document as `dataBase64`, as a flat file holds them.
  5. The projection calls the v5 code's `*_with_limits` functions
     (`src/v5/export.rs:26-224`, `src/v5/materialize.rs:82-188`) with the
     v5 limits (`src/v5/limits.rs:40-56`) except the two resource byte
     limits, `max_resource_bytes` and `max_decoded_resource_bytes`, which
     are 8 MiB today and become X3's 50 MB, so that an image a package
     accepts can be previewed and printed (question 12). The pixel limits
     (25 megapixels per image, 100 pages per call) stay until E4 sets the
     renderer's own (E1 question 10), and an image over them is refused
     with the existing typed error.
  6. The worker's package reader (E3-17) puts resources page by page as
     they are needed, never the whole package, since X3 allows 500 MB and
     the store stops at 256 MiB (E2-47).
  7. E3-22's synchronous callers need what E3-03 computes in Rust, and the
     `Engine` has neither: `evaluate(source, context)` takes a record
     without derived columns (`engine.ts:412`,
     `core/template/context.ts:6-18`).
     So add two inline-host methods, with their bindings in
     `mb-studio-wasm`, to `engine/engine.ts` and `docs/engine-api.md`:
     `fields(document)`, which returns E3-03's field names and derived
     columns, and `resolveRecord(document, record, context)`, which returns
     the record with its derived columns computed, or the `template.*`
     error of the first derived column that fails. The worker's method
     table gets both as asynchronous methods, for a page without an inline
     host. This widens E2's `Engine` contract, additively: the CHANGELOG of
     the `/engine` entry point names both methods.
- **Acceptance criteria:**
  - `fields` and `resolveRecord`, inline and in the worker, give what the
    TypeScript `documentInputs` and `resolvedRecords` give for the
    `template` golden, the Sheets templates and the cases of
    `derived.test.ts` and `placeholders.test.ts`.
  - The worker's `renderPage` of each converted golden, sent as v6, gives
    the same raster as E3-01 and E3-02 in Node, in Chromium and in the
    worker.
  - `materialize` and `materializeZoneBatch` of the `template` golden with
    its records give the documents E3-03 gives, and the zone batch plans
    equal today's `planZoneBatch` for the same zones and record count.
  - Each method rejects only with an `EngineError`, with fixtures.
  - A page with a 20 MB JPEG renders; one with an image over 25 megapixels
    is refused with its typed error.
- **Test level:** unit, contract, browser.
- **Size:** L.
- **Depends on:** E3-01, E3-02, E3-03.
- **English copy:** none.

### E3-05 Export, plan sheets, import PDFs and plan prints on v6

As the Studio developer, I want `export`, `planSheet`, `importPdf`,
`importLaPoste` and `planPrint` on v6, so that every output and import the
editor has today can take a v6 document.

- **Repository:** mb-studio-sdk, then mb-studio.
- **Serves:** labels unchanged; B.
- **Tasks:**
  1. `export` (`engine.ts:283-297`): `pdf` renders each page of each
     record through the projection with `render_batch_pdf`, or with
     `build_sheet_pdf_json` for a `label-sheet` profile's imposition; `png` uses
     `render_png`. A raster export takes the profile's `dpi`, which the
     schema allows on every kind (`schema/studio-output-profile.md`, row
     `dpi`), and 300 for a profile without one; `ExportRequest.dpi` stays
     `png` only (`engine.ts:283-297`). `svg` and `cut` are refused with
     `export.unsupported` until E4 and E6b; the editor's SVG export stays
     `formats/svg-export.ts`.
  2. `planSheet` takes the profile's imposition in micrometres, as
     `output/sheets/normalize.ts:71-77` sends sizes today; lift the v5
     sheet planning into a version-neutral module (E2 question 2).
  3. `importPdf` returns `ImportedContent` and `importLaPoste` returns
     `LaPosteStamp[]` (`engine.ts:438-440`) in v6 terms, and the La Poste
     crop is lifted (E2 question 2). This story's mb-studio half adds the
     methods to the worker and tests them there; the editor's callers move
     in E3-21b, split from E3-21 (decision 16), once the editor holds a v6
     document (E3-15), and only then does it stop building a v4 document
     from a La Poste slot (`printer-sdk-adapter.ts:986-1011`).
  4. `planPrint` (`engine.ts:441-452`) takes a v6 `PrintSource`: each
     document's pages for its profile, or a template and its records,
     rendered through `renderPage` and planned in the worker as E2-45a
     does today.
- **Acceptance criteria:**
  - A batch PDF and a sheet PDF of the `template` golden with three records
    equal, page for page, the PDFs today's adapter writes from the same v5
    document (`exportPdf`, `exportSheetPdf`), apart from the PDF's
    creation metadata if any.
  - The E2-02 plan records, replayed from the converted goldens through
    `planPrint`, give the same plan bytes.
  - A La Poste PDF fixture gives the same stamps and slot images as today.
  - A PDF export of a `pdf` profile without `dpi` renders at 300 dpi.
- **Test level:** unit, contract, browser.
- **Size:** L.
- **Depends on:** E3-04.
- **English copy:** the message of `export.unsupported`: "This export
  format is not available yet."

### E3-06 Send v5 and v4 to the agent and the cloud until C2

As the Studio developer, I want the local agent and the cloud to keep
receiving the documents they accept, so that printing through them works on
v6 until C2 (E1 question 7).

- **Repository:** mb-studio-sdk, then mb-studio.
- **Serves:** labels unchanged.
- **Tasks:**
  1. An engine method, `projectForPrint(document, profile, records)`,
     returns the v5 documents of a job as JSON with every resource's
     `dataBase64` filled from the store, because both services take whole
     documents over HTTP. It is marked in `engine.ts` and in
     `docs/engine-api.md` as deleted by C2. Since E3-04 allows images of
     50 MB, the JSON can outgrow what the services accept. The agent
     refuses a `/v1/jobs` body over its `max_document_bytes`, 6 MiB by
     default and reported in `/v1/capabilities`, inside the 8 MiB it allows
     any request; the cloud refuses a request over 8 MiB, and the agent then
     refuses a cloud job whose request is over its `max_document_bytes`
     (mb-printer-cli `src/api/jobs.rs:556`, `src/cloud/store.rs:136` and
     `src/config.rs:134-139` at `45e9cd9`, mb-print-cloud `src/api.rs:569`
     and `src/config.rs:41-43` at `17d874a`; all configurable). So a job is
     at most 6 MiB of request JSON on both routes by default (found in
     E3-06's mb-studio-sdk half, MakersBrain/mb-studio-sdk#19). The caller
     passes the limits, 6 MiB per request less its envelope and 6 MiB per
     document unless the route says otherwise, and `projectForPrint`
     refuses a job over them with the typed error `print.too_large` before
     anything is sent. E5-11 adds derived PNGs to
     this form (E3-01, task 3).
  2. `output/print/local-api.ts` (`sdk()` at `:329-332`) and
     `output/print/cloud.ts` (`:142`, `:186`) send its result; the agent
     without the `document-v5` feature (`local-api.ts:160`, `:191`) and the
     cloud, which accepts only version 4, get it through
     `downgradeSdkDocument`.
  3. Move `downgradeSdkDocument` (`engine/sdk-document.ts:137-168`) and
     `runsDrawing` (`engine/text-runs-svg.ts:43-148`), which it uses for
     text with runs, into `output/print/v4-downgrade.ts`, with a comment
     that C2 deletes it. E4 then cannot delete `text-runs-svg.ts` before C2
     (Appendix D, F5).
- **Acceptance criteria:**
  - For each converted golden, the v5 JSON `projectForPrint` returns (the
    projection with `thermal` off) equals `toSdkDocument` of today's editor
    document for the same v5 file as the v5 renderer reads it, apart from
    the `makersbrain.editor:state` extension, which v6 has no counterpart
    for, and resource ids, which become hashes; its downgrade equals today's
    downgrade the same way. The JSON may differ where nothing drawn changes,
    as E3-01's review found on 2026-12-27: the orientation is written from
    the page's shape, filled shapes without an outline get `strokeWidth` 0,
    `quietZone` is always written, only the resources the page uses are
    listed, derived columns are labelled with their name, a black fill or
    outline the editor leaves out is written `#000000`, and elements the
    converter renamed or dropped differ; mb-studio-sdk's
    `tools/convert-v5/tests/projection.rs` (`read_as_drawn`) compares that
    way. Rendered by the v5 renderer, both give the golden's `saved` raster
    where its record has one, except `product-label` and `sdk-v5-text`,
    which give their `editor` raster because the editor adds the `auto`
    dither when it opens them, and `images` and `image-crop-small`, whose
    `projectForPrint` form gives their `v6` raster (E1 question 4).
  - The local-agent browser test (`tests/browser/local-api-process.spec.ts`)
    and the cloud print test (`cloud-print.spec.ts`) pass on v6 documents.
  - A job with a 20 MB image is refused with `print.too_large` and its
    message, and nothing reaches the mock service.
- **Test level:** unit, browser.
- **Size:** M.
- **Depends on:** E3-04 (the mb-studio-sdk half); E3-15 (the mb-studio
  half, which sends the editor's v6 document and exists only once the
  editor holds one).
- **English copy:** `print.too_large`: "This design is too large to print
  through {service}. Use smaller images, or print from this device."

### E3-07 Store browser documents as files, define the carry, and guard the convergence

As the Studio developer, I want the browser to store documents in the v5
file's form, the values v6 drops kept beside the document, and the corpus
check to compare only files and thermal input, so that changing the
in-memory model step by step never breaks a user's library or autosave,
and the check still proves that nothing else changed.

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:**
  1. `EditorDatabase` stores today's in-memory model, structured-cloned, in
     `documents` and `autosaves` (`persistence/database.ts:78-99`). Store
     the v5 file's JSON value instead (`toSdkDocument` of the portable
     document), and read it back through `fromSdkDocument`. An entry still
     in the old form (`version: 4`) is converted with today's code when it
     is read, and written back.
  2. Every reader of `documents` already goes through `listDocuments()`
     (`routes.svelte.ts:99`, `sources/browser.ts:93`, `:181`,
     `LibraryPanel.svelte:20`, `ui/data/DataView.svelte:230`,
     `TemplatePicker.svelte:35`, `Review.svelte:165`) except the Sheets
     `Review.svelte:146`, which calls `database.get('documents', id)`. It
     gets `getDocument(id)`, and both decode the stored form. Decoding runs
     `fromSdkDocument` for each listed document, and every autosave runs
     `toSdkDocument`, which builds the SVG drawings of shapes even for a
     file (`sdk-document.ts:212`), so the criteria below time both.
  3. `check:v5-corpus` compares three outputs per corpus file with the SDK's
     committed copy (`tools/convert-v5-corpus/build.ts`, header): the v5
     file, the thermal input and `.editor.json`, which is the in-memory
     model as `parseDocument` reads it back. The convergence changes that
     model on purpose, so the check stops comparing `.editor.json`; it keeps
     comparing the v5 file and the thermal input byte for byte, and keeps
     its round trip and coverage checks. The SDK's committed `.editor.json`
     files stay as the converter's parity input (E1-13). (Done, 2026-12-27:
     each `.editor.json` is also what a build before E3-07 stored, so the
     check converts it as task 1 converts an old entry and compares the
     result with the v5 file; shared criterion 2 keeps that passing.)
  4. Define the carry (`core/v5-carry.ts`, deleted with `sdk-document.ts`
     in E3-25): what a v5 file holds and the v6 model has no place for. It
     lives in `core/`, not `engine/`, because the store, the clipboard and
     the database hold it, and the layer rules (`eslint.config.js`) let
     `core` and `persistence` import only the model and core; for the same
     reason `EditorDatabase` takes the v5 writer as a codec
     (`storedDocuments` in `formats/files.ts`).
     - Its type: `{ document, resources, elements }`. `document` holds
       document values (the media's `orientation`, **Show cut line**);
       `resources` the editor's resource id of each resource, by SHA-256;
       `elements` one entry per element id.
     - An element's entry holds the editor-state values of that element
       (`editor-metadata.ts:38-85`) that the v6 model cannot hold exactly:
       constraints of the kinds `inside-media` and `min-size`, and the exact
       form of a value that v6 rounds or normalises (millimetres with more
       than three decimals, a colour that is not hex). Each exact form is
       stored with the v6 value it was read as, and `toSdkDocument` writes
       it only while the model still holds that value: an unedited field
       saves its original bytes, an edited one saves what today's editor
       writes for the new value.
     - Where it lives: in memory, beside the document in `EditorStore`
       (`ui/store.svelte.ts`), outside the undo history (`core/history.ts`);
       `replace` (`:118-123`) swaps it with the document. `fromSdkDocument`
       fills it, and nothing removes an entry until the document is
       replaced, so undo and redo always find it. `toSdkDocument`
       writes the entries of the elements present. The stored entry needs
       none of its own, because it is the v5 file, which holds these
       values (task 1).
     - Duplicate and paste copy the source element's entry to the new id,
       as today's commands copy the whole element; the clipboard holds the
       entries of the elements it copied. An inserted element has none and
       is written as today's editor writes a new element.
     - It starts empty. Each convergence story that drops a value from the
       model moves it here, with a unit test: E3-10 and E3-11 the exact
       forms, E3-13 the resource ids, E3-14 the orientation and **Show cut
       line**, E3-15 the two constraint kinds. `coordinateSystem` needs no
       entry: `toSdkDocument` writes a constant (`sdk-document.ts:344`).
     - Every writer takes it: `toSdkDocument(document, carry)` and
       `toThermalDocument(document, carry)`, because the thermal input
       holds editor state too (`common.thermal-input.json` has the 24
       constraints). Their callers pass the store's carry: the browser
       store and autosave (task 1); `serializeDocument` (`files.ts:25`) for
       Save, the Drive save (`google-drive/session.svelte.ts:292`) and
       Export JSON (`App.svelte:311`); Drive's size check
       (`google-drive/assets.ts:201`); the print serialisations, whose JSON
       the job journal keeps as the submission snapshot
       (`output/print/direct.ts:122`, `:181`, `local-api.ts:330`,
       `cloud.ts:142`, `:186`); the adapter's v5 calls
       (`printer-sdk-adapter.ts:468-601`); and the corpus tool
       (`tools/convert-v5-corpus/build.ts:121`, `:161`). A print request
       carries the carry beside its documents; a record's materialized copy
       keeps the element ids, so the same entries apply.
- **Acceptance criteria:**
  - A browser test seeds IndexedDB with a library document, an autosave and
    a Sheets library template written by today's build; after the change
    they open, list and print as before, and are stored in the new form.
  - `check:v5-corpus` passes, and fails when one byte of a v5 file or a
    thermal input changes.
  - At 4x CPU throttling (perf): autosave of the largest corpus file,
    `product-label.mbs.json` (181,742 bytes), stays under 100 ms (X2), and
    Home's recent list shows 50 stored documents in under 1 s.
  - A unit test duplicates, deletes and undoes an element with a carry
    entry, and the saved v5 file holds the entry's values each time.
  - `rg "toSdkDocument\(|toThermalDocument\("` finds no call without a
    carry outside the tests.
- **Test level:** unit, browser, perf.
- **Size:** M.
- **Depends on:** none.
- **English copy:** none.

### E3-08 Use the v6 names for codes (W9)

As the Studio developer, I want the editor's code elements to use the v6
names, so that the model and the files agree and the names change once.

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:** rename `qr` to `qr-code`, `value` to `data`, `upca` to
  `upc-a` and `showText` to `humanReadable` in the model
  (`model/model.ts`, the barcode and QR elements) and every reader: about
  68 lines in 20 editor and PWA files (decision W9), among them
  `core/codes/machine-readable.ts`, `ui/inspector/CodeSection.svelte`,
  `core/insert.ts`, `formats/svg-export.ts:156-173`,
  `core/template/materialize.ts:18-23` and `placeholders.ts:20-22`. The
  translations in `engine/sdk-document.ts` (`:289-320`, `:500-516`) become
  plain copies.
- **Acceptance criteria:**
  - No string `'qr'` remains as an element type, and the v5 files and
    thermal inputs are unchanged (`check:v5-corpus`).
  - Layer names and the inspector show the same text as before.
- **Test level:** unit, browser.
- **Size:** S.
- **Depends on:** E3-07.
- **English copy:** none.

### E3-09 Paint order and group children (W2)

As the Studio developer, I want the element list's order to be the paint
order and groups to own their children, so that the model has no `zIndex`
or `groupId`, as v6 says.

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:**
  1. Remove `zIndex` and `groupId` from `ElementBase` (`model/model.ts:108`,
     `:113`) and rename `childIds` (`:256`) to `children`. The list's order
     is the paint order, bottom first; `indexDocument` derives each
     element's parent (`model.ts:393-417`).
  2. Reading a v5 file orders the elements by a stable sort on `zOrder`,
     ties kept in array order. That is how the v5 renderer paints
     (`sort_by_key`, `src/v5/render.rs:162`), how the canvas paints today
     (`ElementLayer.svelte:149`, a stable `sort`) and how the converter
     orders (`tools/convert-v5/src/pages.rs:427`). Real files have gaps and
     repeats in `zOrder`, and an array order that differs from the paint
     order: `reorderElement` renumbers `zIndex` but never moves the array
     (`core/commands.ts:817-838`), and an insert takes
     `zIndex: elements.length` (`core/insert.ts:219`), which repeats a
     value after a delete. A new element now goes on top of the list.
  3. Commands: `reorderElement` (`core/commands.ts:817-838`) moves the
     element in the list; `duplicateElements` (`:687`) inserts each copy
     above its source; `groupElements`, `createGroup`, `moveToGroup` and
     `ungroup` (`:839-966`) keep each group's `children` in paint order;
     `patchElement` refuses `children` (`:170`); `assertGroupInvariants`
     (`:102`) checks the new form.
  4. Every other reader of `zIndex`, `groupId` or `childIds`: the canvas
     sort (`ui/canvas/ElementLayer.svelte:149`), `core/layers.ts:47`,
     `core/geometry/snapping.ts:173`, `ui/components/Inspector.svelte:50`,
     `Layers.svelte:42`, `:48`,
     `:59`, `:95`, `element-style.ts:18`, `formats/svg-export.ts:44`,
     `core/clipboard.ts:16-17`, `core/geometry/boolean-operations.ts:33`,
     `:72`, `zones.ts:99`, `insert.ts:219`, `text/text-outline.ts:85`,
     `:88`, `template/layout.ts:59-62`, `output/print/current-label.ts:77`,
     `sources/asset-placement.ts:39`, `data/mapping.ts:89`,
     `engine/printer-sdk-adapter.ts:1005`, and in the PWA
     `google-drive/session.svelte.ts:422`, `google-drive/assets.ts:250`,
     `google-sheets/thermal.ts:40` and `testing/fake-asset-sources.ts:90`.
  5. `sdk-document.ts` writes the elements in paint order with v5 `zOrder`
     from the position (`:94`, `:97`, `:157-158`, `:322`) and reads them
     back by the sort of task 2 (`:374-377`, `:519`).
- **Acceptance criteria:**
  - The v5 files and thermal inputs are unchanged (`check:v5-corpus`),
    which includes the `groups` corpus file. All 18 corpus files have
    contiguous `zOrder` values in paint order, so the check cannot see a
    wrong tie rule; the next two criteria can.
  - Unit tests read files with gaps, repeated values and an array order
    that differs from the paint order, and get the paint order of the v5
    renderer.
  - An equivalence guard over synthetic files of that kind: the converter
    gives the same v6 document for a file before and after it is opened
    and saved, and the thermal inputs written before and after render the
    same raster. Their bytes differ, because the saved file lists the
    elements in paint order with `zOrder` renumbered; that is the one
    change to saved bytes this story allows, and only for such files.
  - Undo and redo of every arrange and group command restore the list
    exactly (unit tests over `DocumentHistory`).
  - The one visible change: the inspector's **Layer** field
    (`ui/inspector/TransformSection.svelte:78-84`) shows and edits the
    element's position in the paint order, counted from 1 at the bottom,
    where it showed the stored `zIndex`.
- **Test level:** unit, browser.
- **Size:** L.
- **Depends on:** E3-07, E3-45.
- **English copy:** the Layer field's title: "Position in the paint order.
  1 is the bottom."

### E3-10 Transforms in micrometres, millidegrees and permille

As the Studio developer, I want element positions and sizes in integer
micrometres, rotations in millidegrees and opacity in permille, so that the
model stores what v6 stores and the editor converts only at its edges.

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:**
  1. Add `model/units.ts`: conversions between micrometres and millimetres,
     millidegrees and degrees, permille and fractions, with the rounding v6
     uses (half away from zero, the precision 1,000 of today's
     `coordinateSystem`, `model.ts:312`).
  2. `Transform` (`x`, `y`, `width`, `height`, `rotation`) and
     `ElementBase.opacity` take the v6 units. Commands (`core/commands.ts`:
     move, resize, rotate, align, distribute, duplicate), geometry
     (`core/geometry/canvas-geometry.ts`, `snapping.ts`, `zones.ts`,
     `boolean-operations.ts`, `path-operations.ts`), `core/insert.ts`,
     `core/clipboard.ts` and `core/view.ts` work in micrometres, or convert
     at their entry and exit, and round once per command.
  3. The canvas (`ui/canvas/interaction.svelte.ts`, the overlays,
     `element-style.ts`, `ElementLayer.svelte`), the inspector
     (`TransformSection.svelte`, the opacity field of `ShapeSection.svelte:61-62`),
     `formats/svg-export.ts`, `ui/canvas/print-image.ts`, the sources that
     place assets and the outputs read the new units. Fields still show
     millimetres, degrees and 0 to 1 opacity as today.
  4. `sdk-document.ts` stops converting (`mm()` at `:67`, the rotation at
     `:93`), because v5 already stores these units. The editor state keeps
     some lengths in unrounded millimetres (runs and letter spacing,
     `editor-metadata.ts:66-71`); their exact values go to the carry
     (E3-07), so an unedited element saves the same bytes.
- **Acceptance criteria:**
  - The v5 files and thermal inputs are unchanged (`check:v5-corpus`).
  - A move, resize or rotation by the keyboard nudge (0.1 mm,
    `ui/shell/keyboard.ts:242`; `:113` nudges path nodes) or by a drag
    lands on whole micrometres, and a hundred nudges right then left
    return the element to its start.
  - The visual baselines do not change.
- **Test level:** unit, browser.
- **Size:** L.
- **Depends on:** E3-09.
- **English copy:** none.

### E3-11 Paints and strokes (W4)

As the Studio developer, I want shapes to hold a `fill` paint and a
`stroke`, with hex colours and swatch references, so that the model's
paints are v6's.

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:**
  1. Replace the shape fields for fill colour, gradient and pattern, stroke
     colour, width, dash, cap and join, and their per-stop opacity, with
     `ShapePaint` (`fill?: Paint`, `stroke?: Stroke`,
     `model/generated.ts:414-423`, `:407-413`) and the colour values with
     `#RRGGBB` or `#RRGGBBAA` (W4). Stroke widths, corner radii and pattern
     scales are micrometres, and so are the lengths of the path generators
     (spiral, box3d, dip pen), which v6 stores without loss (E1 question 11,
     S4). Polygon, star and randomness fields take their v6 forms.
  2. Readers: `ui/inspector/ShapeSection.svelte`, `core/document-settings.ts`
     (`gradientSetting`, `patternSetting`), `core/geometry/shape-geometry.ts`,
     `ElementLayer.svelte` and `element-style.ts`, `svg-export.ts`, the
     colour picker's output, `boolean-operations.ts` and the tool settings.
  3. `thermal-svg.ts` and `sdk-document.ts` read the new fields and write
     the same v5 values and drawings.
  4. A colour the editor cannot express as hex (a named or `rgb()` CSS
     colour typed in an old file) is converted when the file is read, as
     the converter does (`colour.unparsed` in its report), and its original
     text goes to the carry (E3-07), so the v5 file keeps it while the
     colour is not edited.
- **Acceptance criteria:**
  - The v5 files and thermal inputs are unchanged (`check:v5-corpus`), the
    `colours` and `shapes-drawn` corpus files included.
  - The visual baselines do not change.
- **Test level:** unit, browser.
- **Size:** L.
- **Depends on:** E3-10.
- **English copy:** none.

### E3-12 Text frames and stories (W3)

As the Studio developer, I want text elements to be frames that show a
story, so that text is stored as v6 stores it and flow mode needs no
format change.

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:**
  1. A text element becomes a `TextFrame` (`model/generated.ts:71-84`) that
     names a `Story` (`:428-456`) in `document.stories`: the text, its runs,
     the paragraph settings and the defaults (font id, size in
     micrometres, colour, alignment, line height in permille, letter
     spacing). One frame per story (rule 5 of `studio-v6.md`). A story
     without an embedded face names the builtin font (`BITMAP_FONT`, W7,
     from E3-13). Today text without `fontResourceId` takes, when it is
     written, a document font of its family, weight and style
     (`textFontId`, `core/document-settings.ts`), so it prints in that
     face. This story keeps that match until E3-23, or names the change.
     A font resource that text names without a font of the editor state,
     which only other programs write, stays a resource until this story,
     and text names it by its SHA-256 (`core/v5-resources.ts`): this
     story gives it a font.
  2. Commands that add, duplicate, paste, delete or convert text keep the
     story with its frame: a copy gets its own story, and deleting the
     frame deletes the story.
  3. Readers: `core/text/text-runs.ts`, `text-outline.ts`,
     `ui/components/RichTextEditor.svelte`, `ui/inspector/TextSection.svelte`,
     `ui/canvas/text-fit.ts`, `overlays/TextEditOverlay.svelte`,
     `core/template/materialize.ts:34-41` (`mergeText`), `placeholders.ts`,
     `sources/fonts/bundled-fonts.ts:92-137`, `svg-export.ts:116` and
     `print-image.ts`. The clipboard of text runs
     (`application/x-makersbrain-runs+json`,
     `RichTextEditor.svelte:283-294`) keeps its format.
  4. `sdk-document.ts`, `editor-metadata.ts` and `text-runs-svg.ts` read
     frames and stories and write the same v5 text.
- **Acceptance criteria:**
  - The v5 files and thermal inputs are unchanged (`check:v5-corpus`), the
    `text`, `template` and `sdk-v5-text` corpus files included.
  - Editing, undo, redo, copy and paste of rich text behave as before
    (`tests/browser/text-runs.spec.ts`).
- **Test level:** unit, browser.
- **Size:** L.
- **Depends on:** E3-11, E3-13.
- **English copy:** none.

### E3-13 Resources by hash, fonts by source (W6, W7)

As the Studio developer, I want resources keyed by their SHA-256 with no
other id, and fonts that name their source, so that the model's resources
are v6's.

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:**
  1. `Resource` (`model/model.ts:70-78`) loses its `id`; images and SVGs
     name their resource by `sha256` (`resource` in v6). The same bytes
     inserted twice are one entry with the first insert's name and origin
     (W6): `addResource` (`core/commands.ts:1011`) deduplicates by hash, as
     `addFont` already does (`:1019`). `mimeType` becomes `mediaType`, with
     `byteLength`, and `data` becomes `dataBase64`, as a flat file holds it,
     until E3-19 moves the bytes out of the document.
  2. A font (`Font`, `generated.ts:495-513`) has an id, a family, weight,
     style and `source`: `{ resource: <sha256> }` or
     `{ builtin: 'bitmap-8x8' }`. Text without an embedded face, which
     prints in the bitmap face today, names the builtin font (W7): E3-13
     defines it (`BITMAP_FONT`), and E3-12's stories name it, since text
     keeps `fontResourceId`, absent for the built-in face, until then.
  3. Readers: the sources (`sources/asset-insert.ts`, `asset-placement.ts`,
     `browser.ts`, `fonts/`), the canvas's image URLs, `svg-export.ts:154`,
     `print-image.ts`, `core/resources.ts`, the Drive asset code
     (`google-drive/assets.ts`) and the Sheets logo
     (`google-sheets/thermal.ts`).
  4. The browser's `assets` store keys resources by hash already
     (`persistence/database.ts:103-105`); it reads entries in both forms
     and writes the new one.
  5. `sdk-document.ts` writes the same v5 resources: the editor's resource
     ids, which v5 files hold and v6 drops, go to the carry (E3-07).
- **Acceptance criteria:**
  - The v5 files and thermal inputs are unchanged (`check:v5-corpus`), the
    `resources` and `images` corpus files included.
  - Inserting the same image twice stores one resource and two elements
    with their own names.
- **Test level:** unit, browser.
- **Size:** M.
- **Depends on:** E3-07.
- **English copy:** none.

### E3-14 The page and the output profile

As the Studio developer, I want the document to hold one page and one
output profile instead of `media`, so that every reader of the media reads
the page or the profile, as v6 splits them.

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:**
  1. `LabelDocument.media` and `elements` become `pages[0]` (`size`,
     `trim`, `bleed`, `safeArea`, `background`, `paperColor`, `zones`,
     `elements`) and `outputs` with one profile, as the converter maps them
     (E1-17): a thermal profile with the media's `dpi`,
     `media.printableBounds`, `media.continuous`, and `raster` from the
     document's dither (`makersbrain.render:dither`); an image's own dither
     and inversion become its `rasterHint`. Registration marks become the
     profile's `marks.registration`. `orientation` goes to the carry
     (E3-07): `sdk-document.ts:333` and `:581` read it, and
     `model.ts:306`, `output/print/current-label.ts:64` and
     `apps/pwa/src/App.svelte:289` write it, which stops. The cut line is
     view state in v6 (the converter drops it as `view.dropped`), so **Show
     cut line** becomes a view setting, and its value for a v5 file rides in
     the carry so the saved file keeps it.
  2. Add `activePage(document)` and `defaultProfile(document)` to
     `model/`, and change every reader of `document.media` (listed in
     Appendix B), among them `core/continuous.ts`, `core/view.ts`,
     `output/continuous-media.ts`, `output/print/current-label.ts`,
     `ui/canvas/PageView.svelte:47-84`, `Viewport.svelte:97-107`,
     `Canvas.svelte:133-214`, `StatusBar.svelte:9-28`,
     `MediaPanel.svelte`, `DirectPrintPanel.svelte`, `BatchPanel.svelte`,
     `SheetPanel.svelte`, `apps/pwa/src/App.svelte:285-296` and `:483-493`,
     and the Sheets `preview.ts:22-55`, `thermal.ts:41-81`,
     `Review.svelte:411` and `TemplatePicker.svelte:125`.
  3. A document's dpi for the canvas and outputs is the default profile's,
     and 300 for a profile without one, which E3-23's v6 files can have.
     Every document has a thermal profile in this stage, because every v5
     file has a dpi.
  4. The continuous resolution stamp (`core/continuous.ts:9-18`) marks the
     resolved profile and page.
- **Acceptance criteria:**
  - The v5 files and thermal inputs are unchanged (`check:v5-corpus`), the
    four `media-*` corpus files included.
  - The **Media & zones** dialog, the printer panels, the Sheets preview and
    the status bar show the same values as before.
  - The one visible change: switching **Show cut line** is no longer a step
    in the undo history, because it is a view setting.
  - Fit-content continuous labels resolve to the same lengths
    (`continuous-media.test.ts`).
- **Test level:** unit, browser.
- **Size:** L.
- **Depends on:** E3-12.
- **English copy:** none.

### E3-15 Constraints, data and the generated types

As the Studio developer, I want the rest of the model in v6 form and the
model's types to be the generated ones, so that the editor holds a v6
`StudioDocument` before the switch.

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:**
  1. Constraints keep `preserveAspect` and `zone` only (W8): `inside-media`
     and `min-size` go from `model.ts:85` and the decoder
     (`editor-metadata.ts:473`). The editor never acts on them, but v5
     files keep them in the editor state: `common.mbs.json` and
     `common.thermal-input.json` hold 12 of each. They go to the carry
     (E3-07), so those files keep their bytes.
  2. `template` becomes `data` (`fields`, `derived`, `quantityField`,
     `records`, `previewRecord`, `generated.ts:639-659`). The `templates`
     store (`persistence/database.ts:100-102`) reads entries in both forms
     and writes the new one. Readers: `core/template/`, `data/mapping.ts`,
     the data panels, the Sheets `editing.ts`, `inventory.ts` and
     `templates.ts`. `emptyLayout` (`core/template/layout.ts:106-130`)
     builds the v6 copy C3 asks for (Sheets README, "Work for E3"): its
     pages and stories, resources keyed by hash, `data` without records,
     the profile's `raster` instead of the `makersbrain.render:dither`
     extension, and a new id. Since E3-14 the profile's `raster` holds the
     label's own dither, not the one it prints with, so this copy's raster
     is `printRaster` (`core/raster.ts`), the dither v5 prints the whole
     label with, or a label whose images have their own dither prints with
     auto at 128.
  3. The document gets `format`, `version: 6`, `display` (absent: mm) and
     `extensions` (other programs' keys only, W14);
     `coordinateSystem` goes.
  4. `model.ts` keeps its functions (`defaultDocument`, `indexDocument` and
     the others) and its types become aliases of the generated ones
     (`LabelDocument = StudioDocument` and so on, renamed in E3-26).
     `check:model-types` covers them. `assertV4Document` becomes
     `assertStudioDocument` over `Engine.validate`'s rules that the editor
     can check without the engine (ids unique, references resolve).
- **Acceptance criteria:**
  - The v5 files and thermal inputs are unchanged (`check:v5-corpus`), the
    `common` corpus file included.
  - `empty-layout.test.ts` checks the four C3 items of `emptyLayout`.
  - `tsc` proves the in-memory document is a `StudioDocument`: a test
    passes `defaultDocument()` and each corpus file as read to a function
    typed with the generated type, and the engine's `validate` accepts each
    of them serialised as JSON.
- **Test level:** unit, browser.
- **Size:** M.
- **Depends on:** E3-14, E3-08.
- **English copy:** none.

### E3-16 Read and write v6 flat files

As the Studio developer, I want a reader and a canonical writer for flat
`.mbs.json` files, so that the switch opens v6 files through the engine and
saves bytes that match the converter's.

- **Repository:** mb-studio.
- **Serves:** labels unchanged; A, B.
- **Tasks:**
  1. A writer in `formats/` that writes a `StudioDocument` as the converter
     does (E1-12, task 4): keys sorted by code point at every level,
     `JSON.stringify(value, null, 2)` and a final newline, scalars with a
     schema default always written, empty arrays and maps left out, absent
     optional fields left out. The defaults come from a table that
     `scripts/generate-model-types.mjs` generates from the pinned schema
     beside `model/generated.ts`, checked by `check:model-types`. Resources
     carry `dataBase64`, from the blob store once E3-20 lands.
  2. A reader that sends the bytes to `Engine.validate` with
     `container: 'flat'` (E2-40) and uses the document it returns, with the
     schema defaults filled (`docs/engine-api.md`). Before validating, a
     JSON object with `"version"` 4 or 5 and a `coordinateSystem` member,
     the runbook's test for a v5 Studio file (`docs/v6-schema/README.md`,
     "The team's Drive files", step 1), is refused as an old format. Any
     other JSON without `"format": "makersbrain.studio"`, such as a
     `package.json`, is not a Studio file.
  3. This decides E2-40's open point: saving always writes the canonical
     bytes of the document in memory, never the bytes that were opened.
- **Acceptance criteria:**
  - Reading then writing each of the 22 converted goldens (the 18 corpus
    documents in `tools/convert-v5/fixtures/expected` and the four known
    files in `fixtures/v6/converted`) gives its bytes exactly. The
    `fixtures/v6/valid/*.json` files are written by hand, not in the
    canonical form (their keys are in schema order, they leave out the
    defaults it writes, and one writes the empty `values` of a `Z`
    command), so for each of them the output equals the Studio module's
    document for it in the canonical form, and reading that output and
    writing it again gives the same bytes.
  - A key outside the Basic Multilingual Plane sorts by code point (a unit
    test).
  - A v5 file, a v4 file, a `package.json` and a file over 16 MiB are
    refused with the messages below, which quote nothing from the file.
- **Test level:** unit, contract.
- **Size:** M.
- **Depends on:** none (E2-40 is done).
- **English copy:**
  - Old format: "{name} uses an older Studio format and cannot be opened."
  - Not a Studio file: "{name} is not a Studio file."
  - Invalid: "{name} is not a valid Studio document."
  - Too large: "{name} is larger than 16 MiB, the limit for a .mbs.json
    file."

### E3-17 Read a `.mbs` package

As the Studio developer, I want a package reader that agrees with the
contract's oracle and reads resources only when they are needed, so that
large designs open fast and untrusted packages are refused safely.

- **Repository:** mb-studio.
- **Serves:** A, B.
- **Tasks:**
  1. Move the S7 spike's reader (`spikes/s7/src/`, branch
     `spike/s7-zip-package` at `b444490`) into `packages/studio-editor`
     (a `package/` module), imported only by the engine worker
     (`apps/pwa/src/app/engine-worker.ts`). It is TypeScript with no zip
     library: it makes every check of the contract itself, in the
     contract's reading order (`schema/studio-package.md`, "Reading order",
     steps 1 to 9), inflates `document.json` and `meta.json` with
     `DecompressionStream('deflate-raw')`, bounds each inflate to the
     declared size plus one byte (P11), checks CRC-32 in JavaScript and
     SHA-256 with `crypto.subtle`, and reports the first refusal with its
     code and `details`, and the notices sorted as step 9 says. S7 found
     that fflate, the `zip` crate and rc-zip each refuse only some of the
     68 invalid fixtures (9, 22 and 21), never with the contract's codes.
  2. It reads through a range source (`size`, `read(offset, length)`): a
     `File` or `FileSystemFileHandle.getFile()` sliced, and, in E3-28,
     Drive. After a save to the same file handle the old `File` throws on
     every read (S7, "Lazy open from disk"), so the reader moves to the
     new file.
  3. Two modes. Eager reads every resource at open, as P15 asks of a reader
     under test. Lazy reads the end record, the central directory, every
     local header (step 5), `mimetype` and `document.json` at open, and
     each resource when it is first needed, reporting P15's refusals then.
     Step 5 stays before step 6, as the contract orders it: S7 found that
     checking a local header only when its entry is read lets
     `data-into-directory.mbs` and `overlapping-entries.mbs` through
     (Appendix D, F13). To keep it cheap, the reader merges the reads of
     local headers closer than 64 KiB: for 1,004 entries, 26 reads instead
     of 1,004 (S7: 63.7 against 220.1 ms in Chromium). It may read step 5's
     headers beside the reads of steps 6 to 8, but it awaits every header
     check and the tiling check of step 5 before it reports any later
     refusal. S7's `localHeaders: 'parallel'` mode did not: S7's review
     found 22 mutated packages where it reported a content error before
     step 5's tiling refusal.
  4. `document.json` goes to `Engine.validate` with
     `container: 'package'`; each resource read is checked against its hash
     and put in the blob store (E3-19) and, page by page, in the engine's
     store (E3-04, task 6).
  5. The tests run in Vitest and in the three Playwright engines, as the
     contract asks of a reader, because `DecompressionStream` differs: Node's
     accepts bytes after the final deflate block, which the three browsers
     refuse (S7, "Conformance").
  6. Browser floor: `DecompressionStream('deflate-raw')` needs Chrome 103,
     Firefox 113 or Safari 16.4. When the engine worker starts, the reader
     inflates a stream with junk after its final block once; if that does
     not fail, the browser cannot refuse P11's trailing bytes, and Studio
     refuses to open packages in it with the message below, while flat
     files still open.
  7. Hardening that S7's review asked for, beyond the fixtures:
     - P13 is checked on the raw text of `document.json` and `meta.json`,
       before `JSON.parse`: a `\u` escape of a lone surrogate and a number
       outside the range P13 allows are refused, and nesting deeper than a
       fixed bound (127) gives the reference reader's result,
       `package.document_invalid` in `document.json` and the
       `package.meta_ignored` notice in `meta.json`, where the spike reader
       threw a `RangeError` instead of a package error. Amended on
       2026-12-28, when E3-17 found that the reference reader does not
       refuse that nesting as `malformed`.
     - Memory stays bounded by what is in use: a resource's bytes leave the
       reader's cache once they are checked and handed on, and the check
       for duplicate names keys each name as a Latin-1 string or a hash,
       not as decoded text. With the spike, a 1,004-entry file with names
       of 65,535 bytes grew memory by 282 MB before it was refused.
  8. A differential test in CI runs the reader and the reference reader
     (`tests/package_support/reader.rs`, through mb-studio-sdk's test over
     a folder) over the fixtures, the contract's built cases and a set of
     mutated packages from the generator of S7's review (3,315 cases, a
     few seconds), and fails on any difference of code or `details` but
     the 97 known divergences S7 lists, until the SDK settles them.
     Amended on 2026-12-28: the pinned SDK has no test over a folder, so
     the reference reader's results are committed with the packages'
     SHA-256 (`packages/studio-editor/tests/fixtures/package-reference.json`)
     and every run compares with them, in Node and in the browsers;
     `scripts/package-reference.sh` makes them again on each pin, from a
     crate of its own that includes the reference reader, until the SDK
     adds that test (`tests/package_folder.rs`, proposed with E3-17).
  9. S7's four follow-ups belong to the SDK, not to E3: a nesting-depth
     rule for P13, the oracle refusing "invalid distance too far back" as
     `malformed`, whether `putResource` may skip its second SHA-256
     (Appendix A), and whether a reader of a remote package may defer
     step 5's local headers (E3-28 reads them at open until then).
- **Acceptance criteria:**
  - Run over every file of `fixtures/package/valid` and
    `fixtures/package/invalid`, read from the pinned mb-studio-sdk commit as
    E1-06 reads the schema, the eager reader returns the results of the
    tables `VALID` and `INVALID` of `tests/package_contract.rs`: the same
    code and `details`, and for valid packages the same notices, in
    Chromium, Firefox and WebKit. In Node the one known difference,
    `deflate-trailing-bytes.mbs`, is listed and skipped.
  - The seven built cases (`BUILT`, `tests/package_contract.rs:400`) are
    too large to commit, so the TypeScript test builds them the same way,
    with a port of their builders, and gets their codes.
  - No error or notice repeats `USERDATA-7f3a` (the contract's check).
  - A counting source proves that the lazy reader, opening a package with
    20 pages and 50 MB of images, reads no resource entry before one is
    needed.
  - Perf: CPU throttling does not slow a worker (S7 measured about 45 ms
    in a worker at "4x"), so the timing runs the reader on the page's main
    thread as a proxy, as S7's harness did. There it shows the first page
    in under 300 ms at 4x in Chromium, `putResource` of the page's
    resources included (S7: 168 ms for the reader, and 60 ms at 4x for
    `putResource` on the main thread). The real check of open time is E3-48's
    phone run.
  - A browser test with a stubbed `DecompressionStream` that accepts
    trailing bytes shows the message below; the hardening cases of task 7
    are refused with their codes, and the reader's memory after opening
    the long-name file stays under 50 MB more than before it.
- **Test level:** unit, contract, browser, perf.
- **Size:** L.
- **Depends on:** S7 (record `docs/spikes/s7-zip-package.md`, pull request
  #100).
- **English copy:** the contract's fixed messages (`studio-package.md`,
  "Errors and notices"), after "Could not open {name}: ". A notice is not
  shown. A browser below the floor: "This browser cannot open Studio
  designs (.mbs) safely. Update it, or open a .mbs.json file."

### E3-18 Write a `.mbs` package

As the Studio developer, I want a package writer that follows P19, so that
Studio saves designs of any size up to X3 without base64.

- **Repository:** mb-studio.
- **Serves:** A, B.
- **Tasks:**
  1. Move the S7 spike's writer into the `package/` module of E3-17. It
     writes the entries in P19's order: `mimetype` (the 38 bytes of P12),
     `document.json` (the canonical bytes of E3-16 without `dataBase64`),
     `meta.json` (P17: `generator` `{ "name": "MakersBrain Studio",
     "version": <the build's version> }`, `schemaVersion` 6 and the
     document's times), `thumbnail.png` when its caller gives one (E3-29),
     then one `resources/<sha256>` per resource in hash order. It stores
     `mimetype`, the thumbnail and every resource, and deflates
     `document.json` and `meta.json` with `CompressionStream` only where the
     ratio stays under 100 (P19).
  2. It builds the package as a `Blob` of new header bytes and slices: an
     entry unchanged since the package was opened is a slice of the opened
     file, copied without being read again, with its CRC-32 from the
     central directory; other resources are blobs from the blob store
     (E3-19). It copies as a slice only an entry whose CRC-32 and SHA-256
     this session has checked, at open or during E3-23's background copy;
     an unchecked entry is checked before it is written, so a corrupt
     source never becomes a saved package that Studio later refuses (P19).
     A 500 MB package is never one buffer. S7 built a 50 MB package in 8 ms
     and wrote it in 46 ms, with a peak of 33 to 39 MB in Node.
  3. Expose the zip part (entries in, a stored-or-deflated zip `Blob` out,
     and the matching central-directory reader) as a small generic module,
     which E5's formats that write several files reuse (E5-13 to E5-15). It
     is S7's own code, not a library: S7 found that fflate's streaming
     `Zip` writes packages P9 refuses and its `zipSync` needs every entry
     in memory (S7, "Options rejected"); fflate stays for the Excel reader
     only.
  4. Enable the `--package` flag of E3-31's tool, `tools/convert-drive`,
     which until this story refuses with a message naming E3-18: with it,
     a file the converter refuses as `document.too_large` is written as a
     package with this writer, which the tool runs in Node (Node has
     `CompressionStream`), and the Drive file is renamed to `.mbs` with the
     package's media type, keeping its id (E3-31, task 1; question 5). This
     also needs an option of mb-studio-sdk's `tools/convert-v5` that emits
     a document over 16 MiB instead of refusing it. If the window (E3-49)
     comes first, such files stay recorded as "needs a package".
- **Acceptance criteria:**
  - Packages written from `fixtures/v6/valid/label-thermal.json` and
    `leaflet-a5.json` pass the writer rules (a TypeScript port of
    `check_writer_rules`) and the eager reader of E3-17 with no notice, and
    the reference reader accepts them with no notice (run once in the PR
    with mb-studio-sdk's test over a folder, recorded there). Until
    mb-studio-sdk has that test (`tests/package_folder.rs`, proposed with
    E3-17), the reference crate of `scripts/package-reference.sh` reads the
    folder: E3-17 found no such test at the pin.
  - Writing then reading a document gives the same canonical
    `document.json` and the same resource bytes; a package opened, changed
    in its title and saved reads back with every resource unchanged.
  - A document of 10,000 near-identical elements is written with
    `document.json` stored, not deflated past the ratio.
  - A package opened lazily with one resource corrupted on disk refuses the
    save with that resource's `package.*` refusal and writes nothing.
- **Test level:** unit, contract, browser.
- **Size:** M.
- **Depends on:** E3-16, E3-17.
- **English copy:** none.

### E3-19 Keep resources as blobs by hash: storage

As a maker with large artwork, I want Studio to store images and fonts once,
by hash, outside the stored document, so that autosave stays instant (plan
5.1).

- **Repository:** mb-studio.
- **Serves:** A, B; labels unchanged.
- **Tasks:**
  1. A blob store in `persistence/`: a new IndexedDB store `blobs` keyed by
     SHA-256. The database goes to version 2 (`persistence/database.ts:5-6`);
     the upgrade keeps every store of version 1.
  2. Autosave and the library store the document's structure and only the
     blobs that are new (`createAutosaver`, `database.ts:150-203`). The
     stored structure is the v5 file without its resource data until
     E3-23, then the v6 `document.json`. Until E3-20 the document still
     holds the bytes in memory, and the store takes them out on write and
     puts them back on read. S7 measured a new 2.6 MB image put as a `Blob`
     in 6 to 23 ms, against 172 to 686 ms for today's base64 autosave.
  3. Clean-up: blobs that no stored document, autosave, template or job
     uses are deleted when the library changes. The `assets` store keeps
     its own entries.
- **Acceptance criteria:**
  - Autosave of a design with 50 MB of images takes under 100 ms after the
    first save (X2), measured as perf; E3-48 measures it again with 20
    pages.
  - Inserting the same image in two designs stores one blob.
  - A browser profile with a version 1 database upgrades with every store
    and entry kept.
  - Files and thermal inputs are unchanged (`check:v5-corpus`).
- **Test level:** unit, browser, perf.
- **Size:** M.
- **Depends on:** E3-13, E3-07.
- **English copy:** the footer's status while the upgrade waits for a tab
  of an earlier build: "Close the other Studio tabs to finish updating.
  Your changes here are saved once they close."; and once it goes on, when
  the tab was used meanwhile: "Kept the changes made here; the autosave
  from {time} was not opened". Opening a listed design that can no longer
  be read reuses the asset chooser's "{title} is no longer in this
  browser."

### E3-20 Keep resources as blobs by hash: readers

As a maker with large artwork, I want the open design to hold no image
bytes, so that large designs do not fill memory with base64 (plan 5.1).

- **Repository:** mb-studio.
- **Serves:** A, B; labels unchanged.
- **Tasks:**
  1. The document holds resources as v6 metadata (hash, name, media type,
     byte length, origin) with no bytes, and an in-memory index maps the
     open documents' hashes to their blobs.
  2. Every reader of resource bytes reads the blob store, asynchronously:
     the canvas's image URLs (object URLs by hash, revoked when unused),
     the engine's `putResource` (E2-35), `formats/svg-export.ts`, which
     reads the blobs it needs before it writes, `ui/canvas/print-image.ts`,
     the Drive asset code and the Sheets logo. The flat writer fills
     `dataBase64` from the blobs (E3-16).
  3. `retainResources` (E2-47) and the blob store's clean-up use the same
     list of hashes in use.
- **Acceptance criteria:**
  - The browser suite and the visual baselines pass; files and thermal
    inputs are unchanged (`check:v5-corpus`).
  - With a 50 MB design open, the document object holds no resource bytes
    (a unit test over its serialised size).
- **Test level:** unit, browser.
- **Size:** M.
- **Depends on:** E3-19.
- **English copy:** the status when a design opens, from the library or as
  the recovered autosave, without the bytes of a blob the browser no
  longer has: "Some images or fonts of {title} could not be read from this
  browser. Replace or delete them before printing or exporting."; and the
  error of a print, or a save to a file, of a design that still uses them:
  "Some images or fonts of this design could not be read from this
  browser. Replace or delete them first." The canvas shows such an image
  as the existing "Missing asset".

### E3-21 Preview, export and print through the v6 engine

As the Studio developer, I want the editor's previews, exports and prints
to send the v6 document, so that `toThermalDocument` leaves the output path
while the editor still saves v5. The editor's other engine calls move in
E3-21b, and batches in E3-22 (decision 16, 2026-12-29).

- **Repository:** mb-studio, and mb-studio-sdk for task 7's code.
- **Serves:** labels unchanged, apart from the outputs of unedited v5 files
  that decision 17 names.
- **Tasks:**
  1. The adapter's v5 methods (`createStudioMethods`,
     `engine/printer-sdk-adapter.ts:434-641`) keep their names, so their
     callers and the worker protocol do not change, and send the v6
     document, written by one to-v6 step that E3-23's writer also uses
     (`toV6Document`, `core/v6-document.ts`), to the engine's v6 functions:
     the thermal preview (`ui/components/ThermalPreview.svelte`) to
     `renderPage`; `measure` (output preparation, fit-content rolls) to
     `measure`; Export PNG and PDF, the batch PDF
     (`output/print/batch-pdf.ts`) and the sheet PDF
     (`ui/components/SheetPanel.svelte:144`, `:176`, task 5) to `export`;
     and the pages a print sends to `renderMonoPageV6`, which the printer
     module plans as today. Since E3-14 the default profile's `raster`
     holds the label's own dither, not the one it prints with, so the
     document sent to the engine takes `printRaster` (`core/raster.ts`) as
     its profile's raster, as `toThermalDocument` writes the dither, or a
     label whose images have their own dither prints with auto at 128.
     The `Engine` object in place of `validateV6` and `StudioValidator`
     (`printer-sdk-adapter.ts:296-315`, `:822-831`), La Poste, PDF import,
     sheet planning and `planPrint` move in E3-21b, and batches
     (`output/print/batch-documents.ts`) in E3-22, task 3 (decision 16).
  2. The batch PDF no longer measures each document's JSON against a
     4 MiB budget (`batch-pdf.ts:8-13`, `:46-64`), which existed because
     resource bytes counted toward the SDK's 16 MiB request; resources go
     by hash. It keeps 100 pages per call, the v5 limit, until E4.
  3. Export PNG and PDF use the default profile's dpi, as they use the
     media's dpi today (`apps/pwa/src/App.svelte:388-399`).
  4. `rotatedLabel` (`output/print/current-label.ts:41-83`) builds a v6
     document.
  5. The sheet panel works from the `sheet` preference (`preferences.ts:18`),
     and E3 creates no `label-sheet` profile (E6a and E7 do). So it exports
     through a temporary `label-sheet` profile, built from the preference
     on a copy of the document that is never saved or autosaved.
  6. A corpus guard for after the switch: `npm run check:v6-corpus` reads
     every converted golden and the corpus thermal records from the pinned
     mb-studio-sdk commit, as `check:v5-corpus` reads its corpus
     (`tools/convert-v5-corpus/build.ts:84-85`), and the E2-02 plan
     records. It opens each golden as the editor's in-memory v6 document,
     with E3-16's reader, sends it through the engine's `renderPage` and
     `planPrint` in Node, and compares the rasters with the thermal records
     and the plans with the plan records. It runs in CI beside
     `check:v5-corpus` until E3-23 makes it replace that check.
  7. Since E3-04 the v6 methods refuse a valid document that the v5 code
     cannot draw yet with `document.invalid`, whose message is "The label
     document is invalid." (mb-studio-sdk `docs/engine-api.md`, "The v6
     functions"): for example a stroke or a page background that is not a
     solid paint, a text frame with an inset, justified text, or a paragraph
     whose alignment or line height differs from its story's defaults. It
     reads as if the file were broken. Before the editor's previews go
     through `renderPage`, give that case a code of its own in
     mb-studio-sdk, with its case in `fixtures/engine-errors.json` and the
     editor's `STUDIO_ERROR_CODES`, and a message saying that the design is
     valid but cannot be previewed or printed until E4 draws it; the preview
     shows that message.
  8. A prerequisite, met: the pin has mb-studio-sdk's fix after E3-04 (#18,
     `9c5a332`), so the projection reads a cropped image's empty
     `dataBase64` as bytes left out, as it reads an uncropped one's. The
     worker sends an image without its bytes when its store holds them; if
     the module has lost them, a cropped image now gives `resource.missing`
     and is put again, where it gave `render.resource` ("An image in the
     label cannot be read."). `tests/engine-v6.test.ts` checks it with the
     `images` and `image-crop-small` goldens.
  9. An unedited v5 file's outputs are v6's from this story (decision 17).
     The to-v6 step leaves out `lineBoxes` (E3-52), which v6 has no place
     for, so a line the SDK drew along its file box's diagonal previews,
     exports, prints and is measured as its `v6` record draws it, turned
     with its outline's own width; so is a dashed, dotted or capped line in
     a box of no height that an editor before E3-52 or another writer
     saved, which prints its outline; and an image crop outside v6's range
     is clamped as the converter clamps it (E1 question 4). The saved file
     keeps its bytes.
- **Acceptance criteria:**
  - The emulator browser tests, the print-shop and downloads specs and the
    visual baselines pass unchanged; a visual baseline that shows one of
    decision 17's changes is updated with that reason (shared criterion 3).
  - `npm run check:v6-corpus` passes for all 18 goldens, and fails when one
    pixel of a record or one byte of a plan differs.
  - The thermal preview of three corpus files shows their records' rasters
    (a browser test).
  - `toThermalDocument` has no caller left outside the corpus tool.
  - `media-continuous-fit` resolves to 23.271 mm through the v6 `measure`,
    opened from its converted golden, and from its v5 file edited or not;
    every other element of the 18 corpus files measures as the v5 path
    measured it, and `colours`' `stroke-line`, `elements`' `line` and
    `media-continuous-fit`'s `fit-rule` one dot row taller at the bottom
    (decision 17).
  - The five files of `tests/fixtures/flat-drawn-lines` still save byte
    for byte, and print through the v6 path the rows their outline covers.
  - A design with justified text, previewed through `renderPage`, shows
    task 7's message, not "The label document is invalid.".
- **Test level:** unit, contract, browser, emulator.
- **Size:** L.
- **Depends on:** E3-15, E3-16, E3-05.
- **English copy:** the message of task 7's code, which this story writes
  (E3-04 left it open), and the short badge the thermal preview shows for
  it in the label, "Preview not available yet".

### E3-21b Move the editor's other engine calls to the v6 `Engine`

As the Studio developer, I want the editor to reach the engine only through
the v6 `Engine` object, so that the provisional `validateV6` and
`StudioValidator` go and no import, sheet plan or print builds or sends a
v5 or v4 document before E3-23 opens v6 files.

Split from E3-21 on 2026-12-29 (decision 16): E3-21 moved the outputs; this
story moves the calls left on the v5 method table, except batches, which
E3-22 moves with template evaluation (task 3).

- **Repository:** mb-studio, and mb-studio-sdk for task 6.
- **Serves:** labels unchanged, apart from rotated elements, which print
  whole from task 6 (decisions 17 and 19); B.
- **Tasks:**
  1. The editor gets the `Engine` object for the worker and inline hosts
     (`engine/engine.ts`, mb-studio-sdk `docs/engine-api.md`). It replaces
     the provisional `validateV6` and `StudioValidator`
     (`engine/printer-sdk-adapter.ts:296-315`, `:822-831`) and the bridge
     that serves the v6 methods on the v5 method table
     (`engine/v6-methods.ts`, `engine/document-methods.ts`). The adapter's
     methods that E3-21 moved call its `renderPage`, `measure` and
     `export`, and the Sheets preview's check (`google-sheets/preview.ts`,
     the adapter's v5 `validate`) its `validate` of the v6 document.
     `validateCanonical` stays with the v5 file path until E3-23.
  2. La Poste (`output/laposte/workflow.ts`) imports through
     `importLaPoste` and exports through `export`, and the editor stops
     building a v4 document from a La Poste slot
     (`printer-sdk-adapter.ts:986-1011`; E3-05, task 3).
  3. PDF import (`formats/imports.ts`, `importFirstPdfPage`) goes through
     `importPdf`, which returns `ImportedContent` in v6 terms (E3-05,
     task 3).
  4. The sheet plan goes through `planSheet` with the profile's imposition
     in micrometres (E3-05, task 2), from the temporary `label-sheet`
     profile E3-21 builds from the `sheet` preference (E3-21, task 5).
  5. Printing (`output/print/direct.ts`) plans through `planPrint` with a
     v6 `PrintSource` (E3-05, task 4), in place of E3-21's pages from
     `renderMonoPageV6` planned by the printer module's `plan`.
  6. In mb-studio-sdk, the v5 renderer draws a rotated element whole
     (decision 17). `draw_with` draws a rotated part on a layer the size of
     the canvas (`src/v5/render.rs:704-727`), so what its unrotated
     placement holds beyond the canvas is lost before `rotate_layer` turns
     it: a diagonal line held flat and turned (E3-52) loses the end nearest
     the label's left or right edge. Draw such a part on a layer that holds
     its whole unrotated placement, stroke and brush included, and turn it
     from there. The square of canvas dots `rotate_layer` turns a part onto
     holds the part's stroke as well, so a wide stroke's ends and corners
     turn whole at every angle; a point halfway between two dots goes to
     the dot on the right or below on both sides of the canvas's left and
     top edges, so a part's first column and row on the canvas turn as
     every other does; and the layer, never larger than the turned image
     of the canvas, is refused as too large past the limits' canvas pixels
     and counted in their total by its own pixels, as the canvas is
     (decision 19). This may land as its own mb-studio-sdk PR before this
     story's mb-studio PR.
- **Acceptance criteria:**
  - `rg 'validateV6|StudioValidator' packages apps` finds nothing.
  - Outside `tools/` and the tests of the v5 writer, nothing calls the
    Studio module's `renderPng`, `measureDocument`, `renderBatchPdf`,
    `buildSheetPdf`, `renderMonoPage` or `planSheet`, or the PDF module's
    `normalizePdf` or `extractLaPostePdf`; `materializeRecord`,
    `planZoneBatch` and `materializeZoneBatch` go in E3-22, and
    `validateDocument` with the v5 file path in E3-23 and E3-25.
  - The E2-02 plan records, replayed through the editor's print path from
    the converted goldens and from the v5 corpus files as the editor opens
    them, give the same plan bytes through `planPrint`.
  - A La Poste PDF fixture gives through the workflow the stamps and slot
    images E3-05's fixture records, with no v4 document built.
  - PDF import gives the imported content it gives today for the import
    tests' fixtures, and the sheet plan the plan it gives today for the
    sheet tests' layouts.
  - The 12 by 12 mm review line of E3-52, solid, 0.3 mm, in a box at
    (2, 2) mm, prints at 203 dpi its top-left end at (1.876, 1.876) mm, as
    the canvas shows it: its first row, row 15, starts at dot 15. It prints
    390 dots, the dots of the same line 1 mm to the right moved 8 dots
    left, where it printed 374 from (2.252, 2.377) mm. v5's square brush,
    3 dots wide for 0.3 mm, reaches one dot further left in row 16, so its
    ink bounds and its measure start at (1.751, 1.876) mm (decision 19).
  - Each element kind, turned 30, 90, 135 and 300 degrees across each edge
    of a label, prints as the same element on a label 10 mm larger on
    every side, cut back; a wide line, rectangle outline and triangle
    outline turned 90, 180 and 270 degrees print as many dots as unturned;
    and a rotated part whose layer passes the limits' canvas pixels is
    refused as too large (decision 19).
  - No thermal record changes. If one does, the PR stops and asks the
    owner.
  - The emulator browser tests, the print-shop and downloads specs and the
    visual baselines pass.
- **Test level:** unit, contract, browser, emulator.
- **Size:** L.
- **Depends on:** E3-21, E3-05.
- **English copy:** none.

### E3-22 Evaluate templates in the engine

As the Studio developer, I want the canvas, the data panels and the outputs
to evaluate templates in the engine, so that every output resolves fields
the same way and the TypeScript evaluator is left only to the v5 save path
until E3-25 and to the root exports until E3-26 (plan, phase 3).

- **Repository:** mb-studio.
- **Serves:** B; labels unchanged, apart from the locale and date of
  derived columns that decision 18 names.
- **Tasks:**
  1. The canvas and the panels that show evaluated text call the inline
     host (E2-39), synchronously as today: `Engine.evaluate` in
     `ui/canvas/text-fit.ts` (`evaluateTemplate`, `mergeText`),
     `ui/components/DataPanel.svelte`, `TemplateSyntaxPanel.svelte` and
     `ui/data/DataMapping.svelte`; E3-04's `resolveRecord` for the record
     the canvas shows (`currentResolvedRecord`,
     `ui/canvas/ElementLayer.svelte:151`) and for the formula preview of
     `DataSheet.svelte`, which shows the engine's `template.*` error in the
     text the TypeScript evaluator gave (`explainTemplate`);
     `validateDerivedField`'s name and formula-presence checks evaluate
     nothing and stay in `core/template/context.ts` (amended on 2026-12-29
     with E3-22).
  2. A page can have no inline host: where the worker's `ready` carries no
     Studio module, or the module's warm-up calls disagree
     (`apps/pwa/src/app/printer-sdk.ts:78-84`, `:152-157`). For it, the
     worker's method table gains an asynchronous `evaluate`
     (`engine/document-methods.ts`), beside E3-04's `fields` and
     `resolveRecord`, and the canvas shows each text's value when the call
     returns. Until the inline host is ready, about 66 ms
     after the worker starts (E2's P18), or while a worker call is in
     flight, the canvas draws the text with its expressions as written
     (shared criterion 2). Without a worker there is no engine, and the
     canvas keeps the expressions as written.
  3. Outputs resolve records with the engine: `materialize` replaces
     `resolveRecord` (`output/output-preparation.ts:153`,
     `output/print/batch-documents.ts:63`), the sheet job's
     `materializeRecord` (`output/sheets/job.ts:7-21`), `resolvedRecords`
     in `SheetPanel.svelte:170`, and `materializeRecord` in
     `core/geometry/zones.ts:12`, `:85` (`materializeZonePages`), which
     `materializeZoneBatch` replaces. In the PWA the Sheets preview's
     `resolveRecord` (`google-sheets/preview.ts:4`, `:94`, `:133`;
     `Review.svelte:15`, `:346`) follows.
     The batch pages (`materializeBatchPages`,
     `output/print/batch-documents.ts`) materialize through `materialize`
     and `materializeZoneBatch` on the v6 document, and the batch panel's
     plan (`ui/components/BatchPanel.svelte`) comes from `planZoneBatch`,
     both of which E3-21's task 1 named and decision 16 moved here.
     The sheet panel no longer uses the sheet job: `materializeSheetJob`
     and `materializeZonePages` move to `core/template/materialize.ts`,
     which the root entry keeps exporting until E3-26 and `/output` no
     longer does (amended on 2026-12-29 with E3-22).
  4. Field lists come from E3-04's `fields`: `documentInputs` and
     `documentFields` (`core/template/placeholders.ts:17-42`), used by the
     data mapping (`data/mapping.ts:4`, `ui/data/DataMapping.svelte:4`), the
     data panel and Sheets (`google-sheets/templates.ts:24`, `:47`). In
     Sheets, `describeLayout` and `mappedLayout` (`templates.ts:18-48`)
     become asynchronous, so that they can ask the worker when the page
     has no inline host. TemplatePicker's `choose` (`:40-70`) is already
     asynchronous; Review's `useMapped` (`:216-224`) becomes so, and its two
     callers, in `onMount` (`:148`) and `readTemplate` (`:279`), are
     asynchronous already.
     `DERIVED_NAME` (`data/mapping.ts:5`) and `SAMPLE_CSV`
     (`placeholders.ts:45`, used by `DataPanel.svelte:81`) move to
     `core/template/context.ts`, which stays (E2-26).
  5. What stays, and why: `engine/sdk-document.ts:15` and
     `engine/editor-metadata.ts:18` import `allFieldNames` and
     `resolvedRecords`, and `flattenTemplate` (`editor-metadata.ts:125-128`)
     writes the resolved derived records into every saved v5 file, so the
     v5 save path keeps the TypeScript evaluator until E3-25 deletes it.
     The root entry exports the four modules (`src/index.ts:56-60`,
     `:104-110`) and so does `/core` (`core/index.ts:29-33`); E0's shared
     criterion 3 keeps them until E3-26's major release.
  6. Every record is filled with one locale and date (decision 18): the
     browser's language (`navigator.language`, else `en`) and today's date
     in the browser's time zone, from one helper that the adapter's
     `materializeOptions` (`engine/printer-sdk-adapter.ts`) uses too. The
     outputs get them from the adapter, which `materialize`,
     `planZoneBatchV6` and `materializeZoneBatchV6` use, so the engine
     computes each derived column with them, as the batch print did. The
     canvas (`ui/canvas/text-fit.ts`, the preview record of
     `ElementLayer.svelte`), the data panel, the template syntax panel,
     the data sheet's derived cells, formula preview and CSV export, and
     the data mapping's preview pass them to `evaluate`, `explain` and
     `resolveRecord`. A derived column that uses `{{@date}}`, or
     `number:` or `decimals:`, whose decimal separator follows the
     locale, then shows what every output prints, and `{{@date}}` shows
     today's date on the canvas, where it showed 1970-01-01. The engine's
     defaults, `en` and `1970-01-01`, stay for a caller that passes
     neither.
- **Acceptance criteria:**
  - The template, derived and placeholder unit tests run against the
    engine and pass unchanged in their expectations; where the engine's
    strict `evaluate` throws, its error is the coded `template.*` error,
    and the tests compare the text the panels show, which the lenient
    `resolveRecord` gives (amended on 2026-12-29 with E3-22).
  - `rg "template/(evaluate|derived|materialize|placeholders)"` finds only
    `engine/sdk-document.ts`, `engine/editor-metadata.ts`, `src/index.ts`,
    `core/index.ts` and the tests of those modules.
  - A browser test without an inline host (the `chromium-module-withheld`
    project) shows evaluated texts once the worker answers.
  - E3-27's Sheets contract tests pass.
  - No main-thread task over 16 ms comes from evaluation while typing in a
    text with five expressions, at 4x throttling (perf). Typing in place
    evaluates nothing until the edit is committed, so the measure covers an
    in-place edit and its commit, then ten commits from the inspector
    (amended on 2026-12-29 with E3-22).
  - The batch of the `template` golden with its records, with zones and
    without, gives through E3-04's methods the pages the v5 module's
    `materializeRecord` and `materializeZoneBatch` gave, and the batch
    panel the plan its `planZoneBatch` gave (decision 16).
  - In a browser set to French with the clock fixed on 2026-12-29, a
    design whose derived column is `{{price | number:2}} {{@date}}` shows
    `4,50 2026-12-29` for a price of 4.5 on the canvas, in the data panel
    and in the data sheet, and prints it in the thermal preview, Export
    PDF, the sheet panel and the batch (decision 18; a browser test with
    `locale: 'fr-FR'` and Playwright's clock).
- **Test level:** unit, browser, perf.
- **Size:** L.
- **Depends on:** E3-21, E3-04.
- **English copy:** none.

### E3-23 Open and save v6 files: the switch

As a maker, I want Studio to open and save v6 designs as packages or flat
files, so that my designs keep their pages, profiles and artwork, and an old
file tells me why it does not open.

- **Repository:** mb-studio.
- **Serves:** A, B; labels unchanged.
- **Tasks:**
  1. Open: `openDocument` (`formats/files.ts:59-71`) reads a `.mbs` with
     the package reader (lazy) and a `.mbs.json` with the flat reader,
     choosing by content (a zip's first bytes), not by name. The open
     inputs accept both: `App.svelte:652` and `home/StudioHome.svelte:330`
     (`accept=".mbs.json,.json,application/json"` today), and the picker
     types (`labelFileTypes`, `files.ts:54`). After a package opens, its
     resources are copied into the blob store in the background, as slices
     of the opened file (S7, "Consequences for the plan"), which saving and
     working offline need. Amended on 2026-12-29, by the third review of
     part 2: Chromium's private windows, and Playwright's default context,
     store a slice of a file in IndexedDB as a reference to the file, which
     no longer reads once the file changes on disk. The copy stores the
     bytes the engine worker checked instead, read in calls of 8 MiB at
     most, each call's bytes stored before the next, and the first page's
     are kept the same way at the open.
  2. A v6 file can hold what the editor cannot show before E3-33 to E3-39:
     `fixtures/v6/valid/leaflet-a5.json` and `shape-sampler-sheets.json`
     have two pages, and `sticker-print-and-cut.json` has `cut` and `pdf`
     profiles and no thermal one. Studio opens such a file on its first
     page, keeps the other pages and profiles untouched and saves them back,
     and says so in the status line. A profile without `dpi` counts as 300
     dpi wherever the editor needs a resolution (E3-14). Until E3-38 asks
     to add a thermal output, nothing prints a design without one on a
     label printer (owner decision of 2026-12-29, taken by an agent,
     question 21). These controls are disabled, each with the reason as
     its title:
     - the app bar's **Print**;
     - the Print menu's "Print current label via …";
     - the Direct print panel's **Print label**;
     - Review's **Print batch** (from Batch printing… or the workspace's
       **Review**, a working copy's included);
     - the Cloud printers dialog's "Print current label" or "Queue current
       label".

     The panels with the last two also show the reason beside the button,
     and the status line says it when the design opens. Each print route
     refuses such a document with the same sentence before it records or
     sends anything. Export works, the batch PDF included. **Label
     sheet…** stays open, because its PDF is printed on an office printer,
     not a label printer.
  3. Save follows question 2: a new design saves as a package; a design
     opened from a flat file saves back to it while it fits in 16 MiB,
     and Studio offers a package when it no longer fits. `studioFileName`
     and `isStudioFileName` (`files.ts:40-51`) know both extensions, the
     picker offers both types, and the download fallback uses the
     package's media type or `application/json` (`files.ts:87`). Save
     writes over the file a design came from or was last saved to only
     while that file is as Studio left it (owner decision of 2026-12-29,
     taken by an agent, question 20). Where the file's `lastModified` and
     its content have both changed since, because another program, tab,
     device or person saved over it, Save writes nothing and asks. **Save
     as…** opens the save picker in the file's folder, suggesting "{name}
     copy", and the design saves to the new file from then on. **Replace**
     writes over the file. **Cancel** writes nothing and leaves the design
     unsaved and linked to the file, so the next Save asks again. A file
     whose time moved and whose content did not, as sync clients and
     network drives leave it, saves without asking. A file the browser can
     no longer find opens the save picker with its own name. A flat file
     grown past 16 MiB gets the grown-file question instead. Browsers
     without the File System Access API download, and never ask.
  4. The **Export JSON** button (`App.svelte:657`, `exportJson` at
     `:307-319`) becomes **Export flat JSON** (plan 5.1, "Export > Flat
     JSON"), refused over 16 MiB, and so do its working-copy forms: the
     File menu's **Export JSON with records** (`App.svelte:645`) and the
     export panel's button, which shows either label (`:784-785`).
  5. Drive keeps saving flat files, now v6 (`serializeDocument`,
     `google-drive/session.svelte.ts:292`), with today's 8 MiB limit, until
     E3-28 adds packages.
  6. Replace the four known v5 files with their converted goldens, as the
     runbook's step 4 says (`docs/v6-schema/README.md`), checked with
     `cmp`: `integrations/google-sheets/atelier-products.mbs.json`,
     `integrations/google-sheets/example-label.json` (bundled by
     `Review.svelte:7`), `tests/fixtures/product-label.mbs.json` and
     `packages/studio-editor/tests/fixtures/sdk-v5-text.mbs.json`, and
     follow the references the Sheets README lists ("Template files that E3
     replaces"), among them `tests/browser/google-sheets.spec.ts:119-121`
     (`data.fields[].key` and `title`).
  7. Rewrite the inline v5 test documents as v6 (E1 stories, Appendix A):
     in `schema-compat.test.ts`, `asset-sources.test.ts`,
     `continuous-media.test.ts` and `empty-layout.test.ts`, and in the
     browser specs `editor.spec.ts`, `google-drive.spec.ts` and
     `google-sheets.spec.ts`. Run the converter over them once, before
     E3-46 deletes it, and commit the results as fixture files.
  8. `serializeDocument`, `parseDocument` and `parseDocumentStrict`
     (`files.ts:15-38`) write and read v6; `sdk-document.ts` has no caller
     left in the file path. The comment in `formats/format-adapter.ts:31-35`
     follows (its line numbers are stale, Appendix D).
  9. `studio-files.test.ts` and
     `packages/studio-editor/tests/routes.test.ts:440-443` follow the new
     names and messages.
  10. Contracts freeze here. `VERSIONING.md:37` of mb-studio-sdk lets the
      schema, the package contract and the output profile change
      incompatibly "until epic E3 of the universal editor plan ships the
      editor that reads and writes them". GitHub Pages ships this PR when it
      merges, so from then on the three follow `VERSIONING.md`'s rules
      (question 13). The handoff line names the merge commit, and a
      one-line mb-studio-sdk PR, prepared with this story, says so in
      `VERSIONING.md`.
- **Acceptance criteria:**
  - A design made in Studio saves as a `.mbs` that opens again with the
    same canonical `document.json` and resources; a flat file opened and
    saved keeps its name and file handle.
  - `leaflet-a5.json`, `shape-sampler-sheets.json` and
    `sticker-print-and-cut.json` open on their first page with the status
    line below, and save back with their other pages and profiles
    byte-identical in the canonical form; every label printer print of
    task 2 is disabled for `sticker-print-and-cut.json`, with the reason
    as its title, while **Export batch PDF** and the label sheet's
    **Export sheet PDF** work; each print route refuses that design with
    the same sentence, records no job and sends nothing.
  - Saving over a file whose time and content changed since the open or
    the last save asks the question below, and writes nothing until it is
    answered. **Replace** writes over the file. **Save as…** suggests
    "{name} copy" and writes a new file, which the next Save writes to
    without asking. **Cancel** and Escape write nothing, and the next Save
    asks again. A file whose time alone changed saves without asking.
  - Opening any v5 file shows the old-format message of E3-16 and leaves
    the open design as it was.
  - The browser suite passes with the converted fixtures, and
    `check:v6-corpus` (E3-21) passes.
  - In this PR `check:v6-corpus` replaces `check:v5-corpus` in CI
    (`.github/workflows/ci.yml:166`), because the editor no longer writes
    v5; E3-25 deletes the old tool.
  - A v6 line opens and saves with its box as stored, and the canvas draws
    it through the middle of that box whatever its cap or dash (E4 decision
    4); `readLine`'s diagonal applies to v5 and stored v4 input only, and no
    `lineBoxes` box is written into a v6 file.
- **Test level:** unit, browser, release.
- **Size:** L.
- **Depends on:** E3-06, E3-16, E3-17, E3-18, E3-20, E3-21b, E3-22, E3-27.
- **English copy:**
  - Save picker type: "MakersBrain Studio design" (`.mbs`) and "MakersBrain
    Studio flat file" (`.mbs.json`).
  - Button: "Export flat JSON"; its status: "Exported flat JSON."
  - A flat file grown past 16 MiB: "{name} no longer fits in a .mbs.json
    file (16 MiB). Save it as a Studio design (.mbs)?" with "Save as .mbs"
    and "Cancel".
  - Too large to export flat: "This design is larger than 16 MiB. Save it
    as a Studio design (.mbs) instead."
  - The working-copy button: "Export flat JSON with records".
  - A file with more than the editor shows: "Showing page 1 of {n}. The
    other pages are kept and saved with the design." and, for a design
    without a thermal output, "This design has no thermal output. Its
    other outputs are kept and saved with it. It cannot be printed on a
    label printer yet."
  - A file changed since it was opened or saved, titled "Save": "{name}
    has changed since you opened or last saved it here. Replace it with
    this design and lose those changes, or save this design as a new
    file?" with "Save as…", "Replace" and "Cancel"; the copy's suggested
    name "{name} copy".
  - A file that no longer reads while it opens, while its resources are
    copied or while Save reads them reuses E3-28's string: "The file
    changed while loading. Open it again." (`file.changed`).
  - A write the browser stops without the user (its writable refused, or
    its file blocked at the close, as by Safe Browsing) reuses E7-14's
    string: "Stopped. Nothing was written."; the save picker closed says
    nothing.

### E3-24 Clear the browser's v5 documents

As a maker, I want Studio to tell me once that the designs it kept in this
browser are gone, so that I know to open my files again (decision of
2026-12-21).

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:**
  1. On the first start of the v6 build, clear the stores that hold v5
     content or point at it: `documents`, `autosaves`, `templates` (the
     data rows of those documents), `recent` and the v5 blobs, and the
     `makersbrain.sheets.layout` key (`google-sheets/Review.svelte:168`,
     `:305`). Keep what is not a document (question 4): `assets`,
     `preferences` (with the asset favourites and recents), `jobs` (their
     snapshots are requests already sent, which the agent and the cloud
     accept until C2), the Drive cache of assets
     (`google-drive/cache.ts`) and every other localStorage key.
  2. A marker in `preferences` records that the clear ran, so it runs once
     per browser profile, and the notice shows once.
  3. Home's recent list and the Sheets library lists are empty afterwards,
     and a Sheets mapping saved against a library template shows
     "Template unavailable in this browser. Choose it again in Sheets."
     (`Review.svelte:150-153`, unchanged).
- **Acceptance criteria:**
  - A browser test seeds every store and key with today's content, starts
    the v6 build and finds the cleared ones empty, the kept ones unchanged
    and the notice shown once.
  - Wherever the v6 build starts first, the editor or a Sheets dialog, the
    clear runs there, and the notice shows at the next start of the
    editor.
- **Test level:** browser.
- **Size:** S.
- **Depends on:** E3-23 (merges with it).
- **English copy:** the notice, in Home: "Studio now uses a new file
  format. Designs kept in this browser were removed, because they used the
  old format. Open your saved files to keep working. Your assets and
  settings are still here." with "OK".

### E3-25 Delete the v5 document code

As the Studio developer, I want the v5 conversion code gone, so that the
editor has one document model (plan, phase 3).

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:** delete `engine/sdk-document.ts` (keeping what E3-06 moved),
  `engine/editor-metadata.ts`, `engine/thermal-svg.ts`,
  `engine/thermal-qr.ts`, the v5 parts of `engine/sdk-types.ts` and the
  v5 methods of `engine/printer-sdk-adapter.ts`, and the E3-07 carry
  (`core/v5-carry.ts`, in `core/` because the layer rules keep the store,
  the clipboard and the database from importing the engine) with its uses
  in the store, the clipboard, the database codec, the sources and the
  print requests. With them go the last internal callers of the
  TypeScript evaluator (`sdk-document.ts:15`, `editor-metadata.ts:18`):
  `core/template/evaluate.ts`, `derived.ts`, `materialize.ts` and
  `placeholders.ts` are then used only by the root and `/core` entry
  points, which E3-26 removes with the files. Their tests go or move to
  the engine: `thermal-svg.test.ts`, `thermal-qr.test.ts`,
  `schema-compat.test.ts` and the v5 cases of `printer-sdk-adapter.test.ts`,
  `persistence.test.ts` and `text-runs.test.ts`. The importers in `tests/browser/engine-worker.spec.ts`
  (`:148` to `:1129`) follow. `tools/convert-v5-corpus` imports them, so it
  goes too, with the script `check:v5-corpus` (`package.json:23`; E3-07
  removed `generate:v5-corpus`); E3-23 already took the check out of CI. The
  converter itself stays in mb-studio-sdk until E3-46.
- **Acceptance criteria:**
  - `rg "toSdkDocument|toThermalDocument|fromSdkDocument|editor-metadata|v5-carry"`
    finds nothing in `packages/`, `apps/` and `tests/`.
  - `rg "template/(evaluate|derived|materialize|placeholders)"` finds only
    `src/index.ts`, `core/index.ts` and those modules' tests.
  - The browser suite, the package test and the corpus records pass.
- **Test level:** unit, browser, package.
- **Size:** M.
- **Depends on:** E3-23.
- **English copy:** none.

### E3-26 Take the Studio names and make the v6 major release

As the Studio developer, I want the types and the editor component to have
their Studio names and the deprecated API gone, in one release, so that the
names change only once (plan 2, "Rename").

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:**
  1. Rename, in a commit of renames only: `LabelDocument` to
     `StudioDocument`, `LabelElement` to `Element`, `LabelEditor` to
     `StudioEditor` (`ui/components/LabelEditor.svelte`), across the 125
     files that import the model and the tests.
  2. Export the model types from `/model` and the package root; remove the
     model from the internal list of `tests/layer-entry-points.test.ts`.
  3. Remove the deprecated API, which the root keeps "until the v6 major
     release" (`tests/root-exports.test.ts:10`, `CHANGELOG.md` line 60):
     `AssetPanel` (`src/index.ts:81-82`, not rendered anywhere) with
     `AssetPanel.svelte`, after moving its types `PersonalAssetPanel` and
     `PersonalAssetContext`, still imported by `LabelEditor.svelte:18` and
     `ui/services-context.ts:9`, or dropping them with the props below; the
     16 deprecated props of `LabelEditor` (`:48-104`) and their mapping
     (`servicesFromProps`, `ui/services-context.ts:61-86`), whose only user
     is the test host `apps/pwa/src/testing/ServicesHost.svelte:19`;
     `StudioAssetServices.catalog` (`services.ts:40`) and `personal` and
     `personalPanel` (`services-context.ts:16-21`); and `toSdkPlanJson`
     (`engine/sdk-executor.ts:87-90`), which nothing calls.
  4. Remove the TypeScript evaluator's exports, from the root
     (`documentInputs`, `evaluate.js`, `materialize.js` and the five
     functions of `derived.js`, `src/index.ts:56-60`, `:104-110`) and from
     `/core` (`core/index.ts:29-33`), and delete
     `core/template/evaluate.ts`, `derived.ts`, `materialize.ts` and
     `placeholders.ts` with their tests; `context.ts` stays (E2-26). The
     CHANGELOG points to `Engine.evaluate`, `materialize` and `fields`.
  5. Update `tests/fixtures/root-exports.json` and `root-type-exports.json`
     deliberately, and the CHANGELOG with the version this release takes.
- **Acceptance criteria:**
  - `npm run test:package` passes against the packed tarball with the new
    names.
  - `rg "LabelDocument|LabelElement|LabelEditor"` finds only the
    CHANGELOG and the docs that describe history.
  - `rg "core/template/(evaluate|derived|materialize|placeholders)"` finds
    nothing in `packages/` and `apps/`.
- **Test level:** unit, package, browser.
- **Size:** M.
- **Depends on:** E3-25.
- **English copy:** none.

### E3-27 Test the Sheets template contract before the switch

As the Studio developer, I want the Sheets template contract's two tests in
the repository, so that every convergence step and the switch prove that the
Sheets templates keep their fields, id and title (C3).

- **Repository:** mb-studio.
- **Serves:** B.
- **Tasks:** E1-19 wrote the contract, but its two acceptance tests are not
  in the repository (`rg validMapping_` finds only
  `integrations/google-sheets/addon/Addon.gs`, and no test reads the
  converted goldens). Write them:
  1. A Vitest test that opens each Sheets template
     (`integrations/google-sheets/atelier-products.mbs.json` and
     `example-label.json`) with today's editor, computes `documentInputs`,
     and checks that the converted golden's inputs, its id and its title
     are the same. It reads the goldens from the pinned mb-studio-sdk commit
     with `git show`, as E1-06 reads the schema. The golden's inputs come
     from a small helper that E3-22 replaces with the engine's `fields`.
  2. A `test:sheets` case (`scripts/google-sheets-addon.test.mjs`) that
     feeds those fields, as a stored reference, through the add-on's
     `validMapping_` and passes.
- **Acceptance criteria:**
  - Both tests pass on `main` now, and E3-22 and E3-23 keep them passing.
  - The add-on's stored reference format does not change.
- **Test level:** unit.
- **Size:** S.
- **Depends on:** none.
- **English copy:** none.

### E3-28 Open and save packages in Drive

As a maker who keeps designs in Google Drive, I want to open and save `.mbs`
packages there, large ones included, so that Drive works for every design
Studio makes.

- **Repository:** mb-studio.
- **Serves:** A, B.
- **Tasks:**
  1. **Open with:** the check in `google-drive/session.svelte.ts:163-170`
     accepts a name ending in `.mbs` or `.mbs.json`. For `.mbs` it trusts
     the package's `mimetype` entry, not the type Drive reports, which may
     be `application/vnd.makersbrain.studio+zip`, `application/zip` or
     `application/octet-stream` (plan 5.1). The messages of `:169`,
     `:190-191` and `DriveDialogs.svelte:28` name both extensions.
  2. **Picker:** the editor's `label` view (`google.ts:159`) adds the
     package type and `application/zip`; the Sheets views get their own
     list without them (E3-30).
  3. **Save:** `create` (`index.ts:307-329`) sets the package's media type
     in the metadata, and the blob type of a Drive save follows the format
     (`session.svelte.ts:292`). Packages, and any file above 5,000,000
     bytes, upload with a resumable session, as the library's
     `storage.ts:160-191` already does: `create` uses multipart
     (`index.ts:317`) and `update` a simple `PATCH` (`:337`), which Google
     documents for 5 MB or less (S7, "Saving"). A save after a lazy open
     first fetches the resources not yet in the blob store, since the writer
     needs them all, and shows its progress. `update`'s conflict check
     (`index.ts:335`) compares `headRevisionId` and `size`, not `version`,
     for blob files (S7: Drive moved `version` from 1 to 2 within 40 s of a
     resumable create, content unchanged).
  4. **Limits:** the 8 MiB limit on labels and templates (`assets.ts:27`,
     `:59-64`, `:200-202`, `session.svelte.ts:294-297`) becomes 16 MiB
     for a flat file and 500 MB for a package (X3). The library's
     Studio-file check (`assets.ts:57`, `isStudioFileName`) knows both
     extensions.
  5. **Lazy reads, as S7 measured them:** a Drive range source for E3-17's
     reader.
     - It reads ranges of `files/{id}?alt=media` and takes the file's size
       from `files.get`'s `size`, since Drive does not expose
       `Content-Range`. It does not pin the revision by default: Google
       serves a revision's content only when the revision is marked "Keep
       Forever" (at most 200 per file, counted against storage; Drive API
       guides "Download and export files" and "Manage file revisions"), so
       pinning would be a write on every open. Instead the client's `fields`
       (`index.ts:68-69`) gain `headRevisionId`, and the source checks
       `headRevisionId` and `size`, not `version`, after the open and before
       each later batch of reads. Drive moves `version` without a content
       change: from 1 to 2 within 40 s of a resumable create in S7's
       real-Drive run, which made every check on that fresh file start the
       open again for nothing, and on any other change to the file, such as
       a rename (Drive API reference, `version`). `checkVersion`
       (`index.ts:202-209`), which `open()` calls after a download today
       (`:290`), compares only `version`; for blob files it changes to
       compare `headRevisionId` and `size`, so the whole-download fallback
       makes the same check. A Google Sheet has no `headRevisionId`, so
       `openSpreadsheet` (`:303`) keeps `version`. If `headRevisionId` or
       `size` changed, the open starts again, once, and then stops with "The
       file changed while loading. Open it again." (`:207`). On any refusal
       or read error during the open, the source first makes the same check:
       if `headRevisionId` or `size` moved, it starts the open again in the
       same way (once, then stops with that message), so a file replaced
       while it opens is not reported as a refused package. The real-Drive
       gate read `revisions/{headRevisionId}?alt=media` without "Keep
       Forever", against Google's documentation; the source still reads
       `files/{id}?alt=media`, since that behaviour is undocumented and can
       change.
     - Every request keeps `no-store` (`index.ts:167`), in every engine.
       With `default` or `no-cache` Chromium, Android Chrome included, runs
       requests for one URL one at a time: on the real Drive eight parallel
       ranges took about 8 to 11 s instead of 1.4 to 2.1 s, and an open with
       `no-cache` took 30 to 36 s instead of 3.2 to 6.5 s with `no-store`.
       Firefox showed no difference in one sample, though against the mock
       its `no-store` costs a preflight per request; WebKit was measured
       only against the mock (S7, "Real Drive and phone runs").
     - The open makes as few sequential requests as it can, since on the
       real Drive the four `rangeFirst100*` waited 1.0 to 1.8 s for their
       first byte (every ranged read 0.87 to 1.84 s) whatever the bandwidth:
       it reaches the first page within two waves of requests after the
       metadata request, where S7's reader took 3 or 4 in most real-Drive
       opens. For example, the metadata request, the tail read as a suffix
       range (which needs no size) and the head read leave together; the
       source then checks that the tail's end-of-central-directory record
       places the end of the file at the metadata's `size`, and treats a
       mismatch as a change (start again), not a refusal. A 64 KiB tail may
       not hold the central directory of a package of 1,004 entries, which
       then takes one more read. The open records its time to the first
       page. It may download the whole file instead when the file is small
       or the link is fast (50 MB took 2.5 to 3 s on the S7 runs' links).
       Several ranges in one request are not an option: Drive answers them
       with a network error.
     - Quota: each `alt=media` request costs 200 of Drive's 325,000 query
       units per minute per user (Drive API guide "Usage limits"), so a
       package of about 1,000 images read entry by entry would cost about
       200,000. The source merges local-header reads more widely than from
       disk (gaps up to 1 MiB), reads a page's resources in as few ranges
       as their positions allow, and copies the rest of the package into
       the blob store in the background in one or a few large ranges. That
       copy is the local copy: it is kept with the file id,
       `headRevisionId` and `size`, so reopening a Drive file whose
       `headRevisionId` and `size` have not moved reads it after one
       metadata request instead of the package's bytes from Drive. It
       retries 403 `userRateLimitExceeded` and 429 with exponential backoff
       and jitter, as the library's reads do (`retryRead`,
       `google-drive/storage.ts:80-101`, three attempts), with more attempts
       for the background copy.
     - If Drive answers a range with anything but 206, the source stops and
       the package is downloaded whole, with the byte limit of
       `index.ts:92-108`, and read from memory.
  6. The Data view's **Template from Drive** (`pickTemplate`,
     `session.svelte.ts:142-152`, registered by `register.ts:31`) is an
     editor path, not a Sheets one, so it opens packages too (Appendix D,
     F12).
  7. Tests: `tests/browser/mock-drive.ts` serves packages and range reads;
     `google-drive.spec.ts` and `google-drive-library.spec.ts:204-205` cover
     a package's open, save, copy and template.
- **Acceptance criteria:**
  - A 50 MB package opens from the mock Drive with range reads, its first
    page in under 3 s at 80 ms round trip and 20 Mbit/s (S7 measured
    1.9 s), and saves back with a resumable upload as a new revision with
    the same file id.
  - Against a mock Drive that waits 1 s before each first byte, the 50 MB
    package's first page needs at most two waves of requests after the
    metadata request; the time is recorded in E3-48's output.
  - A mock Drive that answers a range with 200 makes the open fall back to
    the whole download; one whose `headRevisionId` changes between two
    batches makes the open start again, and one whose `version` alone
    changes does not; one that answers 429 twice is retried and the open
    succeeds.
  - A mock Drive that moves `version` alone after a save does not make
    the next save a conflict; one that moves `headRevisionId` does.
  - Reopening an unchanged package from the mock Drive after its local
    copy is complete makes no `alt=media` request.
  - A mock Drive that replaces the file during an open, so that a later
    read fails a package check (a CRC-32 or a local header that no longer
    matches), makes the open start again and succeed on the new file with
    no package error shown; a second replacement during that open stops it
    with "The file changed while loading. Open it again."
  - Opening the 50 MB package of 23 entries and a package of 1,004
    entries from the mock Drive costs at most 40 `alt=media` requests each,
    the background copy included (a counting mock).
  - Gate, manual (owner), done on 2026-12-27: before the switch release
    (E3-49) relies on Drive packages, the owner runs S7's real-Drive check
    (`spikes/s7/drive-check/`, with a `drive.file` token) in Chrome and
    Firefox and on a phone. It passed in Chrome and Firefox on a Mac,
    Chromium on Linux and Chrome on an Android phone, Safari not covered
    (S7, "Real Drive and phone runs"): 206 for `files.get` media, eight
    parallel ranges, a readable resumable `Location` and `Range` on each
    308, and lazy opens without error; `revisions.get` media answered
    without "Keep Forever". The results are in `spikes/s7/evidence/`
    (`139332c`), on a public branch, so the committed evidence leaves out
    the token, file ids and the upload session's credentials: S7's harness
    replaces the token, the file id, `upload_id` and `session_crd` in the
    session's `location`, and every `X-GUploader-UploadID`, with
    `<redacted>` in the report it shows and saves.
  - An unrelated zip renamed to `.mbs` is refused with the package
    reader's `package.mimetype` message.
  - A flat file opened from Drive saves back as a flat file with the same
    id and type.
- **Test level:** unit, browser, manual.
- **Size:** L.
- **Depends on:** E3-23, E3-17, E3-18.
- **English copy:**
  - "Choose a .mbs or .mbs.json file in Drive." (replaces `:169` and
    `DriveDialogs.svelte:28`: "Select a single .mbs or .mbs.json file in
    Drive and try again.")
  - "Invalid Studio document. Choose a Studio file (.mbs or .mbs.json)."
    (replaces `:191`)
  - "This design is larger than 500 MB." and "This file is larger than
    16 MiB. Save it as a Studio design (.mbs)." (replace "Label exceeds
    8 MiB. Export it locally.")
  - "Google Drive is busy. Trying again…" while a rate-limited read
    waits.

### E3-29 Attach a thumbnail to each save

As a maker browsing my Drive, I want each Studio file to show a picture of
the design, so that I can find it in the grid (plan 5.1, C4).

- **Repository:** mb-studio.
- **Serves:** A, B.
- **Tasks:**
  1. On each explicit save, render one PNG of the first page, at most
     1,024 px on its longest side and 512 KiB (P18; question 9), and give
     it to the package writer as `thumbnail.png` (E3-18). It is drawn as
     the Pages panel draws its thumbnails (E3-35): with
     `formats/svg-export.ts`, in colour as the canvas shows the design,
     rasterised in the browser. E4, which deletes `svg-export.ts`, draws
     both with `renderPage`. This story alone owns the thumbnail.
  2. On a Drive save, send the same image as `contentHints.thumbnail`
     (URL-safe base64, `image/png`) in the request that writes the content,
     as the thumbnails plan describes for each kind of save: a new file or
     copy (multipart, or the initial request of a resumable upload, which
     every package save uses, E3-28), a linked file (a multipart `PATCH`,
     since `uploadType=media` carries no metadata) and the library. A flat
     file gets the hint too, as the thumbnails plan proposes; nothing sends
     one today (no `contentHints` in `apps/` or `packages/`).
  3. Autosave never renders a thumbnail. If rendering fails or takes over
     2 s, the file is saved without one and the status says so.
- **Acceptance criteria:**
  - The mock Drive receives a hint with every explicit save, and none with
    autosave.
  - A save whose render fails still saves, with the message below.
  - Manual: in each environment's Drive grid, a package and a flat file
    show their thumbnails (with E3-32).
- **Test level:** unit, browser, manual.
- **Size:** M.
- **Depends on:** E3-28, E3-18.
- **English copy:** "Saved without a thumbnail." (the thumbnails plan's
  copy; its French is "Enregistré sans miniature").

### E3-30 Keep packages out of Sheets and update its copy

As a workshop that prints inventory labels from Google Sheets, I want the
Sheets dialogs to take only flat v6 templates and to say clearly when a file
is not one, so that the add-on keeps working on templates it can read (C3).

- **Repository:** mb-studio.
- **Serves:** B.
- **Tasks:**
  1. `readLayout` (`google-sheets/templates.ts:8-16`) refuses a package
     before it opens it, and a v5 file with the old-format message.
     `Review.svelte` (`readTemplate`, `:269-297`) and `TemplatePicker.svelte`
     (`:55-64`) go through it; their file inputs keep
     `accept=".json,application/json"` (`Review.svelte:472`,
     `TemplatePicker.svelte:103`).
  2. The Sheets Drive picker uses its own list of types without the
     package (E3-28).
  3. C3's other two refusals (Sheets README, "The v6 contract"): a template
     with more than one page, or whose default output is not thermal, is
     refused, as a template without a positive DPI is refused today
     (`validMedia`, `preview.ts:22-24`, with `invalidMediaMessage` at
     `:33-37`). `validMedia` checks both, so `describeLayout`
     (`templates.ts:18-19`) and `preparePreviews` (`preview.ts:100`) refuse
     with the messages below.
  4. The library lists (`TemplatePicker.svelte:35`, `Review.svelte:165`)
     show only documents that fit a flat file and pass `validMedia`, so a
     package-only design, a multi-page design and one without a thermal
     output are not offered as templates.
  5. Copy: `integrations/google-sheets/README.md:173` says "document v5";
     the README's "Work for E3" section and the add-on README
     (`addon/README.md:421`) are brought up to date.
  6. External users' v5 templates in Drive are not converted (D6): their
     saved references show the old-format message.
- **Acceptance criteria:**
  - `tests/browser/google-sheets.spec.ts` covers a package refused from the
    file input, from Drive and from the library, a v5 template refused
    with the old-format message, and a two-page template and one without a
    thermal output refused from the file input and left out of the
    library list.
  - E3-27's tests pass.
- **Test level:** unit, browser.
- **Size:** M.
- **Depends on:** E3-23, E3-28.
- **English copy:**
  - "Choose a .mbs.json template. Sheets cannot use a Studio design
    package (.mbs)."
  - "This template uses an older Studio format and cannot be used. Ask for
    the converted file."
  - "This template has {n} pages. Sheets prints one-page templates."
  - "This template has no thermal output. Sheets prints on label
    printers."
  - README line 173 (French, kept in French as the section is): "Utilisez
    une étiquette MakersBrain Studio (fichier .mbs.json) au format
    souhaité."

### E3-31 Convert the team's v5 files in Drive (owner)

As the product owner, I want the team's v5 files in Drive converted in
place in one announced window, so that every Sheets reference, link and
share keeps working after the switch (D6, the runbook's "The team's Drive
files").

- **Repository:** mb-studio (the tool); the owner runs it.
- **Serves:** labels unchanged; B.
- **Tasks:**
  1. Write the tool the runbook leaves to E3 ("E3 chooses the tool that
     makes these Drive calls", `docs/v6-schema/README.md`, end): a Node
     script under `tools/convert-drive/` that runs steps 1 to 3, 6 and 7 of
     the runbook with an access token the owner provides (an account that
     may edit each file, because Studio's `drive.file` grant cannot see
     them), and calls the converter of the pinned mb-studio-sdk for step 4.
     It never creates or deletes a file, writes its list and every outcome
     to a record file, and defaults to a dry run that changes nothing. A
     file the converter refuses as `document.too_large` is recorded as
     "needs a package", the runbook's wording. Only if the owner passes a
     flag does the tool write it as a package, with the E3-18 writer and a
     converter option to emit a document over 16 MiB, and rename the file
     to `.mbs` with the package's media type, keeping its id, because that
     changes the file's type and extension (question 5).
  2. Before E3-23 merges, the team runs the dry run ("Before E3: the dry
     run") and fixes the refusals in today's Studio.
  3. Manual, owner: the product owner names the folders and shared drives
     (D6) and announces the window. Right after the switch release promotes
     E3-23 and E3-24 to production (E3-49), the owner runs the tool in
     update mode (step 6) and ends the window when every file is converted
     or recorded as not converted.
  4. mb-studio is a public repository, and the runbook's list (step 2)
     holds Drive ids, names, folders, owners and drive ids. So the record
     that goes into the PR deleting the converter (E3-46) holds only
     counts and outcomes: files converted, files not converted with their
     reasons, files that need a package, the SDK commit and the
     `--converted-at` time. The full list stays private with the owner.
     The tool writes the two separately, as the runbook's step 8 says
     since 2026-12-27. This story also changes step 6, item 1 ("deploy
     Studio v6 and the Sheets add-on version that E3 ships with it",
     `docs/v6-schema/README.md:261`): no add-on version is needed, because
     the add-on opens the editor's origin (finding F10). It also changes
     step 6's check before each update (`:277-281`) from the same `version`
     and `sha256Checksum` to the same `headRevisionId` and
     `sha256Checksum`, which step 2 already records, since Drive moves
     `version` without a content change (S7, "Real Drive and phone runs").
  5. What else stays out of the repository: by default the tool writes the
     private list, the step-3 download folder (the team's v5 files) and the
     backup folder under a folder the owner names, outside the working
     tree, and refuses any output path inside the repository (checked with
     `git rev-parse --show-toplevel`). It reads the access token from the
     environment or from a prompt that does not echo, never from an
     argument, and never logs it or writes it to any file.
- **Acceptance criteria:**
  - Against the mock Drive, the tool converts files in place with the same
    ids, keeps each head revision forever before the update, refuses a file
    whose `headRevisionId` or `sha256Checksum` changed since its download
    (not `version`, which Drive moves without a content change, S7), and
    rolls back from its backup folder.
  - The tool's public record holds no file id, name, folder, owner or
    email (a unit test over a mock run).
  - The tool refuses an output path inside the repository, and after a
    mock run no file it wrote and no line of its log holds the token.
  - Manual: every listed file opens in Studio v6, or is recorded with its
    reason.
- **Test level:** unit, manual.
- **Size:** M.
- **Depends on:** the tool none (its package flag E3-18); the run E3-49's
  production promote.
- **English copy:** none (an owner tool).

### E3-32 Register the package with Drive (owner)

As the product owner, I want Drive to offer Studio for `.mbs` files in each
environment once that environment runs E3, so that **Open with** works for
packages (C4, E1-20).

- **Repository:** mb-infra (the record); the Google Cloud console (manual).
- **Serves:** A, B.
- **Tasks:**
  1. Manual, owner: in each project's Drive UI integration, when that
     environment gets the E3 build (development, then staging, then
     production), set the primary MIME type
     `application/vnd.makersbrain.studio+zip` and the primary extensions
     `mbs` and `mbs.json`, keep `json` as a secondary extension only if
     still needed, and never register `application/zip`,
     `application/octet-stream` or `zip` (`DEPLOYMENT.md`, step 2).
  2. An agent prepares the mb-infra PR that records the same values in
     `environments/studio-google-drive.json` (today `primaryExtension`
     `mbs.json`, `secondaryExtension` `json`, no MIME type) and in
     `docs/google-oauth-clients.md`; the owner merges it.
  3. Manual, owner: repeat step 5 of `DEPLOYMENT.md` with a disposable
     `.mbs` file and an unrelated zip renamed to `.mbs`, and keep the
     results as section 3 of the OAuth plan says
     (`docs/studio-google-oauth-verification.md`). No scope changes.
- **Acceptance criteria:**
  - In each environment, **Open with → MakersBrain Studio** opens a
    package; the renamed zip is refused with the `package.mimetype`
    message.
  - mb-infra's file and the console agree.
- **Test level:** manual.
- **Size:** S.
- **Depends on:** E3-28; each environment's promote (E3-49).
- **English copy:** none.

### E3-33 Pages in the store, the commands and the history

As a maker designing a leaflet, I want a design to hold several pages that I
can add, duplicate, delete and reorder, with one undo history, so that a
card or a leaflet is one design (workflow A, U2).

- **Repository:** mb-studio.
- **Serves:** A; B.
- **Tasks:**
  1. `EditorStore` (`ui/store.svelte.ts`) gains `activePageId` (plan 3.5).
     Selection belongs to a page: each page keeps its own, and the active
     page's is the one shown (U2, decision 5). The document index maps each
     element id to its page; ids are unique across pages (schema rule 1).
  2. Commands take a page id, which defaults to the active page
     (`core/commands.ts`, `boolean-operations.ts`, `selection-operations.ts`,
     the inline command of `interaction.svelte.ts:269-271`).
  3. Page commands: add a page after the active one, with the active page's
     size (U2, decision 4); duplicate a page with new ids for its elements
     and stories; delete a page (never the last one), which also removes it
     from every profile's `pages`, and a profile left with an empty list
     outputs every page again; move a page; set a page's size. At most 200
     pages (X3).
  4. Rule 11 of `studio-v6.md`: a profile's `media.printableBounds` lie
     inside every page it outputs. Adding a page or changing a page's size
     recomputes the bounds of each profile that outputs it against the
     smallest of its pages, with `printableBoundsForResizedMedia`, as
     today's media dialog does for the one page (`MediaPanel.svelte:175-179`).
     A page larger than the printer's media is refused when the job is
     prepared, as today.
  5. One history per document (`core/history.ts`, unchanged in shape):
     undoing or redoing a change on another page makes that page active
     (U2, decision 5).
  6. The clipboard (`core/clipboard.ts`, in memory) keeps a copied group's
     children and the copied text's stories. Paste on the page that was
     copied from offsets by 1 mm as today; paste on another page keeps the
     position (U2, decision 6), and when the elements do not fit on that
     page, Studio offers to fit them. A paste is one undo step, where today
     each element is one (`ui/shell/keyboard.ts:136-140`).
- **Acceptance criteria:**
  - Unit tests cover each page command with undo and redo, ids unique after
    a duplicate, and a profile's `pages` after a delete.
  - `Engine.validate` accepts the document after every page command,
    including adding a smaller page and shrinking a page.
  - Undo of a change on page 2 while page 1 is active shows page 2 with
    the change undone.
  - A design of 200 pages refuses another page with the message below.
- **Test level:** unit, browser.
- **Size:** L.
- **Depends on:** E3-26.
- **English copy:**
  - Default page name: "Page {n}". Duplicated page: "{name} copy".
  - History labels: "Add page", "Duplicate page", "Delete page", "Move
    page", "Change page size", "Paste".
  - Too many pages: "A design can have up to 200 pages."
  - Paste that does not fit: "The pasted objects do not fit on this page.
    Fit them to the page?" with "Fit to page" and "Keep as pasted".

### E3-34 Show one page and move between pages

As a maker, I want the canvas to show the page I work on and to move to the
previous or next page, so that I can work through a multi-page design (U2).

- **Repository:** mb-studio.
- **Serves:** A.
- **Tasks:**
  1. `Canvas.svelte` draws the active page (one `PageView`,
     `Canvas.svelte:157-181`), and `Viewport.svelte` fits it when the page
     changes size or another page becomes active (`:97`, `:107`). Layers,
     the inspector, the measure and the guides show the active page.
  2. The canvas footer gets **Previous page**, the page number and **Next
     page**, as the U2 prototype has them
     (`integrations/asset-catalog/single-inspector.html`); hidden for a
     one-page design. The page number opens the Pages panel (E3-35).
  3. The status bar shows the active page's size
     (`ui/components/StatusBar.svelte:9-28`), and E3-23's status line
     about pages it does not show goes.
- **Acceptance criteria:**
  - A browser test moves through three pages of different sizes with the
    buttons and the keyboard, and the canvas fits each one.
  - A one-page design looks as before (visual baselines).
- **Test level:** browser.
- **Size:** M.
- **Depends on:** E3-33.
- **English copy:** "Previous page", "Next page", the number "Page {i} /
  {n}" with the accessible name "Page {i} of {n}. Open pages".

### E3-35 Pages panel on desktop and tablet

As a maker, I want a Pages panel with thumbnails, where I add, duplicate,
delete and reorder pages by mouse, touch or keyboard, so that I can manage
the pages of a design at a glance (U2, X4).

- **Repository:** mb-studio.
- **Serves:** A.
- **Tasks:**
  1. A third inspector tab, **Pages**, beside Properties and Layers
     (`ui/shell/sidebar.svelte.ts:9-19`, the tab list at
     `LabelEditor.svelte:313-327`, `StudioEditor` after E3-26).
  2. The panel, as the U2 prototype shows it: the page count and whether
     sizes are mixed, **Add page**, and a list of thumbnails, each with its
     number, name and size, a group of page actions (**Duplicate page**,
     **Delete page**, disabled for the last page, **Move page earlier**,
     **Move page later**, which keep the focus) and a size button that opens
     the page setup (E3-38).
  3. Thumbnails are drawn from the page with `formats/svg-export.ts` at a
     small size and redrawn after edits, at most once a second. E4, which
     deletes `svg-export.ts`, draws them with `renderPage` (Appendix A).
  4. Reorder by dragging with a mouse or a pen, and by Alt with an arrow
     key on a focused thumbnail; each move is announced.
  5. When the design holds records, a note says how many pages each output
     makes (D5).
- **Acceptance criteria:**
  - A browser test adds, duplicates, moves and deletes pages with the
    keyboard only, and checks the announcements and the focus.
  - Each control has an accessible name and a 44 px target on a tablet
    viewport (`tests/browser/viewports.spec.ts`).
- **Test level:** browser.
- **Size:** L.
- **Depends on:** E3-33, E3-34.
- **English copy:**
  - Tab: "Pages", with the accessible name "Pages: {n}".
  - Summary: "{n} pages", or "{n} pages · mixed sizes".
  - "Add page". The list's accessible name: "Pages".
  - Thumbnail: "Page {i} of {n}, {name}, {size}".
  - Action group: "Page {i} actions": "Duplicate page", "Delete page",
    "Move page earlier", "Move page later"; the size button "Page {i} size,
    {size}".
  - Hint: "Drag a page, or focus it and press Alt with an arrow key. Copy
    objects on one page and paste them on another at the same position."
  - Note: "Each record prints every page: {pages} pages × {records}
    records = {total} pages."
  - Announcements: "{name} moved to position {x} of {n}.", "Added page {x}
    of {n}.", "Duplicated page {x} of {n}.", "Deleted {name}. Undo brings
    it back."

### E3-36 Pages strip on phones

As a maker on a phone, I want the pages as a horizontal strip that I can
reorder by touch without moving pages by accident, so that pages work on a
small screen (U2).

- **Repository:** mb-studio.
- **Serves:** A.
- **Tasks:** on the narrow layout (`check:breakpoints`), the Pages panel is
  a horizontal strip; a touch drag moves a page only from its grip, so
  scrolling the strip never reorders it; the actions sit in a menu per
  page.
- **Acceptance criteria:**
  - A browser test on the phone viewport scrolls the strip without moving a
    page, and moves one by its grip.
  - Every target is at least 44 px.
- **Test level:** browser.
- **Size:** M.
- **Depends on:** E3-35.
- **English copy:** the grip: "Move {name}"; the menu: "Actions for {name}".

### E3-37 Every record prints every page

As a maker printing a batch of a two-page design, I want each record to
produce every page, so that a front and a back stay together (D5).

- **Repository:** mb-studio.
- **Serves:** A, B.
- **Tasks:**
  1. Thermal batches, the batch PDF and printing the current design output
     the profile's pages (`pages`, or every page), in page order, for each
     record in turn; copies repeat a record's pages. Export PNG writes the
     active page.
  2. The job limit counts output pages: `maxBatchLabels`
     (`output/print/quantities.ts:3`) stays 1,000, and a multi-page design
     counts each page (Appendix D, F15).
  3. Label sheets (`SheetPanel.svelte`), zone batches and La Poste take
     one-page designs (D5: n-up imposition takes single-page designs
     first); for a multi-page design they are disabled with a reason.
  4. Fit-content continuous media resolves each page's length.
- **Acceptance criteria:**
  - Emulator: a two-page design with three records prints six labels in
    the order record 1 page 1, record 1 page 2, record 2 page 1, and so on.
  - The batch PDF of the same design has six pages in that order.
  - The quantity review counts pages (`QuantityReview.svelte`).
- **Test level:** unit, browser, emulator.
- **Size:** L.
- **Depends on:** E3-33, E3-21.
- **English copy:**
  - "Label sheets print one-page designs. This design has {n} pages."
  - "The batch exceeds 1,000 pages by {n}." (for a multi-page design;
    one-page designs keep "The batch exceeds 1,000 labels by {n}.")

### E3-38 Page setup and the thermal output

As a maker, I want one dialog to set up the page and, separately, the
thermal output, so that the design's geometry and its printer settings are
no longer mixed (D4, W1).

- **Repository:** mb-studio.
- **Serves:** labels unchanged; A.
- **Tasks:**
  1. **Media & zones** (`ui/components/MediaPanel.svelte`, opened from
     `EditorMenus.svelte:147`) becomes **Page setup**, with two parts:
     - **Page**, for the active page: name, width and height, shape
       (rectangle or round, the page's `trim`), bleed, safe inset, paper
       colour, background and zones. **Show cut line** is a view setting
       (E3-14).
     - **Output**, for the default profile. For a thermal profile: printer,
       media for this printer, label stock, generic preset, DPI and the
       **Continuous roll** settings, which today are the third value of
       **Shape** (`MediaPanel.svelte:346`); continuous media is the
       profile's (W1). For another kind, a line says how the design is
       output and offers **Add thermal output**, which adds a thermal
       profile from the selected printer and makes it the default.
  2. The section shows the profile's name. The converter names thermal
     profiles "Thermal {w} × {h} mm, {dpi} dpi" (E1-17); new thermal
     profiles get the same pattern. Renaming, choosing and creating other
     profiles is U4 (E6a, E7).
  3. Changing the page size recomputes the thermal profile's printable
     bounds and the safe area as today (`MediaPanel.svelte:175-179`), and
     choosing a printer or a stock writes the profile's `printer.model`,
     DPI and printable bounds (`MediaPanel.svelte:226-247`,
     `App.svelte:483-493`). `printer.model` is intent only (D4): the device
     still prints on today's one selected printer, and bindings are
     E6a-07's. It writes no `media.preset`, because preset ids are unique
     within a model only from E6a-02.
  4. Every edit of the Output part is a document command with undo, as the
     Page part's are, so E6a can build on it.
  5. Every design prints on a label printer today. A design whose outputs
     have no thermal profile asks first when it is printed from any
     control E3-23 disables (question 11): **Add and print** adds a
     thermal profile from the selected printer as one undo step, makes it
     the default and prints; **Cancel** changes nothing. The controls
     E3-23 disabled are enabled again for such a design, and E3-23's
     status line and the panels' lines about it go. The print routes keep
     refusing a document that reaches them without a thermal output.
- **Acceptance criteria:**
  - Every field round-trips through save and open, and the thermal output
    of each corpus file prints the same dots after opening and saving the
    dialog without changes.
  - A design whose default profile is `pdf` can add a thermal output and
    print. Printing it without one asks; **Cancel** leaves the document
    byte-identical and unsaved, **Add and print** adds the profile and
    prints.
  - **Print batch** and the Cloud printers dialog's print ask the same
    question for such a design; **Add and print** adds the profile once
    and prints the batch or the label.
  - Undo reverts each Output edit.
- **Test level:** unit, browser, emulator.
- **Size:** L.
- **Depends on:** E3-23.
- **English copy:**
  - Menu item and title: "Page setup…" and "Page setup"; parts "Page" and
    "Output".
  - Fields: "Name", "Shape" with "Rectangle" and "Round", "Continuous
    roll".
  - "This design is output as {kind}. Add a thermal output to print it on a
    label printer." with "Add thermal output"; {kind} is "PDF", "a page
    for an office printer", "a label sheet", "an image" or "a cut file".
  - New thermal profile name: "Thermal {w} × {h} mm, {dpi} dpi".
  - On print: "This design has no thermal output. Add one for {printer}?"
    with "Add and print" and "Cancel".

### E3-39 Create designs with their output profile on Home

As a maker starting a design, I want Home to give it the right output, so
that a blank design exports and a label prints without setting anything
(W10).

- **Repository:** mb-studio.
- **Serves:** A; labels unchanged.
- **Tasks:**
  1. `createDesign` (`apps/pwa/src/App.svelte:281-298`) builds a v6
     document: a **Blank design** (a size chip or **Custom size**) gets a
     `pdf` profile (sRGB) named "PDF" at 300 DPI; a **Label** gets a thermal
     profile with the form's DPI, the printer model when the size came from
     a printer's stock (`LabelStock.printerId`,
     `home/StudioHome.svelte:10-11`) and continuous media when chosen; a
     **Print shop** product, a label at 300 DPI with the cut line shown and
     no marks today (`StudioHome.svelte:167-176`), gets a `pdf` profile
     named "Print shop PDF" at 300 DPI, with the product's bleed and safe
     area on the page. Crop marks for print shop designs come with U1's
     types in E7 (group 1, decision 1).
  2. Every profile Home creates has a `dpi`, which the schema allows on any
     kind (`schema/studio-output-profile.md`, row `dpi`), so Export PNG and
     PDF and the image resolution shown in the Image section use the
     profile's. Today a blank design takes the default document's 203 DPI
     (`App.svelte:291`) until a printer's media is applied (`:483-493`); it
     now exports at 300,
     and the export panel's text (`App.svelte:768-769`) says so.
  3. Home's recent list shows the first page's size
     (`StudioHome.svelte:351`).
  4. Home has no label sheet entry until U1 (E7), so no design gets a
     `label-sheet` profile in E3 (S10, Appendix A).
- **Acceptance criteria:**
  - Each Home path creates a document `Engine.validate` accepts, with the
    profile above (`tests/browser/home.spec.ts`).
  - A label from a printer's stock selects that printer, as
    `createDesign` does today (`selectPrinter`, `App.svelte:300-301`), and
    prints on it without asking.
- **Test level:** unit, browser.
- **Size:** M.
- **Depends on:** E3-38.
- **English copy:**
  - Profile names "PDF", "Print shop PDF" and "Thermal {w} × {h} mm,
    {dpi} dpi".
  - The export panel's text, which replaces "PNG and PDF use the selected
    printer's resolution.": "PNG and PDF use the resolution of the design's
    output." The rest of the paragraph stays.

### E3-40 Choose the document's unit: page setup and the inspector

As a maker who works in inches, I want to choose the unit a design shows,
so that every length field speaks my unit (U1, decision 3).

- **Repository:** mb-studio.
- **Serves:** A, B.
- **Tasks:**
  1. **Unit** in Page setup writes `display.unit` (mm, cm, in, pt or px)
     and, for pixels, `pxPerInch` (`model/generated.ts:297-300`; absent: mm
     and 96).
  2. `model/units.ts` (E3-10) gains helpers that format and parse lengths
     in the unit, with a precision per unit (mm 0.01, cm 0.001, in 0.001,
     pt 0.1, px 1), and round to whole micrometres.
  3. Every length field uses them: the inspector (`TransformSection.svelte`
     X, Y, width and height, `ShapeSection.svelte:73`, `:198`, `:235`, the
     letter spacing of `TextSection.svelte:316`), Page setup (every field
     of today's `MediaPanel.svelte:319-513`), `GuidesPanel.svelte:25` and
     the tool settings (`ToolSettings.svelte`, eight `mm` labels). Font
     sizes stay in points (`TextSection.svelte:300`), as type is measured.
  4. New designs use millimetres (question 8).
- **Acceptance criteria:**
  - Switching the unit relabels every field and shows the same lengths;
    typing a value in any unit stores whole micrometres, and switching back
    shows the value typed.
  - The unit is saved with the design and survives open and save.
- **Test level:** unit, browser.
- **Size:** L.
- **Depends on:** E3-23.
- **English copy:** "Unit", with "Millimetres (mm)", "Centimetres (cm)",
  "Inches (in)", "Points (pt)" and "Pixels (px)"; "Pixels per inch";
  field labels as today with the unit in brackets, such as "X ({unit})" and
  "Bleed ({unit})".

### E3-41 Show the document's unit on the canvas and in the panels

As a maker, I want the rulers, the status bar, the measurements and the
output panels in the design's unit, so that nothing on screen still says
millimetres when I chose inches.

- **Repository:** mb-studio.
- **Serves:** A, B.
- **Tasks:** the rulers (`core/view.ts:82-111`, steps per unit;
  `Viewport.svelte:106-114` and the corner label at `:171`), the status bar
  (`StatusBar.svelte:18`, `:24`, `:28`), the measure overlay
  (`overlays/Measure.svelte:52`), the cut length and bleed labels
  (`Canvas.svelte:192`, `PageView.svelte:71`, `:84`), the grid size
  (`EditorMenus.svelte:226`), the sheet, batch and printer panels
  (`SheetPanel.svelte:260-347`, `BatchPanel.svelte:301-365`,
  `DirectPrintPanel.svelte:338-560`) and the simplify tolerance
  (`EditorMenus.svelte:97`). The keyboard nudge stays 0.1 mm and 1 mm.
- **Acceptance criteria:** a browser test in inches finds no `mm` on the
  canvas, the status bar or the output panels, and the rulers tick in
  inches.
- **Test level:** browser.
- **Size:** M.
- **Depends on:** E3-40.
- **English copy:** the unit symbols of E3-40 after each value.

### E3-42 Save guides on their page

As a maker, I want the guides I place to stay with their page, so that they
are there when I reopen the design (W12).

- **Repository:** mb-studio.
- **Serves:** A.
- **Tasks:** manual guides move from `ViewState.manualGuides`
  (`ui/store.svelte.ts:41`) to the active page's `guides`, in micrometres,
  through commands that undo; snapping guides stay view state. The guides
  panel edits the active page's guides; opening another design shows its
  own, where today the previous design's stay (`store.svelte.ts:118-123`).
- **Acceptance criteria:** guides survive save and open, stay on their
  page, and undo restores a moved guide.
- **Test level:** unit, browser.
- **Size:** S.
- **Depends on:** E3-33.
- **English copy:** history labels "Add guide", "Move guide", "Remove
  guide".

### E3-43 Write new text in an embedded font

As a maker, I want new text to use a font Studio embeds, so that the canvas,
the PDF and the printer show the same letters (W7).

- **Repository:** mb-studio.
- **Serves:** A, B; labels unchanged for existing files.
- **Tasks:**
  1. New text (`core/insert.ts:229` sets `fontFamily: 'sans-serif'` today,
     which prints in the printer's bitmap face) names DejaVu Sans, embedded
     from the bundled fonts (`sources/fonts/bundled-fonts.ts:16-17`).
  2. A font without its file goes: `applyFamily`
     (`sources/fonts/fonts.ts:140-142`) sets a family with no resource, and
     the font list offers only families with a file, bundled or imported.
  3. Text that names the builtin bitmap face keeps it, so converted labels
     print byte-identical; the inspector names it.
- **Acceptance criteria:**
  - New text's story names a font whose source is the DejaVu Sans resource,
    and prints in DejaVu Sans on the emulator.
  - The corpus thermal records hold.
- **Test level:** unit, browser, emulator.
- **Size:** M.
- **Depends on:** E3-23.
- **English copy:** the builtin face in the font list: "Printer font
  (8 × 8, ASCII only)".

### E3-44 Call the preview Proof

As a maker, I want the preview of the output called Proof, so that the name
is the same for labels and every other design (U6, group 2, decision 5,
decided).

- **Repository:** mb-studio.
- **Serves:** labels unchanged; A.
- **Tasks:** the status bar's rendering mode (`LabelEditor.svelte:416-430`,
  "SVG editor" and "Thermal preview") becomes "Design" and "Proof"; the
  preview shows the default profile through `renderPage`; the PWA's File
  menu entry (`App.svelte:663-664`) and its status (`:383`) follow; the
  preview's texts (`ThermalPreview.svelte:107-108`,
  `ProofPreview.svelte:136-138`) follow. Proof mode allows no edits: today
  it only hides the editing layers (`Canvas.svelte:232-233`), so the
  keyboard commands, the pointer tools and the inspector's fields are
  disabled while it shows. The Output panel's Proof entry comes with U4 and
  U6 in E7.
- **Acceptance criteria:**
  - The browser suite and the visual baselines pass with the new names.
  - In Proof mode, a browser test finds that the keyboard shortcuts
    (delete, nudge, paste), a drag and the inspector change nothing.
- **Test level:** browser.
- **Size:** S.
- **Depends on:** E3-21.
- **English copy:** "Design" and "Proof" (group "Rendering mode"); titles
  "Show the output's proof" and "Choose a printer to show the proof"; the
  canvas's accessible name "Proof of {profile name}"; "Proof unavailable";
  "Choose a printer to show its proof."; status "Proof: {w} × {h} dots".

### E3-45 Cut `tools/pptx-to-label` down to its reference

As the Studio developer, I want the hand-run PowerPoint tool's links to the
editor and the v5 SDK removed before the convergence, so that nothing
silently writes the v4 model after it, and E5 keeps the tool's output as
its reference (agreed with the E5 stories).

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:** `tools/pptx-to-label/save.mts` imports `serializeDocument`,
  `parseDocument` and `assertV4Document` from the editor's source
  (`:8-9`), which E3-09 and E3-15 change, and `sdk-check.cjs` validates and
  renders with the v5 SDK's Node build (`:5-12`). No npm script or CI job
  runs either. Delete the two, and say in the tool's README (`:18-21`) that
  its output, the `<stem>.model.json` files of v4 model JSON that
  `pptx_to_label.py` writes (`:486-501`), is the reference E5's PowerPoint
  import compares against (E5-27), and that E5-28 deletes the folder.
  `pptx_to_label.py` and the README stay.
- **Acceptance criteria:** nothing in the repository imports the editor's
  source or the SDK from `tools/pptx-to-label/`; CI passes.
- **Test level:** unit (CI passes).
- **Size:** S.
- **Depends on:** none; lands before E3-09.
- **English copy:** none.

### E3-46 Delete the converter

As the Studio developer, I want the one-time converter gone once the team's
files are converted, so that no v5 reader is left beside the renderer (D6).

- **Repository:** mb-studio-sdk, then mb-studio (the re-pin and the
  record).
- **Serves:** labels unchanged.
- **Tasks:**
  1. mb-studio-sdk: delete `tools/convert-v5` (its README says it is deleted
     after E3). Keep the converted goldens and their thermal records as the
     v6 corpus that E3-01, E3-02 and E4 test against, in
     `fixtures/v6/corpus/` (question 6); the four known files stay in
     `fixtures/v6/converted/`.
  2. `crates/mb-studio-render/tests/thermal_plan.rs` reads the corpus's v5
     thermal inputs (`:96-108`); it reads the v6 corpus through the
     projection instead, which E3-05 showed gives the same plan bytes, and
     the records keep their names.
  3. The public part of the Drive conversion record goes into this PR:
     counts and outcomes, the SDK commit and the `--converted-at` time,
     never file ids, names, folders or owners (E3-31, task 4): the
     `record.public.json` of every update run of `tools/convert-drive`.
     The full list stays private with the owner. `docs/v6-schema/README.md`
     says the runbook is done.
  4. mb-studio, in the PR that re-pins mb-studio-sdk: `check:v6-corpus`
     (E3-21) reads the goldens and thermal records from
     `tools/convert-v5/fixtures/expected/` of the pinned commit; it reads
     them from `fixtures/v6/corpus/` instead, or the re-pin breaks CI.
     `tests/print-through-pages.test.ts:158` reads the corpus's v5 thermal
     inputs (`tools/convert-v5/fixtures/v5/`), which go with the
     converter; it reads the v6 corpus through `planPrint` instead, as
     task 2 does in the SDK, and the plan records keep their names.
  5. mb-studio, in the same PR: delete `tools/convert-drive` (E3-31,
     question 5) and its `convert:drive` and `test:convert-drive` scripts
     in `package.json`, with the `test:convert-drive` entry of the `test`
     script. The tool names `convert-v5` throughout, so the
     `rg "convert-v5"` check below would otherwise find it.
- **Acceptance criteria:** both repositories' CI passes; the E2-02 plan
  records and the corpus thermal records are unchanged; after the re-pin
  `rg "convert-v5"` finds nothing in mb-studio outside the docs that
  describe history.
- **Test level:** unit, contract.
- **Size:** M.
- **Depends on:** E3-31 (the window ended), E3-05.
- **English copy:** none.

### E3-47 Update the guides and the docs

As a maker reading the guide, I want it to describe designs, pages,
packages and units as Studio now has them.

- **Repository:** mb-studio, mb-studio-sdk.
- **Serves:** A, B.
- **Tasks:**
  1. The user guide: the storage paragraph (`docs/user-guide.md:18-22`,
     which calls `.mbs.json` files "portable v4 documents"; they are v5
     today), the Drive sections (`:40-54`, `:101-121`), and new sections for
     pages, Page setup, units, saving a package or a flat file, and Proof.
     The device guide follows.
  2. `DEPLOYMENT.md` step 2 (the package is registered), the OAuth plan's
     package section with the installed-user results (E3-32), the
     thumbnails plan's status, the Sheets READMEs and plan 5.1's checklist.
  3. mb-studio-sdk: the "until E3" sentences of `docs/engine-api.md`
     (`:82`, `:135`, `:282`, `:461`, `:548`, `:570`, `:595`, `:652`) and of
     `CHANGELOG.md`.
- **Acceptance criteria:** `rg "until E3|E3 deletes|E3 replaces"` in both
  repositories finds only history (handoff lines, CHANGELOG entries of
  past releases and the stories).
- **Test level:** manual (review).
- **Size:** M.
- **Depends on:** the user-facing stories.
- **English copy:** the guide's new sections.

### E3-48 Check X2 on v6

As the product owner, I want the performance numbers of X2 measured on the
v6 editor, so that release 1.0 meets them or names what misses.

- **Repository:** mb-studio.
- **Serves:** A, B.
- **Tasks:**
  1. `tests/browser/perf.spec.ts` gains: opening a 20-page package with
     50 MB of images from disk and from the mock Drive with range reads
     (at 80 ms round trip and 20 Mbit/s, as S7 shaped it); autosave after
     an edit; a 100-page batch PDF with its progress.
  2. Manual: the same on a mid-range Android phone (question 7).
- **Acceptance criteria:**
  - At 4x throttling: open from disk under 3 s (S7 measured the first page
    in 168 ms), from the mock Drive under 3 s, autosave under 100 ms (X2).
  - The 100-page PDF shows progress; its time is recorded. X2's 30 s
    target applies to E4's vector PDF (question 7).
  - Each miss becomes a named follow-up in the PR.
- **Test level:** perf, manual.
- **Size:** M.
- **Depends on:** E3-19, E3-28, E3-34.
- **English copy:** none.

### E3-49 Release the switch (owner)

As the product owner, I want the switch to v6 files released to staging and
production in one announced window, so that users and the team's files
move together.

- **Repository:** mb-studio; mb-infra for the record.
- **Serves:** A, B; labels unchanged.
- **Tasks (manual, owner):**
  1. GitHub Pages serves E3-23 and E3-24 from their merge
     (`.github/workflows/deploy-pages.yml:3-5`). Pages has no Drive (its
     build sets no Google client), so it counts as a user environment for
     the browser clear and the old-format message, and not for the Drive
     window.
  2. Production promotes are frozen from E3-23's merge until this release:
     `main` then holds the switch, and staging and production must not get
     it before Drive and Sheets handle v6. A production hotfix in that time
     is built from a branch cut at the last commit before E3-23's merge,
     which needs the owner to allow that branch in the staging and
     production environments for the time (`DEPLOYMENT.md` restricts them
     to `main`), and the fix also lands on `main`. The freeze lasts as long
     as E3-28 to E3-30 take, so they are worked on first after the switch.
  3. Before the window: E3-28 to E3-30 are merged, the E3-31 tool's dry run
     is done, S7's real-Drive check has passed (E3-28; done on 2026-12-27),
     and the window is announced.
  4. Promote the build to staging, then production (`DEPLOYMENT.md:73-86`),
     and register the package type in each as it gets the build (E3-32).
     No new Sheets add-on version is needed: the add-on opens the editor's
     origin (`integrations/google-sheets/addon/Addon.gs:193-195`), so the
     promote updates its dialogs (Appendix D, F10).
  5. Right after the production promote, run E3-31's update and end the
     window, and lift the freeze.
- **Acceptance criteria:** the plan's handoff records the merge commit,
  each environment's promote and registration, and the window's public
  outcome (counts only, E3-31).
- **Test level:** manual, release.
- **Size:** S.
- **Depends on:** E3-23, E3-24, E3-28, E3-29, E3-30 and E3-31's tool.
- **English copy:** none.

### E3-50 Release 1.0 (owner)

As the product owner, I want the SDKs and the editor package released with
the contracts stable, so that release 1.0 is what other programs build on.

- **Repository:** mb-studio, mb-studio-sdk (tags only).
- **Serves:** A, B; labels unchanged.
- **Tasks (manual, owner):**
  1. Release mb-studio-sdk with the contracts stable: they follow
     `VERSIONING.md`'s rules from E3-23's merge (question 13), and this
     release is the first that says so in its notes.
  2. Release the editor package as the v6 major (E3-26's CHANGELOG
     version) and promote the last E3 build to production.
- **Acceptance criteria:** the plan's handoff records the releases and
  tags.
- **Test level:** manual, release.
- **Size:** S.
- **Depends on:** every other story.
- **English copy:** none.

### E3-51 Bound what a PDF inflates

As a user, I want a crafted PDF refused before it fills the engine's memory,
so that importing a PDF cannot close the tab on a phone.

- **Repository:** mb-studio-sdk; mb-studio for the re-pin.
- **Serves:** A, B; labels unchanged.
- **Tasks:**
  1. Before rendering, walk the PDF's streams (`hayro_syntax`
     `Pdf::objects()`, `Stream::filters()`, `raw_data()`) and inflate each
     FlateDecode layer against a byte budget (`miniz_oxide`'s
     `decompress_to_vec_zlib_with_limit`, already in the tree through
     `png`). Refuse an image whose `/Width` by `/Height`, JPEG SOF or JPX
     SIZ size passes the 25-megapixel cap. LZW streams and inline images
     either count against the budget or are refused past it.
  2. If a decode budget inside hayro (`hayro-syntax` `Filter::apply`, and
     the 65,535-pixel zune-jpeg maximum in `dct.rs`) is the better fix, the
     story proposes it; a change sent upstream needs the owner's approval
     first.
  3. mb-studio re-pins.
- **Acceptance criteria:**
  - The bombs of E3-05's task 3 review are refused with `pdf.too_large` by
    `normalizePdf`, `extractLaPostePdf`, `importPdf` and `importLaPoste`,
    natively and in Node, and the module answers afterwards. The bombs are
    a 3 to 6 KB PDF whose content stream or image inflates to 1.5 to 3 GiB,
    and a JPEG whose SOF header claims 65,535 by 65,535 pixels.
  - Each refusal takes under 5 s, and the process grows by at most
    512 MiB.
  - The PDF-import and La Poste records are unchanged.
- **Test level:** unit (Rust), Node.
- **Size:** M.
- **Depends on:** E3-05.
- **English copy:** none; `pdf.too_large` keeps its copy.

### E3-52 Put a line where it prints

As a user, I want a line to sit on the canvas where it prints, on every
print route, so that a line does not move when I print it.

- **Repository:** mb-studio; mb-studio-sdk for the converter.
- **Serves:** A, B; labels change only for lines whose box has a height.
- **Why:** a line's box can have a height (older files, the agent API, a
  typed height, v5 files). E3-11's review measured a line in a 12 by 12 mm
  box with a 0.3 mm outline. It prints the box's diagonal when the SDK
  draws it natively (484 dots), a horizontal line at mid-height when it is
  drawn (336 dots), and the canvas shows it near the top of the box. Lines
  from the line tool have a 0.5 mm box, so there the three differ by less
  than 0.5 mm.
- **Tasks:**
  1. The editor reads a native line whose box has a height as the line it
     prints: a box of no height along that diagonal, its length the
     diagonal's and its rotation the diagonal's angle, about the same
     centre. The carry keeps the file's own box, so an unedited file saves
     and prints byte for byte (E3-07's carry).
  2. The writer writes such a line natively. The drawn route then draws the
     same line, since the box has no height.
  3. The canvas draws a line at the middle of its real box, rather than as
     a 1 px element at the top, so a rotated line turns about the right
     centre. It keeps the click strip E3-11 gave it.
  4. `tools/convert-v5` converts these lines the same way, so E3-23's switch
     keeps them where they print.
  5. Amended by E4 decision 4 (2026-12-28): the editor writes every line it
     edits with a box of no height, drawn lines (dashed or round-capped)
     included. A native line goes along its old box's diagonal (task 1); a
     drawn line runs through the middle of its old box, its length the box's
     width, keeping its rotation and centre. An unedited line keeps its box
     (the carry). The schema's `line` description says a line is the segment
     through the middle of its box whatever its outline, and that writers write
     it with no height (E4-05; E4 decision 4, changed on 2026-12-29). The
     diagonal is read only from v5 and stored v4 files (task 1) and by the
     converter (task 4).
- **Acceptance criteria:**
  - The 12 by 12 mm line prints the same dots on the module route and the
    carried route after any edit, and an unedited file keeps its bytes.
  - An unedited file keeps its bytes and its print on every thermal route,
    a drawn line in a box of no height that an editor before this story or
    another writer saved included: it keeps its box and its drawing's size
    until it is edited (an owner decision of 2026-12-28, plan section 9).
    Until E3-21: from E3-21 the outputs send v6, which has no place for the
    file's box, so the file keeps its bytes and previews, exports, prints
    and is measured as v6 draws it (decision 17).
  - At 200% the canvas shows each corpus line within one screen pixel of
    its thermal preview; an unedited line that the SDK draws along its
    file box's diagonal, within one and a half, because the SDK joins the
    centres of the box's end dots. Amended by an owner decision of
    2026-12-28, taken by an agent (plan section 9).
  - The converter's records for these lines match the editor's, and the
    converter reads a drawn line the editor saved with no height as the
    editor does, so it prints the same in v6.
  - A dashed line in a 12 by 12 mm box, once edited, saves with a box of
    no height through the middle of its old box and prints where it did:
    it keeps its place, and the rows its outline covers print dot for dot.
    Rows the old 96 dpi drawing printed outside the outline are dropped
    (the same owner decision). A dashed or capped line 0.1 to 0.25 mm
    wide, once edited, prints whole rows where the SDK places its outline's
    box, as a solid line of that width does: at most one dot from the
    outline. Renaming, locking, hiding or constraining a line does not
    change its print and is not such an edit.
- **Test level:** unit, contract, browser.
- **Size:** M.
- **Depends on:** E3-11.
- **English copy:** none.

## Summary

| Story | Title | Repository | Size | Depends on |
| --- | --- | --- | --- | --- |
| E3-01 | Project a v6 page onto a v5 document | mb-studio-sdk | L | none |
| E3-02 | Draw in the projection what v5 cannot draw | mb-studio-sdk | L | E3-01 |
| E3-03 | Evaluate templates on v6 in Rust | mb-studio-sdk | L | none |
| E3-04 | Render, measure and materialize v6 in the engine | mb-studio-sdk, mb-studio | L | E3-01, E3-02, E3-03 |
| E3-05 | Export, plan sheets, import PDFs and plan prints on v6 | mb-studio-sdk, mb-studio | L | E3-04 |
| E3-06 | Send v5 and v4 to the agent and the cloud until C2 | mb-studio-sdk, mb-studio | M | E3-04; E3-15 (mb-studio half) |
| E3-07 | Store browser documents as files, define the carry, and guard the convergence | mb-studio | M | none |
| E3-08 | Use the v6 names for codes | mb-studio | S | E3-07 |
| E3-09 | Paint order and group children | mb-studio | L | E3-07, E3-45 |
| E3-10 | Transforms in micrometres, millidegrees and permille | mb-studio | L | E3-09 |
| E3-11 | Paints and strokes | mb-studio | L | E3-10 |
| E3-12 | Text frames and stories | mb-studio | L | E3-11, E3-13 |
| E3-13 | Resources by hash, fonts by source | mb-studio | M | E3-07 |
| E3-14 | The page and the output profile | mb-studio | L | E3-12 |
| E3-15 | Constraints, data and the generated types | mb-studio | M | E3-14, E3-08 |
| E3-16 | Read and write v6 flat files | mb-studio | M | none |
| E3-17 | Read a `.mbs` package | mb-studio | L | S7 (reported) |
| E3-18 | Write a `.mbs` package | mb-studio | M | E3-16, E3-17 |
| E3-19 | Keep resources as blobs by hash: storage | mb-studio | M | E3-13, E3-07 |
| E3-20 | Keep resources as blobs by hash: readers | mb-studio | M | E3-19 |
| E3-21 | Preview, export and print through the v6 engine | mb-studio | L | E3-15, E3-16, E3-05 |
| E3-21b | Move the editor's other engine calls to the v6 `Engine` | mb-studio, mb-studio-sdk | L | E3-21, E3-05 |
| E3-22 | Evaluate templates in the engine | mb-studio | L | E3-21, E3-04 |
| E3-23 | Open and save v6 files: the switch | mb-studio | L | E3-06, E3-16, E3-17, E3-18, E3-20, E3-21b, E3-22, E3-27 |
| E3-24 | Clear the browser's v5 documents | mb-studio | S | E3-23 (merges with it) |
| E3-25 | Delete the v5 document code | mb-studio | M | E3-23 |
| E3-26 | Take the Studio names and make the v6 major release | mb-studio | M | E3-25 |
| E3-27 | Test the Sheets template contract before the switch | mb-studio | S | none |
| E3-28 | Open and save packages in Drive | mb-studio | L | E3-23, E3-17, E3-18 |
| E3-29 | Attach a thumbnail to each save | mb-studio | M | E3-28, E3-18 |
| E3-30 | Keep packages out of Sheets and update its copy | mb-studio | M | E3-23, E3-28 |
| E3-31 | Convert the team's v5 files in Drive (owner) | mb-studio | M | tool: none; run: E3-49 |
| E3-32 | Register the package with Drive (owner) | mb-infra, console | S | E3-28, E3-49 |
| E3-33 | Pages in the store, the commands and the history | mb-studio | L | E3-26 |
| E3-34 | Show one page and move between pages | mb-studio | M | E3-33 |
| E3-35 | Pages panel on desktop and tablet | mb-studio | L | E3-33, E3-34 |
| E3-36 | Pages strip on phones | mb-studio | M | E3-35 |
| E3-37 | Every record prints every page | mb-studio | L | E3-33, E3-21 |
| E3-38 | Page setup and the thermal output | mb-studio | L | E3-23 |
| E3-39 | Create designs with their output profile on Home | mb-studio | M | E3-38 |
| E3-40 | Choose the document's unit: page setup and the inspector | mb-studio | L | E3-23 |
| E3-41 | Show the document's unit on the canvas and in the panels | mb-studio | M | E3-40 |
| E3-42 | Save guides on their page | mb-studio | S | E3-33 |
| E3-43 | Write new text in an embedded font | mb-studio | M | E3-23 |
| E3-44 | Call the preview Proof | mb-studio | S | E3-21 |
| E3-45 | Cut `tools/pptx-to-label` down to its reference | mb-studio | S | none |
| E3-46 | Delete the converter | mb-studio-sdk, mb-studio | M | E3-31, E3-05 |
| E3-47 | Update the guides and the docs | mb-studio, mb-studio-sdk | M | user-facing stories |
| E3-48 | Check X2 on v6 | mb-studio | M | E3-19, E3-28, E3-34 |
| E3-49 | Release the switch (owner) | mb-studio, mb-infra | S | E3-23, E3-24, E3-28 to E3-30, E3-31's tool |
| E3-50 | Release 1.0 (owner) | mb-studio, mb-studio-sdk | S | all |
| E3-51 | Bound what a PDF inflates | mb-studio-sdk, mb-studio | M | E3-05 |
| E3-52 | Put a line where it prints | mb-studio, mb-studio-sdk | M | E3-11 |

| Size | Stories | Count |
| --- | --- | --- |
| S | E3-08, E3-24, E3-27, E3-32, E3-42, E3-44, E3-45, E3-49, E3-50 | 9 |
| M | E3-06, E3-07, E3-13, E3-15, E3-16, E3-18, E3-19, E3-20, E3-25, E3-26, E3-29, E3-30, E3-31, E3-34, E3-36, E3-39, E3-41, E3-43, E3-46, E3-47, E3-48, E3-51, E3-52 | 23 |
| L | E3-01, E3-02, E3-03, E3-04, E3-05, E3-09, E3-10, E3-11, E3-12, E3-14, E3-17, E3-21, E3-21b, E3-22, E3-23, E3-28, E3-33, E3-35, E3-37, E3-38, E3-40 | 21 |

That is 53 stories, about 74 to 118 developer days, counted as in E0 to E2
(S as one day, M as one to two, L as two to three). Four are owner stories
(E3-31's run, E3-32, E3-49, E3-50); E3-31's tool is agent work. Eleven
stories change mb-studio-sdk and need an issue and a PR there too (E3-01 to
E3-06, E3-21, E3-21b, E3-46, E3-51 and E3-52; E3-01, E3-02 and E3-03 change
only the SDK),
E3-23 and E3-47 change its docs, and E3-32 changes mb-infra. The longest
chain is E3-07, E3-09, E3-10, E3-11, E3-12, E3-14, E3-15, E3-21, E3-22,
E3-23, E3-25, E3-26, E3-33, E3-34, E3-35, E3-36, E3-47 and E3-50 (1 S, 7 M
and 10 L), about 28 to 45 days; the engine track, E3-21b, the file stories
and the Drive and Sheets stories fit beside it. Starting the pages after
E3-23 instead of E3-26 would take E3-25 and E3-26 off it (question 14).

## Appendix A: what earlier documents left to E3, and where it went

Collected from the plan, the E1 and E2 stories, the mb-studio-sdk docs, the
Sheets README, the runbook and the code's comments. Each item lands in a
story, or is placed elsewhere with the reason.

| Left to E3 | Where it says so | Where it went |
| --- | --- | --- |
| How the editor shows the thermal profile's name | E1 stories, introduction; E1-17 | E3-38 |
| Schema, package and profile contracts may change until E3 ships | E1-03; mb-studio-sdk `VERSIONING.md:37`; E2-15 | E3-23: they freeze when it merges and Pages ships it (question 13, finding F21); E3-50's release notes say so |
| Model types exported from no entry point until E3 | E1-06; mb-studio `CHANGELOG.md` (E2-40 entry) | E3-26 |
| The TypeScript package reader agrees with the oracle | E1-07; `studio-package.md`, "How to check a reader" | E3-17 |
| The writer produces the converter's bytes, keys sorted by code point | E1-12, task 4; E1-13 | E3-16 |
| DejaVu Sans embedded for new text, no font without its file | E1-16; W7; `studio-v6.md`, "After the workshop" | E3-43 |
| Write the converted documents over the four known files | E1-18; runbook, "The known files", step 4 | E3-23 |
| The dry run before E3 | runbook, "Before E3: the dry run" | E3-31 |
| Rewrite `documentInputs`, `documentFields`, `emptyLayout` and `validMedia` for v6 | E1-19; Sheets README, "Work for E3" | the convergence stories change every reader (E3-12, E3-14, E3-15); the field lists come from the engine in E3-22 |
| Replace the two Sheets template files and follow their references | E1-19; Sheets README, "Template files that E3 replaces" | E3-23 |
| E1-19's two acceptance tests, which were never written | E1-19 (finding F11 below) | E3-27 |
| Keep packages out of the Sheets path; the Sheets picker's own list; the "document v5" copy | Sheets README, "Work for E3" | E3-30 |
| Mappings to library templates stop working | Sheets README; E1 decision on browser storage | E3-24 (the existing message stays) |
| Register the package type with Drive, record it in mb-infra, test as an installed user | E1-20; plan 5.1; `DEPLOYMENT.md` step 2; OAuth plan, "Studio packages" | E3-32 |
| Convert the team's Drive files; ask the owner for the folders; choose the tool | E1 Appendix A; runbook, "The team's Drive files" | E3-31, which commits counts and outcomes only (question 5, finding F20) |
| Rewrite the inline v5 test documents as v6 | E1 Appendix A | E3-23 |
| The local agent and the cloud receive v5 or v4 until C2 | E1 question 7, finding F11 | E3-06 |
| mb-printer-cli builds v4 from editor jobs | E1 Appendix A | not E3: the agent keeps receiving the v5 documents it accepts today (E3-06); C2 changes the CLI |
| `tools/pptx-to-label`: point it at v6 or retire it until E5 | E1 Appendix A | E3-45 deletes `save.mts` and `sdk-check.cjs`; the Python tool and its README stay as E5's reference (E5-27), and E5-28 deletes them (agreed with the E5 stories) |
| Browser storage cleared, not migrated | E1, decision after question 12; plan 8, phase 3 | E3-24 (question 4) |
| A printed page keeps its media in micrometres | E2-08 | E3-04 |
| `renderMonoPage` becomes `Engine.renderPage` for v6 | E2-09; `engine-api.md:135`, `:595`, `:652` | E3-04 |
| The v5 adapter sends prints in parts of 16 until E3 | `engine-api.md:82` | E3-05 (`planPrint` over a v6 source) |
| Delete the TypeScript evaluator; the UI keeps it until E3 | E2-26, E2-39; plan 3.3; `engine-api.md:548`, `:570`; `engine/inline-host.ts:9`; `apps/pwa/src/app/printer-sdk.ts:123` | E3-22 moves every UI and output caller to the engine; E3-25 deletes the v5 save path, its last internal caller; E3-26 deletes the files with their root and `/core` exports |
| Saving writes the validated document or the original bytes | E2-40 | E3-16: always the canonical bytes of the document in memory |
| `validateV6` and `StudioValidator` are provisional | E2-40; `printer-sdk-adapter.ts:296-304`; `CHANGELOG.md` (E2-40 entry) | E3-21b, split from E3-21 (decision 16) |
| Validation texts reach the UI through `formats/files.ts:36` | E2's finding P17; `engine-api.md:461`; mb-studio-sdk `CHANGELOG.md:70` | E3-16 (typed errors, fixed messages) |
| v6 `planSheet`, `importPdf` and `importLaPoste` | E2 question 12 | E3-05 |
| Lift the template expressions, sheet planning and the La Poste crop | E2 question 2 | E3-03 (expressions), E3-05 (sheets, La Poste) |
| `resource.store_full` falls back to inline data | E2-47 | E3-04 (`dataBase64` in the call's document) |
| `toSdkPlanJson`, `AssetPanel`, the deprecated `LabelEditor` props, `catalog` and `personal`, kept until the v6 major release | E2-45b; plan 3.1; `tests/root-exports.test.ts:10`; `sdk-executor.ts:87-90`; `CHANGELOG.md:60` | E3-26 |
| Rename `LabelDocument`, `LabelElement` and `LabelEditor` with v6 | plan 2 | E3-26 |
| Content-addressed resources, lazy load, blobs in IndexedDB, resources sent once, limits, flat files for fixtures and Export > Flat JSON | plan 5.1 | E3-17, E3-19, E3-20, E3-21, E3-23 |
| "What E3 changes" in files, the PWA, Drive, Sheets, tests, the guide and mb-infra | plan 5.1 | E3-23, E3-28, E3-30, E3-32, E3-47 |
| A format reads a whole `File` and writes whole bytes, which rules out lazy Drive reads | plan 5.2, "Open for E3 and E5" | E3-17's range source (a file, a file handle, or E3-28's Drive source) and E3-18's writer of slices; E5's open takes the range source, and changing the `FormatAdapter` signature stays E5's |
| Today's preferences move: printer and route to bindings, media to the profile, sheet defaults to E7 | plan 6; `output/output-binding.ts:14-31` | bindings and the move of the printer and route preferences: E6a-07; E3 keeps today's one selected printer, and E3-38 writes `printer.model` as intent only (D4); media to the profile: E3-14; sheet defaults: E7 |
| Delete `sdk-document.ts`, `editor-metadata.ts`, `thermal-svg.ts`, `thermal-qr.ts`; delete the converter | plan 8, phase 3 | E3-25, with the drawings ported by E3-02; E3-46 |
| A fitted QR code drawn with the same modules | E1 Appendix A (written for E4) | E3-02, because the projection needs it before E4 |
| Every length field uses the document unit from E3 | U1, decision 3 | E3-40, E3-41 |
| Pages panel | U2; plan 7 | E3-33 to E3-36 (question 3) |
| Call it Proof once labels open as v6 designs | U6, group 2, decision 5 (decided); plan 4.3 | E3-44; the Output panel's Proof entry comes with U4 and U6 in E7 |
| Home creates the profile of each kind of design | W10; `studio-v6.md`, "After the workshop" | E3-39 |
| A label sheet design gets a `label-sheet` profile | S10 of the E1 stories' Appendix C.3 | E6a (the Output panel and Review) and E7 (Home): Home has no label sheet entry until U1, so no E3 path creates one |
| Saved guides | W12 | E3-42 |
| The v6 names of codes | W9 | E3-08 |
| A package save attaches a Drive thumbnail; check the grid before release | plan 5.1; thumbnails plan, "Studio packages" | E3-29, E3-32 |
| The converter is deleted after E3; only the four known files stay | `tools/convert-v5/README.md` | E3-46, which keeps the corpus goldens (question 6) |
| A file over 16 MiB needs a package | runbook, "Reading the report" | E3-31 (question 5) |
| Deploy "the Sheets add-on version that E3 ships" | runbook, step 6 | no add-on change is needed (finding F10) |
| `mbs` adapter: "nothing reads or writes it yet" | `formats/format-adapter.ts:35` | E3-17, E3-18; E5 wraps them as adapters |
| Thumbnails in the Pages panel | (new in E3-35) | E4 draws them with `renderPage` when it deletes `svg-export.ts` |
| `text-runs-svg.ts` deleted in phase 4 | plan 8, phase 4 | E3-06 moves it with the v4 downgrade; C2 deletes it (finding F5) |
| The installed app opening `.mbs` from the desktop | plan 5.1 ("a separate choice") | not E3 (question 10) |
| How a reader checks local headers when it reads lazily (finding F13) | E3-17 as first written; contract, "Reading order" | S7: step 5 stays at open, with merged reads; the contract is unchanged; E3-17 |
| Range reads from Drive, resumable uploads for packages, the real-Drive and phone checks | S7, "Consequences for the plan" | E3-28 (reads, uploads, and the real-Drive gate, phone included); E3-48 times the open on a phone |
| Copy a lazily opened package's resources into the blob store in the background | S7, "Consequences for the plan" | E3-23 (from disk), E3-28 (from Drive) |
| Whether `putResource` can skip its second SHA-256 when the caller has just checked the hash | S7, open follow-up | not E3: it changes E2-35's store contract, so the SDK owner decides; E3-20 calls `putResource` as it is |
| A generic zip module for E5's formats that write several files | E5 stories (E5-13 to E5-15); S7, "Answer" (no zip library) | E3-18, task 3: S7's own writer, not a library |
| `measureText` for the canvas | E2-41 | E4; the canvas keeps the browser's text layout in E3 |
| Choosing, creating and renaming profiles | U4 | E6a and E7; E3-38 only adds a thermal output |
| French copy | D7 | the batch before 1.0; Appendix C lists E3's strings |

## Appendix B: the model, field by field

The v4 model (`packages/studio-editor/src/model/model.ts`) against the v6
types (`model/generated.ts`), with the story that changes each part.

| v4 | v6 | Story |
| --- | --- | --- |
| `version: 4`, `coordinateSystem` | `format: "makersbrain.studio"`, `version: 6`; no coordinate system | E3-15 |
| `media.width`, `media.height`, millimetres | `pages[].size`, micrometres | E3-14 |
| `media.unit: 'mm'` | `display.unit`, how lengths are shown | E3-15, E3-40 |
| `media.dpi`, `printableBounds`, `continuousSettings` | the profile's `dpi`, `media.printableBounds`, `media.continuous` | E3-14 |
| `media.shape` | `rectangle` and `round`: the page's `trim`; `continuous`: the profile's `media.continuous` | E3-14 |
| `media.orientation` | none: read only by `sdk-document.ts:333`, `:581`, written at `model.ts:306`, `output/print/current-label.ts:64` and `apps/pwa/src/App.svelte:289`; kept in the carry (E3-07) until E3-25 | E3-14 |
| `media.bleedMm`, `safeArea`, `zones`, `background`, `paperColor` | the page's `bleed`, `safeArea`, `zones`, `background`, `paperColor` | E3-14 |
| `media.showCutLine` | none: a view setting, kept in the carry until E3-25 | E3-14 |
| `media.registrationMarks` | the profile's `marks.registration` | E3-14 |
| the document's dither (`makersbrain.render:dither`) | the profile's `raster` | E3-14 |
| an image's `dither` and `invert` | its `rasterHint` | E3-14 |
| `elements` | `pages[].elements`, in paint order | E3-09, E3-14 |
| `zIndex` | the position in the list | E3-09 |
| `groupId`, `childIds` | the group's `children` | E3-09 |
| `transform` in millimetres and degrees, `opacity` 0 to 1 | micrometres, millidegrees, permille | E3-10 |
| shape fill, stroke, gradient and pattern fields | `fill` (`Paint`) and `stroke` (`Stroke`), hex colours | E3-11 |
| `TextElement` with `text`, `runs` and font fields; `textPathId` | `TextFrame` naming a `Story`; `path.element` | E3-12 |
| `qr`, `value`; `upca`, `showText` | `qr-code`, `data`; `upc-a`, `humanReadable` | E3-08 |
| `Resource.id`, `mimeType`, `data` | keyed by `sha256`, `mediaType`, `byteLength`; bytes in `dataBase64` in a flat file, in `resources/` in a package, in the blob store in memory | E3-13, E3-19, E3-20 |
| `FontResource` | `Font` with `source` (a resource or `builtin: bitmap-8x8`) | E3-13 |
| `Constraint` (`inside-media`, `aspect`, `min-size`, `zone`) | `constraints.preserveAspect`, `constraints.zone`; `inside-media` and `min-size` kept in the carry until E3-25 | E3-15 |
| `template` (`TemplateData`) | `data` | E3-15 |
| `extensions` | other programs' keys only | E3-15 |
| `ViewState.manualGuides` (not saved) | `pages[].guides` | E3-42 |
| none | `stories`, `swatches`, `outputs`, `defaultOutput`, `display` | E3-12, E3-14, E3-40; swatches UI in E7 |

The readers of `document.media` that E3-14 changes, by layer:
`model/model.ts:301-311`, `:367`, `:397`; `core/continuous.ts`,
`core/commands.ts:49`, `core/view.ts:38-77`, `core/insert.ts:212`,
`core/geometry/zones.ts:47`, `snapping.ts:151-152`; `engine/sdk-document.ts`,
`editor-metadata.ts:147-155`, `batch-jobs.ts:22`, `:30`,
`printer-sdk-adapter.ts:184-189`, `:994`; `formats/svg-export.ts:33-51`,
`files.ts:17`; `output/continuous-media.ts`, `print-types.ts:29-46`,
`output-preparation.ts:65`, `print/current-label.ts:15-60`,
`sheets/normalize.ts:74-75`; `sources/asset-insert.ts:62-63`,
`asset-placement.ts:136`, `:198`, `browser.ts:98`; `data/mapping.ts:82`;
in `ui/`, `MediaPanel.svelte`, `PageView.svelte`, `Viewport.svelte`,
`Canvas.svelte`, `StatusBar.svelte`, `ElementLayer.svelte`,
`interaction.svelte.ts`, the overlays, `SelectionBar.svelte`,
`Inspector.svelte:61`, `BatchPanel.svelte`, `DirectPrintPanel.svelte`,
`SheetPanel.svelte`, `print-image.ts`, `ImageSection.svelte:80`,
`AssetImport.svelte:101`, `LibraryPanel.svelte:69`,
`QuantityReview.svelte:107`, `DataMapping.svelte:182-186`; in
`apps/pwa/src/`, `App.svelte:285-296`, `:444`, `:483-493`,
`google-sheets/thermal.ts`, `preview.ts:22-55`, `Review.svelte:411`,
`TemplatePicker.svelte:125`, `google-drive/assets.ts:230-280`,
`session.svelte.ts:398-416`, `DriveBrowser.svelte:77`,
`home/StudioHome.svelte:351` and `testing/fake-asset-sources.ts:69-70`.

## Appendix C: strings for the French batch

D7 adds French in one batch before release 1.0. These are E3's new or
changed strings; where a string replaces one that has French today, the
French it replaces is given, so the batch can start from it.

| Story | English | French today, where it replaces a string |
| --- | --- | --- |
| E3-02 | This QR code needs at least {dots} printer dots. Enlarge it or shorten its data. | (English only today) |
| E3-05 | This export format is not available yet. | |
| E3-06 | This design is too large to print through {service}. Use smaller images, or print from this device. | (local service today: "The document or job is too large for the local service.", `local-api.ts:691`, English only) |
| E3-09 | Position in the paint order. 1 is the bottom. | |
| E3-16 | {name} uses an older Studio format and cannot be opened. / {name} is not a Studio file. / {name} is not a valid Studio document. / {name} is larger than 16 MiB, the limit for a .mbs.json file. | |
| E3-17 | Could not open {name}: and the contract's fixed messages / This browser cannot open Studio designs (.mbs) safely. Update it, or open a .mbs.json file. | |
| E3-19 | Close the other Studio tabs to finish updating. Your changes here are saved once they close. / Kept the changes made here; the autosave from {time} was not opened | |
| E3-20 | Some images or fonts of {title} could not be read from this browser. Replace or delete them before printing or exporting. / Some images or fonts of this design could not be read from this browser. Replace or delete them first. | |
| E3-21 | This design is valid, but part of it cannot be previewed or printed until a later update draws it. / Preview not available yet | |
| E3-23 | MakersBrain Studio design / MakersBrain Studio flat file / Export flat JSON / Export flat JSON with records / Exported flat JSON. / the two 16 MiB messages / Showing page 1 of {n}. The other pages are kept and saved with the design. / This design has no thermal output. Its other outputs are kept and saved with it. It cannot be printed on a label printer yet. / Save (dialog title) / {name} has changed since you opened or last saved it here. Replace it with this design and lose those changes, or save this design as a new file? / Save as… / Replace / {name} copy | (English only today: "Export JSON", "Export JSON with records", `App.svelte:645`, `:785`) |
| E3-24 | Studio now uses a new file format. ... Your assets and settings are still here. | |
| E3-28 | Choose a .mbs or .mbs.json file in Drive. | Choisissez un fichier .mbs.json dans Drive. (`session.svelte.ts:169`) |
| E3-28 | Invalid Studio document. Choose a Studio file (.mbs or .mbs.json). | Étiquette invalide. Choisissez un fichier Studio (.mbs.json). (`:191`) |
| E3-28 | This design is larger than 500 MB. / This file is larger than 16 MiB. Save it as a Studio design (.mbs). | Étiquette de plus de 8 Mio. Exportez-la localement. (`:294-297`) |
| E3-28 | Google Drive is busy. Trying again… | |
| E3-29 | Saved without a thumbnail. | Enregistré sans miniature (the thumbnails plan) |
| E3-30 | Choose a .mbs.json template. Sheets cannot use a Studio design package (.mbs). / This template uses an older Studio format and cannot be used. | Modèle invalide. Choisissez un fichier Studio (.mbs.json). (`Review.svelte:292`) |
| E3-30 | This template has {n} pages. Sheets prints one-page templates. / This template has no thermal output. Sheets prints on label printers. | |
| E3-33 | Page {n} / {name} copy / the history labels / A design can have up to 200 pages. / the paste dialog | |
| E3-34, E3-35, E3-36 | the page navigation, the Pages panel, its hint, note and announcements, the strip's grip and menu | |
| E3-37 | Label sheets print one-page designs. This design has {n} pages. / The batch exceeds 1,000 pages by {n}. | |
| E3-38 | Page setup / Page / Output / Name / Shape / Rectangle / Round / Continuous roll / the output line and Add thermal output / Thermal {w} × {h} mm, {dpi} dpi / This design has no thermal output. Add one for {printer}? / Add and print / Cancel | |
| E3-39 | PDF / Print shop PDF / PNG and PDF use the resolution of the design's output. | (English only today: "PNG and PDF use the selected printer's resolution.", `App.svelte:768`) |
| E3-40, E3-41 | Unit and the unit names, Pixels per inch, field labels with the unit | |
| E3-42 | Add guide / Move guide / Remove guide | |
| E3-43 | Printer font (8 × 8, ASCII only) | |
| E3-44 | Design / Proof / the proof's titles and messages | |

## Appendix D: where the plan was wrong about the code

### D.1 The plan

The findings are numbered F1 to F21, so that they do not read as the
package contract's rules P1 to P19.

| # | The plan says | The code |
| --- | --- | --- |
| F1 | The pages panel is phase 7 (plan 7, plan 8 phase 7), while U2 blocks E3 (10.4) and phase 3 adds pages. | Nothing in the editor knows document pages outside `model/generated.ts`, and the canvas draws one `PageView` (`Canvas.svelte:157-181`). Multi-page designs need a way to add and reach pages, so E3 builds U2 (question 3). |
| F2 | Sending resources once "removes the 16 MiB request budget workaround in batch PDF export" (5.1). | Resources already go once to the worker's store (E2-31, E2-35), but `batch-pdf.ts` still measures each editor document's JSON, data included, against a 4 MiB budget (`:10-12`, `:56`) beside 100 documents per call (`:9`), under the SDK's 16 MiB request (`src/v5/limits.rs:14-15`). E3-21 drops the budget and keeps the 100, which is the v5 renderer's page limit (`limits.rs:50`) until E4. |
| F3 | A save attaches the grid thumbnail "as the thumbnails plan proposes for flat files" (5.1). | The thumbnails plan is a proposal: no `contentHints` exists in `apps/` or `packages/`. E3-29 builds it for packages and flat files. |
| F4 | Phase 3 deletes `thermal-svg.ts` and `thermal-qr.ts`; the E1 stories leave the fitted QR code to E4. | Until E4 the engine renders v6 through the v5 renderer, which needs those drawings, so E3-02 ports them to the projection. |
| F5 | Phase 4 deletes `text-runs-svg.ts`. | The cloud accepts only v4 and the agent without `document-v5` takes v4, both through `downgradeSdkDocument`, which draws text with runs with `runsDrawing` (`sdk-document.ts:148-158`). That lasts until C2 (E6b, release 1.1), so E3-06 moves both into a module C2 deletes, and E4 cannot delete `text-runs-svg.ts` first. |
| F6 | Today's printer and route preferences become bindings "when E3 moves the editor to v6" (6). | `output/output-binding.ts:3-4` says nothing stores or reads a binding before E6a, and E6a-07 builds them with the move of the preferences. E3 keeps today's one selected printer. |
| F7 | `renderPage` returns an sRGB image (3.3, `engine.ts:274-280`). | Through the v5 renderer it can only draw black and white, so until E4 every profile's page is drawn that way, as today's previews and exports are (E3-04). The colour canvas stays the DOM and `svg-export.ts`. |
| F8 | X2: export a 100-page PDF in under 30 s with progress. | Today's PDF is the 1-bit raster batch PDF, at most 100 documents per call and merged with pdf-lib (`batch-pdf.ts:84-111`). The vector PDF is E4's. Question 7. |
| F9 | Phase 3 evaluates templates "through the inline engine". | The SDK computes no derived columns and extracts no field names: mb-studio-sdk `src/model/expression.rs:29-51` only checks that expressions parse, and `src/v5/template.rs:46-87` evaluates the fields it is given; the editor computes derived columns in TypeScript (`core/template/derived.ts:34-52`, `engine/editor-metadata.ts:121-128`). E3-03 adds both in Rust. |
| F10 | The runbook's step 6 deploys "the Sheets add-on version that E3 ships". | The add-on stores only a template's title, reference and field names (`TemplatePicker.svelte:93`), and E1-19 keeps that format, so no add-on change is needed; E3-31 corrects the runbook's step 6. |
| F11 | The handoff and E1-19 record the Sheets contract as written. | Its two acceptance tests are not in the repository (`rg validMapping_` finds only `Addon.gs`; no test reads the converted goldens). E3-27. |
| F12 | 5.1 lists `pickTemplate` in `google-drive/session.svelte.ts` with the Sheets paths that must refuse packages. | `pickTemplate` (`:142-152`) is the Data view's **Template from Drive** (`google-drive/register.ts:31`), an editor path; E3-28 lets it open packages. |
| F13 | S7 checks reads "the central directory, then `document.json`, then each resource when it is needed" (contract, "Reading order"). | The reading order checks every entry's local header (step 5, P9) before `document.json`, and each local header sits before its entry's data, so a naive lazy reader on Drive makes one range request per entry at open, up to 1,004. S7 settled it without changing the contract: checking a local header only when its entry is read lets two invalid fixtures through, so step 5 stays at open, and merging the reads of headers closer than 64 KiB makes 26 reads from disk, or 28 requests to a Drive-like server, for 1,004 entries; at 300 ms round trip that cut a warm open in Chromium from 8.1 s to 3.5 s. E3-17 does both. |
| F14 | The user guide's file note (5.1, `user-guide.md:20`) is about `.mbs.json`. | It calls `.mbs.json` files "portable v4 documents"; they are v5 (`sdk-document.ts:326`). E3-47 rewrites it. |
| F15 | X3: 1,000 records per job, as today. | Today's limit counts labels, copies included (`output/print/quantities.ts:3`, `batch.ts:57`), and the guide says "up to 1,000 pages including copies" (`user-guide.md:15`). E3-37 counts output pages. |
| F16 | `AssetPanel.svelte` is deleted in the v6 major (3.1). | It is rendered nowhere, but its types `PersonalAssetPanel` and `PersonalAssetContext` are imported by `LabelEditor.svelte:18` and `ui/services-context.ts:9`. E3-26 handles them first. |
| F17 | `check:v5-corpus` guards the editor's v5 behaviour (E1-11). | It also compares `.editor.json`, the in-memory model, which E3's convergence changes on purpose. E3-07 narrows it to the files and the thermal input. |
| F18 | `format-adapter.ts` cites `openDocument` at `:55-65` and `saveDocument` at `:66-83`, and says `parseDocument` has no caller outside the tests (`:31-34`). | They are at `files.ts:59-71` and `:72-89`, and `parseDocument` is called by `tools/pptx-to-label/save.mts:22` and `tools/convert-v5-corpus/build.ts:134-144`. E3-23 rewrites the comment. |
| F19 | The converter's README keeps only the four known files after it is deleted. | E3-01 and E3-02 test the projection against all 18 corpus goldens and their thermal records, and E4 needs them for the shapes. Question 6. |
| F20 | The runbook's step 8 sends "the list, with each file's outcome" with E3's pull request (`docs/v6-schema/README.md`), and its step 2 puts each file's Drive id, name, folder, owner and drive in that list. | mb-studio is public, so the PR would publish the team's file names and owners. E3-31 and E3-46 commit counts and outcomes only and change step 8. |
| F21 | The contracts become stable when E3 ships (`VERSIONING.md:37`, E2-15). | GitHub Pages ships every merge to `main` (`deploy-pages.yml:3-5`), so E3 ships with E3-23's merge, before staging, production or release 1.0. E3-23 freezes the contracts then (question 13). |

### D.2 The research notes

Three research notes mapped the code for these stories. Where they differed
from the code, the stories follow the code:

| A note said | The code |
| --- | --- |
| `batch-pdf.ts` splits at 16 MiB. | It splits at 4 MiB of input and 100 documents (`:8-12`); 16 MiB is the SDK's request limit the budget leaves room under. |
| `direct.ts` sends `toSdkDocument` output to the SDK. | It sends the editor document; `toSdkDocument` is only the job journal's snapshot (`output/print/direct.ts:122`). |
| `mergeDither` and `importFirstPdfPage` are exported helpers of `sdk-document.ts` and `imports.ts`. | `mergeDither` is private (`sdk-document.ts:635-638`); `importFirstPdfPage` is an adapter method that `importAsset` calls (`formats/imports.ts:99`). |
| The Drive cache holds documents. | It holds asset blobs only (`google-drive/library.svelte.ts:213-216`, `assets.ts:162`). |

## Questions for the product owner

Each question has a recommended answer. Questions 1 to 14 were decided on
2026-12-27, when the product owner accepted every recommended answer;
question 15, added the same day after S7's real-Drive runs, was decided the
same day with its recommended answer. Questions 16 and 17, raised by
E3-21's review, and question 18, raised by E3-22's pull request, were
decided on 2026-12-29 by an agent on the owner's behalf. Question 19,
raised by the review of E3-21b's mb-studio-sdk pull request, was decided
the same way on the same day. The last section records the decisions. The
stories are written to those answers, and the ones that read a decision are
named. Two questions of the first draft are settled and removed: the
bindings (E6a-07 builds them; E3 keeps one selected printer), and
`tools/pptx-to-label` (agreed with the E5 stories, E3-45). The name Proof
is decided (U6, group 2, decision 5; E3-44).

1. **How does the editor reach v6 while every push to `main` deploys?**
   Recommended: converge the in-memory model on `main` in nine steps with
   no behaviour change (E3-07 to E3-15), then switch the files in one
   release (E3-23, E3-24) with the Drive window right after. Each step is
   at most L, is reviewed alone, and is proved by `check:v5-corpus` and the
   thermal records. The cost is the carry (E3-07): while the editor's
   model is v6 and its files are v5, it keeps what v5 holds and v6 drops,
   and each step also changes the v5 writer (`sdk-document.ts` and
   `editor-metadata.ts`, 1,125 lines) that E3-25 deletes. The
   alternative, a long-lived integration branch merged once, needs no v5
   writer and no carry, but its merge would touch about 125 files at once,
   review would come late, and `main` would move under it for weeks.
2. **Which format does Save write (E3-23)?** Recommended: a new design
   saves as a package (`.mbs`); a design opened from a flat `.mbs.json`
   saves back to that file, keeping its name and Drive id, while it fits in
   16 MiB, and Studio offers to save a package when it no longer fits.
   **Export flat JSON** writes a flat copy. Sheets templates stay flat (C3).
   The alternative, flat by default with packages only when needed, keeps
   one format for small labels but carries base64 in every save and
   autosave, which plan 5.1 wants to end.
3. **Does E3 build the U2 Pages panel, or only pages in the model and a
   page switcher (E3-33 to E3-36)?** Plan 7 and 8 put the pages panel in
   phase 7, while 10.4 says U2 blocks E3. Recommended: E3 builds U2 as
   accepted, the panel on desktop and tablet and the strip on phones,
   because a design with pages is not usable without it, and E7 keeps U1,
   U3 and U6 and shares U4 and U5 with E6a. The alternative leaves
   workflow A without a way to manage pages until E7. Once decided, plan
   sections 7 and 8 (phase 7) are amended to match.
4. **What exactly does the switch clear, and does Studio say so (E3-24)?**
   The decision of 2026-12-21 names the library, the autosaves, the recent
   list and `makersbrain.sheets.layout`. Recommended: also clear the data
   rows kept for those documents (`templates`) and their blobs; keep the
   private assets, preferences, favourites, the print job journal and the
   Drive asset cache, which are not documents; show one notice, in Home,
   once per browser profile.
5. **Which folders, and which tool, for the team's Drive files (E3-31)?**
   The runbook leaves both to E3. Recommended: the product owner lists the
   folders and shared drives; the tool is a Node script in mb-studio
   (`tools/convert-drive/`), run by the owner with an access token for an
   account that may edit the files, dry run by default, deleted with the
   converter. A file over 16 MiB is converted to a package only when the
   owner asks for it, because that changes its type and extension; the
   default records it as not converted. Because mb-studio is public, the
   record committed with E3-46 holds counts and outcomes only; the list
   of files, with their ids, names, folders and owners, stays private with
   the owner (finding F20).
6. **Do the corpus goldens stay after the converter goes (E3-46)?** The
   converter's README keeps only the four known files. Recommended: keep
   the 18 corpus documents and their thermal records as `fixtures/v6/corpus/`
   in mb-studio-sdk, because E3-01 and E3-02 test the projection against
   them and E4 needs them for byte-identical shapes; delete the v5 inputs,
   the reports and the code.
7. **How is X2 measured, and which export does its 30 s apply to (E3-48)?**
   Recommended: at 4x CPU throttling in desktop Chromium as the perf level
   (the median of five runs), plus one manual run on a mid-range Android
   phone before release 1.0; the 100-page
   PDF target applies to E4's vector PDF, and E3 records the raster batch
   PDF's time with progress shown.
8. **Which unit do new designs use (E3-40)?** Recommended: millimetres for
   every new design, as today, with the unit chosen in Page setup. The
   alternative, inches where the print region is the United States or
   Canada (`preferredPrintRegion`, `StudioHome.svelte`), is easy to add
   later.
9. **One thumbnail for the package and for Drive (E3-18, E3-29)?** The
   package's entry is at most 1,024 px and 512 KiB (P18); the thumbnails
   plan proposed a Drive hint of about 1,600 px and under 2 MB.
   Recommended: one image within the package's limits for both, rendered
   once per explicit save; Drive's grid shows far smaller images. Flat
   files get the hint too.
10. **Does the installed app open `.mbs` files from the desktop?** Plan 5.1
    calls it a separate choice; the manifest has no `file_handlers` and no
    code reads `launchQueue`. Recommended: not in E3; it works only in
    Chromium and can follow 1.0 without a format change.
11. **What does Print do with a design that has no thermal output
    (E3-38)?** Every design prints on a label printer today. Recommended:
    ask "This design has no thermal output. Add one for {printer}?", and
    on **Add and print** add a thermal profile from the selected printer as
    one undo step; **Cancel** changes nothing. The alternative prints
    through a temporary profile that is never saved, which keeps the
    document as it was but prints with settings the maker cannot see or
    change.
12. **How large an image may a design hold (E3-04)?** The engine refuses a
    resource over 8 MiB today (`max_resource_bytes` and
    `max_decoded_resource_bytes`, `src/v5/limits.rs`), so a 20 MB photo,
    which X3's 500 MB packages allow, cannot be previewed. Recommended:
    50 MB per resource, decoded or not, and keep the pixel limits (25
    megapixels, 100 pages); the 256 MiB store still bounds the total. The
    alternative keeps 8 MiB and has the editor downscale larger images on
    insert, which changes the maker's file.
13. **When do the contracts become stable (E3-23)?** `VERSIONING.md:37`
    lets the schema, the package contract and the output profile change
    incompatibly "until epic E3 ... ships the editor that reads and writes
    them". GitHub Pages ships every merge to `main`, so that is E3-23's
    merge. Recommended: from that merge, and the handoff line says so; a
    change after it follows `VERSIONING.md`. The alternative waits for
    release 1.0 (E3-50), but files written by Pages from E3-23 on would
    then have no promise behind them.
14. **Do the pages wait for the Studio names (E3-33)?** E3-33 depends on
    E3-26, so the renames and the removal of the deprecated API land
    before any page work, and E3-25 and E3-26 sit on the longest chain.
    Recommended: keep the order, because E3-33 to E3-37 touch most of the
    files the rename changes, and renaming after them would mean
    rebasing five large stories. The alternative starts E3-33 after E3-23
    and saves about 2 to 4 days on the longest chain.
15. **Does X2's 3 s apply to a first open from Drive (E3-28, E3-48)?**
    S7's real-Drive runs (S7, "Real Drive and phone runs") showed the
    50 MB package's first page from disk in 47 ms, but no first open from
    Drive met 3 s: each media request waits about 1 to 1.8 s for its first
    byte whatever the bandwidth, the fastest lazy open took 3.2 s after a
    0.7 s metadata request, 6 of the 9 `no-store` lazy opens took over 5 s
    before the metadata request, and the whole download alone took 2.5 to
    3.0 s. Recommended: keep X2's 3 s for opening from disk and for
    reopening from the local copy (the same `headRevisionId`, E3-28). A
    first open from Drive gets no fixed seconds target in 1.0. Instead,
    E3-28 reaches the first page within two waves of requests after the
    metadata request, against a mock Drive that waits 1 s before each first
    byte (S7's reader took 3 or 4 waves in most real-Drive opens), and
    E3-48 records the real time on the phone.
16. **Is E3-21 split (E3-21, E3-21b, E3-22, E3-05, E3-23)?** E3-21's task 1
    named every engine call of the editor. Its author moved the outputs
    (the thermal preview, the fit-content measurement, Export PNG and PDF,
    the batch and sheet PDFs and the pages a print sends), in 32 files,
    and proposed a story E3-21b for the rest: the `Engine` object in place
    of `validateV6` and `StudioValidator`, batches through `materialize`
    and the zone batch methods, La Poste through `importLaPoste`, PDF
    import through `importPdf`, sheet planning through `planSheet` and
    printing through `planPrint`. Recommended by E3-21's review: split,
    with E3-21b recorded here and merged before E3-23, batches moved into
    E3-22's task 3, which already names them, and E3-05's note on its La
    Poste and PDF callers amended.
17. **Do an unedited v5 file's outputs change when E3-21 ships, before
    E3-23 (E3-21, E3-52, shared criteria 1 and 2)?** E3-21 sends the
    outputs the v6 document, which has no place for a v5 line's diagonal
    box, for the 1 or 2 µm box of an older drawn line's drawing, or for a
    crop outside its range, so such a file previews, exports and prints as
    its `v6` record draws it while it still saves byte for byte. A
    diagonal line prints along the same diagonal with fewer dots, and a
    fit-content roll whose lowest ink is one is measured a dot row longer:
    `media-continuous-fit` 23.271 mm for the 23.146 mm E3-52 kept.
    Recommended by E3-21's review: accept it as inherent to sending v6,
    record it, and say the fit-content change plainly in the CHANGELOG.

18. **Which locale and date do derived columns use once the engine fills
    records (E3-22, shared criterion 2)?** E3-22's task 3 has
    `materialize` fill each record, so the engine computes derived
    columns with the call's locale and date: the browser's language and
    today's date, as the batch print already did. The thermal preview,
    Export PNG and PDF, a print of the previewed record and the sheet
    panel computed them in English on 1970-01-01, the evaluator's
    defaults for a call that names neither, so `{{@date}}` in a derived
    column printed 1970-01-01 there and today's date in a batch, and the
    canvas showed 1970-01-01. Option A keeps the call's locale and date;
    option B computes the derived columns with the engine's defaults
    before the call and sends them without `data.derived`, which gives
    exactly the output of before. Recommended by E3-22's author: A.

19. **What may E3-21b's fix of the v5 turn change (E3-21b, decision 17,
    shared criterion 2)?** mb-studio-sdk #47 draws a rotated part on a
    window of the canvas that holds all its ink that can turn onto the
    label, which mends decision 17's fault, and four more things change
    with it. The square a part is turned onto holds its stroke's reach,
    so the ends of a wide rotated line and the corners of a wide rotated
    triangle outline, which the old square cut anywhere on the label,
    print as the same element prints unturned: from an outline 4 to 8
    dots wide (0.5 to 1 mm at 203 dpi), and for a rectangle only past an
    outline wider than its box's shorter side; 1.5% of random documents
    with no element across an edge print differently, and no corpus file
    does. A point halfway between two dots goes to the dot on the right
    or below on both sides of the canvas's left and top edges, so a
    rotated part whose drawing starts in the label's first column or row
    prints it, which the old rounding read for only some of its dots: a
    20 by 2.1 mm bar at x = 0 turned 90 degrees prints 2,720 dots, as it
    does 1 mm to the right, where it printed 2,703. The review line
    prints 390 dots, its first row from (1.876, 1.876) mm and its ink
    from (1.751, 1.876) mm, where decision 17's record computed 388 with
    the old rounding. And a rotated part's layer is refused as too large
    past 100 million pixels, as the canvas is: an A3 page at 600 dpi with
    a background turned 45 degrees, which printed with its corners blank,
    is refused, while a page refused for charging a whole canvas per
    rotated part prints. Recommended by the review: accept all four and
    name them.

20. **What does Save do when the file a design came from has changed since
    (E3-23, task 3)?** PR #153 compares the `lastModified` of the File
    System Access handle a design was opened from or last saved to with
    the value it had then. If the two differ, `saveDocument`
    (`packages/studio-editor/src/formats/files.ts:226-232`) opens the save
    picker with the file's name and gives no reason. A user who accepts
    the name and confirms the system's replace prompt overwrites the other
    program's changes anyway. A sync client that touches the file after
    each write would open the picker on every Save. Firefox and Safari
    have no File System Access, so Save downloads there and never takes
    this path. The options were:
    - (a) keep the silent picker;
    - (b) explain the change in a dialog with **Save as…**, **Replace** and
      **Cancel**;
    - (c) refuse with a message.

21. **Which print controls does E3-23 disable for a design without a
    thermal output (E3-23, task 2)?** The PR disables three controls, each
    titled with the story's sentence:
    - the app bar's **Print**;
    - the Print menu's "Print current label via …";
    - the Direct print panel's **Print label**.

    **Batch printing…** and **Label sheet…** stay open. Must they be
    disabled now, with the same title?

## Decisions on the open questions

The product owner accepted every recommended answer on 2026-12-27. Each
answer below is now the decision. Question 15 was added and decided later
the same day, also with its recommended answer.

On 2026-12-29 an agent took questions 16 and 17, raised by E3-21's review,
on the owner's behalf: both were accepted as recommended, 17 with one more
change named, a renderer fault sent to E3-21b, and three guards. The same
day an agent took question 18, raised by E3-22's pull request: accepted as
recommended, and widened to the canvas and the panels.

The same day an agent took question 19, raised by the review of
mb-studio-sdk #47 (E3-21b, task 6): accepted as recommended, with the
review line's figures corrected and each change named in shared
criterion 2 and the CHANGELOG.

The same day an agent took questions 20 and 21, raised by E3-23's second
pull request (#153) and its review: 20 with a question and a content
check in place of the pull request's silent save picker, 21 widened to
Review's batch print, the Cloud printers dialog and the print routes.

1. **The way to v6 (E3-07 to E3-15, E3-23, E3-24).** Decided: the
   in-memory model converges on `main` in nine steps with no behaviour
   change (E3-07 to E3-15), each proved by `check:v5-corpus` and the
   thermal records, with the carry of E3-07; then the files switch in one
   release (E3-23, E3-24), with the Drive window right after. Each step is
   at most L and is reviewed alone. No integration branch.
2. **What Save writes (E3-23).** Decided: a new design saves as a package
   (`.mbs`); a design opened from a flat `.mbs.json` saves back to that
   file, keeping its name and Drive id, while it fits in 16 MiB, and Studio
   offers to save a package when it no longer fits. **Export flat JSON**
   writes a flat copy. Sheets templates stay flat (C3).
3. **The Pages panel (E3-33 to E3-36).** Decided: E3 builds U2 as
   accepted, the panel on desktop and tablet and the strip on phones. E7
   keeps U1, U3 and U6 and shares U4 and U5 with E6a. Plan sections 7 and 8
   (phase 7) are amended to match.
4. **What the switch clears (E3-24).** Decided: the library, the
   autosaves, the recent list and `makersbrain.sheets.layout`, as decided
   on 2026-12-21, and also the data rows kept for those documents
   (`templates`) and their blobs. The private assets, preferences,
   favourites, the print job journal and the Drive asset cache stay. Home
   shows one notice, once per browser profile.
5. **The team's Drive files (E3-31).** Decided: the product owner lists the
   folders and shared drives. The tool is a Node script in mb-studio
   (`tools/convert-drive/`), run by the owner with an access token for an
   account that may edit the files, dry run by default, and deleted with
   the converter. A file over 16 MiB is converted to a package only when
   the owner asks for it; by default it is recorded as not converted. The
   record committed with E3-46 holds counts and outcomes only; the list of
   files, with their ids, names, folders and owners, stays private with the
   owner (finding F20). The runbook's step 8 is amended to match.
6. **The corpus goldens (E3-46).** Decided: the 18 corpus documents and
   their thermal records stay as `fixtures/v6/corpus/` in mb-studio-sdk;
   the v5 inputs, the reports and the code are deleted.
7. **X2 (E3-48).** Decided: measured at 4x CPU throttling in desktop
   Chromium as the perf level (the median of five runs), plus one manual
   run on a mid-range Android phone before release 1.0. The 100-page PDF target applies to
   E4's vector PDF; E3 records the raster batch PDF's time with progress
   shown.
8. **The unit of new designs (E3-40).** Decided: millimetres for every new
   design, as today, with the unit chosen in Page setup.
9. **One thumbnail (E3-18, E3-29).** Decided: one image within the
   package's limits (1,024 px, 512 KiB) for the package and the Drive hint,
   rendered once per explicit save. Flat files get the hint too.
10. **Opening `.mbs` from the desktop.** Decided: not in E3; it can follow
    1.0 without a format change.
11. **Printing a design with no thermal output (E3-38).** Decided: Studio
    asks "This design has no thermal output. Add one for {printer}?";
    **Add and print** adds a thermal profile from the selected printer as
    one undo step, and **Cancel** changes nothing.
12. **Image size (E3-04).** Decided: 50 MB per resource, decoded or not;
    the pixel limits (25 megapixels, 100 pages) stay, and the 256 MiB store
    still bounds the total.
13. **Stable contracts (E3-23).** Decided: from E3-23's merge, which GitHub
    Pages ships, and the handoff line says so; a change after it follows
    `VERSIONING.md`.
14. **Pages after the names (E3-33).** Decided: keep the order; E3-33
    starts after E3-26.
15. **X2 from Drive (E3-28, E3-48).** Decided: X2's 3 s applies to opening
    from disk and to reopening from the local copy (the same
    `headRevisionId`, E3-28). A first open from Drive gets no fixed seconds
    target in 1.0: E3-28 reaches the first page within two waves of
    requests after the metadata request, against a mock Drive that waits
    1 s before each first byte, and E3-48 records the real time on the
    phone.
16. **E3-21 is split (E3-21, E3-21b, E3-22, E3-05, E3-23).** Decided: as
    recommended. E3-21 moves the outputs: the thermal preview, the
    fit-content measurement, Export PNG and PDF, the batch and sheet PDFs
    and the pages a print sends. E3-21b moves the `Engine` object in place
    of `validateV6` and `StudioValidator`, La Poste, PDF import, sheet
    planning and `planPrint`, and merges before E3-23, which depends on it.
    Batches move with template evaluation in E3-22 (task 3). Reason: E3-21
    as written was well over L, and each half leaves `main` working and is
    reviewed alone; E3-22 already moves batches, and moving them earlier
    would send records the v5 evaluator materialized; nothing users see
    waits on the moved parts, which keep their v5 paths until E3-25; E3-21b
    runs beside E3-22, so the longest chain does not grow. Conditions:
    E3-21b and E3-22 change the adapter and the worker's method table, so
    they merge one at a time; E3-05's note on its La Poste and PDF callers
    names E3-21b.
17. **From E3-21, an unedited v5 file's outputs are v6's (E3-21, E3-21b,
    E3-52, shared criteria 1 and 2).** Decided: as recommended, widened.
    From E3-21 an unedited v5 file previews, exports, prints and is
    measured as v6 draws it, and still saves byte for byte until E3-23: a
    line the SDK drew along its box's diagonal prints along that diagonal,
    turned, with its outline's own width, as an edited line has since
    E3-52 (`colours` 28,193 dots for 28,220, `elements` 64,170 for 64,192,
    `media-continuous-fit` 3,175 for 3,185); a fit-content roll whose
    lowest ink is such a line can be one dot row longer
    (`media-continuous-fit` 23.271 mm for 23.146 mm); a dashed, dotted or
    capped line in a box of no height that an editor before E3-52 or
    another writer saved prints its outline, where it printed a hairline or
    nothing; and an image crop outside v6's range prints clamped (E1
    question 4). Reason: v6 has no place for v5's diagonal box, for an
    older drawing's 1 or 2 µm box, or for an out-of-range crop, and what it
    draws instead is already recorded (E3-52's and E1 question 4's `v6`
    rasters, which E4-22 holds); v6's `measure` is v5's measure of the
    projected page, drawn as the print draws it, so the length follows what
    prints, and the extra row is the v5 renderer placing a 1-dot box half a
    dot below an 8-dot box's middle, not a stroke counted on one side only;
    holding the change until E3-23 would need a second v5 output path
    through every output and would only move it. Conditions: E3-21's tests
    hold `media-continuous-fit`'s 23.271 mm through the v6 path, every
    other corpus element's bounds as the v5 path measured them, and the v6
    print of the five older drawn lines of `tests/fixtures/flat-drawn-lines`;
    the CHANGELOG names each change, the fit-content one with its figures;
    E3-21b fixes, before E3-23, the v5 renderer's loss of a rotated
    element's ink beyond the canvas, which cuts the end of a steep diagonal
    line near the label's left or right edge. Amended by decision 19: the
    fix also turns a stroke's ends and corners whole and reads the label's
    first column and row as any other, and the review line it restores
    prints 390 dots, not the 388 this decision's record computed with the
    old rounding.

18. **Derived columns use the call's locale and date (E3-22, shared
    criterion 2).** Decided: A, widened. From E3-22 a derived column is
    computed in the browser's language and on today's date in the
    browser's time zone wherever a record is filled or shown: the thermal
    preview, Export PNG and PDF, a print of the previewed record, the
    sheet panel, the batch, the Sheets print, the canvas, the data panel
    and sheet, the template syntax panel and the data mapping's preview;
    the label's own expressions get the same, so `{{@date}}` in a text
    shows today's date on the canvas, the date every output already
    printed. Only a derived column with `{{@date}}`, which printed
    1970-01-01 in the single-label outputs and the sheet panel, or with
    `number:` or `decimals:` in a browser set to French, which printed a
    decimal point there, changes. Reason: 1970-01-01 is the evaluator's
    value for a call that names no date, which those outputs and the
    canvas reached because derived columns were added without options,
    while the batch has passed today's date since 2026-12-18; the label's
    own `{{@date}}` already printed today's date in every output; v6 keeps
    only the definitions (`data.derived`) and the engine computes them
    with each call's options in every host, so B would only move the
    change to E3-23 and add code to strip `data.derived`; label tools and
    spreadsheet formulas take "today" as the date of the print, and the
    canvas shows what prints. No corpus file, golden, thermal record, plan
    record or visual baseline computes a derived column with a date or a
    French locale, so none moves. Conditions: E3-22's task 6 brings the
    canvas and the panels to the same locale and date, in #147 or in a
    follow-up pull request under E3-22 before E3-23; the CHANGELOG names
    the change; the user guide's derived-columns paragraph says that
    `{{@date}}` is the day of the print and that `number:` and `decimals:`
    follow the browser's language.

19. **E3-21b's turn prints a rotated element whole, and each change is
    named (E3-21b, decision 17, shared criterion 2).** Decided: as
    recommended, with the review's figures corrected. From the mb-studio
    re-pin that takes mb-studio-sdk #47, a rotated element prints, is
    previewed, exported and measured as its unturned drawing turned, at
    the label's edges and at every angle, and only gains dots: what its
    drawing held beyond the edge before the turn (decision 17's fault); a
    stroke's ends and corners past the old turn square, which a line has
    from an outline 4 to 8 dots wide by its box, length and angle, a
    triangle's outline from 4 dots, and a rectangle's outline only past
    its box's shorter side; and a part's dots in the label's first column
    or row, which the old rounding read from one half-dot position where
    it read every other column and row from two. Ellipses, and fills,
    text, images and codes away from an edge, keep their dots. The review
    line prints 390 dots, the dots of the same line 1 mm to the right
    moved 8 dots left: its first row from (1.876, 1.876) mm, where the
    canvas's drawing starts, and its ink and measure from (1.751, 1.876)
    mm, where v5's 3-dot brush for a 0.3 mm outline reaches one dot past
    the segment, as it does for every line of that width; decision 17's
    388 came from the old rounding, which drops dots (14, 16) and
    (15, 15). A rotated part's layer is refused as too large past the
    limits' canvas pixels and charged to their total by its own pixels,
    as the canvas is. Reason: task 6 asks for the whole element, stroke
    and brush included, turned from a layer that holds it, and the old
    square and rounding each lost part of it; a turn should change where
    dots go, not which, and the unturned print is the one the records
    hold; the line ends added are v5's square brush past the segment,
    which the canvas's square-cut ends do not show at any angle, 0
    degrees included, and which E4-05's scene, drawing caps as the
    canvas, removes at every angle when the outputs move to it (E4-22),
    while the triangle corners added lie in the canvas's mitred corners;
    the refusal needs a page past about 50 million pixels with a large
    rotated part, which no label at a thermal printer's dpi reaches, and
    replaces a print with blank corners; no corpus file, golden, thermal
    or plan record changes. Conditions: #47 is brought up to the SDK's
    `main` and passes there; its tests also fail when the open extents
    of auto-height text and codes are bounded, when the turn square loses
    its 2-dot margin, when the measure's canvas is a row short, when the
    budget charges other than a layer's pixels, and when a part with no
    ink to read gets more than a one-dot layer; #47's CHANGELOG and
    mb-studio's at the re-pin name every change, the stroke one with its
    figures; the re-pin updates the edited review line's 374 dots in
    `tests/line-box.test.ts` to 390; mb-printer-cli's next re-pin names
    the same changes for the v5 labels it prints.

20. **Save asks before it writes over a file changed since it was opened
    or saved (E3-23, task 3).** Decided: neither the pull request's silent
    save picker nor a refusal, but a question.

    Where the file a design came from or was last saved to has another
    `lastModified` and other content than Studio left it with, Save writes
    nothing and asks, titled "Save": "{name} has changed since you opened
    or last saved it here. Replace it with this design and lose those
    changes, or save this design as a new file?" with **Save as…**
    (focused), **Replace** and **Cancel**.
    - **Save as…** opens the save picker in the file's folder, suggesting
      "{name} copy", and the design saves to the new file from then on.
    - **Replace** writes over the file.
    - **Cancel**, Escape and a picker closed without a choice write
      nothing, and leave the design unsaved and linked to the file, so the
      next Save asks again.

    A file whose time moved and whose content did not, as sync clients and
    network drives leave it, saves without asking. A file the browser can
    no longer find opens the save picker with its own name. A flat file
    grown past 16 MiB gets only the grown-file question.

    Reason: a picker with the file's own name and no reason looks like an
    ordinary Save as, and the system's replace prompt says nothing of the
    other program's changes, so a confirm made by habit loses them.
    Editors that notice an outside change say so and offer both
    overwriting and keeping both (macOS document apps, VS Code), and Figma
    and Canva never meet the problem because they merge in the cloud.
    Refusing would leave a user who knows the change does not matter only
    that same picker and prompt. Comparing content as well as time stops
    the question for sync clients that touch a file after each write,
    which with the time alone would ask at every Save. Browsers without
    the File System Access API download, and never ask.

    Conditions: the copy goes into E3-23's English copy and Appendix C;
    "The file changed while loading. Open it again." stays for a read that
    fails; the content fingerprint is the size and a SHA-256 of a flat
    file whole or of a package's central directory, compared only when the
    time has moved.

21. **Nothing prints a design without a thermal output on a label printer
    until E3-38 (E3-23, task 2; E3-38, task 5).** Decided: **Batch
    printing…** and **Label sheet…** stay open.
    - Review's **Print batch** and the Cloud printers dialog's print are
      disabled with the story's sentence, as the app bar's **Print** is,
      and show it beside the button.
    - **Export batch PDF** and the label sheet stay.
    - Each print route refuses such a document with the same sentence
      before it records a job or sends anything.
    - E3-38's question covers every one of these controls.

    Reason: at the pull request's head, Print batch sends such a design
    through the local service or cloud print as the v5 form of its default
    profile, a 70 × 70 mm sticker or an A5 page at 300 dpi planned for the
    label printer. Through direct printing it reaches the engine, which
    refuses it as "The request is not JSON of the form the label engine
    reads." after a job is recorded. The Cloud printers dialog sends the
    current design the same way, and was not disabled. The label sheet
    exports through a temporary label-sheet profile and reaches no label
    printer, so the story's sentence would be false on it, and
    `shape-sampler-sheets.json` is a design made for label sheets.
    Disabling the Batch printing… entry would hide Export batch PDF and
    still leave the Print tab reachable from the workspace's Review
    button. Editors grey out the command that cannot run and keep the
    window that holds the others, and E6a-08 turns the entry into Print…,
    which lists the design's outputs.

    Conditions: the routes' refusal stays after E3-38 as a safety net; no
    new copy.
