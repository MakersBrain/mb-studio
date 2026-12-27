// SPDX-License-Identifier: AGPL-3.0-or-later
import { emptyCarry, type V5Carry } from '../core/v5-carry.js';
import type { LabelDocument, LabelElement } from '../model/model.js';

/**
 * How an entry a build before E3-07 stored in IndexedDB, the in-memory model of version 4, gives its paint order and
 * groups to today's model (story E3-09). Frozen: the types below are that model's fields as they stood when E3-09
 * moved them, and this mapping stays as it is when the model changes again; a later story that moves other fields
 * maps them beside it, never through today's reader.
 *
 * The writer of that time wrote each element's `zIndex` as its `zOrder` and kept the array order, and the v5 reader
 * paints by a stable sort on `zOrder`. So the paint order of an entry is the stable sort of its elements on `zIndex`,
 * ties in array order, the order `v5PaintOrder` (`engine/sdk-document.ts`) gives the file that writer saved. A group's
 * `childIds` become its `children`, in their order; `groupId`, which repeated them, goes.
 */

/** An element of a stored entry: the fields E3-09 moved. The others are today's, until a story moves them. */
interface StoredElement {
  id: string;
  type: string;
  zIndex: number;
  groupId?: string;
  childIds?: string[];
}
/** A stored entry: `version: 4` and its elements. The other fields are today's, until a story moves them. */
interface StoredEntry {
  version: 4;
  elements: StoredElement[];
}

/** Today's elements for the elements of an entry, in paint order. */
export function storedElements(elements: readonly StoredElement[]): LabelElement[] {
  const rank = (element: StoredElement) => (Number.isFinite(element.zIndex) ? element.zIndex : 0);
  return elements
    .map((element, index) => ({ element, index }))
    .sort((a, b) => rank(a.element) - rank(b.element) || a.index - b.index)
    .map(({ element }) => {
      const { zIndex: _zIndex, groupId: _groupId, childIds, ...rest } = element;
      return (element.type === 'group' ? { ...rest, children: [...(childIds ?? [])] } : rest) as LabelElement;
    });
}

/**
 * The carry an entry is written with: the order of each element's fields, which the thermal fallback of the file the
 * writer of that time saved kept (`fallbackKeys`, `core/v5-carry.ts`), so the conversion keeps its bytes.
 */
export function storedCarry(elements: readonly StoredElement[]): V5Carry {
  const carry = emptyCarry();
  for (const element of elements) carry.elements[element.id] = { fallbackKeys: Object.keys(element) };
  return carry;
}

/** Today's document and its carry for a stored entry. */
export function readStoredEntry(value: unknown): { document: LabelDocument; carry: V5Carry } {
  const entry = value as StoredEntry;
  return {
    document: { ...entry, elements: storedElements(entry.elements) } as unknown as LabelDocument,
    carry: storedCarry(entry.elements),
  };
}
