// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The last step of reading a v5 document into the model (story E3-15), and its inverse before writing one. Both
 * readers, `fromSdkDocument` (engine/sdk-document.ts) for a v5 file and `readStoredEntry` (formats/stored-model.ts) for
 * an entry a build before E3-07 stored, build the model with the fields E3-15 converts in their old forms; this step
 * gives the v6 `StudioDocument` the model is, as the converter gives it (mb-studio-sdk `tools/convert-v5`), with the
 * carry keeping what the file held so that the v5 writer still writes the file's bytes:
 *
 * - the document's `format` and `version: 6`, without `coordinateSystem`;
 * - the template as `data` (`core/v5-data.ts`), the carry keeping the template (`document.template`);
 * - the extensions v6 allows, other programs' keys in its pattern, the carry keeping the others in place
 *   (`document.extensions`, `fileExtensions`);
 * - the title and each element's name cut to 256 characters (`element.name_cut`), the carry keeping the file's
 *   (`document.title`, and the exact form of the editor state's `name`);
 * - each element's constraints in v6's form (`core/v5-constraints.ts`), the carry keeping the list;
 * - an outlined path's text and font as `outlinedText`, the carry keeping a font the document does not have;
 * - an image's crop in permille, the file's own numbers: one outside v6's range (x and y from 0 to 1000, the width and
 *   height from 1 to 1000), which v5 printed clamped to the image's pixels, stays as the file has it, so that the v5
 *   writer saves it as before until the crop is edited; the inspector writes a crop within v6's range (`croppedTo`,
 *   `ui/inspector/fields.ts`), and a v6 writer clamps one as the converter does (`image_crop`,
 *   `tools/convert-v5/src/paints.rs`), so the preview, the print and the exports, which send v6 since E3-21, print it
 *   clamped (decision 17 of the E3 stories);
 * - a text frame's path left out when it names no path of the page, where the editor showed the text straight
 *   (`text_path.dropped`), the carry keeping it (`textPath`, `core/v5-text.ts`);
 * - groups without children left out (`group.empty_dropped`), the carry keeping them in place (`document.emptyGroups`);
 * - each element id outside v6's pattern replaced (`id.replaced`), as the converter replaces it, with its story's and
 *   every reference, the carry keeping the file's (`ids`).
 *
 * The boxes of the file's lines (`LabelDocument.lineBoxes`, story E3-52), which v6 has no place for, stay on the
 * document as the reader gives them, under the model's ids.
 *
 * `fileForm` gives the writer the document and the carry with the file's ids and the groups without children back.
 */
import type {
  Constraint,
  GroupElement,
  Id,
  LabelData,
  LabelDocument,
  LabelElement,
  LabelPage,
  TextElement,
} from '../model/model.js';
import { RESOLVED_LABEL_DOCUMENT, resolutionStamp } from './continuous.js';
import { sha256Hex } from './sha256.js';
import { readConstraints } from './v5-constraints.js';
import { fromV4Template, type V4Template } from './v5-data.js';
import { v4Path } from './v5-text.js';
import { type EmptyGroupPlace, type V5Carry, type V5ElementCarry } from './v5-carry.js';

/** v6's id pattern (`studio-v6.schema.json`, `$defs.id`). */
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
/** v6's extension key pattern; the `makersbrain` namespace is reserved (W14). */
const EXTENSION_KEY = /^[A-Za-z0-9._-]+:[A-Za-z0-9._-]+$/;
const RESERVED = /^makersbrain[.:]/;
/** v6's longest title and element name, in code points. */
const NAME_LENGTH = 256;

const codePoints = (text: string) => [...text];
const cut = (text: string) => {
  const points = codePoints(text);
  return points.length > NAME_LENGTH ? points.slice(0, NAME_LENGTH).join('') : text;
};
const entryOf = (carry: V5Carry, id: Id): V5ElementCarry => (carry.elements[id] ??= {});

/** Whether `key` is an extension key v6 allows the model to hold: another program's, in v6's pattern. */
export const isOtherProgramKey = (key: string): boolean => EXTENSION_KEY.test(key) && !RESERVED.test(key);

/**
 * The id the converter gives an element whose id v6 does not allow: `v5-` and the first 32 hex digits of the SHA-256
 * of the id, with `-2`, `-3` and so on when an id of `taken` has it (`replacement_id`, `tools/convert-v5/src/pages.rs`).
 */
