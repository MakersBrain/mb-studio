// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The media between the model and v5 (story E3-14). The model holds a v6 page and a thermal output profile, as the
 * converter maps a v5 file's media (E1-14, E1-17, `tools/convert-v5/src/pages.rs` and `output.rs` in mb-studio-sdk):
 *
 * - the page: the size in micrometres, a round trim for `shape: round`, the bleed, the safe area and the zones in
 *   micrometres, the background as a solid paint and the paper colour as hex (`sdkColour`);
 * - the profile (`thermal`, `colour.space: mono`): the dpi, the printable bounds when they are not the whole page, the
 *   roll settings (`media.continuous`, in micrometres) of a continuous label, from the editor state's
 *   `continuousSettings` or, for a file without them, from the defaults the editor printed it with (fixed at the
 *   page's height, margins of 2 mm, a length per record), the registration marks (`generic` for shown, `none` for a
 *   file that says they are not), and the raster: the dither the label prints with where no image has its own.
 *
 * Unlike the converter, the profile's `raster` is the label's own dither, not the one it printed with: an image keeps
 * its dither as its `rasterHint`, and v5 prints the whole label with the first image's that the editor prefers
 * (`printRaster`), as the writer still writes it. For a file the editor wrote, whose `makersbrain.render:dither` is
 * that preferred dither, the raster is v5's default (`auto`, 128); for a file of another program, the extension's.
 *
 * What the page and the profile do not hold, or hold rounded, rides in the carry (`V5DocumentCarry`): the orientation,
 * Show cut line, and the exact form of the bleed, the safe area, the paper colour, the roll settings and another
 * program's dither, each written while the model still holds the value it was read as. The writer (`toV5Media`) gives
 * what the editor wrote before E3-14 for the same media.
 */
import {
  DEFAULT_RASTER,
  PAGE_ID,
  THERMAL_PROFILE_ID,
  activePage,
  defaultProfile,
  documentDpi,
  pageShape,
  thermalProfileName,
  type Bounds,
  type BoundsUm,
  type ContinuousMediaSettingsV1,
  type DitherSettings,
  type LabelDocument,
  type LabelPage,
  type OutputProfile,
  type RasterHint,
  type Zone,
} from '../model/model.js';
import { boundsFromMm, boundsInMm, fromMicrometres, toMicrometres } from '../model/units.js';
import { sdkColour } from './colour.js';
import {
  continuousMediaFromSettings,
  continuousSettingsFromMedia,
  defaultContinuousMedia,
  isResolvedLabelDocument,
} from './continuous.js';
import { sdkRaster } from './raster.js';
import { sameValue } from './same-value.js';
import { exactValue, type ExactForm, type V5Carry } from './v5-carry.js';

/** The editor state's `mediaLayout`: the media values the v5 media has no field for, in millimetres. */
export interface V5MediaLayout {
  bleedMm?: number;
  safeArea?: Bounds;
  showCutLine?: boolean;
  registrationMarks?: boolean;
  paperColor?: string;
}

/** The v5 media, lengths in micrometres. */
export interface V5Media {
  width: number;
  height: number;
  unit: 'micrometre';
  dpi: number;
  orientation: 'portrait' | 'landscape';
  printableBounds: BoundsUm;
  shape: 'rectangle' | 'round';
  continuous: boolean;
  zones: { id: string; bounds: BoundsUm; cloneOf?: string | null }[];
  background?: string;
}

/** What the reader takes: a v5 file's media and its editor state's media values. */
export interface V5MediaInput {
  media: Omit<V5Media, 'unit' | 'zones'>;
  /** The zones as the model holds them: ids, names, bounds in micrometres. */
  zones: Zone[];
  /** The background as the model held it before E3-14, a colour `sdkColour` reads. */
  background?: string;
  layout?: V5MediaLayout;
  continuousSettings?: ContinuousMediaSettingsV1;
  /** Present for a file without the editor state that has a `makersbrain.render:dither`: its value, as written. */
  dither?: { raw: unknown };
}

/** The image's dither and inversion as v6's `rasterHint`, from the v4 fields; undefined when it has neither. */
export function rasterHintOf(dither: DitherSettings | undefined, invert: boolean | undefined): RasterHint | undefined {
  if (!dither && invert === undefined) return undefined;
  return {
    ...(dither ? { dither: dither.algorithm, threshold: dither.threshold } : {}),
    ...(invert !== undefined ? { invert } : {}),
  };
}

