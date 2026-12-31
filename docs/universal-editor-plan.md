<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# Studio as a universal design editor

**Goal.** Studio opens, creates and edits any fixed-layout design, such as a
label, a sheet of labels, a card, a flyer, a poster, a multi-page leaflet or a
cut file. It exports each one to the formats that design needs and prints it
on any supported output. Thermal labels stay one output among several and
keep working exactly as today.

**Later: a flow mode.** Long text that flows across pages, such as a letter,
an invoice or a booklet, becomes a second mode of the same document (section
2.1). It is not a separate word-processor product. The first release builds
only the model it needs.

**Out of scope.** Tracked changes, a spreadsheet and pixel painting. Data
already comes from CSV, Excel, SQLite, Parquet, JSON and Google Sheets, and
that does not change.

This plan replaces the **Add pages** and **Export and edit PDFs** stages of
[step 4 of the Studio roadmap](mb-studio-plan.md#4-open-and-edit-pdf-and-illustrator-files).
The **Edit artwork** and **Fill and sign forms** stages stay there. They
become format adapters (section 5).

## 1. What ties Studio to labels today

| Area | Current state | Where |
| --- | --- | --- |
| Document | `LabelDocument` v4 has one `media` and one flat element list. It has no pages. | [model.ts](../packages/studio-editor/src/model/model.ts) |
| Page and printer | `media` mixes page geometry (size, bleed, safe area) with printer facts (`dpi`, `printableBounds`, `shape: round/continuous`, `continuousSettings`). | `Media` in model.ts |
| Units | Millimetres only (`unit: 'mm'`). | model.ts, `assertV4Document` |
| File format | `.mbs.json` is the SDK v5 canonical projection plus editor metadata. Resources are embedded as base64. The whole document, artwork included, goes into the SDK as one JSON request, so batch PDF export has to split requests to stay under 16 MiB. | [files.ts](../packages/studio-editor/src/formats/files.ts), [sdk-document.ts](../packages/studio-editor/src/engine/sdk-document.ts), [batch-pdf.ts](../packages/studio-editor/src/output/print/batch-pdf.ts) |
| Import | PNG, JPEG and SVG are kept. Other images are rasterised to PNG. An SVG becomes one path, QR code or barcode. Only the first PDF page is imported, as a raster image. PPTX conversion is a separate Python tool. | [imports.ts](../packages/studio-editor/src/formats/imports.ts), `importFirstPdfPage`, [pptx-to-label](../tools/pptx-to-label/) |
| Rendering | The SDK renders to a grey raster, then dithers it to a 1-bit `MonoRaster`. It already uses resvg, hayro and rustybuzz. | `mb-printer-sdk/crates/mb-printer-core/src/render.rs` |
| Export | SVG is vector, written in TypeScript. PNG and PDF come from the SDK and are monochrome rasters. Batch PDFs merge these with pdf-lib. | [svg-export.ts](../packages/studio-editor/src/formats/svg-export.ts), batch-pdf.ts |
| Printing | SDK protocol plans for Phomemo M110 and Brother, sent over Web Bluetooth/WebUSB, the local `mb-printer` API or `mb-print-cloud`. Classic A4/Letter label sheets go through PDF. The SDK has an IPP codec, SNMP and discovery, but no job submission. | [print/](../packages/studio-editor/src/output/print/), [sheets/](../packages/studio-editor/src/output/sheets/), `mb-printer-core/src/ipp.rs` |
| SDK crate | `mb-printer-core` holds the document schema, the template materialiser, the renderer, PDF import, export, sheets and La Poste. It also holds the printer protocols, capabilities, IPP, SNMP, discovery and probing. | `mb-printer-core/src/lib.rs` |
| Two document models | The editor's `LabelDocument` v4 is richer than the SDK's v5 `Document`. The SDK has no paths, polygons, stars, gradients, patterns, dashes or rounded corners. `sdk-document.ts` (645 lines) and `editor-metadata.ts` (593) translate between the two, and store editor-only data in `extensions["makersbrain.editor:state"]`. `thermal-svg.ts` (192) and `thermal-qr.ts` (40) turn shapes the SDK cannot draw into SVG resources before printing. | `packages/studio-editor/src/engine/`, `mb-printer-core/src/document.rs` |
| Logic written twice | Template evaluation is in `template/evaluate.ts` and in Rust `template.rs`. Record materialisation is in `template/materialize.ts` and in `materialize.rs`. SVG output is in TypeScript (`svg-export.ts`, `text-runs-svg.ts`), while PNG and PDF are in Rust. | `template/`, `svg-export.ts` |
| WASM boundary | About 30 functions take the whole document as a JSON string, with its base64 artwork, and run on the main thread. | `mb-printer-wasm/src/lib.rs`, `apps/pwa/src/sdk.ts` |
| Code organisation | One package entry exports about 100 symbols. `Canvas.svelte` has 2,546 lines, `App.svelte` 1,474, `LabelEditor.svelte` 1,147 with about 30 props (some deprecated), and `Inspector.svelte` 969. The `PrinterSdk` interface mixes validation, rendering, export, protocol planning, status, PDF import and La Poste. | `src/index.ts`, `ui/components/`, `engine/sdk-types.ts` |
| UI | Media, dithering, density and printer panels are always shown, and the copy talks about labels. | `LabelEditor.svelte`, `MediaPanel.svelte`, `Inspector.svelte` |

Elements are already general: text with styled runs, images, SVGs, shapes,
paths with boolean operations, barcodes, QR codes and groups. Data batches
and templates are also general. Most of this work is in the document model,
rendering and I/O, not in the canvas.

## 2. Document model v6

Agree the schema with `../mb-printer-sdk` before changing the native file, as
the roadmap requires. Per [step 3](mb-studio-plan.md#3-rename-to-studio-before-the-ui-port),
there is no compatibility with older files. Known v5 files are converted
once, and Studio does not open v5 files (decision D6).

- [ ] **Pages.** `StudioDocument { pages: Page[]; stories: Story[]; resources; fonts; swatches; template?; outputs: OutputProfile[] }`.
      Each `Page` has its own `size`, `bleed`, `safeArea`, `background`,
      `paperColor`, `zones` and `elements`. A label is a one-page document.
      A record batch still multiplies pages at output time and is not stored
      as pages.
- [ ] **Separate the page from the printer.** Move `dpi`, `printableBounds`,
      continuous media settings, density and dithering defaults into an
      `OutputProfile` (section 6). The page describes only geometry and
      artwork, so a design can go to a thermal printer, an office printer
      and a PDF without being edited. The trim shape (rectangle or round)
      stays on the page, because a round sticker is round in a PDF too
      (decision W1).
- [ ] **Units.** Store micrometres internally, as the sheet code already does.
      Let each document choose the units it displays: mm, cm, in, pt or px at
      a stated DPI.
- [ ] **Colour.** Swatches and colour values as in section 4.
- [ ] **Rename.** `LabelDocument` becomes `StudioDocument`, `LabelElement`
      becomes `Element` and `LabelEditor` becomes `StudioEditor`. Do this in
      the same change as v6 so the names change only once.

### 2.1 Prepare for flow mode, build it later

Apple Pages has the same split: a document is either "page layout" or "word
processing". InDesign and Affinity Publisher get the same result with
threaded frames and a primary text frame on a master page. Studio can follow
the same pattern without a second editor:

- **Store text in stories, not inside frames.** A `Story` holds paragraphs
  and runs. A text frame shows part of one story, and frames can be threaded
  together. Today's text box is a story with one frame. v6 should already
  store text this way, so flow mode needs no format change.
- **Master pages.** A page can follow a master page, which supplies headers,
  footers, page numbers and the main text frame.
- **Flow mode** turns on automatic pages: when the main story overflows,
  Studio adds pages from the master. It also adds paragraph and character
  styles, lists, simple tables and inline images.
- **One layout engine.** Pagination must be the same on screen, in the PDF
  and in print. Today the canvas uses the browser's text layout and the SDK
  uses rustybuzz. Flow mode needs one engine in the render crate, for example
  parley or cosmic-text (both MIT/Apache-2.0). The canvas would then draw
  the lines that engine produces.

Fixed layout ships first. Flow mode starts only when invoices, letters or
booklets are a real workflow.

## 3. Code architecture

This builds on the completed [code refactoring plan](code-refactoring-plan.md),
which already extracted the download, print execution, persistence, asset
and metadata boundaries. Four rules drive the target structure:

1. **One schema.** The v6 JSON Schema is the only definition of a document.
   Rust and TypeScript types are generated from it. The editor edits that
   document directly, with no translation layer.
2. **One implementation of each rule.** Text layout, template evaluation,
   materialisation, imposition, colour conversion and every output format
   are written once, in Rust. TypeScript calls them. The browser canvas is
   the only other renderer, and it is used only for editing.
3. **Dependencies point one way.** The model and the editing logic are at the
   bottom, then services, then the UI, then the app. A lower layer never
   imports a higher one, and lint enforces it.
4. **A registry wherever the product grows.** Element kinds, formats, output
   targets, printer languages, transports, asset sources and data sources
   plug in without changing the code around them.

### 3.1 Refactoring map

| Today | Problem | Becomes |
| --- | --- | --- |
| Editor `model.ts` (v4) and SDK `document.rs` (v5), joined by `sdk-document.ts`, `editor-metadata.ts`, `thermal-svg.ts` and `thermal-qr.ts` (about 1,500 lines) | Two models. Data hidden in an extension. Shapes printed as SVG pictures. | One v6 schema with generated types. The renderer draws every element kind natively. The four files are deleted. |
| `template/evaluate.ts` and `template.rs`, `template/materialize.ts` and `materialize.rs` | Two implementations that must agree. | Rust only. The canvas calls the engine synchronously for live previews (3.3). |
| `svg-export.ts`, `text-runs-svg.ts` | Output written outside the renderer. | SVG backend in the render crate. |
| `PrinterSdk` interface and `apps/pwa/src/sdk.ts` (538) | One interface for unrelated jobs. The adapter lives in the app. | `Engine` (rendering) and `PrinterClient` (printers), both in the package. The PWA only configures them. |
| WASM functions taking whole-document JSON on the main thread | Artwork sent with every call. The 16 MiB budget workaround. The UI blocks during exports. | Resources registered once by hash. Heavy calls run in a worker (3.3). |
| `files.ts`, `imports.ts`, `browser-files.ts`, the PWA's `document-files.ts`, and the export functions in `App.svelte` | One code path per format. | `formats/` registry (section 5). |
| `print/`, `cloud-print/`, `continuous-media.ts`, `sheets/`, `laposte/`, and the print-route state in `App.svelte` | Output logic spread between the package and the app. | `output/`: profiles, targets and jobs. Sheet planning is already in Rust (`sheet.rs`). TypeScript keeps only the presets. |
| `src/index.ts` with about 100 exports | No visible layers. | One subpath export per layer (3.4). |
| `Canvas.svelte`, `LabelEditor.svelte`, `Inspector.svelte`, `App.svelte` | Very large components. Element types handled in `switch` statements. | Element kind registry, a split canvas and services passed in through context (3.5, 3.6). |
| `AssetPanel.svelte` (1,086) and the deprecated `LabelEditor` props | Deprecated. | Deleted in the v6 major release. |
| `mb-printer-core` | Rendering and printers in one crate. | `mb-studio-render` and `mb-printer-core` (3.2). |

### 3.2 Rust repositories and crates

Two SDK repositories (settled 2026-12-20). Neither depends on the other.
The model sits behind a cargo feature, so a consumer that only validates documents does not compile
the renderer.

```text
mb-studio-sdk/                   new; extracted from mb-printer-sdk with history
  schema/studio-v6.schema.json   the only document definition, including OutputProfile
  fixtures/                      documents, scenes, PDF/SVG/PNG outputs
  tools/convert-v5               one-time converter (D6), deleted after the conversion
  crates/
    mb-studio-render             feature "model": types, validation, limits
                                 default features add layout, templates, scene, backends,
                                 import, imposition and colour
    mb-studio-wasm               bindings, published as @makersbrain/studio-sdk (large, loaded when needed)

mb-printer-sdk/                  keeps its name; printers only, never sees a document
  fixtures/                      protocol plans, captures, hardware matrix
  crates/
    mb-printer-core              capabilities, media, rasters and dithering, page languages,
                                 status, IPP, SNMP, discovery
    mb-printer-executor          unchanged
    mb-printer-native            unchanged
    mb-printer-agent(-proto)     unchanged
    mb-printer-wasm              bindings, still @makersbrain/printer-sdk (small)
```

| Consumer | Pins |
| --- | --- |
| Studio editor (`mb-studio`) | both SDKs. Its `output/` layer is the browser job glue. |
| `mb-printer-cli` | both, because its document commands render. |
| `mb-printer-agent`, `mb-printer-emulator`, `mb-printer-research` | `mb-printer-sdk` only. The agent receives rendered pages from the cloud (section 6). |
| A future cloud preview or Drive thumbnail service | `mb-studio-sdk` only. |

Rules for the boundary between the two repositories:

- [ ] **No normal dependency in either direction.** `mb-printer-core` defines
      its input pages as plain buffers (width, height, stride, pixel format,
      bytes). The job glue wraps the renderer's output in them without
      copying.
- [ ] **The document owns the profile, the printer owns its meaning.**
      `OutputProfile` is part of the v6 schema in `mb-studio-sdk`. Its printer
      fields (model id, media preset id, density) are strings that
      `mb-printer-core` validates when the job is prepared.
- [ ] **End-to-end fixtures live in `mb-studio-sdk`.** That repository takes a
      pinned dev-dependency on `mb-printer-core` for its tests only. The
      thermal byte-identical check (document to packed raster) runs there.
- [ ] **Each repository has its own versions and pin process.** Generalise
      `scripts/pin-sdk.mjs` and `.github/sdk-ref` to two named refs, and do the
      same for `mb-printer-cli/scripts/pin_sdk.sh`. The workflows still refuse
      a pin that is not on each SDK's `main`.
- [ ] **Extract with history.** Move `document`, `template`, `materialize`,
      `render`, `export`, `importer`, `pdf_import`, `resources`, `sheet` and
      `laposte`, the v5 and v6 schemas, `tools/convert-v5` and their
      fixtures into `mb-studio-sdk` with `git filter-repo`, so blame and
      history survive.
      Add the repository as a submodule of the root `makersbrain` repository.

`mb-studio-render` modules:

```text
model/      generated types, validation, limits, resource store by hash
template/   expressions, derived fields, record materialisation
layout/     shaping and line breaking, frames, auto-height and shrink-to-fit;
            later threading and pagination (flow mode)
scene/      Scene: pages of positioned paths, glyph runs, images and clips,
            with colours converted for the output profile
impose/     sheets, n-up, crop and registration marks, bleed
backend/    raster (RGBA), pdf, svg, cut (DXF, SVG layers)
import/     pdf (hayro, later PdfCraft), svg (usvg), laposte
colour/     swatches, spot channels, ICC conversion
```

Every output follows one pipeline:

```text
Document + record + OutputProfile
  -> template::materialize   fields resolved
  -> layout                  text broken into lines, frames sized
  -> scene                   one PageScene per page, colours converted
  -> impose (optional)       pages placed on sheets, with marks
  -> backend                 RGBA raster | PDF | SVG | cut file
```

The scene is an intermediate representation of each page. Every backend
draws the same scene, so a PDF, a PNG and a printed label match. Tests can
compare scenes instead of pixels. If flow mode needs it later, the canvas
can draw from the same scene.

`mb-printer-core` modules:

```text
capabilities/, media/   models, presets, media matching
raster/                 grey and mono rasters, dithering (the only place it happens)
language/               trait PageLanguage: brother, phomemo; later zpl, tspl, escpos
plan/                   Plan and actions (today's protocol.rs)
status/, ipp/, snmp/, discovery/, probe/
```

```rust
pub enum PrinterPage { Mono(MonoRaster), Grey(GrayRaster), Rgba(RgbaRaster), Pdf(Vec<u8>) }

pub trait PageLanguage {
    fn id(&self) -> LanguageId;
    fn accepts(&self) -> PageKinds; // which PrinterPage variants it can plan
    fn plan(&self, pages: &[PrinterPage], options: &JobOptions) -> Result<Plan, PlanError>; // each page carries its media
    fn status_plan(&self) -> Option<Plan>;
    fn parse_status(&self, frames: &[&[u8]]) -> Result<PrinterStatus, StatusError>;
}
```

Transports stay where they are: in `mb-printer-native` for Rust and in
`browser-transports.ts` for the browser. A transport never knows the
page language.

- [ ] **Job glue, not a crate.** The CLI and the WASM bindings each hold a
      short `job` module: render the pages for the profile, prepare them
      (`raster::prepare` dithers for thermal), plan them with the page
      language, then execute the plan.
- [ ] **Move `mb-printer-cli`** from `mb_printer_core::{Document, export}`
      and its `pdf_import`, `laposte`, `template` and `sheet` imports to
      `mb-studio-render`. Its protocol, capabilities, raster, SNMP and limits
      imports stay on `mb-printer-core`.
- [ ] **Generate the types.** Rust types come from the generator behind
      today's `schema_types_generated.rs`. TypeScript types come from
      json-schema-to-typescript and go to `src/model/generated.ts`. CI fails
      when either is out of date.
- [ ] **Two WASM packages.** The render package is large because of fonts,
      hayro and resvg. The printer package is small. The PWA loads each one
      only when it is needed.

Rendering rules:

- [ ] Render each page to **RGBA** at any DPI. Thermal output stays
      byte-identical for text in the bitmap face (`bitmap-8x8`) and for every
      element that is not text: check it against the SDK's shared
      packed-raster fixtures. Text in an outline font is laid out by the new
      engine (spike S2), which changes line breaks and no longer rounds font
      sizes to whole dots, so its fixtures are re-baselined once, in phase 4,
      and stay byte-identical from then on (decided 2026-12-21). A line
      feed in bitmap-face text without runs starts a new line from E4-22,
      as on the canvas (decided 2026-12-29); no fixture holds one.
      Each output profile has a page `raster` default (`dither`, `threshold`)
      for `raster::prepare`; an image's `rasterHint` overrides it for that
      image.
- [ ] Add a **vector PDF backend**, for example krilla (MIT/Apache-2.0). It
      must support multiple pages, physical page sizes, selectable text with
      embedded font subsets, paths, gradients, images, spot colours and output
      intents (section 4). Embed the Studio package so Studio can reopen the
      PDF with full editing.
- [ ] Draw every v6 element kind natively in the scene, including paths,
      polygons, stars, gradients, patterns, dashes and rounded corners.

### 3.3 Engine API across WASM

The 31 JSON-string functions become a small stateful API. Artwork crosses the
boundary once. The document structure, which is small without the artwork,
travels with each call. The contract is
`packages/studio-editor/src/engine/engine.ts` (types only, internal until E2),
and mb-studio-sdk's `docs/engine-api.md` names the Rust export behind each
method and maps each of today's 31 functions to a method or drops it (E1-09).

```ts
interface Engine {
  readonly buildInfo: BuildInfo;
  putResource(sha256: Sha256, mediaType: string, bytes: Uint8Array, call?: EngineCall): Promise<void>; // once, transferred
  // Inline host: synchronous, small, for the canvas while editing
  evaluate(source: string, context: EvaluationContext): string;
  measureText(request: TextFrameRequest): TextMetrics; // frame, story, fonts, dpi, record (E2-41)
  // Worker host: asynchronous, heavy
  validate(json: Uint8Array, options: ValidateOptions, call?: EngineCall): Promise<ValidationResult>;
  measure(document: StudioDocument, options: MeasureOptions, call?: EngineCall): Promise<MeasureResult>;
  renderPage(document: StudioDocument, page: Id, options: RenderOptions, call?: EngineCall): Promise<RgbaImage>;
  export(document: StudioDocument, request: ExportRequest, call?: EngineCall): Promise<Uint8Array>; // pdf, svg, png, cut
  materialize(document: StudioDocument, request: MaterializeRequest, call?: EngineCall): Promise<StudioDocument[]>;
  planZoneBatch(document: StudioDocument, request: ZoneBatchRequest, call?: EngineCall): Promise<ZoneBatchPlan>;
  materializeZoneBatch(document: StudioDocument, request: ZoneBatchMaterializeRequest, call?: EngineCall): Promise<StudioDocument[]>;
  planSheet(request: SheetPlanRequest, call?: EngineCall): Promise<SheetPlan>;
  importPdf(bytes: Uint8Array, options: PdfImportOptions, call?: EngineCall): Promise<ImportedContent>;
  importLaPoste(bytes: Uint8Array, options: LaPosteImportOptions, call?: EngineCall): Promise<LaPosteStamp[]>;
}

interface PrinterClient {
  readonly buildInfo: PrinterBuildInfo;
  definitions(): Promise<PrinterDefinition[]>;
  mediaPresets(model: string): Promise<MediaPreset[]>;
  matchMedia(model: string, reported: { widthMm: number; lengthMm: number }): Promise<MediaPreset | undefined>;
  prepare(pages: PrinterPage[], raster: RasterSettings): Promise<PrinterPage[]>;
  // Each PrinterPage carries its media, which plan checks against the model's.
  plan(model: string, pages: PrinterPage[], options: JobOptions): Promise<ProtocolPlan>;
  statusPlan(model: string): Promise<ProtocolPlan | undefined>;
  parseStatus(model: string, frames: Uint8Array[]): Promise<PrinterStatus>;
  execute: ProtocolPlanExecutor;
}
```

- [ ] **What the editor calls today.** Beyond the first draft of this API:
      `validate`, `measure` (fit-content continuous labels), the zone batches,
      `planSheet` for the sheet preview, `importLaPoste` and `buildInfo` on both
      clients, plus `matchMedia` on `PrinterClient`. `measureText` takes the
      frame, the story it shows, the fonts that story names, the profile's dpi
      for the `bitmap-8x8` face and the selected record's values, not the
      document: reading a 200-page document alone costs about the 16 ms
      keystroke budget at 4x ([E2-41](spikes/e2-41-measure-text.md)). `plan`
      takes the printer model, which the draft left out. `prepare` turns pages
      into the dots that print, for the thermal preview, because dithering
      happens only in `mb-printer-core` (3.2). `materialize` takes record
      indices or rows, because a job's rows need not be saved with the design
      (W13). `JobOptions` carries the operator's extra feed before and after
      each continuous label (`extraFeedBefore`, `extraFeedAfter`), which the
      print panels send today and which is not the profile's layout margins.
- [ ] **Two hosts, one module.** The same WASM module runs inline on the main
      thread for small synchronous calls, such as template previews while
      typing and text metrics, and in a worker for renders, exports, imports
      and batches. Each host keeps its own resource store, keyed by hash: the
      inline host keeps the fonts its calls read (`putResource` takes the
      media type), the worker every resource. The worker compiles the module,
      makes each inline call once, then posts the compiled module to the
      page, which only instantiates it (spike S3); until Firefox and Safari
      are proven, the inline host may compile the module itself.
      PDF import (hayro) is a second module that only the worker loads.
      `PrinterClient` runs on the page, where the transports are.
- [ ] **Worker messages** carry only structured-clone data and transferable
      buffers: requests, cancellation, progress, results and errors. An
      `AbortSignal` and a progress callback stay on the page (`EngineCall`).
      A type test checks every message; proving the worker host in every X1
      browser is E2's work.
- [ ] Errors use the typed codes in section 8.2 of the
      [architecture review plan](label-printing-editor-architecture-plan.md):
      every method rejects (or, inline, throws) an `EngineError`, which
      `isEngineError` checks.
- [ ] **Open for E2 and E4.** An image's `rasterHint` overrides the
      profile's `raster` for that image, but `prepare` and `plan` take one
      setting per call; the fuller fix is an optional list of regions, each
      with its own setting, on grey and RGBA `PrinterPage`s. `measureText`
      no longer sends the whole document: E2-41 narrowed it to one frame's
      request (`TextFrameRequest`). `prepare` and `plan` run on the page:
      measure a 1,000-record batch, and if it stalls, run the printer module
      in the worker too and keep only `execute` on the page.
      Contract fixtures cover every exported error code (8.2).
      `EvaluationContext` lives in `core/template/context.ts` (E2-26), apart
      from `core/template/evaluate.ts`, which E3 deletes.

### 3.4 TypeScript layers

Keep **one npm package**. Studio has one developer, and separate packages
would add release steps and the stale-`dist` problem recorded in the
[refactoring progress](code-refactoring-progress.md). Split the package into
layer folders, enforce the import rules with lint, and give each layer its own
subpath export.

```text
packages/studio-editor/src/
  model/        generated v6 types, ids, document index, units, invariants
  core/         commands, history, selection, geometry, paths, booleans, snapping,
                text runs, clipboard codec, element kinds (data part)
  engine/       Engine and PrinterClient, the two WASM hosts, resource store
  persistence/  IndexedDB: documents (structure only), blobs by hash, autosave,
                jobs, preferences
  formats/      FormatRegistry and adapters
  output/       OutputProfile, ExportService, PrintService, PrintTarget
                implementations, transports, job journal and recovery
  sources/      asset sources, registry, external resources, catalog client, fonts
  data/         data sources, query, mapping, file workers (the host app starts them)
  services.ts   StudioServices: the one object the UI receives
  ui/           Svelte only: EditorStore, canvas, panels, dialogs, element views
```

| Layer | May import | Runs in |
| --- | --- | --- |
| `model` | nothing | Node and the browser |
| `core` | `model` | Node and the browser. No DOM. |
| `engine`, `persistence` | `model`, `core` | browser |
| `formats` | `model`, `core`, `engine`, `persistence` | browser, no Svelte |
| `sources`, `output`, `data` | `model`, `core`, `engine`, `persistence`, `formats` | browser, no Svelte |
| `ui` | all of the above. Services come through `services.ts`. | browser |
| `apps/pwa` | the package's public entry points only | browser |

- [ ] Enforce the table with ESLint `no-restricted-imports` overrides for
      each folder. ESLint already supports this, so no new dependency is
      needed. Unit tests for `model` and `core` run in Node.
- [ ] Only `ui` may import Svelte or a runes module (`.svelte.ts`). A lower
      layer that needs reactive state uses a plain interface, and the
      reactive wrapper lives in `ui`.
- [ ] The data file workers live in `data/workers/`, and the host app starts
      them with its bundler. Their heavy readers (DuckDB, sql.js, hyparquet)
      are optional peer dependencies.
- [ ] A `core` function that needs measurement or rendering takes it as a
      parameter, for example `measure: TextMeasurer`. It never imports
      `engine`.
- [ ] Entry points: `@makersbrain/studio-editor` (UI and services), plus
      `/model`, `/core`, `/engine`, `/persistence`, `/formats`, `/output`,
      `/sources` and `/data`, and `/data/workers/*` for the worker entries.
- [ ] Publish a layer as its own package only when a second consumer needs it
      without the UI, for example a Node export tool or a cloud preview worker.

### 3.5 Element kinds and the editor UI

Each element type is registered once. Adding a table, a form field or a
threaded text frame then needs one new entry, with no edits to the
`switch` statements in Canvas, Inspector or the commands.

```ts
// core/kinds/: data only, no Svelte
interface ElementKindModel<E extends Element> {
  type: E['type'];
  create(defaults: ToolDefaults, at: Point): E;
  bounds?(element: E): Bounds;                     // when the transform is not enough
  commands?: Record<string, CommandFactory<E>>;    // path nodes, text runs, ...
}
// ui/kinds/: views
interface ElementKindView<E extends Element> {
  type: E['type'];
  view: Component<{ element: E; context: CanvasContext }>;
  inspector: Component<{ element: E; editor: EditorStore }>;
  tool?: ToolDefinition;                           // tool rail entry and drawing behaviour
}
```

```text
ui/canvas/
  Viewport.svelte          zoom, pan, rulers, fit
  PageView.svelte          one page: background, paper colour, bleed, safe area, zones
  ElementLayer.svelte      draws each element through its kind's view
  overlays/                selection and handles, node editor, pen, guides, measure
  interaction.svelte.ts    today's canvas-interaction.svelte.ts
  ProofPreview.svelte      today's ThermalPreview, generalised: the engine render
                           for the selected output profile
```

- [ ] `EditorStore` gains `activePageId`. Selection belongs to a page and
      history to the document. Commands take a page id, which defaults to
      the active page. Element ids are unique across the document, and the
      document index maps each id to its page.
- [ ] `StudioEditor` (today's `LabelEditor`) receives `services: StudioServices`
      through Svelte context, plus a few layout props and snippets. This
      replaces about 30 props.
- [ ] The Inspector shows the sections of the selected element kinds, then the
      sections for the output profile (thermal, print marks, spot channels).

### 3.6 PWA composition

`App.svelte` is the composition root today. It also holds print routes, the
cloud session, the local API and continuous-print preferences. Split it so
that integrations register into the registries and `App.svelte` only lays
out the page.

```text
apps/pwa/src/
  main.ts
  app/
    create-app.svelte.ts  builds StudioServices: engine, printer client, registries,
                          persistence, preferences
    routes.svelte.ts      Home, Design, Data, Review, Assets
  integrations/
    google-drive/         a storage location, an asset source, the Open with launch
    google-sheets/        a data source and the Review handoff
    local-agent/          print targets for the mb-printer agent
    cloud-print/          the cloud print target
  home/, review/, storage/
  App.svelte              layout only
```

### 3.7 Data flow

```text
Open      file, Drive or template
            -> FormatRegistry.open (adapter chosen by extension and content)
            -> StudioDocument structure + blobs
            -> persistence stores blobs by hash; engine.putResource
            -> EditorStore.replace -> history

Edit      UI -> command (core) -> new immutable document -> history
            -> canvas, and autosave of the structure only

Output    document + pages, records and copies + OutputProfile
            -> OutputService
               file      engine.export -> download or Drive save
               thermal   engine.renderPage -> PrinterClient.plan -> Bluetooth, USB, agent or cloud
               system    engine.export(pdf) -> browser print dialog
               IPP, raw  engine.export or renderPage -> agent
```

Decided 2026-12-27 (question 8 of the
[E7 stories](stories/e7-ui.md#decisions-on-the-open-questions)): in release
1.0 the export dialog downloads. Its Drive save (E7-16) comes after 1.0,
unless E3-28's resumable package saves have landed and S7's real-Drive
check has passed by the time E7-22 is done.

### 3.8 Extension points

| Extension | Lives in | Today |
| --- | --- | --- |
| Element kind | `core/kinds/`, `ui/kinds/` | `switch` statements in Canvas, Inspector and `sdk-document.ts` |
| Format adapter | `formats/` | `imports.ts`, `files.ts`, `App.svelte` |
| Output target | `output/targets/` | Print routes in `App.svelte` |
| Render backend | `mb-studio-render/backend/` | `export.rs`, monochrome only |
| Printer language | `mb-printer-core/language/` | One protocol module per vendor |
| Transport | `browser-transports.ts`, `mb-printer-native` | Exists |
| Asset source | `sources/` | Exists |
| Data source | `data/` | Exists |

## 4. Colour

### 4.1 Where colour spaces and profiles are used

| Space or profile | Used for |
| --- | --- |
| **sRGB** | Web, most screens and phone photos. Consumer inkjet and laser drivers expect it, and Canva and Figma work in it by default. |
| **Display P3** | Apple devices and recent phones (wide gamut). Figma offers it per file, and CSS has `color(display-p3 ...)`. |
| **Adobe RGB, ProPhoto RGB** | Photographers: high-end photo printing and raw editing. |
| **CMYK with a printing-condition profile** | Offset and digital print shops. The profile depends on the press and the paper. In Europe: FOGRA39 (ISO Coated v2), FOGRA51 and FOGRA52 (PSO Coated v3, PSO Uncoated v3, from ECI). In the US: GRACoL 2013 (CRPC6) and SWOP for magazines. In Japan: Japan Color 2001. |
| **Grey (Gray Gamma 2.2, dot gain)** | Black-and-white print and newspapers. |
| **1-bit** | Thermal labels, laser engraving, stencils, screen-print films. |
| **Spot colours** | Brand colours, one- and two-colour jobs, screen printing, foil, varnish and white ink. Pantone (graphics), RAL (paints and industry) and HKS (Germany). Print-and-cut cutters use a spot named `CutContour` for the cut path. |
| **Lab and OKLCH** | Device-independent values used to convert and compare colours. CSS has `lab()` and `oklch()`. |
| **Vendor profiles** | Sublimation, DTF and decal printing use a profile from the ink or paper vendor for each printer. |

### 4.2 What other software offers

- **Adobe Illustrator and InDesign:** RGB or CMYK documents, working spaces,
  assign and convert profile, process, global and spot swatches, Pantone books
  (an extra subscription since 2022), soft proofing, overprint and separations
  preview, and PDF/X export with an output intent and a rendering intent.
- **Affinity Designer and Publisher:** RGB, CMYK, Lab or grey for each
  document, a profile for each document, global and spot colours, overprint,
  and PDF/X-1a, X-3 and X-4.
- **Scribus:** full CMYK, spot colours and PDF/X through LittleCMS.
  **Inkscape** works in sRGB, so CMYK print usually goes through Scribus.
- **Canva:** RGB editing. Paid plans can export a CMYK PDF for print.
- **Figma:** sRGB or Display P3, no CMYK.
- **Label software** (BarTender, NiceLabel, ZebraDesigner): monochrome for
  thermal printers, colour for colour inkjet label printers (Epson ColorWorks,
  Primera), and spot colours for multi-colour thermal-transfer ribbons.
- **Cricut Design Space, Silhouette Studio, LightBurn:** colour or layer
  stands for an operation (print, cut, score, engrave), with registration
  marks for print-and-cut.

### 4.3 What Studio should do

- [ ] **Store** colours as CSS Color 4 values: sRGB by default, with
      `oklch()` and `display-p3` allowed. Add **global swatches** that hold a
      name, an sRGB value and optionally a CMYK value, a spot name with its
      book, and a Lab value.
- [ ] **Convert at output, not while editing.** The output profile chooses
      the colour space: mono, grey, sRGB, CMYK with an ICC profile, plus spot
      channels. Evaluate a pure-Rust colour engine that builds for WASM (moxcms
      or qcms) against the `lcms2` bindings before choosing.
- [ ] **Special channels** are spot channels with a meaning: white ink,
      varnish, foil, `CutContour`, perforation, score, engrave. In PDF they
      become Separation colour spaces. In cut and laser exports they become
      layers or operations.
- [ ] **Proof:** a read-only view of the output profile's result, opened from
      **Proof** in the meta bar, so an edit never lands on a proof (U6,
      decided 2026-12-21). Labels call it Proof too once they open as v6
      designs. Decided 2026-12-27 (E7 question 1): today's paper colour and
      thermal preview become the status bar's read-only Proof mode (E3-44),
      which stays beside the view as a quick check of the active output on
      the canvas; the view adds the choice of output, "What changes" and the
      whole sheet, and both draw through the same code.
- [ ] **Licensing.** Ship only profiles that may be redistributed, such as
      ECI's FOGRA profiles. Do not ship Pantone libraries: users name a spot
      colour and give its fallback colour.
- [ ] **First release:** sRGB, grey, mono, global swatches and spot channels.
      CMYK, PDF/X and soft proofing follow when a print shop needs them.

## 5. Native file and format registry

### 5.1 Native file: a zip package

Base64 grows files by a third, has to be decoded as one large string, and
every save, autosave, Drive thumbnail and SDK call reads it all. Make the
native file a zip package, like `.docx`, `.pptx`, ODF, EPUB and 3MF.

```text
design.mbs (zip)
  mimetype              "application/vnd.makersbrain.studio+zip", first entry, stored (like EPUB and ODF)
  document.json         structure only: pages, stories, elements, swatches, outputs, template
  resources/<sha256>    images, SVGs, PDFs and fonts, named by hash, stored without compression
  thumbnail.png         for Drive grid view and file managers
  meta.json             app version, schema version, created and modified times
```

The contract is
[`schema/studio-package.md`](https://github.com/MakersBrain/mb-studio-sdk/blob/main/schema/studio-package.md)
in mb-studio-sdk (E1-07): the layout, rules P1 to P19, the limits from X3
and X6, the reading order and the error and notice codes. The package
fixtures in
[`fixtures/package/`](https://github.com/MakersBrain/mb-studio-sdk/tree/main/fixtures/package)
and the reference reader in `mb-studio-render`'s tests are the oracle E3's
TypeScript reader must agree with.

- [ ] **Content-addressed resources.** Elements refer to resources by hash.
      Duplicates are stored once, and every entry is checked against its hash
      on load.
- [ ] **Load lazily.** Read the zip directory first, then only the entries that
      are needed. A Drive file can be read with HTTP range requests.
      Already-compressed images and fonts are stored without recompression,
      so they can be read without decompressing.
- [ ] **Store resources as blobs in the editor and in IndexedDB.** Keep
      resources keyed by hash, outside the document object. Autosave then
      writes only `document.json` and new blobs, and never re-encodes artwork.
- [ ] **Send resources to WASM once.** Register each resource with the render
      module by hash, then send only the structure. This removes the 16 MiB
      request budget workaround in batch PDF export.
- [ ] **Set limits.** Check entry counts, sizes and compression ratios before
      extracting, as the SDK's `limits` module does for other inputs.
- [ ] Keep `document.json` as JSON. Without the artwork it is small and fast
      to parse. Switch to CBOR only if profiling shows a need.
- [ ] **Flat `.mbs.json`** stays for test fixtures and small templates, such as
      the Sheets templates. Studio can open it and offers it under
      **Export > Flat JSON**. Decided 2026-12-27 (question 2 of the
      [E3 stories](stories/e3-editor-v6.md#decisions-on-the-open-questions)):
      a new design saves as a package; a design opened from a flat file
      saves back to it, keeping its name and Drive id, while it fits in
      16 MiB, and Studio offers to save a package when it no longer fits.

**Media type and extension (C4, E1-20).** Decided on 2026-12-21 (question 9
of the [E1 stories](stories/e1-v6-schema.md#decisions-on-the-open-questions)):
the package has the media type `application/vnd.makersbrain.studio+zip` and
the extension `.mbs`. The contract's `mimetype` entry holds exactly these 38
bytes (P12). The flat file keeps the extension `.mbs.json` and plain
`application/json`. The type is in the vendor tree with the `+zip` suffix of
RFC 6839, like `application/epub+zip`. It is registered with Drive only, in
the Drive UI integration of each Google Cloud project, when E3 ships;
registering it with IANA waits until other programs open Studio files. Drive
and browsers do not know the type, so a `.mbs` that a user uploads to Drive
may arrive as `application/zip` or `application/octet-stream` ("If the MIME
type can't be detected, the MIME type is set to application/octet-stream",
[Google's upload guide](https://developers.google.com/workspace/drive/api/guides/manage-uploads)). E3 therefore
registers the `mbs` extension as well as the type, sets the type on the
files Studio creates, and trusts the `mimetype` entry rather than the type
Drive reports.

- Drive: the console change is a manual step for the project owner, made
  with E3's release ([DEPLOYMENT.md](../DEPLOYMENT.md#open-with-makersbrain-studio-in-drive)).
  Opening a package through **Open with** needs no scope beyond `drive.file`
  and `drive.install`
  ([OAuth plan](studio-google-oauth-verification.md#studio-packages-mbs)).
  Google documents no thumbnail made from a zip's contents, and Drive uses
  an app's hint whenever it cannot make its own, so a save attaches the grid
  thumbnail as `contentHints.thumbnail`, as the
  [thumbnails plan](studio-drive-thumbnails-plan.md#studio-packages-mbs)
  proposes for flat files.
- What E3 changes, because today everything names only `.mbs.json` and
  `application/json`. In `packages/studio-editor/src/formats/files.ts`:
  `studioFileName`, `isStudioFileName`, `labelFileTypes` (the
  `showOpenFilePicker` and `showSaveFilePicker` types) and the download
  type of `saveDocument`, with `packages/studio-editor/tests/studio-files.test.ts`;
  and the read path, because `openDocument` and `parseDocumentStrict` read
  the file as text and parse it as JSON.
  In `apps/pwa/src`: the
  `accept` of the open inputs in `App.svelte` and `home/StudioHome.svelte`
  and the export type in `App.svelte`; in `integrations/google-drive/`, the
  **Open with** check and its messages in `session.svelte.ts` (name
  `.mbs.json`, types `application/json`, `application/octet-stream` and
  `text/plain`), the blob type of a Drive save there, the Picker's `label`
  types in `google.ts`, the `mimeType` that `create` sets in `index.ts`, the
  library's Studio-file check and 8 MiB `labelLimit` in `assets.ts`, and the
  message in `DriveDialogs.svelte`. Sheets templates stay flat under C3: the
  template inputs in `google-sheets/Review.svelte` and
  `TemplatePicker.svelte` and `pickTemplate` in `session.svelte.ts` keep
  `.mbs.json` and must refuse a package with a clear message. The browser
  tests (`tests/browser/google-drive.spec.ts`,
  `google-drive-library.spec.ts:204-205`, `mock-drive.ts`),
  `packages/studio-editor/tests/routes.test.ts:440-443` (the `.mbs.json`
  launch message) and the user guide (the file note at line 20 and the Drive
  section) follow, and so does mb-infra: its registration file
  `environments/studio-google-drive.json` has one `primaryExtension`
  (`mbs.json`), one `secondaryExtension` (`json`) and no media types, and
  `docs/google-oauth-clients.md` repeats them. The web app manifest has no
  `file_handlers`, so nothing changes there; letting the installed app open
  `.mbs` from the desktop is a separate choice, which E3 question 10 left
  out of E3 on 2026-12-27: it can follow 1.0 without a format change.

### 5.2 Format registry

Replace the ad-hoc branches in `imports.ts`, `files.ts` and the export menu
with one registry. Each format is an adapter. The contract is
`packages/studio-editor/src/formats/format-adapter.ts` (types only, internal
until E5 moves the formats to it, E1-10).

```ts
type Fidelity = 'editable' | 'placed' | 'raster';           // shown to the user before import

interface FormatContext extends EngineCall {                // signal and onProgress, as engine.ts
  readonly engine: Engine;
}

interface FormatAdapterInfo {
  readonly id: string;                      // 'mbs', 'mbs-json', 'image', 'svg', 'font', 'png', 'pdf', 'laposte', ...
  readonly extensions: readonly string[];   // 'mbs.json' before 'json'
  readonly mimeTypes: readonly string[];
  sniff?(head: Uint8Array): boolean;        // chosen by extension, then content (3.7)
  readonly explicit?: true;                 // chosen by id only, such as 'laposte'
  readonly optionsSchema?: unknown;         // drives the export dialog
  readonly readOptionsSchema?: unknown;
  readonly runsIn: 'main' | 'worker' | 'render-wasm';
  export?: ExportMethod;
}

// Writes the document, with the bytes of its resources (the pair open returns), as one file or a zip.
type ExportMethod = (
  document: StudioDocument,
  blobs: ReadonlyMap<Sha256, Blob>,
  options: ExportOptions,
  context: FormatContext,
) => Promise<ExportResult>;
// The file becomes a document: its structure and its resources as blobs by hash (3.7).
type OpenMethod = (file: File, options: ReadOptions, context: FormatContext) => Promise<OpenResult>;
// The file's content is placed on the current page.
type ImportMethod = (file: File, options: ReadOptions, context: FormatContext) => Promise<ImportResult>;

interface ContentAdapterInfo extends FormatAdapterInfo {
  readonly fidelity: Fidelity;
}
type ContentAdapter = ContentAdapterInfo &
  ({ open: OpenMethod; import?: ImportMethod } | { open?: OpenMethod; import: ImportMethod });
interface FontAdapter extends FormatAdapterInfo {          // adds faces, places nothing
  readonly fidelity?: never;
  open?: never;
  import(file: File, options: ReadOptions, context: FormatContext): Promise<FontImportResult>;
}
interface ExportAdapter extends FormatAdapterInfo {        // only writes, such as 'png'
  readonly fidelity?: never;
  open?: never;
  import?: never;
  export: ExportMethod;
}
type FormatAdapter = ContentAdapter | FontAdapter | ExportAdapter;
type ReadingAdapter = ContentAdapter | FontAdapter;
type ExportingAdapter = FormatAdapter & { export: ExportMethod };

interface OpenResult {
  document: StudioDocument;                 // no dataBase64: the bytes are in blobs
  blobs: ReadonlyMap<Sha256, Blob>;
  fidelity: Fidelity;
  notices: EngineError[];                   // such as the package notices P16 to P18
}
interface ImportResult extends ImportedContent { fidelity: Fidelity; notices: EngineError[] }    // pages, resources, stories, fonts, swatches
interface FontImportResult { fonts: Font[]; resources: ImportedResource[]; notices: EngineError[] }
interface ReadOptions { fidelity?: Fidelity; dpi?: number; pages?: number[]; settings?: Record<string, unknown> }
interface ExportOptions extends Partial<Omit<ExportRequest, 'format'>> { settings?: Record<string, unknown> }
interface ExportResult { name: string; mediaType: string; bytes: Uint8Array; notices: EngineError[] }

interface FormatRegistry {
  readonly adapters: readonly FormatAdapter[];
  get(id: string): FormatAdapter | undefined;
  match(file: File, operation: 'open'): Promise<ContentAdapter[]>;
  match(file: File, operation: 'import'): Promise<ReadingAdapter[]>;
  exporters(): ExportingAdapter[];
  open(file: File, options: ReadOptions, context: FormatContext, id?: string): Promise<OpenResult>;
  import(file: File, options: ReadOptions, context: FormatContext, id?: string): Promise<ImportResult | FontImportResult>;
  export(id: string, document: StudioDocument, blobs: ReadonlyMap<Sha256, Blob>, options: ExportOptions, context: FormatContext): Promise<ExportResult>;
}
```

- [ ] **`open` returns the structure and the blobs**, not the document alone
      (3.7): persistence stores the blobs by hash and the editor sends each to
      `engine.putResource` once. A flat file's `dataBase64` moves to the blobs,
      so both native formats open to the same value.
- [ ] **`export` takes the same pair.** The native formats and SVG write the
      resources' bytes themselves (`dataBase64` in a flat file, rule 7 of
      `studio-v6.md`; `resources/<sha256>` in a package, P15; inline data in
      today's `exportSvg`), and the engine cannot read a resource back. The
      blobs are a parameter, not a reader on the context, because a map of
      `Blob`s crosses to a worker as is and a `Blob` from IndexedDB is read
      only when an adapter needs it. Imports keep the engine's `Uint8Array`,
      which goes straight to `engine.putResource`.
- [ ] **Fidelity is declared, and reported.** A content adapter declares the
      best fidelity it reads at; each result says what it achieved, so an SVG
      outside the editable subset arrives `placed`. The font adapter and an
      export-only adapter have none. The types refuse a content adapter
      without a fidelity, or with neither `open` nor `import`.
- [ ] **Errors** are the engine's `EngineError`, so a worker adapter's error
      crosses like the engine's; the package reader uses the `package.*`
      codes of `schema/studio-package.md`.
- [ ] **Imports carry text and colours.** `ImportedContent` (3.3) carries,
      besides pages and resources, the stories its text frames show, their
      fonts and the swatches its colours name (spot and cut colours of an SVG
      or PDF).
- [ ] **La Poste stays two steps.** The panel inspects the sheet with
      `engine.importLaPoste` and keeps the stamp selection; it then opens the
      selected stamps through the `laposte` adapter (`settings: { format,
      stamps }`) and sends the result to the `pdf` export or the printer,
      never to the editor.
- [ ] **Open for E3 and E5.** Adapters take a whole `File` and export a
      whole `Uint8Array`, which rules out 5.1's lazy Drive reads with range
      requests and makes the `mbs` export build the zip in memory; revisit
      with the package reader and writer (E3) and the registry (E5). A
      `runsIn: 'worker'` adapter cannot receive the page's context (the
      engine, the signal, the progress callback), so the registry needs a
      page-side stub that forwards them, as the engine's envelope does (E5).

Today's paths and the adapter that takes each over. The file's comment gives
the line of each.

| Today | Adapter |
| --- | --- |
| `serializeDocument`, `parseDocument` (`formats/files.ts:15-29`), `parseDocumentStrict`, `openDocument`, `saveDocument`; Export JSON (with records); the PWA's open and save service; Drive open, Open with, template, library and save; the Sheets template file; templates from asset sources | `mbs-json` |
| The zip package (5.1, E1-07): nothing reads or writes it yet | `mbs` |
| `importAsset` (`formats/imports.ts:78`) for PNG, JPEG, WebP, GIF, BMP and AVIF | `image` |
| `importAsset`'s SVG branch, `placed` with `preserveSvg`; `exportSvg` (`formats/svg-export.ts:17`) | `svg` |
| `importFont` (`formats/imports.ts:330`) | `font` |
| Export PNG (`App.svelte:391-392`) | `png` |
| Export PDF (`App.svelte:391-392`), batch PDF (`exportBatchPdf`), the sheet PDF and its print window, the La Poste PDF download; `importFirstPdfPage` | `pdf` |
| La Poste: `inspectLaPosteSheet`, `selectedDocuments` | `laposte` |
| Data files (CSV, XLSX, SQLite, Parquet, JSON, Sheets) | none: the `data` layer |
| Private asset collections (`.mb-assets`), Drive link files (`.mb-link.json`) | none: the `sources` layer |
| `exportPng` for printing, with the `importAsset` that turns its PNG back into a resource; the data mapping preview; the print serialisations | none: output, through `engine.renderPage` and `PrinterClient` |

The File menu, drag and drop, Drive **Open with**, the Assets chooser and the
Sheets handoff all use the registry. Adapters run in the browser and offline.
There is no conversion service.

| Format | Open / import | Export | Notes |
| --- | --- | --- | --- |
| `.mbs` (zip), `.mbs.json` (flat) | editable | yes | Native formats. |
| SVG (with Inkscape layers) | opened: editable groups, not just one path; placed: one graphic, per U6 | per page | Extend `importedSvgElementFromSvg` to a full tree. Decided 2026-12-27 (E5 question 1): placing keeps the file whole, except the single path, QR code and barcode that are editable today; opening reads the full tree. |
| PDF | editable pages (vector, text, images) | vector, multi-page, optional PDF/X later | Roadmap step 4. Evaluate PdfCraft and VectorCraft first. hayro already renders PDFs in the SDK. In 1.0 (E5 question 3, decided 2026-12-27): pages open as colour pictures, or as the editable design when the PDF carries one (E5-22), and a first page is placed as a grey picture from the Assets panel only, reading U6 decision 6 as no editable placement in 1.0. |
| Illustrator `.ai` | editable when it has PDF content | no | Roadmap step 4. In 1.0 (E5 question 4, decided 2026-12-27): pictures through its PDF content, one page per artboard, placed like a PDF; editable with E8. |
| PPTX | editable slides as pages | later | Port `tools/pptx-to-label` to a TypeScript worker. |
| PNG, JPEG, WebP, AVIF, GIF | placed | PNG, JPEG, WebP at a chosen DPI | Keep the original bytes of PNG, JPEG, WebP and still GIF; AVIF and BMP become PNG with transparency kept, as do animated images, as their first frame (E5 question 2, decided 2026-12-27). |
| TTF, OTF, WOFF, WOFF2 | font | embedded in PDF | Already supported. |
| Cut and engrave (SVG, DXF) | no | yes | Paths on cut, score and engrave layers, from the spot channels. |
| CSV, XLSX, SQLite, Parquet, JSON, Sheets | data | no | Already supported: the file readers are in the package's `data/workers/` (E0-17), Sheets in the PWA's Drive integration. No change. |

EPS and DOCX are out of scope. Add an adapter only when a user workflow
needs it.

## 6. Output profiles and printing

An `OutputProfile` describes where the design goes. A document can have
several, for example "M110 50×30" and "A4 office print". The contract is the
`outputProfile` definition of the v6 schema, and mb-printer-sdk's
`schema/studio-output-profile.md` says who checks each field and which
printer models and media presets the printer fields may name (story E1-08).

```ts
// Stored in the document: the intent only (decision D4).
interface OutputProfile {
  id: string;
  name: string;                                   // "M110 50×30", "A4 office print"
  kind: 'thermal' | 'label-sheet' | 'page-print' | 'pdf' | 'image' | 'cut';
  pages?: string[];                               // absent: every page
  colour: { space: 'mono' | 'grey' | 'srgb' | 'cmyk'; icc?: string; spots?: 'separate' | 'process' | 'omit' };
  dpi?: number;                                   // required for thermal and image
  raster?: { dither; threshold };                 // page default of a mono output
  media?: { preset?; printableBounds?; continuous? };          // the trim shape stays on the page (W1)
  imposition?: { sheet; firstSlot?; fillOrder? };              // n-up, labels on A4
  marks?: { crop?: boolean; bleed?: boolean; registration?: 'none' | 'generic' | 'silhouette' };
  printer?: { model?: string; density?: number };              // a printer model, never a device
}

// Kept on the device, in preferences, one per document and profile (E1 question 6).
// Never saved in the document. mb-studio: src/output/output-binding.ts.
interface OutputBinding {
  documentId: string;                             // the document's id
  profileId: string;                              // one of that document's profiles
  route: 'web-bluetooth' | 'web-usb' | 'web-serial' | 'local-api' | 'cloud-api' | 'browser-print' | 'download';
  printerId?: string;                             // agent connection or cloud printer
}
```

The routes are today's route ids: `web-bluetooth`, `web-usb` and `web-serial`
for direct browser printing, `local-api` for the local agent and `cloud-api`
for `mb-print-cloud`. `browser-print` (the system print dialog) and
`download` come with E6a. The agent's transports of section 6.1 (TCP 9100,
IPP, CUPS and the Windows spooler) are printers behind `local-api`, not routes
of their own.

A shared file never names a device, account or token. When a document has no
binding for a profile, on another device or on first use, Studio proposes the
printer last used for a profile of the same kind and printer model, then
asks once.

Where today's settings go once the editor is on v6 (E1 changes no
preference module; decided 2026-12-27, question 5 of the
[E6a stories](stories/e6a-outputs.md#decisions-on-the-open-questions): the
bindings come with E6a-07, not E3, and E3 keeps today's single selected
printer and writes a thermal profile's `printer.model` as intent only):

- `defaultPrinterId` and `defaultRoute` (`preferences.ts:15-16`) become the
  first binding of a thermal profile in E6a-07. `defaultPrinterId` is a
  printer model id, so it chooses the profile, the one with that model or
  else one with no model, and the binding's printer is the one the route
  saved (the agent's connection or the cloud printer).
- `continuousPrint` (per printer) stays a job option.
- `sheet` preferences become the defaults Home offers for a `label-sheet`
  profile (E7).
- `media.dpi`, `printableBounds` and `continuousSettings` move to the
  profile.
- The round trim and the bleed stay on the page (W1).

### 6.1 Separate the page language from the transport

Today a protocol means both the printer's command language and how bytes
reach the printer. Split them, so every language can use every transport
that suits it.

| Page language | Printers | Notes |
| --- | --- | --- |
| Phomemo, Brother raster | Existing | Keep. |
| **ZPL II** (and EPL2) | Zebra. Honeywell, TSC and others can emulate it. | Start by sending the page as a raster with `^GF`, which is exact. Later, use native barcodes and stored formats (`^DF`/`^XF`) so large batches send only the changing fields. |
| **TSPL / TSPL2** | TSC and many low-cost 4×6 shipping-label printers (Xprinter, Munbyn, iDPRT and others) | Covers many makers' shipping printers. |
| **ESC/POS** | Receipt printers (Epson, Star in emulation, many generic ones) | Receipts and tickets at markets and fairs. Fits Odoo point of sale. |
| **Epson ESC/Label** | ColorWorks colour label printers | Full-colour product labels. Consider it after the colour pipeline. |
| DYMO LabelWriter, Niimbot | Popular among makers | Add as SDK providers when users ask. Newer DYMO models only accept their own RFID-tagged labels. |
| **IPP Everywhere** (PDF, PWG raster, JPEG), AirPrint (URF), Mopria | Almost every network printer since about 2015 | Driverless. |
| HP-GL/2, GP-GL, G-code | Vinyl cutters, plotters, laser engravers (GRBL) | Later. SVG and DXF export cover these first. |

| Transport | Reaches | From the browser? |
| --- | --- | --- |
| Web Bluetooth, WebUSB | Phomemo, Brother, Niimbot and some USB label printers | Yes. Check WebUSB access per device. |
| Web Serial | Serial and some USB-serial receipt and label printers | Yes, Chromium only. |
| Raw TCP 9100 (AppSocket/JetDirect) | Network ZPL, TSPL and ESC/POS printers | No. Goes through the local agent. |
| IPP / IPPS, found by mDNS (`_ipp._tcp`) | Office printers | No. Goes through the local agent. |
| CUPS (Linux, macOS), Windows print spooler | Any printer that has an installed driver | No. Goes through the local agent. |
| Browser print dialog | Any printer the computer can print to | Yes. Uses the vector PDF at its exact size. |
| `mb-print-cloud` | Any of the above at a workshop | Yes. |

### 6.2 Order of work

Release 1.0 (flyers and leaflets, price tags; decision D3):

1. **Browser print dialog** with the vector PDF. No setup.
2. **General imposition:** n-up and label sheets on any paper, with crop
   marks. Decided 2026-12-27 (E6a question 7): registration marks are
   hidden in 1.0 and offered on cutter outputs from 1.1; the engine still
   draws `generic` marks when a file asks for them.

Release 1.1 (shipping labels, print-and-cut):

3. **ZPL and TSPL** as rasters, through the agent over TCP 9100 and USB, and
   over WebUSB or Web Serial where the device allows it.
4. **Print-and-cut and cut exports:** a `CutContour` spot channel in the PDF,
   registration marks for the cutters chosen in spike S10, and SVG and DXF
   cut files.

Later:

5. **IPP Everywhere** through the agent, using the existing IPP codec, with
   CUPS and the Windows spooler as fallbacks.
6. **ESC/POS** when receipts become a workflow.
7. Direct cutter languages (HP-GL/2, GP-GL, G-code) if users ask.

- [ ] Turn `PrinterSdk` into a `PrintTarget` interface with capabilities
      (colour, media sizes, DPI, cutter, continuous) and `prepare → preview →
      submit`. The editor hides options that the selected target cannot use.
- [ ] Extend the `mb-print-cloud` job contract so it can carry rendered pages
      and a profile, not only label documents. Update `mb-printer-cli` and
      the Sheets add-on together, because they share the contract.

## 7. Editor and PWA changes

- [ ] **Home.** "New" offers Label, Label sheet, Page (A4/Letter/A5),
      Card, Poster, Custom size, and recent templates. Each sets up the page
      size and a default output profile.
- [ ] **Pages panel.** Thumbnails, add, duplicate, delete, reorder by drag,
      keyboard and touch, and a different size per page. An added page takes
      the size of the current page. One undo history per document: undoing a
      change on another page goes to that page. Selection is per page, and
      the clipboard is shared, so elements paste in place on another page
      (U2, decided 2026-12-21). Decided 2026-12-27 (E3 question 3): E3
      builds it, the panel on desktop and tablet and the strip on phones
      (E3-33 to E3-36).
- [ ] **Panels that depend on the profile.** Dithering and its threshold
      appear for every black and white output (U4, decided 2026-12-21).
      Density, continuous length and printer presets appear only for thermal
      profiles. Bleed, crop marks and spot channels appear for print, PDF and
      cutter profiles. Decided 2026-12-27 (E6a question 1): these are the
      Output section of the inspector, which E7 builds with the meta bar's
      output; E6a's Output panel form (U4) follows the same rules.
- [ ] **Swatches panel** with global colours and spot channels.
- [ ] **One export dialog.** Choose a format from the registry, set its
      options from `optionsSchema` and see a preview. Pages, records and
      copies are chosen in the same way for every format.
- [ ] **Copy.** Replace "label" with "design" or "page" where the text is not
      specific to labels. Update the user guide and the device guide.
- [ ] **Batches (decision D5).** Each record produces a full copy of every
      page. The same batch can go to a PDF, to n-up sheets or to a thermal
      job. n-up imposition takes single-page designs first. Duplex printing
      is out of release 1.

## 8. Order of work

Each phase ships on its own, keeps thermal labels working and passes the
browser suite. Commit each move separately from behaviour changes, as the
[refactoring plan](code-refactoring-plan.md) did.

0. **Layers, with no behaviour change.** Move the files into the layer folders
   (3.4), add the lint rules and the subpath exports. Split `Canvas.svelte`
   (3.5) and `App.svelte` (3.6). Replace the `LabelEditor` props with
   `StudioServices`.
1. **Contracts.** With the SDK owner, agree the v6 schema (pages, stories,
   swatches, every element kind), the `.mbs` package layout, `OutputProfile`,
   `FormatAdapter` and the `Engine` API. Generate the Rust and TypeScript
   types. Put the schema, its fixtures and the one-time v5 to v6 converter
   (`tools/convert-v5`) in `mb-printer-sdk`, where the converter can use the
   v5 types without a dependency between the two repositories. Phase 2 moves
   all three to `mb-studio-sdk` with their history.
2. **SDK split, still on v5.** Extract `mb-studio-sdk` with
   `mb-studio-render`, and keep `mb-printer-sdk` for printers (3.2). Set up
   the second pin in the editor and the CLI. Build the two WASM packages, the
   resource store by hash and the worker host. Thermal fixtures stay
   byte-identical. Leave the v3 import (`import_v3`, `import_v3_json`) out of
   both repositories: the editor stopped calling it on `main`.
3. **Editor on v6.** Switch the editor to the generated types. Add pages
   with the Pages panel and phone strip (U2; E3 question 3, decided
   2026-12-27), profiles, the zip package and the blob store. Delete
   `sdk-document.ts`, `editor-metadata.ts`, `thermal-svg.ts` and
   `thermal-qr.ts`. Evaluate templates through the inline engine and
   delete the TypeScript copies.
   Convert every known v5 file (D6): the existing Studio file, the Sheets integration
   templates such as `atelier-products.mbs.json`, the test fixtures, and any
   v5 files in the team's own Drive folders. When someone opens a v5 file
   later, Studio says that the file uses an old format and cannot be opened.
   Then delete the converter. Decided 2026-12-21: documents stored in the
   browser (library, autosaves, recent list and the
   `makersbrain.sheets.layout` key) are not migrated, converted or
   exported. Studio v6 clears that storage, since it does not open v5
   content (D6). Users start from their v6 files and choose Sheets library
   templates again, because mappings saved against them stop working
   ([Sheets template contract](../integrations/google-sheets/README.md#template-contract-for-v6-c3)).
   Decided 2026-12-27 (E3 question 4): the clear also takes those
   documents' data rows (`templates`) and blobs, and keeps the private
   assets, preferences, favourites, the print job journal and the Drive
   asset cache; Home says so once per browser profile.
4. **Scene and backends.** Add the scene, native drawing of every element
   kind, RGBA rendering, the vector PDF backend with sRGB, grey and spot
   channels, and the SVG backend. Delete `svg-export.ts` and
   `text-runs-svg.ts`. Move dithering to `mb-printer-core`. Re-baseline,
   once, the thermal fixtures that hold outline-font text (3.2).
5. **Registries.** Add the element kind registry. Move the current imports
   and exports into format adapters. Then add a full SVG tree import, keep
   original image bytes, add raster export at a chosen DPI, cut files and
   the PPTX port.
6. **Outputs.** Build `output/` with `PrintTarget`, then work through
   section 6.2. Add page languages to `mb-printer-core/language/`. E6a
   also builds U4's Output panel and Review's Print tab, the print half of
   U5 (E6a question 1, decided 2026-12-27).
7. **UI.** Add the Home chooser, swatches, the export dialog, the Proof
   view, the meta bar's output, and the Output section of the inspector
   (the panels that depend on the profile). This fits stage 5 or later of
   the [UI port](mb-studio-ui-port-plan.md). Decided 2026-12-27: the Pages
   panel is phase 3's (E3 question 3), and U4's Output panel and Review's
   Print tab are phase 6's (E6a question 1); E7 keeps U1, U3 and U6 and
   shares U4 and U5 with E6a.
8. **PDF and Illustrator editing, forms and signatures,** following roadmap
   step 4, as adapters on the new model.
9. **On demand:** CMYK and PDF/X with soft proofing, ESC/Label colour labels
   and flow mode (section 2.1).

## 9. Decisions

Settled on 2026-12-20:

- Fixed layout first. Flow mode comes later, as a mode of the same document.
- Split the SDK into a render crate and a printer crate.
- The native file is a zip package. Flat JSON stays for fixtures and small
  templates.
- ZPL, TSPL and IPP are planned. ESC/POS, ESC/Label, DYMO, Niimbot and cutter
  languages are added when there is demand.
- Product decisions D1 to D8 (section 10.2): four new workflows, delivered
  as 1.0 (PDF, price tags) and 1.1 (shipping labels, print-and-cut). Makers
  using Studio standalone. The document stores intent only. A full copy of
  every page per record. No v5 import. English first. No pilot users for
  now.
- Two SDK repositories: a new `mb-studio-sdk` for the schema and the
  renderer, and `mb-printer-sdk`, which keeps its name, for printers. The v6
  schema and the converter start in `mb-printer-sdk` in phase 1 and move
  with the extraction in phase 2 (3.2).

Settled on 2026-12-21, when the product owner accepted the recommended
answers to the twelve E1 questions
([stories/e1-v6-schema.md](stories/e1-v6-schema.md#decisions-on-the-open-questions)):

- One v6 schema with generated Rust and TypeScript types: typify after a
  normalisation step and json-schema-to-typescript, with hand-written Rust
  types and a conformance test as the fallback. The translation layer is
  deleted.
- Crate and package names as in 3.2: `mb-studio-sdk`, `mb-studio-render` with
  the `model` feature, `mb-studio-wasm` and `@makersbrain/studio-sdk`.
- Every output profile gets a page raster default, `raster: { dither,
  threshold }`, which an image's `rasterHint` overrides. A `lineHeight` left
  out means the v4 layout. `crop` is in permille of the source. The path
  generator units, no marks on thermal output and groups passing their
  visibility, locking, opacity and zone to their children (schema changes S4,
  S5 and S8) are accepted.
- The v5 converter stays in Rust in mb-printer-sdk. A binding belongs to a
  document and a profile. E3 keeps a v6 to v5 print projection for the agent
  and the cloud until C2 deletes it.
- Packages ignore entries the contract does not define, store resources
  without compression, and repeat the times in `meta.json`, where
  `document.json` wins. The media type is
  `application/vnd.makersbrain.studio+zip` with the `.mbs` extension,
  registered with Drive only. Document limits follow X3, with 10,000 elements
  per document and flat files capped at 16 MiB.
- Thermal output stays byte-identical for the bitmap face and for elements
  that are not text. Outline-font text follows the new layout engine, so
  its thermal fixtures are re-baselined once in phase 4 (spike S2).

Settled on 2026-12-27, when the product owner accepted the recommended
answers to the 42 questions of the
[E3](stories/e3-editor-v6.md#decisions-on-the-open-questions),
[E5](stories/e5-registries.md#decisions-on-the-open-questions),
[E6a](stories/e6a-outputs.md#decisions-on-the-open-questions) and
[E7](stories/e7-ui.md#decisions-on-the-open-questions) stories:

- E3 builds the Pages panel and phone strip (U2). E6a builds U4's Output
  panel and Review's Print tab and owns output bindings (E6a-07). E7 keeps
  U1, U3 and U6 and builds the meta bar's output, the Output section of the
  inspector, the export dialog, the Proof view and Home's New. E3-44's
  Proof mode stays beside the Proof view (4.3, 6, 7, 8).
- New designs save as `.mbs` packages; a flat file opened saves back flat
  while it fits in 16 MiB (5.1). A placed SVG stays one graphic, a PDF page
  can still be placed as a grey picture, and Illustrator files open as
  pictures until E8 (5.2). Registration marks are hidden in 1.0 (6.2).
- X2 is measured at 4x CPU throttling in desktop Chromium, with one phone
  run before 1.0, and its 100-page PDF in 30 s is E4's vector PDF. An
  engineering decision taken with the answers: E6a-04b and E6a-11 keep
  their own budget, 100 imposed sheets in under 30 s at 4x, because
  imposition is E6a's code (10.6).
- E7 owns the message catalogue and the French batch for 1.0 (D7). Saving
  an export to Drive comes after 1.0 unless its gates have passed by E7-22
  (3.7). Measuring between two layers and a reference object for align and
  distribute come after 1.0.

Settled on 2026-12-28, when the product owner had an agent take five
pending decisions on their behalf:

- **The S2 keystroke gate passes on the flagship.** E4 can start. A
  mid-range Android phone runs the S2 harness during E4, before E4 commits
  to the engine-driven text editor, and X2's manual run before 1.0 stays as
  the backstop. E4 lays out one paragraph per keystroke, with a layout cache
  per paragraph.
- **The narrow-box soft hyphen goes upstream, and E4 carries the fix.** The
  product owner proposes the one-line change on linebender/parley#999
  personally, in their own words (Linebender's policy on LLM
  contributions). E4 pins a MakersBrain fork branch, #999's head plus that
  change and its test, through the workspace `[patch.crates-io]`, without
  waiting for upstream's answer, and returns to upstream once a parley
  release carries both. No mb-studio-render release ships text layout to
  crate users until then.
- **E3-11: the print matches the canvas everywhere.** Unedited files print
  as before. A filled shape given an outline prints it, and an older file's
  filled shape without an outline colour prints none once edited (about 530
  to 670 dots fewer than the build before). A shape with neither fill nor
  outline prints nothing, where the label was refused. This amends E3-11's
  "labels unchanged" for edited shapes.
- **The SDK's ellipse outline is fixed.** mb-studio-sdk's `ellipse()` prints
  the ring inside the ellipse's box, the inset rule of `rect()` and the
  canvas, in a change of its own with re-baselined goldens: a deliberate
  break of thermal byte identity for outlined ellipses. mb-studio and
  mb-printer-cli each take it with a pin bump. mb-printer-sdk main no longer
  has a renderer, so nothing changes there.
- **E3-51 bounds a PDF with the WebAssembly memory and a worker**, not with
  a walk of its bytes or a patched hayro. The PDF calls run in a fresh
  worker with a memory maximum of at most 512 MiB and a time limit. A trap
  at the maximum or a timeout is `pdf.too_large`, and the 25-megapixel
  refusal of images inside a PDF is dropped. Native callers stay unbounded,
  as documented; one taking untrusted PDFs runs the import in a child
  process with a memory limit and a timeout. E3-51's criteria are amended
  with its numbers when it lands.

Settled on 2026-12-28, when the product owner had an agent take the E4
questions
([stories/e4-scene-backends.md](stories/e4-scene-backends.md#decisions-on-the-open-questions)):

- **E4 builds the engine-driven text editor, behind gates.** E4-41 to E4-44
  and E4-48 are built after the mid-range phone run (E4-36) and the input
  spike (E4-40); E4-22 and E4-37 ship without waiting for them. The switch is
  per browser: a browser where IME or autocorrect is unreliable, or where the
  screen reader check (E4-44) has not passed, keeps the DOM editor with the
  line jump, and the DOM editor stays in 1.0 anyway for text on a path. Gboard
  composes Latin words too, so E4-48 is the Android gate for Latin; a CJK-only
  failure does not block. The whole editor moves to 1.1 if the phone misses
  the keystroke budget with the input proxy, or if E4-41 to E4-44 and E4-48
  pass 15 developer days without meeting their criteria.
- **The agent and the cloud print the engine's lines.** Through the agent,
  each line piece becomes a native v5 text element at the engine's x and
  baseline, with `no-wrap`, the shrink scale and the soft hyphen's character,
  because v5 pastes an SVG as an opaque white rectangle. Through the cloud, an
  SVG of the engine's glyph outlines, black as today. `text-runs-svg.ts` is
  deleted. The emulator check compares lines, their text and baselines within
  one dot, and records glyph differences.
- **Four more causes join the one re-baseline.** Unfitted QR codes, 96 dpi
  drawings, `cover` images and crops change with outline text; group opacity
  changes nothing. Every re-baselined QR code must decode from its printed
  dots, the dots backend draws paths without anti-aliasing as v5 draws native
  shapes, and the guide and release notes name the causes.
- **A line is the segment through the middle of its box.** The scene, the
  projection and the canvas draw every v6 line there, whatever its cap, dash
  or height, and E3-52 is amended: the editor writes every line it edits with
  a box of no height, drawn lines included. v5's diagonal is read only where
  v5 becomes v6 or the editor's model (`printed_line`, `diagonalLine`).
  Changed on 2026-12-29 by an owner decision taken by an agent, after E4-05's
  review found that the 2026-12-28 wording read a solid line in a box with a
  height as its diagonal, from E3-52's reading of v5 files.
- **The Studio design in a PDF is opt-in.** "Include the Studio design" is an
  option on Export PDF and on `pdf` outputs, off by default, because the
  package carries full font files and every data record. System print, label
  sheet and thermal PDFs never carry it. It is disabled when a font's licence
  does not allow it, and with data records the dialog says the PDF includes
  them. PDF/A-3b is claimed only when krilla's validation passes. This amends
  E5-20 and E7-13a.
- **SVG export converts text to outlines by default.** Cutting and engraving
  software asks for outlines. "Keep as text" embeds only fonts that allow
  editing and subsetting; others become outlines with a notice. This amends
  E5-15.
- **The renderer's limits.** 200 pages per document, no limit per call, 50
  megapixels per decoded image (back to 25 if the phone cannot hold it) and
  128 MiB per rendered page. The job limit is 1,000 labels including copies,
  each page of a multi-page design counted, enforced by the engine. The editor
  checks the image limit when an image is placed.
- **The crate archive, an engineering decision.** While a fork is patched in,
  the attached crate is tested without text layout and PDF export, and turning
  either on names the fork. mb-printer-cli keeps those features off or adds
  the same patch.
- **Group opacity multiplies,** as E1 settled. A later story that gives groups
  their own opacity in the editor first switches every backend and the canvas
  to isolated groups, in one change.
- **The shared dev shell does not change.** CI installs the PDF tools with
  apt; local runs use `nix shell` for them, or leave the PDF tests to CI.

The other three were accepted as recommended: the canvas shows a missing
character as Adobe NotDef's box with a notice, 1.0 lays out Latin, Greek and
Cyrillic, and the v5 dithering copy stays until C2.

Settled on 2026-12-28, when the product owner had an agent take three
departures that E3-52's review found
([stories/e3-editor-v6.md](stories/e3-editor-v6.md#e3-52-put-a-line-where-it-prints)):

- **An unedited diagonal line sits within 1.5 screen pixels of its
  preview.** The SDK draws a line it draws itself from the centre of its
  box's first dot to the centre of its last, up to half a dot nearer level
  at each end than the box's diagonal, which the canvas shows. So at 200%
  an unedited line whose file box the document keeps (it has a `lineBoxes`
  entry) and which the SDK draws along that box's diagonal is within one
  and a half screen pixels of its thermal preview; every other line within
  one. Firefox and WebKit must pass at the same limits in CI.
- **"Prints where it did" means the line keeps its place and the rows its
  outline covers print dot for dot.** Rows that the old 96 dpi drawing of a
  dashed, dotted or capped line printed outside its outline, scaled into a
  box taller than the line, are dropped once the line is edited. Tests keep
  both halves: the kept rows match, and no other row has ink. After the
  third review the same agent added: an edited dashed or capped line 0.1 to
  0.25 mm wide prints whole rows where the SDK places its outline's box, as
  a solid line of that width does, at most one dot from the outline. The
  SDK rounds a box's centre to a dot (`placement_px`), so at 203 dpi a 0.1
  mm line prints a row wholly outside its outline at 13 of 126 sub-dot
  positions, as a solid 0.1 mm line does; "the rows its outline covers and
  no other" is not promised.
- **"Unedited files print as before" covers the thermal routes until
  E3-21:** the save, the preview, print, the thermal PNG and PDF exports and
  the length of a fit-content label. Outputs drawn from the canvas follow
  the canvas: Export SVG (`apps/pwa/src/App.svelte:409`), Export print PNG,
  which draws that SVG (`ui/canvas/print-image.ts:77`), and the data mapping
  preview (`ui/data/DataMapping.svelte:89`) draw an unedited diagonal line
  along its box's diagonal, where it prints, where they drew it level across
  the middle of its box. After the third review the same agent held this
  criterion hard for a drawn line of no height (a box 1 or 2 µm high) that
  an editor before E3-52 or another writer saved with its drawing that
  size: the document keeps its box, and the writer its drawing's box and
  size, until the line is edited, though the drawing prints a hairline or
  nothing (a 0.1 mm dashed line nothing, a 0.3 mm one row 64 alone); the new
  rules apply once it is edited. From E3-21 the thermal routes send v6, and
  the next paragraph names what changes.

Settled on 2026-12-29, when the product owner had an agent take two
questions of E3-21's review (decisions 16 and 17 of the
[E3 stories](stories/e3-editor-v6.md#decisions-on-the-open-questions)):

- **E3-21 is split.** E3-21 moves the outputs (the thermal preview, the
  fit-content measurement, Export PNG and PDF, the batch and sheet PDFs
  and the pages a print sends) to the v6 engine. E3-21b moves the `Engine`
  object in place of `validateV6` and `StudioValidator`, La Poste, PDF
  import, sheet planning and `planPrint`, and merges before E3-23. Batches
  move with template evaluation in E3-22.
- **From E3-21, an unedited v5 file's outputs are v6's.** v6 has no place
  for a v5 line's diagonal box, for an older drawn line's 1 or 2 µm box,
  or for a crop outside its range, so once the outputs send v6 such a file
  previews, exports and prints as its `v6` record and the converter's
  output do, while it saves byte for byte until E3-23: a diagonal line
  prints along the same diagonal with its outline's own width, a
  fit-content roll whose lowest ink is such a line can be one dot row
  longer (`media-continuous-fit` 23.271 mm for 23.146 mm, measured from
  what prints), an older drawn line of no height prints its outline where
  it printed a hairline or nothing, and an out-of-range crop prints
  clamped. This amends "labels unchanged" for E3-21 and the bullet above.
  E3-21b also fixes a v5 renderer fault the review's figures showed: a
  rotated element's ink beyond the canvas was lost before it was turned,
  cutting the end of a steep diagonal line near the label's edge. Decision
  19 of the E3 stories names what that fix changes: rotated elements print
  whole at the edge, a wide rotated stroke keeps its ends and corners, the
  label's first column and row are read as any other, and a rotated part
  needing a layer past 100 million pixels is refused as too large.

Settled on 2026-12-29, when the product owner had an agent take two
questions of E4-11's review (decisions 21 and 22 of the
[E4 stories](stories/e4-scene-backends.md#decisions-on-the-open-questions)):

- **A line feed starts a line in the bitmap face too.** Text in
  `bitmap-8x8` without styled words prints a line feed as a new line from
  E4-22, as the canvas, styled text, outline text and every design tool
  show it, where v5 printed it as an empty cell or, when the text wraps, a
  space. Text without a line feed keeps its bytes, and no corpus record
  changes; the re-baseline names the cause, `bitmap-line-feed`, and the
  agent and the cloud print such text line by line (E4-35). This amends
  the bitmap face's byte identity (3.2), as E3-11's rule amended "labels
  unchanged" for edited shapes.
- **A text frame clips at its box, not at its inset,** in every face, as
  the canvas and CSS padding clip.

Proposed in section 3, to confirm:

- Every output is written once, in Rust, through the scene. Template
  evaluation moves to Rust only.
- One npm package, split into layers that lint enforces.
- Element kinds, formats and output targets are registries.

Still open:

- Whether the canvas eventually draws from the scene instead of the DOM.
- Which colour engine to use (moxcms, qcms or lcms2), and when a print shop
  needs CMYK.
- Which text layout engine to use for flow mode (parley or cosmic-text), and
  whether the canvas switches to it for every text element.
- Licensing: record the origin and revision of every new crate or copied
  parser, and check it against AGPL-3.0-or-later as roadmap step 4 requires.

## 10. Before writing the stories

The stories hang on the epics below. Each item in this section names the
epics it blocks and how to settle it: a **decision** (the product owner
answers), a **spike** (time-boxed code that ends with a short decision
record), **design** (a reviewed prototype, as in the
[redesign handoff](mb-studio-redesign-handoff.md)) or a **contract** (agreed
with another repository). Each item gives a recommended answer to start from.

### 10.1 Epics

| Epic | Phase | Release | Blocked by | Stories can be written |
| --- | --- | --- | --- | --- |
| E0 Layers and component split | 0 | 1.0 | nothing | written: [stories/e0-layers.md](stories/e0-layers.md) |
| E1 v6 schema and contracts | 1 | 1.0 | S1 | written: [stories/e1-v6-schema.md](stories/e1-v6-schema.md); its twelve questions decided |
| E2 SDK split and engine | 2 | 1.0 | S3, C1 | written: [stories/e2-sdk-split.md](stories/e2-sdk-split.md); its fifteen questions decided |
| E3 Editor on v6: pages, profiles, package | 3 | 1.0 | E1, S7, C3, C4, X2 | written: [stories/e3-editor-v6.md](stories/e3-editor-v6.md); its fifteen questions decided |
| E4 Scene and backends | 4 | 1.0 | S2, S4, X5 | written: [stories/e4-scene-backends.md](stories/e4-scene-backends.md); its thirteen questions decided |
| E5 Registries: formats and element kinds | 5 | 1.0 | E1, X6 | written: [stories/e5-registries.md](stories/e5-registries.md); its nine questions decided |
| E6a Outputs: system print, imposition | 6 | 1.0 | E3, E4, E5 (U4 and U5 decided) | written: [stories/e6a-outputs.md](stories/e6a-outputs.md); its ten questions decided |
| E6b Outputs: ZPL and TSPL, print-and-cut | 6 | 1.1 | S8, S9, S10, C2, C5 | after those items |
| E7 UI: Home, swatches, export, proof | 7 | 1.0 | U1 to U6 | written: [stories/e7-ui.md](stories/e7-ui.md); its nine questions decided |
| E8 PDF and Illustrator editing, forms, signatures | 8 | later | S5 | after S5 |
| E9 CMYK, PDF/X, soft proofing | on demand | later | S6, a print shop partner | when a print shop needs it |
| E10 Flow mode | on demand | later | S2 | when letters or booklets become a workflow |

E0 needs no decision. The first part of the UI port, stages 1 to 6, is
finished, so the component split does not collide with it.

### 10.2 Product decisions

D1 to D8 were settled with the product owner on 2026-12-20.

| # | Question | Decision |
| --- | --- | --- |
| D1 | Which workflows define release 1? | Today's label workflows (thermal labels, label sheets, data batches) keep working unchanged. Four new workflows: **A.** a card, flyer or leaflet exported as a vector PDF and printed on an office or home printer. **B.** price tags and product labels from inventory data, n-up on A4 with crop marks. **C.** 4×6 shipping labels on a ZPL or TSPL printer. **D.** print-and-cut stickers and cut files. Receipts come later. |
| D2 | Who are the stories written for? | Makers and small workshops using Studio standalone, without a MakersBrain login: the Studio row of [PRODUCT-REQUIREMENTS](../../PRODUCT-REQUIREMENTS.md). |
| D3 | How is release 1 delivered? | **1.0:** workflows A and B (phases 0 to 5, system print, imposition), with no new hardware. **1.1:** workflows C and D, after the ZPL and TSPL printers are qualified and the agent's security model is decided. IPP, ESC/POS and PDF editing come later. |
| D4 | What does the document store? | The intent only: page size, colour space, marks, bleed and optionally a printer model and media preset. The device keeps the printer, route, pairing and tokens (`OutputBinding`, section 6). |
| D5 | How do batches work with several pages? | Each record produces a full copy of every page. n-up imposition takes single-page designs first. Duplex printing is out of release 1. |
| D6 | Which older files still open? | None. Known v5 files are converted once with a converter that is then deleted. A v5 file opened later shows that it uses an old format. The editor no longer opens v3 files (done on `main`); the SDK's v3 import is left out of the split (phase 2). |
| D7 | Languages | English first. French copy is added in one batch before each release. For 1.0, E7 owns the message catalogue and the French batch (E7-24, E7-25a and E7-25b; E7 question 6, decided 2026-12-27). |
| D8 | Pilot users | None for now. The team buys or borrows the printers and cutters that S8 and S10 need, and `mb-printer-emulator` covers the automated tests. Pilot users can be added later. |

No success measures are defined for release 1.

### 10.3 Spikes

| # | Question | Done when | Blocks |
| --- | --- | --- | --- |
| S1 | v6 schema workshop: pages, stories, swatches, profiles, every element kind, units (the SDK stores integers in micrometres, the editor uses millimetre floats), ids unique across pages. Done: in mb-printer-sdk, [`schema/studio-v6.schema.json`](https://github.com/MakersBrain/mb-printer-sdk/blob/main/schema/studio-v6.schema.json), described in [`schema/studio-v6.md`](https://github.com/MakersBrain/mb-printer-sdk/blob/main/schema/studio-v6.md), with [`fixtures/v6/`](https://github.com/MakersBrain/mb-printer-sdk/tree/main/fixtures/v6) ([v6-schema/](v6-schema/README.md) points there). W1 to W14 are decided, and E1-01 applied the review changes S1 to S8 of the E1 stories' Appendix C with the decisions on questions 2 to 4 and 11, so the schema is no longer a draft. E1-03 moved it to mb-printer-sdk, its one owner, where CI validates every fixture. | A `studio-v6.schema.json` with fixtures for a label, a two-page leaflet and a batch | E1 and everything after it |
| S2 | Text layout: can the canvas use the engine's line breaks for every text element at editing speed? Parley, cosmic-text, or rustybuzz with our own line breaker? | Measured on a phone with 200 text elements, with the same line breaks on the canvas, in the PDF and in thermal output. Done on throttled desktop Chromium, and on 2026-12-27 on a Pixel 9 Pro (a flagship) in Chrome at 1x, 2x and 4x CPU throttling, 2x standing in for a mid-range phone: the frames in view painted within 28.4 ms and all 200 frames within 412 ms (p95) at every rate; a keystroke repainted its frame within 8.9 ms unthrottled, but throttling did not slow the keystroke on this phone, so that budget is shown on the flagship only and stays for X2's manual mid-range run before 1.0. The soft-hyphen fix is linebender/parley#999 (approved, not released), tested on 2026-12-27: E4 pins it with a workspace patch, and no mb-studio-render release relies on soft hyphens until a parley release carries it; left open, a line whose first break is a soft hyphen can pass its box by up to one hyphen's width when the text before it nearly fills the box (in the spike's corpus only in boxes of 17 mm or less, wider with larger type): [record](spikes/s2-text-layout.md). | E4, E10 |
| S3 | Render WASM size and start-up. Can the inline host be the full module, or does it need a small build (templates and text metrics only)? | Size, cold and warm start time, offline cache behaviour. Done: [record](spikes/s3-wasm-size.md). | E2 |
| S4 | PDF backend: krilla or pdf-writer. Check font subsetting, spot colours, embedded files (the Studio package), PDF/X readiness and WASM size. | A two-page PDF with text, a gradient, an image, a spot colour and the embedded package, checked in two PDF readers. Done: [record](spikes/s4-pdf-backend.md). | E4 |
| S5 | PdfCraft and VectorCraft against our PDF, `.ai` and Inkscape fixtures (roadmap step 4) | A fixture report and a pinned revision, or a rejection | E8 |
| S6 | Colour engine in WASM: moxcms, qcms or lcms2 | One RGB to FOGRA39 conversion checked against a reference | E9 only |
| S7 | Zip package: fflate in TypeScript or the zip crate in WASM. Reading parts of a Drive file with HTTP range requests. | A 50 MB package opened lazily from disk and from Drive. Done from disk in Chromium, Firefox and WebKit and from a Drive-like server: a TypeScript reader and writer in the engine worker, no zip library. The real-Drive and phone gates passed on 2026-12-27 (Chrome and Firefox on a Mac, Chromium on Linux, Chrome on an Android phone; Safari not run, and the gate did not require it): check `headRevisionId` and size, not `version`; `no-store` in every engine; several ranges in one request fail; revisions read without "Keep Forever" but stay unpinned; the four `rangeFirst100*` waited 1.0 to 1.8 s for their first byte (every ranged read 0.87 to 1.84 s), so fewest sequential requests and a local copy keyed by `headRevisionId`. X2's 3 s covers opening from disk and reopening from the local copy, not a first open from Drive (3.2 to 7.3 s after the metadata request), as E3 question 15 decided on 2026-12-27: [record](spikes/s7-zip-package.md). | E3 |
| S8 | ZPL and TSPL: raster commands, which printers to buy or borrow, emulator support in `mb-printer-emulator` | A plan for one model of each, and an emulator capture | E6b |
| S9 | Security model for the agent's raw TCP and IPP printing: which hosts and ports, approval by the user, allowed origins | A decision record reviewed against the existing `allowed_origins` model | E6b |
| S10 | Print-and-cut: which cutter families to support first. Silhouette uses its own registration marks. Cricut needs the artwork uploaded to Design Space, which adds its own marks. Roland and Mimaki read a `CutContour` spot in a PDF. Lasers take SVG or DXF. | A test print and cut on one machine of each chosen family, which the team buys or borrows (D8) | E6b |

### 10.4 Design

| # | Screen | Blocks |
| --- | --- | --- |
| U1 | Home **New**, by type of design and output | E7 |
| U2 | Pages panel on desktop, tablet and phone, including drag by touch | E3, E7 |
| U3 | Swatches and spot channels | E7 |
| U4 | Output profiles: choose, create, set the default for a document | E6a, E7 |
| U5 | Export dialog, and Review's print tab with several kinds of target | E6a, E7 |
| U6 | Proof preview, and the fidelity notice shown before an import | E5, E7 |

U1 to U6 were reviewed on 2026-12-21: the product owner accepted the
prototype and the recommended answers to its 14 open questions
([handoff](mb-studio-redesign-handoff.md#u1-to-u6-review-status)). Sections
4.3 and 7 follow them, and two schema descriptions changed (S9 and S10 in
the E1 stories' Appendix C.3, applied on 2026-12-23).

### 10.5 Contracts with other repositories

| # | Contract | With | Blocks |
| --- | --- | --- | --- |
| C1 | Create `mb-studio-sdk`, name the crates, set up two pins. The names are settled (E1-02). The owner created `MakersBrain/mb-studio-sdk` on 2026-12-23, public and empty. E2-13 fills it with history, E2-16 adds it to the root, E2-17 and E2-20 set up the two pins. | `mb-printer-sdk`, `mb-printer-cli`, root repository | E2 |
| C2 | Cloud print job v2: rendered pages and a profile instead of label documents | `mb-print-cloud`, `mb-printer-cli`, agent | E6b |
| C3 | The Sheets add-on only ever reads and writes flat `.mbs.json` templates, in v6 | Sheets add-on, Gestion and Atelier workbooks | E3 |
| C4 | Register the `.mbs` package MIME type for Drive **Open with** and thumbnails. Check whether the OAuth verification plan changes. Settled in 5.1 (E1-20): no new scope; the console change is a manual step with E3. | Google Cloud project, [OAuth plan](studio-google-oauth-verification.md) | E3 |
| C5 | Add cells for the new page languages to the hardware qualification matrix. Its policy needs a report for every catalogue ID. | `mb-printer-sdk/fixtures/hardware/matrix.json` | E6b |

### 10.6 Numbers and limits for acceptance criteria

| # | What | Recommended starting value |
| --- | --- | --- |
| X1 | Browsers | Chromium on desktop and Android: everything. Safari, iPadOS and Firefox: editing, export and system print, without Web Bluetooth, WebUSB or Web Serial. |
| X2 | Performance on a mid-range phone | Open a 20-page document with 50 MB of images in under 3 s. Autosave under 100 ms. Export a 100-page PDF in under 30 s, with progress shown. Decided 2026-12-27 (E3 question 7): measured at 4x CPU throttling in desktop Chromium (the median of five runs), plus one manual run on a mid-range Android phone before 1.0. The 100-page PDF target applies to E4's vector PDF. E3 records the raster batch PDF's time with progress shown. E6a's imposition keeps its own budget, 100 imposed sheets in under 30 s at 4x (E6a-04b, E6a-11). Text on the canvas from E4 (spike S2), as p95: a keystroke relays out and repaints its frame within 16 ms; the frames in view paint within 100 ms of opening a page or switching a record; all 200 frames of a page are laid out and drawn within 1 s. S2's phone run (2026-12-27) on a Pixel 9 Pro, a flagship, met the last two at 1x, 2x and 4x CPU throttling, 2x standing in for a mid-range phone, and the keystroke budget unthrottled only, because throttling did not slow the keystroke there; the manual run on a mid-range Android phone before 1.0 checks all three. |
| X3 | Limits | 200 pages, 50 MB per resource, 500 MB per package, 1,000 records per job (as today). |
| X4 | Accessibility | Keyboard for every action, 44 px touch targets, screen reader names for pages and swatches. |
| X5 | Font embedding | Respect the font's embedding permissions (OS/2 `fsType`). Text in a font that may not be embedded becomes outlines, and the export says so. |
| X6 | Untrusted files | Limits on zip entries and compression ratio. SVG imports never run scripts or load external resources. No XML external entities in PPTX. PDF import runs only in the worker. |

### 10.7 Way of working

- Stories live as GitHub issues in the repository that changes, with one
  milestone per phase. A story that spans repositories links one issue in each.
- Each story has a user (D2), the workflow from D1 it serves (A to D, or
  "labels unchanged"), acceptance criteria using the numbers in 10.6, its
  test level (unit, browser, emulator, hardware) and its English copy.
  French copy is added in one batch before each release (D7).
- Done means: the browser suite passes, thermal fixtures stay byte-identical
  (apart from phase 4's one re-baseline of outline-font text, 3.2),
  the user guide is updated and the plan has a new handoff line.

## Handoff

- 2026-12-20 — Planning only. Based on the code at `8969064`. Next: agree
  the v6 schema and `OutputProfile` with `mb-printer-sdk` (phase 1).
- 2026-12-20 — Added flow mode as a later mode, the SDK split, colour,
  the zip package and page languages separated from transports.
- 2026-12-20 — Added the code architecture (section 3): one schema, the
  scene pipeline, the engine API, TypeScript layers, element kinds and PWA
  composition. The order of work now starts with phase 0, layers with no
  behaviour change.
- 2026-12-20 — Proposed two SDK repositories: a new `mb-studio-sdk` for the
  schema and the renderer, while `mb-printer-sdk` keeps the printers (3.2).
- 2026-12-20 — Added section 10: the epics, and what each one needs settled
  before its stories can be written. Next: the product owner answers D1 to
  D8. The E0 stories can be written now.
- 2026-12-20 — The product owner settled D1 to D8. Release 1.0 is
  workflows A and B, and 1.1 is C and D. The v5 import is replaced by a
  one-time converter. `OutputProfile` stores intent only, and
  `OutputBinding` stays on the device. Added D9, D10 and S10. Next: answer
  D9 and D10, hold the schema workshop (S1), and write the E0 stories.
- 2026-12-20 — Removed the success measures (the earlier D8 and D9). D8 is
  now pilot users: none for now, so the team supplies the hardware for S8
  and S10. Every product decision is settled. Next: hold the schema
  workshop (S1) and write the E0 stories.
- 2026-12-20 — Drafted the v6 schema for S1 in `docs/v6-schema/`: four
  example documents that validate and seven invalid ones that are rejected
  (check-jsonschema 0.37.2), a mapping from today's fields, the rules beyond
  JSON Schema, and workshop questions W1 to W14. W1 proposes keeping the
  round trim shape on the page, which changes section 2. Next: answer W1 to
  W14.
- 2026-12-20 — Wrote the E0 stories in `docs/stories/e0-layers.md`: 17
  stories in three tracks (2 S, 14 M, 1 L, about 17 to 33 developer days),
  every package file mapped to a layer, and 14 layer violations with their
  fixes. The stories propose two refinements to the 3.4 layer table, which
  are not yet adopted here. Next: decide the stories' six open questions.
- 2026-12-20 — Settled the six E0 questions. Section 3.4 adopts the refined
  layer rules and runes stay in `ui`. The `assets` layer is renamed
  `sources`. Data workers move into the package and the host app starts
  them. `/persistence` gets an entry point. `view.ts` goes in `core`. E0-17
  grows to M (17 stories, about 18 to 34 days). Settled W1 to W5 and W11:
  the trim shape stays on the page (section 2 updated), and colours may
  carry alpha (`#RRGGBBAA`), which replaces gradient-stop opacity. Schema
  re-checked: four valid, nine rejected. Next: decide W6 to W10 and W12 to
  W14.
- 2026-12-20 — Decided W6 to W10 and W12 to W14 from a review of the code
  (see the schema README). Changed from the proposals: the only built-in
  face is the SDK's 8x8 bitmap face and every story names its font;
  `minWidth` and `minHeight` are dropped with `inside-media`; saved records
  are not capped (the 1,000 limit in X3 is per job); the `makersbrain`
  extension namespace is reserved. Schema re-checked: four valid, fourteen
  rejected. Follow-ups for the product owner: the face for new text boxes
  (bitmap or embedded DejaVu Sans), fonts named without bytes, and the
  profile for converted blank designs.
- 2026-12-20 — Refreshed against `main` at `f72387c`, 13 commits after
  `8969064`. The editor already removed the v3 import, so phase 3 no longer
  deletes it and phase 2 leaves the SDK's copy out of the split. The WASM
  bindings export 31 functions, not about 40. The E0 stories' line
  references were re-checked and still match.
- 2026-12-20 — Product owner confirmed the schema follow-ups: new text
  embeds DejaVu Sans and only converted labels use the bitmap face; a font
  is never named without its file; every converted document gets a thermal
  profile; the `makersbrain` extension namespace stays reserved. No schema
  change was needed.
- 2026-12-20 — Product owner confirmed the two SDK repositories. Phase 1
  puts the v6 schema, its fixtures and the converter in `mb-printer-sdk`,
  because the converter needs the v5 types and the repositories may not
  depend on each other. Phase 2 moves them to `mb-studio-sdk` with their
  history. Crate names are still open (C1).
- 2026-12-20 — E0-01 done: `model.ts` is in `src/model/` and the 25 core
  files are in `src/core/`, and tests guard the 300 runtime and 248
  type-only exports of the root entry. The six model and core tests run in
  a `pure` Vitest project in plain Node, which refuses Svelte, components
  and runes modules. Git keeps no empty folders, so E0-02 and E0-03 create
  the remaining layer folders as they fill them.
- 2026-12-20 — E0-02 done: the eight engine files are in `src/engine/`,
  with `print/types.ts` renamed to `engine/sdk-types.ts` until E0-05 splits
  it, `database.ts` is in `src/persistence/` and the four file format
  modules are in `src/formats/`. Only import paths changed; the PowerPoint
  saver tool, which E0-01 had left pointing at `src/lib/model.ts`, now
  loads from the layer folders too.
- 2026-12-21 — E0-03 done: the 21 output files are in `src/output/`, the
  17 asset source files in `src/sources/`, the three data modules in
  `src/data/` and the 48 ui files in `src/ui/`, so `src/lib/` is gone. Only
  import paths changed. The two OpenAPI generators write to the new schema
  paths and now run Prettier, so regenerating leaves the schemas unchanged.
- 2026-12-21 — E0-04 done: `core` and `sources` take the editor as the
  `EditorPort` interface (`core/editor-port.ts`) and the browser library as
  `AssetLibrary` (`sources/library.ts`), so no file outside `ui/` imports
  `store.svelte.ts` or `asset-library.svelte.ts`. The tool defaults are the
  `ToolDefaults` interface and `defaultToolDefaults()` in `core/insert.ts`, new
  root exports, and a pure test inserts a shape through a plain `EditorPort`.
- 2026-12-21 — E0-05 done: shared types and helpers moved down to the layer
  that owns them (`core/continuous.ts`, `core/document-settings.ts`,
  `core/resources.ts`, the measurer types in `engine/sdk-types.ts`, the print
  job types in `output/print-types.ts`, `EditorPreferences` in
  `src/preferences.ts`), so the layer scan finds no violation. Every name is
  still exported from the root. Persistence types the stored preferences
  through a `StoredPreferences` interface that `src/preferences.ts` fills in
  by module augmentation, so `EditorDatabase` keeps its published types, and
  a test checks that preferences are stored exactly as before.
- 2026-12-21 — E0-06 done: `eslint.config.js` now fails lint, as errors, on
  any import that crosses a layer the wrong way (static, `import type`,
  `export ... from`, dynamic `import()`, `import('...')` types and
  `new URL(..., import.meta.url)`, in `.ts`, `.js`, `.mjs` and Svelte script
  blocks, including directory imports of `src/index.ts`, Vite `?query`
  suffixes and `packages/...` paths through the root `baseUrl`), on Svelte,
  components or runes modules outside `ui`, on browser globals in `model` and
  `core`, on code files outside the layer folders, and on `apps/pwa` imports
  that bypass the package's `exports`. `npm run test:layers` (part of
  `npm test`) proves every layer block at every folder depth with
  `ESLint#lintText`, and plain `npm run lint` passes again because ESLint
  ignores `.claude/`. The known gaps are listed in `eslint.config.js`.
- 2026-12-21 — E0-07 done: each layer folder has an `index.ts`, published as
  `@makersbrain/studio-editor/model`, `/core`, `/engine`, `/persistence`,
  `/formats`, `/output`, `/sources` and `/data`; a name, type-only names
  included, is exported only from the layer that declares it, and
  `tests/layer-entry-points.test.ts` guards that. `npm run test:package`
  checks the 8 subpaths in the tarball, bundles all of them, fails when an
  emitted layer file names a path outside its layer rules (three inferred
  return types named the root entry and now have explicit types), and loads
  `/model` and `/core` in plain Node, which needed `text-outline.ts` to parse
  fonts through the Node-safe `core/text/opentype.ts` wrapper. The package
  README and the changelog describe the entry points.
- 2026-12-21 — E0-08 done: `src/services.ts` describes the editor's 16
  service and host props as `StudioServices` (`printing`, `assets`, `host`;
  ui adds the asset library and the deprecated personal panel by module
  augmentation), and `resolveServices` lets an explicit prop win over the
  context. `setStudioServices` and `getStudioServices` live in
  `ui/services-context.ts`, the fallback library and sources moved into
  `ui/default-services.ts`, and `LabelEditor` resolves its services there and
  passes the same values to unchanged child components. `App.svelte` gives
  its services through context and no longer passes service props; the
  Sheets editor keeps the deprecated props until E0-15. After review,
  `resolveServices` reads the context by property access, so a group given
  as a class instance (Svelte class `$state` fields included) keeps its
  accessors, and a test-only host (`?test-host=services`, test mode only)
  lets a browser test prove that a `LabelEditor` prop wins over the context.
- 2026-12-21 — E0-09 done: `Canvas.svelte` (2,550 to 2,119 lines) composes
  `ui/canvas/Viewport.svelte` (rulers, pan and zoom, wheel, viewport size,
  fit-to-view, zoom control), `PageView.svelte` (media frame, bleed, trim,
  safe area, continuous margins, cut line and asset drops) and
  `ProofPreview.svelte` (preview scheduling and preparation around
  `ThermalPreview`), passing state down as props and binding the viewport
  and media elements and the prepared preview back. Markup, classes and
  styles are unchanged: the browser and visual suites pass, and the canvas
  DOM, computed styles and screenshots match the pre-split build. The pen
  draft keys stay in Canvas with the interactions, and asset drops moved to
  `PageView` with the media element they land on.
- 2026-12-21 — E0-10 done: `Canvas.svelte` (2,119 to 287 lines) composes
  `ui/canvas/ElementLayer.svelte` (the elements, text on paths and the element
  buttons' pointer handling, with `element-style.ts` and `text-fit.ts`) and
  the overlays in `ui/canvas/overlays/`: `SelectionOverlay`, `NodeEditor`
  (with the shared path geometry in `path-nodes.ts`), `DrawPreview`, `Guides`,
  `Measure` and `TextEditOverlay`. Canvas keeps the interaction controller,
  the viewport's pointer and pen key handling, the selection marquee and the
  screen chrome. Markup, classes and styles are unchanged: the browser and
  visual suites pass, and the canvas DOM and computed styles match the
  pre-split build across 51 probed states (selection, guides, node selection
  and drags, drawing previews, pen drafts, inline text editing, thermal and
  continuous). The review checked node insertion with a separate probe;
  embedded font registration is covered by the browser suite.
- 2026-12-21 — E0-11 done: `Inspector.svelte` (969 to 85 lines) picks a
  section in `ui/inspector/` with the existing element type branches:
  `TransformSection` (name, position, size, rotation, layer; 105 lines),
  `TextSection` (text, character settings, fonts, outlines, alignment; 470),
  `ImageSection` (images and SVGs; 122), `CodeSection` (barcodes and QR
  codes; 112) and `ShapeSection` (lines, shapes and paths with gradients,
  patterns and path data; 277), with shared helpers in `fields.ts`. The
  group line and the assigned zone stay inline. The font and path status
  state stays in Inspector and is bound to the sections, so it outlives a
  change of element kind as before. Markup, classes and styles are
  unchanged: the browser and visual suites pass, and the inspector DOM,
  computed styles and exported documents match the pre-split build across
  73 probed states and 11 exports (every element type, multi-selection,
  groups, merge fields, nothing selected, inline text editing and edits
  through every input).
- 2026-12-21 — E0-12 done: `LabelEditor.svelte` (1,160 to 809 lines; script
  596 to 245 lines) only lays out the workspace. The window shortcuts and
  the selection commands they call moved to `ui/shell/keyboard.ts` (261
  lines, plain TypeScript: `createEditorKeys` takes the editor through a
  getter, the root for the hidden-editor guard and a callback that toggles
  the shortcut viewer). The side panel's open state per layout, its tabs
  and rail pages, the way back, the rail buttons and the resizing moved to
  `ui/shell/sidebar.svelte.ts` (209 lines, `createSidebar`) with the same
  storage keys. The open state per layout moved although Appendix D kept
  it in the shell, because the rail buttons and the rail pages need it;
  the media queries and the layout stay in the shell. Dialogs and the
  docked record sheet stay in the shell too.
  `tests/pure/keyboard.test.ts` (21 tests, both guards included) and
  `tests/sidebar.test.ts` (11) cover them. Behaviour is unchanged: the
  browser and visual suites pass, and a probe of every shortcut and side
  panel path (111 states and an export) matches the pre-split build.
- 2026-12-21 — E0-13 done: the document and preference persistence modules
  moved to `apps/pwa/src/app/`, and `createApp` in
  `app/create-app.svelte.ts` (245 lines; a runes module, because the SDK,
  the printers, the asset sources and their revision are state and the
  sessions use effects) builds the external resource settings, the
  database, the document and Drive sessions, the asset sources,
  preference persistence and the SDK loader. It returns the editor's
  `StudioServices`, still read through getters, with the state the pages
  need, and `start` and `dispose` for `onMount`. `App.svelte` (1,500 to
  1,395 lines; script 809 to 704) calls it once while it initialises and
  creates no database, session or registry; the editor store, the status
  line, the online state and the printer choice stay in `App.svelte` and
  reach `createApp` as functions. It builds the database from
  `@makersbrain/studio-editor/persistence`, the entry point's first
  consumer (decision 4): the root tsconfig and the editor's Vitest project
  map the layer entry points to `src`, and the PWA bundle keeps one copy of
  the database module. `tests/create-app.test.ts` (8 tests) runs it in Node
  with fake-indexeddb and stand-ins for the SDK and Drive.
  Behaviour is unchanged: the browser and visual suites pass, and a probe
  of start-up, autosave and restore, preferences, the Drive and Sheets
  entry points and the asset chooser (27 states) matches the earlier build.
- 2026-12-21 — E0-14 done: the view switching moved from `App.svelte`
  (1,395 to 1,290 lines; script 706 to 592) to `createRoutes` in
  `apps/pwa/src/app/routes.svelte.ts` (263 lines, a runes module). It owns
  which page shows (Home and its Assets page, Design, Data, Review), the
  working copy that applying data opens, Home's recent designs, the start
  tab handed to the editor and the Drive launch dialog, with their
  transitions (`chooseData`, `returnToDesign`, `useData`, `endData`,
  `openReview`, `leaveReview`, `openHome`, `leaveHome`, `openHomeAssets`,
  `closeHomeAssets`, `openRecent`, `openDriveLaunch`, `cancelDriveLaunch`).
  It takes the original store, the database, the Drive session, the status
  line and the launch from `App.svelte`, which calls it while it
  initialises, and keeps saving the view under `mb-studio:view` as before;
  the URL only changes when `takeDriveLaunch` consumes a launch, as before.
  Inserting an asset from Home stays in `App.svelte`, which creates the
  design. `tests/routes.test.ts` (31 tests) covers every transition.
  Behaviour is unchanged: the browser and visual suites pass, and a probe
  of every transition from every view, reloads, back and forward, the
  Drive launch, blocked storage, the test host and the Sheets entry
  (81 states) matches the earlier build.
- 2026-12-21 — E0-15 done: `google-drive/` and `google-sheets/` moved to
  `apps/pwa/src/integrations/` (import paths only), and the local agent
  and cloud printing left `App.svelte` (1,291 to 975 lines; script 591 to
  482) for `integrations/local-agent/` (4 files, 166 lines) and
  `integrations/cloud-print/` (3 files, 241 lines). Each exports a
  `register(app)` over the host that `createIntegrationHost` in
  `app/integrations.svelte.ts` (216 lines) builds while `App.svelte`
  initialises: print routes with their readiness, queued notices and job
  recovery, parts rendered in five slots (`file-menu`, `file-settings`,
  `print-menu`, `dialogs`, `storage`), props for Studio Home, the Data page
  and the printer panel, the launch the routes open with and the save
  state. Google Drive registers its File-menu items, its launch, settings
  and conflict dialogs and the My Drive section of Storage and sync the
  same way (`google-drive/register.ts` and three components, 241 lines);
  `createApp` still builds the Drive session. Sheets needs no `register`:
  `main.ts` mounts it by hash. Direct browser printing stays in
  `App.svelte`, registered between the local service and the cloud so the
  route select keeps its order. `EditLabels` gives its editor the SDK and
  `persistData: false` through `setStudioServices`
  (`google-sheets/edit-services.ts`) instead of the deprecated props.
  Five test files (40 tests) cover the host, the three registrations and
  the Sheets services against the deprecated props. Behaviour is
  unchanged: the browser and visual suites pass, and a probe of the local
  service, cloud printing, Drive with and without a service, the Drive
  launch, direct printing and the Sheets review and editor (100 states)
  matches the earlier build.
- 2026-12-21 — E0-16 done: the adapter from the WebAssembly printer SDK
  moved from `apps/pwa/src/sdk.ts` (538 lines) to
  `engine/printer-sdk-adapter.ts` (565 lines), exported from `/engine`.
  `createPrinterSdk(wasm, { diagnostics, onCall })` adapts the module the
  host passes in, typed by the package's own `PrinterSdkWasm`, with the
  build information, the eight-stamp La Poste cache and the PNG helpers;
  `onCall` is the performance hook. The PWA keeps `loadPrinterSdk` in
  `app/printer-sdk.ts` (28 lines), which runs `init()`, passes the module
  in and counts `window.__mbPerf` in test mode. To keep engine inside its
  layer, `assertDocumentReadyForOutput` moved to `core/continuous.ts` and
  the SDK sheet contract (`isSheetPlan`, `SheetPlan`, `SheetExporter`,
  `SheetDiagnostic` and the layout types) to `engine/sdk-types.ts`; their
  old modules re-export them, so the root entry is unchanged. The package
  no longer lists `@makersbrain/printer-sdk`: ESLint rejects it in `src/`,
  `test:package` checks the packed manifest and files, 17 unit tests run
  the adapter on a stand-in module, and `tests/printer-sdk-wasm-types.ts`
  checks the real module against the interface. Four package tests still
  import the SDK, for types (`printer-sdk-wasm-types.ts`) or at runtime
  (`print.test.ts`, `batch-pdf.test.ts`, `text-runs.test.ts`); they get it
  through the PWA's workspace dependency, hoisted to the root. The
  adapter's history before the move is in `apps/pwa/src/sdk.ts`;
  `git blame -C -C` traces 488 of its 565 lines there.
- 2026-12-21 — E0-17 done: the data table limits (`data/table.ts`, 58
  lines) and the worker protocol (`data/file-worker.ts`, 18 to 52 lines:
  `FileRequest` with its `FileReaderUrls`, `FileReply`,
  `replyToFileRequest` and `installFileWorker`, which installs a handler
  only inside a worker) moved from `apps/pwa/src/data/` to the package's
  data layer, and the five readers to `src/data/workers/` (`text` 160,
  `excel` 204, `parquet` 51, `sqlite` 49 and `duckdb` 64 lines), each
  published as `/data/workers/<name>` and exporting its handler
  (`readTextFile`, `readExcelFile`, `readParquetFile`, `readSqliteFile`,
  `readDuckdbFile`). The readers no longer use `?url`: SQLite and DuckDB
  take their WebAssembly, and DuckDB its worker script, from URLs in the
  request. `openDataFile(file, signal, workers)` (`data/files.ts`, 99
  lines) takes a `{ create, urls }` per reader and refuses a file whose
  reader the host left out; the PWA's `data/files.ts` (84 to 37 lines)
  keeps the `new Worker(new URL(...), { type: 'module' })` factories and
  the `?url` imports. The six readers (`@duckdb/duckdb-wasm`, `sql.js`,
  `hyparquet`, `ssf`, and with them `hyparquet-compressors` and `fflate`)
  are optional peer dependencies. ESLint lets only the worker entries
  import them; a unit test and `test:package` prove that `/data` loads
  none of them, and `test:package` loads each worker entry in plain Node
  and bundles all five as workers. The Excel entry takes `ssf` through its
  default export so that it loads in Node. 25 unit tests run the text,
  Excel, SQLite and Parquet handlers on fake files and `openDataFile`
  with stand-in workers. The production build emits the same WebAssembly
  files and five worker chunks, now named `<name>-<hash>.js` instead of
  `<name>.worker-<hash>.js`; the service worker still caches them on first
  use (it precaches only the shell), and every reader still works after
  an offline reload. The browser specs are unchanged.
- 2026-12-21 — E0 follow-ups: a node marquee keeps its path selected
  with the marqueed nodes selected, and releasing a dragged 3D Box
  vanishing point keeps the box selected. A real double-click on a path
  segment inserts a node (the node editor overlay covered the outline).
  The node editor shows the editor's node selection, so Escape clears
  what it highlights and Delete removes it.
  `test:pwa-release` opens Data from Home again and reads a CSV, Parquet,
  Excel, DuckDB and SQLite file online and then offline, with the test
  server down so the service worker cannot fetch an uncached reader. The
  perf spec needs an SDK render in its warm-up (the thermal preview), so
  an unwired counter fails it. The stray ">" left the text and shape
  inspector sections (it predates E0-11). The Home asset chooser specs
  no longer flake: the PWA has its asset registry before the test
  stand-ins load.
- 2026-12-21 — Wrote the E1 stories in `docs/stories/e1-v6-schema.md`: 20
  stories in three tracks (7 S, 11 M, 2 L, about 22 to 35 developer days),
  six of them in both repositories. They pick the type generators after a
  trial on the draft (typify after a normalisation step for Rust, with
  hand-named re-exports and hand-written types as the fallback,
  json-schema-to-typescript for `src/model/generated.ts`, and the
  `jsonschema` crate for validation), create the render crate in
  mb-printer-sdk, so C1's crate name is needed in E1, and port the editor
  state decoder into the converter, because only TypeScript reads it today.
  The converter is deterministic (no clock, kept document ids, a defined
  serialisation) and takes the thermal baseline from the editor's print
  path, which differs from the saved file. The review found six schema
  changes (a page raster default on the profile, `lineHeight` left out
  meaning the v4 layout, crop and path generator units, no marks on thermal
  output, groups passing visibility, locking, opacity and zone to their
  children) and fifteen places where the plan differs from the code,
  including printing through the agent and the cloud, which still needs v5
  after E3 deletes `sdk-document.ts`. Nothing changes for users, so the user
  guide is unchanged. Next: answer the twelve open questions; questions 1
  to 4, 11 and 12 block E1-01, E1-02 and E1-04.
- 2026-12-21 — The product owner accepted the recommended answers to the
  twelve E1 questions. Section 9 records them: generated types are
  confirmed, the crate names are those of 3.2, every output profile gets a
  page raster default, and schema changes S1 to S8 stand. The stories now
  call them decisions. Next: E1-01 applies the schema changes, E1-02 creates
  the render crate, and E1-11 can start in parallel.
- 2026-12-21 — U1 to U6 are ready for review in the prototype
  (`single-inspector.html`). The views and open design questions, each
  with a recommended answer, are in the
  [redesign handoff](mb-studio-redesign-handoff.md#u1-to-u6-review-status).
  Next: review U1 to U3, then U4 to U6.
- 2026-12-21 — Spikes S2, S3 and S4 are recorded in `docs/spikes/`, each
  reviewed against reruns of its evidence. S2: parley for text layout, the
  canvas drawing engine lines once a phone run and a soft-hyphen fix in
  parley pass; drawing every frame costs about four times today's HTML, so
  frames in view go first. S3: one engine module for both hosts, compiled
  and warmed up in the worker and posted to the page; PDF import (hayro)
  becomes a module only the worker loads; real LTO with `wasm-opt -Oz`;
  no WASM code cache was ever written, and the nginx configs do not
  compress. S4: krilla for PDF export, carrying a small overprint patch so
  special channels do not knock out the artwork. Open for the product
  owner: thermal output cannot stay byte-identical for outline-font text
  (3.2). The spike code is on local branches of mb-printer-sdk.
- 2026-12-21 — The product owner dropped thermal byte identity for text in
  an outline font, as spike S2 recommended. The bitmap face and every
  element that is not text stay byte-identical; phase 4 re-baselines the
  outline-text fixtures once (3.2, 8, 9, 10.7). The spike branches are
  pushed to mb-printer-sdk.
- 2026-12-21 — E1-01 and E1-02 are done, each reviewed. E1-01: the v6
  schema is no longer a draft. Each output profile has a page `raster`
  default, `lineHeight` left out means the v4 layout, `crop` is permille of
  the source, generator values are stored in the editor's units without
  loss, and groups pass visibility, lock, opacity and zone to their
  children. There are 4 valid and 22 invalid fixtures, which
  check-jsonschema and jsonschema agree on, and the README maps every v5
  and editor metadata field. E1-02 (mb-printer-sdk): `docs/studio-sdk-names.md`
  records the C1 names, and the unpublished `mb-studio-render` crate has
  an empty `model` feature and a wasm32 clippy step in CI. Nothing changes
  for users, so the user guide is not touched. Next: E1-03 moves the schema
  and fixtures to mb-printer-sdk.
- 2026-12-21 — E1-03 is done, reviewed. The v6 schema, its README and the
  fixtures now live in mb-printer-sdk (`schema/studio-v6.schema.json`,
  `schema/studio-v6.md`, `fixtures/v6/`, MakersBrain/mb-printer-sdk#24),
  mirrored into `mb-studio-render`, whose tests check the metaschema, every
  fixture, and that each invalid fixture is one change to a valid one.
  `docs/v6-schema/` here is now a pointer, and `.github/sdk-ref` pins the
  SDK commit that has the schema. Nothing changes for users. Next: E1-04
  generates the Rust types.
- 2026-12-21 — The product owner reviewed U1 to U6 and accepted the
  prototype and all 14 recommended answers. Plan 7 now has one undo history
  per document with selection per page, pasting in place across pages, an
  added page at the current page's size, and dithering for every black and
  white output; 4.3 makes the proof a read-only view called Proof
  everywhere. Two schema descriptions change in the SDK (S9: with spots set
  to process, ink spots print their fallback colour and special roles are
  left out; S10: a new label sheet gets a `label-sheet` output). Next: apply
  S9 and S10 in the SDK schema; E7 builds the screens.
- 2026-12-21 — E1-06 is done, reviewed. `npm run generate:model-types`
  writes `packages/studio-editor/src/model/generated.ts` from the v6 schema
  at the pinned SDK commit with json-schema-to-typescript 15.0.4, and CI
  fails on a stale file. The types carry the schema's shape, not its rules:
  ranges, patterns, varying item counts, the profile's conditions and
  E1-05's rules are left to validation, and a test pins which invalid
  fixtures still compile. Arrays are plain, so E3 can map and filter them.
  Nothing exports the types until E3; the layer entry-point test lists the
  file as internal, which the story had not foreseen. Nothing changes for
  users.
- 2026-12-21 — E1-04 and E1-07 are done, reviewed. E1-04
  (MakersBrain/mb-printer-sdk#25) generates the Rust types of the v6 schema
  with typify into `mb-studio-render`'s `model` feature; serde alone still
  accepts some invalid documents, which E1-05 rejects. E1-07 writes the
  `.mbs` package contract in mb-printer-sdk (`schema/studio-package.md`,
  rules P1 to P19, 27 codes) with reproducible package fixtures and a
  reference reader; plan 5.1 links it. A writer stores any entry that would
  deflate more than 100 times, entry names are the header bytes only, and
  `document.json` follows I-JSON. Nothing changes for users. Next: E1-05
  validates documents, and its `validate` replaces the reader's schema
  check.
- 2026-12-21 — E1-08 is done, reviewed. mb-printer-sdk's
  `schema/studio-output-profile.md` says who checks each output profile
  field (the schema, the model rules or mb-printer-core at job time) and
  lists the 21 printer models and their media presets; a test in
  `mb-studio-render` checks every model and preset in the fixtures against
  mb-printer-core's catalogue, and the converter's tests will reuse it.
  `output/output-binding.ts` holds the `OutputBinding` types with today's
  route ids, and section 6 says where today's printer settings go:
  `defaultPrinterId` is a printer model, so it picks the thermal profile,
  and the device comes from what each route saves. No preference code
  changes. The review found gaps that later work takes: density capped at
  8 in the schema, printable bounds and sheet slots as E1-05 rules, a sheet
  preset catalogue (E7, E6a), Phomemo preset ids that repeat within a model
  (mb-printer-core, before E6a), and `colour.icc` (E9). Nothing changes for
  users.
- 2026-12-21 — E1-05 is done, reviewed. `mb-studio-render`'s
  `model::validate` (MakersBrain/mb-printer-sdk#28) checks a v6 document in
  order: size, I-JSON parse, limits, the schema, the types, then the rules
  of `studio-v6.md`, now with rule 11 (bounds inside the page, at most
  1,000 sheet slots, a media preset only with a printer model). Errors are
  fixed codes with no user data, at most 100, and the steps are bounded in
  time and memory. The product owner kept `jsonschema` out of WebAssembly:
  the schema step is a checker written for the v6 schema, checked against
  `jsonschema` natively, and validation adds about 47 KB brotli. The `.mbs`
  reference reader uses the same code. The stories record the review
  findings (C.4: density capped at 8). Nothing changes for users.
- 2026-12-21 — E1-20 is done, reviewed. Plan 5.1 settles the package's
  media type, `application/vnd.makersbrain.studio+zip`, and extension
  `.mbs`; the flat file keeps `.mbs.json` and `application/json`.
  `DEPLOYMENT.md` lists the Drive UI integration change as a manual step
  for the project owner with E3's release, and nothing is registered
  before then. Opening packages needs no scope beyond `drive.file` and
  `drive.install` (checked against Google's documentation; the
  installed-user test after E3 stays open), and a package save attaches
  the Drive thumbnail hint like a flat file. Plan 5.1 lists every place E3
  changes. Nothing changes for users.
- 2026-12-21 — E1-19's written part is done, reviewed. The Sheets README
  records the v6 template contract (C3): flat `.mbs.json` v6 templates keep
  their id and title, one page, the DPI of the default thermal output, and
  a reference's fields are the inputs of stories, barcode and QR data and
  their derived columns; the add-on's reference format does not change.
  Decided by the product owner: nothing stored in the browser is migrated,
  converted or exported at the v6 switch, and users pick Sheets library
  templates again; E1-18's runbook updates the team's Drive files in place.
  The acceptance tests follow once E1-18's goldens exist. Nothing changes
  for users.
- 2026-12-21 — E1-11 is done, reviewed. `tools/convert-v5-corpus` builds a
  v5 corpus with the editor's own code: fourteen files covering every
  field, enum value and boolean of the v5 schema and the editor state, plus
  the four known files, each with what the editor reads back and what it
  prints. The corpus lives in mb-printer-sdk (`tools/convert-v5/fixtures/v5`,
  MakersBrain/mb-printer-sdk#29), where a test records today's thermal
  output for the print path and the saved file; `check:v5-corpus` keeps the
  two repositories in step, and the tool goes with the converter (D6). It
  found that a partial crop of a small image fails to print today
  (MakersBrain/mb-printer-sdk#31). Nothing changes for users.
- 2026-12-21 — E1-09 is done, reviewed. `engine/engine.ts` holds the
  `Engine` and `PrinterClient` contract types, internal until E2, with
  worker messages that admit only structured-clone data, and plan 3.3
  matches it. mb-printer-sdk's `docs/engine-api.md`
  (MakersBrain/mb-printer-sdk#30) names the Rust function behind each
  method and maps all 31 of today's WebAssembly functions, checked by a
  test. Open for E2 and E4: per-image raster hints, measuring `measureText`
  and on-page printing, store eviction and cancellation. Nothing changes
  for users.
- 2026-12-21 — E1-10 is done, reviewed. `formats/format-adapter.ts` holds
  the `FormatAdapter` and `FormatRegistry` contract types, internal until
  E5: `open` returns the document structure and its resources as blobs by
  hash, `export` takes the same pair, and imported content can carry
  stories, fonts and swatches. Plan 5.2 maps each of today's open, import
  and export paths to its adapter id, and settles La Poste as a selection
  step in the panel followed by `laposte.open`. Open for E3 and E5: whole
  files in and whole bytes out (no range reads of Drive files yet), and a
  page-side stub for worker adapters. Nothing changes for users.
- 2026-12-22 — E1-12 is done, reviewed. mb-printer-sdk's `tools/convert-v5`
  (MakersBrain/mb-printer-sdk#32) reads a v5 file, refuses any other
  version, and writes the v6 header (rows H1 to H7) and a report of every
  interpreted value, the same bytes on every run, without reading the
  clock. Its output follows `JSON.stringify` with keys sorted by code
  point, which E3's writer reproduces. E1-13 must read path numbers from
  their text, because `serde_json` misreads some by one unit in the last
  place. Pages, paints, text and outputs follow in E1-14 to E1-17. Nothing
  changes for users.
- 2026-12-22 — E1-13 is done, reviewed. mb-printer-sdk's converter
  (MakersBrain/mb-printer-sdk#33) reads the editor state as Studio does and
  gives an `EditorView` equal to the editor's own reading of every corpus
  file, path values bit for bit, through its own exact JSON reader.
  Appendix C gains row H8 (`editor_state.field_invalid`). Before E3, run
  the converter over the team's real files and look for that notice on
  fallbacks, which files saved by older Studio versions may carry. Nothing
  changes for users.
- 2026-12-22 — E1-14 is done, reviewed. mb-printer-sdk's converter
  (MakersBrain/mb-printer-sdk#34) maps pages, positions, paint order,
  groups, zones, shapes, barcodes and QR codes, so a converted label has
  its elements where they printed. Polygons and stars keep the range the
  editor draws, an element whose missing zone is dropped stays where it
  printed, and element and zone ids are made valid here rather than in
  E1-15. A file v6 cannot hold without printing differently is refused.
  Appendix C rows M3, M13, M15 and M18 now say so, with the new notice
  `qr.quiet_zone_clamped`. Nothing changes for users.
- 2026-12-22 — E1-17 is done, reviewed. mb-printer-sdk's converter
  (MakersBrain/mb-printer-sdk#35) gives each converted document one
  thermal output profile with its DPI, printable bounds, continuous
  settings, registration marks and the dither the editor prints with, and
  its data fields, derived columns, records and preview record. Row D1
  gains `data.label_cut` and `data.label_dropped`, and S13 raises the data
  key limits to the editor's 1,024 characters. Nothing changes for users.
- 2026-12-22 — E1-16 is done, reviewed. mb-printer-sdk's converter
  (MakersBrain/mb-printer-sdk#36) gives each text frame its story, runs
  and fonts: text without a font resource gets the built-in 8x8 bitmap
  face, and no DejaVu Sans is added. Question 3 is amended: the converter
  writes the line height the editor shows and prints with, 1200 when the
  file has none, so converted text prints as direct printing did. Nothing
  changes for users.
- 2026-12-22 — E1-15 is done, reviewed. mb-printer-sdk's converter
  (MakersBrain/mb-printer-sdk#37) maps fills, strokes, colours, images,
  resources and extensions as v5 printed them, with the new notices
  `paint.unused_dropped` and `resource.name_cut`. Every area is now
  mapped: every converted corpus file passes the v6 validation. E1-18
  commits the golden outputs. Nothing changes for users.
- 2026-12-22 — E1-18 is done, reviewed. mb-printer-sdk's converter
  (MakersBrain/mb-printer-sdk#38) refuses any output that fails the v6
  validation, and its output for every corpus file is committed and
  checked byte for byte. The four known v5 labels, converted, with their
  reports and thermal records, are in the SDK's `fixtures/v6/converted/`
  for E4. `docs/v6-schema/README.md` holds the conversion runbook for E3,
  including the team's Drive files, updated in place so their ids stay.
  E1-18's acceptance criterion now names the reports' notices exactly.
  The converter track of E1 is complete. Nothing changes for users.
- 2026-12-23 — The schema follow-ups S9 to S13 are done, reviewed.
  mb-printer-sdk#39 rewrites the descriptions of `colour.spots`,
  `outputs` and `colour.icc`, bounds `printer.density` to 1 to 8, and
  raises `data.fields[].key`, `data.derived[].name` and
  `data.quantityField` to 1,024 characters, so the converter no longer
  refuses long table headers. `.github/sdk-ref` and the generated
  TypeScript types follow. Nothing changes for users.
- 2026-12-23 — E2-26 is done, reviewed. `EvaluationContext` moved from
  `core/template/evaluate.ts` to `core/template/context.ts`, still exported
  from the package root and `/core`, and its comments say that `now` is
  read on the page only, because the WebAssembly evaluator takes
  `currentDate`. `git blame -C -C` traces the moved lines at the move
  commit; at the head, the field comments split them, so use `-C5 -C5`.
- 2026-12-23 — E2-25 is done, reviewed. `engine/host.ts` holds a page
  client and a worker dispatcher over a message envelope that is now
  generic over a table of methods: the v6 `Engine` is one table, the v5
  document methods of today's adapter (`engine/document-methods.ts`)
  another. Calls run one at a time in order, and support cancellation,
  progress, transferred buffers and typed errors (`engine.cancelled`, and
  the new `engine.unknown` for any error that is not an `EngineError`).
  Both modules stay internal until E2-28 runs the adapter in a worker.
  Nothing changes for users.
- 2026-12-23 — The E2 stories are written in
  [stories/e2-sdk-split.md](stories/e2-sdk-split.md) and reviewed twice:
  44 stories (12 S, 24 M, 8 L), about 52 to 84 developer days, in five
  tracks that five agents can run at once. E2-01, the owner's, is landing:
  mb-printer-sdk#41 (`set_property`) merged as `97bbea4`, and the CLI's
  local work is open as mb-printer-cli#5, pinned to it. E2-02, E2-05 and
  E2-27 are in progress; E2-25 and E2-26 are reviewed (mb-studio#61, #60).
  E2-02 first records what the editor prints as plan bytes; then cuts
  inside mb-printer-sdk (limits, head fitting, planning from pages that
  carry their own media) make the extraction a pure `git filter-repo`
  move. Consumers switch in two passes; a printers-only build of the
  printer package keeps users from downloading two engines meanwhile, and
  a CI check freezes the Studio copy left in mb-printer-sdk. The engine
  stories (worker host, module posting, resource store, typed errors, PDF
  module, inline host, v6 `validate`) start on today's package. Dithering
  stays on the Studio side until phase 4. The product owner accepted all
  fifteen recommended answers the same day: among them mb-printer-sdk
  0.2.0 and mb-studio-sdk 0.1.0, no registry publishing in E2, the pin
  files `printer-sdk-ref` and `studio-sdk-ref`, the printers-only build and
  the freeze. Nothing changes for users.
- 2026-12-23 — E2-27 is done, reviewed. The service worker precaches the
  engine at install (the build lists the WebAssembly module, the entry
  chunk, its stylesheet and the interface fonts in `sw.js`, and fails when
  it cannot), and a release keeps every unchanged file instead of
  downloading it again. `npm run test:pwa-release` renders a thermal
  preview offline right after install, with no document opened, and checks
  that a rebuild fetches only the changed file. Both nginx sites serve the
  module, JavaScript and CSS gzip-compressed from precompressed copies
  (9,566,117 bytes to 3,220,722 for today's module). The public site
  already compresses at Cloudflare, which sent brotli at 3,017,017 bytes;
  check its `content-encoding` after the next deploy. Users of an
  installed Studio can render offline sooner; nothing else changes.
- 2026-12-23 — The first SDK and CLI stories are done, reviewed. E2-02
  records what the editor prints today as plan bytes (397 records and 12
  page plans in mb-printer-sdk, replayed in Rust and in Node), and every
  later cut must keep them byte for byte (mb-printer-sdk#43). E2-19 drops
  the CLI's v3 fallback (mb-printer-cli#6); E2-03 then removes the v3
  import from the SDK (mb-printer-sdk#45). E2-06 gives the printer side
  its own `PlanLimits` (#46), E2-07 moves the head fitting into
  `mb_printer_core::page` (#47), and E2-08 plans a job from pages that
  carry their own media (in review). E2-04 fixes the release workflow
  (publish order, agent crates not published, an allowed SBOM step,
  registry publishing off) (#44), and E2-05 builds a smaller WebAssembly
  module, 5,972,641 bytes instead of 9,509,562 (#42); mb-studio moves its
  pin once it lands. Nothing changes for users.
- 2026-12-23 — E2-28 is done, reviewed. The editor runs the printer SDK's
  document calls (render, measure, materialize, export, sheets) in an
  engine worker behind the same `BrowserSdk`; printer calls stay on the
  page. Errors keep their class, code and text across the worker, a
  continuous label's resolution stamp travels beside the arguments, and
  the precache lists the worker chunk. The module is still fetched twice,
  by the page and the worker, until E2-29. Nothing changes for users,
  except that a long render no longer blocks the page.
- 2026-12-23 — E2-31 is done, reviewed. The page sends each resource and
  embedded font to the engine worker once (`engine/resource-store.ts`):
  later calls send the document with that data emptied and a key beside
  it, and a materialized record comes back without the template's artwork.
  The La Poste PDF goes once for the inspection and every slot. A worker
  that lacks a key (a full store, a new worker) answers
  `resource.missing`, and the page sends the call again once with the data.
  Both sides cap their store at 128 MiB (E2-42 measures it). On the
  product label a render, export or materialization now posts about 2.5 KB
  instead of 181 KB. Nothing changes for users.
- 2026-12-23 — E2-30 is done, reviewed. `render`, `exportPdf`, `measure`,
  `materializeRecord` and `materializeZoneBatch` take an optional last
  `{ signal }`; a call aborted while queued is dropped from the engine
  worker's queue and never runs, and the page rejects with an `AbortError`.
  The thermal and proof previews abort the calls of a preview a newer edit
  replaces, sharing a measurement until its last waiter leaves. Batch
  exports and batch materialization run chunk by chunk, report rising
  progress in labels, stop within one chunk when aborted (rejecting with
  the signal's reason, so Stop batch shows the same text as before), and a
  preview asked for meanwhile runs before the next chunk. A cancelled
  call's resources are sent again with the next call (E2-31). Nothing
  changes for users, except that previews keep up with fast edits.
- 2026-12-24 — E2-29 is done, reviewed, and mb-studio pins mb-printer-sdk
  `c20e38d`, which finishes E2-05 here: the app ships a module of 5,942,726
  bytes (1,985,053 brotli) instead of 9,566,117, and the browser suite, the
  visual baselines and the perf budgets pass. The engine worker compiles
  the module while it downloads (from the bytes where the server does not
  send `application/wasm`), warms up the page's printer calls, and posts
  the compiled module in `ready`; the page only instantiates it, and
  compiles it itself where `ready` carries none. At 4x CPU throttling the
  longest main-thread stall from start to `ready` fell from a median of
  84.6 ms to 6.9 ms over 7 runs (target 16 ms). A Playwright project
  re-runs the engine-worker tests with the module withheld. Nothing
  changes for users, except a smaller download and a smoother start.
- 2026-12-24 — E2-32 is done, reviewed. When the engine worker stops (an
  `error` event after `ready`, or a trap: a `WebAssembly.RuntimeError` or a
  spent call stack, caught where each module function returns, so a trap
  the adapter wraps is caught too), its pending calls fail once with
  "The label engine stopped. Try again." (`engine.crashed`), the page
  terminates it, and the next call starts a new worker the way the first
  started; calls are not retried. A new worker gets a fresh resource
  sender, so its first call carries its resources instead of going
  through E2-31's retry. An error before `ready` stays `engine.unknown`
  but is replaced too; a module that fails to start, or traps during the
  warm-up, is not replaced. Three stopped workers in a row are replaced at
  once, then at most one every 5 s; any answer resets the count. A worker
  that dies without an `error` event still leaves its calls pending.
  Nothing changes for users unless the engine crashes.
- 2026-12-24 — E2-09 is done, reviewed (mb-printer-sdk#49). The printer
  WebAssembly package exports `renderMonoPage`, `plan` and `parseStatus`, the
  page render and the page plan that E2-10 prints through. JS values are read
  only through calls that catch, a batch of pages is capped at 1,000 pages and
  50 MB of packed pixels, and `parseStatus` refuses more than 100,000 frames.
  Still open: `engine.ts`'s `PrinterClient.plan` takes a separate media
  argument, while the SDK's pages carry their own; settle it in E2-34.
- 2026-12-24 — E2-11 is done, reviewed (mb-printer-sdk#50). The v5 document
  code, its tests and fixtures moved from `mb-printer-core` to
  `crates/mb-studio-render/src/v5/` with their history (a moves-only first
  commit), behind the features `v5` and `import-pdf`. `render_for_printer*`
  became `mb-printer-wasm`'s own composition, and core lost
  `ProcessingLimits` and the `*_with_limits` wrappers, so the CLI cannot pin
  past it before E2-21. `mb-printer-wasm` is left out of `cargo package`
  until E2-22, which now has a task to restore it. The test names and the
  E2-02 records are unchanged.
- 2026-12-24 — E2-33 is done, reviewed. The engine worker passes the same
  checks in Chromium, Firefox and WebKit (Playwright's engines): it answers
  `ready` with the module in all three, renders the equivalence fixture to
  the same bytes, rejects a cancelled queued call, and serves offline after
  one online start. A Content-Security-Policy of `script-src 'self'
  'wasm-unsafe-eval'; worker-src 'self'` is enough for the editor and the
  engine. Firefox and WebKit run in a CI job of their own, `engines`.
  `docs/engine-worker-browsers.md` records the results; the owner waived the
  Safari device check on 2026-12-24, so its steps stay as a reference.
- 2026-12-24 — E2-10 is done, reviewed. The editor prints by rendering each
  document to a page (`renderMonoPage`) and planning the pages (`plan`,
  with `batch: true` for a batch), and mb-studio pins mb-printer-sdk
  `e000903`. All 397 E2-02 records, the mixed batches included, give the
  same plan bytes as the old call. Limits: the 16 MiB check now applies to
  each document, the pages of one `plan` call may total at most 50 MB of
  packed pixels, and batch documents are validated as single prints are.
  The direct route prints a larger batch as several jobs
  (`engine/batch-jobs.ts`), except with one cut after the complete job,
  which it refuses before anything prints: that case needs a higher limit
  in the SDK. A batch the SDK refuses whatever its pages show (over 1,000
  documents or 255 labels, mixed rolls, a printer that cannot batch
  natively) is refused before any render, with the SDK's text. Still open:
  `engine.ts`'s `PrinterClient.plan` takes a separate media argument while
  the SDK's pages carry their own; E2-34 aligns it.
- 2026-12-24 — E2-43 is done, reviewed (mb-printer-sdk#51). The mixed test
  files are split, the printer tests are back in `mb-printer-core`
  (`tests/core.rs`, a new `tests/raster.rs`), and `mb-printer-core`'s normal
  dependencies are serde, serde_json, thiserror, sha2, uuid and
  lzokay-native only. One test was added on the Studio side,
  `dithers_and_packing_are_stable`; no test name was lost.
- 2026-12-24 — E2-12 is done, reviewed (mb-printer-sdk#52).
  `crates/mb-studio-wasm` exports the 17 Studio functions as the private
  package `@makersbrain/studio-sdk`, and holds no `mb-printer-*` crate.
  `mb-printer-wasm` gates its Studio code behind a default `studio`
  feature: the default package is unchanged (mb-studio pins it as before),
  and `npm run build:printers` makes the printers-only module, 125 KB
  brotli against 1.99 MB, that mb-studio ships from E2-18. The E2-02
  document records now run from `mb-studio-render`. Follow-up for the
  SDK (from the E2-10 review): `plan` refuses a batch over 50 MB of packed
  pixels even when the job is cut only at its end; raise that page limit in
  E2-37 or a small story.
- 2026-12-24 — E2-13 is done, reviewed. MakersBrain/mb-studio-sdk was
  filled with `git filter-repo` from mb-printer-sdk `main` at `fb3c2e7`
  (the Studio paths only, 276 commits kept, with the 7 commits that make it
  a workspace of its own on top; its `main` started at `560085a`). Commit
  messages name `MakersBrain/mb-printer-sdk#NN` and `MakersBrain/mb-studio#40`
  so no reference points at the wrong repository. mb-printer-sdk now fails
  CI when a branch changes the Studio tree (mb-printer-sdk#54); a throwaway
  branch proved it (#55, closed). Until E2-22 removes that tree, Studio
  changes land in mb-studio-sdk only.
- 2026-12-24 — E2-14 is done, reviewed (mb-studio-sdk#1). CI has the
  required checks `rust-and-packages` and `npm-wasm-runtime`, with a crate
  boundary check (no normal or build dependency on an `mb-printer-*` crate),
  a check that the `mb-printer-core` revision is on mb-printer-sdk `main`,
  and a history check that now reads every path of every blob. Branch
  protection (strict, linear history, conversation resolution) and
  Dependabot security updates, secret scanning and push protection are on.
- 2026-12-24 — E2-15 is done, reviewed (mb-studio-sdk#3). The Studio SDK
  carries one lockstep version, 0.1.0, in `VERSION`, the crates and the
  package; CI checks it on every pull request. `release.yml` makes a GitHub
  release on `v*` tags (the `mb-studio-render` crate archive, the npm
  tarball, the SBOM, `SHA256SUMS` and provenance) and publishes to no
  registry. Only `mb-studio-render` can be packaged: `mb-studio-wasm` ships
  as the tarball. Releases build without caches.
- 2026-12-24 — E2-16 is done, reviewed, as the local branch
  `e2-16-studio-sdk-submodule` of the root repository, which has no remote:
  the owner merges it. It adds the submodule at `560085a`, lets it into the
  Docker build context and passes `MB_STUDIO_SDK_GIT_COMMIT` to the studio
  build. No Dockerfile copies mb-studio-sdk before that merge.
- 2026-12-24 — E2-17 is done, reviewed. mb-studio pins each SDK:
  `.github/printer-sdk-ref` (renamed from `.github/sdk-ref`) and
  `.github/studio-sdk-ref`. Every workflow job that checks out one SDK
  checks out both at their pins, and each pin is compared with its SDK's
  `main`; the Studio readers (model types, the v5 corpus, the browser
  fixtures) read the mb-studio-sdk checkout. Building the Studio package
  stays for E2-44.
- 2026-12-24 — E2-20 is done, reviewed (mb-printer-cli#7). The CLI pins each
  SDK in `.github/printer-sdk-ref` and `.github/studio-sdk-ref`, and CI and
  the release check out both. Cargo does not use mb-studio-sdk yet (E2-21),
  and the Dockerfile copies it only from E2-21, after the root merge of
  E2-16. Local `cargo test` needs `../mb-studio-sdk`.
- 2026-12-24 — E2-21 is done, reviewed (mb-printer-cli#8). The CLI builds
  its document code from `mb-studio-render` (a path dependency on
  `../mb-studio-sdk`) and its printer code from `mb-printer-core`, pinned at
  mb-printer-sdk `65dc6bb` and mb-studio-sdk `fbdec94`; hayro, resvg and
  fontdue now sit only under `mb-studio-render`, and the image copies
  mb-studio-sdk. A record of 108 plans (the 18 corpus files on m03, pm241
  and ql-1100, through `expand_batch` as `print` runs them) is byte-identical
  before and after. `print` keeps its own fitting: `fit_to_head` would change
  Brother plans, so it covers only the API's media-dependent head branch.
- 2026-12-24 — E2-44 is done, reviewed (#76). Every build of the editor
  (CI's three jobs, deploy-pages, release and the image) builds the Studio
  package at its pin beside the printer package, each cached by its own pin;
  `check:workflows` also reads the Dockerfile and `build-public-editor.sh`.
  Nothing imported the Studio package yet.
- 2026-12-24 — E2-18 is done, reviewed (#77). The editor takes its document
  functions and `renderMonoPage` from `@makersbrain/studio-sdk` and its
  printer functions from the printers-only printer package (125 KB brotli,
  mb-printer-sdk `65dc6bb`); the built app holds one printer module. It
  keeps E2-10's batch jobs and the refusal before any render, and its plan
  test runs the E2-02 records through the two packages (the old-call half
  went with the full module). When the worker cannot start the page loads no
  Studio module and the footer shows `sdk-unknown`. The footer label is the
  Studio build; its tooltip names both.
- 2026-12-24 — E2-22 is done, reviewed (mb-printer-sdk#56, squash-merged as
  `bd9ccd0` so that main never holds its intermediate commits, which do not
  build). The printer SDK is printers-only at version 0.2.0: 11 wasm
  exports, a 125 KB brotli module, `docs/printer-client-api.md`, and a
  boundary check that refuses any dependency, dev and build ones included,
  on an `mb-studio-*` crate. `mb-printer-wasm` is published again;
  `build:printers` stays as an alias of `build` until the consumers switch.
- 2026-12-24 — E2-23 is done, reviewed (mb-printer-cli#9, #79). The CLI pins
  mb-printer-sdk `bd9ccd0`, its two printer crates require 0.2.0, and its
  release gate checks them against the pinned SDK's `VERSION`. The editor
  pins `bd9ccd0`; its plan test reads the records, goldens and corpus from
  the mb-studio-sdk checkout and `page-plans.json` from the printer SDK; the
  browser job builds the CLI at `85aab57` beside both SDKs, and
  `check:workflows` enforces both CLI pins. The manual Bluetooth emulator
  check is deferred by the owner; the root gitlinks move after this merge.
- 2026-12-24 — E2-34 is done, reviewed (#80). The worker loads only the
  Studio module and the page compiles only the printers-only printer module
  (stall 10.6 to 12.8 ms at 4x, at most 16 ms), then warms its calls up in
  tasks of their own; the SDK is ready about 21 ms later than before, which
  no story limits. A print renders its mono pages in the worker
  (`renderMonoPages`), moves their pixels to the page, and plans there; the
  batch refusal and jobs of E2-10 are unchanged. The page instantiates the
  posted Studio module as the inline host with an empty store, which nothing
  calls yet. `PrinterClient.plan` is now `(model, pages, options)`, each page
  carrying its media. mb-printer-sdk's and mb-studio-sdk's `engine-api.md`
  still list `media_json` at row 100.
- 2026-12-24 — E2-36 is done, reviewed (mb-studio-sdk#5, #83). Every
  Studio export that can fail rejects with the 8.2 object: 44 codes, each
  with one fixed sentence and a triggering request in
  `fixtures/engine-errors.json` (run natively, in Node and in Chromium), and
  a marker test proves no message holds request data. The fixture also lists
  the host codes (`engine.cancelled`, `engine.unknown`, `engine.crashed`,
  `resource.missing`), which the editor's messages must match. The editor
  wraps module errors as `StudioSdkError` and shows each code's sentence
  where it showed the Rust text (question 9); its own fixed messages are
  unchanged. `validateDocument` still returns texts, which reach the UI
  through `formats/files.ts` until E3 (Appendix D.1, P17). E2-35 adds the
  `putResource` codes; E2-38's PDF module must type its errors the same way.
- 2026-12-24 — E2-39 is done, reviewed (mb-studio-sdk#7, #85). The Studio
  module exports `evaluate(source, contextJson)` over the Rust template code,
  with E2-36's typed errors; the inline host calls it synchronously, mapping
  a valid `now` to its UTC date as `currentDate`, and matches the TypeScript
  evaluator on every case of `fixtures/template/corpus.json` (also pinned
  under America/New_York). The host's start runs two warm-up calls; if they
  disagree there is no inline host. With the module cached at 4x the inline
  host is ready in about 66 ms (limit 300) and its own longest block is 5.7
  to 9.2 ms (limit 16), as S3 measured it (Appendix D.1, P18); the whole
  start window still blocks 16 to 26 ms on main and here, from the app's
  first render, the printer compile and the printer warm-up, which no story
  owns yet. The UI keeps the TypeScript evaluator until E3.
- 2026-12-24 — E2-37 is done, reviewed (mb-printer-sdk#57, #81). Every
  export of the printer module rejects with the 8.2 object: 29 codes in
  `fixtures/printer-errors.json`, each with a fixed sentence and a
  triggering request, and a marker rule that no message holds request data;
  wrongly typed arguments, a missing transport and a throwing payload limit
  reject instead of trapping or hanging. `plan` and `statusPlan` return
  objects whose writes are `Uint8Array`s; `executePlan` takes plan JSON or
  either object. The editor rebuilds the plan JSON from the bytes, and the
  plan test still matches all 397 records byte for byte; printer errors reach
  the UI as `PrinterModuleError` with each code's sentence. The printer
  module is 127 KB brotli. Still open from E2-10: `plan` refuses more than
  50 MB of packed pixels per call, which batch jobs work around.
- 2026-12-24 — E2-35 is done, reviewed (mb-studio-sdk#6, #84). The Studio
  module keeps resources by SHA-256 in its own store: `putResource` checks
  the size (50 MiB, `resource.too_large`), hashes once
  (`resource.hash_mismatch`) and accepts a second put of the same bytes; a
  version 5 resource with empty `dataBase64` reads from the store or rejects
  with `resource.missing` and its field. Limits count a stored resource as
  its base64 length, so verdicts and outputs match the inline document
  (exceptions in `engine-api.md`). The worker puts each resource once and
  sends documents with empty data: a product-label render now passes 3,794
  characters into WebAssembly (182,098 before), and `MIN_SHARED_TEXT` is 1.
  The module's store never evicts and WebAssembly memory never shrinks, so
  E2-31's 128 MiB cap no longer bounds module-held bytes until E2-42.
  Version 4 documents are unchanged.
- 2026-12-24 — E2-38 is done, reviewed (mb-studio-sdk#4, #82). PDF import
  (hayro) and La Poste extraction moved out of the Studio module into a
  second module, `mb_studio_pdf`, that the worker loads only on the first
  PDF call: the Studio module is 774,965 bytes brotli (1,904,895 before) and
  the PDF module 1,266,550. The PDF glue is bundled into the worker and
  precached; only its `.wasm` is fetched lazily, and a failed fetch can be
  retried in Chromium, Firefox and WebKit. The PDF module has no resource
  store; La Poste bytes stay in the worker's size-capped cache. Fixture PDFs
  have recorded origins, and CI lists every browser spec after the build.
- 2026-12-24 — E2-40 is done, reviewed (mb-studio-sdk#8, #86). The Studio
  module exports `validate(json, optionsJson)`: a refused document is a
  result (`{valid:false, errors}` with `document.*` codes and fields of at
  most 256 bytes), and the call rejects only for bad options or as
  `engine.*`; the returned document has the schema defaults filled in, and
  E3 decides whether saving writes it or the original bytes. The editor
  reaches it as `validateV6`, provisional until E3's `Engine`, and cuts input
  over 16 MiB before it crosses to the worker or the module. `/engine` now
  exports `engine.ts`. Validation costs 124 KB brotli, not the 47 KB E1-05
  estimated: the Studio module is 899 KB brotli and 3.23 MB raw, within
  E2-05's 2.0 MB / 6.1 MB ceiling only because E2-38 split PDF import out
  first. A hand-written matcher for the schema's seven ASCII patterns
  replaces `regress` (67 KB of Unicode tables), checked against it on more
  than 50,000 texts. 108 validation cases run natively, in Node, in Chromium
  and in the editor.
- 2026-12-24 — E2-42 is done, reviewed (#87; harness on the kept branch
  `spike/e2-42-harness`). Planning a 255-label print on the page blocks it
  for 1.7 s at 4x (budget 50 ms), and starting `execute` for 0.8 s (274 ms
  even with the plan object, since the printer module writes it out as JSON
  and parses it). The worker store grows 1.03 to 2.03 times the 50 MB held,
  from wasm-bindgen's copy plus `Arc::from`'s. Decisions: plan prints in the
  engine worker with the printer module posted as soon as it is compiled
  (E2-45a, which also takes the page's printer start-up out of D.1 P18),
  read the plan object without JSON (E2-45b), one allocation per put
  (E2-46), and evict by a keep-list of the open documents' hashes with a
  256 MiB ceiling and `resource.store_full` (E2-47). The owner added these
  four stories to E2, which now has 48.
- 2026-12-24 — E2-41 is done, reviewed (#91, mb-studio-sdk#11; harness on
  the kept branch `spike/e2-41-harness`). Sending the whole document on each
  keystroke is far over budget: for a 200-page v6 document (392 KB) the call
  takes 168 ms at the median and 204 to 228 ms at the p95 at 4x, and even the
  fastest whole-document read in the module has a p95 of about 14 to 15 ms,
  which with the page's write leaves nothing of the 16 ms for layout.
  `measureText` therefore takes a `TextFrameRequest` (frame, story, fonts,
  optional path, the dpi for `builtin` faces, and the record, derived
  columns, locale and date it evaluates with); `engine.ts` and plan 3.3 now
  say so, and `docs/engine-api.md` gives its checks and errors. E4 builds it,
  including the derived columns that only the editor computes today.
- 2026-12-24 — E2-45b is done, reviewed (mb-printer-sdk#58, #90). The
  printer module's `executePlan` reads a plan object's actions directly,
  copying each `Uint8Array` write once, instead of writing the object out as
  JSON and parsing it; plan JSON and number-array writes stay accepted and
  execute the same bytes. A write must be a real `Uint8Array`: detached,
  out-of-bounds and proxied views, lone surrogates and oversized sparse
  arrays reject with `execute.invalid_plan`. The editor passes the plan
  object (`toSdkPlan`; `toSdkPlanJson` is deprecated, kept until v6, and
  `SdkExecutePlan` now takes the object, a breaking change in `/engine`).
  Execute's first task for a 255-label batch at 4x is 36 ms (792 ms before).
  The printer module is 131.8 KB brotli (127.4 before).
- 2026-12-24 — E2-46 is done, reviewed (mb-studio-sdk#9, #92). `putResource`
  takes `Vec<u8>` and the store keeps that block as `Arc<Vec<u8>>`, so a put
  makes one allocation: the worker's WebAssembly memory grows 1.000 to 1.026
  times the 50 MB held in the five E2-42 orders (1.03 to 2.03 before), shown
  by a pointer test, a counting allocator and growth checks in Node and
  Chromium. The worker keeps the hashes its module holds and skips a re-put
  only when `crypto.subtle` SHA-256 of the bytes matches (+0 instead of
  6.5 MB for a 50 MB document put again; first puts are not hashed), and on
  `resource.missing` it forgets every hash the call left to the store, so
  the one retry puts back everything a module lost.
- 2026-12-24 — E2-45a is done, reviewed (#93, mb-studio-sdk#10; start-window
  harness on the kept branch `spike/e2-42-harness` at 7c7c64b). The engine
  worker plans prints: the page renders the documents in parts of 16
  (`renderPrintPart`, `planPrintPart`, `dropPrint`) and the worker's printer
  module plans them, so a preview can run between parts and a failed or
  cancelled print drops its pages. The worker posts its warm printer module
  to the page, which falls back to its own compile when it gets none. At 4x
  the longest main-thread task of a 1,000-label print is 16 ms (1,702 ms on
  main, 6 tasks over 50 ms) and every printer task in the start window is
  under 16 ms; at equal load `ready` comes 7 to 9 ms after main's and the
  SDK is ready about 10 ms sooner. Open nits: a test for an unreadable
  message before `printer-module`, and a bound on a replacement worker's
  wait for a printer load that never settles.
- 2026-12-24 — E2-47 is done, reviewed (mb-studio-sdk#12, #94). The
  Studio store keeps a resource until `retainResources` leaves its hash out,
  and refuses a put past 256 MiB with `resource.store_full`, which the editor
  answers with inline data. The editor sends the hashes of its open
  documents and running jobs: at once when a document is replaced, before
  the next document's first call, and before a file is read for an open
  (its check puts the file's resources); edits at most once a second.
  Batch exports, materializations and print batches hold their documents
  until they end; the Google Sheets pages send no list. Memory over the
  first document: 5.2 % for a replace and 11.1 % over twenty (50 MB each,
  bounds 10 and 20 %); one image larger than any freed block still grows it
  by its size. Through a real file open, which takes at most 16 MiB of JSON,
  5.4 % and 12.0 % for documents of 12 MB.
- 2026-12-26 — E2-24 is done: the owner tagged mb-printer-sdk `v0.2.0` on
  d7d1a3b and mb-studio-sdk `v0.1.0` on 16d268b, the commits mb-studio pins
  (mb-printer-cli#10 moved the CLI's printer pin to d7d1a3b). Both release
  workflows passed and each GitHub release holds the crate archives, the npm
  tarball, `SHA256SUMS`, the SPDX SBOM and provenance for the tarball.
  Nothing went to crates.io or npm: the printer publish job was skipped
  (`PUBLISH_TO_REGISTRIES` unset), as questions 3 and 15 decided. E2 is
  done.
- 2026-12-26 — S7 is done ([record](spikes/s7-zip-package.md), revised on
  2026-12-27 after an independent review): E3 reads and writes the package in
  TypeScript in the engine worker with no zip library, using the browser's
  `DecompressionStream` (Chrome 103, Firefox 113, Safari 16.4 or later) and
  `crypto.subtle`, and a writer that copies entries checked in the session as
  slices of the opened file (5.9 KB brotli, nothing added to the Studio
  module). The spike's reader matches the reference reader on all 83 fixture
  rows in Chromium, Firefox and WebKit, and on 3,218 of 3,315 generated
  packages; the 97 others are deflate streams the reference inflates and zlib
  refuses. First page of a 20-page, 50 MB package: 47 ms from disk on the main
  thread (250 ms at 6x), 1.9 s from a Drive-like server at 80 ms and 20
  Mbit/s, the version check included, against 20.4 s for today's whole
  download; a save after the resources were checked 54 ms in Chromium. For 5.1
  and E3: autosave stays in IndexedDB; the Drive client reads `files.get`
  media and checks `version` after the open or a failed open (Drive serves
  only revisions marked "Keep Forever"), picks the fetch cache mode per
  engine, counts media requests against Drive's quota and saves packages with
  resumable uploads. Follow-ups for mb-studio-sdk: a P13 depth rule, the
  oracle's answer to invalid deflate distances, `putResource`'s second hash,
  and step 5's cost for remote packages. Gates left: the real Drive with the
  owner's token (`spikes/s7/drive-check/` on the spike branch) and a phone,
  before E3 ships Drive packages (the switch release).
- 2026-12-27 — The E3 stories are written
  ([stories/e3-editor-v6.md](stories/e3-editor-v6.md)): 49 stories, 8 S,
  20 M and 21 L, checked against mb-studio 68cbc74, mb-studio-sdk 16d268b
  and mb-printer-sdk d7d1a3b. Until E4 the engine draws v6 by projecting a
  page onto the v5 renderer (E3-01 to E3-06); the editor's model converges
  on v6 on `main` while it still saves v5 (E3-07 to E3-15); the switch to
  v6 files and packages lands in one release with the browser clear and the
  Drive conversion window (E3-16 to E3-31); pages, Page setup, bindings,
  units, guides and Proof follow (E3-32 to E3-44). Appendix A places every
  item earlier documents left to E3, and Appendix D records nineteen places
  where the plan differs from the code. S7 has not reported, so the package
  stories mark the library's parts "per S7". Thirteen questions are open
  for the product owner, each with a recommended answer.
- 2026-12-27 — The E3 stories are revised after review and after S7
  reported (its record on `docs/s7-zip-package`, #100): 50 stories, 9 S,
  21 M and 20 L, about 70 to 111 days. The package stories follow S7: a
  TypeScript reader and writer in the engine worker with no zip library,
  local headers still checked at open with merged reads (finding F13
  resolved, contract unchanged), Drive range reads of the file within
  Drive's quota, resumable uploads for packages, and the owner's real-Drive
  and phone checks as gates (E3-17, E3-18, E3-28), with the findings of
  S7's review folded in. Bindings are left to E6a-07
  (the bindings story is dropped); `tools/pptx-to-label` keeps its Python
  tool for E5 (E3-45, before E3-09); E3-19 is split (storage, readers) and
  so is the release: E3-49 promotes the switch to staging and production
  and runs the Drive window, E3-50 is release 1.0. GitHub Pages ships the
  switch at E3-23's merge, and the contracts freeze then; production
  promotes wait for E3-49. The TypeScript evaluator's files go with their
  root exports in the major release (E3-26). The Drive conversion record
  committed to this public repository holds counts and outcomes only, and
  the conversion tool keeps the private list, the downloads and the token
  out of it. Appendix D now has 21 findings. Fourteen questions are open
  for the product owner.
- 2026-12-26 — Wrote the E5 stories in
  [stories/e5-registries.md](stories/e5-registries.md): 31 stories (5 S,
  20 M, 6 L), about 37 to 63 developer days, 30 of them for release 1.0;
  cut files (E5-30) are written for release 1.1, with E6b after S10. Five
  stories register the element kinds and, beside them, the tools, since
  six tools make paths. The others build the format registry, with format
  workers of their own behind a page-side stub; move every current open,
  import and export path into an adapter, each mapped to its story; and
  add the U6 import notice, file drops, a bounded SVG reader in the engine
  (usvg, with `use` fan-out, entity and nested-SVG limits) and the SVG
  tree as editable shapes, images that keep their bytes (WebP and GIF
  added to v6 rule 2, converted to PNG in the print projection for the
  agent and the cloud), PNG, JPEG and WebP export at a chosen resolution,
  PDF pages opened as colour pictures, reopening a Studio PDF from its
  attached package, Illustrator files read through their PDF content, and
  the port of `tools/pptx-to-label`. The registry and the worker stub can
  start now; the rest wait for E3's v6 document, package reader and
  writer, ranged reads and print projection and for E4's backends, named
  by deliverable. The sheet PDF is E6a's (E6a-11 through E6a-04b), and the
  batch PDF's quantities wait for E6a-04a. E5-31 loads the printer module
  on first use, which E2 left to E5, so that a design for no label printer
  never loads it. Found on the way: the renderer ignores a JPEG's EXIF
  orientation, so a rotated phone photo shows upright on the canvas and
  prints on its side. Next: decide the nine open questions.
- 2026-12-27 — The E7 stories are written in
  [stories/e7-ui.md](stories/e7-ui.md), revised after their review: 28
  stories (1 S, 18 M, 9 L), about 37 to 64 developer days, or 27 stories and
  36 to 62 days without the optional save to My Drive (E7-16), all in
  mb-studio, in six tracks: Home's New by type with its default outputs,
  Label sizes, the sheet catalogue, a setup page and recent templates (E7-01
  to E7-05); swatches, one colour picker for the 13 colour inputs, and how
  each colour prints on each output (E7-06 to E7-10); the active output in
  the meta bar, and a page panel with the Output section of the inspector
  (E7-11, E7-12); one export dialog drawn from E5-06's export contract, with
  its preview and its entries beside E6a-07's primary button (E7-13a to
  E7-15); the read-only Proof view for page, thermal and label sheet outputs
  (E7-17 to E7-19); and the copy, the guides, the checks on every viewport,
  theme and touch, a message catalogue and the French batch before release
  1.0 (E7-20 to E7-25b). The lines with the other epics follow the reviews
  of 2026-12-27: the Pages panel is E3's; the Output panel, Review's Print
  tab, the app bar's primary button and the Print menu's first item are
  E6a's; quantities follow E6a-04a; the export contract and the import
  notice are E5's; E4 owns the page thumbnails and the 30 s target for 100
  pages; and E7 owns the Output section of the inspector. Checked against
  the code: 13 native colour inputs, two of them in loops and two for the
  tool defaults; PNG, PDF and SVG exports named `label.*` while the JSON and
  print PNG exports take the design's title; the Print shop card added
  after the design review; and no translation in the editor package. The
  handoff's line on the design name on phones is a design point: the
  prototype's Review hides it below 700 px and the code's keeps it, and
  E7-22 follows the prototype and closes the line. Today's print PNG
  becomes the dialog's PNG with Settings from the print shop output, which
  E5-13 now allows, and E7-15 removes its button. Nine questions are open,
  and E7 assumes the recommended answers of E3 questions 3 and 8 and E6a
  questions 1, 3, 4, 5 and 7. Next: the owner answers the questions; E7-06
  and E7-24 can start once E3's switch (E3-23) lands, and E7-11 and E7-23
  once E3-34 does. Nothing changes for users.
- 2026-12-26 — The E6a stories are written in
  [stories/e6a-outputs.md](stories/e6a-outputs.md): 15 stories (2 S, 6 M,
  7 L), about 22 to 35 developer days, in two tracks. E6a-01 (how each
  browser prints a PDF; its Safari and Android rows need the owner's
  devices), E6a-02 (unique media preset ids) and most of E6a-03 (one sheet
  catalogue) can start now. The SDK track (the catalogue, planning v6
  sheets, marks, drawing sheets to PDF) waits for E3's v6 `planSheet` and
  `materialize` and for E4's PDF backend. The editor track (output targets,
  bindings on the device, Review's Print tab, system print, download, label
  sheets, the Output panel) waits for E3, and system print also for E4's
  export and E5's `pdf` adapter. Checked against the code: no print dialog
  is ever opened (the sheet PDF opens in a new tab), sheets are 300 DPI
  bilevel rasters on A4 or Letter without marks, the PWA already has an
  interface named `PrintTarget`, `defaultRoute` is saved but chooses no
  route, TSPL already prints the PM-241-BT, `export` does not say whether
  it applies the quantity column (`data.quantityField`; E6a-04a has it
  apply the count E3's `materialize` reads), the shape sampler fixture's
  label sheet outputs break the one-page rule, and Phomemo repeats `30x15`
  and `30x12` within a model. Ten questions are open, the first being where
  E6a ends and E7 begins for U4 and U5 (recommended: E6a builds U4's Output
  panel and Review's Print tab, E7 the meta bar's output, the Output section
  of the inspector, the export dialog and U6's Proof view). Across epics:
  E6a-07 owns output bindings and E3 keeps today's selected printer; E6a-11
  moves the sheet PDF, which plan 5.2 gave to E5; E3 removes the v5
  `exportSheetPdf`. Nothing changes for users.
- 2026-12-27 — The product owner accepted the recommended answers to all
  42 questions of the E3, E5, E6a and E7 stories (14, 9, 10 and 9); each
  file now records them under "Decisions on the open questions", and the
  sentences that waited on an answer state it. Amended: 3.7 (Drive save
  from the export dialog after 1.0 unless its gates pass), 4.3 (E3-44's
  Proof mode stays beside the Proof view), 5.1 (new designs save as `.mbs`;
  no desktop launch in E3), 5.2 (a placed SVG stays one graphic; PDF and
  Illustrator files are pictures in 1.0; which images keep their bytes), 6
  (bindings come with E6a-07), 6.2 (registration marks hidden in 1.0), 7
  and 8 (the Pages panel in E3, the line between E6a and E7, what the
  switch clears), 9, 10.1, D7 (E7's message catalogue and French batch)
  and X2 (4x throttling in desktop Chromium and a phone run; the 100-page
  PDF is E4's, and E6a's imposition keeps its own 30 s budget for 100
  sheets). The runbook's step 8 now commits counts and outcomes only, and
  dated notes in the redesign handoff, the UI port plan, the thumbnails
  plan and the label sheets plan point to the answers that change them.
  Left for the owner: listing the Drive folders and shared drives and
  running E3-31's update in the window; S7's real-Drive check with a
  `drive.file` token, then revoking it; the phone run; allowing a hotfix
  branch in staging and production during the production freeze from
  E3-23 to E3-49; the Google Cloud console registration of `.mbs` at
  E3-32; E6a-01's device and paper checks; and E7's dark-screenshot and
  French reviews. Nothing changes for users.
- 2026-12-27 — S7's real-Drive and phone gates passed
  ([record](spikes/s7-zip-package.md#real-drive-and-phone-runs-2026-12-27),
  evidence at spike commit `139332c`): the owner's `drive.file` token, since
  revoked, in Chrome 159 and Firefox 156 on a Mac, headless Chromium 147 on
  the workstation and Chrome 159 on a Pixel 9 Pro. Safari was not run, and
  the gate did not require it; no WebKit engine ran against the real Drive.
  A resumable upload exposes `Location` and `Range` on each 308; ranges
  answer 206, eight in parallel and with the resource-keys header; lazy
  opens finish unchanged. Findings: in the one run that recorded it, Drive
  moved `version` from 1 to 2 within 40 s of a resumable create with the
  content unchanged, so E3-28 checks `headRevisionId` and size for opens and
  for `update`'s conflict check, and E3-31's conversion check uses
  `headRevisionId` and `sha256Checksum`; the four `rangeFirst100*` waited
  1.0 to 1.8 s for their first byte (every ranged read 0.87 to 1.84 s), so
  the first page took 3.2 to 7.3 s after a 0.5 to 1 s metadata request (4.5
  to 7.4 s with it and the check where the open did not start again, against
  the mock's 1.9 s), and E3-28 now asks for the first page within two waves
  after the metadata request against a mock Drive that waits 1 s before each
  first byte, a recorded open time and a local copy keyed by
  `headRevisionId`; `default` and `no-cache` make Chromium queue same-URL
  requests (an open with `no-cache` took 30 to 36 s), so every engine keeps
  `no-store`; several ranges in one request fail; revisions read without
  "Keep Forever", against Google's documentation, and opens stay unpinned.
  The gate lines of E3-28 and E3-49 are marked done. E3 question 15, whether
  X2's 3 s applies to a first open from Drive, which no run met, was decided
  the same day with its recommended answer: 3 s for opening from disk and
  for reopening from the local copy; no fixed seconds target for a first
  open from Drive in 1.0, but E3-28's bound of two waves against the 1 s
  mock, and E3-48 records the real time on the phone. Nothing changes for
  users.
- 2026-12-27 — E3-45 cut `tools/pptx-to-label` down to its reference:
  `save.mts`, which imported `serializeDocument`, `parseDocument` and
  `assertV4Document` from the editor's source, and `sdk-check.cjs`, which
  validated and rendered with the v5 SDK's Node build, are deleted, so
  E3-09 and E3-15 can change those functions with no hand-run tool still
  calling them. `pptx_to_label.py` and its README stay; the README now
  says the `<stem>.model.json` files the script writes are the reference
  E5-27 compares against and that E5-28 deletes the folder. Nothing changes
  for users.
- 2026-12-27 — E3-27 is done: the Sheets template contract (C3) has the two
  tests that E1-19 named. `integrations/google-sheets/template-references.json`
  holds the `library` reference the add-on stores for each Sheets template.
  `packages/studio-editor/tests/sheets-template-contract.test.ts` opens both
  templates with today's editor and checks that `documentInputs`, the id and
  the title are those of the converted goldens, read with `git show` at the
  Studio SDK pin; that `describeLayout` builds the stored reference; and that
  Review's `mappedLayout` accepts it. The golden's inputs come from
  `goldenInputs`, which E3-22 replaces with the engine's `fields`. A
  `test:sheets` case feeds the stored references through `validMapping_` and
  `saveColumns`, whose stored form is unchanged. The convergence steps, E3-22
  and E3-23 must keep both passing without changing the references
  ([README](../integrations/google-sheets/README.md#tests-of-the-contract)).
  Nothing changes for users.
- 2026-12-27 — E5-06: the format registry. `createFormatRegistry`
  (`formats/registry.ts`) is exported from `@makersbrain/studio-editor/formats`
  with E1-10's adapter contract, which is no longer internal. It matches by
  extension (longest first), then media type, then `sniff` over at most
  4,096 bytes read with `slice`, and never picks an `explicit` adapter. When
  it is made it refuses a duplicate id, an export without `label`,
  `description` and `badge`, and an options schema outside the subset. It
  checks each result (fidelity, an open's blobs) and rejects with
  `EngineError`s only. `accept` and `pickerTypes` give file inputs and
  pickers their lists. The export contract that E7-13a, E7-13b and E7-14
  draw is in place: the options schema subset (`formats/options-schema.ts`),
  `acceptsOutputKinds`, `optionsFromProfile` with display values,
  `exportProfile`, `baseProfile`, `takesCopies`, an absent or unaccepted
  `profile` meaning the base profile, and `resolveExportProfile` for the
  export and the preview alike. `ExportResult` returns a `Blob`, and `open`
  also takes a `RangeSource` through an adapter's `openRange`.
  `formats/format-errors.ts` holds the `format.*` codes, plus one the story
  did not name, `format.invalid_result`, for a result that breaks the
  contract. `StudioServices.formats` and `createDefaultServices` give the
  registry, which stays empty until E5-08 adds the first adapters, so no
  input or picker uses `accept` or `pickerTypes` yet. Nothing changes for
  users.
- 2026-12-27 — E3-01 is done (MakersBrain/mb-studio-sdk#13):
  `mb_studio_render::project::project_page(document, page, profile,
  options)`, with features `model` and `v5`, projects one v6 page and output
  profile onto the v5 document the editor prints today. It writes the print
  form (`options.thermal`) or the agent and cloud form, names resources by
  hash, and converts image crops from permille to source pixels (E1
  question 4). Until E3-02, an element v5 cannot draw is refused with
  `project.unsupported` and its index; a non-solid page background, a text
  inset, `justify` and paragraph settings stay refused until E4. The goldens
  without editor drawings print their `editor` raster, except two whose
  thermal records gain a `v6` raster under E1 question 4: `image-crop-small`,
  which v5 refused, prints the quarter of its image, and `images` prints its
  two crops of the 1,200-pixel image as the converter reports them
  (`image.crop_output_changes`). Every other record and fixture is unchanged.
  The E3 stories' shared criterion 1 and E3-01's first criterion now name
  `images`, and E3-06's first criterion compares the projection with
  `toSdkDocument` as the renderer reads it, because the review found JSON
  differences that draw nothing differently. Nothing changes for users.
- 2026-12-27 — S2's phone run is recorded
  ([record](spikes/s2-text-layout.md#phone-run-2026-12-27), evidence at
  spike commit `3398782` of `mb-printer-sdk` branch `spike/s2-text-layout`):
  the same bench, driven over CDP in Chrome 159 on a Pixel 9 Pro reached by
  adb, five runs at 1x, 2x and 4x CPU throttling. The Pixel 9 Pro is a
  flagship, so the product owner chose a throttled run to stand in for a
  mid-range phone, and 2x is taken as the stand-in. The frames in view
  painted within 28.4 ms (budget 100 ms) and all 200 frames within 412 ms
  (1 s) at every rate (p95, parley). A keystroke repainted its frame within
  8.9 ms unthrottled (16 ms), but throttling did not slow the keystroke on
  this phone (median 6.8, 3.6 and 6.4 ms at 1x, 2x and 4x), so the keystroke
  budget is shown on the flagship only; scaled to a phone half as fast it
  would be about 17 to 18 ms. The three text budgets are now part of X2, and
  X2's manual mid-range run before 1.0 checks them. Laying out all 200
  frames stays within 100 ms at 1x and 2x and misses it at 4x, as on the
  desktop. E4 is still gated by the parley soft-hyphen fix (S2 follow-up 1),
  and the engine-driven text editor is still to size (follow-up 4). Nothing
  changes for users.
- 2026-12-27 — E5-07: worker adapters run through a page-side stub.
  `workerAdapter(info, startWorker)` (`formats/worker-adapter.ts`) gives
  the registry a `runsIn: 'worker'` adapter whose methods run in a format
  worker of its own, which the host starts, as it starts the data workers;
  `installFormatWorker` (`formats/format-worker.ts`) serves the adapter
  there over the engine's worker envelope (`engine/host.ts`). This settles
  5.2's open point (Appendix C, P10, of the E5 stories): a format worker
  gets no engine, its adapter takes a `WorkerFormatContext` (the signal and
  progress), and an adapter that needs the engine runs on the page. The
  stub starts the worker on the first call, runs one call at a time,
  forwards progress (only rising) and cancels (the call rejects at once
  with `engine.cancelled`, and the stub terminates a worker that has not
  answered within 50 ms, so within 100 ms of the abort), maps every other
  failure to an `EngineError`, keeps a worker's uncaught error text from
  the page's error handlers, and terminates the worker after a minute
  without a call. Result bytes are transferred. ESLint lets only the
  entries in `formats/workers/` import a format worker's dependency
  (fflate, for E5-27), and `tests/browser/format-worker.spec.ts` runs the
  stub with a test worker in Chromium, Firefox and WebKit. No format worker
  exists yet: E5-27 adds `formats/workers/pptx.ts`, its package export and
  the PWA's start. Note for E5-27: Chromium's `terminate()` lets a script
  that never yields run for up to about 2 s more, so the PowerPoint worker
  checks its signal between slides to stop promptly. Nothing changes for
  users.
- 2026-12-27 — E3-03 is done (MakersBrain/mb-studio-sdk#14): the template
  evaluator moved from `mb_studio_render::v5::template` to the
  version-neutral `mb_studio_render::template`; v5 re-exports it unchanged
  (same error texts, plus `TemplateError::code`). With `model`,
  `materialize` fills a copy of a v6 document with one record, after
  `resolve_record` has computed its derived columns, and reads the copy
  count from `quantityField`, which may name a derived column. Paragraph
  settings follow their paragraphs: a value's extra lines take the settings
  of the paragraph that holds it, a paragraph that an expression's own line
  feeds join to the one before loses its settings, and the settings count
  against the copy's 128 MiB. `fields` and `placeholder_fields` list the
  fields the expressions read. `fixtures/template/v6-documents.json`
  records what this repository's TypeScript gives for the corpus template
  golden, the converted labels (the Sheets templates among them) and the
  derived and placeholder cases; `scripts/generate_template_v6_fixture.ts`
  rewrites or checks it from an mb-studio checkout, and
  `tests/template_v6.rs` holds the Rust functions to it, `template.*` codes
  included. Thermal output and the existing fixtures are unchanged. Nothing
  changes for users. Open: the wasm bindings (E3-04); an mb-studio test
  that reruns its TypeScript on the fixture; the fixture's inline copy of
  the template golden until E3-46; no lenient `resolve_record` yet, which
  E3-04 and E3-22 need for `currentResolvedRecord`; the TypeScript batch
  callers read raw records for the copy count, so E3-22 and E3-23 use the
  engine's count; and the evaluator, moved unchanged from v5, still
  disagrees with the TypeScript on unusual inputs, to fix before E3-22
  makes the engine the only evaluator: Rust accepts signed `number:` and
  `decimals:` arguments and signed date parts, refuses `number:300`,
  `date:%d%`, 46-digit numbers and a field name with a leading U+FEFF,
  unquotes an unterminated `default:"none`, and only `placeholder_fields`
  trims as JavaScript does.
- 2026-12-27 — E3-16 is done: `formats/flat-file.ts` reads and writes v6
  `.mbs.json` files, and nothing calls it until E3-23 opens and saves v6
  and E5-08 wraps it as the `mbs-json` adapter. `generate:model-types` now
  also writes `model/generated-defaults.ts`, the schema's defaults and the
  optional arrays and maps the canonical form leaves out, and
  `check:model-types` checks it; the generator fails on a schema `default`
  the table does not hold. Reading then writing gives the bytes of the
  converter's 18 corpus goldens and four known files; a one-member change
  of every file, checked against the Studio module, proves each entry of
  the table. Found: the `fixtures/v6/valid` files are written by hand, not
  in canonical form (keys in schema order, the defaults it writes left
  out, and `"values": []` on a `Z` command), so they write the module's
  document in canonical form, a fixed point, rather than their own bytes,
  and E3-16's first criterion now says so; the module reads 47 path
  numbers of `shapes-drawn` one unit in the last place off, so the reader
  keeps the file's own numbers after `validate` accepts it; as in the Rust
  types, a radial gradient's `angle` has no default; the writer refuses a
  string that is not well-formed Unicode, which the module would refuse.
  The refusals carry `format.*` codes of `flat-file.ts` for E5-08 to move
  into `format-errors.ts`, and the writer takes resource bytes from blobs
  until E3-20's store. Nothing changes for users.
- 2026-12-27 — S2 follow-up 1, the soft hyphen, is recorded
  ([record](spikes/s2-text-layout.md#soft-hyphen-fix-2026-12-27), evidence
  at `mb-printer-sdk` branch `spike/s2-soft-hyphen`, commit `ce49ea3`):
  linebender/parley#999 (approved, not released) counts the hyphen's width
  when it breaks and draws the hyphen, with U+002D or nothing as the
  fallback. Over every soft-hyphen frame at 28 to 42 mm, in four alignments
  and three faces, no line passes its box (the spike's own hyphen, DejaVu
  Sans: 19,258 of 41,288). Text without soft hyphens lays out the same (same
  glyphs, bench unchanged), the release WASM grows by 24 bytes gzip, and
  text dense with soft hyphens lays out about 26 % slower natively. Left
  open: a line whose first break is a soft hyphen can pass its box by up to
  one hyphen's width when the text before it nearly fills the box (in the
  corpus only in boxes of 17 mm or less; wider with larger type); a
  one-line change, not upstream, removes nearly all of it, and the product
  owner decides between accepting it, carrying the change and proposing it
  on #999. E4 depends on `parley = "0.14"` with a workspace
  `[patch.crates-io]` pin to #999; the packaged crate cannot carry the
  patch and would break soft-hyphen lines differently from the npm package,
  so no mb-studio-render release ships text layout to crate users until a
  parley release carries #999. The canvas draws the engine's hyphen glyph,
  not always U+2010. With this, the soft-hyphen gate before E4 is met,
  except for the open case. Nothing changes for users.
- 2026-12-27 — E3-07 is done: IndexedDB's `documents` and `autosaves` hold
  the value of each document's v5 file, and an entry stored before is
  converted when read and written back in the new form, unless a save has
  replaced it since. Beside the document the editor keeps the carry
  `{ document, resources, elements }` (`core/v5-carry.ts`, not `engine/`,
  which the layer rules keep core and persistence from importing; the
  database takes the v5 writer as a codec, `storedDocuments`); it is empty
  until E3-10 fills it. Every v5 writer, the store's `replace`, the
  database's saves and the print requests take it, Review reads its
  template with `getDocument(id)`, and the store copies a carry entry with
  its element on duplicate and paste. The printer module still receives
  the thermal input written with an empty carry (`moduleCarry`), which a
  test keeps different from the checked one only in the editor state and
  `orientation`, the parts the module does not read. `check:v5-corpus` now
  checks the v5 files and thermal inputs committed in mb-studio-sdk byte
  for byte, with the round trip and the coverage, and no longer compares
  `.editor.json` with today's model; instead it converts each
  `.editor.json`, exactly what a build before E3-07 stored, as the browser
  converts an old entry, and compares the result with the v5 file.
  E3-08 to E3-15 keep that passing (shared criterion 2), for example by
  converting `version: 4` entries with a frozen copy of the writer from
  before their change. `generate:v5-corpus` and its builders are gone,
  which E3-25's line now says. At 4x CPU throttling an autosave of
  `product-label.mbs.json` took 2.3 ms (median of seven) and Home listed
  50 stored documents in 159 ms (median of five). After E3-07 deploys,
  roll forward and do not revert: a build without it shows an empty
  library and its canvas throws on a recovered v5 autosave, though nothing
  stored is lost. Nothing changes for users.
- 2026-12-27 — E3-31's tool is done: `tools/convert-drive/`
  (`npm run convert:drive`, [README](../tools/convert-drive/README.md))
  makes the runbook's steps 1 to 4, 6 and 7 for the team's Drive files with
  an access token read from `CONVERT_DRIVE_TOKEN` or a prompt that does not
  echo, never an argument. It is a dry run unless `--update` is given, has
  no Drive call that creates or deletes a file, and converts only after the
  converter given with `--converter` writes the goldens of its corpus at the
  Studio SDK pin. Before each update it compares `headRevisionId` and
  `sha256Checksum` with the download (not `version`, S7), keeps the head
  revision forever, writes its list, uploads to the same id and reads the
  file back, so a run killed between Drive's commit and its reply can still
  be rolled back; `rollback` puts the v5 bytes back from the run's backup
  folder or the kept revision. The token leaves the environment before any
  child process starts. Each run writes, in a folder outside the repository
  (it refuses one inside), a private list with ids, names, folders and
  owners, and a public record of counts and outcomes only, which E3-46
  commits for every update run. A `document.too_large` refusal is recorded
  as "needs a package"; `--package` refuses until E3-18's writer exists.
  `npm test` runs it against a mock Drive and a stand-in converter
  (`npm run test:convert-drive`; with `CONVERT_V5` set, also the real
  converter). The runbook's step 6 now needs no add-on version (F10) and
  checks `headRevisionId` and `sha256Checksum`; step 8 names the two
  records. E3-46 gains a task to delete the tool and its scripts, and E3-18
  one to enable `--package`. Left open: the dry run on the team's files
  (task 2), the owner's window after E3-49 (task 3), the package flag with
  E3-18, and deleting the tool with the converter in E3-46. Nothing changes
  for users.
- 2026-12-27 — E3-02 is done (MakersBrain/mb-studio-sdk#15): the v6
  projection draws as SVG resources every element the editor draws as SVG
  (`printsAsSvg`, `thermalSvgResource` and `thermalQrResource` ported). In
  the print form it draws fitted QR codes with a matrix identical to npm
  `qrcode`'s, checked on 242 fixture cases and about 20,000 more in review.
  All seven goldens with editor drawings print their `editor` raster, so
  every raster record of the corpus now passes through the projection.
  `render.qr_too_small` (with `details.dots` and `details.field`) and
  `StudioError::from_projection` are added; `engine-errors.json` lists 49
  codes. Thermal output and the existing fixtures are unchanged. Nothing
  changes for users. Open: no export runs the projection yet (E3-04 moves
  the `projectPage` fixture case onto its export and drops the `projection`
  harness feature); when mb-studio re-pins past this, it adds
  `render.qr_too_small` to `STUDIO_ERROR_CODES` (index 10), accepts
  `details.dots` in `isEngineError` and `EngineErrorDetails`, and
  substitutes `{dots}` from `details.dots` when showing the message; and
  the native v5 QR encoder (the `qrcode` crate, used for codes not fitted to
  dots) picks other masks than npm for most corpus data and sometimes a
  larger version, so those codes print other modules than the canvas shows
  (left for E4, because changing it changes thermal output).
- 2026-12-27 — E5-25: the import notice of U6. A content adapter declares
  its copy as `ContentAdapterInfo.notice` (`ImportNoticeCopy`: a summary, a
  `placeSummary` where placing reads differently, such as an image's "Placed
  on this page as an image.", what stays editable, what changes, what is
  left out, whether the file can be placed, and the list each of its notice
  codes goes in, "Is left out" for a code it does not list).
  `formats/import-notice.ts`, exported from `/formats`, reads a file through
  the registry for Home or for the editor (`readImport`), decides with task
  3's rule whether the notice shows (`showsImportNotice`: a file opened as a
  new design, except a Studio file that returns no notice; the editor's
  choice "How to bring it in" for a file whose adapter's fidelity is above
  `placed` and that opens and places it; any read with notices or below its
  adapter's fidelity; an image or font placed whole goes in at once), counts
  each code once (`countImportNotices`) and gives the decision
  (`importDecision`). In the editor an open read that fails leaves Place
  alone, and a cancelled call still rejects. `placedWhole` tells a read that
  arrives `placed` from an adapter that reads more, whose notice says
  "Placed on this page as one graphic" and hides the copy's lines, from one
  placed editable (a QR code an SVG holds); E5-16's left-out line for an SVG
  placed whole ("Scripts and links to other files are never loaded") needs a
  field of its own. The Assets panel's PDF page (question 3, E5-21) calls
  `registry.import` and `showsImportNotice` itself, without `readImport`,
  which reads the `pdf` adapter's `place: false` as open only.
  `ImportNotice.svelte`, exported from the root, is the dialog, on `Modal`,
  which gains an optional footer, `describedBy` and a `data-autofocus`
  control. Before E3 the editor holds v5 designs and the page has no
  `Engine`, so no entry point of the PWA calls the registry yet: the browser
  test runs Studio Home and the editor in the test host
  `?test-host=import-notice` with an adapter written for the test, and
  E5-08, E5-12, E5-15 and E5-26 route the real entry points through
  `readImport` and the dialog, with each format's copy. E5-07's
  `WorkerAdapterInfo` does not declare `notice`, so E5-27 adds it there for
  the PowerPoint adapter; `workerAdapter` already hands every declared
  member to the page-side adapter. No visual baseline was added. Found: the
  editor's shortcuts acted on keys pressed in any dialog, so Delete on a
  dialog's button removed the selection behind it; `createEditorKeys` now
  leaves keys pressed in a modal dialog to it, the one change users see.
- 2026-12-28 — E3-17: the `.mbs` reader is in
  `packages/studio-editor/src/engine/package/`, exported from `/engine`
  (`openPackage` in eager and lazy mode, the range sources, `PackageError`
  with the contract's codes and messages, `checkDeflateFloor`), and the
  engine worker, which alone may import it in `apps/pwa` (a lint rule),
  checks the browser floor when it starts. Over the fixtures of the Studio
  SDK pin it gives the results of `VALID` and `INVALID` in Vitest and
  Chromium, with Firefox and WebKit left to CI's engines job, and the seven
  built cases through a TypeScript port of the SDK's writer. A port of S7's
  generator builds the 3,315 differential packages byte for byte, and every
  run compares the reader, in every mode, with the reference reader's
  results committed with the packages' SHA-256
  (`tests/fixtures/package-reference.json`): only S7's 97 divergences differ
  in Chromium, and 8 more in Node. The pinned SDK has no test over a folder,
  so `scripts/package-reference.sh` makes that file again on each pin from a
  crate that includes the reference reader; the SDK's own
  `tests/package_folder.rs`, proposed with this story, is to replace it, for
  E3-18's reference run too. Long names are keyed by SHA-256 (1,004 names
  built to share one FNV-1a hash took 55 s), no read but the tail's and the
  central directory's exceeds 8 MiB, data no merged read holds comes in
  pieces of 1 MiB, and a lazy open of 20 pages and 50 MB reads no image.
  The first page takes 102 ms at 4x in Chromium with `putResource` (opt-in
  `PACKAGE_PERF=1`), and memory after the long-name files grows by 0.1 and
  0.6 MB. Nesting past P13's bound gives the reference's `document_invalid`
  (`meta_ignored` in `meta.json`), not `malformed`; E3-17's task 7 is
  amended. E3-19 and E3-04 wire the sinks, E3-23 the open and its message,
  E3-28 the Drive source. Nothing changes for users.
- 2026-12-28 — E3-08 is done: code elements have the v6 names in the
  model. A QR code is a `qr-code` element, barcodes and QR codes keep
  their content in `data`, UPC-A is `upc-a` and a barcode's text is
  `humanReadable`, so `sdk-document.ts` copies these fields; the QR insert
  tool, its icon and the layer icon take the element's name. The v5 files
  and thermal inputs are unchanged (`check:v5-corpus`). An entry a build
  before E3-07 stored still holds the v4 names: `readStoredModel`
  (`formats/stored-model.ts`, internal) reads it into today's model before
  the v5 writer converts it, from frozen types of the stored form, and the
  convergence stories that rename or move a field the writer reads map it
  there too, or convert such entries with a frozen copy of the writer.
  Exported SVGs keep `data-mb="qr"` and `data-mb-symbology="upca"`, which
  earlier exports hold and the import reads, and a QR code's layer row
  keeps its title `qr`. Left as they were: `humanReadable` stays a required
  boolean until E3-15 makes the types the generated ones, where it is
  optional; the v5 reader still accepts a QR code typed `qr`, as it always
  has; and the corpus checklist keeps `qr`, the type its recorded entries
  hold. Nothing changes for users.
- 2026-12-28 — E3-09 is done: the model has no `zIndex` or `groupId`, a
  group lists its children in `children`, and the element list is the
  paint order, bottom first; `indexDocument` derives each element's place
  and parent (`paintIndex`, `parentGroup`, which read the cached index: a
  caller that edits `elements` or `children` in place invalidates it).
  Reading v5 sorts the elements stably on `zOrder`, ties in array order
  (`v5PaintOrder`), and keeps each group's `children` as the file lists
  them; saving writes `zOrder` from the position and `groupId` from the
  group that lists the element. The thermal fallback keeps its v4 shape,
  with `zIndex` and `groupId` written from the list in the key order the
  file held, which the carry keeps (`fallbackKeys`), so a file's bytes
  change only where its `zOrder` had gaps, repeats or an array order unlike
  the paint order: the elements, their editor state and their generated
  drawings are reordered and `zOrder` renumbered. The fixtures in
  `packages/studio-editor/tests/fixtures/paint-order/` hold an entry with
  all three and what the build before made of it: the file saves to that
  form, prints the same raster, and the converter gives the same v6
  document before and after, which CI's static job checks with
  `convert-v5` built and cached at the Studio SDK pin (`MB_CONVERT_V5`;
  elsewhere the check is skipped unless it is set). An entry stored before
  E3-07 is read by one frozen reader, `readStoredEntry` in
  `formats/stored-model.ts`, into today's model and a carry, and written
  with today's writer: over frozen types it runs fixed steps on one carry,
  the stored key order (E3-09), the paint order and `children` (E3-09),
  then the code names (E3-08), and each step adds to an element's carry
  entry and never replaces it. E3-13 adds its resource step there.
  `check:v5-corpus` stays byte for byte, and since no corpus entry has its
  `zIndex` out of order, `tests/paint-order.test.ts` converts one that has.
  Commands keep `children` in paint order: a new element goes on top,
  `reorderElement` moves the element in the list, a duplicate goes above
  its source with each copied tree in one block above the topmost element
  of its source and the copy of a grouped element in that group, a new
  group goes above its topmost child, `patchElement` refuses `children`,
  and a paste is one command (`addElements`), so one undo takes a pasted
  group back whole. For E3-15: empty groups exist, from `createGroup` and
  when a group's last child is deleted, and v6 asks `children` for
  `minItems: 1`. For a later UI story, two behaviours differ from Figma,
  Illustrator and Affinity: grouping leaves the children where they paint
  instead of gathering them under the group, and Bring to front on a group
  moves only the group element, not its children. Users see the Layer
  field show and edit the paint position, counted from 1 at the bottom, a
  duplicate appear just above its source, inside its group, and a paste go
  on top.
- 2026-12-28 — E3-13 is done: the model keeps each resource once, by the
  SHA-256 of its bytes (`sha256`, `name`, `mediaType`, `byteLength`,
  `origin`, `dataBase64`, no id), and images and SVGs name it by `resource`;
  the same bytes inserted twice are one resource with the first insert's
  name and origin, and each element keeps its own name (W6). A font is
  `{ id, family, weight, style, source }`, its source a resource's hash or
  `builtin: bitmap-8x8` (W7), and `addFont(font, resource)` embeds both once
  by hash. Because the corpus holds two ids for the same bytes (`images`,
  `resources`, `text`), the carry keeps every resource id of the file, in
  its order, with its name, media type and origin as exact forms
  (`V5Carry.resources`, an array, not E3-07's `Record<string, Id>`), and
  each image and SVG keeps the id it named (`core/v5-resources.ts`); a new
  resource is written as `res-` and the first 16 hex digits of its hash.
  A font of the editor state keeps the object the file wrote, without its
  bytes, and is written as the file wrote it, key order and other
  programs' keys included, while it and its resource are unchanged. A font
  resource that text names without a font of the editor state, which only
  other programs write, stays a resource until E3-12, and text names it by
  its SHA-256, so text without a face of its own matches only the editor
  state's fonts by family, weight and style, as before. An entry stored
  before E3-07 is read by `readStoredEntry` (`formats/stored-model.ts`),
  whose last step, after E3-09's and E3-08's, reads that model's resources
  and fonts, which have ids, as `fromSdkDocument` reads the v5 file the
  editor wrote for them, and `resourceId` as `resource`, into the same
  carry. The browser's `assets` store
  reads entries in both forms and stores old ones in the new form
  (`readStoredAsset`). The image inspector's Resource list leaves out font
  files (`shownResources`), and a v5 template in which two ids declare one
  SHA-256 over different data is refused. A template without data is
  written with `emptyLayoutCarry`, which keeps only the resource ids its
  layout names and no origin, as `emptyLayout` keeps the resources; a file
  that lists one id twice over different bytes keeps that id once in such
  a template, where the build before kept both. The printer module now receives
  resource ids made from the hash, one per hash (`moduleCarry`), so the
  same bytes, and the engine worker's resource store shares the model's
  `dataBase64` in resources that have no id. Left for E3-12: text still
  names its face by `fontResourceId`, and text without one still stands
  for the built-in face, so `BITMAP_FONT` is defined but no text names it
  and no document lists it. For users: inserting the same image twice no
  longer stores its bytes twice, and such images show in the image
  inspector's Resource list and the layers' details under the first name;
  the Sheets review renders a logo ahead only when no other image has the
  same bytes. The corpus and thermal output are unchanged.
- 2026-12-28 — E3-18: the `.mbs` writer is
  `packages/studio-editor/src/engine/package/writer.ts`, exported from
  `/engine` (`writePackage`, `openedPackageResources`,
  `packageDocumentJson`, `packageMetaJson`, `PACKAGE_WRITE_ERRORS`), and
  only the engine worker may import it in `apps/pwa`. It writes P19's order
  (`mimetype`, the canonical `document.json` without `dataBase64`,
  `meta.json`, the caller's thumbnail, then each resource once in hash
  order, stored), deflates the two JSON entries with `CompressionStream`
  and stores either one when deflate would beat the ratio of 100 or not
  shrink it. Resources come through an interface E3-19 plugs into,
  `PackageResourceSources`: lookups asked in order, each giving a `Blob` or
  bytes (read once, held to the resource's SHA-256 and `byteLength`, CRC-32
  computed) or `CheckedResourceBytes` (`{ data, crc32 }`, copied unread),
  then the resource's own `dataBase64`. `openedPackageResources(opened)` is
  the lookup for the opened file: a stored entry whose `PackageEntry.checked`
  is set is a slice of `opened.blob`, the `Blob` the reader kept at open
  (new on `OpenedPackage`, set where the source has a `Blob` of its size),
  with the central directory's CRC-32; any other entry goes through
  `readResource` first, so a corrupt one rejects with the reader's
  `package.crc_mismatch` or `package.resource_hash`. Before any lookup is
  asked, the writer checks P10 in the reader's order from the bytes in
  memory and each resource's `byteLength`: the package's size
  (`document.json` and `meta.json` deflated first with the save's deflater,
  the thumbnail, each resource at its `byteLength` and every header), the
  number of entries, the size of `document.json` and of each resource, then
  the total; a source's bytes are then held to the resource's `byteLength`
  before they are read, so the package written is the size checked. Every
  resource is resolved before the `Blob` is built, so a failed save writes
  nothing; a resource without matching bytes is
  `format.resource_data_missing` or `format.resource_data_mismatch` (the
  flat writer's codes, held equal by a test). The zip part is
  `engine/zip/archive.ts` (`writeZip`, `readZipDirectory`, `readZipEntry`,
  `zipArchiveSize`, `writesDeflated`, with the CRC-32 moved beside it),
  internal to the package, for E5-13 to E5-15 to import by path: `writeZip`
  refuses 65,535 entries or more, as 0xFFFF in the end record marks ZIP64,
  and `readZipEntry` grows its output as the stream inflates and takes
  `maxSize` and `maxRatio`, refused before it reads, which E5's readers
  should pass. E3-16's canonical form moved to
  `model/canonical.ts`, re-exported by `formats/flat-file.ts`, so the engine
  can write it. Packages of `label-thermal.json` and `leaflet-a5.json` pass a
  port of `check_writer_rules` and the eager reader with no notice, and
  write the same bytes each time. The 10,000 near-identical elements are
  10,000 paths (16 MB of `document.json`, deflated 126.56 times smaller in
  Node and 126.54 in Chromium): 10,000 copies of the label's border
  rectangle deflate almost exactly 100 times smaller in Node and less in
  Chromium, too close to tell the writer's choice. The browser spec stores
  `document.json` exactly where the browser's own deflate passes the ratio;
  Firefox and WebKit run it in CI's engines job only. Reference run: the
  SDK's `tests/package_folder.rs` (mb-studio-sdk's E3-18 branch, d44c74c)
  over the six packages the tests and the tool wrote (the label, the label
  with a thumbnail, the label resaved, the leaflet, the 10,000 paths and a
  13.6 MB package of `convert-drive --package`) accepted all six with no
  notice, as did `scripts/package-reference.sh` at the pin; the script now
  runs the SDK's test when the pin has it. `tools/convert-drive --package`
  converts a `document.too_large` file again with the converter's
  `--allow-over-flat-limit`, writes it with this writer (vite-node, without
  the token), reads it back with Studio's reader and the Studio module, and
  in the update uploads it and renames the file to `.mbs` with the
  package's media type in one multipart request; rollback restores content,
  name and type. The converter at the pin lacks the option, so the tool
  stops before reading Drive and says to re-pin; with the SDK branch's
  converter, an update and its rollback ran end to end against the mock
  Drive. Open once the SDK change is pinned: `npm run sdk:pin`, then
  `scripts/package-reference.sh` to make `package-reference.json` again,
  delete the script's own crate, and
  run `--package` with a converter built from the new pin (the option check
  then passes; it can stay as a guard); the re-pin comes with E3-04's
  mb-studio half, not in this story. E3-19 gives its blob store as a
  `PackageResourceSources`, E3-23 calls the writer in the engine worker with
  the build's version as `generatorVersion`, E3-29 passes the thumbnail.
  For E3-23: a `File` changed on disk with the same size and time is read
  by Chromium with its new bytes and no error, so a slice copied unread can
  hold bytes the reader never checked and make a package the reader
  refuses; E3-23 could read back what it wrote. For E3-28: with a source
  that has no `Blob`, `openedPackageResources` keeps every checked
  resource's bytes in memory until the `Blob` is built, so E3-28 should ask
  E3-19's store first. Nothing changes for users.
- 2026-12-28 — The service worker waits for its cache writes: `fetchAndCache`
  (`apps/pwa/public/sw.js`) still gives the page the response at once, and
  passes the write of its copy to the fetch event's `waitUntil`, where it
  ran unawaited, so the browser could stop the worker before the copy was
  in the cache. The offline reload test in `editor.spec.ts` failed in CI
  for the same reason, going offline while the copies of the dev server's
  modules were still on their way: it, and the Drive library's offline
  reload, now wait until the worker's cache holds every file it answered
  the page with (`tests/browser/service-worker-cache.ts`), and
  `apps/pwa/sw.test.mjs` checks the event lasts until the write ends. In
  the release build the install step waits for its writes, so the files
  the app starts with were not affected; the data readers, the label
  fonts, the PDF module and pages loaded by navigation are cached on first
  use, and one cut short was missing offline. Users see those files kept
  offline more reliably. Left open: `scripts/test-pwa-release.mjs` still
  goes offline right after the readers and the PDF import have loaded,
  without waiting for the cache, and the app shows no "ready offline"
  state: its footer says only whether the browser is online.
- 2026-12-28 — E3-10 is done: the model holds each transform in whole
  micrometres and millidegrees and each opacity in permille, from 0 to
  1,000, as v5 and v6 store them. `model/units.ts`, exported from
  `@makersbrain/studio-editor/model`, converts: out of the model by a
  division, into it with one rounding half away from zero, the writer's
  `mm()` (`toMicrometres`, `toMillidegrees`, `toPermille`, `transformInMm`,
  `transformFromMm`). Geometry, the canvas and the fields still work in
  millimetres, degrees and fractions and convert at their edges, and each
  command rounds once: a nudge, drag, resize, rotation, align, distribute,
  snap or typed value saves the element's v5 transform and opacity the build
  before saved for it (a run of each command against that build gave the
  same element fields), and a hundred nudges right then left return an
  element to its start. `sdk-document.ts` copies the transform and reads the
  editor state's opacity, a fraction, into permille, keeping a fraction
  permille rounds as its exact form in the carry (`exact.opacity`,
  `inPermille`); the editor state's opacity, the thermal fallback, its
  drawing and `opacityPermille` are written in the old units from `v4Units`
  (`engine/editor-metadata.ts`). `readStoredEntry` has a fifth step, after
  E3-13's, that rounds a stored entry's millimetres, degrees and fractions
  as the writer of the time did and keeps what it rounds in the carry
  (`transform`, `exact.opacity`), so `check:v5-corpus` stays byte for byte.
  What differs from the build before: a group's box can differ by a
  micrometre after one command, because `fitGroupsToChildren` now unions the
  rounded boxes of its children, so it matches the children saved (a review
  saw this in 35 of 600 random single commands, and a group resized in the
  browser saved 46,204 where the build before saved 46,205); over several
  commands any value can differ by a micrometre, since the build before
  carried float residue from one command to the next, and node edits of a
  rotated path by up to about 19 micrometres over a hundred nudges each way,
  under a sixth of a 203-dpi dot, though neither build returns such a path
  to its start; where a command left a value between micrometres (a resize,
  a rotation about the selection's centre, a distribute, a path edit), the
  thermal fallback in the editor state and its drawing now hold the rounded
  value, as saving and reopening gave before, so the drawing of a path or
  dashed shape so edited can differ in a third decimal; a rotation of
  exactly minus half a millidegree now rounds away from zero, where the
  writer used `Math.round`; a typed opacity is held in permille, so the
  editor state saves 0.123 for 0.12345. `transformElements` passes its
  callback the transform in millimetres and degrees, and
  `rebasePathCommands` takes and returns the model's. Font sizes, letter
  spacing, stroke widths, corner radii, crops, media and zones stay in
  millimetres for their stories. For users: the position and size fields
  show what they showed after saving and reopening, so a value the build
  before held between micrometres can show a different last digit (34.845 mm
  shows 34.85 where the build before could show 34.84 until the file was
  reopened); the Rotation field shows at most three decimals (263.228, not
  263.22820319873654); and Distribute orders elements whose positions are
  equal to the micrometre by their paint order, where the build before could
  order them by float residue.
- 2026-12-28 — E3-04 is done in mb-studio, with the Studio SDK pinned at
  `9c5a332`, its E3-04 merge (#17) and the fix after it (#18): the engine
  renders, measures and materializes v6 documents, though nothing calls it
  yet. The worker SDK's bridge (`StudioValidator`, whose name E3-21 retires)
  serves `renderPage`, `measureV6`, `materialize`, `planZoneBatchV6`,
  `materializeZoneBatchV6`, `fields` and `resolveRecord` over the module's
  v6 functions (`engine/v6-methods.ts`); the inline host serves `fields` and
  `resolveRecord` synchronously. A v6 document crosses to the worker as an
  object, so its resources go to the worker's store once by hash, and the
  worker sends the module its UTF-8 bytes cut at one byte over 16 MiB
  (`request.too_large`); a resource the store refuses (`store_full`) stays
  inline in the call, and one the module lost, cropped images included since
  #18, is put again and the call retried. Calls that fill records
  (`renderPage`, `materialize`, `materializeZoneBatchV6`) get the browser's
  language, else `en`, and today's date in the host's time zone where they
  name none, as the v5 adapter fills them; `resolveRecord` keeps the
  TypeScript's defaults, `en` and `1970-01-01`. `materialize` returns each
  document with its record's `copies`, `RgbaImage` carries `kind` and
  `media`, `PageMedia` names `widthUm` and `heightUm` (breaking changes in
  `/engine`), the package reader puts a package's resources into the
  worker's store page by page, and `render.qr_too_small` shows its `{dots}`.
  `tests/engine-v6.test.ts` checks the worker's rasters of all 18 converted
  goldens and its results for every call of the SDK's
  `fixtures/engine-v6.json`, `fields`/`resolveRecord`, inline and in the
  worker, against the TypeScript evaluator, and the locale, the date and the
  16 MiB cut in each method; the engine-worker spec runs the goldens and the
  evaluator in the browser. The thermal records, `check:v5-corpus` and the
  thermal output are unchanged. E3-21 now gives a valid document that v5
  cannot draw yet (for example a stroke or page background that is not a
  solid paint, a text inset, justified text, or a paragraph whose alignment
  or line height differs from its story's defaults) a code and copy of its
  own before previews go through `renderPage`; until then it is
  `document.invalid`. With E3-18's pin follow-ups: `package-reference.json`
  is made again at the pin, where only its `sdk` line changes;
  `scripts/package-reference.sh` runs the SDK's `tests/package_folder.rs`
  only, without a crate of its own; and `tools/convert-drive --package` runs
  with the converter at the pin, which a test checks where `CONVERT_V5` or
  CI's `MB_CONVERT_V5` names it, its option check kept as a guard. Left
  open: E3-22 warms up `fields` and `resolveRecord` in the inline host, and
  stops them, through the worker, putting the document's resources into the
  module's store, as every document that crosses does, though they read
  none; E3-23 sends a package's resources inline when the store is full, and
  handles a refused resource that would carry the call's document over 16
  MiB inline. For users, the pin brings the SDK's fix to the v5 renderer:
  text far larger than its page, about 3 m or more, gives
  `render.too_large`, and the preview shows that error, where it crashed the
  Studio module.
- 2026-12-28 — E3-19 is done: the browser's database `makersbrain-studio` is
  at version 2, which adds the store `blobs` (a `Blob` of each resource's
  bytes, with its media type, keyed by SHA-256) and keeps every store and
  entry of version 1, the only version any build has written (the database
  before it, `makersbrain-label-editor`, is a separate one that no build
  reads). A stored document or autosave is the v5 file's value, as E3-07
  stored it, with `null` in place of each resource's `dataBase64` and each
  editor-state font's `data` whose bytes the store keeps, key order kept
  (`formats/stored-resources.ts`); a resource goes to the store only when
  its SHA-256 is 64 lowercase hex digits, its base64 canonical and its bytes
  that hash (`persistence/blob-store.ts`, cached per resource object), so
  every stored document reads back as the file it was; any other resource,
  generated drawings and every resource on a page without `crypto.subtle`
  keep their base64 in the entry. `getDocument` and `latestAutosave`, the
  reads that open a design, hash the bytes the store gives back
  (`blobData`), each blob at most once per page load: the hashes checked, by
  SHA-256 and byte length, are kept for the life of the page, which is safe
  because a key is only ever put when the store lacks it and only from
  checked bytes. `listDocuments` hashes nothing, and the open paths (Home's
  Recent, the Library panel, the Sheets template picker, the data view and
  the browser asset source) read the design they open with `getDocument`; a
  design that can no longer be read says "{title} is no longer in this
  browser." (the asset chooser's string). Only checked bytes are marked, and
  `EditorStore.replace` passes the marks on to the history's copy of the
  document (`keepChecks`, comparing the texts), so the autosave after an
  open hashes nothing either; a design whose blob is missing or holds other
  bytes is left out of `getDocument` and of `latestAutosave`, which then
  recovers the newest other draft, and its entry is kept. Reading back a
  design with 50 MB of images in Chromium at 4x, measured as the review did:
  `latestAutosave` and `listDocuments` took a median of 351 and 343 ms when
  every read hashed (35 digests, each 10 MB a long task of about 58 ms; 205
  and 161 ms before reads hashed), and 172 and 178 ms now (`getDocument` 178
  ms), with no long task once the page has checked the blobs; loading Home
  made 15 large digests and opening the design from Recent and then from the
  Library panel 10 more, and now Home makes 5 (the recovered autosave) and
  the opens none. Where the browser refuses to store a `Blob` in IndexedDB,
  the write that meets the refusal stores its entry with its bytes instead,
  as before E3-19, and so does every later write of every `EditorDatabase`
  of the page (since E3-11's merge of E3-20: WebKit at times never ended a
  second database's try), with a console warning. A write stores the entry and the blobs the store
  lacks in one transaction over its store and `blobs`; the writes of one
  `EditorDatabase` land in call order, so E3-07's write-back ordering holds
  per instance (the app's autosave and the Library's saves use different
  instances and stores). Entries stored before E3-19 are read as before and
  stored in the new form at their next save; E3-07's write-back of entries
  stored before E3-07 writes the inline form. `collectBlobs` deletes the
  blobs no document or autosave names in one transaction over `documents`,
  `autosaves` and `blobs`, after each save and removal in the library, one
  run at a time; a write in flight cannot interleave with it. `templates`
  holds data rows, `jobs` keeps each print request whole with its bytes (the
  exact submission the agent and the cloud take until C2) and `assets` keeps
  its own bytes, so none of them names a blob. The package writer reads the
  store through `blobStoreResources(database)` (`/engine`, in
  `engine/package/writer.ts`), which gives each resource's `Blob` for the
  writer to check against its SHA-256 and byte length. Measured in Chromium
  at 4x CPU throttling (`MB_STUDIO_PERF=1`), the autosave of a design with
  50 MB of images after its first save has a median of about 10 ms (the
  inline form of E3-07: about 800 ms). The first save of those 50 MB took
  625 ms at 1x and about 2,450 ms at 4x, mostly a synchronous base64 decode
  and re-encode and the SHA-256; E3-20, which keeps bytes rather than base64
  in memory, removes the base64 part. A tab of a build before E3-19 holds
  version 1 open until it closes, so a new tab's upgrade waits for it:
  `EditorDatabase.onBlocked` reports that, and the footer says "Close the
  other Studio tabs to finish updating. Your changes here are saved once
  they close." The new tab can be used meanwhile, and `start`
  (document-session.svelte.ts) recovers the autosave only while the editor's
  document is the one the session started with, so work done while it waited
  is kept, autosaved once the upgrade is done, and the footer says "Kept the
  changes made here; the autosave from {time} was not opened"; while it
  waits with changes made, closing the tab asks first (`beforeunload`).
  Builds from this one on close their connection on `versionchange`.
  Rollback, measured by the review with main's build on a version 2 profile:
  that build cannot open the database (`VersionError`), so it opens
  "Untitled label" with "Autosave unavailable: The requested version (1) is
  less than the existing version (2)", shows an empty Home and Library
  (whose copy, "No explicitly saved browser documents yet. Autosave recovery
  remains active.", is then wrong) and no browser assets, and its "Save to
  browser" throws an unhandled `VersionError`; editing and Export JSON work.
  Nothing stored is lost, and going back to the new build shows everything.
  So a rollback keeps stored data safe, but users see an empty library and
  no autosave until they roll forward again; a revert must keep both version
  2 and the codec's `attach`, without which the stored documents cannot be
  read. CI's engines job now runs `tests/browser/blob-store.spec.ts` in
  Firefox and WebKit too (playwright.config.ts, `scripts/engines-test.sh`);
  locally it ran in Chromium only. In CI, Playwright's WebKit, whose
  contexts are ephemeral like a Safari private window, stored no blob, and
  the entries kept their bytes, which is the fallback's form; Firefox stored
  blobs. The spec now asks each browser first whether it stores a `Blob` (in
  a database of its own), logs the answer with the engine's error, and
  checks the blob store where it does and the bytes in the entries, an empty
  blob store and the fallback's warning where it does not; both forms passed
  in Chromium, the second with the refusal simulated. Whether Safari's
  private windows refuse Blobs as Playwright's WebKit does, and whether its
  normal windows store them, could not be tested here (no Safari, and WebKit
  runs only in CI's container); a WebKit run with a persistent context
  (`launchPersistentContext`) would show the second. Open: E3-20 and E3-23
  write blobs before an entry names them, so they must pass the hashes in
  use to the clean-up or hold it while they write. Once E3-20 drops the
  bytes held in memory, a clean-up in one tab cannot see the hashes another
  tab has open, so E3-20 needs a rule that works across tabs (for instance,
  entries that record the hashes each open tab uses, or a grace period
  before a blob no entry names is deleted). A design whose blob is missing
  or corrupt is left out, without a word to the user, where it could open
  with that resource left without bytes and a notice: E3-20 reworks the
  readers and should take this on. Lists still read every blob's bytes,
  unchecked, to make the designs they show; E3-20, whose documents hold no
  bytes, makes them read none. The Sheets review lists the library's
  templates and prints the one chosen from that list without `getDocument`,
  and the Sheets dialog does not listen to `onBlocked`, so it waits behind
  an older tab without a word. The older tab's draft that a blocked tab does
  not open stays stored, but nothing in the app opens it. For users: the
  autosave of a design with large images is faster after its first save, and
  the same image in several designs is stored once; a tab opened while one
  of an older build is still open says to close the other tabs and keeps its
  work.
- 2026-12-28 — E3-04 is done in mb-studio-sdk (MakersBrain/mb-studio-sdk#17,
  `9bf8026`): the Studio module exports `renderPage`, `measure`,
  `materialize`, `planZoneBatchV6`, `materializeZoneBatchV6`, `fields` and
  `resolveRecord` over the projection (E3-01, E3-02) and
  `mb_studio_render::template` (E3-03). Each takes the document's JSON
  bytes, read as I-JSON and held to the document limits and to the schema
  before the model types, as `validate` does (`docs/engine-api.md`, "The v6
  functions"). `renderPage` draws each of the 18 converted goldens as its
  thermal record, and refuses a page over 128 MiB of RGBA before drawing it;
  `materialize` returns each record's `copies` from `quantityField`, counted
  as TypeScript's `reviewQuantities` counts them; `planZoneBatchV6` plans
  equal the v5 `planZoneBatch`'s (11,066 comparisons in review, none
  different); resources of 50 MiB are taken, and an image over 25 megapixels
  is still refused. Two faults of the v5 renderer, which Studio already
  uses, were fixed in review: a glyph larger than the page gives
  `render.too_large` instead of crashing the module, and shrink-to-fit text
  starts at its box's height. There is no new error code: what v5 cannot
  draw yet is `document.invalid` until E3-21 gives it its own. The module
  grows by 8.9% brotli, within E2-05's ceiling, and the thermal records are
  unchanged. Nothing changes for users until mb-studio re-pins (E3-04's
  mb-studio half, above). Open: shrink-to-fit text with runs still steps
  down one dot at a time, so a very large body takes seconds; a zone batch
  page whose profile is kept does not have that profile's `printableBounds`
  checked again.
- 2026-12-28 — The v6 projection reads an empty `dataBase64` as bytes left
  out, as it reads an absent one (MakersBrain/mb-studio-sdk#18, `9c5a332`),
  so a cropped image whose bytes are only in the store gives
  `project.resource_missing` and the worker puts the page's resources again
  and retries; it gave `project.image_size` before. Found in E3-04's
  mb-studio half, which pins it. Nothing changes for users.
- 2026-12-28 — E3-06 is done in mb-studio-sdk (MakersBrain/mb-studio-sdk#19,
  `de10031`): `projectForPrint` returns the v5 documents of a print job for
  the local agent and the cloud, projected with `thermal` off, every
  resource's data written from the store, each with its record's copies, in
  record then page order. The caller's limits are held before anything is
  written, with the new `print.too_large` (`details.limit`, `bytes`,
  `limitBytes`, and `item` for the document limit; its message keeps
  `{service}` for the page to fill). Both limits default to 6 MiB: the agent
  applies its `max_document_bytes` to the whole `/v1/jobs` body, and to a
  cloud job's request when it receives it, so a job is at most 6 MiB of
  request JSON on both routes (E3-06's story is amended). The result is
  written into one buffer of its length, so a job takes about its own size
  in memory. Each converted golden's document matches what today's editor
  sends the agent in every field the renderer reads, checked in review
  against real `toSdkDocument` output, and prints its `saved` raster, except
  where the editor's `auto` dither (`product-label`, `sdk-v5-text`) or E1
  question 4 (`images`, `image-crop-small`) changes it. A job with a 20 MB
  image is refused natively and through the module. Thermal output is
  unchanged, and nothing changes for users. Open, for the mb-studio half:
  the `engine.ts` method, the error code at index 49 and its details;
  English copy for `{service}` with the route names; `requestBytes` from
  `/v1/capabilities` (`max_document_bytes`) less the envelope on both
  routes; dropping records with 0 copies before the call; copies are not
  collated (the agent prints `{documents:[p1,p2], copies:n}` as p1 n times,
  then p2 n times), which matters for D5; comparing the downgrade as drawn,
  because `downgradeSdkDocument` turns a `strokeWidth` of 0 into 1 and can
  add text-run drawings; checking the size again after the v4 downgrade; and
  tasks 2 and 3.
- 2026-12-28 — E3-05 is done in mb-studio-sdk for export, sheet plans and
  print pages, tasks 1, 2 and 4 (MakersBrain/mb-studio-sdk#20, `48c6ede`),
  merged with E3-06. `exportDocument` writes a v6 document's batch PDF,
  label-sheet PDF or PNG through an output profile, at the profile's `dpi`
  or 300, with the v5 backends, and refuses `svg` and `cut` with the new
  `export.unsupported`. It fills record by record and shares every
  resource's bytes among its pages, inline ones too, so 1,000 labels of a
  document with a large image take about 110 MiB, where they stopped the
  module. `planSheetV6` plans a profile's imposition with the
  version-neutral `mb_studio_render::impose`, where the v5 sheet planning
  now lives. `renderMonoPageV6` draws a page as `renderPage` does, as the
  `MonoPage` the printer module plans; the planning of `planPrint` stays in
  the worker, as E2-45a put it. The batch and sheet PDFs of the `template`
  golden with three records equal today's byte for byte; the E2-02 plan
  records replayed from the converted goldens give the recorded plans, and
  the 18 records of `images` and `image-crop-small` give the plans of their
  v6 rasters (`fixtures/engine-print.json`). Nothing changes for users. When
  mb-studio re-pins, it adds `export.unsupported` to `STUDIO_ERROR_CODES` at
  index 50, after `print.too_large`. For E3-05's mb-studio half and E3-21:
  `engine.ts` gains `SheetPlanRequest.dpi?` and `ExportRequest.locale` and
  `currentDate`; `isSheetPlanForRequest` (`output/sheets/types.ts:106`)
  compares `layout.id`, which is now `grid` or `explicit`; the temporary
  label-sheet profile must copy the thermal profile's raster settings; the
  rounding of `output/sheets/normalize.ts:10-16` moves to the editor and
  must give the page size's micrometres; batch exports stop at 100 pages, so
  the editor keeps chunking; a 1,000-label sheet is one synchronous call of
  about 8 s; and `exportDocument` applies one `copies` to every record, so
  E3-21 groups records by quantity.
- 2026-12-28 — E3-05's task 3 is done in mb-studio-sdk
  (MakersBrain/mb-studio-sdk#21, `e1d7730`). The PDF module exports
  `importPdf` and `importLaPoste`, which return `ImportedContent` and
  `ImportedStamp[]` in v6 terms. Each image is a grey PNG encoded in Rust at
  the import's dpi, with its bytes and SHA-256, ready for `putResource` and
  the blob store. `importPdf` gives each page one stretched image element
  over the whole page, with id `pdf-page-<page>`, which the editor re-ids on
  insert, as for a paste; `importLaPoste` uses dpi 203 when absent. The
  stamps of the L24A and L16A records decode to the pixels
  `extractLaPostePdf` cuts on the same platform, and in Node and Chromium to
  the SHA-256s of `records.json`, which are the pixels the editor's
  `inspectLaPoste` gives today (checked in review through the editor's own
  code). The La Poste crop, the PDF normalisation and `GrayRaster` moved to
  the version-neutral `mb_studio_render::import`, and the v5 functions and
  results are unchanged. The limits are the old pair's, plus 25 megapixels
  per page for `importPdf`. A page over 100 m is `pdf.too_large` with
  `details.page`; a listed page that is 0, a duplicate or past the end is
  `request.invalid_json` with `details.item`. No error code is added. Only
  the selected pages are rendered, so a non-A4 page outside the selection
  no longer fails a La Poste import. The PDF module grows by 146 KB raw and
  59.3 KB brotli. Nothing changes for users. Open for the mb-studio half:
  add `importPdf` and `importLaPoste` to `PDF_EXPORTS` in
  `packages/studio-editor/tests/engine-errors.test.ts`, or the re-pin breaks
  that test; wire `engine.ts` to the two exports and drop `grayPng`; re-id
  the elements on insert; keep the slot document's title and size; show
  "The selected pages contain no occupied postage marks." for
  `laposte.no_stamps`; and `importLaPoste` refuses duplicate or
  out-of-range `pages` with `request.invalid_json`, where `inspectLaPoste`
  filtered them silently. Found in review and older than E3: a 3 to 6 KB PDF
  whose content or image inflates to gigabytes makes the PDF module trap at
  about 2 GB, and a JPEG whose header claims 65,535 by 65,535 pixels traps
  it in 19 ms. The editor's worker restarts, but a phone may close the tab
  first. X6 is not met for PDFs; this is now story E3-51.
- 2026-12-28 — E3-05 is done in mb-studio, with E3-06's projection, and
  the Studio SDK pinned at `e1d7730`, the merge of E3-05's imports (#21)
  after its exports (#20) and E3-06 (#19); `STUDIO_ERROR_CODES` gains
  `print.too_large` and `export.unsupported`, and `EngineErrorDetails` the
  former's `limit`, `bytes` and `limitBytes`. The worker SDK's bridge
  serves `exportDocument` (`Engine.export`), `planSheetV6`, `importPdf` and
  `importLaPoste` from the PDF module, and `projectForPrint`, which C2
  deletes; `planPrintV6` is `Engine.planPrint`, sent in parts of 16
  documents or records and drawn in the worker with `renderMonoPageV6`,
  then planned there in one call of the printer module, as E2-45a plans a
  v5 print. Each rejects only with an `EngineError`; export and the
  projection get the browser's language and today's date where the request
  names neither, and a PDF crosses cut at one byte over 16 MiB. Through the
  worker, the batch and sheet PDFs of the `template` golden with three
  records equal byte for byte what today's adapter writes there from the v5
  file (and the SHA-256s of `engine-outputs-today.json`); the 266 E2-02 plan
  records of the v5 corpus, replayed from the converted goldens, give the
  recorded plans or errors, and the 18 of the v6 rasters those of
  `engine-print.json`; the L24A and L16A stamps decode to the pixels
  `inspectLaPoste` gives, with the same pages, slots and sizes; a `pdf`
  profile without `dpi` draws at 300 dpi; and `svg` and `cut` give
  `export.unsupported` with its copy (`tests/engine-v6-outputs.test.ts`, and
  in Chromium `engine-worker.spec.ts`; Firefox and WebKit are left to CI).
  Nothing changes for users. Decided here: a print goes through the profile
  `defaultOutput` names when it is `thermal`, else the first `thermal` one,
  on that profile's pages at its dpi, and a document without one is
  `request.invalid_json` with `details.field` `/outputs`; `JobOptions`
  gains `batch`, as the v5 `PrintJobOptions` has it; `options.copies` apply
  to every page, and a record's own copies are the caller's, as for
  `export`; a job of more than one page that is not a batch is the
  module's to refuse, as today; `JobOptions.raster` is not used, since the
  pages are drawn mono with the profile's raster settings. The
  copy of `print.too_large` is the module's, whose `{service}` E3-06's
  mb-studio half fills with the route names, as it sets the route's limits
  and sends the result (tasks 2 and 3). Open for E3-21, which moves the
  callers: `grayPng` stays while the v5 La Poste path does; re-id the
  imported elements on insert, keep the slot document's title and size,
  and show "The selected pages contain no occupied postage marks." for
  `laposte.no_stamps`; `importLaPoste` refuses duplicate or out-of-range
  `pages`, which `inspectLaPoste` ignored; keep chunking batch exports at
  100 pages; and `isSheetPlanForRequest` must accept the `grid` and
  `explicit` layout ids. Batches: `planPrintV6` has no `refusesBatch`
  check before it draws, so a 200-record batch to `m110` draws 200 pages
  and then fails with `plan.batch_unsupported`, where a v5 print fails
  before it draws any; E3-21 needs a check first, or a v6 `batchJobs` that
  splits by plan size, since today's `batchJobs` with `MAX_PLAN_BYTES`
  (`output/print/direct.ts:149`) takes v5 documents only. Error codes:
  `planPrintV6` passes on the printer module's codes as they are, and
  `request.invalid_json` and `request.too_large` exist in both modules, so
  E3-21 tells a document without a thermal profile by `details.field`
  `/outputs`, not by its code alone. Copies: a record index listed again
  is printed again, so a print can repeat a record's index for its copies;
  only `export` needs the records grouped by their copies. E6a:
  `OutputTarget` carries a `profile` and `planPrint` takes none yet, so E6a
  needs one, `JobOptions.profile` for example.
- 2026-12-28 — E3-52, "Put a line where it prints", is added to the E3
  stories after E3-11's review. A line whose box has a height prints its
  box's diagonal natively, a horizontal line at mid-height when drawn, and
  shows near the top of its box on the canvas. The story reads such a line
  as the diagonal it prints, keeps the file's own box in the carry so
  unedited files keep their bytes, and converts it the same way. It depends
  on E3-11. The review also found that the SDK's native ellipse prints
  almost none of its outline (`crates/mb-studio-render/src/v5/render.rs`
  `ellipse()`, and the print agent's copy in mb-printer-core); whether to
  fix it now waits for the owner.
- 2026-12-28 — E3-20 is done: the open design holds no resource bytes. A
  `Resource` in the model is the hash, name, media type, byte length and
  origin; `ResourceFile` adds `dataBase64` where a file, an import or the
  asset store hands bytes over. The page's index (`core/resource-data.ts`)
  holds the bytes of each hash once, the first form put winning: canonical
  base64 as a `Blob`, any other text exactly as the file gave it, so a save
  writes `dataBase64` back byte for byte (`check:v5-corpus` passes). It
  checks a hash's bytes at most once per page; where a second file brings
  another form of an unchecked hash, the first is checked and the form
  whose bytes match is kept, so a damaged copy opened first does not
  damage a good file saved after it. Every reader asks it, and
  awaits it: the canvas draws images from object URLs made when first drawn
  and revoked when the index lets the hash go; the engine worker's resource
  sender (E2-35) sends the index's `Blob` once; `exportSvg`,
  `printImageSvg` (which takes a font's own bytes first), text outlines and
  fit, the Drive asset code, the Sheets
  logo and thermal path, and direct, local-agent and cloud prints read
  their bytes through it (`documentTexts`); Save, Export JSON and the
  library fill `dataBase64` from it (`serializeDocument` is now async);
  duplicate, templates, the asset chooser and PDF import put the bytes they
  bring into it. The clipboard copies elements only and is unchanged. The
  index keeps the hashes the resource retainer (E2-47) gives it, the
  engine's list plus each open document's undo and redo history and the
  documents being replaced, and those a write or the Sheets review pins;
  the blob store's clean-up keeps the same hashes, so undo never brings
  back an image whose bytes were deleted. The Sheets editor's copy is an
  open document of the retainer while it is edited, and the review pins
  the template and draft it shows before that copy closes. Across tabs, each page holds a
  shared Web Lock `makersbrain-studio:blob:<sha256>` for each hash its index
  holds (`persistence/blob-leases.ts`); the clean-up runs under the
  exclusive lock `makersbrain-studio:blobs` and keeps every hash an entry
  names, this page holds, or any tab's lock holds or waits for; and reading
  a design to open it holds `makersbrain-studio:blobs` shared until its
  leases are granted, so no clean-up runs in between. Locks were chosen
  over entries listing each tab's hashes or a grace period because the
  browser releases them when a tab closes or crashes, and they need no
  clock. Without Web Locks a clean-up keeps only what its own page holds. A
  design whose blob is missing or fails its check now opens with that
  resource left without bytes: the canvas shows "Missing asset", the status
  says "Some images or fonts of {title} could not be read from this browser.
  Replace or delete them before printing or exporting.", and every output
  refuses it alike with `ResourceDataMissingError` ("Some images or fonts
  of this design could not be read from this browser. Replace or delete
  them first."): Export JSON, PNG, PDF, SVG and print PNG, the thermal
  preview, prints and batches, which start from `outputDocument`, and Save
  to a file, which writes through `documentTexts`; the library and
  autosave keep naming the blob while the
  design uses it and leave it out once it does not, as files do. Inserting
  the same image again replaces a damaged blob: a write puts the checked
  bytes over a blob this page has not checked, and counts as checked only
  the blobs its transaction stored. Lists read no blob bytes (Home, the
  Library, the asset chooser, the Sheets template picker), and the Sheets
  review reads the bytes its index lacks from the stored design each hash
  comes from, for a draft laid out from a template too, and shows the
  refusal through `tr`, as a hook for the French batch. A browser that
  refuses to store a `Blob` (Playwright's WebKit) keeps the bytes in the
  index in memory and writes them into each entry, as before E3-19.
  `EditorDatabase` takes `{ resources, locks }`, and `getDocument` and
  `latestAutosave` return `missing`. Measured at 4x CPU throttling in
  Chromium (`MB_STUDIO_PERF=1`): the autosave of 50 MB of images after the
  first save takes 9.8 ms (median of 7); opening a stored 50 MB design takes
  256 to 273 ms the first time in a page and 12 to 13 ms again, against 356
  to 374 ms and 167 to 195 ms on main before this story, and the opened
  document serialises to 2,975 characters instead of 66.7 million. Thermal
  output is unchanged; the visual baselines were not run (they need
  Docker) and should not change, since the canvas draws the same bytes from
  object URLs instead of data URLs. The browser tests ran in Chromium only;
  CI's engines job runs `blob-store.spec.ts`, with its three new tests (two
  pages of one origin, a design opened from Home, which fails on an effect
  loop, and a missing blob, which tries every output), in Firefox and
  WebKit; they block the app's service worker, which otherwise answers the
  blank second tab with the app. `google-sheets.spec.ts` gains three tests
  (a library template's image in a page of its own; an image added in
  Studio, which the engine's lists name while the copy is edited and the
  review keeps while it shows the draft; and a template whose blob is
  missing, refused with the story's message); `output-bytes.test.ts`
  checks that each print route sends the index's bytes; and the unit tests
  save a second, good form at once after a damaged one, and embed a face
  from the bytes its font carries itself. `fromSdkDocument` now gives a
  file's bytes only to the map it is passed: a caller outside the editor
  keeps them in the page's index (`adoptTexts`) or on its resources, as the
  engine specs now do. For
  users: large designs open faster and use far less memory, and a design
  whose stored image or font is missing opens with a notice instead of not
  opening. Open: a tab of E3-19's build holds no leases, so its clean-up can
  delete a blob that a newer tab holds, which that tab writes again at its
  next save; two files that hold the same bytes in different valid base64
  forms and are open in one page both save the first form, as E3-13
  already wrote them within one file; while a second form is checked, the
  index's synchronous readers (the canvas's object URL, the engine sender)
  can use the first for a few milliseconds, which the canvas then redraws
  and the engine refuses if its hash does not match; the asset chooser's
  template insertion and the Sheets template picker say nothing when a
  template's blob is missing (its outputs then refuse it as above); E3-23's
  flat and package writers can take the index's blobs with
  `resourceBlobs`; the package writer still reads the blob store
  (`blobStoreResources`); the Sheets dialog still does not listen to
  `onBlocked`, and nothing opens the older tab's draft that a blocked tab
  did not open.
- 2026-12-28 — E3-11 is done: shapes and paths hold v6's paints, `fill` and
  `stroke` (`ShapePaintFields`), with colours as `#RRGGBB` or `#RRGGBBAA`,
  stroke widths and corner radii in micrometres, a star's `points`, inner
  radii, roundness, randomness and pattern scales in permille, and path
  generators in v6's thousandths (`generatorFromEditor`, `core/paint.ts`),
  each command rounding once. A v5 file's paint is read as it printed, as
  the converter reads it (`tools/convert-v5/src/paints.rs`, mb-studio-sdk):
  through `sdkColour` for a shape the SDK printed, through svgtypes' reading
  for one the editor drew (`cssColour` and `svgPaint`, `core/colour.ts`,
  which reads `url()` in one pass as svgtypes' `parse_func_iri` does), so a
  named or `rgb()` colour becomes hex, an unreadable fill black, an
  unreadable stroke none (a line's transparent), and a filled native shape
  without an outline colour has no stroke. Each v4 value the model would not
  write back goes to the carry (`paint`, by v4 field, `core/v5-paint.ts`),
  so the file saves as it was read while that value is not edited; an edited
  colour saves as hex. The v4 fields of a paint the shape lacks (an outline
  width without a colour, a drawing's stroke `none`) are kept with whether
  the shape is drawn (`lacks`), and each colour's text with where it was
  read (`colourAt`: drawn, or the SDK's own and, for an outline, filled or
  not), since `aliceblue`, `#cccccc80` or `transparent` print black on a
  shape the SDK draws and as named in a drawing; each is written while the
  shape prints that way, or where reading it where the shape now prints, as
  that route reads it, gives the model's colour (`red` or `#333` on a shape
  the SDK drew, once drawn; only the field the paint is read from, so a fill
  colour under a gradient is not, and only a text that route parses, not one
  it falls back on: `garbage` or `rebeccapurple` once drawn, which the
  converter would report), the model's hex elsewhere, so both routes print
  what the canvas shows after any edit; `heldStrokeWidth` gives the
  inspector the width the file held. A line or unfilled shape whose outline
  rounds under a micrometre, which v5 refuses, is drawn, a drawing of
  nothing, as `project.rs` hides it (`v5RefusesOutline`), and such a shape
  of a file is saved as a drawing even unedited (the build before refused
  the label); a corner radius is drawn only from a micrometre, as the writer
  rounds it. The writer derives the v4 form from the model (`toV4Painted`),
  from which the editor state, the thermal fallback, its drawing and the
  SDK's shape fields are written as before, and `readStoredEntry` has a
  sixth step that reads a stored entry's paints the same way, adding to each
  element's carry entry. `check:v5-corpus` stays byte for byte, the
  `colours` and `shapes-drawn` files included. The printer module's input
  (`moduleCarry`) differs from the corpus check's in paint it prints the
  same (a hex colour, a black fill written out, no width for an outline
  without a colour), which `tests/pure/v5-corpus.test.ts` checks with the
  module's raster of every corpus file, and
  `tests/pure/paint-routes.test.ts` with rasters of a file the build before
  saved (`tests/fixtures/older-paints.mbs.json` and
  `older-colours.mbs.json`), unedited and after each paint edit; a re-run of
  the review's comparison, 1,510 edit sequences on four files, prints the
  same on both routes in each but the 33 of the two drawings with finer
  values, below. Outside the corpus, a drawing whose gradient offsets, stop
  opacities, pattern scale or polygon and star fractions are finer than v6's
  units prints them rounded on the module's route, as the converter rounds
  them (3 and 10 dots on the two such shapes of a review's test file), while
  its saved file keeps them: the adapter and the engine worker take no
  carry, so this stays until E3-25. Unlike the converter, the model keeps
  dash, cap and join as held, every gradient stop and face fill, and absent
  polygon fields absent. A run of the inspector's paint fields and of each
  insert against the build before saved the same v5 files, except a value
  rounded to the micrometre or permille, the v4 `fillColor` of a pattern
  (now its foreground) or of an unfilled shape (now black), and the outlines
  below; outlined text and asset placements save `#000000` where they saved
  `black` and leave out the black `strokeColor`, which prints the same; a
  union whose first shape is unfilled is filled black, where it took that
  shape's unused fill colour; and a thermal fallback that an edit rebuilds
  lists new keys after the file's. For users: a filled rectangle, ellipse or
  triangle with no outline colour no longer shows on the canvas or in an SVG
  export the outline it never printed, and a filled one with an outline
  prints it, so a shape inserted with Fill on, or whose Filled box is
  ticked, or whose outline width is set, now prints the black outline the
  canvas shows (the owner is asked to accept this); such a shape of an older
  file keeps no outline when it is unticked, given rounded corners, a
  gradient or a pattern, or united, where the build before printed the
  outline its canvas showed, and unticked it prints nothing, as a line or
  unfilled shape with a 0 outline does, where the preview, print and export
  refused the label; a stroke colour or dash chosen for it starts from the
  width its file held and prints as before; ticking Filled again gives a
  shape back its own fill, kept in its carry entry (`removedFill`, never
  written), which duplicate and paste copy and opening another document
  drops, or an older unfilled shape the colour or pattern its file held
  (`heldFill`), else the tool's colour; the canvas draws only what prints:
  the element itself no longer outlines a rectangle, ellipse or triangle nor
  fills a triangle or line with ink (`ElementLayer.svelte`), a shape's
  outline, and a rectangle's or ellipse's solid fill, are drawn in an SVG in
  millimetres (`outlineViewBox`), a rectangle's and an ellipse's outline
  inside the box as both routes print them (`insetOutline`), with the dashes
  they print (`strokeDashArray`), and a line is scaled to its width, so
  every outline shows at its printed width at every zoom (0.2 to 1.0 mm
  within 0.02 mm at 100 and 200%), where a CSS border was rounded to whole
  pixels before the zoom and a millimetre was a pixel; a shape's element has
  no border, its hover mark an outline over its edges (a pseudo-element on
  each shape doubled the restyle of an arrow press on 500 selected shapes;
  it takes 153 to 187 ms at 4x CPU throttle, as on main, measured with the
  review's `many.mbs.json`), and sits on whole pixels, its transform moving
  it the rest of the way, so the shape reaches the edges of its box, where
  Chrome drew it a pixel inside them and up to half a pixel more times the
  zoom (`inspector-sections.spec.ts` finds the edges of two filled
  rectangles at fractional places within half a pixel of the label's and a
  pixel of the thermal preview's at 100, 200 and 400%); a line is drawn in
  its outline's colour, a triangle's outline spans its box, and a click in a
  corner of the box outside the triangle reaches the shape beneath
  (`triangleClip`, `hitTestElement`), through a child clipped to the
  triangle that takes the element's clicks, so its hover mark and focus ring
  stay whole (X4); a line takes clicks in a strip three screen pixels either
  side of it at every zoom (`--inverse-zoom`), where its pixel-tall element
  left 2 to 5; text keeps its border and place, and no visual baseline shows
  a shape; choosing a fill colour fills the shape, as do Gradient and
  Pattern; colour fields show an old file's named or `rgb()` colours; SVG
  exports write hex with an opacity for alpha. Left open: a swatch reference
  draws black until the model has swatches; the inspector edits only solid
  strokes, and E3-21 meets the projection's limits (mb-studio-sdk
  `project.rs`: no gradient stroke, a dashed one drawn, alpha dropped from a
  native shape's colours) when previews go through `renderPage`;
  `PathElement.sourceText` stays for E3-12 and E3-15; the Pattern scale
  field keeps its "(mm)" label for a scale in permille of the default size.
  Found when comparing the canvas with the preview, and left as they were:
  the SDK's own ellipse prints almost none of its outline (4 dots for a 15
  by 9 mm ellipse with a 0.6 mm outline), an mb-studio-sdk fault whose fix
  waits for the owner, and a line whose box has a height prints its box's
  diagonal when the SDK draws it, a line at mid-height when drawn, and shows
  at the top of its box on the canvas, which E3-52 takes; a triangle,
  polygon or star with a gradient shows its first stop's colour on the canvas,
  as before. Found after merging E3-20, and fixed: a label opened after
  another took the height of the one before until the preview caught up, so a
  pointer aimed at its first box missed (`Canvas.svelte` takes the preview's
  height only for a continuous label); and a save in Playwright's WebKit at
  times hung with the Library's list, as each `EditorDatabase` tried a Blob
  once and WebKit at times never ended a second try (`database.ts` keeps the
  refusal per page; the CI failures of PR 131).
- 2026-12-28 — Five owner decisions, taken by an agent on the product
  owner's behalf, are recorded in section 9: the S2 keystroke gate passes on
  the flagship and E4 can start, with a mid-range phone run during E4; the
  narrow-box soft hyphen is proposed on linebender/parley#999 by the
  product owner and carried in a MakersBrain fork meanwhile; E3-11's print
  matches the canvas everywhere (PR 131, merged); the SDK's ellipse outline
  is fixed in its own change; and E3-51 bounds a PDF with a WebAssembly
  memory maximum and a fresh worker per call. E3-51's first approach, a walk
  of the PDF's bytes before hayro parses them, was set aside after its
  review refused about 4 % of ordinary PDFs and let two small PDFs inflate
  3 GiB. PR 133 fixed two bugs found merging E3-20 into E3-11: a label
  opened after another took the height of the one before for a moment, and
  a save in Playwright's WebKit at times hung.
- 2026-12-28 — PR 135 fixed three bugs left after PR 133. A continuous label
  opened after another has its own length from its first frame, where it
  took the one before's for about 150 ms: the canvas takes a preview's
  length only from a preview made for the document open in its own editor
  (`preview-source.ts`), and the stored length until then. Two databases of
  a page that write at the same moment, before the browser has refused a
  Blob, try one between them (`database.ts`). A transaction the browser
  never ends, as WebKit at times leaves one that tries a Blob, even a page's
  first, and which nothing in the page can end or go around (only a reload
  frees it), is told after 15 seconds: the status bar, the Library and
  Home's Recent ask to export the design, then to reload the page, the
  browser asks before the tab closes, and the Library and Recent no longer
  say that no design is saved while they cannot read the list. Nothing is
  retried, so the waiting saves land in their order if it ends after all.
  New in the package: `EditorDatabase.onStalled`, `storageStalledNotice` and
  the `stallMs` option of `EditorDatabase` (15 seconds; a value a timer
  cannot wait, such as `Infinity`, sets no limit). Left open: an empty
  fit-content roll shows "Cut at 0.10 mm", the generic minimum length when
  no printer is selected, which the export and the Media dialog share, so
  changing it waits for an owner decision; the other tabs of a stalled
  WebKit session wait too, and those whose opens wait on the blob clean-up's
  Web Lock are not told; and a later message overwrites the status bar's
  notice, which shows again only when the stall ends and another starts.
- 2026-12-28 — The E4 stories are written
  ([stories/e4-scene-backends.md](stories/e4-scene-backends.md)): 49 stories,
  9 S, 27 M and 13 L, about 62 to 102 days, checked against mb-studio ac891d1,
  mb-studio-sdk e1d7730, mb-printer-sdk d7d1a3b and the MakersBrain forks of
  parley (29fd529) and krilla (cff03cf), which E4-01 and E4-02 pin through the
  workspace `[patch.crates-io]`; while a fork is patched in, the crate archive
  is tested without text layout and PDF export (decision 8). The scene's dots
  backend takes v5's drawing rules, shared with v5 until C2. The thermal
  records record v5 and stay as they are, as does `fixtures/engine-print.json`
  for the two goldens that print their v6 raster on purpose; E4 adds scene
  records, and the one re-baseline (E4-22) lists where the scene differs from
  them, shipping with the canvas's engine lines (E4-37). Dithering moves to
  the printer module for the editor through a new `prepare` export (E4-20),
  but v5's copy stays until C2 for mb-printer-cli, the agent and the cloud;
  `svg-export.ts`, `print-image.ts`, `batch-pdf.ts` and `text-runs-svg.ts` go,
  and pdf-lib becomes a test dependency. The thirteen questions were decided
  the same day (section 9): the engine-driven text editor is built behind a
  phone run, an input spike and per-browser gates, within a 15-day time box;
  the agent prints the engine's lines as native v5 text and the cloud as
  outlines; unfitted QR codes, 96 dpi drawings, `cover` images and crops join
  the re-baseline; a PDF includes the Studio design only when asked; SVG
  converts text to outlines by default; group opacity multiplies; the shared
  dev shell does not change. Can start now: E4-01 to E4-04, E4-16, E4-20,
  E4-47, E4-49, the phone run and the input spike. The SDK tracks, the vector
  PDF export (E4-28, 14 to 22 days down its chain) among them, need nothing
  from E3; E4-21, E4-22, E4-25's worker half, the canvas's engine lines
  (E4-37) and the stories after them wait for it.
- 2026-12-28 — An owner decision, taken by an agent on the product owner's
  behalf: an empty fit-content label is as long as its margins. Its natural
  length is its leading and trailing margins together, rounded to the
  micrometre, as a label with content is its content plus the trailing
  margin, where it was the minimum length (0.1 mm with no printer selected,
  1 mm on most printers); the minimum and maximum still hold, so a QL
  printer keeps 25.4 mm and margins of 0 keep the minimum
  (`continuous-media.ts`), and margins longer than the maximum are refused
  as such. Every output shares the resolver, a Match longest batch with an
  empty record is as long as its margins at least, and the Media dialog says
  why an empty label is as long as it is, as a status. This closes the
  "Cut at 0.10 mm" item that PR 135 left open. Left open: the Google Sheets
  preview resolves with generic limits, which predates this change, so on a
  QL printer it shows an empty row 4 mm long where print makes it 25.4 mm;
  and v6 defaults both margins to 0, where the editor defaults them to 2 mm,
  so once E3-14 moves the settings into the output profile an empty label
  without margins keeps the minimum.
- 2026-12-28 — E3-12 is done: a text element is v6's text frame (`story`,
  `verticalAlign`, `overflow` and `path`, the path element and the start in
  permille), and `LabelDocument.stories` holds each frame's `Story`, with
  its font by id, sizes and letter spacing in micrometres, colours as hex
  through `sdkColour`, as they print, and the line height in permille. Every
  story names a font: a family without an embedded file is a font of the
  built-in face per family and weight (`FontTable.builtin`,
  `core/text/faces.ts`, id `bitmap-8x8:<family>:<weight>`, `BITMAP_FONT` for
  `Built-in 8x8`), which the writer writes as the family it was, and a label
  drops once no story names it (`withoutUnusedBuiltins`); such text still
  prints in a font of the editor state of its family, weight and style,
  matched as before when the file is written (`v4TextFontId`) and for the
  canvas and the fonts a label uses (`printedFont`). A font resource that
  only other programs' text names becomes a font under the resource's id,
  named by the resource's name, written back as that resource
  (`WrittenResources.plainFaces`), and never matched by family. The v5
  reader converts each v4 text into its frame, story and fonts (`readTexts`,
  `core/v5-text.ts`, internal), and the writer derives the v4 text from them
  (`toV4Text`); what a story does not hold as the file wrote it goes to the
  carry (`text`: the face, size, colour, letter spacing, line height and
  text path forms, the runs as written, and each run's v4 style by its v6
  style, `runStyleKey`), which replaces E3-13's `face`. A line height of 1.2
  is 1,200 and is written as absent, as new text was. `check:v5-corpus`
  stays byte for byte, `text`, `template` and `sdk-v5-text` included.
  Commands keep a story with its frame: `changed` drops the stories no frame
  shows (`keepStoriesWithFrames`), duplicate, paste and zone clones give
  each copy a story with its id, and the clipboard carries the copied
  stories and the fonts they name (not their resources) beside the elements,
  its runs format unchanged (`clipboardRuns`, `pastedRuns`,
  `core/text/stories.ts`). Every reader the story lists, and the zones,
  layers, data panel, mapping, asset insertion, font sources and thermal
  fallback found after them, reads the story. `documentsEqual` compares
  stories first, so typing in an 11,200-character story of a 2,000-frame
  label takes 4.0 ms a command against main's 4.2, moving the 2,000 frames
  4.8 against 5.0, and duplicating them 14.3 against 14.8 (medians in Node);
  in Chromium at 4x CPU throttle, a key typed at the end of a
  4,800-character text of 150 runs takes 19 ms (median of 60) as on main,
  and an arrow press on 200 selected text frames 132 to 135 ms against
  main's 128 to 134. Fixed after the review: Bold looked for the face among
  the built-in fonts too, so text in an embedded face beside text naming
  that face's bold without a file lost its embedded face (`setFace` takes
  only fonts with a file, as before; a browser test); a run whose size
  changed wrote its colour as hex where the file held CSS text (the carry
  keeps each run field's v4 value by the v6 value it was read as, `fields`);
  a font's new text box took one more undo step (its name and text are one
  command again); and the review's probe that random command sequences keep
  every story with its frame is now `tests/story-invariants.test.ts`. For
  users: bold on text in an embedded font that lacks a bold face no longer
  shows a faked bold the printer never printed; the notice wording was
  decided for the owner: "{family} has no {missing} face in this label, so
  the text keeps its embedded face on the canvas and in print. Import the
  {missing} font file from the Assets tab, then choose it in the Font menu."
  where the text keeps an embedded face, and "{family} Bold is not embedded,
  so the printer will use its default face, not what the canvas shows.
  Import the {missing} font file from the Assets tab, then choose it in the
  Font menu." (Regular for another weight) where it takes the built-in font
  of the new weight and nothing the label embeds prints it, which replaces
  "the canvas fakes it and the printer keeps the embedded face"; where the
  label embeds that family and weight only in italic, which then prints and
  shows, no notice shows. Text shows on the canvas in the colour it prints,
  and SVG exports write text colours as hex; letter spacing and line height
  keep three decimals; text in a font only another program's file names
  shows in it on the canvas and in the print image. Open: a text path still
  names any element, as before, where v6 names a path;
  `PathElement.sourceText` stays for E3-15; the clipboard carries fonts
  without their resources, so pasting text set in an embedded font into a
  label without that font's file adds the font without its resource, and the
  file then names a resource it lacks, as before; text set in a family named
  like such a font's file, extension included, would show in that face on
  the canvas but print in the built-in face; E7-20 should add both new
  notices to its "label" to "design" list; the italic notice for a family
  without a file ("the canvas and the printer slant the upright one") is
  also inaccurate; `chooseFont`'s "default serif/monospace face" suggests
  more than one default face; `missing` says "regular" for any weight other
  than 700; Bold or Italic on "System sans" shows no notice; and E3-21 can
  read the stories directly when previews go through `renderPage`.
- 2026-12-28 — E4-49 is done: a translucent group looks translucent on the
  canvas. Groups are not drawn, so each element's CSS opacity is now its own
  times its groups' (`effectiveOpacity` in `model.ts`, new in the root and
  `/model` exports), as v5's `effective_opacity` multiplies them and the
  scene of E4-04 does: whole permille, each product truncated, nearest group
  first, and no group past the 32nd. Text set along a path takes it too, and
  so does `svg-export.ts`, which draws the data mapping preview, the SVG
  export and the print shop's PNG; thermal printing, the SDK and every
  record are unchanged. For users: an element at 50 % in a group at 50 %
  shows at 25 % on the canvas and in those three, as it prints; the editor
  still has no field for a group's own opacity, which only files carry.
  Left open: the SDK's scene copies the 32-group cap in a follow-up; the
  in-place text editor shows text opaque, whatever its opacity, as before;
  decision 9's isolated group compositing waits for the story that adds a
  group opacity field (E4-49 task 2); and E4-37's comparison should cover
  the `groups` golden once it exists.
- 2026-12-28 — E3-14 is done: `LabelDocument.media` and `elements` are
  `pages` (one v6 page holding the elements, its size, bleed, safe area,
  round trim, background, paper colour and zones in micrometres) and
  `outputs` (one thermal profile as the converter maps a v5 file: the dpi,
  the printable bounds and roll settings in micrometres, the registration
  marks as `marks.registration`, and the label's own dither as `raster`);
  an image's dither and inversion are its `rasterHint`. Every reader goes
  through `activePage` and `defaultProfile` (`model.ts`), the document's
  dpi is the default profile's or 300, and a resolution stamp names the
  page and the profile it resolved. The v5 media is read and written in one
  place, `core/v5-media.ts`, and the page and profile change through
  `updatePageSetup` (`core/page-setup.ts`); the orientation, Show cut line,
  the roll settings of a label that is not continuous, and the exact forms
  of the bleed, safe area, paper colour, roll settings and another
  program's dither (with its place among the extensions) ride in the carry,
  whose document values but Show cut line undo and redo restore with the
  document (`DocumentHistory`'s side state, which `EditorStore` gives), so
  `check:v5-corpus` stays byte for byte, the four `media-*` files
  included, and stored `version: 4` entries convert through a step 8 in
  `formats/stored-model.ts`. A bleed, safe area, paper colour or roll
  settings the dialog gives are written as given, finer than a micrometre
  included, a roll field left alone keeps the file's exact form, and a
  resized safe area keeps its insets' exact form. The writer still writes
  one dither per label, the first image's that v5 prefers (`printRaster`):
  the profile's `raster` is the label's own dither, so E3-15's
  `emptyLayout` copy and E3-21's engine document must take `printRaster`,
  or image-dithered labels print with auto at 128 (both stories say so).
  PR 137's open point: v6 defaults both roll margins to 0, so the profile
  holds both margins explicitly for every label the editor reads or makes
  continuous: a v5 file's settings as written, and for a continuous file
  without settings or a new continuous label the editor's defaults
  (2 mm), which follow the page's height until the dialog gives the label
  roll settings or the continuous shape, and are left out of the file
  until then, as before; only a v6 file can leave them out and get 0
  (`continuous-media.test.ts`, "the margins of an empty continuous
  label"; `page-profile.test.ts`, "the page setup, undo and the carry").
  For users: switching Show cut line is a view setting, no longer an undo
  step; it marks the label unsaved and the autosave and the saved file
  keep it. Left open: a page size typed finer than a micrometre is held to
  the micrometre, as the v5 file holds it, so such a label resolves to the
  micrometre (the editor before E3-14 resolved the typed length once and
  the rounded one after reopening); a roll field typed again as the
  rounded value the dialog shows keeps the file's finer value; a paper
  colour that is not hex, such as a CSS name, is the carry's alone, as the
  page holds hex; zone names are optional in v6 and show as the zone's id
  when absent; the local browser run of `local-api-process.spec.ts` needs
  the `mb-printer-cli` checkout and cargo, and the browser test of an asset
  dropped from the chooser fails the same way on main in the local dev
  shell, so both are left to CI.
- 2026-12-28 — E4-40 is done
  ([spikes/e4-40-text-input.md](spikes/e4-40-text-input.md); its harness is on
  the kept branch `spike/e4-40-text-input`, `3b11e7e`): the input proxy is
  EditContext in Chromium, on a transparent layer over the drawn frame with a
  visually hidden copy of the text for screen readers, its DOM selection set
  after the frame, and a hidden textarea under the caret in Firefox, Safari
  and wherever EditContext is missing. With the layout the engine returns each
  line's box and each cluster's x, advance and flags in UTF-16 offsets, as an
  option of E4-14's `measureText`, and the editor places carets and selections
  from that table in TypeScript. In Chromium at 4x a keystroke in S2's frame
  through EditContext with its copy costs 9.1 ms at the p95 on a quiet machine
  (S2: 6.0 to 9.6 without an editor) and 19.3 under load; the copy adds 0.3 ms
  a key with its selection set after the frame and 4.0 with it set at once,
  3.9 and 17.6 in a long story. The textarea misses 16 ms under load, which
  matters as Chrome on Android's fallback; a shrink-to-fit frame that wraps
  misses with E4-10's search and lays out at its current scale while typing,
  running past the frame's bottom until typing pauses; a long story laid out
  whole misses, so a keystroke lays out its paragraph; Firefox's keystroke at
  X2 is unknown and at risk. IME composition, replacements and dead keys pass
  with scripted input only; the desktop IME, Gboard, Safari and screen reader
  rows, and the phone's keystroke p95 with the proxy, which decides decision
  1's gate, are owner steps the record lists. E4-43 becomes L unless the
  owner's phone shows the system's copy and paste menu working through the
  proxy, and E4-44 L if a screen reader's touch exploration needs the copy
  laid over the drawn lines; E4-10, E4-14, E4-41, E4-42 and E4-44 gain what
  the record found. Nothing changes for users.
- 2026-12-28 — E3-51 is done in mb-studio-sdk (MakersBrain/mb-studio-sdk#23,
  `56682ee`), by bounding the PDF module rather than what hayro decodes. The
  module is linked with a memory maximum of 512 MiB, which every instance
  enforces in Node and browsers. `@makersbrain/studio-sdk/pdf` is now a
  wrapper: `normalizePdf`, `extractLaPostePdf`, `importPdf` and
  `importLaPoste` return promises, take an optional `{signal}`, and each call
  runs in a fresh worker and instance (a module worker in browsers,
  `worker_threads` in Node) that is terminated once the call is answered, with
  a time limit of 32 s and one call at a time for each importer;
  `createPdfImporter({module, startWorker, timeMs})` and the new export
  `@makersbrain/studio-sdk/pdf/worker` serve a host that compiles the module
  or starts the worker itself. `./pdf/web` and `./pdf/node` stay the raw
  module, synchronous, with the memory maximum but no worker or time limit,
  and an instance is dropped after a refusal, a panic or a trap. A PDF that
  runs out of memory is `pdf.too_large` with `details.limit: "memory"`, one
  out of time `"time"`, any other trap `pdf.invalid`; no error code is added,
  and the next call imports. A call copies its PDF bytes, transfers the copy
  to its worker, and refuses more than 16 MiB (`PDF_INPUT_BYTES`) at once with
  the module's `request.too_large`. The 30 PDFs of `fixtures/pdf-bombs` (the
  review's 15 of bombs/ (b01 to b13), its 3 bypass PDFs of bombs2/ and 3 t01
  of bombs3/ with the 683-byte hang, and 9 of our own, among them 3 GiB of
  content, 65,535 by 65,535 JPEG and JBIG2 images, and a soft-masked JPEG that
  reaches the allocator's failure flag) are answered within 5 s in Node and
  Chromium (0.7 s on an idle desktop), 17 refused with `"memory"`, the others
  read within the cap; a Node process grows by 508 MiB at most and Chromium's
  renderer by 493 MiB, of which about 9 MiB is the worker's own. Legitimate
  PDFs peak at 240 MiB (a 600 dpi CMYK scan; 167 MiB over the review's 396
  PDFs), so the cap is 2.13 times that; the time limit is 3 times the slowest
  legitimate import measured when it was set (2.64 s on an i7-13700K) at the 4
  times slower CPU of a mid-range phone, and 2 to 2.5 times the 600 dpi CMYK
  scan's import found later; Firefox's own time is not measured. Against main,
  1,188 corpus results and the fixtures' are unchanged; the one change is that
  a 600 dpi A4 scan with a page-sized soft mask is refused at 300 dpi with
  `"memory"` (531 MiB grey, 601 MiB colour, which is refused at 203 dpi too),
  because hayro expands such an image to RGBA at its own resolution before
  scaling it, which rendering in parts cannot avoid; the fix is upstream in
  hayro (scale the image and its mask separately). A 600 dpi 16-bit RGB PNG is
  refused with `"memory"` too. A worker adds 29 to 48 ms to a call in Node and
  6 ms in Chromium, and the PDF module grows by 1,106 bytes raw (brotli 922
  bytes smaller). `import::pdf::Limits` is main's, unchanged, and no
  25-megapixel refusal of images in a PDF exists. Natively `import::pdf` stays
  unbounded, as the crate docs and the CHANGELOG say: a native caller of
  untrusted PDFs runs it in a child process with a memory rlimit and a
  timeout. For users: a PDF that would take gigabytes now shows "The PDF is
  larger than the label engine imports." instead of restarting the editor's
  worker. Open for the mb-studio re-pin: (1) in
  `packages/studio-editor/src/engine/engine.ts`, widen
  `EngineErrorDetails.limit` to `'request' | 'document' | 'memory' | 'time'`
  with its comment, and the `limit` check of `isDetails` with it; until then
  `isEngineError` rejects these refusals and `host.ts` (`engineErrorOf`, line
  138) turns them into `engine.unknown`. (2) In
  `apps/pwa/src/app/engine-worker.ts`, `loadPdf` returns `createPdfImporter({
  module: await compileModule(fetch(pdfModuleUrl)), startWorker })` instead of
  initialising `/pdf/web`, where `startWorker` starts
  `@makersbrain/studio-sdk/pdf/worker` as a module worker that Vite bundles as
  a worker chunk (its `?worker` or `?worker&url` import, for example; not
  tried here), so each import runs in a worker nested in the engine worker
  (allowed by `worker-src 'self'`). The service worker must cache that chunk
  for offline imports, as it caches the PDF module on the first import; the
  test-mode `reported(pdf)` and `mb-test-trap` hooks must move to the
  importer. `vite.config.ts`'s module alias, which resolves
  `@makersbrain/studio-sdk/pdf/web`, needs no change: that export and the
  module's file name stay. (3) `PdfSdkWasm` in `printer-sdk-adapter.ts` (lines
  150 to 157) becomes promise-returning, and its callers await it:
  `normalizePdf` and `extractLaPostePdf` (lines 842, 852, 873),
  `createV6Methods` in `v6-methods.ts`, and `worker-sdk.ts`; passing the
  call's `AbortSignal` lets a cancelled import stop its worker. (4) A PDF that
  exhausts the module is now a wire error, not `engine.crashed`, and does not
  restart the engine worker. Until (2) lands, the re-pinned engine worker
  keeps one raw instance: its memory stops at 512 MiB instead of growing to
  gigabytes, a bomb gives `pdf.too_large` or traps (`engine.crashed`), there
  is no time limit, and an import after a refusal on the same instance can
  trap, so (2) is needed for the bound to be clean. (5) Tests that use
  `@makersbrain/studio-sdk/pdf/node` keep the raw module and need no change,
  but `tests/studio-sdk-wasm-types.ts` (line 29, `realPdfModule`) must check
  `@makersbrain/studio-sdk/pdf` instead of `/pdf/web` once `PdfSdkWasm` is the
  wrapper's. (6) `withStudioErrors` in `studio-errors.ts` (line 122) and
  `engineCall` in `v6-methods.ts` (line 93) catch only synchronous throws:
  once `PdfSdkWasm` is async, a rejection skips `StudioSdkError` and
  `unknownError()`, so both must handle rejected promises (or the PDF calls be
  awaited inside them). (7) `./pdf` has lost its `require` condition: CommonJS
  code loads it with `import()`, or `require` from Node 20.19 and 22.12. (8)
  The wrapper inside a module worker was checked in Chromium 156 only;
  mb-studio's Firefox and WebKit runs are the first to run it nested. Open:
  the soft-masked 600 dpi scans (hayro), and on a phone the tab may be stopped
  before the module reaches 512 MiB; nothing here measured a phone.
- 2026-12-28 — The Studio SDK's native ellipse prints its outline as the
  canvas draws it (merged as MakersBrain/mb-studio-sdk#24, merge `8270e78`):
  `ellipse()` in `crates/mb-studio-render/src/v5/render.rs` paints the stroke
  band, the dots within half the outline's width of the ellipse inset by half
  of it, as an SVG stroke and the canvas's `insetOutline` cover them, so a 15
  by 9 mm ellipse with a 0.6 mm outline prints 1,464 dots at 203 dpi where it
  printed 4, and one with a 0.2 mm outline 592 where it printed none; the band
  is t wide all round, one- and two-dot outlines are closed rings on flat
  ellipses (tested to 8 to 1), an outline that meets itself (2t >= min(w, h))
  prints its whole stroke, the box's ellipse and a little past it, so a
  thicker outline never prints fewer dots (6 by 4 mm with 2 mm: 1,224 dots),
  one as wide as the shorter side fills, a filled ellipse prints as before,
  and the native outline prints where the drawn route's (`printsAsSvg`) does,
  within its 96 dpi grid. For users: an unfilled ellipse, and a filled one
  with an outline colour, print the outline the canvas shows; this
  deliberately breaks thermal byte identity for those labels, and the SDK
  re-records `common`, `elements`, `groups`, `media-round` and the `shapes`
  golden. It merges before E3-52. Left open: the `studio-sdk-ref` re-pin needs
  mb-printer-sdk's `page-plans.json` case `defaults v5/media-round m04s-53`
  re-recorded with the new page (`print-through-pages.test.ts`) and
  `printer-sdk-ref` moved with it; mb-printer-cli's pin bump rewrites 19 plan
  records; as a stroke's, the band reaches under a dot past the inscribed
  ellipse at the shoulders and fills a turn tighter than half the outline;
  follow-ups: rendering an outline costs 2 to 7 times more (200 ellipses at 40
  by 25 mm and 300 dpi: 14 ms to 97 ms), which a per-row column span would cut
  without changing a dot; and for t >= min(w, h) the canvas and the drawn
  route show nothing where native fills, which predates this PR and belongs
  with E3-11 and E3-21.
- 2026-12-28 — The mb-studio re-pin of E3-51 and the ellipse fix is done.
  `.github/studio-sdk-ref` moves from e1d7730 to 8270e78, over E4-47 (the PDF
  tools in the SDK's CI), E3-51 (`56682ee`), mb-studio-sdk#28 (a PDF refusal's
  time bound in an unoptimised build) and the ellipse fix (`8270e78`);
  `.github/printer-sdk-ref` moves from d7d1a3b to 13fe0f7, the merge of
  mb-printer-sdk#59, which re-records `defaults v5/media-round m04s-53` in
  `page-plans.json`, and no further: mb-printer-sdk#60 (E4-20) adds error
  codes that `printer-errors.test.ts` rejects, which E4-21 takes. E3-51's
  eight points for this re-pin are done. `EngineErrorDetails.limit` takes
  `memory` and `time`, which `isEngineError` accepts. The engine worker's
  `loadPdf` compiles the PDF module and gives `createPdfImporter({ module,
  startWorker })`, whose `startWorker` starts
  `@makersbrain/studio-sdk/pdf/worker` as a module worker that Vite bundles as
  a worker chunk (`?worker`); the chunk, 6 KB, is precached with the engine,
  which the build checks, and the module is still cached on the first import
  (E2 question 11), so a release that changes the worker and keeps the module
  still imports offline. `PdfSdkWasm` returns promises and takes
  `PdfCallOptions` (`signal`), the adapter awaits it, a v6 import passes the
  call's signal, and the engine worker passes the host's, so a cancelled
  import terminates its worker; `withStudioErrors` and the v6 imports
  (`pdfCall` in `v6-methods.ts`) handle rejections; the PDF functions stay
  behind the trap guard, but the importer answers the module's traps as wire
  errors, so a PDF never stops the engine worker. In test mode the engine
  worker reports each PDF worker's start and end (`__mbPerf.pdfWorkers`), and
  `holdNext` keeps a call from its worker until it is cancelled; `trapNext`
  names a function of the Studio or printer module only, since a PDF bomb
  makes a call's worker trap for real. `tests/studio-sdk-wasm-types.ts` checks
  `PdfSdkWasm` against `@makersbrain/studio-sdk/pdf`, an importer and its
  worker type. Nothing in mb-studio loads `./pdf` through CommonJS; the unit
  tests load the wrapper's Node entry with Node's `require`
  (`tests/helpers/pdf-wrapper.ts`), as Node 20.19 and 22.12 allow, since their
  `browser` condition would give the browser build. Tests: every PDF case of
  `engine-errors.json` through the Node wrapper and `withStudioErrors`;
  `createV6Methods` on a fake importer gives `engine.unknown` for an `Error`,
  a wire error as it is, and `engine.cancelled` once the call's signal fires;
  through the engine worker, `content-3gib.pdf` and `jpeg-65535.pdf` give
  `pdf.too_large` with `limit: "memory"` and the code's message, each call in
  a worker that stops, and the next imports read their PDF; a v6 import
  cancelled while it runs terminates its worker; `engine-v6-outputs` checks
  the wrapper's imports against the module's own results; in Chromium, in the
  app's own engine worker (a spec that imports `printer-sdk.js` gets a second
  instance, with an engine worker of its own, which the test hooks do not
  reach), the bomb shows its message in the asset import and the La Poste
  panel and gives its details to a v6 import without restarting the engine
  worker, a held import that is cancelled terminates its worker within 2 s and
  the next runs, the service worker holds the PDF worker chunk and not the
  module as it installs, and the release build imports a PDF offline after one
  online import. The ellipse fix changes no record of mb-studio's own: the
  tests read the re-recorded records at the pins and pass unchanged
  (`print-through-pages.test.ts` against `page-plans.json`, which fails on its
  `media-round m04s-53` case at the old printer pin, and the 27 changed plan
  records of `thermal-plan/records.json`; `engine-v6-outputs.test.ts` against
  the same plan records; `engine-v6.test.ts` and the worker's `renderPage`
  spec against the four changed pages of `engine-v6.json`); `check:v5-corpus`
  compares the thermal input, which the fix leaves as it was; the converter's
  `*.thermal.json` rasters and the `shapes` hash of `wasm/render-goldens.json`
  are the SDK's own checks; `package-reference.json` changes only its pin; and
  the visual baselines draw no ellipse. For users: a PDF that would exhaust
  the reader shows "The PDF is larger than the label engine imports." instead
  of restarting the label engine, the next import works, and unfilled
  ellipses, and filled ones with an outline colour, print their outline. Left
  open: Firefox and WebKit run the nested PDF worker, the bomb, cancel and
  offline specs first in CI's engines job; the soft-masked 600 dpi scans stay
  refused (hayro); the v5 imports (`importFirstPdfPage`, `inspectLaPoste`)
  take no signal, as before; E3-52's re-pin brings E4-03, E4-01 and E4-04;
  E4-21 moves the printer pin past mb-printer-sdk#60.
- 2026-12-28 — E3-52 is done in mb-studio-sdk (MakersBrain/mb-studio-sdk#34,
  `3c51523`), with main merged through the ellipse fix (mb-studio-sdk#24),
  mb-studio-sdk#28, E4-03, E4-01, E4-04, E4-02, E4-16 and the E4-04
  follow-up (mb-studio-sdk#25, #27, #26, #29, #30 and #31): convert-v5 reads
  a native line whose box has a height as the diagonal v5 prints
  (`printed_line`), and a drawn line mb-studio saved with no height as the
  editor does (`flat_line_box`), so it prints the same in v6; the projection
  writes a line across the middle of its box and grows a drawn line of no
  height to its outline, declaring an outline no wider than a 96 dpi pixel 8
  times its size (`line_box`, `line_scale`). `colours`, `elements` and
  `media-continuous-fit` have v6 rasters (`elements` 64,170 black dots with
  the ellipse fix, 22 fewer than the editor's 64,192), and E4-04's corpus
  scenes and E4-16's scene records are written with them (208 records held
  to `records.json`, 76 to `engine-print.json`); mb-studio re-pins at this
  merge. A drawn line of no height that another writer saved prints its
  outline whole in v6, where v5 printed a hairline or nothing.
- 2026-12-28 — E3-52 is done in mb-studio, after mb-studio-sdk's half
  (`tools/convert-v5` and `project.rs`, MakersBrain/mb-studio-sdk#34), with
  the Studio SDK pinned at its merge, `3c51523`. A native line whose box has
  a height reads as the diagonal the SDK prints (`diagonalLine`,
  `core/geometry/line-geometry.ts`): as long and as turned as it, about the
  same centre, in a box of no height, which is 2 µm (1 µm for an odd height)
  since v5 and v6 refuse 0. The document, not the carry, keeps the file's
  box with what the line's print depends on as read, its kind, box, outline
  and opacity (`LabelDocument.lineBoxes`, `core/v5-line.ts`), so every route
  writes it, the engine worker's and a template's empty layout too: an
  unedited file saves, previews, prints, exports and measures as before
  (`check:v5-corpus`, 18 files; the module's raster equals the carried one
  for every corpus file, and media-continuous-fit resolves to 23.146 mm,
  `tests/pure/v5-corpus.test.ts`), and a rename, lock or constraint keeps
  the review line's 484 dots. A drawn line of no height that an editor
  before E3-52 or another writer saved, its drawing in a box 1 or 2 µm high,
  gets an entry too, as the writer would draw it in a box as tall as its
  outline, and keeps its box and drawing while unedited
  (`linesInFileBoxes`): five such files main saved save byte for byte and
  print main's page, by SHA-256 (`tests/fixtures/flat-drawn-lines`,
  `tests/line-box.test.ts`). Outputs drawn from the canvas follow it, as an
  owner decision of the same day (section 9) scopes "as before" to the
  thermal routes: Export SVG, Export print PNG and the data mapping preview
  draw such a line along its box's diagonal (the review line from (2, 2) to
  (14, 14) mm, not from (2, 8) to (14, 8) mm). As E4 decision 4 amends the
  story, a change to a line's box, outline or opacity writes a box of no
  height through the middle of the box the model holds, drawn lines too. A
  native line then prints the diagonal drawn about its middle with the
  outline's own width: the review line prints 374 dots where its box's
  diagonal printed 484 (390 once moved 1 mm), and with every line edited in
  place `colours` prints 28,193 black dots for 28,220 (293 dots differ),
  `elements` 64,170 for 64,192 (148, with the ellipse fix PR 142 pinned),
  `media-continuous-fit` 3,175 for 3,185 (226), its length 23.271 mm. A
  drawn line's drawing goes in a box as tall as its outline, which the
  editor state's line of no height reads back from (`drawnLineBox`): the
  review line dashed and moved keeps rows 63 and 64 dot for dot and no other
  row has ink, where its 12 mm drawing also printed rows 65 and 67 (224
  dots, then 126), which the same decision drops; `shapes-drawn` with its
  four drawn lines edited prints 24,864 for 24,798 (66 differ). The SDK
  draws a drawing at 96 dpi and an outline no wider than a pixel (0.2646 mm)
  as a hairline that so thin a box loses, so an edited 0.1 to 0.25 mm drawn
  line printed nothing: its drawing now declares 8 times its size
  (`drawingScale`, mirrored in `project/drawing.rs`) and prints whole rows
  where the SDK places the outline's box, as it places a solid line of that
  width, at most a dot from the outline (at 203 dpi a 0.1 mm line prints a
  row wholly outside its outline at 13 of 126 sub-dot positions, as a solid
  one does), where a minimum box height could not (800 µm printed 0.1 mm
  lines a row too many at 2 of 8 phases, and 850 and 900 µm a row outside
  the outline in all 288 cases). The converter reads a drawn line the editor
  saved with no height as the editor does, so it prints the same in v6.
  Resizing keeps a line's height and row: Mod+Arrow and the resize handles
  change only the axis they move (`resizeSelection`, `resizedBounds`), no
  key changes an axis on which the selection, or the segments of a selection
  of lines, has no size, so Mod+Up and Mod+Down leave a level line as it is
  and all four keys an upright one, `resizeElements` keeps a line's height
  about its scaled middle and `resizeElement` gives a line only its width;
  Alt-click cycling hits a line only between its ends. The canvas draws a
  line across the middle of its box (`--mb-middle`); in Chromium at 200%
  (`inspector-sections.spec.ts`) `shapes-drawn`'s four drawn lines lie
  within one screen pixel of the thermal preview, and the native lines of
  `colours`, `elements` and `media-continuous-fit` within 1.5 unedited, as
  the same decision allows for a line with a `lineBoxes` entry the SDK draws
  along its box's diagonal, and within one once moved; Firefox and WebKit
  must pass at the same limits in CI. The Line tool and the Line button make
  boxes of no height. Since E3-14 the readers and writers read the active
  page (`activePage`, `withPageElements`), a stored entry's line step is
  step 9 (`formats/stored-model.ts`), which runs before step 8 places the
  elements on the page, and the copy the writer puts its lines in keeps a
  resolved label's stamp (`writtenLines`), so a continuous label on roll
  defaults with a line writes its roll settings once prepared, as main does
  (`tests/pure/v5-corpus.test.ts`). Left open: align, distribute, snapping,
  group boxes and the selection's bounds ignore rotation (`zones.ts:30-37`),
  so a read diagonal behaves as a horizontal strip, and a turned line
  lengthened with Mod+Right or a handle moves half the step across, as any
  turned element does; the canvas draws a dashed, dotted or capped line as a
  solid bar, as before; a Height typed for a line grows its box in the model
  but saves as no height; a drawn line 0.265 mm wide or more keeps its 96
  dpi drawing, so a 0.4 mm one prints its third row about half; a drawn line
  of no height another writer saved, which v5 printed as a hairline or not
  at all, prints its outline whole once converted to v6; the diagonal's
  angle uses `Math.atan2`, which matched Rust's on 737,000 boxes in V8, but
  another engine's last bit could round a half millidegree the other way.
  The re-pin to `3c51523` (from `8270e78`, over E4-03, E4-01, E4-04, E4-02,
  E4-16 and the E4-04 follow-up) moves only the commit that the model types
  and the package reference name, and `tests/pure/v5-corpus.test.ts` reads
  the new goldens and records there; the printer pin stays at `13fe0f7`.
- 2026-12-28 — E3-15 is done: the model is the v6 document. An element's
  `constraints` is v6's `{ preserveAspect?, zone? }`; `inside-media` and
  `min-size` ride in the carry as the exact form of the editor state's
  list (`core/v5-constraints.ts`), which an edit changes only in the entries
  it edits and a duplicate or paste copies with its entry. The template is
  `LabelDocument.data` (`LabelData`: `fields` as `{ key, label? }`,
  `derived`, `quantityField`, `records`, `previewRecord`), the v4 template a
  file held riding in the carry (`core/v5-data.ts`); the browser's
  `templates` store writes `data` and reads both forms
  (`EditorDatabase.templates()`, `storedData`). The document has `format`,
  `version: 6`, `display`, and `extensions` of other programs only (W14), the
  editor's keys riding in the carry with the order of all of them; it has no
  `coordinateSystem`. One step gives the model of a v5 file
  (`toV6Model`, `core/v5-model.ts`), at the end of `fromSdkDocument` and as
  step 10 of a stored entry: it replaces each element or story id outside
  v6's pattern as the converter does (`v5-` and 32 hex digits of its
  SHA-256), cuts a title or name past 256 characters, takes out groups
  without children, a text path that names no path and a constraint's zone
  the page lacks, reads an outlined path's `outlinedText` and an image's
  crop in permille, and leaves out a resource origin of an unknown source;
  the carry keeps each, and the writer puts the file's ids back and each
  group without children after the element before it (`fileForm`,
  `EmptyGroupPlace`), so `check:v5-corpus` stays byte for byte, `common`
  included (12 `inside-media` and 12 `min-size`, the long title and name,
  the id `élément 1`). A crop a v5 file held outside v6's range stays in
  the model as the file has it until it is edited, since the preview, the
  print and the exports write the model with no carry and so print it as
  before; the inspector's crop fields show the crop as fractions of the
  source and write it in permille within v6's range (`croppedTo`). The
  types of `model.ts` are the generated ones, or those with optional fields
  the model always holds made present (`Held`), and `check:model-types`
  compiles a check that 41 of them are assignable to their generated types
  (both ways for the exact aliases); the corpus coverage walker reads such
  intersections. `assertStudioDocument` checks the format, the version,
  unique ids and every reference of rules 1 and 2; the v5 reader and writer
  check the ids and not the references, as before, so a file naming a
  missing resource still opens. `emptyLayout` builds C3's copy (pages and
  the stories they show, resources by hash without origins, data without
  records, the default profile's raster set to `printRaster`, a new id), and
  `emptyLayoutCarry` leaves the source's template and extensions out of the
  copy's file. `fieldKeys`, `fieldLabel` and `withFieldKeys` are in
  `model/model.ts`, beside `LabelData`. `tests/pure/studio-document.test.ts`
  passes `defaultDocument()` and the 18 corpus files as read to a function
  typed with the generated `StudioDocument`, and the engine's `validate`
  accepts each as a package's `document.json`; `empty-layout.test.ts` checks
  C3's items; `tests/pure/v5-model.test.ts` edits and saves the corpus
  files, a text path and a line under replaced ids, a derived label, empty
  groups and crops. Merged with E3-52: `lineBoxes` stays on the document,
  which v6 has no place for, under the model's ids (the reader re-keys it
  with a replaced id, `fileForm` back), and is the one field the validation
  test leaves out. For E3-23, which connects the model to E3-16's
  `canonicalDocumentJson` (it writes what it is given, `lineBoxes` and a
  300-character title included): leave out `lineBoxes`; cut a title or name
  past 256 characters, which the title and layer name fields let a user type
  (they have no `maxlength`) and a duplicate's " copy" can reach; drop or
  refuse a group without children, which `createGroup` and deleting a
  group's last child still make; clamp a crop outside v6's range as the
  converter does; and fill, reading a v6 file, the fields the model always
  holds that a v6 file may leave out (an element's `name`, `visible` and
  `locked`, a transform's `rotation`, a resource's `name`, an image's
  `fit`, a frame's `verticalAlign`, a barcode's `humanReadable`,
  `data.records` and `previewRecord`, a `Z` command's `values`). For E3-21:
  the profile's `raster` is the label's own dither, and `printRaster` the
  one it prints with; the data is `document.data`; a text path or a zone an
  edit leaves dangling saves to v5 (no reference check there) and will meet
  `assertStudioDocument`'s full reference check. For E3-22: `data.fields`
  with labels, `derived` without labels, `quantityField` and
  `previewRecord`, read with `fieldKeys`, `fieldLabel` and `withFieldKeys`
  from `model/model.ts`. Left open: zone, font, page and profile ids, and
  the document's id, outside v6's pattern are not replaced (the corpus has
  none); a barcode's and a QR code's `color` is narrowed to hex, where v6
  also allows a swatch reference; the generated types stay internal and the
  editor's names stay until E3-26, where `StudioDocument` is already the
  generated type's name; `assertV4Document` stays a deprecated alias; the
  visual baselines were not run here and none should change. For users: a
  title or layer name longer than 256 characters shows cut, and is saved as
  the file held it until edited; a group without children no longer shows
  in Layers, though the file keeps it; the crop fields keep a typed crop
  within the image; a copy saved without its records (`emptyLayout`) loses
  the label a file gave a computed column, which no screen shows.
- 2026-12-28 — E4-47 landed in mb-studio-sdk (MakersBrain/mb-studio-sdk#22,
  `e81de47`): CI's `rust-tests` installs Ghostscript, poppler-utils and qpdf
  with apt and sets `MB_STUDIO_REQUIRE_PDF_TOOLS`, so a PDF test there fails
  rather than skips when a tool is missing. `mb-studio-render`'s
  `tests/pdf_support` finds and runs the tools and reads Ghostscript's `tiffsep`
  plates and poppler's grey render, and `tests/pdf_tools.rs` checks each tool on
  a page written by hand, with a spot colour that overprints in one place and
  knocks out in another. Locally, a PDF test without its tools skips and names
  `nix shell nixpkgs#ghostscript nixpkgs#poppler-utils nixpkgs#qpdf -c cargo
  test --workspace --all-features --locked`. Nothing changes for users. Left
  open: the story and decision 13 name `nixpkgs#poppler_utils`, which current
  nixpkgs refuses. E4-02's `tiffsep` test can start.
- 2026-12-28 — E4-03 is done (MakersBrain/mb-studio-sdk#25, `9f3ccaf`):
  mb-studio-sdk's `npm-wasm-runtime` job now runs `scripts/check_wasm_size.py`
  after the build. It fails when a WebAssembly module is over its raw or brotli
  ceiling in `scripts/wasm-size-ceilings.json`, or when the build makes a module
  that has no ceiling. It writes a `::warning::` when the Studio module passes 2
  MB brotli, spike S3's trigger for a small inline module. The Studio module
  keeps E2-05's 6.1 MB raw and 2.0 MB brotli, so the trigger fires only with the
  failure until a story raises that ceiling. The PDF module's ceiling is its
  size at `e81de47` plus 10 % (3,831,030 raw, 1,459,086 brotli). Today the
  Studio module is 3,451,438 raw and 975,047 brotli, and the PDF module
  3,482,754 and 1,326,441. No module carries two copies of the font readers yet:
  E4-02 measures that share when krilla lands. Nothing changes for users.
- 2026-12-28 — E4-20 is done in mb-printer-sdk (MakersBrain/mb-printer-sdk#60,
  `ff4f6df`): mb-printer-core's `raster::prepare` turns colour, grey and one-bit
  `PrinterPage`s into packed pages, colour through v5's `rec709_luma` over white
  (the shared `fixtures/grey-vector.json`), each page dithered with the output's
  `raster` and each region with its own setting inside its rectangle only, every
  mode's dots unchanged; mb-printer-wasm exports `prepare(pages, raster)`,
  typed, with two new error codes (`prepare.invalid_page`,
  `prepare.pages_too_large`), and `plan` still takes mono pages only. One call
  takes at most 1,000 pages, 128 MiB of pixels, 100 million pixels a page and
  10,000 regions, and its regions dither at most the dots of its grey and colour
  pages plus the largest page's, all checked before any dithering. For all 397
  E2-02 records the grey page prepared with the document's setting is the
  recorded page. `page-plans.json` gains a `prepared` list beside its unchanged
  cases. The printer module grows by about 19.9 KB raw and 7.1 KB brotli. CI
  cleans the published crates before building their archives, so a cached core
  of the same version is never verified against. Nothing changes for users until
  E4-21 re-pins `.github/printer-sdk-ref`.
- 2026-12-28 — E4-01 is done (MakersBrain/mb-studio-sdk#27, `b3a36b1`).
  `mb-studio-render` has a `text-layout` feature that adds parley 0.14 with
  `std` only, without `system` or `complex-scripts`, and the Studio module's
  `studio` feature turns it on. The workspace patches `parley` alone to the
  MakersBrain fork at 29fd529, and the fork's other crates come from its own
  workspace. `tests/soft_hyphen.rs` checks linebender/parley#999 and the
  first-opportunity fix on spike S2's corpus at 8 to 17 mm. Both tests fail with
  crates.io's parley, and the corpus test also fails with #999 alone. The
  `wasm-release` profile builds parley, parley_engine, harfrust, read-fonts and
  icu_segmenter at opt-level 3. The read-fonts table also reaches hayro's
  read-fonts 0.39, which adds about 11 KB raw and 2 KB brotli to the PDF module.
  The Studio module carries none of it until code calls parley (3,450,962
  bytes raw and 974,588 brotli, from 3,451,406 and 974,800); a probe that lays
  out one paragraph adds about 1.26 MB raw and 379 KB brotli. While the fork is
  patched in, CI and the release test the crate archive with every feature but
  `text-layout`. Building the archive with it stops with a message that names
  the fork, and the release notes say so. The gate is the cfg `mb_studio_forks`,
  which `build.rs` sets only for the workspace member that `.cargo/config.toml`
  names. Cargo reads that file only inside the checkout, so
  `build_wasm_packages.sh` runs cargo from the SDK root, and the entry is forced
  over an exported value. Docker builds of the Studio module now fetch the fork
  from GitHub on every build, because only the cargo registry is cached. The
  dependency inventory lists every git dependency with its repository and
  commit. The lock moves smallvec to 1.16 and icu4x to 2.4, which the fork
  needs. skrifa is not pulled in. mb-printer-cli, built with
  `v5` and `import-pdf`, resolves the same lock as before and builds.
- 2026-12-28 — E4-04 is done (MakersBrain/mb-studio-sdk#26, `233df9d`):
  mb-studio-render builds the scene of one page (`scene::build_page`, with
  `model`, through an output profile that need not be the document's;
  `build_page_by_id` takes its id). The page's items are in paint order in
  micrometres, one group per element placement: the unit every backend
  composites once at the element's alpha, its opacity multiplied down its v6
  groups as v5 truncates it (decision 9); a v6 group is never composited. Shapes
  keep their kind, a 3D box is drawn as the canvas draws it, images keep their
  crop and raster hint, and paints are resolved with their alpha and spot
  channel, any background paint included. Every page, zone batch pages included,
  is held to its profile's `printableBounds`. A page holds at most 10,000
  placements (`scene.limit`), and computed coordinates are whole nanometres, so
  a scene's JSON form reads back exactly. Polygons and stars, placed SVGs,
  codes, text and text on a path are typed `scene.*_pending` errors until E4-05,
  E4-07, E4-08, E4-11/12 and E4-13. `fixtures/scene/` holds the scenes of the 18
  goldens and the five valid documents. Nothing changes for users; no backend
  draws the scene yet.
- 2026-12-28 — E4-02 is done in mb-studio-sdk (MakersBrain/mb-studio-sdk#29,
  `37bd124`): mb-studio-render's new `pdf` feature takes krilla 0.8.2 from the
  MakersBrain fork (`makersbrain/overprint`, `cff03cf`, which adds
  `Surface::push_overprint`) through the workspace `[patch.crates-io]`, and the
  Studio module turns it on; `tests/separations.rs` reads the overprint back
  from Ghostscript `tiffsep` plates and fails without the switch. The crate
  archive is tested without `pdf`, and turning `pdf` on there stops with a
  message that names the fork. No code calls krilla yet, so the Studio module
  grows only by 295 bytes brotli (974,901, from 974,606), from features krilla
  turns on in crates the module already has; a probe that writes one page adds
  about 293 KB brotli. Nothing changes for users. Left open: the owner's offer
  of `push_overprint` upstream, and the amendment to Appendix B's krilla row.
- 2026-12-28 — E4-16 is done (MakersBrain/mb-studio-sdk#30, `ac64f59`):
  `tests/thermal_identity.rs` holds the 18 goldens' pages to their
  `.thermal.json` (the `v6` raster where one exists, read from the records), and
  replays the 284 records with v6 documents through
  `mb_printer_core::page::plan_pages`, 266 against `records.json` (127 errors)
  and 18 against `engine-print.json` (6 errors; the story's 140 should be 133);
  it records the current path in `fixtures/engine-scene.json`
  (`UPDATE_SCENE_RECORDS=1`) and adds an empty `fixtures/rebaseline-e4.json`.
  E3-52's SDK half (MakersBrain/mb-studio-sdk#34), which landed second, reran
  `UPDATE_SCENE_RECORDS=1` once, so the split is now 208/76. Nothing changes for
  users.
- 2026-12-28 — E4-04's follow-up is done in mb-studio-sdk
  (MakersBrain/mb-studio-sdk#31, `babf78a`): every length and coordinate of a
  page scene is a whole number of nanometres within `scene::MAX_COORDINATE`
  (10^12 µm, now public), past which the page is refused with
  `scene.out_of_range`, whose documentation and message say a valid document
  reaches it only through a path. An element's alpha comes through its 32
  nearest groups, as v5's `effective_opacity` and mb-studio's `effectiveOpacity`
  read it (owner decision of 2026-12-28, taken by an agent). Each group's
  visibility, lock and zone is worked out once per page, so 4,999 nested groups
  build in under 10 ms rather than 1.9 s. Tests now hold clone order against a
  branching clone tree, a cloneOf loop, an unknown page with an unknown profile,
  and a cycle of groups. No scene fixture, thermal record, golden or wasm module
  changes. Nothing changes for users.
- 2026-12-28 — E4-08 is done in mb-studio-sdk (MakersBrain/mb-studio-sdk#33,
  `2928e05`): the page scene draws barcodes and QR codes, each as an inner group
  with `code` (`scene::Code`), `Geometry::Modules` on whole dots at the scene's
  dpi, the barcode's human-readable line as BitmapText in v5 dots, and the npm
  QR matrix everywhere; `scene.code_pending` is replaced by `scene.barcode`,
  `scene.qr` and `scene.qr_too_small`. The 8 scene fixtures with codes change;
  no thermal record or golden changes; the Studio module is -33 bytes raw, +197
  brotli, and the PDF module keeps its bytes. Nothing changes for users.
- 2026-12-29 — An owner decision, taken by an agent on the product owner's
  behalf: every v6 line is the segment through the middle of its box,
  whatever its cap, dash or height, as the projection and the canvas already
  draw it; E4-05's scene drops the diagonal it drew for a solid, butt-capped
  line in a box with a height, and the schema's `line` description says so.
  v5's diagonal stays where v5 becomes v6 or the model (`printed_line`,
  `diagonalLine`). No file, golden or thermal record changes; E4-05's shape
  sampler cell `line-diagonal` becomes `line-solid-tall`.
- 2026-12-29 — E4-09 is done in mb-studio-sdk (MakersBrain/mb-studio-sdk#32,
  `3228858`): `mb-studio-render`'s `layout` module, behind `text-layout`, lays
  out a v6 story's paragraphs with the parley fork, from the document's font
  resources (store or hash-checked `dataBase64`; TrueType, OpenType, WOFF,
  WOFF2, a collection's first face alone), with no system fonts; a WOFF file
  whose headers claim more than 50 MiB is refused before it is decompressed. It
  returns lines, clusters in visual order (E4-40's flags plus `MISSING`), and
  glyphs and glyph runs in micrometres with UTF-8 and UTF-16 ranges, gives each
  justified line's word spacing and the character a soft hyphen draws, and keeps
  a bounded paragraph cache per engine, so a keystroke lays out one paragraph.
  S2's 200 frames keep S2's lines, widths and scales bit for bit
  (`fixtures/layout/`); 34 heights differ by at most 0.0234 µm. Nothing calls it
  yet, so nothing changes for users; the Studio module shifts by 555 bytes raw
  and the PDF module keeps its bytes. Still open: the layout's error codes join
  `fixtures/engine-errors.json` with E4-14; the bitmap face is refused
  (`layout.bitmap_pending`) until E4-11; v5's `sfnt_bytes` has the same WOFF
  bomb and can call `crate::woff::declared_sfnt_size`.
- 2026-12-29 — mb-studio-sdk (MakersBrain/mb-studio-sdk#37, `55a3c03`): a placed
  SVG no longer makes a native build read a local file. v5's `decode_svg` parsed
  placed SVGs with usvg's default options, whose image resolver reads an
  `<image>` or `<feImage>` path without a scheme from the file system (v5's text
  check refused only web and `file:` references), so mb-printer-cli or any
  native caller printing an untrusted document could draw a local file into the
  print. It now parses them with the crate-private
  `svg_options::safe_svg_options()`, which resolves data URLs only;
  `tests/v5_svg_references.rs` holds it. No output, record, golden or fixture
  changes; the PDF module keeps its bytes. Nothing changes for users of the
  editor (WebAssembly has no file system); native callers are fixed once they
  take the SDK. Since then, E4-07's scene parses placed SVGs with
  `safe_svg_options` too (MakersBrain/mb-studio-sdk#35), and mb-printer-cli
  takes the fix with its pin bump (MakersBrain/mb-printer-cli#12).
- 2026-12-29 — mb-studio-sdk (MakersBrain/mb-studio-sdk#38, `040947a`): v5's
  `sfnt_bytes` reads a WOFF or WOFF2 face's headers with E4-09's
  `declared_sfnt_size` before wuff decompresses it, and refuses a face that
  claims more than `max_decoded_resource_bytes` (8 MiB) as too large, so a small
  crafted font can no longer stop the editor's wasm preview and print or exhaust
  mb-printer-cli's memory; `tests/v5_woff.rs` covers four such files. No thermal
  output changes; `rebaseline-e4.json` stays empty; the Studio module grows
  1,855 bytes raw (it now carries the header check), the PDF module keeps its
  bytes. Such a font is now refused with the existing "decoded face is too
  large" error. Left open: convert-v5's `describe` still calls wuff without the
  check (one-time tool).
- 2026-12-29 — E4-07 is done in mb-studio-sdk (MakersBrain/mb-studio-sdk#35,
  `58d8af2`): the scene draws images and placed SVGs. An image keeps its crop
  exactly, in thousandths of its source pixels (`Image::source`), and its fit as
  written, `cover` included (`Image::target`), with its alpha and raster hint;
  `scene::ImageCache` decodes each PNG or JPEG once per resource hash with
  straight alpha, and an image over 25 megapixels is refused from its header. A
  placed SVG becomes vector items from its usvg tree (paths, `Paint::Axial` and
  `Paint::Elliptical`, `Clip::Union` and `Clip::Intersection`, a nested group's
  `opacity` for the SVG's own group opacity, embedded PNG and JPEG images in
  `PageScene::embedded`), never a raster; text, filters, masks, blend modes,
  patterns and embedded GIF and WebP images are drawn without and listed in
  `PageScene::leftOut`; external references stay refused and no file is read.
  The scene module needs `v5` beside `model`. The scenes of the ten pages with
  images or placed SVGs change; no thermal record, golden or output changes; the
  Studio module grows 510 bytes raw. Nothing changes for users.
- 2026-12-29 — mb-printer-cli's Studio SDK pin moves to 040947a
  (MakersBrain/mb-printer-cli#12, `735e2c2`), taking mb-studio-sdk#37 (a v5
  placed SVG reads no local file) and #38 (v5 refuses a WOFF or WOFF2 face whose
  headers claim too much, before decompressing); `Cargo.lock` and the 108 plan
  records are unchanged. A release tag is the owner's.
- 2026-12-29 — Three owner decisions on E4-10 (mb-studio-sdk #39), taken by
  an agent on the product owner's behalf: shrink-to-fit never wraps (a
  wrapping shrink would be a later `overflow` value); the search stays a
  bisection without a closed-form first probe, revisited if E4-14's or
  E4-32's timings show it; and shrink-to-fit fits a story's size, not its
  line boxes, leading counting only between lines and no line dropped, so
  a one-line label bound by its height keeps the size v5 prints and the
  canvas shows. No fixture, golden or thermal record changes.
- 2026-12-29 — E4-05 is done in mb-studio-sdk (MakersBrain/mb-studio-sdk#36,
  `f0d45ee`): the scene draws every shape kind with the canvas's geometry:
  polygons and stars with `shapeVertices`' corners, shared with the projection's
  drawings (`scene.shape_pending` is gone); a rectangle's radius at most half
  its shorter side; every line through the middle of its box, whatever its cap,
  dash or height (decision 4, as changed on 2026-12-29); 0-wide outlines are
  left out, and a shape with neither fill nor outline draws nothing.
  `Shape::outline()` and `Shape::fill_rule()` give backends the path to fill and
  stroke, at the outline's miter limit (`scene::DEFAULT_MITER_LIMIT`, 4).
  `$defs/line` has a description. `fixtures/v6/sampler/shape-sampler.mbs.json`
  is the shape sampler, and its scene is a fixture. Nothing changes for users.
  Open: the within-1-px check waits for E4-18 and E4-37; mb-studio regenerates
  its model types at the next re-pin; the canvas's rounded polygon and star
  fill, double translucent fill, unevenly scaled path outlines, and line caps
  and dashes differ from the scene.
- 2026-12-29 — E4-10 is done in mb-studio-sdk (MakersBrain/mb-studio-sdk#39,
  `444492b`). `layout::layout_frame` fits a story in its text frame: the content
  box is the box less the inset, clamped at 0; `word-wrap` and `auto-height`
  wrap; `no-wrap`, `clip` and `shrink-to-fit` lay out one line per paragraph,
  and shrink-to-fit never wraps (decision 14); every mode but `auto-height`
  keeps the first line and each after it whose baseline is in the box and is
  clipped, and `verticalAlign` places them; shrink-to-fit bisects the permille
  in at most 11 layouts, with no closed-form probe (decision 15). A 5,000-word
  story of 50 paragraphs shrinks into A6 in 28 to 29 ms natively; a story fits
  by its text height, not its line boxes, and drops no line (decision 16), so a
  one-line label bound by its height keeps the size v5 prints and the canvas
  shows; a fixed-scale layout serves the editor's fallback, and
  `FrameLayout::metrics` gives `TextMetrics`. No output changes, and
  `rebaseline-e4.json` stays empty. Left open: line feeds in a text without
  runs, and styled frames bound by height, for E4-22's list; the overflow notice
  for an empty frame (E4-38); the `scale` field on `TextFrameRequest` (E4-14);
  clipping every mode but `auto-height` in the scene (E4-12 task 6).
- 2026-12-29 — Two owner decisions on E3-21, taken by an agent on the
  product owner's behalf (decisions 16 and 17 of the E3 stories). E3-21 is
  split: E3-21b, which merges before E3-23, moves the `Engine` object, La
  Poste, PDF import, sheet planning and `planPrint`, and fixes the v5
  renderer's loss of a rotated element's ink beyond the canvas; batches
  move in E3-22. From E3-21 an unedited v5 file previews, exports, prints
  and is measured as v6 draws it, keeping its bytes: a diagonal line with
  its outline's own width, a fit-content roll ending in one a dot row
  longer (`media-continuous-fit` 23.271 mm for 23.146 mm), an older drawn
  line of no height with its outline, and an out-of-range crop clamped. No
  golden or thermal record changes.
- 2026-12-29 — E4-06 is done in mb-studio-sdk (MakersBrain/mb-studio-sdk#41,
  `32fe1ef`): mb-studio-render's scene lays out every gradient and pattern on
  the page as mb-studio's canvas does. A document `linear` gradient becomes a
  `Paint::Axial` between two page points and a `radial` one a
  `Paint::Elliptical`, both padded. Every kind but a path uses the canvas's CSS
  reading of its box (and the background its bleed box); a path uses SVG's
  objectBoundingBox reading in the box its geometry spans, with a radial
  gradient as the inscribed ellipse. A pattern holds a `Tile` (origin, side
  clamped to 0.5–20 mm, foreground marks over the background) in place of its
  scale. Outlines are laid out like fills, so a gradient or pattern outline is
  drawn as such where the canvas shows one colour (E3-11's limit). Stops keep
  their alpha and run in offset order, and colours are mixed with straight
  alpha. Dashes stay the canvas's 3/2 and 0.6/1.4 mm whatever the width.
  `Paint::Linear` and `Paint::Radial` are gone. The shape sampler gains a page
  `paints` with 64 cases, held to the CSS and SVG rules by
  `tests/scene_paints.rs`. Nothing changes for users; no backend draws the scene
  yet. When thermal printing moves to the scene (E4-22), gradients and patterns
  print as the canvas lays them out (decision 17, cause `paint-layout`).
- 2026-12-29 — E3-21's output half is done in mb-studio, with the Studio
  SDK pinned at the merge of its mb-studio-sdk half
  (MakersBrain/mb-studio-sdk#40, `499590d`, after E4-08, E4-09, #37, #38,
  E4-07, E4-05 and E4-10): `render.unsupported`, index 51 of
  `fixtures/engine-errors.json`, which adds 391 bytes raw and 724 brotli to
  the Studio module against `58d8af2`. The re-pin changes no generated type
  but the `Line` comment the schema gained, no package reference outcome,
  and no corpus raster or plan (`check:v5-corpus`, `check:v6-corpus`). The
  thermal preview, the fit-content measurement, Export PNG and PDF, the
  batch PDF, the sheet PDF and the mono pages of a print call `renderPage`,
  `measure`, `exportDocument` and `renderMonoPageV6` with the v6 document;
  the adapter keeps its method names, so callers and the worker protocol
  are unchanged, and `toThermalDocument` has no caller left but the v5
  corpus tool and its own tests. The shared to-v6 step is `toV6Document`
  (`core/v6-document.ts`): `lineBoxes` left out; the title, page, zone,
  element and resource names cut to 256 code points; groups without
  children dropped, again until none is left, and taken out of their
  parents' children; a zone constraint or text path naming nothing on the
  page dropped; a crop clamped to 0..1000 and 1..1000. An unedited v5 file
  keeps its bytes, and its outputs follow v6 (decision 17 of the E3
  stories): its diagonal lines print with their outline's own width, a
  fit-content roll ending in one is a dot row longer
  (`media-continuous-fit` 23.271 mm for 23.146 mm), an older drawn line of
  no height prints its outline, and an out-of-range crop prints clamped.
  `engineDocument` (`engine/engine-document.ts`) adds each resource's
  `dataBase64` from the store's texts and `printRaster` as the print
  profile's raster; `combinedDocument` joins several labels as pages `p<n>`
  with ids renamed `d<d>e<i>`, `d<d>z<i>`, `d<d>s<i>` and `d<d>f<i>`;
  `sheetProfile` builds the temporary `label-sheet` profile from the v5
  sheet layout. Sheet options of no dpi still give `sheet.invalid_dpi`
  before the engine. `npm run check:v6-corpus` (`tools/v6-corpus/`) passes
  18 rasters and 284 plans and runs in CI beside `check:v5-corpus`;
  `tests/browser/v6-output.spec.ts` compares the preview of `groups`,
  `text` and `elements` with their records and shows the justified-text
  message through a test host (`?test-host=preview`), since no control
  justifies text. What users see change besides decision 17's (`colours`
  prints 28,193 dots for 28,220, `elements` 64,170 for 64,192,
  `media-continuous-fit` 3,175 for 3,185, and `image-crop-small` prints
  where v5 refused it): a valid design the engine cannot draw yet shows a
  "Preview not available yet" badge in the label, titled with
  `render.unsupported`'s message, which the canvas shows in full above the
  label (outside the chrome the thermal preview hides) and the quantity
  review below its preview. Tests hold decision 17: the converted
  continuous goldens prepare at 23.271 and 40 mm through the adapter, the
  18 v5 files measure through v6 as through v5 but for the three diagonal
  lines, a dot taller, and the five older flat drawn lines print through v6
  only on rows their outline covers. A batch or sheet PDF sends its labels
  as one combined document, which the engine reads within
  `DocumentLimits::default()` (200 pages, 10,000 elements, 1,000 resources,
  named once as `V6_DOCUMENT_LIMITS`): the batch PDF closes a call at 100
  labels or a limit, and the sheet PDF goes in runs of whole sheets within
  them (`combinedRuns`), the first from the chosen slot and the later ones
  from slot 0, joined with pdf-lib, which loads only for a second run; 201
  and 1,000 labels on a 24-slot sheet export as 9 and 42 sheets, which v6
  refused at 201. `check:v6-corpus` replays the 284 plan records through
  the editor's own print too (the adapter's `planPrint`, the v5 files
  opened as today). Left to E3-21b, split off by decision 16 of the E3
  stories and merging before E3-23: the `Engine` object in place of
  `validateV6` and `StudioValidator`, La Poste through `importLaPoste`, PDF
  import through `importPdf`, sheet planning through `planSheet`, and
  printing through `planPrint` rather than `renderMonoPageV6` and the
  printer module's `plan`; batches through `materialize` and the zone
  methods go to E3-22 (task 3). For E3-22: the outputs still materialize
  records with the v5 `materializeRecord` before they send v6. For E3-23:
  call `toV6Document` before `canonicalDocumentJson`; an empty title is
  left as it is. The emulator print ran: the editor's print path
  (`DirectPrintRoute` over the adapter's `planPrint`, and `WebUsbTransport`
  with a USB device whose bulk endpoints are the emulator's raw port)
  printed into `mb-printer-emulator`'s native `mb-printer-linux` (profile
  `ql-1110nwbc`, on loopback, without Bluetooth or mDNS) `elements` and
  `media-continuous-fixed` alone, a batch of `example-label`,
  `atelier-products` and `product-label`, and a continuous batch of two
  `media-continuous-fixed` with two copies each. The emulator takes only
  its 62 mm DK media, so each label went on a 62 by 29 mm die-cut label or
  a 62 mm roll, its content where it was. Every page was drawn by
  `renderMonoPageV6`, and every dot of the 9 labels the emulator printed
  (`/preview.ppm`) equals the rows of the plan sent. Not run here: Firefox,
  WebKit and the visual baselines; `editor.spec.ts`'s asset drag test fails
  here on main too.
- 2026-12-29 — Two owner decisions on E4-06 (mb-studio-sdk #41), taken by
  an agent on the product owner's behalf (E4 decisions 17 and 18). From
  E4-22 gradients and patterns print as the canvas lays them out: the
  re-baseline's fifth cause, `paint-layout`, on `shapes-drawn` (no record
  added), with straight-alpha mixing kept and mb-printer-cli unchanged
  until C2. A gradient's `angle` keeps both of the canvas's readings (CSS
  for shapes and the page background, SVG's unit square for paths), which
  the schema describes, with the radial gradient and the pattern's tile,
  since mb-studio-sdk #44 (`5019442`), the follow-up to #41. A new story,
  E4-50, draws every gradient and pattern on the canvas
  with that layout and fixes the SVG export, the print shop PNG and the
  mapping preview meanwhile; E4-35 brings the agent and the cloud to it.
  No fixture, golden or thermal record changes now.
- 2026-12-29 — E3-22 is done in mb-studio: the canvas, the data panel,
  the template syntax panel, the data sheet and the data mapping evaluate
  expressions, compute derived columns and list fields with the engine
  (`ui/data/template-engine.svelte.ts`), synchronously in the inline host,
  or in the engine worker, whose method table gains `evaluate`, where the
  page has none; the services give the hosts
  (`StudioPrintingServices.templates`, `TemplateHosts`). The adapter's
  materializer fills records with the v6 `materialize`, `planZoneBatchV6`
  and `materializeZoneBatchV6` (`engine/v6-records.ts`), the records raw
  and the template without its records or columns, so no output resolves
  records in TypeScript; a filled record keeps the template's story ids,
  so `documentLayoutFingerprint` counts the stories, and each fit-content
  record is measured for its own text; its method names and the worker's
  table are unchanged, for E3-21b. Every record is filled, and every
  template evaluated, with `templateOptions` (decision 18, task 6). Sheets
  lists template fields with the engine (`describeLayout` and
  `mappedLayout` are asynchronous), and `suggestMapping` takes the inputs.
  The template, derived and placeholder tests run against the engine too,
  and the `template` golden's batch, with zones and without, gives through
  the engine the pages, rasters and plans the v5 functions gave. What
  changes for users: texts show their expressions as written until the
  worker answers where the page has no inline host (shared criterion 2);
  and, by decision 18, the single-label outputs and the sheet panel
  compute a derived column in the browser's language and on today's date,
  as the batch did, where they used English and 1970-01-01, and the canvas
  and the panels compute it, and `{{@date}}`, in the same locale and on
  the same date; and a derived column whose formula fails stops an output
  with "A template expression could not be evaluated.". Left open: the
  mb-studio-sdk `docs/engine-api.md` line that lists `Engine.evaluate` as
  inline only; the TypeScript evaluator stays for the v5 save path until
  E3-25 and in the root and `/core` exports until E3-26. Not run here:
  Firefox, WebKit, the visual baselines and the emulator, which the story
  does not name; `editor.spec.ts`'s asset drag test fails here on main
  too, and `local-api-process.spec.ts` needs cargo, which the web shell
  lacks.
- 2026-12-29 — E3 decision 18, taken by an agent for the owner: derived
  columns use the call's locale and date (option A, widened). From E3-22
  every output computes a derived column in the browser's language and on
  today's date in the browser's time zone, as the batch print did, where
  the single-label outputs and the sheet panel used English and
  1970-01-01, the evaluator's defaults for a call that names neither;
  E3-22's new task 6 gives the canvas, the data panel, the template syntax
  panel, the data sheet and the data mapping the same locale and date, so
  `{{@date}}` shows today's date on the canvas. Only a derived column with
  `{{@date}}`, or with `number:` or `decimals:` in a French browser,
  changes; no fixture, golden, thermal record or visual baseline moves.
  The E3 stories record question and decision 18 and amend E3-22 and
  shared criterion 2.
- 2026-12-29 — E3 decision 19, taken by an agent for the owner (review of
  mb-studio-sdk #47, E3-21b task 6): the fix of the v5 turn is accepted
  with everything it changes, each named. A rotated element prints whole
  at the label's edges (decision 17's fault). The square a part is turned
  onto holds its stroke's reach, so a rotated line's ends and a rotated
  triangle outline's corners, from an outline 4 to 8 dots wide (0.5 to
  1 mm at 203 dpi), and a rotated rectangle outline wider than its box's
  shorter side, print as unturned. The label's first column and row are
  read as any other: a 20 by 2.1 mm bar at x = 0 turned 90 degrees prints
  2,720 dots for 2,703. The review line prints 390 dots, its first row
  from (1.876, 1.876) mm and its ink from (1.751, 1.876) mm, for decision
  17's computed 388. A rotated part needing a layer past 100 million
  pixels is refused as too large, as an A3 page at 600 dpi with a
  background turned 45 degrees is, where it printed with blank corners.
  Only dots are added; no corpus label, thermal record, plan record or
  golden changes. mb-studio sees it at its re-pin past #47 (E3-21b's
  mb-studio PR), mb-printer-cli at its next re-pin from 040947a.
- 2026-12-29 — Export SVG draws barcodes at their box's width (a fix found
  in the review of E4-08). The export read `encodeBarcode`'s pattern as one
  run width a character, which only Code 128's is: EAN-13 and UPC-A give
  module bits and Code 39 gave module bits with wide elements two modules
  wide. In a 40 mm box their bars filled 19 to 22 mm and did not read as
  the code, and Code 128's ran to 73 mm. Each bar now runs between its
  modules' edges across the box (`barcodeModules`, `core/codes/`), the
  vector rule of the engine's scene, and Code 39's wide elements are three
  modules, the engine's. The print shop PNG and the data mapping preview,
  which draw the SVG, change with it; printing, the thermal preview and
  Export PNG and PDF send the barcode to the engine and do not change. No
  thumbnail is drawn from the SVG yet. What changes for users: a barcode in
  Export SVG, the print shop PNG and the data mapping preview fills its
  box with the code's bars, and a Code 39's wide bars are three modules
  wide. Left open, in mb-studio-sdk: the engine's Code 39 table
  (`codes/barcode.rs`, from v5) draws the start and stop `*` as `%`, and
  `$`, `/`, `+` and `%` as other characters, so every Code 39 it prints
  starts and ends with `%`; the SVG draws the standard `*`. (Closed the
  same day: mb-studio-sdk #54 gives the table the standard's order, and
  the re-pin to its merge, `933582d`, below, drops the test's workaround.)
  Not run here: the visual baselines, which show no barcode, and Firefox
  and WebKit, which run none of the specs this touches.
- 2026-12-29 — E4-50: gradients and patterns on the canvas as they print
  (decisions 17 and 18 of the E4 stories). The Studio SDK pin moves from
  499590d to 32fe1ef, E4-06's merge (schema and error codes unchanged).
  `core/paint-layout.ts` lays out a gradient or a pattern as the scene's
  `scene/paint.rs` does, a path's box with the cancellation-free roots
  that mb-studio-sdk's main later took for `cubic_extremes`, and writes
  each as an SVG paint server in `userSpaceOnUse` millimetres, with stops
  added between two stops whose colour and alpha both change so that a
  renderer mixing SVG stops premultiplied stays within about 1/255 of
  straight mixing (Chromium mixes them straight, CSS premultiplied). Each
  shape's drawing on the canvas paints its fill and outline with it
  (`PaintServers.svelte`, `drawingPaints`, kept per drawing by
  `createDrawingPaints` while the element's type, paints, size and
  commands are the same, so a move or a nudge does not redraw a drawing's
  `<defs>`), a path's mapped to its drawing's unit square rather than
  written in `objectBoundingBox` units, which gives the same layout and
  the element's box where the geometry spans no width or no height, as the
  scene does; the CSS background (`--mb-fill`, `fillPaint`, `fillColour`,
  the radius and polygon clips) is gone. A gradient or pattern page
  background is drawn by an SVG in the bleed box over the paper colour and
  the grid (`pageBackgroundPaint`), laid out at the height the page is
  shown at, a continuous label's prepared length, as the print lays it out
  on the resolved page; a solid one is drawn as before, and like every
  page background covers the grid. `formats/svg-export.ts` writes every
  gradient and pattern with the same layout in page millimetres, a path's
  too, and an outline's and a background's, which Export SVG, the print
  shop PNG and the data mapping preview (after E3-22, through the engine's
  filled record) draw; `engine/thermal-svg.ts` is unchanged.
  `tests/browser/canvas-paints.spec.ts` draws the shape sampler's `paints`
  page at 200 % through a test host (`?test-host=document`, since the
  editor opens no v6 file before E3-23) and holds every pixel inside its
  49 gradient and pattern shapes, away from edges and 1.5 pixels from a
  pattern's tile and marks, to the scene fixture within 4/255 (largest
  3.01 on the canvas, 1.00 for the export in Chromium); a line's outline
  is left out, its span until E4-05's item 5, and so is the canvas's path
  outline past its narrower side, as the canvas stretches a path's drawing
  to its box. resvg (0.47, local, `RESVG` set) draws the export's
  gradients within 2.15/255 but repeats a pattern's tile at whole pixels
  (`render_pattern_pixmap`), so 11 of the 19 pattern cases drift past the
  tolerance at 200 %; CI skips that test. A rectangle with a gradient fill
  and a pattern outline is held to the scene on the canvas too, each
  server under an id of its own, and a path whose curves follow a close
  (the path box restarts at the subpath's start) to the SDK's native
  scene. No thumbnail is drawn yet (E3-29, E3-35). For users: gradients
  and patterns show on every shape, outline and background as they print,
  and the three exports match the canvas; the thermal print changes at
  E4-22 and Export PDF at E4-28. Not run here: Firefox, WebKit and the
  visual baselines, none of which shows a gradient, pattern or shape.
- 2026-12-29 — E3-21b is done in mb-studio, with the Studio SDK pinned at
  the merge of its task 6 (MakersBrain/mb-studio-sdk#47, `946573c`, after
  E4-06, E4-10 to E4-14, #48, E4-11 and E4-13), past E4-50's `32fe1ef`, its
  ancestor. The Studio module is 4,833,131 bytes raw and 1,395,611 brotli,
  from 3,456,581 and 977,294 at `499590d`, for the text layout behind
  `measureText` (within E2-05's 6.1 MB raw and 2.0 MB brotli); the PDF
  module is 3,496,554 and 1,329,039, from 3,496,167 and 1,328,736.
  `STUDIO_ERROR_CODES` gains `layout.font_unreadable`,
  `layout.font_too_large`, `layout.out_of_range` and `layout.bitmap_pending`
  (indices 52 to 55); `measureText` is not wired (E4-15), so the editor's
  `Engine` still throws `engine.unknown` for it. The error fixture's runner
  puts a case's fonts (`puts`) into the store first. The generated types
  change only by the schema's comments on gradients and patterns, the
  package reference only by its pin, and no corpus raster or plan changes.
  The editor reaches the engine through one object, `createEditorEngine`
  (`engine/editor-engine.ts`): the engine worker's method table names its
  methods as `Engine` does (`engine/engine-methods.ts`, from
  `document-methods.ts`, so `render`, `exportPdf` and `materializeRecord`
  are `renderPage`, `export` and `materialize` on the wire), and
  `engine/module-engine.ts` (from `v6-methods.ts`) gives the `Engine`'s
  methods over the modules; `createLocalEngine` makes it on one host. A call
  that fills records gets `templateOptions()` where it names neither, once
  per print job. The adapter (`BrowserSdk`) stays the call sites' API, over
  `sdk.engine`: `validateV6` and `StudioValidator` are gone, and the Sheets
  preview validates with `validate` and `{ container: 'package' }`; La Poste
  goes through `importLaPoste`, the adapter keeping 8 stamps and importing a
  slot again at 203 dpi with `pages: [sourcePage]`, each slot's label the
  stamp's PNG, with no v4 document; a La Poste PDF of 64 KiB or more is
  shared with the worker by hash; PDF import goes through `importPdf`, whose
  grey PNG has E3-05's pixels in other bytes; the sheet plan goes through
  `planSheet` with `sheetImposition` in micrometres and the layout's id; and
  a print through `planPrint`, a batch the printer module refuses still
  refused from blank pages (`planPages`). Tests: `engine-object.test.ts`
  holds the criteria (no bridge name in packages or apps; no v5 renderer,
  plan or PDF import called, by source, by type, and with every adapter call
  in one host and through the worker on modules whose v5 functions throw; La
  Poste and PDF import against E3-05's records; the sheet plans against the
  v5 `planSheet`), and `check:v6-corpus` replays the plan records through
  the editor's print from the goldens and from the v5 files. The review line
  prints 390 dots, its first row 15 from dot 15, (1.876, 1.876) mm, its ink
  and measure from (1.751, 1.876) mm, as the same line 1 mm right moved 8
  dots left (`line-box.test.ts`); both routes of that line print 390 for
  374, and its dashed outline 187 for 178, the 9 dots of its top-left end,
  which decision 19's record does not name. The emulator print ran: through
  the editor's print path (`DirectPrintRoute` over the adapter, now the
  `Engine`'s `planPrint`, and `WebUsbTransport` on the emulator's raw port)
  into `mb-printer-linux` (profile `ql-1110nwbc`, loopback, no Bluetooth or
  mDNS), the review line and the same line 1 mm right as one batch on the 62
  mm roll printed 390 dots each, equal dot for dot to the plan and to the
  engine's page at one column offset, its first row 15 from dot 15; on 62 by
  29 mm die-cut, which the printer module plans at its own raster, both
  equal the plan. E3-21's four cases printed again as E3-21 recorded them.
  Every page was drawn by `renderMonoPageV6`, and the print called no v5
  function. Not run here: the visual baselines (Docker; none should change,
  as their label has no rotated element), Firefox and WebKit, and
  `local-api-process.spec.ts` (no cargo in the web shell);
  `editor.spec.ts`'s asset drag test fails here on main too. From the
  review: an SDK of `createPrinterSdk` or `createWorkerSdk` no longer
  answers `evaluate`, `fields` and `resolveRecord` itself, so
  `printingTemplateHosts` takes `sdk.engine.templates` where the services
  give no `templates` (an embedder's `printing: { sdk }`, `LabelEditor`'s
  deprecated props); the worker pads a wire call's left-out arguments before
  its signal; and tests hold a one-host print's resources read from the
  index in every part, and a La Poste stamp inspected again becoming the
  newest. `38651b1a` carries this PR's two file renames, so it does not
  build alone, and `e1148cdb` ends with a `Co-Authored-By` line; both are
  pushed and stay.
- 2026-12-29 — E3-23's first half is in mb-studio (part 1 of 2, branch
  `feat/e3-23-open-save-v6`; nothing users see changes): the paths that
  open and save v6 files, which the switch (part 2, `feat/e3-23-switch`,
  with E3-24) wires into the app. `formats/studio-file.ts` opens a `.mbs`
  or a `.mbs.json` by its first bytes (`readStudioFile`): a flat file's
  bytes go into the index checked, a package opens lazily in the engine
  worker with its first page checked, then its stored resources go into the
  index as slices of the file (a refused open leaves nothing there).
  `writeStudioFile` saves the open design as either kind, a flat file
  refused over 16 MiB (`format.flat_file_too_large`); a package copies from
  the open package only what the index still holds as its slices
  (`fromOpened`). `copyPackageResources` checks an opened package's other
  resources in the worker, copies them into the blob store
  (`EditorDatabase.storeBlobs`) and moves the index to the stored copies
  (`ResourceData.rebase`); until then, or where the browser refuses Blobs,
  the design reads the file, and a file changed on disk is refused with
  `file.changed` and E3-28's "The file changed while loading. Open it
  again." on save, copy and open alike. `reopenPackage` opens the saved
  file after a save to the same handle.
  The worker serves the package reader and writer (`engine/package-host.ts`,
  reached as `EditorEngine.packages`), pinned on the page to the worker that
  opened the package (`package.closed` once it stops), with a package
  refusal mapped to an `EngineError` whose `details.field` is `/resources`;
  every invalid package fixture gives its contract code at the open.
  `fromV6Document` and `v6FileDocument` fill and leave out the fields the
  model always holds: the 22 goldens read and write through the model as
  their bytes, the three partly shown fixtures keep their other pages and
  profiles, every v4 and v5 file of the SDK is refused with E3-16's
  old-format message, and a v6 line keeps its box (`studio-file.test.ts`).
  An element or resource named `""` is written without its name. E3-06's
  mb-studio half (local-api and cloud through `projectForPrint`,
  `v4-downgrade.ts`) is not on main, and E3-25 needs it. For part 2:
  `DocumentFileService` opens through `readStudioFile`, keeps the opened
  package per document session, runs the copy after an open and
  `reopenPackage` after a save to the same handle, and closes the package
  when the design is replaced; the meta.json version is the build tag.
- 2026-12-29 — The Studio SDK pin moves from `946573c` to `933582d`, the
  merge of mb-studio-sdk #54, which puts the engine's Code 39 table in the
  standard's order (the point the Export SVG line above left open), over
  #49 (E4-14: `measureText`'s pieces in the bitmap face carry `bitmap`, and
  the result their `cells` as a `Uint8Array`) and #50 (E4-23's PDF
  backend, which the Studio module builds but does not reach). Nothing
  mb-studio calls changes: `measureText` is not wired (E4-15) and
  `TextMetrics` has no pieces yet; the schema is the same, so the
  generated types change only by the commit they name; `STUDIO_ERROR_CODES`
  keeps its 56 codes, since the SDK's new error case, Code 39 data that
  holds `*`, answers `render.barcode`; and the package reference changes
  only its pin. In the SDK's CI (the npm-wasm-runtime job of its pushes to
  main), the Studio module is 4,837,401 bytes raw and 1,398,150 brotli at
  `933582d`, 3,606 and 2,052 more than the 4,833,795 and 1,396,098 at
  `946573c` (CI's figures; E3-21b's line above gives a local build's); the
  PDF module keeps 3,497,039 and 1,328,623.
  No record of mb-studio's own moves: no mb-studio fixture holds a Code 39.
  The records #54 rewrites are the SDK's, which the tests read at the pin
  and pass: `print-through-pages.test.ts` prints the 33 changed plan
  records of `records.json` through the editor's print, `check:v6-corpus`
  the new `elements` raster and its plans, `engine-v6-outputs.test.ts` the
  3 changed plans of `engine-print.json`, and `engine-v6.test.ts` and the
  engine worker spec the `elements` page of `engine-v6.json`.
  `svg-barcode.test.ts` drops its workaround for the old table and holds
  `A`, `MB-2026 LOT.7` and `A$B/C+D%E` to the engine's modules (all three
  fail against `946573c`'s build); `encoders.ts` drops its notes on that
  table. The E4 stories record the fix as a third deliberate change to v5,
  beside E3-11 and the ellipse fix. The printer SDK pin moves from
  `13fe0f7` to `53b838f` (MakersBrain/mb-printer-sdk#61, branch
  `test/code39-page-plans`), which re-records the page-plan case `defaults
  thermal-plan/tape-12mm p12` in both copies of `page-plans.json` with the
  Studio page the fix prints, as mb-printer-sdk #59 did for the ellipse
  fix: the page differs only in the barcode's first and last character, by
  576 dots, and the plan is 11,476 bytes where it was 11,324, as
  `records.json` holds it. `print-through-pages.test.ts` holds that case to
  it. `53b838f` is branched from `13fe0f7`, so the pin brings none of #60
  (E4-20), whose error codes E4-21 takes; #61 merges first, with a merge
  commit, so that `53b838f` itself is on mb-printer-sdk's main, which CI
  checks for each pin. For users: printed Code 39 barcodes scan; the
  thermal print, its preview and Export PNG and PDF of every label with a
  Code 39 change on purpose. Left open: mb-printer-cli prints the old
  Code 39 until it re-pins the Studio SDK at or past `933582d`, which
  rewrites 5 of its plan records.
  Not run here: Firefox and WebKit, whose engine worker spec renders the
  `elements` page in CI's engines job, and the visual baselines, which
  show no barcode.
- 2026-12-29 — E3-23's switch and E3-24 are in mb-studio (part 2 of 2, branch
  `feat/e3-23-switch`, part 1 merged in): the editor opens and saves v6 only.
  Open, Upload and Home's Open a file read a `.mbs` or a `.mbs.json` by its
  first bytes; a package stays open per document session
  (`apps/pwa/src/app/document-files.ts`), its resources are checked in worker
  calls of 8 MiB at most and copied into the blob store in the background, it
  opens again from the same file where its worker stopped (the user never sees
  `package.closed`), and from the saved file after a save over it, or after an
  Upload saved over its own file. Save builds the file before any picker
  opens, writes a new design as a `.mbs` and a flat file back to its name or
  handle while it fits in 16 MiB, else asks to save a `.mbs`, and aborts a
  failed write. A handle whose file has another `lastModified` and another
  fingerprint (size and SHA-256 of a flat file, or of a package's central
  directory) asks Save as…, Replace or Cancel (E3 decision 20); a time alone
  moved saves. Nothing prints a design without a thermal output on a label
  printer: the header's Print, the Print menu's current label, Direct print,
  Review's Print batch and the Cloud printers dialog are disabled with the
  reason, and the direct, local service and cloud routes refuse it before they
  journal or send (`assertThermalOutput`, decision 21); Batch printing…, Label
  sheet… and the exports stay. The status line says what the editor cannot
  show yet. The copy stores the bytes the engine worker checked, never the
  file's slices, which Chromium's private windows keep in IndexedDB as
  references to the file (E3-23 task 1 amended); the first page's are kept the
  same way at the open, in calls of 8 MiB, and a slice the page checks keeps
  the bytes it read. A blob that no longer reads (Chromium says
  `NotReadableError` and Firefox `AbortError`, both at its first byte), or no
  longer reads in full after a failed commit, is `file.changed` and leaves the
  page storing blobs; where every blob it tried reads, the write tries once
  more with copies of those, and a commit refused for its quota, or that tried
  none, is not read or tried again. The reads of a picked file's bytes (the
  package reader's source in the engine worker, `readStudioFile`'s and a
  save's, `fileFingerprint`'s, the package writer's, and `ResourceData`'s
  check and reads of a file's slice) give Firefox's `AbortError` as a
  `NotReadableError` (`readFileBytes`, `/core`), so a changed file says
  `file.changed` in every browser; only the save picker's and a writable's
  `AbortError` are a save cancelled (`SaveCancelledError`), which says
  nothing. A save takes the fingerprint of what it writes before the write,
  links the file before the browser's storage answers, and, over the package's
  own file, stops the copy and opens the package again from the saved file
  before the design is stored, so that neither reads the file it replaced. A
  storage failure says "Saved. Autosave unavailable: {message}". Measured in
  Chromium under a load average of 67 to 109, as the PSS of the browser's
  processes over the idle editor, the previous build's in brackets: a 36 MB
  package whose three images are on the first page opens in 0.3 to 1.3 s and
  is copied by 0.8 to 1.3 s, at a peak of +273 to +280 MiB (+115 to +240); a
  300 MB package with 24 of its 25 images on a second page is copied by 6.8 s
  in a private context and 19.1 s in a profile on disk (7.5 and 6.3 s), at a
  peak of +765 and +456 MiB (+275 and +135), settling at +765 and +117 MiB
  (+226 and +111). A private window keeps the copies in memory, so its memory
  grows with the package; no limit is set. The page's blobs are let go only
  after a save or a removal (`collectBlobs`): a private window that opens
  three packages in turn keeps the blobs of all three until then, as the
  design replaced still names them in its autosave. **Export JSON** is
  **Export flat JSON**. `serializeDocument`, `parseDocument`,
  `parseDocumentStrict` and `storedDocuments` are v6; the v5 forms are in
  `formats/v5-file.ts` for the tests and tools that read v5 until E3-25, and
  `outputDocument` is in `engine/output-document.ts`. Drive stays flat-only
  (v6, 8 MiB) until E3-28. The four known files are their converted goldens
  (`known-files.test.ts`), and CI runs `check:v6-corpus` in place of
  `check:v5-corpus`. E3-24: the database opens at version 3, whose upgrade
  clears `documents`, `autosaves`, `templates`, `recent`, `blobs` and the
  `makersbrain.sheets.layout` key, keeps the rest, and writes the
  `format-switch` marker; Home shows the notice once at the next start of the
  editor (`format-switch.spec.ts`). Nothing is migrated, converted or
  exported: the owner said no file needs migrating, so the clear runs at the
  first start of the v6 build. Once this is on Pages, reverting it gives the
  old build a version-3 database it cannot open, so the only way out is
  forward. Show cut line and a v5 file's orientation are no longer kept.
  E3-06's mb-studio half (local-api and cloud through `projectForPrint`,
  `v4-downgrade.ts`) is still not on main, and E3-25 needs it. Contracts
  freeze with this PR (task 10), #153, merged as `15ae40dc`; the
  mb-studio-sdk change to `VERSIONING.md` is mb-studio-sdk #55, merged as
  `1a219ba` on 2026-12-30. After it
  (`fix/e3-23-save-order`): a save or an autosave that starts while an earlier
  save opens the package again from the file it wrote waits for that, an
  autosave that a save over the file interrupted tries once more, from the
  saved file, a replaced design's autosave says nothing in the status line,
  and a write the browser stops without the user (Chromium's `createWritable`
  without its swap copy, its `close` blocked by Safe Browsing or a security
  policy) says E7-14's "Stopped. Nothing was written." (`SaveStoppedError`),
  the save picker's cancel alone saying nothing. After #155, #158: a save
  raises its wait before the writable is created
  (`SaveDocumentOptions.beforeWrite`), not once the file is saved; the wait
  is the open design's, so another design replacing it releases that
  design's autosaves and the new design's saves never wait for it; a save
  that waited when another design replaced its own stores that design once
  the earlier save has opened the package again, or given up, and writes,
  asks and says nothing, and a replaced design's save that fails is stored
  too, saying and asking nothing; a package that has not opened again within
  a minute (`REOPEN_LIMIT_MS`) is a reopen that failed, said as
  `file.changed`, one that opens after it is kept while the save still has
  the link (the save then says "Saved", and the design is autosaved again)
  and let go otherwise; and the tests cover an autosave tried again for a
  read error alone, and a later save's wait outliving an earlier save's.
  Limits: the blobs of a replaced design still wait for the next save or
  removal; after a reopen that failed, the design stored keeps only the
  resources the background copy had stored (1 of 9 in the review's probe of
  a 97 MiB package), the others opening as missing, and a storage that fails
  there is not said, the reopen's error standing; a package that opens just
  after the limit while a later save of the same design writes still meets
  that save, which then may say "Saved. Autosave unavailable: …" until the
  next save; the wait now also covers the write, which no limit ends, so a
  write that never ends holds back its own design's saves and autosaves (not
  the next design's); and the read that tells whether an Upload's old file
  still reads has no limit either.
- 2026-12-29 — E3-44 is done in mb-studio: the preview is called Proof (U6,
  group 2, decision 5). The status bar's rendering mode reads Design or Proof,
  titled "Show the output's proof", or "Choose a printer to show the proof"
  without an engine; the PWA's File menu entry is Proof and its status "Proof:
  {w} × {h} dots"; the proof's canvas is "Proof of {profile name}", the profile
  `outputProfile` gives `render` (the default profile until E3-23 opens v6
  designs and E7-11 shows the active output), drawn through E3-21's
  `renderPage`; "Proof unavailable" and "Choose a printer to show its proof."
  replace the old texts, and E3-21's "Preview not available yet" for
  `render.unsupported` stays, as the story gives it no copy. The mode's values
  stay `svg` and `thermal`, since `Canvas` takes them as a public prop. While
  Proof shows, so that an edit never lands on a proof, `EditorStore` holds every
  edit back: `LabelEditor` gives `holdEdits` a test of Proof shown and its new
  `active` prop, which the PWA sets false while Review shows so that Review's
  copy counts still change the records, read as `readOnly`; `execute`, `undo`
  and `redo` change nothing, `setTool` arms no tool, and `showRecord`, the one
  change left, chooses the record shown for the Records panel and sheet. The
  controls that edit are disabled (the undo and redo buttons, the edit items of
  Edit, Insert and Arrange and Label's Media & zones, Layers' edits and keys,
  the title, the records, Assets' inserts through `AssetChooser`'s
  `insertDisabled`, imported files, the rail's tools through `toolsDisabled`,
  and Properties in one `fieldset`), the selection bar is hidden, the shortcuts
  act only where they change no document (`changesNothing`: zoom, fit, rulers,
  measurements, select all, copy, `?`, Escape), a drag pans and neither draws
  nor selects, a click keeps the selection, an asset dropped on the page is not
  placed (`PageView`'s `readOnly`), choosing Proof puts the armed tool away, the
  PWA sets the media a printer reports in Proof once Design shows, unless
  another design has opened since, and its Drive inserts and Drive logo report
  nothing placed. In a working copy the PWA's editor stayed drawn under Review,
  `.design.working` outranking `.design[hidden]`, and its shortcuts acted there,
  a bug older than E3-44: `.design.working:not([hidden])` hides it.
  `proof.spec.ts` holds the criteria and the review's probe (Edit's Paste, the
  Undo button, Insert's Text and Pen, Layers' Alt+ArrowDown and F2, a dropped
  asset, a tool armed before Proof, another record chosen, which the proof
  shows, the Review copies changed with Proof left on, the imports, and the held
  printer media, set once Design shows and not on a design opened in between;
  `google-drive.spec.ts` the Drive logo); the E2-30 specs that nudged under the
  preview switch the printer model, and one more chooses ten records within the
  debounce for at most two renders. The visual baselines, which CI runs, pass
  within their 1% of pixels, still showing "SVG editor" and "Thermal preview"; a
  refresh can come later. Not run here: Firefox and WebKit, and
  `local-api-process.spec.ts` (no cargo in the web shell). `editor.spec.ts`'s
  asset drag test fails here on main too. E3-44 merges after E3-23's switch
  (shared criterion 2).
- 2026-12-29 — Two owner decisions on E4-11 (mb-studio-sdk #43), taken by
  an agent on the product owner's behalf (E4 decisions 19 and 20). A story
  that mixes the bitmap face with an outline face is a new story, E4-51,
  after E4-11 and E4-12 and before E4-17: parley lays it out, each bitmap
  character a whole cell on whole dots, and E4-22 re-baselines the
  corpus's three such stories under `outline-text`. From E4-37 the canvas
  draws text in the bitmap face as its 8 × 8 dots, as it prints, instead of
  a browser font. A profile without a dpi lays the face out at the dpi the
  canvas shows it at: the default profile's, else the first thermal
  profile's, else 300. The scene applies it and no longer refuses such a
  page (`scene.bitmap_no_dpi` goes), and `renderPage`'s dpi no longer lays
  the face out again. No fixture, golden or thermal record changes now.
- 2026-12-29 — E4-12 is done in mb-studio-sdk (MakersBrain/mb-studio-sdk#42,
  `816e8a3`): with `text-layout`, the scene draws each text frame as glyph
  runs from E4-10's layout (face hash, size, glyph ids and origins in
  micrometres, cluster text for ToUnicode), in its swatch colour, slanted by
  213/1000 when set italic in an upright face, underlined from the face's
  `post` table, and clips every frame but `auto-height` to its box (decision
  16); an `auto-height` frame turns about the centre of its box as the
  document gives it. `scene::GlyphOutlines` gives every backend the same
  outlines through read-fonts 0.47, already in the tree.
  `fixtures/scene/frames/` records E4-10's frames page. No backend draws the
  scene yet: nothing changes for users. Left open: stories with bitmap runs
  report `layout.bitmap_pending` until E4-11 lays out a frame all in the
  bitmap face and E4-51 one that mixes it with an outline face (decision
  19); the `text` golden's run in its document italic face is drawn
  unslanted where v5 slants it (E4-22's re-baseline); E4-09's tab-width,
  carriage-return and absent-lineHeight follow-ups.
- 2026-12-29 — mb-studio-sdk's schema describes how a gradient and a
  pattern lie in their element (MakersBrain/mb-studio-sdk#44, `5019442`),
  the follow-up to #41 that E4 decision 18 asked for. `$defs/paint` and
  `studio-v6.md` give both readings of `angle` (CSS's in the element's box
  for every type but `path`, and a page's bleed box for its background;
  SVG's `objectBoundingBox` vector in the box a path's geometry spans), the
  radial gradient as a circle to the farthest corner or a path's inscribed
  ellipse, straight-alpha mixing between stops (decision 17), the canvas's
  tiles for `dots`, `diagonal` and `grid`, and a pattern's `scale` drawn
  from 500 to 20000 permille, the schema's bounds unchanged. Only doc
  comments of the generated Rust types change; no document, fixture,
  golden or thermal record does. The frame layout's module doc gains
  decision 16's condition on a line height of 1000 or more.
- 2026-12-29 — Two more owner decisions on E4-11 (mb-studio-sdk #43),
  taken by an agent on the product owner's behalf (E4 decisions 21 and
  22). A line feed in text in the bitmap face without runs starts a
  paragraph, as on the canvas, in styled text and in outline text, where v5
  prints it as an empty cell or a space: E4-51 lays it out so, each
  paragraph by v5's rules; E4-22 lists the cause `bitmap-line-feed`, which
  adds no record (no corpus document or record value has such a line
  feed); E4-35 prints such frames line by line through the agent and the
  cloud; E4-11 keeps v5's rule. A text frame with an inset is clipped at
  its box, not its content box, in the bitmap face as in outline faces:
  E4-11's `BitmapText::clip` becomes the frame's box on dots, which changes
  nothing in print, since the projection refuses an inset. No fixture,
  golden or thermal record changes. Section 9 records decision 21 as an
  amendment of the bitmap face's byte identity (3.2).
- 2026-12-29 — E4-14 is done in mb-studio-sdk (MakersBrain/mb-studio-sdk#45,
  `315bf39`): the Studio module exports `measureText`, which lays out one
  text frame's `TextFrameRequest` with E4-10's `layout_frame`, in a text
  engine the module instance keeps, with fonts from `putResource`, and
  returns `TextMetrics` with each line's pieces (UTF-16 range, x, width,
  run, word spacing, soft-hyphen character, `missing`, and `control` for a
  run of control characters), the filled `story` when there is a record,
  and, with `table: true`, the editor's table of the kept lines and their
  clusters, with the layouts the call made and those it took from the
  engine's cache. Four codes follow `render.unsupported`: 52
  `layout.font_unreadable`, 53 `layout.font_too_large`, 54
  `layout.out_of_range`, 55 `layout.bitmap_pending`. At 4x in Chromium the
  keystroke p95 is 2.20 ms (3.43 ms on a loaded machine) and the
  shrink-to-fit search p95 1.07 ms (2.22 ms loaded), so decision 15's probe
  is not needed. Against `5019442` the Studio module grows from 3,459,042
  to 4,808,215 bytes raw and from 978,636 to 1,386,892 brotli, as it now
  carries the text layout; the PDF module is 3,496,554 and 1,329,039.
  Nothing changes for users. Left open: E4-15 re-pins mb-studio
  (`STUDIO_ERROR_CODES`, and `engine.ts`'s `pieces`, `story?`, `scale?` and
  `table?`); the table's wire form went to decision 23.
- 2026-12-29 — Owner decision on E4-14 (mb-studio-sdk #45, merged as
  315bf39), taken by an agent on the product owner's behalf (E4 decision
  23): the clusters of `measureText`'s editor table cross as one
  `Float64Array` beside the JSON, six numbers a cluster, rather than as
  JSON objects or a JSON array of numbers; `measureText` returns `{
  metrics, clusters }`, and the table's lines, `layouts` and `cached` stay
  in the JSON. On S2's keystroke frame at 4x the table then adds about
  0.2 ms at the median instead of 1.0 to 1.8 ms, and 4 KB of JSON and a
  32 KB array instead of 55 KB of JSON; in a story of eight such
  paragraphs, about 1 ms instead of 10. A small E4-14 follow-up PR in
  mb-studio-sdk makes the change before E4-15 types it
  (`TextTable.clusters: Float64Array`); E4-41 builds its helpers on it
  and has no engine task left. The table covers every line the frame
  keeps. No layout, fixture value, golden or thermal record changes.
  Nothing changes for users.
- 2026-12-29 — E4-11 is done in mb-studio-sdk (MakersBrain/mb-studio-sdk#43,
  `3fc2967`), with decisions 19 to 22: text in the built-in bitmap face is
  laid out as v5 lays it out, in whole dots, by `src/bitmap.rs`, which v5's
  renderer now calls and the scene and `layout_frame` share; v5's output
  does not change. The scene draws a frame whose every run is in the face
  as `BitmapText` cells (with `slant`, `rules`, `clip` and `rectangles()`
  for the backends), clipped at the frame's box on dots (decision 22), and
  every such frame of the 14 goldens that have one matches v5's dots;
  `layout_frame` gives its lines at the new `FrameContext::dpi`. A profile
  without a dpi lays the face out at the default profile's dpi, else the
  first thermal profile's, else 300, in a scene that keeps no dpi of its
  own (decision 20); `scene.bitmap_no_dpi` is gone, and
  `layout.bitmap_no_dpi` stays as the layout's guard, which `measureText`
  maps to `document.invalid` at `/dpi`. A line feed in text without runs
  keeps v5's rule until E4-51 (decision 21). The Studio module is 22,821
  bytes raw and 7,755 brotli over `315bf39` (4,831,036 and 1,394,647); the
  PDF module is unchanged. Nothing changes for users. Left open: a story
  that mixes the face with an outline face (`text`'s `runs` and
  `runs-shared-face`, `resources`' `shared-face`) stays
  `layout.bitmap_pending` for E4-51; the record and PDF criteria moved to
  E4-17 and E4-23; the bitmap pieces of decision 19 come in an E4-14
  follow-up.
- 2026-12-29 — E4-13 is done in mb-studio-sdk (MakersBrain/mb-studio-sdk#46,
  `d1a2b44`): the scene sets path text along its path element, glyphs
  within 1 µm and 0.01° of their tangent point and of Chromium 156's
  `textPath` (`fixtures/scene/text-path/`); bitmap-face path text stays
  straight (T8); `Glyph.rotation` and `scene::path_length` are added and
  `scene.text_path_pending` removed; the corpus `text` element 9, all in
  the bitmap face, is drawn straight by E4-11's arm as one `BitmapText`
  clipped to its box on dots (decision 22). No thermal record or golden
  changes; the PDF module is byte for byte main's and the Studio module
  differs by one byte (a panic location's line number); nothing changes
  for users. The browser
  criterion waits for E4-18 and E4-37, with the comparison recorded in the
  fixture README. Left open: `measureText` lays a frame with `path` out by
  `layout_on_path` along `scene::path_length(path)`, on one line, its
  `overflows` the layout's, once E4-13 and E4-14 have both landed (an
  E4-14 follow-up, which also drops `docs/engine-api.md`'s "A frame on a
  path is laid out in its box until story E4-13").
- 2026-12-29 — E4-14's follow-up for decision 23 is done in mb-studio-sdk
  (MakersBrain/mb-studio-sdk#48, `41fcb6a`): `measureText` returns `{
  metrics, clusters? }`: `metrics` is the `TextMetrics` JSON, whose table no
  longer holds clusters, and with `table: true` the clusters come as one
  `Float64Array` of six numbers per cluster (start, end, line, x, advance,
  flags). Without the table it returns `{ metrics }`, no longer a string. A
  bitmap story's table uses the same array. With the table, a keystroke's
  call took 2.64 to 2.70 ms at the p95 at 4x on a quiet machine, 0.13 to
  0.15 ms over the call without it. Nothing changes for users. E4-15 pins
  the types.
- 2026-12-29 — E4-14's follow-up for decision 19 is done in mb-studio-sdk
  (MakersBrain/mb-studio-sdk#49, `50989da`): `measureText`'s pieces in the
  bitmap face carry `bitmap` (dot, scale, advance, slant, underline, and x,
  baseline, first and count in whole dots), and their cells' rows cross as
  a `Uint8Array` beside the JSON (`MeasuredText.cells`), each cluster's 8
  rows or none; `BitmapCells` gained `dpi`. A test holds the 32 corpus
  frames in the face to the scene's `BitmapText::rectangles`. The table
  now covers the right-to-left and missing flags, and #47's CHANGELOG names
  its base. Nothing changes for users. Left open: the 3 mixed stories
  (`text`'s `runs` and `runs-shared-face`, `resources`' `shared-face`) wait
  for E4-51; E4-15 types `TextPiece.bitmap` and passes decision 20's dpi.
- 2026-12-29 — E4-23 is done in mb-studio-sdk (MakersBrain/mb-studio-sdk#50,
  `a577589`). `mb-studio-render`'s `backend::pdf` (with `model`, `v5`,
  `pdf`) writes each page scene as one vector PDF page with krilla:
  physical size, media and bleed boxes at the bleed, trim box at the page.
  Each element group is composited once at its alpha. Shapes, dashes,
  shadings, tiling patterns and clips are drawn, a union of clips as a soft
  mask. Images are embedded once per hash (JPEG passed through, PNG
  lossless) and clipped to their crop. Bitmap text is its dots' outline
  1/128 dot inside, so poppler without anti-aliasing at the thermal dpi
  gives v5's dots (decision 19). Glyph runs are outlines until E4-24 and
  spot colours process until E4-26. Output is deterministic (no date unless
  given, id from content), with no `/ViewerPreferences`. `write_pdf` and
  `PdfWriter` return internal `pdf.*` codes for E4-28. `tests/pdf_pages.rs`
  checks all 25 corpus pages with qpdf, pdfinfo, pdfimages and poppler
  against a test-only SVG and resvg render of the scene, and the review
  added per-element and later-period gradient checks, bitmap outline and
  pitch unit tests, a long-label pitch test and crop target tests. No
  fixture or golden moves; the PDF module is byte-identical and the Studio
  module grows by 352 bytes. Nothing changes for users until E4-28 exports
  through it. Left open: E4-18's render replaces the test reference;
  `tests/separations.rs` keeps E4-02's writer until E4-26 moves it to this
  backend; PrintScaling waits on E6a-01 and needs a krilla fork change;
  E4-28 chooses between refusing pages past 14,400 pt (`pdf.page_size`)
  and writing `/UserUnit`; the human-readable line of a barcode in a scene
  without a dpi still drops digits on main, in PDFs too.
- 2026-12-29 — E4-29 is done in mb-studio-sdk (MakersBrain/mb-studio-sdk#52,
  `b10eca5`): `backend::svg` writes a page's scene as one SVG sized in
  millimetres, as editable vectors, gradients and patterns in
  `userSpaceOnUse` units at the scene's points, each element's group at its
  alpha as `<g opacity>`, images as data URLs through a nested viewport over
  their crop, a placed SVG as the scene's items, bitmap text as its dots and
  glyph runs as outlines until E4-30, with the `data-mb` markers of today's
  export on each code; it needs no fork and ships in the crate archive.
  `exportDocument` writes `svg`, one page of one record, from the scene in
  the Studio module (`export.unsupported` stays for `cut`, and for `svg` in
  the PDF module). resvg's render of every corpus page and the sampler's
  two is held to poppler's render of the PDF backend's page, standing in
  for E4-18, within E4-23's tolerance; today's reader reads each code's
  group back; no SVG holds a script, an outside reference or a placed SVG's
  markup; each image is clipped to its box by a `<g>` as well, which
  Inkscape 1.4 needs, a union with an even-odd path is a mask, which
  librsvg needs, every id carries the page's own prefix, and a round trim
  is not clipped (the bleed shows, as in the PDF). An optional check holds
  Inkscape 1.4.4's renders to poppler's where Inkscape is installed. The
  Studio module goes from 4,837,151 to 5,028,588 bytes raw and from
  1,397,974 to 1,460,590 brotli (CI); the PDF module is unchanged. Nothing
  changes for users: Export SVG stays `formats/svg-export.ts` until E4-31.
  Its amendments are in the stories: E4-29 (alpha on the element's group,
  the PDF backend as E4-18's stand-in, criterion 2 read code by code), E5-15
  (read each `data-mb` group, and a barcode's drawn line and a fitted QR
  code's white square) and E4-31 (a round page no longer clipped to its
  trim; E4-31 depends on E5-15's reader change or carries it).
- 2026-12-29 — Owner decision on E4-24 (mb-studio-sdk #53, open), taken by
  an agent on the product owner's behalf (E4 decision 24): E4-24's
  `pdftotext` criterion covers text in outline faces. Text in the built-in
  bitmap face, a barcode's human-readable line included, is drawn in a
  vector PDF as rectangles of dots and gives no text. A new story, E4-52,
  lays invisible text (render mode 3, with ToUnicode) over the dots so that
  it can be searched, selected and copied; it is built after E4-28 in track
  D, gates nothing, and moves to 1.1 if E4 closes first. Until it lands,
  E4-46's guide says that such text cannot be searched or copied in a PDF.
  A thermal PDF stays one image per page, with no text in any face. No
  fixture, golden or thermal record changes.
- 2026-12-29 — E4-51 is done in mb-studio-sdk (MakersBrain/mb-studio-sdk#51,
  `2128957`), with decision 21's task 6 and decision 22's clip: text that
  mixes the bitmap face with an outline face is laid out and drawn as one
  parley paragraph, at the frame's dpi. Each run in the face becomes inline
  boxes of whole cells by E4-11's rules, cut at the break opportunities
  parley's own analysis finds, so each bitmap character prints v5's cell on
  whole dots and is a cluster of its own; outline glyphs keep parley's x
  and move with the rounded baseline by under half a dot, and a line's
  clusters tile it. Bitmap text beside right-to-left text reads left to
  right between U+200E marks, a bitmap word wider than the frame breaks
  between its cells, and the white space ending a line's last box hangs.
  The scene draws such a frame as glyph runs and `BitmapText` in the order
  of each line, the cells clipped to the frame's box on dots; the three
  converted mixed stories build without a pending entry, and with E4-29
  merged a mixed frame exports to SVG. A line feed now starts a paragraph
  in bitmap text without runs (decision 21); text without a line feed keeps
  v5's dots in every overflow mode. `layout.bitmap_pending` is gone from the
  SDK's error codes (index 55 unused). Against main at `b10eca5` the
  Studio module grows from 5,028,169 to 5,063,651 bytes raw and from
  1,461,728 to 1,473,381 brotli, more than against #50, since #52's SVG
  export brings the scene's code for a mixed frame into the module; the
  PDF module shrinks by 105 bytes raw and 1,131 brotli. Nothing changes
  for users until mb-studio pins this release. Left open:
  E4-22's `bitmap-line-feed` cause, E4-35's agent route for line feeds,
  E4-37's canvas drawing of mixed pieces, the story's limits (a justified
  line does not stretch the spaces in the face; a form feed or U+2028 in a
  run in the face is a cell; in a paragraph with right-to-left text a
  U+200E of the text's own has a break opportunity before it, and the
  white space ending a line's last box does not hang), and `measureText`'s
  per-run request cost, shared with outline stories (about 1 ms natively
  for 800 runs).
- 2026-12-29 — mb-printer-cli's Studio SDK pin moves from 040947a to
  933582d (MakersBrain/mb-printer-cli#13, `6cdf259`), the merge of
  mb-studio-sdk #54 that mb-studio pins too (#154), so every Code 39 the
  CLI prints, previews or exports starts and stops with `*` and scans.
  5 of its 108 plan records move, all `elements.thermal-input.json` (m03
  with `--fit`, and pm241 and ql-1100 with defaults and with `--fit`), and
  only through the Code 39's start and stop characters; Code 39 data that
  holds `*` is now refused. The same move takes mb-studio-sdk #47, which
  prints a rotated element whole and moves no record; the CLI's CHANGELOG
  names both. `Cargo.lock` is unchanged, and the printer SDK pin stays at
  its v0.2.0 release. A release tag is the owner's.
- 2026-12-30 — E3-23's task 10 is done in mb-studio-sdk
  (MakersBrain/mb-studio-sdk#55, `1a219ba`): `VERSIONING.md` says the
  Studio document v6 schema, the `.mbs` package contract, the output
  profile and their fixtures follow the same rules as the other public
  contracts, since E3-23 made v6 the format the editor saves and opens:
  while the version is 0.x a breaking change raises the minor version, and
  from 1.0.0 on it needs a major version. Docs only.
- 2026-12-30 — E4-24's SDK half is done in mb-studio-sdk
  (MakersBrain/mb-studio-sdk#53, merged as `b9c6986` after four rounds of
  review): the PDF backend writes glyph runs as text in subset fonts with
  `ToUnicode` (selectable, searchable), each font once per document; it
  draws a font whose `fsType` forbids embedding as outlines with the notice
  `export.font_outlined`, and a font krilla cannot read or subset as
  outlines with the notice `export.font_unembeddable`, "Text in {font} was
  turned into shapes, because the font could not be embedded." Malformed
  fonts of the kinds its gates recognise are drawn as outlines with
  `export.font_unembeddable` before krilla reads them. A fuzz test of the
  export over changed faces is committed. Some malformed fonts still panic
  the export; that is an E4-28 blocker, recorded in E4-28's story:
  MakersBrain forks that return an error in place of the panic, the host
  recovering when the engine traps, and a larger release-build fuzz job,
  before the PDF export goes through the backend. `exportDocument` returns
  `{ bytes, notices }`, and `fixtures/engine-errors.json` lists the notice
  codes apart from the error codes, under `noticeCodes`. In the SDK's CI the
  Studio module is 5,065,487 bytes raw and 1,473,906 brotli at `b9c6986`;
  the PDF module, 3,496,935 and 1,329,026, does not change. Text in the
  bitmap face gives no PDF text until E4-52 (decision 24). The export's
  notices stay empty until E4-28 writes PDFs with the backend. Its
  amendments are in the stories: E4-24 (the usage bits, the result and the
  second notice), E4-28 (the blocker, and the notices it returns) and shared
  criterion 4 (`noticeCodes` and `STUDIO_NOTICE_CODES`).
- 2026-12-30 — E4-24's mb-studio half is in mb-studio (#157, merged as
  `f55f385`), with the Studio SDK pinned at `b9c6986`
  (from `933582d`), which also brings #52 (E4-29's SVG pages), #51 (E4-51's
  mixed frames) and #55 (`VERSIONING.md`). `Engine.export` returns an
  `ExportedFile`, `{ bytes, notices }`, its notices checked as
  `EngineError`s; the printer SDK adapter's `exportPdf` and
  `exportSheetPdf`, and `exportBatchPdf`, return the same, with the notices
  of a sheet's runs or a batch's chunks in order, each code and family once;
  `exportPng` keeps its bytes, since a PNG has no notices.
  `EngineErrorDetails` gains `font`, at most 128 code points, which only a
  notice holds; `engineErrorMessage` fills `{font}`; `STUDIO_NOTICE_CODES`
  lists `export.font_outlined` and `export.font_unembeddable` apart from
  `STUDIO_ERROR_CODES`, which loses `layout.bitmap_pending` (55 codes). The
  schema is the same, so the generated types change only by the commit they
  name, and the package reference only by its pin. Task 4: after a PDF
  export from the File menu or the batch, sheet and La Poste panels, the
  editor shows each notice once, one line each, above the status line, until
  the status changes or the next export starts; the Google Sheets review
  shows them under its PDF message; both through the new `ExportNotices`
  component and `libraryText` or `tr`, with the story's English as both
  arguments. The engine gives no notice until E4-28, so
  `export-notices.spec.ts` adds notices to the app's export. Every PDF and
  PNG export keeps its bytes, and the thermal output does not change:
  `thermal-plan/records.json` and `engine-print.json` are the same at both
  pins, so no record the printer side checks moves,
  `print-through-pages.test.ts` passes, and the printer SDK pin stays
  `53b838f`. `engine-v6-outputs.test.ts` holds each export of
  `engine-outputs.json` to its bytes and its notices (none), the three new
  SVG exports included, and refuses only `cut`. The editor writes SVG with
  `formats/svg-export.ts` until E4-31. The Studio module is 228,086 bytes
  raw and 75,756 brotli larger than at `933582d` (SDK CI: 4,837,401 and
  1,398,150 then); the PDF module is 104 bytes smaller raw and 403 larger
  brotli. Nothing changes for users until E4-28 routes PDF export through
  the backend. Not run here: Firefox and WebKit, left to CI; no visual
  baseline moves.
- 2026-12-31 — E4-24's last SDK follow-ups are done in mb-studio-sdk
  (MakersBrain/mb-studio-sdk#56, merged as `fba444f`): the PDF backend
  draws a face with malformed colour bitmap strike sizes as outlines with
  `export.font_unembeddable` before krilla draws it, where it used to stop
  the export, and a test holds a face whose first page draws the glyph at
  its glyph count as outlines. Some malformed CFF and CFF2 fonts still panic
  krilla's subsetter, and colour bitmap tables malformed otherwise may still
  panic krilla: E4-28's blocker, amended to say so. Neither wasm module
  changes, since neither reaches the PDF backend yet. No pin is needed for
  it; nothing changes for users until mb-studio pins it and E4-28 routes PDF
  export through the backend.
