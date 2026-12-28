// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Text between the model and v5 (story E3-12). The model holds v6 text: a text frame that names a story
 * (`LabelDocument.stories`), whose defaults and runs name a document font by id and hold sizes and letter spacing in
 * micrometres, colours as hex, the line height in permille and a text path's offset in permille. A v5 file holds the
 * text element the editor held before: its face by family, weight and font id, millimetres, CSS colours, the line
 * height as a multiple and the path offset in percent, which its editor state keeps (`fontFamily`, `fontWeight`,
 * `letterSpacing`, `lineHeight`, `textPathId`, `textPathOffset`, `runs`) and from which the SDK's own text fields are
 * written. Until E3-25 deletes the v5 writer, it writes them from the v4 form this module gives (`toV4Text`).
 *
 * - **Reading** (`fromV4Text`) gives the frame and the story the converter gives (`tools/convert-v5/src/text.rs`,
 *   mb-studio-sdk), but for the faces: the story's id is the frame's, its text and runs are the element's, its runs
 *   normalised (`normalizeV4Runs`) one for one, so that a story has runs exactly when the editor printed runs; sizes and
 *   letter spacing in micrometres, colours as the SDK printed them (`sdkColour`), italic and underline, the alignment,
 *   and the line height always, 1.2 when the element sets none, as it showed and printed. A face is the font the
 *   element names (`fontResourceId`) whatever family and weight it gives, and for text without one the font of the
 *   built-in face under the family and weight the editor showed (`FontTable.face`, `core/text/faces.ts`), where the
 *   converter names the one font `bitmap-8x8`: the canvas keeps drawing such text in its family, and the writer keeps
 *   printing it in an embedded face of that family when the document has one (`v4TextFontId`), as before E3-12. A run
 *   that changes only italic names the face of its style that the v5 writer printed it in (`v4RunFontId`), as the
 *   converter names it. A text path becomes the frame's `path` whatever it names, its offset in permille.
 * - **The carry.** Where the v4 form written from the model would differ from the file's, the frame's carry entry
 *   keeps the file's value as an exact form (`text`, `core/v5-carry.ts`), by v4 key, with the model value it depends
 *   on: the default font for the face (`face`), the size for `fontSize`, the colour for `color`, the letter spacing,
 *   the line height, the path for `textPath`, and the story's text, defaults and runs for the runs (`runs`). So an
 *   unedited field saves its bytes, and an edited one what the editor writes for the new value. While the story's runs
 *   change, each run's style keeps the file's v4 style while the run still reads as the style it was read as, under
 *   the same default font and italic (`styles`): typing keeps the bytes of the styles it does not change. A run whose
 *   style changes keeps the file's value of each field of it that still holds the value it was read as (`fields`): a
 *   run whose size changes keeps its colour's CSS text.
 * - **Writing** (`toV4Text`) gives the v4 form: each exact form while the model still holds its value, otherwise the
 *   model's value in the v4 units: a font with a file as its family, weight and id, a font of the built-in face as its
 *   family and weight alone, sizes in millimetres, colours as hex, the line height 1200 as none (as the editor writes
 *   new text) and any other as a multiple, the path offset in percent, and the runs normalised as the editor normalised
 *   them.
 */
import type {
  ColorRef,
  ElementBase,
  Font,
  Id,
  LabelDocument,
  LabelElement,
  Story,
  StoryRun,
  TextElement,
  TextPath,
  TextRun,
} from '../model/model.js';
import { fromMicrometres, toMicrometres } from '../model/units.js';
import { opaqueHex, sdkColour } from './colour.js';
import { CHARACTER_FIELDS } from './text/text-runs.js';
import { FontTable, isBuiltinFont } from './text/faces.js';
import { exactValue, type ExactForm, type V5Carry, type V5ElementCarry, type V5TextCarry } from './v5-carry.js';

