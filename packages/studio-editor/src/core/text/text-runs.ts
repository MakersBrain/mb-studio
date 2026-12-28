// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Styled text, as InDesign, Illustrator and Figma model it, over the stories of v6 (story E3-12): character settings
 * (font, size, colour, italic, underline, letter spacing) belong to text ranges, paragraph settings (alignment, line
 * height) to the story's defaults, and the overflow to the frame. A run sets only what differs from the story's
 * defaults; the rest falls back to them. The runs' texts always join to exactly the story's text.
 *
 * The font is one setting, a document font by id: its family, weight and style are the font's (`core/text/faces.ts`).
 * Sizes and letter spacing are in micrometres, colours hex.
 */
import type { CharStyle, ColorRef, Id, Story, StoryRun } from '../../model/model.js';
import { embeddedFaces, isBuiltinFont, type FontTable } from './faces.js';

/** The character settings a run can carry. */
export type CharacterStyle = CharStyle;
export type CharacterField = keyof CharStyle;
export const CHARACTER_FIELDS: readonly CharacterField[] = [
  'font',
  'size',
  'color',
  'italic',
  'underline',
  'letterSpacing',
];

/** A run's settings with every fallback applied. */
export interface ResolvedStyle {
  font: Id;
  /** Micrometres. */
  size: number;
  color?: ColorRef;
  italic: boolean;
  underline: boolean;
  /** Micrometres. */
  letterSpacing: number;
}

/**
 * Character settings, or a function that works them out from each run's own resolved style, for
 * changes such as Bold that must leave the rest of a mixed selection as it was.
 */
export type CharacterChange = CharacterStyle | ((resolved: ResolvedStyle) => CharacterStyle);

/** The story's alignment, left when it sets none. */
export const storyAlign = (story: Story): NonNullable<Story['defaults']['align']> => story.defaults.align ?? 'left';
/**
 * The story's line height as a multiple of the font size, 1.2 when it sets none: the editor always sets one, as v6
 * writes it for new text, and reads none as the 1.2 the canvas and the printer used for such text before E3-12.
 */
export const storyLineHeight = (story: Story): number => (story.defaults.lineHeight ?? 1200) / 1000;

/**
 * Bold or italic switched on or off, run by run: each run keeps its own family and its other
 * attribute, and takes the embedded face for the new pair when the label has one; else the face of
 * that weight in the other style (slanted when printed). Without an embedded face of that weight, a
 * family the label has no file for takes the weight, as the canvas draws it, and an embedded face
 * stays as it is, as it prints: the font names the face the printer uses (story E3-12).
 */
export function faceToggle(
  kind: 'bold' | 'italic',
  on: boolean,
  table: FontTable,
): (resolved: ResolvedStyle) => CharacterStyle {
  return (resolved) => {
    const current = table.byId(resolved.font);
    const family = current?.family ?? 'sans-serif';
    const weight = kind === 'bold' ? (on ? 700 : 400) : (current?.weight ?? 400);
    const italic = kind === 'italic' ? on : resolved.italic;
    const style = italic ? 'italic' : 'normal';
    const lower = family.toLowerCase();
    const faces = embeddedFaces(table.fonts).filter(
      (item) => item.family.toLowerCase() === lower && item.weight === weight,
    );
    // The exact face, else the weight in the other style: printers slant a face, never embolden.
    const font =
      faces.find((item) => item.style === style) ??
      faces[0] ??
      (current && !isBuiltinFont(current) ? current : table.builtin(family, weight));
    return { font: font.id, ...(kind === 'italic' ? { italic } : {}) };
  };
}

export function resolveRun(story: Story, run: CharacterStyle): ResolvedStyle {
  const defaults = story.defaults;
  return {
    font: run.font ?? defaults.font,
    size: run.size ?? defaults.size,
    color: run.color ?? defaults.color,
    italic: run.italic ?? defaults.italic ?? false,
    underline: run.underline ?? defaults.underline ?? false,
    letterSpacing: run.letterSpacing ?? defaults.letterSpacing ?? 0,
  };
}

