// SPDX-License-Identifier: AGPL-3.0-or-later
import type {
  Barcode as StudioBarcode,
  Bounds as StudioBounds,
  CharStyle as StudioCharStyle,
  ColorRef as StudioColorRef,
  Common as StudioCommon,
  Continuous as StudioContinuous,
  Data as StudioData,
  Ellipse as StudioEllipse,
  Font as StudioFont,
  Group as StudioGroup,
  HexAlpha as StudioHexAlpha,
  Image as StudioImage,
  Line as StudioLine,
  OutputProfile as StudioOutputProfile,
  Page as StudioPage,
  Paint as StudioPaint,
  ParagraphStyle as StudioParagraphStyle,
  Path as StudioPath,
  PathCommand as StudioPathCommand,
  PathGenerator as StudioPathGenerator,
  Polygon as StudioPolygon,
  Qr as StudioQr,
  Rectangle as StudioRectangle,
  Resource as StudioResource,
  ShapePaint as StudioShapePaint,
  Star as StudioStar,
  Story as StudioStory,
  Stroke as StudioStroke,
  StudioDocument,
  Svg as StudioSvg,
  TextFrame as StudioTextFrame,
  Transform as StudioTransform,
  Triangle as StudioTriangle,
  Zone as StudioZone,
} from './generated.js';
import type { Permille } from './units.js';

/**
 * The editor's model is the v6 document (story E3-15): each type below is the generated one of `generated.ts`, from the
 * schema at the pinned Studio SDK commit, or that type with optional fields the model always holds made present
 * (`Held`). Every value of these types is a value of the generated type: the open document is a `StudioDocument`, which
 * `tests/pure/studio-document.test.ts` and `npm run check:model-types` check. The names stay the editor's until E3-26
 * gives them the Studio names; the generated types stay internal to the package until then.
 */
/**
 * `T` with its optional fields `K` present and defined: what the model always holds in memory, as a document read from
 * a file holds it once the schema's defaults are filled (an element's `visible` and `locked`, a text frame's
 * `verticalAlign`, an image's `fit`) or the editor gives it (an element's `name`, the document's lists).
 */
type Held<T, K extends keyof T> = T & { [P in K]-?: Exclude<T[P], undefined> };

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
 * E3-10), the rotation clockwise about the box's centre and always held. The canvas, the fields and the geometry read
 * it in millimetres and degrees (`transformInMm`, `units.ts`).
 */
export type Transform = Held<StudioTransform, 'rotation'>;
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
 * (`browser`, `drive`, `library`, `external` or `team`). Informational only; the bytes stay embedded. Since story E3-15
 * the model holds only the kinds v6 knows: another program's kind rides in the carry (`core/v5-carry.ts`).
 */
export type ResourceOrigin = NonNullable<StudioResource['origin']>;
/**
 * A resource as v6 keeps it (decision W6, story E3-13): keyed by the SHA-256 of its bytes, with no other id. The same
 * bytes inserted twice are one entry, with the name and origin of the first insert; each element keeps its own name.
 * Images and SVGs name a resource by its `sha256`, and a font by its `source`. Since story E3-20 the document holds no
 * bytes: the in-memory index of `core/resource-data.ts` keeps them by SHA-256, as blobs of the browser's blob store
 * where it has one, and every reader of the bytes asks it.
 */
export type Resource = Held<Omit<StudioResource, 'dataBase64'>, 'name'>;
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
/**
 * An element's constraints, as v6 holds them (decision W8, story E3-15): whether resizing keeps its ratio, and the zone
 * of its page it is placed in. Only these two have behaviour; a v5 file's `inside-media` and `min-size` ride in the
 * carry (`core/v5-carry.ts`).
 */
export type ElementConstraints = NonNullable<StudioCommon['constraints']>;
/**
 * @deprecated A constraint as the editor held it before story E3-15 gave the model v6's (`ElementConstraints`), and as
 * the editor state of a v5 file still holds it. The root entry keeps the name until the v6 major release (E3-26).
 */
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
/** The fields of every element the model always holds: its name, and whether it is visible and locked. */
type HeldCommon = 'name' | 'visible' | 'locked';
/**
 * An element of the generated type `T` as the model holds it: its name, visibility and lock always present, and its
 * transform's rotation; `K` names more of its fields the model always holds.
 */
type HeldElement<T extends StudioCommon, K extends keyof T = never> = Held<T, HeldCommon | K> & {
  transform: Transform;
};
/**
 * What every element has. An element's place in its page's `elements` is its paint order, and the group whose
 * `children` list it is its parent (decision W2): neither is stored on the element (story E3-09). Its `opacity` is in
 * permille from 0 to 1,000 (story E3-10), absent when opaque, and its `constraints` v6's (story E3-15).
 */
