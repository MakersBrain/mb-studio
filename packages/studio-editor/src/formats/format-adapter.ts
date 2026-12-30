// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The format adapter contract of the universal editor plan (5.2, story E1-10): one adapter per file format, found
 * through one `FormatRegistry` by the File menu, drag and drop, Drive "Open with", the Assets chooser and the Sheets
 * handoff. Types only, written against the generated v6 types. `@makersbrain/studio-editor/formats` exports them since
 * story E5-06, with the registry that implements `FormatRegistry` (`createFormatRegistry`, `registry.ts`); the
 * adapters come one at a time, as E5's later stories move today's paths into them.
 *
 * - `open` turns a file into a whole document: its structure and its resources as blobs by hash (plan 3.7), which
 *   persistence stores and the editor sends once to `Engine.putResource`. Not the document alone, as plan 5.2 first
 *   wrote it (Appendix D, P7, of docs/stories/e1-v6-schema.md).
 * - `import` turns a file into content placed on the current page, in the shape `Engine.importPdf` returns. The font
 *   adapter's `import` adds faces instead, and places nothing.
 * - `export` writes a document as one file. Several files, such as one SVG per page, come as one zip. It takes the
 *   document and its blobs, the same pair `open` returns, because the native formats and SVG write the resources'
 *   bytes themselves: a flat file inlines each as `dataBase64` (rule 7 of mb-studio-sdk's `schema/studio-v6.md`), a
 *   package stores `resources/<sha256>` (P15 of `schema/studio-package.md`), and `exportSvg` inlines them today
 *   (`formats/svg-export.ts:133`). The engine has no way to read a resource back. A parameter, not a reader on the
 *   context, because a map of `Blob`s is structured-cloneable and so reaches a worker adapter as is, and a `Blob`
 *   from IndexedDB is a handle that is read only when an adapter asks for its bytes.
 * - `fidelity` says how a file's content arrives, and is shown to the user before an import. An adapter that opens
 *   or imports content must declare it; the font adapter and an adapter that only exports cannot (`FormatAdapter`
 *   is the union of the three kinds). A content adapter also declares the copy of the import notice (`notice`, story
 *   E5-25), which `import-notice.ts` decides on and `ui/components/ImportNotice.svelte` shows.
 * - An adapter that exports also declares what the export dialog of E7-13a and E7-13b draws (E5-06): its `label`,
 *   `description` and `badge`, its options in the subset of `options-schema.ts`, the output profile kinds it takes
 *   settings from, and how a profile sets its options and its options a profile (`optionsFromProfile`,
 *   `exportProfile`, `baseProfile`). `Fidelity` describes how a file is read, so an export declares none.
 * - Every method rejects with an `EngineError` (engine/engine.ts), so a format error crosses a worker as the
 *   engine's do; the package reader uses the `package.*` codes of mb-studio-sdk's `schema/studio-package.md`.
 *
 * Today's paths and the adapter id that takes each over, checked on the E0 layout. `App.svelte` is
 * `apps/pwa/src/App.svelte`; `google-drive/` and `google-sheets/` are in `apps/pwa/src/integrations/`; any other path
 * not starting with `apps/` is in `packages/studio-editor/src/`.
 *
 * - `mbs-json` (flat `.mbs.json`, `editable`, open and export): the v6 flat file reader and writer
 *   (`readFlatFile` and `writeFlatFile`, `formats/flat-file.ts`, story E3-16), which the editor opens and saves
 *   through since story E3-23 (`readStudioFile` and `writeStudioFile`, `formats/studio-file.ts`), and the paths built
 *   on them in `formats/files.ts`: `serializeDocument`, `parseDocument`, `parseDocumentStrict`, `openDocument` and
 *   `saveDocument`.
 * - `mbs` (the zip package of plan 5.1 and E1-07, `editable`, open and export): the package reader and writer in the
 *   engine worker (`engine/package-host.ts`, stories E3-17 and E3-18), which the same paths of
 *   `formats/studio-file.ts` and `formats/files.ts` open and save through since story E3-23.
 * - `image` (`placed`, import): `importAsset` (`formats/imports.ts:78`) for PNG, JPEG, WebP, GIF, BMP and AVIF.
 *   Today it re-encodes every raster type but PNG and JPEG as PNG (`:114-117`); plan 5.2 keeps the original bytes.
 * - `svg` (`editable`, import and export): `importAsset`'s SVG branch (`formats/imports.ts:105-111`, with
 *   `importedSvgElementFromSvg` at `:267`), which reads `placed` when called with `preserveSvg`; `exportSvg`
 *   (`formats/svg-export.ts:17`), behind Export SVG (`App.svelte:398-406`).
 * - `font` (import): `importFont` (`formats/imports.ts:330`, with `fontMimeType` at `:318`).
 * - `png` (export only): Export PNG (`App.svelte:391-392`, `exportPng` at `engine/printer-sdk-adapter.ts:187`).
 * - `pdf` (`raster` today, `editable` in plan 5.2; import and export): Export PDF (`App.svelte:391-392`, `exportPdf`
 *   at `engine/printer-sdk-adapter.ts:191`); batch PDF (`exportBatchPdf`, `output/print/batch-pdf.ts:15`);
 *   `importFirstPdfPage` (`engine/printer-sdk-adapter.ts:356`), which `importAsset` calls for a PDF
 *   (`formats/imports.ts:97-104`).
 * - `laposte` (`raster`, open, `explicit`): `inspectLaPosteSheet` and `selectedDocuments`
 *   (`output/laposte/workflow.ts:13`, `:33`), one page per stamp. Its PDF download (`exportLaPostePdf`, `:40`) is a
 *   `pdf` export, and `printLaPoste` (`:43`) is output. La Poste is two steps today
 *   (`ui/components/LaPostePanel.svelte:28-43`): inspecting the sheet gives slots, with occupied flags and previews the
 *   user toggles; then the selected slots become documents, which are printed or exported and never replace the
 *   editor's document. Recommended for E5: the panel keeps the first step and the selection, calling
 *   `Engine.importLaPoste` for the stamps and their previews; it then calls this adapter's `open` with the format and
 *   the selected stamps (`settings: { format, stamps: [{ sourcePage, slot }] }`) and hands the result to the `pdf`
 *   export or the printer, never to the editor. Selecting by deleting pages would turn a checkbox into an editing step,
 *   and calling the engine alone would leave La Poste outside the registry.
 *
 * Paths the story did not list, which the code shows. They map to the ids above; no other adapter is needed:
 * - `mbs-json`: Export JSON and Export JSON with records (`App.svelte:305-317`); the PWA's open and save service
 *   (`apps/pwa/src/app/document-files.ts:18-19`), behind Upload and Home's Open a file; Drive's open and Open with,
 *   template and library reads (`google-drive/session.svelte.ts:181`, `:144`, `:222`), Drive save (`:270`) and the
 *   Drive library size check (`fits`, `google-drive/assets.ts:200-202`); the Sheets template file
 *   (`google-sheets/templates.ts:12`); templates from asset sources (`templateDocument`,
 *   `sources/asset-insert.ts:141`).
 * - `pdf` export: the sheet PDF (`exportSheetPdf`, `ui/components/SheetPanel.svelte:161-176`), with a `label-sheet`
 *   profile, and its print window (`openPdfInNewWindow`, `:198`), a `pdf` export that the system output then shows.
 * - `image`, `svg` and `font` import: the Drive logo, Drive assets and the Drive browser (`importAsset` and
 *   `importFont` in `google-drive/session.svelte.ts:376`, `asset-source.ts:129-134`, `assets.ts:256-280` and
 *   `DriveBrowser.svelte:76-77`), and the asset sources and placement in `sources/`.
 *
 * Not adapters:
 * - Data files (CSV, XLSX, SQLite, Parquet, JSON and Sheets) stay in the `data` layer and its `data/workers/`.
 * - Private asset collections (`.mb-assets`, `ui/components/AssetPanel.svelte:228-245`) and Drive link files
 *   (`.mb-link.json`, `google-drive/assets.ts:56`) are catalogues of the `sources` layer, not documents or content.
 * - The `.mb-assets` download (`ui/components/AssetImport.svelte:70`, `AssetPanel.svelte:239-244`) is the same
 *   catalogue, written.
 * - `exportPng` for printing (`output/print/current-label.ts:42`, `google-sheets/thermal.ts:59`, `:78`), with the
 *   `importAsset` that turns the rotated PNG back into a resource to print (`current-label.ts:53`), the data
 *   mapping preview (`exportSvg` in `ui/data/DataMapping.svelte:86`) and the print serialisations (`toSdkDocument` in
 *   `output/print/direct.ts:112`, `local-api.ts:330`, `cloud.ts:142`, `:186`) produce no file for the user: they
 *   become `Engine.renderPage` and `PrinterClient` calls of the output layer (plan 3.7).
 *
 * Bytes: an import's resources are `Uint8Array`, because they come out of the engine as bytes (`Engine.importPdf`)
 * and go straight to `Engine.putResource`; an open's and an export's resources are `Blob`s, which persistence stores
 * as is and an adapter reads only when it needs the bytes. An export returns its file as a `Blob` too (E5-06), so
 * that a package or a zip of pages is assembled from the resources' blobs without one large copy. `open` and
 * `import` take a `File`, which a reader can slice without reading it whole; an adapter with `openRange` (the `mbs`
 * package) also opens a `RangeSource`, so that a package in Drive is read in parts through E3's package reader.
 *
 * A `runsIn: 'worker'` adapter runs in a format worker of its own, which the host starts, behind a page-side stub
 * (`workerAdapter`, `worker-adapter.ts`, story E5-07) that forwards the call, the cancellation and the progress, as the
 * engine's envelope does: the engine object, the `AbortSignal` and the `onProgress` callback do not cross
 * `postMessage`. The worker calls the adapter with a `WorkerFormatContext`, which has no engine.
 */
