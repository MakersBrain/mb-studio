// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  activePage,
  storyOf,
  uuid,
  type Font,
  type LabelDocument,
  type LabelElement,
  type Story,
} from '../model/model.js';
import { fromMicrometres, toMicrometres } from '../model/units.js';
import { namedFonts } from './text/faces.js';
import { carryEntries, copyCarryEntries, type V5Carry, type V5ElementCarry } from './v5-carry.js';
let clipboard: LabelElement[] = [];
/** The stories of the copied text frames and the fonts they name (story E3-12), so a paste into any document has them. */
let stories: Story[] = [];
let fonts: Font[] = [];
/** The carry entries of the copied elements (story E3-07), so a paste into any document keeps them. */
let entries: Record<string, V5ElementCarry> = {};
/** What a paste adds: the new elements, in paint order, and the stories and fonts of the text frames among them. */
export interface PastedElements {
  elements: LabelElement[];
  stories: Story[];
  fonts: Font[];
}
/**
 * Copies the elements of `ids` of `document` with everything inside a copied group, in paint order, the stories of the
 * text frames among them with the fonts these name, and their entries in `carry`, the carry kept beside the document.
 */
export function copyElements(
  document: Pick<LabelDocument, 'pages' | 'stories' | 'fonts'>,
  ids: Iterable<string>,
  carry?: V5Carry,
) {
  const elements = activePage(document).elements;
  const byId = new Map(elements.map((item) => [item.id, item]));
  const selected = new Set<string>();
  const include = (id: string) => {
    const item = byId.get(id);
    if (!item || selected.has(id)) return;
    selected.add(id);
    if (item.type === 'group') item.children.forEach(include);
  };
  for (const id of ids) include(id);
  clipboard = structuredClone(elements.filter((item) => selected.has(item.id)));
  stories = structuredClone(clipboard.flatMap((item) => (item.type === 'text' ? (storyOf(document, item) ?? []) : [])));
  const named = namedFonts(stories);
  fonts = structuredClone(document.fonts.filter((font) => named.has(font.id)));
  entries = carry ? carryEntries(carry, selected) : {};
  return clipboard.length;
}
/**
 * New copies of the copied elements, in paint order: added in that order, they go on top of the document's paint order.
 * A copied group holds the copies of its children; an element copied without its group is pasted at the root (story
 * E3-09). A copied text frame shows a copy of its story, with the frame's new id, and the fonts the stories name come
 * along, for the document to add those it lacks (`addElements`). `carry`, the carry kept beside the document they are
 * pasted into, receives the copied entries under the new ids. `offset` is in millimetres.
 */
export function pasteElements(offset = { x: 1, y: 1 }, carry?: V5Carry): PastedElements {
  const ids = new Map(clipboard.map((item) => [item.id, uuid()]));
  if (carry)
    copyCarryEntries(
      carry,
      [...ids].map(([source, copy]) => [copy, source] as const),
      entries,
    );
  const byId = new Map(stories.map((story) => [story.id, story]));
  const pasted: Story[] = [];
  const elements = structuredClone(clipboard).map((item) => {
    item.id = ids.get(item.id)!;
    item.name += ' copy';
    item.transform.x = toMicrometres(fromMicrometres(item.transform.x) + offset.x);
    item.transform.y = toMicrometres(fromMicrometres(item.transform.y) + offset.y);
    if (item.type === 'group') item.children = item.children.flatMap((id) => ids.get(id) ?? []);
    if (item.type === 'text') {
      const story = byId.get(item.story);
      item.story = item.id;
      if (story) pasted.push({ ...structuredClone(story), id: item.id });
    }
    return item;
  });
  return { elements, stories: pasted, fonts: structuredClone(fonts) };
}