/** The story's text as runs: its own runs, or one run that sets nothing. */
export function storyRuns(story: Story): StoryRun[] {
  // Runs left behind by a text change that did not carry them are ignored, never misapplied.
  return story.runs?.length && story.runs.map((run) => run.text).join('') === story.text
    ? story.runs
    : [{ text: story.text }];
}

const sameColour = (a: ColorRef | undefined, b: ColorRef | undefined) =>
  a === b || (typeof a === 'object' && typeof b === 'object' && a.swatch === b.swatch);
function sameValue(field: CharacterField, value: unknown, story: Story): boolean {
  const own = story.defaults[field];
  if (field === 'italic' || field === 'underline') return (value ?? false) === (own ?? false);
  if (field === 'letterSpacing') return (value ?? 0) === (own ?? 0);
  if (field === 'color') return sameColour(value as ColorRef | undefined, own as ColorRef | undefined);
  return value === own;
}

/** Only what the run sets differently from the story's defaults. */
function ownStyle(run: CharacterStyle, story: Story): CharacterStyle {
  const style: Record<string, unknown> = {};
  for (const field of CHARACTER_FIELDS) {
    const value = run[field];
    if (value !== undefined && !sameValue(field, value, story)) style[field] = value;
  }
  return style as CharacterStyle;
}
const styleKey = (style: CharacterStyle) => JSON.stringify(CHARACTER_FIELDS.map((field) => style[field] ?? null));

/**
 * The canonical form: runs that join to the text, none empty, each setting only what differs from
 * the story's defaults, neighbours of one style merged, and no runs at all when none sets anything.
 * Runs that no longer join to the text (another program edited it) are dropped.
 */
export function normalizeRuns(story: Story): StoryRun[] | undefined {
  const runs = story.runs;
  if (!runs?.length) return undefined;
  if (runs.map((run) => run.text).join('') !== story.text) return undefined;
  const merged: StoryRun[] = [];
  for (const run of runs) {
    if (!run.text) continue;
    const style = ownStyle(run, story);
    const last = merged.at(-1);
    if (last && styleKey(last) === styleKey(style)) last.text += run.text;
    else merged.push({ text: run.text, ...style });
  }
  return merged.some((run) => Object.keys(run).length > 1) ? merged : undefined;
}

/** The story with `text` and `runs`, its runs left out when there are none. */
export function withRuns(story: Story, text: string, runs: StoryRun[] | undefined): Story {
  const { runs: _old, ...rest } = story;
  return runs ? { ...rest, text, runs } : { ...rest, text };
}

/** The story with its runs in canonical form; the same object when nothing changes. */
export function withNormalRuns(story: Story): Story {
  const runs = normalizeRuns(story);
  if (JSON.stringify(runs) === JSON.stringify(story.runs)) return story;
  return withRuns(story, story.text, runs);
}

/** Cuts runs so a boundary falls at each offset (UTF-16 code units, like JavaScript strings). */
function splitAt(runs: StoryRun[], offsets: number[]): StoryRun[] {
  const result: StoryRun[] = [];
  let start = 0;
  for (const run of runs) {
    const end = start + run.text.length;
    let from = start;
    for (const at of offsets.filter((offset) => offset > start && offset < end).sort((a, b) => a - b)) {
      result.push({ ...run, text: run.text.slice(from - start, at - start) });
      from = at;
    }
    result.push({ ...run, text: run.text.slice(from - start) });
    start = end;
  }
  return result;
}

/** Writes a style onto a run: a field set to undefined is cleared. */
function applyStyle(run: StoryRun, style: CharacterStyle): StoryRun {
  const next: Record<string, unknown> = { ...run };
  for (const field of CHARACTER_FIELDS)
    if (field in style) {
      const value = style[field];
      if (value === undefined) delete next[field];
      else next[field] = value;
    }
  return next as unknown as StoryRun;
}

/**
 * Applies character settings to `text[start, end)`, as a text editor does to its selection.
 * Returns the story's new `runs` (undefined when the whole text ends up in the defaults).
 */
