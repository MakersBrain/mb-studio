// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The open design as a v6 file holds it (story E3-21): the one step from the editor's model to a document the v6
 * schema and its reference rules accept, which the engine's outputs send (`engine/engine-document.ts`) and E3-23's v6
 * writer writes. Since E3-15 the model is the v6 `StudioDocument`, but it can hold values the engine refuses with
 * `document.invalid` (story E3-15's review), which this step gives the forms v6 has:
 *
 * - the boxes of a v5 file's lines (`lineBoxes`, story E3-52), which v6 has no place for, are left out;
 * - the title, and the name of each page, zone, element and resource, are cut to 256 code points, as the v5 reader
 *   cuts them (`core/v5-model.ts`) and the converter cuts a title (`document.title_cut`); a title the editor renamed
 *   or an image named after a long file can be longer;
 * - a group without children, which `createGroup` of no elements or deleting a group's last child leaves, is left out,
 *   and so is a group whose children are all left out, each out of its parent's `children` too, as the v5 reader and
 *   the converter leave one out (`group.empty_dropped`);
 * - a text frame's `path` that names no path element of its page is left out, so the text prints straight, as the
 *   canvas shows it, and an element's zone (`constraints.zone`) that names no zone of its page is left out, the
 *   element placed on the page, as the canvas places it; an empty `constraints` goes with it;
 * - an image's crop outside v6's range, which a v5 file can hold (x -100, width 1300) and the reader keeps so that the
 *   v5 writer writes the file's numbers, is clamped as the converter clamps it (`image_crop`,
 *   `tools/convert-v5/src/paints.rs`): x and y from 0 to 1000, the width and the height from 1 to 1000.
 *
 * Every other field stays as the model holds it: the fields the model always holds that a v6 file may leave out (an
 * element's `name`, `visible` and `locked`, a text frame's `verticalAlign`, an image's `fit`, a transform's
 * `rotation`) are values v6 accepts. The document given is not changed; what changes is copied.
 */
import type { StudioDocument } from '../model/generated.js';
import { portableOrigins } from './resources.js';
import type {
  GroupElement,
  Id,
  LabelDocument,
  LabelElement,
  LabelPage,
  PathCommand,
  Resource,
} from '../model/model.js';

/** v6's longest title and name, in code points (`studio-v6.schema.json`: `maxLength` 256). */
export const V6_NAME_LENGTH = 256;

/** `text` cut to `V6_NAME_LENGTH` code points; `text` itself when it is not longer. */
export function cutName(text: string): string {
  const points = [...text];
  return points.length > V6_NAME_LENGTH ? points.slice(0, V6_NAME_LENGTH).join('') : text;
}

/** `item` with its `name` cut, the same object when the name is short enough or absent. */
function withCutName<T extends { name?: string }>(item: T): T {
  return item.name === undefined || cutName(item.name) === item.name ? item : { ...item, name: cutName(item.name) };
}

/** A permille within `min` and 1000, as the converter clamps an image's crop. */
const clampPermille = (value: number, min: number) => Math.min(1000, Math.max(min, Math.round(value)));

/** The elements of a page without the groups that have no children left, each out of its parent's children too. */
function withoutEmptyGroups(elements: LabelElement[]): LabelElement[] {
  let result = elements;
  for (;;) {
    const empty = new Set(
      result.filter((item) => item.type === 'group' && !item.children.length).map((item) => item.id),
    );
    if (!empty.size) return result;
    result = result
      .filter((item) => !empty.has(item.id))
      .map((item) =>
        item.type === 'group' && item.children.some((child) => empty.has(child))
          ? ({ ...item, children: item.children.filter((child) => !empty.has(child)) } as GroupElement)
          : item,
      );
  }
}

/** One element in the forms v6 accepts on `page`, whose path elements and zones are `paths` and `zones`. */
function v6Element(element: LabelElement, paths: ReadonlySet<Id>, zones: ReadonlySet<Id>): LabelElement {
  let item = withCutName(element);
  const zone = item.constraints?.zone;
  if (zone !== undefined && !zones.has(zone)) {
    const { zone: _zone, ...constraints } = item.constraints!;
    const { constraints: _constraints, ...rest } = item;
    item = (Object.keys(constraints).length ? { ...rest, constraints } : rest) as LabelElement;
  }
  if (item.type === 'text' && item.path && !paths.has(item.path.element)) {
    const { path: _path, ...frame } = item;
    item = frame as LabelElement;
  }
  if (item.type === 'image' && item.crop) {
    const { x, y, width, height } = item.crop;
    const crop = {
      x: clampPermille(x, 0),
      y: clampPermille(y, 0),
      width: clampPermille(width, 1),
      height: clampPermille(height, 1),
    };
    if (crop.x !== x || crop.y !== y || crop.width !== width || crop.height !== height) item = { ...item, crop };
  }
  return item;
}

