// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The carry (story E3-07): what a v5 file holds that the editor's model has no place for, kept beside the document
 * while the model converges on v6 (E3-07 to E3-15), so that saving a file opened before a step still writes the bytes
 * it would have written. It exists only to keep v5 files byte-identical during the convergence, and E3-25 deletes it
 * with `engine/sdk-document.ts`.
 *
 * - **What fills it.** `fromSdkDocument(value, carry)` (`engine/sdk-document.ts`) fills the carry it is given, and
 *   `toSdkDocument(document, carry)` and `toThermalDocument(document, carry)` write the entries of the elements present
 *   and of the resources the document still holds. Each convergence story that drops a value from the model moves it
 *   here, with a unit test: E3-09 the key order of the thermal fallbacks, which held `zIndex` and `groupId`; E3-10 the
 *   exact opacity and transform, E3-11 the exact colours; E3-12 the text fields of the v4 element (`text`); E3-13 the
 *   resource ids (`resources`, and each image's and SVG's `resource`); E3-14 the media's orientation and Show cut line;
 *   E3-15 the constraint kinds `inside-media` and `min-size`.
 * - **Where it lives.** In memory, beside the document in `EditorStore` (`ui/store.svelte.ts`), outside the undo history:
 *   `replace` swaps it with the document, and nothing removes an entry until the document is replaced, so undo and redo
 *   always find it. A document stored in the browser needs no carry of its own: the stored value is the v5 file, which
 *   holds these values, and reading it back fills a new carry (`persistence/database.ts`).
 * - **Copies.** Duplicate and paste copy the source element's entry to the new id (`copyCarryEntries`), as the
 *   commands copy the whole element; the clipboard holds the entries of the elements it copied (`carryEntries`). An
 *   inserted element has none and is written as today's editor writes a new element.
 * - **Writers.** Every writer of a v5 document takes a carry: the browser store and autosave, Save, the Drive save,
 *   Export JSON, Drive's size check, the print requests the job journal, the local agent and the cloud keep, and the
 *   corpus tool. The adapter's calls into the Studio module, whose JSON only the module reads, write with
 *   `moduleCarry()` (see there).
 */
import type { Id, LabelDocument, Paint, ResourceOrigin, TextRun, Transform } from '../model/model.js';
import type { TransformMm } from '../model/units.js';

/**
 * A value the v6 model holds rounded or normalised, kept as the v5 file holds it (millimetres with more than three
 * decimals, a colour that is not hex): `exact` is written only while the model still holds `value`, the v6 value it
 * was read as, so an unedited field saves its original bytes and an edited one saves what today's editor writes for the
 * new value.
 */
export interface ExactForm<Value = unknown, Exact = unknown> {
  value: Value;
  exact: Exact;
}

