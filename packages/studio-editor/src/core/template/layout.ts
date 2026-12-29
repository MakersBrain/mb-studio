// SPDX-License-Identifier: AGPL-3.0-or-later
import { ditherSetting } from '../document-settings.js';
import { storyFontIds } from '../text/stories.js';
import {
  activePage,
  defaultProfile,
  storyOf,
  uuid,
  type Id,
  type LabelData,
  type LabelDocument,
  type ColorRef,
  type LabelElement,
  type Paint,
  type PathElement,
  type ShapeNumbers,
  type Story,
  type Stroke,
} from '../../model/model.js';
import { printRaster } from '../raster.js';
import type { V5Carry } from '../v5-carry.js';
import { writeResources } from '../v5-resources.js';

function pick<T extends object, K extends keyof T>(source: T, ...keys: K[]): Pick<T, K> {
  const result = {} as Pick<T, K>;
  for (const key of keys) if (Object.hasOwn(source, key)) result[key] = source[key];
  return result;
}

function pathGenerator(generator: PathElement['generator']) {
  switch (generator?.kind) {
    case 'spiral':
      return pick(generator, 'kind', 'turns', 'divergence', 'innerRadius', 'reverse');
    case 'box3d':
      return {
        ...pick(generator, 'kind', 'perspective'),
        vanishing: generator.vanishing.map((point) => pick(point, 'x', 'y')),
        ...pick(generator, 'depth'),
        ...(generator.faceFills ? { faceFills: generator.faceFills.map(colourRef) } : {}),
      };
    case 'dipPen':
      return pick(
        generator,
        'kind',
        'width',
        'thinning',
        'angle',
        'mass',
        'fixation',
        'pressureSensitive',
        'minWidth',
        'maxWidth',
      );
  }
}
const colourRef = (colour: ColorRef): ColorRef => (typeof colour === 'string' ? colour : { swatch: colour.swatch });
function paintValue(paint: Paint): Paint {
  switch (paint.type) {
    case 'solid':
      return { type: 'solid', color: colourRef(paint.color) };
    case 'pattern':
      return {
        ...pick(paint, 'type', 'pattern'),
        foreground: colourRef(paint.foreground),
        background: colourRef(paint.background),
        ...pick(paint, 'scale'),
      };
    default:
      return {
        ...pick(paint, 'type', 'angle'),
        stops: paint.stops.map((stop) => ({ offset: stop.offset, color: colourRef(stop.color) })),
      };
  }
}
const strokeValue = (stroke: Stroke): Stroke => ({
  paint: paintValue(stroke.paint),
  ...pick(stroke, 'width', 'dash', 'cap', 'join'),
});

// Unlike native SDK elements, these editable fallbacks are stored as entire
// objects in the editor extension. A previous import may have added row caches.
function layoutElement(element: LabelElement): LabelElement {
  if (element.type !== 'path' && element.type !== 'star' && element.type !== 'polygon') return element;
  const common = {
    ...pick(element, 'id', 'name', 'visible', 'locked', 'opacity'),
    transform: pick(element.transform, 'x', 'y', 'width', 'height', 'rotation'),
    ...(element.constraints ? { constraints: pick(element.constraints, 'preserveAspect', 'zone') } : {}),
    ...(element.stroke ? { stroke: strokeValue(element.stroke) } : {}),
    ...(element.fill ? { fill: paintValue(element.fill) } : {}),
  };
  if (element.type === 'path')
    return {
      ...common,
      ...pick(element, 'type', 'fillRule'),
      ...(element.outlinedText ? { outlinedText: pick(element.outlinedText, 'text', 'font') } : {}),
      commands: element.commands.map((command) => ({ kind: command.kind, values: command.values }) as typeof command),
      generator: pathGenerator(element.generator),
    };
  return {
    ...common,
    ...pick(
      element as typeof element & ShapeNumbers,
      'type',
      'cornerRadius',
      'sides',
      'points',
      'innerRadius',
      'rounded',
      'randomAmount',
      'randomSeed',
    ),
  } as LabelElement;
}

/**
 * The layout's data without its records (C3, story E3-15): the fields with their labels, the derived columns and the
 * quantity field, without imported row caches or extra metadata.
 */
function emptyData({ fields, derived, quantityField }: LabelData): LabelData {
  return {
    fields: fields.map((field) => pick(field, 'key', 'label')),
    ...(derived && { derived: derived.map(({ name, expression }) => ({ name, expression })) }),
    ...(quantityField && { quantityField }),
    records: [],
    previewRecord: 0,
  };
}

/**
 * The fonts (by id) and resources (by SHA-256) the elements of `document` use: the artwork of images and SVGs, the
 * fonts the stories of text frames need (`storyFontIds`), and the font a path was outlined from, with each used font's
 * file.
 */
