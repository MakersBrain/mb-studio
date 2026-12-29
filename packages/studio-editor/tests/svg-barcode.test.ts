// SPDX-License-Identifier: AGPL-3.0-or-later
import * as studioNode from '@makersbrain/studio-sdk/node';
import { describe, expect, it } from 'vitest';
import { barcodeModules, encodeBarcode } from '../src/core/codes/encoders.js';
import { type StudioSdkWasm } from '../src/engine/printer-sdk-adapter.js';
import { importedSvgElementFromSvg } from '../src/formats/imports.js';
import { exportSvg } from '../src/formats/svg-export.js';
import { activePage, defaultDocument, type BarcodeElement, type LabelDocument } from '../src/model/model.js';
import { transformFromMm } from '../src/model/units.js';
import { setPage } from './helpers/page.js';
import { studioMethods } from './helpers/studio-methods.js';

/**
 * Export SVG draws a barcode's modules across its box's width, as the engine draws that barcode on the canvas and in
 * print, and as the engine's scene draws it at its box size ("A barcode's modules share the box's width", story E4-08).
 * It read `encodeBarcode`'s pattern as one bar or space width a character, which only Code 128's pattern is, and
 * divided the box by the characters: in a 40 mm box the bars of an EAN-13, a UPC-A or a Code 39 ended 19 to 22 mm
 * from its side and did not read as the code, and a Code 128's ran to 73 mm, past the box. The print shop PNG and the
 * data mapping preview draw this SVG.
 */
// The adapter over the editor's `Engine` in one host (story E3-21b).
const engine = studioMethods(studioNode as unknown as StudioSdkWasm);
/** The dpi the engine draws the label at: a 40 mm box is 472 dots, room for the longest barcode below at a dot. */
const DPI = 300;
const BOX = { x: 3.7, y: 2, width: 40, height: 12 };
/** Rounding to the SVG's thousandths of a millimetre, and a little more. */
const TOLERANCE = 0.0006;

/** Each symbology the inspector offers, with a short and a long value. EAN-13 and UPC-A take one without its check. */
const CASES = [
  ['code128', '42'],
  ['code128', 'MakersBrain #2026-42'],
  ['code39', 'A'],
  ['code39', 'MB-2026 LOT.7'],
  ['ean13', '590123412345'],
  ['ean13', '4006381333931'],
  ['upc-a', '03600029145'],
  ['upc-a', '012345678905'],
] as const;

function label(
  symbology: BarcodeElement['symbology'],
  data: string,
  extra: Partial<Pick<BarcodeElement, 'humanReadable' | 'color'>> & { rotation?: number } = {},
): LabelDocument {
  const document = setPage(defaultDocument(), { width: 50, height: 16, dpi: DPI });
  activePage(document).elements = [
    {
      id: 'b',
      name: 'Barcode',
      type: 'barcode',
      data,
      symbology,
      humanReadable: extra.humanReadable ?? false,
      ...(extra.color ? { color: extra.color } : {}),
      transform: transformFromMm({ ...BOX, rotation: extra.rotation ?? 0 }),
      visible: true,
      locked: false,
    },
  ];
  return document;
}

const svgOf = async (document: LabelDocument) => new TextDecoder().decode(await exportSvg(document));

/** The bars of the barcode's path, in millimetres: each closed subpath's left and right edges, top and bottom. */
function bars(svg: string) {
  const d = /<g [^>]*data-mb="barcode"[^>]*><path d="([^"]*)"/.exec(svg)?.[1] ?? '';
  return d
    .split('z')
    .filter(Boolean)
    .map((subpath) => {
      let [x, y] = [0, 0];
      const corners: [number, number][] = [];
      for (const [, command, first, second] of subpath.matchAll(/([MHVhv])(-?[\d.]+)(?: (-?[\d.]+))?/g)) {
        if (command === 'M') [x, y] = [Number(first), Number(second)];
        else if (command === 'H') x = Number(first);
        else if (command === 'h') x += Number(first);
        else if (command === 'V') y = Number(first);
        else y += Number(first);
        corners.push([x, y]);
      }
      // A bar is a rectangle: its four corners in turn, from the top left, clockwise.
      const [[left, top], [right], [, bottom]] = corners;
      expect(corners).toEqual([
        [left, top],
        [right, top],
        [right, bottom],
        [left, bottom],
      ]);
      const xs = corners.map(([cornerX]) => cornerX);
      const ys = corners.map(([, cornerY]) => cornerY);
      return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
    });
}

