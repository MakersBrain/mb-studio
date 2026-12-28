// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Colours. The printer SDK (document v5) stores `#rrggbb` (`sdkColour`); the model holds v6 colours since story E3-11,
 * `#rrggbb` or `#rrggbbaa` or a swatch reference (`ColorRef`, `colourHex`); and a v5 file's editor state keeps the CSS
 * colours the editor held before, which are read as the converter reads them (`cssColour`, `svgPaint`).
 */
import type { ColorRef } from '../model/model.js';

const named: Record<string, string> = {
  black: '#000000',
  white: '#ffffff',
  red: '#ff0000',
  green: '#008000',
  lime: '#00ff00',
  blue: '#0000ff',
  yellow: '#ffff00',
  cyan: '#00ffff',
  aqua: '#00ffff',
  magenta: '#ff00ff',
  fuchsia: '#ff00ff',
  gray: '#808080',
  grey: '#808080',
  silver: '#c0c0c0',
  maroon: '#800000',
  navy: '#000080',
  olive: '#808000',
  purple: '#800080',
  teal: '#008080',
  orange: '#ffa500',
};
const hex2 = (value: number) =>
  Math.max(0, Math.min(255, Math.round(value)))
    .toString(16)
    .padStart(2, '0');

/**
 * `#rrggbb` for a CSS hex, `rgb()`/`rgba()` or common named colour; `undefined` for anything
 * else (including `none` and `transparent`), which the SDK then prints in its default black.
 * Alpha is dropped: element opacity is the printable form of transparency.
 */
export function sdkColour(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const text = value.trim().toLowerCase();
  if (named[text]) return named[text];
  let match = /^#([0-9a-f])([0-9a-f])([0-9a-f])([0-9a-f])?$/.exec(text);
  if (match) return `#${match[1]}${match[1]}${match[2]}${match[2]}${match[3]}${match[3]}`;
  match = /^#([0-9a-f]{6})([0-9a-f]{2})?$/.exec(text);
  if (match) return `#${match[1]}`;
  match = /^rgba?\(\s*([\d.]+%?)[\s,]+([\d.]+%?)[\s,]+([\d.]+%?)(?:\s*[,/]\s*[\d.]+%?)?\s*\)$/.exec(text);
  if (match) {
    const channel = (item: string) => (item.endsWith('%') ? (parseFloat(item) * 255) / 100 : parseFloat(item));
    return `#${hex2(channel(match[1]))}${hex2(channel(match[2]))}${hex2(channel(match[3]))}`;
  }
  return undefined;
}

/** Reads an SDK colour back; anything but `#rrggbb` is ignored. */
export function fromSdkColour(value: unknown): string | undefined {
  return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value) ? value.toLowerCase() : undefined;
}

/**
 * The 148 colour names of CSS, as svgtypes 0.15.3 lists them (`src/colors.rs`), the version resvg read the editor's
 * drawings with and the converter (`tools/convert-v5`, mb-studio-sdk) reads them with: `name:rrggbb`, and
 * `transparent` with its alpha.
 */
