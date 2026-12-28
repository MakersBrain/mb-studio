<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# Spike S2: text layout

Decision record for spike S2 of the [universal editor
plan](../universal-editor-plan.md#103-spikes). Spike code: branch
`spike/s2-text-layout` of `mb-printer-sdk`, commits `44d8a91` and `e02f794`
(after review), and `3398782` (the phone run), folder `spikes/s2/` (a
standalone cargo workspace from the SDK pin `b7a5d36`). The demo PDFs are not
committed, because the SDK forbids PDFs in its history; the demo commands write
them again. Run on 2026-12-21; the phone run on 2026-12-27.

## Question

Can the canvas use the engine's line breaks for every text element at editing
speed? Parley, cosmic-text, or rustybuzz with our own line breaker?

## Answer

Yes on a desktop Chromium throttled to stand in for a mid-range phone, and on
2026-12-27 on a real phone, a flagship (below, "Phone run"). Use **parley**
(0.14.0, Apache-2.0 OR MIT) as the one layout engine in `mb-studio-render`'s
`layout/`, and let the canvas draw the engine's lines for every outline-face
text frame, as the PDF and thermal backends do, once two gates are passed
before E4 starts: a run of the same harness on a real mid-range phone, run on
2026-12-27 on a flagship throttled to stand in for one, which shows the layout
and painting budgets but shows the keystroke budget on the flagship only; and a
soft-hyphen fix in parley, found on 2026-12-27 in linebender/parley#999,
approved but unreleased, which E4 pins until a parley release carries it
(below, "Soft hyphen fix"). At 4x throttling with 200 frames, a keystroke
relays out and repaints its frame in 5.5 ms (p95 6.0 to 9.6; budget 16 ms),
and the frames in view paint in 4.8 ms. Laying out all 200 frames takes 81 ms
(p95 100 to 111 ms; budget 100 ms), and laying out and painting
them all takes about 200 ms, four times today's CSS canvas: open a page and
switch records with the frames in view first and the rest after. Parley breaks
exactly like our own UAX #14 breaker, and like Chromium except where Chromium
measures about 0.1 % narrower; it is the fastest of the three and actively
released. Three things the canvas does not do yet follow from this choice:
typing happens in a browser `contenteditable` that breaks lines its own way
(E4 needs an engine-driven editor or accepts a jump on entering and leaving
edit); thermal output of outline text cannot stay byte-identical (a product
decision); and the module grows by about 450 KB gzip.

## Evidence

Inputs (`web/corpus.mjs`): the 7 text frames of the four v6 draft fixtures, 13
stress frames (long words, hyphens, soft hyphens, French with no-break spaces
and `œ`, `fi`/`ffl` ligatures, a style change mid-word, a URL, runs of spaces,
letter spacing, justify, empty paragraphs, per-paragraph alignment), a
200-frame document (32,161 characters; 120 wrapping frames: 60 subtitles and 60
body frames of 40 to 90 words with 3 to 6 runs of bold, italic, size and
letter spacing; 80 labels with shrink-to-fit or no-wrap) and 30 keystroke
states of one 661-character justified body frame. All text in DejaVu Sans
400/700 from `packages/studio-editor/assets/fonts`, laid out in micrometres.

**Line breaks.** Wrapping frames whose lines start at the same characters
(`web/compare-lines.mjs wrapping`; no-wrap and shrink-to-fit frames agree
trivially and are left out). `chrome` is today's canvas rebuilt from
`text-fit.ts` in Chromium 156; `sdk5` replays the SDK's v5 runs breaker
(`render/runs.rs`) in integer dots:

| wrapping frames | parley vs rb | vs cosmic | vs chrome | vs sdk5 203 dpi | sdk5 203 vs 300 dpi |
| --- | --- | --- | --- | --- | --- |
| fixtures (2) | 2 | 2 | 2 | 1 | 2 |
| stress (13) | 13 | 12 | 11 | 6 | 13 |
| 200-frame set (120) | 119 | 116 | 112 | 76 | 81 |
| keystroke (30) | 30 | 30 | n/a | 0 | 0 |

The engine-to-Chromium differences are width ties: Chromium measures DejaVu
about 0.09 % narrower (44,961 µm against 44,998 µm for one French line in a
45,000 µm box), so it fits one more word on 8 of 120 frames; and Chromium does
not break after `/` in a URL. Cosmic-text moves the spaces of a wrap to the
start of the next line instead of hanging them. The SDK breaks only at
whitespace, treats U+00A0 and U+202F as whitespace (it splits `12 345,67 €`),
never breaks after a hyphen or a soft hyphen, and rounds sizes to whole dots,
so a frame wraps differently at 203 and 300 dpi.

The canvas runs the WASM build and the PDF and thermal backends the native
build of the same code. Both give identical lines, widths and shrink factors on
all 250 frames of the four sets for all three engines (`web/wasm-vs-native.mjs`,
`data/wasm-vs-native.txt`), so the three outputs break every frame alike.

**Timings in Chromium** (`web/run.mjs bench`; parley release build, opt-level
"z", unless o3; one SVG per frame drawn in piece mode, below). Each value is
the median over five runs of the per-run median, with the per-run p95 range;
each run takes 20 samples of a fresh-instance cold page, 20 record switches and
60 keystrokes. "To paint" runs from the start of the work, right after an
animation frame callback, to a message that runs after that frame's style,
layout and paint. The keystroke frame is on screen; the keystroke time covers
layout and repaint of that one frame, not an editor's own work.

| CPU | what | parley | parley o3 | rb | cosmic | html today |
| --- | --- | --- | --- | --- | --- | --- |
| 1x | keystroke to paint | 1.7 (1.6 to 3.8) | | | | 1.3 (0.9 to 2.3) |
| 1x | layout of 200 | 20.7 (24.9 to 26.6) | | | | |
| 1x | 200 frames to paint | 48 (55 to 65) | | | | 11 (16 to 18) |
| 4x | keystroke layout | 1.5 (1.8 to 2.3) | 1.0 | 1.8 | 1.9 | |
| 4x | keystroke to paint | 5.5 (6.0 to 9.6) | 4.9 | 5.5 | 5.6 | 3.0 (3.7 to 4.7) |
| 4x | layout of 200 | 81.3 (99.9 to 110.9) | 53.8 (70 to 74) | 101.5 | 94.3 | |
| 4x | 200 frames to paint | 197 (220 to 232) | 169 | 217 | 208 | 46 (54 to 60) |
| 4x | record switch, 200 to paint | 187 (197 to 213) | 160 | 204 | 194 | |
| 4x | 8 frames in view to paint | 4.8 (8.9 to 9.4) | 4.6 | 4.8 | 5.1 | |
| 6x | keystroke to paint | 8.3 (8.6 to 25.6) | 7.8 | | | 5.0 (5.8 to 9.4) |
| 6x | layout of 200 | 123.9 (152 to 162) | 81.0 | | | |
| 6x | 200 frames to paint | 299 (327 to 364) | 253 | | | 73 (77 to 85) |

One 6x run had a slow phase (warm layout 163 ms, keystroke p95 25.6 ms); the
other four stayed under 11 ms. Load average 1.2 to 6.0 on a 24-thread
i7-13700K (`data/bench-run3.log`, `bench-run3-summary.txt`). Before review,
two runs with a forced `getBBox` per frame and the keystroke frame off screen
gave layout-of-200 p95 values of 99.9 to 205 ms (`bench-run1.log`,
`bench-run2.log`); drawing every character at its own x took 11.3 ms per
keystroke and 567 ms per page, a 2D canvas per frame 615 ms per page. Natively
the 200 frames lay out in 12.9 ms with parley, 15.9 with cosmic-text, 16.8
with rb.

**Drawing.** Piece mode puts one SVG `<text>` per line piece (one run on one
line) at the engine's x and lets Chromium space the characters; on a line the
engine justified, `word-spacing` adds the engine's extra space, taken per
paragraph. Over every character of every piece, justified frames included
(`data/drift.json`), Chromium lands within 0.88 px of the engine at 100 % zoom
and 0.84 device px at 400 %; the mean of each piece's worst character is
0.19 px, and no piece is off by more than 1 px.
With every character at the engine's x the error is under 0.0002 px.

**Three outputs from one layout** (`web/three-outputs.mjs`, piece mode): the
stress set (13 frames) and the leaflet's body page, drawn as SVG in Chromium at
203 dpi, as a PDF by krilla 0.8.2 (embedded DejaVu subsets, real text) rendered
by mutool 1.27.2, and as a 1-bit raster at 203 dpi (fontdue, as the SDK).
"Near" is within one pixel:

| page | PDF ink near thermal | canvas ink near PDF | PDF ink near canvas | PDF text lines equal to engine lines |
| --- | --- | --- | --- | --- |
| stress (63 lines) | 100 % | 99.85 % | 99.88 % | 53; pdftotext splits `five      six` and the next 10 shift by one |
| leaflet body (3 lines) | 100 % | 96.91 % | 100 % | 3 |

The canvas's extra ink is what the spike's PDF and raster code leave out: the
underline and the synthetic italic (`out/*-piece-overlay.png`).

**Size, build, licence, maintenance** (wasm32, cdylib-only so fat LTO applies,
opt-level "z", wasm-opt -Oz, gzip -9; the baseline is the same module with JSON
parsing and the ABI but no engine; `build-wasm.sh`):

| | raw | after wasm-opt | gzip | gzip added | opt-level 3 gzip | crates | release build |
| --- | --- | --- | --- | --- | --- | --- | --- |
| baseline | 84 KB | 73 KB | 32 KB | | | | 3 s |
| rb (rustybuzz 0.20.1 + unicode-linebreak 0.1.5) | 671 KB | 613 KB | 253 KB | 220 KB | 310 KB | 17 | 7 s |
| parley 0.14.0 | 1,287 KB | 1,144 KB | 484 KB | 451 KB | 607 KB | 43 | 19 s |
| cosmic-text 0.19.0 | 917 KB | 828 KB | 329 KB | 297 KB | 408 KB | 29 | 10 s |

Build times are first builds through `cargo reapi`. Licences: parley
Apache-2.0 OR MIT, plus ICU4X data under Unicode-3.0; cosmic-text MIT OR
Apache-2.0 (`self_cell` is Apache-2.0 OR GPL-2.0-only, taken as Apache-2.0);
rustybuzz MIT, unicode-linebreak Apache-2.0. All fit AGPL-3.0-or-later.
Release history as noted during the spike, not checked against crates.io
offline: parley 0.11 to 0.14 between 2026-06 and 2026-12, each breaking;
harfrust 0.16.2 (HarfBuzz organisation, parley's shaper) 2026-11; cosmic-text
0.19.0 2026-04; rustybuzz 0.20.1 2024-11, superseded by harfrust;
unicode-linebreak 0.1.5 2023-07.

**Sharing font code with krilla.** None today. Parley 0.14 uses harfrust 0.16.2
and read-fonts 0.47; krilla 0.8.2 uses skrifa 0.42.1 and read-fonts 0.39.2
(and rustybuzz 0.20.1 for its optional `simple-text`); cosmic-text 0.19 uses
harfrust 0.5.2, skrifa 0.40 and read-fonts 0.37. A module with parley and
krilla holds two read-fonts until krilla moves to read-fonts 0.47 or later. Our
own breaker on rustybuzz would share rustybuzz and ttf-parser only with
krilla's `simple-text`, which a backend given positioned glyphs does not need.

**Soft hyphens.** Parley breaks after U+00AD but draws no hyphen, and CSS
(`hyphens: manual`, today's canvas) does. The spike adds one in about 45 lines
of wrapper code (`textlayout/src/parley_impl.rs`), and it is wrong: the
breaker does not count the hyphen's width, so over box widths of 28 to 42 mm
the hyphen overruns the box at 9 of 39 left or justified line ends and at all
39 right-aligned ones; centred and right-aligned lines are not re-aligned; on
a justified line the hyphen sits at the line's natural end (x 18,478 µm in a
33,000 µm box); and a face without U+2010 gets glyph 0. The fix belongs in
parley's breaker, which already measures text added at a line end
(`Reshaper::measure_end`) but passes `None` for it (`layout/line_break.rs`,
line 2244 in 0.14.0).

**Commands** (inside the `default` and `web` profiles; see `spikes/s2/README.md`):
`./build-wasm.sh`; `cargo reapi -- build --release -p s2-outputs`;
`node corpus.mjs <fixtures> ../data`; `node run.mjs lines`;
`node compare-lines.mjs wrapping`; `node wasm-vs-native.mjs parley 200`;
`node run.mjs drift`; `node run.mjs bench 1 4 6` with `S2_ENGINES`, five
times; `node bench-summary.mjs bench-r3-`;
`s2-outputs pdf|thermal|lines parley data/demo-stress.json`;
`mutool draw -r 203 -c gray`; `pdftotext -bbox-layout`;
`node three-outputs.mjs canvas|compare parley stress piece`.

## Phone run (2026-12-27)

The same bench (`web/run-phone.mjs`, the code of `run.mjs bench` driving a
real Chrome over CDP; `phone-run.sh`) ran on a Pixel 9 Pro in Chrome 159 over
adb wireless debugging, the page served from the workstation through
`adb reverse`, with the viewport set to the desktop runs' 1600 x 1200 at scale
1 so the same 8 frames are in view. The Pixel 9 Pro is a flagship, not a
mid-range phone, so the product owner chose to run it unthrottled and with
CDP CPU throttling standing in for a mid-range phone. It ran at 1x, 2x and
4x; 2x is taken as the mid-range stand-in, on the rough assumption, not
measured, that a mid-range phone has about half this one's single-core speed.
Five runs, 45 s apart, on battery (83 % to 79 %; the battery went from 25.4 to
32.5 °C), took nine minutes. Layout and painting were no slower in the last run
than in the first; the keystroke was, in the hottest run: run 5's keystroke to
paint at 4x had a median of 8.2 ms against 6.2 to 6.5 in runs 1 to 4, and the
p95 of 12.2 ms below is run 5's (runs 1 to 4: 8.4 to 9.9). Each value is the
median of the five per-run medians, with the per-run p95 range, in ms
(`data/phone-summary.txt`, `data/phone-pixel9pro-*.json`,
`data/phone-runs.txt`):

| CPU | what | parley | parley o3 | html today |
| --- | --- | --- | --- | --- |
| 1x | keystroke to paint | 6.8 (8.4 to 8.9) | 6.2 (7.9 to 8.6) | 3.1 (4.0 to 4.4) |
| 1x | layout of 200 | 22.4 (28.5 to 37.2) | 16.5 (25.3 to 53.7) | |
| 1x | 200 frames to paint | 54 (68 to 82) | 47 (79 to 83) | 11 (14 to 24) |
| 1x | record switch, 200 to paint | 48 (51 to 60) | 42 (49 to 59) | |
| 1x | 8 frames in view to paint | 5.3 (6.5 to 7.3) | 4.9 (5.5 to 7.0) | |
| 2x | keystroke to paint | 3.6 (5.2 to 6.1) | 3.3 (4.5 to 5.0) | 2.5 (3.6 to 5.0) |
| 2x | layout of 200 | 49.5 (61.0 to 66.8) | 35.7 (44.4 to 76.4) | |
| 2x | 200 frames to paint | 110 (122 to 128) | 96 (125 to 154) | 21 (23 to 30) |
| 2x | record switch, 200 to paint | 101 (105 to 116) | 89 (93 to 103) | |
| 2x | 8 frames in view to paint | 4.4 (6.7 to 8.1) | 4.1 (5.3 to 6.8) | |
| 4x | keystroke to paint | 6.4 (8.4 to 12.2) | 5.9 (7.0 to 9.8) | 4.6 (6.6 to 8.1) |
| 4x | layout of 200 | 101.0 (116.6 to 135.2) | 74.1 (89.0 to 105.2) | |
| 4x | 200 frames to paint | 231 (256 to 269) | 203 (229 to 238) | 46 (52 to 55) |
| 4x | record switch, 200 to paint | 219 (392 to 412) | 192 (341 to 370) | |
| 4x | 8 frames in view to paint | 17.5 (19.5 to 28.4) | 15.8 (18.6 to 23.6) | |

Against the budgets that "Consequences for the plan" adds to X2, as p95 on the
reference phone, for parley (opt-level "z"; the o3 build is within them too):
the frames in view paint within 100 ms of opening a page (at most 28.4 ms at
any rate, 8.1 ms at 2x; the bench measures opening a page, and switching a
record is taken to cost the same); all 200 frames are laid out and drawn
within 1 s (at most 412 ms, 128 ms at 2x). Laying out all 200 frames stays
within S2's own 100 ms at 1x and 2x (p95 at most 37 and 67 ms) and misses it at
4x (117 to 135 ms), as the desktop did at 4x. For layout, the unthrottled phone
is faster than the desktop at 4x (layout of 200: 22 against 81 ms) and the
phone at 4x a little slower (101 ms), so for layout the desktop's 4x stood in
for a phone about three times slower than this one. Painting all 200 frames
still costs about five times today's CSS canvas, so the plan to paint the
frames in view first stands.

**The keystroke is shown on the flagship only.** A keystroke relays out and
repaints its frame within 16 ms on this phone unthrottled (p95 8.4 to 8.9 ms),
but CDP throttling did not slow it, so the throttled runs do not stand in for
a slower phone here: keystroke to paint had a median of 6.8 ms at 1x, 3.6 at 2x
and 6.4 at 4x (keystroke layout 2.4, 1.2 and 2.3 ms), while the layout of 200
frames grew with the rate as expected (22, 50 and 101 ms). On the desktop the
keystroke did grow with throttling (1.7, 5.5 and 8.3 ms at 1x, 4x and 6x; it
never ran at 2x), and for keystrokes the desktop at 4x was faster than this
phone unthrottled. The likely cause is the phone's CPU frequency governor,
which this run did not control: a short task right after an idle period may
run at a low clock. A phone half as fast as this one, scaled from the 1x p95,
would take about 17 to 18 ms, just over the budget. So the run shows the
keystroke budget met on a flagship and does not show it on a mid-range phone;
X2's manual run on a mid-range Android phone before 1.0 is where it is shown.

## Soft hyphen fix (2026-12-27)

Follow-up 1 tested linebender/parley#999 (approved and mergeable, not
released; head `8c1b36c`: 17 commits on parley's main 12 commits after
0.14.0, so a pin to it also carries those 12 unreleased commits) against
0.14.0 with the spike's own hyphen, and against linebender/parley#827, the
other candidate. The evidence is on `mb-printer-sdk` branch
`spike/s2-soft-hyphen` (commit `ce49ea3`, `spikes/s2/data/shy-*.txt`). The
spike gained a soft-hyphen check (`s2-outputs shy`) over every frame with a
soft hyphen (1,683 soft hyphens: the stress frame plus generated French and
English text and edge cases, type of 3.1 to 7 mm), at box widths of 28 to
42 mm in 0.5 mm steps, in the four alignments, with three faces: DejaVu
Sans, DejaVu Sans without U+2010, and DejaVu Sans without U+2010 and U+002D.
The tolerance is 0.5 µm.

With #999, parley counts the hyphen's width when it breaks and draws the
hyphen itself, and every check passes on 37,844 lines that end at a soft
hyphen (DejaVu Sans):

- no line passes the box (worst 0.012 µm), and right, centred and justified
  lines end where they should, hyphen included;
- the hyphen's cluster maps to the soft hyphen;
- a face without U+2010 gets U+002D, and a face with neither gets no hyphen,
  never glyph 0;
- a soft hyphen not at a line end draws nothing (145,124 cases) and takes no
  width (144,892 cases measured), a break at a space after a soft hyphen
  draws no hyphen (292 of 292), and one-line paragraphs are identical to
  0.14.0 (132 of 132).

The spike's own hyphen on 0.14.0 fails most of these (DejaVu Sans): 19,258
of 41,288 hyphenated lines pass the box, by up to 2.5 mm; no right or
centred line is aligned; 9,604 of 9,606 justified lines with a space are
wrong; it draws a hyphen at a break after a soft hyphen and at a paragraph
end; and a face without U+2010 gets glyph 0. On the soft-hyphens frame, the
line ends past the box that "Evidence" counts (9 of 39 left or justified,
all 39 right-aligned) become 0 of 36 in every alignment. Against Chromium on
480 frames, #999 agrees on 436 and 0.14.0 with the wrapper on 87; of the 44
differences, 35 are width ties of up to 0.12 % and 9 are lines before a
space or at a paragraph end, where Chromium counts a hyphen it does not draw
and breaks earlier.

Nothing else moved for text without soft hyphens: the fixtures, 200-frame
and keystroke sets, which have none, and the stress set give the same
glyphs as 0.14.0, except the soft-hyphens frame, which keeps its breaks;
the desktop bench at 4x, on the 200-frame set, is unchanged within noise
(layout of 200: median 86.0 against 85.5 ms). The release WASM grows by 24
bytes gzip. Text with a soft hyphen in most words (1.6 per word) lays out
about 26 % slower natively (6.4 against 5.1 ms).

One case is left. When a line's first break opportunity is a soft hyphen,
#999 keeps it even if the hyphen does not fit, so such a line can pass the
box by up to one hyphen's width and is then not right-aligned or centred
either. It happens when the text before that soft hyphen nearly fills the
box, so it depends on type size and syllable length, not on box width
alone: in this corpus (type of 3.1 to 7 mm) it is 10,876 of 447,264
hyphenated lines over 8 to 80 mm in 0.25 mm steps, from 19 µm to 2.5 mm,
all in boxes of 17 mm or less; the same words at twice the size would meet
it in boxes of about 34 mm, such as a large name in a narrow label frame. A
one-line change to that rule, applied when `overflow-wrap` is not `normal`
(the spike uses `anywhere`), leaves 100 lines, all in the frame with two
soft hyphens in a row, at 8 to 11 mm, and changes nothing at 28 to 42 mm or
in the four line-break sets (`data/shy-firstopp.txt`). It is not upstream;
whether E4 accepts the case, carries the change, or the product owner
proposes it on #999 is the owner's decision.

#827 is not a candidate: it is built on parley between 0.11 and 0.12 (149
commits before 0.14.0) and conflicts with main; it gives soft hyphens away
from a line end a width (2,772 cases); it changes 4 of 33 unwrapped layouts
and 16 of 132 one-line paragraphs; and it misses most breaks inside an
f-ligature (68 line ends against #999's 1,820).

**How E4 depends on it.** Tested in a scratch mb-studio-sdk: mb-studio-render
can depend on `parley = "0.14"` behind a feature (`text-layout`), with a
workspace `[patch.crates-io]` pin to the #999 commit. The workspace's CI
(fmt, clippy, doc, tests, the wasm32 builds, the crate boundary check)
passes, and the dependency inventory regenerates with no unknown licence
(the parley crates are Apache-2.0 OR MIT except parley_emoji, MIT, and
harfrust is MIT; icu moves to 2.4). CI's wasm32 builds and lints do not
enable `text-layout` yet; built for wasm32 with it, the crate compiles and
passes clippy, and E4 adds the feature to that matrix. But `cargo package`
drops `[patch]`, so the packaged crate builds against crates.io's 0.14.0
without the fix, and a git dependency with or without a version does no
better. One release would then ship two engines that break text
differently: the npm package, built in the workspace, has #999, while the
crate archive has 0.14.0, and the two differ on every line that breaks at a
soft hyphen (388 of the 480 grid frames). So E4 keeps the soft-hyphen tests
in the workspace, where losing the pin fails CI, keeps them out of the
archive test, and no release of mb-studio-render may ship text layout to
crate users until a parley release carries #999; then the version moves and
the patch goes. The canvas must draw the character of the engine's glyph
(U+2010, U+002D or none), not always U+2010 as the spike's piece mode does.

## Decisions (2026-12-28)

The product owner had an agent take the two questions this record left
open (plan, section 9):

- **The keystroke gate passes on the flagship.** A mid-range result cannot
  change the engine choice: parley was the fastest of the three engines, so
  a miss is fixed inside E4 (one paragraph laid out per keystroke, opt-level
  3, or coalesced keystrokes), and the estimate of 17 to 18 ms against 16 ms
  is an occasional missed frame. A mid-range Android phone runs this
  harness during E4, before E4 commits to the engine-driven editor
  (follow-up 4), and X2's manual run before 1.0 stays as the backstop.
- **The narrow-box soft hyphen is proposed upstream and carried meanwhile.**
  The one-line change marks a soft hyphen that is the first break
  opportunity on a line only if its hyphen fits, when `overflow-wrap` is not
  `normal`. At #999's head it passes parley's own tests, and a regression
  test in parley's style fails without it. The product owner proposes it on
  linebender/parley#999 personally, as Linebender's policy on LLM
  contributions asks. E4 pins a MakersBrain fork branch with #999 and this
  change, through the same `[patch.crates-io]`, and returns to upstream once
  a parley release carries both; the rule above on crate releases holds
  until then. Two soft hyphens in a row in boxes of 8 to 11 mm still pass
  the box, with or without the change; E4 may collapse such runs on input.

## Options rejected

- **Our own breaker on rustybuzz.** Same breaks as parley and half its size,
  but rustybuzz has had no release since 2024 and unicode-linebreak since
  2023, and we would own bidi, font fallback, justification, emergency breaks,
  caret hit-testing and threading. Keep it as the fallback if S3 needs a small
  inline module, rebuilt on harfrust.
- **cosmic-text.** It has bidi, font fallback and an editor too, but its wrap
  moves spaces to the next line, unlike CSS; we found no inline boxes and no
  line-by-line breaking for threaded frames in 0.19; its `Buffer` is built
  around one editor widget; and it is slower than parley.
- **Keep the browser's breaks on the canvas.** Chromium and the engine
  disagree on 8 of 120 wrapping frames, so a PDF or a label would not match
  the screen.
- **Every character at its own x, or a 2D canvas per frame.** Both are exact
  but took 2.5 to 3 times longer to paint a page than pieces in the earlier
  runs. Keep the exact mode for proof views.

## Consequences for the plan

- **2.1 and 3.2.** The one engine is not only for flow mode: the canvas uses it
  for every outline-face text frame from E4 (the phone run, 2026-12-27, is
  above).
  `layout/` is parley, pinned, one parley layout per paragraph (parley aligns
  a whole layout; v6 aligns per paragraph). The scene's glyph runs (face, size,
  glyph ids, positions in µm, cluster to text) feed the canvas, the PDF
  (krilla `draw_glyphs`) and the raster backend.
