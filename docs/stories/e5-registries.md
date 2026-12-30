<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# E5 stories: registries for formats and element kinds

Epic E5 is phase 5 of the [universal editor plan](../universal-editor-plan.md).
It registers each element kind once, so that the canvas, the inspector, the
layer list, the commands and the tools stop switching on an element's type.
It builds the format registry of plan 5.2 and moves every way a file comes in
or goes out today into a format adapter, one adapter at a time. Then it adds
what plan 8 lists after the move: a full SVG tree import, images that keep
their original bytes, raster export at a chosen resolution, cut files and the
port of the PowerPoint converter, and it reads Illustrator files through
their PDF content. It also builds the import notice that
design review U6 drew, because the notice is how an adapter tells the user
what it keeps, and it loads the label printer module only when a design
needs it, which E2 left to E5.

E5 is mostly a technical epic. Each story is written for the developer who
does the work and names the maker workflow it serves (decision D1).
Workflow A (a card, flyer or leaflet exported as vector PDF) gains the most:
Inkscape artwork, photos with transparency, PowerPoint slides and a PNG at a
chosen resolution. Every story that moves an existing path serves "labels
unchanged": today's labels open, save, place artwork, export and print as
before. The maker persona (D2) is the user those workflows are for. Stories
are in English (D7). Each story that writes text users can see gives its
English copy; most of it is the U6 notice and the fixed messages of the new
error and notice codes.

Every claim about the code was checked on 2026-12-26 against mb-studio at
`68cbc74` (`origin/main`), mb-studio-sdk at `16d268b` (tag `v0.1.0`, the
commit mb-studio pins in `.github/studio-sdk-ref`), mb-printer-sdk at
`d7d1a3b` (tag `v0.2.0`, pinned in `.github/printer-sdk-ref`) and mb-ui at
`aec8d62` (pinned in `.github/ui-ref`). Line numbers are those of these
commits. The E3, E4 and E6a stories are being written at the same time as
these, so this file names what E5 needs from them by deliverable ("E3's
package reader and writer", "E4's vector PDF backend"), not by story number.
Where the plan disagrees with the code, the stories follow the code and
Appendix C records the difference.

## Settled before these stories

- **E0, E1 and E2 are done.** E2 finished on 2026-12-26 (plan handoff, E2-24):
  both SDKs are tagged at the commits mb-studio pins. The editor still holds
  v5 documents; E3 moves it to v6.
- **The contract exists.**
  `packages/studio-editor/src/formats/format-adapter.ts` (E1-10) holds the
  `FormatAdapter` and `FormatRegistry` types, written against the generated
  v6 types: `open` returns the structure and its blobs by hash
  (`:134-149`), `import` returns content to place (`:152-156`), `export`
  takes the document and its blobs (`:216-221`), and each content adapter
  declares a fidelity (`:227-234`). Nothing implements them, and
  `tests/layer-entry-points.test.ts:32` and `:44` keep the file internal
  "until E5 moves the formats". Its comment (`:27-84`) maps each of today's
  paths to an adapter id; Appendix A completes that map and gives each path
  its story.
- **The `formats/` folder exists** (E0-02), with `files.ts`, `imports.ts`,
  `svg-export.ts`, `browser-files.ts` and `format-adapter.ts`. The layer rules
  let `formats` import only `model`, `core`, `engine` and `persistence`
  (`eslint.config.js:13-22`), so an adapter never imports `sources` or `ui`.
- **U6 is decided** (`docs/mb-studio-redesign-handoff.md:325-335`, decisions
  of group 2 at `:343-368`). The import notice lists what stays editable,
  what changes and what is left out, per format. From Home a file opens as a
  new design; in the editor, SVG, AI and images can also be placed. Decision
  6: PDF and PowerPoint files are not placed in 1.0; they open as new
  designs. Decision 4: release 1.1 outputs (cutters) are hidden everywhere in
  1.0. An image opened from Home "opens as a new design with one page the
  size of the image" (prototype, `single-inspector.html:18193`). The
  prototype holds the notice's copy
  (`integrations/asset-catalog/single-inspector.html:18083-18198`) and the
  export registry's (`:17616-17784`).
- **The engine runs in a worker, one call at a time** (E2-25, E2-30), with
  PDF import in its own module that only the worker loads, on the first PDF
  (E2-38). Engine failures are `EngineError`s with a fixed English message
  and no document data (E2-36; `engine/engine.ts:71-97`), listed with their
  messages in mb-studio-sdk's `fixtures/engine-errors.json`.
- **Cut files are release 1.1.** Release 1.0 is workflows A and B (D3); cut
  files belong to workflow D. Plan 6.2 puts "SVG and DXF cut files" in 1.1
  after S10, and U6 decision 4 hides cutter outputs in 1.0. Plan 8 still
  lists them in phase 5, so E5-30 is written here and scheduled with E6b.
- **What E3 hands over** (decided with the E3 stories, being written at the
  same time): E3's switch to v6 files renames Export JSON to Export flat
  JSON, with its status line "Exported flat JSON.", and routes Export JSON
  with records and Review's export button the same way; E3 reads `.mbs`
  packages from Drive with ranged reads, through its lazy package reader
  (spike S7); E3 exposes its zip writing as a small generic module, which
  E5-13 to E5-15 use for several files in one zip; output bindings are
  E6a's, and E3 creates none. E3 keeps `tools/pptx-to-label/pptx_to_label.py`
  and its README, removing only the parts that need the v5 editor, so that
  E5-27 can compare against the script and E5-28 deletes the folder.
- **X6 applies to every reader:** limits on zip entries and compression
  ratio, SVG imports never run scripts or load external resources, no XML
  external entities in PPTX, and PDF import only in the worker (plan 10.6).
- **Way of working** (plan 10.7): one agent implements each story and another
  reviews it. An SDK change merges first, then mb-studio re-pins with
  `npm run sdk:pin`; a story in both repositories has one issue and one PR in
  each.

## Engineering choices in these stories

Plan 5.2 left these open or answered them otherwise. They are engineering
choices, not product ones, so the stories make them and give the reason:

- **The full SVG tree is read in the engine** (E5-16, E5-17), with usvg in
  `mb-studio-render`, as plan 3.2's module list has it (`import/ ... svg
  (usvg)`), not by extending the TypeScript recogniser as plan 5.2 says.
  usvg 0.45.1 is already in the module through resvg (`Cargo.toml:93`); it
  resolves CSS, `use`, units and transforms, which the recogniser would have
  to reimplement; and parsing a hostile file in the worker keeps it off the
  page (X6). The recogniser stays in front of it for the single path, QR
  code and barcode it already recognises (Appendix C, P1).
- **JPEG and WebP are encoded by the browser** (E5-14), from the engine's
  RGBA page (`Engine.renderPage`), so that the render module gains no
  encoder and stays within E2-05's ceiling. `ExportRequest.format` has no
  `jpeg` or `webp` (Appendix C, P2). WebP is offered only where the browser
  encodes it.
- **`export` returns a `Blob`** (E5-06) instead of a `Uint8Array`, so that a
  package or a zip of pages is assembled from the resources' blobs without
  one large copy. `open` and `import` keep taking a `File`, which a reader
  can slice without reading it whole; for `.mbs`, `open` also takes E3's
  ranged source, so a package in Drive is read in parts (Appendix C, P14).
- **A thermal PNG gets its dots from the printer module** (E5-13): the
  worker renders the page and the printer module's `prepare` dithers it, as
  E6a's thermal outputs do.

## Shared acceptance criteria

These apply to every E5 story, in addition to its own criteria:

1. Labels unchanged (D1). Thermal labels print the same dots. Opening,
   saving, placing artwork, exporting and printing give today's results,
   except where a story names the change and its reason. mb-studio-sdk's
   thermal fixtures and WASM goldens change only where a story says why.
2. CI of every repository the story touches passes as it runs today.
   mb-studio: `npm test`, `npm run check`, lint without raising the warning
   cap (`--max-warnings 85`, `package.json` script `lint`),
   `npm run format:check`, `npm run test:package`, `npm run check:workflows`,
   the browser suite, with its Firefox and WebKit projects from E2-33, and the
   visual baselines. mb-studio-sdk: its CI (format, clippy with
   `-D warnings`, the tests, the WebAssembly builds, the dependency
   inventory).
3. Every reader treats its file as hostile (X6). It never fetches anything,
   never runs a script, checks each limit before it allocates for it, and
   refuses with an `EngineError` whose fixed message quotes nothing from the
   file: no name, path, text or byte (the lesson of E2's Appendix D, P17).
4. Adapters run in the browser and offline, and nothing is uploaded (plan
   5.2). An adapter that needs a lazily loaded module (the PDF module, a
   format worker) says so in the user guide's offline paragraph
   (`docs/user-guide.md:36-38`).
5. X1: every adapter works in Chromium, and opening, placing and exporting
   also work in Safari on macOS and iPadOS and in Firefox. Where a browser
   cannot do something (E5-14's WebP), the adapter is not offered there and
   the guide says so.
6. New UI meets X4: keyboard use, 44 px touch targets, a name for screen
   readers on every control.
7. Every new dependency has its licence recorded: `npm run check:licenses`
   in mb-studio, `scripts/generate_dependency_inventory.py` in mb-studio-sdk.
   A Rust dependency that grows the Studio module records the module sizes
   that `scripts/build_wasm_packages.sh:115-126` prints, before and after;
   the module stays within E2-05's ceiling of 6.1 MB raw and 2.0 MB brotli.
8. Tools run in a dev shell (the shared profiles of
   `~/projects-caddy/nix-dev-shells`), and compiling cargo commands run as
   `cargo reapi -- <args>`.
9. The plan gets one dated handoff line. A story that changes what users see
   updates `docs/user-guide.md` in the same PR.

## Sizes and test levels

| Size | Effort for one developer |
| --- | --- |
| S | up to 1 day |
| M | 1 to 2 days |
| L | 2 to 3 days. Anything bigger is split. |

| Test level | Meaning |
| --- | --- |
| unit | Vitest in `packages/studio-editor/tests`, `cargo test` in mb-studio-sdk |
| corpus | files in `packages/studio-editor/tests/fixtures/formats/<adapter>/`, each with the result it must give: fidelity, the element kinds, the notice codes with their counts, or the refusal code. One test per adapter reads them all. A file the corpus cannot hold for licence reasons is described and built by a script instead. |
| package | `npm run test:package` against the packed editor tarball |
| contract | records both repositories run: `fixtures/engine-errors.json`, the engine contract test (`tests/engine-contract.test.ts`), the WASM equivalence tests |
| browser | Playwright suite and visual baselines, with the Firefox and WebKit projects of E2-33 where the story says so |
| perf | a timing at 4x CPU throttling, the median of at least 5 runs, recorded in the PR, never a required browser test |
| manual | a check on a device or with a file that CI does not have |

## Order

```text
Track A, kinds              E5-01 -> E5-02, E5-03, E5-04;  E5-01 + E5-02 -> E5-05
Track B, registry and       E5-06 -> E5-07
native formats              E5-06 -> E5-08 -> E5-09;  E5-06 -> E5-10
Track C, images and         E5-11 (mb-studio-sdk) + E5-06 -> E5-12
raster export               E5-06 -> E5-13 -> E5-14
Track D, SVG                E5-06 -> E5-15 -> E5-16 -> E5-17 -> E5-18, E5-19
Track E, PDF and La Poste   E5-06 -> E5-20 -> E5-24;  E5-06 -> E5-21 -> E5-23
                            E5-21 + E5-08 -> E5-22
Track F, entry points       E5-06 -> E5-25
                            E5-25 + E5-08 + E5-12 + E5-15 -> E5-26
Track G, PowerPoint         E5-07 + E5-25 -> E5-27 -> E5-28
Track H, printer module     E5-31 (after E3's output profiles)
Closing                     E5-08 to E5-28 -> E5-29
Release 1.1                 S10 + E6b's cut layers + E4's scene -> E5-30
```

What each story needs from E3 and E4, by deliverable:

| E3 or E4 deliverable | Stories that wait for it |
| --- | --- |
| E3's v6 document in the editor (the generated types, pages) | E5-01 to E5-05, E5-08, E5-10, E5-12, E5-15, E5-21, E5-27 |
| E3's flat file and package readers and writers, with the blob store and the ranged package reader | E5-08, E5-09, E5-22 |
| E3-18's generic zip module | E5-13, E5-14, E5-15 (several pages or records as one zip) |
| E3's v6 to v5 print projection for the agent and the cloud | E5-11 |
| E3's v6 `Engine.importPdf` and `Engine.importLaPoste` (E2 question 12) | E5-21, E5-24 |
| E4's `Engine.export` with the vector PDF backend | E5-11, E5-20; E5-22 needs the backend to attach the package (plan 3.2) |
| E4's SVG backend, writing a placed SVG as an `<image>` data URL or a re-serialised tree | E5-15 |
| E4's RGBA raster backend (`renderPage`, `export` to `png`) | E5-11, E5-13, E5-14 |
| E4's `PrinterClient.prepare` for grey and RGBA pages (`engine/engine.ts:543-547`) | E5-13 (a thermal PNG) |
| E4's text layout (`layout::layout_frame` behind `measureText`) | E5-19 |
| E3's output profiles in the editor | E5-31 |
| E4's scene | E5-30 |
| nothing | E5-06 and E5-07 start at once |

- **Can start immediately:** E5-06 and E5-07. The registry is tested with
  adapters written for the tests; the worker stub with a test worker. Neither
  touches the document model, so neither collides with E3's work.
- **The kinds wait for E3.** Every element dispatch the kind stories move is
  one E3 rewrites for v6: the type of the QR element changes from `qr` to
  `qr-code` (`schema/studio-v6.schema.json`, `$defs.qr`), groups own
  `children` instead of `childIds` (W2), and paints and strokes take their
  v6 shape. Writing the registry on v5 first would write it twice and
  collide with E3 in `core/commands.ts` and `ElementLayer.svelte`.
- **The adapters wait for the deliverables above,** and each moves one path:
  until its story lands, the old path keeps working. E5-29 removes the old
  paths once every 1.0 adapter has landed.
- **Four agents.** One way to keep four busy: agent 1 takes track A (E5-01,
  then E5-02 to E5-05) and track H; agent 2 takes E5-06, E5-07, then track
  B and E5-25, E5-26; agent 3 takes tracks C and E as E4 delivers; agent 4
  takes track D and then track G. E5-29 is last.
- **E6a's sheets.** E5 moves no sheet path. E6a-11 moves the sheet PDF and
  its print window out of `SheetPanel.svelte` (`:161-176`, `:198`) to a
  label sheet output, built through E6a-04b ("Draw imposed sheets to
  PDF"), and E6a-13 deletes the panel afterwards. E6a's outputs export
  through E5's `pdf` adapter (E5-20).
- **E6a and E7.** The adapters declare the export contract of E5-06 (an
  options schema in a fixed subset, a label, a one-line description, a
  badge, the output kinds they take settings from and how a profile sets
  their options), which E7's export dialog (E7-13a, E7-13b) draws; until E7
  the File menu keeps today's export buttons, each routed through its
  adapter. E5-31 loads the printer module on first use, which E2 left to
  E5 and E6a's stories leave to E5 too; E6a's print targets need nothing
  more than any print does. The batch PDF's quantities wait for E6a-04a
  ("Plan v6 sheets in the engine"), whose `export` applies the document's
  `data.quantityField` in Rust, with `copies` multiplying it (E5-20).

## Stories

### E5-01 Register each element kind's model

As the Studio developer, I want one model entry per v6 element kind in
`core/kinds/`, so that creating an element, naming it in the layer list and
binding it to data no longer switch on its type.

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:**
  1. `core/kinds/kind-model.ts`: `ElementKindModel<E>` as plan 3.5 writes it
     (`type`, `create(defaults, at)`, `bounds?`, `commands?`), plus what the
     code shows each kind needs today: `label`, the kind's English name;
     `meta(element, document)`, today's `layerLabel` cases
     (`core/layers.ts:34-51`); `icon`, today's `layerIcon` (`:53-55`), which
     returns the type; and `bindable?`, the field a data mapping fills (the
     story's text for a text frame, `value` for barcodes and QR codes; today
     `ui/components/DataPanel.svelte:113`, `:168`, `:195-198`).
  2. `core/kinds/index.ts`: `elementKinds`, typed
     `{ [K in Element['type']]: ElementKindModel<Extract<Element, { type: K }>> }`
     over `Element` of `model/generated.ts:69`, so that a kind without an
     entry fails `npm run check`.
  3. `core/layers.ts` and `DataPanel.svelte` read the registry, and
     `insertElement` (`core/insert.ts:190`) creates each element through its
     kind's `create`; which tool makes which kind stays in `insertElement`
     until E5-05.
  4. Add an ESLint `no-restricted-syntax` rule beside the layer rules in
     `eslint.config.js` that refuses comparing `.type` with a kind name, and
     `case '<kind>':`, outside `core/kinds/` and `ui/kinds/`, with an
     allow-list of the files that still do. Groups are structure, not a kind
     with behaviour of its own (W2): a new `model/guards.ts` (`model/` holds
     only `generated.ts`, `index.ts` and `model.ts` at `68cbc74`) exports
     `isGroup(element): element is Group`, the one place that compares with
     `'group'`, and code
     that walks or edits the tree calls it, so ordinary narrowing to a group
     needs no exemption. At `68cbc74`, 210 lines in 40
     files of `packages/studio-editor/src` do (Appendix C, P9); E3 and E4
     delete four of those files. This story takes `core/layers.ts` and
     `DataPanel.svelte` off the list; E5-02 to E5-05 take others. The
     allow-list is a ceiling, as the lint warning cap is.
- **Acceptance criteria:**
  - A registry without one v6 kind fails the type check (a type test with
    `// @ts-expect-error` in `tests/kinds.test.ts`).
  - For a fixture with one element of each kind, the layer rows show the
    same name and meta text as before (the rows recorded before the change).
  - Each of today's tools inserts the same element as before (the elements
    recorded before the change, with fixed ids).
  - The rule's allow-list holds neither of the two files above, and lint
    passes.
- **Test level:** unit.
- **Size:** M.
- **Depends on:** E3's v6 document in the editor.
- **English copy:** the kind labels, which E5-25 also shows: "Text", "Image",
  "SVG graphic", "Line", "Rectangle", "Ellipse", "Triangle", "Polygon",
  "Star", "Path", "Barcode", "QR code", "Group".

### E5-02 Register each kind's commands

As the Studio developer, I want the commands that belong to one kind
registered with that kind, so that `core/commands.ts` keeps only the
commands every element shares.

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:**
  1. Move each kind-specific command out of `core/commands.ts` (1,025 lines;
     25 lines compare an element's type, 14 of them with `'group'`) into its
     kind's `commands`: the
     joins and operations on lines and paths (`joinLineElements`,
     `joinPathElements`, `pathOperation`, `:179-406`), the node edits
     (`insertPathNode`, `deletePathNode`, `movePathNodes`, `:407-484`), the
     generated paths (`regenerateGeneratedPath`, `updateGeneratedPath`,
     `convertGeneratedPath`, `:494-574`, for the generators of
     `schema/studio-v6.md:156`), and the text runs inside `patchElement`
     (`:165-178`). Commands every element shares (move, resize, rotate,
     align, group, order, delete) stay; their 14 group checks call E5-01's
     `isGroup`.
  2. Move the hit test into the kinds: `hitTestElement`
     (`core/geometry/canvas-geometry.ts:188-274`) switches on lines, paths,
     rectangles, ellipses and the polygon kinds; each becomes the kind's
     `hitTest?(element, point, tolerance)`, and the transform's box is the
     default. Bounds need no move: every element's box is its transform
     (`elementRootBounds`, `core/geometry/zones.ts:28-35`), so plan 3.5's
     `bounds?` stays unused until a kind needs it.
  3. `core/geometry/boolean-operations.ts` and `shape-geometry.ts` work on
     shapes only and may keep their checks; each such file stays on E5-01's
     allow-list with a comment saying why.
- **Acceptance criteria:**
  - `core/commands.ts` and `canvas-geometry.ts` no longer compare an
    element's type with a kind name (groups through `isGroup`), and are off
    the allow-list.
  - Hit testing gives the same element for a grid of points over a fixture
    with every kind (recorded before the change).
  - The existing command tests (`tests/editor.test.ts`, `insert.test.ts`,
    `layers.test.ts`) and `tests/browser/path-nodes.spec.ts` pass unchanged.
  - Undo and redo of each moved command give the same document as before (a
    test per kind that runs, undoes and redoes the command).
- **Test level:** unit, browser.
- **Size:** M.
- **Depends on:** E5-01.
- **English copy:** none.

### E5-03 Draw each element through its kind's view

As the Studio developer, I want `ElementLayer.svelte` to draw each element
through its kind's view, so that a new kind needs one entry and no edit to
the element layer (E0-10).

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:**
  1. `ui/kinds/kind-view.ts`: `ElementKindView<E>` with `type` and `view`,
     and `ui/kinds/index.ts`, exhaustive as in E5-01. Plan 3.5's `inspector`
     is added by E5-04, as a list of sections; its `tool?` is replaced by
     E5-05's tools registry.
  2. One view component per kind, from the `{#if}` chain of
     `ui/canvas/ElementLayer.svelte:200-281` (15 lines compare a type). The
     text-on-path layer (from `:286`) becomes part of the text frame's view.
  3. `ui/canvas/element-style.ts` (11 lines compare a type) moves each
     kind's styling into its view, or stays on the allow-list where the style
     is shared.
- **Acceptance criteria:**
  - `ElementLayer.svelte` iterates the elements and renders
    `elementKindViews[element.type].view`; it is off the allow-list.
  - The visual baselines pass unchanged, and the canvas of a fixture with
    every kind, every path generator and text on a path renders the same DOM
    as before (a probe that serialises the element layer before and after,
    as E0-10 did).
- **Test level:** browser.
- **Size:** M.
- **Depends on:** E5-01.
- **English copy:** none.

### E5-04 Register each kind's inspector sections

As the Studio developer, I want each kind to name the inspector sections it
shows, so that the inspector stops choosing sections by type (E0-11).

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:**
  1. Each `ElementKindView` gets `inspector: InspectorSection<E>[]`, the
     section components of `ui/inspector/` it shows, in order, each taking
     the same props (`editor`, `element`, `resourceProvider`). Today's
     choice is `ui/components/Inspector.svelte:34-50`: `TextSection` for
     text, `ImageSection` for images and SVG, `CodeSection` for barcodes and
     QR codes, `ShapeSection` for the seven shape kinds, a count of children
     for groups.
  2. The state that `Inspector.svelte` binds into the sections today
     (`localFonts`, `fontStatus`, `fontWarning`, `fontBusy` into
     `TextSection`, `pathStatus` into `ShapeSection`; `:22-28`), kept there
     so that it outlives a section when the selection changes, moves to one
     inspector state object that `Inspector.svelte` creates and gives the
     sections through Svelte context (`ui/inspector/inspector-state.svelte.ts`),
     so no section needs props of its own.
  3. `Inspector.svelte` shows `TransformSection`, then the kind's sections,
     then the sections every element has (the zone). The Output section of
     the inspector (E7), which plan 3.5 adds after them for the output
     profile, is not this story's.
- **Acceptance criteria:**
  - `Inspector.svelte` does not compare a type and is off the allow-list.
  - `tests/browser/inspector-sections.spec.ts` and
    `group-properties.spec.ts` pass unchanged, and a font status set in the
    text section is still there after selecting a shape and the text again.
- **Test level:** browser.
- **Size:** M.
- **Depends on:** E5-01.
- **English copy:** the group line keeps today's "{n} child elements".

### E5-05 Register the tools apart from the kinds

As the Studio developer, I want a tools registry beside the kinds registry,
so that the tool rail, the keys and the drawing behaviour come from one
entry per tool, even where several tools make the same kind.

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:**
  1. `ui/kinds/tools.ts`: `ToolDefinition` with the id, the rail label and
     icon, the key, the settings it shows, the kind it creates and the
     generator it sets, and how it draws: a drag box (shapes), clicks and
     handles (pen), a stroke (pencil, dip pen) or editing (nodes). Today's 16
     tools (`core/insert.ts:15-32`) create 10 of the 13 kinds: six make paths
     (`spiral`, `box3d`, `dipPen`, `pen`, `pencil`, `path`) and `nodes` edits
     them, so plan 3.5's single `tool?` on a kind cannot hold them (Appendix
     C, P8). `INKSCAPE_TOOL_PLAN.md:56-60` asks for the same split.
  2. `insertLabels`, `toolKeys`, `drawOnlyTypes` and `ToolDefaults` move from
     `core/insert.ts` (`:35-106`) into the tools registry and the tool's own
     defaults. `ToolRail.svelte` and `ToolSettings.svelte` read it.
  3. The drag-box branch of `ui/canvas/interaction.svelte.ts` (`finishDraw`,
     `:309-422`) asks the tool for its kind and creates through
     `elementKinds[kind].create`. The pen, pencil and node interactions keep
     their own modules, registered by their tools.
- **Acceptance criteria:**
  - Adding a test tool that creates rectangles with another default needs one
    registry entry (a unit test registers it and inserts through it).
  - Each tool keeps its label, key and settings:
    `tests/canvas-interaction.test.ts`, `tests/browser/editor.spec.ts`,
    `path-nodes.spec.ts` and the visual baselines of the tool rail and
    settings pass unchanged.
  - `core/insert.ts` keeps no tool list.
- **Test level:** unit, browser.
- **Size:** L.
- **Depends on:** E5-01, E5-02.
- **English copy:** none; the rail labels stay as `core/insert.ts:38-55`
  writes them.

### E5-06 Build the format registry

As the Studio developer, I want `createFormatRegistry`, exported from
`@makersbrain/studio-editor/formats`, so that every open, import and export
goes through one place and a host can add an adapter.

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:**
  1. `formats/registry.ts`: `createFormatRegistry(adapters)` implementing
     `FormatRegistry` (`format-adapter.ts:268-293`). `match` picks by
     extension (longest first, so `mbs.json` before `json`), then media type,
     then `sniff` over at most the first 4,096 bytes read with `file.slice`,
     and never picks an `explicit` adapter. `get` returns any adapter,
     explicit ones included. A duplicate id is refused when the registry is
     made.
  2. The registry checks each result: a fidelity above the adapter's is a
     bug and rejects; an `open` result whose `blobs` lack a resource the
     document lists rejects.
  3. `accept(operation)` and `pickerTypes(operation)`, additions to the
     contract: the `accept` attribute of a file input, and the `types` of
     the File System Access pickers, for the adapters of an operation, so
     that today's inputs (`AssetImport.svelte`, Home's Open a file, the File
     menu's Upload) and pickers (`labelFileTypes`, `formats/files.ts:54`,
     which `openDocument` and Home's `canPick` path use,
     `apps/pwa/src/home/StudioHome.svelte:130`) stop hard-coding their
     lists.
  4. `formats/format-errors.ts`: every code the TypeScript adapters make,
     each with its fixed English message, as `EngineError`s: the `format.*`
     codes below, and the codes later stories add here (`image.*`,
     `pptx.*`, `format.pdf_*`, `format.ai_*`). A unit test checks that no
     code collides with a code or host code of mb-studio-sdk's
     `fixtures/engine-errors.json`, whose namespaces (`pdf.*`, `laposte.*`,
     and the `svg.*` that E5-16 and E5-17 add) stay the engine's.
  5. `ExportResult` returns a `Blob` instead of a `Uint8Array`, and `open`
     and `import` keep taking a `File`; for `.mbs`, `open` also accepts
     E3's ranged source (see "Engineering choices in these stories").
  6. The export contract that the dialog of E7-13a and E7-13b draws, written
     here so that the adapters of E5-08, E5-13, E5-14, E5-15 and E5-20 fill it
     before E7 exists. E1's contract has none of it: `optionsSchema` is
     `unknown` (`format-adapter.ts:206-207`), an export adapter declares no
     fidelity (`fidelity?: never`, `:250-255`), and `Fidelity` describes
     how a file is read (`:110`).
     - The options schema subset, in `formats/options-schema.ts`: a JSON
       Schema object with `additionalProperties: false` whose properties
       are each a boolean (`type: 'boolean'`) or an enumeration (`type:
       'string'` or `'integer'`, its values a `oneOf` of `{ const, title }`),
       each with a `title`, a `default` and at most a one-line
       `description`; nothing nested, and no free text or numbers.
       `optionsSchema` takes that type instead of `unknown`, and
       `isOptionsSchema(value)` checks a value against the subset.
       `readOptionsSchema` is unchanged.
     - On `FormatAdapterInfo`, for an adapter that exports: `label`, the
       format's name ("PDF"); `description`, one line of at most 80
       characters; and `badge`, one of `vector`, `image` and `editable`,
       shown as "Vector", "Image" and "Editable", as in the prototype's
       export list (`single-inspector.html:17617-17768`). The registry
       refuses an adapter with `export` that lacks one, when it is made.
     - Per export adapter: `acceptsOutputKinds`, the output profile kinds
       (the v6 schema's `outputProfile.kind`: `thermal`, `label-sheet`,
       `page-print`, `pdf`, `image`, `cut`) whose settings it takes,
       listed under "Settings from" (the prototype filters them,
       `:17845-17852`); `optionsFromProfile(profile)`, the settings such a
       profile implies; `exportProfile(profile, settings)`; `baseProfile`,
       the profile "This export only" starts from when the design has no
       output of an accepted kind (absent for the native formats, which
       ignore the profile); and `takesCopies`, true only where copies mean
       something.
     - `ExportOptions` changes its fallback. Today an absent `profile` means
       the document's default output, else its first (`:166-169`), so a PDF
       of a design whose only output is a thermal label would be drawn with
       that mono 203 dpi profile. Now an absent `profile`, or one whose kind
       the adapter does not accept, means the adapter's `baseProfile`.
     - `optionsFromProfile(profile)` returns the settings the profile
       implies, and the profile values no option can show, such as a
       thermal label's 203 dpi or a PDF colour space of `mono` or `cmyk`,
       each with a display value (`{ key: 'dpi', label: 'Resolution',
       display: '203 dpi' }`), so the dialog shows "From {output}: {value}"
       without a mapping of its own. Such a value stays with the profile:
       the adapter sends the engine nothing for it unless the maker changes
       it.
     - `exportProfile(profile, settings)` is the adapter's own step that
       applies the settings to a copy of the profile, which the export
       sends the engine and the design never stores (E5-20). E7-14's
       preview renders through the same step, so the preview and the export
       cannot disagree. Settings that are no profile field, such as the
       PDF's embedded design or the SVG's text outlines, go into the
       adapter's request as before.
     - What the dialog sends. With an output chosen under "Settings from",
       the request carries that output's id and only the settings the maker
       changed, applied over it through `exportProfile`. When the maker
       picks "This export only" in the select, the dialog sends every value
       it shows as settings over `baseProfile`, so that the crop marks and
       bleed of a print shop PDF output are not lost.
  7. `StudioServices` (`services.ts:55-59`) gets `formats?: FormatRegistry`,
     as asset sources are a service (`:37`); `ui/default-services.ts` builds
     the default registry from the adapters the later stories add.
  8. `formats/index.ts` exports the contract types and the registry;
     `tests/layer-entry-points.test.ts:44` drops `format-adapter.ts` from its
     internal list; `tests/fixtures/root-exports.json` is unchanged, because
     the root does not export the registry.
