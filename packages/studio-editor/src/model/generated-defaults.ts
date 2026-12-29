// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The defaults of the Studio document v6 schema, for the canonical writer (`formats/flat-file.ts`, story E3-16):
 * generated, do not edit. Run `npm run generate:model-types`.
 *
 * From: mb-studio-sdk 946573c05e6a480ed39f12dd866c4c057cebcde3:schema/studio-v6.schema.json (the commit in .github/studio-sdk-ref)
 * Generator: scripts/generate-model-types.mjs
 *
 * The canonical form writes a document as the generated Rust types of mb-studio-sdk write it, which its v5 converter's
 * goldens record (row H6 of `tools/convert-v5`): a scalar with a schema default is always written, an optional array
 * or map is left out when it is empty, and an absent optional field stays absent. `SCHEMA_DEFAULTS` maps each object
 * of the schema that holds such a field, at any depth, to its shape; the document is `DEFAULTS_ROOT`. A value the table
 * does not reach holds neither and is written as it is. The output profile's `if`/`then` rules add no property. As
 * in the Rust types (`tools/generate-types` of mb-studio-sdk), a radial gradient's `angle` has no default.
 */

/** A node the writer visits: a shape of `SCHEMA_DEFAULTS`, an array of nodes, or a union told apart by a tag. */
export type DefaultsNode =
  | string
  | { readonly items: DefaultsNode }
  | { readonly tag: string; readonly variants: Readonly<Record<string, DefaultsNode>> };

/** One object of the schema. */
export interface DefaultsShape {
  /** Each scalar property with a schema default, with that default: written when the property is absent. */
  readonly defaults?: Readonly<Record<string, string | number | boolean>>;
  /** The optional array and map properties: left out when empty. */
  readonly omitEmpty?: readonly string[];
  /** The properties whose values the writer visits, with their nodes. */
  readonly children?: Readonly<Record<string, DefaultsNode>>;
}

/** The shape of the document. */
export const DEFAULTS_ROOT = 'document';