export function styleRange(story: Story, start: number, end: number, change: CharacterChange): StoryRun[] | undefined {
  const from = Math.max(0, Math.min(start, end));
  const to = Math.min(story.text.length, Math.max(start, end));
  if (from >= to) return story.runs;
  let offset = 0;
  const runs = splitAt(storyRuns(story), [from, to]).map((run) => {
    const at = offset;
    offset += run.text.length;
    if (at < from || at >= to) return run;
    return applyStyle(run, typeof change === 'function' ? change(resolveRun(story, run)) : change);
  });
  return normalizeRuns({ ...story, runs });
}

/**
 * The defaults take the settings and every run forgets them, as applying a style to a whole selected
 * text frame does. Returns the new story.
 */
export function boxStyle(story: Story, style: CharacterStyle): Story {
  const defaults: Record<string, unknown> = { ...story.defaults };
  for (const field of CHARACTER_FIELDS)
    if (field in style) {
      const value = style[field];
      // The font and the size are always set.
      if (value !== undefined) defaults[field] = value;
      else if (field !== 'font' && field !== 'size') delete defaults[field];
    }
  const next = { ...story, defaults: defaults as unknown as Story['defaults'] };
  const runs = story.runs?.map((run) => {
    const copy: Record<string, unknown> = { ...run };
    for (const field of CHARACTER_FIELDS) if (field in style) delete copy[field];
    return copy as unknown as StoryRun;
  });
  return withRuns(next, story.text, normalizeRuns({ ...next, runs }));
}

/** Marks a setting that differs across a range. */
export const MIXED = Symbol('mixed');
export type RangeStyle = { [K in keyof ResolvedStyle]: ResolvedStyle[K] | typeof MIXED };

/**
 * The resolved settings of each run in `text[start, end)`. An empty range reports the character before it, as a caret
 * does.
 */
export function rangeStyles(story: Story, start = 0, end = story.text.length): ResolvedStyle[] {
  let from = Math.max(0, Math.min(start, end));
  let to = Math.min(story.text.length, Math.max(start, end));
  if (from === to) {
    from = Math.max(0, from - 1);
    to = Math.min(story.text.length, from + 1);
  }
  const styles: ResolvedStyle[] = [];
  let offset = 0;
  for (const run of storyRuns(story)) {
    const at = offset;
    offset += run.text.length;
    if (offset > from && at < to) styles.push(resolveRun(story, run));
  }
  if (!styles.length) styles.push(resolveRun(story, {}));
  return styles;
}

/** One value for the range, or `MIXED` where its values differ. */
export function common<T>(values: readonly T[], same: (a: T, b: T) => boolean = (a, b) => a === b): T | typeof MIXED {
  return values.every((value) => same(value, values[0])) ? values[0] : MIXED;
}

/**
 * The settings of `text[start, end)` for the Inspector: each value, or `MIXED` where the range
 * holds more than one. An empty range reports the character before it, as a caret does.
 */
export function rangeStyle(story: Story, start = 0, end = story.text.length): RangeStyle {
  const styles = rangeStyles(story, start, end);
  return {
    font: common(styles.map((style) => style.font)),
    size: common(styles.map((style) => style.size)),
    color: common(
      styles.map((style) => style.color),
      sameColour,
    ),
    italic: common(styles.map((style) => style.italic)),
    underline: common(styles.map((style) => style.underline)),
    letterSpacing: common(styles.map((style) => style.letterSpacing)),
  };
}

/** Whether any run sets this setting differently from the defaults. */
export function hasMixedField(story: Story, field: keyof ResolvedStyle): boolean {
  return rangeStyle(story)[field] === MIXED;
}

/**
 * Replaces `text[start, end)` with `insert`. Inserted text takes the style of the character
 * before it (the first character's at the very start), as typing does.
 */
export function replaceRange(
  story: Story,
  start: number,
  end: number,
  insert: string,
): { text: string; runs: StoryRun[] | undefined } {
  const text = story.text.slice(0, start) + insert + story.text.slice(end);
  if (!story.runs?.length) return { text, runs: undefined };
  const pieces = splitAt(story.runs, [start, end]);
  const kept: StoryRun[] = [];
  let offset = 0;
  let inserted = false;
  for (const run of pieces) {
    const at = offset;
    offset += run.text.length;
    if (at >= start && at < end) continue;
    if (!inserted && at >= start && insert) {
      const previous = kept.at(-1);
      if (previous) previous.text += insert;
      else kept.push({ ...run, text: insert });
      inserted = true;
    }
    kept.push({ ...run });
  }
  if (!inserted && insert) {
    const previous = kept.at(-1);
    if (previous) previous.text += insert;
    else kept.push({ text: insert });
  }
  return { text, runs: normalizeRuns({ ...story, text, runs: kept }) };
}