- **3.2, thermal byte-identical: a decision for the product owner.** The rule
  cannot hold for outline text. Breaks change on 44 of the 120 wrapping frames
  (37 %) against the SDK's runs breaker. Text without runs takes another SDK
  path, `embedded_wrap` (`render.rs`, splits on whitespace, collapses spaces),
  which the spike did not replay; that is 60 of the 120 wrapping frames and 12
  of the 13 stress frames. Even unwrapped text moves: the SDK rounds font sizes
  to whole dots (`micrometres_to_dots(..).max(8)`; 4.0 mm at 203 dpi is 31.97
  dots, drawn at 32) and the engine works in micrometres. So likely every
  raster fixture with outline text changes. Snapping sizes to dots for thermal
  would bring dpi-dependent breaks back. Choose between accepting one
  re-baseline in E4 or keeping the SDK path for thermal and giving up
  canvas-equals-print there. Barcodes, images and the `bitmap-8x8` face keep
  byte identity; that face cannot be a parley face and its advance is a
  multiple of 8 dots, so it keeps a small layout path that depends on dpi.
- **3.3.** `measureText(element, page): TextMetrics` is too little. The inline
  host needs `layoutText(frame, story)` returning lines and glyph runs, cached
  per frame by story, width and fonts, so a keystroke lays out one frame. The
  inline module then contains parley: about 450 KB gzip, an input for S3.
