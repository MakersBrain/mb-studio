// SPDX-License-Identifier: AGPL-3.0-or-later
import type {
  CharStyle as StudioCharStyle,
  ColorRef as StudioColorRef,
  Font as StudioFont,
  Paint as StudioPaint,
  ParagraphStyle as StudioParagraphStyle,
  PathGenerator as StudioPathGenerator,
  Story as StudioStory,
  Stroke as StudioStroke,
} from './generated.js';
import type { Micrometres, Millidegrees, Permille } from './units.js';

export type Id = string;
export type Millimetres = number;
export type Orientation = 'portrait' | 'landscape';
export type LabelShape = 'rectangle' | 'round' | 'continuous';
export type OverflowMode = 'no-wrap' | 'word-wrap' | 'clip' | 'shrink-to-fit' | 'auto-height';

export interface Point {
  x: Millimetres;
  y: Millimetres;
}
export interface Size {
  width: Millimetres;
  height: Millimetres;
}
export interface Bounds extends Point, Size {}
/**
 * An element's place and size in whole micrometres and its rotation in whole millidegrees, as v6 stores them (story
 * E3-10). The canvas, the fields and the geometry read it in millimetres and degrees (`transformInMm`, `units.ts`).
 */
export interface Transform {
  x: Micrometres;
  y: Micrometres;
  width: Micrometres;
  height: Micrometres;
  /** Clockwise about the box's centre. */
  rotation: Millidegrees;
}
export interface Zone extends Bounds {
  id: Id;
  name: string;
  cloneOf?: Id;
}
export interface ContinuousMediaSettingsV1 {
  version: 1;
  lengthMode: 'fixed' | 'fit-content';
  fixedLengthMm: Millimetres;
  leadingMarginMm: Millimetres;
  trailingMarginMm: Millimetres;
  preferredMinimumLengthMm?: Millimetres;
  preferredMaximumLengthMm?: Millimetres;
  batchLengthMode: 'per-record' | 'uniform-longest';
}
export interface Media {
  width: Millimetres;
  height: Millimetres;
  unit: 'mm';
  dpi: number;
  orientation: Orientation;
  printableBounds: Bounds;
  shape: LabelShape;
  /** Extra artwork allowance outside the trim edge, in millimetres. */
  bleedMm?: number;
  /** Designer-visible safe area; defaults to printable bounds when absent. */
  safeArea?: Bounds;
  /** Whether the trim boundary should be shown as a canvas overlay. */
  showCutLine?: boolean;
  /** Whether exported artwork includes corner registration marks. */
  registrationMarks?: boolean;
  zones?: Zone[];
  continuousSettings?: ContinuousMediaSettingsV1;
  /** Background fill printed under every element, like a frame fill in Figma or Canva; absent prints nothing. */
  background?: string;
  /**
   * Colour of the label stock itself, like InDesign's [Paper] swatch: shown on the canvas so a
   * design is judged on its real paper, never printed. Absent means white stock.
   */
  paperColor?: string;
}

/**
 * Where an inserted resource came from: its asset key (`source:account:itemId`) and the kind of source
 * (`browser`, `drive`, `library`, `external` or `team`). Informational only; the bytes stay embedded.
 */
export interface ResourceOrigin {
  key: string;
  source: string;
}
/**
 * A resource as v6 keeps it (decision W6, story E3-13): keyed by the SHA-256 of its bytes, with no other id. The same
 * bytes inserted twice are one entry, with the name and origin of the first insert; each element keeps its own name.
 * Images and SVGs name a resource by its `sha256`, and a font by its `source`. Since story E3-20 the document holds no
 * bytes: the in-memory index of `core/resource-data.ts` keeps them by SHA-256, as blobs of the browser's blob store
 * where it has one, and every reader of the bytes asks it.
 */
export interface Resource {
  sha256: string;
  name: string;
  mediaType: string;
  /** The length of the bytes, decoded. */
  byteLength: number;
  /** Absent for files imported from disk and for documents saved before asset sources existed. */
  origin?: ResourceOrigin;
}
/**
 * A resource with its bytes, in base64 as a flat file holds them: what an import, an asset source, the browser's
 * assets store or the engine worker hands over. Adding it to a document (`addResource`, `addFont`) moves the bytes into
 * the index of `core/resource-data.ts` (story E3-20); the document keeps the `Resource`.
 */
