// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The v6 document the editor's outputs send to the engine (story E3-21), in place of the v5 thermal document
 * (`toThermalDocument`), which the corpus tool alone still writes:
 *
 * - `engineDocument`: the open design as a v6 file holds it (`toV6Document`, `core/v6-document.ts`), each resource with
 *   the base64 the module reads (an empty `dataBase64` where the module reads its own store), and the profile it prints
 *   with (`outputProfile`) holding the raster the label prints with (`printRaster`, `core/raster.ts`): since E3-14 the
 *   default profile's `raster` is the label's own dither, and a label whose image has a dither of its own prints with
 *   that image's, as the v5 thermal document writes it, where the profile alone would print it with auto at 128.
 * - `combinedDocument`: several such documents as the pages of one, for the outputs that take several documents (a
 *   batch PDF's labels, a sheet's), which the engine exports from one document; every page, element, story and font id
 *   is renamed so that no two clash, and each page keeps its own size, zones and elements.
 * - `sheetProfile`: the `label-sheet` profile the sheet panel exports through (story E3-21, task 5), built from the
 *   `sheet` preference on a copy of the document that is never saved: E3 makes no such profile in a design.
 * - `combinedRuns`: the outputs' labels in runs whose combined document stays within what the engine reads
 *   (`V6_DOCUMENT_LIMITS`), where the v5 module counted each document on its own.
 */
import { printRaster } from '../core/raster.js';
import type { ResourceTexts } from '../core/v5-resources.js';
import { toV6Document } from '../core/v6-document.js';
import type { Id, LabelDocument, LabelElement, OutputProfile } from '../model/model.js';
import { defaultProfile } from '../model/model.js';
import type { Font, Story, StudioDocument } from '../model/generated.js';
import type { SheetDefinition, SheetOptions } from './sdk-types.js';
import { printProfile } from './module-engine.js';

/**
 * The profile the outputs print and export `document` with: the one it prints through on a label printer
 * (`printProfile`, story E3-05), its default profile when that is thermal, else its first thermal one; without a
 * thermal profile, its default profile. Until E3-23 a design has one thermal profile, its default.
 */
export function outputProfile(document: Pick<LabelDocument, 'outputs' | 'defaultOutput'>): OutputProfile {
  return printProfile(document as StudioDocument) ?? defaultProfile(document);
}

/**
 * `document` as the engine's outputs send it, as the module's comment says; `texts` gives each resource's base64. A
 * resource it gives none goes with an empty `dataBase64`, which the module reads from its store, or, with `detached`,
 * without one, as the editor's documents hold it (story E3-20), for the engine to read from the page's index (the
 * resource sender of `resource-store.ts`, or `createLocalEngine` in one host).
 */
export function engineDocument(document: LabelDocument, texts: ResourceTexts, detached = false): StudioDocument {
  const v6 = toV6Document(document);
  const profile = outputProfile(document);
  const raster = profile.kind === 'thermal' ? printRaster(document) : undefined;
  return {
    ...v6,
    resources: (v6.resources ?? []).map((resource) => {
      const text = texts(resource);
      if (detached && (text === undefined || text === null)) {
        const { dataBase64: _data, ...rest } = resource as typeof resource & { dataBase64?: string };
        return rest;
      }
      return { ...resource, dataBase64: text ?? '' };
    }),
    outputs: v6.outputs.map((item) => (item.id === profile.id && raster ? { ...item, raster } : item)),
  } as StudioDocument;
}

/**
 * The limits the engine holds a v6 document to before it reads it: `DocumentLimits::default()` of
 * `mb_studio_render::model`, which mb-studio-sdk's `crates/mb-studio-wasm/src/v6.rs` (`parse`) checks; the module
 * exports none of them. A document past one is refused with `document.limit_exceeded`: its pages, its elements on all
 * pages together (groups included), and the entries of its `resources`. A combined document counts every label's.
 */
export const V6_DOCUMENT_LIMITS = Object.freeze({ pages: 200, elements: 10_000, resources: 1_000 });

