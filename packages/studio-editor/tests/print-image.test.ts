// SPDX-License-Identifier: AGPL-3.0-or-later
import { crc32 } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  defaultDocument,
  type Font,
  type LabelDocument,
  type LabelElement,
  type ResourceFile,
} from '../src/model/model.js';
import type { V4Text } from '../src/core/v5-text.js';
import { withElements } from './helpers/text.js';
import { exportSvg } from '../src/formats/svg-export.js';
import { exportPrintPng, printImageSvg, withResolution } from '../src/ui/canvas/print-image.js';
import { createTextFit } from '../src/ui/canvas/text-fit.js';
import { adoptResource } from '../src/core/resource-data.js';
import { setPage } from './helpers/page.js';
import { type PageSetup } from '../src/core/page-setup.js';

const text = (change: Partial<V4Text> = {}): V4Text => ({
  id: 'text',
  name: 'Text',
  type: 'text',
  text: 'Atelier <Brun> & fils',
  fontFamily: 'Lato',
  fontSize: 4,
  fontWeight: 400,
  horizontalAlign: 'left',
  verticalAlign: 'top',
  overflow: 'word-wrap',
  transform: { x: 5_000, y: 6_000, width: 20_000, height: 12_000, rotation: 0 },
  visible: true,
  locked: false,
  ...change,
});
/** A card with `elements`, its text read as frames and stories, and the fonts `fonts` with those the text names. */
function card(change: PageSetup = {}, elements: (LabelElement | V4Text)[] = [], fonts: Font[] = []): LabelDocument {
  const document = defaultDocument();
  setPage(document, { width: 85, height: 55, shape: 'rectangle', bleedMm: 1.5, ...change });
  document.fonts = fonts;
  return withElements(document, elements);
}
const svgOf = async (document: LabelDocument) =>
  await printImageSvg(document, createTextFit({ record: () => undefined, evaluate: () => undefined }));

describe('SVG export with a bleed', () => {
  it('extends the page and its background past the trim edge and keeps the origin at the trim corner', async () => {
    const svg = new TextDecoder().decode(await exportSvg(card({ background: '#c02030' }), { bleed: 1.5 }));
    expect(svg).toContain('width="88mm" height="58mm" viewBox="-1.5 -1.5 88 58"');
    expect(svg).toContain('<rect data-mb="background" x="-1.5" y="-1.5" width="88" height="58" fill="#c02030"/>');
  });

  it('rounds the clip of a round page at the bleed edge', async () => {
    const svg = new TextDecoder().decode(
      await exportSvg(card({ width: 50, height: 50, shape: 'round' }), { bleed: 2 }),
    );
    expect(svg).toContain('<clipPath id="media-clip"><rect x="-2" y="-2" width="54" height="54" rx="27"/></clipPath>');
  });

  it('leaves the plain export at the trim size', async () => {
    const svg = new TextDecoder().decode(await exportSvg(card({ background: '#c02030' })));
    expect(svg).toContain('width="85mm" height="55mm" viewBox="0 0 85 55"');
  });
});

describe('print image', () => {
  it('draws the bleed and never the registration marks', async () => {
    const svg = await svgOf(card({ registrationMarks: true }));
    expect(svg).toContain('viewBox="-1.5 -1.5 88 58"');
    expect(svg).not.toContain('registration-marks');
  });

  it('sets text in its box with the wrapping of the canvas, escaped', async () => {
    const svg = await svgOf(card({}, [text()]));
    expect(svg).toContain('<foreignObject');
    expect(svg).toContain('white-space:pre-wrap');
    expect(svg).toContain('Atelier &lt;Brun&gt; &amp; fils');
    expect(svg).toContain('font-family:&quot;Lato&quot;,sans-serif');
    expect(svg).not.toContain('<text ');
  });

  it('drops control characters, which XML cannot hold', async () => {
    expect(await svgOf(card({}, [text({ text: 'a\u0001b\u000bc\nd' })]))).toContain('abc\nd');
  });

  it('embeds only the faces its text uses, those of styled runs included', async () => {
    const document = card(
      {},
      [text({ text: 'ab', runs: [{ text: 'a' }, { text: 'b', fontFamily: 'Oswald' }] })],
      ['Lato', 'Oswald', 'Inter'].map((family) => ({
        id: family,
        family,
        weight: 400,
        style: 'normal' as const,
        source: { resource: family },
      })),
    );
    document.resources = ['Lato', 'Oswald', 'Inter'].map((family) =>
      adoptResource({ sha256: family, name: family, mediaType: 'font/ttf', byteLength: 3, dataBase64: 'AAAA' }),
    );
    const faces = [...(await svgOf(document)).matchAll(/@font-face\{font-family:"([^"]+)"/g)].map((match) => match[1]);
    expect(faces).toEqual(['Lato', 'Oswald']);
  });

  it('embeds a face from the bytes its font resource carries itself, which the index lacks', async () => {
    const document = card(
      {},
      [text({ fontFamily: 'Own' })],
      [{ id: 'own', family: 'Own', weight: 700, style: 'normal', source: { resource: 'own-face' } }],
    );
    const own: ResourceFile = {
      sha256: 'own-face',
      name: 'Own',
      mediaType: 'font/ttf',
      byteLength: 3,
      dataBase64: 'AAAB',
    };
    document.resources = [own];
    expect(await svgOf(document)).toContain(
      '@font-face{font-family:"Own";font-weight:700;font-style:normal;src:url(data:font/ttf;base64,AAAB)}',
    );
  });

  it('refuses a page no browser canvas can hold', async () => {
    await expect(exportPrintPng(card({ width: 2000, height: 1000 }))).rejects.toThrow('too large for a PNG at 300 DPI');
  });

  it('writes the resolution right after the PNG header', () => {
    const png = Uint8Array.from({ length: 60 }, (_, index) => index);
    const result = withResolution(png, 300);
    const view = new DataView(result.buffer);
    expect(result).toHaveLength(81);
    expect(result.subarray(0, 33)).toEqual(png.subarray(0, 33));
    expect(new TextDecoder().decode(result.subarray(37, 41))).toBe('pHYs');
    expect([view.getUint32(33), view.getUint32(41), view.getUint32(45), result[49]]).toEqual([9, 11811, 11811, 1]);
    expect(view.getUint32(50)).toBe(crc32(result.subarray(37, 50)));
    expect(result.subarray(54)).toEqual(png.subarray(33));
  });
});