/**
 * Replaces the whole text with `next`, keeping styles on what did not change. The change is
 * found from the end first, so text typed before a styled word stays out of that word; `caret`
 * (where the typing ended) settles the cases a plain comparison cannot.
 */
export function withText(story: Story, next: string, caret?: number): { text: string; runs: StoryRun[] | undefined } {
  const previous = story.text;
  const suffixLimit = Math.min(previous.length, caret === undefined ? next.length : next.length - caret);
  let suffix = 0;
  while (suffix < suffixLimit && previous[previous.length - 1 - suffix] === next[next.length - 1 - suffix]) suffix += 1;
  const prefixLimit = Math.min(previous.length - suffix, next.length - suffix);
  let prefix = 0;
  while (prefix < prefixLimit && previous[prefix] === next[prefix]) prefix += 1;
  return replaceRange(story, prefix, previous.length - suffix, next.slice(prefix, next.length - suffix));
}

/**
 * The characters `text[start, end)` with every setting spelled out, as copied: pasted into any
 * box they keep the look they had, whatever that box's own settings.
 */
export function sliceRuns(story: Story, start: number, end: number): StoryRun[] {
  const result: StoryRun[] = [];
  let offset = 0;
  for (const run of storyRuns(story)) {
    const from = Math.max(start, offset);
    const to = Math.min(end, offset + run.text.length);
    if (to > from) {
      const { color, ...style } = resolveRun(story, run);
      result.push({
        text: run.text.slice(from - offset, to - offset),
        ...style,
        ...(color !== undefined ? { color } : {}),
      });
    }
    offset += run.text.length;
  }
  return result;
}

/** Replaces `text[start, end)` with styled runs, as a paste of copied characters does. */
export function insertRuns(
  story: Story,
  start: number,
  end: number,
  inserted: readonly StoryRun[],
): { text: string; runs: StoryRun[] | undefined } {
  const pasted = inserted.filter((run) => run.text);
  const text = story.text.slice(0, start) + pasted.map((run) => run.text).join('') + story.text.slice(end);
  let offset = 0;
  const before: StoryRun[] = [];
  const after: StoryRun[] = [];
  for (const run of splitAt(storyRuns(story), [start, end])) {
    if (offset + run.text.length <= start) before.push(run);
    else if (offset >= end) after.push(run);
    offset += run.text.length;
  }
  const runs = [...before, ...pasted.map((run) => ({ ...run })), ...after];
  return { text, runs: normalizeRuns({ ...story, text, runs }) };
}

/** The runs cut into lines at each `\n`; an empty line keeps the style it was typed in. */
export function runLines(story: Story, runs = storyRuns(story)): StoryRun[][] {
  const lines: StoryRun[][] = [[]];
  for (const run of runs)
    run.text.split('\n').forEach((part, index) => {
      if (index) lines.push([]);
      if (part) lines.at(-1)!.push({ ...run, text: part });
    });
  return lines;
}

/**
 * Runs for text that changed by data merge: text outside an expression keeps its run, and an
 * expression's value takes the style of the run that holds its `{{`. Mirrors the printer SDK.
 */
export function mergeRuns<Run extends { text: string }>(
  runs: readonly Run[],
  expressions: { start: number; end: number; value: string }[],
  source: string,
): Run[] {
  const merged: Run[] = [];
  let start = 0;
  const all = [...expressions, { start: source.length, end: source.length, value: '' }];
  for (const run of runs) {
    const end = start + run.text.length;
    let value = '';
    let literal = start;
    for (const expression of all) {
      const from = Math.max(literal, start);
      const to = Math.min(expression.start, end);
      if (from < to) value += source.slice(from, to);
      if (expression.start >= start && expression.start < end) value += expression.value;
      literal = expression.end;
    }
    if (value) merged.push({ ...run, text: value });
    start = end;
  }
  return merged;
}