/**
 * `items` in order, in runs whose documents (`documentsOf`), combined into one (`combinedDocument`), stay within
 * `V6_DOCUMENT_LIMITS`: the pages and the elements of every document of a run together, and its resources' distinct
 * hashes, which the combined document holds once each. A run has at most `maxItems` items. An item past a limit on
 * its own makes a run alone, which the engine then refuses with its own error.
 */
export function combinedRuns<T>(
  items: readonly T[],
  documentsOf: (item: T) => readonly Pick<LabelDocument, 'pages' | 'resources'>[],
  maxItems = Number.POSITIVE_INFINITY,
): T[][] {
  const runs: T[][] = [];
  let run: T[] = [];
  let pages = 0;
  let elements = 0;
  let resources = new Set<string>();
  for (const item of items) {
    const documents = documentsOf(item);
    const itemPages = documents.reduce((sum, document) => sum + document.pages.length, 0);
    const itemElements = documents.reduce(
      (sum, document) => sum + document.pages.reduce((count, page) => count + page.elements.length, 0),
      0,
    );
    const hashes = documents.flatMap((document) => (document.resources ?? []).map((resource) => resource.sha256));
    const fits =
      run.length < maxItems &&
      pages + itemPages <= V6_DOCUMENT_LIMITS.pages &&
      elements + itemElements <= V6_DOCUMENT_LIMITS.elements &&
      new Set([...resources, ...hashes]).size <= V6_DOCUMENT_LIMITS.resources;
    if (run.length && !fits) {
      runs.push(run);
      run = [];
      pages = 0;
      elements = 0;
      resources = new Set();
    }
    run.push(item);
    pages += itemPages;
    elements += itemElements;
    for (const hash of hashes) resources.add(hash);
  }
  if (run.length) runs.push(run);
  return runs;
}

/** The renamed ids of one document of a combined one. */
interface Renaming {
  element: (id: Id) => Id;
  zone: (id: Id) => Id;
  story: (id: Id) => Id;
  font: (id: Id) => Id;
}

/** A map of the ids of `items` to `prefix` and each one's index, as `combinedDocument` renames them. */
function renamer(items: readonly { id: Id }[], prefix: string): (id: Id) => Id {
  const map = new Map(items.map((item, index) => [item.id, `${prefix}${index}`]));
  return (id) => map.get(id) ?? id;
}

/** `element` with its id and every id it names renamed. */
function renamedElement(element: LabelElement, to: Renaming): LabelElement {
  const copy = { ...element, id: to.element(element.id) } as LabelElement;
  if (copy.constraints?.zone !== undefined)
    copy.constraints = { ...copy.constraints, zone: to.zone(copy.constraints.zone) };
  if (copy.type === 'group') copy.children = copy.children.map(to.element);
  if (copy.type === 'text') {
    copy.story = to.story(copy.story);
    if (copy.path) copy.path = { ...copy.path, element: to.element(copy.path.element) };
  }
  if (copy.type === 'path' && copy.outlinedText?.font !== undefined)
    copy.outlinedText = { ...copy.outlinedText, font: to.font(copy.outlinedText.font) };
  return copy;
}

/** `story` with its id and the fonts its defaults and runs name renamed. */
function renamedStory(story: Story, to: Renaming): Story {
  const font = <T extends { font?: Id }>(style: T): T =>
    style.font === undefined ? style : { ...style, font: to.font(style.font) };
  return {
    ...story,
    id: to.story(story.id),
    defaults: font(story.defaults),
    ...(story.runs ? { runs: story.runs.map(font) } : {}),
  };
}

/**
 * `documents`, engine documents of one design (the records of a batch, the slots of a La Poste sheet), as the pages
 * of one document: the first document's id, title, profiles (without the pages a profile lists), swatches and
 * default profile, every document's pages in order with their elements, stories and fonts, and each resource once.
 * Page `n` of the result is `p<n>`; the elements, zones, stories and fonts of document `d` are `d<d>e<i>`, `d<d>z<i>`,
 * `d<d>s<i>` and `d<d>f<i>`, by their index in their list (the schema wants a zone's id unique in the document, as
 * every other). A swatch a document names is the first document's of that id: the
 * documents of one design share them.
 */