import type {
  Engine,
  EngineCall,
  EngineError,
  ExportRequest,
  ImportedContent,
  ImportedResource,
} from '../engine/engine.js';
import type { Font, OutputProfile, Sha256, StudioDocument } from '../model/generated.js';
import type { OptionsSchema, OptionValue } from './options-schema.js';

/**
 * How a file's content arrives in the document, shown to the user before an import (plan 5.2).
 * - `editable`: as native elements, pages and paths the user edits, such as a `.mbs` file or an SVG's shapes.
 * - `placed`: the file kept whole as one resource, its original bytes shown by an image or SVG element.
 * - `raster`: the file drawn to pixels at a resolution, such as a PDF page today. Its vectors and text are lost.
 */
export type Fidelity = 'editable' | 'placed' | 'raster';

/** What an adapter is called with: the engine, and the page-side abort signal and progress callback of the call. */
export interface FormatContext extends EngineCall {
  /** The Studio engine, for validation, rendering, export and PDF import. Passed on as the engine call's options. */
  readonly engine: Engine;
}

/**
 * What a `runsIn: 'worker'` adapter is called with in its format worker (story E5-07): the call's abort signal and
 * progress callback, which its page-side stub forwards, and no engine. The engine runs in a worker of its own, one call
 * at a time (E2-25), so a format worker calling back into it would queue behind the previews: an adapter that needs
 * the engine runs on the page. A method written against this context is also a method of `FormatAdapter`.
 */
