// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Text frames and their stories (story E3-12): making new text, the fonts a story prints in, and the runs the editor
 * copies to the clipboard, which keep the form they had before E3-12.
 */
import { sdkColour } from '../colour.js';
import type { ElementBase, Font, Id, LabelDocument, Story, StoryRun, TextElement, TextRun } from '../../model/model.js';
import { storyOf } from '../../model/model.js';
import { fromMicrometres, toMicrometres } from '../../model/units.js';
import { embeddedFaces, FontTable, isBuiltinFont } from './faces.js';
import { resolveRun, storyRuns } from './text-runs.js';

/** A text frame, its story and the fonts the document must gain for it. */
export interface NewText {
  frame: TextElement;
  story: Story;
  fonts: Font[];
}
/**
 * A new text frame with `base`'s id, name, box and state, and its story, with the same id, as the editor makes new
 * text: `text` (`Text` by default) in the font `font`, else the font of the built-in face in `family` (the editor's
 * sans-serif by default) and `weight` (400), `size` micrometres tall (4,000 by default: 4 mm sits inside the default 7
 * mm box with room for descenders), aligned left and top, wrapping words, with the line height 1.2 v6 gives new text.
 * `fonts` are the document's fonts; `NewText.fonts` those it lacks.
 */
export function newText(
  fonts: readonly Font[],
  base: Pick<ElementBase, 'id' | 'name' | 'transform' | 'visible' | 'locked'> & Partial<ElementBase>,
  options: { text?: string; font?: Font; family?: string; weight?: number; size?: number } = {},
): NewText {
  const table = new FontTable(fonts);
  const font = options.font ?? table.builtin(options.family ?? 'sans-serif', options.weight ?? 400);
  const story: Story = {
    id: base.id,
    defaults: { font: font.id, size: options.size ?? 4000, align: 'left', lineHeight: 1200 },
    text: options.text ?? 'Text',
  };
  const frame: TextElement = { ...base, type: 'text', story: story.id, verticalAlign: 'top', overflow: 'word-wrap' };
  const added = options.font && !table.byId(options.font.id) ? [options.font] : table.added;
  return { frame, story, fonts: [...added] };
}

/** The text a frame shows, empty when its story is missing. */
export const frameText = (document: Pick<LabelDocument, 'stories'>, frame: TextElement): string =>
  storyOf(document, frame)?.text ?? '';

/**
 * The font text in `font`, italic or not, prints in: the font itself when it has a file, else the font with a file of
 * its family, weight and style, else of its family and weight, else none, the built-in face (`v4TextFontId`, until
 * E3-23).
 */
export function printedFont(fonts: readonly Font[], font: Font | undefined, italic: boolean): Font | undefined {
  if (!font || !isBuiltinFont(font)) return font;
  const embedded = embeddedFaces(fonts);
  const style = italic ? 'italic' : 'normal';
  return (
    embedded.find((item) => item.family === font.family && item.weight === font.weight && item.style === style) ??
    embedded.find((item) => item.family === font.family && item.weight === font.weight)
  );
}

/**
 * The ids of the fonts a story needs: those it names, its defaults' and its runs', and those with a file that text in
 * a font of the built-in face prints in (`printedFont`).
 */
export function storyFontIds(fonts: readonly Font[], story: Story): Set<Id> {
  const ids = new Set<Id>();
  const byId = new Map(fonts.map((font) => [font.id, font]));
  for (const run of [{}, ...storyRuns(story)]) {
    const style = resolveRun(story, run);
    ids.add(style.font);
    const printed = printedFont(fonts, byId.get(style.font), style.italic);
    if (printed) ids.add(printed.id);
  }
  return ids;
}

/**
 * Copied runs, each setting every character setting (`sliceRuns`), in the form the clipboard holds them
 * (`application/x-makersbrain-runs+json`), as before E3-12: the face by family and weight, and by id when it has a
 * file, sizes and letter spacing in millimetres, italic as a font style.
 */
export function clipboardRuns(runs: readonly StoryRun[], fonts: readonly Font[]): TextRun[] {
  return runs.map((run) => {
    const font = fonts.find((item) => item.id === run.font);
    const color = run.color === undefined ? undefined : typeof run.color === 'string' ? run.color : undefined;
    return {
      text: run.text,
      fontFamily: font?.family ?? 'sans-serif',
      fontWeight: font?.weight ?? 400,
      fontSize: fromMicrometres(run.size ?? 4000),
      fontStyle: run.italic ? 'italic' : 'normal',
      underline: run.underline ?? false,
      letterSpacing: fromMicrometres(run.letterSpacing ?? 0),
      ...(color !== undefined ? { color } : {}),
      ...(font && !isBuiltinFont(font) ? { fontResourceId: font.id } : {}),
    };
  });
}

/**
 * Runs from the clipboard as a story holds them: a face this label has a font with a file for by id, else the font of
 * the built-in face of its family and weight, which `table` gains when the label has none yet; sizes and letter spacing
 * in micrometres, colours as hex.
 */
export function pastedRuns(runs: readonly TextRun[], table: FontTable): StoryRun[] {
  return runs.map((run) => {
    const own = table.byId(run.fontResourceId);
    const font =
      own && !isBuiltinFont(own)
        ? own
        : run.fontFamily !== undefined
          ? table.builtin(run.fontFamily, run.fontWeight ?? 400)
          : undefined;
    const color = run.color === undefined ? undefined : sdkColour(run.color);
    return {
      text: run.text,
      ...(font ? { font: font.id } : {}),
      ...(run.fontSize !== undefined ? { size: Math.max(1, toMicrometres(run.fontSize)) } : {}),
      ...(color !== undefined ? { color } : {}),
      ...(run.fontStyle !== undefined ? { italic: run.fontStyle === 'italic' } : {}),
      ...(run.underline !== undefined ? { underline: run.underline } : {}),
      ...(run.letterSpacing !== undefined ? { letterSpacing: toMicrometres(run.letterSpacing) } : {}),
    };
  });
}
