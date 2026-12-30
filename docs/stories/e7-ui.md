<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# E7 stories: Home, swatches, export and proof

Epic E7 is phase 7 of the [universal editor plan](../universal-editor-plan.md),
in release 1.0. It builds the screens of designs U1, U3, U5 and U6, and the
parts of U4 that follow the output, that the earlier epics leave: Home's
**New** by type, with the output each type gets; swatches and spot channels,
with one colour picker for every colour input; the output the editor works
towards, shown in the meta bar and in the Output section of the inspector;
one export dialog for every format; and the read-only **Proof** view. It
finishes the copy, so that Studio says "design" and "page" where it means
them, gives the editor a way to show French, and owns the French batch
before release 1.0 (decision D7). The Pages panel of U2 is E3's, the Output
panel and Review's Print tab of U4 and U5 are E6a's, and the import notice
of U6 is E5's (Appendix B).

E7 is the most user-facing epic. Each story is written for the maker
(decision D2), a maker or small workshop using Studio standalone, and names
the workflow it serves (decision D1): A (a card, flyer or leaflet printed on
an office or home printer, or sent to a print shop as a PDF), B (price tags
from inventory data, n-up on A4 with crop marks), or "labels unchanged" when
its purpose is that today's thermal labels keep working. Stories are in
English (decision D7). Every story gives its English copy, which E7-25a
and E7-25b translate. Most of the copy comes from the accepted prototype
(`integrations/asset-catalog/single-inspector.html`, cited below as
`prototype:N`), and each new string is marked "(new)". Accessibility (X4)
and the browser set (X1) are acceptance criteria of every story (shared
criteria 3 and 4).

Every claim about the code was checked on 2026-12-27 against mb-studio at
`68cbc74` (`origin/main`), mb-studio-sdk at `16d268b` and mb-printer-sdk at
`d7d1a3b` (the commits mb-studio pins in `.github/studio-sdk-ref` and
`.github/printer-sdk-ref`), and mb-ui at `aec8d62` (`.github/ui-ref`), which
no story changes. The prototype was read at the same mb-studio commit. The
stories of E3, E5 and E6a and the S7 spike were read on their open branches
after their reviews: `docs/e3-stories` at `6774150` (PR #99,
`docs/stories/e3-editor-v6.md`), `docs/e5-stories` at `2a54193` (PR #98,
`docs/stories/e5-registries.md`), `docs/e6a-stories` at `ca9310e` (PR #97,
`docs/stories/e6a-outputs.md`) and `docs/s7-zip-package` at `3c723b0`
(`docs/spikes/s7-zip-package.md`). Line numbers in those files are at those
commits. Where the plan or the prototype disagrees with the code, the
stories follow the code and Appendix D records the difference.

Paths are short where the folder is clear: `model/`, `core/`, `engine/`,
`formats/`, `output/`, `persistence/`, `sources/` and `ui/` are under
`packages/studio-editor/src/`; `App.svelte`, `home/` and `review/` are under
`apps/pwa/src/`. `:N` after a file is a line in the file named last.

E7 comes after E3, E4, E5 and E6a (plan 8). The stories of E3, E5 and E6a
are written, and on 2026-12-27 the product owner accepted the recommended
answer to each of their questions. E7 names their story numbers and is
written to those answers; Appendix B lists every line between the epics
and the questions of other epics that E7 reads. E4's stories are not
written yet (they wait for S2 and S4), so Appendix B also lists what E7
needs from E4.

## Settled before these stories

- **U1 to U6 are accepted.** On 2026-12-21 the product owner accepted the
  prototype and the recommended answer to each of its 14 questions, which
  are now decisions (`docs/mb-studio-redesign-handoff.md:208-389`). The
  ones E7 reads:
  - group 1, decision 1: Card and Poster start with 3 mm bleed and crop
    marks, as "Print shop PDF"; Page starts with none (`:260-263`);
  - group 1, decision 2: a new label sheet gets a `label-sheet` output, and
    E7 replaces the prototype's **Label setup** with the Label sizes, which
    create a design with a thermal output and choose the printer in Review
    (D4) (`:264-270`);
  - group 1, decision 3: every length field uses the document unit from E3
    (`:271-273`);
  - group 1, decision 7: objects whose swatch is deleted keep its colour as
    a plain colour; Studio deletes at once and says so, and undo brings the
    swatch and its uses back (`:284-286`);
  - group 1, decision 8: an output whose spots are `process` prints ink
    spots in their fallback colour and leaves out the special roles
    (`:287-292`, S9);
  - group 2, decision 1: dithering and its threshold show for every black
    and white output (`:345-350`);
  - group 2, decision 2: changing an option in the export dialog does not
    change the output it came from, and saving the changes as a new output
    can come later (`:351-353`);
  - group 2, decision 3: **Export** in Review opens the same dialog, with
    the records chosen in Review (`:354-356`);
  - group 2, decision 4: cutter outputs are hidden everywhere in 1.0 and
    kept in files (`:357-359`);
  - group 2, decision 5: the proof is its own read-only view, opened from
    **Proof** in the meta bar, and is called Proof everywhere (`:360-365`).
- **One question from 20 December is decided by question 5:** whether
  Review for a design without data opens Export directly (`:184-188`).
  Stage 5 of the UI port left Review opening on **Print labels** until it
  was decided (`docs/mb-studio-ui-port-plan.md:87-90`). Question 5 asked it
  again, now that E6a-08's Print tab lists the design's outputs, and the
  owner decided on 2026-12-27 that Review opens on Print.
- **The UI port's first six stages are done** (`docs/mb-studio-ui-port-plan.md`):
  Home is the landing page (`home/StudioHome.svelte`), the Assets chooser
  covers graphics, fonts and templates, and Review
  (`review/ReviewView.svelte`) holds the tabs **Print labels**, **Label
  sheet**, **La Poste sheets** and **Export** (`:25-30`). Stage 6 left
  measuring between two layers and a reference object for align and
  distribute "for a later pass" (`docs/mb-studio-ui-port-plan.md:97-98`);
  question 9 puts them after 1.0.
- **The schema has what the screens need** (mb-studio-sdk `16d268b`,
  `schema/studio-v6.schema.json`; the generated types in
  `model/generated.ts`). A colour is `#RRGGBB`, `#RRGGBBAA` or
  `{ swatch: id }` (`ColorRef`, `generated.ts:54-57`). It is used by
  solid paints, gradient stops and pattern colours (`:22-50`), so by fills,
  strokes and page backgrounds, which are paints (`:336`, `:407-423`), by a
  box's face fills (`:235`), by barcode and QR colours (`:269`, `:280`) and
  by a story's character style (`:463`). A swatch has a name, an opaque
  `color`, an optional `cmyk` and `lab`, and an optional `spot` with a name,
  a book and a role: ink, cut, white, varnish, foil, score, perforation or
  engrave (`:514-544`). Every swatch reference resolves (rule 2) and spot
  names are unique (rule 9, `schema/studio-v6.md:219-252`). Swatches and
  paper colours are opaque (W4); a page's `paperColor` is a plain hex
  (`generated.ts:340`), so it never takes a swatch. An image's `rasterHint`
  sets its own dithering for black and white outputs, and the output's
  applies when it is left out (`:98-105`). The `outputs` description names
  a `label-sheet` profile for a label sheet (S10,
  `studio-v6.schema.json:30-34`), and `colour.spots` says what `process`
  does (S9, `:800`). A thermal output has a `dpi` and colour space `mono`
  (`:859`), `raster` applies to `mono` outputs only (`:804-812`), and a
  thermal output draws no marks (`:816`). A design has at most 200 pages
  (`:25`), and `display.unit` is `mm`, `cm`, `in`, `pt` or `px` (`:16-24`).
- **What the editor has today.** Every colour is chosen in a native
  `<input type="color">`: 13 inputs in the source, two of them in loops
  (gradient stops and box faces) and two for the tool defaults (Appendix D,
  P13). With nothing selected the inspector says "Select an element to
  inspect it." (`ui/components/Inspector.svelte:66-69`), so there is no page
  panel yet. The status bar holds the rendering mode, **SVG editor** or
  **Thermal preview** (`ui/components/LabelEditor.svelte:415-430`), which
  E3-44 renames **Design** and **Proof**. Exports are five File menu
  buttons and the same five in Review's Export tab (`App.svelte:657-677`,
  `:765-789`); PNG, PDF and SVG write `label.png`, `label.pdf` and
  `label.svg` (`:394`, `:404`), while the JSON and print PNG exports are
  named after the design (`:309`, `:415-416`). The editor package has no
  translation: its strings are English literals, and only the PWA has
  `tr` and `libraryText` (`apps/pwa/src/locale.ts:9-17`).
- **Design notes.** The active output (E7-11) is view state of the open
  design: it starts at the default output each time the design opens and is
  not saved, since saving it would need a schema field and a second way to
  say "default". The Output section of the inspector (E7-12) shows the
  active output and never edits it: the Output panel does (E6a-12b).
- **Way of working** (plan 10.7): each story becomes a GitHub issue; one
  agent implements it and another reviews it. A story is done when the
  browser suite passes, the thermal fixtures are byte-identical, the user
  guide is updated and the plan has a dated handoff line.

## Shared acceptance criteria

These apply to every E7 story, in addition to its own criteria:

1. **Labels unchanged.** A thermal label prints the same plan bytes as the
   E2-02 records (after E4's one re-baseline, plan 3.2), and the print
   specs pass. Thermal fixtures stay byte-identical. La Poste and the Google
   Sheets pages are unchanged.
2. **CI passes as it runs today.** mb-studio: `npm test`, `npm run check`,
   lint with the warning cap not raised (`--max-warnings 85`),
   `npm run format:check`, `npm run check:breakpoints`,
   `npm run test:package`, `npm run check:workflows`, the browser suite, the
   `engines` job and the visual baselines. A visual baseline that changes is
   updated in the same PR, with the reason.
3. **X1, the browser set.** Each story's browser spec runs in Chromium,
   desktop and the phone viewport. Home and its setup, the swatches and the
   colour picker, the export dialog and the Proof view are editing, export
   and system print, which X1 asks of Safari, iPadOS and Firefox too, so
   their specs (E7-01, E7-04, E7-07, E7-08a, E7-13a, E7-13b and E7-17)
   also run in the `engines` job in Firefox and WebKit: add them to the
   projects' `testMatch` (`playwright.config.ts:42-51`), which today holds
   only `engine-worker.spec.ts`. No E7 screen needs Web Bluetooth, WebUSB or
   Web Serial; a screen that names a printer works without one.
4. **X4, accessibility.** Every new action works from the keyboard with
   visible focus. Every new control is at least 44 px with a coarse pointer
   and at the phone viewport, which the touch target check of
   `tests/browser/viewports.spec.ts:157-169` proves for each new screen.
   Screen readers name every design type, size, page, swatch, output, format
   and proof, as each story's copy says. A view or dialog takes focus when it
   opens (its heading or its first field) and returns it to the control that
   opened it when it closes, by its close button, Cancel, the backdrop or
   Escape (U5).
5. **Both themes and every width.** Each new screen passes the contrast test
   of `tests/browser/theme.spec.ts:117` in light and dark, and fits without
   document scroll at the widths of `viewports.spec.ts:8-51`, to which E7-22
   adds the prototype's 390 × 844 and 1024 × 768. Only the light theme of U1
   to U6 was reviewed (handoff `:385`), so E7-22 adds the owner's review of
   the dark screenshots.
6. **Release 1.1 stays hidden.** No screen lists or offers a `cut` output,
   the cut file format or the cut proof; a file that has a cut output keeps
   it on save (group 2, decision 4).
7. **D4.** No screen writes a route, device, printer id, account or token
   into the design. A printer model and a media preset are intent and may be
   written (`studio-output-profile.md`, rule 11).
8. **English copy** is as written in the story, or as the review changes it
   (D7). A story's new strings go through E7-24's message catalogue once it
   has landed, and before that are English literals that E7-24 moves.
   Strings of the PWA that pass through `tr` or `libraryText` keep both
   arguments, the French one marked for E7-25b when the English changes.
9. **Lengths** are shown in the document's unit (E3-40) and stored in
   micrometres.
10. **Each story updates the section of the user guide it changes** (plan
    10.7); E7-21 covers the rest and the device guide. The plan gets one
    dated handoff line per story.
11. Tools run in the dev shells (the shared `web` profile of
    `~/projects-caddy/nix-dev-shells`), compiling cargo commands run as
    `cargo reapi -- <args>`, and every new dependency has its licence
    recorded (`npm run check:licenses`). No story adds a dependency.

## Sizes and test levels

| Size | Effort for one developer |
| --- | --- |
| S | up to 1 day |
| M | 1 to 2 days |
| L | 2 to 3 days. Anything bigger is split. |

| Test level | Meaning |
| --- | --- |
| unit | Vitest in `packages/studio-editor/tests` and `apps/pwa` |
| browser | the Playwright suite and the visual baselines, in Chromium |
| engines | the same spec in Firefox and WebKit, in CI's `engines` job |
| emulator | a print to `mb-printer-emulator`, run by hand on a Linux machine |
| manual | a check on a device, a browser or a service that CI does not have, or an owner review |

## Where each screen lives

| Screen | Design | Today | After E7 | Stories |
| --- | --- | --- | --- | --- |
| Home's New | U1 | Blank design, Print shop, Label, Template and Start with data cards (`home/StudioHome.svelte:198-341`) | six design types with their sizes and outputs, a setup page, the Open a file, Template, Start with data and Print shop cards, recent templates | E7-01 to E7-05 |
| Pages panel and strip | U2 | none | E3-33 to E3-36 | E3 |
| Swatches, spot channels, colour picker | U3 | 13 native colour inputs | the Swatches panel and editor, one colour picker, dashed special lines on the canvas | E7-06 to E7-10 |
| Output panel, On this device | U4 | none | E6a-07, E6a-12a, E6a-12b | E6a |
| App bar's primary button, Print menu's first item | U4, U5 | print the current label (`App.svelte:696-735`) | print the default output through its binding (E6a-07); Export entries beside them | E6a-07, E7-15 |
| Active output, page panel, Output section of the inspector | U4; plan 7, "Panels that depend on the profile" | the status bar's rendering mode (`LabelEditor.svelte:415-430`) | the output and **Proof** in the meta bar; the page panel for an empty selection, with the active output's Output section | E7-11, E7-12 |
| Export dialog | U5 | five buttons in the File menu and in Review's Export tab (`App.svelte:657-677`, `:765-789`) | one dialog, opened from the File menu, the app bar and Review | E7-13a to E7-15; E7-16 (optional) |
| Review's Print tab | U5 | Print labels, Label sheet (`review/ReviewView.svelte:25-30`) | E6a-08, E6a-11 | E6a |
| Proof | U6 | the thermal preview on the canvas; E3-44 makes it the status bar's read-only Proof mode | a read-only view for every output kind but cut, with what changes | E7-17 to E7-19 |
| Import notice | U6 | none | E5-25 | E5 |

## Order

```text
Track A, Home (U1)          E3-39 -> E7-01 -> E7-02
                            E7-01 + E6a-03 -> E7-03;  E7-01 to E7-03 + E3-40 -> E7-04
                            E7-01 -> E7-05
Track B, swatches (U3)      E3-23 -> E7-06 -> E7-07 -> E7-09
                            E7-06 -> E7-08a -> E7-08b;  E7-06 -> E7-10
Track C, output in the      E3-34 + E3-44 -> E7-11 (first: E7-09, E7-12, E7-13a and E7-17 read it)
editor (U4)                 E7-11 + E3-38 + E6a-12b -> E7-12
Track D, export (U5)        E5-06 + E5-13 + E5-20 -> E7-13a -> E7-13b -> E7-14
                            E7-13b + E6a-07 + E6a-08 -> E7-15
Track E, proof (U6)         E7-11 + E3-44 + E4 + E6a-05 -> E7-17 -> E7-18
                            E7-17 + E6a-04a + E6a-11 -> E7-19
Track F, copy, language     E3-34 -> E7-23;  E3-23 -> E7-24
and checks                  E7-01 to E7-19 -> E7-20 -> E7-21
                            E7-20 + E7-24 -> E7-25a, E7-25b
                            E7-01 to E7-20 -> E7-22
Optional, last              E7-13b + E3-28 + S7's real-Drive check -> E7-16
```

- **Nothing starts before E3's switch.** Every E7 screen works on the v6
  document of E3-23. The first to start are E7-01 (after E3-39), E7-06 and
  E7-24 (after E3-23), and E7-11 and E7-23 (after E3-34, which shows one
  page at a time and adds the canvas footer).
- **E7-11 goes first in track C.** The active output is read by E7-09,
  E7-12, E7-13a and E7-17. Each of them uses the default output until
  E7-11 lands, so none waits for it; E7-11 itself needs only E3-34 and
  E3-44, and its chip opens the Output panel once E6a-12a lands.
- **Tracks D and E wait for E4, E5 and E6a.** The export dialog needs E5's
  registry, its export contract and adapters, which need E4's backends; the
  proof needs E4's `renderPage` and E6a's marks and imposition.
- **The copy pass comes after the screens.** E7-20 runs once the screens
  exist, so their new strings are in it; E7-22 checks the screens with the
  final copy; E7-25a and E7-25b translate it.
- **Three agents.** One way to keep three busy: agent 1 takes track A, then
  E7-20, E7-21 and E7-25a; agent 2 takes E7-11 as soon as E3-34 lands, then
  track B and E7-12; agent 3 takes E7-23 and E7-24 while it waits, then
  tracks D and E, then E7-25b. E7-22, E7-25a and E7-25b close 1.0; E7-16
  is optional and comes after them, if at all (question 8).
- **Questions:** on 2026-12-27 the owner accepted every recommended answer
  (see "Decisions on the open questions"). The stories that read a
  decision are E7-11 and E7-17 (question 1), E7-01 (questions 2 and 3),
  E7-04 (question 3), E7-02 (question 4), E7-15 (question 5), E7-24, E7-25a
  and E7-25b (question 6), E7-23 (question 7) and E7-16 (question 8);
  question 9 has no story.

## Stories

### E7-01 Choose a design type and a size on Home

As a maker starting something new, I want Home to ask what I am making and
show its sizes, so that one click on a size opens a design of that size
with the output it needs (U1, W10).

- **Repository:** mb-studio.
- **Serves:** A, B; labels unchanged.
- **Tasks:**
  1. Under Home's heading "What are you making?"
     (`home/StudioHome.svelte:189`), a row of six design types, a group
     named "New design by type" (prototype:15814-15816, `designTypes` at
     prototype:16177-16242): Label, Label sheet, Page, Card, Poster and
     Custom size, each a button with its name and one line of text.
     Choosing a type opens its sizes in place under the row and names the
     output the design will get (prototype:17036-17057); choosing it again
     closes them. One tray is open at a time.
  2. This story builds the trays of Page, Card, Poster and Custom size;
     E7-02 builds Label's and E7-03 Label sheet's. Page: A4 (210 × 297 mm),
     US Letter (215.9 × 279.4 mm) and A5 (148 × 210 mm), with US Letter
     first where the print region is the United States
     (`preferredPrintRegion`, `core/print-products.ts:191-198`). Card:
     Business card (85 × 55 mm, or 88.9 × 50.8 mm in the United States, as
     today's chip of 89 × 51 mm, `App.svelte:91`), Postcard
     (148 × 105 mm) and Square (100 × 100 mm). Poster: A3 (297 × 420 mm),
     A2 (420 × 594 mm) and 18 × 24 in (457.2 × 609.6 mm). Custom size has
     no sizes; its tray offers "Set the size" (E7-04). Each size is a
     button with an outline of its proportions, its name and its size.
  3. One click on a size creates the design through `createDesign`
     (`App.svelte:281-303`, a v6 document after E3-39) and opens the
     editor. The design has one page of that size, in millimetres (E3-40's
     default, E3 question 8), and one output at 300 dpi, since every profile
     Home creates has a `dpi` (E3-39 task 2):
     - Page: no bleed; a `pdf` output "Home or office print", sRGB, spots
       `process`, no marks (W10; question 3);
     - Card and Poster: 3 mm bleed on the page; a `pdf` output "Print shop
       PDF", sRGB, spots `separate`, crop marks and bleed on (group 1,
       decision 1; prototype:16254-16261);
     - Custom size: through E7-04, with a `pdf` output "PDF", the name E3-39
       gives a blank design's output.
     The design is named after its size ("A4", "Postcard"), as Home names
     designs today (`StudioHome.svelte:206`), and the status says "Created
     {title}." (`App.svelte:302`).
  4. Each tray ends with "More options", which opens E7-04's setup with the
     type and its first size.
  5. Under the types, the start cards: **Open a file** (prototype:15820),
     which opens any file E5's registry opens (`accept('open')`, E5-06),
     Studio files included, and shows E5-25's notice; **Template**, which
     keeps "Choose template" and "Open from My Drive" and gives its own
     "Open a file" (`StudioHome.svelte:325-333`) to the new card, so Home
     has one; **Start with data** as today (`:337-341`); and **Print
     shop**, today's country and product list (`:222-255`), which question
     2 keeps. Home keeps E5-26's drop of a file to open it.
     The **Blank design** card (`:198-221`) goes, its sizes now Page, Card
     and Custom size, and so does the **Label** card (`:256-310`), which
     E7-02 replaces.
  6. "Continue {title}" (`:191-196`), Recent (`:343-360`) and the bar's
     **Storage and sync** and **Assets** stay.
  7. Keyboard: Tab reaches each type; Enter or Space opens its tray and
     moves focus to its first size; Escape closes the tray and returns focus
     to the type. Coarse pointers keep the 2.75rem minimum of
     `StudioHome.svelte:541-553`.
- **Acceptance criteria:**
  - Each size of Page, Card and Poster opens a one-page design of exactly
    that size with the output above, which `Engine.validate` accepts.
    `tests/browser/home.spec.ts:11` ("Home is the landing page and a blank
    design opens the editor at its size") and `:24` are rewritten for the
    types.
  - A Card's saved output has `marks.crop` and `marks.bleed` true and its
    page a bleed of 3,000 µm.
  - Screen readers name each type "{name}, {text}" with its pressed state,
    each tray "{type} sizes" and each size "{name}, {width} × {height}
    mm".
  - The Home spec runs in the `engines` job (shared criterion 3).
  - At the phone viewports of `viewports.spec.ts` the types fit without
    document scroll, and every target is 44 px with a coarse pointer.
- **Test level:** unit, browser, engines.
- **Size:** L.
- **Depends on:** E3-39 (Home creates v6 designs with outputs), E3-40;
  E5-06 and E5-25 for Open a file (until they land, the card opens today's
  file input, `StudioHome.svelte:328-331`); questions 2 and 3.
- **English copy** (from the prototype unless noted):
  - Group "New design by type". Types and their lines: "Label", "Thermal
    label stock"; "Label sheet", "Sheets of labels" (new: the prototype's
    "Avery and other sheets" names a brand the catalogue does not hold,
    Appendix D, P6); "Page", "A4, Letter, A5"; "Card", "Business card,
    postcard"; "Poster", "A3, A2, 18 × 24 in"; "Custom size", "Any size and
    unit".
  - Tray: "Output: {output}. Change it later in Output.", where {output}
    is "PDF for home or office print" (Page), "PDF for a print shop: 3 mm
    bleed, crop marks" (Card, Poster) or "PDF" (Custom size); "More
    options"; for Custom size "Width and height in mm, cm, in, pt or px."
    and "Set the size".
  - Sizes: "A4", "US Letter", "A5", "Business card", "Postcard", "Square",
    "A3", "A2", "18 × 24 in", each over "{width} × {height} mm".
  - Output names: "Home or office print", "Print shop PDF", "PDF".
  - Cards: "Open a file", "A Studio file, a PDF, SVG, Illustrator or
    PowerPoint file, or an image. See what stays editable first." (the
    prototype's line, with Studio and Illustrator files added after E5-08
    and E5-23); "Template", "Start from a saved design in this browser or
    in My Drive." (today's line, `StudioHome.svelte:313`, without "a
    file"); "Start with data" and "Print shop" keep today's text.
  - Status: "Created {title}." (today's).

### E7-02 Start a label from its size

As a maker with a thermal printer, I want the Label type to offer my
printer's label sizes, so that one click starts a label that prints on it
without asking (U1; group 1, decision 2; D4).

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:**
  1. The Label tray lists the label stock that `loadStockGroups` returns
     (`output/print/stock.ts:20-41`, called at `App.svelte:621`), as Home's
     "Label stock" select does today (`StudioHome.svelte:259-270`): every
     printer's printable presets, the selected printer's group first, each
     group headed by its printer's name. The tray shows the first group's
     sizes, at most eight with "More sizes" for the rest, and the other
     printers' groups folded under their names; each size has its name and
     size (`stockSize`, `stock.ts:53-56`). Opening the tray loads the printer
     module if it is not loaded yet, E5-31's first use, and shows "Loading
     label sizes…" meanwhile. Only when the lookup returns nothing (no
     printer module, or every lookup failed) does the tray list three
     common sizes, 40 × 30, 50 × 30 and 50 × 50 mm (prototype:16184-16188),
     with no printer model (question 4).
  2. One click creates a one-page design of that size with a thermal
     output, at 300 dpi unless said below. From a printer's stock, the
     output names the printer model and the preset (`printer.model`,
     `media.preset`; rule 11; ids unique per model after E6a-02), takes the
     printer's resolution, and takes continuous media when the preset is
     continuous and the printer supports it, as `chooseStock` does today
     (`StudioHome.svelte:113-128`); a round preset gives the page a round
     trim. Otherwise the output has no model and the selected printer's
     resolution, else 300 dpi (`App.svelte:603`). It is named "Thermal {w} ×
     {h} mm, {dpi} dpi" (E3-38, E3-39), writes `marks.registration` `none`,
     and the design is named "Label", as today (`StudioHome.svelte:142`).
  3. The printer is chosen where the design prints (D4). When the size came
     from a printer's stock, that printer becomes the selected printer, as
     today (`App.svelte:300-302`), which E3 keeps; once E6a-07 lands, the
     output's first print proposes it (E6a-07 task 3). The status says
     "Created {title} for {printer}.".
  4. Today's Label card (`StudioHome.svelte:256-310`) goes. Its fields go
     to: Width and Height to E7-04's setup ("More options"); **DPI** to the
     thermal output's resolution, which comes from the printer or the
     printer model and which E7-04 asks for only when the output names no
     model (U4, "No model"), then the Output panel's form (E6a-12b);
     **Shape**, **Bleed**, **Safe inset** and **Show cut line** to Page
     setup (E3-38); and **Registration marks**, today's
     `media.registrationMarks` (E3-14 maps it to the profile's
     `marks.registration`), to nothing for a new label: a thermal output
     draws no marks (`studio-v6.schema.json:816`), a converted label keeps
     its setting, and registration marks are offered for cutter outputs only
     (E6a-12b task 3, E6a question 7).
  5. Home's stock tests (`tests/browser/home.spec.ts:101` the resolution
     from the printer and the bleed, `:115` stock looked up by printer and
     selecting that printer, `:146` only what each printer prints, with
     exact sizes) move to the tray. `:132` (any printer's stock in Media &
     zones) is E3-38's, with Page setup.
- **Acceptance criteria:**
  - A size from the M110S stock creates a design whose output names
    `m110s` and the preset, prints in `mb-printer-emulator` without asking
    for a printer, and gives the plan bytes of a label made today from the
    same stock.
  - With no printer selected, the tray still lists every printer's stock;
    with the printer module's lookup stubbed to fail, it lists the three
    sizes, which create designs with no model at 300 dpi that
    `Engine.validate` accepts.
  - A continuous preset on a printer without continuous media gives a
    label of fixed length, as today (`StudioHome.svelte:124`).
  - Screen readers name each size "{preset name}, {size}"; the tray is a
    group named "Label sizes", and each printer's group is named after the
    printer.
- **Test level:** unit, browser, emulator.
- **Size:** M.
- **Depends on:** E7-01; E6a-02 (unique preset ids); E3-38 (the thermal
  profile and its `printer.model`); E5-31 (the printer module on first
  use); E6a-07 for the proposal, which the story does not wait for;
  question 4.