const CSS_NAMED = [
  'aliceblue:f0f8ff antiquewhite:faebd7 aqua:00ffff aquamarine:7fffd4 azure:f0ffff beige:f5f5dc',
  'bisque:ffe4c4 black:000000 blanchedalmond:ffebcd blue:0000ff blueviolet:8a2be2 brown:a52a2a',
  'burlywood:deb887 cadetblue:5f9ea0 chartreuse:7fff00 chocolate:d2691e coral:ff7f50',
  'cornflowerblue:6495ed cornsilk:fff8dc crimson:dc143c cyan:00ffff darkblue:00008b darkcyan:008b8b',
  'darkgoldenrod:b8860b darkgray:a9a9a9 darkgreen:006400 darkgrey:a9a9a9 darkkhaki:bdb76b',
  'darkmagenta:8b008b darkolivegreen:556b2f darkorange:ff8c00 darkorchid:9932cc darkred:8b0000',
  'darksalmon:e9967a darkseagreen:8fbc8f darkslateblue:483d8b darkslategray:2f4f4f darkslategrey:2f4f4f',
  'darkturquoise:00ced1 darkviolet:9400d3 deeppink:ff1493 deepskyblue:00bfff dimgray:696969',
  'dimgrey:696969 dodgerblue:1e90ff firebrick:b22222 floralwhite:fffaf0 forestgreen:228b22',
  'fuchsia:ff00ff gainsboro:dcdcdc ghostwhite:f8f8ff gold:ffd700 goldenrod:daa520 gray:808080',
  'green:008000 greenyellow:adff2f grey:808080 honeydew:f0fff0 hotpink:ff69b4 indianred:cd5c5c',
  'indigo:4b0082 ivory:fffff0 khaki:f0e68c lavender:e6e6fa lavenderblush:fff0f5 lawngreen:7cfc00',
  'lemonchiffon:fffacd lightblue:add8e6 lightcoral:f08080 lightcyan:e0ffff lightgoldenrodyellow:fafad2',
  'lightgray:d3d3d3 lightgreen:90ee90 lightgrey:d3d3d3 lightpink:ffb6c1 lightsalmon:ffa07a',
  'lightseagreen:20b2aa lightskyblue:87cefa lightslategray:778899 lightslategrey:778899',
  'lightsteelblue:b0c4de lightyellow:ffffe0 lime:00ff00 limegreen:32cd32 linen:faf0e6 magenta:ff00ff',
  'maroon:800000 mediumaquamarine:66cdaa mediumblue:0000cd mediumorchid:ba55d3 mediumpurple:9370db',
  'mediumseagreen:3cb371 mediumslateblue:7b68ee mediumspringgreen:00fa9a mediumturquoise:48d1cc',
  'mediumvioletred:c71585 midnightblue:191970 mintcream:f5fffa mistyrose:ffe4e1 moccasin:ffe4b5',
  'navajowhite:ffdead navy:000080 oldlace:fdf5e6 olive:808000 olivedrab:6b8e23 orange:ffa500',
  'orangered:ff4500 orchid:da70d6 palegoldenrod:eee8aa palegreen:98fb98 paleturquoise:afeeee',
  'palevioletred:db7093 papayawhip:ffefd5 peachpuff:ffdab9 peru:cd853f pink:ffc0cb plum:dda0dd',
  'powderblue:b0e0e6 purple:800080 red:ff0000 rosybrown:bc8f8f royalblue:4169e1 saddlebrown:8b4513',
  'salmon:fa8072 sandybrown:f4a460 seagreen:2e8b57 seashell:fff5ee sienna:a0522d silver:c0c0c0',
  'skyblue:87ceeb slateblue:6a5acd slategray:708090 slategrey:708090 snow:fffafa springgreen:00ff7f',
  'steelblue:4682b4 tan:d2b48c teal:008080 thistle:d8bfd8 tomato:ff6347 transparent:00000000',
  'turquoise:40e0d0 violet:ee82ee wheat:f5deb3 white:ffffff whitesmoke:f5f5f5 yellow:ffff00',
  'yellowgreen:9acd32',
].join(' ');
const cssNamed = new Map(CSS_NAMED.split(' ').map((entry) => entry.split(':') as [string, string]));

/** A colour as svgtypes reads it: each channel from 0 to 255. */
export interface Rgba {
  red: number;
  green: number;
  blue: number;
  alpha: number;
}

/** Rust's `as u8` of a rounded float: half away from zero, saturating, NaN as 0. */
const byte = (value: number): number => (Number.isNaN(value) ? 0 : Math.max(0, Math.min(255, Math.round(value))));