/** A text element as the editor held it before story E3-12, as the v5 writer still writes it. */
export interface V4Text extends ElementBase {
  type: 'text';
  text: string;
  fontFamily: string;
  /** Millimetres. */
  fontSize: number;
  fontWeight: number;
  /** The id of the document font the element prints in. */
  fontResourceId?: Id;
  horizontalAlign: 'left' | 'center' | 'right';
  verticalAlign: 'top' | 'middle' | 'bottom';
  overflow: TextElement['overflow'];
  /** A CSS colour. */
  color?: string;
  fontStyle?: 'normal' | 'italic';
  underline?: boolean;
  /** Millimetres. */
  letterSpacing?: number;
  /** A multiple of the font size; absent is 1.2. */
  lineHeight?: number;
  textPathId?: Id;
  /** Percent of the path's length. */
  textPathOffset?: number;
  runs?: TextRun[];
}
/** The style of a v4 run, without its text. */
export type V4RunStyle = Omit<TextRun, 'text'>;
/** The faces the v5 writer matches text against: the fonts with a file the editor state lists. */
export interface V4Faces {
  fonts: readonly Pick<Font, 'id' | 'family' | 'weight' | 'style'>[];
}
type V4Face = Pick<V4Text, 'fontFamily' | 'fontWeight' | 'fontResourceId'> & { fontStyle?: 'normal' | 'italic' };

/** The font a v4 text element prints with, by id: its own, else the face of its family, weight and style, else of its family and weight. */
export function v4TextFontId(faces: V4Faces, element: V4Face): Id | undefined {
  return (
    element.fontResourceId ??
    faces.fonts.find(
      (font) =>
        font.family === element.fontFamily &&
        font.weight === element.fontWeight &&
        font.style === (element.fontStyle ?? 'normal'),
    )?.id ??
    faces.fonts.find((font) => font.family === element.fontFamily && font.weight === element.fontWeight)?.id
  );
}
/** The font a v4 run prints with, by id, by the same match as its element's. */
export function v4RunFontId(faces: V4Faces, element: V4Face, run: V4RunStyle): Id | undefined {
  if (run.fontFamily === undefined) {
    // Same family and weight; a run that changes only italic takes the face of its own style.
    const style = run.fontStyle ?? element.fontStyle ?? 'normal';
    const own = v4TextFontId(faces, element);
    if (style === (faces.fonts.find((font) => font.id === own)?.style ?? element.fontStyle ?? 'normal')) return own;
    return (
      faces.fonts.find(
        (font) => font.family === element.fontFamily && font.weight === element.fontWeight && font.style === style,
      )?.id ?? own
    );
  }
  return v4TextFontId(faces, {
    fontFamily: run.fontFamily,
    fontWeight: run.fontWeight ?? 400,
    fontResourceId: run.fontResourceId,
    fontStyle: run.fontStyle ?? element.fontStyle,
  });
}
/** Every font a v4 text element prints with, by id: its own and its runs'. */
export function v4TextFontIds(faces: V4Faces, element: V4Text): Id[] {
  const ids = [v4TextFontId(faces, element), ...(element.runs ?? []).map((run) => v4RunFontId(faces, element, run))];
  return [...new Set(ids.filter((id): id is string => !!id))];
}

/** Settings of a v4 run other than the face, which is handled as one unit. */
const PLAIN_FIELDS = ['fontSize', 'color', 'fontStyle', 'underline', 'letterSpacing'] as const;
const V4_FIELDS = ['fontFamily', 'fontWeight', 'fontResourceId', ...PLAIN_FIELDS] as const;
const sameFace = (run: V4RunStyle, element: V4Text) =>
  run.fontFamily === element.fontFamily &&
  (run.fontWeight ?? 400) === element.fontWeight &&
  run.fontResourceId === element.fontResourceId;
function samePlain(field: (typeof PLAIN_FIELDS)[number], value: unknown, element: V4Text): boolean {
  const own = element[field];
  if (field === 'fontStyle') return (value ?? 'normal') === (own ?? 'normal');
  if (field === 'underline') return (value ?? false) === (own ?? false);
  if (field === 'letterSpacing') return (value ?? 0) === (own ?? 0);
  return value === own;
}
function ownV4Style(run: V4RunStyle, element: V4Text): V4RunStyle {
  const style: V4RunStyle = {};
  if (run.fontFamily !== undefined && !sameFace(run, element)) {
    style.fontFamily = run.fontFamily;
    style.fontWeight = run.fontWeight ?? 400;
    if (run.fontResourceId !== undefined) style.fontResourceId = run.fontResourceId;
  }
  for (const field of PLAIN_FIELDS) {
    const value = run[field];
    if (value !== undefined && !samePlain(field, value, element)) (style as Record<string, unknown>)[field] = value;
  }
  return style;
}
const v4StyleKey = (style: V4RunStyle) => JSON.stringify(V4_FIELDS.map((field) => style[field] ?? null));
/**
 * The runs of a v4 text element in the form the editor wrote them before story E3-12: runs that join to the text, none
 * empty, each setting only what differs from the element, a run that sets the family also setting its weight and font
 * id, neighbours of one style merged, and no runs at all when none sets anything. Runs that no longer join to the text
 * are dropped.
 */