- **English copy:**
  - "Output: Thermal label on {printer}, {dpi} dpi. Change it later in
    Output." (prototype); without a printer, "Output: Thermal label,
    {dpi} dpi. Choose the printer when you print." (new).
  - "Loading label sizes…" (new); "More sizes" (new); "Label sizes are
    unavailable. Enter a size in More options." (new).
  - Sizes: the preset's name over "{w} × {h} mm", "{w} mm continuous" or
    "{w} mm wide" (today's `stockSize`); the common sizes "40 × 30 mm",
    "50 × 30 mm", "50 × 50 mm".
  - Output name "Thermal {w} × {h} mm, {dpi} dpi" (E3-38).
  - Status: "Created {title} for {printer}." or "Created {title}."
    (today's).

### E7-03 Start a label sheet from the sheet catalogue

As a maker printing price tags on A4 label sheets, I want the Label sheet
type to offer the sheets Studio knows, so that the design is one label the
size of a slot, with an output that prints it n-up (U1, S10).

- **Repository:** mb-studio.
- **Serves:** B.
- **Tasks:**
  1. The Label sheet tray lists the sheets of E6a-03's catalogue (today's
     three presets in `packages/studio-editor/assets/sheet-layouts.json`
     and `a4-4up-a6`), each with its slot size and how many fit on which
     paper (prototype:16190-16197). The sheet the `sheet` preferences name
     (`layoutId`; `preferences.ts:18`, `output/sheets/types.ts:50-55`)
     comes first, and a `lastCustomGrid` there adds "Custom sheet" with its
     slot size. These are the defaults that plan 6 and
     `output/output-binding.ts:28-29` give Home for a new `label-sheet`
     profile; E3 keeps them for its temporary sheet export (E3-21 task 5)
     and leaves them to E7 (E3 Appendix A, `e3-editor-v6.md:2834`).
     E6a-11's "New label sheet output" in Review reads the same
     preferences.
  2. One click creates a design with one page the size of the slot (a label
     sheet prints exactly one page, D5 and U4) and one `label-sheet`
     output: named after the sheet; sRGB at 300 dpi (E3-39 task 2), spots
     `process`; the sheet written
     as the catalogue's grid (`kind: grid`, E6a question 4); the
     preferences' fill order, else `row-major`; first slot 0; no marks;
     `pages` naming the one page (prototype:16246-16253, :17093). The
     design is named "Label sheet".
  3. Creating it records the sheet in the `sheet` preferences, as the sheet
     panel does today (`rememberSheet`, `App.svelte:495-498`), so the next
     label sheet starts there.
  4. "More options" opens E7-04's setup for a label sheet.
- **Acceptance criteria:**
  - Each catalogue sheet creates a design whose page is exactly its slot,
    66.675 × 25.4 mm included, and whose output E6a-11 prints n-up;
    `Engine.validate` accepts it, and the output's kind is `label-sheet`
    (S10).
  - With `sheet` preferences naming `a4-105x42-2x7` and `column-major`,
    that sheet comes first and the new output fills down.
  - Screen readers name each sheet "{name}, {w} × {h} mm, {n} per
    {paper}".
- **Test level:** unit, browser.
- **Size:** M.
- **Depends on:** E7-01; E6a-03 (the catalogue); E6a question 4.
- **English copy:**
  - Tray: group "Label sheet sizes"; each sheet's catalogue name over "{w}
    × {h} mm · {n} per {paper}", {paper} "A4" or "Letter"; "Custom sheet"
    (E6a-11); "Output: Label sheet, no marks. Change it later in Output."
    (prototype).
  - Output name: the sheet's catalogue name, such as "A4 · 70 × 36 mm · 3
    × 8" (E6a-03), or "Custom sheet".

### E7-04 Set up a new design

As a maker who knows the size, the unit, the number of pages and the
output, I want a setup page before the design opens, so that a two-page
flyer in inches with a print shop PDF starts right (U1; group 1,
decision 3).

- **Repository:** mb-studio.
- **Serves:** A, B.
- **Tasks:**
  1. "More options" in a tray, and "Set the size" for Custom size, open the
     setup page in Home's place (prototype:17127-17175), titled "New
     {type}", with **Home** to go back. Its heading takes focus.
  2. The main area: "Choose a size" with the type's sizes and "Custom", or
     "Your page" for Custom size; a preview of the page with its bleed, and
     a second sheet behind it when there are several pages; under it the
     summary of pages, size and bleed.
  3. The side panel "Setup": **Name**, with the default name of E7-01 to
     E7-03 as its placeholder; **Width**, **Swap width and height**,
     **Height**; **Unit**, the units of E3-40 (mm, cm, in, pt, px), stored
     as `display.unit`; **Pages**, 1 to 200 (schema `:25`, E3-33);
     **Bleed** in the unit; and **Output**: "Prints or exports as", a
     select of Thermal label, Label sheet, Page print, PDF and Image, with
     the kind's line. Cut is hidden (D3). For Label sheet a **Sheet** select
     from E7-03's list appears (new), and Pages is fixed at 1 with its hint;
     for Thermal label the size list is E7-02's, and **Resolution (dpi)**
     shows when the size names no printer model (U4, "No model"), starting
     at the selected printer's resolution, else 300.
  4. Values convert when the unit changes and are stored in micrometres.
     Width and height go from 1 to 5000 mm (prototype:17120), bleed from 0
     to 10 mm (prototype:17165).
  5. The output is the type's default (E7-01 to E7-03) while the kind is
     the type's; another kind gets that kind's defaults: thermal as E7-02,
     label sheet as E7-03, page print "Office printer" (sRGB, no marks), PDF
     "PDF", image "Image" (sRGB), each at 300 dpi (E3-39 task 2).
  6. A problem shows under the form as it happens, and **Create design** is
     disabled while there is one: a size out of range, or a label sheet
     whose page is not the slot size.
  7. **Create design** creates the design with these values and opens the
     editor, as a size does. Escape or **Home** returns to Home with the
     type's tray open and focus on "More options".
- **Acceptance criteria:**
  - A Card set up as two pages of 4 × 6 in with 0.125 in bleed gives two
    pages of 101,600 × 152,400 µm with a bleed of 3,175 µm,
    `display.unit` `in`, and a "Print shop PDF" output.
  - A label sheet set up with a page that is not the slot size cannot be
    created and says why; choosing the slot size or another output clears
    the problem.
  - Pages refuses 0 and 201; the label sheet hint is the field's
    description (`aria-describedby`).
  - Keyboard only: a design is set up and created, and Escape returns focus
    to "More options".
  - A Thermal label of a custom size shows **Resolution (dpi)** and saves
    it as the output's `dpi`; a size from a printer's stock does not ask.
  - Every field is 44 px with a coarse pointer, and the page fits at the
    phone viewport without document scroll. The spec runs in the `engines`
    job.
- **Test level:** unit, browser, engines.
- **Size:** L.
- **Depends on:** E7-01, E7-02, E7-03; E3-40 (units); E3-33 (several
  pages); question 3.
- **English copy** (from the prototype unless noted):
  - Title "New {type}": "New label", "New label sheet", "New page", "New
    card", "New poster", "New design"; "Home".
  - "Choose a size" or "Your page"; "Custom", "Any size"; summary "{n}
    page" or "{n} pages", then " · {w} × {h} {unit}", then " · {bleed}
    {unit} bleed" when there is bleed.
  - Panel "Design setup"; "Setup"; "Name"; "Width"; "Swap width and
    height"; "Height"; "Unit"; "Pages"; "Bleed ({unit})"; "Output";
    "Prints or exports as"; "Sheet" (new); "Resolution (dpi)" (E6a-12b);
    the kinds "Thermal label",
    "Label sheet", "Page print", "PDF" and "Image", each followed by its
    line from E6a-12b ("A thermal label printer. Black dots only." and so on)
    and "You can add more outputs later. Printers are chosen on each
    device."; "A label sheet prints one page in every slot, so the design
    has one page."; "Create design".
  - Problems: "Use a width and height from {min} to {max} {unit}." (the
    prototype's "from 1 to 5000 mm", in the chosen unit); "{sheet} slots
    are {w} × {h} mm. Choose that size, or another output."
  - Output names: "Office printer" (new, as the leaflet fixture names its
    page print output), "Image" (new).

### E7-05 Start again from a recent template

As a maker who reuses a few templates, I want them on Home, so that I start
from one in one click (plan 7, "recent templates").

- **Repository:** mb-studio.
- **Serves:** A, B.
- **Tasks:**
  1. "Recent templates" under the start cards (prototype:15822-15823,
     :17059-17067): the last five templates started from in this browser,
     newest first, each with a small drawing of its first page, its name,
     its first page's size and, when it has more, its number of pages. The
     row is hidden when there are none.
  2. Starting from a template through the Assets chooser (its Templates tab:
     the browser's saved designs, `sources/browser.ts:92-102`, `:179-184`,
     and Drive) records its asset key and name in the preferences, at most
     five and no document content. A tile opens a copy of the template, as
     the chooser does. A template that is no longer there leaves the list
     and Studio says so.
  3. Recent designs (`StudioHome.svelte:343-360`) also show the number of
     pages after the first page's size, which E3-39 shows.
  4. The drawings are E4's page thumbnails through `renderPage`, the code
     E3-35's Pages panel uses (E4 owns them; E3-35 draws them with
     `formats/svg-export.ts` until E4 deletes it). A template saved as a
     package can show its stored thumbnail instead (E3-29).
- **Acceptance criteria:**
  - Starting from three templates lists them newest first; a sixth drops
    the oldest; a deleted template leaves the list with the message below.
  - The preferences hold keys and names only (a unit test).
  - Each tile is a button named "Start from template {name}".
- **Test level:** unit, browser.
- **Size:** M.
- **Depends on:** E7-01; E4's page thumbnails, or E3-35's until then.
- **English copy:** "Recent templates"; "Start from template {name}";
  "{size} · {n} pages" (prototype); "{name} is no longer available." (new).

### E7-06 Keep swatches in the design: add, change and delete

As a maker, I want document colours and spot channels kept in the design
and changed with undo, so that changing a brand colour changes every object
that uses it (U3, plan 4.3).

- **Repository:** mb-studio.
- **Serves:** A, B.
- **Tasks:**
  1. Document commands on `swatches` in `core/`, on the one history per
     document (group 1, decision 5): add a document colour, add a spot
     channel, change a swatch (name, colour, spot on or off, spot name,
     role, book, CMYK), delete a swatch. Each is one undo step with a
     history label, and autosave follows.
  2. Defaults (prototype:18486-18507): a colour is "Colour {n}", #6E8FB5;
     a spot channel is "Cut", #FF00FF, spot "CutContour" with the role
     `cut`, or "Spot {n}" when a CutContour exists.
  3. The commands keep the schema's rules: colours are opaque `#RRGGBB`
     (W4); spot names are unique (rule 9), and a name already taken is
     refused with a message; names are 1 to 128 characters; CMYK is entered
     in per cent and stored in permille; turning the spot off keeps the
     colour and drops `spot`.
  4. Delete (group 1, decision 7): every reference to the swatch becomes its
     `color` as a literal, wherever a `ColorRef` stands: fills, strokes,
     gradient stops and pattern colours (`generated.ts:22-50`), page
     backgrounds (`:336`), box face fills (`:235`), barcode and QR colours
     (`:269`, `:280`), and the character styles of stories, their defaults
     and runs (`:433-463`). One undo brings the swatch and every reference
     back.
  5. A query gives a swatch's uses: how many objects use it, on how many
     pages. A text frame counts once for its story's runs.
  6. An element pasted from another design keeps its colours: a swatch the
     design lacks comes with it, and when its spot name is taken the element
     takes the design's spot channel of that name (rule 9). Swatches that an
     import brings are E5's (plan 5.2).
- **Acceptance criteria:**
  - Unit tests: each command with its undo and redo; delete then undo gives
    back a document deep-equal to the one before, for a document that uses
    the swatch in each place of task 4; a taken spot name is refused; after
    each command the design passes `Engine.validate`.
  - A swatch used on three pages: changing its colour changes all three on
    the canvas, and the saved references are unchanged.
- **Test level:** unit.
- **Size:** M.
- **Depends on:** E3-23 (the v6 editor, after E3-11's paints and E3-12's
  stories).
- **English copy:**
  - History labels (new): "Add colour", "Add spot channel", "Change
    swatch", "Delete swatch".
  - "Another spot channel is called {name}." (new).
  - Default names: "Colour {n}", "Cut", "CutContour", "Spot {n}"
    (prototype).

### E7-07 The Swatches panel and the swatch editor

As a maker, I want a Swatches panel that lists my document colours and spot
channels and opens each one to edit, so that I manage colours as in
Illustrator and InDesign (U3).

- **Repository:** mb-studio.
- **Serves:** A, B.
- **Tasks:**
  1. A sidebar panel **Swatches**: `SidebarTab` gains `swatches`
     (`ui/shell/sidebar.svelte.ts:9-19`), which opens in place of the
     inspector tab as Assets, Records and Printer do, with a way back
     (`:5-8`). It opens from the page panel's "Swatches" (E7-12), the colour
     picker's "Manage swatches" (E7-08a) and the menu item "Swatches…" in
     the Label menu (`ui/components/EditorMenus.svelte:146-151`, which
     E7-20 renames Design).
  2. The panel (prototype:17222-17240): "Show how they print on" (E7-09);
     "Document colours" with **Add** and its list; "Spot channels" with
     **Add** and its list; each row a button with the swatch's chip, its
     name, its hex or "{spot} · {role}", and its effect on the chosen output
     (E7-09); an empty text for each list; and the hint under them.
  3. Choosing a row opens the swatch editor (prototype:17256-17287): the
     title "Document colour" or "Spot channel" with **Go back**; the chip,
     the name and its uses; **Name**; the colour as a hex field with the
     system colour picker beside it; **Spot channel**; for a spot, the
     channel name, **Purpose** with the eight roles, and **Colour book
     (optional)** with its hint; for a colour, **CMYK value (optional)**
     with C, M, Y and K and its hint; "On each output" (E7-09); **Delete
     swatch**.
  4. Each change goes through E7-06's commands. A field commits on Enter or
     when it loses focus; an invalid hex keeps the old value and says so.
  5. Escape closes the editor from any field and returns focus to the
     swatch's row (U3); Escape in the panel returns to the tab it replaced.
     **Add** opens the new swatch's editor with its name selected
     (prototype:18503-18505).
  6. **Delete swatch** deletes at once, closes the editor and says so
     (group 1, decision 7); focus goes to the next row, or to **Add** when
     the list is empty.
- **Acceptance criteria:**
  - Keyboard only: add a colour, rename it, change its hex, make it a spot
    channel with the role Cut, press Escape in the Purpose field and land
    on its row, delete it, undo.
  - Screen readers name each row "{name}, global colour {hex}. On {output}:
    {effect}" or "{name}, spot channel {spot}, {role}. On {output}:
    {effect}", with its pressed state, and the lists "Document colours" and
    "Spot channels".
  - Changing a swatch used on two pages redraws both pages' thumbnails and
    the canvas.
  - Every control is 44 px with a coarse pointer; the panel fits the phone
    drawer at the phone viewport. The spec runs in the `engines` job.
- **Test level:** browser, engines.
- **Size:** L.
- **Depends on:** E7-06. E7-09 adds the effects; until then the rows show
  none.
- **English copy** (from the prototype unless noted):
  - Panel "Swatches"; "Go back"; menu item "Swatches…" (new).
  - "Document colours", "Add" named "Add a document colour", "No colours
    yet."; "Spot channels", "Add" named "Add a spot channel", "None. Add
    CutContour for print and cut."; hint "Changing a swatch changes every
    object that uses it, on every page."
  - Editor: "Document colour" or "Spot channel"; "Used by {n} object on {p}
    page", with "objects" and "pages" for more than one, or "Not used yet";
    "Name"; "Colour" or "Screen and fallback colour"; "Pick {name} colour";
    "Spot channel"; "Channel name in PDF"; "Purpose" with "Ink", "Cut",
    "White ink", "Varnish", "Foil", "Score", "Perforation", "Engrave"
    (prototype:16036-16045); "Colour book (optional)", placeholder "For
    example PANTONE 7621 C"; hints "Cutters read this channel as the cut
    path. Thermal and office prints leave it out." (role cut) and "Studio
    ships no colour books. Name the spot and give the colour shown on
    screen." (other roles); "CMYK value (optional)", "C", "M", "Y", "K",
    "Used by CMYK outputs, a later release."; "On each output"; "Delete
    swatch".
  - "Use a colour such as #3F6B4A." (new, for an invalid hex).
  - Status: "Deleted {name}. Objects keep its colour as a plain colour."
    (prototype:18518); for a spot channel, "Deleted {name}. Objects keep
    its colour as a plain colour and no longer print on the {spot}
    channel." (new).

### E7-08a One colour picker for the inspector's colours

As a maker, I want every colour in the inspector to open the same picker,
with the design's swatches first, so that I paint with a brand colour or a
spot channel instead of retyping a hex (U3).

- **Repository:** mb-studio.
- **Serves:** A, B.
- **Tasks:**
  1. `ui/components/ColourPicker.svelte` (prototype:17288-17342): the
     field's name as its title; "Document swatches" as tiles; "Spot
     channels" as tiles, or "None"; "Other colours": "No {field}" where the
     field may be empty, and six plain colours; **Hex** with the system
     colour picker and **Apply**; **Save as swatch**; the note "On
     {output}: {effect}." (E7-09); "Manage swatches". A `literalOnly` mode
     hides the swatches, the spot channels and **Save as swatch**, for
     E7-08b.
  2. In the inspector each colour becomes a button that shows its chip and
     its value and opens the picker (prototype:16728-16731), which replaces
     the element's sections; **Go back** returns focus to the button
     (prototype:18521-18531). The inspector's eight colour inputs: in
     `ui/inspector/ShapeSection.svelte` the stroke (`:67`), the fill
     (`:123`), each gradient stop (one input in a loop, `:173`) and the
     pattern's foreground and background (`:216`, `:225`); in
     `CodeSection.svelte` the bar and module colours (`:32`, `:43`); in
     `TextSection.svelte` the text colour (`:311`).
  3. A swatch tile writes `{ swatch: id }`; a plain colour or a hex writes
     the literal. The hex field takes `#RRGGBB` or `#RRGGBBAA` (W4). A
     colour with alpha cannot become a swatch, which is opaque (W4), and
     **Save as swatch** is disabled with the reason.
  4. **Save as swatch** adds "Colour {n}" with the colour and applies it as
     a reference, in one undo step (prototype:18554-18563).
  5. A text selection with several colours shows "Mixed", as the text
     colour field does today (`TextSection.svelte:310`); a choice applies to
     the whole selection.
  6. Keyboard: each group of tiles is one tab stop with arrow keys inside;
     Enter applies and keeps focus on the tile; Escape closes the picker and
     returns focus to the colour's button.
- **Acceptance criteria:**
  - Each of the eight inputs, and every stop of a three-stop gradient,
    opens the picker and writes a reference or a literal, and the saved
    design passes `Engine.validate`;
    `tests/browser/inspector-sections.spec.ts`, `group-properties.spec.ts`
    and `text-runs.spec.ts` pass, updated for the buttons.
  - Two shapes painted with a swatch both change when E7-07 changes the
    swatch.
  - Screen readers name each tile "{name}, global colour" or "{name}, spot
    channel {spot}", with its pressed state, each plain colour "Colour
    {hex}", the empty tile "No {field}", and each colour's button "{field}:
    {value}. Change {field}".
  - The spec runs in the `engines` job (shared criterion 3).
- **Test level:** unit, browser, engines.
- **Size:** L.
- **Depends on:** E7-06.
- **English copy** (from the prototype unless noted):
  - Titles: "Fill", "Stroke", "Text colour", and for the other inputs
    their names, "Gradient stop {n}", "Pattern foreground", "Pattern
    background", "Bar colour" and "Module colour" (today's labels, spelt
    "colour" as in the prototype, Appendix D, P14).
  - "Document swatches"; "Spot channels", "None"; "Other colours"; "No
    {field}"; "Colour {hex}"; "Hex"; "Pick a colour"; "Apply"; "Save as
    swatch"; "On {output}: {effect}."; "Manage swatches"; "Mixed" (today's
    "(mixed)").
  - "A swatch has no transparency. Remove the last two digits to save it."
    (new).
  - Button: "{field}: {value}. Change {field}", where {value} is the
    swatch's name, the hex, "None" or "Mixed".
  - History label: "Save as swatch" (new).

### E7-08b The colour picker in the tool settings and Page setup

As a maker, I want the colours in the tool settings bar and in Page setup to
open the same picker, so that no native colour input is left.

- **Repository:** mb-studio.
- **Serves:** A, B.
- **Tasks:**
  1. In the tool settings bar and in Page setup the picker opens as a
     popover on the colour's button, and Escape returns focus to it.
  2. `ui/components/ToolSettings.svelte`: the new-shape fill (`:136`, and
     `:173` for polygons and stars) is `editor.toolDefaults.fillColor`,
     editor state typed `string` (`core/insert.ts:77`) and not part of any
     document, so it takes literals only: the picker opens in its
     `literalOnly` mode. The box's face fills (one input in a loop, `:150`)
     edit the selected box's `faceFills`, which take a `ColorRef`
     (`generated.ts:235`), so they offer the swatches.
  3. Page setup (E3-38, which takes over `MediaPanel.svelte`): the paper
     colour (`:381`) is a plain hex (`generated.ts:340`), so its picker
     opens in `literalOnly` mode with no "None" and keeps today's **White
     paper** (`:383-388`); the background (`:390`) is a paint
     (`generated.ts:336`), and the picker writes a solid paint whose colour
     is a swatch or a literal, or no background with "No background".
- **Acceptance criteria:**
  - `rg -n 'type="color"' packages/studio-editor/src apps/pwa/src` finds
    only the picker's own hex field and the swatch editor.
  - The new-shape fill offers no swatch, and a shape drawn afterwards has
    the literal; a box face takes a swatch and follows it when E7-07
    changes it.
  - The paper colour saves a hex; the background saves a solid paint with
    a swatch reference, and the design passes `Engine.validate`.
- **Test level:** browser.
- **Size:** M.
- **Depends on:** E7-08a; E3-38 (Page setup).
- **English copy:** "Fill colour", "{face} face fill", "Background", "Paper
  colour" (today's labels, spelt "colour"), "White paper" (today's), "No
  background" (new).

### E7-09 Show how each swatch prints on an output

As a maker sending one design to a thermal printer and a print shop, I want
to see what each colour becomes on each output, so that I know before
printing that my copper prints as dots and CutContour is left out (U3).

- **Repository:** mb-studio.
- **Serves:** A, B; labels unchanged.
- **Tasks:**
  1. A function in `core/` that says what a swatch or a plain colour
     becomes on an output, from the output's kind, `colour.space`,
     `colour.spots` and `raster` (after prototype:16674-16690, with S9, the
     output's dithering and E6a question 3):
     - a spot with a special role (cut, white, varnish, foil, score,
       perforation, engrave): "Separate channel {spot}" on a `pdf` output
       whose spots are `separate`; "Not printed" on every other output. A
       `page-print` output goes through the system print dialog, where the
       special roles never print (E6a question 3);
     - an ink spot: "Not printed" when spots are `omit`; "Spot {spot}" on a
       `pdf` output whose spots are `separate`; otherwise as a colour, in
       its fallback colour, which is also what a `page-print` output with
       spots `separate` prints (E6a question 3);
     - a colour on a black and white output (thermal, or space `mono`): a
       16 × 16 patch of its grey level, from the grey conversion E4's
       backends use, dithered with the output's `raster` settings by the
       printer module, as a print is (`auto` is a 4 × 4 ordered pattern,
       mb-printer-core `src/raster.rs:98-103`): "Solid black" when every
       dot is black, "Not printed" when none is, otherwise "Dots, about
       {n}% black", the share of black dots to the nearest 5;
     - a colour on a grey output: "Grey, {n}%";
     - otherwise "As on screen".
     The effect of a `pdf` output is the file's. Bound to the system print
     dialog on this device, it prints as a page print does (E6a question
     3), and the Output section says so (E7-12).
  2. The Swatches panel's "Show how they print on" lists the design's
     outputs except cut ones and starts at the active output (E7-11, and the
     default output until E7-11 lands); each row shows its effect. The
     swatch editor's "On each output" lists every such output with the
     effect, and the colour picker's note gives the chosen colour's effect
     on the active output.
- **Acceptance criteria:**
  - A unit table: the outputs of the leaflet (page print, PDF), price tags
    (label sheet, thermal) and sticker (PDF; its cutter output is never
    listed) fixtures (`mb-studio-sdk` `fixtures/v6/valid/`), against a
    swatch of each role and each `spots` value, give the texts above. The
    sticker's Cut swatch (spot CutContour, role cut) is "Separate channel
    CutContour" on "Sticker shop PDF", whose spots are `separate`, and "Not
    printed" on the leaflet's "Print shop PDF" and "Office printer", whose
    spots are the schema's default, `process`; the leaflet's Copper, which
    has no spot, is "As on screen" on both.
  - On the price tags fixture's thermal output, #000000 is "Solid black",
    #FFFFFF "Not printed", and #808080 with `auto` dithering "Dots, about
    50% black", each computed through the printer module.
  - A swatch said "Not printed" on the thermal output leaves no dot in
    E7-18's proof of a rectangle filled with it, and one said "Solid black"
    fills the rectangle.
- **Test level:** unit, browser.
- **Size:** M.
- **Depends on:** E7-07; E7-11, which it does not wait for; E4's grey
  conversion, shared with TypeScript (Appendix B); the printer module
  (E5-31).
- **English copy** (from the prototype): "Show how they print on"; "As on
  screen"; "Grey, {n}%"; "Solid black"; "Not printed"; "Dots, about {n}%
  black"; "Spot {spot}"; "Separate channel {spot}"; "On each output"; "On
  {output}: {effect}."

### E7-10 Draw cut, score and perforation lines dashed

As a maker preparing a sticker with a CutContour line, I want lines in a
cut, score or perforation spot drawn dashed on the canvas, so that I see at
a glance what is cut and what prints (U3, W11).

- **Repository:** mb-studio.
- **Serves:** A.
- **Tasks:** an element whose stroke paint is a swatch with the spot role
  `cut`, `score` or `perforation` draws its stroke dashed on the canvas, in
  the swatch's screen colour, whatever its own `dash` (prototype:10247-10249
  dashes three stroke widths on, two off). The element's kind view draws it
  (`ElementLayer.svelte`, or E5-03's views). The stored stroke is
  unchanged; exports and the proof show what each output prints.
- **Acceptance criteria:**
  - A circle stroked with the sticker fixture's Cut swatch draws dashed (a
    visual baseline), and saving keeps its `dash`.
  - A stroke with an ink spot, or with the role white, draws as stored.