/** `page` in the forms v6 accepts. */
function v6Page(page: LabelPage): LabelPage {
  const zones = new Set((page.zones ?? []).map((zone) => zone.id));
  const kept = withoutEmptyGroups(page.elements);
  const paths = new Set(kept.filter((item) => item.type === 'path').map((item) => item.id));
  return {
    ...withCutName(page),
    ...(page.zones ? { zones: page.zones.map(withCutName) } : {}),
    elements: kept.map((item) => v6Element(item, paths, zones)),
  };
}

/** `document` as a v6 file holds it, as the module's comment says. */
export function toV6Document(document: LabelDocument): LabelDocument {
  const { lineBoxes: _lineBoxes, ...rest } = document;
  return {
    ...rest,
    title: cutName(document.title),
    pages: document.pages.map(v6Page),
    // A document the engine made, such as a materialized record, may leave its lists out.
    ...(document.resources ? { resources: document.resources.map((item) => withCutName<Resource>(item)) } : {}),
  };
}

/**
 * The editor's model of a v6 file's document (story E3-23): `document` as `readFlatFile` or the package reader gives
 * it, in the canonical shape (every schema default written: an element's `visible` and `locked`, a transform's
 * `rotation`, a text frame's `verticalAlign`, an image's `fit`, a barcode's `humanReadable`, the data's
 * `previewRecord`), with the fields the model always holds that a v6 file may leave out (story E3-15's handoff) filled:
 * an element's and a resource's `name` with the empty string, the document's `stories`, `resources` and `fonts`, the
 * data's `records` and a `Z` command's `values` with an empty list. `v6FileDocument` leaves out exactly what this fills,
 * so a file read and written unchanged gives its canonical bytes back. Nothing else is read differently from the file:
 * a line keeps its box as stored, which the canvas draws through its middle whatever its cap or dash (E4 decision 4);
 * the diagonal of a v5 line (`readLine`, `core/v5-line.ts`) belongs to v5 and stored v4 input only. The document given
 * is not changed.
 */
export function fromV6Document(document: StudioDocument): LabelDocument {
  const named = <T extends { name?: string }>(item: T): T & { name: string } =>
    item.name === undefined ? { ...item, name: '' } : (item as T & { name: string });
  const commands = (list: readonly PathCommand[]): PathCommand[] =>
    list.map((command) =>
      command.kind === 'Z' && (command as { values?: unknown }).values === undefined
        ? { ...command, values: [] }
        : command,
    );
  const element = (item: StudioDocument['pages'][number]['elements'][number]): LabelElement => {
    const filled = named(item) as LabelElement;
    return filled.type === 'path' ? { ...filled, commands: commands(filled.commands) } : filled;
  };
  const { data, ...rest } = document;
  return {
    ...rest,
    pages: document.pages.map((page) => ({ ...page, elements: page.elements.map(element) })),
    stories: document.stories ?? [],
    resources: (document.resources ?? []).map((resource) => named(resource)) as Resource[],
    fonts: document.fonts ?? [],
    ...(data && { data: { ...data, records: data.records ?? [], previewRecord: data.previewRecord ?? 0 } }),
  } as LabelDocument;
}

/**
 * The v6 file's document of the open design (story E3-23): `toV6Document`, without the empty `name` of an element or a
 * resource that `fromV6Document` fills, which v6 reads as no name, and with each resource's origin portable: a file
 * never names the Drive account or connection an asset came from (`portableOrigins`). The empty lists the model holds
 * are left to the canonical writer, which leaves out every empty optional list (`model/canonical.ts`). What the flat
 * and package writers write, and the browser stores.
 */
export function v6FileDocument(document: LabelDocument): StudioDocument {
  const unnamed = <T extends { name?: string }>(item: T): T => {
    if (item.name !== '') return item;
    const { name: _name, ...rest } = item;
    return rest as T;
  };
  const v6 = toV6Document(portableOrigins(document));
  return {
    ...v6,
    pages: v6.pages.map((page) => ({ ...page, elements: page.elements.map(unnamed) })),
    resources: v6.resources.map(unnamed),
  } as unknown as StudioDocument;
}