- **Acceptance criteria:**
  - Unit tests: the match order above; an explicit adapter is never matched;
    `sniff` reads at most 4,096 bytes (a spied `slice`); a duplicate id is
    refused; a result above the adapter's fidelity rejects; each code of
    `format-errors.ts` has its message and collides with no engine code;
    `pickerTypes('open')` and `accept('open')` list the same extensions.
  - Unit tests of the export contract: `isOptionsSchema` refuses a nested
    object, a number property, an enumeration without titles and a
    property without a `title`; a test over the default registry checks
    that every adapter's schema is inside the subset and that every
    adapter that exports has a `label`, `description` and `badge`, so each
    later story's adapter is checked when it is added; with a test PDF
    adapter, the export of a design whose only output is a thermal profile
    uses the base profile, a setting the maker did not change follows the
    chosen profile, a profile value outside an enumeration reaches the
    engine unchanged and is reported with its display value, the preview
    and the export receive the same profile from `exportProfile`, and
    "This export only" picked after a print shop output keeps its crop
    marks and bleed over the base profile.
  - The packed tarball exports `createFormatRegistry` and the types from
    `/formats` (`npm run test:package`).
- **Test level:** unit, package.
- **Size:** M.
- **Depends on:** nothing.
- **English copy:**
  - `format.unknown_file`: "Studio cannot open this kind of file."
  - `format.unknown_adapter`: "This file format is not available in Studio."
  - `format.cannot_place`: "This kind of file opens as a new design. It
    cannot be placed on a page."
  - `format.too_large`: "The file is larger than Studio accepts."
  - `format.unsupported_in_browser`: "This browser cannot write this format."
  - The badges: "Vector", "Image", "Editable".

### E5-07 Run worker adapters through a page-side stub

As the Studio developer, I want a `runsIn: 'worker'` adapter to run in a
format worker of its own behind a page-side stub, so that a long parse
neither blocks the page nor holds the engine's queue.

- **Repository:** mb-studio.
- **Serves:** workflow A (the PowerPoint adapter is the first user).
- **Tasks:**
  1. `formats/worker-adapter.ts`: `workerAdapter(info, startWorker)` returns
     a page-side adapter that posts the `File` and the options, forwards the
     `AbortSignal` as a cancel message, delivers progress messages to
     `onProgress`, and maps the worker's failure to an `EngineError`
     (`engine.unknown` when the worker gives none, `engine.cancelled` when
     cancelled). The result's resource bytes are transferred, not copied.
  2. A worker adapter gets no engine. Its context is `EngineCall` without
     `engine` (`WorkerFormatContext`). The engine already runs in its own
     worker, one call at a time (E2-25), so a format worker calling back
     into it would queue behind previews; an adapter that needs the engine
     runs on the page and calls it. This settles plan 5.2's open point and
     reads `FormatRuntime`'s `'worker'` (`format-adapter.ts:186-187`, "in
     the engine's worker") as a format worker of its own (Appendix C, P10).
  3. Format workers live in `formats/workers/` and are started by the host
     app, as the data workers are (E0-17).
     `packages/studio-editor/package.json` exports each data worker by name
     (`./data/workers/duckdb`, `excel`, `parquet`, `sqlite`, `text`;
     `:59-78`), so it gains one entry per format worker
     (`./formats/workers/pptx` first), and the PWA starts each with
     `new Worker(new URL(...), { type: 'module' })`.
     A worker starts on the first file of its format and stops after a
     minute without work.
- **Acceptance criteria:**
  - A test worker adapter round-trips a file; progress arrives in order and
    only rises; aborting stops the worker within 100 ms and the call rejects
    with `engine.cancelled`; a failure inside the worker reaches the page as
    an `EngineError`.
  - The stub runs in Chromium, Firefox and WebKit (a browser spec in E2-33's
    projects).
  - ESLint allows only `formats/workers/` to import a format worker's
    dependencies, as it does for data readers (`eslint.config.js:124-133`).
- **Test level:** unit, browser.
- **Size:** M.
- **Depends on:** E5-06.
- **English copy:** none.

### E5-08 Open and save Studio files through the `mbs-json` and `mbs` adapters

As a maker, I want Studio files to open and save as before, through their
adapters, so that the File menu, Home and every later entry point share
one path for Studio's own formats.