export interface ResourceFile extends Resource {
  dataBase64: string;
}
/** The face a font file holds. */
export interface Face {
  family: string;
  weight: number;
  style: 'normal' | 'italic';
}
/** A document resource that holds a font face, with that face, and without bytes (`fontFile`, core/resources.ts). */
export type FaceResource = Resource & Face;
/**
 * A face text prints in, as v6 keeps it (decision W7, story E3-13): `source` names the resource that holds its bytes,
 * or the SDK's built-in 8x8 bitmap face, which needs none. Text names a font by its `id` (`fontResourceId`).
 */
export type Font = StudioFont;
/**
 * A font file as an import, an asset source or the browser's assets store hands it over: the resource that holds its
 * bytes and the face they are. Embedding it adds the resource and a `Font` whose `source` names it (`addFont`).
 */
export interface FontFile extends ResourceFile, Face {}
/**
 * @deprecated A font file, as `FontFile`; the document's fonts are `Font` since story E3-13. The root entry keeps the
 * name until the v6 major release (E3-26).
 */
export type FontResource = FontFile;
/**
 * The font of the SDK's built-in 8x8 bitmap face, with the id the converter gives it (W7). v5 text without an embedded
 * face prints in it. Since story E3-12 every story names a font: text in a family the document embeds no file for names
 * a font whose `source` is this face, under the family and weight the editor shows (`builtinFont`,
 * `core/text/faces.ts`); this font is the one of the family `Built-in 8x8`.
 */
export const BITMAP_FONT: Readonly<Font> = Object.freeze({
  id: 'bitmap-8x8',
  family: 'Built-in 8x8',
  weight: 400,
  style: 'normal',
  source: Object.freeze({ builtin: 'bitmap-8x8' }),
});
export interface Constraint {
  kind: 'inside-media' | 'aspect' | 'min-size' | 'zone';
  value?: number | string;
}
/**
 * A colour as v6 holds it (decision W4, story E3-11): `#RRGGBB`, or `#RRGGBBAA` with straight alpha, or a reference to
 * a document swatch (`{ swatch: id }`).
 */
export type ColorRef = StudioColorRef;
/**
 * A fill or a stroke's paint, as v6 holds it (story E3-11): a solid colour; a linear or radial gradient, its stops'
 * offsets in permille and a linear one's angle in millidegrees, with each stop's transparency in its colour's alpha; or
 * a pattern, its scale in permille of the default 1 mm size.
 */
export type Paint = StudioPaint;
/** An outline, as v6 holds it (story E3-11): its paint, its width in micrometres, and its dash, cap and join. */
export type Stroke = StudioStroke;
/**
 * The parameters a path was generated from, as v6 holds them (story E3-11, S4): whole thousandths of the editor's
 * values, lengths in micrometres and angles in millidegrees.
 */
export type PathGenerator = StudioPathGenerator;
/**
 * @deprecated A gradient stop as the editor held it before story E3-11 gave the model v6 paints (`Paint`), and as the
 * editor state of a v5 file still holds it. The root entry keeps the name until the v6 major release (E3-26).
 */
export interface GradientStop {
  offset: number;
  color: string;
  opacity?: number;
}
/**
 * @deprecated A gradient fill as the editor held it before story E3-11 (`Paint`), and as the editor state of a v5 file
 * still holds it. The root entry keeps the name until the v6 major release (E3-26).
 */
export interface FillGradient {
  type: 'linear' | 'radial';
  angle: number;
  stops: GradientStop[];
}
/**
 * @deprecated A pattern fill as the editor held it before story E3-11 (`Paint`), and as the editor state of a v5 file
 * still holds it. The root entry keeps the name until the v6 major release (E3-26).
 */
export interface FillPattern {
  type: 'dots' | 'diagonal' | 'grid';
  foreground: string;
  background: string;
  scale: number;
}
/**
 * What every element has. An element's place in `LabelDocument.elements` is its paint order, and the group whose
 * `children` list it is its parent (decision W2): neither is stored on the element (story E3-09).
 */