export function normalizeV4Runs(element: V4Text): TextRun[] | undefined {
  const runs = element.runs;
  if (!runs?.length) return undefined;
  if (runs.map((run) => run.text).join('') !== element.text) return undefined;
  const merged: TextRun[] = [];
  for (const run of runs) {
    if (!run.text) continue;
    const style = ownV4Style(run, element);
    const last = merged.at(-1);
    if (last && v4StyleKey(last) === v4StyleKey(style)) last.text += run.text;
    else merged.push({ text: run.text, ...style });
  }
  return merged.some((run) => Object.keys(run).length > 1) ? merged : undefined;
}

/** A font as the v4 face fields: a font with a file by its id too; an unknown one as the editor's own sans-serif. */
function v4Face(font: Font | undefined): Pick<V4Text, 'fontFamily' | 'fontWeight' | 'fontResourceId'> {
  if (!font) return { fontFamily: 'sans-serif', fontWeight: 400 };
  return isBuiltinFont(font)
    ? { fontFamily: font.family, fontWeight: font.weight }
    : { fontFamily: font.family, fontWeight: font.weight, fontResourceId: font.id };
}
/** A colour as v4 held it: the hex itself; a swatch, which the model does not have yet, as the colour it draws. */
const v4Colour = (colour: ColorRef | undefined): string | undefined =>
  colour === undefined ? undefined : typeof colour === 'string' ? colour : opaqueHex(colour);
/** The line height as v4 held it: the 1.2 new text gets as none, as the editor wrote new text. */
const v4LineHeight = (permille: number | undefined): number | undefined =>
  permille === undefined || permille === 1200 ? undefined : permille / 1000;
export const v4Path = (path: TextPath | undefined): Pick<V4Text, 'textPathId' | 'textPathOffset'> =>
  path ? { textPathId: path.element, textPathOffset: path.offset === undefined ? undefined : path.offset / 10 } : {};

/** A v6 run's style as v4 held it, without an exact form. */
function v4RunStyle(run: StoryRun, fonts: readonly Font[]): V4RunStyle {
  const style: V4RunStyle = {};
  if (run.font !== undefined) Object.assign(style, v4Face(fonts.find((font) => font.id === run.font)));
  if (run.size !== undefined) style.fontSize = fromMicrometres(run.size);
  if (run.color !== undefined) style.color = v4Colour(run.color);
  if (run.italic !== undefined) style.fontStyle = run.italic ? 'italic' : 'normal';
  if (run.underline !== undefined) style.underline = run.underline;
  if (run.letterSpacing !== undefined) style.letterSpacing = fromMicrometres(run.letterSpacing);
  return style;
}
/**
 * The key of a run's style for `styles`: the run's own settings and the defaults a run without a face of its own
 * depends on, the default font and italic.
 */
const runStyleKey = (run: StoryRun, story: Story) =>
  JSON.stringify([CHARACTER_FIELDS.map((field) => run[field] ?? null), story.defaults.font, !!story.defaults.italic]);
/** The key of one field of a run's style for `fields`: the field and the v6 value it was read as. */
const runFieldKey = (field: 'face' | 'fontSize' | 'color' | 'letterSpacing', value: unknown) =>
  `${field}:${JSON.stringify(value)}`;
/** What the runs of a story depend on: its text, its defaults and its runs. */
const runsState = (story: Story) => ({ text: story.text, defaults: story.defaults, runs: story.runs });

/**
 * The frame and the story of a v4 text element, read as the module's comment says, with the exact forms its carry entry
 * keeps (`text`), undefined when there are none. `table` gives the font of each face and gains those of the built-in
 * face the text names for the first time; `faces` are the fonts the v5 writer matched text against.
 */