/**
 * A CSS colour as svgtypes 0.15.3 reads one (`Color::from_str`, `src/color.rs`): `#rgb`, `#rgba`, `#rrggbb` and
 * `#rrggbbaa`; `rgb()` and `rgba()` of numbers or percentages with an optional alpha; `hsl()` and `hsla()`; and the
 * names of CSS, `transparent` included. `undefined` for anything else, `none` and `currentColor` included, which are
 * paints, not colours (`svgPaint`). A port, not a CSS parser: it accepts what svgtypes accepts, in the same way.
 */
export function cssColour(text: string): Rgba | undefined {
  let at = 0;
  const atEnd = () => at >= text.length;
  const skipSpaces = () => {
    while (!atEnd() && ' \t\n\r'.includes(text[at])) at++;
  };
  const isDigit = (index: number) => index < text.length && text[index] >= '0' && text[index] <= '9';
  const skipDigits = () => {
    while (isDigit(at)) at++;
  };
  // `Stream::parse_number`: a sign, digits with a fraction, an exponent that is not `em` or `ex`.
  const number = (): number | undefined => {
    skipSpaces();
    const start = at;
    if (atEnd()) return undefined;
    if (text[at] === '+' || text[at] === '-') at++;
    if (atEnd()) return undefined;
    if (isDigit(at)) skipDigits();
    else if (text[at] !== '.') return undefined;
    if (text[at] === '.') {
      at++;
      skipDigits();
    }
    if (text[at] === 'e' || text[at] === 'E') {
      if (at + 1 >= text.length) return undefined;
      const next = text[at + 1];
      if (next !== 'm' && next !== 'x') {
        at++;
        if (text[at] === '+' || text[at] === '-') {
          at++;
          skipDigits();
        } else if (isDigit(at)) skipDigits();
        else return undefined;
      }
    }
    const value = Number(text.slice(start, at));
    return Number.isFinite(value) ? value : undefined;
  };
  const separator = () => {
    skipSpaces();
    if (text[at] === ',') at++;
  };
  const listNumber = (): number | undefined => {
    if (atEnd()) return undefined;
    const value = number();
    if (value === undefined) return undefined;
    separator();
    return value;
  };
  const listNumberOrPercent = (): number | undefined => {
    if (atEnd()) return undefined;
    skipSpaces();
    let value = number();
    if (value === undefined) return undefined;
    if (text[at] === '%') {
      at++;
      value /= 100;
    }
    separator();
    return value;
  };
  const consume = (character: string): boolean => {
    if (text[at] !== character) return false;
    at++;
    return true;
  };
  const hex = (digit: string) => parseInt(digit, 16);
  skipSpaces();
  if (atEnd()) return undefined;
  let colour: Rgba = { red: 0, green: 0, blue: 0, alpha: 255 };
  if (text[at] === '#') {
    at++;
    const start = at;
    while (!atEnd() && /[0-9a-fA-F]/.test(text[at])) at++;
    const digits = text.slice(start, at);
    const pair = (index: number) => hex(digits[index]) * 16 + hex(digits[index + 1]);
    const single = (index: number) => hex(digits[index]) * 17;
    if (digits.length === 6 || digits.length === 8)
      colour = { red: pair(0), green: pair(2), blue: pair(4), alpha: digits.length === 8 ? pair(6) : 255 };
    else if (digits.length === 3 || digits.length === 4)
      colour = { red: single(0), green: single(1), blue: single(2), alpha: digits.length === 4 ? single(3) : 255 };
    else return undefined;
  } else {
    const start = at;
    while (!atEnd() && /[0-9A-Za-z_-]/.test(text[at])) at++;
    const name = text.slice(start, at).toLowerCase();
    if (name === 'rgb' || name === 'rgba') {
      if (!consume('(')) return undefined;
      const first = number();
      if (first === undefined) return undefined;
      const percent = consume('%');
      separator();
      const second = percent ? listNumberOrPercent() : listNumber();
      if (second === undefined) return undefined;
      const third = percent ? listNumberOrPercent() : listNumber();
      if (third === undefined) return undefined;
      colour = percent
        ? { red: byte((first / 100) * 255), green: byte(second * 255), blue: byte(third * 255), alpha: 255 }
        : { red: byte(first), green: byte(second), blue: byte(third), alpha: 255 };
      skipSpaces();
      if (text[at] !== ')') {
        const alpha = listNumber();
        if (alpha === undefined) return undefined;
        colour.alpha = byte(alpha * 255);
      }
      skipSpaces();
      if (!consume(')')) return undefined;
    } else if (name === 'hsl' || name === 'hsla') {
      if (!consume('(')) return undefined;
      const hue = listNumber();
      if (hue === undefined) return undefined;
      const saturation = listNumberOrPercent();
      if (saturation === undefined) return undefined;
      const lightness = listNumberOrPercent();
      if (lightness === undefined) return undefined;
      colour = hslColour(((hue % 360) + 360) % 360, saturation, lightness);
      skipSpaces();
      if (text[at] !== ')') {
        const alpha = listNumber();
        if (alpha === undefined) return undefined;
        colour.alpha = byte(alpha * 255);
      }
      skipSpaces();
      if (!consume(')')) return undefined;
    } else {
      const known = cssNamed.get(name);
      if (known === undefined) return undefined;
      colour = {
        red: hex(known[0]) * 16 + hex(known[1]),
        green: hex(known[2]) * 16 + hex(known[3]),
        blue: hex(known[4]) * 16 + hex(known[5]),
        alpha: known.length === 8 ? hex(known[6]) * 16 + hex(known[7]) : 255,
      };
    }
  }
  skipSpaces();
  return atEnd() ? colour : undefined;
}