export interface ElementBase {
  id: Id;
  name: string;
  transform: Transform;
  visible: boolean;
  locked: boolean;
  /** Visual opacity for vector-capable elements, in permille from 0 to 1,000 (story E3-10); absent means opaque. */
  opacity?: Permille;
  constraints?: Constraint[];
}
/**
 * @deprecated A piece of a text element as the editor held it before story E3-12 gave text v6 stories (`StoryRun`): its
 * face by family, weight and font id, its size and letter spacing in millimetres, its colour in CSS. The editor state of
 * a v5 file and the runs the editor copies to the clipboard (`application/x-makersbrain-runs+json`) still hold runs in
 * this form. The root entry keeps the name until the v6 major release (E3-26).
 */
export interface TextRun {
  text: string;
  fontFamily?: string;
  fontWeight?: number;
  /** The `id` of the document font the run prints in (`LabelDocument.fonts`). */
  fontResourceId?: Id;
  fontSize?: number;
  color?: string;
  fontStyle?: 'normal' | 'italic';
  underline?: boolean;
  letterSpacing?: number;
}
/**
 * Character settings, as v6 holds them (story E3-12): the font by id, the size and letter spacing in micrometres, the
 * colour as hex or a swatch reference, italic and underline. Following InDesign and Figma, they belong to text ranges;
 * alignment and line height belong to paragraphs, overflow to the frame.
 */
export type CharStyle = StudioCharStyle;
/** Paragraph settings, as v6 holds them: the alignment, and the line height in permille of the font size. */
export type ParagraphStyle = StudioParagraphStyle;
/** A piece of a story with its own character settings; what it leaves out falls back to the story's defaults. */
export type StoryRun = NonNullable<StudioStory['runs']>[number];
/**
 * The text a text frame shows, as v6 holds it (decision W3, story E3-12): the whole text, its runs, whose texts join to
 * exactly `text`, its paragraph settings and its defaults, which name the font and the size. One frame shows each story
 * until flow mode (rule 5 of `studio-v6.md`), and the story has the id of the frame that first showed it.
 */
export type Story = StudioStory;
/** Where a text frame sets its text along a path element of the same page: its id, and the start in permille. */
export interface TextPath {
  element: Id;
  offset?: Permille;
}
/**
 * A text frame (v6 `TextFrame`, story E3-12): the box, the overflow, the vertical alignment and the text path. The text
 * and its settings are the story it names (`LabelDocument.stories`, `storyOf`).
 */
export interface TextElement extends ElementBase {
  type: 'text';
  /** The id of the story the frame shows. */
  story: Id;
  verticalAlign: 'top' | 'middle' | 'bottom';
  overflow: OverflowMode;
  /** Sets the text along a path element of the same page. */
  path?: TextPath;
}
export interface ImageElement extends ElementBase {
  type: 'image';
  /** The SHA-256 of the document resource the image shows (v6 `resource`). */
  resource: string;
  fit: 'contain' | 'cover' | 'stretch';
  crop?: Bounds;
  dither?: DitherSettings;
  invert?: boolean;
}
export interface SvgElement extends ElementBase {
  type: 'svg';
  /** The SHA-256 of the document resource the element shows (v6 `resource`). */
  resource: string;
}
/**
 * The paint of shapes and paths, as v6 holds it (`ShapePaint`, story E3-11): `fill` absent is not filled, and `stroke`
 * absent is no outline.
 */
export interface ShapePaintFields {
  fill?: Paint;
  stroke?: Stroke;
}
export interface ShapeElement extends ElementBase, ShapePaintFields {
  type: 'line' | 'rectangle' | 'ellipse' | 'triangle' | 'polygon' | 'star';
  /** A rectangle's corner radius, in micrometres. */
  cornerRadius?: Micrometres;
  /** A polygon's sides. */
  sides?: number;
  /** A star's points. */
  points?: number;
  /** A star's inner radius, in permille of its outer radius. */
  innerRadius?: Permille;
  /** How far a polygon's or star's corners are rounded, in permille. */
  rounded?: Permille;
  /** How far a polygon's or star's corners are moved at random, in permille. */
  randomAmount?: Permille;
  /** The seed of those moves, a whole number from 0 to 4,294,967,295. */
  randomSeed?: number;
}
export type PathCommand =
  | { kind: 'M' | 'L'; values: [number, number] }
  | { kind: 'C'; values: [number, number, number, number, number, number] }
  | { kind: 'Q'; values: [number, number, number, number] }
  | { kind: 'Z'; values: [] };
