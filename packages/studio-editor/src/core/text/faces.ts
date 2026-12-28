// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The faces text prints in (story E3-12, decision W7). Every story names a document font, and so does every run that
 * sets its own face. A font with a file has `source.resource`; text in a family the document embeds no file for names a
 * font whose source is the SDK's 8x8 bitmap face (`builtin: bitmap-8x8`), under the family and weight the editor shows
 * it in, which the canvas draws in that family, as a browser has it, and which prints in the bitmap face. Until E3-23,
 * such text prints in a font with a file of the same family, weight and style when the document has one (`printedFont`,
 * `core/text/stories.ts`; `v4TextFontId`, `core/v5-text.ts`), as before E3-12; the fonts with a file are the ones
 * matched (`embeddedFaces`).
 *
 * The editor adds such a font the first time text names the face (`FontTable.builtin`), and a command drops it when no
 * story names it any more (`withoutUnusedBuiltins`, `changed` in `core/commands.ts`). Its id is `bitmap-8x8:` with the
 * family and the weight, and the font of the family `Built-in 8x8` and weight 400 is `BITMAP_FONT` itself.
 */
import { BITMAP_FONT, type Font, type Id, type LabelDocument, type Story } from '../../model/model.js';

/** Whether `font` prints in the SDK's built-in bitmap face, without a file. */
export const isBuiltinFont = (font: Pick<Font, 'source'> | undefined): boolean => !!font && 'builtin' in font.source;
/** The fonts with a file: those the match of `printedFont` reads, as the document's fonts were before E3-12. */
export const embeddedFaces = <T extends Pick<Font, 'source'>>(fonts: readonly T[]): T[] =>
  fonts.filter((font) => !isBuiltinFont(font));

/** The longest id v6 allows. */
const ID_LENGTH = 128;
const PREFIX = `${BITMAP_FONT.id}:`;
/** A family as the part of an id it is: v6 ids allow letters, digits, `.`, `_`, `:` and `-`. */
function slug(family: string): string {
  const text = family
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return text || 'family';
}
/** The id of a new font of the bitmap face for `family` and `weight`, not among `taken`. */
function builtinId(family: string, weight: number, taken: (id: Id) => boolean): Id {
  const tail = `:${weight}`;
  const base = slug(family).slice(0, ID_LENGTH - PREFIX.length - tail.length - 4);
  let id = `${PREFIX}${base}${tail}`;
  for (let count = 2; taken(id); count += 1) id = `${PREFIX}${base}-${count}${tail}`;
  return id;
}

/**
 * The fonts text may name while it is edited: the document's, and those of the bitmap face it names for the first time,
 * which the command that saves the text adds (`added`). `fonts` may be a function that reads the document's fonts
 * as they are when asked, for an edit that lasts while other commands embed fonts.
 */
export class FontTable {
  readonly added: Font[] = [];
  readonly #base: () => readonly Font[];
  constructor(fonts: readonly Font[] | (() => readonly Font[])) {
    this.#base = typeof fonts === 'function' ? fonts : () => fonts;
  }
  /** The document's fonts, then the added ones it lacks. */
  get fonts(): readonly Font[] {
    const base = this.#base();
    if (!this.added.length) return base;
    const ids = new Set(base.map((font) => font.id));
    return [...base, ...this.added.filter((font) => !ids.has(font.id))];
  }
  byId(id: Id | undefined): Font | undefined {
    if (id === undefined) return undefined;
    return this.#base().find((font) => font.id === id) ?? this.added.find((font) => font.id === id);
  }
  /** The font of the bitmap face under `family` and `weight`: the document's, else a new one, added. */
  builtin(family: string, weight: number): Font {
    const same = (font: Font) => isBuiltinFont(font) && font.family === family && font.weight === weight;
    const existing = this.#base().find(same) ?? this.added.find(same);
    if (existing) return existing;
    const bitmap = family === BITMAP_FONT.family && weight === BITMAP_FONT.weight && !this.byId(BITMAP_FONT.id);
    const font: Font = bitmap
      ? (structuredClone(BITMAP_FONT) as Font)
      : {
          id: builtinId(family, weight, (id) => !!this.byId(id)),
          family,
          weight,
          style: 'normal',
          source: { builtin: 'bitmap-8x8' },
        };
    this.added.push(font);
    return font;
  }
  /**
   * The font of a face as the editor held it before E3-12: the font `fontResourceId` names, whatever family and weight
   * it has, else the font of the bitmap face under `family` and `weight`.
   */
  face(family: string, weight: number, fontResourceId?: Id): Font {
    return this.byId(fontResourceId) ?? this.builtin(family, weight);
  }
}

/** The family, weight and style a font id shows: the font's, or the editor's own sans-serif for an id none has. */
export function fontFace(
  fonts: readonly Font[],
  id: Id | undefined,
): Pick<Font, 'family' | 'weight' | 'style'> & { embedded: boolean } {
  const font = id === undefined ? undefined : fonts.find((item) => item.id === id);
  return font
    ? { family: font.family, weight: font.weight, style: font.style, embedded: !isBuiltinFont(font) }
    : { family: 'sans-serif', weight: 400, style: 'normal', embedded: false };
}

/** The ids of the fonts `stories` name, their defaults' and their runs'. */
export function namedFonts(stories: readonly Story[]): Set<Id> {
  const named = new Set<Id>();
  for (const story of stories) {
    named.add(story.defaults.font);
    for (const run of story.runs ?? []) if (run.font !== undefined) named.add(run.font);
  }
  return named;
}

/**
 * `fonts` without the fonts of the bitmap face that no story of `stories` names; the same array when there are none.
 */
export function withoutUnusedBuiltins(fonts: Font[], stories: readonly Story[]): Font[] {
  if (!fonts.some(isBuiltinFont)) return fonts;
  const named = namedFonts(stories);
  const kept = fonts.filter((font) => !isBuiltinFont(font) || named.has(font.id));
  return kept.length === fonts.length ? fonts : kept;
}

/** The fonts of `fonts` that `document` lacks by id, to add with text that names them. */
export function missingFonts(document: Pick<LabelDocument, 'fonts'>, fonts: readonly Font[]): Font[] {
  const ids = new Set(document.fonts.map((font) => font.id));
  return fonts.filter((font) => !ids.has(font.id));
}