const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
/** Records `exact` as the form of `key`, with `value`, the model value it was read as, when the two write apart. */
function keep(carry: V5Carry | undefined, key: string, value: unknown, exact: unknown, written: unknown): void {
  if (!carry || sameJson(exact, written)) return;
  carry.document.exact = {
    ...carry.document.exact,
    [key]: { value: structuredClone(value), exact: structuredClone(exact) },
  };
}

/**
 * The page and the thermal profile of a v5 file's media (story E3-14), with the carry, when given, filled with what
 * they do not hold exactly. The page has no elements yet: the caller adds them.
 */
export function readV5Media(
  input: V5MediaInput,
  carry?: V5Carry,
): { page: Omit<LabelPage, 'elements'>; profile: OutputProfile } {
  const { media, layout } = input;
  const continuous = media.continuous;
  const page: Omit<LabelPage, 'elements'> = {
    id: PAGE_ID,
    size: { width: media.width, height: media.height },
    // A continuous label is a rectangle, whatever its v5 shape (M2): the roll is the profile's.
    ...(!continuous && media.shape === 'round' ? { trim: { shape: 'round' as const } } : {}),
  };
  if (layout?.bleedMm !== undefined) {
    page.bleed = Math.max(0, toMicrometres(layout.bleedMm));
    keep(carry, 'bleedMm', page.bleed, layout.bleedMm, fromMicrometres(page.bleed));
  }
  if (layout?.safeArea) {
    page.safeArea = boundsFromMm(layout.safeArea);
    keep(carry, 'safeArea', page.safeArea, layout.safeArea, boundsInMm(page.safeArea));
  }
  const background = sdkColour(input.background);
  if (background) page.background = { type: 'solid', color: background };
  if (layout?.paperColor) {
    const hex = sdkColour(layout.paperColor);
    if (hex) page.paperColor = hex;
    keep(carry, 'paperColor', hex, layout.paperColor, hex);
  }
  if (input.zones.length) page.zones = input.zones;

  const raster = input.dither ? sdkRaster(input.dither.raw) : { ...DEFAULT_RASTER };
  if (input.dither && carry)
    carry.document.exact = {
      ...carry.document.exact,
      dither: { value: { ...raster }, exact: structuredClone(input.dither.raw) },
    };
  const printable = media.printableBounds;
  const settings = input.continuousSettings;
  const roll = settings ? continuousMediaFromSettings(settings) : undefined;
  const profileMedia: NonNullable<OutputProfile['media']> = {
    ...(printable.x !== 0 || printable.y !== 0 || printable.width !== media.width || printable.height !== media.height
      ? { printableBounds: { ...printable } }
      : {}),
    ...(continuous ? { continuous: roll ?? defaultContinuousMedia(media.height) } : {}),
  };
  const profile: OutputProfile = {
    id: THERMAL_PROFILE_ID,
    name: thermalProfileName(fromMicrometres(media.width), fromMicrometres(media.height), media.dpi),
    kind: 'thermal',
    colour: { space: 'mono' },
    dpi: media.dpi,
    raster,
    ...(Object.keys(profileMedia).length ? { media: profileMedia } : {}),
    ...(layout?.registrationMarks !== undefined
      ? { marks: { registration: layout.registrationMarks ? ('generic' as const) : ('none' as const) } }
      : {}),
  };
  if (carry) {
    // The values the writer falls back to stay out of the carry, so that a default label's carry is empty.
    if (media.orientation === 'landscape') delete carry.document.orientation;
    else carry.document.orientation = media.orientation;
    if (layout?.showCutLine === false) delete carry.document.showCutLine;
    else carry.document.showCutLine = layout?.showCutLine ?? null;
    if (!continuous && roll) carry.document.heldContinuous = roll;
    if (continuous && !settings) carry.document.rollDefaults = true;
    if (roll) keep(carry, 'continuousSettings', roll, settings, continuousSettingsFromMedia(roll));
  }
  return { page, profile };
}

/**
 * Whether the label prints with the default roll settings for its page's height and has none of its own
 * (`rollDefaults`, `core/v5-carry.ts`), which the writer leaves out as the editor did before E3-14. A resolved copy
 * writes the settings it was resolved with, as it did.
 */