export function replacementId(id: Id, taken: ReadonlySet<Id>): Id {
  const base = `v5-${sha256Hex(new TextEncoder().encode(id)).slice(0, 32)}`;
  let candidate = base;
  for (let suffix = 2; taken.has(candidate); suffix++) candidate = `${base}-${suffix}`;
  return candidate;
}

/** The crop of an image the model held in fractions, as v5 permille: what the v5 writer writes (`mm()`). */
const permille = (fraction: number) => Math.sign(fraction) * Math.floor(Math.abs(fraction) * 1000 + 0.5);

/** One element's fields in their v6 forms, the carry keeping what v6 cannot hold. */
function element(raw: Record<string, unknown>, zones: ReadonlySet<string>, fonts: ReadonlySet<Id>, carry: V5Carry) {
  const id = raw.id as Id;
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (key === 'name' && typeof value === 'string' && cut(value) !== value) {
      result.name = cut(value);
      const entry = entryOf(carry, id);
      entry.exact = { ...entry.exact, name: { value: result.name, exact: value } };
    } else if (key === 'constraints') {
      const read = readConstraints(value as Constraint[] | undefined, zones);
      if (read.constraints) result.constraints = read.constraints;
      if (read.form) {
        const entry = entryOf(carry, id);
        entry.exact = { ...entry.exact, constraints: read.form };
      }
    } else if (key === 'sourceText' || key === 'sourceFontResourceId') {
      if (Object.hasOwn(result, 'outlinedText') || (key === 'sourceFontResourceId' && raw.sourceText === undefined))
        continue;
      const font = typeof raw.sourceFontResourceId === 'string' ? raw.sourceFontResourceId : undefined;
      const outlined =
        typeof raw.sourceText === 'string'
          ? { text: raw.sourceText, ...(font !== undefined && fonts.has(font) ? { font } : {}) }
          : undefined;
      if (outlined) result.outlinedText = outlined;
      if (font !== undefined && !fonts.has(font)) entryOf(carry, id).outlinedFont = { value: outlined, exact: font };
    } else if (key === 'crop' && raw.type === 'image' && value && typeof value === 'object') {
      const box = value as { x: number; y: number; width: number; height: number };
      result.crop = {
        x: permille(box.x),
        y: permille(box.y),
        width: permille(box.width),
        height: permille(box.height),
      };
    } else result[key] = value;
  }
  // An outlined path whose file named a font and no text keeps the font in the carry.
  if (raw.sourceText === undefined && typeof raw.sourceFontResourceId === 'string')
    entryOf(carry, id).outlinedFont = { value: undefined, exact: raw.sourceFontResourceId };
  return result as unknown as LabelElement;
}

/** Leaves out a frame's path that names no path of its page, the carry keeping it as the file's `textPath`. */
function framePaths(elements: LabelElement[], carry: V5Carry): void {
  const paths = new Set(elements.filter((item) => item.type === 'path').map((item) => item.id));
  for (const [index, item] of elements.entries()) {
    if (item.type !== 'text' || !item.path || paths.has(item.path.element)) continue;
    const { path, ...frame } = item;
    const entry = entryOf(carry, item.id);
    const forms = { ...entry.text?.forms };
    forms.textPath = { value: undefined, exact: forms.textPath?.exact ?? v4Path(path) };
    entry.text = { ...entry.text, forms };
    elements[index] = frame as TextElement;
  }
}

/** The place of the item at `index` of `ids`, by its neighbours (`EmptyGroupPlace`). */
const placeOf = (ids: readonly Id[], index: number): EmptyGroupPlace => ({
  after: index > 0 ? ids[index - 1] : null,
  ...(index + 1 < ids.length ? { before: ids[index + 1] } : {}),
  index,
});

/**
 * Where an item taken out at `place` goes back in `ids`: first when nothing came before it; after the item that came
 * before it while `ids` has it, else before the one that came after it, else at its index, at most at the end.
 */
function indexOfPlace(ids: readonly Id[], place: EmptyGroupPlace): number {
  if (place.after === null) return 0;
  const after = ids.indexOf(place.after);
  if (after >= 0) return after + 1;
  const before = place.before === undefined ? -1 : ids.indexOf(place.before);
  return before >= 0 ? before : Math.min(place.index, ids.length);
}

