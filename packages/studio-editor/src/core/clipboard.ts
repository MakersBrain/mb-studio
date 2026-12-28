// SPDX-License-Identifier: AGPL-3.0-or-later
import { uuid, type LabelElement } from '../model/model.js';
import { fromMicrometres, toMicrometres } from '../model/units.js';
import { carryEntries, copyCarryEntries, type V5Carry, type V5ElementCarry } from './v5-carry.js';
let clipboard: LabelElement[] = [];
/** The carry entries of the copied elements (story E3-07), so a paste into any document keeps them. */
let entries: Record<string, V5ElementCarry> = {};
/**
 * Copies the elements of `ids` with everything inside a copied group, in paint order, and their entries in `carry`, the
 * carry kept beside their document. `elements` is the document's list.
 */
export function copyElements(elements: LabelElement[], ids: Iterable<string>, carry?: V5Carry) {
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
  entries = carry ? carryEntries(carry, selected) : {};
  return clipboard.length;
}
/**
 * New copies of the copied elements, in paint order: added in that order, they go on top of the document's paint order.
 * A copied group holds the copies of its children; an element copied without its group is pasted at the root (story
 * E3-09). `carry`, the carry kept beside the document they are pasted into, receives the copied entries under the new
 * ids. `offset` is in millimetres.
 */
export function pasteElements(offset = { x: 1, y: 1 }, carry?: V5Carry): LabelElement[] {
  const ids = new Map(clipboard.map((item) => [item.id, uuid()]));
  if (carry)
    copyCarryEntries(
      carry,
      [...ids].map(([source, copy]) => [copy, source] as const),
      entries,
    );
  return structuredClone(clipboard).map((item) => {
    item.id = ids.get(item.id)!;
    item.name += ' copy';
    item.transform.x = toMicrometres(fromMicrometres(item.transform.x) + offset.x);
    item.transform.y = toMicrometres(fromMicrometres(item.transform.y) + offset.y);
    if (item.type === 'group') item.children = item.children.flatMap((id) => ids.get(id) ?? []);
    return item;
  });
}