export function usedFaces(document: LabelDocument): { fonts: Set<Id>; resources: Set<string> } {
  const used = new Set<Id>();
  const usedResources = new Set<string>();
  for (const element of activePage(document).elements) {
    if (element.type === 'image' || element.type === 'svg') usedResources.add(element.resource);
    if (element.type === 'path' && element.outlinedText?.font) used.add(element.outlinedText.font);
    const story = element.type === 'text' ? storyOf(document, element) : undefined;
    if (story) for (const id of storyFontIds(document.fonts, story)) used.add(id);
  }
  for (const font of document.fonts)
    if (used.has(font.id) && 'resource' in font.source) usedResources.add(font.source.resource);
  return { fonts: used, resources: usedResources };
}

/** A story's own fields, without imported extras, as the editor makes them. */
function layoutStory(story: Story): Story {
  return structuredClone(pick(story, 'id', 'defaults', 'text', 'runs', 'paragraphs'));
}

/**
 * The reusable copy of `document` the Sheets contract asks for (C3, story E3-15): a new id; its pages, and only the
 * stories, artwork and faces the layout still names, hidden layers included, with the resources keyed by hash and
 * without their origins; its data without records; and no extensions. The output profiles are kept, and the default
 * profile's raster is the dither the label prints with (`printRaster`): since E3-14 the raster holds the label's own
 * dither, and an image's own dither prints the whole label in v5, so a label whose images have their own dither would
 * otherwise print with auto at 128.
 */
export function emptyLayout(document: LabelDocument): LabelDocument {
  const { fonts: used, resources: usedResources } = usedFaces(document);
  const fonts = document.fonts.filter(({ id }) => used.has(id));
  const page = activePage(document);
  const shown = new Set(page.elements.flatMap((element) => (element.type === 'text' ? [element.story] : [])));
  // The SDK regenerates editor state and per-image settings from the elements.
  const { data } = document;
  const outputs = structuredClone(document.outputs);
  const layout: LabelDocument = {
    ...pick(document, 'format', 'version', 'title', 'createdAt', 'modifiedAt', 'display'),
    id: uuid(),
    pages: document.pages.map((item) =>
      item === page ? { ...structuredClone(item), elements: page.elements.map(layoutElement) } : structuredClone(item),
    ),
    outputs,
    ...pick(document, 'defaultOutput'),
    stories: document.stories.filter((story) => shown.has(story.id)).map(layoutStory),
    resources: document.resources
      .filter(({ sha256 }) => usedResources.has(sha256))
      .map((resource) => pick(resource, 'sha256', 'name', 'mediaType', 'byteLength')),
    fonts: fonts.map((font) => structuredClone(pick(font, 'id', 'family', 'weight', 'style', 'source'))),
    ...(data && { data: emptyData(data) }),
    // The boxes of the file's lines, which keep the layout's unedited lines in the boxes they were saved in (story
    // E3-52).
    ...(document.lineBoxes && { lineBoxes: structuredClone(document.lineBoxes) }),
  };
  defaultProfile(layout).raster = printRaster(document);
  return layout;
}

/**
 * The carry to write `layout`, the `emptyLayout` of a document read with `carry`, with (story E3-13). A template keeps
 * only the artwork and faces its layout names, without their origins, as `emptyLayout` keeps them: so the carry keeps
 * the resource ids the layout's elements and fonts name, none of the other ids a file held for the same bytes, and no
 * origin of the file; and each font of the editor state is written as today's editor writes it. The element entries are
 * kept whole, and so are the file's ids of the elements whose ids the reader replaced (story E3-15). Another
 * program's dither is written as a template wrote it before story E3-14 (`ditherSetting`): its algorithm and threshold,
 * or nothing when the editor could not read it. The template and the extensions the file held are the source's, not the
 * copy's (story E3-15).
 */
export function emptyLayoutCarry(layout: LabelDocument, carry: V5Carry): V5Carry {
  const written = writeResources(layout, carry);
  const named = new Set<string>(written.fonts.map((font) => font.id));
  for (const element of activePage(layout).elements) {
    if (element.type === 'image' || element.type === 'svg') named.add(written.idOf(element));
    // A font of the file's resources that text names is written under its own id (story E3-12).
    const story = element.type === 'text' ? storyOf(layout, element) : undefined;
    if (story) for (const id of storyFontIds(layout.fonts, story)) named.add(id);
  }
  // The template and the extensions the file held are the source's, which the copy leaves out (story E3-15).
  const { template: _template, extensions: _extensions, ...document } = structuredClone(carry.document);
  const dither = document.exact?.dither;
  if (dither)
    document.exact = { ...document.exact, dither: { value: dither.value, exact: ditherSetting(dither.exact) } };
  return {
    document,
    resources: carry.resources
      .filter((entry) => named.has(entry.id))
      .map(({ state: _state, ...entry }) => ({
        ...structuredClone(entry),
        origin: { value: undefined, exact: undefined },
      })),
    elements: structuredClone(carry.elements),
    ...(carry.ids ? { ids: { ...carry.ids } } : {}),
  };
}
