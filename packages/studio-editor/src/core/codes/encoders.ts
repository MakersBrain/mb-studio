// SPDX-License-Identifier: AGPL-3.0-or-later
import QRCode from 'qrcode';

export type QrMatrix = { size: number; data: boolean[] };
export type BarcodeEncoding = { pattern: string; text: string };

/** Shared QR matrix encoder used by vector output and browser consumers. */
export function encodeQr(value: string, errorCorrection: 'L' | 'M' | 'Q' | 'H'): QrMatrix {
  if (!value) throw new Error('QR value must not be empty.');
  try {
    const result = QRCode.create(value, { errorCorrectionLevel: errorCorrection });
    return { size: result.modules.size, data: Array.from(result.modules.data, Boolean) };
  } catch (error) {
    throw new Error(`Invalid QR value: ${error instanceof Error ? error.message : String(error)}`);
  }
}

const CODE128 = [
  '212222',
  '222122',
  '222221',
  '121223',
  '121322',
  '131222',
  '122213',
  '122312',
  '132212',
  '221213',
  '221312',
  '231212',
  '112232',
  '122132',
  '122231',
  '113222',
  '123122',
  '123221',
  '223211',
  '221132',
  '221231',
  '213212',
  '223112',
  '312131',
  '311222',
  '321122',
  '321221',
  '312212',
  '322112',
  '322211',
  '212123',
  '212321',
  '232121',
  '111323',
  '131123',
  '131321',
  '112313',
  '132113',
  '132311',
  '211313',
  '231113',
  '231311',
  '112133',
  '112331',
  '132131',
  '113123',
  '113321',
  '133121',
  '313121',
  '211331',
  '231131',
  '213113',
  '213311',
  '213131',
  '311123',
  '311321',
  '331121',
  '312113',
  '312311',
  '332111',
  '314111',
  '221411',
  '431111',
  '111224',
  '111422',
  '121124',
  '121421',
  '141122',
  '141221',
  '112214',
  '112412',
  '122114',
  '122411',
  '142112',
  '142211',
  '241211',
  '221114',
  '413111',
  '241112',
  '134111',
  '111242',
  '121142',
  '121241',
  '114212',
  '124112',
  '124211',
  '411212',
  '421112',
  '421211',
  '212141',
  '214121',
  '412121',
  '111143',
  '111341',
  '131141',
  '114113',
  '114311',
  '411113',
  '411311',
  '113141',
  '114131',
  '311141',
  '411131',
  '211412',
  '211214',
  '211232',
  '2331112',
] as const;
/**
 * Each character's modules, `1` for a bar, a wide element three modules wide as the engine draws it. The engine's
 * table draws `*` as `%`, `$` as `*`, `/` as `$`, `+` as `/` and `%` as `+` (mb-studio-render `codes/barcode.rs`).
 */
const CODE39: Record<string, string> = {
  '0': '101000111011101',
  '1': '111010001010111',
  '2': '101110001010111',
  '3': '111011100010101',
  '4': '101000111010111',
  '5': '111010001110101',
  '6': '101110001110101',
  '7': '101000101110111',
  '8': '111010001011101',
  '9': '101110001011101',
  A: '111010100010111',
  B: '101110100010111',
  C: '111011101000101',
  D: '101011100010111',
  E: '111010111000101',
  F: '101110111000101',
  G: '101010001110111',
  H: '111010100011101',
  I: '101110100011101',
  J: '101011100011101',
  K: '111010101000111',
  L: '101110101000111',
  M: '111011101010001',
  N: '101011101000111',
  O: '111010111010001',
  P: '101110111010001',
  Q: '101010111000111',
  R: '111010101110001',
  S: '101110101110001',
  T: '101011101110001',
  U: '111000101010111',
  V: '100011101010111',
  W: '111000111010101',
  X: '100010111010111',
  Y: '111000101110101',
  Z: '100011101110101',
  '-': '100010101110111',
  '.': '111000101011101',
  ' ': '100011101011101',
  $: '100010001000101',
  '/': '100010001010001',
  '+': '100010100010001',
  '%': '101000100010001',
  '*': '100010111011101',
};
const EAN_L = [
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
const EAN_G = [
  '0100111',
  '0110011',
  '0011011',
  '0100001',
  '0011101',
  '0111001',
  '0000101',
  '0010001',
  '0001001',
  '0010111',
];
const EAN_R = [
  '1110010',
  '1100110',
  '1101100',
  '1000010',
  '1011100',
  '1001110',
  '1010000',
  '1000100',
  '1001000',
  '1110100',
];
const EAN_PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];