export interface PathElement extends ElementBase, ShapePaintFields {
  type: 'path';
  commands: PathCommand[];
  fillRule?: 'nonzero' | 'evenodd';
  sourceText?: string;
  /** The `id` of the document font the outlined text was set in. */
  sourceFontResourceId?: Id;
  generator?: PathGenerator;
}
export interface BarcodeElement extends ElementBase {
  type: 'barcode';
  /** May contain {{field}} expressions. */
  data: string;
  symbology: 'code128' | 'ean13' | 'upc-a' | 'code39';
  /** Prints the encoded text under the bars. */
  humanReadable: boolean;
  /** Bar colour; absent means black. A light colour may not scan. */
  color?: string;
}
export interface QrElement extends ElementBase {
  type: 'qr-code';
  /** May contain {{field}} expressions. */
  data: string;
  errorCorrection: 'L' | 'M' | 'Q' | 'H';
  /** Module colour; absent means black. A light colour may not scan. */
  color?: string;
  /** Blank modules around the symbol; the standard asks for 4. Absent means 4. */
  quietZone?: number;
  /** Distribute leftover printer dots across the grid, including the quiet zone. */
  fitToBox?: boolean;
}
export const DEFAULT_QR_QUIET_ZONE = 4;
/**
 * A group owns its children (decision W2): each element belongs to at most one group, and groups form no cycle. The
 * group and its children keep their own places in the document's paint order, wherever they are.
 */
export interface GroupElement extends ElementBase {
  type: 'group';
  children: Id[];
}
export type LabelElement =
  TextElement | ImageElement | SvgElement | ShapeElement | PathElement | BarcodeElement | QrElement | GroupElement;
export interface DitherSettings {
  algorithm: 'auto' | 'threshold' | 'bayer' | 'floyd-steinberg' | 'atkinson';
  threshold: number;
}
/** A column computed from the others with a template expression, in declaration order. */
export interface DerivedField {
  name: string;
  expression: string;
}
export interface TemplateData {
  fields: string[];
  /** Editable copies column for a reviewed batch, preserved when explicitly saved with records. */
  quantityField?: string;
  fieldLabels?: Record<string, string>;
  records: Record<string, string>[];
  currentRecord: number;
  /** Computed columns; they are resolved into every record before elements, previews and prints read it. */
  derived?: DerivedField[];
}
export interface LabelDocument {
  version: 4;
  id: Id;
  title: string;
  media: Media;
  coordinateSystem: { origin: 'top-left'; x: 'right'; y: 'down'; rounding: 'half-away-from-zero'; precision: number };
  /** Every element, groups and their children included, in paint order: the first is painted first, at the bottom. */
  elements: LabelElement[];
  /** The stories the text frames show, one per frame (story E3-12). */
  stories: Story[];
  /** One entry per SHA-256: the images, SVGs and font files the document embeds. */
  resources: Resource[];
  fonts: Font[];
  template?: TemplateData;
  extensions?: Record<string, unknown>;
  /**
   * The box a v5 file gave each line read with one other than the line's own, by element id (story E3-52,
   * `core/v5-line.ts`): the v5 writer writes it while the line is as it was read. It belongs to the file, not the
   * design, as the v5 carry does, but travels in the document so that every route the document takes, the engine
   * worker's and its materialized records included, prints an unedited line as the file did. Deleted with the carry in
   * E3-25.
   */
  lineBoxes?: Record<Id, LineBox>;
  createdAt: string;
  modifiedAt: string;
}
/**
 * A line's box in its v5 file, `box`, and what its print depends on as the model read it, `line`: its kind, box,
 * outline and opacity (story E3-52).
 */
export interface LineBox {
  line: Pick<ShapeElement, 'type' | 'transform' | 'stroke' | 'opacity'>;
  box: Transform;
}

export const uuid = (): Id =>
  globalThis.crypto?.randomUUID?.() ?? `mb-${Date.now()}-${Math.random().toString(16).slice(2)}`;
export function defaultDocument(now = new Date().toISOString()): LabelDocument {
  return {
    version: 4,
    id: uuid(),
    title: 'Untitled label',
    media: {
      width: 50,
      height: 30,
      unit: 'mm',
      dpi: 203,
      orientation: 'landscape',
      shape: 'rectangle',
      printableBounds: { x: 0, y: 0, width: 50, height: 30 },
      safeArea: { x: 0, y: 0, width: 50, height: 30 },
      showCutLine: false,
    },
    coordinateSystem: { origin: 'top-left', x: 'right', y: 'down', rounding: 'half-away-from-zero', precision: 1000 },
    elements: [],
    stories: [],
    resources: [],
    fonts: [],
    createdAt: now,
    modifiedAt: now,
  };
}