/** Takes out the groups without children, those whose children all go included, the carry keeping each in place. */
function emptyGroups(elements: LabelElement[], carry: V5Carry): void {
  const taken: NonNullable<V5Carry['document']['emptyGroups']> = [];
  for (;;) {
    const index = elements.findIndex((item) => item.type === 'group' && !item.children.length);
    if (index < 0) break;
    const group = elements[index] as GroupElement;
    const place = placeOf(
      elements.map((item) => item.id),
      index,
    );
    elements.splice(index, 1);
    const parent = elements.find((item) => item.type === 'group' && item.children.includes(group.id)) as
      GroupElement | undefined;
    const child = parent && { id: parent.id, ...placeOf(parent.children, parent.children.indexOf(group.id)) };
    if (parent) parent.children = parent.children.filter((item) => item !== group.id);
    taken.push({ group, ...place, ...(child ? { parent: child } : {}) });
  }
  if (taken.length) carry.document.emptyGroups = [...(carry.document.emptyGroups ?? []), ...taken];
}

/** Replaces the ids v6 does not allow, of elements and of their stories, with every reference to them. */
function replaceIds(document: LabelDocument, page: LabelPage, carry: V5Carry): void {
  const ids = [...page.elements.map((item) => item.id), ...document.stories.map((story) => story.id)];
  const invalid = [...new Set(ids.filter((id) => !ID.test(id)))];
  if (!invalid.length) return;
  const taken = new Set(ids.filter((id) => ID.test(id)));
  const map = new Map<Id, Id>();
  for (const id of invalid) {
    const replaced = replacementId(id, taken);
    taken.add(replaced);
    map.set(id, replaced);
  }
  const to = (id: Id) => map.get(id) ?? id;
  page.elements = page.elements.map((item) => {
    const copy = { ...item, id: to(item.id) } as LabelElement;
    if (copy.type === 'group') copy.children = copy.children.map(to);
    if (copy.type === 'text') {
      copy.story = to(copy.story);
      if (copy.path) copy.path = { ...copy.path, element: to(copy.path.element) };
    }
    return copy;
  });
  document.stories = document.stories.map((story) => (map.has(story.id) ? { ...story, id: to(story.id) } : story));
  if (document.lineBoxes) document.lineBoxes = rekeyed(document.lineBoxes, to);
  const ids6: Record<Id, Id> = { ...carry.ids };
  for (const [file, model] of map) {
    ids6[model] = file;
    if (Object.hasOwn(carry.elements, file)) {
      carry.elements[model] = carry.elements[file];
      delete carry.elements[file];
    }
  }
  carry.ids = ids6;
}

/** `record` with each key `key` under `to(key)`. */
const rekeyed = <T>(record: Record<Id, T>, to: (id: Id) => Id): Record<Id, T> =>
  Object.fromEntries(Object.entries(record).map(([id, value]) => [to(id), value]));

/** The extensions the model holds, the carry keeping the others with the order of all of them. */
function readExtensions(extensions: Record<string, unknown> | undefined, carry: V5Carry) {
  if (!extensions) return undefined;
  const own: Record<string, unknown> = {};
  const held: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(extensions)) (isOtherProgramKey(key) ? own : held)[key] = value;
  if (Object.keys(held).length) carry.document.extensions = { order: Object.keys(extensions), held };
  return Object.keys(own).length ? own : undefined;
}

/**
 * The model of a document a v5 reader built with the fields E3-15 converts in their old forms (`version: 4`, the
 * template, the extensions as the file held them but those the reader interprets, constraints as lists, an outlined
 * path's `sourceText` and `sourceFontResourceId`, an image's crop in fractions), as the module's comment says. `carry`
 * receives what the model cannot hold; its entries are under the file's element ids until this step, and under the
 * model's after it.
 */
export function toV6Model(input: object, carry: V5Carry): LabelDocument {
  const source = input as Partial<LabelDocument> & {
    template?: V4Template;
    extensions?: Record<string, unknown>;
  };
  const page = { ...source.pages![0] };
  const zones = new Set((page.zones ?? []).map((zone) => zone.id));
  const fonts = new Set((source.fonts ?? []).map((font) => font.id));
  const elements = page.elements.map((item) =>
    element(item as unknown as Record<string, unknown>, zones, fonts, carry),
  );
  framePaths(elements, carry);
  emptyGroups(elements, carry);
  page.elements = elements;
  const title = cut(source.title ?? '');
  if (title !== source.title && source.title !== undefined)
    carry.document.title = { value: title, exact: source.title };
  let data: LabelData | undefined;
  if (source.template) {
    const read = fromV4Template(source.template);
    data = read.data;
    carry.document.template = read.form;
  }
  const extensions = readExtensions(source.extensions, carry);
  const document: LabelDocument = {
    format: 'makersbrain.studio',
    version: 6,
    id: source.id!,
    title,
    createdAt: source.createdAt!,
    modifiedAt: source.modifiedAt!,
    ...(source.display ? { display: source.display } : {}),
    pages: [page, ...source.pages!.slice(1)],
    stories: source.stories ?? [],
    resources: source.resources ?? [],
    fonts: source.fonts ?? [],
    ...(source.swatches ? { swatches: source.swatches } : {}),
    outputs: source.outputs!,
    ...(source.defaultOutput !== undefined ? { defaultOutput: source.defaultOutput } : {}),
    ...(data ? { data } : {}),
    ...(extensions ? { extensions } : {}),
    // The boxes of the file's lines (story E3-52), which v6 has no place for either.
    ...(source.lineBoxes && Object.keys(source.lineBoxes).length ? { lineBoxes: source.lineBoxes } : {}),
  };
  replaceIds(document, page, carry);
  return document;
}