/** svgtypes' `hsl_to_rgb`, in its 32-bit floats: `hue` from 0 to 360, the others clamped to 0 to 1. */
function hslColour(hue: number, saturation: number, lightness: number): Rgba {
  const f = Math.fround;
  const h = f(f(hue) / 60);
  const s = f(Math.max(0, Math.min(1, saturation)));
  const l = f(Math.max(0, Math.min(1, lightness)));
  const t2 = l <= 0.5 ? f(l * f(s + 1)) : f(f(l + s) - f(l * s));
  const t1 = f(f(l * 2) - t2);
  const channel = (value: number) => {
    let at = value;
    if (at < 0) at = f(at + 6);
    if (at >= 6) at = f(at - 6);
    if (at < 1) return f(f(f(t2 - t1) * at) + t1);
    if (at < 3) return t2;
    if (at < 4) return f(f(f(t2 - t1) * f(4 - at)) + t1);
    return t1;
  };
  return {
    red: byte(f(channel(f(h + 2)) * 255)),
    green: byte(f(channel(h) * 255)),
    blue: byte(f(channel(f(h - 2)) * 255)),
    alpha: 255,
  };
}

/** A colour as v6 writes it (W4): `#rrggbb` when opaque, else `#rrggbbaa`, its alpha times `opacity`. */
export function hexColour(colour: Rgba, opacity = 1): string {
  const alpha = Math.round(colour.alpha * Math.max(0, Math.min(1, opacity)));
  const rgb = `#${hex2(colour.red)}${hex2(colour.green)}${hex2(colour.blue)}`;
  return alpha === 255 ? rgb : `${rgb}${hex2(alpha)}`;
}

/** Opaque black, the default colour of v5 and of SVG fills. */
export const BLACK = '#000000';
/** Opaque white, the colour a new gradient ends in and a new pattern's background (story E3-11). */
export const WHITE = '#ffffff';
/** No colour at all. */
export const TRANSPARENT = '#00000000';

/**
 * A paint of a drawing as resvg read the `fill` or `stroke` the editor wrote into it (usvg 0.45 `convert_paint`), as
 * the converter reads it (`svg_paint`, `tools/convert-v5/src/paints.rs`): a colour, with its alpha; `none`, a context
 * paint or a stroke's `inherit` as no paint; `currentColor` and a fill's exact `inherit` as black; a `url()`, which
 * names nothing in the drawing, as its fallback; and anything svgtypes cannot read as unparsed, which resvg filled in
 * black and did not stroke.
 */
