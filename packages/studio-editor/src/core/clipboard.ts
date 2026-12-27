// SPDX-License-Identifier: AGPL-3.0-or-later
import { uuid, type LabelElement } from '../model/model.js';
import { carryEntries, copyCarryEntries, type V5Carry, type V5ElementCarry } from './v5-carry.js';
let clipboard: LabelElement[] = [];
/** The carry entries of the copied elements (story E3-07), so a paste into any document keeps them. */
let entries: Record<string, V5ElementCarry> = {};
/** Copies the elements of `ids`, and their entries in `carry`, the carry kept beside their document. */
export function copyElements(elements: LabelElement[], ids: Iterable<string>, carry?: V5Carry) {
  const selected = new Set(ids);
  clipboard = structuredClone(elements.filter((item) => selected.has(item.id)));
  entries = carry ? carryEntries(carry, selected) : {};
  return clipboard.length;
}
/**
 * New copies of the copied elements. `carry`, the carry kept beside the document they are pasted into, receives the
 * copied entries under the new ids.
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
    item.transform.x += offset.x;
    item.transform.y += offset.y;
    if (item.groupId && ids.has(item.groupId)) item.groupId = ids.get(item.groupId);
    if (item.type === 'group') item.childIds = item.childIds.map((id) => ids.get(id) ?? id);
    return item;
  });
}
