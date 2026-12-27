<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# E7 stories: Home, swatches, export and proof

Epic E7 is phase 7 of the [universal editor plan](../universal-editor-plan.md),
in release 1.0. It builds the screens of designs U1, U3, U5 and U6, and the
meta bar and page panel of U4, that the earlier epics leave: Home's **New** by type, with the output each type gets;
swatches and spot channels, with one colour picker for every colour field;
the output the editor works towards, shown in the meta bar, and a page panel
for an empty selection; one export dialog for every format, which can also
save to My Drive; and the read-only **Proof** view.
It finishes the copy, so that Studio says "design" and "page" where it means
them, and the user guide and the device guide describe the new screens. The
Pages panel of U2 is E3's (question 1); the Output panel, the Output section
of the inspector and Review's Print tab of U4 and U5 are E6a's (question 3);
and the import notice of U6 is E5's.

E7 is the most user-facing epic. Each story is written for the maker
(decision D2), a maker or small workshop using Studio standalone, and names
the workflow it serves (decision D1): A (a card, flyer or leaflet printed on
an office or home printer, or sent to a print shop as a PDF), B (price tags
from inventory data, n-up on A4 with crop marks), or "labels unchanged" when
its purpose is that today's thermal labels keep working. Stories are in
English (decision D7). Every story gives its English copy, and Appendix C
says what the French batch before release 1.0 takes from E7. Most of the copy comes
from the accepted prototype (`integrations/asset-catalog/single-inspector.html`,
cited below as `prototype:N`), and each new string is marked "(new)".
Accessibility (X4) and the browser set (X1) are acceptance criteria of every
story (shared criteria 3 and 4).

