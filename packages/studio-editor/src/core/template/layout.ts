// SPDX-License-Identifier: AGPL-3.0-or-later
import { ditherSetting, gradientSetting, patternSetting, textFontIds } from '../document-settings.js';
import {
  uuid,
  type Id,
  type LabelDocument,
  type LabelElement,
  type PathElement,
  type TemplateData,
} from '../../model/model.js';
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
      return pick(
        generator,
        'kind',
        'perspective',
        'vanishingX',
        'vanishingY',
        'depth',
        'secondVanishingX',
        'secondVanishingY',
        'faceFills',
      );
    case 'dipPen':
      return pick(
        generator,
        'kind',
        'widthMm',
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

// Unlike native SDK elements, these editable fallbacks are stored as entire
// objects in the editor extension. A previous import may have added row caches.
function layoutElement(element: LabelElement): LabelElement {
  if (element.type !== 'path' && element.type !== 'star' && element.type !== 'polygon') return element;
  const common = {
    ...pick(
      element,
      'id',
      'name',
      'visible',
      'locked',
      'opacity',
      'strokeWidth',
      'filled',
      'fillColor',
      'strokeColor',
      'strokeDash',
      'strokeCap',
      'strokeJoin',
    ),
    transform: pick(element.transform, 'x', 'y', 'width', 'height', 'rotation'),
    constraints: element.constraints?.map((constraint) => pick(constraint, 'kind', 'value')),
    fillGradient: gradientSetting(element.fillGradient),
    fillPattern: patternSetting(element.fillPattern),
  };
  if (element.type === 'path')
    return {
      ...common,
      ...pick(element, 'type', 'fillRule', 'sourceText', 'sourceFontResourceId'),
      commands: element.commands.map((command) => ({ kind: command.kind, values: command.values }) as typeof command),
      generator: pathGenerator(element.generator),
    };
  return {
    ...common,
    ...pick(element, 'type', 'cornerRadius', 'sides', 'innerRadius', 'rounded', 'randomAmount', 'randomSeed'),
  };
}

/** Rebuild the layout's data definition without copying imported row caches or extra metadata. */
function emptyTemplate({ fields, fieldLabels, quantityField, derived }: TemplateData): TemplateData {
  const names = new Set([...fields, ...(derived ?? []).map((field) => field.name)]);
  return {
    fields: [...fields],
    ...(quantityField && { quantityField }),
    ...(fieldLabels && {
      fieldLabels: Object.fromEntries(Object.entries(fieldLabels).filter(([name]) => names.has(name))),
    }),
    ...(derived && { derived: derived.map(({ name, expression }) => ({ name, expression })) }),
    records: [],
    currentRecord: 0,
  };
}

/**
 * The fonts (by id) and resources (by SHA-256) the elements of `document` use: the artwork of images and SVGs, the faces
 * of text, its runs included, and the font a path was outlined from, with each used font's file.
 */
export function usedFaces(document: LabelDocument): { fonts: Set<Id>; resources: Set<string> } {
  const used = new Set<Id>();
  const usedResources = new Set<string>();
  for (const element of document.elements) {
    if (element.type === 'image' || element.type === 'svg') usedResources.add(element.resource);
    if (element.type === 'path' && element.sourceFontResourceId) used.add(element.sourceFontResourceId);
    // A face is a font's id, or the SHA-256 of a resource no font is (`core/v5-resources.ts`).
    if (element.type === 'text')
      for (const id of textFontIds(document, element)) {
        used.add(id);
        usedResources.add(id);
      }
  }
  for (const font of document.fonts)
    if (used.has(font.id) && 'resource' in font.source) usedResources.add(font.source.resource);
  return { fonts: used, resources: usedResources };
}

/** Templates include only artwork and faces still referenced by the layout, including hidden layers. */
export function emptyLayout(document: LabelDocument): LabelDocument {
  const { fonts: used, resources: usedResources } = usedFaces(document);
  const fonts = document.fonts.filter(({ id }) => used.has(id));
  // The SDK regenerates editor state and per-image settings from the elements.
  // Only the global dither hint needs to survive from imported extensions.
  const { extensions, template } = document;
  const dither = ditherSetting(extensions?.['makersbrain.render:dither']);
  return {
    ...pick(document, 'version', 'title', 'media', 'coordinateSystem', 'createdAt', 'modifiedAt'),
    id: uuid(),
    elements: document.elements.map(layoutElement),
    resources: document.resources
      .filter(({ sha256 }) => usedResources.has(sha256))
      .map((resource) => pick(resource, 'sha256', 'name', 'mediaType', 'byteLength')),
    fonts: fonts.map((font) => structuredClone(pick(font, 'id', 'family', 'weight', 'style', 'source'))),
    ...(template && { template: emptyTemplate(template) }),
    ...(dither && { extensions: { 'makersbrain.render:dither': dither } }),
  };
}

/**
 * The carry to write `layout`, the `emptyLayout` of a document read with `carry`, with (story E3-13). A template keeps
 * only the artwork and faces its layout names, without their origins, as `emptyLayout` keeps them: so the carry keeps
 * the resource ids the layout's elements and fonts name, none of the other ids a file held for the same bytes, and no
 * origin of the file; and each font of the editor state is written as today's editor writes it. The element entries are
 * kept whole.
 */
export function emptyLayoutCarry(layout: LabelDocument, carry: V5Carry): V5Carry {
  const written = writeResources(layout, carry);
  const named = new Set<string>(written.fonts.map((font) => font.id));
  for (const element of layout.elements) {
    if (element.type === 'image' || element.type === 'svg') named.add(written.idOf(element));
    if (element.type === 'text')
      for (const face of textFontIds(layout, element)) named.add(written.faceOf(element.id, face));
  }
  return {
    document: structuredClone(carry.document),
    resources: carry.resources
      .filter((entry) => named.has(entry.id))
      .map(({ state: _state, ...entry }) => ({
        ...structuredClone(entry),
        origin: { value: undefined, exact: undefined },
      })),
    elements: structuredClone(carry.elements),
  };
}