/**
 * The extensions the v5 writer writes for `document`: the model's, with those the carry keeps back in place
 * (`V5DocumentCarry.extensions`). A key the model no longer holds is left out; one it gained comes last.
 */
export function fileExtensions(document: LabelDocument, carry: V5Carry): Record<string, unknown> {
  const own = document.extensions ?? {};
  const kept = carry.document.extensions;
  if (!kept) return own;
  const result: Record<string, unknown> = {};
  for (const key of kept.order) {
    if (Object.hasOwn(own, key)) result[key] = own[key];
    else if (Object.hasOwn(kept.held, key)) result[key] = kept.held[key];
  }
  for (const [key, value] of Object.entries(own)) if (!Object.hasOwn(result, key)) result[key] = value;
  return result;
}

/**
 * The document and the carry the v5 writer writes `document` with: the file's id of each element and story the reader
 * replaced, with every reference, and the groups without children it took out back where they were, the last taken
 * out first: after the element that came before each in the paint order, and in the children of the group that listed
 * it after the child that came before it, as the editor kept such a group in place before E3-15 (`indexOfPlace`); a
 * group whose parent is gone comes back without one. The carry's entries and the line boxes are under the file's ids.
 * `document` and `carry` are returned as they are when the carry has neither.
 */
export function fileForm(document: LabelDocument, carry: V5Carry): { document: LabelDocument; carry: V5Carry } {
  const ids = carry.ids ?? {};
  const groups = carry.document.emptyGroups ?? [];
  if (!Object.keys(ids).length && !groups.length) return { document, carry };
  const from = (id: Id) => (Object.hasOwn(ids, id) ? ids[id] : id);
  const page = document.pages[0];
  const elements = page.elements.map((item) => {
    if (!Object.hasOwn(ids, item.id) && item.type !== 'group' && item.type !== 'text') return item;
    const copy = { ...item, id: from(item.id) } as LabelElement;
    if (copy.type === 'group') copy.children = copy.children.map(from);
    if (copy.type === 'text') {
      copy.story = from(copy.story);
      if (copy.path) copy.path = { ...copy.path, element: from(copy.path.element) };
    }
    return copy;
  });
  for (const { group, parent, ...place } of [...groups].reverse()) {
    const copy = structuredClone(group);
    elements.splice(
      indexOfPlace(
        elements.map((item) => item.id),
        place,
      ),
      0,
      copy,
    );
    const holder = parent && (elements.find((item) => item.type === 'group' && item.id === parent.id) as GroupElement);
    if (holder) {
      const children = [...holder.children];
      children.splice(indexOfPlace(children, parent!), 0, copy.id);
      elements[elements.indexOf(holder)] = { ...holder, children };
    }
  }
  const stories = document.stories.map((story) =>
    Object.hasOwn(ids, story.id) ? { ...story, id: from(story.id) } : story,
  );
  const entries: Record<Id, V5ElementCarry> = {};
  for (const [id, entry] of Object.entries(carry.elements)) entries[from(id)] = entry;
  const written: LabelDocument = {
    ...document,
    pages: [{ ...page, elements }, ...document.pages.slice(1)],
    stories,
    ...(document.lineBoxes ? { lineBoxes: rekeyed(document.lineBoxes, from) } : {}),
  };
  // A copy keeps the resolution stamp of a document resolved for output (`toV5Media`), which a spread drops.
  const stamp = resolutionStamp(document);
  if (stamp) Object.defineProperty(written, RESOLVED_LABEL_DOCUMENT, { value: stamp, enumerable: false });
  return { document: written, carry: { ...carry, elements: entries } };
}