Every claim about the code was checked on 2026-12-27 against mb-studio at
`68cbc74` (`origin/main`), mb-studio-sdk at `16d268b` and mb-printer-sdk at
`d7d1a3b` (the commits mb-studio pins in `.github/studio-sdk-ref` and
`.github/printer-sdk-ref`), and mb-ui at `aec8d62` (`.github/ui-ref`), which
no story changes. The prototype was read at the same mb-studio commit. The
stories of E3, E5 and E6a were read on their open branches:
`docs/e3-stories` at `4737d84` (PR #99, `docs/stories/e3-editor-v6.md`),
`docs/e5-stories` at `bd78211` (PR #98, `docs/stories/e5-registries.md`)
and `docs/e6a-stories` at `2ff42d1` (PR #97, `docs/stories/e6a-outputs.md`,
after its first review). The reviews of the three PRs settled the lines
between the epics on 2026-12-27, and their branches are being revised to
match; Appendix B states each line as settled and names the story on each
side as the branches read on that day.
Where the plan or the prototype disagrees with the code, the stories follow
the code and Appendix D records the difference.

Paths are short where the folder is clear: `model/`, `core/`, `engine/`,
`formats/`, `output/`, `persistence/`, `sources/` and `ui/` are under
`packages/studio-editor/src/`; `App.svelte`, `home/` and `review/` are under
`apps/pwa/src/`. `:N` after a file is a line in the file named last.

E7 comes after E3, E4, E5 and E6a (plan 8). The stories of E3, E5 and E6a
are written but not merged, and their questions are open. E7 names their
story numbers and is written to the recommended answer of each of their
questions; Appendix B lists every line between the epics and says what
moves into E7 if an answer goes the other way. E4's stories are not written
yet (they wait for S2 and S4), so a dependency on E4 names what it
delivers: `Engine.renderPage` (an RGBA page of a profile,
`engine/engine.ts:424`), its PDF and raster backends, spot channels per
profile, and the thermal raster that the print path plans.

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
    change the output it came from (`:351-353`);
  - group 2, decision 3: **Export** in Review opens the same dialog, with
    the records chosen in Review (`:354-356`);
  - group 2, decision 4: cutter outputs are hidden everywhere in 1.0 and
    kept in files (`:357-359`);
  - group 2, decision 5: the proof is its own read-only view, opened from
    **Proof** in the meta bar, and is called Proof everywhere (`:360-365`).
- **One question from 20 December still awaits the user:** whether Review
  for a design without data opens Export directly (`:184-188`). Stage 5 of
  the UI port left Review opening on **Print labels** until it is decided
  (`docs/mb-studio-ui-port-plan.md:87-90`). Question 8 asks it again, with
  E7's answer.
- **The UI port's first six stages are done** (`docs/mb-studio-ui-port-plan.md`):
  Home is the landing page (`home/StudioHome.svelte`), the Assets chooser
  covers graphics, fonts and templates, and Review
  (`review/ReviewView.svelte`) holds the tabs **Print labels**, **Label
  sheet**, **La Poste sheets** and **Export** (`:25-30`).
- **The schema has what the screens need** (mb-studio-sdk `16d268b`,
  `schema/studio-v6.schema.json`; the generated types in
  `model/generated.ts`). A colour is `#RRGGBB`, `#RRGGBBAA` or
  `{ swatch: id }` (`ColorRef`, `generated.ts:54-57`). It is used by
  solid paints, gradient stops and pattern colours (`:22-50`), so by fills,
  strokes and page backgrounds (`:336`, `:407-423`), by a box's face fills
  (`:235`), by barcode and QR colours (`:269`, `:280`) and by a story's
  character style (`:463`). A swatch has a name, an opaque `color`, an
  optional `cmyk` and `lab`, and an optional `spot` with a name, a book and
  a role: ink, cut, white, varnish, foil, score, perforation or engrave
  (`:514-544`). Every swatch reference resolves (rule 2) and spot names are
  unique (rule 9, `schema/studio-v6.md:219-252`). Swatches and paper
  colours are opaque (W4); a page's `paperColor` is a plain hex
  (`generated.ts:340`), so it never takes a swatch. The `outputs`
  description names a `label-sheet` profile for a label sheet (S10,
  `studio-v6.schema.json:30-34`), and `colour.spots` says what `process`
  does (S9, `:800`). A thermal output has a `dpi` and colour space `mono`
  (`:859`), and `raster` applies to `mono` outputs only (`:804-812`). A
  design has at most 200 pages (`:25`), and `display.unit` is `mm`, `cm`,
  `in`, `pt` or `px` (`:16-24`).
- **What the editor has today.** Every colour field is a native
  `<input type="color">`, at 13 places (Appendix D, P13). With nothing
  selected the inspector says "Select an element to inspect it."
  (`ui/components/Inspector.svelte:66-69`), so there is no page panel yet.
  The status bar holds the rendering mode, **SVG editor** or **Thermal
  preview** (`ui/components/LabelEditor.svelte:415-430`), which E3-44
  renames **Design** and **Proof**. Exports are five File menu buttons and
  the same five in Review's Export tab (`App.svelte:657-677`, `:765-789`),
  writing `label.png`, `label.pdf` and `label.svg` (`:394`, `:404`).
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
   desktop and the phone viewport. Home, the export dialog and the Proof
   view are editing, export and system print, which X1 asks of Safari,
   iPadOS and Firefox too, so their specs (E7-01, E7-13, E7-17) also run in
   the `engines` job in Firefox and WebKit: add them to the projects'
   `testMatch` (`playwright.config.ts:42-51`), which today holds only
   `engine-worker.spec.ts`. No E7 screen needs Web Bluetooth, WebUSB or Web
   Serial; a screen that names a printer works without one.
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
   document scroll at 390, 736, 1024 and 1440 px wide, the widths of the UI
   port's checks (`docs/mb-studio-ui-port-plan.md`) and the prototype's.
   Only the light theme of U1 to U6 was reviewed (handoff `:385`), so
   E7-22 adds the owner's review of the dark screenshots.
6. **Release 1.1 stays hidden.** No screen lists or offers a `cut` output,
   the cut file format or the cut proof; a file that has a cut output keeps
   it on save (group 2, decision 4).
7. **D4.** No screen writes a route, device, printer id, account or token
   into the design. A printer model and a media preset are intent and may be
   written (`studio-output-profile.md`, rule 11).
8. **English copy** is as written in the story, or as the review changes it
   (D7). Where the code shows a string through `tr` or `libraryText`
   (`apps/pwa/src/locale.ts:9-17`), the story passes the English as both
   arguments until the French batch (Appendix C).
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
| perf | a timing at 4x CPU throttling in desktop Chromium: the median of at least 5 runs, recorded in the PR, never a required browser test (as in E2) |
| emulator | a print to `mb-printer-emulator`, run by hand on a Linux machine |
| manual | a check on a device or browser that CI does not have, or an owner review |

## Where each screen lives

| Screen | Design | Today | After E7 | Stories |
| --- | --- | --- | --- | --- |
| Home's New | U1 | Blank design, Print shop, Label, Template and Start with data cards (`home/StudioHome.svelte:198-341`) | six design types with their sizes and outputs, a setup page, the Template, Start with data, Open a file and Print shop cards, recent templates | E7-01 to E7-05 |
| Pages panel and strip | U2 | none | E3-32 to E3-35 | E3 (question 1) |
| Swatches, spot channels, colour picker | U3 | 13 native colour inputs | the Swatches panel and editor, one colour picker, dashed special lines on the canvas | E7-06 to E7-10 |
| Output panel, On this device | U4 | none | E6a-07, E6a-12a, E6a-12b | E6a (question 3) |
| Output section of the inspector | U4; plan 7, "Panels that depend on the profile" | none | the active output's settings for its kind | E6a (question 3) |
| Active output, page panel | U4 | the status bar's rendering mode (`LabelEditor.svelte:415-430`) | the output and **Proof** in the meta bar; the page panel for an empty selection, which holds E6a's Output section | E7-11, E7-12 |
| Export dialog | U5 | five buttons in the File menu and in Review's Export tab (`App.svelte:657-677`, `:765-789`) | one dialog, opened from the File menu, the app bar and Review, saving to a download or to My Drive | E7-13 to E7-16 |
| Review's Print tab | U5 | Print labels, Label sheet (`review/ReviewView.svelte:25-30`) | E6a-08, E6a-11 | E6a (question 3) |
| Proof | U6 | the thermal preview on the canvas; E3-44 makes it the status bar's read-only Proof mode | a read-only view for every output kind but cut, with what changes | E7-17 to E7-19 |
| Import notice | U6 | none | E5-23 | E5 |

## Order

```text
Track A, Home (U1)          E3-39 -> E7-01 -> E7-02
                            E7-01 + E6a-03 -> E7-03;  E7-01 + E7-03 + E3-40 -> E7-04
                            E7-01 -> E7-05
Track B, swatches (U3)      E3-22 -> E7-06 -> E7-07 -> E7-09 (also E7-11)
                            E7-06 -> E7-08;  E7-06 -> E7-10
Track C, output in the      E6a-12a + E3-33 -> E7-11 -> E7-12 (also E3-37, E3-34, E5-04)
editor (U4)
Track D, export (U5)        E5-06 + E5-13 + E5-19 -> E7-13 -> E7-14 (also E4's renderPage)
                            E7-13 + E6a-08 -> E7-15;  E7-13 + E3-27 -> E7-16
Track E, proof (U6)         E7-11 + E3-44 + E4's renderPage + E6a-05 -> E7-17 -> E7-18
                            E7-17 + E6a-04a + E6a-11 -> E7-19
Track F, copy and checks    E3-33 -> E7-23 (any time after)
                            E7-01 to E7-19 -> E7-20 -> E7-21
                            E7-01 to E7-20 -> E7-22
```

- **Nothing starts before E3's switch.** Every E7 screen works on the v6
  document of E3-22. The first to start are E7-01 (after E3-39), E7-06
  (after E3-22) and E7-23 (after E3-33).
- **Tracks C to E wait for E4, E5 and E6a.** The meta bar needs E6a-12a's
  Output panel to open; the export dialog needs E5's registry and adapters,
  which need E4's backends; the proof needs E4's `renderPage` and E6a's
  marks and imposition.
- **The copy pass comes after the screens.** E7-20 runs once the screens
  exist, so their new strings are in it, and E7-22 checks the screens with
  the final copy.
- **Three agents.** One way to keep three busy: agent 1 takes track A, then
  E7-20 and E7-21; agent 2 takes track B, then track C and E7-16; agent 3
  takes E7-23 while it waits, then tracks D and E. E7-22 is last.
- **Questions:** E7-01 reads question 4, E7-01 and E7-04 question 5, E7-02
  question 6, E7-11 and E7-17 question 7, E7-15 question 8, E7-16
  question 11, E7-23 question 10, and Appendix C question 9; Appendix B
  lists what moves if questions 1 to 3 go the other way.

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
     default, E3 question 11), and one output:
     - Page: no bleed; a `pdf` output "Home or office print", sRGB, spots
       `process`, no marks (W10; question 5);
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
  5. Under the types, the start cards: **Template** and **Start with data**
     as today (`StudioHome.svelte:311-341`); **Open a file**
     (prototype:15820), which opens through E5's registry with
     `accept('open')` (E5-06) and shows E5-23's notice; and **Print shop**,
     today's country and product list (`:222-255`), which question 4 keeps.
     Home keeps E5-24's drop of a file to open it.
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
  - At 390 × 844 the types fit without document scroll, and every target is
    44 px with a coarse pointer.
- **Test level:** unit, browser, engines.
- **Size:** L.
- **Depends on:** E3-39 (Home creates v6 designs with outputs), E3-40;
  E5-06 and E5-23 for Open a file (until they land, the card opens today's
  file input, `StudioHome.svelte:328-331`); question 4.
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
  - Cards: "Open a file", "PDF, SVG, PowerPoint or an image. See what stays
    editable first."; "Template", "Start with data" and "Print shop" keep
    today's text.
  - Status: "Created {title}." (today's).

### E7-02 Start a label from its size

As a maker with a thermal printer, I want the Label type to offer my
printer's label sizes, so that one click starts a label that prints on it
without asking (U1; group 1, decision 2; D4).

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:**
  1. The Label tray lists the label stock of the printer selected on this
     device: the presets `loadStockGroups` returns for it
     (`output/print/stock.ts:24-41`, called at `App.svelte:621`), at most
     eight, each with its name and size (`stockSize`, `stock.ts:53-56`).
     Opening the tray loads the printer module if it is not loaded yet,
     E5-29's first use, and shows "Loading label sizes…" meanwhile. With no
     printer selected, or when the lookup fails, the tray lists three
     common sizes, 40 × 30, 50 × 30 and 50 × 50 mm (prototype:16184-16188),
     with no printer model (question 6).
  2. One click creates a one-page design of that size with a thermal
     output. From a printer's stock, the output names the printer model and
     the preset (`printer.model`, `media.preset`; rule 11; ids unique per
     model after E6a-02), takes the printer's resolution, and takes
     continuous media when the preset is continuous and the printer
     supports it, as `chooseStock` does today (`StudioHome.svelte:113-128`);
     a round preset gives the page a round trim. Otherwise the output has no
     model and the selected printer's resolution, else 300 dpi
     (`App.svelte:603`). It is named "Thermal {w} × {h} mm, {dpi} dpi"
     (E3-37, E3-39). The design is named "Label", as today
     (`StudioHome.svelte:142`).
  3. The printer is chosen where the design prints (D4). When the size came
     from the selected printer's stock, the design prints on that printer
     without asking: through today's single selected printer, which E3
     keeps (`App.svelte:300-302` selects it), and through E6a-07's binding
     proposal for the printer model once it lands. The status says
     "Created {title} for {printer}.".
  4. "More options" opens E7-04's setup for a label, whose size list holds
     every printer's stock grouped by printer, as today's "Label stock"
     select does (`StudioHome.svelte:259-270`), and a custom size. Today's
     Label card, with its Width, Height, DPI, Shape, Bleed, Safe inset,
     Show cut line and Registration marks (`:256-310`), goes: shape, bleed,
     safe inset and the cut line are Page setup's after E3-37, and the
     continuous roll is the thermal output's.
  5. The stock tests (`tests/browser/home.spec.ts:101-163`: the resolution
     from the printer, stock looked up by printer, any printer's stock when
     none is selected, only what each printer prints) move to the tray and
     the setup.
- **Acceptance criteria:**
  - A size from the M110S stock creates a design whose output names
    `m110s` and the preset, prints in `mb-printer-emulator` without asking
    for a printer, and gives the plan bytes of a label made today from the
    same stock.
  - With no printer selected, the three sizes create designs with no model
    at 300 dpi, which `Engine.validate` accepts.
  - A continuous preset on a printer without continuous media gives a
    label of fixed length, as today (`StudioHome.svelte:124`).
  - Screen readers name each size "{preset name}, {size}"; the tray is a
    group named "Label sizes".
- **Test level:** unit, browser, emulator.
- **Size:** M.
- **Depends on:** E7-01; E6a-02 (unique preset ids); E3-37 (the thermal
  profile and its `printer.model`); E6a-07 for the binding, which the story
  does not wait for; question 6.
- **English copy:**
  - "Output: Thermal label on {printer}, {dpi} dpi. Change it later in
    Output." (prototype); without a printer, "Output: Thermal label,
    {dpi} dpi. Choose the printer when you print." (new).
  - "Loading label sizes…" (new); "Label sizes are unavailable. Enter a
    size in More options." (new).
  - Sizes: the preset's name over "{w} × {h} mm", "{w} mm continuous" or
    "{w} mm wide" (today's `stockSize`); the common sizes "40 × 30 mm",
    "50 × 30 mm", "50 × 50 mm".
  - Output name "Thermal {w} × {h} mm, {dpi} dpi" (E3-37).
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
     profile, and that E3 leaves to E7 (E3-38, Appendix A). E6a-11's "New
     label sheet output" in Review reads the same preferences.
  2. One click creates a design with one page the size of the slot (a label
     sheet prints exactly one page, D5 and U4) and one `label-sheet`
     output: named after the sheet; sRGB, spots `process`; the sheet written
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
     as `display.unit`; **Pages**, 1 to 200 (schema `:25`, E3-32);
     **Bleed** in the unit; and **Output**: "Prints or exports as", a
     select of Thermal label, Label sheet, Page print, PDF and Image, with
     the kind's line. Cut is hidden (D3). For Label sheet a **Sheet** select
     from E7-03's list appears (new), and Pages is fixed at 1 with its hint;
     for Thermal label the size list is E7-02's.
  4. Values convert when the unit changes and are stored in micrometres.
     Width and height go from 1 to 5000 mm (prototype:17120), bleed from 0
     to 10 mm (prototype:17165).
  5. The output is the type's default (E7-01 to E7-03) while the kind is
     the type's; another kind gets that kind's defaults: thermal as E7-02,
     label sheet as E7-03, page print "Office printer" (sRGB, no marks), PDF
     "PDF", image "Image" (sRGB, 300 dpi).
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
  - Every field is 44 px with a coarse pointer, and the page fits at 390 px
    without document scroll.
- **Test level:** unit, browser.
- **Size:** L.
- **Depends on:** E7-01, E7-02, E7-03; E3-40 (units); E3-32 (several pages).
- **English copy** (from the prototype unless noted):
  - Title "New {type}": "New label", "New label sheet", "New page", "New
    card", "New poster", "New design"; "Home".
  - "Choose a size" or "Your page"; "Custom", "Any size"; summary "{n}
    page" or "{n} pages", then " · {w} × {h} {unit}", then " · {bleed}
    {unit} bleed" when there is bleed.
  - Panel "Design setup"; "Setup"; "Name"; "Width"; "Swap width and
    height"; "Height"; "Unit"; "Pages"; "Bleed ({unit})"; "Output";
    "Prints or exports as"; "Sheet" (new); the kinds "Thermal label",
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
     E3-34's Pages panel uses (E4 owns them; E3-34 draws them with
     `formats/svg-export.ts` until E4 deletes it). A template saved as a
     package can show its stored thumbnail instead (E3-28).
- **Acceptance criteria:**
  - Starting from three templates lists them newest first; a sixth drops
    the oldest; a deleted template leaves the list with the message below.
  - The preferences hold keys and names only (a unit test).
  - Each tile is a button named "Start from template {name}".
- **Test level:** unit, browser.
- **Size:** S.
- **Depends on:** E7-01; E4's page thumbnails, or E3-34's until then.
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
- **Depends on:** E3-22 (the v6 editor, after E3-11's paints and E3-12's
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
     picker's "Manage swatches" (E7-08) and the menu item "Swatches…" in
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
    drawer at 390 px.
- **Test level:** browser.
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

### E7-08 One colour picker for every colour field

As a maker, I want every colour field to open the same picker, with the
design's swatches first, so that I paint with a brand colour or a spot
channel instead of retyping a hex (U3).

- **Repository:** mb-studio.
- **Serves:** A, B.
- **Tasks:**
  1. `ui/components/ColourPicker.svelte` (prototype:17288-17342): the
     field's name as its title; "Document swatches" as tiles; "Spot
     channels" as tiles, or "None"; "Other colours": "No {field}" where the
     field may be empty, and six plain colours; **Hex** with the system
     colour picker and **Apply**; **Save as swatch**; the note "On
     {output}: {effect}." (E7-09); "Manage swatches".
  2. Each colour field becomes a button that shows its chip and its value
     and opens the picker (prototype:16728-16731). In the inspector the
     picker replaces the element's sections, and **Go back** returns focus
     to the field's button (prototype:18521-18531); in the tool settings bar
     and in Page setup it opens as a popover on the button. The 13 fields:
     in `ui/inspector/ShapeSection.svelte` the stroke (`:67`), the fill
     (`:123`), the gradient stops (`:173`) and the pattern's foreground and
     background (`:216`, `:225`); in `CodeSection.svelte` the bar and
     module colours (`:32`, `:43`); in `TextSection.svelte` the text colour
     (`:311`); in `ui/components/ToolSettings.svelte` the fills (`:136`,
     `:173`) and the box's face fills (`:150`); in `MediaPanel.svelte`
     (Page setup after E3-37) the paper colour (`:381`) and the background
     (`:390`).
  3. A swatch tile writes `{ swatch: id }`; a plain colour or a hex writes
     the literal. The hex field takes `#RRGGBB` or `#RRGGBBAA` (W4). A
     colour with alpha cannot become a swatch, which is opaque (W4), and
     **Save as swatch** is disabled with the reason. The paper colour is a
     plain hex (`generated.ts:340`): its picker shows no swatches, no spot
     channels and no "None", and keeps today's **White paper**
     (`MediaPanel.svelte:383-388`).
  4. **Save as swatch** adds "Colour {n}" with the colour and applies it as
     a reference, in one undo step (prototype:18554-18563).
  5. A text selection with several colours shows "Mixed", as the text
     colour field does today (`TextSection.svelte:310`); a choice applies to
     the whole selection.
  6. Keyboard: each group of tiles is one tab stop with arrow keys inside;
     Enter applies and keeps focus on the tile; Escape closes the picker and
     returns focus to the field's button.
- **Acceptance criteria:**
  - Each of the 13 fields opens the picker and writes a reference or a
    literal, and the saved design passes `Engine.validate`;
    `tests/browser/inspector-sections.spec.ts`, `group-properties.spec.ts`
    and `text-runs.spec.ts` pass, updated for the buttons.
  - Two shapes painted with a swatch both change when E7-07 changes the
    swatch.
  - `rg 'type="color"' packages/studio-editor/src` finds only the picker
    and the swatch editor.
  - Screen readers name each tile "{name}, global colour" or "{name}, spot
    channel {spot}", with its pressed state, each plain colour "Colour
    {hex}", the empty tile "No {field}", and each field's button "{field}:
    {value}. Change {field}".
- **Test level:** unit, browser.
- **Size:** L.
- **Depends on:** E7-06.
- **English copy** (from the prototype unless noted):
  - Titles: "Fill", "Stroke", "Text colour", and for the other fields
    their names, "Gradient stop {n}", "Pattern foreground", "Pattern
    background", "Bar colour", "Module colour", "{face} face fill",
    "Background" and "Paper colour" (today's labels, spelt "colour" as in
    the prototype, Appendix D, P14).
  - "Document swatches"; "Spot channels", "None"; "Other colours"; "No
    {field}"; "Colour {hex}"; "Hex"; "Pick a colour"; "Apply"; "Save as
    swatch"; "On {output}: {effect}."; "Manage swatches"; "Mixed" (today's
    "(mixed)").
  - "A swatch has no transparency. Remove the last two digits to save it."
    (new).
  - Field button: "{field}: {value}. Change {field}", where {value} is the
    swatch's name, the hex, "None" or "Mixed".
  - History label: "Save as swatch" (new).

### E7-09 Show how each swatch prints on an output

As a maker sending one design to a thermal printer and a print shop, I want
to see what each colour becomes on each output, so that I know before
printing that my copper prints as grey dots and CutContour is left out
(U3).

- **Repository:** mb-studio.
- **Serves:** A, B; labels unchanged.
- **Tasks:**
  1. A function in `core/` that says what a swatch or a plain colour
     becomes on an output, from the output's kind, `colour.space`,
     `colour.spots` and `raster` (after prototype:16674-16690, with S9 and
     the output's dithering):
     - a spot with a special role (cut, white, varnish, foil, score,
       perforation, engrave): "Separate channel {spot}" when `spots` is
       `separate` on a `pdf` or `page-print` output; otherwise "Not
       printed";
     - an ink spot: "Not printed" when `spots` is `omit`; "Spot {spot}" when
       `separate` on a `pdf` or `page-print` output; otherwise as a colour;
     - a colour on a black and white output (thermal, or space `mono`):
       with `threshold` dithering, "Solid black" when its grey level is
       under the threshold and "Not printed" otherwise; with any other
       dithering, "Solid black" above 88 % ink, "Not printed" under 8 %,
       otherwise "Dots, about {n}% black";
     - a colour on a grey output: "Grey, {n}%";
     - otherwise "As on screen".
     The grey level is the one E4's backends use, so that the text and the
     proof agree.
  2. The Swatches panel's "Show how they print on" lists the design's
     outputs except cut ones and starts at the active output (E7-11); each
     row shows its effect. The swatch editor's "On each output" lists every
     such output with the effect, and the colour picker's note gives the
     chosen colour's effect on the active output.
- **Acceptance criteria:**
  - A unit table: the outputs of the leaflet (page print, PDF), price tags
    (label sheet, thermal) and sticker (PDF; its cutter output is never
    listed) fixtures, against a plain colour, a swatch of each role, and
    each `spots` value, give the texts above.
  - A swatch said "Not printed" on the thermal output leaves no dot in
    E7-18's proof of a rectangle filled with it, and one said "Solid black"
    fills the rectangle.
- **Test level:** unit, browser.
- **Size:** M.
- **Depends on:** E7-07, E7-11; E4's colour conversion.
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
Output section, the swatches and the proof all show the output I care about
(U4).

- **Repository:** mb-studio.
- **Serves:** A, B; labels unchanged.
- **Tasks:**
  1. The active output is view state of the open design and is not saved
     (question 7). It starts at the default output (`defaultOutput`, else
     the first output), never a cut one; when that output does not output
     the active page (its `pages`), it is the first output that does. It
     changes when the maker proofs another output (E7-17) or chooses one in
     the Output panel's list, and falls back to that rule when its output
     is deleted.
  2. The meta bar is the canvas footer where E3-33 puts the page
     navigation. Before the navigation it gains the output chip, a button
     with the kind's icon and the output's name, and **Proof**
     (prototype:17519-17522). The chip opens E6a-12a's Output panel with the
     active output selected; **Proof** opens E7-17's view of the active
     output. On phones the chip keeps its icon and a shortened name, and
     its accessible name keeps the whole name.
  3. The resolution in the status bar (`ui/components/StatusBar.svelte:18`)
     is the active output's, and is left out for an output that has none.
  4. The editor exposes the active output to E6a's Output section of the
     inspector, the swatches (E7-09) and the proof (E7-17). Until this
     story lands, E6a's Output section shows the default output.
- **Acceptance criteria:**
  - The price tags fixture opens on "A4 sheet, 4 × 10", its default;
    proofing "M110 40 × 25" makes it the chip's; reopening the design
    starts on the default again.
  - A design whose default output prints page 1 only shows, on page 2, the
    first output that prints page 2.
  - The sticker fixture, which has no default and a cutter output first,
    opens on "Sticker shop PDF".
  - Screen readers name the chip "Output: {name}. Change output" and the
    button "Proof: show the page as this output prints it"; both are 44 px
    with a coarse pointer.
- **Test level:** unit, browser.
- **Size:** M.
- **Depends on:** E6a-12a (the Output panel), E3-33 (the canvas footer);
  question 7.
- **English copy** (from the prototype): the chip "{output name}", named
  "Output: {name}. Change output"; "Proof", named "Proof: show the page as
  this output prints it".

### E7-12 The page panel

As a maker with nothing selected, I want the inspector to show the page
I am on, with ways to its size, its pages, the swatches and placing a file,
so that an empty selection is a starting point and not a dead end (U4,
prototype's page panel).

- **Repository:** mb-studio.
- **Serves:** A, B; labels unchanged.
- **Tasks:**
  1. With nothing selected, Properties shows the page panel instead of
     "Select an element to inspect it." (`ui/components/Inspector.svelte:66-69`;
     prototype:17500-17518): the heading "Page", or "Page {i} of {n}" for a
     design of several pages; a button with the page's size and bleed that
     opens Page setup (E3-37); the place where E6a's Output section of the
     inspector shows the active output (E7-11); and the links "Swatches"
     (E7-07), "Pages" (E3-34's tab) and "Place a file" (E5's place, which
     shows E5-23's notice). With E5-04's registry it is the inspector's
     view for an empty selection.
  2. The Output section itself, its lines for each kind of output, and an
     image's dithering field that follows the output are E6a's (plan 7,
     "Panels that depend on the profile"; Appendix B).
  3. The panel follows the active page and redraws when the page's size or
     bleed changes.
- **Acceptance criteria:**
  - With nothing selected, a three-page design shows "Page 2 of 3" on its
    second page, and the size button opens Page setup on that page.
  - Each link opens its place, and **Go back** from Swatches returns focus
    to the "Swatches" link.
  - Keyboard: Tab reaches the size button, the Output section and the
    links; every control is 44 px with a coarse pointer.
- **Test level:** browser.
- **Size:** M.
- **Depends on:** E7-11; E3-37 (Page setup), E3-34 (Pages tab), E5-04
  (inspector registry); E6a's Output section, which the panel shows when it
  lands.
- **English copy** (from the prototype unless noted):
  - "Page", "Page {i} of {n}".
  - The size button "{w} × {h} {unit}", with " · {bleed} {unit} bleed" when
    there is bleed, named "Page setup: {size}" (new).
  - Links: "Swatches", "Pages", "Place a file".

### E7-13 The export dialog

As a maker, I want one Export dialog where I choose the format, its
options, the pages, records and copies, and the file name, so that every
export works the same way (U5; group 2, decision 2; plan 7, "One export
dialog").

- **Repository:** mb-studio.
- **Serves:** A, B; labels unchanged.
- **Tasks:**
  1. `ui/components/ExportDialog.svelte`, a dialog on `Modal.svelte`
     (`ui/components/Modal.svelte:18-56`: focus moves in, Tab stays inside,
     Escape and the backdrop close, focus returns to the opener), laid out
     as the prototype's (prototype:17835-17918): the title "Export", a
     preview area (E7-14) and the form.
  2. **Format** lists the registry's exporters (`exporters()`,
     `formats/format-adapter.ts:283-284`; E5-06) in their order. In 1.0:
     PDF, PNG, JPEG, WebP where the browser encodes it (E5-14), SVG, Studio
     package and Studio flat file; the cut file is hidden (D3). Under it,
     the format's fidelity badge (Vector, Image or Editable) and its line
     (prototype:17617-17768, which E5's adapters carry).
  3. **Settings from** lists the outputs whose kind suits the format, and
     "This export only": for PDF, the `pdf` and `page-print` outputs; for
     PNG, JPEG and WebP, the `image`, `thermal`, `pdf` and `page-print`
     outputs, so that a print shop PNG takes its bleed as Export print PNG
     does today (`App.svelte:411-421`; Appendix D, P12); none for SVG and the
     Studio formats. It starts at the active output (E7-11) when that suits,
     else the default output, else the first that suits. Choosing an output
     fills the options from it.
  4. "{format} options" draws the adapter's `optionsSchema`
     (`format-adapter.ts:206-207`): a boolean as a check box, and a string
     or integer with an enumeration as a select, each with its title. E7
     writes down that subset of JSON Schema in `format-adapter.ts`, and E5's
     adapters write their schemas in it (Appendix B). Changing an option
     sets **Settings from** to "This export only" and never changes the
     output (group 2, decision 2): the options travel as
     `ExportOptions.settings` with the chosen output's id as `profile`, and
     the adapter applies them to a copy (E5-19).
  5. "What to export", hidden for the Studio formats (U5): **Pages**, "All
     {n}", "This page" or "Range" with a page range field; **Records**, when
     the design has records, "Selected {n}" (the rows chosen in Data, or in
     Review when Review opened the dialog), "This record" or "Range";
     **Copies**, 1 to 99. Every record gives every page (D5, E3-36). Pages,
     records and copies are chosen the same way for every format and stay
     when the format changes (U5).
  6. **File name**: the design's title, at most 70 characters, then the
     extension, with ".zip" when an image or SVG export makes several files
     (E5-13). The total names what is written, with pages, records and
     copies before it when the design has records.
  7. Limits: a range outside the design, or one that does not parse, says
     so and disables **Export**; so do records times copies over 1,000
     (X3, and today's batch limit, `docs/user-guide.md:15`) and an empty
     file name.
  8. **Export {format}** runs the registry's `export` with the document and
     its blobs and downloads the result as E6a-10's download target does
     (`downloadBytes`, `formats/browser-files.ts:38`); E7-16 adds My Drive.
     **Cancel** closes. When the file is written, the dialog closes, focus
     returns to the opener, and the status says what was written.
  9. Until the design closes, the dialog keeps its last format, settings,
     pages, records and copies.
- **Acceptance criteria:**
  - For each 1.0 format and the leaflet fixture, the options shown are the
    adapter's `optionsSchema`, Export writes a file the adapter's tests
    accept, and the file is named "{title}.{ext}".
  - The price tags fixture with 12 records chosen, all pages and 2 copies,
    as PNG, says "1 page × 12 records × 2" and "24 PNG files in a zip".
  - Changing Crop marks from the "Print shop PDF" settings shows "This
    export only", and the saved design's output is unchanged afterwards.
  - The Studio package and the Studio flat file hide What to export.
  - The range "3" on a two-page design shows its message and disables
    Export.
  - Keyboard: the dialog opens with focus on Format; Tab stays in it;
    Escape, Cancel, Close and the backdrop each return focus to the opener.
  - The spec runs in the `engines` job. Every control is 44 px with a coarse
    pointer, and at 390 px the dialog fills the screen, as `Modal.svelte`
    does below 40rem, without horizontal scroll.
- **Test level:** unit, browser, engines.
- **Size:** L.
- **Depends on:** E5-06 (registry), E5-08 (Studio formats), E5-13 (PNG),
  E5-14 (JPEG, WebP), E5-15 (SVG), E5-19 (PDF), and through them E4's
  backends; E3-36 (every record prints every page); E7-11.
- **English copy** (from the prototype unless noted):
  - "Export"; "Close export"; "Format"; badges "Vector", "Image",
    "Editable"; formats "PDF", "PNG", "JPEG", "WebP", "SVG", "Studio
    package", "Studio flat file", with their lines "Every page in one file.
    Prints at exact size.", "One image per page. Several pages download as
    a zip.", "Smaller photos. No transparency.", "Small images for the
    web.", "Editable vector files, one per page.", "The whole design with
    its fonts and images, to open in Studio." and "One JSON file for the
    Sheets add-on and scripts."
  - "Settings from", "This export only" (the "Custom" of group 2, decision
    2); "{format} options".
  - "What to export"; "Pages", "All {n}", "This page", "Range"; "Page
    range", "For example 1-2, 4"; "Use page numbers from 1 to {n}, for
    example 1-2."; "Records", "Selected {n}", "This record", "Range";
    "Record range"; "Use record numbers from 1 to {n}, for example 1-3."
    (new); "Copies", "Fewer copies", "More copies".
  - "File name"; the extension ".{ext}" or ".{ext}.zip".
  - Totals: "{p} pages × {r} records × {c}" (singular "page" and "record"
    for one; " × {c}" only above one copy); "{n} pages in one PDF" or "1
    page in one PDF"; "{n} {format} files in a zip" or "1 {format} file";
    "One file with every page", with " and the data" when the design has
    records.
  - "An export holds at most 1,000 records, copies included." (new).
  - "Cancel"; "Export {format}".
  - Status: "Exported {file name}." (new).

### E7-14 Preview and progress in the export dialog

As a maker, I want to see each exported page before I export, and to follow
and stop a long export, so that a big PDF neither surprises nor blocks me
(U5, X2).

- **Repository:** mb-studio.
- **Serves:** A, B.
- **Tasks:**
  1. The preview (prototype:17835-17918, painted by :17938-17956) draws the chosen page
     as the format and settings will write it: E4's `renderPage` with a copy
     of the output that carries the dialog's settings (colour, grey, or
     black and white with its dithering; bleed; crop marks from E6a-05), a
     thermal output at its resolution with crisp pixels, a transparent PNG
     over a checkerboard, and the current record as the canvas shows it.
     Previous and next move through the exported pages only.
  2. A change of option redraws on a short debounce and cancels the render
     under way (E2-30's cancellation).
  3. An export that takes more than a second shows its progress, "Exporting
     page {i} of {n}" with a bar, and **Stop export**. The progress and the
     cancellation come from the engine through the adapter, as E5-19 keeps
     `exportBatchPdf`'s (`output/print/batch-pdf.ts:16-26`). Stopping writes
     nothing and keeps the dialog open.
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
- **Depends on:** E7-13; E4's `renderPage` and export progress; E6a-05.
- **English copy:** "Preview"; "Preview of page {n} as {format}";
  "Previous page in export"; "Next page in export"; "Page {n} · {i} of {k}
  exported" (prototype); "Exporting page {i} of {n}" (new); "Stop export"
  (new); "Export stopped. Nothing was written." (new).

### E7-15 Open the export dialog from the File menu, the app bar and Review

As a maker, I want Export to open the same dialog wherever I start it, so
that the old export buttons are gone for good (U5; group 2, decision 3).

- **Repository:** mb-studio.
- **Serves:** A, B; labels unchanged.
- **Tasks:**
  1. The File menu's five export buttons (`App.svelte:657-659`,
     `:666-677`) and the working copy's "Export JSON with records" (`:645`)
     become one "Export…", which opens the dialog. The menu's preview entry,
     which E3-44 calls Proof, opens E7-17's Proof view.
  2. Review's Export tab (`review/ReviewView.svelte:25-30`; its panel at
     `App.svelte:765-789`) becomes an **Export** button beside the tabs,
     which opens the dialog with the records chosen in Review
     (prototype:18049; group 2, decision 3). Review's tabs are then those
     E6a leaves: Print and La Poste sheets.
  3. The app bar (question 8): a design without records whose default
     output is not thermal shows **Export** as its primary action
     (prototype:13480-13486), which opens the dialog; Print stays in the
     Print menu and in Review. A design with records keeps **Print**, which
     opens Review, and so does a thermal label without records, which
     prints as it is (handoff `:184-188`). With "no" to question 8, this
     task is dropped.
  4. Remove what the dialog replaces: `exportJson`, `exportFile`,
     `exportSvgFile` and `exportPrintImage` (`App.svelte:307-319`,
     `:388-421`), their status lines, and the file names `label.png`,
     `label.pdf` and `label.svg` (`:394`, `:404`). E5-13 and E5-19 route
     them through the adapters first; this story removes the buttons.
  5. The specs that drove the buttons drive the dialog:
     `tests/browser/editor.spec.ts:140` (continuous PNG and PDF exports),
     `downloads.spec.ts`, and `print-shop.spec.ts:99` and `:121`.
- **Acceptance criteria:**
  - Each place opens the same dialog, and closing it returns focus there.
  - From Review with 3 of 12 records chosen, Records starts on "Selected
    3".
  - A print shop product's PNG at 300 dpi with **Settings from** on its
    print shop output is today's print PNG: 300 DPI, colour, the bleed
    filled (`print-shop.spec.ts:99`).
  - A thermal label's PNG from its thermal output has the pixels of today's
    Export PNG (E5-13's recorded PNG).
  - Nothing calls the removed functions, and `npm run check` passes.
  - With question 8 answered yes: the leaflet without records shows Export
    in the app bar, the price tags fixture with records and the thermal
    label fixture show Print.
- **Test level:** browser.
- **Size:** M.
- **Depends on:** E7-13; E6a-08 (Review's Print tab); E5-13, E5-19;
  question 8.
- **English copy:** File menu "Export…" (new); Review's "Export", a button
  that opens a dialog (prototype); the app bar's "Export" (prototype).

### E7-16 Save an export in My Drive

As a maker who keeps files in Google Drive, I want the export dialog to save
the file in a Drive folder, so that a PDF for the print shop lands where I
share it without a download and an upload (plan 3.7, "download or Drive
save").

- **Repository:** mb-studio.
- **Serves:** A.
- **Tasks:**
  1. The export dialog takes destinations from its host: the editor package
     knows only the download, and the PWA adds **My Drive** when Drive is
     connected (`apps/pwa/src/integrations/google-drive/`), as it adds its
     file menu items through integration parts (`App.svelte:544-546`).
     Without Drive the dialog shows no choice.
  2. **Save to**: "Download" or "My Drive". My Drive saves in the folder of
     the design's Drive file, else the library's root folder
     (`integrations/google-drive/folders.ts:17-22`), with **Choose folder**
     opening Drive's folder picker (`google.ts:133`). The upload is today's
     (`storage.ts:160-191`, multipart up to 5 MB and resumable above) with
     the `drive.file` scope the app already asks for (`google.ts:5`).
  3. When the file is saved, the status says so and offers "Open in Drive"
     (`driveUrl`, `storage.ts:68`). A Drive error keeps the dialog open
     with the error and the export, so the maker can download instead.
- **Acceptance criteria:**
  - With the mock Drive of the browser suite (`tests/browser/mock-drive.ts`),
    a PDF of 6 MB is saved with a resumable upload into the design's folder,
    and a PNG zip into a chosen folder.
  - Without Drive, the dialog has no **Save to**; a failed upload keeps the
    dialog open with "Download" chosen.
  - No new OAuth scope is asked for.
- **Test level:** unit, browser.
- **Size:** M.
- **Depends on:** E7-13; E3-27 (Studio files in Drive).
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
     document menu, "Proof", the design's name and **Back to design**; the
     stage with the proof of the active page; under it the output's kind
     (with its resolution for thermal) and the page navigation; and a side
     panel "Proof" with **Output** (every output but cut ones), "What
     changes" and the read-only hint.
  2. It opens from the meta bar's **Proof** (E7-11), from the Output
     panel's **Proof** for one output (E6a-12a hides that button until this
     story; prototype:17357) and from the File menu's Proof entry (E7-15).
     E3-44's Proof mode in the status bar stays: it shows the default
     output's proof on the canvas, read-only, and this view adds the choice
     of output, "What changes", the print detail and the whole sheet. Both
     draw through the same code, so they never disagree (decision 5;
     Appendix B). Choosing an output in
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
     the page (kept separate or not printed), each ink spot left out, crop
     marks, bleed; or that nothing changes; or, for a page the output skips,
     which pages it prints.
  5. `ProofPreview.svelte` keeps preparing the document for the canvas (the
     measured length of a continuous label, warnings and errors,
     `ui/canvas/ProofPreview.svelte:1-9`) for E3-44's Proof mode, and this
     view reuses its result for the default output.
- **Acceptance criteria:**
  - The leaflet's "Print shop PDF": the proof shows the page with its 3 mm
    bleed and crop marks outside it, and lists "Crop marks added outside the
    page." and "Bleed of 3 mm included."; its "Office printer" lists
    "Nothing: this output matches the page."
  - A design with an output for page 1 only shows the skip line on page 2
    and lists "This output prints page 1 only."
  - Keyboard: Proof opens with focus on its heading; Tab reaches Output, the
    navigation and Back to design; Escape returns focus to the meta bar's
    Proof; Delete and Ctrl+Z change nothing.
  - The stage is an image named "Proof of page {n} on {output}"; at 390 px
    the panel stacks under the stage without horizontal scroll.
  - The spec runs in the `engines` job.
- **Test level:** browser, engines.
- **Size:** L.
- **Depends on:** E7-11; E3-44 (the Proof mode and its texts); E4's
  `renderPage`; E6a-05; E6a-12a.
- **English copy** (from the prototype unless noted):
  - Bar: "Document menu", "Proof", "Back to design".
  - Panel: "Proof"; "Output"; "What changes"; "The proof is read-only.
    Editing returns to the design."
  - Stage: "Proof of page {n} on {output}"; "{output} does not output this
    page."
  - Changes: "Colours become black dots at {dpi} dpi, {dithering}
    dithering.", with {dithering} "automatic", "ordered", "threshold {n}",
    "error diffusion" or "Atkinson"; "Colours print as grey."; "{spot}:
    kept as a separate channel."; "{spot}: not printed."; "Crop marks added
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
  2. "Print detail" (prototype:17575, painted by :17583-17612): the dots under the
     pointer, or at the middle of the page when the pointer is elsewhere,
     about four times larger. It is an image and needs no interaction.
  3. Without a printer model in the output and without a printer for it on
     this device, the head cannot be fitted: the stage says so in E3-44's
     words and offers **Choose printer**, which opens the Output panel's "On
     this device" (E6a-07).
  4. The preparation's warning and error (`previewWarning`, `previewError`,
     `ui/canvas/Canvas.svelte:205-221`) show in the proof's panel too.
- **Acceptance criteria:**
  - The proof's pixels equal the packed page the print path plans for the
    same page and record, for the label and price tags fixtures (a browser
    test against the engine's print raster).
  - `mb-printer-emulator` prints the dots the proof showed (by hand, one
    label).
  - The detail is an image named "Magnified printer dots".
- **Test level:** browser, emulator.
- **Size:** M.
- **Depends on:** E7-17; E4's thermal raster; E6a-07.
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
  - With 50 records chosen, the proof shows the first sheet of 40 and says
    how many sheets there are.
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
     criterion 1).
  2. The menus, which E5-24 leaves to E7: the **Label** menu
     (`ui/components/EditorMenus.svelte:146-151`) becomes **Design**, with
     Page setup… (E3-37), Outputs… (E6a-12a), Swatches… (E7-07), Data…,
     Assets… and Library…; the Print menu's "{Print} current label via
     {route}" (`App.svelte:700`) becomes "{Print} this design via {route}";
     the workspace switch's "Review {n} labels" (`:568`) keeps "labels" when
     the default output is thermal or a label sheet, and says "Review {n}
     copies" otherwise.
  3. The strings found on `68cbc74` (Appendix C lists each with its
     replacement): `ui/canvas/Viewport.svelte:134`, `:140`, `:156`;
     `ui/inspector/TextSection.svelte:306`, `:364`, `:373`, `:389`;
     `ui/components/MediaPanel.svelte:383`, `:392`;
     `ui/components/DataSheet.svelte:170`; `StatusBar.svelte:17`, `:27`;
     `App.svelte:629`; `ui/data/DataView.svelte:313`, `:433`;
     `ui/components/LibraryPanel.svelte:57`; `AssetPanel.svelte:469`,
     `:472`; `ui/data/DataMapping.svelte:119`, `:144`, `:178`;
     `ui/components/DataPanel.svelte:147`, `:205`, `:213`;
     `SelectionBar.svelte:147`. Screens that E6a-13 retires
     (`SheetPanel.svelte`) are left alone.
  4. Field labels say "colour", as the prototype and the guides do: "Fill
     color", "Stroke color", "Text color", "Bar color", "Module color" and
     "Paper color" become "colour" (Appendix D, P14).
  5. An inventory, `rg -n -i '\blabels?\b'` over both folders, goes in the
     PR: every remaining hit with the reason it stays (a thermal label,
     stock, a sheet, an HTML `<label>`, or code).
- **Acceptance criteria:**
  - The PR's inventory accounts for every hit, and the review accepts it.
  - The browser specs that find controls by these names are updated in the
    same PR, and changed visual baselines with them.
  - No string of a Google Sheets page changes.
- **Test level:** browser, manual (review of the inventory).
- **Size:** M.
- **Depends on:** E7-01 to E7-19; E5-24.
- **English copy:** the replacements in Appendix C; menu "Design" (new);
  "{Print} this design via {route}" (new); "Review {n} copies" (new).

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
     sheet types (E6a-13 rewrites their output parts); "label" for the
     design becomes "design", as in E7-20.
  2. `docs/device-guide.md`: "**Label → Media & zones → Shape →
     rectangle**" (`:9`) becomes Page setup's path (E3-37), and "the design"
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
     editor, the colour picker, the page panel, the export dialog and the
     Proof view, on the touch viewports. The list (`:8-51`) gains 390 × 844
     and 1024 × 768, the prototype's sizes.
  2. `tests/browser/theme.spec.ts:117`: the contrast test visits the same
     screens in light and dark.
  3. `tests/browser/visual.spec.ts`: baselines of Home with a tray, the
     setup page, the Swatches panel, the export dialog and the Proof view, in
     both themes, at 1440 × 900 and 390 × 844.
  4. The `engines` job runs the Home, export and Proof specs (shared
     criterion 3) and is green in Firefox and WebKit.
  5. The owner reviews the dark screenshots of the new screens, which the
     design review did not see (handoff `:385`), and the plan's handoff line
     records it.
  6. By hand, on Safari for iPadOS and Chrome for Android: create a Card,
     export a PDF, open Proof. These three steps join the owner's device
     checklist of E6a-01.
  7. The handoff's open line "On phones the Review bar hides the design
     name, as the existing Review does" (`:386-387`) does not match the
     code: today's Review bar wraps and keeps the name
     (`review/ReviewView.svelte:65`, `:109-118`, `:131-135`, with no rule
     that hides it). The code stays, and the line is closed in the handoff
     (Appendix D, P19).
- **Acceptance criteria:** the extended checks pass in CI; the baselines are
  committed; the owner's review and the device steps are recorded.
- **Test level:** browser, engines, manual.
- **Size:** M.
- **Depends on:** E7-01 to E7-20.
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
- **Depends on:** E3-33 (the canvas with pages); question 10.
- **English copy:** none.

## Summary

| Story | Title | Repository | Size | Depends on |
| --- | --- | --- | --- | --- |
| E7-01 | Choose a design type and a size on Home | mb-studio | L | E3, E5 (Open a file) |
| E7-02 | Start a label from its size | mb-studio | M | E7-01, E3, E5-29, E6a-02 |
| E7-03 | Start a label sheet from the sheet catalogue | mb-studio | M | E7-01, E6a-03 |
| E7-04 | Set up a new design | mb-studio | L | E7-01 to E7-03, E3 |
| E7-05 | Start again from a recent template | mb-studio | S | E7-01, E4 (thumbnails) |
| E7-06 | Keep swatches in the design: add, change and delete | mb-studio | M | E3 |
| E7-07 | The Swatches panel and the swatch editor | mb-studio | L | E7-06 |
| E7-08 | One colour picker for every colour field | mb-studio | L | E7-06 |
| E7-09 | Show how each swatch prints on an output | mb-studio | M | E7-07, E7-11, E4 |
| E7-10 | Draw cut, score and perforation lines dashed | mb-studio | S | E7-06 |
| E7-11 | Show the active output in the meta bar | mb-studio | M | E3-33, E6a-12a |
| E7-12 | The page panel | mb-studio | M | E7-11, E3, E5-04, E6a (Output section) |
| E7-13 | The export dialog | mb-studio | L | E7-11, E3-36, E5, E4 |
| E7-14 | Preview and progress in the export dialog | mb-studio | M | E7-13, E4, E6a-05 |
| E7-15 | Open the export dialog from the File menu, the app bar and Review | mb-studio | M | E7-13, E5, E6a-08 |
| E7-16 | Save an export in My Drive | mb-studio | M | E7-13, E3-27 |
| E7-17 | The Proof view | mb-studio | L | E7-11, E3-44, E4, E6a-05, E6a-12a |
| E7-18 | Proof a thermal output at printer resolution | mb-studio | M | E7-17, E4, E6a-07 |
| E7-19 | Proof a label sheet output | mb-studio | M | E7-17, E6a-04a, E6a-05, E6a-11 |
| E7-20 | Say "design" and "page" where Studio means them | mb-studio | M | E7-01 to E7-19, E5-24 |
| E7-21 | Update the user guide and the device guide | mb-studio | M | E7-20 |
| E7-22 | Check the new screens in every viewport, theme and browser | mb-studio | M | E7-01 to E7-20 |
| E7-23 | Reach small objects and the zoom controls by touch | mb-studio | M | E3-33 |

| Size | Stories | Count |
| --- | --- | --- |
| S | E7-05, E7-10 | 2 |
| M | E7-02, E7-03, E7-06, E7-09, E7-11, E7-12, E7-14, E7-15, E7-16, E7-18, E7-19, E7-20, E7-21, E7-22, E7-23 | 15 |
| L | E7-01, E7-04, E7-07, E7-08, E7-13, E7-17 | 6 |

That is 23 stories, about 29 to 50 developer days, counted as in E0 to E2 (S
as one day, M as one to two, L as two to three). Every story is in mb-studio;
none changes an SDK. Once E3, E4, E5 and E6a have landed, the longest chain
is E7-01, E7-03, E7-04, E7-20 and E7-22 (2 L and 3 M), about 7 to 12 days.
Tracks B (swatches, 2 M, 2 L and 1 S, about 7 to 12 days) and D (export,
1 L and 3 M, about 5 to 9 days) fit beside it with three agents. Track B and
E7-23 can start as soon as E3's switch lands, before E4, E5 and E6a finish.

## Appendix A: deferrals to E7, and where each went

Every line of the plan, its handoff, the E0, E1 and E2 stories, the SDK
documents and the E3, E5 and E6a stories that leaves work to E7, phase 7 or
U1 to U6:

| Source | What it leaves | Where it went |
| --- | --- | --- |
| Plan 7, "Home" (`universal-editor-plan.md:971-973`); U1 (`:1184`) | New by type, sizes, default outputs, recent templates | E7-01 to E7-05 |
| Plan 7, "Pages panel" (`:974-979`); U2 (`:1185`, "E3, E7") | the Pages panel and strip | E3-32 to E3-35 (question 1); E7 uses them in E7-04, E7-05 and E7-12 |
| Plan 7, "Panels that depend on the profile" (`:980-984`); plan 3.5 (`:473-474`) | output sections in the inspector, dithering for every black and white output | E6a's Output section of the inspector (question 3); E7-11 gives it the active output and E7-12 a place |
| Plan 7, "Swatches panel" (`:985`); U3 (`:1186`) | swatches and spot channels | E7-06 to E7-10 |
| Plan 7, "One export dialog" (`:986-988`); U5 (`:1188`) | one dialog from the registry with `optionsSchema` and a preview | E7-13 to E7-15 |
| Plan 7, "Copy" (`:989-990`) | "design" and "page"; the user guide and the device guide | E7-20, E7-21 |
| Plan 7, "Batches" (`:991-995`) | every record gives every page, in every output | E3-36 and E6a-04a; E7-13 chooses pages, records and copies the same way for every format |
| Plan 4.3, "Proof" (`:582-585`); U6 (`:1189`) | the read-only Proof view from the meta bar | E7-17 to E7-19, beside E3-44's Proof mode |
| Plan 3.7, "download or Drive save" (`:513`) | saving an export to Drive | E7-16 (question 11); E6a leaves it to E7 (`e6a-outputs.md:237`, `:1342`, `:1403`) |
| Plan 6, "`sheet` preferences become the defaults Home offers for a `label-sheet` profile (E7)" (`:906-907`); `output/output-binding.ts:28-29` | the label sheet defaults | E7-03 reads and writes them; E6a-11 reads them for "New label sheet output" |
| Handoff 2026-12-21, "E7 builds the screens" (`universal-editor-plan.md:1628`) | the screens of S9 and S10 | E7-03 (S10), E7-09 (S9) |
| Handoff 2026-12-21 (E1-06), "a sheet preset catalogue (E7, E6a)" (`:1662`); E1 stories (`e1-v6-schema.md:1300`) | one catalogue | E6a-03; E7-03 offers it |
| E1 stories, `sheet` to Home (`e1-v6-schema.md:510`) | as plan 6 | E7-03 |
| `studio-output-profile.md:64`, one page per label sheet "is the editor's to keep (E6a, E7)" | the one-page rule | E6a-12b and E6a-04a; E7-03 creates one page and E7-04 offers no page count for a label sheet |
| `studio-output-profile.md:76`, the catalogue "for E6a and E7 to decide" | the catalogue | E6a-03 |
| Redesign handoff, group 1 decision 2, "E7 replaces Label setup" (`mb-studio-redesign-handoff.md:264-270`) | Label sizes instead of Label setup | E7-02 |
| Redesign handoff, open question of 20 December (`:184-188`); UI port stage 5 (`mb-studio-ui-port-plan.md:87-90`) | Review without data opens Export | E7-15 (question 8) |
| Redesign handoff, still open (`:384-389`) | dark theme review; Review bar on phones; hit areas and zoom buttons under 44 px | E7-22 (dark review, the Review bar line closed against the code, Appendix D, P19); E7-23 (question 10) |
| UI port stage 6, "a reference object for align and distribute stay in the prototype for a later pass" (`mb-studio-ui-port-plan.md:93-98`) | measuring between layers, align to a reference object | not E7: the UI port's later pass, which no epic names yet |
| E3-37, "Renaming, choosing and creating other profiles is U4 (E6a, E7)" (`e3-editor-v6.md:1794-1798`) | choosing profiles | E6a-12a and E6a-12b; E7-11 chooses the active output |
| E3-38, "`sheet` stays as it is until E7" (`:1846`); E3 Appendix A (`:2260`) | the sheet defaults | E7-03 |
| E3-39, crop marks for print shop designs "come with U1's types in E7" (`:1880`) | marks on Card and Poster | E7-01; print shop products keep none (question 4) |
| E3-39, "Home has no label sheet entry until U1 (E7)" (`:1887`); E3 Appendix A (`:2267`) | a `label-sheet` output from Home | E7-03 |
| E3-44, "The Proof view of U6 is E7's" (`:2016`) | the Proof view | E7-17 to E7-19 |
| E3 Appendix A, "swatches UI in E7" (`:2313`) | swatches | E7-06 to E7-10 |
| E5, `optionsSchema` "which E7's export dialog draws" (`e5-registries.md:191-193`); E5-13 task 5 (`:700-701`) | the dialog; until then the File menu routes through adapters | E7-13; E7-15 removes the buttons |
| E5-04, the output profile's sections "are E7's" (`:333`) | as plan 3.5 | E6a's Output section (settled on 2026-12-27; E5's branch is being revised) |
| E5-24, "E7 renames the menus" (`:1177`) | menu labels | E7-20 |
| E5 Appendix A, "The proof preview, U6's other half, is E7's" (`:1542`) | the proof | E7-17 to E7-19 |
| E6a, "its meta bar and page panel parts are E7's" (`e6a-outputs.md:12`), Appendix C rows (`:1400-1403`), question 1 (`:1454-1466`) | export dialog, Home's New, `sheet` defaults, Proof, meta bar, page panel sections, Drive export | E7-13 to E7-16, E7-01 to E7-04, E7-03, E7-17 to E7-19, E7-11, E7-12; the page panel sections are now E6a's Output section (Appendix B) |
| E6a-08, "Export until E7's dialog" (`:855-857`) | Review's Export tab | E7-15 |
| E6a-12a, "'Proof' belongs to E7 and stays hidden until then" (`:1138-1139`) | the Output panel's Proof entry | E7-17 |
| E6a-13, `SheetPreferencesV1` stays "as the defaults for a new label sheet output (E7, plan 6)" (`:1259-1260`) | the sheet defaults | E7-03 |
| E3, E4 to be written | `measureText`, page thumbnails through `renderPage`, the 100-page PDF in 30 s (X2) | E4 (settled on 2026-12-27); E7-05 shows the thumbnails and E7-14 the progress |
| Cut outputs, the cut file and the cut proof | release 1.1 | E6b and E5-28; E7 hides them (shared criterion 6) |

## Appendix B: lines with E3, E5 and E6a

The reviews of PRs #97, #98 and #99 settled these lines on 2026-12-27. The
branches E7 read (`4737d84`, `bd78211`, `2ff42d1`) were written before that
and are being revised; where a branch still reads otherwise, the row says
so. "If not" says what moves into E7 if the owner answers the other way.

| Line | Owner | E7's side | As the branch read | If not |
| --- | --- | --- | --- | --- |
| Pages panel on desktop and tablet, strip on phones, drag by touch (U2) | E3: E3-32 to E3-35, pending E3 question 3 | E7-04 sets the page count, E7-05 shows thumbnails, E7-12 links to the Pages tab | E3 builds it (E3 question 3, recommended) | E3-34 (L) and E3-35 (M) become E7 stories after E3-33, before E7-12; question 1 |
| Proof mode in the status bar, read-only, default output (U6, group 2 decision 5) | E3: E3-44, E3 question 10 | E7-17 to E7-19 build the Proof view beside it, drawing through the same code | as settled | E3-44's rename (S) becomes a task of E7-17; question 2 |
| Proof view, its output choice and "What changes"; the Output panel's Proof entry; the File menu's Proof | E7 | E7-17 to E7-19, E7-15 | E6a-12a hides "Proof" until E7 (`:1138-1139`) | none |
| Output panel: list, default, delete, On this device, new and edit form (U4) | E6a: E6a-07, E6a-12a, E6a-12b; E6a question 1 | E7-11's chip opens it; E7-17 enables its Proof | as settled | E6a-12a and E6a-12b move into E7; question 3 |
| Output section of the inspector: the active output's settings by kind (plan 7, "Panels that depend on the profile"; plan 3.5) | E6a | E7-11 gives it the active output, E7-12 shows it in the page panel | E6a's branch calls them "page panel sections" and gives them to E7 (`e6a-outputs.md:12`, `:1146-1147`, `:1454-1466`); E5-04 says "E7's" (`e5-registries.md:333`); both are being revised | E7-12 grows to L with the lines for each kind; question 3 |
| An image's dithering field that follows the output (group 2 decision 1; today "Thermal rendering", `ui/inspector/ImageSection.svelte:49-71`) | E6a, with the Output section (assumed) | none | not named on any branch | a task of E7-12 (the field reads "Dithering" with "As the output ({dithering})"); question 3 |
| Review's Print tab and its targets (U5's print half) | E6a: E6a-08, E6a-11 | E7-15 replaces the Export tab with an Export button | E6a-08 keeps the Export tab until E7 (`:855-857`) | none |
| Export dialog, its preview and progress, the File menu and app bar entries (U5's export half) | E7: E7-13 to E7-15 | | as settled | |
| Adapters, their `optionsSchema` and export behaviour | E5: E5-06, E5-08, E5-13, E5-14, E5-15, E5-19 | E7-13 writes down the subset of JSON Schema the dialog draws (booleans, enumerations, with titles), and E5's adapters write their schemas in it | E5 declares `optionsSchema` for E7 to draw (`:191-193`) | an adapter that needs more (a number range, say) adds it to E7-13's subset in its own story |
| Saving an export to Drive (plan 3.7) | E7: E7-16 | | E6a leaves it to E7 (`:237`, `:1342`, `:1403`) | after 1.0, if question 11 says so |
| Import fidelity notice (U6's other half) | E5: E5-23 | E7-01's Open a file and E7-12's Place a file show it | E5-23 builds `ImportNotice.svelte` (checked on `bd78211`) | if E5's revised branch drops it, E7 takes it as one M story before E7-01 |
| Menus and their labels | E7: E7-20 | | E5-24 keeps today's labels, "E7 renames the menus" (`:1177`) | none |
| Bindings and "On this device" | E6a: E6a-07, E6a question 5 | E7-02 creates designs that name `printer.model`; E7-18's Choose printer opens On this device | E3's branch still stores bindings in E3-38 (E3 question 4); settled: E3 keeps today's single selected printer and writes `printer.model` into thermal profiles as intent | none for E7: E7-02 works with either, through the selected printer |
| Label sheet outputs: who creates them | E3 none (E3-39 task 4); E6a from the Output panel (E6a-12b) and Review (E6a-11); E7 from Home | E7-03 | as settled | none |
| The `sheet` preferences as label sheet defaults | E7 (plan 6), read by E6a-11 too | E7-03 reads and writes them | E3-38 leaves them to E7 (`:1846`); E6a-13 keeps `SheetPreferencesV1` (`:1259-1260`) | none |
| Sheet catalogue, and grid or preset id in the output | E6a: E6a-03, E6a question 4 | E7-03 offers the catalogue and writes what question 4 decides | recommended: the grid | E7-03 writes `preset` instead; no size change |
| One page per label sheet | E6a: E6a-04a (`sheet.one_page`), E6a-12b | E7-03 makes one page; E7-04 offers no page count for a label sheet | as settled | none |
| Marks on print shop outputs | E3-39 names "Print shop PDF" without crop marks for print shop products; E7 sets Card and Poster's | E7-01 writes crop marks and bleed for Card and Poster | as settled | question 4 asks whether print shop products get them too |
| The document unit and its default | E3: E3-40, E3 question 11 | E7-04 offers the unit | millimetres for every new design | E7-04 starts in inches in the United States and Canada; no size change |
| Unique media preset ids | E6a: E6a-02 | E7-02 writes `media.preset` | as settled | none |
| The printer module's first use | E5: E5-29 | E7-02's tray loads it | as settled | none |
| The default output rule | E6a: E6a-07 | E7-11's active output starts from it | `defaultOutput` when Studio shows it, else the first it shows | none |
| Marks and imposition in previews | E6a: E6a-05, E6a-04a, E6a-11 | E7-14, E7-17 and E7-19 show them | as settled | none |
| `measureText`, page thumbnails through `renderPage`, the 100-page PDF in 30 s | E4 | E7-05 shows thumbnails; E7-14 shows progress and stop | E4's stories are not written | none |

## Appendix C: E7 and the French batch

Every screen E7 changes is in English today: Home, the inspector, the
status bar, the File and Print menus and Review hold no French string and no
`tr` call (checked on `68cbc74`). So E7 replaces no French string. The
French batch before release 1.0 (question 9) takes every string in the
"English copy" of E7-01 to E7-19 as it is merged, and the replacements of
E7-20 below, which change wording a translator may already have seen in
English:

| Where (`68cbc74`) | Today | After E7-20 |
| --- | --- | --- |
| `ui/canvas/Viewport.svelte:134` | "Label canvas" | "Page canvas" |
| `Viewport.svelte:140`, `:156` | "Drag onto the label to add a horizontal guide" (and vertical) | "Drag onto the page to add a horizontal guide" (and vertical) |
| `ui/inspector/TextSection.svelte:306` | "{size} mm on the label" | "{size} {unit} on the page" |
| `TextSection.svelte:364`, `:373` | "… when the label has or can embed one …" | "… when the design has or can embed one …" |
| `TextSection.svelte:389` | "… so a label can embed one" | "… so a design can embed one" |
| `ui/components/MediaPanel.svelte:383` | "The colour of the label stock: shown on the canvas, never printed" | "The colour of the paper: shown on the canvas, never printed" (in Page setup after E3-37) |
| `MediaPanel.svelte:392` | "Ink printed under everything on the label" | "Ink printed under everything on the page" |
| `ui/components/DataSheet.svelte:170` | "Preview this record on the label" | "Preview this record on the page" |
| `ui/components/StatusBar.svelte:17` | "Label media" | "Page and output" |
| `StatusBar.svelte:27` | "Pointer position on the label" | "Pointer position on the page" |
| `App.svelte:568` | "Review {n} labels" | kept for thermal and label sheet outputs; else "Review {n} copies" |
| `App.svelte:629` | "Label workflow" | "Design workflow" |
| `App.svelte:700` | "{Print} current label via {route}" | "{Print} this design via {route}" |
| `ui/data/DataView.svelte:313` | "… then match them to your label." | "… then match them to your design." |
| `DataView.svelte:433`; `ui/components/LibraryPanel.svelte:57` | "New label" | "New design" |
| `ui/components/AssetPanel.svelte:469` | "… or drag it onto the label." | "… or drag it onto the page." |
| `AssetPanel.svelte:472` | "Embedded into the label, so it prints anywhere" | "Embedded into the design, so it prints anywhere" |
| `ui/data/DataMapping.svelte:119`, `:144`, `:178` | "Map label fields", "Labels per row", "Label preview" | "Map design fields", "Copies per row", "Design preview" |
| `ui/components/DataPanel.svelte:147`, `:205`, `:213` | "… beside the label.", "… each row becomes one label.", "Start from this label's fields" | "… beside the design.", "… each row becomes one copy of the design.", "Start from this design's fields" |
| `ui/components/SelectionBar.svelte:147` | zone option "Label" | "Page" |
| `ui/components/EditorMenus.svelte:146-151` | menu **Label**, "Media & zones…" | menu **Design**, "Page setup…" (E3-37), "Outputs…", "Swatches…" |
| colour fields (Appendix D, P14) | "Fill color", "Stroke color", "Text color", "Bar color", "Module color", "Paper color" | "… colour" |

## Appendix D: where the plan and the prototype disagree with the code

The stories follow the code, or a decision taken after the prototype, in
each case.

- **P1. Print shop products on Home.** The prototype's Home has no print
  shop card (prototype:15810-15827). The code added one after the review,
  with VistaPrint products by country (`core/print-products.ts`, commit
  `9107cf4` of 2026-12-24; `home/StudioHome.svelte:222-255`). E7-01 keeps
  it as a start card (question 4).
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
  prototype's name (question 5).
- **P4. A label's output.** The prototype's label output is "M110S
  thermal" at 203 dpi with model `m110s` and density 8, whatever printer is
  chosen (prototype:16262-16276). The code takes the selected printer's
  resolution, else 300 dpi (`App.svelte:603`), and E3-37 and E3-39 name
  thermal outputs "Thermal {w} × {h} mm, {dpi} dpi". E7-02 follows the code
  and E3, and writes no density, which stays with the printer until a model
  is named (E6a-12b).
- **P5. Label sizes.** The prototype's Label type lists three fixed sizes
  (prototype:16184-16188); the code lists the selected printer's stock
  (`output/print/stock.ts:24-41`). E7-02 lists the stock and falls back to
  the prototype's sizes (question 6).
- **P6. Label sheet presets.** The prototype's tray names Avery sheets and
  their ids, with the line "Avery and other sheets"
  (prototype:16190-16197). The code's catalogue is generic: three presets in
  `packages/studio-editor/assets/sheet-layouts.json`, plus `a4-4up-a6` in
  E6a-03, and branded presets need a manufacturer's specification (E6a-03).
  E7-03 lists the catalogue, and the line reads "Sheets of labels".
- **P7. The sheet in a label sheet output.** The prototype writes
  `sheet: { preset }` and names the output "{sheet} sheet"
  (prototype:16246-16253). E7-03 writes what E6a question 4 decides
  (recommended: the grid) and names the output after the catalogue entry.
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
  (`ui/components/StatusBar.svelte`), and E3-33 adds a canvas footer for the
  page navigation. E7-11 puts the output chip and **Proof** in E3-33's
  footer and keeps the status bar.
- **P11. What the proof replaces.** Plan 4.3 says the proof "replaces
  today's paper colour and thermal preview" (`universal-editor-plan.md:584`).
  The schema keeps the page's `paperColor`, shown on the canvas and never
  printed (`generated.ts:340`), and E3-44 keeps the thermal preview as the
  status bar's Proof mode. E7-17 keeps both and adds the view.
- **P12. PNG from print outputs.** The prototype's **Settings from** offers
  only `image` and `thermal` outputs for PNG, JPEG and WebP
  (prototype:17845-17854). Today's Export print PNG takes the print shop
  bleed (`App.svelte:411-421`, `tests/browser/print-shop.spec.ts:99`).
  E7-13 adds `pdf` and `page-print` outputs for those formats, so that a
  print shop PNG keeps its bleed.
- **P13. Colour fields.** The prototype has one colour picker; the code has
  13 native colour inputs: `ui/inspector/ShapeSection.svelte:67`, `:123`,
  `:173`, `:216`, `:225`; `CodeSection.svelte:32`, `:43`;
  `TextSection.svelte:311`; `ui/components/ToolSettings.svelte:136`,
  `:150`, `:173`; `MediaPanel.svelte:381`, `:390`. E7-08 replaces them all.
- **P14. "Color" and "colour".** The code's field labels say "color" (for
  example "Fill color", `ShapeSection.svelte:123`); the prototype, the plan
  and the guides say "colour". E7-08 and E7-20 use "colour".
- **P15. File names.** The code writes `label.png`, `label.pdf` and
  `label.svg` (`App.svelte:394`, `:404`); the prototype names files after
  the design. E7-13 follows the prototype.
- **P16. The app bar's primary action.** The prototype shows **Export** for
  a design without records (prototype:13480-13486); the code always shows
  Print. E7-15 follows the prototype for non-thermal designs (question 8).
- **P17. "Custom" in the export dialog.** Group 2, decision 2 says the
  settings show "Custom" once changed (`mb-studio-redesign-handoff.md:351-353`);
  the prototype's choice reads "This export only" (prototype:17879). E7-13
  uses "This export only" and says it is the decision's "Custom".
- **P18. After an export.** The prototype keeps the dialog open with
  "Export simulated: …" (prototype:18319-18321). E7-13 closes it and says
  what was written in the status, as today's exports do.
- **P19. The Review bar on phones.** The handoff's open line says the
  Review bar hides the design name on phones "as the existing Review does"
  (`mb-studio-redesign-handoff.md:386-387`). The code's bar wraps and keeps
  the name (`review/ReviewView.svelte:65`, `:109-118`, `:131-135`). E7-22
  keeps the code and closes the line.

## Questions for the product owner

1. **Does E3 build the Pages panel and strip (U2)?** This is E3 question 3.
   Recommended: yes, as E3-32 to E3-35, because a design with pages is not
   usable without them. If not, E3-34 and E3-35 move into E7 before E7-12,
   which adds an L and an M.
2. **Does E3-44's Proof mode in the status bar stay beside E7's Proof
   view?** This is E3 question 10, as settled on 2026-12-27. Recommended:
   yes. The status bar's Proof is the quick check on the canvas, the view
   is the full proof with its output choice and "What changes", and both
   draw through the same code. If not, E7-17 renames the mode itself and
   the status bar's Proof opens the view.
3. **Is the line with E6a as settled: E6a builds the Output panel, the
   Output section of the inspector and Review's Print tab, and E7 the meta
   bar, the page panel, the export dialog, the Proof view and the Output
   panel's Proof entry?** This is E6a question 1 as revised. Recommended:
   yes. If the Output section comes back to E7, E7-12 grows to L with the
   lines for each kind of output and the image's dithering field.
4. **Do print shop products stay a start card on Home, with no crop
   marks?** The code added them after the review (Appendix D, P1), and
   E3-39 gives them a "Print shop PDF" output without crop marks.
   Recommended: keep the card and no marks, as the code does: the print
   shops they name take artwork with bleed and without marks. The other
   choice moves them into the Card type's sizes with Card's marks.
5. **What output does a new Page get?** Recommended: a `pdf` output named
   "Home or office print", as W10 and the prototype say (Appendix D, P3),
   so that it exports at once. The other choice is E6a's `page-print`
   output, which goes to the system print dialog; the maker can add either
   in the Output panel.
6. **Where do Label sizes come from?** Recommended: the selected printer's
   stock, as today, and without a printer three common sizes (40 × 30,
   50 × 30, 50 × 50 mm) with no printer model at 300 dpi (Appendix D, P5).
   The other choice is the prototype's fixed list for everyone.
7. **Is the active output saved with the design?** Recommended: no; it is
   view state that starts at the default output each time the design
   opens (E7-11). Saving it would need a schema field and would make two
   ways to say "default".
8. **Does a design without records export from the app bar and Review?**
   This is the open question of 20 December (handoff `:184-188`).
   Recommended: yes for designs whose default output is not thermal: the
   app bar shows **Export** and Review opens on Export (E7-15); thermal
   labels keep **Print**. If not, E7-15 drops its task 3.
9. **Is the French batch an E7 story?** Recommended: no. It is one task
   after E7-20, for the whole app, before release 1.0 (Appendix C). The
   other choice adds an M story at the end of E7.
10. **Does release 1.0 fix the canvas hit areas and the zoom control on
    touch?** The handoff left them open (`:388-389`). Recommended: yes, as
    E7-23, because X4 asks for 44 px and phones are in X1. If not, E7-23
    moves after 1.0 and the handoff line stays open.
11. **Does the export dialog save to My Drive in release 1.0?** Plan 3.7
    names "download or Drive save", and E6a leaves the Drive save to E7.
    Recommended: yes, as E7-16, with the Drive connection and scope the app
    already has. If not, E7-16 moves after 1.0 and the dialog downloads
    only.