- **Test level:** browser.
- **Size:** S.
- **Depends on:** E7-06.
- **English copy:** none.

### E7-11 Show the active output in the meta bar

As a maker whose design goes to a thermal printer and to a label sheet, I
want to see which output the editor speaks of and change it, so that the
Output section, the swatches and both proofs show the output I care about
(U4).

- **Repository:** mb-studio.
- **Serves:** A, B; labels unchanged.
- **Tasks:**
  1. The active output is view state of the open design and is not saved
     (Settled, "Design notes"). It starts at E6a-07's default output
     (`defaultOutput` when it names an output Studio shows, else the first
     it shows), never a cut one; when that output does not output the
     active page (its `pages`), it is the first output that does. It
     changes when the maker proofs another output (E7-17) or chooses one in
     the Output panel's list, and falls back to that rule when its output
     is deleted.
  2. The meta bar is the canvas footer where E3-34 puts the page
     navigation. Before the navigation it gains the output chip, a button
     with the kind's icon and the output's name, and **Proof**
     (prototype:17519-17522). E3-34 hides its navigation for a one-page
     design; the footer itself stays for every design, with the chip and
     **Proof**. The chip opens E6a-12a's Output panel with the active
     output selected, once E6a-12a lands (until then the chip shows the
     name and opens nothing); **Proof** opens E7-17's view of the active
     output. On phones the chip keeps its icon and a shortened name, and
     its accessible name keeps the whole name.
  3. E3-44's Proof mode in the status bar shows the active output instead
     of the default output (question 1), so that the chip, the Proof mode
     and the Proof view always agree.
  4. The resolution in the status bar (`ui/components/StatusBar.svelte:18`)
     is the active output's, and is left out for an output that has none.
  5. The editor exposes the active output to the Output section (E7-12),
     the swatches (E7-09), the export dialog (E7-13a) and the proof
     (E7-17).
- **Acceptance criteria:**
  - The price tags fixture opens on "A4 sheet, 4 × 10", its default;
    proofing "M110 40 × 25" makes it the chip's and the status bar's Proof
    mode's; reopening the design starts on the default again.
  - A design whose default output prints page 1 only shows, on page 2, the
    first output that prints page 2.
  - The sticker fixture, which has no default and a cutter output first,
    opens on "Sticker shop PDF".
  - A one-page design shows the chip and **Proof** without the page
    navigation.
  - Screen readers name the chip "Output: {name}. Change output" and the
    button "Proof: show the page as this output prints it"; both are 44 px
    with a coarse pointer.
- **Test level:** unit, browser.
- **Size:** M.
- **Depends on:** E3-34 (the canvas footer), E3-44 (the Proof mode);
  E6a-07's default output rule; E6a-12a for the chip's target, which the
  story does not wait for; question 1.
- **English copy** (from the prototype): the chip "{output name}", named
  "Output: {name}. Change output"; "Proof", named "Proof: show the page as
  this output prints it".

### E7-12 The page panel and the Output section of the inspector

As a maker with nothing selected, I want the inspector to show the page I
am on and how the active output treats it, so that an empty selection is a
starting point and the output's settings are one look away (U4; plan 7,
"Panels that depend on the profile"; plan 3.5).