/**
 * Document values the model has no place for. Empty until E3-14 moves the media's orientation and Show cut line here.
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- E3-14 adds the document values
export interface V5DocumentCarry {}

/** What a v5 file holds for one element that the v6 model cannot hold exactly. */
export interface V5ElementCarry {
  /**
   * Exact forms of the element's editor state (`makersbrain.editor:state`, `engine/editor-metadata.ts`), by the key of
   * the editor state they stand for. The writer compares `value` with the model's field of the same name; a story whose
   * model field has another name or place reads it there. E3-15 adds the constraint kinds v6 drops.
   *
   * `opacity` (story E3-10): the fraction from 0 to 1 the editor state held, with the permille the model holds it as,
   * when permille rounds it. The thermal fallback, its drawing and the v5 `opacityPermille` take it too (`v4Units`).
   */
  exact?: Record<string, ExactForm>;
  /**
   * The transform the model held before story E3-10, in millimetres and degrees, with the transform in micrometres and
   * millidegrees it was read as, when these round it. Only an entry a build before E3-07 stored in the browser has one
   * (`formats/stored-model.ts`): a v5 file holds micrometres and millidegrees, which the model holds exactly. The
   * thermal fallback and its drawing take it (`v4Units`, `engine/editor-metadata.ts`).
   */
  transform?: ExactForm<Transform, TransformMm>;
  /**
   * The keys of the element's thermal fallback (the editor state's `fallback`, a whole v4 element kept for a shape the
   * SDK prints as a drawing) in the order the file held them. The model no longer holds the `zIndex` and `groupId` among
   * them (E3-09), so the writer puts them back where they were while the element still has the other keys in that
   * order, and an unedited element saves its original bytes.
   */
  fallbackKeys?: string[];
  /**
   * The paint fields of a shape or path as the file held them (story E3-11, `core/v5-paint.ts`), by their v4 key
   * (`fillColor`, `strokeWidth`, `fillGradient`, `sides`, ...), where the v4 form written from the model would differ:
   * a CSS colour that is not hex, a colour the print read as another, a stroke or fill that never printed, a length or
   * fraction the model rounds. Each `value` is the model value the key is written from (the fill, the stroke's paint,
   * width, dash, cap or join, or the field itself), so a key keeps the file's value while that is unchanged. The editor
   * state, the thermal fallback, its drawing and the SDK's shape fields take them (`toV4Painted`).
   */
  paint?: Record<string, ExactForm>;
  /**
   * The resource id an image or SVG named in the file (story E3-13), with the SHA-256 the element was read as naming:
   * two ids can hold the same bytes, which the model keeps as one resource.
   */
  resource?: ExactForm<string, Id>;
  /**
   * The text fields of a text frame and its story as the file held them (story E3-12, `core/v5-text.ts`), where the v4
   * form written from the model would differ.
   */
  text?: V5TextCarry;
  /**
   * The fill the inspector's Filled box removed from the shape this session (story E3-11), which ticking the box gives
   * back (`heldFill`, `core/v5-paint.ts`). Not from the file and never written: it is kept here because an entry
   * follows its element as the inspector needs, copied by duplicate and paste, dropped when another document opens.
   */
  removedFill?: Paint;
}

/**
 * What a v5 file holds for a text element that the frame and its story cannot hold exactly (story E3-12,
 * `core/v5-text.ts`).
 */
export interface V5TextCarry {
  /**
   * Exact forms of the element's v4 fields, by key, each with the model value it is written from: `face` (the
   * family, weight and font id, with the story's default font), `fontSize` (millimetres, with the size), `color` (a CSS
   * colour, with the colour), `letterSpacing` and `lineHeight` (with theirs), `textPath` (the path's id and offset in
   * percent, with the frame's `path`), and `runs` (the runs as the file held them, with the story's text, defaults and
   * runs).
   */
  forms?: Record<string, ExactForm>;
  /**
   * The v4 style of a run, without its text, by the key of the v6 style it was read as, with the story's default font
   * and italic (`runStyleKey`): written for a run that still reads as that style once the story's runs change.
   */
  styles?: Record<string, Omit<TextRun, 'text'>>;
  /**
   * The v4 value of one field of a run's style, by the field and the v6 value it was read as (`runFieldKey`): `face`
   * (the family, weight and font id, by font), `fontSize`, `color` and `letterSpacing`. Written for a run whose style
   * `styles` does not know once another of its fields changes, so a colour keeps its CSS text when the run's size
   * changes.
   */
  fields?: Record<string, unknown>;
}

/**
 * One resource of the v5 file, by the id the file gave it (story E3-13, `core/v5-resources.ts`). The model keeps one
 * resource per SHA-256, with the name, media type and origin of the first id that holds those bytes (W6); each id's own
 * are exact forms, whose `value` is the model resource's when the file was read, so an id keeps its own while the
 * resource is unchanged.
 */
export interface V5ResourceEntry {
  id: Id;
  sha256: string;
  name: ExactForm<string, string>;
  mediaType: ExactForm<string, string>;
  origin: ExactForm<ResourceOrigin | undefined, ResourceOrigin | undefined>;
  /**
   * A font of the editor state (`fonts`), whose id is the document font's: written with the fonts, after the other
   * resources. The others are written in the order of the file.
   */
  font?: true;
  /**
   * A font's object in the editor state as the file wrote it, its `data` left empty: written in its key order, with the
   * keys today's editor does not write, while the font's face and its resource's name, media type and origin are still
   * `value`.
   */
  state?: ExactForm<
    {
      family: string;
      weight: number;
      style: 'normal' | 'italic';
      name: string;
      mediaType: string;
      origin: ResourceOrigin | undefined;
    },
    Record<string, unknown>
  >;
}