- **Paint cost.** Laying out and painting a 200-frame page costs about 200 ms
  at 4x against 46 ms today, and a record switch in a template 187 ms. So E4
  lays out and draws the frames in view first (4.8 ms at 4x for 8 frames),
  the rest in idle time or a worker, keeps a per-frame layout and drawing
  cache, and builds the layout module at opt-level 3 if S3 can afford 120 KB
  gzip more (layout of 200: 54 ms).
- **Text editing (E4).** On `main` typing happens in a `contenteditable`
  overlay (`ui/components/RichTextEditor.svelte`, `pre-wrap`,
  `overflow-wrap: anywhere`), and the canvas frame is hidden while editing
  (`ElementLayer.svelte`, `visibility: hidden`). With engine lines on the
  canvas, lines jump when editing starts and ends wherever Chromium breaks
  differently (8 of 120 wrapping frames), and the overlay's own cost is not in the
  keystroke time above. E4 either builds an engine-driven editor on the canvas
  (caret, selection, IME composition, from parley's editing model) or accepts
  the jump. Size the editor work before E4 starts.
- **8 and 10.** S2 unblocks E4 and E10 only after the phone run and the parley
  hyphen fix. Add to X2, all as p95 on the reference phone: a keystroke
  relayout and repaint of its frame within 16 ms; the frames in view painted
  within 100 ms of opening a page or switching a record; all 200 frames laid
  out and drawn within 1 s.
- **Today's code, found while reading it.** Three breakers disagree already:
  the canvas uses CSS, the SDK its own two, and `formats/svg-export.ts` does
  not wrap at all (`runLines` splits only at line feeds). The canvas's scoped
  rule `.element span { display: flex; width: 100%; justify-content: center }`
  (`ElementLayer.svelte`, since `73596d9`) also matches the run spans, so in
  the app each styled run starts its own line and is centred whatever the
  frame's alignment (confirmed in the app by review); rebuilt in the harness
  it changes 60 of the 120 wrapping frames. Fix it on `main`.

## Limits of the evidence

- One phone, a flagship. Before 2026-12-27, "mid-range phone" was desktop
  Chromium 156, headless, with CDP CPU throttling at 4x and 6x on an
  i7-13700K. The phone run used a Pixel 9 Pro, a flagship, with CDP
  throttling at 2x standing in for a mid-range phone; no mid-range phone was
  measured. On the phone, throttling slowed layout and painting but not the
  keystroke, so the keystroke budget is shown on the flagship only. The phone
  ran the desktop's 1600 x 1200 viewport at scale 1 (`mobile: false`), not its
  own screen size and pixel density. The device model was read over adb and
  is not in the evidence files. Throttling slows JavaScript and WASM but not
  the GPU, memory bandwidth or thermal limits of a phone, and
  `performance.now()` is coarsened to 0.1 ms. "To paint" is main-thread time;
  raster and compositing on other threads are not counted, and frames off
  screen are not rastered.
- The editor was not measured: the keystroke time is layout and repaint of the
  frame only, without the `contenteditable` overlay or an engine-driven editor.
- One font family. The fixtures' `bitmap-8x8` frame was laid out in DejaVu.
  No bidi, CJK, emoji or font fallback was tested.
- The pixel check covers two pages (14 frames plus the leaflet body); the 200
  frames are covered by WASM-equals-native line output, not by pixels.
- The PDF and raster code is spike code: no underline, no synthetic italic, no
  colour. Shrink-to-fit scales once by a continuous factor from an unwrapped
  layout; the SDK steps down one dot at a time.
- The SDK comparison replays its v5 runs breaker, not `embedded_wrap`, and does
  not call the SDK; the canvas comparison rebuilds `text-fit.ts`.
- The corpus is generated. The piece-mode `word-spacing` relies on the engine
  reporting a line's natural width, as parley and rb do.

## Follow-ups

1. Fix the soft hyphen in parley, counting the hyphen's width in the breaker,
   before E4; until then the spike's wrapper is a known defect, not a patch.
   Done 2026-12-27 ("Soft hyphen fix"): linebender/parley#999 fixes it
   (width counted in the breaker, the hyphen drawn by parley, U+002D or
   nothing as the fallback), and E4 pins it through a workspace patch until a
   parley release carries it. Left: a line whose first break opportunity is
   the soft hyphen can pass the box by up to one hyphen's width when the text
   before it nearly fills the box (in this corpus only in boxes of 17 mm or
   less; wider with larger type).
2. Run the harness on a real mid-range Android phone before E4 starts. Run on
   2026-12-27 on a Pixel 9 Pro, a flagship, at 1x, 2x and 4x, 2x standing in
   for a mid-range phone ("Phone run"): every X2 text budget met; the
   keystroke budget is shown on the flagship only, because throttling did not
   slow it, and stays for X2's manual mid-range run before 1.0.
3. Product owner: decide on thermal byte identity for outline text (above).
4. Size an engine-driven text editor for E4, or accept the line jump.
5. Fix the run-span `display: flex` rule on `main`.
6. S3: size the inline module with parley, and with parley plus krilla,
   against our own breaker on harfrust.
