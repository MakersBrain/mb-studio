<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
# v5 corpus check

Story E1-11 of [the E1 stories](../../docs/stories/e1-v6-schema.md) built
the corpus of v5 files that the one-time v5 to v6 converter in
mb-studio-sdk (`tools/convert-v5`) is tested on. The files are committed in
the SDK, at `tools/convert-v5/fixtures/v5/`, where the SDK records the
thermal output of each. This development script checks that today's editor
still opens, saves and prints every one of them exactly as the editor did
when the corpus was written.

```sh
# Check against the SDK at .github/studio-sdk-ref (CI runs this):
npm run check:v5-corpus
# The same check against another SDK commit or clone:
MB_STUDIO_SDK_DIR=<clone> npm run check:v5-corpus -- --sdk-ref <commit>
```

The corpus is read with `git show` from the sibling mb-studio-sdk checkout,
or the clone `MB_STUDIO_SDK_DIR` points at.

## What it checks

Story E3-07 gave the check its present form, for the convergence of
E3-07 to E3-15, which changes the in-memory model on purpose and must not
change a saved file or a printed label. For each corpus file `<name>`
(`check.ts`):

- `<name>.mbs.json` is opened with `parseV5Document`, as the editor opened
  a file before E3-23, and saved with `serializeV5Document` and the carry the
  open filled. The fourteen synthetic files, which the editor wrote, must
  come back byte for byte. The four known files of Appendix A were not
  written by the editor: each must equal its copy in this repository until
  E3-23 replaced the copies with the converted goldens, save back to an equal
  document and keep its bytes from the second save on. `product-label` is
  the one file the first save changes: the editor gives its contain-fit
  image an `aspect` constraint and an `auto` dither, and the check allows
  exactly those two fields.
- `<name>.thermal-input.json` must equal `toThermalDocument` of the
  document as opened, with the same carry, byte for byte: what the editor
  sends to the SDK to print, preview, export or measure it. For a file
  without editor state the id and times the editor invents are replaced by
  `editor-invented-id` and `1970-01-01T00:00:00.000Z`; they only reach the
  editor state extension, which the SDK does not read.
- `<name>.editor.json` is the in-memory model as `parseDocument` read the
  file when the corpus was written, and it is not compared with today's
  model. It is exactly what a build before E3-07 stored in IndexedDB for
  that file, so `checkStoredEntries` converts it as the browser converts
  such an entry when it reads it (`storedDocuments.decode`) and compares
  the result with `<name>.mbs.json`: byte for byte for the fourteen
  synthetic files; for `atelier-products` and `example-label` as values,
  because the editor writes other whitespace than those files; and for
  `product-label` and `sdk-v5-text` with the paths the editor adds to a
  file without editor state listed in `check.ts`. Those two were recorded
  without the id and times the editor invents, which an entry always holds:
  the stand-ins below fill them. A story that changes the model or the v5
  writer keeps this passing, for example by converting `version: 4` entries
  with a frozen copy of the writer from before its change. The SDK keeps
  the file as the converter's parity input (E1-13), and the checklist reads
  it as the record of what each file holds.

A changed byte in a saved file shows in one of the first two: a byte the
editor writes differently fails the save, and a value it reads and writes
back changes the thermal input. `packages/studio-editor/tests/pure/v5-corpus.test.ts`
proves both, that a changed thermal input fails too, and that an old entry
converted with a renamed model field fails the stored-entry check.

The check also fails when:

- a field of `mb-label-v5.schema.json` (read at `.github/studio-sdk-ref`), of
  `EditorMetadata` (read from its TypeScript declaration with the compiler)
  or of the two `makersbrain.render:*` extensions appears in no corpus file.
  Element kinds are checked one by one, so a common field such as
  `opacityPermille` must appear on each kind. Every enum value and every
  literal of a union must appear, and so must each JSON type of a field that
  allows more than one, such as `string` or `null`, and both `true` and
  `false` of every boolean. Values the editor never writes are exempt, each
  with its reason in `check.ts`: `version` 4, text `fontStyle: normal` and
  `underline: false`, an SVG's `preserveAspect: false`, and `false` for the
  editor state's `fitToBox` and the image rendering's `invert`.
- a line of Appendix B that no type can express holds in no file
  (`checklist.ts`), such as a name longer than 256 characters, two resources
  with the same bytes or an id the v6 id pattern refuses.

Until E3-07 the script also built the corpus, from the editor's model
types (`corpus.ts`, `generate:v5-corpus`). The corpus is final, and those
builders would have broken with the first convergence step, so E3-07
removed them; the check reads its inputs from the SDK's committed files.

## Lifetime

This tool lives only as long as the converter. It is deleted with
`tools/convert-v5` once E3 has converted the team's files (D6), together with
the `check:v5-corpus` script and the root `vite-node` and `typescript`
devDependencies this tool added (the editor package keeps its own
`typescript`). The check describes the v5 editor. Since E3-23 the editor
reads and writes v6, and CI runs `check:v6-corpus` in its place; the check
still runs by hand on the v5 forms that `formats/v5-file.ts` keeps for it and
for the tests until E3-25 deletes them, and the known files in this
repository, now the converted goldens, are compared by
`packages/studio-editor/tests/known-files.test.ts` instead. Do not change the
corpus.