export interface V5Carry {
  document: V5DocumentCarry;
  /**
   * The resources of the file, in its order (story E3-13): the editor's resource ids, which v5 files hold and v6 drops,
   * with the name, media type and origin of each.
   */
  resources: V5ResourceEntry[];
  /** One entry per element id. */
  elements: Record<Id, V5ElementCarry>;
}

/** A document with its carry, as reading a v5 file gives it. */
export interface CarriedDocument {
  document: LabelDocument;
  carry: V5Carry;
}

export const emptyCarry = (): V5Carry => ({ document: {}, resources: [], elements: {} });

/**
 * The carry the adapter writes its calls into the Studio module with (`engine/printer-sdk-adapter.ts`): render,
 * measure, materialize, validate, plan and export. The module reads no editor state, which is where the exact forms
 * and constraints go, and the document values and resource ids the carry keeps change no measurement, plan or
 * validation. Without its resource ids, a call names each resource by an id of its hash, once however many ids the
 * file had for the same bytes (story E3-13): the module reads the same bytes. A materialized copy keeps the element
 * ids, so its caller writes it with the source's carry, and the adapter strips the copy's element state anyway.
 *
 * The module prints the model's paint, not the text the file held (story E3-11). The model holds each colour as it
 * printed, so every file of the v5 corpus prints the same raster either way. A drawing whose values were finer than
 * v6 keeps them (a gradient stop's offset, a pattern's scale, a polygon's or star's roundness, inner radius or
 * randomness, in permille; a stop's opacity, in 255ths) is drawn with them rounded, as the converter rounds them, so
 * such a file can print a few dots differently in the preview, print and export than in its saved file, which keeps
 * them: 3 and 10 dots for the two such shapes of a review's test file. The adapter and the engine worker take no
 * carry, and E3-25 deletes it, after which every route prints the model.
 *
 * The box a file gave a line is not kept here but in the document (`LabelDocument.lineBoxes`, story E3-52,
 * `core/v5-line.ts`), so that the module, too, prints an unedited line where the file did.
 */
export const moduleCarry = (): V5Carry => emptyCarry();

/** A deep copy, for a store that must not share entries with another (a working copy). */
export const cloneCarry = (carry: V5Carry): V5Carry => structuredClone(carry);

/** The entries of `ids`, copied, for the clipboard. */
export function carryEntries(carry: V5Carry, ids: Iterable<Id>): Record<Id, V5ElementCarry> {
  const entries: Record<Id, V5ElementCarry> = {};
  for (const id of ids) if (Object.hasOwn(carry.elements, id)) entries[id] = structuredClone(carry.elements[id]);
  return entries;
}

/**
 * Gives each copy the entry of its source: `copies` maps a new element id to the id of the element it copies, and
 * `entries` holds the sources' entries (the carry itself for a duplicate, the clipboard's for a paste). An entry
 * already under a new id is kept: entries are never removed or replaced until the document is.
 */
export function copyCarryEntries(
  carry: V5Carry,
  copies: Iterable<readonly [copy: Id, source: Id]>,
  entries: Record<Id, V5ElementCarry> = carry.elements,
): void {
  for (const [copy, source] of copies)
    if (Object.hasOwn(entries, source) && !Object.hasOwn(carry.elements, copy))
      carry.elements[copy] = structuredClone(entries[source]);
}

/** `form.exact` while `current` is still the value it was read as, otherwise `written`, what today's editor writes. */
export function exactValue<Value, Exact>(
  form: ExactForm<Value, Exact> | undefined,
  current: Value,
  written: Exact,
): Exact {
  return form && sameValue(form.value, current) ? structuredClone(form.exact) : written;
}

/** Structural equality of JSON values; undefined object fields are ignored, as JSON leaves them out. */
function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const other = b as unknown[];
    return a.length === other.length && a.every((item, index) => sameValue(item, other[index]));
  }
  const left = Object.entries(a).filter(([, value]) => value !== undefined);
  const right = Object.entries(b).filter(([, value]) => value !== undefined);
  return (
    left.length === right.length && left.every(([key, value]) => sameValue(value, (b as Record<string, unknown>)[key]))
  );
}