export type WorkerFormatContext = Omit<FormatContext, 'engine'>;

/** Options of `open` and `import`. */
export interface ReadOptions {
  /**
   * At most the adapter's `fidelity`: `placed` keeps an SVG whole (today's `preserveSvg`), `raster` draws a PDF page.
   * An adapter that cannot read at that fidelity rejects. Absent: the adapter's.
   */
  fidelity?: Fidelity;
  /** Resolution of a `raster` read. Absent: the adapter's default (300 for a PDF page today, `importAsset`). */
  dpi?: number;
  /** 1-based pages of a multi-page source. Absent: every page for `open`, the first page for `import`. */
  pages?: number[];
  /** The adapter's own settings, which its `readOptionsSchema` describes, such as the La Poste format and stamps. */
  settings?: Record<string, unknown>;
}

/** What `open` returns: the structure and its resources as blobs by hash (plan 3.7), not the document alone. */
export interface OpenResult {
  /**
   * The structure. It lists every resource and carries none of their bytes: a flat `.mbs.json` file's `dataBase64`
   * moves to `blobs`, so a document opened from either native format is the same value.
   */
  document: StudioDocument;
  /**
   * The bytes of every resource `document` lists, keyed by the SHA-256 the adapter checked them against. A `Blob`,
   * which persistence stores as is and a package reader may slice from a stored entry without copying it.
   */
  blobs: ReadonlyMap<Sha256, Blob>;
  /** How faithfully the file arrived: the adapter's `fidelity` or less. */
  fidelity: Fidelity;
  /** What the reader ignored without refusing the file, such as the package notices P16 to P18. */
  notices: EngineError[];
}