/** The modules the engine draws for the barcode, `1` for a bar, read from a row of its raster through the bars. */
async function engineModules(document: LabelDocument): Promise<string> {
  const image = await engine.render(document);
  const row = Math.round(((BOX.y + BOX.height / 2) / 25.4) * DPI);
  const dark = Array.from({ length: image.width }, (_, column) => image.rgba[(row * image.width + column) * 4] < 128);
  const runs: { dark: boolean; length: number }[] = [];
  for (let column = dark.indexOf(true); column <= dark.lastIndexOf(true); column += 1) {
    if (runs.at(-1)?.dark === dark[column]) runs.at(-1)!.length += 1;
    else runs.push({ dark: dark[column], length: 1 });
  }
  // Whole-dot modules: every bar and space is a whole number of the narrowest.
  const module = Math.min(...runs.map((run) => run.length));
  for (const run of runs) expect(run.length % module).toBe(0);
  return runs.map((run) => (run.dark ? '1' : '0').repeat(run.length / module)).join('');
}

/** The bars that modules (`1` for a bar) give when they share the box's width. */
function expectedBars(modules: string) {
  const edge = (index: number) => BOX.x + (BOX.width * index) / modules.length;
  return [...modules.matchAll(/1+/g)].map((match) => ({
    left: edge(match.index),
    right: edge(match.index + match[0].length),
  }));
}

/** Code 39's start and stop character, `*`, and `%`, which the engine draws in its place. */
const CODE39_STAR = '100010111011101';
const CODE39_PERCENT = '101000100010001';