export function fromV4Text(
  element: V4Text,
  table: FontTable,
  faces: V4Faces,
): { frame: TextElement; story: Story; carry?: V5TextCarry } {
  const {
    type: _type,
    text,
    fontFamily,
    fontSize,
    fontWeight,
    fontResourceId,
    horizontalAlign,
    verticalAlign,
    overflow,
    color,
    fontStyle,
    underline,
    letterSpacing,
    lineHeight,
    textPathId,
    textPathOffset,
    runs,
    ...base
  } = element;
  const forms: Record<string, ExactForm> = {};
  const keep = (key: string, value: unknown, exact: unknown, written: unknown) => {
    if (!sameJsonValue(exact, written)) forms[key] = { value: structuredClone(value), exact: structuredClone(exact) };
  };
  const font = table.face(fontFamily, fontWeight, fontResourceId);
  keep('face', font.id, { fontFamily, fontWeight, fontResourceId }, v4Face(font));
  const size = Math.max(1, toMicrometres(fontSize));
  keep('fontSize', size, fontSize, fromMicrometres(size));
  const hex = color === undefined ? undefined : sdkColour(color);
  keep('color', hex, color, hex);
  const spacing = letterSpacing === undefined ? undefined : toMicrometres(letterSpacing);
  keep('letterSpacing', spacing, letterSpacing, spacing === undefined ? undefined : fromMicrometres(spacing));
  const line = lineHeight === undefined ? 1200 : Math.min(10000, Math.max(100, Math.round(lineHeight * 1000)));
  keep('lineHeight', line, lineHeight, v4LineHeight(line));
  const path: TextPath | undefined =
    textPathId === undefined
      ? undefined
      : { element: textPathId, ...(textPathOffset !== undefined ? { offset: Math.round(textPathOffset * 10) } : {}) };
  keep('textPath', path, { textPathId, textPathOffset }, v4Path(path));
  const story: Story = {
    id: element.id,
    defaults: {
      font: font.id,
      size,
      ...(hex !== undefined ? { color: hex } : {}),
      ...(fontStyle === 'italic' ? { italic: true } : {}),
      ...(underline === true ? { underline: true } : {}),
      ...(spacing !== undefined ? { letterSpacing: spacing } : {}),
      align: horizontalAlign,
      lineHeight: line,
    },
    text,
  };
  const normal = normalizeV4Runs(element);
  const styles: Record<string, V4RunStyle | null> = {};
  // Each field's v4 value by the v6 value it was read as, null where the element held two for one v6 value.
  const fields: Record<string, unknown> = {};
  const keepField = (key: string, exact: unknown, written: unknown) => {
    const value = sameJsonValue(exact, written) ? undefined : exact;
    if (!(key in fields)) fields[key] = value;
    else if (!sameJsonValue(fields[key], value)) fields[key] = null;
  };
  if (normal) {
    const own = v4TextFontId(faces, element);
    story.runs = normal.map((run) => {
      const read: StoryRun = { text: run.text };
      if (run.fontFamily !== undefined)
        read.font = table.face(run.fontFamily, run.fontWeight ?? 400, run.fontResourceId).id;
      else {
        // A run that changes only italic names the face of its style that it printed in.
        const printed = v4RunFontId(faces, element, run);
        if (printed !== undefined && printed !== own && table.byId(printed)) read.font = printed;
      }
      if (run.fontSize !== undefined) read.size = Math.max(1, toMicrometres(run.fontSize));
      const runHex = run.color === undefined ? undefined : sdkColour(run.color);
      if (runHex !== undefined) read.color = runHex;
      if (run.fontStyle !== undefined) read.italic = run.fontStyle === 'italic';
      if (run.underline !== undefined) read.underline = run.underline;
      if (run.letterSpacing !== undefined) read.letterSpacing = toMicrometres(run.letterSpacing);
      if (run.fontFamily !== undefined) {
        const face = { fontFamily: run.fontFamily, fontWeight: run.fontWeight, fontResourceId: run.fontResourceId };
        keepField(runFieldKey('face', read.font), face, v4Face(table.byId(read.font!)));
      }
      if (run.fontSize !== undefined)
        keepField(runFieldKey('fontSize', read.size), run.fontSize, fromMicrometres(read.size!));
      if (run.color !== undefined) keepField(runFieldKey('color', read.color), run.color, v4Colour(read.color));
      if (run.letterSpacing !== undefined)
        keepField(
          runFieldKey('letterSpacing', read.letterSpacing),
          run.letterSpacing,
          fromMicrometres(read.letterSpacing!),
        );
      const { text: _text, ...style } = run;
      const key = runStyleKey(read, story);
      if (JSON.stringify(style) !== JSON.stringify(v4RunStyle(read, table.fonts)))
        styles[key] = key in styles && JSON.stringify(styles[key]) !== JSON.stringify(style) ? null : style;
      else if (key in styles && styles[key] !== null) styles[key] = null;
      return read;
    });
  }
  const kept = Object.fromEntries(
    Object.entries(styles).filter((entry): entry is [string, V4RunStyle] => entry[1] !== null),
  );
  const keptFields = Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== null && value !== undefined),
  );
  const frame = {
    ...base,
    type: 'text',
    story: story.id,
    verticalAlign,
    overflow,
    ...(path ? { path } : {}),
  } as TextElement;
  const rebuilt = writtenRuns(frame, story, table.fonts, { styles: kept, fields: keptFields });
  // Compared as text: the editor state writes the runs' keys in their order.
  if (JSON.stringify(rebuilt) !== JSON.stringify(runs))
    forms.runs = { value: structuredClone(runsState(story)), exact: structuredClone(runs) };
  const carry: V5TextCarry = {
    ...(Object.keys(forms).length ? { forms } : {}),
    ...(Object.keys(kept).length ? { styles: kept } : {}),
    ...(Object.keys(keptFields).length ? { fields: keptFields } : {}),
  };
  return { frame, story, ...(Object.keys(carry).length ? { carry } : {}) };
}