export type SvgPaint = { colour: string } | 'none' | 'unparsed';
export function svgPaint(text: string, use: 'fill' | 'stroke'): SvgPaint {
  const trimmed = text.trim();
  if (trimmed === 'none' || trimmed === 'context-fill' || trimmed === 'context-stroke') return 'none';
  if (trimmed === 'currentColor') return { colour: BLACK };
  if (trimmed === 'inherit') return use === 'fill' && text === 'inherit' ? { colour: BLACK } : 'none';
  if (trimmed.startsWith('url(')) {
    const end = funcIriEnd(trimmed);
    if (end === undefined) return 'unparsed';
    const fallback = trimmed.slice(end);
    if (fallback === '' || fallback === 'none') return 'none';
    if (fallback === 'currentColor') return { colour: BLACK };
    const colour = cssColour(fallback);
    return colour ? { colour: hexColour(colour) } : 'unparsed';
  }
  const colour = cssColour(trimmed);
  return colour ? { colour: hexColour(colour) } : 'unparsed';
}

/** A space as svgtypes skips it (`is_space`). */
const svgSpace = (character: string | undefined) =>
  character === ' ' || character === '\t' || character === '\n' || character === '\r';
/**
 * Where svgtypes stops reading the `url(...)` that `text` starts with (`parse_func_iri`, then the spaces `Paint`
 * skips), or undefined when it refuses it: spaces, an optional quote and spaces, `#`, a link up to the closing quote
 * (its trailing spaces dropped) or, unquoted, up to a space or `)`, which must not be empty or hold a quote, spaces,
 * the closing quote and spaces, `)`. Each character is read once, so a long colour costs time in proportion to its
 * length (a regular expression here took seconds for 40,000 spaces).
 */
function funcIriEnd(text: string): number | undefined {
  let at = 'url('.length;
  const skipSpaces = () => {
    while (svgSpace(text[at])) at++;
  };
  skipSpaces();
  const quote = text[at] === "'" || text[at] === '"' ? text[at] : undefined;
  if (quote) {
    at++;
    skipSpaces();
  }
  if (text[at] !== '#') return undefined;
  const start = ++at;
  if (quote) while (at < text.length && text[at] !== quote) at++;
  else while (at < text.length && text[at] !== ' ' && text[at] !== ')') at++;
  const link = quote ? text.slice(start, at).trimEnd() : text.slice(start, at);
  if (link === '' || link.includes("'") || link.includes('"')) return undefined;
  skipSpaces();
  if (quote) {
    if (text[at] !== quote) return undefined;
    at++;
    skipSpaces();
  }
  if (text[at] !== ')') return undefined;
  at++;
  skipSpaces();
  return at;
}

/** A swatch as a colour reference names it: its id and its `#rrggbb`. */
export interface SwatchColour {
  id: string;
  color: string;
}
/**
 * The `#rrggbb` or `#rrggbbaa` of a colour reference: the literal itself, or the colour of the swatch it names among
 * `swatches`, black when none has its id. The model has no swatches yet; a document that names one draws it black.
 */
export function colourHex(colour: ColorRef, swatches: readonly SwatchColour[] = []): string {
  if (typeof colour === 'string') return colour;
  return swatches.find((swatch) => swatch.id === colour.swatch)?.color ?? BLACK;
}
/**
 * The colour of a colour reference without its alpha, `#rrggbb` in lower case: what a colour picker shows and what
 * v5 prints (`sdkColour`).
 */
export function opaqueHex(colour: ColorRef, swatches: readonly SwatchColour[] = []): string {
  return colourHex(colour, swatches).slice(0, 7).toLowerCase();
}
/** The alpha of a colour reference, from 0 to 1. */
export function colourAlpha(colour: ColorRef, swatches: readonly SwatchColour[] = []): number {
  const hex = colourHex(colour, swatches);
  return hex.length === 9 ? parseInt(hex.slice(7), 16) / 255 : 1;
}