export const cloneDocument = (doc: LabelDocument): LabelDocument => structuredClone(doc);
/**
 * Structural equality with an identity fast path; `modifiedAt` is ignored because commands stamp it. The stories come
 * first: a command that edits text copies every element unchanged (`changed`), and comparing them all on each
 * keystroke would cost more than the edit (story E3-12).
 */
export function documentsEqual(a: LabelDocument, b: LabelDocument): boolean {
  if (a === b) return true;
  if (!deepEqual(a.stories, b.stories)) return false;
  for (const key of Object.keys({ ...a, ...b }) as (keyof LabelDocument)[]) {
    if (key === 'modifiedAt') continue;
    if (!deepEqual(a[key], b[key])) return false;
  }
  return true;
}
function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a))
    return a.length === (b as unknown[]).length && a.every((item, index) => deepEqual(item, (b as unknown[])[index]));
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = Object.keys(left).filter((key) => left[key] !== undefined);
  if (keys.length !== Object.keys(right).filter((key) => right[key] !== undefined).length) return false;
  return keys.every((key) => deepEqual(left[key], right[key]));
}
const isDev = (import.meta as { env?: { DEV?: boolean } }).env?.DEV === true;
/** In development, freezes a document so accidental mutation of history state throws instead of corrupting undo. */
export function freezeDocument(doc: LabelDocument): LabelDocument {
  if (!isDev) return doc;
  const freeze = (value: unknown): void => {
    if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return;
    Object.freeze(value);
    for (const item of Object.values(value)) freeze(item);
  };
  freeze(doc);
  return doc;
}
export function assertV4Document(value: unknown): asserts value is LabelDocument {
  if (!value || typeof value !== 'object') throw new Error('Document must be an object');
  const doc = value as Partial<LabelDocument>;
  if (doc.version !== 4) throw new Error('Only label document v4 can be opened');
  if (
    !doc.id ||
    !doc.media ||
    !Array.isArray(doc.elements) ||
    !Array.isArray(doc.stories) ||
    !Array.isArray(doc.resources) ||
    !Array.isArray(doc.fonts)
  )
    throw new Error('Invalid v4 document');
  if (doc.media.unit !== 'mm' || doc.media.width! <= 0 || doc.media.height! <= 0 || doc.media.dpi! <= 0)
    throw new Error('Invalid media');
  const ids = new Set<string>();
  for (const element of doc.elements) {
    if (!element.id || ids.has(element.id)) throw new Error(`Duplicate or missing element id: ${element.id}`);
    ids.add(element.id);
  }
}

/**
 * Per-document lookup tables. Built lazily and cached by document identity, so
 * the ancestry, lock, visibility and zone helpers are O(depth) instead of
 * scanning the element list. The cache is dropped when the element array is
 * replaced or grows; commands also invalidate it explicitly after mutating.
 */
export interface DocumentIndex {
  byId: Map<Id, LabelElement>;
  zonesById: Map<string, Zone>;
  /** Each element's place in the paint order, from 0 at the bottom. */
  order: Map<Id, number>;
  /**
   * The group that lists each grouped element among its `children` (W2). An element listed by two groups, which the
   * commands never write, takes the first in paint order.
   */
  parent: Map<Id, GroupElement>;
  /** Enclosing groups of an element, nearest first; excludes the element itself. */
  parents: Map<Id, LabelElement[]>;
  locked: Map<Id, boolean>;
  visible: Map<Id, boolean>;
}
const indexes = new WeakMap<LabelDocument, { elements: LabelElement[]; length: number; index: DocumentIndex }>();
export function indexDocument(document: LabelDocument): DocumentIndex {
  const cached = indexes.get(document);
  if (cached && cached.elements === document.elements && cached.length === document.elements.length)
    return cached.index;
  const index: DocumentIndex = {
    byId: new Map(document.elements.map((item) => [item.id, item])),
    zonesById: new Map((document.media.zones ?? []).map((zone) => [zone.id, zone])),
    order: new Map(document.elements.map((item, position) => [item.id, position])),
    parent: new Map(),
    parents: new Map(),
    locked: new Map(),
    visible: new Map(),
  };
  for (const group of document.elements)
    if (group.type === 'group')
      for (const child of group.children) if (!index.parent.has(child)) index.parent.set(child, group);
  indexes.set(document, { elements: document.elements, length: document.elements.length, index });
  return index;
}
export function invalidateDocumentIndex(document: LabelDocument): void {
  indexes.delete(document);
}
/**
 * The group that holds the element of `id`, or undefined for an element at the root. It reads the document's cached
 * index: a caller that edits `elements` or a group's `children` in place calls `invalidateDocumentIndex` before it
 * asks again, or this answers for the document as it was (the commands' helpers and `changed` do).
 */