/** The v4 element of a frame without its runs. */
function v4Element(frame: TextElement, story: Story, fonts: readonly Font[], entry: V5TextCarry | undefined): V4Text {
  const { type: _type, story: _story, verticalAlign, overflow, path, ...base } = frame;
  const forms = entry?.forms ?? {};
  const defaults = story.defaults;
  const face = exactValue(
    forms.face as ExactForm<Id, ReturnType<typeof v4Face>> | undefined,
    defaults.font,
    v4Face(fonts.find((font) => font.id === defaults.font)),
  );
  const fontSize = exactValue(
    forms.fontSize as ExactForm<number, number>,
    defaults.size,
    fromMicrometres(defaults.size),
  );
  const color = exactValue(
    forms.color as ExactForm<ColorRef | undefined, string | undefined>,
    defaults.color,
    v4Colour(defaults.color),
  );
  const letterSpacing = exactValue(
    forms.letterSpacing as ExactForm<number | undefined, number | undefined>,
    defaults.letterSpacing,
    defaults.letterSpacing === undefined ? undefined : fromMicrometres(defaults.letterSpacing),
  );
  const lineHeight = exactValue(
    forms.lineHeight as ExactForm<number | undefined, number | undefined>,
    defaults.lineHeight,
    v4LineHeight(defaults.lineHeight),
  );
  const textPath = exactValue(
    forms.textPath as ExactForm<TextPath | undefined, ReturnType<typeof v4Path>>,
    path,
    v4Path(path),
  );
  const align = defaults.align;
  return {
    ...base,
    type: 'text',
    text: story.text,
    fontFamily: face.fontFamily,
    fontSize,
    fontWeight: face.fontWeight,
    ...(face.fontResourceId !== undefined ? { fontResourceId: face.fontResourceId } : {}),
    horizontalAlign: align === 'center' || align === 'right' ? align : 'left',
    verticalAlign: verticalAlign ?? 'top',
    overflow,
    ...(color !== undefined ? { color } : {}),
    ...(defaults.italic ? { fontStyle: 'italic' as const } : {}),
    ...(defaults.underline ? { underline: true } : {}),
    ...(letterSpacing !== undefined ? { letterSpacing } : {}),
    ...(lineHeight !== undefined ? { lineHeight } : {}),
    ...(textPath.textPathId !== undefined ? { textPathId: textPath.textPathId } : {}),
    ...(textPath.textPathOffset !== undefined ? { textPathOffset: textPath.textPathOffset } : {}),
  };
}
/**
 * The runs the writer writes for a story without the exact form of its runs: each run's style as `styles` keeps it,
 * else the model's with the file's value of each field `fields` keeps, normalised.
 */
