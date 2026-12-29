<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# v6 corpus check

Story E3-21 of [the E3 stories](../../docs/stories/e3-editor-v6.md) adds
this guard for after the switch to v6. mb-studio-sdk commits the v5 corpus
converted to v6, at `tools/convert-v5/fixtures/expected/`, with the thermal
record of each file and, in `fixtures/thermal-plan/records.json`, the
protocol plans of story E2-02. This development script checks that the
editor opens every converted golden as a v6 file and that the engine prints
it as recorded.

```sh
# Check against the SDKs at .github/studio-sdk-ref and printer-sdk-ref (CI runs this):
npm run check:v6-corpus
# The same check against another SDK commit or clone:
MB_STUDIO_SDK_DIR=<clone> npm run check:v6-corpus -- --sdk-ref <commit>
```

The corpus is read with `git show` from the sibling mb-studio-sdk
checkout, or the clone `MB_STUDIO_SDK_DIR` points at, and the printer
module's error codes from the sibling mb-printer-sdk checkout, or
`MB_PRINTER_SDK_DIR`. The modules are the Node builds the editor links.

## What it checks

For each converted golden `<name>` (`check.ts`):

- `<name>.mbs.json` is opened with the flat reader of story E3-16
  (`readFlatFile`), its resources' bytes are taken out of the document as
  the editor keeps them, and the document is written as the editor's
  outputs send it to the engine (`engineDocument`, which applies the shared
  to-v6 step of `core/v6-document.ts` and gives the profile the raster the
  label prints with).
- `renderPage` of its first page, through the profile it prints with, must
  give the raster of `<name>.thermal.json`: its `v6` raster where it has
  one, else its `editor` raster. Every pixel must be opaque black or white,
  and the size, the count of black dots and the SHA-256 of the dots packed
  eight to a byte must match.
- Each plan record whose documents are all goldens, 284 of them, is
  replayed through the engine's `planPrint` (the editor's `Engine` in one
  host) with the record's printer and options. The printer module's plan
  must have the record's length and SHA-256, or its error the code of the
  record's error text. A record of a golden with a `v6` raster expects the
  plan of `fixtures/engine-print.json`.
- Each such record is replayed again through the editor's own print, the
  adapter's `planPrint` (`createPrinterSdk`, which sends the `Engine`'s
  `planPrint` a v6 `PrintSource` of the documents as it writes them, story
  E3-21b), twice: with the record's goldens opened as the editor opens a
  v6 file, their bytes in the page's index, and with its v5 files
  (`tools/convert-v5/fixtures/v5`) opened as the editor opens them today,
  a continuous label prepared for output as the print routes prepare it.
  Each must give the same plan or error code.

`tests/pure/v6-corpus.test.ts` runs the same check, and shows that it
fails when one pixel of a raster or one byte of a plan differs, through
either print. The reading
of the corpus and the packing of a raster are in `corpus.ts`, apart from
the editor's modules, so that the browser test of the thermal preview
(`tests/browser/v6-output.spec.ts`) compares three files of the v5 corpus
with the same records.

CI runs it in place of `check:v5-corpus` since E3-23, which made the
editor read and write v6.