export function parentGroup(document: LabelDocument, id: Id): GroupElement | undefined {
  return indexDocument(document).parent.get(id);
}
/**
 * The element's place in the paint order, from 0 at the bottom; -1 for an id the document does not hold. It reads the
 * cached index, as `parentGroup` does: call `invalidateDocumentIndex` after editing `elements` or `children` in place.
 */
export function paintIndex(document: LabelDocument, id: Id): number {
  return indexDocument(document).order.get(id) ?? -1;
}
const storyIndexes = new WeakMap<readonly Story[], Map<Id, Story>>();
/**
 * The story a text frame shows (story E3-12), or undefined when the document has none with its id. Looked up in an index
 * cached by the identity of `stories`, which commands replace whenever they change a story.
 */
export function storyOf(
  document: Pick<LabelDocument, 'stories'>,
  frame: Pick<TextElement, 'story'>,
): Story | undefined {
  let index = storyIndexes.get(document.stories);
  if (!index) {
    index = new Map(document.stories.map((story) => [story.id, story]));
    storyIndexes.set(document.stories, index);
  }
  return index.get(frame.story);
}
function parentsOf(index: DocumentIndex, element: LabelElement): LabelElement[] {
  let chain = index.parents.get(element.id);
  if (!chain) {
    chain = [];
    const seen = new Set<Id>([element.id]);
    let current: LabelElement | undefined = index.parent.get(element.id);
    while (current && !seen.has(current.id)) {
      chain.push(current);
      seen.add(current.id);
      current = index.parent.get(current.id);
    }
    index.parents.set(element.id, chain);
  }
  return chain;
}
/** Walks an element and its enclosing groups; the element comes first. */
export function elementAncestry(document: LabelDocument, element: LabelElement): LabelElement[] {
  return [element, ...parentsOf(indexDocument(document), element)];
}
/** Locking a group locks everything inside it. */
export function isEffectivelyLocked(document: LabelDocument, element: LabelElement): boolean {
  const index = indexDocument(document);
  let value = index.locked.get(element.id);
  if (value === undefined) {
    value = element.locked || parentsOf(index, element).some((item) => item.locked);
    index.locked.set(element.id, value);
  }
  return value;
}
/** Hiding a group hides everything inside it. */
export function isEffectivelyVisible(document: LabelDocument, element: LabelElement): boolean {
  const index = indexDocument(document);
  let value = index.visible.get(element.id);
  if (value === undefined) {
    value = element.visible && parentsOf(index, element).every((item) => item.visible);
    index.visible.set(element.id, value);
  }
  return value;
}
/** The enclosing groups whose opacities reach an element: v5 reads no group past the 32nd (`effective_opacity`). */
const OPACITY_GROUP_DEPTH = 32;
/**
 * The opacity an element is drawn at, in whole permille: its own times each enclosing group's, nearest first, each
 * product truncated to a whole permille, as v5 multiplies them (`effective_opacity` in mb-studio-render's
 * `v5/render.rs`) and the engine's scene does (story E4-04, decision 9). A group is never drawn on its own: its opacity
 * only multiplies into its elements'. Whether the element shows at all is `isEffectivelyVisible`'s answer.
 */
export function effectiveOpacity(document: LabelDocument, element: LabelElement): Permille {
  const own = (item: LabelElement) => Math.max(0, Math.min(1000, item.opacity ?? 1000));
  return parentsOf(indexDocument(document), element)
    .slice(0, OPACITY_GROUP_DEPTH)
    .reduce((opacity, group) => Math.floor((opacity * own(group)) / 1000), own(element));
}