/** What a content adapter's `import` returns: the source's pages, to place on the current page. */
export interface ImportResult extends ImportedContent {
  /** How faithfully the content arrived: an SVG the editable subset cannot parse arrives `placed`. */
  fidelity: Fidelity;
  notices: EngineError[];
}

/** What the font adapter's `import` returns: faces to add to the document, and nothing placed on a page. */
export interface FontImportResult {
  /** One face per font file; a collection (`.ttc`) can hold several. Each `source.resource` is in `resources`. */
  fonts: Font[];
  resources: ImportedResource[];
  notices: EngineError[];
}

/**
 * A file read in parts: a `.mbs` package in Drive, which E3's package reader reads with range requests (E3-17,
 * E3-28). Its `size` and `read` are the reader's range source; its `name`, and its media type where it has one, are
 * matched as a `File`'s are. Only an adapter with `openRange` opens one.
 */
export interface RangeSource {
  readonly name: string;
  /** The media type, such as Drive's `mimeType`. Absent or empty: unknown, as a `File`'s empty `type`. */
  readonly type?: string;
  readonly size: number;
  /** `length` bytes from `offset`, fewer only at the end of the file. */
  read(offset: number, length: number): Promise<Uint8Array>;
}

/**
 * Options of `export`: what `Engine.export` takes, less the format, which is the adapter's. The native formats
 * ignore the profile, pages and copies, and store the records as the document's `data.records` (today's Export JSON
 * with records).
 *
 * `profile` names the output the settings come from (E5-06). For an adapter with a `baseProfile`, an absent
 * `profile`, one the document does not have, or one whose kind is not in the adapter's `acceptsOutputKinds` means
 * the `baseProfile`, never the document's default output: a PDF of a design whose only output is a thermal label is
 * not drawn with that mono 203 dpi profile. The registry makes the profile the export draws with
 * (`resolveExportProfile`) and gives it to the adapter as `AdapterExportOptions.outputProfile`.
 */
export interface ExportOptions extends Partial<Omit<ExportRequest, 'format'>> {
  /**
   * The adapter's own settings, which its `optionsSchema` describes and the export dialog collects. With an output
   * chosen, only the options the maker changed; with "This export only", every value the dialog shows (E7-13a).
   */
  settings?: Record<string, unknown>;
}

/** What the registry calls an adapter's `export` with: the caller's options and the profile the export draws with. */
export interface AdapterExportOptions extends ExportOptions {
  /**
   * The profile the export draws with, a copy the design never stores: the output `profile` names, or else the
   * adapter's `baseProfile`, with `settings` applied by the adapter's `exportProfile` (`resolveExportProfile`). The
   * adapter sends it to the engine; it never writes it into the document it exports. Absent for an adapter without a
   * `baseProfile`, such as the native formats, and when an adapter's `export` is called without the registry.
   */
  readonly outputProfile?: OutputProfile;
}

/** What `export` returns: one file. Several files come as one zip. */
export interface ExportResult {
  /** The suggested file name, such as `studioFileName`'s `Label.mbs.json` or `label.pdf`. */
  name: string;
  mediaType: string;
  /** The file, assembled from the resources' blobs without one large copy (E5-06). */
  blob: Blob;
  /**
   * What the format could not keep, such as what an SVG export leaves out, and the engine's notices of the file it
   * wrote, such as text drawn as shapes (`Engine.export`'s `notices`, story E4-24), which an adapter passes on as they
   * are.
   */
  notices: EngineError[];
}