export type ElementBase = HeldElement<StudioCommon>;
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
export type TextPath = NonNullable<StudioTextFrame['path']>;
/**
 * A text frame (v6 `TextFrame`, story E3-12): the box, the overflow, the vertical alignment and the text path. The text
 * and its settings are the story it names (`LabelDocument.stories`, `storyOf`).
 */
export type TextElement = HeldElement<StudioTextFrame, 'verticalAlign'>;
/**
 * How a monochrome output turns an image into dots, as v6 holds it (story E3-14): its own dither and threshold, which
 * override the profile's `raster` for it, and whether it prints inverted.
 */
export type RasterHint = NonNullable<StudioImage['rasterHint']>;
/**
 * An image (v6 `Image`): the SHA-256 of the document resource it shows (`resource`), its fit, its crop in permille of
 * the source image (story E3-15), and its own dither and inversion (`rasterHint`, story E3-14), which an image read
 * from a v5 file always has with `invert`, as the editor state holds it. A crop read from a v5 file keeps the file's
 * numbers, even outside v6's range, until it is edited (`core/v5-model.ts`); the inspector writes one within it.
 */
export type ImageElement = HeldElement<StudioImage, 'fit'>;
/** An SVG (v6 `Svg`): the SHA-256 of the document resource it shows (`resource`). */
export type SvgElement = HeldElement<StudioSvg>;
/**
 * The paint of shapes and paths, as v6 holds it (`ShapePaint`, story E3-11): `fill` absent is not filled, and `stroke`
 * absent is no outline.
 */
export type ShapePaintFields = StudioShapePaint;
/**
 * A line (v6 `Line`): always an outline, its paint, width, dash, cap and join. It has no fill, which `fill?: never` says
 * to code that reads the fill of a shape of any kind.
 */
export type LineElement = HeldElement<StudioLine> & { fill?: never };
/** A rectangle (v6 `Rectangle`), its corner radius in micrometres. */
export type RectangleElement = HeldElement<StudioRectangle>;
export type EllipseElement = HeldElement<StudioEllipse>;
export type TriangleElement = HeldElement<StudioTriangle>;
/**
 * A polygon (v6 `Polygon`): its sides, how far its corners are rounded and moved at random in permille, and the seed of
 * those moves, a whole number from 0 to 4,294,967,295.
 */
export type PolygonElement = HeldElement<StudioPolygon>;
/** A star (v6 `Star`): its points, its inner radius in permille of its outer radius, and a polygon's other fields. */
export type StarElement = HeldElement<StudioStar>;
/** The shapes the editor draws from a type and a few numbers (story E3-15: one generated type each). */
export type ShapeElement =
  LineElement | RectangleElement | EllipseElement | TriangleElement | PolygonElement | StarElement;
/**
 * The numbers a shape of any kind may be drawn from, each absent on a kind that has none: a rectangle's corner radius,
 * a polygon's or star's roundness and randomness, a polygon's sides, a star's points and inner radius. Code that reads
 * a shape of any kind reads it as `ShapeElement & ShapeNumbers`.
 */
export type ShapeNumbers = Partial<
  Pick<RectangleElement, 'cornerRadius'> &
    Pick<PolygonElement, 'sides' | 'rounded' | 'randomAmount' | 'randomSeed'> &
    Pick<StarElement, 'points' | 'innerRadius'>
>;
/**
 * A path command, its coordinates fractions of the element's box. The model always holds a close command's empty
 * `values`, which a v6 file can leave out.
 */
export type PathCommand =
  Exclude<StudioPathCommand, { kind: 'Z' }> | Held<Extract<StudioPathCommand, { kind: 'Z' }>, 'values'>;
/**
 * A path (v6 `Path`): its commands in fractions of its box, its fill rule, the parameters it was generated from, and
 * `outlinedText`, the text it was outlined from with the font that text was set in (story E3-15).
 */
export type PathElement = Omit<HeldElement<StudioPath>, 'commands'> & { commands: PathCommand[] };
/**
 * A barcode (v6 `Barcode`): its data, which may contain {{field}} expressions, its symbology, whether it prints the
 * encoded text under the bars (`humanReadable`), and its bar colour, a hex colour, absent for black; a light colour
 * may not scan.
 */
export type BarcodeElement = HeldElement<StudioBarcode, 'humanReadable'> & { color?: StudioHexAlpha };
/**
 * A QR code (v6 `Qr`): its data, which may contain {{field}} expressions, its error correction, its module colour (a
 * hex colour, absent for black; a light colour may not scan), its quiet zone in modules (absent means 4, as the standard
 * asks) and whether leftover printer dots are distributed across the grid, quiet zone included (`fitToBox`).
 */