describe('Export SVG barcodes', () => {
  it.each(CASES)('draws %s %j across the whole box and inside it', async (symbology, data) => {
    for (const humanReadable of [false, true]) {
      const drawn = bars(await svgOf(label(symbology, data, { humanReadable })));
      expect(drawn.length).toBeGreaterThan(10);
      expect(Math.abs(drawn[0].left - BOX.x)).toBeLessThan(TOLERANCE);
      expect(Math.abs(drawn.at(-1)!.right - (BOX.x + BOX.width))).toBeLessThan(TOLERANCE);
      for (const bar of drawn) {
        expect(bar.left).toBeGreaterThanOrEqual(BOX.x);
        expect(bar.right).toBeLessThanOrEqual(BOX.x + BOX.width);
        expect(bar.right).toBeGreaterThan(bar.left);
      }
    }
  });

  it.each(CASES)("draws each bar of %s %j where the engine's modules put it", async (symbology, data) => {
    // The engine takes EAN-13 and UPC-A with their check digit only.
    const full = symbology === 'ean13' || symbology === 'upc-a' ? encodeBarcode(data, symbology).text : data;
    let modules = await engineModules(label(symbology, full));
    if (symbology === 'code39') {
      // The engine's Code 39 table (mb-studio-render `codes/barcode.rs`) draws the start and stop `*` as `%`, and `$`,
      // `/`, `+` and `%` as other characters, none of which these values hold. The SVG draws the standard's `*`; every
      // other character is the engine's.
      expect([modules.slice(0, 15), modules.slice(-15)]).toEqual([CODE39_PERCENT, CODE39_PERCENT]);
      modules = `${CODE39_STAR}${modules.slice(15, -15)}${CODE39_STAR}`;
    }
    expect(modules).toBe(barcodeModules(data, symbology).map(Number).join(''));
    const drawn = bars(await svgOf(label(symbology, data)));
    const expected = expectedBars(modules);
    expect(drawn).toHaveLength(expected.length);
    drawn.forEach((bar, index) => {
      expect(Math.abs(bar.left - expected[index].left)).toBeLessThan(TOLERANCE);
      expect(Math.abs(bar.right - expected[index].right)).toBeLessThan(TOLERANCE);
    });
  });

  it('draws an EAN-13 that decodes from its bar widths', async () => {
    const drawn = bars(await svgOf(label('ean13', '590123412345')));
    // The narrowest bar, a guard's, is one module wide.
    const module = Math.min(...drawn.map((bar) => bar.right - bar.left));
    const left = drawn[0].left;
    const count = Math.round((drawn.at(-1)!.right - left) / module);
    expect(count).toBe(95);
    const modules = Array<string>(count).fill('0');
    for (const bar of drawn) {
      const start = Math.round((bar.left - left) / module);
      const width = Math.round((bar.right - bar.left) / module);
      expect(Math.abs(bar.left - left - start * module)).toBeLessThan(0.01);
      expect(Math.abs(bar.right - bar.left - width * module)).toBeLessThan(0.01);
      modules.fill('1', start, start + width);
    }
    expect(decodeEan13(modules.join(''))).toBe('5901234123457');
  });

  it('keeps a long Code 128 inside its box', async () => {
    // 22 symbols of 11 modules and the 13 of the stop: 255 modules, which read one character a run drew 73 mm wide.
    const drawn = bars(await svgOf(label('code128', 'MakersBrain #2026-42')));
    expect(barcodeModules('MakersBrain #2026-42', 'code128')).toHaveLength(255);
    expect(Math.min(...drawn.map((bar) => bar.left))).toBeCloseTo(BOX.x, 3);
    expect(Math.max(...drawn.map((bar) => bar.right))).toBeCloseTo(BOX.x + BOX.width, 3);
  });

  it('keeps the band of the human-readable line, the colour, the transform and the attributes', async () => {
    const svg = await svgOf(label('ean13', '5901234123457', { humanReadable: true, color: '#123456', rotation: 30 }));
    // The line takes a quarter of the 12 mm box, at most 4 mm: the bars stop 3 mm above its bottom.
    for (const bar of bars(svg)) expect([bar.top, bar.bottom]).toEqual([BOX.y, BOX.y + 9]);
    expect(svg).toContain(
      '<g transform="rotate(30 23.7 8)" opacity="1" data-mb="barcode" data-mb-data="5901234123457" data-mb-symbology="ean13" data-mb-human-readable="true"><path d="M3.7 2H',
    );
    expect(svg).toContain(
      '" fill="#123456"/><text x="23.7" y="13.6" text-anchor="middle" font-family="sans-serif" font-size="2.1" fill="#123456">5901234123457</text></g>',
    );
  });

  it.each(CASES)('reads %s %j back on import', async (symbology, data) => {
    for (const humanReadable of [false, true])
      expect(importedSvgElementFromSvg(await svgOf(label(symbology, data, { humanReadable })))).toEqual({
        type: 'barcode',
        data,
        symbology,
        humanReadable,
      });
  });
});

/** Code 39's characters as the published table gives their bars and spaces in turn, W wide and N narrow. */
const CODE39_TABLE: Record<string, string> = {
  '0': 'NNNWWNWNN',
  '1': 'WNNWNNNNW',
  '2': 'NNWWNNNNW',
  '3': 'WNWWNNNNN',
  '4': 'NNNWWNNNW',
  '5': 'WNNWWNNNN',
  '6': 'NNWWWNNNN',
  '7': 'NNNWNNWNW',
  '8': 'WNNWNNWNN',
  '9': 'NNWWNNWNN',
  A: 'WNNNNWNNW',
  B: 'NNWNNWNNW',
  C: 'WNWNNWNNN',
  D: 'NNNNWWNNW',
  E: 'WNNNWWNNN',
  F: 'NNWNWWNNN',
  G: 'NNNNNWWNW',
  H: 'WNNNNWWNN',
  I: 'NNWNNWWNN',
  J: 'NNNNWWWNN',
  K: 'WNNNNNNWW',
  L: 'NNWNNNNWW',
  M: 'WNWNNNNWN',
  N: 'NNNNWNNWW',
  O: 'WNNNWNNWN',
  P: 'NNWNWNNWN',
  Q: 'NNNNNNWWW',
  R: 'WNNNNNWWN',
  S: 'NNWNNNWWN',
  T: 'NNNNWNWWN',
  U: 'WWNNNNNNW',
  V: 'NWWNNNNNW',
  W: 'WWWNNNNNN',
  X: 'NWNNWNNNW',
  Y: 'WWNNWNNNN',
  Z: 'NWWNWNNNN',
  '-': 'NWNNNNWNW',
  '.': 'WWNNNNWNN',
  ' ': 'NWWNNNWNN',
  $: 'NWNWNWNNN',
  '/': 'NWNWNNNWN',
  '+': 'NWNNNWNWN',
  '%': 'NNNWNWNWN',
  '*': 'NWNNWNWNN',
};
const code39Modules = (elements: string) =>
  [...elements].map((element, index) => String(1 - (index % 2)).repeat(element === 'W' ? 3 : 1)).join('');