/** An output profile kind (the v6 schema's `outputProfile.kind`). */
export type OutputKind = OutputProfile['kind'];

/** How the export dialog marks a format, shown as "Vector", "Image" or "Editable" (`EXPORT_BADGE_LABELS`). */
export type ExportBadge = 'vector' | 'image' | 'editable';

/** A profile value that no option of the adapter's schema can show, such as a thermal label's 203 dpi. */
export interface ProfileValue {
  /** The option it shows under: a property of the adapter's `optionsSchema`, such as `dpi`. */
  key: string;
  /** That option's title, such as "Resolution". */
  label: string;
  /** The value as the dialog shows it after "From {output}: ", such as "203 dpi", "Black and white" or "CMYK". */
  display: string;
}

/** What a profile implies for an export's options (`optionsFromProfile`). */
export interface ProfileOptions {
  /**
   * The value of each option the profile implies, by property of the adapter's `optionsSchema`. An option the
   * profile does not imply is absent, and the dialog shows its default; so is an option `profileValues` lists.
   */
  settings: Record<string, OptionValue>;
  /**
   * The profile values no option can show. Each stays with the profile: the adapter sends the engine nothing for it
   * unless the maker changes the option, and "This export only" does not carry it.
   */
  profileValues: ProfileValue[];
}

/**
 * Where an adapter runs: on the page; in a format worker of its own, which the host starts, behind the page-side stub
 * `workerAdapter` (story E5-07), never in the engine's worker, which runs one call at a time (Appendix C, P10, of
 * docs/stories/e5-registries.md); or as calls into the render module.
 */
export type FormatRuntime = 'main' | 'worker' | 'render-wasm';

/** What every adapter declares, whatever it reads or writes. */
export interface FormatAdapterInfo {
  /** Stable id, such as `mbs`, `mbs-json`, `image`, `svg`, `font`, `png`, `pdf` or `laposte`. */
  readonly id: string;
  /** Lower-case file name endings without the leading dot, longest first: `mbs.json` before `json`. */
  readonly extensions: readonly string[];
  readonly mimeTypes: readonly string[];
  /**
   * Whether the first bytes (at most 4,096) are this format, for a file whose name and media type do not settle it
   * (plan 3.7: chosen by extension and content).
   */
  sniff?(head: Uint8Array): boolean;
  /**
   * Chosen by id only, never by extension, media type or content: the La Poste adapter reads PDFs that the `pdf`
   * adapter also reads, and only the La Poste panel asks for it.
   */
  readonly explicit?: true;
  /** Describes `ExportOptions.settings`, and drives the export dialog: inside the subset of `options-schema.ts`. */
  readonly optionsSchema?: OptionsSchema;
  /** Describes `ReadOptions.settings`. */
  readonly readOptionsSchema?: unknown;
  readonly runsIn: FormatRuntime;
  /** Writes a document in this format. */
  export?: ExportMethod;

  // The export contract (E5-06), which the export dialog of E7-13a and E7-13b draws. The registry refuses an adapter
  // with `export` that lacks `label`, `description` or `badge`, and one that accepts output kinds without a
  // `baseProfile`.