export type QrElement = HeldElement<StudioQr> & { color?: StudioHexAlpha };
export const DEFAULT_QR_QUIET_ZONE = 4;
/**
 * A group owns its children (decision W2): each element belongs to at most one group, and groups form no cycle. The
 * group and its children keep their own places in the document's paint order, wherever they are.
 */
export type GroupElement = HeldElement<StudioGroup>;
export type LabelElement =
  TextElement | ImageElement | SvgElement | ShapeElement | PathElement | BarcodeElement | QrElement | GroupElement;
export interface DitherSettings {
  algorithm: 'auto' | 'threshold' | 'bayer' | 'floyd-steinberg' | 'atkinson';
  threshold: number;
}
/** A column computed from the others with a template expression, in declaration order. */
export type DerivedField = NonNullable<StudioData['derived']>[number];
/** A field of the data: its key, which expressions name, and the label the data panels show, absent for the key. */
export type DataField = StudioData['fields'][number];
/**
 * The design's data, as v6 holds it (story E3-15): its fields, the computed columns resolved into every record before
 * elements, previews and prints read it (`derived`), the editable copies column of a reviewed batch, preserved when
 * explicitly saved with records (`quantityField`), the records saved with the design and the one the canvas shows
 * (`previewRecord`). The model always holds the records, empty for a template, and the record shown.
 */
export type LabelData = Held<StudioData, 'records' | 'previewRecord'>;
/** The keys of the data's own fields, in order (story E3-15: v6's `data.fields` holds each with its label). */
export const fieldKeys = (data: Pick<LabelData, 'fields'> | undefined): string[] =>
  data ? data.fields.map((field) => field.key) : [];
/** The label of the data field `key`, or the key itself when the field has none. */
export const fieldLabel = (data: Pick<LabelData, 'fields'> | undefined, key: string): string =>
  data?.fields.find((field) => field.key === key)?.label ?? key;
/** The data's fields with `keys` as their keys, each keeping its label. */
export const withFieldKeys = (
  data: Pick<LabelData, 'fields'> | undefined,
  keys: readonly string[],
): LabelData['fields'] => keys.map((key) => data?.fields.find((field) => field.key === key) ?? { key });
/**
 * @deprecated The data as the editor held it before story E3-15 gave the model v6's (`LabelData`): field keys, their
 * labels by key, and `currentRecord` for the record shown. The editor state of a v5 file and the browser's `templates`
 * entries stored before E3-15 still hold it. The root entry keeps the name until the v6 major release (E3-26).
 */
export interface TemplateData {
  fields: string[];
  quantityField?: string;
  fieldLabels?: Record<string, string>;
  records: Record<string, string>[];
  currentRecord: number;
  derived?: DerivedField[];
}
/**
 * The open design: a v6 `StudioDocument` (story E3-15) whose pages hold the model's elements and whose stories,
 * resources and fonts are always present. One page until E3-33: read it with `activePage`, and replace its elements
 * with `withPageElements`. The output profiles are at least one (W10), until E3-23 one thermal profile: read the one
 * used when the user prints or exports without choosing with `defaultProfile`. `display` says how lengths are shown,
 * absent for millimetres, and `extensions` holds only other programs' keys (W14).
 */