- **Repository:** mb-studio.
- **Serves:** A, B; labels unchanged.
- **Tasks:**
  1. With nothing selected, `Inspector.svelte` shows the page panel instead
     of "Select an element to inspect it."
     (`ui/components/Inspector.svelte:66-69`; prototype:17500-17518).
     E5-04's registry holds the kinds' sections and leaves this case to the
     inspector, so the page panel is a component the inspector shows when
     the selection is empty. It holds: the heading
     "Page", or "Page {i} of {n}" for a design of several pages; a button
     with the page's size and bleed that opens Page setup (E3-38); the
     Output section (task 2); and the links "Swatches" (E7-07), "Pages"
     (E3-35's panel) and "Place a file" (E5's place, which shows E5-25's
     notice). The prototype's "Add text" and "Add a logo" for an empty page
     and its "Show grid" (prototype:17508-17516) are left out: the toolbar
     and the Assets chooser add text and logos, and the View menu has the
     grid (`ui/components/EditorMenus.svelte:200-202`).
  2. The Output section of the inspector (prototype:17486-17499): the
     active output's kind icon and name (E7-11, and the default output
     until E7-11 lands), an "Output" button that opens the Output panel
     (E6a-12a) on it, and its lines, which never edit:
     - thermal: Printer model (or "No model"), Resolution, Density (when the
       output names one, "{n} of 8", the schema's range), Dithering, and
       Length ("Continuous" or the label size);
     - label sheet: Sheet, Per sheet, Crop marks, and Dithering for a black
       and white sheet;
     - page print and PDF: Bleed ("{bleed}", or "{bleed}, not output"),
       Crop marks, Spot channels ("Kept separate", "As colour" or "Left
       out"), and Dithering for a black and white output; for a `pdf`
       output bound to the system print dialog on this device, a line that
       it prints special channels as a page print does (E6a question 3);
     - image: Resolution, and Dithering when black and white.
     The section also shows when an element is selected, after the kind's
     sections and the zone, as plan 3.5 puts it (`:473-474`) and E5-04 task
     3 leaves to E7.
  3. An image's dithering follows the output (group 2, decision 1): for a
     black and white active output, the Image section's "Thermal rendering"
     (`ui/inspector/ImageSection.svelte:49-71`) becomes **Dithering**, whose
     first choice is "As the output ({dithering})" and leaves the image's
     `rasterHint.dither` out (`generated.ts:98-105`), then the five methods;
     **Threshold** shows for the threshold method. For a colour or grey
     active output the field is hidden and the image keeps its hint.
  4. The panel and the section follow the active page and output, and
     redraw when the page's size or bleed or the output changes.
- **Acceptance criteria:**
  - With nothing selected, a three-page design shows "Page 2 of 3" on its
    second page, and the size button opens Page setup on that page.
  - The leaflet's "Print shop PDF" shows Bleed "3 mm", Crop marks "On" and
    Spot channels "As colour" (`process`, the default); the sticker's
    "Sticker shop PDF" shows "Kept separate"; the price tags fixture's
    "M110 40 × 25" shows Printer model "M110" and Resolution "203 dpi", and
    its "A4 sheet, 4 × 10" Per sheet "40".
  - An image on a thermal output shows **Dithering** with "As the output
    (Automatic)" and saves no `rasterHint.dither`; choosing "Threshold"
    saves it and shows **Threshold**; on the leaflet's colour PDF the field
    is hidden.
  - Each link opens its place, and **Go back** from Swatches returns focus
    to the "Swatches" link.
  - Keyboard: Tab reaches the size button, the section's "Output" button
    and the links; every control is 44 px with a coarse pointer.
- **Test level:** unit, browser.
- **Size:** L.
- **Depends on:** E7-11, which it does not wait for; E3-38 (Page setup),
  E3-35 (Pages panel), E5-04 (the inspector's sections); E6a-12a and
  E6a-12b (the Output panel it opens).
- **English copy** (from the prototype unless noted):
  - "Page", "Page {i} of {n}".
  - The size button "{w} × {h} {unit}", with " · {bleed} {unit} bleed" when
    there is bleed, named "Page setup: {size}" (new).
  - Links: "Swatches", "Pages", "Place a file".
  - Section: "Output", named "Open output settings"; lines "Printer model",
    "No model" (E6a-12b), "Resolution", "{dpi} dpi", "Density", "{n} of 8"
    (the prototype's "of 15" corrected, as in E6a-12b), "Dithering",
    "Length", "Continuous"; "Sheet", "Per sheet", "Crop marks", "On",
    "Off"; "Bleed", "{bleed} {unit}", "{bleed} {unit}, not output", "Spot
    channels", "Kept separate", "As colour", "Left out"; the dithering
    names "Automatic", "Threshold", "Ordered (Bayer)", "Error diffusion
    (Floyd–Steinberg)", "Atkinson" (prototype:16160-16166).
  - "Through the system print dialog, special channels are left out and
    spot inks print in their screen colour." (new).
  - Image: "Dithering", "As the output ({dithering})" (new), "Threshold
    {n} of 255" (E6a-12b).

### E7-13a The export dialog: formats, settings and options

As a maker, I want one Export dialog where I choose the format and take its
settings from one of my outputs or set them for this export only, so that
every export works the same way (U5; group 2, decision 2; plan 7, "One
export dialog").

- **Repository:** mb-studio.
- **Serves:** A, B; labels unchanged.
- **Tasks:**
  1. `ui/components/ExportDialog.svelte`, a dialog on `Modal.svelte`
     (`ui/components/Modal.svelte:18-56`: focus moves in, Tab stays inside,
     Escape and the backdrop close, focus returns to the opener; below 40rem
     it fills the screen, `:4`, `:114`), laid out as the prototype's
     (prototype:17835-17918): the title "Export", the preview area (E7-14)
     and the form. The dialog draws E5-06's export contract and defines
     none of its own.
  2. **Format** lists the registry's exporters (`exporters()`,
     `formats/format-adapter.ts:276`) in their order, by each adapter's
     `label`, with its `badge` shown as "Vector", "Image" or "Editable" and
     its `description` under it (E5-06 task 6). In 1.0 they are E5's PDF,
     PNG, JPEG, WebP where the browser encodes it (E5-14), SVG, Studio
     package and Studio flat file; the cut file is hidden (D3).
  3. **Settings from** lists the design's outputs whose kind is in the
     adapter's `acceptsOutputKinds` (E5: PDF takes `pdf` and `page-print`;
     PNG, JPEG and WebP take `image`, `thermal`, `pdf` and `page-print`; cut
     outputs are never listed, D3), then "This export only". It is hidden
     when the adapter accepts no kind (SVG and the Studio formats). It
     starts at the active output when that is accepted (E7-11; the default
     output until E7-11 lands), else the first accepted output, else "This
     export only", which uses the adapter's `baseProfile`.
  4. "{format} options" draws the adapter's `optionsSchema`, which E5-06
     keeps to a subset (`formats/options-schema.ts`): each boolean as a
     check box and each enumeration as a select of its `oneOf` titles, with
     the property's `title` as the label and its `description` as the hint.
     The values start at `optionsFromProfile` of the chosen output, or of
     the base profile. The profile values no option can show, which
     `optionsFromProfile` returns with their labels and display values
     (E5-06), show under the option as "From {output}: {value}" (new), for
     example "From M110 40 × 25: 203 dpi" under Resolution; the dialog maps
     nothing itself and sends nothing for them.
  5. What the export sends, as E5-06 says. With an output chosen, the
     request carries its id as `profile` and nothing in `settings`.
     Changing an option keeps that id and sends, in
     `ExportOptions.settings`, only the options the maker changed, which
     the adapter's `exportProfile` applies to a copy of the output; the
     select then shows "This export only" with the hint "From {output},
     changed for this export." (new), and the output never changes (group
     2, decision 2). Picking "This export only" in the select sends every
     value the dialog shows as settings over the adapter's `baseProfile`,
     so a print shop output's crop marks and bleed are kept; values shown
     as "From {output}: {value}" are not carried, and those options show
     the base profile's value. Choosing an output again resets the options
     to it. Saving the changed settings as a new output is not in 1.0
     (decision 2, "can come later"; Appendix A).
  6. Until the design closes, the dialog keeps its last format, settings
     and options.
  7. The PDF's "Include the Studio design" (E5-20, E4-27, E4 decision 5)
     starts off for each design; task 6 keeps the maker's choice while the
     design stays open. It is drawn disabled, with its reason under it, when
     E4-27's `fontEmbedding` reports a font that does not allow it; when it is
     ticked and the design has data records, the note below shows under it.
- **Acceptance criteria:**
  - For each 1.0 format and the leaflet fixture, the options shown are the
    adapter's `optionsSchema`, and each badge and description is the
    adapter's.
  - The leaflet lists "Office printer" and "Print shop PDF" under
    **Settings from** for PDF and for PNG; PNG from "Print shop PDF" shows
    Include bleed on and Resolution 300 dpi, the default for a profile
    without a dpi (E5-13 task 2). The price tags fixture lists "M110 40 ×
    25" and not "A4 sheet, 4 × 10" for PNG, and its PNG options
    show "From M110 40 × 25: 203 dpi" (the output's `dpi`), the dialog's
    `settings` hold no resolution, and the PNG is at 203 dpi (E5-13 task
    2).
  - Changing Crop marks from the "Print shop PDF" settings shows "This
    export only" with its hint, sends `profile: "o-pdf"` and, in
    `settings`, only the Crop marks option under the key E5-20's
    `optionsSchema` gives it, and the saved design's output is unchanged
    afterwards. Picking "This export only" after "Print shop PDF" sends no
    `profile` and every shown value, crop marks and bleed among them.
  - "Include the Studio design" starts off; for a design with a font of
    `fsType` 4 it is disabled with its reason; ticked for the price tags
    fixture, which has data records, it shows the note.
  - Keyboard: the dialog opens with focus on Format; Tab stays in it;
    Escape, Cancel, Close and the backdrop each return focus to the opener.
  - The spec runs in the `engines` job. Every control is 44 px with a coarse
    pointer, and at the phone viewport the dialog fills the screen without
    horizontal scroll.
- **Test level:** unit, browser, engines.
- **Size:** L.
- **Depends on:** E5-06 (the registry and its export contract), E5-08,
  E5-13, E5-14, E5-15 and E5-20 (the adapters), and through them E4's
  backends; E7-11, which it does not wait for.
- **English copy** (from the prototype unless noted):
  - "Export"; "Close export"; "Format"; the badges and descriptions are the
    adapters' (E5).
  - "Settings from", "This export only" (the "Custom" of group 2, decision
    2; Appendix D, P17); "From {output}, changed for this export." (new);
    "{format} options"; "From {output}: {value}" (new), with E5's display
    values ("203 dpi", "Black and white", "CMYK").
  - For the PDF's design option (E4-27, new): "Include the Studio design";
    its hint "The PDF reopens in Studio with everything editable. Fonts are
    included."; disabled, "A font in this design does not allow it.";
    ticked for a design with data records, "This PDF includes the design,
    its data and its fonts."

### E7-13b The export dialog: what to export, totals and limits

As a maker, I want to choose pages, records and copies the same way for
every format, see what will be written, and get a file named after my
design, so that a batch export holds no surprise (U5, D5).

- **Repository:** mb-studio.
- **Serves:** A, B.
- **Tasks:**
  1. "What to export", hidden for the Studio formats (U5): **Pages**, "All
     {n}", "This page" or "Range" with a page range field; **Records**, when
     the design has records, "{n} selected" with **Choose**, which opens
     Data (the rows chosen in Data, or in Review when Review opened the
     dialog), as E6a-08 chooses them. Every record gives every chosen page
     (D5, E3-37).
  2. Copies, as E6a-08 counts them. Without `data.quantityField`, **Copies
     per record**, 1 to 99, shown only where the adapter `takesCopies`
     (E5: PDF). With `data.quantityField`, the quantity column decides, as
     `export` applies it in Rust (E6a-04a), and copies are 1. The dialog
     does not edit quantities: it shows a line naming the column, and the
     maker changes them in Data or in Review's `QuantityReview` (E6a-08
     task 4). The image formats and SVG write one file per record and page and
     take no copies (E5-13, E5-15).
  3. The total counts what is written, from the counts of E3's
     `materialize`, the rule `export` applies: "{n} pages in one PDF"; "{n}
     {format} files in a zip" or "1 {format} file"; for the Studio formats,
     "One file with every page", with " and the data" when the design has
     records.
  4. Limits, checked before any render. E7 sets them, counting output as
     E6a does (E6a Appendix D.1, P11): a PDF of at most 1,000 pages, the
     limit E6a-09 gives a system print (`maxBatchPdfPages`,
     `output/print/batch-pdf.ts:14`); an image or SVG export of at most
     1,000 files, which keeps E5-13's 1,000 records (task 5). The quantity
     rules are `export`'s (E6a-04a): a count the column cannot read fails
     with `export.invalid_quantity`, and counts that total nothing with
     `export.empty_job`, shown with today's messages
     (`output/print/quantities.ts:23-24`). A range outside the design, or
     one that does not parse, says so; any of these disables **Export**.
  5. **File name**: the design's title, followed by " - {output name}" when
     the settings come from an output, as E6a-10 names the same output's
     download; the name keeps it after an option change, since the export
     still starts from that output, and drops it when the maker picks "This
     export only"; "Untitled" for an empty title, as today's print PNG
     (`App.svelte:415`); at most 70 characters; then the extension, with
     ".zip" when the export makes several files. An empty name disables
     **Export**.
  6. **Export {format}** runs the registry's `export` with the document,
     its blobs, the pages, records and copies, and downloads the result as
     E6a-10's download target does (`downloadBytes`,
     `formats/browser-files.ts:38`). **Cancel** closes. When the file is
     written, the dialog closes, focus returns to the opener, and the status
     says what was written; the result's `ExportResult.notices`, such as a
     font drawn as shapes (E4-24), show beside it, each once and one line
     each, as E4-24's `ExportNotices` shows them, until the status
     changes.
- **Acceptance criteria:** with the price tags fixture, whose three records
  hold 2, 1 and 3 in the `copies` column named by `data.quantityField`
  (`fixtures/v6/valid/price-tags-batch.json`):
  - all three records as PDF ("This export only") give "6 pages in one
    PDF" and a PDF of six pages in record order, with no Copies per record;
  - as PNG from "M110 40 × 25", "3 PNG files in a zip", one per record;
  - with a data set of 1,001 rows generated in the test, PNG is refused;
  - with every count set to 0, Export is disabled with "Choose at least one
    label." (`export.empty_job`);
  - the leaflet fixture (two pages) with a generated data set of 500 rows
    gives "1,000 pages in one PDF"; with 501 rows it is refused;
  - without a quantity column, two records and 3 copies per record give a
    PDF of six pages;
  - the range "3" on a two-page design shows its message and disables
    Export; the Studio package hides What to export;
  - an untitled design's PDF from "Print shop PDF" is named "Untitled -
    Print shop PDF.pdf".
  - The spec runs in the `engines` job.
- **Test level:** unit, browser, engines.
- **Size:** M.
- **Depends on:** E7-13a; E3-37 (every record prints every page); E3's
  `materialize` counts and E6a-04a's quantity rule in `export`.
- **English copy** (from the prototype unless noted):
  - "What to export"; "Pages", "All {n}", "This page", "Range"; "Page
    range", "For example 1-2, 4"; "Use page numbers from 1 to {n}, for
    example 1-2."
  - "Records", "{n} selected", "Choose" (named "Choose records in Data"),
    "Copies per record", "Fewer copies", "More copies" (E6a-08); "Copies
    from the {field} column." (new).
  - "File name"; the extension ".{ext}" or ".{ext}.zip".
  - Totals: "{n} pages in one PDF" or "1 page in one PDF"; "{n} {format}
    files in a zip" or "1 {format} file"; "One file with every page", with
    " and the data".
  - Limits (new): "This PDF has {n} pages. Export at most 1,000 pages at a
    time." and "This export makes {n} files. Export at most 1,000 at a
    time."; "Enter a whole number from 0 to 100 for each quantity." and
    "Choose at least one label." (today's).
  - "Cancel"; "Export {format}".
  - Status: "Exported {file name}." (new).

### E7-14 Preview and progress in the export dialog

As a maker, I want to see each exported page before I export, and to follow
and stop a long export, so that a big PDF neither surprises nor blocks me
(U5, X2).

- **Repository:** mb-studio.
- **Serves:** A, B.
- **Tasks:**
  1. The preview (prototype:17835-17918, painted by :17938-17956) draws the
     chosen page as the format and settings will write it: E4's
     `renderPage` with the profile the adapter's `exportProfile(profile,
     settings)` makes (E5-06), the same copy the export sends, so the
     preview and the file cannot disagree (colour, grey, or black and white
     with its dithering; bleed; crop marks from E6a-05), a thermal
     output at its resolution with crisp pixels, a transparent PNG over a
     checkerboard, and the current record as the canvas shows it. Previous
     and next move through the exported pages only.
  2. A change of option redraws on a short debounce and cancels the render
     under way (E2-30's cancellation).
  3. An export that takes more than a second shows its progress with a bar
     and **Stop**, in E6a-09's words, so that printing and exporting read
     the same. The progress and the cancellation come from the engine
     through the adapter, as E5-20 keeps `exportBatchPdf`'s
     (`output/print/batch-pdf.ts:16-26`). Stopping writes nothing and keeps
     the dialog open.
- **Acceptance criteria:**
  - Setting Colour to Grey redraws the preview in grey; Crop marks draws
    the marks outside the page.
  - A 100-page PDF shows rising progress, and Stop ends it within one part
    and writes nothing. The time limit of X2 (30 s at 4x) is E4's to meet
    and measure; this story shows the progress it reports.
  - The preview is an image named "Preview of page {n} as {format}"; the
    progress is a status region.
- **Test level:** browser.
- **Size:** M.
- **Depends on:** E7-13b; E5-06's `exportProfile`; E4's `renderPage` with
  a profile that is not in the document, and its export progress and
  cancellation (Appendix B); E6a-05.
- **English copy:** "Preview"; "Preview of page {n} as {format}";
  "Previous page in export"; "Next page in export"; "Page {n} · {i} of {k}
  exported" (prototype); "Preparing PDF: page {done} of {total}…" and
  "Stop" (E6a-09, E6a-10); "Preparing {format}: file {done} of {total}…"
  (new); "Stopped. Nothing was written." (new, after E6a-09's "Stopped.
  Nothing was sent to the print dialog.").

### E7-15 Open the export dialog from the File menu, the app bar and Review

As a maker, I want Export to open the same dialog wherever I start it, so
that the old export buttons are gone (U5; group 2, decision 3).

- **Repository:** mb-studio.
- **Serves:** A, B; labels unchanged.
- **Tasks:**
  1. The File menu: Export JSON (`App.svelte:657-659`), Export PNG, Export
     PDF and Export SVG (`:666-677`) and the working copy's "Export JSON
     with records" (`:645`) become one "Export…", which opens the dialog.
     "Export print PNG" (`:676`, and `:782` in Review's Export tab) goes too
     once E5-13 has landed: its PNG is
     the dialog's PNG with Settings from the print profile, bleed included
     (E5-13 task 4; Appendix D, P12). The menu's preview entry, which
     E3-44 calls Proof (`:663-665`), opens E7-17's Proof view; the status
     bar keeps E3-44's Proof mode.
  2. The app bar's primary button and the Print menu's first item are
     E6a-07's: the button prints the default output through its binding,
     and the item names the output (E6a-07 task 6). This story adds an
     **Export** button beside the primary button (prototype:13480-13486
     shows it there), which opens the dialog; on phones it moves into the
     app bar's menu with the other secondary actions.
  3. Review's Export tab (`review/ReviewView.svelte:25-30`; its panel at
     `App.svelte:765-789`) becomes an **Export** button beside the tabs,
     which opens the dialog with the records chosen in Review (prototype:18049;
     group 2, decision 3). Review's tabs are then E6a's: Print and La Poste
     sheets. Review opens on Print (question 5), except for a design whose
     default output is an image: E6a-08 lists no image output, so its Print
     tab would start elsewhere or show only "System print", and Review
     opens the dialog with that output's settings over the Print tab. The
     proposal of 20 December, opening the dialog at once for every design
     without records, is not taken (question 5).
  4. Remove what the dialog replaces: `exportJson`, `exportFile` and
     `exportSvgFile` (`App.svelte:307-319`, `:388-409`), their status lines,
     and the file names `label.png`, `label.pdf` and `label.svg` (`:394`,
     `:404`), and `exportPrintImage` (`:411-421`) with its status line.
     For the exports the dialog takes over, the dialog's notices (E7-13b
     task 6) replace E4-24's: `exportFile` no longer hands its notices to
     the app's `ExportNotices` line, which stays for the PDFs of the batch,
     sheet and La Poste panels and of Review.
     E5-13, E5-15 and E5-20 route the buttons through the adapters first;
     this story removes them.
  5. The specs that drove the buttons drive the dialog:
     `tests/browser/editor.spec.ts:140` (continuous PNG and PDF exports),
     `downloads.spec.ts`, and `print-shop.spec.ts:121`, which today clicks
     "Export print PNG" (`:142`) and expects `Business card-print.png`
     (`:144`) at 1039 × 685 pixels with the bleed (`:146`): it opens the
     dialog, chooses PNG with Settings from "Print shop PDF", and expects
     `Business card - Print shop PDF.png` at the same size (E7-13b task 5).
     `print-shop.spec.ts:99` calls `exportPrintPng` in the page
     (`:13`, `:69`) and stays E5-13's.
- **Acceptance criteria:**
  - The File menu, the app bar's **Export** and Review's **Export** open
    the same dialog, and closing it returns focus there.
  - From Review with 3 of 12 records chosen, in a data set generated in the
    test, Records starts on "3 selected".
  - A design whose only output is an image opens Review on the dialog.
  - The app bar's primary button still prints the default output, as
    E6a-07 says, and the Print menu's first item still names it.
  - A thermal label's PNG from its thermal output has the pixels of today's
    Export PNG (E5-13's recorded PNG); the business card's PNG from "Print
    shop PDF" passes the moved `print-shop.spec.ts:121`, and no "Export
    print PNG" is left.
  - Nothing calls the removed functions, and `npm run check` passes.
- **Test level:** browser.
- **Size:** M.
- **Depends on:** E7-13b; E6a-07 (the app bar and Print menu), E6a-08
  (Review's Print tab); E5-13, E5-15, E5-20; question 5.
- **English copy:** File menu "Export…" (new); the app bar's and Review's
  "Export", a button that opens a dialog (prototype).

### E7-16 Save an export in My Drive (optional, after 1.0 unless its gates pass)

As a maker who keeps files in Google Drive, I want the export dialog to save
the file in a Drive folder, so that a PDF for the print shop lands where I
share it without a download and an upload (plan 3.7, "download or Drive
save").

This story is optional and comes last (question 8): it is in 1.0 only if
E3-28's resumable package saves have landed and S7's real-Drive check has
passed (`docs/spikes/s7-zip-package.md`, "Gates left", on its branch).

- **Repository:** mb-studio.
- **Serves:** A.
- **Tasks:**
  1. The export dialog takes destinations from its host: the editor package
     knows only the download, and the PWA adds **My Drive** when Drive is
     connected (`apps/pwa/src/integrations/google-drive/`), as it adds its
     File menu items through integration parts (`App.svelte:544-546`,
     `:660`).
     Without Drive the dialog shows no choice.
  2. **Save to**: "Download" or "My Drive". The app holds the `drive.file`
     scope (`google.ts:5`), so it may write only into folders it created or
     that the maker picked. My Drive starts at the Studio library's folder,
     which Studio created or the maker picked when setting the library up
     (`integrations/google-drive/folders.ts:17-28`, `Setup.mode`), else asks
     with **Choose folder**, which opens Drive's picker on folders
     (`select('folder')`, `google.ts:133`).
  3. The upload is the resumable session that E3-28 gives Drive saves of
     packages and of any file above 5,000,000 bytes (E3-28 task 3), so that
     an export and a design save share one upload path; the library's own
     upload (`storage.ts:160-191`) is not called from the dialog.
  4. When the file is saved, the status says so and offers "Open in Drive"
     (`driveUrl`, `storage.ts:68`). A Drive error keeps the dialog open with
     the error and the export, so the maker can download instead. The
     messages are English, through E7-24's catalogue: the Drive
     integration's `tr` (`apps/pwa/src/locale.ts:7-10`) shows French
     outside a Sheets review and is not used here.
- **Acceptance criteria:**
  - With the mock Drive of the browser suite (`tests/browser/mock-drive.ts`),
    a PDF of 6 MB is saved with a resumable upload into the library's
    folder, and a PNG zip into a chosen folder.
  - Without Drive, the dialog has no **Save to**; a failed upload keeps the
    dialog open with "Download" chosen.
  - No new OAuth scope is asked for.
  - By hand, against the real Drive with the owner's test account, as S7's
    check is run: a 6 MB PDF saves into the library folder and opens from
    "Open in Drive".
- **Test level:** unit, browser, manual.
- **Size:** M.
- **Depends on:** E7-13b; E3-28 (resumable saves); S7's real-Drive check;
  E7-24; question 8.
- **English copy** (new): "Save to", "Download", "My Drive", "Choose
  folder", "Saved {file name} in {folder}.", "Open in Drive", "Drive did
  not save the file. Download it instead, or try again."

### E7-17 The Proof view

As a maker, I want a read-only Proof that shows the page as the chosen
output will print or export it, and says what changes, so that I check the
result without risking an edit on it (U6; group 2, decision 5; plan 4.3).

- **Repository:** mb-studio.
- **Serves:** A, B; labels unchanged.
- **Tasks:**
  1. A view in the editor's place (prototype:17525-17582): a bar with the
     document menu, "Proof", the design's name and **Back to design**
     (below 700 px wide the bar hides the name, as the prototype does,
     prototype:7057, :7199-7201, and the heading keeps it in its accessible
     name); the
     stage with the proof of the active page; under it the output's kind
     (with its resolution for thermal) and the page navigation; and a side
     panel "Proof" with **Output** (every output but cut ones), "What
     changes" and the read-only hint.
  2. It opens from the meta bar's **Proof** (E7-11), from the Output
     panel's **Proof** for one output (E6a-12a hides that button until this
     story; prototype:17358) and from the File menu's Proof entry (E7-15).
     E3-44's Proof mode in the status bar stays (question 1): it shows the
     active output's proof on the canvas, read-only (E7-11), and this view
     adds the choice of output, "What changes", the print detail and the
     whole sheet. Both draw through the same code, so they never disagree.
     Choosing an output in
     **Output** makes it the active output (E7-11). **Back to design** and
     Escape return to the editor, with focus on the control that opened the
     proof. Nothing in the view edits: no selection, no tools, and no key
     that changes the design; undo and redo are off.
  3. The stage for `pdf`, `page-print` and `image` outputs: the active page
     drawn by E4's `renderPage` with the output's colour space (black and
     white with its dithering), its spot channels (E7-09's rules), its bleed
     and crop marks when it outputs them (E6a-05), the paper colour, and the
     current record as the canvas shows it. A page the output does not print
     shows a line instead. E7-18 draws thermal outputs and E7-19 label
     sheets.
  4. "What changes" (prototype:17537-17569): one line for each change the
     output makes to the page: black and white, grey, each special spot on
     the page, each ink spot left out or printed in its screen colour, crop
     marks, bleed; or that nothing changes; or, for a page the output skips,
     which pages it prints. The spots follow E7-09's rules: a special spot
     is kept as a separate channel only in a `pdf` output whose spots are
     `separate`, and a `page-print` output, which goes through the system
     print dialog, leaves special spots out and prints ink spots kept
     separate in their screen colour (E6a question 3).
  5. `ProofPreview.svelte` keeps preparing the document for the canvas (the
     measured length of a continuous label, warnings and errors,
     `ui/canvas/ProofPreview.svelte:1-9`) for E3-44's Proof mode, and this
     view reuses its result for the default output.
- **Acceptance criteria:**
  - The leaflet's "Print shop PDF": the proof shows the page with its 3 mm
    bleed and crop marks outside it, and lists "Crop marks added outside the
    page." and "Bleed of 3 mm included."; its "Office printer" lists
    "Nothing: this output matches the page." The sticker fixture's
    "Sticker shop PDF" lists "CutContour: kept as a separate channel.", and
    the same CutContour line on the leaflet lists "CutContour: not printed."
    on both of its outputs, whose spots are `process`.
  - A design with an output for page 1 only shows the skip line on page 2
    and lists "This output prints page 1 only."
  - Keyboard: Proof opens with focus on its heading; Tab reaches Output, the
    navigation and Back to design; Escape returns focus to the meta bar's
    Proof; Delete and Ctrl+Z change nothing.
  - The stage is an image named "Proof of page {n} on {output}"; at the
    phone viewport the panel stacks under the stage without horizontal
    scroll, and the bar shows no design name.
  - The spec runs in the `engines` job.
- **Test level:** browser, engines.
- **Size:** L.
- **Depends on:** E7-11; E3-44 (the Proof mode and its texts); E4's
  `renderPage`; E6a-05; E6a-12a; question 1.
- **English copy** (from the prototype unless noted):
  - Bar: "Document menu", "Proof", "Back to design".
  - Panel: "Proof"; "Output"; "What changes"; "The proof is read-only.
    Editing returns to the design."
  - Stage: "Proof of page {n} on {output}"; "{output} does not output this
    page."
  - Changes: "Colours become black dots at {dpi} dpi, {dithering}
    dithering.", with {dithering} "automatic", "ordered", "threshold {n}",
    "error diffusion" or "Atkinson"; "Colours print as grey."; "{spot}:
    kept as a separate channel."; "{spot}: not printed."; "{spot}: printed
    in its screen colour." (new); "Crop marks added
    outside the page."; "Bleed of {bleed} {unit} included."; "No bleed set
    on this page."; "This output prints page {n} only."; "This output
    prints {n} pages only."; "Nothing: this output matches the page."
  - Under the stage: "{kind name}" or "{kind name} · {dpi} dpi", with
    E6a's kind names.

### E7-18 Proof a thermal output at printer resolution

As a maker printing labels, I want the thermal proof to show the exact dots
the printer will print, with a magnified detail, so that I check a thin
line or a small QR code before I waste a label (U6).

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:**
  1. For a thermal output the stage shows the raster the print path sends
     for the page and record (E4's thermal raster; today
     `ui/components/ThermalPreview.svelte` through `ProofPreview.svelte`):
     black and white at the printer's resolution, with crisp pixels, scaled
     to fit.
  2. "Print detail" (prototype:17578, painted by :17583-17612): the dots under the
     pointer, or at the middle of the page when the pointer is elsewhere,
     about four times larger. It is an image and needs no interaction.
  3. Without a printer model in the output and without a printer for it on
     this device, the head cannot be fitted: the stage says so in E3-44's
     words and offers **Choose printer**, which opens the Output panel's "On
     this device" (E6a-07).
  4. The preparation's warning and error (`previewWarning`, `previewError`,
     `ui/components/Canvas.svelte:204-221`) show in the proof's panel too.
- **Acceptance criteria:**
  - The proof's pixels equal the packed page the print path plans for the
    same page and record, for the label and price tags fixtures (a browser
    test against the engine's print raster).
  - `mb-printer-emulator` prints the dots the proof showed (by hand, one
    label).
  - The detail is an image named "Magnified printer dots".
- **Test level:** browser, emulator.
- **Size:** M.
- **Depends on:** E7-17; E4's thermal proof raster, equal to the plan's
  bytes (Appendix B); E6a-07.
- **English copy:** "Print detail"; "Magnified printer dots" (prototype);
  "Proof unavailable" and "Choose a printer to show its proof." (E3-44);
  "Choose printer" (new).

### E7-19 Proof a label sheet output

As a maker printing price tags on sheets, I want the proof to show the whole
sheet with every slot and the crop marks, so that I see the n-up result
before printing (U6).

- **Repository:** mb-studio.
- **Serves:** B.
- **Tasks:**
  1. For a `label-sheet` output the stage draws the first sheet as E6a-11's
     preview does, from `planSheet` (E6a-04a): every slot with the output's
     page, the chosen records in order (or copies of the page without
     records), the output's first slot, and the crop marks in the margin.
  2. "What changes" adds that the proof shows the whole sheet and, with crop
     marks, where they go; when E6a-05 leaves marks out for want of margin,
     it says so.
  3. The page shown is the one the output prints, whatever the active page.
     A design with no page of the slot size shows E6a-11's message.
- **Acceptance criteria:**
  - The price tags fixture's proof shows 40 slots on A4 with crop marks, in
    the places E6a-11's preview puts them, which its own test checks
    against the PDF.
  - With 50 records chosen, in a data set generated in the test, the proof
    shows the first sheet of 40 and says how many sheets there are.
- **Test level:** browser.
- **Size:** M.
- **Depends on:** E7-17; E6a-04a, E6a-05, E6a-11.
- **English copy:** "Shown on the whole sheet."; "Crop marks added in the
  sheet margin, in line with each row and column." (prototype); "{labels}
  labels on {sheets} sheets" and "Some crop marks do not fit in the paper
  margins and are left out." (E6a-11).

### E7-20 Say "design" and "page" where Studio means them

As a maker making a flyer, I want Studio to stop calling my design a label,
so that the words fit what I make (plan 7, "Copy").

- **Repository:** mb-studio.
- **Serves:** A, B.
- **Tasks:**
  1. Every visible string, title and accessible name in
     `packages/studio-editor/src/ui` and `apps/pwa/src` that says "label" for
     the design becomes "design", and for the page "page". "Label" stays
     where it means a thermal label, label stock, a label sheet or a printed
     label of a batch. The Google Sheets pages keep their text (shared
     criterion 1). For a PWA string that passes through `tr` or
     `libraryText` the English changes and the French is marked for E7-25b.
  2. The menus, which E5-26 leaves to E7: the **Label** menu
     (`ui/components/EditorMenus.svelte:146-151`) becomes **Design**, with
     Page setup… (E3-38), Outputs… (E6a-12a), Swatches… (E7-07), Data…,
     Assets… and Library…. The Print menu's first item takes E6a-07's
     wording, "Print “{output name}” via {route label}" (E6a-07 task 6), so
     E7 does not word it again. The workspace switch's "Review {n} labels"
     (`App.svelte:568`) keeps "labels" when the default output is thermal or
     a label sheet, and says "Review {n} copies" otherwise.
  3. The strings found on `68cbc74` (Appendix C lists each with its
     replacement): `ui/canvas/Viewport.svelte:134`, `:140`, `:156`;
     `ui/inspector/TextSection.svelte:115`, `:286`, `:306`, `:364`, `:373`,
     `:389`; `ui/components/MediaPanel.svelte:383`, `:392` (in Page setup
     after E3-38); `ui/components/DataSheet.svelte:170`;
     `StatusBar.svelte:17`, `:27`; `ui/components/LibraryPanel.svelte:38`,
     `:46`, `:57`; `ui/components/DataPanel.svelte:147`, `:205`, `:213`;
     `SelectionBar.svelte:147`, `:155`; `ui/shortcuts.ts:58`, `:70`, `:74`;
     `ui/data/DataView.svelte:313`, `:433`; `ui/data/DataMapping.svelte:107`,
     `:119`, `:144`, `:178`, `:183`; `App.svelte:629`;
     `apps/pwa/src/app/routes.svelte.ts:135`, `:138`, `:142`; and the Drive
     integration's bilingual strings that mean the design,
     `integrations/google-drive/DriveFileMenu.svelte:27`,
     `session.svelte.ts:148`, `:241`, `:259`, `:280`,
     `DriveBrowser.svelte:63`, `:191`, `assets.ts:275`, `:307`. Left alone:
     `AssetPanel.svelte`, deprecated and unused since stage 4 of the UI port
     (`packages/studio-editor/src/index.ts:81-82`); `SheetPanel.svelte`,
     which E6a-13 retires; `BatchPanel.svelte` and the print panels, whose
     "labels" are the printed labels of a batch; and the Google Sheets
     pages.
  4. Labels say "colour", as the prototype and the guides do: "Fill color",
     "Stroke color", "Text color", "Bar color", "Module color" and "Paper
     color" become "colour" (Appendix D, P14), where E7-08a and E7-08b have
     not already changed them.
  5. An inventory of the visible strings that still say "label", made with
     the command below, goes in the PR, each hit with the reason it stays (a
     thermal label, stock, a sheet, a batch of printed labels). On
     `68cbc74` it finds 94 lines; a bare `rg -i '\blabels?\b'` finds 1,077,
     mostly `<label>` elements, `aria-label` attributes and identifiers.
     The last pattern, added on 2026-12-30 after E3-12, finds the template
     literals that start with `${`, such as E3-12's font notices, which the
     94 lines leave out.

     ```sh
     rg -n -i -e '>[^<{]*\blabels?\b[^<]*<' \
       -e '(title|placeholder|aria-label|alt|label)="[^"]*\blabels?\b' \
       -e "'[A-Z][^']*\blabels?\b[^']*'" -e '`[A-Z][^`]*\blabels?\b[^`]*`' \
       -e '`\$\{[^`]*\blabels?\b[^`]*`' \
       packages/studio-editor/src/ui apps/pwa/src \
       --glob '!**/google-sheets/**' --glob '!**/AssetPanel.svelte'
     ```

- **Acceptance criteria:**
  - The PR's inventory accounts for every hit, and the review accepts it.
  - The browser specs that find controls by these names are updated in the
    same PR, and changed visual baselines with them.
  - No string of a Google Sheets page changes.
- **Test level:** browser, manual (review of the inventory).
- **Size:** M.
- **Depends on:** E7-01 to E7-19, except the optional E7-16; E5-26; E6a-07
  (the Print menu's wording).
- **English copy:** the replacements in Appendix C; menu "Design" (new);
  "Review {n} copies" (new).

### E7-21 Update the user guide and the device guide

As a maker reading the guide, I want it to describe Home's types, swatches,
export and Proof as Studio now has them.

- **Repository:** mb-studio.
- **Serves:** A, B.
- **Tasks:**
  1. `docs/user-guide.md`: the opening (`:4-16`, "Create a label with the
     toolbar…", **Media & zones**, "Export the current label as
     physical-size PNG or PDF"); new sections "Start a design" (types,
     sizes, setup, recent templates), "Swatches and spot channels",
     "Export" (the dialog, formats, settings, pages, records, copies, My
     Drive) and "Proof"; "Artwork for a print shop" (`:322-345`) and
     "Printing on label sheets" (`:347-398`) start from Home's Card and Label
     sheet types (E6a-13 rewrites their output parts), and the print shop
     section's **File → Export print PNG** (`:337`) becomes the dialog's PNG
     with Settings from "Print shop PDF" (E7-15); "label" for the design
     becomes "design", as in E7-20.
  2. `docs/device-guide.md`: "**Label → Media & zones → Shape →
     rectangle**" (`:10`) becomes Page setup's path (E3-38), and "the design"
     where it means the design.
  3. Each story has updated its own section; this story reads both guides
     whole and fixes what is left.
- **Acceptance criteria:** `rg -n "Media & zones|Export print PNG|Thermal
  preview|Batch printing" docs/user-guide.md docs/device-guide.md` finds
  nothing, and the review reads both guides against the app.
- **Test level:** manual (review).
- **Size:** M.
- **Depends on:** E7-20 and the user-facing stories.
- **English copy:** the guides' new sections.

### E7-22 Check the new screens in every viewport, theme and browser

As a maker on a phone, a tablet or a desktop, in light or dark, I want every
new screen to work, so that release 1.0 holds X1 and X4 everywhere.

- **Repository:** mb-studio.
- **Serves:** A, B; labels unchanged.
- **Tasks:**
  1. `tests/browser/viewports.spec.ts`: the touch target check (`:157-169`)
     visits Home with each tray open, the setup page, the Swatches panel and
     editor, the colour picker, the page panel with its Output section, the
     export dialog and the Proof view, on the touch viewports. The list
     (`:8-51`) gains 390 × 844 and 1024 × 768, the prototype's sizes.
  2. `tests/browser/theme.spec.ts:117`: the contrast test visits the same
     screens in light and dark.
  3. `tests/browser/visual.spec.ts`: baselines of Home with a tray, the
     setup page, the Swatches panel, the export dialog and the Proof view, in
     both themes, at 1440 × 900 and 390 × 844.
  4. The `engines` job runs the specs of shared criterion 3 (Home and its
     setup, the swatches, the colour picker, the export dialog and Proof)
     and is green in Firefox and WebKit.
  5. The owner reviews the dark screenshots of the new screens, which the
     design review did not see (handoff `:385`), and the plan's handoff line
     records it.
  6. By hand, on Safari for iPadOS and Chrome for Android: create a Card,
     add a document colour and paint a shape with it from the picker, export
     a PDF, open Proof. These steps join the owner's device checklist of
     E6a-01.
  7. The handoff's open line "On phones the Review bar hides the design
     name, as the existing Review does" (`:386-387`) is a design point: the
     "existing Review" is the prototype's, which hides the name below 700 px
     (prototype:6098, :6121-6123), while the code's Review bar wraps and
     keeps it (`review/ReviewView.svelte:65`, `:109-118`, `:131-135`). E7-17's
     Proof bar follows the prototype; Review's bar, which E7-15 gives its
     **Export** button, follows it too, hiding `.doc` below 700 px with the
     name kept in the heading's accessible name, so that the button fits
     beside the tabs, and the handoff line is closed (Appendix D, P19).
- **Acceptance criteria:** the extended checks pass in CI; the baselines are
  committed; at the phone viewport Review's bar shows no design name and
  its heading's accessible name still has it; the owner's review and the
  device steps are recorded.
- **Test level:** browser, engines, manual.
- **Size:** M.
- **Depends on:** E7-01 to E7-20, except the optional E7-16.
- **English copy:** none.

### E7-23 Reach small objects and the zoom controls by touch

As a maker on a phone, I want to select a small object and to zoom without
missing, so that the editor meets X4's 44 px on touch.

- **Repository:** mb-studio.
- **Serves:** A, B; labels unchanged.
- **Tasks:**
  1. The zoom control (`ui/components/ZoomControl.svelte:47-78`) is 44 px
     with a coarse pointer.
  2. On a coarse pointer, a touch on the canvas that hits no element selects
     the topmost element within 22 px of the touch, so that a hairline or a
     2 mm dot can be picked; a mouse or a pen keeps exact hits. The handles
     of a selected element get a 44 px hit area on coarse pointers.
  3. Layers stays the way to reach an element under another.
- **Acceptance criteria:**
  - At 360 × 740 with touch, a tap 10 px beside a line 0.3 mm wide selects
    it, and a tap 40 px away does not.
  - The zoom control passes the touch target check of
    `viewports.spec.ts:157-169`, and the handoff's open line on hit areas
    (`docs/mb-studio-redesign-handoff.md:388-389`) is closed.
- **Test level:** browser.
- **Size:** M.
- **Depends on:** E3-34 (one page at a time, and the canvas footer);
  question 7.
- **English copy:** none.

### E7-24 A message catalogue for the editor and the PWA

As a French-speaking maker, I want Studio to be able to show its screens in
French, so that release 1.0 has the French copy that decision D7 adds "in
one batch before each release" (`universal-editor-plan.md:1160`).

- **Repository:** mb-studio.
- **Serves:** A, B; labels unchanged.
- **Tasks:**
  1. The editor package has no translation today: its strings are English
     literals. Only the PWA has two helpers (`apps/pwa/src/locale.ts:4-17`):
     `tr` shows French unless a Sheets review was launched in English, so
     the standalone app's Drive messages are French for everyone, and
     `libraryText` follows the browser's language outside a Sheets review.
     Add a message
     catalogue to `@makersbrain/studio-editor`: messages keyed by id, an
     English catalogue that is the source, a French catalogue, a `t(id,
     params)` function with named parameters and one/other plurals, and
     English for any id the French catalogue lacks.
  2. The host chooses the language: `StudioServices` (`services.ts:55-59`)
     gains a `locale`, which the PWA sets with `libraryText`'s rule (the
     browser's language, and a Sheets review's launch language). The Google
     Sheets pages keep their own `tr` (shared criterion 1).
  3. `npm run check:messages`: every id has an English message; every
     French message has an English one with the same parameters; and the
     count of visible English literals left in `packages/studio-editor/src/ui`
     (text between tags and `title`, `placeholder`, `aria-label` and `alt`
     values) is recorded and may only go down. It runs in CI with
     `npm run check`.
  4. Move into the catalogue the strings of the E7 screens that have landed
     when this story does; the stories after it put their strings there
     (shared criterion 8).
- **Acceptance criteria:**
  - A unit test: a French id with a missing parameter fails the check; an
    id missing from the French catalogue shows its English.
  - With the browser's language set to French, a screen whose strings are
    in the catalogue shows French; with English, English.
  - `npm run test:package` passes, and the package exports the catalogue's
    types so that a host can add a language.
- **Test level:** unit, browser.
- **Size:** M.
- **Depends on:** E3-23 (after the switch, so the strings it moves are the
  v6 editor's); question 6.
- **English copy:** none.

### E7-25a The French batch: the editor package

As a French-speaking maker, I want the editor itself in French in release
1.0: the canvas, the inspector, the panels and the dialogs.

- **Repository:** mb-studio.
- **Serves:** A, B; labels unchanged.
- **Tasks:**
  1. Move the remaining visible strings of `packages/studio-editor/src/ui`
     and the editor's status lines into E7-24's catalogue: on `68cbc74`
     about 570 text nodes, 180 `title`, `placeholder`, `aria-label` and
     `alt` values and 50 status literals (counted with `rg`; E3 to E7 add
     more). `check:messages` then counts no literal left.
  2. Translate the catalogue into French, reusing the wording the PWA's
     `tr` pairs already use for the same things (for example "étiquette"
     for a printed label and "modèle" for a template, as in
     `integrations/google-drive/`).
  3. The owner, or a French speaker the owner names, reviews the French on
     the running app (D7).
- **Acceptance criteria:** `check:messages` counts no visible English
  literal in the editor package; the browser suite passes in English; a
  French run of the visual baselines is reviewed and recorded.
- **Test level:** unit, browser, manual (the French review).
- **Size:** L.
- **Depends on:** E7-24; E7-20 (the final English); question 6.
- **English copy:** none; the French catalogue.

### E7-25b The French batch: the PWA

As a French-speaking maker, I want Home, Review, the menus and Drive in
French in release 1.0, as the editor is.

- **Repository:** mb-studio.
- **Serves:** A, B; labels unchanged.
- **Tasks:**
  1. Move the PWA's visible strings outside the Google Sheets pages into
     E7-24's catalogue: on `68cbc74`, outside the Google Sheets pages,
     about 130 text nodes in `apps/pwa/src` and the bilingual `tr` and
     `libraryText` pairs (210 matches of `tr(` and `libraryText(`, the two
     definitions included), about 340 strings in all, whose French becomes
     the catalogue's. The Drive integration's
     messages stop going through `tr`, which shows French outside a Sheets
     review (`apps/pwa/src/locale.ts:7-10`), and follow the host's language
     like every other string. A Sheets review keeps its launch language.
  2. Translate what is new since E7-20 (Home's types, the export dialog,
     the Proof view, Review's Export) and the French that E7-20 marked.
  3. The French review of E7-25a covers these screens too.
- **Acceptance criteria:** `check:messages` extended to `apps/pwa/src`
  (outside the Sheets pages) counts no literal; the Sheets pages are
  unchanged; with an English browser, a Drive error is English.
- **Test level:** unit, browser, manual (the French review).
- **Size:** L.
- **Depends on:** E7-24; E7-20; question 6.
- **English copy:** none; the French catalogue.

## Summary

| Story | Title | Repository | Size | Depends on |
| --- | --- | --- | --- | --- |
| E7-01 | Choose a design type and a size on Home | mb-studio | L | E3-39, E3-40, E5-06, E5-25 |
| E7-02 | Start a label from its size | mb-studio | M | E7-01, E3-38, E5-31, E6a-02 |
| E7-03 | Start a label sheet from the sheet catalogue | mb-studio | M | E7-01, E6a-03 |
| E7-04 | Set up a new design | mb-studio | L | E7-01 to E7-03, E3-33, E3-40 |
| E7-05 | Start again from a recent template | mb-studio | M | E7-01, E4 (thumbnails) |
| E7-06 | Keep swatches in the design: add, change and delete | mb-studio | M | E3-23 |
| E7-07 | The Swatches panel and the swatch editor | mb-studio | L | E7-06 |
| E7-08a | One colour picker for the inspector's colours | mb-studio | L | E7-06 |
| E7-08b | The colour picker in the tool settings and Page setup | mb-studio | M | E7-08a, E3-38 |
| E7-09 | Show how each swatch prints on an output | mb-studio | M | E7-07, E4, E5-31 |
| E7-10 | Draw cut, score and perforation lines dashed | mb-studio | S | E7-06 |
| E7-11 | Show the active output in the meta bar | mb-studio | M | E3-34, E3-44 |
| E7-12 | The page panel and the Output section of the inspector | mb-studio | L | E3-35, E3-38, E5-04, E6a-12a, E6a-12b |
| E7-13a | The export dialog: formats, settings and options | mb-studio | L | E5-06, E5-08, E5-13 to E5-15, E5-20, E4 |
| E7-13b | The export dialog: what to export, totals and limits | mb-studio | M | E7-13a, E3-37, E6a-04a |
| E7-14 | Preview and progress in the export dialog | mb-studio | M | E7-13b, E4, E6a-05 |
| E7-15 | Open the export dialog from the File menu, the app bar and Review | mb-studio | M | E7-13b, E6a-07, E6a-08 |
| E7-16 | Save an export in My Drive (optional) | mb-studio | M | E7-13b, E3-28, S7's real-Drive check, E7-24 |
| E7-17 | The Proof view | mb-studio | L | E7-11, E3-44, E4, E6a-05, E6a-12a |
| E7-18 | Proof a thermal output at printer resolution | mb-studio | M | E7-17, E4, E6a-07 |
| E7-19 | Proof a label sheet output | mb-studio | M | E7-17, E6a-04a, E6a-05, E6a-11 |
| E7-20 | Say "design" and "page" where Studio means them | mb-studio | M | E7-01 to E7-19 but E7-16, E5-26, E6a-07 |
| E7-21 | Update the user guide and the device guide | mb-studio | M | E7-20 |
| E7-22 | Check the new screens in every viewport, theme and browser | mb-studio | M | E7-01 to E7-20 but E7-16 |
| E7-23 | Reach small objects and the zoom controls by touch | mb-studio | M | E3-34 |
| E7-24 | A message catalogue for the editor and the PWA | mb-studio | M | E3-23 |
| E7-25a | The French batch: the editor package | mb-studio | L | E7-24, E7-20 |
| E7-25b | The French batch: the PWA | mb-studio | L | E7-24, E7-20 |

| Size | Stories | Count |
| --- | --- | --- |
| S | E7-10 | 1 |
| M | E7-02, E7-03, E7-05, E7-06, E7-08b, E7-09, E7-11, E7-13b, E7-14, E7-15, E7-16, E7-18, E7-19, E7-20, E7-21, E7-22, E7-23, E7-24 | 18 |
| L | E7-01, E7-04, E7-07, E7-08a, E7-12, E7-13a, E7-17, E7-25a, E7-25b | 9 |

That is 28 stories, about 37 to 64 developer days, counted as in E0 to E2 (S
as one day, M as one to two, L as two to three); without the optional E7-16,
27 stories and about 36 to 62 days. Every story is in mb-studio; none
changes an SDK. Once E3, E4, E5 and E6a have landed, the longest chain is
E7-01, E7-03, E7-04, E7-20 and E7-25a (3 L and 2 M), about 8 to 13 days.
Track B (swatches: 3 M, 2 L and 1 S, about 8 to 13 days) and track D
(export: 1 L and 3 M, about 5 to 9 days) fit beside it with three agents.
E7-06, E7-07, E7-08a, E7-10 and E7-24 can start once E3's switch (E3-23)
lands, E7-08b once E3-38 does, and E7-11 and E7-23 once E3-34 does, before
E4, E5 and E6a finish; E7-09 also waits for E4's grey conversion and E5-31.

## Appendix A: deferrals to E7, and where each went

Every line of the plan, its handoff, the E0, E1 and E2 stories, the SDK
documents and the E3, E5 and E6a stories that leaves work to E7, phase 7 or
U1 to U6:

| Source | What it leaves | Where it went |
| --- | --- | --- |
| Plan 7, "Home" (`universal-editor-plan.md:971-973`); U1 (`:1184`) | New by type, sizes, default outputs, recent templates | E7-01 to E7-05 |
| Plan 7, "Pages panel" (`:974-979`); U2 (`:1185`, "E3, E7") | the Pages panel and strip | E3-33 to E3-36 (E3 question 3); E7 uses them in E7-04, E7-05 and E7-12. Plan 7 and 8 are amended to match, as E3 question 3 decided on 2026-12-27 |
| Plan 7, "Panels that depend on the profile" (`:980-984`); plan 3.5 (`:473-474`) | output sections in the inspector, dithering for every black and white output | E7-12 (the Output section of the inspector, and the image's dithering field) |
| Plan 7, "Swatches panel" (`:985`); U3 (`:1186`) | swatches and spot channels | E7-06 to E7-10 |
| Plan 7, "One export dialog" (`:986-988`); U5 (`:1188`) | one dialog from the registry with `optionsSchema` and a preview | E7-13a to E7-15, on E5-06's export contract |
| Plan 7, "Copy" (`:989-990`) | "design" and "page"; the user guide and the device guide | E7-20, E7-21 |
| Plan 7, "Batches" (`:991-995`) | every record gives every page, in every output | E3-37 and E6a-04a; E7-13b chooses pages, records and copies as E6a-08 does |
| Plan 4.3, "Proof" (`:582-585`); U6 (`:1189`) | the read-only Proof view from the meta bar | E7-17 to E7-19, beside E3-44's Proof mode (question 1) |
| Plan 3.7, "download or Drive save" (`:513`) | saving an export to Drive | E7-16, optional (question 8); E6a leaves it to E7 (`e6a-outputs.md:242`, `:1417`, `:1481`) |
| Plan 6, "`sheet` preferences become the defaults Home offers for a `label-sheet` profile (E7)" (`:906-907`); `output/output-binding.ts:28-29` | the label sheet defaults | E7-03 reads and writes them; E6a-11 reads them for "New label sheet output" |
| Decision D7, "French copy is added in one batch before each release" (`universal-editor-plan.md:1160`) | a way to show French, and the batch, which no epic owned | E7-24, E7-25a, E7-25b (question 6) |
| Handoff 2026-12-21, "E7 builds the screens" (`universal-editor-plan.md:1628`) | the screens of S9 and S10 | E7-03 (S10), E7-09 (S9) |
| Handoff 2026-12-21 (E1-06), "a sheet preset catalogue (E7, E6a)" (`:1662`); E1 stories (`e1-v6-schema.md:1300`) | one catalogue | E6a-03; E7-03 offers it |
| E1 stories, `sheet` to Home (`e1-v6-schema.md:510`) | as plan 6 | E7-03 |
| `studio-output-profile.md:64`, one page per label sheet "is the editor's to keep (E6a, E7)" | the one-page rule | E6a-12b and E6a-04a; E7-03 creates one page and E7-04 offers no page count for a label sheet |
| `studio-output-profile.md:76`, the catalogue "for E6a and E7 to decide" | the catalogue | E6a-03 |
| Redesign handoff, group 1 decision 2, "E7 replaces Label setup" (`mb-studio-redesign-handoff.md:264-270`) | Label sizes instead of Label setup | E7-02 |
| Redesign handoff, group 2 decision 2, "Saving them as a new output can come later" (`:351-353`) | saving the dialog's changed settings as a new output | not in 1.0: E7-13a never saves them, and no story is written for it |
| Redesign handoff, open question of 20 December (`:184-188`); UI port stage 5 (`mb-studio-ui-port-plan.md:87-90`) | Review without data opens Export | E7-15 (question 5) |
| Redesign handoff, still open (`:384-389`) | dark theme review; the design name on phones; hit areas and zoom buttons under 44 px | E7-22 (dark review; the name, a design point, Appendix D, P19); E7-23 (question 7) |
| UI port stage 6, measuring between two layers and a reference object for align and distribute "for a later pass" (`mb-studio-ui-port-plan.md:97-98`) | two precision tools | no story; after 1.0 (question 9) |
| E3-38, "Renaming, choosing and creating other profiles is U4 (E6a, E7)" (`e3-editor-v6.md:2318-2319`) | choosing profiles | E6a-12a and E6a-12b; E7-11 chooses the active output |
| E3 Appendix A, "sheet defaults to E7" (`:2834`); E3-21 task 5 (`:1427-1430`) | the sheet defaults | E7-03 |
| E3-39, crop marks for print shop designs "come with U1's types in E7" (`:2378-2379`) | marks on Card and Poster | E7-01; print shop products keep none (question 2) |
| E3-39, "Home has no label sheet entry until U1 (E7)" (`:2389-2390`); E3 Appendix A (`:2841`) | a `label-sheet` output from Home | E7-03 |
| E3-44 and E3's settled list, "The Output panel's Proof entry comes with U4 and U6 in E7" (`:2528-2529`, `:115-116`); E3 Appendix A (`:2839`) | the Output panel's Proof entry, the Proof view | E7-17 to E7-19 |
| E3 Appendix B, "swatches UI in E7" (`:2892`) | swatches | E7-06 to E7-10 |
| E5-06 task 6, "The export contract that the dialog of E7-13a and E7-13b draws" (`e5-registries.md:498-499`); E5's order notes (`:242-245`); E5-13 task 6 (`:1022-1023`) | the dialog; until then the File menu routes through adapters | E7-13a and E7-13b; E7-15 removes the buttons |
| E5-04 task 3, "The Output section of the inspector (E7)" (`:409-411`) | as plan 3.5 | E7-12 |
| E5-26, "E7-20 renames the menus" (`:1777`) | menu labels | E7-20 |
| E5 Appendix D, "The proof preview, U6's other half, is E7's" (`:2213`) | the proof | E7-17 to E7-19 |
| E6a, the meta bar and "the Output section of the inspector are E7's" (`e6a-outputs.md:12-13`, `:128-131`), Appendix C rows (`:1478-1481`), question 1 (`:1533-1546`) | export dialog, Home's New, `sheet` defaults, Proof, meta bar, Output section, Drive export | E7-13a to E7-16, E7-01 to E7-04, E7-03, E7-17 to E7-19, E7-11, E7-12 |
| E6a-08, "Export until E7's dialog" (`:915`) | Review's Export tab | E7-15 |
| E6a-12a, the Output panel's "Proof" entry "opens E7's Proof view and stays hidden until then" (`:1217-1219`) | the Output panel's Proof entry | E7-17 |
| E6a-13, `SheetPreferencesV1` stays "as the defaults for a new label sheet output (E7, plan 6)" (`:1340-1341`) | the sheet defaults | E7-03 |
| Settled on 2026-12-27 in the reviews | `measureText`, page thumbnails through `renderPage`, the 100-page PDF in 30 s (X2) | E4; E7-05 shows the thumbnails and E7-14 the progress |
| Cut outputs, the cut file and the cut proof | release 1.1 | E6b and E5-30; E7 hides them (shared criterion 6) |

## Appendix B: lines with E3, E5 and E6a, and what E7 needs from E4

The reviews of PRs #97, #98 and #99 settled these lines on 2026-12-27, and
the branches read for these stories (E3 `6774150`, E5 `2a54193`, E6a
`ca9310e`) state them. The owner accepted the recommended answer to every
question below on 2026-12-27, so nothing moves; "If not" says what would
have changed in E7 had an answer gone the other way.

| Line | Owner | E7's side | If not |
| --- | --- | --- | --- |
| Pages panel on desktop and tablet, strip on phones, drag by touch (U2) | E3: E3-33 to E3-36, E3 question 3 | E7-04 sets the page count, E7-05 shows thumbnails, E7-12 links to the Pages panel | E3-35 (L) and E3-36 (M) become E7 stories after E3-34, before E7-12 |
| Proof mode in the status bar, read-only (U6, group 2 decision 5) | E3: E3-44, which shows the default profile | E7-11 makes it show the active output; E7-17 builds the Proof view beside it, through the same code | question 1: with one proof only, E7-17 replaces the mode and the status bar's Proof opens the view |
| Proof view, the Output panel's Proof entry, the File menu's Proof | E7: E7-17, E7-15 | E6a-12a hides its "Proof" entry until E7-17 (`e6a-outputs.md:1217-1219`) | none |
| Output panel: list, default, delete, On this device, new and edit form (U4) | E6a: E6a-07, E6a-12a, E6a-12b (E6a question 1) | E7-11's chip and E7-12's "Output" button open it; E7-17 enables its Proof | E6a-12a and E6a-12b move into E7 |
| Output section of the inspector: the active output's settings by kind (plan 7, "Panels that depend on the profile"; plan 3.5) | E7: E7-12 (E6a question 1, `:1533-1546`; E5-04 task 3, `e5-registries.md:409-411`) | E7-12 | if E6a question 1 goes the other way and E6a takes it, E7-12 shrinks to M |
| An image's dithering field that follows the output (group 2 decision 1; today "Thermal rendering", `ImageSection.svelte:49-71`) | E7: E7-12 task 3 | | none |
| App bar's primary button and the Print menu's first item | E6a: E6a-07 task 6 (`e6a-outputs.md:847-858`): the button prints the default output through its binding, the item names the output | E7-15 adds **Export** beside them; E7-20 takes E6a's wording for the item | none |
| Review's Print tab and its targets (U5's print half) | E6a: E6a-08, E6a-11 | E7-15 replaces the Export tab, which E6a-08 keeps until then (`:915`), with an Export button | none |
| The export contract: options schema subset, `label`, `description`, `badge`, `acceptsOutputKinds`, `optionsFromProfile` with the display values of what no option shows, `exportProfile`, `baseProfile`, `takesCopies`, the profile fallback, and what the dialog sends | E5: E5-06 task 6 (`e5-registries.md:498-554`) and each adapter (E5-08, E5-13, E5-14, E5-15, E5-20) | E7-13a draws it and defines none of its own; E7-14's preview renders through `exportProfile` | none |
| Records and copies in image and SVG exports: one file per record and page, no copies; at most 1,000 records for PNG, JPEG and WebP | E5: E5-13 task 5, E5-14 task 4, E5-15 task 3 | E7-13b's totals, and its limit of 1,000 files, which E7 sets | none |
| Today's print PNG with the print shop bleed | E5: PNG, JPEG and WebP take settings from `pdf` and `page-print` outputs too, with an "Include bleed" option from `marks.bleed`, no crop marks and ink spots as `process` (E5-13 task 1, E5-14 task 4); E5-13 task 4 makes the print PNG the dialog's PNG with Settings from the print profile | E7-15 removes "Export print PNG" once E5-13 lands | none |
| Quantities: `export` applies `data.quantityField` through E3's `materialize`, and `copies` multiplies it | E6a: E6a-04a (`e6a-outputs.md:475-490`); E6a-08's controls and copy | E7-13b counts and shows records and copies as E6a-08 does | none |
| Limits counted in output: 1,000 labels for thermal and label sheet jobs, 1,000 pages for system print | E6a: E6a-04a, E6a-09 (Appendix D.1, P11) | E7-13b sets the export's limits the same way: 1,000 pages for a PDF and 1,000 files for images and SVG | none |
| Progress and "Stop" while a PDF is built | E6a: E6a-09, E6a-10 | E7-14 uses the same words | none |
| File names of an output's file: "{title} - {output name}", "Untitled" for an empty title | E6a: E6a-10 | E7-13b names the same way | none |
| Special channels through the system print dialog | E6a: E6a question 3 (`:1554`) | E7-09, E7-12 and E7-17 say a `page-print` output leaves special spots out and prints ink spots in their screen colour | if they print, E7-09's `page-print` rule becomes the `pdf` rule |
| Saving an export to Drive (plan 3.7) | E7: E7-16, optional | | after 1.0 (question 8) |
| Import fidelity notice (U6's other half) | E5: E5-25, which builds `ImportNotice.svelte` | E7-01's Open a file and E7-12's Place a file show it | if E5 drops it, E7 takes it as one M story before E7-01 |
| Menus and their labels | E7: E7-20 | E5-26 keeps today's labels (`:1777`) | none |
| Bindings and "On this device" | E6a: E6a-07, E6a question 5; E3 keeps today's single selected printer and writes `printer.model` into thermal profiles as intent (E3 Appendix A, `e3-editor-v6.md:2834`) | E7-02 relies on the selected printer and on E6a-07's proposal; E7-18's Choose printer opens On this device | none |
| Label sheet outputs: who creates them | E3 none (E3-39 task 4; E3-21 task 5's temporary profile is never saved); E6a from the Output panel (E6a-12b) and Review (E6a-11); E7 from Home | E7-03, E7-04 | none |
| The `sheet` preferences as label sheet defaults | E7 (plan 6), read by E6a-11 too | E7-03 reads and writes them | none |
| Sheet catalogue, and grid or preset id in the output | E6a: E6a-03, E6a question 4 (decided: the grid) | E7-03 writes the grid | E7-03 writes `preset`; no size change |
| One page per label sheet | E6a: E6a-04a (`sheet.one_page`), E6a-12b | E7-03 makes one page; E7-04 offers no page count for a label sheet | none |
| Marks on print shop outputs | E3-39 gives print shop products "Print shop PDF" without crop marks | E7-01 writes crop marks and bleed for Card and Poster | question 2 |
| Every profile Home creates has a `dpi` | E3: E3-39 task 2 | E7-01, E7-03 and E7-04 write 300 dpi | none |
| The document unit and its default | E3: E3-40, E3 question 8 (decided: millimetres) | E7-04 offers the unit | E7-04 starts in inches in the United States and Canada |
| Registration marks offered only for cutter outputs | E6a: E6a-12b, E6a question 7 | E7-02 drops Home's "Registration marks" for a new label | if offered, E6a-12b offers them; Home still does not |
| Unique media preset ids | E6a: E6a-02 | E7-02 writes `media.preset` | none |
| The printer module's first use | E5: E5-31 | E7-02's tray and E7-09's dithered patch load it | none |
| The default output rule | E6a: E6a-07 task 5 | E7-11's active output starts from it | none |
| Marks and imposition in previews | E6a: E6a-05, E6a-04a, E6a-11 | E7-14, E7-17 and E7-19 show them | none |

E7 follows the decisions of 2026-12-27 on E3 questions 3 and 8, E6a
questions 1, 3, 4, 5 and 7, and E5's questions, each the recommended
answer, so nothing in the rows above moves into E7.

What E7 needs from E4, whose stories are not written:

| What | For |
| --- | --- |
| `Engine.renderPage` of a page through a profile (`engine/engine.ts:424`), also for a modified copy of an output that is not in the document | E7-14's preview, E7-17's proof, E7-05's thumbnails |
| Page thumbnails through `renderPage` (settled as E4's) | E7-05, and E3-35's panel |
| The grey conversion its backends use, exported so that TypeScript gets the same grey level, with a shared test vector | E7-09 |
| The thermal proof raster: the packed page the print path plans, byte for byte | E7-18 |
| Export progress and cancellation per page or chunk, through the adapters | E7-14 |
| Spot channels per profile in the PDF backend (kept separate, as colour, left out) | E7-17's proof |
| The 100-page PDF in 30 s at 4x (X2, settled as E4's) and `measureText` | nothing in E7 beyond showing progress |

## Appendix C: the copy changes of E7-20

E7-20 changes these strings, found on `68cbc74`. E7-24 then gives the
editor a message catalogue, and E7-25a and E7-25b move every string into it
and translate it, including the strings of E3, E5 and E6a, so the French
batch of D7 is E7's (question 6). For a PWA string that already passes
through `tr` or `libraryText`, E7-20 changes the English and marks the
French for E7-25b. E7-16's strings are English through the catalogue, not
through the Drive integration's `tr`, which shows French outside a Sheets
review (`apps/pwa/src/locale.ts:7-10`).

| Where (`68cbc74`) | Today | After E7-20 |
| --- | --- | --- |
| `ui/canvas/Viewport.svelte:134` | "Label canvas" | "Page canvas" |
| `Viewport.svelte:140`, `:156` | "Drag onto the label to add a horizontal guide" (and vertical) | "Drag onto the page to add a horizontal guide" (and vertical) |
| `ui/inspector/TextSection.svelte:115` | "Embed a font in this label before converting text to outlines." | "Embed a font in this design before converting text to outlines." |
| `TextSection.svelte:286` | "In this label" | "In this design" |
| `TextSection.svelte:306` | "{size} mm on the label" | "{size} {unit} on the page" |
| `TextSection.svelte:364`, `:373` | "… when the label has or can embed one …" | "… when the design has or can embed one …" |
| `TextSection.svelte:389` | "… so a label can embed one" | "… so a design can embed one" |
| `TextSection.svelte:233` (`91ba9185`, after E3-12) | "{family} is embedded in this label." | "{family} is embedded in this design." |
| `TextSection.svelte:324`, `:326` (`91ba9185`, E3-12's notices) | "{family} has no {missing} face in this label; …", "{family} has no {missing} face in this label, so …" | "… in this design …" in each |
| `ui/components/MediaPanel.svelte:383` | "The colour of the label stock: shown on the canvas, never printed" | "The colour of the paper: shown on the canvas, never printed" (in Page setup after E3-38) |
| `MediaPanel.svelte:392` | "Ink printed under everything on the label" | "Ink printed under everything on the page" |
| `ui/components/DataSheet.svelte:170` | "Preview this record on the label" | "Preview this record on the page" |
| `ui/components/StatusBar.svelte:17` | "Label media" | "Page and output" |
| `StatusBar.svelte:27` | "Pointer position on the label" | "Pointer position on the page" |
| `ui/components/LibraryPanel.svelte:38`, `:46` | "Created a new unsaved label.", "Renamed label to {title}." | "Created a new unsaved design.", "Renamed design to {title}." |
| `LibraryPanel.svelte:57`; `ui/data/DataView.svelte:433` | "New label" | "New design" |
| `ui/components/DataPanel.svelte:147`, `:205`, `:213` | "… beside the label.", "… each row becomes one label.", "Start from this label's fields" | "… beside the design.", "… each row becomes one copy of the design.", "Start from this design's fields" |
| `ui/components/SelectionBar.svelte:147`, `:155` | zone option "Label"; "Align {side} inside label" | "Page"; "Align {side} inside page" |
| `ui/shortcuts.ts:58`, `:70`, `:74` | "… the next drag on the label draws it to size", "Fit the label to the window", "… to the label edges" | "… on the page …", "Fit the page to the window", "… to the page edges" |
| `ui/data/DataView.svelte:313` | "… then match them to your label." | "… then match them to your design." |
| `ui/data/DataMapping.svelte:107`, `:119`, `:144`, `:178`, `:183` | "Choose columns for your label. …", "Map label fields", "Labels per row", "Label preview", alt "Mapped label" | "Choose columns for your design. …", "Map design fields", "Copies per row", "Design preview", "Mapped design" |
| `App.svelte:568` | "Review {n} labels" | kept for thermal and label sheet outputs; else "Review {n} copies" |
| `App.svelte:629` | "Label workflow" | "Design workflow" |
| `App.svelte:700` | "{Print} current label via {route}" | E6a-07's "Print “{output name}” via {route label}" |
| `apps/pwa/src/app/routes.svelte.ts:135`, `:138`, `:142` | "Your original label is still open.", "… return to the original label? …", "Returned to the original label." | "… original design …" in each |
| `integrations/google-drive/DriveFileMenu.svelte:27` (`libraryText`) | "Save label in another folder" | "Save design in another folder" |
| `integrations/google-drive/session.svelte.ts:148`, `:241`, `:259`, `:280` | "Choose a valid Studio label.", "Replace this label with {name}? …", "New label from template.", "Include all records in this Drive label?" | "… Studio design.", "Replace this design with {name}? …", "New design from template.", "… in this Drive design?" |
| `integrations/google-drive/DriveBrowser.svelte:63`, `:191` | "Added to label", "Open label" | "Added to the design", "Open design" |
| `integrations/google-drive/assets.ts:275`, `:307` | "QR code is too dense for this label.", "The label exceeds 8 MiB. …" | "… for this design.", "The design exceeds {limit}. …" (E3-28 sets the limit) |
| `ui/components/EditorMenus.svelte:146-151` | menu **Label**, "Media & zones…" | menu **Design**, "Page setup…" (E3-38), "Outputs…", "Swatches…" |
| colour labels (Appendix D, P14) | "Fill color", "Stroke color", "Text color", "Bar color", "Module color", "Paper color" | "… colour" |

## Appendix D: where the plan and the prototype disagree with the code

The stories follow the code, or a decision taken after the prototype, in
each case.

- **P1. Print shop products on Home.** The prototype's Home has no print
  shop card (prototype:15810-15827). The code added one after the review,
  with VistaPrint products by country (`core/print-products.ts`, commit
  `9107cf4` of 2026-12-24; `home/StudioHome.svelte:222-255`). E7-01 keeps
  it as a start card (question 2).
- **P2. Home's sizes.** The prototype's business card is 85 × 55 mm; the
  code's chip is "Business Card", 89 × 51 mm (`App.svelte:91`), close to
  the US 3.5 × 2 in. E7-01 offers 85 × 55 mm, and 88.9 × 50.8 mm in the
  United States. The code's A4 Landscape chip (`:87`) has no tile in U1:
  E7-04's **Swap width and height** gives it; A3 moves to Poster.
- **P3. Page's output.** The prototype gives Page a `pdf` output named
  "Home or office print" (prototype:16277-16282), while E6a adds the
  `page-print` kind for "An office or home printer, one design per sheet"
  (E6a-12b), and the schema says Home creates a `pdf` profile for a blank
  design (W10, `studio-v6.schema.json:33`). E7-01 follows W10 and the
  prototype's name (question 3).
- **P4. A label's output.** The prototype's label output is "M110S
  thermal" at 203 dpi with model `m110s` and density 8, whatever printer is
  chosen (prototype:16262-16276). The code takes the selected printer's
  resolution, else 300 dpi (`App.svelte:603`), and E3-38 and E3-39 name
  thermal outputs "Thermal {w} × {h} mm, {dpi} dpi". E7-02 follows the code
  and E3, and writes no density, which stays with the printer until a model
  is named (E6a-12b).
- **P5. Label sizes.** The prototype's Label type lists three fixed sizes
  (prototype:16184-16188); the code lists every printer's stock, the
  selected printer's first (`output/print/stock.ts:20-41`), even with no
  printer selected (`tests/browser/home.spec.ts:132` checks the same lookup
  in Media & zones). E7-02 lists the stock as the code does and falls back
  to the prototype's sizes only when the lookup returns nothing (question
  4).
- **P6. Label sheet presets.** The prototype's tray names Avery sheets and
  their ids, with the line "Avery and other sheets"
  (prototype:16190-16197). The code's catalogue is generic: three presets in
  `packages/studio-editor/assets/sheet-layouts.json`, plus `a4-4up-a6` in
  E6a-03, and branded presets need a manufacturer's specification (E6a-03).
  E7-03 lists the catalogue, and the line reads "Sheets of labels".
- **P7. The sheet in a label sheet output.** The prototype writes
  `sheet: { preset }` and names the output "{sheet} sheet"
  (prototype:16246-16253). E7-03 writes the grid, as E6a question 4
  decided, and names the output after the catalogue entry.
- **P8. Setup limits.** The prototype refuses sizes outside 1 to 5000 mm
  (prototype:17120) and bleed above 10 mm (`:17165`); the schema allows up
  to 100 m (`umPositive`), and today's custom size has only `min="1"`
  (`StudioHome.svelte:216-217`). E7-04 takes the prototype's limits.
- **P9. A new design's name.** The prototype names it "Untitled {type}"
  (prototype:17085); the code names it after its size, "Design" for a
  custom size and "Label" for a label (`App.svelte:85-92`,
  `StudioHome.svelte:142`, `:158`). E7-01 to E7-04 follow the code.
- **P10. The meta bar.** The prototype has a meta bar under the canvas
  (prototype:17519-17522); the code has the status bar
  (`ui/components/StatusBar.svelte`), and E3-34 adds a canvas footer for the
  page navigation. E7-11 puts the output chip and **Proof** in E3-34's
  footer and keeps the status bar.
- **P11. What the proof replaces.** Plan 4.3 says the proof "replaces
  today's paper colour and thermal preview" (`universal-editor-plan.md:584`).
  The schema keeps the page's `paperColor`, shown on the canvas and never
  printed (`generated.ts:340`), and E3-44 keeps the thermal preview as the
  status bar's Proof mode. E7-17 keeps both and adds the view.
- **P12. PNG from print outputs.** The prototype's **Settings from** offers
  only `image` and `thermal` outputs for PNG, JPEG and WebP
  (prototype:17845-17854). Today's Export print PNG takes the print shop
  bleed (`App.svelte:411-421`, `tests/browser/print-shop.spec.ts:121`). E5
  follows the code: its PNG, JPEG and WebP also take settings from `pdf`
  and `page-print` outputs and add "Include bleed" (E5-13 task 1, E5-14
  task 4), so the dialog's PNG with Settings from "Print shop PDF" is
  today's print PNG, and E7-15 removes the button.
- **P13. Colour inputs.** The prototype has one colour picker; the code has
  13 native colour inputs in its source: `ui/inspector/ShapeSection.svelte:67`,
  `:123`, `:173` (each gradient stop, in a loop), `:216`, `:225`;
  `CodeSection.svelte:32`, `:43`; `TextSection.svelte:311`;
  `ui/components/ToolSettings.svelte:136` and `:173` (the tool default
  `editor.toolDefaults.fillColor`, a string outside the document,
  `core/insert.ts:77`), `:150` (each box face, in a loop);
  `MediaPanel.svelte:381` (the paper colour, a hex) and `:390` (the
  background, a paint, `generated.ts:336`). E7-08a replaces the inspector's
  eight and E7-08b the other five; the tool default and the paper colour
  take literals only.
- **P14. "Color" and "colour".** The code's labels say "color" (for example
  "Fill color", `ShapeSection.svelte:123`); the prototype, the plan and the
  guides say "colour". E7-08a, E7-08b and E7-20 use "colour".
- **P15. File names.** The code's PNG, PDF and SVG exports write
  `label.png`, `label.pdf` and `label.svg` (`App.svelte:394`, `:404`), while
  its JSON and print PNG exports are named after the design (`:309`,
  `:415-416`), as the prototype names every file. E7-13b names files after
  the design, with the output's name as E6a-10 adds it.
- **P16. The app bar's primary action.** The prototype shows **Export** as
  the primary action for a design without records (prototype:13480-13486);
  the code always shows Print, and E6a-07 makes the primary button print
  the default output through its binding. E7-15 adds **Export** beside it
  and leaves the primary button to E6a-07.
- **P17. "Custom" in the export dialog.** Group 2, decision 2 says the
  settings show "Custom" once changed (`mb-studio-redesign-handoff.md:351-353`);
  the prototype's choice reads "This export only" (prototype:17879). E7-13a
  uses "This export only" and says it is the decision's "Custom". E5-06
  calls the same choice "This export only" for its `baseProfile`.
- **P18. After an export.** The prototype keeps the dialog open with
  "Export simulated: …" (prototype:18319-18321). E7-13b closes it and says
  what was written in the status, as today's exports do.
- **P19. The design name on phones.** The handoff's open line says the
  Review bar hides the design name on phones "as the existing Review does"
  (`mb-studio-redesign-handoff.md:386-387`). The "existing Review" is the
  prototype's, which hides the name below 700 px (prototype:6098,
  :6121-6123), as its Proof bar does (prototype:7057, :7199-7201). The
  code's Review bar wraps and keeps the name (`review/ReviewView.svelte:65`,
  `:109-118`, `:131-135`). This is a design point, not a gap in the code:
  E7-17's Proof bar and, in E7-22, Review's bar follow the prototype, and
  the heading keeps the name for screen readers. The owner can keep the
  code's wrapping bar instead; nothing else depends on it.

## Questions for the product owner

All nine questions below were decided on 2026-12-27, when the product
owner accepted every recommended answer; the last section records the
decisions.

E7 also follows the decisions of 2026-12-27 on other epics' questions,
which it does not ask again: E3 question 3 (E3 builds the Pages panel and
strip, `e3-editor-v6.md:3022-3029`), E3 question 8 (millimetres), E6a
question 1 (the line with E7, `e6a-outputs.md:1533-1546`: the Output
section of the inspector is E7-12's), E6a question 3 (special channels
never print through the system print dialog, `:1554`), E6a question 4
(the grid), E6a question 5 (E6a owns bindings) and E6a question 7
(registration marks for cutter outputs only). Each is the recommended
answer, so nothing moves into E7 (Appendix B).

1. **Does E3-44's Proof mode stay in the status bar beside the Proof
   view?** This is E7's own departure: plan 4.3 says the proof "replaces
   today's paper colour and thermal preview" (`universal-editor-plan.md:584`),
   and group 2, decision 5 makes the proof its own read-only view, opened
   from **Proof** in the meta bar (handoff `:360-365`; Appendix D, P11).
   E3-44 already turns the thermal preview into the status bar's Proof
   mode. Recommended: keep both, the mode showing the active output (E7-11)
   as a quick check on the canvas and the view adding the choice of output,
   "What changes" and the whole sheet, both drawn through the same code. If
   not, E7-17 removes the mode, the status bar's Proof opens the view, and
   E7-11's task 3 goes; plan 4.3 is amended either way.
2. **Do print shop products stay a start card on Home, with no crop
   marks?** The code added them after the review (Appendix D, P1), and
   E3-39 gives them a "Print shop PDF" output without crop marks.
   Recommended: keep the card and no marks, as the code does: the print
   shops they name take artwork with bleed and without marks. The other
   choice moves them into the Card type's sizes with Card's marks.
3. **What output does a new Page get?** Recommended: a `pdf` output named
   "Home or office print", as W10 and the prototype say (Appendix D, P3),
   so that it exports at once. The other choice is E6a's `page-print`
   output, which goes to the system print dialog; the maker can add either
   in the Output panel.
4. **Where do Label sizes come from?** Recommended: the stock lookup Home
   uses today, every printer's stock with the selected printer's first
   (`output/print/stock.ts:20-41`), and the prototype's three sizes (40 ×
   30, 50 × 30, 50 × 50 mm, no printer model, 300 dpi) only when the lookup
   returns nothing (Appendix D, P5). The other choice is the prototype's
   fixed list for everyone.
5. **What does Review do for a design without records?** This is the open
   question of 20 December (handoff `:184-188`), which proposed that
   Review open Export directly. Since then E6a-08's Print tab lists the
   design's outputs but image ones, a PDF output bound to Download among
   them, with "System print" when the design has no page print or PDF
   output (`e6a-outputs.md:918-926`), and E7-15 puts an **Export** button
   in Review and in the app bar. Recommended: Review opens on Print, and
   the maker reaches the dialog by **Export**; a design whose default
   output is an image opens the dialog, because the Print tab lists no
   image output and would start on another output or show only "System
   print". If the owner keeps the proposal, Review for a design without
   records opens the export dialog at once over the Print tab (E7-15 task
   3); no size changes.
6. **Does E7 own the translation mechanism and the French batch before
   release 1.0?** Decision D7 writes stories in English and leaves a French
   batch for before release 1.0; the editor package has no translation
   (Settled), and no epic owns either. Recommended: yes, as E7-24 (a
   message catalogue, M) and E7-25a and E7-25b (the batch for the editor
   and the PWA, L each), after E7-20 so the English is final. The batch is
   two L stories because it moves about 800 strings of the editor and 340
   of the PWA, outside the Google Sheets pages. The other choice ships 1.0
   with E7-24 only, the editor in English as today, and moves E7-25a and
   E7-25b after 1.0.
7. **Does release 1.0 fix the canvas hit areas and the zoom control on
   touch?** The handoff left them open (`:388-389`). Recommended: yes, as
   E7-23, because X4 asks for 44 px and phones are in X1. If not, E7-23
   moves after 1.0 and the handoff line stays open.
8. **Does the export dialog save to My Drive in release 1.0?** Plan 3.7
   names "download or Drive save", and E6a leaves the Drive save to E7
   (`e6a-outputs.md:242`). Recommended: after 1.0, unless E3-28's resumable
   package saves have landed and S7's real-Drive check has passed by the
   time E7-22 is done; then E7-16 can go in. Until then the dialog
   downloads, and the maker uploads by hand.
9. **When do measuring between two layers and a reference object for align
   and distribute come?** Stage 6 of the UI port left both in the prototype
   "for a later pass" (`docs/mb-studio-ui-port-plan.md:97-98`), and no
   epic owns them. Recommended: after 1.0, as one optional E7 story written
   when the owner asks for it, because the Measure overlay and the align
   bar already cover workflows A and B. The other choice adds an M story to
   E7 before E7-22.

## Decisions on the open questions

The product owner accepted every recommended answer on 2026-12-27. Each
answer below is now the decision.

1. **E3-44's Proof mode beside the Proof view.** Decided: keep both. The
   mode in the status bar shows the active output (E7-11) as a quick check
   on the canvas, and the view adds the choice of output, "What changes"
   and the whole sheet; both draw through the same code. Plan 4.3 is
   amended.
2. **Print shop products on Home.** Decided: they stay a start card, with
   no crop marks, as the code does.
3. **A new Page's output.** Decided: a `pdf` output named "Home or office
   print", as W10 and the prototype say; the maker can add E6a's
   `page-print` output in the Output panel.
4. **Label sizes.** Decided: the stock lookup Home uses today, every
   printer's stock with the selected printer's first, and the prototype's
   three sizes (40 × 30, 50 × 30, 50 × 50 mm, no printer model, 300 dpi)
   only when the lookup returns nothing.
5. **Review for a design without records.** Decided: Review opens on
   Print, and the maker reaches the dialog by **Export**; a design whose
   default output is an image opens the dialog. The proposal of 20
   December, opening Export directly, is not taken.
6. **The translation mechanism and the French batch.** Decided: E7 owns
   both before release 1.0, as E7-24 (a message catalogue, M) and E7-25a
   and E7-25b (the batch for the editor and the PWA, L each), after E7-20.
7. **Hit areas and the zoom control on touch.** Decided: release 1.0 fixes
   them, as E7-23.
8. **Saving an export to My Drive.** Decided: after 1.0, unless E3-28's
   resumable package saves have landed and S7's real-Drive check has passed
   by the time E7-22 is done; then E7-16 can go in. Until then the dialog
   downloads, and the maker uploads by hand.
9. **Measuring between two layers and a reference object for align and
   distribute.** Decided: after 1.0, as one optional E7 story written when
   the owner asks for it.
