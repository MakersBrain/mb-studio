<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# Changelog

All notable changes follow Keep a Changelog and Semantic Versioning.

## Unreleased

- **An export's notices, and the Studio SDK at b9c6986** (story E4-24, the
  mb-studio half). The Studio SDK pin moves from 933582d to b9c6986, the
  merge of mb-studio-sdk#53 (E4-24's SDK half), which also brings #52
  (E4-29's SVG pages), #51 (E4-51's text that mixes the bitmap face with
  another) and #55 (`VERSIONING.md`). The engine's export now returns the
  file's bytes and its notices: `Engine.export`, the printer SDK adapter's
  `exportPdf` and `exportSheetPdf`, and `exportBatchPdf` return an
  `ExportedFile`, `{ bytes, notices }`, with the notices of a sheet's runs
  or a batch's chunks in order and each once; `exportPng` keeps returning
  bytes. `EngineErrorDetails` gains `font`, the family a notice is about,
  at most 128 code points; `engineErrorMessage` fills `{font}`; and
  `STUDIO_NOTICE_CODES` lists the two notice codes, `export.font_outlined`
  ("Text in {font} was turned into shapes, because the font does not allow
  embedding.") and `export.font_unembeddable` ("Text in {font} was turned
  into shapes, because the font could not be embedded."). After a PDF
  export from the File menu, the batch, sheet or La Poste panel, the editor
  shows each notice once, one line each, above the status line, until the
  status changes or the next export starts, and the Google Sheets review
  shows them under its PDF message, until its next export; the new
  `ExportNotices` component draws them, with the panels' new
  `onExportNotices` prop. Only a notice's details may hold `font`. `layout.bitmap_pending` leaves
  `STUDIO_ERROR_CODES`, as the SDK lays out text in the bitmap face beside
  other faces. For users nothing changes yet: the engine gives notices only
  once E4-28 writes PDFs with its new backend, every PDF and PNG export
  keeps its bytes, the thermal output does not change, the printer SDK
  stays at 53b838f, and Export SVG stays the editor's own until E4-31.

- **A save's wait starts before its write, and is the open design's** (story
  E3-23, after #155). A save raises its wait before the file's writable is
  created (`SaveDocumentOptions.beforeWrite`), not once the write has ended,
  so that a save or an autosave that starts during the write waits, and an
  autosave the write interrupted tries once more. The wait is the open
  design's: another design replacing it lets that design's autosaves go at
  once, and the new design's saves and autosaves never wait for it. A save
  that was waiting when another design replaced its own stores its design in
  the library once the earlier save has opened the package again, or given
  up, and writes, asks and says nothing; a replaced design's save that fails
  is stored in the library too, and says and asks nothing in the new
  design's status line. A package that has not opened again from the saved
  file within a minute (`REOPEN_LIMIT_MS`), as where a `getFile` or an
  engine call never answers, is a reopen that failed, said as "The file
  changed while loading. Open it again."; the design is still stored, but
  the library then keeps only the resources the background copy had stored,
  the others opening as missing, and a storage that fails is not said. A
  package that opens after the limit is kept while the save still has the
  link, the save then ends as "Saved", and the design is autosaved again;
  otherwise it is let go.

- **A save while the package opens again waits for it** (story E3-23, after
  #153). A save, or an autosave, that starts while an earlier save opens the
  package again from the file it wrote waits for that, and an autosave that a
  save over the file interrupted tries once more from the saved file, so that
  neither reads the file the save replaced; a replaced design's autosave no
  longer writes the status line. A write the browser stops without the user
  (Chromium refuses `createWritable` where it cannot make the file's swap
  copy, and a writable's `close` where Safe Browsing or a security policy
  blocks the file) says "Stopped. Nothing was written.", E7-14's copy, as the
  new `SaveStoppedError`; only the save picker closed (`SaveCancelledError`)
  says nothing.

- **Studio opens and saves v6 files, and clears the v5 designs the browser
  kept** (stories E3-23 and E3-24). **File → Save** saves a MakersBrain
  Studio design (`.mbs`); the save picker also offers the MakersBrain Studio
  flat file (`.mbs.json`), and a flat file that was opened saves back as
  one, under its name and file handle. Save builds the file before any save
  picker opens, so a refusal leaves no empty file where the user chose, and
  a write that fails leaves the file as it was; the picker offers the flat
  type only where the design fits in one, and else the `.mbs` type alone,
  without "All files". A closed save picker saves nothing and says nothing.
  Where the file has another time and other content than Studio left it with
  (question 20), Save writes nothing and asks, titled "Save": "{name} has
  changed since you opened or last saved it here. Replace it with this
  design and lose those changes, or save this design as a new file?" with
  **Save as…** (focused), which suggests "{name} copy" in the file's folder
  and saves there from then on, **Replace** and **Cancel**; a file whose
  time alone moved, as sync clients leave it, saves without asking, and one
  the browser can no longer find opens the save picker with its name. A save
  that writes the file but cannot store the design in the browser (a full
  quota, blocked site data) says "Saved. Autosave unavailable: {message}",
  and the next Save writes without asking. A flat file grown past 16 MiB
  asks "{name} no longer fits in a .mbs.json file (16 MiB). Save it as a
  Studio design (.mbs)?" with **Save as .mbs**, which suggests the file's
  name as a `.mbs`, and **Cancel**. **Open** reads both kinds; a package's
  resources are copied into the browser in the background, as their bytes,
  so that the design no longer needs the file once they are copied, in a
  private window too, where Chromium keeps a file's slices in IndexedDB as
  references to the file; and a v5 or v4 file says "{name} uses an older
  Studio format and cannot be opened." and leaves the open design as it was;
  a file that no longer reads while it opens, or a `.mbs` that changes on
  disk before its copy ends, says "The file changed while loading. Open it
  again." (E3-28's string), as the status line now says for any file the
  browser can no longer read, never in the browser's words, and the browser
  keeps storing resources as blobs. A package opened through Upload and
  saved over itself opens again from the saved file. A text keeps the font
  it names through saving, opening and the autosave: embedding a bold face
  for one text no longer moves the other texts of that family and weight
  onto it once the design is saved and opened again, as the v5 form, which
  named a face by family and weight, did. A design with more pages than the
  editor shows, or without a thermal output, says so in the status line.
  Without a thermal output (question 21), the header's **Print**, the Print
  menu's print of the current label, the Direct print panel's **Print
  label**, Review's **Print batch** and the Cloud printers dialog's print
  are disabled with that sentence as their title, the last two showing it
  beside the button too, and the direct, local service and cloud print
  routes refuse such a document with it before they record a job or send
  anything; Export batch PDF and the label sheet stay. **Export JSON** is
  now **Export flat JSON** ("Exported flat JSON.", or "This design is larger
  than 16 MiB. Save it as a Studio design (.mbs) instead."), and the working
  copy's button **Export flat JSON with records**. Drive keeps saving flat
  files, now v6, with its 8 MiB limit. **Show cut line** and a v5 file's
  media orientation are no longer kept by files or the browser, so switching
  Show cut line no longer marks the design unsaved, and a file names no
  Drive account in a resource's origin. The four known v5 files in this
  repository are now their converted goldens. The browser's database opens
  at version 3: its first start clears `documents`, `autosaves`,
  `templates`, `recent` and `blobs` and the `makersbrain.sheets.layout` key,
  keeps `assets`, `preferences`, `jobs` and every other key, and Home shows
  once "Studio now uses a new file format. Designs kept in this browser were
  removed, because they used the old format. Open your saved files to keep
  working. Your assets and settings are still here." with **OK**; a tab of
  the older build loses its connection and cannot open the database again.
  CI runs `check:v6-corpus` in place of `check:v5-corpus`. Breaking on the
  root entry and `/formats`: `serializeDocument(document, data?)` writes the
  v6 flat file and takes no carry; `parseDocument(text, data?)` and
  `parseDocumentStrict(text, engine, data?)` read v6, the second through the
  engine's `validate` (`CanonicalDocumentValidator` is removed);
  `openDocument(file?, engine, beforeCheck?)` opens either kind, returns an
  `OpenedDocumentFile` and refuses with `StudioFileOpenError`;
  `saveDocument(document, options)` takes `SaveDocumentOptions` (with the
  file's `modified` time and content `fingerprint`, and `startIn`), rejects
  with `FileChangedSinceError` for a file changed since, and returns a
  `SavedDocumentFile` (with the time and fingerprint after the write);
  `templateDocument(document, title?)` takes a v6 `LabelDocument`, and the
  template `AssetContent` holds one; `studioFileName` gives a `.mbs` name
  unless given the kind `flat`, `isStudioFileName` takes a kind, and
  `labelFileTypes` lists both types; `storedDocuments` stores the v6
  document. New: `fileErrorMessage`, `studioFileKindOfName`,
  `studioFileTypes`, `flatFileDocument`, `writeFlatStudioFile`,
  `flatFileSize`, `formatSwitchNotice`, `FORMAT_SWITCH_KEY`,
  `fileFingerprint`, `FileChangedSinceError`, `SaveCancelledError` (the save
  picker closed, or a write the browser stopped), `assertThermalOutput` and
  the types `FileFingerprint`, `FormatSwitchRecord`, `OpenedDocumentFile`,
  `SaveDocumentOptions` and `SavedDocumentFile`;
  `EditorDatabase.formatSwitchNoticePending` and `formatSwitchNoticeShown`;
  `ResourceData.settled`, which the writers wait on so that a file holds the
  bytes that hash to each resource; `ResourceData.put` and `rebase` take
  whether a blob is a slice of an opened file, which a check replaces by the
  bytes it read; `EditorEngine.packages.checkPackageResources` gives the
  checked bytes of the resources it reads; on `/engine`, `FILE_CHANGED`,
  `fileChangedError` and `isFileReadError`; and, on `/core`, `readFileBytes`
  and `fileReadError`, which give a failed read of a picked file's bytes as
  a `NotReadableError` in every browser, Firefox's `AbortError` included.

- **Printed Code 39 barcodes now scan.** With the Studio SDK pinned at its
  Code 39 fix (mb-studio-sdk#54, 933582d), the engine draws Code 39 as the
  standard does. Its table put `*`, the start and stop character, in the
  wrong place, so five characters printed another's pattern: every Code 39
  started and stopped with `%`, and `$`, `/`, `+` and `%` printed as `*`,
  `$`, `/` and `+`, so no scanner read one. The thermal print, the thermal
  preview, and Export PNG and PDF had it; Export SVG, the print shop PNG
  and the data mapping preview already drew the standard's bars and do not
  change. This deliberately changes the thermal output of every label with
  a Code 39: a barcode keeps its width, and only the bars of its first and
  last character, and of any `$`, `/`, `+` and `%`, move. The engine now
  refuses Code 39 data that holds `*` as data its barcode type cannot
  encode (`render.barcode`), where it printed `%`; the editor's own check
  (`encodeBarcode`) already refused it. The printer SDK is pinned at
  53b838f (MakersBrain/mb-printer-sdk#61), which records the new page of
  the 12 mm tape label in `page-plans.json`. The Studio SDK pin also
  brings E4-14's bitmap cells in `measureText`, which the editor does not
  call yet (E4-15), and E4-23's PDF backend, which the Studio module does
  not reach. For users: Code 39 barcodes print and export so that scanners
  read them.

- **The paths that open and save v6 files** (story E3-23, first half;
  nothing users see changes until the switch). `/formats` gains
  `readStudioFile`, which opens a `.mbs` package or a `.mbs.json` flat file
  by its first bytes, not its name, into the editor's model and the page's
  index of resource bytes, a package lazily, its stored resources as slices
  of the file and its first page checked; `writeStudioFile`, which saves the
  open design as either; `copyPackageResources`, which checks the rest of
  an opened package's resources in the engine worker and copies them into
  the blob store (`EditorDatabase.storeBlobs`), moving the index to the
  stored copies (`ResourceData.rebase`); `reopenPackage`, for after a save to
  the same file handle; `studioFileErrorText`, `openedFileNotices`,
  `hasThermalOutput` and the picker types (`STUDIO_FILE_TYPES`). The engine
  worker serves the package reader and writer (`openPackage`,
  `checkPackageResources`, `readPackageResource`, `writePackage`,
  `closePackage`, from `/engine`'s `createPackageMethods`), reached as
  `EditorEngine.packages`; a package refusal crosses as an `EngineError`
  whose `details.field` is `/resources`. `fromV6Document` and
  `v6FileDocument` fill and leave out the fields the model always holds.
  Breaking on `/engine`: the worker calls `createEditorEngine` takes
  (`WorkerCalls`) include the package methods.

- **The preview is called Proof, and allows no edits** (story E3-44; U6, group
  2, decision 5). The status bar's rendering mode, **SVG editor** or **Thermal
  preview**, is **Design** or **Proof**, titled "Show the output's proof", or
  "Choose a printer to show the proof" while the editor has no engine to draw
  it; the File menu's **Thermal preview** is **Proof**, and its status reads
  "Proof: {w} × {h} dots". The proof's canvas is named "Proof of {profile
  name}", after the profile `renderPage` draws it with, the design's default
  profile; any error but `render.unsupported` shows "Proof unavailable" on the
  label, and Proof without an engine says "Choose a printer to show its proof.".
  While the proof shows, nothing edits the design. `EditorStore` holds every
  edit back (`holdEdits(when)`, read as `readOnly`, which `LabelEditor` sets
  while its Proof shows and its new `active` prop is true; the PWA passes false
  while its Review page shows, so that Review's copy counts still change the
  records): `execute`, `undo` and `redo` change nothing and `setTool` arms no
  tool, and `showRecord(index)`, the one change left, chooses the record shown,
  which the Records panel and sheet now call. The controls that edit are
  disabled: the undo and redo buttons; the items of Edit, Insert and Arrange
  that edit, and Label's Media & zones; the edits in Layers and its keys; the
  document title; the records and the Records panel's imports, mapping and
  clearing; inserting graphics and fonts from Assets (`AssetChooser`'s new
  `insertDisabled`) and placing imported files, and the PWA's Drive inserts and
  Drive logo, which report nothing placed; the tool rail's select and drawing
  tools; the selection's tool bar, which is hidden; and the fields of
  Properties, in one `fieldset` named after its tab. The editor's shortcuts act
  only where they change no document (`changesNothing`: zoom, fit, rulers,
  measurements, select all, copy, the shortcut list and Escape); a drag on the
  label pans the view and neither draws nor selects, a click keeps the
  selection, and an asset dropped on the page is not placed. Choosing Proof puts
  the armed tool away, and the PWA sets the media a printer reports while it
  shows once it lets edits through, unless another design has opened since. A
  `Canvas` given `previewMode: 'thermal'` pans for a drag as well; the mode's
  values stay `svg` and `thermal`. In a working copy the PWA's editor is now
  hidden under Review, as it is otherwise: it stayed drawn there, and its
  shortcuts acted.
- **The editor's other engine calls go through the v6 `Engine`** (story
  E3-21b). The editor reaches the engine through one object, the editor's
  `Engine` (`createEditorEngine`, `EditorEngine`, `/engine`;
  `createLocalEngine` builds it on one host, as `createPrinterSdk` does),
  over the engine worker's method table, which now names each method as the
  `Engine` does (`renderPage`, `export` and `materialize` on the wire, where
  they were `render`, `exportPdf` and `materializeRecord`), and the page's
  inline host. The adapter's methods stay the call sites' API and call it:
  the Sheets preview checks a template with the engine's `validate` of the
  v6 document, as a package holds it; the asset import reads a PDF's first
  page with `importPdf`; the La Poste panel reads the stamps with
  `importLaPoste`, keeps up to 8 on the page, imports a slot again at 203
  dpi where it no longer keeps it, and gives each slot a label that holds
  the stamp's PNG as the PDF module wrote it, with no v4 document built; the
  sheet plan goes through `planSheet` with the label-sheet profile's
  imposition; and a print plans through `planPrint` with the v6 document, a
  batch the printer module refuses still refused from blank pages first.
  Every call that fills records takes the page's language and date
  (`templateOptions`) where it names neither, once per print job. A La Poste
  PDF of 64 KiB or more goes to the engine worker once, by its SHA-256, as a
  document's bytes do. Breaking changes on `/engine`: `createStudioMethods`
  takes the editor's `Engine` and a canonical validator
  (`createCanonicalValidator`) in place of the module, and
  `createPrintMethods` the `Engine`'s `planPrint`; a `BrowserSdk` gains
  `engine`, whose `templates` answer `evaluate`, `fields` and
  `resolveRecord`, which the SDK no longer answers itself (the editor takes
  `sdk.engine.templates` where the services give no `templates`); a
  `request.*` error of the Studio module rejects as a `StudioSdkError`, with
  the same message; `PrinterSdkOptions` keeps `loadPdf`, and its other
  members move to `AdapterOptions`, which `WorkerSdkOptions` extends; and
  `StudioValidator`, `V6PrintMethods`, `V6PrintPlanner`,
  `createV6PrintMethods`, `createV6PrintPlanner`, `PageRenderer`,
  `PrintPlanner`, `createPrintPlanner`, `PRINT_PART_DOCUMENTS`, `SdkPdfPage`
  and `SdkLaPosteStamp` are gone. mb-studio-sdk is pinned at 946573c, the
  merge of MakersBrain/mb-studio-sdk#47, and `STUDIO_ERROR_CODES` gains
  `measureText`'s `layout.font_unreadable`, `layout.font_too_large`,
  `layout.out_of_range` and `layout.bitmap_pending`, which E4-15 wires into
  the editor. `npm run check:v6-corpus` replays the plan records through the
  editor's print from the goldens and from the v5 files as the editor opens
  them.
  What users see change:
  - Rotated elements print whole (story E3-21b, decisions 17 and 19 of the
    E3 stories), through mb-studio-sdk's v5 renderer, pinned past its fix
    (MakersBrain/mb-studio-sdk#47). They only gain dots, in the thermal
    preview, Export PNG and PDF, the batch and sheet PDFs, prints and the
    fit-content measure, for unedited v5 files as for edited ones. What a
    rotated element's drawing held beyond the label's edge before it was
    turned now prints: a steep diagonal line near the left or right edge
    prints the end nearest it, which it lost once edited since story E3-52
    and unedited since E3-21 (the 12 by 12 mm line of the E3-52 review,
    0.3 mm wide at (2, 2) mm, prints 390 dots from (1.876, 1.876) mm at
    203 dpi, where it printed 374 from (2.252, 2.377) mm), and a rotated
    text, image or code across an edge prints what turns onto the label.
    The ends of a rotated line and the corners of a rotated triangle's
    outline from 4 to 8 dots wide (0.5 to 1 mm at 203 dpi), by shape,
    length and angle, and a rotated rectangle outline wider than its box's
    shorter side, print as the same element prints unturned, where some
    angles cut them. A rotated element whose drawing starts in the label's
    first column or row prints that column or row: a 20 by 2.1 mm bar at
    the left edge turned 90 degrees prints 2,720 dots, as it does 1 mm to
    the right, where it printed 2,703. A fit-content roll whose lowest ink
    is such an element can come out longer, never shorter. A page whose
    rotated element needs a layer of more than 100 million pixels, such as
    an A3 page at 600 dpi with a background turned 45 degrees, is refused
    as too large, where it printed with its corners blank. No corpus label
    prints differently, and no thermal record changes.
  - A PDF page imported as an image is the PDF module's grey PNG: the same
    pixels as before, in other bytes, so it is stored as a new image where
    the same page imported before is kept.
  - In an adapter made with `createPrinterSdk`, a PDF or La Poste import
    whose PDF module cannot load shows "The engine failed with an error it
    did not describe.", as through the engine worker, where it showed the
    browser's text.
  - The Studio module the app downloads is 1,395,611 bytes brotli, where
    it was 977,294, for the text layout that mb-studio-sdk's
    `measureText` brings and the editor does not call yet (E4-15).

- **Gradients and patterns on the canvas as they print** (story E4-50,
  decisions 17 and 18 of the E4 stories). Each shape's SVG drawing paints
  its fill and its outline, solid, gradient or pattern, laid out as
  mb-studio-sdk's scene lays it out (`core/paint-layout.ts`): CSS's
  reading of the element's box for every type but a path, SVG's
  `objectBoundingBox` reading of the box a path's geometry spans, and each
  pattern's tile as the canvas's CSS drew it, now as an SVG pattern of its
  marks. The CSS background under the drawing is gone, so every fill is
  drawn once. A page background that is a gradient or a pattern is drawn
  in the bleed box, at a continuous label's prepared length, the length it
  prints at. Between two stops whose colour and alpha both change, colours
  mix with straight alpha, as they print: black to white at 50 % opacity
  shows about 159 halfway over white, where CSS showed 128. The SVG export
  writes the same layout in `userSpaceOnUse` page millimetres, so Export
  SVG, Export print PNG and the data mapping preview show what the canvas
  shows. What users see change: a gradient or pattern fill on a triangle,
  polygon or star, and a pattern fill on a path, drawn in one colour, now
  show, and so do an outline's gradient or pattern, drawn in its first
  colour, a radial fill on a path, drawn as a linear one, and a gradient
  or pattern background, drawn as nothing; a pattern's dots lose the
  slight blur of the CSS gradient that drew them; a translucent solid fill
  on a triangle, polygon or star, drawn twice, is drawn once; and a
  rounded polygon's or star's fill, which the CSS clip drew to the
  unrounded corners, no longer spills past its rounded outline. The three
  exports turned a shape's gradient in its box's unit square and started
  patterns at the page's corner; they now match the canvas. Lines keep
  their outline's first colour until E4-05's item 5. The thermal print
  does not change until E4-22, and Export PDF keeps the old layout until
  E4-28. The `/core` exports gain `core/paint-layout.ts`. The Studio SDK
  pin moves to 32fe1ef (E4-06).
- **Export SVG draws barcodes across their box.** The export read every
  barcode's pattern as one bar or space width a character, which only Code
  128's is, and shared the box's width among the characters. In a 40 mm
  box an EAN-13, a UPC-A or a Code 39 drew bars that do not read as the
  code across about 19 to 22 mm, and a Code 128 drew its bars 1.8 times
  too wide, to about 73 mm, past its box and often off the page. Each
  barcode's modules now share its box's width, as the engine lays them
  out on the canvas and in print, and a Code 39's wide bars and spaces
  are three modules wide, as the engine draws them, where they were two.
  The print shop PNG (File → Export print PNG) and the data mapping
  preview draw this SVG and change with it. Printing, the thermal
  preview, Export PNG and Export PDF draw barcodes in the engine and are
  unchanged. An exported barcode still opens as an editable code. New in
  the package: `barcodeModules` (`/core`), the modules of a barcode, one
  `boolean` each; `encodeBarcode` gives a Code 39's wide elements three
  modules.

- **Templates evaluated by the engine** (story E3-22). The canvas, the
  data panel, the template syntax panel, the data sheet and the data
  mapping evaluate `{{...}}` expressions, compute derived columns and list
  a design's fields with the engine (`ui/data/template-engine.svelte.ts`):
  synchronously in the page's inline host, or in the engine worker where
  the page has none, whose method table gains `evaluate`
  (`WorkerInlineMethod` is `'evaluate' | 'fields' | 'resolveRecord'`). The
  worker's answers are kept per call, under a digest for a long call such
  as a document's fields; a failure of the worker's own (a worker that
  stopped, a cancelled or undescribed call) is asked again, up to three
  times in a row, and once more after the worker answers another call. The
  services give the hosts as
  `StudioPrintingServices.templates` (`TemplateHosts`, `/engine`); a host
  that gives none gets its printing SDK as the worker host where that SDK
  answers the three calls, as one of `createPrinterSdk` or
  `createWorkerSdk` does. An error a panel shows keeps its text, which the
  engine's lenient `resolveRecord` gives (`explainTemplate`, with
  `derivedDocument` and `fieldsDocument`, `/engine`; `fieldsDocument`
  leaves out the records, the resources and the columns, which `fields`
  does not read, so that a design whose image the browser could not read
  back, or with more columns than v6 holds, still lists its fields;
  `evaluationContextJson` moves there from `engine/inline-host.ts`, and
  `/engine` still exports it). The outputs fill records with the engine's
  v6 `materialize`, `planZoneBatchV6` and `materializeZoneBatchV6`, which
  the adapter's materializer calls instead of the v5 functions, on the
  template without its records or columns: the records go raw, and the
  engine computes their derived columns, which the single-label outputs,
  the batch, the sheet panel and the Sheets print no longer compute in
  TypeScript; the Sheets inventory mode, which computed none, now computes
  every one. A filled
  record keeps the template's story ids, so `documentLayoutFingerprint`
  now counts the stories, and each fit-content record is measured for its
  own text. Every record is filled, and every template evaluated, in one
  locale and on one date, by decision 18 of the E3 stories:
  `templateOptions` (`/engine`) gives the browser's language and today's
  date in its time zone, which the adapter's defaults, the outputs, the
  canvas and the panels all take. Sheets' `describeLayout` and
  `mappedLayout` ask the engine's `fields` and become asynchronous; the
  picker shows an engine error with the engine's message. `resolveRecords`
  of the template engine rejects without an engine where there are
  derived columns. Breaking changes: `suggestMapping` (`/data`) takes the
  layout's inputs, as the engine lists them, instead of the layout; and
  `materializeSheetJob` and `SheetJobSelection` move from `/output` to
  `/core` (`core/template/materialize.ts`), where `materializeZonePages`
  moves from `core/geometry/zones.ts` too. The root entry keeps all three,
  as it keeps the TypeScript evaluator, until E3-26, and the v5 save path
  keeps that evaluator until E3-25. `DERIVED_NAME`, `SAMPLE_CSV`,
  `allFieldNames` and `validateDerivedField`, which evaluate nothing, move
  to `core/template/context.ts`, and `/core` gains `expressionSpans`,
  `mergeStory` and `TEMPLATE_LIMIT` (`core/template/expressions.ts`). What
  users see change:
  - By decision 18, the single-label outputs (the preview, Export PNG and
    PDF, and a print of the previewed record) and the sheet panel's
    records compute a derived column in the browser's language and on
    today's date, as the batch print did and as each label's own
    expressions already were, where they used English and 1970-01-01; and
    the canvas, the data panel, the data sheet and the data mapping use
    the same locale and date, so `{{@date}}` shows today's date on the
    canvas, where it showed 1970-01-01. A derived column that uses
    `{{@date}}`, or rounds a number with `number:` or `decimals:` in a
    browser set to French, changes there; the Sheets print and the data
    mapping preview take today's date in the browser's time zone, where
    they took it in UTC, and the data mapping preview takes the browser's
    language, where it took English.
  - A derived column whose formula fails stops a batch, a sheet or an
    export with "A template expression could not be evaluated.", where it
    gave the TypeScript evaluator's text (such as "unknown field:
    missing").
  - In a browser whose engine worker cannot post the module to the page,
    the canvas and the panels show each text's expressions as written for
    the few milliseconds until the worker answers.
  - Where the engine cannot list a layout's fields, the Data view shows the
    engine's message in place of the column mapping, and a CSV export of
    derived columns the engine cannot compute writes no file and shows the
    engine's message, where they gave no placeholders and empty columns.

- **Preview, export and print through the v6 engine** (story E3-21). The
  thermal preview, the measurement of fit-content rolls, Export PNG and
  PDF, the batch PDF, the sheet PDF and the pages a print sends now send
  the v6 document to the engine (`renderPage`, `measure`, `export`,
  `renderMonoPageV6`) instead of the v5 document `toThermalDocument`
  wrote, which no output calls any more. One step writes the model as a
  document v6 accepts, for the outputs and for E3-23's writer
  (`toV6Document`, `core/v6-document.ts`): it leaves out `lineBoxes`, cuts
  the title and every name to 256 code points, drops groups left without
  children, drops a zone or text path that names nothing, and clamps an
  image's crop into v6's range. The engine's document adds each resource's
  bytes and the raster the label prints with (`engineDocument`,
  `engine/engine-document.ts`); several labels go as the pages of one
  document (`combinedDocument`), and the sheet PDF through a `label-sheet`
  profile built from the sheet preference on that copy, which is never
  saved (`sheetProfile`). Export PNG uses the print profile's dpi, and the
  batch PDF no longer measures each label's JSON against a 4 MiB budget:
  it sends at most 100 labels a call, fewer where their combined pages,
  elements or resources would pass what the engine reads of one document
  (200, 10,000 and 1,000, `V6_DOCUMENT_LIMITS`, `combinedRuns`), and the
  sheet PDF goes in runs of whole sheets within them, the later runs from
  slot 0, joined with pdf-lib. What users see change, in a v5 file left
  unedited, which still saves byte for byte (decision 17 of the E3
  stories): a line the SDK drew along its box's diagonal still runs along
  that diagonal, about the same centre, but is drawn turned with its
  outline's own width, as an edited line has printed since story E3-52, so
  it prints slightly fewer dots (the corpus's `colours`, `elements` and
  `media-continuous-fit` labels 27, 22 and 10 fewer); a fit-content roll
  is measured from what prints, so one whose lowest ink is such a line can
  come out one dot row longer, 0.125 mm at 203 dpi (`media-continuous-fit`
  23.271 mm where it was 23.146 mm); a dashed, dotted or capped line in a
  box of no height, saved by an editor before story E3-52 or by another
  writer, prints its outline where it printed a hairline or nothing; and
  an image crop outside v6's range prints clamped, as the converter writes
  it, so the corpus's `images` label prints other pixels and
  `image-crop-small` prints where it was refused as too large. A valid
  design the engine cannot draw yet, such as justified text, shows a
  "Preview not available yet" badge in the thermal preview's label and,
  above the label and below the quantity review's preview, "This design is
  valid, but part of it cannot be previewed or printed until a later
  update draws it.", the code `render.unsupported` of mb-studio-sdk, which
  `STUDIO_ERROR_CODES` lists. `npm run check:v6-corpus` opens the 18
  converted goldens of mb-studio-sdk at the pinned commit and checks their
  rasters and 284 plans byte for byte, the plans through the editor's own
  print of the v5 files too.

- **Constraints, data and the document's v6 fields** (story E3-15). In
  the model, a breaking change: an element's `constraints` is v6's
  `ElementConstraints`, `{ preserveAspect?, zone? }`, instead of a list;
  `inside-media` and `min-size`, which nothing read, ride in the carry
  with the list the file held, and `Constraint` is deprecated.
  `LabelDocument.template` becomes `data`, v6's `LabelData`: `fields` as
  `{ key, label? }` objects (the labels move there from `fieldLabels`),
  `derived`, `quantityField`, `records`, and `previewRecord` for
  `currentRecord`; `TemplateData` is deprecated, the editor state of a v5
  file keeping that form. The document gains `format`
  (`makersbrain.studio`), `version: 6` and v6's optional `display`, and
  loses `coordinateSystem`; its `extensions` hold other programs' keys
  only (decision W14), the editor's own riding in the carry. An outlined
  path's `sourceText` and `sourceFontResourceId` become `outlinedText`
  (`{ text, font? }`), and an image's `crop` is in permille: the
  inspector's crop fields show it as fractions of the source and write it
  in permille within v6's range, and a crop a v5 file held outside that
  range stays as the file has it until it is edited, so that it prints as
  before. The model's types are the generated v6 types, or those types
  with fields the model always holds made present, which
  `npm run check:model-types` now checks for 41 of them.
  `assertV4Document` becomes `assertStudioDocument`, which also checks the
  format and version, that ids are unique and that every reference
  resolves (a frame's story, a font, a resource, a group's children, a
  text path, a zone, the default profile); the v5 reader and writer check
  the ids and not the references, as before, and the root keeps
  `assertV4Document` as a deprecated alias.
  What v6 refuses is replaced as a v5 file is read, and kept in the carry
  so that saving it unchanged gives the file's bytes: an element or story
  id outside v6's pattern is `v5-` and 32 hex digits of its SHA-256, a
  title or element name past 256 characters is cut, a group without
  children (written back after the element before it), a text path naming
  no path, a resource origin of an unknown source, a constraint naming a
  zone the page lacks and an outlined path's font the label lacks are left
  out. The browser's `templates` store writes v6 data and reads both forms
  (`EditorDatabase.templates()`; `saveTemplate` takes `LabelData`).
  `emptyLayout` builds the reusable copy of the Sheets contract's C3: the
  pages and the stories they show, the resources keyed by hash without
  their origins, the data without records, the default profile's raster
  set to the dither the label prints with (`printRaster`) and a new id;
  the copy's file keeps neither the source's template nor its extensions.
  The root exports gain `assertStudioDocument`, `fieldKeys`, `fieldLabel`,
  `withFieldKeys` (beside `LabelData` in `model/model.ts`) and `withZone`,
  with the types `LabelData`, `DataField`, `ElementConstraints`,
  `ShapeNumbers`, `EmptyGroupPlace` and the six shape element types. The
  v5 files, the editor state and the thermal input do not change. For
  users: a title or layer name longer than 256 characters shows cut, and
  is saved as the file held it until it is edited; a group without
  children no longer shows in Layers, though the file keeps it; the crop
  fields keep a typed crop within the image (0 to 1), where a width or
  height over 1 was saved before; and a copy saved without its records (a
  template for the library, Drive or Sheets, `emptyLayout`) loses the
  label a file gave a computed column, which no screen shows: its file
  names the column by its key (`caption` where it said `Caption`) and has
  no `fieldLabels` entry for it.
- **A line shows where it prints** (story E3-52). A line of a v5 file whose
  box has a height, which the SDK prints along the box's diagonal, opens as
  that diagonal: as long and as turned as it, about the same centre, in a
  box of no height, so the canvas, the selection handles and the inspector's
  Width and Rotation show the line that prints. Unedited, the file keeps its
  bytes, its print, its preview, its JSON, PNG and PDF exports and the
  length of a fit-content label on every route, the engine worker's
  included, and so does a file from an editor before E3-52 or another writer
  with a dashed, dotted or capped line in a box of no height, whose drawing
  keeps its box and size. From story E3-21 (above) the outputs send v6, and
  such an unedited line previews, prints, exports and is measured as v6
  draws it; the file still keeps its bytes. The outputs drawn from the
  canvas rather than the thermal print follow the canvas: Export SVG, Export
  print PNG, drawn from it, and the data mapping preview draw such a line
  along its box's diagonal, where it prints, rather than level across the
  middle of its box (a line in a 12 by 12 mm box at (2, 2) mm runs from
  (2, 2) to (14, 14) mm, not from (2, 8) to (14, 8) mm). Renaming, locking,
  hiding or constraining a line leaves its print and its box alone. Once its
  box, outline (paint, width, dash, cap or join) or opacity changes, it is
  saved in a box of no height through the middle of its box, dashed, dotted
  and capped lines too, and prints the line the canvas shows. A line along
  its box's diagonal then prints with its outline's own width: a 0.3 mm line
  across a 12 by 12 mm box printed 484 dots and prints 374, and with every
  line edited in place the corpus's `colours` label prints 28,193 black dots
  for 28,220 (293 dots differ), `elements` 64,170 for 64,192 (148) and
  `media-continuous-fit` 3,175 for 3,185 (226), its length 23.271 mm for
  23.146 mm. A dashed, dotted or capped line, which prints as a drawing,
  keeps its place: its drawing goes in a box as tall as its outline, so the
  0.3 mm line above, dashed, keeps its two middle rows dot for dot and loses
  the two its 12 mm drawing also printed below them (224 dots, then 126);
  the four drawn lines of `shapes-drawn`, edited, print 24,864 dots for
  24,798 (66 differ). The SDK draws a drawing at 96 dpi, where an outline no
  wider than a pixel (0.2646 mm) is a faint hairline that so thin a box
  loses, so the drawing of such a line declares 8 times its size: a dashed
  or capped line 0.1 to 0.25 mm wide prints whole rows where the SDK places
  its outline, as it places a solid line that thin, at most a dot from the
  outline, where its 12 mm drawing printed scattered rows, some outside the
  outline. The canvas draws a line across the middle of its box and turns it
  about the box's centre, where it drew the line along the top, and still
  takes clicks a few screen pixels either side of it, only between its ends
  when Alt-clicking through elements. Resizing keeps a line's height and its
  row: Mod+Arrow and the resize handles change only the axis they move,
  Mod+Up and Mod+Down leave a level line as it is, and Mod+Arrow an upright
  one, which have no size across, and `resizeElement` gives a line only its
  width. The Line tool and the Line button make a line in a box of no
  height. A line drawn with the Line tool before, in a 0.5 mm box, opens as
  its box's diagonal: a 20 mm line is 20.006 mm long, turned 1.432 degrees,
  with its ends a quarter millimetre from where the canvas showed them, and
  prints as before.
- **A PDF that would take the PDF reader past its bounds is refused, and
  the editor keeps working** (story E3-51, with the Studio SDK pinned at
  8270e78). Each PDF and La Poste import runs in a worker of its own,
  which the engine worker starts for the call and terminates once it is
  answered, with an instance of the PDF module of its own: the SDK's
  importer (`createPdfImporter` of `@makersbrain/studio-sdk/pdf`), started
  on `@makersbrain/studio-sdk/pdf/worker`, which the build bundles as a
  worker chunk of a few kilobytes that the service worker precaches with
  the engine; the module itself is still cached on the first import. The
  module is linked with a memory maximum of 512 MiB, and the importer
  refuses a call that has not answered after 32 s. A PDF that needs more
  memory is refused with `pdf.too_large` and `details.limit` `"memory"`,
  one past the time limit with `"time"`, and any other trap of the module
  is `pdf.invalid`; the editor shows "The PDF is larger than the label
  engine imports." where the engine worker restarted before, and the next
  import reads its PDF. A cancelled v6 import (`Engine.importPdf`,
  `importLaPoste`) terminates its worker. In the `/engine` exports, a
  breaking change: the functions of `PdfSdkWasm` return promises and take
  an optional `PdfCallOptions` (`signal`), as the importer's do;
  `EngineErrorDetails.limit` takes `"memory"` and `"time"`, which
  `isEngineError` accepts; and `withStudioErrors` turns a rejection into a
  `StudioSdkError` as it does a throw. For users: such a PDF shows its
  message instead of restarting the label engine, and a 600 dpi A4 scan
  with a page-sized transparency mask is refused at 300 dpi
  (docs/user-guide.md).
- **Unfilled ellipses print the outline the canvas shows.** With the Studio
  SDK pinned at its ellipse fix (mb-studio-sdk#24), the native renderer
  draws an ellipse's outline as a stroke of the ellipse inset by half its
  width, where it printed almost none of it: a 15 by 9 mm ellipse with a
  0.6 mm outline prints 1,464 dots at 203 dpi where it printed 4. This
  deliberately changes the thermal output of every label with an unfilled
  ellipse, or a filled one with an outline colour; a filled ellipse
  without one prints the same bytes. The printer SDK is pinned at
  mb-printer-sdk#59 (13fe0f7), which records the round label's new page
  in `page-plans.json`. For users: such ellipses print their outline.

- **The page and the output profile** (story E3-14). In the model, a
  breaking change: `LabelDocument.media` and `elements` become `pages`,
  one `LabelPage` (v6's page with the editor's elements: its size, bleed,
  safe area, round trim, background, paper colour and zones, in
  micrometres), and `outputs` with `defaultOutput`, one thermal
  `OutputProfile` as the converter maps a v5 file (its dpi, its printable
  bounds and roll settings, `media.continuous`, in micrometres, the
  registration marks as `marks.registration`, and the label's dither as
  `raster`). `ImageElement.dither` and `invert` become `rasterHint`. `Zone`
  is v6's zone, its bounds in micrometres; `ZoneMm` and `Media` are
  deprecated. The orientation and Show cut line, which v6 has no place
  for, and the exact forms of the bleed, safe area, paper colour, roll
  settings and another program's dither go to the carry
  (`V5DocumentCarry`). The root exports gain `activePage`,
  `defaultProfile`, `documentDpi` (300 for a profile without a dpi),
  `pageShape`, `pageSizeMm`, `printableBoundsMm`, `safeAreaMm`,
  `pageBleedMm`, `pageBackground`, `registrationMarks`, `pageZones`,
  `zoneBoundsMm`, `withPage`, `withPageElements`, `withProfile`,
  `thermalProfileName`, `PAGE_ID`, `THERMAL_PROFILE_ID`,
  `DEFAULT_PROFILE_DPI`, `DEFAULT_RASTER`, `withPageSetup` and the command
  `updatePageSetup`, with the types `LabelPage`, `OutputProfile`,
  `ContinuousMedia`, `RasterHint`, `BoundsUm` and `PageSetup`;
  `printableBoundsForResizedMedia` and `safeAreaForResizedMedia` take the
  document instead of its media, and move from the `/output` exports to
  `core/page-setup.ts`: the root keeps them, and `/output` no longer has
  them. `ViewState.showCutLine` and `setShowCutLine` hold Show cut line,
  `ResolutionStamp` gains `pageId` and `profileId`, `DocumentHistory`
  takes an optional state kept beside the documents that undo and redo
  restore with them (the editor's carry), and `createAutosaver`'s
  `onSaved` gets the carry it wrote with. The `/core` exports gain
  `core/page-setup.ts`, `core/raster.ts`, `core/v5-media.ts`, `sameValue`,
  `defaultContinuousMedia`, `continuousMediaFromSettings` and
  `continuousSettingsFromMedia`. The v5 files, the editor state and the
  thermal input do not change, and a continuous label without roll
  settings of its own still prints with margins of 2 mm. For users:
  switching Show cut line is no longer an undo step; the label shows
  unsaved changes and the autosave keeps it.
- **A translucent group looks translucent on the canvas** (story E4-49,
  decision 9). Groups are not drawn, and each element showed its own
  opacity only, where the thermal print multiplies it by its groups'. The
  canvas, text set along a path, the data mapping preview, the SVG export
  and the print shop's PNG now multiply too: an element at 50 % in a group
  at 50 % shows at 25 %. As v5 does, each product is truncated to a whole
  permille and no group past the 32nd counts. The root and `/model` exports
  gain `effectiveOpacity`.
- **Text frames show v6 stories** (story E3-12, decision W3). In the
  model, a breaking change: `TextElement` is v6's text frame, which names
  the story it shows in `story` and keeps `verticalAlign`, `overflow` and
  `path` (the path element and the start in permille, which replace
  `textPathId` and `textPathOffset`), and loses `text`, `runs`,
  `fontFamily`, `fontSize`, `fontWeight`, `fontResourceId`,
  `horizontalAlign`, `color`, `fontStyle`, `underline`, `letterSpacing`
  and `lineHeight`. `LabelDocument.stories` holds each frame's `Story`:
  its text, its runs (`StoryRun`), its paragraphs and its defaults, with
  the font by id, sizes and letter spacing in micrometres, colours as hex
  and the line height in permille (new text gets 1,200). Every story names
  a font of `LabelDocument.fonts`: text in a family the label embeds no
  file for names a font of the built-in face under that family and weight
  (`source: { builtin: 'bitmap-8x8' }`), which files write, as before, as
  a family without a font resource, and which a label drops once no story
  names it. `TextRun` is deprecated: the editor state of a v5 file and the
  runs clipboard (`application/x-makersbrain-runs+json`), which does not
  change, keep that form. The root exports gain `storyOf`, `editStory`,
  `setStoryText` and the types `Story`, `StoryRun`, `CharStyle`,
  `ParagraphStyle`, `TextPath`, `TextContent`, `PastedElements` and
  `V5TextCarry`; `addElement` and `addElements` take the stories and fonts
  of the text frames they add, `copyElements` takes the document instead
  of its elements, `pasteElements` returns the elements with their stories
  and fonts, `outlineTextElement` takes the frame's story, and
  `V5ElementCarry` replaces `face` with `text`. Commands keep a story with
  its frame: a duplicate or paste shows a copy of its own, deleting a
  frame or converting it to outlines deletes its story, and undo brings
  both back. The `/core` exports gain the font and story helpers of
  `core/text/faces.ts` and `core/text/stories.ts` (`FontTable`,
  `isBuiltinFont`, `fontFace`, `embeddedFaces`, `namedFonts`,
  `withoutUnusedBuiltins`, `missingFonts`, `newText`, `frameText`,
  `printedFont`, `storyFontIds`, `clipboardRuns` and `pastedRuns`), and
  lose `textFontIds`, `runFontId` and `textFontId`; the run helpers of
  `core/text/text-runs.ts` take a story, `boxStylePatch` becomes
  `boxStyle` and `elementRuns` `storyRuns`, with `withRuns`,
  `rangeStyles`, `common`, `storyAlign` and `storyLineHeight` new;
  `mergeText` takes a story. The v5 files and the thermal input do not
  change: what a story cannot hold as the file wrote it (a size or letter
  spacing finer than a micrometre, a colour's CSS text, a line height of
  1.2 written or left out, the family, weight and font id the text named,
  the runs as written) goes to the carry. For users: bold on text in an
  embedded font whose bold face the label lacks no longer shows a faked
  bold on the canvas that never printed; the canvas shows the embedded
  face, as the printer prints it, and the status says "{family} has no
  bold face in this label, so the text keeps its embedded face on the
  canvas and in print. Import the bold font file from the Assets tab, then
  choose it in the Font menu.", as it says for regular on a face the label
  holds only in bold, or upright only in italic. Bold or regular on text
  in a family the label has no file for now says "{family} Bold is not
  embedded, so the printer will use its default face, not what the canvas
  shows. Import the bold font file from the Assets tab, then choose it in
  the Font menu." (Regular and regular for regular), where it said the
  canvas faked the face and the printer kept the embedded one. Text shows
  on the canvas in the colour it prints, so a colour with alpha shows
  opaque and a name the SDK does not know shows black, and SVG exports
  write text colours as hex. Letter spacing and line height keep at most
  three decimals. Text set in a font that only another program's file
  names, without listing it among the editor state's fonts, shows in that
  font on the canvas and in the print image, named in the font list by its
  file's name. Typing in long text and moving many text frames are as
  quick as before.
- **An empty label that fits its content is as long as its margins.**
  Switching an empty continuous label to fit its content made it as short as
  allowed: 0.1 mm while no printer is selected, which the canvas showed as
  "Cut at 0.10 mm", or 1 mm on most printers. It is now as long as its
  leading and trailing margins together, 4 mm with the default 2 mm margins,
  and never shorter than the printer's minimum, so a QL printer keeps
  25.4 mm. The preview, the canvas, print, export, batches and the Google
  Sheets preview give the same length, and the Media dialog says "This label
  is empty, so it is as long as its margins." A batch set to Match longest
  that holds an empty record is therefore at least as long as that record's
  margins: on a printer with a 1 mm minimum, two 3 mm labels whose content
  crosses the leading margin now print 4 mm long. Margins longer than the
  maximum refuse the label with "The margins require ...", where the message
  spoke of content.
- **Shapes and paths hold v6's paints** (story E3-11): a `fill` paint and a
  `stroke`, colours as `#RRGGBB` or `#RRGGBBAA`, as a file prints them. A
  filled rectangle, ellipse or triangle with no outline colour of its own no
  longer shows on the canvas or in an SVG export the outline it never
  printed, and one given an outline now prints it: a shape inserted with
  Fill on, or a shape whose Filled box is ticked, prints the black outline
  the canvas shows. Such a shape of an older file keeps no outline when it
  is unticked, given rounded corners, a gradient or a pattern, or united
  with another shape, where the build before printed the outline its canvas
  showed; once unticked, with neither fill nor outline, it prints nothing,
  as a line or unfilled shape whose outline is 0 wide now does, where the
  preview, print and export refused the label; a file holding such a line or
  shape is saved with it as a drawing even when unedited. A stroke setting
  chosen for it starts from the outline width its file held. A colour of an
  older file that printed as black on a shape the SDK drew (a colour with
  alpha, `transparent`, `currentColor`, `hsl()`, a name the SDK does not
  know such as `aliceblue`) shows and stays black once the shape is drawn
  (rounded corners, a dash, a gradient or a pattern), filled or unfilled,
  where the build before printed what the colour names (none for
  `transparent`); a colour's text that reads the same once the shape prints
  the other way, such as `red`, `#333` or `#ABCDEF`, stays as its file wrote
  it, and one the other way cannot read, such as `garbage`, is written as
  the black it prints. Ticking Filled again gives a shape back the fill it
  had, which a duplicate or paste of it keeps, and an older file's unfilled
  shape the colour or pattern its file held, where it took the tool's
  colour. The canvas draws a shape as it prints: a rectangle, ellipse or
  triangle without an outline shows none, an unfilled triangle is no longer
  solid, outlines show at the width they print at every zoom, a rectangle's
  and an ellipse's inside its box as both routes print them, where they
  showed a hairline, a line in its outline's colour, a triangle's outline
  spans its box, dashed outlines show dashed, and a shape reaches the edges
  of its box, where it was drawn a pixel inside them; a click in a corner of
  a triangle's box, outside the triangle, still reaches the shape beneath,
  and a triangle shows its whole hover mark and keyboard focus ring, where
  both were cut to the triangle; a line takes clicks a few screen pixels
  either side of it at every zoom, and moving 500 selected shapes with an
  arrow key is as quick as before. An unfilled ellipse the SDK draws itself
  prints almost none of its outline, an SDK fault; the canvas shows the
  outline it should print. Choosing a fill colour fills the shape, as in
  Illustrator, and so does ticking Gradient or Pattern; unticking them
  leaves a solid fill in the colour the Fill color field showed. Colour
  fields show a named or `rgb()` colour of an older file in its colour,
  where they showed black. Corner radii are held in micrometres and inner
  radii, roundness and randomness in permille, so a typed value keeps at
  most three decimals. SVG exports write colours as hex with an opacity
  attribute for their alpha. In the model, a breaking change: `ShapeElement`
  and `PathElement` replace `strokeWidth`, `strokeColor`, `strokeDash`,
  `strokeCap`, `strokeJoin`, `filled`, `fillColor`, `fillGradient` and
  `fillPattern` with `fill?: Paint` and `stroke?: Stroke`
  (`ShapePaintFields`), a star counts its `points`, `cornerRadius` is in
  micrometres, `innerRadius`, `rounded` and `randomAmount` in permille, and
  `PathElement.generator` is v6's `PathGenerator`, in thousandths; the root
  exports `ColorRef`, `Paint`, `Stroke`, `PathGenerator` and
  `ShapePaintFields`, and marks `FillGradient`, `FillPattern` and
  `GradientStop` deprecated. The `/core` exports gain the paint helpers of
  `core/paint.ts`, the colour readers of `core/colour.ts` (`cssColour`,
  `hexColour`, `svgPaint`, `colourHex`, `opaqueHex`, `colourAlpha`, with
  `BLACK`, `WHITE` and `TRANSPARENT`) and `shapeOutline`, which
  `shapeVertices` and `shapePathData` now take; in the `/engine` exports,
  `printsAsSvg` and `thermalSvgResource` take the v4 form the v5 writer
  derives. The v5 files do not change, and every file of the v5 corpus
  prints as before; a drawing whose gradient offsets, pattern scale or
  polygon fractions are finer than permille prints them rounded in the
  preview, print and export, a few dots apart, as a converted file will.
- **A label opened after another is drawn at its own size at once.** For
  a moment after a file opened, the page, the fit zoom and the rulers took
  the height of the label shown before, until the debounced preview caught
  up. A continuous label now has the length it was stored with until its
  own preview measures it.
- **A save in a browser that refuses to store Blobs hangs far less
  often.** Each of a page's databases (the autosave and every Library
  panel) tried a Blob once, and WebKit at times never ended a second try
  after refusing one, which held up every later read and write of the
  blob store, the Library's list too, until the page was reloaded. The
  page now tries a Blob once, even when two of its databases write at the
  same moment before the browser has answered.
- **The editor says when the browser's storage stops responding.** A
  transaction that WebKit never ends, as above, which at times is a page's
  first try of a Blob, holds up every later save and read of its stores
  until the page is reloaded, and nothing in the page can end it or go
  around it. After 15 seconds the status bar, the Library and Home's Recent
  now ask to export the design to keep the latest changes, then to reload
  the page, and the browser asks before the tab closes or reloads meanwhile.
  Nothing is retried, so the waiting saves land in their order if the
  transaction ends after all, and neither the Library nor Recent shows an
  empty list it could not read. New in the package:
  `EditorDatabase.onStalled`, `storageStalledNotice` and the `stallMs`
  option of `EditorDatabase`, where a value a timer cannot wait, such as
  `Infinity`, sets no limit.

- **The editor holds resources as metadata, and their bytes once per page,
  by hash** (story E3-20). Breaking changes to the package's API: `Resource`
  no longer has `dataBase64`; the new `ResourceFile`, and `FontFile`, now
  a `ResourceFile` with a `Face`, carry it, and the new `FaceResource` is a
  font resource without bytes (in the `/model` exports).
  `serializeDocument` and `exportSvg` return promises, as does the print
  image's internal `printImageSvg`. `fromSdkDocument` without its new map
  argument leaves the bytes out of the document, and with it gives the map
  each resource's base64 by SHA-256. `toSdkDocument` and
  `toThermalDocument` take the bytes as a third argument and, without it,
  throw `ResourceDataMissingError` for a resource that carries no bytes
  itself. `StoredDocumentCodec` loses `detach` and `attach`: `encode` takes
  the base64 of each resource, `null` where the blob store keeps it, and
  `decode` an optional map that receives the base64 a stored value holds.
  `EditorDatabase` takes a second argument, `{ resources, locks }` (the index
  it reads documents into and writes them from, and the Web Locks its
  clean-up keeps other tabs' blobs by), and `getDocument` and
  `latestAutosave` return an `OpenedDocument` whose `missing` names the
  resources whose bytes could not be read. The `/core` exports gain the
  page's index of bytes, `ResourceData` and `resourceData`, and
  `adoptResource`, `adoptDocument`, `adoptTexts`, `resourceTexts`,
  `resourceBytes`, `resourceBlobs`, `resourceFile`, `base64Of`,
  `canonicalBytes`, `sha256Hex` and `ResourceDataChange`; the root and
  `/engine` exports gain `documentTexts`, `ownTexts`, `outputDocument` and
  `ResourceDataMissingError`, and the root and `/persistence` exports
  `missingBytesNotice`, `EditorDatabaseOptions` and `OpenedDocument`. The
  canvas, the engine worker, files, exports, print requests and the
  browser's database all read the bytes from the index, which keeps a
  file's base64 text as it was where it is not canonical, checks bytes
  against their SHA-256 once, and lets a hash go once no open document, undo
  history, running job or write uses it. A tab holds a shared Web Lock
  `makersbrain-studio:blob:<sha256>` for each hash its index holds, and the
  blob store's clean-up, under the exclusive lock `makersbrain-studio:blobs`,
  keeps every blob a tab holds or has asked to hold. The Sheets editor's
  copy is an open document for the engine and the index while it is edited.
  Files, the v5 and thermal documents and printer commands do not change.
  For users: a design of 50 MB of images opens in about 260 ms instead of
  360 ms in Chromium, and in about 12 ms instead of 180 ms when opened
  again, and its autosave takes about 10 ms. A design whose images or fonts
  the browser can no longer read opens without them, each shown as "Missing
  asset", and says "Some images or fonts of {title} could not be read from
  this browser. Replace or delete them before printing or exporting."; until
  they are replaced or deleted, every export, print and the thermal preview
  refuses it with "Some images or fonts of this design could not be read
  from this browser. Replace or delete them first."
- **The engine exports, plans sheets, imports PDFs and plans prints of v6
  documents** (story E3-05), though nothing calls it yet: E3-21 moves the
  exports, sheets, imports and prints to it. The worker SDK's bridge
  (`StudioValidator`) gains `exportDocument` (`Engine.export`),
  `planSheetV6`, `importPdf` and `importLaPoste`, which run in the PDF
  module, and story E3-06's `projectForPrint`; the worker SDK gains
  `planPrintV6` (`V6PrintMethods`), which draws each page of a document's
  thermal profile in the engine worker and plans the pages there in one
  call of the printer module, the page sending the documents or a
  template's records in parts of 16, as a v5 print does
  (`createV6PrintPlanner`, `createV6PrintMethods` and `V6PrintPlanner`).
  Each rejects only with an `EngineError`. In the `/engine` exports, no
  type loses or renames a member, but an object written to
  `Engine`, `StudioSdkWasm` or `PdfSdkWasm` must add the new ones: `Engine`
  gains `projectForPrint` (`PrintProjectionRequest`, `PrintLimits`,
  `ProjectedDocument`), which C2 deletes; `ExportRequest` gains `locale`
  and `currentDate`, which the worker fills with the browser's language
  (else `en`) and today's date where they are absent, as it fills a
  record's, and so does `projectForPrint`; `SheetPlanRequest` gains `dpi`;
  `JobOptions` gains `batch`; `StudioSdkWasm` lists the module's
  `exportDocument`, `planSheetV6`, `renderMonoPageV6` and
  `projectForPrint`, and `PdfSdkWasm` the PDF module's `importPdf` and
  `importLaPoste`. A PDF crosses to the worker cut at one byte over
  16 MiB, the PDF module's limit. With the Studio SDK pinned at the merge
  of E3-05's imports (mb-studio-sdk#21), which follows E3-05's exports
  (#20) and E3-06's projection (#19), `STUDIO_ERROR_CODES` gains
  `print.too_large` and `export.unsupported` ("This export format is not
  available yet."), and `EngineErrorDetails` gains `limit`, `bytes` and
  `limitBytes`, which `isEngineError` accepts. Nothing changes for users.
- **The browser keeps resource bytes once, by hash, in a blob store** (story
  E3-19). The browser's database `makersbrain-studio` goes to version 2,
  which adds the store `blobs`: a `Blob` of each resource's bytes, with its
  media type, under its SHA-256. Every store and entry of version 1 is kept.
  Stored documents and autosaves are the v5 file's value with `null` in
  place of each `dataBase64`, and of each editor-state font's `data`, whose
  bytes the blob store keeps, and each write stores only the blobs the store
  lacks, in the same transaction as the entry. Only bytes whose SHA-256 and
  canonical base64 are checked go to the store. `getDocument` and
  `latestAutosave` check the bytes they read from it against their SHA-256,
  each blob once per page load, and since story E3-20 open a design whose
  blob is missing or holds other bytes without those bytes, naming them in
  `missing`; `listDocuments` checks nothing, so the library's lists open a
  design with `getDocument`. Where the browser
  refuses to store a `Blob`, documents are stored with their bytes, as
  before. Generated drawings and any other resource keep their bytes in the
  entry. Entries of earlier builds are read as before and stored in the new
  form at their next save. `StoredDocumentCodec` gains `detached`, which
  `storedDocuments` implements (story E3-20 changes `encode` and `decode`
  in its place of E3-19's `detach` and `attach`), and `EditorDatabase` gains
  `blob(sha256)`, `collectBlobs()`, which deletes the blobs no stored
  document or autosave names and runs after each save and removal in the
  library, and the static `onBlocked(listener)`, which says while the
  upgrade waits for another tab. The `/engine`
  exports gain `blobStoreResources(store)`, which makes the blob store a
  `PackageResourceSources` of the package writer, and `PackageBlobStore`.
  For users: the autosave of a design with large images is faster after its
  first save (50 MB of images: about 10 ms instead of 800 ms at 4x CPU
  throttling in Chromium), and the same image in several designs is stored
  once. While a tab of an earlier build is open, a new tab's footer says
  "Close the other Studio tabs to finish updating. Your changes here are
  saved once they close.", and what is done in it meanwhile is kept and
  autosaved once they close; closing it first asks before leaving. A design
  that can no longer be read says "{title} is no longer in this browser."
  when it is opened from Home, the Library or the data view. Going back to
  an earlier build keeps everything stored, but that build cannot open the
  version 2 database: it starts with an empty Home, library and browser
  assets, says "Autosave unavailable", and fails to save to the browser,
  until the newer build is back, which shows everything again.
- **Positions and sizes are held in micrometres, rotations in
  millidegrees and opacity in permille** (story E3-10), as v5 and v6 files
  store them. The position and size fields show what they showed after
  saving and reopening a file, so a value the editor used to hold between
  micrometres can show a different last digit; the Rotation field shows at
  most three decimals (263.228 rather than 263.22820319873654); and
  Distribute orders elements whose positions are equal to the micrometre by
  their paint order. In the model, `Transform` holds whole micrometres and
  millidegrees and `ElementBase.opacity` permille, from 0 to 1,000; the
  `/model` exports gain the conversions (`toMicrometres`,
  `fromMicrometres`, `toMillidegrees`, `fromMillidegrees`, `toPermille`,
  `fromPermille`, `transformInMm`, `transformFromMm` and `TransformMm`),
  and the `/engine` exports `v4Units`. `transformElements` passes its
  callback the transform in millimetres and degrees, and
  `rebasePathCommands` takes and returns the model's transform. The v5
  files and the thermal input do not change.
- **A file the app loads on first use stays available offline.** The
  service worker now keeps running until its copy of such a file is in the
  cache: the browser could stop it before, for instance during a long
  download on a slow connection, such as the DuckDB reader's 36 MB module.
  The file was then missing offline, so a data reader, a label font or PDF
  import could fail there until the app had used it online again. The
  files the app starts with, which the service worker stores when it
  installs, were not affected.
- **The engine renders, measures and materializes v6 documents** (story
  E3-04), though nothing calls it yet: E3-21 moves the previews, batches
  and prints to it. In the `/engine` exports, a breaking change:
  `PageMedia` names its lengths `widthUm` and `heightUm`, as both modules'
  pages do, instead of `width` and `height`; `RgbaImage` requires
  `kind: 'rgba'` and the page's `media`, so it is the `rgba` form of a
  `PrinterPage`; and `Engine.materialize` returns `MaterializedRecord`s,
  each document with its record's `copies`, instead of documents. The
  `Engine` contract gains two methods of the inline host,
  `fields(document)`, the fields a v6 document's expressions read and its
  derived columns (`DocumentFields`, `DerivedColumn`), and
  `resolveRecord(document, record, options)`, the record with its derived
  columns computed (`ResolveOptions`, with `lenient`), which the engine
  worker also answers, for a page without an inline host
  (`WorkerInlineMethod`). `RenderOptions` gains `locale` and
  `currentDate`. `InlineHost` gains `fields` and `resolveRecord`; the
  worker SDK's bridge (`StudioValidator`) gains `renderPage`, `measureV6`,
  `materialize`, `planZoneBatchV6`, `materializeZoneBatchV6`, `fields` and
  `resolveRecord`, each rejecting only with an `EngineError`; and
  `StudioSdkWasm` lists the module's v6 functions. The worker sends the
  module each document's bytes cut at one byte over 16 MiB, keeps sending
  in the call the resources its store refused, and gives a call that fills
  records the browser's language (else `en`) and today's date where it
  names none, as the v5 adapter does. The worker's resource store gains
  the package reader's sink, which puts a package's resources into the
  module's store page by page. With the Studio SDK pinned past its E3-04
  merge (mb-studio-sdk#17) and the fix after it (#18),
  `STUDIO_ERROR_CODES` gains `render.qr_too_small`, `EngineErrorDetails`
  gains `dots`, and `engineErrorMessage` (new) shows the error's message
  with `{dots}` filled in, as a `StudioSdkError`'s message now does. For
  users, the pin brings the SDK's fix to the v5 renderer: text far larger
  than its page, about 3 m or more, gives `render.too_large`, and the
  preview shows that error, where it crashed the Studio module.
- **Resources are keyed by their SHA-256, and fonts name their source**
  (story E3-13, W6 and W7). In the model, `Resource` loses `id`, `mimeType`
  and `data` and has `sha256`, `name`, `mediaType`, `byteLength`, `origin`
  and `dataBase64`; the same bytes inserted twice are one resource with the
  first insert's name and origin. Images and SVGs name theirs by hash in
  `resource` instead of `resourceId`. `LabelDocument.fonts` is `Font[]`: an
  id, a family, weight and style, and a `source` that is
  `{ resource: <sha256> }` or `{ builtin: 'bitmap-8x8' }`; `BITMAP_FONT`,
  new in the root exports, is the built-in 8x8 face. `FontFile` is a
  font's file, a resource with its face, and `FontResource` remains as its
  deprecated alias. `addFont(font, resource)` takes the font and its
  resource, `pngResource(png, name)` takes the name, and
  `embedBundledFont` returns a `Font`. `readStoredAsset`, new in the root
  exports, reads an entry of the browser's `assets` store in either form;
  the library rewrites the old ones in the new form. `emptyLayoutCarry`,
  new in the root exports, is the carry to write an `emptyLayout` with: the
  resource ids its layout names, without origins. The `/core` exports
  gain `fontHash`, `resourceByHash`, `fontFile`, `fontFiles`, `fontById`,
  `fontByHash`, `fontOf`, `resourceOf`, `base64ByteLength` and
  `shownResources`. In the `/engine` exports,
  `encodeEditorMetadata(document, resources, written, carry)` takes the
  file's resources by id and what the v5 writer gives for the editor
  state's fonts and the faces text names. The v5 files, the thermal input
  and the browser's stored entries do not change: the v5 resource ids, which
  v6 drops, go to the carry (`V5Carry.resources`), and a font of the editor
  state that is unchanged is written as the file wrote it. Nothing changes
  for users.
- **The element list is the paint order** (story E3-09, decision W2). The
  model no longer has `zIndex` or `groupId` on `ElementBase`: an element's
  place in `LabelDocument.elements`, bottom first, is its paint order, and a
  group lists its children in `children`, which replaces `childIds`.
  `DocumentIndex` gains `order` and `parent`, and the root exports gain
  `parentGroup(document, id)`, `paintIndex(document, id)`,
  `moveToPaintPosition(id, position)`, counted from 1 at the bottom, and
  `v5PaintOrder(elements)`, the stable sort on `zOrder` that the v5
  renderer paints by. Reading a v5 file lists its elements in that order;
  saving writes them in paint order with `zOrder` from the position, so a
  file whose `zOrder` had gaps, repeats or an array order unlike the paint
  order is saved with the elements reordered and `zOrder` renumbered, and
  prints the same. The thermal fallback in the editor state keeps its v4
  shape and the key order the file held (`V5ElementCarry.fallbackKeys`).
  `reorderElement` moves the element in the list; `duplicateElements` puts
  each copied tree just above the topmost element of its source, and the
  copy of a grouped element joins its group; `groupElements` places the
  group just above its topmost child; `patchElement` refuses `children`;
  `copyElements` copies the children of a copied group, and the new
  `addElements(elements)` adds them in one step, so one undo takes a pasted
  group back whole. Pasted elements now go on top of the paint order, where
  they took their source's `zIndex` before. An entry stored before E3-07
  converts with its paint order and groups as the file it was, its elements
  reordered and `zOrder` renumbered where its `zIndex` had gaps, repeats or
  an array order unlike the paint order. In the inspector, the **Layer**
  field shows and edits the position in the paint order, counted from 1 at
  the bottom, where it showed the stored `zIndex`.
- **Code elements use the v6 names** (story E3-08, W9). In the model a QR
  code is a `'qr-code'` element (`QrElement.type`), barcodes and QR codes
  keep their content in `data` instead of `value`, UPC-A is `'upc-a'`
  instead of `'upca'`, and `BarcodeElement.showText` is `humanReadable`.
  The `InsertType`, `LayerIcon` and `Icon` name `'qr'` is `'qr-code'`
  (`insertLabels['qr-code']` is still "QR"), `encodeBarcode` takes
  `'upc-a'`, and `ImportedSvgElement` has the new names. A QR code on the
  canvas has the class `element qr-code` instead of `element qr`, and
  inserting one records the history label `Add qr-code` instead of
  `Add qr`, which `EditorStore.undoLabel` reads and nothing shows; a QR
  code's layer row keeps the title `qr` (`layerTypeTitle`, new). The v5
  files, the thermal input and exported SVGs, which keep `data-mb="qr"` and
  `data-mb-symbology="upca"`, do not change, and an entry an earlier build
  stored in the browser still converts to the file it was. Nothing changes
  for users.
- **Keys pressed in a dialog no longer change the design behind it.** With
  a dialog open, such as Keyboard shortcuts, Delete or Backspace on one of
  its buttons removed the selected element, and the other shortcuts acted on
  the design under the dialog. A dialog now keeps every key pressed in it; ?
  no longer closes the shortcut list while it has the focus, which Escape
  does.
- **The engine can read Studio packages (`.mbs`)** (story E3-17), though
  nothing opens one yet: E3-23 adds opening. The reader follows
  mb-studio-sdk's package contract in its reading order, with no zip library:
  it inflates with the browser's `DecompressionStream`, reads the file in
  ranges, and in its lazy mode reads each image only when a page needs it.
  Its refusals and notices are the contract's codes with their fixed
  messages, and never repeat a name or byte of the package. The engine worker
  checks once when it starts that the browser refuses bytes after a deflate
  stream; where it does not, packages are refused with "This browser cannot
  open Studio designs (.mbs) safely. Update it, or open a .mbs.json file."
  It holds no more than it uses: no read but the end of the file and the
  central directory is longer than 8 MiB, data that no such read holds is
  read in pieces of 1 MiB as it is inflated, and each image goes on in a
  buffer of its own. The `/engine` exports gain `openPackage` with `OpenPackageOptions`,
  `OpenedPackage`, `PackageEntry`, `PackageEntryRole`, `PackageResource`,
  `PackageSinks` and `PackageValidator`; the sources `blobSource`,
  `bytesSource` and `fileHandleSource` with `PackageSource` and
  `BlobPackageSource`; `PackageError`, `isPackageError`, `packageMessage`,
  `packageOpenMessage`, `PACKAGE_REFUSALS`, `PACKAGE_NOTICES`,
  `PACKAGE_UNSUPPORTED_BROWSER` and its message, with the code and wire
  types; `checkDeflateFloor`; and `PACKAGE_MIMETYPE`, `PACKAGE_LIMITS`,
  `DEFAULT_MERGE_GAP`, `DEFAULT_MERGE_LIMIT`, `DEFAULT_READ_CHUNK` and
  `DEFAULT_TAIL`.
- **The engine can write Studio packages (`.mbs`)** (story E3-18), though
  nothing saves one yet: E3-23 adds saving. The writer follows the package
  contract's writer rules, with no zip library: the document, `meta.json`,
  the thumbnail when given, then each image and font once, stored, in the
  order of their SHA-256. The document's text is deflated with the
  browser's `CompressionStream`, but stored where deflate would make it more
  than 100 times smaller, which Studio's reader refuses. The package is a
  `Blob` built from the opened file's own bytes: an image already checked
  since the file was opened is copied without being read again, and one not
  checked yet is checked first, so a damaged file is refused with the
  reader's message instead of being saved. A package too large for Studio
  to read is refused before any image is read. The `/engine` exports gain
  `writePackage` with `WritePackageInput` and `WrittenPackage`; the
  resource sources `PackageResourceSource`, `PackageResourceSources`,
  `CheckedResourceBytes` and `openedPackageResources`;
  `packageDocumentJson`, `packageMetaJson`, `PACKAGE_GENERATOR_NAME`,
  `PACKAGE_WRITE_ERRORS` and `PackageWriteErrorCode`; and `OpenedPackage`
  gains `blob`, the file the package was opened from, which the writer
  copies from. The owner's Drive
  conversion tool gains `--package`, which writes a file over 16 MiB as a
  package and renames it to `.mbs` in place; it needs a converter newer than
  the current Studio SDK pin, and says so.
- **The browser stores documents as their v5 file** (story E3-07). The
  library, the autosaves and Sheets library templates in IndexedDB hold the
  value of the document's `.mbs.json` file instead of the in-memory model.
  An entry an earlier build stored is converted when it is read and written
  back in the new form; nothing changes for users. Beside each document the
  editor keeps a carry, `{ document, resources, elements }` (`V5Carry`, new in
  the root exports with `emptyCarry`, `moduleCarry`, `cloneCarry`,
  `carryEntries`, `copyCarryEntries`, `exactValue`, `ExactForm`,
  `V5DocumentCarry`, `V5ElementCarry` and `CarriedDocument`), for what the
  model cannot hold until E3-25; it is empty today. Every writer takes it:
  `toSdkDocument(document, carry)`, `toThermalDocument(document, carry)`,
  `encodeEditorMetadata(document, resources, carry)`,
  `serializeDocument(document, carry)` and
  `saveDocument(document, carry, ...)`. `openDocument` returns
  `{ document, carry, handle }`, and `parseDocument` and `fromSdkDocument`
  take an optional carry to fill. `EditorDatabase` takes a
  `StoredDocumentCodec` (the formats export `storedDocuments`); its
  `saveDocument`, `autosave` and autosaver take the carry, `listDocuments`
  and `latestAutosave` return `StoredDocument` and `StoredAutosave`, and
  `getDocument(id)` is new. `EditorStore.carry` is new and
  `replace(document, carry)` takes it; `Command.copied` names the copies a
  command made, whose carry entries the store copies. `PrintRequest` and
  `BatchPrintRequest` carry it, and `copyElements` and `pasteElements` take
  it. `npm run check:v5-corpus` now checks the v5 files and thermal inputs
  committed in mb-studio-sdk byte for byte without the editor's model,
  converts each corpus `.editor.json`, what an earlier build stored, to its
  v5 file as the browser converts an old entry, and
  `npm run generate:v5-corpus` is gone. Roll forward from this change: a
  build without it shows an empty library and cannot open a recovered v5
  autosave, though nothing stored is lost.
- **Saving to Drive again no longer reports a change in Drive.** Drive moves
  a file's `version` by itself within seconds of each upload, without changing
  its content, so every save to Drive after the first in a session opened the
  "Fichier modifié dans Drive" dialog, which offers to reload over the local
  edits, and an open could stop with "The file changed while loading". When
  the file has a head revision, Studio now compares Drive's `headRevisionId`
  and the file's SHA-256 checksum instead: saves, opens, the library's offline
  copies and the settings backups. Folders and Google Sheets have none and
  still compare `version`. A library file's offline copy is no longer
  downloaded again after such a move.
- **Prints are planned in the engine worker** (story E2-45a). The worker
  compiles the printer module beside the Studio module, warms it up and posts
  it to the page before `ready`; the page instantiates it for the catalogue,
  the status and execution, and compiles it only where none comes. A print
  renders and plans in the worker: the page sends the documents in parts of
  16 and gets the plan back with its writes transferred, so 1,000 labels in
  four jobs no longer block the page for 1.7 s a job at 4x CPU throttling.
  In the `/engine` exports, `PrinterSdk.planPrint`, `SdkPrintSource`,
  `PrintJobOptions`, `createPrintPlanner`, `createPrintMethods` (which now
  takes a `PrintPlanner`), `PrintPlanner` and `PRINT_PART_DOCUMENTS` are new; `warmUpPrinterMethods` takes `{ plan }` to plan one
  page per protocol too; `startWorkerSdk` hands the page both posted modules
  (`PostedModules`), and `serveEngine` takes the printer module's loader
  (`PrinterModules`). The v6 contract gains
  `Engine.planPrint`, `PrintSource`, `PrinterWorkerMethod`,
  `PrinterPageMethod` and the `EnginePrinterModule` message.
- **The engine keeps only the open documents' images and fonts** (story
  E2-47). Closing or replacing a document frees its resources in the label
  engine before the next document's are sent, so a long session of large
  images no longer grows the engine worker's memory without end: twenty
  documents of 50 MB each, one after another, take 11 % more memory than the
  first. Opening a file frees the open document before the file is checked,
  and a print, rendered in parts, and a print batch keep their labels until
  they end. Edits that replace or delete an image send the change within a
  second. In the `/engine` exports: `Engine.retainResources`, the
  `StudioValidator.retainResources` bridge, `InlineHost.retainResources`,
  `StudioSdkWasm.retainResources`, the code `resource.store_full` in
  `STUDIO_ERROR_CODES`, and the new `createResourceRetainer`, `documentHashes`
  and `holdResources`; in the print exports, `executeHeldBatch`;
  `openDocument` takes an optional `beforeCheck`, run once a file is chosen
  and before its check. A resource the engine has no room for is sent with
  each call instead.
- **`Engine.measureText` takes one frame's request** (story E2-41), in the
  `/engine` exports. `measureText(request: TextFrameRequest)` replaces
  `measureText(document, frame)`: the new `TextFrameRequest` type holds the
  frame, its story, the fonts the story names, an optional path, the
  profile's dpi for the `bitmap-8x8` face, and the selected record with the
  derived columns, locale and `currentDate`. Nothing implements or calls
  `measureText` yet; E4 adds it.
- **A batch starts printing at once** (story E2-45b). The executor passes the
  printer module the plan object, its writes still the module's
  `Uint8Array`s, instead of writing it out as plan JSON, and the printer SDK
  (pinned at its E2-45b commit) reads it without JSON. On a 255-label batch
  the page no longer stalls before the first write: 35 ms at 4x CPU
  throttling instead of 792 ms. The printer receives the same bytes. In the
  `/engine` exports, a breaking change: the first parameter of
  `SdkExecutePlan` is the new `SdkExecutionPlan` (with `SdkExecutionAction`
  and `SdkResponseValidation`) instead of plan JSON text, so a function
  typed with it now gets the plan object. The new `toSdkPlan` gives the
  plan the executor passes, and
  `toSdkPlanActions` gives each write its `Uint8Array` instead of an array
  of numbers. `toSdkPlanJson` is deprecated; the root entry keeps it until
  the v6 major release.
- **A Brother printer that cannot print stops the job.** Printing directly from
  the browser reads the reply to the status request before each job:
  with no roll, an open cover, a cutter jam or a similar fault, the job ends as
  `failed` with the printer's own words, before the label is sent, where it was
  reported as printed. The connection stays open for another try, and
  `PrintResult` has the faults as `printerErrors`. On a connection kept open,
  the job and **Refresh status** no longer take a report about earlier labels
  for the reply. Connecting to a printer without a roll leaves the size of the
  label alone, where it set the width to 0.
- **Printer module errors and byte plans** (story E2-37), in the `/engine`
  exports. The printer SDK's `plan` and `statusPlan` return the plan as an
  object whose writes hold their bytes as `Uint8Array`s, and every export it
  refuses a call with throws the wire error `{ version: 1, code, message,
details? }`. `PrinterSdkWasm.plan` and `statusPlan` now return
  `SdkProtocolPlan` and `SdkStatusPlan` objects (new types) instead of plan
  JSON text, and `SdkPlanAction.bytes` is `number[] | Uint8Array`;
  `toSdkPlanJson` writes the bytes back as arrays of numbers, so
  `executePlan` gets the same plan JSON. The printer methods and
  `sdkPlanExecutor` throw the module's wire error as the new
  `PrinterModuleError`, an `Error` with the code's fixed English message,
  `code`, `details` and the wire error as `wire`; the new
  `PRINTER_ERROR_CODES` lists the codes. Where the editor showed the
  module's text, it shows that message.
- **Print shop** on Home starts a design at a VistaPrint size for France, the
  United Kingdom or the United States, with its bleed and safe area: business
  cards, flyers, postcards, stickers, product labels, hang tags and thank-you
  cards. The package exports the sizes as `PRINT_PRODUCTS`, with
  `PRINT_PRODUCT_KINDS`, `PRINT_REGIONS`, `printProductSizes` and
  `preferredPrintRegion`.
- **File → Export print PNG** downloads the design in colour at 300 DPI with its
  bleed. The package exports it as `exportPrintPng(source, { dpi })`.
- `exportSvg` takes `bleed`, `text` and `css` options, and an inverted image is
  now inverted in the SVG.
- The bleed guide on the canvas is a line and no longer tints the artwork inside
  the trim edge. Text that shrinks to fit no longer loses the edge of its last
  letter.
- Asset sources: This browser, My Drive, the MakersBrain library (`mbs-assets`)
  and other external connections answer the same search and insert calls,
  with keys of the form `source:account:itemId`. `searchSources` searches the
  connected ones in parallel and names skipped and failed sources. Drive
  connects only on request, and Save offline keeps the cached Drive copy.
- Inserted graphics and fonts record their asset key and source. `.mbs.json`
  files keep embedding the artwork and carry the origins in the optional
  `resourceOrigins` map of `makersbrain.editor:state`, with the account part
  of the key left empty so a shared file never names the Drive account.
  Older files open unchanged.
- Catalog server settings (URL and token) load through
  `loadExternalResourceSettings`, ready for a Storage and sync screen.
- The Assets page is now the Assets chooser over the real sources: This
  browser, My Drive (skipped until connected), the MakersBrain library and
  external sources. The Fonts tab searches the full font catalog in place,
  catalog previews load with the connection's token, items (catalog items
  included) can be starred and filtered with **Favourites only**, graphics
  take a Photo, Logo or Line art rendering, and graphics can be dragged onto
  the label. **Import files** sits under the chooser. Home opens the same
  chooser and gives focus back to the button that opened it. The kind
  switcher is a tab list that follows the arrow keys.
- A source that fails or does not answer within a few seconds no longer
  holds back the others or raises an alert: the chooser names it once in a
  quiet line with Retry and stops asking it until Retry or the browser
  comes back online.
- Removing a saved graphic or font asks first. Saved designs are no longer
  removable from the chooser; the template manager deletes them.
- Changing the catalog server URL clears its token, which must be entered
  again, so a token is never sent to another host.
- Documents, autosaves and assets kept in this browser store resource
  origins without the Drive account, as files do; only the open document
  keeps the full key.
- My Drive items already cached in this browser show as offline. The cache
  is per account and per library, keyed by file id and version.
- Storage and sync opened from Home cannot insert into the design hidden
  behind Home.
- Deferred: category facets in the chooser (the older Assets panel's
  category filter) are not ported yet.
- **Storage and sync**, reachable from the chooser, Home and the File menu,
  holds the MakersBrain library server URL and token, the external
  connections and the My Drive library setup, which moved there from the
  Assets page.
- `LabelEditor` takes `assetLibrary`, `assetRevision` and
  `onStorageSettings`. Without `assetSources` it offers This browser and
  `resourceProvider` in the chooser. `insertGraphic` accepts a drop point.
  `searchSources` also returns `skippedSources`, and `searchAssetSources`
  is built on it.
- Deprecated: `AssetPanel` and the `personalAssets` and `personalPanel`
  props of `LabelEditor`. Until the next major release `personalPanel` still
  renders under the chooser, headed by `personalAssets.label`.
- `searchAssetSources` takes `timeout`, `exclude` and `onProgress` and
  reports `excluded` and `pending`; `markUnreachable`, `isUnreachable` and
  `forgetUnreachable` track failed sources for the session. External sources
  take `favorites`, catalog searches and blobs take an `AbortSignal`,
  `AssetInsertRequest` carries `profile`, and `providerSourceKind` and the
  placement path take the connection manager so both insert paths record
  the same origin kind.
- New Studio documents and templates use `.mbs.json` for local exports and Drive.
- Added optional Google Drive **Open with** support for a single Studio document.
- Replaced the side-panel tabs and the wide-screen pinned column with one
  inspector. Properties and Layers are its tabs; the tool rail opens Assets,
  Records and Printer in their place, each with a way back. `initialTab`
  also accepts `properties`.
- Studio Home is the landing page and replaces the New dialog. It offers a
  blank design, a label with its stock settings, a template, starting from
  data, the design in progress, recent browser designs and Assets. A reload
  returns to the editor when the user left it there.
- A Design, Data and Review switch in the document bar replaces the separate
  Data button and the working copy's own Data and Review buttons. The SVG
  and thermal rendering toggle moved into the status bar, and the bar wraps
  its printer controls only when they would not fit.
- Review is now a page over the hidden editor instead of three dialogs. Its
  Output tabs hold label printing, label sheets, La Poste sheets and file
  export. Back to Design and Escape return to the same selection, zoom and
  inspector page, and the hidden editor ignores its shortcuts.
- Drag from the top or left ruler to add a guide, Shift+R shows or hides the
  rulers, and M (or View > Measurements) shows the selection's distance to each
  trim edge. Measurements never print.
- New labels on Home and Media & zones without a printer can look up label
  stock by printer. Choosing one sets the size, shape and resolution and
  selects that printer.
- Added the Assets chooser (`AssetChooser`) for graphics, fonts and templates
  across This browser, My Drive, the MakersBrain library, external sources and,
  when one exists, Team assets. It searches only connected sources, names the
  skipped ones with a Connect button, reports a failing source without hiding
  the others, pages each source separately and offers only the actions a
  source declares. `LabelEditor` shows it on the Assets page when the host
  passes `assetSources`, and keeps the older Assets panel otherwise. Studio
  Home opens it as a page from Assets and from the Template card. The app has
  no production asset sources yet, so it still shows the older panel.

- The footer's `sdk-<version>` label is the Studio SDK's build, and its
  tooltip names both SDK builds: "Studio SDK `<name>` `<version>`, commit
  `<commit>`. Printer SDK `<name>` `<version>`, commit `<commit>`.", each
  followed by "(modified tree)" when it was built from a modified tree. The
  editor loads the Studio SDK and the printer SDK without its Studio code,
  so the app downloads one full engine. Where the engine worker cannot
  start, the Studio build shows as unknown.
- Printing renders each label to a page with the Studio SDK and plans the
  pages with the printer SDK. The SDK's 16 MiB JSON limit now applies to
  each document rendered, not to a whole batch request, and the pages of one
  plan may hold at most 50 MB of packed pixels (400 million dots). The
  direct route prints a larger batch as several jobs, in order, except with
  one cut after the complete job, which it refuses before anything prints.
  A batch the SDK refuses whatever its pages show (over 1,000 documents or
  255 labels, mixed rolls, a printer that cannot batch natively) is refused
  before any label is rendered, with the SDK's text. Batch documents are
  validated as single prints are. The engine exports `batchJobs`,
  `refusesBatch`, `pageBytes` and `MAX_PLAN_BYTES`, and a print route may
  offer `batchJobs`.
- The engine worker loads only the Studio SDK, and the page loads the
  printer SDK: a print renders its pages in the worker and plans them on the
  page, and the page instantiates the Studio module the worker compiled as
  its inline host, which holds no resource yet. The page compiles the small
  printer module itself and makes its first printer calls once, each in a
  task of its own. The engine exports `createStudioMethods`,
  `createPrintMethods`, `createInlineHost` and `warmUpPrinterMethods`;
  `createPrinterMethods` also plans pages (`planPages`), and the modules
  `serveEngine` takes are the Studio module alone.
- The inline host evaluates templates in the Studio module, synchronously
  (`evaluate`, which sends `now` as `currentDate`), with the results of the
  TypeScript evaluator, which the editor keeps using until E3; where that
  evaluator throws, it throws the Studio module's `template.*` error. The
  engine worker's warm-up makes the inline host's first `evaluate` calls, so
  the page's first call does not compile the module's functions; an instance
  whose first calls give other results is no inline host. The engine exports
  `evaluationContextJson`.
- The engine worker validates v6 documents in the Studio module
  (`validateV6` of the worker SDK, typed as `Engine.validate`): the bytes of a
  flat `.mbs.json` file or of a package's `document.json` resolve with the
  document or with at most 100 `EngineError`s of the validation's codes, and
  the call rejects only with an `EngineError`. Nothing calls it before E3.
  A document over 16 MiB reaches the worker and the module as its first
  16 MiB and one byte, which the module refuses with the same
  `document.too_large` result, so the module's memory does not grow with it.
  `/engine` exports the engine contract (`engine.ts`): `Engine`,
  `PrinterClient`, `EngineError`, `isEngineError`, `crashedError`, their
  request and result types and the worker message types. Those types name
  the v6 model types (`StudioDocument` and others), which no entry point
  exports until E3. `createPrinterSdk`, `createWorkerSdk` and
  `startWorkerSdk` return a `BrowserSdk` with `validateV6`
  (`StudioValidator`). Both are provisional: E3 replaces them with the
  `Engine` object, whose `validate` this is.

- Split structural and standalone editor styles so the reusable package remains
  independent of MakersBrain UI and no longer injects a theme on import.
- Added the optional MB UI/Shadcn semantic adapter and applied it, including the
  canonical brand lockup and native light/dark palettes, to the hosted PWA.
- Added clean-package and browser acceptance for both styling modes.
- Each layer of the editor package has an entry point:
  `@makersbrain/studio-editor/model`, `/core`, `/engine`, `/persistence`,
  `/formats`, `/output`, `/sources` and `/data`. One loads its layer and the
  layers below it, without the Svelte components. `/model` and `/core` load
  in plain Node; `/output` and `/sources`, like the root entry, import JSON
  and need a bundler. The root entry keeps every export.
- `LabelEditor` takes its services through Svelte context: the host calls
  `setStudioServices` with a `StudioServices` object, grouped as `printing`
  (`sdk`, `materializer`, `printers`, `printerId`, `onPrinter`), `assets`
  (`resourceProvider`, `sources`, `library`, `revision`) and `host`
  (`onStorageSettings`, `onOpenTemplate`, `onChooseData`, `persistData`).
  `getStudioServices` and `resolveServices` are exported too.
- Deprecated: the service props of `LabelEditor` (`sdk`, `materializer`,
  `resourceProvider`, `assetSources`, `assetLibrary`, `assetRevision`,
  `printers`, `printerId`, `onPrinter`, `onStorageSettings`,
  `onOpenTemplate`, `onChooseData` and `persistData`). They keep working
  until the next major release, and a prop wins over the same service given
  through `setStudioServices`.
- The adapter from the SDKs' WebAssembly modules is in `/engine`:
  `createPrinterSdk(studio, printers, { diagnostics, onCall })` adapts the
  Studio SDK's module and the printer SDK's module that the host loads
  (`StudioSdkWasm` and `PrinterSdkWasm` type them), and the package depends
  on neither `@makersbrain/studio-sdk` nor `@makersbrain/printer-sdk`.
  `createPrinterMethods(printers)` makes the printer methods of the printer
  module alone. `BrowserSdk.buildInfo` is the Studio SDK's build and
  `printerBuildInfo` the printer SDK's; `sdkBuildTitle` writes the footer's
  tooltip. On the unreleased layer entry points,
  `isSheetPlan`, `SheetPlan`, `SheetPlanInput`, `SheetOptions`,
  `SheetDefinition`, `SheetGridDefinition`, `SheetExplicitDefinition`,
  `SheetSlot`, `SheetFillOrder`, `SheetExporter` and `SheetDiagnostic`
  moved from `/output` to `/engine`, and `assertDocumentReadyForOutput` to
  `/core`. The root entry is unchanged.
- The data file readers are in the package. `/data` exports
  `openDataFile(file, signal, workers)` with its `DataFileWorkers` types,
  `dataFileAccept`, `maxDataFileBytes`, the data table limits and helpers
  (`maxRows`, `maxColumns`, `maxCells`, `maxCellLength`, `maxTables`,
  `checkShape`, `tableBuilder`, `normalizeTable`, `quotedIdentifier`) and
  the worker protocol (`FileRequest`, `FileReaderUrls`, `FileReply`,
  `FileRequestHandler`, `installFileWorker`, `replyToFileRequest`). The
  readers are worker entries that the host starts: `/data/workers/text`,
  `/excel`, `/parquet`, `/sqlite` and `/duckdb`. SQLite and DuckDB load
  their WebAssembly from URLs the host sends with each request.
  `@duckdb/duckdb-wasm`, `sql.js`, `hyparquet`, `hyparquet-compressors`,
  `ssf` and `fflate` are optional peer dependencies: install the ones of
  the readers you start.

## 0.1.0 - 2026-08-29

- Added the reusable Svelte 5 editor and installable offline PWA.
- Added canonical v4 SDK adapters, persistence, templates, and print routes.
- Added the synthetic licensed catalogue and publication policy checks.
- Added a usable IndexedDB document library, editable guides and view controls.
- Made pending WebUSB response reads cooperatively cancellable.
- Added aspect-preserving resize, template transform controls, capability-based
  media limits, library rename/delete, themes, private collection export, and
  offline PDF/File System Access browser acceptance.
- Added package-consumer, notices, PWA update, checksum, and release gates.