  /** The format's name in the export dialog, such as "PDF". Required with `export`. */
  readonly label?: string;
  /** One line of at most 80 characters under the name, such as "Every page in one file. Prints at exact size." */
  readonly description?: string;
  /** Required with `export`. */
  readonly badge?: ExportBadge;
  /**
   * The output profile kinds whose settings the export takes, listed under "Settings from". Absent or empty: none,
   * as for the native formats and SVG, and the dialog hides "Settings from".
   */
  readonly acceptsOutputKinds?: readonly OutputKind[];
  /**
   * The profile "This export only" starts from, and the one an export draws with when its `profile` is absent or
   * not of an accepted kind. Absent for the native formats, which ignore the profile.
   */
  readonly baseProfile?: OutputProfile;
  /**
   * The option values a profile implies, and the profile values no option can show with their display values, so
   * the dialog shows "From {output}: {value}" without a mapping of its own. Absent: no option follows the profile,
   * and every option starts at its default.
   */
  optionsFromProfile?(profile: OutputProfile): ProfileOptions;
  /**
   * Applies the settings to `profile`, a copy the adapter may change or replace, and returns the profile the export
   * draws with, which the design never stores. A setting that is no profile field, such as the PDF's embedded
   * design or the SVG's text outlines, stays out of the profile and goes into the adapter's request. E7-14's preview
   * renders through the same step (`resolveExportProfile`), so the preview and the export cannot disagree. Absent:
   * the profile unchanged.
   */
  exportProfile?(profile: OutputProfile, settings: Readonly<Record<string, unknown>>): OutputProfile;
  /** True only where copies mean something, such as a PDF: the dialog shows Copies per record. */
  readonly takesCopies?: boolean;
}

/** Writes the document, with the bytes of the resources it lists (the pair `open` returns), as one file. */
export type ExportMethod = (
  document: StudioDocument,
  blobs: ReadonlyMap<Sha256, Blob>,
  options: AdapterExportOptions,
  context: FormatContext,
) => Promise<ExportResult>;
/** The file becomes a document: the editor's, except for `laposte`, whose document goes to output. */
export type OpenMethod = (file: File, options: ReadOptions, context: FormatContext) => Promise<OpenResult>;
/** A file read in parts becomes a document, as `OpenMethod`. */
export type OpenRangeMethod = (
  source: RangeSource,
  options: ReadOptions,
  context: FormatContext,
) => Promise<OpenResult>;
/** The file's content is placed on the current page. */
export type ImportMethod = (file: File, options: ReadOptions, context: FormatContext) => Promise<ImportResult>;

/** The list of the import notice a notice code is shown in: "Changes" or "Is left out". */
export type ImportNoticeSection = 'changes' | 'left-out';

/**
 * What the import notice of design review U6 shows for a content adapter (story E5-25), in English. Each format's
 * story writes its own lines, only for what its reader does, so the notice never promises more.
 */
export interface ImportNoticeCopy {
  /** One line under the badge, such as "Shapes and Inkscape layers become groups you can edit." */
  readonly summary: string;
  /**
   * The line under the badge when the file is placed on the page, where it differs from `summary`, such as an image's
   * "Placed on this page as an image." against "Opens as a new design with one page the size of the image." Absent:
   * `summary`. A read placed whole shows the notice's own line instead.
   */
  readonly placeSummary?: string;
  /** "Stays editable": what arrives as it was. */
  readonly keeps: readonly string[];
  /** "Changes": what arrives changed. */
  readonly changes: readonly string[];
  /** "Is left out": what never arrives. */
  readonly leavesOut: readonly string[];
  /**
   * Whether the editor may place the file on the page. False for a file that opens as a new design only (PDF and
   * PowerPoint, U6 decision 6): the editor then offers Open only. True, for an adapter whose fidelity is above
   * `placed` and that also opens the file (an SVG's tree), gives the choice "How to bring it in" in the editor.
   */
  readonly place: boolean;
  /**
   * The list each notice code the adapter returns is shown in. A code it does not list is shown under "Is left out",
   * because a notice is what the reader did not keep.
   */
  readonly codes: Readonly<Record<string, ImportNoticeSection>>;
}

/** What a content adapter declares besides its methods. */
export interface ContentAdapterInfo extends FormatAdapterInfo {
  /** The best fidelity the adapter reads at, shown before an import. */
  readonly fidelity: Fidelity;
  /** Opens a file read in parts, such as a package in Drive: only `mbs`, which also has `open`. */
  openRange?: OpenRangeMethod;
  /**
   * What the import notice says about the adapter (E5-25). Absent: the notice shows only what the read returned, its
   * badge and its notices, and the editor never offers the choice "How to bring it in".
   */
  readonly notice?: ImportNoticeCopy;
}
/** An adapter that opens or imports content, or both, and may also export. It must say how faithfully. */
export type ContentAdapter = ContentAdapterInfo &
  ({ open: OpenMethod; import?: ImportMethod } | { open?: OpenMethod; import: ImportMethod });