function checksum(value: string): number {
  return [...value].reverse().reduce((sum, digit, index) => sum + Number(digit) * (index % 2 ? 1 : 3), 0) % 10;
}
const checkDigit = (value: string) => (10 - checksum(value)) % 10;

export function encodeBarcode(value: string, symbology: 'code128' | 'ean13' | 'upc-a' | 'code39'): BarcodeEncoding {
  if (symbology === 'code128') {
    if (!value || [...value].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) > 126))
      throw new Error('Code 128 supports printable ASCII values only.');
    const codes = [104, ...[...value].map((char) => char.charCodeAt(0) - 32)];
    codes.push(codes.reduce((sum, code, index) => sum + code * (index || 1), 0) % 103, 106);
    return { pattern: codes.map((code) => CODE128[code]).join(''), text: value };
  }
  if (symbology === 'code39') {
    const text = value.toUpperCase();
    if (!text || [...text].some((char) => !CODE39[char] || char === '*')) throw new Error('Invalid Code 39 value.');
    return {
      pattern: [...`*${text}*`]
        .map((char) => `${CODE39[char]}0`)
        .join('')
        .slice(0, -1),
      text,
    };
  }
  const digits = value.replace(/\s/g, '');
  const length = symbology === 'ean13' ? 13 : 12;
  if (!/^\d+$/.test(digits) || (digits.length !== length && digits.length !== length - 1))
    throw new Error(
      `${symbology === 'ean13' ? 'EAN-13' : 'UPC-A'} requires ${length - 1} digits plus an optional check digit.`,
    );
  const body = symbology === 'upc-a' ? `0${digits}` : digits;
  const full = body.length === 12 ? `${body}${checkDigit(body)}` : body;
  if (checkDigit(full.slice(0, -1)) !== Number(full.at(-1)))
    throw new Error(`Invalid ${symbology === 'ean13' ? 'EAN-13' : 'UPC-A'} check digit.`);
  const parity = EAN_PARITY[Number(full[0])];
  const left = full.slice(1, 7);
  const pattern = `101${[...left].map((digit, index) => (parity[index] === 'G' ? EAN_G : EAN_L)[Number(digit)]).join('')}01010${[...full.slice(7)].map((digit) => EAN_R[Number(digit)]).join('')}101`;
  return { pattern, text: symbology === 'upc-a' ? full.slice(1) : full };
}

/**
 * The modules of the data's barcode, left to right, `true` for a bar, each one module wide, as the engine draws them
 * (mb-studio-render's `codes/barcode.rs`, `modules`) but for the five Code 39 characters its table mixes up (`CODE39`).
 * They read `encodeBarcode`'s pattern for its symbology: Code 128's is the widths of its bars and spaces in turn, a
 * bar first, and the others' are their modules, `1` for a bar. Throws as `encodeBarcode` does.
 */
export function barcodeModules(value: string, symbology: Parameters<typeof encodeBarcode>[1]): boolean[] {
  const { pattern } = encodeBarcode(value, symbology);
  if (symbology !== 'code128') return [...pattern].map((module) => module === '1');
  return [...pattern].flatMap((width, index) => Array<boolean>(Number(width)).fill(index % 2 === 0));
}
