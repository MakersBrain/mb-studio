// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  activePage,
  cloneDocument,
  elementAncestry,
  indexDocument,
  storyOf,
  type Bounds,
  type LabelDocument,
  type LabelElement,
  type Point,
  type Story,
  type Zone,
} from '../../model/model.js';
import { fromMicrometres } from '../../model/units.js';
/** The zone `element` names itself (story E3-15: v6's `constraints.zone`), or the empty string. */
export const elementZone = (element: LabelElement) => element.constraints?.zone ?? '';
/** `constraints` placed in the zone `zone`, or in none when it is empty, keeping whether resizing keeps the ratio. */
export function withZone(
  constraints: LabelElement['constraints'],
  zone: string,
): NonNullable<LabelElement['constraints']> {
  const { zone: _zone, ...rest } = constraints ?? {};
  return zone ? { ...rest, zone } : rest;
}
/** Matches the SDK's nearest element-or-ancestor zone lookup. */
export function effectiveElementZone(document: LabelDocument, element: LabelElement): string {
  for (const item of elementAncestry(document, element)) {
    const zone = elementZone(item);
    if (zone) return zone;
  }
  return '';
}
export function elementRootOffset(document: LabelDocument, element: LabelElement): Point {
  const id = effectiveElementZone(document, element);
  const zone = id ? indexDocument(document).zonesById.get(id) : undefined;
  // The page's zones hold their bounds in micrometres (story E3-14); the editor's geometry is still millimetres.
  return { x: fromMicrometres(zone?.bounds.x ?? 0), y: fromMicrometres(zone?.bounds.y ?? 0) };
}
/** The element's box on the label, in millimetres: its transform, held in micrometres, moved by its zone's origin. */
export function elementRootBounds(document: LabelDocument, element: LabelElement): Bounds {
  const offset = elementRootOffset(document, element);
  return {
    x: fromMicrometres(element.transform.x) + offset.x,
    y: fromMicrometres(element.transform.y) + offset.y,
    width: fromMicrometres(element.transform.width),
    height: fromMicrometres(element.transform.height),
  };
}
export function assignToZone(element: LabelElement, zoneId: string): LabelElement {
  const copy = structuredClone(element);
  copy.constraints = withZone(copy.constraints, zoneId);
  return copy;
}
export function expandClonedZones(document: LabelDocument): LabelDocument {
  const copy = cloneDocument(document);
  const zones = activePage(copy).zones ?? [];
  const additions: LabelElement[] = [];
  const stories: Story[] = [];
  for (const zone of zones.filter((item) => item.cloneOf)) {
    const source = zones.find((item) => item.id === zone.cloneOf);
    if (!source) throw new Error(`Clone zone ${zone.id} references missing zone ${zone.cloneOf}`);
    for (const element of activePage(copy).elements.filter((item) => elementZone(item) === source.id)) {
      const clone = assignToZone(element, zone.id);
      clone.id = `${element.id}@${zone.id}`;
      clone.name = `${element.name} (${zone.name ?? zone.id})`;
      // A cloned frame shows a copy of its story, under its own id (story E3-12).
      if (clone.type === 'text') {
        const story = storyOf(copy, clone);
        clone.story = clone.id;
        if (story) stories.push({ ...structuredClone(story), id: clone.id });
      }
      /* Coordinates remain zone-local; remove cloneOf below so the SDK does not expand this placement again. */ additions.push(
        clone,
      );
    }
    delete zone.cloneOf;
  }
  activePage(copy).elements.push(...additions);
  copy.stories = [...copy.stories, ...stories];
  return copy;
}
export interface BatchPlacement {
  record: number;
  page: number;
  zone: string;
}
export function layoutBatch(recordCount: number, zones: Zone[]): BatchPlacement[] {
  if (!zones.length) throw new Error('Batch layout requires at least one zone.');
  return Array.from({ length: recordCount }, (_, record) => ({
    record,
    page: Math.floor(record / zones.length),
    zone: zones[record % zones.length].id,
  }));
}
/** Union of the root-coordinate bounds of the given elements, or undefined when none match. */
export function selectionBounds(document: LabelDocument, ids: Iterable<string>): Bounds | undefined {
  const wanted = new Set(ids);
  const roots = activePage(document)
    .elements.filter((item) => wanted.has(item.id))
    .map((item) => elementRootBounds(document, item));
  if (!roots.length) return undefined;
  const x = Math.min(...roots.map((item) => item.x));
  const y = Math.min(...roots.map((item) => item.y));
  const right = Math.max(...roots.map((item) => item.x + item.width));
  const bottom = Math.max(...roots.map((item) => item.y + item.height));
  return { x, y, width: right - x, height: bottom - y };
}
