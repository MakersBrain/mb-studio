<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# E4-40: text input on an engine-drawn canvas

Decision record for story E4-40 of the
[E4 stories](../stories/e4-scene-backends.md#e4-40-spike-text-input-on-an-engine-drawn-canvas).
It answers how the editor takes typing, IME composition, autocorrect, touch
and screen readers on a text frame whose lines the engine draws, so that
E4-41 to E4-44 and E4-48 are sized on evidence, and it gives decision 1's
gates their result where they can be measured without the owner's devices.
Measured on 2026-12-28 against mb-studio `3d2f412` (`origin/main`), with
spike S2's text module (mb-printer-sdk `spike/s2-text-layout`, `3398782`,
on crates.io's parley 0.14.0, opt-level "z") extended for the editor. The
harness and every raw result are on the kept branch `spike/e4-40-text-input`
of mb-studio, commit `769a753` ([Harness](#harness)).

Results marked **synthetic** come from CDP input commands
(`Input.insertText`, `Input.imeSetComposition`), Playwright key presses or
scripted DOM events, not from a real keyboard layout, IME or phone keyboard.
No desktop IME (ibus or fcitx), screen reader or touch device was run; those
rows are named in [Not measured](#not-measured-and-who-runs-it) with the
steps that measure them.

## Question

On a frame the engine draws, which element takes the keyboard, the IME, the
phone keyboard and the screen reader in each browser; what must the engine
return so the editor can place the caret and the selection on the printed
lines; does a keystroke through that element still relay out and repaint
within 16 ms at the p95, also in a shrink-to-fit frame; and which parts of
the editor's scope hold?

## Answer

**The proxy is `EditContext` in Chromium and a hidden `textarea` elsewhere.**
Both took typing, Backspace and Delete with their word forms, Enter, undo and
redo by typing burst, dead keys, IME composition and autocorrect's
replacements in Chromium 156, and the textarea took the same keys in Firefox
148 and WebKit 26.4; every check passed. Dead keys, composition and
replacements were driven by CDP or scripted events only, so IME and
autocorrect are shown reliable through the proxy for the events Chromium
gives them, not for any real IME or phone keyboard. The EditContext must sit
on its own transparent element over the drawing, holding a visually hidden
copy of the text with the DOM selection in it: Chromium gives a screen reader
the DOM text under an EditContext's element, never the EditContext's own
text.

**The engine returns a table with the layout.** For each line its UTF-16
range, box, baseline, x and width; for each cluster its UTF-16 range, line,
x, advance and flags (direction, whitespace, word start, soft-wrap end,
ligature continuation). The editor places the caret and selection, hit-tests
clicks and moves by cluster, word and line from that table, without another
engine call; returning it costs 0.1 to 0.3 ms at 4x on top of S2's layout.

**The keystroke fits at 4x in Chromium, with conditions.** In S2's keystroke
frame (661 characters, justified), a key through EditContext costs 7.7 ms
at the median and 9.6 to 10.7 ms at the p95 at 4x, against S2's 5.5 ms
without an editor; through the textarea 9.6 to 10.8 ms at the median and
13.4 to 24.3 ms at the p95, close to the budget on a busy machine. A frame that wraps and
shrinks to fit misses with E4-10's search (up to 11 layouts, p95 25.5 to
31.5 ms), so the fallback holds: one layout at the current scale while
typing (p95 7.5 to 14.9 ms) and the search when typing pauses. A story of
5,287 characters laid out whole misses at 4x too (p95 34 to 39 ms), so a
keystroke lays out and draws only its paragraph, as E4-42 already says.

**The gates.** Chromium, Firefox and WebKit on Linux pass what a headless
machine can check; each still needs its desktop IME row before its switch
(and E4-44's screen reader check). The phone's keystroke p95 with the
proxy, which decides whether the engine-driven editor stays in 1.0, and the
Gboard and Safari rows are not measured: they are the owner's steps below.
The scope holds as written; E4-43 moves from M to L unless the owner's phone
shows the system's copy and paste menu working through the proxy.

## Evidence

### The harness

The harness is an editor on one text frame, outside the app. The frame is
laid out by S2's module, built to WebAssembly as S2 built it, and drawn as
S2's piece-mode SVG (one `<text>` per run on a line, at the engine's x and
baseline). The editor keeps the story as text and runs, as v6 does, and does
everything else from the engine's result: the caret, the selection, the
composition underline, clicks and drags, double and triple clicks, arrows,
Home and End, Up and Down by the engine's lines, word moves, undo and redo by
typing burst, paste, and the shrink-to-fit frame laid out either with E4-10's
search on every keystroke or at its current scale until typing pauses for
500 ms. The input proxy is one of:

- **EditContext** on the frame's element (Chromium). Its `textupdate`,
  `textformatupdate` and `characterboundsupdate` events drive the story; the
  editor gives it `updateControlBounds`, `updateSelectionBounds` and the
  character bounds of a composition after each keystroke. A variant puts the
  EditContext on a transparent layer over the drawing, with a visually hidden
  copy of the story whose DOM selection follows the story's
  ([What a screen reader is given](#what-a-screen-reader-is-given)).
- **A hidden `textarea`** kept under the caret: 2 px wide, one line high,
  transparent, `white-space: pre`, at 16 px so that iOS does not zoom when it
  takes focus. It holds the whole story; the editor reads each change as a
  diff of its value against the story (the change ends at or before the
  caret), and takes composition from its composition events.

Both proxies take Ctrl+Z and Ctrl+Y (and `historyUndo` from `beforeinput`)
for the story's own history, and both leave arrows, Home and End to the
editor, because only the engine knows the lines. Four frames are typed into:
S2's keystroke frame (`body`, 661 characters in one paragraph, justified,
four runs, DejaVu Sans 3.5 mm in 110 mm); the same text in a 110 x 45 mm
frame set to shrink-to-fit that wraps (`body-shrink`, so E4-10's search
runs); S2's label `label-0`, which shrinks to fit on one line as labels do
today and which S2's closed form lays out twice; and `body` eight times as
eight paragraphs (`long`, 5,287 characters, 104 lines). S2's 13 stress frames
are in the data too, for the engine's test and for trying by hand.

### What the engine returns

The module returns S2's result for the frame and, for the editor, a table in
UTF-16 offsets, the units of EditContext and of a textarea's selection
(`EditLine` and `EditCluster`, `engine/src/lib.rs`):

- per line: the text range, the line box's top and height, the baseline, the
  x and width of the line's content, and the paragraph;
- per cluster, in visual order: the text range, the line, the x (with
  parley's justification and letter-spacing gaps already in the advance), the
  advance, and flags for right-to-left, whitespace, word start, the cluster
  that ends a soft-wrapped line, and a ligature's continuation;
- the number of layouts the call made, and the shrink scale.

A paragraph that is empty still gets a line box, so the caret has a place on
it. A test checks on all 17 frames that the clusters tile each line, agree
with the glyphs' x to 0.1 µm and cover every UTF-16 unit but line feeds once
(`engine/tests/edit.rs`; `cargo reapi -- test --release --locked`, 3
passed).

What the table costs, from `run.mjs edit-cost` (200 calls a frame after 30
to warm up, S2's call against the one that adds the table, both with the
JSON request and the parse; `results/edit-cost-chromium.json`), median and
p95 in ms:

| Frame | Clusters, lines | 1x S2 | 1x with the table | 4x S2 | 4x with the table |
| --- | --- | --- | --- | --- | --- |
| `body` | 661, 13 | 0.5, 0.9 | 0.5, 1.0 | 1.7, 2.5 | 1.8, 2.7 |
| `long` | 5,280, 104 | 3.0, 3.6 | 3.1, 3.6 | 12.0, 12.8 | 12.3, 14.0 |
| `label-0` | 22, 1 | 0.1, 0.2 | 0.1, 0.2 | 0.1, 0.8 | 0.1, 0.8 |

### Behaviour per browser

`run.mjs checks` drives each proxy in Chromium 156.0.8078.47 (the `web`
shell's Playwright build, which has EditContext), Firefox 148.0.2 and WebKit
26.4 (Playwright's WPE MiniBrowser, not Safari), headless on Linux. Neither
Firefox nor WebKit has EditContext, so both use the textarea. Every check
passed, 134 in all (`results/checks-chromium.json`, `checks-firefox.json`,
`checks-webkit.json`):

| Check | Chromium, EditContext | Chromium, textarea | Firefox and WebKit, textarea |
| --- | --- | --- | --- |
| Typing; Backspace; Delete; Ctrl+Backspace; Enter | pass | pass | pass |
| Undo by burst (Ctrl+Z), redo (Ctrl+Shift+Z, Ctrl+Y) | pass | pass | pass |
| Proxy bounds within one line of the caret after typing | pass | pass | pass |
| Dead key, then a letter | pass, synthetic, both models | pass, synthetic, both models | composed letter only, synthetic |
| Composition underlined, committed, one undo step | pass, synthetic (CDP) | pass, synthetic (CDP) | scripted events only |
| Bounds within one line of the caret while composing | pass, synthetic | pass, synthetic | pass (textarea's place) |
| Latin words composed one by one, as Gboard does, commit once | pass, synthetic | pass, synthetic | not driven |
| Autocorrect: a replacement over the typed word | pass, synthetic | pass, synthetic | not driven |
| Text inserted over a selected word | pass, synthetic | pass, synthetic | not driven |
| Shrink-to-fit: the search fits in at most 11 layouts; the fallback makes 1 and searches on a pause | pass | pass | pass |
| 16 clicks at the edges of 8 glyphs on four justified lines land on those cluster boundaries | pass | pass | pass |
| Double click selects the word; ArrowDown keeps the x; Shift+ArrowRight extends | pass | pass | pass |

In Chromium, CDP's composition and insert commands reach the focused proxy as
the browser's own trusted events, so they test the proxy's handling of a
composition and of a replacement range, but not what any real IME sends. The
dead key is driven two ways there: as a composition (Linux and macOS compose
the accent, then the letter) and as a key without text (Windows). Playwright
refuses the key `Dead` in Firefox and WebKit, so there only the composed
letter is sent; a composition there is a scripted, untrusted
`compositionstart`, `input` and `compositionend` on the textarea, which tests
the harness's handling and nothing of the browser's.

Two things the checks found in Chromium are needed in the product: with
EditContext, Chromium paints its own caret at the start of the element unless
the element has `caret-color: transparent`; and Enter and Ctrl+Z produce no
`textupdate`, so they are taken from `keydown`, while Backspace, Delete and
Ctrl+Backspace do arrive as `textupdate`.

### Keystroke cost

`run.mjs bench` types into each proxy in Chromium with CDP
`Emulation.setCPUThrottlingRate` at 1x, 4x and 6x: per run, a new page,
12 warm-up keys, then two rounds of "Added words typed at the end of the
text " and eight Backspaces, 98 keys, each waited for before the next. The
**cost** of a key is S2's "keystroke to paint" plus the editor's own share:
from the key event's time stamp to the handler (dispatch), the handler's work
(the story, the layout, drawing the frame, the caret and the proxy's bounds),
and from the next animation frame to a message after that frame's paint. The
time to the display's next frame is left out, as in S2: the raw time from the
key to after the paint is in the results and is never under the 16.7 ms frame
interval. Each value is the median over five runs of the per-run median, then
the median of the five per-run p95s with their range, in ms. "EditContext +
copy" is EditContext on its own layer with the hidden copy, the form the
product needs for screen readers.

Set 2 (`results/bench-chromium-set2.json` and `bench-chromium-long.json`;
one-minute load 3.3 to 26.5, a shared 24-thread i7-13700K):

| Frame | Proxy | 1x | 4x | 6x |
| --- | --- | --- | --- | --- |
| `body` | EditContext | 1.8, 2.3 (2.0 to 2.4) | 7.7, 9.9 (7.6 to 12.6) | 9.9, 12.1 (11.2 to 15.0) |
| `body` | EditContext + copy | 2.2, 3.5 (2.6 to 8.4) | 8.0, 9.6 (8.9 to 15.3) | 10.8, 12.5 (12.0 to 12.9) |
| `body` | textarea | 5.8, 13.5 (5.4 to 19.7) | 9.6, 13.4 (10.8 to 41.5) | 15.2, 20.7 (19.6 to 33.2) |
| `body-shrink`, search | EditContext | 5.8, 9.7 (5.7 to 10.8) | 22.9, 25.5 (23.7 to 28.6) | 33.4, 36.8 (34.5 to 74.1) |
| `body-shrink`, search | EditContext + copy | 5.8, 8.0 (6.6 to 8.4) | 23.3, 26.6 (24.6 to 28.2) | 64.2, 88.3 (76.0 to 224.2) |
| `body-shrink`, search | textarea | 7.1, 8.8 (7.4 to 27.1) | 24.3, 27.5 (26.3 to 28.4) | 38.8, 49.5 (43.7 to 54.4) |
| `body-shrink`, fallback | EditContext | 1.9, 2.4 (2.2 to 4.9) | 6.5, 7.5 (6.8 to 8.3) | 12.0, 15.7 (11.6 to 44.6) |
| `body-shrink`, fallback | EditContext + copy | 2.0, 2.5 (2.3 to 3.7) | 7.1, 8.3 (7.6 to 10.2) | 22.0, 32.7 (29.6 to 39.2) |
| `body-shrink`, fallback | textarea | 2.6, 3.4 (3.2 to 13.7) | 7.9, 9.5 (9.1 to 19.9) | 15.0, 26.2 (23.1 to 29.1) |
| `label-0` | EditContext | 1.3, 1.6 (1.5 to 4.9) | 4.1, 5.2 (5.0 to 6.0) | 5.8, 7.2 (7.0 to 10.3) |
| `label-0` | EditContext + copy | 1.2, 2.0 (1.4 to 2.3) | 4.1, 11.2 (5.0 to 20.9) | 10.5, 18.7 (14.1 to 22.2) |
| `label-0` | textarea | 1.5, 2.0 (2.0 to 2.2) | 4.2, 5.9 (5.2 to 7.0) | 7.6, 12.8 (9.9 to 20.1) |
| `long` | EditContext | 7.0, 11.4 (9.2 to 13.7) | 26.4, 34.2 (33.3 to 34.6) | |
| `long` | EditContext + copy | 7.6, 10.6 (9.5 to 11.1) | 29.7, 39.1 (36.0 to 42.0) | |
| `long` | textarea | 8.4, 11.4 (10.9 to 12.4) | 30.4, 39.1 (35.9 to 39.7) | |

The 6x rows of "EditContext + copy" and of the textarea's fallback ran while
the load was 20 to 26 and are the noisiest. Set 1, the same bench before the
"EditContext + copy" variant existed (`results/bench-chromium.json`, load
8.3 to 34.7), gave at 4x: `body` 7.6, 10.7 (9.5 to 12.6) through EditContext
and 10.8, 24.3 (15.2 to 35.7) through the textarea; the search 23.2, 31.5
(26.0 to 33.3) and 24.6, 27.1 (26.5 to 45.9); the fallback 7.5, 14.9 (8.9 to
21.7) and 7.9, 10.0 (8.0 to 16.7); `label-0` 5.3, 9.7 (7.6 to 17.9) and 3.9,
5.0 (4.7 to 6.5). Its 1x and 6x rows ran at a higher load and are slower
(`body` through EditContext 4.7, 11.3 at 1x and 20.4, 38.5 at 6x).

Where the time goes at 4x in `body` (set 2, medians): through EditContext,
dispatch 0.6, layout 2.8 (the engine call and the editor's index of the
table), drawing the frame 1.4, paint 2.5; through the textarea, dispatch 1.7
and paint 4.2 with the same layout and drawing. The textarea costs about
1 ms before the handler runs, while the browser edits its own copy of the
story, and about 2 ms more to paint, as it is moved and laid out again; in
`long` its paint is 7.5 ms against EditContext's 4.6, so its cost grows with
the text it holds. In `long` the layout is 15 ms and the drawing 5.6 ms at
4x: both are for the whole story, of which a keystroke changes one paragraph
of eight. When typing pauses in the fallback, the search takes 20 to 26 ms
at 4x, once.

Firefox and WebKit have no CPU throttling, so `run.mjs bench-other` ran the
textarea at 1x, three runs a frame (`results/bench-firefox.json`,
`bench-webkit.json`, load 2.3 to 4.0; Firefox's timers have 1 ms steps):

| Frame | Firefox 148, textarea | WebKit 26.4, textarea |
| --- | --- | --- |
| `body` | 5, 6 (6 to 8) | 7, 10 (9 to 10) |
| `body-shrink`, search | 34, 36 (36 to 39) | 10, 16 (14 to 16) |
| `body-shrink`, fallback | 5, 9 (9 to 9); search on pause 38 to 41 | 9, 11 (11 to 12); search on pause 5 to 9 |
| `label-0` | 3, 4 (4 to 5) | 5, 6 (6 to 7) |

Firefox's layout of `body` took 3 ms at 1x against Chromium's 0.7, and its
search 33 ms; this was not investigated ([Limits](#limits-of-the-evidence)).

### What a screen reader is given

`run.mjs ax` reads Chromium's accessibility tree (CDP
`Accessibility.getFullAXTree`) with the focus in the proxy, on S2's frame
with an empty paragraph ("Line one", an empty paragraph, "Line three after an
empty one", drawn wrapped after "an"), with "one" selected
(`results/ax-chromium.json`). Each proxy is named "Text: {frame name}", as
E4-44's copy says.

| Proxy | Role, state | Value given to the screen reader |
| --- | --- | --- |
| EditContext on the element holding the drawing | textbox, multi-line, editable rich text | the drawn pieces' text, "Line one\nLine three after an \nempty one": a line break at each drawn line, the empty paragraph lost |
| The same with the hidden copy inside | textbox, as above | the drawn text and then the copy: the story twice |
| EditContext on a layer over the drawing, with the hidden copy | textbox, as above | the story, "Line one\n\nLine three after an empty one" |
| Hidden textarea | textbox, multi-line, editable plain text | the story |
| Today's `contenteditable` (`RichTextEditor.svelte` as main renders it) | textbox "Edit text", multi-line, editable rich text | the story |

Chromium computes an EditContext element's value from the DOM text inside
it, the drawing's `aria-hidden` SVG text included, and never from the
EditContext's text. Put on its own layer, with a visually hidden copy of the
text inside and the DOM selection set in the copy to the story's selection
(a check confirms the DOM selection follows the story), it gives the same
value as the textarea and today's editor; the drawing outside it, marked
`aria-hidden`, is then not in the tree at all. The textarea needs nothing
more. The tree cannot show what Orca, VoiceOver or TalkBack actually speak,
nor whether they follow a caret in a 2 px textarea: that is E4-44's manual
check.

## Decision

### The proxy per browser

| Browser | Proxy |
| --- | --- |
| Chrome, Edge and other Chromium browsers on the desktop | EditContext, on a transparent layer over the frame, holding a visually hidden copy of the text with the DOM selection in it |
| Chrome on Android | EditContext as on the desktop if the owner's Gboard rows pass with it; otherwise the textarea, by E4-42's switch for that browser |
| Firefox | the hidden textarea |
| Safari on macOS, iPadOS and iOS | the hidden textarea |
| Any browser without EditContext | the hidden textarea |

The editor tests for `EditContext` in `window`, not for a user agent, and
E4-42's switch can force the textarea on a browser where a device row fails
with EditContext. EditContext is kept where it exists because it costs less
per key (p95 9.6 to 10.7 ms at 4x against 13.4 to 24.3 for the textarea),
does not grow with the text it holds, and takes each composed character's
bounds for the candidate window; the textarea is needed anyway for Firefox
and Safari. For E4-42, from the checks: the EditContext's element has
`caret-color: transparent`; Enter and the undo keys come from `keydown`; after each change the editor gives `updateSelection`,
`updateControlBounds` (the frame), `updateSelectionBounds` (the caret) and,
while composing, `updateCharacterBounds` from the engine's clusters. The
textarea is moved to the caret after each change and set at 16 px.

Not measured, for E4-42 and E4-44 to settle: the textarea and the hidden copy
holding only the edited paragraph, as E4-44 already says, rather than the
whole story, which would stop the textarea's cost growing with the story; a
selection across paragraphs then needs the copy to grow to the selected
paragraphs.

### What the engine returns for carets and selections

E4-41's call is an option of E4-14's `measureText` call, not a second call,
so that the lines drawn and the lines the caret moves on come from one
layout. With the layout it returns:

1. Per line: the UTF-16 start and end in the story, the line box's top and
   height, the baseline, the content's x and width, and the paragraph. An
   empty paragraph has a line.
2. Per cluster, in visual order within its line: the UTF-16 start and end,
   the line, the x and the advance (justification and letter spacing
   included), and flags: right-to-left, whitespace, word start, the cluster
   that ends a soft-wrapped line, a ligature's continuation.
3. The number of layouts the call made and the shrink scale, and, for the
   fallback, a layout at a scale the caller gives (one layout).

The editor's helpers live in TypeScript on that table: a point to an offset
(the line box, then the nearer half of a cluster), caret and selection
rectangles, previous and next cluster, Home and End of an engine line, Up
and Down at the same x, words (`Intl.Segmenter` on the story, or the
word-start flag) and paragraphs (line feeds). A pointer move needs no engine
call, and parley's cursor and selection model is not needed across the
boundary. At a soft wrap the same offset ends one line and starts the next:
the caret is drawn at the start of the next line unless it got there by End
or by a click past the line's end. The harness handles left-to-right text;
the direction flag is there for right-to-left, which 1.0 does not test
(decision 11). For a long story the call lays out and returns only the
edited paragraph and the editor redraws only its lines (`long` shows the
whole story missing at 4x); the offsets stay the story's.

### What a screen reader reads

With these proxies a screen reader is given a multi-line text box named
"Text: {frame name}" whose value is the text and whose selection is the
story's, as today's editor gives "Edit text" with its text. For EditContext
that holds only with the layer and the hidden copy above; on the element
holding the drawing, Chromium would read the drawn lines instead. Neither
proxy carries the run styles, so E4-44's announcement of a style change needs
a live region. What screen readers speak is not measured: Orca with Chromium
and Firefox, VoiceOver with Safari and TalkBack with Chrome on Android stay
E4-44's gate.

### Scope

- **IME composition and its candidate window at the caret (E4-48):
  confirmed.** Composition is drawn underlined from the engine's layout of
  the composing text and commits as one undo step through both proxies, and
  the bounds lie within one line of the caret, with scripted input in
  Chromium. The candidate window itself was not seen: E4-48's manual rows
  and the desktop row below.
- **Autocorrect and predictive text as replacements (E4-48): confirmed where
  the proxy receives them.** A replacement over the typed word arrives as a
  `textupdate` with its range through EditContext, or as an edit of the
  textarea's value, and both were applied, with CDP's replacement range. Real
  phone keyboards are the owner's rows; a browser where they fail turns
  autocorrect off on the proxy (`autocorrect="off"`, `autocapitalize="off"`,
  `spellcheck` false, which the harness's `?autocorrect=0` sets on either
  proxy), and the record of that row says so.
- **Auto-height while typing (E4-42): confirmed.** The frame's height comes
  from the one layout a keystroke makes; not measured apart.
- **The shrink-to-fit fallback: confirmed and needed.** A frame that wraps
  misses 16 ms with E4-10's search at 4x in every set (p95 25.5 to 31.5 ms)
  and in Firefox even at 1x (36 ms); laid out at its current scale while
  typing, and searched 500 ms after the last key, it costs p95 7.5 to
  14.9 ms at 4x. A frame that shrinks on one line, as every label today,
  needs no fallback: S2's closed form makes two layouts (p95 5.2 to 11.2 ms
  at 4x). A search started from the current scale would be cheaper while
  typing, but where fitting is not monotonic in the scale it can stop at
  another scale than the print's search from scratch, and the canvas must
  show the print's lines, so it was not pursued. The fixed-scale layout is
  an option of E4-10's fit in the SDK.
- **Editing text set along a path: deferred to 1.1, confirmed.** The spike
  did not build it and found nothing that changes it; such a frame keeps
  today's editor, with the jump.

### Sizes of E4-41 to E4-44 and E4-48

| Story | Was | Now | Why |
| --- | --- | --- | --- |
| E4-41 Place the caret and selection | L | L | The table and its helpers are small in the harness; the product's work is E4-14's call carrying the table per paragraph, the helpers with their tests, and drawing on the canvas. |
| E4-42 Type through the input proxy | L | L | Both proxies, the diff and the history by burst are proven in the harness. Left: run styles (bold, italic, underline), `patchElement` history, auto-height, one paragraph laid out and drawn per keystroke, the per-browser switch and the 120-frame check. The fixed-scale layout goes to E4-10, the hidden copy to E4-44. |
| E4-43 Touch, clipboard, keyboard moves | M | L | Keyboard moves are proven in the harness. Touch is not measured: the system's copy and paste menu opens for the browser's own selections, the drawn selection is not one, and no web API opens that menu. Unless the owner's phone shows a long press on the proxy opening it with Paste, E4-43 draws its own Cut, Copy and Paste menu on the Clipboard API next to its handles (L); if it does, M. |
| E4-44 Screen reader | M | M | The shape Chromium needs (layer, hidden copy, DOM selection) is found and built. Left: the copy per paragraph, the announcement of styles, axe, and the manual checks. |
| E4-48 IME and autocorrect | L | L | Composition, the underline, bounds, one-step commit and replacements work through both proxies with scripted input; what is left only real IMEs and phone keyboards show, and each fix found there costs a round on a device. |

With E4-43 at L the editor stories are 4 L and 1 M, 9 to 14 developer days,
inside decision 1's 15-day time box; with E4-43 at M, 8 to 13 as planned.

### The gate per browser and for the phone

Decision 1: a browser keeps the DOM editor where IME or autocorrect is not
reliable through the proxy, or where E4-44's check has not passed; the whole
engine-driven editor moves to 1.1 if the mid-range phone misses the 16 ms
keystroke p95 with the proxy.

| Browser | Proxy | IME and autocorrect through the proxy | Keystroke p95 with the proxy | Gate |
| --- | --- | --- | --- | --- |
| Chromium 156 on Linux | EditContext | Typing, undo, dead keys, composition and replacements pass, the last three synthetic. The ibus or fcitx candidate window and a real dead-key layout: not measured. | 4x: 9.6 to 10.7 ms in `body`; the shrink frame with the fallback 7.5 to 14.9 ms | **Go**, on condition that the desktop IME row passes; E4-44's Orca check follows. |
| Firefox 148 on Linux | textarea | Typing and undo pass; dead keys and composition only scripted. A real IME: not measured. | 1x: 6 ms in `body`, 9 ms with the fallback; no throttled number | **Go**, on the same condition; its keystroke on a slower machine is unknown. |
| WebKit 26.4 (WPE) on Linux | textarea | As Firefox. | 1x: 10 ms in `body`, 11 ms with the fallback | Shows WebKit's engine only; Safari is not measured. |
| Chrome on a mid-range Android phone, with Gboard | EditContext or textarea | Not measured: the owner's step. | **Not measured: the owner's step.** It decides decision 1's gate for the whole editor. | **Open.** |
| Safari on iPadOS or iOS | textarea | Not measured: the owner's step. | Not measured. | **Open.** |
| Safari on macOS; Chrome and Edge on Windows and macOS | as above | Not measured; not in the story's list. | Not measured. | Open; each needs its rows before its switch. |

The desktop at 4x does not stand in for the phone. S2's phone run found that
CDP throttling did not slow the phone's keystroke as it slows the desktop's,
and estimated a mid-range phone at 17 to 18 ms at the p95 without an editor.
The proxy adds little at 1x on the desktop (1.8 ms against S2's 1.7 at the
median) and about 2 ms at 4x (7.7 against 5.5), so the estimate does not
improve with the proxy: the phone is likely to need S2's fixes (opt-level 3,
one paragraph per keystroke, coalesced keystrokes), which E4-36 measures.

## Not measured, and who runs it

The harness on the spike branch serves itself (`README.md` there). In each
row, record pass or fail and what happened, the device, the system, the
browser and keyboard versions, and the proxy the header shows; the
**Report** button puts the last 300 events, the text and the browser in a
box to copy into the row.

**1. The phone's keystroke with the proxy (owner; decides decision 1).** On
a mid-range Android phone over adb wireless debugging, as for E4-36, from
`spikes/e4-40` on the branch, after `npm ci` in mb-studio and
`tools/build-wasm.sh`:

```sh
ADB_DEVICE=<host:port> nix develop --no-write-lock-file \
  "path:$HOME/projects-caddy/nix-dev-shells/android" -c ./phone-run.sh
```

The phone is unlocked and charged. The script serves the harness through
`adb reverse`, types into Chrome over CDP at 1x on the phone's own screen,
three runs of five per frame and proxy (EditContext on its layer with the
hidden copy where Chrome has it, then the textarea) with 45 s between runs,
and writes `results/phone-runs.txt` and `results/bench-phone-run-<n>.json`.
The gate is the median of the per-run p95 cost of `body` for the proxy
Chrome uses, against 16 ms; the fallback and `label-0` rows go in the
record too.

**2. Gboard on the same phone (owner; E4-48's Android gate).** Serve the
harness with `adb -s <host:port> reverse tcp:4197 tcp:4197` and, in the
`web` shell in `spikes/e4-40`, `node server.mjs`. In Chrome on the phone open
`http://localhost:4197/web/index.html?frame=body` and tap at the end of the
text.

- a. Predictive text: type "the quick brown fox jumps", taking two words
  from the suggestion strip. Each word appears once, with one space, and the
  caret follows.
- b. Autocorrect: type "teh" and a space. The frame shows "the ".
- c. Voice input: tap the microphone and say "voice input works". The words
  appear once.
- d. Hold Backspace, then swipe left from Backspace to delete a word.
- e. Touch: tap at a glyph's edge mid-line (the caret lands there); long
  press a word and drag across text, and record what appears: a selection,
  handles, the system's menu with Copy and Paste, or nothing.
- f. Optional, with Gboard's Japanese keyboard: type "nihongo" and pick
  日本語. The composing text is underlined and commits once; the frame draws
  three empty boxes, as DejaVu Sans has no CJK glyphs and CJK is not a 1.0
  script.
- g. Repeat a to f with `&proxy=textarea` added to the address.
- h. Repeat a and b with `&autocorrect=0`, for each proxy: whether Gboard
  stops suggesting and correcting.

**3. Safari on iPadOS or iOS (owner).** On the workstation, in the `web`
shell in `spikes/e4-40`, `E40_HOST=0.0.0.0 node server.mjs` prints
`http://<address>:4197/web/index.html`; the workstation's firewall must let
port 4197 in from the LAN. Open it in Safari with `?frame=body` (the header
says textarea) and tap at the end of the text.

- a to e as for Gboard, with QuickType's suggestions, autocorrect and
  dictation.
- f. Japanese keyboard (Romaji or Kana): type "nihongo" and pick 日本語 from
  the candidates. The composing text is underlined while composing and
  commits once; on an iPad with a hardware keyboard, the floating candidate
  window opens within one line of the caret. One Backspace then deletes one
  character.
- g. Chinese Pinyin keyboard: type "zhongwen" and pick 中文, with the same
  checks.
- h. With `&autocorrect=0`: whether QuickType stops correcting.

**4. Desktop IME and dead keys (a developer with a Linux desktop session,
or the owner).** Not set up on the headless host, as the spike's brief
asked. With ibus (ibus-mozc or ibus-anthy for Japanese, ibus-libpinyin for
Chinese) or fcitx5's equivalents, and the "English (US, intl., with dead
keys)" layout, serve the harness (`node server.mjs` in the `web` shell) and
open `http://127.0.0.1:4197/web/index.html?frame=body` in Chromium, in
Chromium with `&proxy=textarea`, and in Firefox.

- a. Dead keys: `'` then `e` gives é, `` ` `` then `a` gives à, `^` then
  `o` gives ô, `"` then `u` gives ü, each once at the caret.
- b. IME: type "nihongo" and "zhongwen". The composing text is underlined,
  the candidate window opens within one line of the caret (not at a corner
  of the window), the choice commits once, and Ctrl+Z removes it in one
  step.
- c. Repeat a and b in `?frame=body-shrink&fit=fallback`.

**5. Screen readers (E4-44).** Orca with Chromium and Firefox, VoiceOver
with Safari, TalkBack with Chrome on Android, on the proxies above; E4-44
owns the check.

## Limits of the evidence

- IME, dead-key and autocorrect results are synthetic. In Chromium, CDP's
  commands give the proxy trusted events of the shape a composition or a
  replacement has, which shows the proxy's handling, not what ibus, fcitx,
  Gboard or iOS send, nor where their windows open. In Firefox and WebKit the
  composition events were scripted and untrusted, and the dead key was the
  composed letter only.
- Headless browsers on Linux only. WebKit is Playwright's WPE MiniBrowser,
  not Safari. Firefox and WebKit are the `web` shell's builds, which speak
  the protocol of Playwright 1.59, so `run.mjs` drove them with
  playwright-core 1.59.1 (`E40_PLAYWRIGHT_CORE`) instead of mb-studio's
  Playwright 1.62.1.
- No touch was driven, not even Playwright's touch emulation, and no screen
  reader was run: the tree shows what Chromium gives a screen reader, not
  what one says.
- A desktop i7-13700K at 4x stands in for X2's reference, as in S2 and
  E2-41; it does not stand in for the phone (see the gate). The throttling
  slows the page only.
- The machine was shared with other agents: the one-minute load ran from 3.3
  to 34.7 across the Chromium sets. The p95 moved most: the textarea's in
  `body` at 4x was 13.4 ms in set 2 and 24.3 in set 1, and set 1's 1x and 6x
  rows were up to twice set 2's.
- Firefox laid `body` out in about 3 ms at 1x against Chromium's 0.7, and
  ran the search in 33 ms. Playwright's Firefox build, its 1 ms timers and
  the protocol attached to it may play a part; this was not investigated, and
  Firefox and WebKit have no throttled numbers. A desktop Firefox should be
  timed by hand before E4-42 turns its switch on.
- The harness is one frame on a page, not the app: E4-42's criterion at 4x
  measures the keystroke with Svelte, the canvas's other frames, the history
  and `patchElement`.
- S2's module on crates.io's parley 0.14.0, not E4's fork (`29fd529`) or
  E4-09's layout; S2 found the fork differs for soft hyphens only. One face,
  DejaVu Sans; CJK was checked as committed text, not drawn glyphs;
  left-to-right only.
- The harness holds the whole story in the textarea and lays out and draws
  the whole frame on each key; the per-paragraph forms the decision asks for
  are not measured.

## Harness

The harness is on the branch `spike/e4-40-text-input` of mb-studio, commit
`769a753`, folder `spikes/e4-40/`, kept and never merged, as E2-41's is. Its
`README.md` has the setup, the commands and the owner's steps; `results/`
holds every run this record cites: `checks-chromium.json`,
`checks-firefox.json` and `checks-webkit.json`; `bench-chromium.json`
(set 1), `bench-chromium-set2.json` and `bench-chromium-long.json` (set 2),
with their logs; `bench-firefox.json` and `bench-webkit.json`;
`edit-cost-chromium.json`; `ax-chromium.json`; and
`checks-ax-editcost-other.log`, the console of the last checks, tree, edit
cost and Firefox and WebKit runs.

- `engine/` is S2's module (`spikes/s2/textlayout/` at `3398782`), copied in
  the branch's first commit with S2's `Cargo.lock` and the parley engine
  only; the second commit adds the editor's table, E4-10's search for a frame
  that wraps (at most 11 layouts, a scale in permille), a layout at a given
  scale, and `tests/edit.rs`. `tools/build-wasm.sh` builds it with
  `cargo reapi --` and `wasm-opt -Oz` (1,141,850 bytes).
- `web/engine.js` is S2's loader and piece-mode drawing, copied, with the
  editor's call; `web/editor.js` and `web/index.html` are the editor and both
  proxies; `data/frames.json` holds the frames.
- `server.mjs` serves it on port 4197, on 127.0.0.1 or on the LAN; `run.mjs`
  (through `run.sh`) runs `checks`, `bench`, `bench-other`, `edit-cost`,
  `ax` and, on a phone over CDP, `bench-cdp`; `phone-run.sh` is the phone
  gate's run, after S2's.