function writtenRuns(
  frame: TextElement,
  story: Story,
  fonts: readonly Font[],
  carry: Pick<V5TextCarry, 'styles' | 'fields'> | undefined,
  entry?: V5TextCarry,
): TextRun[] | undefined {
  if (!story.runs?.length) return undefined;
  const element = v4Element(frame, story, fonts, entry);
  const runs = story.runs.map((run) => ({
    text: run.text,
    ...structuredClone(carry?.styles?.[runStyleKey(run, story)] ?? fieldStyle(run, fonts, carry?.fields)),
  }));
  return normalizeV4Runs({ ...element, runs });
}
/** A run's v4 style from the model, with the file's value of each field `fields` keeps for the value it holds. */
function fieldStyle(run: StoryRun, fonts: readonly Font[], fields: Record<string, unknown> | undefined): V4RunStyle {
  const written = v4RunStyle(run, fonts);
  if (!fields) return written;
  const field = (key: string) => (Object.hasOwn(fields, key) ? structuredClone(fields[key]) : undefined);
  const face = run.font === undefined ? undefined : (field(runFieldKey('face', run.font)) as ReturnType<typeof v4Face>);
  // The face's fields come first, as `v4RunStyle` writes them.
  const { fontFamily: _family, fontWeight: _weight, fontResourceId: _id, ...rest } = written;
  const style: V4RunStyle = face
    ? {
        fontFamily: face.fontFamily,
        fontWeight: face.fontWeight,
        ...(face.fontResourceId !== undefined ? { fontResourceId: face.fontResourceId } : {}),
        ...rest,
      }
    : written;
  const fontSize = run.size === undefined ? undefined : field(runFieldKey('fontSize', run.size));
  if (fontSize !== undefined) style.fontSize = fontSize as number;
  const color = run.color === undefined ? undefined : field(runFieldKey('color', run.color));
  if (color !== undefined) style.color = color as string;
  const spacing = run.letterSpacing === undefined ? undefined : field(runFieldKey('letterSpacing', run.letterSpacing));
  if (spacing !== undefined) style.letterSpacing = spacing as number;
  return style;
}

/**
 * The v4 element of a text frame and its story, as the module's comment says, with the exact forms its carry entry
 * keeps while the model still holds the values they were read as.
 */
export function toV4Text(
  frame: TextElement,
  story: Story,
  fonts: readonly Font[],
  entry: V5ElementCarry | undefined,
): V4Text {
  const text = entry?.text;
  const element = v4Element(frame, story, fonts, text);
  const form = text?.forms?.runs as ExactForm<ReturnType<typeof runsState>, TextRun[] | undefined> | undefined;
  const runs =
    form && sameJsonValue(form.value, runsState(story))
      ? structuredClone(form.exact)
      : writtenRuns(frame, story, fonts, text, text);
  return runs ? { ...element, runs } : element;
}

/** The ids v4 text elements and their runs name as their face. */
export function v4Faces(elements: readonly (LabelElement | V4Text)[]): Set<Id> {
  const faces = new Set<Id>();
  for (const element of elements) {
    if (element.type !== 'text' || !('fontFamily' in element)) continue;
    if (element.fontResourceId !== undefined) faces.add(element.fontResourceId);
    for (const run of element.runs ?? []) if (run.fontResourceId !== undefined) faces.add(run.fontResourceId);
  }
  return faces;
}
/**
 * The elements with each v4 text element as a frame, its story and the fonts its faces need (story E3-12,
 * `fromV4Text`): `fonts` are the document's fonts, which the fonts of the built-in face the text names follow, and
 * `faces` those the v5 writer matched text against. `carry`, when given, receives each frame's exact forms.
 */
export function readTexts(
  elements: readonly (LabelElement | V4Text)[],
  fonts: readonly Font[],
  faces: V4Faces,
  carry: V5Carry | undefined,
): { elements: LabelElement[]; stories: LabelDocument['stories']; fonts: LabelDocument['fonts'] } {
  const table = new FontTable(fonts);
  const stories: Story[] = [];
  const read = elements.map((element) => {
    if (element.type !== 'text' || !('fontFamily' in element)) return element as LabelElement;
    const text = fromV4Text(element, table, faces);
    stories.push(text.story);
    if (carry && text.carry) carry.elements[element.id] = { ...carry.elements[element.id], text: text.carry };
    return text.frame;
  });
  return { elements: read, stories, fonts: [...table.fonts] };
}

/** Structural equality of JSON values; undefined object fields are ignored, as JSON leaves them out. */
function sameJsonValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const other = b as unknown[];
    return a.length === other.length && a.every((item, index) => sameJsonValue(item, other[index]));
  }
  const left = Object.entries(a).filter(([, value]) => value !== undefined);
  const right = Object.entries(b).filter(([, value]) => value !== undefined);
  return (
    left.length === right.length &&
    left.every(([key, value]) => sameJsonValue(value, (b as Record<string, unknown>)[key]))
  );
}