export interface LabelDocument extends Omit<StudioDocument, 'pages' | 'stories' | 'resources' | 'fonts' | 'data'> {
  pages: LabelPage[];
  /** The stories the text frames show, one per frame (story E3-12). */
  stories: Story[];
  /** One entry per SHA-256: the images, SVGs and font files the document embeds. */
  resources: Resource[];
  fonts: Font[];
  data?: LabelData;
  /**
   * The box a v5 file gave each line read with one other than the line's own, by element id (story E3-52,
   * `core/v5-line.ts`): the v5 writer writes it while the line is as it was read. It belongs to the file, not the
   * design, as the v5 carry does, but travels in the document so that every route the document takes, the engine
   * worker's and its materialized records included, prints an unedited line as the file did. v6 has no place for it:
   * a v6 writer leaves it out (story E3-15). Deleted with the carry in E3-25.
   */
  lineBoxes?: Record<Id, LineBox>;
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
    format: 'makersbrain.studio',
    version: 6,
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
/**
 * Checks that `value` is a document the editor can open (story E3-15): a v6 `StudioDocument` with at least one page and
 * one profile, a positive page size and dpi, and the lists the model holds, which also keeps the rules of
 * `Engine.validate` the editor can check without the engine (rules 1 and 2 of `studio-v6.md`): ids unique (elements
 * across pages; pages, stories, fonts, profiles and a page's zones within their kind; resources by hash), and every
 * reference resolved (a frame's story, a font a story or run names, an image's or SVG's resource, a font's resource, a
 * group's children on its page, a text path's path on its page, a constraint's zone and a zone's clone on their page,
 * the font a path was outlined from, `defaultOutput` and a profile's pages). The schema's other rules, such as integer
 * lengths and patterns, are the engine's. The messages quote no value of the document. With `references: false` the
 * references are not checked: the v5 reader opens a file that names a resource or an element it does not hold, and
 * the v5 writer writes a document an edit has left naming an element or a zone that is gone, as both did before E3-15.
 */
export function assertStudioDocument(
  value: unknown,
  options: { references?: boolean } = {},
): asserts value is LabelDocument {
  if (!value || typeof value !== 'object') throw new Error('Document must be an object');
  const doc = value as Partial<LabelDocument>;
  if (doc.format !== 'makersbrain.studio' || doc.version !== 6)
    throw new Error('Only Studio documents v6 can be opened');
  const page = Array.isArray(doc.pages) ? doc.pages[0] : undefined;
  if (
    !doc.id ||
    !page ||
    !doc.pages!.every((item) => item && Array.isArray(item.elements)) ||
    !Array.isArray(doc.outputs) ||
    !doc.outputs.length ||
    !Array.isArray(doc.stories) ||
    !Array.isArray(doc.resources) ||
    !Array.isArray(doc.fonts)
  )
    throw new Error('Invalid Studio document');
  const dpi = documentDpi(doc as LabelDocument);
  if (!page.size || page.size.width <= 0 || page.size.height <= 0 || dpi <= 0) throw new Error('Invalid media');
  const unique = (kind: string, ids: readonly string[]): Set<string> => {
    const seen = new Set<string>();
    for (const id of ids) {
      if (!id || seen.has(id)) throw new Error(`Duplicate or missing ${kind} id`);
      seen.add(id);
    }
    return seen;
  };
  const elements = doc.pages!.flatMap((item) => item.elements);
  unique(
    'element',
    elements.map((element) => element.id),
  );
  unique(
    'page',
    doc.pages!.map((item) => item.id),
  );
  const stories = unique(
    'story',
    doc.stories.map((story) => story.id),
  );
  const fonts = unique(
    'font',
    doc.fonts.map((font) => font.id),
  );
  const profiles = unique(
    'output',
    doc.outputs.map((profile) => profile.id),
  );
  const resources = unique(
    'resource',
    doc.resources.map((resource) => resource.sha256),
  );
  const zonesOf = new Map(
    doc.pages!.map((item) => [
      item,
      unique(
        'zone',
        (item.zones ?? []).map((zone) => zone.id),
      ),
    ]),
  );
  if (options.references === false) return;
  const pages = new Set(doc.pages!.map((item) => item.id));
  const resolve = (found: boolean, what: string) => {
    if (!found) throw new Error(`The document names a missing ${what}`);
  };
  for (const font of doc.fonts) if ('resource' in font.source) resolve(resources.has(font.source.resource), 'resource');
  for (const story of doc.stories)
    for (const style of [story.defaults, ...(story.runs ?? [])]) if (style.font) resolve(fonts.has(style.font), 'font');
  resolve(doc.defaultOutput === undefined || profiles.has(doc.defaultOutput), 'output');
  for (const profile of doc.outputs) for (const id of profile.pages ?? []) resolve(pages.has(id), 'page');
  for (const item of doc.pages!) {
    const zones = zonesOf.get(item)!;
    for (const zone of item.zones ?? []) resolve(zone.cloneOf === undefined || zones.has(zone.cloneOf), 'zone');
    const byId = new Map(item.elements.map((element) => [element.id, element]));
    for (const element of item.elements) {
      if (element.constraints?.zone !== undefined) resolve(zones.has(element.constraints.zone), 'zone');
      if (element.type === 'text') {
        resolve(stories.has(element.story), 'story');
        if (element.path) resolve(byId.get(element.path.element)?.type === 'path', 'path');
      }
      if (element.type === 'image' || element.type === 'svg') resolve(resources.has(element.resource), 'resource');
      if (element.type === 'group') for (const child of element.children) resolve(byId.has(child), 'element');
      if (element.type === 'path' && element.outlinedText?.font !== undefined)
        resolve(fonts.has(element.outlinedText.font), 'font');
    }
  }
}

/**
 * @deprecated `assertStudioDocument`, under the name it had while the model was version 4 (story E3-15): it checks a
 * v6 document. The root entry keeps the name until the v6 major release (E3-26).
 */
export const assertV4Document: typeof assertStudioDocument = assertStudioDocument;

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
