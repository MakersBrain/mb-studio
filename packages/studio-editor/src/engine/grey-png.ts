// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The pixels of the PNGs the PDF module writes (story E3-21b): `importPdf` and `importLaPoste` give each image as an
 * 8-bit grey PNG, without interlacing or colour chunks, which the La Poste slot picker shows as it showed the grey
 * pixels of the v5 `extractLaPostePdf`. They are read here byte for byte, with the browser's
 * `DecompressionStream('deflate')`, rather than through a canvas, which may manage their colour. Any other PNG is drawn
 * through a canvas (`decodePng`, which needs a browser or a worker).
 */
import type { RasterPreview } from './sdk-types.js';

/** A grey image: one byte a pixel, 0 for black and 255 for white, row by row. */
export interface GreyImage {
  width: number;
  height: number;
  pixels: Uint8Array;
}

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

/** The bytes the zlib stream `data` inflates to. */
async function inflated(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** The Paeth predictor of the PNG specification (filter type 4). */
function paeth(left: number, up: number, corner: number): number {
  const estimate = left + up - corner;
  const toLeft = Math.abs(estimate - left);
  const toUp = Math.abs(estimate - up);
  const toCorner = Math.abs(estimate - corner);
  return toLeft <= toUp && toLeft <= toCorner ? left : toUp <= toCorner ? up : corner;
}

/**
 * The pixels of `png` where it is an 8-bit grey PNG without interlacing, or undefined where it is any other PNG or no
 * PNG: its IDAT data inflated and unfiltered, row by row.
 */
export async function greyPngPixels(png: Uint8Array): Promise<GreyImage | undefined> {
  if (png.length < 33 || SIGNATURE.some((byte, index) => png[index] !== byte)) return undefined;
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let width = 0;
  let height = 0;
  const data: Uint8Array[] = [];
  for (let offset = 8; offset + 12 <= png.length;) {
    const length = view.getUint32(offset);
    const type = String.fromCharCode(...png.subarray(offset + 4, offset + 8));
    const body = png.subarray(offset + 8, offset + 8 + length);
    if (body.length !== length) return undefined;
    if (type === 'IHDR') {
      width = view.getUint32(offset + 8);
      height = view.getUint32(offset + 12);
      // Bit depth 8, colour type 0 (grey), no interlacing.
      if (body[8] !== 8 || body[9] !== 0 || body[12] !== 0) return undefined;
    } else if (type === 'IDAT') data.push(body);
    else if (type === 'IEND') break;
    offset += 12 + length;
  }
  if (!width || !height || !data.length) return undefined;
  const joined = new Uint8Array(data.reduce((total, part) => total + part.length, 0));
  let at = 0;
  for (const part of data) {
    joined.set(part, at);
    at += part.length;
  }
  const raw = await inflated(joined);
  if (raw.length !== (width + 1) * height) return undefined;
  const pixels = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (width + 1)];
    for (let x = 0; x < width; x++) {
      const left = x > 0 ? pixels[y * width + x - 1] : 0;
      const up = y > 0 ? pixels[(y - 1) * width + x] : 0;
      const corner = x > 0 && y > 0 ? pixels[(y - 1) * width + x - 1] : 0;
      const predicted =
        filter === 0
          ? 0
          : filter === 1
            ? left
            : filter === 2
              ? up
              : filter === 3
                ? (left + up) >> 1
                : filter === 4
                  ? paeth(left, up, corner)
                  : -1;
      if (predicted < 0) return undefined;
      pixels[y * width + x] = (raw[y * (width + 1) + 1 + x] + predicted) & 255;
    }
  }
  return { width, height, pixels };
}

/** The opaque RGBA preview of a grey image, each pixel's grey in its three channels. */
export function greyPreview({ width, height, pixels }: GreyImage): RasterPreview {
  const rgba = new Uint8Array(width * height * 4);
  for (let index = 0; index < pixels.length; index++) {
    const grey = pixels[index];
    const offset = index * 4;
    rgba[offset] = grey;
    rgba[offset + 1] = grey;
    rgba[offset + 2] = grey;
    rgba[offset + 3] = 255;
  }
  return { width, height, rgba };
}
