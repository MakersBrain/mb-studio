<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
# PowerPoint to label

Converts each slide of a PowerPoint file (as Canva exports them) into a MakersBrain label, written
as the editor's v4 model in millimetres. A development tool; it is not shipped, and no npm script
or CI job runs it.

What it carries: text boxes with their styled runs (face, size, colour, italic, underline, letter
spacing), embedded fonts, images with crops and flips, lines, rectangles, ellipses and custom
shapes. What it cannot carry is printed for each file (image clip shapes, automatic numbering,
flipped text boxes).

Run it from the repository root, inside the dev shell:

```sh
# Slides to editor models (<stem>.model.json, or <stem> - page N.model.json); needs Pillow.
python3 -P tools/pptx-to-label/pptx_to_label.py input.pptx out/
```

`python3 -P` keeps the script's folder off the import path while still seeing the dev shell's
Pillow, which `-I` would hide.

## Reference for E5

The tool's output, the `<stem>.model.json` files of v4 model JSON that `pptx_to_label.py` writes,
is the reference that Studio's PowerPoint import compares against (E5-27 in
[the E5 stories](../../docs/stories/e5-registries.md)), page by page: sizes, frames and their runs,
images and their crops, shapes. E5-28 deletes this folder.

The steps that saved each model with the editor's serialiser and checked it with the v5 Studio SDK
were removed ahead of the editor's move to v6 (E3-45 in
[the E3 stories](../../docs/stories/e3-editor-v6.md)), so nothing here reads the editor's source
or the SDK.