export const SCHEMA_DEFAULTS: Readonly<Record<string, DefaultsShape>> = {
  barcode: {
    defaults: { humanReadable: true, locked: false, opacity: 1000, visible: true },
    children: { transform: 'transform' },
  },
  continuous: { defaults: { batchLength: 'per-record', leadingMargin: 0, trailingMargin: 0 } },
  data: { defaults: { previewRecord: 0 }, omitEmpty: ['derived', 'records'] },
  document: {
    omitEmpty: ['extensions', 'fonts', 'resources', 'stories', 'swatches'],
    children: {
      data: 'data',
      display: 'document/display',
      outputs: { items: 'outputProfile' },
      pages: { items: 'page' },
      stories: { items: 'story' },
      swatches: { items: 'swatch' },
    },
  },
  'document/display': { defaults: { pxPerInch: 96, unit: 'mm' } },
  ellipse: {
    defaults: { locked: false, opacity: 1000, visible: true },
    children: {
      fill: { tag: 'type', variants: { linear: 'paint/oneOf/1', pattern: 'paint/oneOf/2' } },
      stroke: 'stroke',
      transform: 'transform',
    },
  },
  group: { defaults: { locked: false, opacity: 1000, visible: true }, children: { transform: 'transform' } },
  image: {
    defaults: { fit: 'contain', locked: false, opacity: 1000, visible: true },
    children: { rasterHint: 'image/rasterHint', transform: 'transform' },
  },
  'image/rasterHint': { defaults: { invert: false } },
  line: {
    defaults: { locked: false, opacity: 1000, visible: true },
    children: { stroke: 'stroke', transform: 'transform' },
  },
  outputProfile: {
    omitEmpty: ['pages'],
    children: {
      colour: 'outputProfile/colour',
      imposition: 'outputProfile/imposition',
      marks: 'outputProfile/marks',
      media: 'outputProfile/media',
      raster: 'outputProfile/raster',
    },
  },
  'outputProfile/colour': { defaults: { spots: 'process' } },
  'outputProfile/imposition': { defaults: { fillOrder: 'row-major', firstSlot: 0 } },
  'outputProfile/marks': { defaults: { bleed: false, crop: false, registration: 'none' } },
  'outputProfile/media': { children: { continuous: 'continuous' } },
  'outputProfile/raster': { defaults: { dither: 'auto', threshold: 128 } },
  page: {
    defaults: { bleed: 0 },
    omitEmpty: ['guides', 'zones'],
    children: {
      background: { tag: 'type', variants: { linear: 'paint/oneOf/1', pattern: 'paint/oneOf/2' } },
      elements: {
        items: {
          tag: 'type',
          variants: {
            text: 'textFrame',
            image: 'image',
            svg: 'svg',
            line: 'line',
            rectangle: 'rectangle',
            ellipse: 'ellipse',
            triangle: 'triangle',
            polygon: 'polygon',
            star: 'star',
            path: 'path',
            barcode: 'barcode',
            'qr-code': 'qr',
            group: 'group',
          },
        },
      },
      trim: 'page/trim',
    },
  },
  'page/trim': { defaults: { cornerRadius: 0, shape: 'rectangle' } },
  'paint/oneOf/1': { defaults: { angle: 0 } },
  'paint/oneOf/2': { defaults: { scale: 1000 } },
  path: {
    defaults: { fillRule: 'nonzero', locked: false, opacity: 1000, visible: true },
    children: {
      commands: { items: { tag: 'kind', variants: { Z: 'pathCommand/oneOf/3' } } },
      fill: { tag: 'type', variants: { linear: 'paint/oneOf/1', pattern: 'paint/oneOf/2' } },
      generator: { tag: 'kind', variants: { box3d: 'pathGenerator/oneOf/1', dipPen: 'pathGenerator/oneOf/2' } },
      stroke: 'stroke',
      transform: 'transform',
    },
  },
  'pathCommand/oneOf/3': { omitEmpty: ['values'] },
  'pathGenerator/oneOf/1': { omitEmpty: ['faceFills'] },
  'pathGenerator/oneOf/2': { defaults: { pressureSensitive: false } },
  polygon: {
    defaults: { locked: false, opacity: 1000, randomAmount: 0, rounded: 0, visible: true },
    children: {
      fill: { tag: 'type', variants: { linear: 'paint/oneOf/1', pattern: 'paint/oneOf/2' } },
      stroke: 'stroke',
      transform: 'transform',
    },
  },
  qr: {
    defaults: { fitToBox: false, locked: false, opacity: 1000, quietZone: 4, visible: true },
    children: { transform: 'transform' },
  },
  rectangle: {
    defaults: { cornerRadius: 0, locked: false, opacity: 1000, visible: true },
    children: {
      fill: { tag: 'type', variants: { linear: 'paint/oneOf/1', pattern: 'paint/oneOf/2' } },
      stroke: 'stroke',
      transform: 'transform',
    },
  },
  star: {
    defaults: { innerRadius: 500, locked: false, opacity: 1000, randomAmount: 0, rounded: 0, visible: true },
    children: {
      fill: { tag: 'type', variants: { linear: 'paint/oneOf/1', pattern: 'paint/oneOf/2' } },
      stroke: 'stroke',
      transform: 'transform',
    },
  },
  story: { omitEmpty: ['frames', 'paragraphs', 'runs'] },
  stroke: {
    defaults: { cap: 'butt', dash: 'solid', join: 'miter' },
    children: { paint: { tag: 'type', variants: { linear: 'paint/oneOf/1', pattern: 'paint/oneOf/2' } } },
  },
  svg: { defaults: { locked: false, opacity: 1000, visible: true }, children: { transform: 'transform' } },
  swatch: { children: { spot: 'swatch/spot' } },
  'swatch/spot': { defaults: { role: 'ink' } },
  textFrame: {
    defaults: { inset: 0, locked: false, opacity: 1000, verticalAlign: 'top', visible: true },
    children: { path: 'textFrame/path', transform: 'transform' },
  },
  'textFrame/path': { defaults: { offset: 0 } },
  transform: { defaults: { rotation: 0 } },
  triangle: {
    defaults: { locked: false, opacity: 1000, visible: true },
    children: {
      fill: { tag: 'type', variants: { linear: 'paint/oneOf/1', pattern: 'paint/oneOf/2' } },
      stroke: 'stroke',
      transform: 'transform',
    },
  },
};
