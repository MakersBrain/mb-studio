<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# E4-40: text input on an engine-drawn canvas

Decision record for story E4-40 of the
[E4 stories](../stories/e4-scene-backends.md#e4-40-spike-text-input-on-an-engine-drawn-canvas).
It answers how the editor takes typing, IME composition, autocorrect, touch
and screen readers on a text frame whose lines the engine draws, so that E4-41
to E4-44 and E4-48 are sized on evidence, and it gives decision 1's gates
their result where they can be measured without the owner's devices. Measured
on 2026-12-28 against mb-studio `3d2f412`, with spike S2's text module
(mb-printer-sdk `spike/s2-text-layout`, `3398782`, on crates.io's parley
0.14.0, opt-level "z") extended for the editor. The harness and every raw
result are on the kept branch `spike/e4-40-text-input` of mb-studio, commit
`3b11e7e` ([Harness](#harness)). The stories this record moves are amended
with it ([Stories amended](#stories-amended)).

Results marked **synthetic** come from CDP input commands (`Input.insertText`,
`Input.imeSetComposition`), Playwright key presses or scripted DOM events, not
from a real keyboard layout, IME or phone keyboard. No desktop IME (ibus or
fcitx), screen reader or touch device was run; those rows are named in [Not
measured](#not-measured-and-who-runs-it) with the steps that measure them.

## Question

On a frame the engine draws, which element takes the keyboard, the IME, the
phone keyboard and the screen reader in each browser; what must the engine
return so the editor can place the caret and the selection on the printed
lines; does a keystroke through that element still relay out and repaint
within 16 ms at the p95, also in a shrink-to-fit frame; and which parts of the
editor's scope hold?

## Answer

**The proxy is `EditContext` in Chromium and a hidden `textarea` elsewhere.**
In Chromium 156 both took typing, Backspace and Delete with their word forms,
Enter, undo and redo by typing burst, dead keys, IME composition and
autocorrect's replacements; in Firefox 148 and WebKit 26.4 the textarea took
the same typing, deleting and undo keys, while dead keys there were only the
composed letter and autocorrect was not driven. Every check passed. Dead keys,
composition and replacements were driven by CDP or scripted events only, so
IME and autocorrect are shown reliable through the proxy for the events
Chromium gives them, not for any real IME or phone keyboard. The EditContext
must sit on its own transparent element over the drawing, holding a visually
hidden copy of the text with the DOM selection in it, because Chromium gives a
screen reader the DOM under an EditContext's element, never the EditContext's
own text, as the EditContext specification says. That copy costs a key 4.0 ms
at 4x and 5.4 at 6x in S2's frame when its DOM selection is set at once, which
forces a layout in the key's handler, and 17.6 ms in a story of 5,287
characters; with the selection set after the frame has painted, 0.3 ms at 4x
and 1.2 at 6x, and 3.9 in the long story, the copy's own layout within the
frame. So the copy must hold only the edited paragraph, as E4-44 already says.

**The engine returns a table with the layout.** For each line its UTF-16
range, box, baseline, x and width; for each cluster its UTF-16 range, line, x,
advance and flags (direction, whitespace, word start, soft-wrap end, ligature
continuation). The editor places the caret and selection, hit-tests clicks and
moves by cluster, word and line from that table, without another engine call.
Returning it costs 0.1 to 0.3 ms at the median at 4x on top of S2's layout,
and up to 1.2 ms at the p95 in a story of 5,287 characters.

**The keystroke fits in Chromium through EditContext with its copy while the
machine is quiet. Under load the copy and the textarea miss, the textarea most
often; EditContext alone misses only in its pooled p95.** In S2's keystroke
frame (661 characters, justified), with the copy's selection set after the
frame, a key cost 7.7 ms at the median and 9.1 ms at the p95 at 4x (median of
the per-run p95s; pooled over every key, 9.7), at a load of 6 to 9, against
S2's 5.5 ms median and 6.0 to 9.6 ms p95 without an editor; EditContext alone
8.8, the copy set at once 14.7 and the textarea 11.5 at the p95. At 6x, at a
load of 5 to 10, the copy after the frame cost 13.0 at the p95. Run at 4x at a
load of 10 to 19, the per-run p95 went over 16 ms in 2 of five runs through
EditContext alone, 3 with the copy at once, 3 with it after the frame and 4
through the textarea: the copy after the frame cost 19.3 (pooled 38.7),
EditContext alone 11.4 (pooled 38.1), the textarea 28.1 (pooled 41.6). Over
the five sets that timed `body` at 4x, the textarea's p95 missed 16 ms in two
by the median of the per-run p95s and in three pooled (set 2: 13.4 ms, but
pooled 31.2), EditContext's in none by the median and in one pooled. The
textarea misses under load, and that matters, because it is Chrome on
Android's fallback if EditContext fails the owner's rows. A frame that wraps
and shrinks to fit misses with E4-10's search (up to 11 layouts, p95 24.6 to
44.3 ms at 4x over the sets), so the fallback holds: one layout at the current
scale while typing (p95 14.4 ms through EditContext with its copy), the text
running past the frame's bottom until typing pauses, then the search. A story
of 5,287 characters laid out whole misses at 4x too (p95 34.6 to 59.0 ms), so
a keystroke lays out and draws only its paragraph, as E4-42 already says.

**The gates.** Chromium, Firefox and WebKit on Linux pass what a headless
machine can check; each still needs its desktop IME row before its switch (and
E4-44's screen reader check), and Firefox's keystroke at X2 is unknown and at
risk. The phone's keystroke p95 with the proxy, which decides whether the
engine-driven editor stays in 1.0, and the Gboard and Safari rows are not
measured: they are the owner's steps below. The scope holds, with auto-height
kept but not measured. E4-43 moves from M to L unless the owner's phone shows
the system's copy and paste menu working through the proxy; E4-44 stays M with
the copy's selection set after the frame.

## Evidence

### The harness

The harness is an editor on one text frame, outside the app. The frame is laid
out by S2's module, built to WebAssembly as S2 built it, and drawn as S2's
piece-mode SVG (one `<text>` per run on a line, at the engine's x and
baseline). The editor keeps the story as text and runs, as v6 does, and does
everything else from the engine's result: the caret, the selection, the
composition underline, clicks and drags, double and triple clicks, arrows,
Home and End, Up and Down by the engine's lines, word moves, undo and redo by
typing burst, paste, and the shrink-to-fit frame laid out either with E4-10's
search on every keystroke or at its current scale until typing pauses for 500
ms. The input proxy is one of:

- **EditContext** on the frame's element (Chromium). Its `textupdate`,
  `textformatupdate` and `characterboundsupdate` events drive the story; the
  editor gives it `updateControlBounds`, `updateSelectionBounds` and the
  character bounds of a composition after each keystroke.
- **EditContext with the copy**: the EditContext on a transparent layer over
  the drawing, holding a visually hidden copy of the story whose DOM selection
  follows the story's ([What a screen reader is
  given](#what-a-screen-reader-is-given)). The copy follows each edit in one
  of three forms: its text replaced and the DOM selection set at once ("copy,
  at once"); its text edited with `replaceData` on the changed range and the
  selection set at once ("copy, replaceData"); or edited with `replaceData`
  and the selection set after the next frame has painted ("copy, after the
  frame").
- **A hidden `textarea`** kept under the caret: 2 px wide, one line high,
  transparent, `white-space: pre`, at 16 px so that iOS does not zoom when it
  takes focus. It holds the whole story; the editor reads each change as a
  diff of its value against the story (the change ends at or before the
  caret), and takes composition from its composition events.

Both proxies take Ctrl+Z and Ctrl+Y (and `historyUndo` from `beforeinput`) for
the story's own history, and both leave arrows, Home and End to the editor,
because only the engine knows the lines. Four frames are typed into: S2's
keystroke frame (`body`, 661 characters in one paragraph, justified, four
runs, DejaVu Sans 3.5 mm in 110 mm); the same text in a 110 x 45 mm frame set
to shrink-to-fit that wraps (`body-shrink`, so E4-10's search runs); S2's
label `label-0`, which shrinks to fit on one line as labels do today and which
S2's closed form lays out twice; and `body` eight times as eight paragraphs
(`long`, 5,287 characters, 104 lines). S2's 13 stress frames are in the data
too, for the engine's test and for trying by hand. No frame set to auto-height
was typed into.

### What the engine returns

The module returns S2's result for the frame and, for the editor, a table in
UTF-16 offsets, the units of EditContext and of a textarea's selection
(`EditLine` and `EditCluster`, `engine/src/lib.rs`):

- per line: the text range, the line box's top and height, the baseline, the x
  and width of the line's content, and the paragraph;
- per cluster, in visual order: the text range, the line, the x (with parley's
  justification and letter-spacing gaps already in the advance), the advance,
  and flags for right-to-left, whitespace, word start, the cluster that ends a
  soft-wrapped line, and a ligature's continuation;
- the number of layouts the call made, and the shrink scale.

A paragraph that is empty still gets a line box, so the caret has a place on
it. A test checks on all 17 frames that the clusters tile each line, agree
with the glyphs' x to 0.1 µm and cover every UTF-16 unit but line feeds once
(`engine/tests/edit.rs`; `cargo reapi -- test --release --locked`, 3 passed
with Rust 1.98.0 and with the makersbrain shell's 1.99.1).

Two gaps in the table, for E4-41 and E4-14:

- **Soft hyphens.** On parley 0.14.0 a soft hyphen at a break is a cluster of
  no advance, and S2 draws the hyphen after it, outside the table: the test
  skips that glyph. With the MakersBrain fork's soft hyphen fix
  (linebender/parley#999, which E4-01 pins) parley draws the hyphen itself and
  counts its width, and the hyphen belongs to the soft hyphen's cluster;
  `tests/edit.rs` can then drop its exception.
- **Bidirectional text.** A cluster carries a right-to-left bit, not its
  embedding level, and the table has no caret affinity at a change of
  direction, only at a soft wrap. That is enough for 1.0, which does not test
  right-to-left text (decision 11), and is written down here for the release
  that does.

What the table costs, from `run.mjs edit-cost` (200 calls a frame after 30 to
warm up, S2's call against the one that adds the table, both with the JSON
request and the parse; `results/edit-cost-chromium.json`), median and p95 in
ms:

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
passed: 108 in Chromium over four proxies (EditContext, the copy at once, the
copy after the frame, the textarea), 36 of them synthetic, and 21 each in
Firefox and WebKit, 3 of them synthetic (`results/checks-chromium.json`,
`checks-firefox.json`, `checks-webkit.json`, each with a `summary`). The
results also hold, not counted as checks, one entry per proxy saying which
proxy the page chose and two or three that keep the events seen, for the
record.

| Check | Chromium, EditContext (all three forms) | Chromium, textarea | Firefox and WebKit, textarea |
| --- | --- | --- | --- |
| Typing; Backspace; Delete; Ctrl+Backspace; Ctrl+Delete; Enter | pass | pass | pass |
| Undo by burst (Ctrl+Z), redo (Ctrl+Shift+Z, Ctrl+Y) | pass | pass | pass |
| Proxy bounds within one line of the caret after typing | pass | pass | pass |
| The hidden copy holds the text and the caret after typing, and its DOM selection follows the story's | pass (the copy's two forms) | | |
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
`textupdate`, so they are taken from `keydown`, while Backspace, Delete,
Ctrl+Backspace and Ctrl+Delete do arrive as `textupdate`.

### Keystroke cost

`run.mjs bench` types into each proxy in Chromium with CDP
`Emulation.setCPUThrottlingRate` at 1x, 4x and 6x: per run, a new page, 10
warm-up keys, then two rounds of "Added words typed at the end of the text "
and eight Backspaces, 98 keys, each waited for before the next. The **cost**
of a key is S2's "keystroke to paint" plus the editor's own share: from the
key event's time stamp to the handler (dispatch), the handler's work (the
story, the layout, drawing the frame, the caret, the proxy's bounds and the
hidden copy), the time of the proxy's other handlers for the same key
(composition formats and character bounds), and from the next animation frame
to a message after that frame's paint. The wait for the display's next frame
is left out, as in S2; the raw time from the key to after the paint, which
includes it, is in the results. Each value below is the median over five runs
of the per-run median, then the median of the five per-run p95s with their
range, then the p95 pooled over all keys of the five runs, in ms.

The decisive set is **paired**: each of the five runs goes through every proxy
in turn, so that a change in the machine's load falls on all of them alike
(`results/bench-chromium-paired.json`; a shared 24-thread i7-13700K, at a
one-minute load of 9 to 22 at 1x, 10 to 23 at 4x, 4 to 32 at 6x). Long stories
come from `bench-chromium-paired-long.json` (load 3.0 to 25.7). Each cell is
the median, the p95 with its range, and the pooled p95:

| Frame | Proxy | 1x | 4x | 6x |
| --- | --- | --- | --- | --- |
| `body` | EditContext | 2.4, 2.9 (2.1 to 13.2), 10.7 | 7.7, 11.4 (8.7 to 53.4), 38.1 | 9.5, 11.6 (10.9 to 12.2), 11.6 |
| `body` | EditContext + copy, at once | 3.8, 4.9 (3.4 to 11.3), 6.1 | 12.5, 21.4 (13.6 to 56.0), 43.2 | 14.9, 16.9 (16.6 to 17.5), 16.9 |
| `body` | EditContext + copy, after the frame | 2.5, 3.3 (2.2 to 15.4), 9.0 | 10.9, 19.3 (9.2 to 48.6), 38.7 | 10.7, 13.0 (12.3 to 13.4), 13.2 |
| `body` | textarea | 3.1, 4.2 (3.1 to 17.3), 10.8 | 9.9, 28.1 (11.0 to 58.4), 41.6 | 14.2, 20.3 (15.9 to 25.4), 19.3 |
| `body-shrink`, search | EditContext | 5.7, 6.7 (6.1 to 20.4), 13.7 | 23.7, 26.5 (24.1 to 65.2), 32.2 | 34.4, 36.2 (34.5 to 38.3), 36.6 |
| `body-shrink`, search | EditContext + copy, at once | 6.8, 14.4 (7.4 to 23.3), 16.9 | 30.9, 42.6 (29.6 to 186.8), 79.3 | 40.4, 45.6 (43.4 to 81.1), 62.0 |
| `body-shrink`, search | EditContext + copy, after the frame | 6.0, 9.2 (5.9 to 22.3), 15.8 | 25.6, 31.5 (28.5 to 56.9), 43.6 | 36.6, 43.7 (37.4 to 293.4), 206.0 |
| `body-shrink`, search | textarea | 6.3, 7.2 (6.6 to 30.5), 21.7 | 25.7, 30.0 (27.0 to 36.4), 34.5 | 37.8, 41.2 (38.9 to 143.4), 121.3 |
| `body-shrink`, fallback | EditContext | 2.1, 2.6 (2.1 to 9.2), 5.8 | 10.0, 14.0 (10.9 to 34.9), 16.7 | 11.2, 15.2 (12.1 to 23.4), 20.0 |
| `body-shrink`, fallback | EditContext + copy, at once | 3.2, 3.8 (2.7 to 5.0), 4.4 | 12.6, 17.6 (14.5 to 22.9), 19.9 | 16.5, 19.2 (17.4 to 28.8), 23.7 |
| `body-shrink`, fallback | EditContext + copy, after the frame | 2.3, 2.8 (2.1 to 8.3), 4.0 | 10.3, 14.4 (9.2 to 20.2), 14.7 | 12.5, 16.8 (12.9 to 57.1), 39.5 |
| `body-shrink`, fallback | textarea | 2.6, 3.8 (3.4 to 4.5), 3.8 | 13.8, 22.6 (10.2 to 54.5), 36.2 | 15.1, 22.8 (19.8 to 98.1), 75.3 |
| `label-0` | EditContext | 1.3, 1.6 (1.4 to 8.4), 5.8 | 3.3, 4.8 (3.8 to 8.5), 6.4 | 28.3, 52.7 (8.6 to 86.0), 52.8 |
| `label-0` | EditContext + copy, at once | 1.9, 2.7 (2.1 to 3.4), 2.8 | 5.5, 7.4 (6.2 to 11.1), 9.0 | 41.6, 66.9 (18.7 to 95.7), 70.5 |
| `label-0` | EditContext + copy, after the frame | 1.3, 1.6 (1.4 to 5.8), 4.0 | 3.3, 4.8 (4.3 to 6.6), 5.2 | 12.4, 38.0 (9.8 to 49.2), 39.2 |
| `label-0` | textarea | 1.6, 2.0 (1.6 to 2.4), 2.1 | 4.2, 5.5 (5.1 to 7.3), 6.4 | 13.1, 28.8 (10.8 to 79.2), 52.4 |
| `long` | EditContext | 7.4, 10.3 (9.8 to 12.0), 11.0 | 27.2, 34.6 (33.7 to 36.7), 34.9 | |
| `long` | EditContext + copy, at once | 12.1, 15.5 (14.3 to 16.5), 15.5 | 44.8, 59.0 (55.7 to 60.1), 57.3 | |
| `long` | EditContext + copy, after the frame | 8.7, 12.2 (11.4 to 14.0), 12.2 | 31.1, 44.7 (42.6 to 85.1), 47.1 | |
| `long` | textarea | 8.8, 11.8 (10.6 to 13.8), 12.0 | 31.2, 40.9 (39.1 to 95.9), 70.7 | |

The load moved within the paired set: its 4x rows ran at 10 to 23, where slow
runs raised every proxy's per-run p95s (in `body`, 2 to 4 of five runs over 16
ms), as the ranges and the pooled p95s show; its 6x `body` rows ran at 5 to 10
and are the cleanest, and its 6x `label-0` rows ran at 18 to 32 and say
nothing. The paired run of the long story timed `body` at 4x again at a load
of 6 to 9.

The copy's forms in `body` and `long` at 4x, from the paired runs of the long
story (median, p95 and pooled p95, then what each adds to EditContext alone at
the median):

| Frame | EditContext | Copy, at once | Copy, replaceData | Copy, after the frame | Textarea |
| --- | --- | --- | --- | --- | --- |
| `body` | 7.4, 8.8, 8.8 | 11.4, 14.7, 14.2 (+4.0) | 10.9, 13.0, 13.2 (+3.5) | 7.7, 9.1, 9.7 (+0.3) | 9.3, 11.5, 11.8 (+1.9) |
| `long` | 27.2, 34.6, 34.9 | 44.8, 59.0, 57.3 (+17.6) | 44.1, 52.0, 52.0 (+16.9) | 31.1, 44.7, 47.1 (+3.9) | 31.2, 40.9, 70.7 (+4.0) |

The copy at once forces a layout of the page when it sets the DOM selection
right after the text changed, in the key's handler (its work grows by 3.6 ms
in `body` and 14.4 in `long` at the median), and the frame's own layout
follows. Editing the copy with `replaceData` instead of replacing its text
changes little: the selection is the cost. Set after the frame, the selection
finds the layout done and takes 0.0 ms at the median and 0.6 at the p95; its
handler runs before the sample takes its paint time, so the harness counts it
in the key's paint share as well, and the record errs on the conservative
side. The copy's own layout then falls in the frame: 0.4 ms more paint in
`body` and 3.4 in `long`, the late selection included, which is why the copy
must hold only the edited paragraph.

Gboard sends Latin words as composition updates, not key events. With
`E40_INPUT=compose` each letter is a composition update of the word so far
(`Input.imeSetComposition`) and the space commits the word
(`Input.insertText`); Backspace stays a key. Such a sample has no key event,
so no dispatch share, and its other handlers (`textformatupdate`,
`characterboundsupdate`) are counted
(`results/bench-chromium-paired-compose.json`):

| Frame | Proxy | 1x | 4x |
| --- | --- | --- | --- |
| `body` | EditContext | 2.1, 2.5 (2.3 to 9.5), 7.1 | 6.8, 9.3 (8.6 to 14.4), 11.2 |
| `body` | EditContext + copy, at once | 2.9, 3.6 (3.5 to 5.6), 5.0 | 10.5, 13.1 (12.6 to 15.4), 13.8 |
| `body` | EditContext + copy, after the frame | 2.1, 2.6 (2.3 to 2.9), 2.7 | 6.9, 9.1 (8.1 to 18.6), 9.8 |
| `body` | textarea | 2.4, 3.8 (2.9 to 4.4), 3.7 | 9.3, 13.7 (12.9 to 23.6), 17.7 |
| `body-shrink`, fallback | EditContext | 1.8, 2.3 (1.9 to 4.9), 3.5 | 6.7, 8.9 (6.7 to 10.3), 9.1 |
| `body-shrink`, fallback | EditContext + copy, at once | 2.9, 4.0 (3.6 to 10.5), 4.8 | 12.0, 17.0 (11.3 to 54.4), 40.8 |
| `body-shrink`, fallback | EditContext + copy, after the frame | 1.9, 2.5 (2.3 to 8.6), 3.9 | 7.5, 10.9 (8.3 to 34.2), 21.8 |
| `body-shrink`, fallback | textarea | 3.4, 4.5 (2.7 to 15.5), 9.5 | 9.6, 14.6 (11.1 to 46.7), 26.9 |

The earlier sets are kept. Sets 1 and 2 (`results/bench-chromium.json`,
`bench-chromium-set2.json`, `bench-chromium-long.json`; load 3.3 to 34.7)
measured the copy at once with its update outside the timed window, so their
"EditContext + copy" rows are superseded; their other rows stand. Set 3
(`results/bench-chromium-set3.json`, load 2.3 to 31.6) ran each proxy's five
runs in a row with every form timed, and gave at 4x in `body` (median, p95)
6.1, 7.3 through EditContext, 10.4, 12.0 with the copy at once, 16.3, 23.1
with it edited by replaceData and 13.7, 20.3 with its selection after the
frame; the last two ran as the load rose from 12 to 18, EditContext at 5.9 to
7.2 and the copy at once at 4.5 to 4.7, which is why the paired set was run.
In `body` at 4x the five sets give, as the median of the per-run p95s against
the pooled p95, through the textarea: set 1 24.3 against 24.3 ms, set 2 13.4
(10.8 to 41.5) against 31.2, set 3 10.8 against 10.9, the paired set 28.1
against 41.6, and its long story's run 11.5 against 11.8; and through
EditContext alone: 10.7 against 10.7, 9.9 against 10.8, 7.3 against 7.3, 11.4
against 38.1, and 8.8 against 8.8. The textarea costs about 1 ms before the
handler runs, while the browser edits its own copy of the story, and about 2
ms more to paint at 4x (3.5 at 6x), as it is moved and laid out again, and in
`long` its cost grows with the text it holds.

Where the time goes at 4x in `body` (the paired run of the long story, at a
load of 6 to 9, medians): through EditContext, dispatch 0.5, layout 2.8 (the
engine call and the editor's index of the table), drawing the frame 1.3, paint
2.3; through the textarea, dispatch 1.6 and paint 4.1. In `long` the layout is
15.0 ms and the drawing 5.7 at 4x, both for the whole story, of which a
keystroke changes one paragraph of eight. When typing pauses in the fallback,
the search took 20.7 to 28.6 ms at 4x in the paired set, once (34.5 and 77.4
in two runs through the textarea under load).

Firefox and WebKit have no CPU throttling, so `run.mjs bench-other` ran the
textarea at 1x, three runs a frame (`results/bench-firefox.json`,
`bench-webkit.json`, load 2.3 to 4.0; Firefox's timers have 1 ms steps),
median, p95 (range), pooled:

| Frame | Firefox 148, textarea | WebKit 26.4, textarea |
| --- | --- | --- |
| `body` | 5, 6 (6 to 8), 7 | 7, 10 (9 to 10), 10 |
| `body-shrink`, search | 34, 36 (36 to 39), 37 | 10, 16 (14 to 16), 15 |
| `body-shrink`, fallback | 5, 9 (9 to 9), 9; search on pause 38 to 41 | 9, 11 (11 to 12), 11; search on pause 5 to 9 |
| `label-0` | 3, 4 (4 to 5), 4 | 5, 6 (6 to 7), 6 |

Firefox's layout of `body` took 3 ms at 1x against Chromium's 0.7, and its
search 33 ms; this was not investigated ([Limits](#limits-of-the-evidence)).

### What a screen reader is given

`run.mjs ax` reads Chromium's accessibility tree (CDP
`Accessibility.getFullAXTree`) with the focus in the proxy, on S2's frame with
an empty paragraph ("Line one", an empty paragraph, "Line three after an empty
one", drawn wrapped after "an"), with "one" selected
(`results/ax-chromium.json`). Each proxy is named "Text: {frame name}", as
E4-44's copy says.

| Proxy | Role, state | What the tree gives |
| --- | --- | --- |
| EditContext on the element holding the drawing | textbox, multi-line, editable rich text, no children | a value made of the drawn pieces' text, "Line one\nLine three after an \nempty one" (a line break at each drawn line, the empty paragraph lost), and nothing to read inside: wrong or empty, depending on how the screen reader reads |
| The same with the hidden copy inside | textbox, as above | the drawn text and then the copy: the story twice |
| EditContext on a layer over the drawing, with the hidden copy | textbox, as above | the story, "Line one\n\nLine three after an empty one" |
| Hidden textarea | textbox, multi-line, editable plain text | the story |
| Today's editor's markup (a `role="textbox"` element with one span per run, as `RichTextEditor.svelte` renders it on main, not the component itself) | textbox "Edit text", multi-line, editable rich text | the story |

Chromium computes an EditContext element's value from the DOM text inside it,
the drawing's `aria-hidden` SVG text included, and never from the
EditContext's text. That is what the W3C EditContext specification asks
(Introduction, "Accessibility"): an EditContext's text is not exposed to
assistive technologies, so the author renders the content to the DOM in an
accessible form, gives the element `role="textbox"`, a label and
`aria-multiline`, and keeps the DOM selection in step with the EditContext's.
Put on its own layer, with a visually hidden copy of the text inside and the
DOM selection set in the copy to the story's selection, the EditContext gives
the same value as the textarea and today's editor; the drawing outside it,
marked `aria-hidden`, is then not in the tree at all. The textarea needs
nothing more. The specification also asks that a canvas editor's alternative
content lie where the text is drawn; the harness's copy lies in a 1 px box.
The tree cannot show what Orca, VoiceOver or TalkBack actually speak, nor
whether they follow a caret in a 2 px textarea or find the copy by touch: that
is E4-44's manual check.

## Decision

### The proxy per browser

| Browser | Proxy |
| --- | --- |
| Chrome, Edge and other Chromium browsers on the desktop | EditContext, on a transparent layer over the frame, holding a visually hidden copy of the text whose DOM selection is set after the frame |
| Chrome on Android | EditContext as on the desktop if the owner's Gboard rows pass with it; otherwise the textarea, by E4-42's switch for that browser |
| Firefox | the hidden textarea |
| Safari on macOS, iPadOS and iOS | the hidden textarea |
| Any browser without EditContext | the hidden textarea |

The editor tests for `EditContext` in `window`, not for a user agent, and
E4-42's switch can force the textarea on a browser where a device row fails
with EditContext. EditContext is kept where it exists because it costs less
per key than the textarea, also with its copy (p95 at 4x 9.1 against 11.5 ms
on a quiet machine, 19.3 against 28.1 under load), misses less often under
load, and takes each composed character's bounds for the candidate window; the
textarea is needed anyway for Firefox and Safari. For E4-42, from the checks:
the EditContext's element has `caret-color: transparent`; Enter and the undo
keys come from `keydown`; after each change the editor gives
`updateSelection`, `updateControlBounds` (the frame), `updateSelectionBounds`
(the caret) and, while composing, `updateCharacterBounds` from the engine's
clusters. The textarea is moved to the caret after each change and set at 16
px.

Not measured, for E4-42 and E4-44 to settle: the textarea and the hidden copy
holding only the edited paragraph, as E4-44 already says, rather than the
whole story, which would stop their cost growing with the story; a selection
across paragraphs then needs the copy to grow to the selected paragraphs.

### What the engine returns for carets and selections

E4-41's call is an option of E4-14's `measureText` call, not a second call, so
that the lines drawn and the lines the caret moves on come from one layout.
With the layout it returns:

1. Per line: the UTF-16 start and end in the story, the line box's top and
   height, the baseline, the content's x and width, and the paragraph. An
   empty paragraph has a line.
2. Per cluster, in visual order within its line: the UTF-16 start and end, the
   line, the x and the advance (justification and letter spacing included),
   and flags: right-to-left, whitespace, word start, the cluster that ends a
   soft-wrapped line, a ligature's continuation. With the fork's soft hyphen
   fix, a hyphen at a break belongs to its soft hyphen's cluster.
3. The number of layouts the call made and the shrink scale, and, for the
   fallback, a layout at a scale the caller gives (one layout).

The editor's helpers live in TypeScript on that table: a point to an offset
(the line box, then the nearer half of a cluster), caret and selection
rectangles, previous and next cluster, Home and End of an engine line, Up and
Down at the same x, words (`Intl.Segmenter` on the story, or the word-start
flag) and paragraphs (line feeds). A pointer move needs no engine call, and
parley's cursor and selection model is not needed across the boundary. At a
soft wrap the same offset ends one line and starts the next: the caret is
drawn at the start of the next line unless it got there by End or by a click
past the line's end. The harness handles left-to-right text; the direction bit
is there for right-to-left, with no level and no affinity at a change of
direction, which 1.0 does not need (decision 11). For a long story the call
lays out and returns only the edited paragraph and the editor redraws only its
lines (`long` shows the whole story missing at 4x); the offsets stay the
story's.

### What a screen reader reads

With these proxies a screen reader is given a multi-line text box named "Text:
{frame name}" whose value is the text and whose selection is the story's, as
today's editor gives "Edit text" with its text. For EditContext that holds
only with the layer and the hidden copy above; on the element holding the
drawing, Chromium would give the drawn lines or nothing. The copy is E4-44's
to build and to keep cheap: set its DOM selection after the frame (a forced
layout of about 4.0 ms a key at 4x otherwise), edit it in place or hold it per
paragraph so its layout does not grow with the story, and lay its lines over
the drawn ones if touch exploration needs it, as the specification asks.
Neither proxy carries the run styles, so E4-44's announcement of a style
change needs a live region. What screen readers speak is not measured: Orca
with Chromium and Firefox, VoiceOver with Safari and TalkBack with Chrome on
Android stay E4-44's gate.

### Scope

- **IME composition and its candidate window at the caret (E4-48):
  confirmed.** Composition is drawn underlined from the engine's layout of the
  composing text and commits as one undo step through both proxies, and the
  bounds lie within one line of the caret, with scripted input in Chromium.
  The candidate window itself was not seen: E4-48's manual rows and the
  desktop row below.
- **Autocorrect and predictive text as replacements (E4-48): confirmed where
  the proxy receives them.** A replacement over the typed word arrives as a
  `textupdate` with its range through EditContext, or as an edit of the
  textarea's value, and both were applied, with CDP's replacement range. Real
  phone keyboards are the owner's rows; a browser where they fail turns
  autocorrect off on the proxy (`autocorrect="off"`, `autocapitalize="off"`,
  `spellcheck` false, which the harness's `?autocorrect=0` sets on either
  proxy), and the record of that row says so.
- **Auto-height while typing (E4-42): kept in scope, not measured.** No
  auto-height frame was typed into. The frame's height comes from the same
  single layout a keystroke makes, so it should cost no more than `body`.
- **The shrink-to-fit fallback: confirmed and needed.** (Note of 2026-12-29:
  v6's `shrink-to-fit` never wraps, decision 14 of the E4 stories, so
  `body-shrink` stands for a frame 1.0 does not have; the fallback serves a
  frame whose search misses 16 ms, such as a story of many paragraphs.) A frame
  that wraps
  misses 16 ms with E4-10's search at 4x in every set (p95 24.6 to 44.3 ms
  over sets 1 to 3, 26.5 to 42.6 in the paired set) and in Firefox even at 1x
  (36 ms). Laid out at its current scale while typing, and searched 500 ms
  after the last key, it costs exactly one layout a key (p95 at 4x 14.0 to
  22.6 ms over the proxies at a load of 15 to 23, 8.1 through EditContext
  alone in set 3 at a load of 5). What the user sees: while typing, the lines
  are not the print's, since the text keeps its size and runs past the frame's
  bottom (the check records it overflowing); when typing pauses, it shrinks
  back into the frame, at the scale the print uses, with its line breaks
  moving. A frame that shrinks on one line, as every label today, needs no
  fallback: S2's closed form makes two layouts (p95 4.8 to 7.4 ms at 4x). A
  search started from the current scale would show the print's lines while
  typing when it lands, but its cost has no tight bound when the scale
  changes, as it does on about one key in five to nine in `body-shrink` (a
  review's probe counted 18 of 97 keys typed at the end and 11 of 97 typed
  mid-text), more than the 5 % a p95 allows, while the fallback's is exactly
  one layout; so the fallback is kept. The fixed-scale layout is an option of
  E4-10's fit in the SDK.
- **Editing text set along a path: deferred to 1.1, confirmed.** The spike did
  not build it and found nothing that changes it; such a frame keeps today's
  editor, with the jump.

### Sizes of E4-41 to E4-44 and E4-48

| Story | Was | Now | Why |
| --- | --- | --- | --- |
| E4-41 Place the caret and selection | L | L | The table and its helpers are small in the harness; the product's work is E4-14's option carrying the table per paragraph, the helpers in TypeScript with their tests, and drawing on the canvas. |
| E4-42 Type through the input proxy | L | L | Both proxies, the diff and the history by burst are proven in the harness. Left: run styles (bold, italic, underline), `patchElement` history, auto-height, one paragraph laid out and drawn per keystroke, the per-browser switch and the 120-frame check. The fixed-scale layout goes to E4-10, the hidden copy to E4-44. |
| E4-43 Touch, clipboard, keyboard moves | M | L | Keyboard moves are proven in the harness. Touch is not measured: the system's copy and paste menu opens for the browser's own selections, the drawn selection is not one, and no web API opens that menu. Unless the owner's phone shows a long press on the proxy opening it with Paste, E4-43 draws its own Cut, Copy and Paste menu on the Clipboard API next to its handles (L); if it does, M. |
| E4-44 Screen reader | M | M | The shape Chromium needs (layer, hidden copy, DOM selection) is found and built, and its cost is known with the cure: the selection set after the frame. Left: the copy per paragraph, the announcement of styles, axe, and the manual checks. If TalkBack or VoiceOver needs the copy laid over the drawn lines for touch exploration, as the specification asks, E4-44 becomes L. |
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
| Chromium 156 on Linux | EditContext with its copy | Typing, undo, dead keys, composition and replacements pass, the last three synthetic. The ibus or fcitx candidate window and a real dead-key layout: not measured. | `body` at 4x, with the copy's selection after the frame: 9.1 ms on a quiet machine (pooled 9.7; 14.7 with it set at once), 19.3 under load (pooled 38.7). The shrink frame with the fallback: 14.4 under load | **Go**, on condition that the desktop IME row passes; E4-44's Orca check follows. |
| Chromium 156 on Linux, if forced to the textarea | textarea | As above. | `body` at 4x: 11.5 ms on a quiet machine, 28.1 under load (pooled 41.6) | Misses under load; it matters as Android's fallback. |
| Firefox 148 on Linux | textarea | Typing and undo pass; dead keys and composition only scripted, autocorrect not driven. A real IME: not measured. | 1x: 6 ms in `body`, 9 ms with the fallback; **keystroke at X2 unknown, at risk**: its layout is about four times Chromium's and its search takes 34 to 36 ms at 1x | **Go** on typing, on the same condition; its keystroke must be timed on a desktop Firefox before its switch. |
| WebKit 26.4 (WPE) on Linux | textarea | As Firefox. | 1x: 10 ms in `body`, 11 ms with the fallback | Shows WebKit's engine only; Safari is not measured. |
| Chrome on a mid-range Android phone, with Gboard | EditContext or textarea | Not measured: the owner's step. | **Not measured: the owner's step.** It decides decision 1's gate for the whole editor. | **Open.** |
| Safari on iPadOS or iOS | textarea | Not measured: the owner's step. | Not measured. | **Open.** |
| Safari on macOS; Chrome and Edge on Windows and macOS | as above | Not measured; not in the story's list. | Not measured. | Open; each needs its rows before its switch. |

The desktop at 4x does not stand in for the phone. S2's phone run found that
CDP throttling did not slow the phone's keystroke as it slows the desktop's,
and estimated a mid-range phone at 17 to 18 ms at the p95 without an editor.
The editor with EditContext and its copy adds 0.8 ms to S2's median at 1x on
the desktop (2.5 against 1.7) and 2.4 ms at 6x (10.7 against 8.3), so the
estimate does not improve with the proxy: the phone is likely to need S2's
fixes (opt-level 3, one paragraph per keystroke, coalesced keystrokes), which
E4-36 measures.

### Stories amended

The stories in `docs/stories/e4-scene-backends.md` follow this record: E4-10
gains the layout at a given scale for the fallback; E4-14 gains the editor's
table as a `measureText` option; E4-41 builds its helpers in TypeScript on
that table instead of on parley's cursor and selection model; E4-42's switch
also chooses the proxy, so that it can force the textarea where a device row
fails with EditContext; E4-43 is L, or M if the owner's phone shows the
system's menu working through the proxy; E4-44 gains the hidden copy and its
cost, and is M, or L if a screen reader's touch exploration needs the copy's
lines laid over the drawn ones. The summary's counts follow E4-43.

## Not measured, and who runs it

The harness on the spike branch serves itself; its `README.md` has the same
steps. Every command runs in a dev shell, with
`S=path:$HOME/projects-caddy/nix-dev-shells`, from `spikes/e4-40` in a
checkout of origin's `spike/e4-40-text-input` that sits beside mb-printer-sdk,
mb-studio-sdk and mb-ui, as mb-studio's own does. Set up once, from the
checkout's root:

```sh
nix develop --no-write-lock-file "$S/web" -c npm ci
cd spikes/e4-40
nix develop --no-write-lock-file "$S/makersbrain" -c tools/build-wasm.sh
```

The makersbrain shell's own Rust (1.99.1) builds the module; the results were
built with 1.98.0, the SDKs' toolchain (README). In each row, record pass or
fail and what happened, the device, the system, the browser and keyboard
versions, and the proxy the header shows; the **Report** button puts the last
300 events, the text and the browser in a box to copy into the row.

**1. The phone's keystroke with the proxy (owner; decides decision 1).** On a
mid-range Android phone over adb wireless debugging, as for E4-36, unlocked
and charged:

```sh
ADB_DEVICE=<host:port> nix develop --no-write-lock-file "$S/android" -c ./phone-run.sh
```

The script sets up the adb forwards, types into Chrome over CDP at 1x on the
phone's own screen through EditContext with its copy where Chrome has it (the
selection after the frame, then at once) and through the textarea, three runs
of five per frame and proxy with 45 s between runs, and writes
`results/phone-runs.txt`, `results/bench-phone-run-<n>.json` (CDP key events,
four frames) and `results/bench-phone-run-<n>-compose.json` (composition
updates as Gboard sends Latin words, `body` and the shrink-to-fit fallback).
The gate is the median of the per-run p95 cost of `body` through EditContext
with the copy's selection after the frame (or the textarea, if Chrome has no
EditContext or the Gboard rows fail with it), against 16 ms; give the pooled
p95 beside it, and the fallback, `label-0` and composition rows too. CDP's
composition updates come without the key event Gboard sends with each, so the
composition rows have no dispatch share; the key-event rows have it.

**2. Gboard on the same phone (owner; E4-48's Android gate).** With the phone
connected as in step 1, serve the harness:

```sh
nix develop --no-write-lock-file "$S/android" -c adb -s <host:port> reverse tcp:4197 tcp:4197
nix develop --no-write-lock-file "$S/web" -c node server.mjs
```

In Chrome on the phone open
`http://localhost:4197/web/index.html?frame=body&host=separate&mirror=1&copy=late`
(EditContext with its copy, as the product would have it) and tap at the end
of the text.

- a. Predictive text: type "the quick brown fox jumps", taking two words from
  the suggestion strip. Each word appears once, with one space, and the caret
  follows.
- b. Autocorrect: type "teh" and a space. The frame shows "the ".
- c. Voice input: tap the microphone and say "voice input works". The words
  appear once.
- d. Hold Backspace, then swipe left from Backspace to delete a word.
- e. Touch: tap at a glyph's edge mid-line (the caret lands there); long press
  a word and drag across text, and record what appears: a selection, handles,
  the system's menu with Copy and Paste, or nothing.
- f. Optional, with Gboard's Japanese keyboard: type "nihongo" and pick 日本語.
  The composing text is underlined and commits once; the frame draws three
  empty boxes, as DejaVu Sans has no CJK glyphs and CJK is not a 1.0 script.
- g. Repeat a to f with
  `http://localhost:4197/web/index.html?frame=body&proxy=textarea`.
- h. Repeat a and b with `&autocorrect=0` added, for each proxy: whether
  Gboard stops suggesting and correcting.

**3. Safari on iPadOS or iOS (owner).** Serve the harness on the LAN; the
workstation's firewall must let port 4197 in:

```sh
E40_HOST=0.0.0.0 nix develop --no-write-lock-file "$S/web" -c node server.mjs
```

It prints `http://<address>:4197/web/index.html`. Open it in Safari with
`?frame=body` (the header says textarea) and tap at the end of the text.

- a to e as for Gboard, with QuickType's suggestions, autocorrect and
  dictation.
- f. Japanese keyboard (Romaji or Kana): type "nihongo" and pick 日本語 from the
  candidates. The composing text is underlined while composing and commits
  once; on an iPad with a hardware keyboard, the floating candidate window
  opens within one line of the caret. One Backspace then deletes one
  character.
- g. Chinese Pinyin keyboard: type "zhongwen" and pick 中文, with the same
  checks.
- h. With `&autocorrect=0`: whether QuickType stops correcting.

**4. Desktop IME and dead keys (a developer with a Linux desktop session, or
the owner).** Not set up on the headless host, as the spike's brief asked.
With ibus (ibus-mozc or ibus-anthy for Japanese, ibus-libpinyin for Chinese)
or fcitx5's equivalents, and the "English (US, intl., with dead keys)" layout,
serve the harness:

```sh
nix develop --no-write-lock-file "$S/web" -c node server.mjs
```

and open
`http://127.0.0.1:4197/web/index.html?frame=body&host=separate&mirror=1&copy=late`
in Chromium, the same with `?frame=body&proxy=textarea` in Chromium, and
`?frame=body` in Firefox.

- a. Dead keys: `'` then `e` gives é, `` ` `` then `a` gives à, `^` then `o`
  gives ô, `"` then `u` gives ü, each once at the caret.
- b. IME: type "nihongo" and "zhongwen". The composing text is underlined, the
  candidate window opens within one line of the caret (not at a corner of the
  window), the choice commits once, and Ctrl+Z removes it in one step.
- c. Repeat a and b in `?frame=body-shrink&fit=fallback`.
- d. In Firefox, time the keystroke by hand if a profiler is at hand: type
  quickly at the end of `body` and of `body-shrink&fit=search`, which this
  record could only time headless at 1x.

**5. Screen readers (E4-44).** Orca with Chromium and Firefox, VoiceOver with
Safari, TalkBack with Chrome on Android, on the proxies above; E4-44 owns the
check.

## Limits of the evidence

- IME, dead-key and autocorrect results are synthetic. In Chromium, CDP's
  commands give the proxy trusted events of the shape a composition or a
  replacement has, which shows the proxy's handling, not what ibus, fcitx,
  Gboard or iOS send, nor where their windows open. In Firefox and WebKit the
  composition events were scripted and untrusted, the dead key was the
  composed letter only, and autocorrect was not driven.
- Headless browsers on Linux only. WebKit is Playwright's WPE MiniBrowser, not
  Safari. Firefox and WebKit are the `web` shell's builds, which speak the
  protocol of Playwright 1.59, so `run.mjs` drove them with playwright-core
  1.59.1 (`E40_PLAYWRIGHT_CORE`, README) instead of mb-studio's Playwright
  1.62.1.
- No touch was driven, not even Playwright's touch emulation, and no screen
  reader was run: the tree shows what Chromium gives a screen reader, not what
  one says.
- A desktop i7-13700K at 4x stands in for X2's reference, as in S2 and E2-41;
  it does not stand in for the phone (see the gate). The throttling slows the
  page only.
- The machine was shared with other agents, and the load moved within sets:
  set 1 8.3 to 34.7, set 2 3.3 to 26.5, set 3 2.3 to 31.6, the paired set 3.0
  to 31.6. The paired set spreads a change of load over every proxy; the
  sequential sets do not, which is why their copy forms disagree.
- Sets 1 and 2 timed the copy at once without its update; the paired set and
  set 3 time it. The composition rows have no dispatch share.
- Firefox laid `body` out in about 3 ms at 1x against Chromium's 0.7, and ran
  the search in 33 ms. Playwright's Firefox build, its 1 ms timers and the
  protocol attached to it may play a part; this was not investigated, and
  Firefox and WebKit have no throttled numbers.
- The harness is one frame on a page, not the app: E4-42's criterion at 4x
  measures the keystroke with Svelte, the canvas's other frames, the history
  and `patchElement`.
- S2's module on crates.io's parley 0.14.0, not E4's fork (`29fd529`) or
  E4-09's layout; S2 found the fork differs for soft hyphens only. One face,
  DejaVu Sans; CJK was checked as committed text, not drawn glyphs;
  left-to-right only.
- The harness holds the whole story in the textarea and the copy, and lays out
  and draws the whole frame on each key; the per-paragraph forms the decision
  asks for are not measured.

## Harness

The harness is on the branch `spike/e4-40-text-input` of mb-studio, commit
`3b11e7e`, folder `spikes/e4-40/`, kept and never merged, as E2-41's is. Its
`README.md` has the setup, the commands and the owner's steps; `results/`
holds every run this record cites: `checks-chromium.json`,
`checks-firefox.json` and `checks-webkit.json`; the paired set
(`bench-chromium-paired.json`, `bench-chromium-paired-long.json`,
`bench-chromium-paired-compose.json`, with `bench-chromium-paired.log`); sets
1 to 3 (`bench-chromium.json`, `bench-chromium-set2.json`,
`bench-chromium-long.json`, `bench-chromium-set3.json`, with their logs);
`bench-firefox.json` and `bench-webkit.json`; `edit-cost-chromium.json`;
`ax-chromium.json`; and `checks-ax-editcost-other.log`, the console of the
first round of checks, tree, edit cost and Firefox and WebKit runs.

- `engine/` is S2's module (`spikes/s2/textlayout/` at `3398782`), copied in
  the branch's first commit with S2's `Cargo.lock` and the parley engine only;
  the second commit adds the editor's table, E4-10's search for a frame that
  wraps (at most 11 layouts, a scale in permille), a layout at a given scale,
  and `tests/edit.rs`. `tools/build-wasm.sh` builds it with `cargo reapi --`
  and `wasm-opt -Oz` (1,141,850 bytes with Rust 1.98.0).
- `web/engine.js` is S2's loader and piece-mode drawing, copied, with the
  editor's call; `web/editor.js` and `web/index.html` are the editor, both
  proxies and the copy's forms (`host=separate&mirror=1`, with `copy=data` or
  `copy=late`); `data/frames.json` holds the frames.
- `server.mjs` serves it on port 4197, on 127.0.0.1 or on the LAN; `run.mjs`
  (through `run.sh`) runs `checks`, `bench` (with `E40_ORDER=paired` and
  `E40_INPUT=compose`), `bench-other`, `edit-cost`, `ax` and, on a phone over
  CDP, `bench-cdp`; `phone-run.sh` is the phone gate's run, after S2's.