- **Repository:** mb-studio.
- **Serves:** labels unchanged; workflows A and B.
- **Tasks:**
  1. `formats/adapters/mbs-json.ts` (`editable`, open and export) and
     `mbs.ts` (`editable`, open and export) wrap E3's flat file and package
     readers and writers. `mbs` sniffs the package's first entry (P12 of
     mb-studio-sdk's `schema/studio-package.md`); `mbs-json` sniffs JSON text.
  2. Route through them: the open and save service
     (`apps/pwa/src/app/document-files.ts:17-22`, over `openDocument` and
     `saveDocument`, `formats/files.ts:59-89`, as E3's switch leaves them),
     behind Upload (`App.svelte:652`) and Home's Open a file
     (`apps/pwa/src/home/StudioHome.svelte:130-136`, `:328-330`); Export
     flat JSON and the record exports that E3 routes the same way
     (`App.svelte:307-318`, `:645`, `:657-658`, `:784-785`), which store the
     records as `data.records` (`format-adapter.ts:166-170`); templates from
     asset sources (`templateDocument`, `sources/asset-insert.ts:141`).
  3. Picking and saving in place stay outside the adapters: the File System
     Access code of `openDocument` and `saveDocument` as E3 leaves them
     (`files.ts:59-89` today: the open picker, the save picker, writing to a
     kept handle, the download fallback) moves to a new
     `formats/file-pickers.ts` as `pickFile(types)` and `saveFile(blob,
     name, types, handle?)`, called with `pickerTypes('open')` and the
     adapter's own type for a save. It is a new file because the root
     re-exports `files.ts`, `imports.ts` and `browser-files.ts` whole
     (`src/index.ts:12`, `:37`, `:39`), and new names there would become
     public API. An adapter reads a `File` and returns a `Blob`; it never
     holds a handle. The move waits for E3's switch, which rewrites both
     functions.
  4. The opened blobs go to E3's blob store and each to `putResource` once
     (plan 3.7).
  5. The export contract of E5-06: `mbs` is "Studio package" and
     `mbs-json` "Studio flat file", both with the badge `editable` and the
     descriptions below (`single-inspector.html:17743-17759`); neither
     takes settings from an output (`acceptsOutputKinds` empty, no
     `baseProfile`) or copies.
- **Acceptance criteria:**
  - A design opened from `.mbs` and from `.mbs.json` gives the same document
    value and the same blobs (plan 5.2).
  - Corpus: mb-studio-sdk's package fixtures (`fixtures/package/valid` and
    `invalid`) give through the adapter the codes and notices
    `schema/studio-package.md` gives them.
  - Perf: a 20-page design with 50 MB of images opens in under 3 seconds
    (X2, plan 10.6), at 4x CPU throttling in Chromium, with the PR's
    numbers.
  - `tests/browser/downloads.spec.ts`, `home.spec.ts`,
    `tests/studio-files.test.ts` and `document-session.test.ts` pass, and the
    editor's export file names stay those of `studioFileName`
    (`formats/files.ts:40-46`).
  - Browser: a design opened through the picker and saved twice writes both
    times to the same handle (a stubbed `showOpenFilePicker` whose handle
    records its writes), with no second picker.
- **Test level:** unit, corpus, browser, perf.
- **Size:** M.
- **Depends on:** E5-06; E3's v6 document in the editor; E3's flat file and
  package readers and writers, with the blob store.
- **English copy:** status lines as E3's switch leaves them ("Exported flat
  JSON."); the export registry texts, from the prototype: `mbs` "The whole
  design with its fonts and images, to open in Studio."; `mbs-json` "One
  JSON file for the Sheets add-on and scripts."

### E5-09 Route Drive and Sheets through the registry

As a maker who keeps labels in Drive, I want Drive and the Sheets add-on to
open and save through the Studio adapters, so that they read and write the
same files as the editor.

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:**
  1. Drive's open, Open with and library reads
     (`apps/pwa/src/integrations/google-drive/session.svelte.ts:163-170`,
     `:187`, `:235`) open through the registry, limited to the ids `mbs` and
     `mbs-json`; Drive's label flows open Studio files only. A `.mbs` is
     read through E3's ranged package reader.
  2. Drive save (`:292`) and the library size check (`fits`,
     `google-drive/assets.ts:200-202`) write through the adapter of the
     document's format and measure the result's size.
  3. The Picker's `label` types (`google-drive/google.ts:159`) come from
     those two adapters.
  4. Sheets templates stay flat files (C3; plan `:681-684`): the add-on
     reads `.mbs.json` only. Drive's template pick (`pickTemplate`,
     `session.svelte.ts:142-152`), the Sheets template file
     (`apps/pwa/src/integrations/google-sheets/templates.ts:12`), Review's
     template input (`google-sheets/Review.svelte:472`) and the template
     picker's file input (`google-sheets/TemplatePicker.svelte:103`, today
     `accept=".json,application/json"`) open through `mbs-json` alone and
     take their `accept` from that adapter. Each refuses a package with a
     clear message, which the plan asks of E3's switch (`:681-684`); where
     E3 has not written it, this story does, with the message below.
  5. Drive's Open with registration stays as `DEPLOYMENT.md:94-131`
     describes it (E3 registers `.mbs`); question 8.
- **Acceptance criteria:**
  - `tests/browser/google-drive.spec.ts`, `google-drive-library.spec.ts`
    and `google-sheets.spec.ts` pass with the mock Drive, opening a `.mbs`
    and a `.mbs.json`.
  - Browser: choosing a `.mbs` as a Sheets template, from Drive and from a
    local file in the template picker and in Review, shows the refusal
    below and leaves the add-on's template as it was.
  - Nothing in `apps/pwa/src/integrations/` imports `openDocument`,
    `serializeDocument` or `parseDocumentStrict` (a check in
    `tests/drive-integration.test.ts`).
  - Drive's messages keep their English and French text.
- **Test level:** unit, browser.
- **Size:** M.
- **Depends on:** E5-08; E3's ranged package reader.
- **English copy:** a package chosen as a Sheets template, in English and
  French as the add-on's messages are: "Sheets templates are .mbs.json
  files. In Studio, use Export flat JSON and choose that file." / "Les
  modèles Sheets sont des fichiers .mbs.json. Dans Studio, utilisez Exporter
  en JSON plat et choisissez ce fichier."

### E5-10 Import fonts through the `font` adapter

As a maker, I want fonts to arrive as today, through the `font` adapter, so
that a font from the Assets panel, Drive or a catalogue takes one path.

- **Repository:** mb-studio.
- **Serves:** labels unchanged; workflow A.
- **Tasks:**
  1. `formats/adapters/font.ts`: a `FontAdapter` for TTF, OTF, WOFF, WOFF2
     and collections, with `fontMimeType`'s signatures
     (`formats/imports.ts:318-329`) as its `sniff`, and `importFont`'s
     behaviour (`:330-347`): the family, weight and style come from the
     caller's settings, else the family is the file name, as today. The
     adapter checks the signature even when the declared type or the
     extension names a font. That is stricter than today, where either wins
     (`:319-321`) and a file that is no font is stored as one and fails
     later; shared criterion 1 asks for the change to be named, and X6 for
     the check.
  2. Every caller of `importFont` moves to the registry: the Assets panel
     (`sources/asset-placement.ts:207`), the catalogue and bundled fonts
     there (`:92`, `:132`, `:163`), the browser library
     (`sources/browser.ts:113`), the bundled fonts loader
     (`sources/fonts/bundled-fonts.ts:81`), installed and catalogue fonts
     (`sources/fonts/fonts.ts:152`, `:187`), asset sources
     (`sources/external.ts:75`, `:100`), Drive's assets, asset source and
     browser (`google-drive/assets.ts:256`, `asset-source.ts:129`,
     `DriveBrowser.svelte:76`) and the test asset sources
     (`apps/pwa/src/testing/fake-asset-sources.ts:56`). The callers of
     `fontMimeType` that only sniff (`asset-placement.ts:89`, `:129`,
     `external.ts:97`, `google-drive/assets.ts:171`) call the adapter's
     `sniff`.
  3. `importFont` and `fontMimeType` stay root exports, which E5-29 turns
     into deprecated wrappers over the adapter; `mimeFromName` moves into
     the adapter.
- **Acceptance criteria:**
  - `tests/fonts.test.ts` and the font specs of
    `tests/browser/editor.spec.ts` (`:2072`, `:2116`, `:2650`) pass
    unchanged.
  - Corpus: one file per font type, a collection, and a file with a font
    extension that is not a font (`format.unknown_file`, the stricter check
    of task 1).
  - Nothing outside `formats/` calls `importFont` or `fontMimeType`.
- **Test level:** unit, corpus, browser.
- **Size:** S.
- **Depends on:** E5-06; E3's v6 document in the editor.
- **English copy:** none new.

### E5-11 Accept WebP and GIF images in v6 and in the renderer

As a maker, I want a WebP or GIF picture to print as it shows, so that
Studio can keep the file I placed instead of converting it.

- **Repository:** mb-studio-sdk, then mb-studio (re-pin).
- **Serves:** workflow A.
- **Tasks:**
  1. Rule 2 of `schema/studio-v6.md` (`:228-230`) and its check
     (`crates/mb-studio-render/src/model/rules.rs:283`) accept `image/webp`
     and `image/gif` for an image, besides PNG and JPEG (question 2). The
     validation cases gain one of each. No v6 file exists outside the test
     fixtures before E3 ships, so widening the rule breaks no file.
  2. E4's RGBA raster backend decodes WebP and GIF (the first frame).
     Today's v5 decoder enables the `image` crate's `png` and `jpeg` only
     (`crates/mb-studio-render/Cargo.toml:89`). The decoders are mostly in
     the module already: resvg's `raster-images` feature (`Cargo.toml:93`)
     pulls in `image-webp` 0.2.4 and `gif` 0.13.3 (`Cargo.lock:1397-1409`).
     The `image` crate's `webp` feature uses the same `image-webp`, but its
     `gif` feature takes `gif` 0.14, a second copy; the story either decodes
     GIF with the `gif` 0.13 crate directly, as resvg does, or records what
     the second copy costs. E4's PDF backend, if it is krilla as spike S4
     recommends, draws them through krilla's `raster-images` feature, which
     decodes GIF and WebP already.
  3. Every backend draws a JPEG upright by its EXIF orientation, as browsers
     draw an `<img>` by default. Today's decoder ignores it
     (`v5/resources.rs:51-77`), so a phone photo that the canvas shows upright
     prints on its side (Appendix C, P5).
  4. The v6 to v5 print projection that E3 keeps for the local agent and
     the cloud until C2 (plan `:1089-1091`) converts what v5 cannot read:
     v5 takes PNG and JPEG only (`Cargo.toml:89`, v5's rule 2 at
     `model/rules.rs:283`), ignores EXIF orientation, and mb-print-cloud
     takes v4 documents only (E1 stories, Appendix D, P11). So the
     projection's agent and cloud form turns a WebP or GIF image into PNG
     bytes, and a JPEG with an EXIF orientation other than 1 into PNG bytes
     drawn upright. This amends E3-01's rule that "the projection reads no
     resource bytes except an image's header for its pixel size" (E3-01
     task 3, `docs/stories/e3-editor-v6.md` on `docs/e3-stories`, which
     records this exception): for these images it reads and converts the source's bytes.
     Each derived PNG lives in the resource store under its own hash
     (E2-35), found from the source's hash, so it is converted and posted
     to the worker once.
     Today `importAsset` converts WebP to PNG before it reaches any printer,
     so without this E5 would break printing a WebP label through the agent
     or the cloud (D1).
  5. The module sizes before and after, against E2-05's ceiling.
  6. GIF and WebP images a placed SVG embeds, which v5 draws through resvg and
     the scene leaves out and reports (`SvgPart::Image`, E4-07), are decoded and
     drawn.
- **Acceptance criteria:**
  - A lossless WebP, a still GIF and a JPEG with EXIF orientation 6
    validate, render and export as their PNG equivalents do (a raster
    comparison with a tolerance of one grey level; for the JPEG, of its
    compression).
  - The Studio module stays within 6.1 MB raw and 2.0 MB brotli, and the PR
    records both sizes.
  - A label with a WebP image and one with a JPEG of EXIF orientation 6,
    printed through the local agent (`tests/browser/local-api-process.spec.ts`,
    where CI has the agent built), give the same raster as the browser's
    print of the same labels; the projection's unit tests check the derived
    PNG of each.
  - mb-studio re-pins, and its engine contract test passes.
- **Test level:** unit, contract, browser.
- **Size:** L.
- **Depends on:** E4's RGBA raster backend and vector PDF backend; E3's v6
  to v5 print projection.
- **English copy:** none.

### E5-12 Place images with their original bytes

As a maker, I want a picture to keep the file I placed, byte for byte,
with its transparency, so that a photo on a flyer prints at the quality I
chose.

