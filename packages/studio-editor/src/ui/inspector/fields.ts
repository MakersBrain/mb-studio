// SPDX-License-Identifier: AGPL-3.0-or-later
/** Value helpers shared by the inspector sections. */

/** A colour input needs a hex value; text without a colour prints black. */
export const defaultInk = '#000000';
/** A field's number, or 0 when the text is not one. */
export const number = (value: string) => (Number.isFinite(Number(value)) ? Number(value) : 0);
/** Millimetres rounded to the hundredth the fields show. */
export const millimetres = (value: number) => Math.round(value * 100) / 100;

/** An image's crop as v6 holds it, in permille of the source image's width and height (story E3-15). */
export interface CropBox {
  x: number;
  y: number;
  width: number;
  height: number;
}
/** The crop of an image without one: the whole image. */
const WHOLE_IMAGE: CropBox = { x: 0, y: 0, width: 1000, height: 1000 };
const within = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
/** What the crop field `key` shows: the crop's permille as a fraction of the source, the whole image without one. */
export const cropField = (crop: CropBox | undefined, key: keyof CropBox): number => (crop ?? WHOLE_IMAGE)[key] / 1000;
/**
 * The crop the crop field `key` writes when `fraction` of the source is typed into it: in permille, rounded, and
 * within v6's range, x and y from 0 to 1000 and the width and height from 1 to 1000. The other fields keep the crop's
 * values, the whole image's without one, brought within that range too, so that an edited crop is one v6 holds.
 */
export function croppedTo(crop: CropBox | undefined, key: keyof CropBox, fraction: number): CropBox {
  const next = { ...(crop ?? WHOLE_IMAGE), [key]: Math.round(fraction * 1000) };
  return {
    x: within(next.x, 0, 1000),
    y: within(next.y, 0, 1000),
    width: within(next.width, 1, 1000),
    height: within(next.height, 1, 1000),
  };
}
