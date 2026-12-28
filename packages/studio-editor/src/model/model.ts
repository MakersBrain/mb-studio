// SPDX-License-Identifier: AGPL-3.0-or-later
import type {
  Bounds as StudioBounds,
  CharStyle as StudioCharStyle,
  ColorRef as StudioColorRef,
  Continuous as StudioContinuous,
  Font as StudioFont,
  OutputProfile as StudioOutputProfile,
  Image as StudioImage,
  Page as StudioPage,
  Paint as StudioPaint,
  ParagraphStyle as StudioParagraphStyle,
  PathGenerator as StudioPathGenerator,
  Story as StudioStory,
  Stroke as StudioStroke,
  Zone as StudioZone,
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
/**
 * A box in whole micrometres, as v6 holds a page's safe area, a zone's bounds and a profile's printable bounds (story
 * E3-14). The canvas, the fields and the geometry read it in millimetres (`boundsInMm`, `units.ts`).
 */
export type BoundsUm = StudioBounds;
/**
 * A zone of a page, as v6 holds it (story E3-14): its bounds in whole micrometres, and the zone it clones. A zone from a
 * v5 file has its id as its name.
 */
export type Zone = StudioZone;
/**
 * @deprecated A zone as the editor held it before story E3-14 gave the model v6 pages (`Zone`): its bounds in
 * millimetres beside its id. The root entry keeps the name until the v6 major release (E3-26).
 */
export interface ZoneMm extends Bounds {
  id: Id;
  name: string;
  cloneOf?: Id;
}
/**
 * Roll settings in millimetres, as a v5 file's editor state holds them and as the Media & zones dialog shows them
 * (`continuousSettings`, `core/continuous.ts`). Since story E3-14 the model holds them as the default profile's
 * `media.continuous`, in micrometres (`ContinuousMedia`).
 */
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
/**
 * @deprecated The media as the editor held it before story E3-14 split it, as v6 does, into the page (`LabelPage`: the
 * size, the round trim, the bleed, the safe area, the zones, the background and the paper colour) and the output
 * profile (`OutputProfile`: the dpi, the printable bounds, the roll settings and the registration marks). The
 * orientation and Show cut line have no place in v6: a v5 file's ride in the carry (`core/v5-carry.ts`), and Show cut
 * line is a view setting. The root entry keeps the name until the v6 major release (E3-26).
 */
export interface Media {
  width: Millimetres;
  height: Millimetres;
  unit: 'mm';
  dpi: number;
  orientation: Orientation;
  printableBounds: Bounds;
  shape: LabelShape;
  bleedMm?: number;
  safeArea?: Bounds;
  showCutLine?: boolean;
  registrationMarks?: boolean;
  zones?: ZoneMm[];
  continuousSettings?: ContinuousMediaSettingsV1;
  background?: string;
  paperColor?: string;
}
/**
 * A page, as v6 holds it (story E3-14): its size in whole micrometres, its trim (a round label is a page with a round
 * trim), its bleed, safe area and zones in micrometres, the background printed under every element, the colour of the
 * stock (`paperColor`, hex, shown on the canvas and never printed, like InDesign's [Paper] swatch), and its elements.
 * The editor shows one page (`activePage`) until E3-33 brings pages to the editor.
 */
export interface LabelPage extends Omit<StudioPage, 'elements'> {
  /** Every element of the page, groups and their children included, in paint order: the first is painted first. */
  elements: LabelElement[];
}
/**
 * Where the design goes, as intent only (decision D4, story E3-14): its kind, its dpi, its raster settings, its media
 * (printable bounds and roll settings, `media.continuous`, whose presence makes the label a continuous one) and its
 * marks. A document has at least one; until E3-23 every document has one thermal profile, as every v5 file has a dpi.
 */
export type OutputProfile = StudioOutputProfile;
/** A continuous roll's settings, as an output profile holds them (story E3-14): lengths in whole micrometres. */
export type ContinuousMedia = StudioContinuous;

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
 * What every element has. An element's place in its page's `elements` is its paint order, and the group whose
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
/**
 * How a monochrome output turns an image into dots, as v6 holds it (story E3-14): its own dither and threshold, which
 * override the profile's `raster` for it, and whether it prints inverted.
 */
export type RasterHint = NonNullable<StudioImage['rasterHint']>;
export interface ImageElement extends ElementBase {
  type: 'image';
  /** The SHA-256 of the document resource the image shows (v6 `resource`). */
  resource: string;
  fit: 'contain' | 'cover' | 'stretch';
  crop?: Bounds;
  /**
   * The image's own dither and inversion (v6 `rasterHint`, story E3-14). An image read from a v5 file always has
   * `invert`, as the editor state holds it.
   */
  rasterHint?: RasterHint;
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
  /**
   * The pages, each with its elements (story E3-14). One page until E3-33; read it with `activePage`, and replace its
   * elements with `withPageElements`.
   */
  pages: LabelPage[];
  /** The output profiles, at least one (W10): until E3-23, one thermal profile. Read it with `defaultProfile`. */
  outputs: OutputProfile[];
  /** The profile used when the user prints or exports without choosing; absent, the first. */
  defaultOutput?: Id;
  coordinateSystem: { origin: 'top-left'; x: 'right'; y: 'down'; rounding: 'half-away-from-zero'; precision: number };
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

/** The id of the one page a document has until E3-33, as the converter names it (`page-1`). */
export const PAGE_ID = 'page-1';
/** The id of the thermal profile a v5 file and a new design get, as the converter names it (`thermal`). */
export const THERMAL_PROFILE_ID = 'thermal';
/** The dpi of a profile that has none (task 3 of story E3-14): a v6 file's PDF profile can leave it out. */
export const DEFAULT_PROFILE_DPI = 300;
/** The dither a label prints with when neither its profile nor an image says otherwise: v5's default. */
export const DEFAULT_RASTER: Readonly<{ dither: 'auto'; threshold: 128 }> = Object.freeze({
  dither: 'auto',
  threshold: 128,
});

/**
 * The name the converter gives a thermal profile (E1-17): the page's width and height in millimetres as JavaScript
 * writes the numbers, and the dpi.
 */
export const thermalProfileName = (widthMm: Millimetres, heightMm: Millimetres, dpi: number): string =>
  `Thermal ${widthMm} × ${heightMm} mm, ${dpi} dpi`;

export const uuid = (): Id =>
  globalThis.crypto?.randomUUID?.() ?? `mb-${Date.now()}-${Math.random().toString(16).slice(2)}`;
export function defaultDocument(now = new Date().toISOString()): LabelDocument {
  return {
    version: 4,
    id: uuid(),
    title: 'Untitled label',
    pages: [
      {
        id: PAGE_ID,
        size: { width: 50_000, height: 30_000 },
        safeArea: { x: 0, y: 0, width: 50_000, height: 30_000 },
        elements: [],
      },
    ],
    outputs: [
      {
        id: THERMAL_PROFILE_ID,
        name: thermalProfileName(50, 30, 203),
        kind: 'thermal',
        colour: { space: 'mono' },
        dpi: 203,
        raster: { ...DEFAULT_RASTER },
      },
    ],
    coordinateSystem: { origin: 'top-left', x: 'right', y: 'down', rounding: 'half-away-from-zero', precision: 1000 },
    stories: [],
    resources: [],
    fonts: [],
    createdAt: now,
    modifiedAt: now,
  };
}

/**
 * The page the editor shows and edits (story E3-14): the first, until E3-33 brings pages to the editor's store. Every
 * reader of the elements, the size, the zones or the background reads it.
 */
export function activePage(document: Pick<LabelDocument, 'pages'>): LabelPage {
  return document.pages[0];
}
/**
 * The profile used when the user prints or exports without choosing (story E3-14): the one `defaultOutput` names, else
 * the first. Every reader of the dpi, the printable bounds, the roll settings or the raster reads it.
 */
export function defaultProfile(document: Pick<LabelDocument, 'outputs' | 'defaultOutput'>): OutputProfile {
  return (
    (document.defaultOutput !== undefined && document.outputs.find((item) => item.id === document.defaultOutput)) ||
    document.outputs[0]
  );
}
/** The dpi the canvas and the outputs use: the default profile's, or 300 for a profile without one (story E3-14). */
export function documentDpi(document: Pick<LabelDocument, 'outputs' | 'defaultOutput'>): number {
  return defaultProfile(document)?.dpi ?? DEFAULT_PROFILE_DPI;
}
/**
 * The label's shape as the editor shows it: `continuous` when the default profile has roll settings, `round` for a
 * page with a round trim, `rectangle` otherwise. v6 keeps the trim on the page and the roll on the profile (W1).
 */
export function pageShape(document: Pick<LabelDocument, 'pages' | 'outputs' | 'defaultOutput'>): LabelShape {
  if (defaultProfile(document)?.media?.continuous) return 'continuous';
  return activePage(document).trim?.shape === 'round' ? 'round' : 'rectangle';
}
/** The active page's size in millimetres. */
export function pageSizeMm(document: Pick<LabelDocument, 'pages'>): Size {
  const { width, height } = activePage(document).size;
  return { width: width / 1000, height: height / 1000 };
}
/**
 * The default profile's printable bounds in millimetres; absent, the whole page, as the converter leaves them out when
 * they are (E1-17).
 */
export function printableBoundsMm(document: Pick<LabelDocument, 'pages' | 'outputs' | 'defaultOutput'>): Bounds {
  const bounds = defaultProfile(document)?.media?.printableBounds;
  if (bounds)
    return { x: bounds.x / 1000, y: bounds.y / 1000, width: bounds.width / 1000, height: bounds.height / 1000 };
  return { x: 0, y: 0, ...pageSizeMm(document) };
}
/** The active page's safe area in millimetres, or undefined when it has none. */
export function safeAreaMm(document: Pick<LabelDocument, 'pages'>): Bounds | undefined {
  const area = activePage(document).safeArea;
  return area && { x: area.x / 1000, y: area.y / 1000, width: area.width / 1000, height: area.height / 1000 };
}
/** The active page's bleed in millimetres, or undefined when it has none. */
export function pageBleedMm(document: Pick<LabelDocument, 'pages'>): number | undefined {
  const bleed = activePage(document).bleed;
  return bleed === undefined ? undefined : bleed / 1000;
}
/** The colour of the active page's solid background, or undefined when it has none. */
export function pageBackground(document: Pick<LabelDocument, 'pages'>): string | undefined {
  const background = activePage(document).background;
  return background?.type === 'solid' && typeof background.color === 'string' ? background.color : undefined;
}
/**
 * Whether the default profile prints registration marks: undefined when it says nothing, as a v5 file without the
 * setting (story E3-14).
 */
export function registrationMarks(document: Pick<LabelDocument, 'outputs' | 'defaultOutput'>): boolean | undefined {
  const registration = defaultProfile(document)?.marks?.registration;
  return registration === undefined ? undefined : registration !== 'none';
}
/** The active page's zones. */
export function pageZones(document: Pick<LabelDocument, 'pages'>): Zone[] {
  return activePage(document).zones ?? [];
}
/** A zone's bounds in millimetres. */
export function zoneBoundsMm(zone: Pick<Zone, 'bounds'>): Bounds {
  const { x, y, width, height } = zone.bounds;
  return { x: x / 1000, y: y / 1000, width: width / 1000, height: height / 1000 };
}
/**
 * `document` with the active page's elements replaced, sharing everything else: what a command, an import or a test
 * that builds the element list writes.
 */
export function withPageElements<T extends Pick<LabelDocument, 'pages'>>(document: T, elements: LabelElement[]): T {
  return withPage(document, { elements });
}
/** `document` with `patch` applied to the active page; a field set to undefined is removed. */
export function withPage<T extends Pick<LabelDocument, 'pages'>>(document: T, patch: Partial<LabelPage>): T {
  const [page, ...rest] = document.pages;
  return { ...document, pages: [withoutUndefined({ ...page, ...patch }), ...rest] };
}
/** `document` with `patch` applied to the default profile; a field set to undefined is removed. */
export function withProfile<T extends Pick<LabelDocument, 'outputs' | 'defaultOutput'>>(
  document: T,
  patch: Partial<OutputProfile>,
): T {
  const profile = defaultProfile(document);
  return {
    ...document,
    outputs: document.outputs.map((item) => (item === profile ? withoutUndefined({ ...item, ...patch }) : item)),
  };
}
function withoutUndefined<T extends object>(value: T): T {
  for (const key of Object.keys(value) as (keyof T)[]) if (value[key] === undefined) delete value[key];
  return value;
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
  const page = Array.isArray(doc.pages) ? doc.pages[0] : undefined;
  if (
    !doc.id ||
    !page ||
    !Array.isArray(page.elements) ||
    !Array.isArray(doc.outputs) ||
    !doc.outputs.length ||
    !Array.isArray(doc.stories) ||
    !Array.isArray(doc.resources) ||
    !Array.isArray(doc.fonts)
  )
    throw new Error('Invalid v4 document');
  const dpi = documentDpi(doc as LabelDocument);
  if (!page.size || page.size.width <= 0 || page.size.height <= 0 || dpi <= 0) throw new Error('Invalid media');
  const ids = new Set<string>();
  for (const element of page.elements) {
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
  const page = activePage(document);
  const elements = page.elements;
  if (cached && cached.elements === elements && cached.length === elements.length) return cached.index;
  const index: DocumentIndex = {
    byId: new Map(elements.map((item) => [item.id, item])),
    zonesById: new Map((page.zones ?? []).map((zone) => [zone.id, zone])),
    order: new Map(elements.map((item, position) => [item.id, position])),
    parent: new Map(),
    parents: new Map(),
    locked: new Map(),
    visible: new Map(),
  };
  for (const group of elements)
    if (group.type === 'group')
      for (const child of group.children) if (!index.parent.has(child)) index.parent.set(child, group);
  indexes.set(document, { elements, length: elements.length, index });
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