export function rollDefaultsLeftOut(document: LabelDocument, carry: V5Carry): boolean {
  const roll = defaultProfile(document).media?.continuous;
  return (
    carry.document.rollDefaults === true &&
    !!roll &&
    !isResolvedLabelDocument(document) &&
    sameValue(roll, defaultContinuousMedia(activePage(document).size.height))
  );
}

/**
 * The page's paper colour as the canvas shows it: as the file wrote it while the page still holds the colour it was
 * read as, since the page holds it as hex and the editor has always shown any CSS colour its editor state held.
 */
export function shownPaperColour(document: LabelDocument, carry: V5Carry): string | undefined {
  const hex = activePage(document).paperColor;
  return exactValue(carry.document.exact?.paperColor as ExactForm<string | undefined, string> | undefined, hex, hex);
}

/** The page's background as v5 holds it: a solid hex colour, without its alpha; another paint has no v5 form. */
function backgroundColour(page: LabelPage): string | undefined {
  const paint = page.background;
  return paint?.type === 'solid' && typeof paint.color === 'string' ? sdkColour(paint.color) : undefined;
}

/**
 * The v5 media of `document`, its editor state's `mediaLayout` and `continuousSettings`, and the dither the writer
 * merges the preferred image dither over (`makersbrain.render:dither`): what the editor wrote before E3-14 for the same
 * media, with the carry's values and exact forms.
 */
export function toV5Media(
  document: LabelDocument,
  carry: V5Carry,
): {
  media: V5Media;
  mediaLayout: V5MediaLayout;
  continuousSettings?: ContinuousMediaSettingsV1;
  dither: unknown;
} {
  const page = activePage(document);
  const profile = defaultProfile(document);
  const exact = carry.document.exact ?? {};
  const { width, height } = page.size;
  const background = backgroundColour(page);
  const media: V5Media = {
    width,
    height,
    unit: 'micrometre',
    dpi: documentDpi(document),
    // A document without one is written as the editor's new documents were before E3-14 (`defaultDocument`).
    orientation: carry.document.orientation ?? 'landscape',
    printableBounds: structuredClone(profile.media?.printableBounds ?? { x: 0, y: 0, width, height }),
    shape: pageShape(document) === 'round' ? 'round' : 'rectangle',
    continuous: !!profile.media?.continuous,
    zones: (page.zones ?? []).map((zone) => ({
      id: zone.id,
      bounds: structuredClone(zone.bounds),
      cloneOf: zone.cloneOf ?? null,
    })),
    ...(background ? { background } : {}),
  };
  const form = (key: string) => exact[key] as ExactForm | undefined;
  const mediaLayout: V5MediaLayout = {
    ...(page.bleed !== undefined
      ? { bleedMm: exactValue(form('bleedMm'), page.bleed, fromMicrometres(page.bleed)) as number }
      : {}),
    ...(page.safeArea
      ? { safeArea: exactValue(form('safeArea'), page.safeArea, boundsInMm(page.safeArea)) as Bounds }
      : {}),
    ...(carry.document.showCutLine !== null ? { showCutLine: carry.document.showCutLine ?? false } : {}),
    ...(profile.marks?.registration !== undefined ? { registrationMarks: profile.marks.registration !== 'none' } : {}),
  };
  const paperColor = exactValue(form('paperColor'), page.paperColor, page.paperColor) as string | undefined;
  if (paperColor) mediaLayout.paperColor = paperColor;
  const roll = profile.media?.continuous ?? carry.document.heldContinuous;
  const continuousSettings =
    roll && !rollDefaultsLeftOut(document, carry)
      ? (exactValue(form('continuousSettings'), roll, continuousSettingsFromMedia(roll)) as ContinuousMediaSettingsV1)
      : undefined;
  const raster = profile.raster ?? DEFAULT_RASTER;
  const dither = exactValue(form('dither'), profile.raster, {
    algorithm: raster.dither ?? DEFAULT_RASTER.dither,
    threshold: raster.threshold ?? DEFAULT_RASTER.threshold,
  });
  return { media, mediaLayout, ...(continuousSettings ? { continuousSettings } : {}), dither };
}