describe('barcodeModules', () => {
  it("gives each Code 39 character the published table's bars and spaces, a wide one three modules", () => {
    const star = code39Modules(CODE39_TABLE['*']);
    for (const [char, elements] of Object.entries(CODE39_TABLE)) {
      if (char === '*') continue;
      expect(barcodeModules(char, 'code39').map(Number).join('')).toBe(`${star}0${code39Modules(elements)}0${star}`);
    }
  });

  // The engine's own test vectors (mb-studio-render `codes/barcode.rs`).
  it("gives the engine's modules", () => {
    const bits = (modules: boolean[]) => modules.map(Number).join('');
    expect(bits(barcodeModules('5901234123457', 'ean13'))).toBe(
      '10100010110100111011001100100110111101001110101010110011011011001000010101110010011101000100101',
    );
    expect(bits(barcodeModules('036000291452', 'upc-a'))).toBe(
      '10100011010111101010111100011010001101000110101010110110011101001100110101110010011101101100101',
    );
    // `*MB-42*`: each character three wide elements of three modules and six narrow of one, and a light module after
    // each but the last.
    expect(barcodeModules('mb-42', 'code39')).toHaveLength(7 * 16 - 1);
    expect(barcodeModules('42', 'code128')).toHaveLength(4 * 11 + 13);
  });
});

/** The digits of an EAN-13's 95 modules, read with the standard's tables: its guards, then each side's digits. */
function decodeEan13(modules: string): string {
  const L = [
    '0001101',
    '0011001',
    '0010011',
    '0111101',
    '0100011',
    '0110001',
    '0101111',
    '0111011',
    '0110111',
    '0001011',
  ];
  const R = L.map((code) => [...code].map((bit) => (bit === '1' ? '0' : '1')).join(''));
  const G = R.map((code) => [...code].reverse().join(''));
  const PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];
  expect(modules).toHaveLength(95);
  expect([modules.slice(0, 3), modules.slice(45, 50), modules.slice(92)]).toEqual(['101', '01010', '101']);
  let parity = '';
  let digits = '';
  for (let index = 0; index < 6; index += 1) {
    const code = modules.slice(3 + index * 7, 10 + index * 7);
    const digit = L.includes(code) ? L.indexOf(code) : G.indexOf(code);
    expect(digit).toBeGreaterThanOrEqual(0);
    parity += L.includes(code) ? 'L' : 'G';
    digits += digit;
  }
  for (let index = 0; index < 6; index += 1) {
    const digit = R.indexOf(modules.slice(50 + index * 7, 57 + index * 7));
    expect(digit).toBeGreaterThanOrEqual(0);
    digits += digit;
  }
  expect(PARITY).toContain(parity);
  const decoded = `${PARITY.indexOf(parity)}${digits}`;
  const sum = [...decoded.slice(0, 12)].reduce((total, digit, index) => total + Number(digit) * (index % 2 ? 3 : 1), 0);
  expect((10 - (sum % 10)) % 10).toBe(Number(decoded[12]));
  return decoded;
}
