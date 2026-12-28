// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * How a label turns into dots (story E3-14): the default profile's `raster`, each image's own dither and inversion
 * (`rasterHint`), and the one dither v5 prints a whole label with.
 */
import {
  DEFAULT_RASTER,
  activePage,
  defaultProfile,
  type DitherSettings,
  type LabelDocument,
  type LabelElement,
  type OutputProfile,
  type RasterHint,
} from '../model/model.js';

/** A raster or an image's hint as the v4 `DitherSettings`; undefined without a dither. */
export function ditherOf(raster: RasterHint | OutputProfile['raster'] | undefined): DitherSettings | undefined {
  return raster?.dither === undefined
    ? undefined
    : { algorithm: raster.dither, threshold: raster.threshold ?? DEFAULT_RASTER.threshold };
}

/**
 * The dither the SDK prints a `makersbrain.render:dither` value with (`render.rs:70-91`, mb-studio-sdk), as v6's
 * `raster`: an unknown or missing algorithm is `threshold` 128, and a threshold that is not a whole number from 0 to
 * 255 is 128.
 */
export function sdkRaster(value: unknown): NonNullable<OutputProfile['raster']> {
  const object = value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const threshold =
    Number.isInteger(object.threshold) && Number(object.threshold) >= 0 && Number(object.threshold) <= 255
      ? Number(object.threshold)
      : 128;
  const algorithm = object.algorithm;
  return typeof algorithm === 'string' &&
    ['auto', 'threshold', 'bayer', 'floyd-steinberg', 'atkinson'].includes(algorithm)
    ? { dither: algorithm as DitherSettings['algorithm'], threshold }
    : { dither: 'threshold', threshold: 128 };
}

/**
 * The dither v5 prints the whole label with (`printRaster`): the first image dithered with Floyd-Steinberg, else
 * Atkinson, else Bayer, else any image with a dither, as the editor has written `makersbrain.render:dither` since
 * before E3; without one, the profile's raster. An output that draws one dither per label (E3-21's projection) reads
 * this.
 */
export function preferredImageDither(elements: readonly LabelElement[]): DitherSettings | undefined {
  const dithers = elements.flatMap((element) =>
    element.type === 'image' && element.rasterHint?.dither !== undefined ? [ditherOf(element.rasterHint)!] : [],
  );
  return (
    dithers.find((item) => item.algorithm === 'floyd-steinberg') ??
    dithers.find((item) => item.algorithm === 'atkinson') ??
    dithers.find((item) => item.algorithm === 'bayer') ??
    dithers[0]
  );
}
/** The raster v5 prints the label with: the preferred image dither, else the default profile's raster. */
export function printRaster(document: LabelDocument): NonNullable<OutputProfile['raster']> {
  const preferred = preferredImageDither(activePage(document).elements);
  if (preferred) return { dither: preferred.algorithm, threshold: preferred.threshold };
  const raster = defaultProfile(document).raster;
  return { dither: raster?.dither ?? DEFAULT_RASTER.dither, threshold: raster?.threshold ?? DEFAULT_RASTER.threshold };
}