- **Repository:** mb-studio.
- **Serves:** workflow A; labels unchanged otherwise.
- **Tasks:**
  1. `formats/adapters/image.ts` (`placed`, open and import) keeps PNG,
     JPEG, WebP and still GIF files as they are. Today every type but PNG
     and JPEG is re-encoded as PNG on a white background
     (`formats/imports.ts:21`, `:113-117`, `toPng` at `:27-47`, white fill
     at `:38-39`), which loses transparency (Appendix C, P4). Its `open`
     makes a design with one page the size of the image, as the prototype
     says (`single-inspector.html:18193`): the pixel size at the resolution
     the file records (PNG `pHYs`, JPEG JFIF density), else 96 dpi, with the
     image filling the page.
  2. AVIF becomes PNG, because the `image` crate decodes it only through
     the C library dav1d (its `avif-native` feature), which the WebAssembly
     module does not take; BMP becomes PNG, which is lossless and smaller.
     Animated PNG, WebP and GIF files (an `acTL` chunk, an `ANIM` chunk,
     more than one image descriptor) become a PNG of their first frame,
     because the canvas would animate what every output prints still. The
     browser converts them, as `toPng` does today but without its white
     fill, so transparency is kept; each conversion gives a notice.
  3. Limits, checked on the width and height read from the file's header
     before the browser decodes anything (`createImageBitmap` has no limit
     of its own):
     - A file over X3's 50 MB per resource, or whose header passes 16,384
       pixels on a side or 268,435,456 in all (the canvas limits of
       `ui/canvas/print-image.ts:18-20`), is refused with
       `format.too_large`. A header that cannot be read is
       `format.unknown_file`.
     - The engine draws no resource above its `max_resource_pixels`:
       25,000,000 in the renderer (`v5/limits.rs:47`, checked in
       `decode_image`, `v5/resources.rs:46`, `:51-71`), or the limit E4's
       backends set. An image above it, such as a 48 or 50 megapixel phone
       photo, would place and then fail to preview, export and print. So the
       adapter downscales it, keeping its proportions, to at most 16,777,216
       pixels, the canvas area that Safari on iPadOS allocates (X1), and to
       no more than the engine's limit, as a JPEG if it was one and a PNG
       otherwise, with the notice `image.downscaled`.
     - The conversions of task 2 draw through the same canvas, so their
       output also stays within 16,777,216 pixels, downscaled with the same
       notice.
  4. The import profile of the Assets panel and the chooser ("Image
     rendering for imports", `ui/components/AssetImport.svelte:97-99`)
     becomes the image's `rasterHint`, with today's values
     (`sources/asset-placement.ts:43-48`).
  5. Remove the `halftone` option, which no caller passes
     (`formats/imports.ts:82`, `:113`).
  6. The callers move to the registry: the Assets panel
     (`sources/asset-placement.ts:198`), the chooser (`:136`), asset sources
     (`sources/external.ts:107`), and Drive's logo, assets and browser
     (`google-drive/session.svelte.ts:398`, `asset-source.ts:134`,
     `assets.ts:280`, `DriveBrowser.svelte:77`). Drive's own rules for what
     its library accepts (`docs/user-guide.md:81-82`) do not change.
- **Acceptance criteria:**
  - Corpus: PNG with alpha, JPEG, WebP, still GIF keep their SHA-256;
    AVIF, BMP and an animated GIF become PNG with the notice; a file named
    `.png` that holds a PDF is refused (`format.unknown_file`); a PNG whose
    header claims 20,000 by 20,000 pixels is refused (`format.too_large`)
    without being decoded; a 5,000 by 5,000 JPEG (the engine's 25,000,000
    pixels) keeps its bytes; an 8,000 by 6,000 JPEG (48 million pixels) is
    placed at no more than 16,777,216 pixels with `image.downscaled`, and
    previews, exports to PDF and prints.
  - Manual: the 48 megapixel JPEG placed in Safari on an iPad (recorded in
    the PR with the device and iPadOS version).
  - `open` of a 3,000 by 2,000 pixel PNG with a 300 dpi `pHYs` gives one
    page of 254 by 169.33 mm; without `pHYs`, of 793.75 by 529.17 mm.
  - The browser test 'webp imports transcode to a printable halftone png'
    (`tests/browser/editor.spec.ts:1472-1514`) becomes 'a WebP import keeps
    its bytes': the canvas's `img.asset` shows the WebP bytes (its `src` is
    of type `image/webp`, where the test checks `image/png` today, `:1494`),
    and the thermal preview still draws it.
  - A transparent PNG shows the page under it on the canvas and in a PDF.
- **Test level:** unit, corpus, browser, manual.
- **Size:** M.
- **Depends on:** E5-06, E5-11; E3's v6 document in the editor.
- **English copy:**
  - `image.converted` (notice): "The image was converted to PNG, because
    Studio cannot print its format."
  - `image.first_frame` (notice): "Only the first frame of the animated
    image is kept."
  - `image.downscaled` (notice): "The image was made smaller, because it
    has more pixels than Studio can draw."
  - Status line unchanged: "Imported and placed {name}".
  - The notice for an image opened from Home (E5-25), from the prototype:
    "Opens as a new design with one page the size of the image." Keeps:
    "The original file, byte for byte".

### E5-13 Export PNG at a chosen resolution

As a maker, I want to export a page as PNG at 150, 300 or 600 dpi, in
colour, grey or black and white, so that a print shop or a website gets the
image it asks for.

- **Repository:** mb-studio.
- **Serves:** workflow A; labels unchanged (Export PNG of a thermal label).
- **Tasks:**
  1. `formats/adapters/png.ts` (export only) calls E4's `Engine.export` with
     `format: 'png'` and `dpi` (`engine/engine.ts:283-297`). Its
     `optionsSchema` holds the prototype's options
     (`single-inspector.html:17650-17676`): Resolution 150, 300 or 600 dpi;
     Colour, Grey or Black and white; Transparent background; and Include
     bleed, which the prototype lacks (InDesign's "Use Document Bleed
     Settings", Affinity's "Include bleed"). Its export contract (E5-06):
     label "PNG", badge `image`, the description below; settings from
     `image` and `thermal` outputs, as the prototype offers them
     (`:17849-17850`), and from `pdf` and `page-print` outputs, so that a
     print shop design's PNG keeps its bleed (task 4); `optionsFromProfile`
     maps the colour space (`mono` to Black and white, `grey` to Grey,
     `srgb` to Colour), a dpi of 150, 300 or 600 to the resolution and
     `marks.bleed` to Include bleed, and reports any other dpi with its
     display value; the base profile is an `image` profile in sRGB at
     300 dpi, bleed off; no copies. `exportProfile` makes the copy the
     engine draws: an image never has crop marks, and prints ink spots as
     `process`, with their fallback colours.
  2. The resolution of a profile the choice cannot show stays the
     profile's. The adapter sets `ExportRequest.dpi`, which is separate
     from the profile (`engine/engine.ts:293-294`: "Absent: the profile's
     dpi"), only from a resolution the maker changed, or to the option's
     default of 300 when the profile has no dpi, as the `pdf` and
     `page-print` outputs of a leaflet or a print shop card have none. So
     with the settings from a thermal output the PNG is at that output's
     dpi, such as 203, and the dialog's untouched default of 300 is not
     sent.
  3. For a thermal profile the PNG holds the printer's dots, as Export PNG
     does today (`App.svelte:388-399`, `printer-sdk-adapter.ts:538`). After
     E4 the dithering lives only in the printer module: the worker renders
     the page (`Engine.renderPage`) and the printer module's `prepare`
     turns it into dots (`PrinterClient.prepare`, `engine/engine.ts:543-547`),
     as E6a's thermal outputs do. `FormatContext`
     (`format-adapter.ts:113-116`) carries only `engine`, so it gains
     `printers(): Promise<PrinterClient>`, which loads the printer module
     on first use (E5-31's loader once it lands, `loadPrinterSdk` until
     then).
  4. Export print PNG (`App.svelte:411-420`, `ui/canvas/print-image.ts:35`)
     becomes the dialog's PNG with "Settings from" the print profile: the
     `png` adapter with the document's print shop output (kind `pdf`), which
     gives 300 dpi in colour with the bleed included, as today. Until E7's
     dialog the File menu's Export print PNG button makes that call; E7-15
     removes the button once this lands. `print-image.ts` draws through
     `exportSvg`, which E4
     deletes; if E4 has not removed `print-image.ts`, this story does
     (Appendix C, P3). The pHYs chunk that `withResolution` writes (`:124`)
     stays.
  5. Records and pages: `png` writes one page and takes one record
     (`engine/engine.ts:287-290`), so several pages or records give one PNG
     per record and page, one engine call each, downloaded as one zip
     written with E3-18's generic zip module and named by record and page
     number. At most X3's 1,000 records. Copies do not apply to an image.
  6. Until E7's export dialog, the File menu's Export PNG and Export print
     PNG buttons call the adapter with today's choices.
- **Acceptance criteria:**
  - `tests/browser/print-shop.spec.ts:121` ('a VistaPrint card opens at
    its size and downloads with its bleed') downloads the PNG through the
    adapter with Settings from the print profile, by the button until E7-15
    and the dialog after it (today it clicks "Export print PNG", `:142`):
    `Business card-print.png` at 1039 by 685 pixels, bleed included.
    `:99` ('the print PNG is 300 DPI colour, fills the bleed ...'), which
    calls `exportPrintPng` directly (`:7-69`), and
    `tests/print-image.test.ts` call the adapter with the same profile.
  - A thermal label's Export PNG gives the same pixels as before (a recorded
    PNG from `68cbc74`'s path, compared pixel for pixel).
  - A 600 dpi export of an A4 page without bleed gives 4961 x 7016 pixels
    with a pHYs chunk of 600 dpi; a page over the canvas limits of
    `print-image.ts:18-20` is refused with `format.too_large`.
  - With the settings from a 203 dpi thermal output and the resolution
    untouched, the PNG is at 203 dpi and the request carries no `dpi`; with
    the resolution changed to 300, it is at 300 dpi.
  - Three records of a two-page design give one zip of six PNGs, named by
    record and page.
- **Test level:** unit, browser.
- **Size:** M.
- **Depends on:** E5-06; E4's RGBA raster backend and `PrinterClient.prepare`
  for grey and RGBA pages; E3's generic zip module.
- **English copy:** options as above, with "Include bleed"; a resolution
  from the profile shown as "{dpi} dpi"; status line unchanged: "Exported
  print PNG: {width} × {height} pixels at {dpi} DPI."; the export registry
  text: "One image per page. Several pages download as a zip."

### E5-14 Export JPEG and WebP

As a maker, I want JPEG and WebP exports, so that I get small images for
email and the web.

- **Repository:** mb-studio.
- **Serves:** workflow A.
- **Tasks:**
  1. `formats/adapters/jpeg.ts` and `webp.ts` (export only) take E4's RGBA
     page (`Engine.renderPage`, `engine/engine.ts:424`) and encode it with
     the browser (`OffscreenCanvas.convertToBlob`), so that the engine
     gains no encoder (see "Engineering choices in these stories").
     `ExportRequest.format` has no `jpeg` or
     `webp` (`engine/engine.ts:284`; Appendix C, P2).
  2. JPEG has no transparency: the page is drawn over its paper colour.
     Quality High is 0.92, Medium 0.8.
  3. A browser that cannot encode WebP returns PNG instead, as the canvas
     specification allows; the adapter checks the type it got, is not offered
     in that browser, and refuses with `format.unsupported_in_browser` if
     called.
  4. The export contract of E5-06 and the rules for profiles, resolution,
     records and copies follow E5-13's `png`: labels "JPEG" and "WebP",
     badge `image`, the descriptions below, settings from `image`,
     `thermal`, `pdf` and `page-print` outputs, Include bleed, no crop
     marks and ink spots as `process`, the resolution mapped only when it
     is 150 or 300 and 300 sent when the profile has none, one file per
     record and page in one zip, no copies.
- **Acceptance criteria:**
  - A JPEG and a WebP export of a fixture decode to the page's size, and the
    JPEG has no alpha.
  - In each of E2-33's browser projects, `exporters()` lists WebP only where
    the encoder returned `image/webp`.
  - Both schemas pass E5-06's subset test.
- **Test level:** unit, browser.
- **Size:** S.
- **Depends on:** E5-13.
- **English copy:** the prototype's texts: JPEG "Smaller photos. No
  transparency.", options Resolution 150 or 300 dpi and Quality High or
  Medium; WebP "Small images for the web.", option Resolution 150 or 300
  dpi.

### E5-15 Place and export SVG through the `svg` adapter

As a maker, I want SVG files to place and export as today, through the `svg`
adapter, so that the full SVG reader can be added behind the same adapter.

- **Repository:** mb-studio (and mb-studio-sdk if E4's SVG backend writes no
  `data-mb` markers).
- **Serves:** labels unchanged; workflow A.
- **Tasks:**
  1. `formats/adapters/svg.ts` (`editable`). Its `import` at `placed` keeps
     the SVG whole as one SVG element, today's `preserveSvg`; at `editable`
     it runs today's recogniser first (`importedSvgElementFromSvg`,
     `formats/imports.ts:262-314`), so a single path, an editor QR code or an
     editor barcode stays editable, and otherwise places the file whole. The
     safety check of `:107-108` stays until E5-16 replaces it. `import`
     never reads the full tree, here or later: E5-17 changes only `open`, so
     placing a drawing keeps it one graphic (U6, question 1), as
     `singleGraphic` does today (`:213-250`).
  2. The callers move: the Assets panel imports at `editable`; the chooser,
     asset sources and Drive import at `placed`, as today (`preserveSvg: true`
     in `sources/asset-placement.ts:136`, `sources/external.ts:107` and the
     Drive calls of E5-12; "SVG logos imported from Drive or the catalogue
     stay intact", `docs/user-guide.md:117-120`).
  3. `export` calls E4's SVG backend, one page per file: `svg` writes one
     page and takes one record (`engine/engine.ts:287-290`), so several
     pages or records give one SVG per record and page, one engine call
     each, downloaded as one zip written with E3-18's generic zip module.
     Copies do not apply. Its export contract (E5-06): label "SVG", badge
     `vector`, the description below; no "Settings from"
     (`acceptsOutputKinds` empty, as in the prototype, `:17845-17852`); the
     base profile is the prototype's for SVG, sRGB with spot channels kept
     separate and no marks (`:17936`). The option Text maps to E4-30's
     `svgText`: Convert to outlines, the default (E4 decision 6: cutting
     and engraving software asks for outlines), or Keep as text, which the
     prototype lists first (`single-inspector.html:17725-17741`). Keep as
     text embeds only the fonts E4-30 allows and outlines the others with
     E4-24's notice.
  4. Export SVG (`App.svelte:400-409`) calls the adapter.
  5. The round trip of an exported code stays: if E4's backend does not
     write the `data-mb` groups that `formats/svg-export.ts:171` (QR code)
     and `:188` (barcode) write today and the recogniser reads
     (`imports.ts:284-314`), this story adds them to the backend in
     mb-studio-sdk. The reader reads each `data-mb` group of a page, and
     takes a barcode's human-readable line and a fitted QR code's white
     square as drawn (paths), from the markers rather than the group's
     children (task 1's recogniser too; amended after E4-29, mb-studio-sdk
     #52, whose backend writes the markers).
  6. E4's SVG backend writes a placed SVG element as an `<image>` whose
     `href` is a data URL of the file, as `svg-export.ts:154` does today, or
     as the usvg tree that E5-16's reader gives, re-serialised; never the
     source markup inline. A browser runs no script in an SVG drawn through
     `<image>`, so an exported file carries no script or event handler from
     a placed file. If E4's backend inlines the markup, this story changes
     it in mb-studio-sdk.
- **Acceptance criteria:**
  - `tests/browser/editor.spec.ts:1406` ('File menu exports generated QR and
    barcode vectors as SVG') passes, and placing the exported file back from
    the Assets panel gives an editable QR code and barcode.
  - The cases of `tests/svg-export.test.ts` that E4 keeps run through the
    adapter; the local SVG import of `editor.spec.ts:1125` passes.
  - Two records of a two-page design export as one zip of four SVGs.
  - The Text option starts at Convert to outlines, and the exported SVG
    has no `<text>` element until Keep as text is chosen.
  - Corpus: a single path, an editor QR, an editor barcode, a multi-shape
    drawing (placed whole), a file with a script (refused until E5-16; then
    placed, because a placed SVG is safe without the check: the canvas shows
    it only as an `<img>`, `ui/canvas/ElementLayer.svelte:272-277`, where
    browsers run no script and load nothing, and the engine parses it with
    E5-16's bounded reader).
  - Corpus: the SVG export of a page holding a placed SVG with a `<script>`
    element and an `onload` attribute, parsed as XML, has no `<script>`
    element and no `on*` attribute.
- **Test level:** unit, corpus, browser.
- **Size:** M.
- **Depends on:** E5-06; E4's SVG backend; E3's v6 document in the editor;
  E3's generic zip module.
- **English copy:** the error stays: "SVG must not contain scripts or
  external resources." until E5-16; the export registry text: "Editable
  vector files, one per page."; the option "Text", "Convert to outlines"
  (the default) and "Keep as text" (E4-30).

### E5-16 Read SVG files safely in the engine

As a maker, I want any SVG file I open or place to be read safely and
quickly, so that a hostile or broken drawing cannot hang Studio or reach
other files.

- **Repository:** mb-studio-sdk, then mb-studio.
- **Serves:** workflow A; labels unchanged (placed SVG logos).
- **Tasks:**
  1. mb-studio-sdk: `import::svg::read` in `mb-studio-render` (plan 3.2's
     module list, `import/ ... svg (usvg)`), the one bounded way the module
     parses an SVG. usvg 0.45.1 is already in the module through resvg
     (`Cargo.toml:93`, `default-features = false`). In order, each limit
     checked before the work it bounds:
     - At most 50 MB of input (X3's resource limit). A gzipped file (`.svgz`,
       or the bytes `1f 8b`) is inflated by the reader to at most 100 times
       its size, as the package rules allow, and at most 50 MB.
       `usvg::Tree::from_data` is never called: it inflates without a limit
       (usvg `src/parser/mod.rs:129-138`).
     - The reader parses the text with roxmltree itself, with a
       `nodes_limit`, and hands the document to `usvg::Tree::from_xmltree`
       (`:122`). A DOCTYPE with internal entities is read, because
       Illustrator writes them. roxmltree 0.20.0, the version in
       mb-studio-sdk's `Cargo.lock`, stops at 10 levels of nesting and 255
       references under one reference (`src/parse.rs:424-497`), which stops
       a billion-laughs file, but allows any number of references outside
       an entity, so a large entity referenced many times still grows with
       the square of the file's size; the reader refuses a file whose
       entities would expand past 50 MB, counted from the DOCTYPE before
       parsing.
     - Expansion. usvg multiplies the text's nodes after roxmltree has
       parsed, so `nodes_limit` counts only the text's own. It expands each
       `use`, stopping a chain only at a depth of 1,024 and the whole tree
       at 1,000,000 nodes (`src/parser/svgtree/parse.rs:182`, `:392`), after
       the memory is spent; it converts a marker's children again for each
       vertex the marker is drawn on (`src/parser/marker.rs:204`, inside the
       per-vertex closure of `:166`); and it converts a clip path or mask in
       `objectBoundingBox` units again for each element that uses it, since
       only `userSpaceOnUse` ones are shared (`src/parser/clippath.rs:29-34`,
       `src/parser/mask.rs:31-36`). A million-vertex path with a
       200-element marker is 200 million nodes, under every other limit.
       So the reader counts the expansion on the roxmltree document first,
       into one budget: each `use` adds the element count of what it
       references, itself expanded (memoised; a reference cycle is
       refused); each marker adds its element count times the vertices of
       every shape that draws it; each `objectBoundingBox` clip path or mask
       adds its element count for each element that uses it. Past the
       document limit of 10,000 elements on all pages together
       (`schema/studio-v6.md:181-182`) an `open` gives the file whole, as
       one SVG element, with a notice; past a drawing budget the PR measures
       against memory (at most 200,000 expanded elements) the file is
       refused.
     - CSS. usvg matches every rule of the stylesheet against every element
       (`src/parser/svgtree/parse.rs:377`), so its cost is rules times
       elements. The reader refuses a stylesheet of more than 1,000 rules,
       far more than Inkscape or Illustrator write, and the PR measures the
       largest allowed file against the one-second target.
     - Resolvers: both of usvg's defaults are replaced. The string resolver
       refuses every href that is not a `data:` URL; usvg's reads local
       files (`src/parser/image.rs:85-103`). The data resolver accepts PNG,
       JPEG, WebP and GIF within the 50 MB resource limit, and reads each
       one's width and height from its header: resvg decodes an embedded
       image when it draws it and allocates width times height times four
       bytes from the header alone (resvg 0.45.1 `src/image.rs:114-137`),
       without the limits of the v5 decoder (`v5/resources.rs:51-71`). So an
       image past the renderer's `max_resource_pixels` (25,000,000,
       `v5/limits.rs:47`, or E4's limit) is refused, as is a file whose
       images pass 100,000,000 pixels in all. usvg's data resolver hands a
       `data:image/svg+xml` to `load_sub_svg` (usvg
       `src/parser/image.rs:58-71`), which calls `Tree::from_data` with
       default options (`:330-361`), so a nested
       SVG goes back through this reader instead, with what remains of the
       budgets. No external CSS or fonts are loaded; scripts never run, and
       their presence is no longer an error.
     - Every place the module parses an SVG goes through it: `import_svg`,
       E4's backends when they draw an SVG element, and the v5 renderer's
       `decode_svg` while it remains (`v5/resources.rs:103-150`, whose
       comment calls parser complexity "a documented residual risk").
  2. `Engine.importSvg(bytes, options, call)` in the worker, exported as
     `import_svg`, returns `ImportedContent`: one page sized from the root's
     `width` and `height` (units to micrometres, 96 px to the inch), else
     its `viewBox`, holding the file whole as one SVG element. E5-17 turns
     it into editable elements.
  3. `docs/engine-api.md` gains `Engine.importSvg`, `engine/engine.ts` the
     method, the error fixture the `svg.*` codes below. mb-studio re-pins;
     the `svg` adapter's `open` calls the engine, so an SVG opened from Home
     becomes a design of the drawing's size. `import` stays as E5-15 left
     it, and the TypeScript script check (`formats/imports.ts:107-108`)
     goes.
- **Acceptance criteria:**
  - Corpus (in both repositories), each with its expected result: an
    Illustrator export with internal entities and a file with a script
    (both read); a file whose image links to `https://` and to `file:`
    (left out, and no request is made: the test's resolver records calls);
    a billion-laughs file, a file referencing one large entity many times,
    a `use` fan-out file (each level referencing the last ten times), a
    nested gzipped `data:image/svg+xml` bomb, a marker bomb (a path of
    1,000,000 vertices with a 200-element `marker-mid`), an
    `objectBoundingBox` clip path of 200 elements used by 10,000 elements,
    a raster-header bomb (a small PNG whose header claims 100,000 by
    100,000 pixels) and a CSS bomb (10,000 rules over 10,000 elements),
    each refused within one second, growing the module's memory by less
    than 64 MB; a `.svgz` past the ratio (refused); a 10,001-element file
    (opened whole, with `svg.placed_whole`).
  - The fan-out, marker and raster-header files placed as SVG elements are
    refused when a backend draws them, with the same code, instead of
    hanging the preview.
  - Perf: a 5 MB Inkscape file is read in under one second in Chromium.
- **Test level:** unit, corpus, contract, perf.
- **Size:** L.
- **Depends on:** E5-15.
- **English copy:**
  - `svg.invalid`: "The SVG file cannot be read."
  - `svg.too_complex`: "The SVG file has more objects than Studio can
    draw."
  - `svg.placed_whole` (notice): "The drawing has more objects than a
    design holds, so it is placed as one graphic."
  - `svg.link_left_out` (notice): "A link to another file was not loaded."
  - The notice for an SVG opened whole (E5-25): "Placed on this page as one
    graphic. Its contents are not edited one by one." Left out: "Scripts and
    links to other files are never loaded".

### E5-17 Turn the SVG tree into editable shapes and groups

As a maker, I want to open an SVG drawing as a design whose shapes and
groups I can edit, so that artwork from Inkscape or Illustrator becomes
mine to change.

- **Repository:** mb-studio-sdk, then mb-studio.
- **Serves:** workflow A.
- **Tasks:**
  1. The tree to v6, in `import::svg`: groups to groups (W2), with opacity,
     visibility and names; every shape to a `path` (usvg turns rectangles,
     circles, ellipses, lines and polygons into paths) whose commands are
     fractions of its box, with transforms baked in; a path without height
     or width (a horizontal line) gets the smallest box the schema allows
     (`umPositive`, 1 µm); solid fills and strokes with their opacity as
     colour alpha (`hexAlpha`), width, cap, join and fill rule; dashes to
     the nearest of `solid`, `dashed` and `dotted`. A path past 100,000
     commands (the schema's limit) leaves the file whole, as E5-16's
     element limit does.
  2. Everything else is left out with a notice: filters, all clip paths and
     masks, blend modes, pattern and image fills, markers. E5-18 adds
     gradients, images, layers and codes; E5-19 adds text.
  3. Only `open` returns editable elements. The `svg` adapter's `import`
     still places the file whole, with E5-15's recogniser in front, unless
     the user chooses "Open as a new design" in E5-25's notice, which calls
     `open`.
- **Acceptance criteria:**
  - Corpus: an Inkscape drawing with nested groups, a file with each kind
    of left-out feature, each with its expected elements and notices.
  - The page of a converted fixture renders within a set tolerance of
    resvg's render of the source (E4's raster backend against the v5
    renderer's `decode_svg`, `v5/resources.rs:106-150`).
  - An SVG of 20 shapes placed from the Assets panel still arrives as one
    SVG element.
  - Perf: a 5 MB Inkscape file opens in under 2 seconds in Chromium.
- **Test level:** unit, corpus, browser, perf.
- **Size:** M.
- **Depends on:** E5-16.
- **English copy:**
  - `svg.filter_left_out` (notice): "A blur, shadow or other filter was
    left out."
  - `svg.clip_left_out` (notice): "A clipping path or mask was left out."
  - `svg.blend_left_out` (notice): "A blend mode was left out."
  - `svg.paint_left_out` (notice): "A pattern or image fill was left out."
  - `svg.marker_left_out` (notice): "An arrowhead or other marker was left
    out."
  - `svg.dash_changed` (notice): "A dash pattern was replaced by the nearest
    of solid, dashed or dotted."
  - The notice for an SVG opened (E5-25): "Shapes and groups become objects
    you can edit." Keeps: "Paths, shapes and strokes". Changes: "CSS styles
    are copied onto each object". Left out: "Scripts and links to other
    files are never loaded", "Blur, shadow and other filters", "Clipping
    paths and masks", "Pattern and image fills", "Blend modes", "Arrowheads
    and markers".

### E5-18 Keep SVG layers, gradients, images and codes

As a maker who draws in Inkscape, I want my layers, gradients and embedded
pictures to arrive as editable groups and elements, so that the design I
open looks like the one I drew.

- **Repository:** mb-studio-sdk, then mb-studio.
- **Serves:** workflow A.
- **Tasks:**
  1. Inkscape layers: a pre-pass over the XML with roxmltree (already a
     dependency of usvg) reads each `g` with `inkscape:groupmode="layer"`:
     its `inkscape:label` becomes the group's name (cut to 256 characters),
     `sodipodi:insensitive` makes it locked, and `display:none` makes it
     hidden. usvg drops `display:none` elements and the Inkscape attributes
     (Appendix C, P7), so the pre-pass shows hidden layers to usvg and marks
     their groups `visible: false`.
  2. Gradients: every shape arrives as a `path` (E5-17), so a gradient is
     read as a path's (decision 18 of the E4 stories, the schema's
     `angle`). A linear gradient becomes a v6 `linear` paint whose angle
     turns SVG's `objectBoundingBox` vector, from the left edge to the
     right, about the centre of the unit square of the box the path's
     geometry spans, with up to 32 stops; a radial one becomes a `radial`
     paint, the ellipse inscribed in that box. A gradient that v6 cannot
     place exactly (a focus off centre, a spread method, end points inside
     the box or off that turned vector) is approximated, with a notice.
  3. Embedded raster images (`data:` URLs) become image elements whose bytes
     are resources, keeping PNG, JPEG, WebP and GIF as they are (E5-11);
     a nested SVG becomes an SVG element. A skewed or mirrored image loses
     its skew or mirror, with a notice, because a v6 transform has neither.
  4. Codes: a `g` with `data-mb="qr"` or `data-mb="barcode"` anywhere in the
     tree becomes a QR code or a barcode, as today's recogniser does for a
     whole file.
  5. Named colours: Inkscape's swatches (a gradient marked as a swatch with
     `inkscape:swatch` or `osb:paint`) come back as swatches
     (`ImportedContent.swatches`, plan 5.2). Recognising cut lines by name,
     such as `CutContour`, waits for S10 and workflow D.
- **Acceptance criteria:**
  - Corpus: a three-layer Inkscape file (one hidden, one locked) opens as
    three named groups with those states; a gradient file; a file with an
    embedded JPEG keeps its bytes; an editor export with two codes in groups
    gives two editable codes.
  - The notice dialog of E5-25 lists "Inkscape layers, as groups" as kept
    for these files.
- **Test level:** unit, corpus.
- **Size:** M.
- **Depends on:** E5-17.
- **English copy:**
  - `svg.gradient_changed` (notice): "A gradient was simplified."
  - `svg.image_transform_left_out` (notice): "An image's skew or mirroring
    was left out."
  - The SVG notice's Keeps list gains "Gradients", "Inkscape layers, as
    groups" and "Embedded images"; its summary becomes "Shapes and Inkscape
    layers become groups you can edit." (U6).

### E5-19 Read SVG text as text frames

As a maker, I want text in an SVG to open as text I can edit, so that I can
change a word without redrawing the artwork.

- **Repository:** mb-studio-sdk, then mb-studio.
- **Serves:** workflow A.
- **Tasks:**
  1. Each `text` element becomes a text frame with `overflow: "no-wrap"` and
     a story; each `tspan` with its own style becomes a run. Text along a
     `textPath` becomes a frame on that path (`textFrame.path`). The reader
     takes the content, position, transform and style from the tree (usvg's
     `text` feature or the pre-pass with usvg's transforms; the PR weighs the
     `text` feature's size).
  2. The frame's width comes from laying the text out with E4's text layout;
     `text-anchor` becomes the paragraph's alignment.
  3. Faces: `ImportedContent` gains the faces its stories name but cannot
     carry (family, weight, style). The entry point resolves each, in this
     order: a face already in the design, the bundled fonts that work
     offline (`sources/fonts/bundled-fonts.ts`), then the same catalogue the
     font menu uses (`tests/browser/editor.spec.ts:2650`), which needs the
     network. Offline, or for a family none of them has, the text falls back
     to the design's default face, with a notice. How a face reaches the
     document follows E3's and E4's font decisions (W7: every outline face
     is an embedded resource).
  4. Text with a rotation per glyph, `textLength` or a vertical writing mode
     keeps its words and loses that layout, with a notice.
- **Acceptance criteria:**
  - Corpus: plain text, two styled `tspan`s, text on a circle path, text in a
    missing family, each with its expected frames, runs and notices; the
    file with a catalogue family opened offline uses the default face with
    the notice.
  - The opened text renders within the corpus tolerance of the source.
- **Test level:** unit, corpus.
- **Size:** M.
- **Depends on:** E5-17; E4's text layout.
- **English copy:**
  - `svg.font_replaced` (notice): "A font of the file is not available, so
    its text uses the design's default font."
  - `svg.text_layout_changed` (notice): "Text spacing or direction was
    simplified."
  - The SVG notice's Changes list gains "Text on a path keeps its path;
    other text keeps its font if available" (U6).

### E5-20 Export PDF through the `pdf` adapter

As a maker, I want PDF exports of a page, a batch and a La Poste selection to
go through one adapter, so that every PDF Studio writes has the same options.

- **Repository:** mb-studio.
- **Serves:** workflows A and B; labels unchanged.
- **Tasks:**
  1. `formats/adapters/pdf.ts`: `export` calls E4's `Engine.export` with
     `format: 'pdf'`, the profile, pages, records and copies. Its
     `optionsSchema` holds the prototype's options
     (`single-inspector.html:17619-17647`): Crop marks, Include bleed, Spot
     channels (Keep separate, Print as colour, Leave out), Colour (sRGB,
     Grey), and "Include the Studio design" (E4-27, E4 decision 5). That
     option is off by default and never taken from a profile; it is offered
     with settings from a `pdf` output or "This export only", not from a
     `page-print` output, whose PDF goes to system print; and it is
     disabled, with the reason "A font in this design does not allow it.",
     when E4-27's `fontEmbedding` reports a font whose usage bits are not 0
     or 8, or that sets bit 9. The options apply to a copy of the
     profile for this export only (group 2, decision 2). Its export
     contract (E5-06): label "PDF", badge `vector`, the description below;
     settings from `pdf`, `page-print` and `cut` outputs, as the prototype
     offers them (`:17847-17848`); `optionsFromProfile` maps `marks.crop`,
     `marks.bleed`, `colour.spots` and a colour space of `srgb` or `grey`,
     and leaves `mono` and `cmyk` to the profile, reported as "Black and
     white" and "CMYK"; `exportProfile` applies the options to the copy;
     the base profile is a `pdf` profile in sRGB, spots printed as colour,
     without marks; copies apply.
  2. Route through it: Export PDF (`App.svelte:388-399`); the batch PDF
     (`ui/components/BatchPanel.svelte:217-231`,
     `output/print/batch-pdf.ts:27`) and Review's
     (`google-sheets/Review.svelte:201`), keeping `exportBatchPdf`'s progress
     and cancellation (`batch-pdf.ts:16-26`). Today's batch PDF prints each
     record as many times as its quantity (`BatchPanel.svelte:222`), and
     `ExportRequest` has one `copies` for every record
     (`engine/engine.ts:291-292`). The batches move once `export` applies
     the quantity column: in E6a-04a, E3's `materialize` counts each record
     from `data.quantityField` in Rust and `copies` multiplies the count.
     Until then they keep `exportBatchPdf`, and the story's handoff line
     says so.
  3. The sheet PDF and its print window are not this story's: E6a-11 moves
     them out of `SheetPanel.svelte` (`:161-176`, `:198`) to a label sheet
     output, built through E6a-04b's imposed sheets, and E6a-13 deletes the
     panel. E6a's outputs then export through this adapter.
- **Acceptance criteria:**
  - The PDF of a design whose only output is a thermal label, exported
    with "This export only", uses the base profile (sRGB, no marks), not
    the thermal profile's mono colour space.
  - "Include the Studio design" starts off; a PDF exported without it has
    no attachment, and with it reopens through E5-22. It is not offered
    with settings from a `page-print` output, and it is disabled for a
    design with a font of `fsType` 4.
  - A thermal label's PDF has today's physical page size; once E6a-04a's
    quantity rule is in `export`, the batch PDF of `tests/batch-pdf.test.ts`
    has the same page count and sizes, quantities included.
  - Perf: a 100-page PDF exports with progress at 4x CPU throttling (X2's
    30 seconds is E4's to meet); a 1,000-record batch (X3's job limit)
    exports with rising progress, and cancelling stops it within one chunk.
  - `tests/browser/editor.spec.ts:140` (continuous PNG and PDF exports)
    passes; `:1332` (classic sheet preview and PDF export) is E6a-13's to
    rewrite.
- **Test level:** unit, browser, perf.
- **Size:** M.
- **Depends on:** E5-06; E4's vector PDF backend; for the batches,
  E6a-04a's quantity rule in `export`.
- **English copy:** the export registry text: "Every page in one file.
  Prints at exact size."; status lines unchanged ("Exported PDF.", "Exported
  {n} labels."); the option's strings are E4-27's ("Include the Studio
  design", its description and its disabled reason).

### E5-21 Read PDF pages as pictures

As a maker, I want a PDF page placed on a label as today, and a PDF opened
from Home as a design with one page per PDF page, so that a PDF is usable
before full PDF editing (E8).

- **Repository:** mb-studio-sdk, then mb-studio.
- **Serves:** labels unchanged (placing a PDF page); workflow A.
- **Tasks:**
  1. The `pdf` adapter's `import` (`raster`) calls E3's v6
     `Engine.importPdf` (`engine/engine.ts:438`) for the first page at the
     page's dpi, in grey, as `importAsset` does today
     (`formats/imports.ts:97-104`; `printer-sdk-adapter.ts:603-612` returns
     the PDF module's grey pixels as a PNG), from the Assets panel only
     (question 3).
  2. mb-studio-sdk: `PdfImportOptions` (`engine/engine.ts:324-329`) gains
     `color: 'grey' | 'rgb'`. The PDF module renders each page in colour
     with hayro and reduces it to grey (`v5/pdf_import.rs:22`, `:110`);
     with `rgb` it keeps the colour. Placing a page on a label stays grey
     (D1); opening a PDF from Home asks for colour, since a flyer's pages
     are in colour (workflow A).
  3. Its `open` (`raster`) reads the pages in colour at 300 dpi; each
     becomes a page of the source's size holding one image. Three budgets
     bound it:
     - Each call. The module refuses a call past its budgets
       (`v5/limits.rs:41-53` at `16d268b`: 100 pages, 400 million pixels
       and 128 MB of output, the output counted at one byte per grey pixel,
       `v5/pdf_import.rs:105-108`), which E3's v6 `importPdf` keeps unless
       E3 sets its own; with `rgb`, task 2 counts four bytes per pixel. An
       A4 page at 300 dpi is 2,480 by 3,508 pixels, 34.8 MB in colour, so
       one call holds three. The adapter therefore reads the pages in calls
       of a few pages each (`PdfImportOptions.pages`), sized from each
       page's box so that every call stays within the budget, and encodes
       and stores each call's pages before the next call, so the worker
       holds one call's pages at a time.
     - Each page. A page whose picture at 300 dpi would pass the renderer's
       25,000,000 pixels per resource (`v5/limits.rs:47`, or E4's limit) is
       read at the highest resolution that fits, with
       `format.pdf_resolution_lowered`: an A2 page at about 254 dpi, an A0
       poster at about 127.
     - The whole file, by X3: at most 200 pages and 1,000 resources, and the
       encoded pictures within the package's 500 MB
       (`schema/studio-package.md:192-200`), each within 50 MB. Page 201,
       or the page that would pass 500 MB, ends the open with
       `format.pdf_pages_limited`, keeping the pages before it.
     Progress reports pages done, and cancelling stops after the current
     call.
  4. Encrypted, broken and empty PDFs are refused with the engine's existing
     codes (`pdf.encrypted`, `pdf.invalid`, `pdf.empty`, `pdf.too_large`).
  5. The fidelity is `raster` until E8 makes PDF pages editable.
- **Acceptance criteria:**
  - `tests/browser/editor.spec.ts:1295` ('offline WASM exports PNG/PDF and
    imports the first PDF page') passes through the adapter.
  - A 200-page A4 PDF of text opens all 200 pages at 300 dpi in colour, in
    calls of at most three pages, each within the per-call budget (a unit
    test of the call plan); a 250-page one opens 200 with
    `format.pdf_pages_limited`; a PDF of photo pages whose pictures would
    pass 500 MB opens the pages before that, with the same notice; an A0
    page opens within 25,000,000 pixels with
    `format.pdf_resolution_lowered`; a page opened from Home is in colour,
    a page placed from the Assets panel grey.
  - Perf: a 100-page PDF opens with progress shown; the PR records the time
    and the worker's peak memory in Chromium and Safari. X2 sets no target
    for opening a PDF, only for exporting one (E5-20).
  - The PDF module still loads only in the worker, on the first PDF (E2-38).
- **Test level:** unit, contract, browser, perf.
- **Size:** M.
- **Depends on:** E5-06; E3's v6 `Engine.importPdf`.
- **English copy:**
  - `format.pdf_pages_limited` (notice): "Only the first {n} pages were
    opened." The count is Studio's own limit, not a value from the file.
  - `format.pdf_resolution_lowered` (notice): "Some pages were opened at a
    lower resolution, because they are larger than Studio draws at
    300 dpi."
  - The PDF notice (E5-25): "Each PDF page becomes a page, as a picture."
    Keeps: "Page sizes, one Studio page per PDF page". Changes: "Text and
    shapes become pictures at 300 dpi".

### E5-22 Reopen a Studio PDF from its embedded package

As a maker, I want a PDF that Studio wrote to reopen as the editable design,
so that I can send one file and still change it later.

- **Repository:** mb-studio-sdk, then mb-studio.
- **Serves:** workflow A.
- **Tasks:**
  1. mb-studio-sdk: the PDF module finds the package through the
     catalogue's `EmbeddedFiles` name tree: the embedded file whose
     `/Subtype` is the package's media type
     (`application/vnd.makersbrain.studio+zip`) and whose name ends in
     `.mbs`, which E4's backend attaches (plan 3.2; spike S4 attached
     `spring-workshop.mbs` and read it back byte for byte,
     `docs/spikes/s4-pdf-backend.md:82`). `AFRelationship /Source` is not
     required: krilla 0.8.2 writes `/AF` and `AFRelationship` only for PDF
     2.0 or PDF/A-3 (`configure/version.rs:96-101`,
     `configure/validate.rs:281-283`, `interchange/embed.rs:122-124`), and
     S4's table shows them only for pdf-writer, while it always puts the
     file in the name tree (`serialize.rs:345-355`) and writes the
     `/Subtype` when given a media type (`embed.rs:81-82`), which E4's
     backend must give.
     hayro-syntax 0.7.2 has the keys (`object/dict.rs:374`, `:562`) and the
     cross-reference table (`pdf.rs:100`) but no reader for attachments, so
     the story writes one, bounded by X3's 500 MB package limit. It is
     reached as a new worker method, `Engine.readPdfPackage`, which returns
     the package's bytes or nothing.
  2. The `pdf` adapter's `open` asks first; with a package it opens it
     through E3's package reader (`editable`), else it reads the pages as
     pictures (E5-21).
  3. A package whose design does not validate gives the package's own codes
     and falls back to the pictures, with a notice.
- **Acceptance criteria:**
  - A PDF exported with "Include the Studio design" reopens to the same
    document value and blobs as the `.mbs` it carries, for E4's PDF 1.7
    output without `/AF` as well as for a PDF/A-3 one.
  - A PDF with an unrelated attachment opens as pictures; a PDF whose
    attachment is a zip bomb is refused by the package reader's limits.
  - `docs/engine-api.md` and `engine/engine.ts` gain the method.
- **Test level:** unit, corpus.
- **Size:** M.
- **Depends on:** E5-21, E5-08; E4's vector PDF backend attaching the package;
  E3's package reader.
- **English copy:**
  - `format.pdf_package_unreadable` (notice): "The Studio design inside the
    PDF cannot be opened, so its pages open as pictures."
  - The PDF notice with the design (E5-25): "This PDF holds its Studio
    design, which opens editable."

### E5-23 Accept Illustrator files through their PDF content

As a maker whose logo was drawn in Illustrator, I want an `.ai` file to open
and place as its PDF pages do, so that I do not have to convert it first.

- **Repository:** mb-studio.
- **Serves:** workflow A (question 4).
- **Tasks:**
  1. `formats/adapters/ai.ts` (`raster`, open and import): an Illustrator
     file saved with PDF compatibility, Illustrator's default, is a PDF
     whose Illustrator data is a private part the PDF reader ignores. The
     adapter matches the `.ai` extension and the media types
     `application/illustrator` and `application/postscript` whose first
     bytes are `%PDF-`, and reads it with the `pdf` adapter's code: `open`
     gives one picture page per PDF page, and `import` from the Assets
     panel places the first page as a picture, as E5-21 does for a PDF.
     A Studio package is never looked for.
  2. A PostScript-based `.ai` (first bytes `%!PS-Adobe`, before Illustrator
     9) is refused with `format.ai_no_pdf`. A file saved without PDF
     compatibility starts with `%PDF-` but its page holds only
     Illustrator's own message saying so; the notice always says what the
     file needs.
  3. The fidelity is `raster` until E8 reads PDF content as objects; U6's
     badge for AI ("Editable") becomes "Picture" in 1.0 (question 4).
- **Acceptance criteria:**
  - Corpus: an `.ai` built by a script as a PDF with an Illustrator private
    part (`/PieceInfo /Illustrator`), because a real Illustrator file cannot
    be held for licence reasons, opens as its pages; a PostScript `.ai` is
    refused with `format.ai_no_pdf`.
  - Manual: an Illustrator file with two artboards opens as two pages
    (recorded in the PR, with the Illustrator version).
- **Test level:** unit, corpus, manual.
- **Size:** S.
- **Depends on:** E5-21.
- **English copy:**
  - `format.ai_no_pdf`: "This Illustrator file has no PDF content. Save it
    again in Illustrator with Create PDF Compatible File."
  - The notice (E5-25): "Opened through its PDF content, as pictures."
    Keeps: "Artwork saved with PDF compatibility". Changes: "Artboards
    become pages", "Artwork becomes pictures at 300 dpi". Left out:
    "Illustrator-only effects, appearances and symbols as live objects".
    Hint (question 4): "For editable artwork, save an SVG from Illustrator
    and open it."

### E5-24 Move La Poste to the `laposte` adapter

As a maker who prints postage, I want the La Poste panel to work as today
through its adapter, so that it uses the registry like every other file.

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:**
  1. `formats/adapters/laposte.ts` (`raster`, open, `explicit`), as
     `format-adapter.ts:46-56` recommends: the panel keeps the first step and
     the selection (`ui/components/LaPostePanel.svelte:28-43`), calling E3's
     v6 `Engine.importLaPoste` for the stamps and their previews; it then
     calls the adapter's `open` with
     `settings: { format, stamps: [{ sourcePage, slot }] }` and hands the
     result to the `pdf` export or to the printer, never to the editor.
  2. `inspectLaPosteSheet` and `selectedDocuments`
     (`output/laposte/workflow.ts:13-39`) move into the adapter; the PDF
     download (`LaPostePanel.svelte:51-55`) goes through the `pdf` adapter.
- **Acceptance criteria:**
  - `tests/browser/downloads.spec.ts:64` ('La Poste download preserves the
    SDK PDF bytes and filename') is rewritten for the panel's new props,
    because it drives the panel's calls that move, and still checks the
    same bytes and file name.
  - The registry never matches `laposte` for a dropped or opened PDF.
- **Test level:** unit, browser.
- **Size:** S.
- **Depends on:** E5-20; E3's v6 `Engine.importLaPoste`.
- **English copy:** unchanged ("Found {n} occupied stamps.", "Choose A4
  PDF").

### E5-25 Show the import notice

As a maker, I want to see what a file keeps, changes and leaves out before
it becomes part of my design, so that I choose how to bring it in.

- **Repository:** mb-studio.
- **Serves:** workflow A.
- **Tasks:**
  1. Content adapters declare their notice copy, an addition to
     `ContentAdapterInfo`: a summary, what stays editable, what changes, what
     is left out, whether it can be placed, and, for each notice code it
     returns, whether it belongs to Changes or Is left out.
  2. `ui/components/ImportNotice.svelte`: the U6 dialog
     (`single-inspector.html:18160-18198`). The registry reads the file
     first, so the dialog shows the real notices, each code once with its
     count when above one; nothing enters the document until the user
     chooses. Cancel discards the result.
  3. When it shows: a file opened as a new design, except a Studio file
     (`mbs`, `mbs-json`) that returns no notice, so that opening a design
     stays one step; a file in the editor whose adapter can open and place
     it (SVG), with the choice "How to bring it in"; any import that
     returns notices or arrives below its adapter's fidelity. An image or
     font placed in the editor that arrives whole goes in without the
     dialog, as today (question 6).
  4. X4: focus moves to the dialog and back to the control that opened it;
     Escape cancels; the badge and the lists have names for screen readers.
  5. Each content adapter's story adds its copy and a browser check of its
     notice; this story tests the dialog with an adapter written for the
     test.
- **Acceptance criteria:**
  - Browser, with the test adapter, which opens, places and returns notices:
    opening its file from Home shows the dialog with the notices counted;
    placing it in the editor offers both choices; Cancel leaves the document
    unchanged.
  - Unit: the rule of task 3, including that an image or font placed whole
    and a `.mbs` opened without notices show no dialog, and that a `.mbs`
    whose package returns a notice does.
  - The dialog fits and works by keyboard at the phone and tablet sizes of
    `tests/browser/viewports.spec.ts`.
- **Test level:** unit, browser.
- **Size:** M.
- **Depends on:** E5-06.
- **English copy** (U6):
  - Title: "Open {file}" or "Place {file}". Badges: "Editable", "Placed",
    and "Picture" for a `raster` read.
  - Sections: "Stays editable", "Changes", "Is left out". Choice: "How to
    bring it in", "Open as a new design", "Place on this page".
  - Placed: "Placed on this page as one graphic. Its contents are not edited
    one by one."
  - Footer: "Nothing is uploaded. The file is read in this browser."
    Buttons: "Cancel", "Open", "Place".
  - Each format's lines come with the story that makes them true, so the
    dialog never promises what the reader does not yet do: images (E5-12),
    SVG (E5-16 and E5-17, growing with E5-18 and E5-19), PDF (E5-21 and
    E5-22), Illustrator (E5-23) and PowerPoint (E5-27, as question 7
    amends U6's copy). U6's SVG copy, which promises gradients, layers and
    text, is complete once E5-19 has landed.
  - Image, when converted: "Placed on this page as an image." with the
    notice.

### E5-26 Open and place dropped files

As a maker, I want to drop a file on Home to open it and on the page to
place it, so that I do not have to find the right button.

- **Repository:** mb-studio.
- **Serves:** workflow A; labels unchanged.
- **Tasks:**
  1. The page view accepts files from the system. Today it takes only drags
     from inside Studio, from the Assets panel and the chooser
     (`ui/canvas/PageView.svelte:28-43`, `:58-59`), and nothing in the package
     or the PWA reads `dataTransfer.files` (Appendix C, P6).
  2. A file dropped on the page is placed at the drop point through the
     registry's `import`; a file that only opens there (PDF, Illustrator,
     PowerPoint) shows the notice with Open only. Several files are placed
     one after another.
  3. Home accepts a dropped file and opens it as a new design, an image as
     one page of its size (E5-12); Home's Open a file
     (`apps/pwa/src/home/StudioHome.svelte:328-330`) and the File menu's
     Upload (`App.svelte:652`) take the registry's open types
     (`accept('open')`, `pickerTypes('open')`), and the Assets panel its
     import types.
  4. Labels of today's buttons do not change (E7-20 renames the menus).
- **Acceptance criteria:**
  - Browser: dropping a PNG places it at the pointer; dropping an SVG shows
    the notice with both choices; dropping a `.mbs.json` on Home opens it
    without a dialog; dropping a PNG on Home shows the image notice and
    opens a design with one page the size of the image; dropping a file no
    adapter takes shows `format.unknown_file`.
  - Dragging from the Assets panel and the chooser works as before.
- **Test level:** browser.
- **Size:** M.
- **Depends on:** E5-25, E5-08, E5-12, E5-15.
- **English copy:** a hint on the page while a file is dragged over it:
  "Drop to place on this page"; on Home: "Drop a file to open it".

### E5-27 Open PowerPoint slides as pages

As a maker who designs in Canva, I want a PowerPoint file to open as a
design with one page per slide, so that I can finish and print it in
Studio.

- **Repository:** mb-studio.
- **Serves:** workflow A.
- **Tasks:**
  1. `formats/adapters/pptx.ts` (`editable`, open; not placed, U6 decision
     6) runs in `formats/workers/pptx.ts` (E5-07). It ports
     `tools/pptx-to-label/pptx_to_label.py` (514 lines, Python with Pillow;
     Appendix B), reading the zip with fflate and the XML with saxes, as
     the XLSX reader does (`data/workers/excel.ts:2-3`).
  2. X6: at most 4,096 zip entries (as `excel.ts:16`), each inflating to at
     most 100 times its compressed size and all to at most 500 MB (the
     package rules of `schema/studio-package.md:192-200`), no DOCTYPE in any
     part (as `excel.ts:46`), at most 200 slides (X3) and 50 MB per media
     file. The v6 document limits apply to the result: 10,000 elements on
     all pages together and 1,000 resources (`schema/studio-v6.md:181-182`).
     A file past the zip limits or with a DOCTYPE is refused
     (`pptx.invalid`). A file past the slide, element or resource limits
     opens the slides that fit, counted from the slides' XML before any
     picture is decoded, with `pptx.slides_limited`.
  3. Slides: the slide size becomes the page size; text boxes become text
     frames with their styled runs (face, size, colour, italic, underline,
     letter spacing, as the tool carries them); pictures become images whose
     `srcRect` crop becomes the v6 `crop`, so they keep their own bytes where
     the tool re-encodes them; lines, rectangles and ellipses become shapes;
     theme colours become swatches; the slide background becomes a full-page
     rectangle.
  4. What it cannot carry yet is a notice, with the tool's report as the
     list (Appendix B): E5-28 carries embedded fonts, custom and preset
     shapes, gradients, flips and group transforms. Three report items stay
     notices after E5-28 too, each with its code below: flipped text boxes,
     drawn unflipped (`pptx_to_label.py:366`), tiled picture fills, drawn
     once and stretched (`:252`), and backgrounds that name a theme style
     (`:475`).
- **Acceptance criteria:**
  - Corpus: three Canva exports made for the corpus from material Studio may
    publish (a card, a flyer, a multi-slide file), each opening with the
    pages, frames, images and swatches recorded for it. The PR compares each
    with the output of `pptx_to_label.py` on the same file, the
    `<stem>.model.json` editor models it writes (`:500-501`; the README's
    command), page by page: sizes, frames and their runs, images and their
    crops, shapes. `save.mts` and `sdk-check.cjs` are gone by then (E3
    removes them with the v5 editor).
  - A zip bomb, a part with a DOCTYPE, a 201-slide file and a file past
    10,000 elements are refused or limited with their codes.
  - The worker runs in Chromium, Firefox and WebKit.
- **Test level:** unit, corpus, browser.
- **Size:** L.
- **Depends on:** E5-07, E5-25; E3's v6 document in the editor.
- **English copy:**
  - `pptx.invalid`: "The PowerPoint file cannot be read."
  - `pptx.slides_limited` (notice): "Only the first {n} slides were opened,
    because the file is larger than a design holds." The count is Studio's,
    not a value from the file.
  - `pptx.element_left_out` (notice): "A table, chart, video or other object
    that Studio does not read was left out."
  - `pptx.text_flip_left_out` (notice): "A flipped text box is shown
    unflipped."
  - `pptx.tile_changed` (notice): "A tiled picture fill is drawn once,
    stretched to its shape."
  - `pptx.background_left_out` (notice): "A slide background taken from the
    theme was left out."
  - `pptx.numbering_left_out` (notice): "Automatic numbering was left out."
  - `pptx.clip_left_out` (notice): "A picture's clipping shape was left out,
    so the picture shows as its box."
  - The `pptx.*` codes are registered in `formats/format-errors.ts`
    (E5-06).

### E5-28 Carry PowerPoint fonts, shapes and pictures in full

As a maker, I want my slides' embedded fonts, custom shapes and effects to
arrive too, so that the design looks as it did in Canva.

- **Repository:** mb-studio.
- **Serves:** workflow A.
- **Tasks:**
  1. Embedded fonts: the EOT wrapper is removed as the tool does
     (`eot_to_sfnt`, `pptx_to_label.py:63-70`), and MicroType Express
     compression is refused for that face, with a notice. X5 still applies at
     export (E4).
  2. Custom geometry becomes paths; preset shapes that v6 has become those
     kinds, others paths where the preset is simple, else rectangles with a
     notice (`:451`).
  3. Gradient fills become v6 gradients, which the tool skipped (`:437`),
     each in the reading of the element type it lands on (decision 18 of
     the E4 stories, the schema's `angle`): CSS's for a rectangle or an
     ellipse, a path's for a path. One that v6 cannot place exactly is
     approximated.
  4. Flipped pictures: v6 has no flip, so the picture is mirrored into new
     PNG or JPEG bytes in the worker (`OffscreenCanvas`), as the tool does
     with Pillow (`crop_png`, `:166-183`); an `svgBlip` becomes an SVG
     element, flipped and cropped by wrapping as the tool does (`wrap_svg`,
     `:186-207`).
  5. Group transforms are applied to their children; group rotation and flip,
     which the tool ignores (`:392`), are baked into the children's
     geometry.
  6. Delete `tools/pptx-to-label/` (E1, Appendix A: "until the E5 port"):
     by then `pptx_to_label.py` and its README, since E3 removed `save.mts`
     and `sdk-check.cjs` with the v5 editor. Remove its mention in any
     guide.
- **Acceptance criteria:**
  - Corpus: the E5-27 files open with fewer notices, as recorded; a file
    with a MicroType Express font opens without that face, with the notice.
  - `tools/pptx-to-label/` is gone, and nothing refers to it.
- **Test level:** unit, corpus.
- **Size:** L.
- **Depends on:** E5-27.
- **English copy:**
  - `pptx.font_left_out` (notice): "An embedded font uses a compression
    Studio cannot read, so its text uses the design's default font."
  - `pptx.shape_changed` (notice): "A shape Studio does not draw was
    replaced by a rectangle."
  - `pptx.numbering_left_out` and `pptx.clip_left_out` stay as E5-27
    defines them.

### E5-29 Remove the old paths

As the Studio developer, I want the functions the adapters replaced removed,
so that there is one way in and one way out for each format.

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:**
  1. Delete the internal code no caller uses any more: `toPng`
     (`formats/imports.ts:27-47`), and the `importFirstPdfPage`,
     `exportPng` and `exportPdf` paths of `engine/printer-sdk-adapter.ts`
     that E3 and E4 have not removed.
  2. The root re-exports `formats/files.ts` and `imports.ts` whole
     (`src/index.ts:12`, `:37`) and keeps every export until a major release
     (`VERSIONING.md:4-5`; `tests/root-exports.test.ts:10`), and E3's v6
     major release comes before E5. So `importAsset`, `importFont`,
     `fontMimeType`, `ditherImage`, `openDocument`, `saveDocument`,
     `parseDocument`, `parseDocumentStrict`, `serializeDocument` and
     `labelFileTypes` stay root exports: each becomes a thin wrapper over
     its adapter (or E5-08's `pickFile` and `saveFile`), marked
     `@deprecated` with what to use instead; `ditherImage` keeps its code,
     which no adapter needs. They are removed in the next major release
     (question 9). The recogniser's exports (`parseSvgPathData`,
     `editablePathFromSvg`, `importedSvgElementFromSvg`) stay, because the
     `svg` adapter uses them.
  3. `output/print/current-label.ts:53` turns its rotated PNG back into a
     resource with `importAsset`; it uses the `image` adapter, unless E6a
     has replaced it with `Engine.renderPage` (plan 5.2 counts it as output).
  4. The sheet path (`exportSheetPdf`, `SheetPanel.svelte`) is not this
     story's: E6a-11 moves it to a label sheet output through E6a-04b, and
     E6a-13 deletes it.
  5. A `CHANGELOG.md` entry lists the deprecated exports and their
     replacements.
- **Acceptance criteria:**
  - Nothing in `packages/studio-editor/src` or `apps/` calls a deprecated
    name except its wrapper (a lint rule); each wrapper gives its adapter's
    result (a unit test per wrapper); `tests/fixtures/root-exports.json` is
    unchanged; `npm run test:package` passes.
- **Test level:** unit, package.
- **Size:** S.
- **Depends on:** E5-08 to E5-28.
- **English copy:** none.

### E5-30 Export cut files (release 1.1)

As a maker who cuts stickers, I want the paths on cut, score and engrave
layers exported as SVG or DXF, so that my cutter's software can read them.

- **Repository:** mb-studio-sdk, then mb-studio.
- **Serves:** workflow D (release 1.1).
- **Tasks:**
  1. mb-studio-sdk: `backend/cut` (plan 3.2), reached as `Engine.export`
     with `format: 'cut'` (`engine/engine.ts:284`): from the scene, the
     outlines of everything painted with a swatch whose spot role is `cut`,
     `score`, `perforation` or `engrave`, one layer per role, as SVG with
     named groups or as DXF R12 polylines with curves flattened to a set
     tolerance.
  2. `formats/adapters/cut.ts` (export only), hidden in 1.0 like every
     cutter output (U6 decision 4) and offered once E6b's cutter outputs
     ship. Its export contract (E5-06): label "Cut file (SVG, DXF)", badge
     `vector`, the description below (`single-inspector.html:17761-17768`),
     settings from `cut` outputs, no copies.
  3. The file conventions (layer names, units, registration marks) follow
     what S10 finds for the chosen cutters.
- **Acceptance criteria:**
  - A sticker fixture exports a cut file the S10 cutter software opens at
    exact size (manual, recorded in the PR), and the DXF passes a DXF reader
    in CI.
  - The adapter is absent from `exporters()` in a 1.0 build.
- **Test level:** unit, manual.
- **Size:** L.
- **Depends on:** S10; E6b's cutter outputs; E4's scene. Not before release
  1.1 (D3, plan 6.2, U6 decision 4).
- **English copy:** the export registry text: "Paths on cut, score and
  engrave layers."

### E5-31 Load the printer module when a design first needs it

As a maker who designs a flyer, I want Studio to start without the label
printer module, so that a design no label printer prints opens without
loading it.

- **Repository:** mb-studio.
- **Serves:** workflows A and B; labels unchanged.
- **Tasks:**
  1. Today both modules load when the app starts (E2-34; the comment of
     `apps/pwa/src/app/printer-sdk.ts:86-87`): `start` calls `ensureSdk`
     (`apps/pwa/src/app/create-app.svelte.ts:284`), which loads the SDK and
     reads `printerDefinitions()` at once (`:78-89`), and the engine worker
     starts the printer module before the Studio module
     (`engine/worker-sdk.ts:601-611`, `startPrinters` at `:542-566`).
  2. The worker starts the printer module on the page's first request for
     it, and the page asks on the first of: a document whose output profile
     is a thermal label (E3's profiles), the printer view, a print, the
     printer model menu (`App.svelte:726`), Home's New label section, whose
     stock list reads the printers' presets (`loadStock`, `App.svelte:621`,
     called each time the section opens,
     `apps/pwa/src/home/StudioHome.svelte:103-112`), or a thermal PNG export
     (E5-13). A print or printer call made
     sooner waits for the module, as a print that comes before the module is
     warm waits today (`worker-sdk.ts:614-618`). A worker that stops and is
     replaced (E2-32) starts the printer module again only once it has been
     asked for.
  3. Until the module loads, the footer's build title
     (`App.svelte:798`) says the printer build is not loaded, and the status
     line keeps "Loading printer SDK…" for the load when it happens.
  4. The comment in `printer-sdk.ts` and E2's Appendix D, P15, say what
     loads when.
- **Acceptance criteria:**
  - Browser: a design with a print profile opened from Home posts no
    `printer-module` message from the worker (recorded as
    `tests/browser/engine-worker.spec.ts:511-536` records them); opening a
    thermal label then posts it once, and the printer model menu lists the
    printers as before. Opening Home's New label section loads the module
    once, however often it is opened, and lists the stock as before.
  - `engine-worker.spec.ts`, the specs that print, and the
    `chromium-module-withheld` project (`playwright.config.ts:36-40`) pass;
    that spec's check that the worker posts the printer module at start
    changes to a check on the first thermal label.
  - Perf: at 4x CPU throttling, median of at least 5 runs, loading the
    module later adds no page task over 16 ms, the bound E2-34 and E2-45a
    set and met (E2-34: the printers-only module compiles in 14.5 ms and is
    ready in 30.2 ms, S3; E2-45a: each printer start task on the page at
    most 16 ms, and the longest task of a 1,000-label print 16 ms). The PR
    records the time from opening a label to its printer list, before and
    after.
- **Test level:** browser, perf.
- **Size:** M.
- **Depends on:** E3's output profiles in the editor (question 5).
- **English copy:** the footer's title: "Printer SDK: not loaded yet".

## Summary

| Story | Title | Repository | Size | Depends on |
| --- | --- | --- | --- | --- |
| E5-01 | Register each element kind's model | mb-studio | M | E3 |
| E5-02 | Register each kind's commands | mb-studio | M | E5-01 |
| E5-03 | Draw each element through its kind's view | mb-studio | M | E5-01 |
| E5-04 | Register each kind's inspector sections | mb-studio | M | E5-01 |
| E5-05 | Register the tools apart from the kinds | mb-studio | L | E5-01, E5-02 |
| E5-06 | Build the format registry | mb-studio | M | none |
| E5-07 | Run worker adapters through a page-side stub | mb-studio | M | E5-06 |
| E5-08 | Open and save Studio files through the `mbs-json` and `mbs` adapters | mb-studio | M | E5-06, E3 |
| E5-09 | Route Drive and Sheets through the registry | mb-studio | M | E5-08 |
| E5-10 | Import fonts through the `font` adapter | mb-studio | S | E5-06, E3 |
| E5-11 | Accept WebP and GIF images in v6 and in the renderer | mb-studio-sdk, mb-studio | L | E4, E3 |
| E5-12 | Place images with their original bytes | mb-studio | M | E5-06, E5-11, E3 |
| E5-13 | Export PNG at a chosen resolution | mb-studio | M | E5-06, E4, E3 |
| E5-14 | Export JPEG and WebP | mb-studio | S | E5-13 |
| E5-15 | Place and export SVG through the `svg` adapter | mb-studio (mb-studio-sdk) | M | E5-06, E4, E3 |
| E5-16 | Read SVG files safely in the engine | mb-studio-sdk, mb-studio | L | E5-15 |
| E5-17 | Turn the SVG tree into editable shapes and groups | mb-studio-sdk, mb-studio | M | E5-16 |
| E5-18 | Keep SVG layers, gradients, images and codes | mb-studio-sdk, mb-studio | M | E5-17 |
| E5-19 | Read SVG text as text frames | mb-studio-sdk, mb-studio | M | E5-17, E4 |
| E5-20 | Export PDF through the `pdf` adapter | mb-studio | M | E5-06, E4, E6a-04a |
| E5-21 | Read PDF pages as pictures | mb-studio-sdk, mb-studio | M | E5-06, E3 |
| E5-22 | Reopen a Studio PDF from its embedded package | mb-studio-sdk, mb-studio | M | E5-21, E5-08, E4, E3 |
| E5-23 | Accept Illustrator files through their PDF content | mb-studio | S | E5-21 |
| E5-24 | Move La Poste to the `laposte` adapter | mb-studio | S | E5-20, E3 |
| E5-25 | Show the import notice | mb-studio | M | E5-06 |
| E5-26 | Open and place dropped files | mb-studio | M | E5-25, E5-08, E5-12, E5-15 |
| E5-27 | Open PowerPoint slides as pages | mb-studio | L | E5-07, E5-25, E3 |
| E5-28 | Carry PowerPoint fonts, shapes and pictures in full | mb-studio | L | E5-27 |
| E5-29 | Remove the old paths | mb-studio | S | E5-08 to E5-28 |
| E5-30 | Export cut files (release 1.1) | mb-studio-sdk, mb-studio | L | S10, E6b, E4 |
| E5-31 | Load the printer module when a design first needs it | mb-studio | M | E3 |

"E3" and "E4" stand for the deliverables in the table under "Order".
E5-20 waits for E6a-04a only for the batch PDFs' quantities.

| Size | Stories | Count |
| --- | --- | --- |
| S | E5-10, E5-14, E5-23, E5-24, E5-29 | 5 |
| M | E5-01, E5-02, E5-03, E5-04, E5-06, E5-07, E5-08, E5-09, E5-12, E5-13, E5-15, E5-17, E5-18, E5-19, E5-20, E5-21, E5-22, E5-25, E5-26, E5-31 | 20 |
| L | E5-05, E5-11, E5-16, E5-27, E5-28, E5-30 | 6 |

That is 31 stories, about 37 to 63 developer days, counted as in E0, E1 and
E2 (S as one day, M as one to two, L as two to three). Release 1.0 needs 30
of them, about 35 to 60 days; E5-30 is release 1.1. Eight stories change
mb-studio-sdk and need two linked issues and two PRs (E5-11, E5-16, E5-17,
E5-18, E5-19, E5-21, E5-22, E5-30), and E5-15 may need them too. The
longest chain is the SVG chain, E5-06, E5-15, E5-16, E5-17, E5-18 or
E5-19, and E5-29 (1 S, 4 M, 1 L), about 7 to 12 days, which waits for E4's
SVG backend; the PowerPoint chain, E5-06, E5-25 (or E5-07), E5-27, E5-28
and E5-29 (1 S, 2 M, 2 L), about 7 to 11 days, waits only for E3's v6
document. With four agents the other tracks fit beside them, so E5 takes
about three weeks once E3 and E4 have delivered what each track needs.

## Appendix A: today's paths and their adapters

Every way a file comes in or goes out of the editor at `68cbc74`, with the
adapter and story that take it over. `App.svelte` is `apps/pwa/src/App.svelte`;
`google-drive/` and `google-sheets/` are in `apps/pwa/src/integrations/`;
other paths not starting with `apps/` or `tools/` are in
`packages/studio-editor/src/`.

| Today | Adapter | Story |
| --- | --- | --- |
| Export JSON, Export JSON with records (`App.svelte:307-318`, `:645`, `:657-658`, `:784-785`), which E3 renames Export flat JSON | `mbs-json` export | E5-08 |
| Upload (`App.svelte:652`), Home's Open a file and its picker (`apps/pwa/src/home/StudioHome.svelte:130-136`, `:328-330`), the open and save service (`apps/pwa/src/app/document-files.ts:17-22`) | `mbs-json`, `mbs`; pickers through `pickFile` and `saveFile` | E5-08 |
| `serializeDocument`, `parseDocument`, `parseDocumentStrict`, `openDocument`, `saveDocument`, `labelFileTypes` (`formats/files.ts:15-38`, `:54-89`) | `mbs-json`; the picker and save-in-place code to `formats/file-pickers.ts` | E5-08; deprecated wrappers in E5-29 |
| Templates from asset sources (`templateDocument`, `sources/asset-insert.ts:141`) | `mbs-json` open | E5-08 |
| The zip package: nothing reads or writes it before E3 | `mbs` | E5-08 |
| Drive open, Open with and library reads (`google-drive/session.svelte.ts:163-170`, `:187`, `:235`); Drive save (`:292`) and size check (`google-drive/assets.ts:200-202`); the Picker's label types (`google-drive/google.ts:159`) | `mbs-json`, `mbs` (a `.mbs` through E3's ranged reader) | E5-09 |
| Sheets templates, which stay flat (C3): Drive's template pick (`pickTemplate`, `google-drive/session.svelte.ts:142-152`), the Sheets template file (`google-sheets/templates.ts:12`), Review's template input (`google-sheets/Review.svelte:472`), the template picker's file input (`google-sheets/TemplatePicker.svelte:103`) | `mbs-json` only; a package is refused | E5-09 |
| `importFont` (`formats/imports.ts:330`) from the Assets panel, the catalogue and bundled fonts (`sources/asset-placement.ts:92`, `:132`, `:163`, `:207`), the browser library (`sources/browser.ts:113`), the bundled fonts loader (`sources/fonts/bundled-fonts.ts:81`), installed and catalogue fonts (`sources/fonts/fonts.ts:152`, `:187`), asset sources (`sources/external.ts:75`, `:100`), Drive's assets, asset source and browser (`google-drive/assets.ts:256`, `asset-source.ts:129`, `DriveBrowser.svelte:76`), the test asset sources (`apps/pwa/src/testing/fake-asset-sources.ts:56`); `fontMimeType`'s sniffing callers (`sources/asset-placement.ts:89`, `:129`, `sources/external.ts:97`, `google-drive/assets.ts:171`) | `font` | E5-10; deprecated wrappers in E5-29 |
| `importAsset` for PNG, JPEG, WebP, GIF, BMP and AVIF from the Assets panel (`sources/asset-placement.ts:198`), the chooser (`:136`), asset sources (`sources/external.ts:107`), Drive's logo, assets and browser (`google-drive/session.svelte.ts:398`, `asset-source.ts:134`, `assets.ts:280`, `DriveBrowser.svelte:77`) | `image` import | E5-12; a deprecated wrapper in E5-29 |
| none: an image opened from Home | `image` open | E5-12 |
| The same calls for SVG, with the recogniser (`formats/imports.ts:105-111`, `:262-314`) | `svg` import, always placed | E5-15; the safe reader E5-16 |
| none: an SVG opened from Home | `svg` open | E5-16, editable from E5-17 to E5-19 |
| Export SVG (`App.svelte:400-409`, `formats/svg-export.ts:17`) | `svg` export | E5-15 |
| Export PNG (`App.svelte:388-399`, `engine/printer-sdk-adapter.ts:538`) | `png` | E5-13 |
| Export print PNG (`App.svelte:411-420`, `ui/canvas/print-image.ts:35`) | `png` with Settings from the print profile, bleed included; E7-15 removes the button | E5-13 |
| none | `jpeg`, `webp` | E5-14 |
| Export PDF (`App.svelte:388-399`, `engine/printer-sdk-adapter.ts:542`) | `pdf` export | E5-20 |
| Batch PDF (`ui/components/BatchPanel.svelte:217-231`, `output/print/batch-pdf.ts:27`), Review's batch PDF (`google-sheets/Review.svelte:201`) | `pdf` export with records, quantities and copies | E5-20, once E6a-04a's `export` applies the quantity column |
| Sheet PDF and its print window (`ui/components/SheetPanel.svelte:161-176`, `:198`) | a label sheet output (E6a), built through `Engine.export` | E6a-11, through E6a-04b; E6a-13 deletes the panel |
| La Poste PDF download (`ui/components/LaPostePanel.svelte:51-55`, `output/laposte/workflow.ts:40-42`) | `pdf` export | E5-24 |
| A PDF from the Assets panel (`formats/imports.ts:97-104`, `engine/printer-sdk-adapter.ts:603`) | `pdf` import, `raster` | E5-21 |
| none: a PDF opened from Home | `pdf` open: pictures, or the embedded design | E5-21, E5-22 |
| La Poste inspection and selection (`output/laposte/workflow.ts:13-39`, `ui/components/LaPostePanel.svelte:28-43`) | `laposte` open | E5-24 |
| `tools/pptx-to-label/` (a development tool, not shipped) | `pptx` open | E5-27, E5-28 |
| none | `cut` export (1.1) | E5-30 |
| Printing's PNG and its re-import (`output/print/current-label.ts:42-53`, `google-sheets/thermal.ts:59`, `:78`), the data mapping preview (`ui/data/DataMapping.svelte:86`), the print serialisations | none: output | E5-29 moves `current-label.ts:53` to the `image` adapter if output still needs it |
| Data files (CSV, XLSX, SQLite, Parquet, JSON, Sheets) | none: the `data` layer | none |
| The data sheet's CSV download of the records (`ui/components/DataSheet.svelte:116-125`) | none: it writes records, not a design, so it stays with the `data` layer | none |
| `.mb-assets` collections and `.mb-link.json` files | none: the `sources` layer | none |

## Appendix B: the PowerPoint port

The task asked what "the PPTX port" of plan 8, phase 5, refers to. It is
`tools/pptx-to-label/`, added on 2026-12-20 in `bec339c` ("chore(tools):
PowerPoint to label converter with styled runs"): `pptx_to_label.py` (514
lines, Python and Pillow), `save.mts` (49), `sdk-check.cjs` (18) and a
README (25). Its README calls it "a development tool; it is not shipped".
It converts each slide of a PowerPoint file "as Canva exports them" into an
editor v4 model in millimetres, saves it with the editor's serialiser and
checks it with the SDK. Plan 5.2 asks to "port `tools/pptx-to-label` to a
TypeScript worker" for "editable slides as pages", with export "later";
E1's Appendix A left it to E3 to point it at v6 or retire it "until the E5
port".

What it carries: text boxes with styled runs (face, size, colour, italic,
underline, letter spacing), embedded fonts (EOT unwrapped to sfnt, MicroType
Express refused, `:63-70`), images with crops and flips baked by Pillow
(`:166-183`), `svgBlip` pictures wrapped to crop and flip (`:186-207`),
lines, rectangles, ellipses and custom shapes. What it reports instead
(`report.append`): path segments it skips (`:144`), tiled image fills drawn
once (`:252`), automatic numbering (`:300`), flipped text boxes (`:366`),
group rotation or flip (`:392`), unsupported elements (`:397`), image clip
shapes, which it marks "(phase 5)" (`:414`, `:416`), gradient fills
(`:437`), presets drawn as rectangles (`:451`) and theme backgrounds
(`:475`).

E5-27 and E5-28 port it, with three changes. Crops become the v6 image
`crop` instead of new bytes, so pictures keep their files. Image clip
shapes stay a notice even after E5: v6 has no clip path or mask, so they
need a schema change that no epic has yet. Flipped text boxes, tiled
picture fills and theme backgrounds stay notices, as the script reports
them. U6 drew the PowerPoint notice (`single-inspector.html:18125-18138`);
question 7 aligns its copy with what the port carries.

E3 removes `save.mts` and `sdk-check.cjs`, which need the v5 editor and
SDK, before it changes the model, and keeps `pptx_to_label.py` and its
README. E5-27 compares its results with the script's own output, the
`<stem>.model.json` editor models (`:500-501`), and E5-28 deletes the
folder.

## Appendix C: where the plan was wrong about the code

| # | The plan says | The code |
| --- | --- | --- |
| P1 | "Extend `importedSvgElementFromSvg` to a full tree" (5.2, format table). | Plan 3.2 lists `import/ ... svg (usvg)` in `mb-studio-render`, and usvg 0.45.1 is already in the module through resvg. The TypeScript function reads one graphic of at most six tags and refuses a DOCTYPE (`formats/imports.ts:213-250`); a full tree needs CSS, `use`, units and transforms, which usvg resolves. E5-16 and E5-17 follow 3.2 (see "Engineering choices in these stories"). |
| P2 | Export "PNG, JPEG, WebP at a chosen DPI" (5.2, format table). | `ExportRequest.format` is `'pdf' \| 'svg' \| 'png' \| 'cut'` and `dpi` is `png` only (`engine/engine.ts:283-297`). E5-14 encodes JPEG and WebP in the browser from `renderPage` (see "Engineering choices in these stories"). |
| P3 | The mapping table lists Export PNG and Export PDF (5.2). | It leaves out Export print PNG (`App.svelte:411-420`), the colour PNG with bleed of `ui/canvas/print-image.ts:35`, added in `9107cf4` on 2026-12-24. It draws through `exportSvg`, which E4 deletes. E5-13 maps it to `png`. |
| P4 | "Keep the original bytes when the browser can show them" for PNG, JPEG, WebP, AVIF and GIF (5.2). | Rule 2 of v6 lets an image be only PNG or JPEG (`schema/studio-v6.md:228-230`, `rules.rs:283`); the v5 decoder reads only those (`Cargo.toml:89`); the `image` crate decodes AVIF only through the C library dav1d; and today's import re-encodes the rest as PNG on white (`formats/imports.ts:27-47`). E5-11 widens the rule to WebP and GIF; AVIF and BMP still become PNG, now with transparency (question 2). |
| P5 | Nothing on image orientation. | The renderer decodes a JPEG without its EXIF orientation (`v5/resources.rs:51-77`), while browsers draw an `<img>` upright by it, so a rotated phone photo shows upright on the canvas and prints on its side today. E5-11 fixes it in every backend. |
| P6 | "The File menu, drag and drop, Drive Open with, the Assets chooser and the Sheets handoff all use the registry" (5.2). | Nothing reads a file dropped from the system: the page view takes only drags from inside Studio, from the Assets panel and the chooser (`ui/canvas/PageView.svelte:28-43`), and nothing reads `dataTransfer.files`. E5-26 adds file drops. |
| P7 | SVG "with Inkscape layers" as editable groups (5.2). | usvg keeps groups with an id but drops `display:none` elements and every Inkscape attribute (`inkscape:label`, `inkscape:groupmode`, `sodipodi:insensitive`), so hidden and locked layers and layer names need a pre-pass over the XML (E5-18). |
| P8 | `ElementKindView` has one `tool?` (3.5). | Today's 16 tools make 10 of the 13 kinds; six make paths and one edits them (`core/insert.ts:15-32`, `:264-271`), and the path's `generator` (spiral, box3d, dipPen) records which tool drew it (`schema/studio-v6.md:156`). E5-05 keeps a tools registry beside the kinds. |
| P9 | Element kinds switch in "Canvas, Inspector and `sdk-document.ts`" (3.8). | At `68cbc74`, 210 lines in 40 files compare an element's type with a kind name (`grep -cE "\.type (===\|!==) '<kind>'\|case '<kind>':"` over `packages/studio-editor/src`), the most in `core/commands.ts` (25), `formats/svg-export.ts` (19), `engine/sdk-document.ts` (18) and `ui/canvas/ElementLayer.svelte` (15). 49 are in the four files E3 and E4 delete (`sdk-document.ts`, `editor-metadata.ts`, `thermal-svg.ts`, `svg-export.ts`). E5-01 to E5-05 move the rest that belong to a kind and keep a lint allow-list for the others. |
| P10 | `FormatRuntime` `'worker'` runs "in the engine's worker" (`format-adapter.ts:186`); the PPTX port is "a TypeScript worker" (5.2). | The engine's worker runs one call at a time (E2-25), so a parse there would hold every preview. E5-07 runs worker adapters in format workers of their own, which the host app starts, as it starts the data workers (E0-17). |
| P11 | PDF import places a page (`importAsset`, 5.2 mapping); U6 decision 6: PDF files are not placed in 1.0. | Placing a PDF's first page as a picture is a label workflow today (`tests/browser/editor.spec.ts:1295`). E5-21 keeps it as a `raster` import from the Assets panel (D1), and reads decision 6 as no editable placement (question 3). |
| P12 | Cut files in phase 5 (plan 8). | D3 puts workflow D in release 1.1, 6.2 puts "SVG and DXF cut files" in 1.1 after S10, U6 hides cutter outputs in 1.0, and the prototype's registry marks the cut file `later` (`single-inspector.html:17761-17768`). No epic builds `backend/cut` of 3.2. E5-30 does, in 1.1. |
| P13 | The format-adapter comment's line numbers (`format-adapter.ts:27-84`). | Many have moved since E1-10: `openDocument` is `files.ts:59-71` (not `:55-65`) and `saveDocument` `:72-89` (not `:66-83`); Export JSON is `App.svelte:307-318` (not `:305-317`), Export PNG and PDF `:388-399` (not `:391-392`) and Export SVG `:400-409` (not `:398-406`); `exportPng`, `exportPdf` and `importFirstPdfPage` are `printer-sdk-adapter.ts:538`, `:542` and `:603` (not `:187`, `:191`, `:356`); `exportBatchPdf` is `batch-pdf.ts:27` (not `:15`); Drive's reads are `session.svelte.ts:147`, `:187` and `:235` (not `:144`, `:181`, `:222`), its save `:292` (not `:270`) and its logo `:398` (not `:376`); `exportSvg` inlines image data at `svg-export.ts:154` (not `:133`). Appendix A has today's lines. |
| P14 | "Open for E3 and E5": whole `File` in, whole `Uint8Array` out (5.2). | A `File` is a `Blob`, so a reader can already slice it without reading it whole; only the export result forces one buffer. E5-06 changes `ExportResult` to a `Blob`, and `open` takes E3's ranged source for `.mbs` (see "Engineering choices in these stories"). |
| P15 | Keep an image's original bytes (5.2), and keep a v6 to v5 print projection for the agent and the cloud until C2 (`:1089-1091`). | v5 decodes PNG and JPEG only (`Cargo.toml:89`, v5 `rules.rs:283`) and ignores EXIF orientation, and mb-print-cloud takes v4 only (E1 stories, Appendix D, P11). Today WebP never reaches a printer, because `importAsset` converts it. E5-11 makes the projection convert WebP, GIF and rotated JPEGs to PNG. |
| P16 | U6: an Illustrator file is "Editable", "opened through its PDF content", and can be placed (prototype `single-inspector.html:18139-18148`; handoff `:333-335`). | Nothing reads PDF content as objects before E8; the PDF module rasterises pages (`v5/pdf_import.rs:22`). E5-23 reads `.ai` files as pictures (question 4). |

## Appendix D: what was deferred to E5, and where it went

Every deferral to E5 found in the plan, its handoff lines, the E0, E1 and E2
stories and the code at `68cbc74`.

| Deferral | Where it was written | Where it went |
| --- | --- | --- |
| The format adapter contract stays internal until E5 | plan 5.2 (`:701`); handoff 2026-12-21 (E1-10); `tests/layer-entry-points.test.ts:32`; `format-adapter.ts:5-7` | E5-06 exports it from `/formats`. |
| Whole files in, whole bytes out; revisit with E3's reader and writer and E5's registry | plan 5.2 (`:807-810`); handoff 2026-12-21; `format-adapter.ts:86-89` | E5-06 keeps `File` in and returns a `Blob`. Ranged reads of `.mbs` in Drive are E3's, through its lazy package reader (spike S7); E5-06's `open` takes that source for `.mbs`. |
| A page-side stub for `runsIn: 'worker'` adapters | plan 5.2 (`:810-813`); `format-adapter.ts:90-92` | E5-07. |
| The format registry starts from one folder | E0-02 (`e0-layers.md:148`) | Done by E0-02; E5-06 builds on it. |
| The element kind registry replaces the element layer's `{#if}` chain | E0-10 (`e0-layers.md:428`, `:438`) | E5-03. |
| Each kind's properties registered with its kind | E0-11 (`e0-layers.md:464`) | E5-04. |
| "Data sources (E5) share one definition" | E0-17 (`e0-layers.md:613`) | No E5 story. E0-17 itself gave the data readers one definition in `data/workers/`, plan 3.8 marks the data source extension as existing, and plan 5.2 maps data files to "none: the data layer". |
| Today's paths moved to adapters one at a time | E1-10 (`e1-v6-schema.md:574`) | E5-08 to E5-24, mapped in Appendix A. |
| `tools/pptx-to-label` "until the E5 port" | E1 Appendix A (`e1-v6-schema.md:1146-1148`) | E5-27, E5-28; E5-28 deletes the tool. |
| Image clip shapes "(phase 5)" | `tools/pptx-to-label/pptx_to_label.py:414`, `:416` | E5-28 reports them as a notice. Carrying them needs a clip path or mask in v6, which no epic plans yet; recorded here for a later schema change. |
| Loading the printer module on the first print or printer view | E2-34 (`e2-sdk-split.md:1674`); E2 Appendix D, P15; `apps/pwa/src/app/printer-sdk.ts:86-87` | E5-31 (question 5). E6a's stories, written beside these, leave it to E5 too (`docs/stories/e6a-outputs.md` on the open branch `docs/e6a-stories`, Appendix A). |
| The fidelity notice shown before an import (U6 blocks E5 and E7) | plan 10.4 (`:1189`) | E5-25. The proof preview, U6's other half, is E7's. |
| Phase 5's list: SVG tree, original image bytes, raster export at a chosen DPI, cut files, the PPTX port | plan 8, phase 5 | E5-16 to E5-19; E5-11 and E5-12; E5-13 and E5-14; E5-30 (1.1); E5-27 and E5-28. |
| The element kind registry of 3.5 and 3.8 | plan 3.5, 3.8 | E5-01 to E5-05. |
| Illustrator files opened, and placed in the editor (U6, with SVG and images) | handoff `:333-335`; prototype `single-inspector.html:18139-18148` | E5-23, as pictures through their PDF content until E8 (question 4). |
| An image opened from Home as a design of its size | prototype `single-inspector.html:18193` | E5-12 (`open`), E5-26 (drops on Home). |

## Questions for the product owner

Each question has a recommended answer. All nine were decided on
2026-12-27, when the product owner accepted every recommended answer; the
last section records the decisions.

1. **When an SVG is placed on a page, is it one graphic or editable groups
   (E5-15, E5-17, E5-25)?** U6 says "Placed on this page as one graphic";
   plan 5.2 says SVG arrives as editable groups. Recommended: follow U6.
   Placing keeps the file whole, as today, except the single path, QR code
   and barcode that today's import already makes editable (D1). Opening
   reads the full tree, from Home or with "Open as a new design" in the
   editor. Placing as editable groups can come later if makers ask.
2. **Which image types keep their bytes (E5-11, E5-12)?** Recommended: PNG,
   JPEG, WebP and still GIF, which the renderer can decode in pure Rust and
   krilla already draws. AVIF and BMP become PNG with transparency kept, as
   do animated images, as their first frame. This widens v6 rule 2, which no
   released file uses yet. Every backend honours a JPEG's EXIF orientation,
   and the print projection for the local agent and the cloud converts
   WebP, GIF and rotated JPEGs to PNG, because v5 reads neither, so a label
   prints the same through every route. Alternative: keep converting
   everything but PNG and JPEG, as today, now keeping transparency.
3. **Does Studio 1.0 still place a PDF page as a picture (E5-21)?** U6
   decision 6 says PDF files are not placed in 1.0, but placing a PDF's
   first page as a picture is a label workflow today. Recommended: keep it,
   from the Assets panel only, as a grey `raster` import (D1), and read
   decision 6 as "no editable placement in 1.0". Opening a PDF from Home
   gives a design of colour picture pages, or the editable design when the
   PDF carries one (E5-22); editable PDF pages are E8.
4. **What does Studio 1.0 do with an Illustrator file (E5-23)?** U6 shows
   it "Editable" and placeable, opened through its PDF content, but nothing
   reads PDF content as objects before E8. Recommended: accept it in 1.0 as
   pictures through its PDF content, one page per artboard, placed from the
   Assets panel like a PDF, with the badge "Picture", and make it editable
   with E8. A maker's logo then opens instead of being refused, and the
   notice tells them to export SVG for an editable copy. Alternative: leave
   AI out of 1.0 (refused with `format.unknown_file`), and E5 has 30
   stories.
5. **When does the printer module load (E5-31)?** E2 left loading it on
   first use to E5 (P15), and E6a's stories leave it to E5 as well.
   Recommended: on the first thermal label, printer view, print, Home's New
   label section or thermal PNG, so that a flyer or poster session never
   loads it; a label session loads it at start as today, because its
   printer menu needs the printers' definitions. Alternative: keep loading
   it at start, since it is about 0.16 MB brotli and compiles in about
   15 ms (S3), close P15 without a story, and E5 has 30 stories.
6. **Does placing an image or a font show the import notice (E5-25)?** U6's
   prototype shows it for a PNG. Recommended: no. An image or font that
   arrives whole goes in at once, as today, so a label's logo needs no extra
   click (D1). The notice shows when a file opens as a new design (a Studio
   file only when it returns a notice), when the editor offers Open or
   Place, and when an import changed or left something out.
7. **What must the PowerPoint import carry in 1.0 (E5-27, E5-28)?** U6's
   notice promises SmartArt as grouped shapes and charts as pictures; the
   tool carries neither. Recommended: 1.0 carries what the tool carries,
   plus theme colours as swatches and gradients, and leaves tables, charts,
   SmartArt, video and sound out with a notice. The notice's copy changes
   to: Keeps "Text boxes, shapes and pictures", "Slide sizes and
   backgrounds", "Theme colours, as swatches"; Changes "Missing fonts use
   the design's default font"; Is left out "Tables, charts and SmartArt",
   "Animations and transitions", "Speaker notes", "Video and sound". Canva's
   exports are the files it is tested on.
8. **Should Drive's Open with offer Studio for SVG, PDF and PowerPoint
   files (E5-09)?** Recommended: not in 1.0. Open with stays for Studio
   files (E3 registers `.mbs`), and other files open from Home or the
   Assets panel. Registering more types is an owner action in the Google
   Cloud console and would offer Studio for every PDF in a user's Drive.
9. **Which release removes the old root exports (E5-29)?** The root keeps
   every export until a major release (`VERSIONING.md:4-5`), and E3's v6
   major release comes before E5, so `importAsset`, `importFont`,
   `fontMimeType`, `ditherImage`, `openDocument`, `saveDocument`,
   `parseDocument`, `parseDocumentStrict`, `serializeDocument` and
   `labelFileTypes` cannot go in E5 without another major. Recommended:
   deprecate them in E5 as wrappers over the adapters, and remove them in
   the next major release after 1.0, with the other deprecations then
   pending. Alternative: release a major version at the end of E5, which
   would be the package's second major in one release cycle.

## Decisions on the open questions

The product owner accepted every recommended answer on 2026-12-27. Each
answer below is now the decision.

1. **SVG placed on a page (E5-15, E5-17, E5-25).** Decided: follow U6.
   Placing keeps the file whole, as today, except the single path, QR code
   and barcode that today's import already makes editable (D1). Opening
   reads the full tree, from Home or with "Open as a new design" in the
   editor. Placing as editable groups can come later if makers ask.
2. **Image types that keep their bytes (E5-11, E5-12).** Decided: PNG,
   JPEG, WebP and still GIF. AVIF and BMP become PNG with transparency
   kept, as do animated images, as their first frame, and v6 rule 2 widens
   to match. Every backend honours a JPEG's EXIF orientation, and the print
   projection for the local agent and the cloud converts WebP, GIF and
   rotated JPEGs to PNG.
3. **A PDF page placed as a picture (E5-21).** Decided: Studio 1.0 keeps
   it, from the Assets panel only, as a grey `raster` import (D1), and reads
   U6 decision 6 as "no editable placement in 1.0". Opening a PDF from Home
   gives a design of colour picture pages, or the editable design when the
   PDF carries one (E5-22); editable PDF pages are E8.
4. **Illustrator files (E5-23).** Decided: accepted in 1.0 as pictures
   through their PDF content, one page per artboard, placed from the Assets
   panel like a PDF, with the badge "Picture"; editable with E8. The notice
   tells the maker to export SVG for an editable copy.
5. **When the printer module loads (E5-31).** Decided: on the first
   thermal label, printer view, print, Home's New label section or thermal
   PNG, so that a flyer or poster session never loads it; a label session
   loads it at start as today.
6. **The import notice for images and fonts (E5-25).** Decided: no notice
   for an image or font that arrives whole. The notice shows when a file
   opens as a new design (a Studio file only when it returns a notice),
   when the editor offers Open or Place, and when an import changed or left
   something out.
7. **The PowerPoint import in 1.0 (E5-27, E5-28).** Decided: what the tool
   carries, plus theme colours as swatches and gradients; tables, charts,
   SmartArt, video and sound are left out with a notice, whose copy is the
   one question 7 gives. Canva's exports are the test files.
8. **Drive's Open with for SVG, PDF and PowerPoint files (E5-09).**
   Decided: not in 1.0. Open with stays for Studio files, and other files
   open from Home or the Assets panel.
9. **The old root exports (E5-29).** Decided: deprecated in E5 as wrappers
   over the adapters, and removed in the next major release after 1.0, with
   the other deprecations then pending.