export function combinedDocument(documents: readonly StudioDocument[]): StudioDocument {
  const [first] = documents;
  const pages: StudioDocument['pages'] = [];
  const stories: Story[] = [];
  const fonts: Font[] = [];
  const resources = new Map<string, NonNullable<StudioDocument['resources']>[number]>();
  documents.forEach((document, index) => {
    const elements = document.pages.flatMap((page) => page.elements);
    const to: Renaming = {
      element: renamer(elements, `d${index}e`),
      zone: renamer(
        document.pages.flatMap((page) => page.zones ?? []),
        `d${index}z`,
      ),
      story: renamer(document.stories ?? [], `d${index}s`),
      font: renamer(document.fonts ?? [], `d${index}f`),
    };
    for (const page of document.pages)
      pages.push({
        ...page,
        id: `p${pages.length}`,
        ...(page.zones && {
          zones: page.zones.map((zone) => ({
            ...zone,
            id: to.zone(zone.id),
            ...(zone.cloneOf !== undefined && { cloneOf: to.zone(zone.cloneOf) }),
          })),
        }),
        elements: page.elements.map((element) => renamedElement(element as LabelElement, to)),
      } as StudioDocument['pages'][number]);
    for (const story of document.stories ?? []) stories.push(renamedStory(story, to));
    for (const font of document.fonts ?? []) fonts.push({ ...font, id: to.font(font.id) });
    for (const resource of document.resources ?? [])
      if (!resources.has(resource.sha256)) resources.set(resource.sha256, resource);
  });
  const { data: _data, ...head } = first;
  return {
    ...head,
    pages,
    stories,
    fonts,
    resources: [...resources.values()],
    outputs: first.outputs.map(({ pages: _pages, ...profile }) => profile),
  };
}

/** The v6 sheet of a v5 sheet layout, every length in micrometres as both hold it. */
function v6Sheet(layout: SheetDefinition): NonNullable<OutputProfile['imposition']>['sheet'] {
  return layout.kind === 'grid'
    ? {
        kind: 'grid',
        paperWidth: layout.paperWidthUm,
        paperHeight: layout.paperHeightUm,
        rows: layout.rows,
        columns: layout.columns,
        labelWidth: layout.labelWidthUm,
        labelHeight: layout.labelHeightUm,
        marginLeft: layout.marginLeftUm,
        marginTop: layout.marginTopUm,
        gapX: layout.gapXUm,
        gapY: layout.gapYUm,
      }
    : {
        kind: 'explicit',
        paperWidth: layout.paperWidthUm,
        paperHeight: layout.paperHeightUm,
        slots: layout.slots.map((slot) => ({
          x: slot.xUm,
          y: slot.yUm,
          width: slot.widthUm,
          height: slot.heightUm,
        })),
      };
}

/**
 * The `label-sheet` profile of `layout` and `options` for `document`, under an id none of its profiles has: the
 * sheet, its fill order and first slot, and the dpi of the sheets, with the raster of the profile the label prints
 * with (`outputProfile`), as the v5 sheet draws each label with its document's dither.
 */
export function sheetProfile(document: StudioDocument, layout: SheetDefinition, options: SheetOptions): OutputProfile {
  const ids = new Set(document.outputs.map((profile) => profile.id));
  let id = 'sheet';
  for (let suffix = 2; ids.has(id); suffix++) id = `sheet-${suffix}`;
  const raster = outputProfile(document as LabelDocument).raster;
  return {
    id,
    name: 'Sheet',
    kind: 'label-sheet',
    colour: { space: 'mono' },
    dpi: options.dpi,
    ...(raster ? { raster } : {}),
    imposition: sheetImposition(layout, options),
  };
}

/**
 * The imposition of the `label-sheet` profile of `layout` from slot `options.firstSlot` (`sheetProfile`), in
 * micrometres: what the sheet preview plans with (`Engine.planSheet`, story E3-21b) and the sheet PDF exports through.
 */
export function sheetImposition(
  layout: SheetDefinition,
  options: Pick<SheetOptions, 'firstSlot'>,
): NonNullable<OutputProfile['imposition']> {
  return {
    sheet: v6Sheet(layout),
    firstSlot: options.firstSlot,
    ...(layout.kind === 'grid' ? { fillOrder: layout.fillOrder } : {}),
  };
}