/**
 * The font adapter: its `import` adds faces. It places no content, so it has no fidelity and does not open. Its
 * `ReadOptions.settings` carry the family, weight and style a caller already knows, as `importFont`'s `details` do.
 */
export interface FontAdapter extends FormatAdapterInfo {
  readonly fidelity?: never;
  open?: never;
  openRange?: never;
  import(file: File, options: ReadOptions, context: FormatContext): Promise<FontImportResult>;
}

/** An adapter that only writes, such as `png`. */
export interface ExportAdapter extends FormatAdapterInfo {
  readonly fidelity?: never;
  open?: never;
  openRange?: never;
  import?: never;
  export: ExportMethod;
  readonly label: string;
  readonly description: string;
  readonly badge: ExportBadge;
}

/** A format adapter: one of the three kinds. */
export type FormatAdapter = ContentAdapter | FontAdapter | ExportAdapter;

/** An adapter of any kind that exports, with the names the export dialog shows, which the registry requires. */
export type ExportingAdapter = FormatAdapter & {
  export: ExportMethod;
  readonly label: string;
  readonly description: string;
  readonly badge: ExportBadge;
};

/** The adapters that can read a file: the content adapters and the font adapter. */
export type ReadingAdapter = ContentAdapter | FontAdapter;

/** One entry of the `types` of a File System Access picker: the registry gives one per adapter. */
export interface FilePickerType {
  /** The adapter's `label`, where it has one. */
  description?: string;
  /** Media types, each with the adapter's extensions, with their dots: `{ 'application/json': ['.mbs.json'] }`. */
  accept: Record<string, string[]>;
}

/**
 * The one registry every open, import and export goes through (plan 5.2). It picks the adapter by extension, then
 * media type, then `sniff`, and never picks an `explicit` adapter on its own. Each method rejects with an
 * `EngineError` when no adapter takes the file or the id (the `format.*` codes of `format-errors.ts`), when the
 * adapter rejects, and when the adapter's result breaks the contract (`format.invalid_result`).
 */
export interface FormatRegistry {
  /** Every adapter, in the order they were registered. */
  readonly adapters: readonly FormatAdapter[];
  /** Any adapter by id, an `explicit` one included. */
  get(id: string): FormatAdapter | undefined;
  /**
   * The adapters that can take the file for the operation, best first: those whose extension the name ends with,
   * the longest extension first; then those that list its media type; then those whose `sniff` accepts its first
   * bytes (at most 4,096), read only when an adapter is left to sniff. A `RangeSource` opens only with an adapter
   * that has `openRange`. Rejects with `engine.unknown` when those bytes cannot be read, never with the read's error.
   */
  match(file: File | RangeSource, operation: 'open'): Promise<ContentAdapter[]>;
  match(file: File, operation: 'import'): Promise<ReadingAdapter[]>;
  /** The adapters that export, for the File menu's Export and the export dialog, in the order they were registered. */
  exporters(): ExportingAdapter[];
  /**
   * The `accept` attribute of a file input for the adapters `match` may pick for the operation (E5-06): their
   * extensions, with their dots, then their media types, such as `.mbs.json,.mbs,application/json`.
   */
  accept(operation: 'open' | 'import'): string;
  /** The `types` of `showOpenFilePicker` for the same adapters, one per adapter (E5-06). */
  pickerTypes(operation: 'open' | 'import'): FilePickerType[];
  /** Opens with the adapter `id`, or else the best match. */
  open(file: File | RangeSource, options: ReadOptions, context: FormatContext, id?: string): Promise<OpenResult>;
  /** Imports with the adapter `id`, or else the best match. */
  import(
    file: File,
    options: ReadOptions,
    context: FormatContext,
    id?: string,
  ): Promise<ImportResult | FontImportResult>;
  /** Exports with the adapter `id`, which draws with the profile `resolveExportProfile` makes. */
  export(
    id: string,
    document: StudioDocument,
    blobs: ReadonlyMap<Sha256, Blob>,
    options: ExportOptions,
    context: FormatContext,
  ): Promise<ExportResult>;
}
