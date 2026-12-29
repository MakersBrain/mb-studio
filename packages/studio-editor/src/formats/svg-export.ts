// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  activePage,
  DEFAULT_QR_QUIET_ZONE,
  effectiveOpacity,
  isEffectivelyVisible,
  pageBackground,
  pageShape,
  pageSizeMm,
  registrationMarks as printsRegistrationMarks,
  type LabelDocument,
  type LabelElement,
  type ResourceFile,
} from '../model/model.js';
import { barcodeModules, encodeBarcode, encodeQr } from '../core/codes/encoders.js';
import { elementRootBounds } from '../core/geometry/zones.js';
import { shapeOutline, shapePathData, shapeVertices } from '../core/geometry/shape-geometry.js';
import { pathSubpaths } from '../core/geometry/canvas-geometry.js';
import { resolveRun, runLines, storyAlign, storyLineHeight, storyRuns } from '../core/text/text-runs.js';
import { fontFace } from '../core/text/faces.js';
import { storyOf, type Bounds, type Story, type StoryRun, type TextElement } from '../model/model.js';
import { fromMicrometres, fromMillidegrees, fromPermille, fromThousandths } from '../model/units.js';
import { colourAlpha, colourHex, opaqueHex } from '../core/colour.js';
import { isPainted, type Painted } from '../core/v5-paint.js';
import type { ColorRef, Paint, Stroke } from '../model/model.js';
import { documentTexts } from '../engine/sdk-document.js';

/**
 * Builds a self-contained, physical-size SVG from an editor document, each image with its bytes as a data URL: those
 * its resource carries, else those of the page's index (story E3-20, `documentTexts`). Rejects with
 * `ResourceDataMissingError` while the document uses a resource whose bytes neither holds, as every output does.
 */
export async function exportSvg(
  document: LabelDocument,
  options: {
    templateSource?: LabelDocument;
    /** Millimetres drawn past the trim edge on every side. Absent: the page ends at the trim edge. */
    bleed?: number;
    /** Draws a text element in its box (label millimetres) instead of the plain `<text>`. Not asked for text on a path. */
    text?: (element: TextElement, box: Bounds) => string;
    /** Style sheet of the file, such as the faces its text uses. Written as is. */
    css?: string;
  } = {},
): Promise<Uint8Array> {
  const bleed = Math.max(0, options.bleed ?? 0);
  const page = {
    x: -bleed,
    y: -bleed,
    width: pageSizeMm(document).width + bleed * 2,
    height: pageSizeMm(document).height + bleed * 2,
  };
  const pageRect = `${bleed ? ` x="${n(page.x)}" y="${n(page.y)}"` : ''} width="${n(page.width)}" height="${n(page.height)}"`;
  const text = await documentTexts(document);
  const resources = new Map(
    document.resources.flatMap((resource) => {
      const dataBase64 = text(resource);
      return typeof dataBase64 !== 'string' ? [] : [[resource.sha256, { ...resource, dataBase64 }] as const];
    }),
  );
  const sourceById = new Map(
    (options.templateSource ? activePage(options.templateSource).elements : []).map((element) => [element.id, element]),
  );
  // The list is the paint order (story E3-09).
  const visible = activePage(document).elements.filter(
    (element): element is Exclude<LabelElement, { type: 'group' }> =>
      element.type !== 'group' && isEffectivelyVisible(document, element),
  );
  const fill = pageBackground(document);
  const background = fill ? `<rect data-mb="background"${pageRect} fill="${escapeXml(fill)}"/>` : '';
  const body = `${background}${visible.map((element) => renderElement(document, element, resources, sourceById.get(element.id), options.text)).join('')}${printsRegistrationMarks(document) ? registrationMarks(pageSizeMm(document).width, pageSizeMm(document).height) : ''}`;
  const clip = pageShape(document) === 'round' ? ' clip-path="url(#media-clip)"' : '';
  const defs = `${options.css ? `<style>${options.css}</style>` : ''}${
    pageShape(document) === 'round'
      ? `<clipPath id="media-clip"><rect${pageRect} rx="${n(Math.min(page.width, page.height) / 2)}"/></clipPath>`
      : ''
  }${visible.flatMap((element) => gradientDefinition(element)).join('')}${visible.flatMap((element) => patternDefinition(element)).join('')}${visible.flatMap((element) => textPathDefinition(document, element)).join('')}`;
  const svg = `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${n(page.width)}mm" height="${n(page.height)}mm" viewBox="${n(page.x)} ${n(page.y)} ${n(page.width)} ${n(page.height)}">${defs}<g${clip}>${body}</g></svg>\n`;
  return new TextEncoder().encode(svg);
}

function renderElement(
  document: LabelDocument,
  element: Exclude<LabelElement, { type: 'group' }>,
  resources: Map<string, ResourceFile>,
  source?: LabelElement,
  drawText?: (element: TextElement, box: Bounds) => string,
): string {
  const { x, y, width, height } = elementRootBounds(document, element);
  const transform = `transform="rotate(${n(fromMillidegrees(element.transform.rotation))} ${n(x + width / 2)} ${n(y + height / 2)})" opacity="${n(opacity(document, element))}"`;
  const stroke = isPainted(element) ? strokeAttributes(element.stroke) : '';
  const fill = isPainted(element) && element.fill ? fillAttributes(element, element.fill) : 'fill="none"';
  const shape = (content: string, extra = '') => `<g ${transform} ${extra}>${content}</g>`;
  if (element.type === 'rectangle')
    return shape(
      `<rect x="${n(x)}" y="${n(y)}" width="${n(width)}" height="${n(height)}" rx="${n(Math.max(0, Math.min(Math.min(width, height) / 2, fromMicrometres(element.cornerRadius ?? 0))))}" ${fill} ${stroke}/>`,
    );
  if (element.type === 'ellipse')
    return shape(
      `<ellipse cx="${n(x + width / 2)}" cy="${n(y + height / 2)}" rx="${n(width / 2)}" ry="${n(height / 2)}" ${fill} ${stroke}/>`,
    );
  if (element.type === 'line')
    return shape(
      `<line x1="${n(x)}" y1="${n(y + height / 2)}" x2="${n(x + width)}" y2="${n(y + height / 2)}" fill="none" ${stroke}/>`,
    );
  if (element.type === 'triangle')
    return shape(
      `<polygon points="${n(x + width / 2)},${n(y)} ${n(x + width)},${n(y + height)} ${n(x)},${n(y + height)}" ${fill} ${stroke}/>`,
    );
  if (element.type === 'polygon' || element.type === 'star') {
    const outline = shapeOutline(element);
    if ((outline.rounded ?? 0) > 0)
      return shape(
        `<path d="${shapePathData(outline, width, height)}" ${fill} ${stroke}/>`,
        `data-mb="${element.type}"`,
      );
    const points = shapeVertices(outline)
      .map(([px, py]) => `${n(x + px * width)},${n(y + py * height)}`)
      .join(' ');
    return shape(`<polygon points="${points}" ${fill} ${stroke}/>`);
  }
  if (element.type === 'path') {
    const faceFills = element.generator?.kind === 'box3d' ? element.generator.faceFills : undefined;
    const faceContent = faceFills?.length
      ? pathSubpaths(element.commands)
          .map(
            (commands, index) =>
              `<path d="${pathDataCommands(commands, x, y, width, height)}" ${faceFills[index] === undefined ? 'fill="none"' : colourAttributes('fill', faceFills[index])} ${stroke}/>`,
          )
          .join('')
      : `<path d="${pathData(element, x, y, width, height)}" ${fill} fill-rule="${element.fillRule ?? 'nonzero'}" ${stroke}/>`;
    return shape(
      faceContent,
      `data-mb="path"${element.outlinedText ? ` data-mb-source-text="${escapeXml(element.outlinedText.text)}"` : ''}${element.generator ? ` data-mb-generator="${escapeXml(element.generator.kind)}"` : ''}`,
    );
  }
  if (element.type === 'text') {
    // Designs align columns with runs of spaces; SVG collapses them unless told to keep them.
    const preserveSpaces = 'xml:space="preserve" style="white-space:pre"';
    const story = storyOf(document, element) ?? emptyStory(element);
    const textPath = element.path
      ? activePage(document).elements.find((item) => item.id === element.path!.element && item.type === 'path')
      : undefined;
    if (textPath?.type === 'path') {
      return `<text ${preserveSpaces} opacity="${n(opacity(document, element))}" ${storyAttributes(document, story)}><textPath href="#mb-text-path-${escapeXml(textPath.id)}" startOffset="${n(Math.max(0, Math.min(100, (element.path?.offset ?? 0) / 10)))}%">${runSpans(document, story, storyRuns(story))}</textPath></text>`;
    }
    if (drawText) return `<g ${transform}>${drawText(element, { x, y, width, height })}</g>`;
    const align = storyAlign(story);
    const anchor = align === 'center' ? 'middle' : align === 'right' ? 'end' : 'start';
    const tx = align === 'center' ? x + width / 2 : align === 'right' ? x + width : x;
    // A line is as tall as its largest run, as the printer lays it out.
    const lines = runLines(story);
    const sizes = lines.map((line) =>
      fromMicrometres(Math.max(...(line.length ? line : [{ text: '' }]).map((run) => resolveRun(story, run).size))),
    );
    const pitch = (size: number) => size * storyLineHeight(story);
    const below = sizes.slice(1).reduce((sum, size) => sum + pitch(size), 0);
    const startY =
      element.verticalAlign === 'bottom'
        ? y + height - below
        : element.verticalAlign === 'middle'
          ? y + height / 2 - below / 2
          : y + sizes[0];
    const tspans = lines
      .map(
        (line, index) =>
          `<tspan x="${n(tx)}" dy="${index ? n(pitch(sizes[index])) : '0'}">${runSpans(document, story, line)}</tspan>`,
      )
      .join('');
    return `<text ${transform} ${preserveSpaces} x="${n(tx)}" y="${n(startY)}" text-anchor="${anchor}" ${storyAttributes(document, story)}>${tspans}</text>`;
  }
  if (element.type === 'image' || element.type === 'svg') {
    const resource = resources.get(element.resource);
    if (!resource) return '';
    return `<image ${transform} x="${n(x)}" y="${n(y)}" width="${n(width)}" height="${n(height)}" preserveAspectRatio="${element.type === 'image' && element.fit === 'stretch' ? 'none' : element.type === 'image' && element.fit === 'cover' ? 'xMidYMid slice' : 'xMidYMid meet'}"${element.type === 'image' && element.rasterHint?.invert ? ' style="filter:invert(1)"' : ''} href="data:${resource.mediaType};base64,${resource.dataBase64}" xlink:href="data:${resource.mediaType};base64,${resource.dataBase64}"/>`;
  }
  if (element.type === 'qr-code') {
    const matrix = encodeQr(element.data, element.errorCorrection);
    const quiet = Math.max(0, Math.round(element.quietZone ?? DEFAULT_QR_QUIET_ZONE));
    const side = matrix.size + quiet * 2;
    const module = Math.min(width, height) / side;
    const ox = x + (width - module * side) / 2 + quiet * module;
    const oy = y + (height - module * side) / 2 + quiet * module;
    const path = matrix.data
      .map((dark, index) =>
        dark
          ? `M${n(ox + (index % matrix.size) * module)} ${n(oy + Math.floor(index / matrix.size) * module)}h${n(module)}v${n(module)}h-${n(module)}z`
          : '',
      )
      .join('');
    const fit = element.fitToBox ? ' data-mb-fit-to-box="true"' : '';
    return `<g ${transform} data-mb="qr" data-mb-data="${escapeXml(element.data)}"${templateAttribute(source)} data-mb-error-correction="${element.errorCorrection}" data-mb-quiet-zone="${quiet}"${fit}><path d="${path}" fill="${escapeXml(element.color ?? 'black')}"/></g>`;
  }
  if (element.type === 'barcode') {
    const encoded = encodeBarcode(element.data, element.symbology);
    const textHeight = element.humanReadable ? Math.min(height * 0.25, 4) : 0;
    const barHeight = height - textHeight;
    // The modules share the box's width, as the engine's scene draws a barcode at its box size (story E4-08): each bar
    // runs from the edge of its first module to the edge after its last, both measured from the box's side.
    const modules = barcodeModules(element.data, element.symbology);
    const edge = (module: number) => n(x + (width * module) / modules.length);
    let path = '';
    for (let start = 0, end = 0; start < modules.length; start = end) {
      while (end < modules.length && modules[end] === modules[start]) end += 1;
      if (modules[start]) path += `M${edge(start)} ${n(y)}H${edge(end)}V${n(y + barHeight)}H${edge(start)}z`;
    }
    const label = element.humanReadable
      ? `<text x="${n(x + width / 2)}" y="${n(y + height - 0.4)}" text-anchor="middle" font-family="sans-serif" font-size="${n(Math.max(1, textHeight * 0.7))}" fill="${escapeXml(element.color ?? 'black')}">${escapeXml(encoded.text)}</text>`
      : '';
    // The SVG keeps the v4 names, `qr` above and `upca` here, which earlier exports hold and imports.ts reads.
    const symbology = element.symbology === 'upc-a' ? 'upca' : element.symbology;
    return `<g ${transform} data-mb="barcode" data-mb-data="${escapeXml(element.data)}"${templateAttribute(source)} data-mb-symbology="${symbology}" data-mb-human-readable="${element.humanReadable}"><path d="${path}" fill="${escapeXml(element.color ?? 'black')}"/>${label}</g>`;
  }
  return '';
}

/** A frame whose story is missing shows no text. */
const emptyStory = (element: TextElement): Story => ({
  id: element.story,
  defaults: { font: '', size: 4000 },
  text: '',
});
/** A colour as SVG paint, black when unset. */
const textFill = (colour: Story['defaults']['color']) => (colour === undefined ? 'black' : colourHex(colour));
/** The story's character settings as the attributes of its `<text>`. */
function storyAttributes(document: LabelDocument, story: Story): string {
  const face = fontFace(document.fonts, story.defaults.font);
  const style = resolveRun(story, {});
  return `font-family="${escapeXml(face.family)}" font-size="${n(fromMicrometres(style.size))}" font-weight="${n(face.weight)}" letter-spacing="${n(fromMicrometres(style.letterSpacing))}"${style.italic ? ' font-style="italic"' : ''}${style.underline ? ' text-decoration="underline"' : ''} fill="${escapeXml(textFill(style.color))}"`;
}
/** Each run as a span that names only what differs from its story's defaults. */
function runSpans(document: LabelDocument, story: Story, runs: StoryRun[]): string {
  return runs
    .map((run) => {
      if (Object.keys(run).length === 1) return escapeXml(run.text);
      const style = resolveRun(story, run);
      const face = fontFace(document.fonts, style.font);
      const attributes = [
        run.font !== undefined ? `font-family="${escapeXml(face.family)}" font-weight="${n(face.weight)}"` : '',
        run.size !== undefined ? `font-size="${n(fromMicrometres(style.size))}"` : '',
        run.color !== undefined ? `fill="${escapeXml(textFill(style.color))}"` : '',
        run.italic !== undefined ? `font-style="${style.italic ? 'italic' : 'normal'}"` : '',
        run.underline !== undefined ? `text-decoration="${style.underline ? 'underline' : 'none'}"` : '',
        run.letterSpacing !== undefined ? `letter-spacing="${n(fromMicrometres(style.letterSpacing))}"` : '',
      ].filter(Boolean);
      return `<tspan ${attributes.join(' ')}>${escapeXml(run.text)}</tspan>`;
    })
    .join('');
}
function n(value: number): string {
  return Number.isFinite(value) ? String(Math.round(value * 1000) / 1000) : '0';
}
function registrationMarks(width: number, height: number): string {
  const size = Math.min(width, height) * 0.04;
  const stroke = Math.max(0.1, size / 12);
  return `<g data-mb="registration-marks" fill="none" stroke="black" stroke-width="${n(stroke)}"><path d="M0 ${n(size)}V0H${n(size)}M${n(width - size)} 0H${n(width)}V${n(size)}M0 ${n(height - size)}V${n(height)}H${n(size)}M${n(width - size)} ${n(height)}H${n(width)}V${n(height - size)}"/></g>`;
}
function escapeXml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[character]!,
  );
}
/** The data of a code as its template holds it, `{{` expressions unmerged. */
function templateAttribute(source: LabelElement | undefined): string {
  const value = source && (source.type === 'barcode' || source.type === 'qr-code' ? source.data : '');
  return value?.includes('{{') ? ` data-mb-template="${escapeXml(value)}"` : '';
}
function dashArray(dash: 'solid' | 'dashed' | 'dotted' | undefined): string {
  return dash === 'dashed' ? '3 2' : dash === 'dotted' ? '0.6 1.4' : 'none';
}
/**
 * The element's opacity as a fraction from 0 to 1, its own times its groups' as the print multiplies them (story E4-49,
 * `effectiveOpacity`); the model holds permille (story E3-10).
 */
const opacity = (document: LabelDocument, element: LabelElement) => fromPermille(effectiveOpacity(document, element));
function gradientId(element: LabelElement): string {
  return `mb-gradient-${element.id.replace(/[^A-Za-z0-9_-]/g, '-')}`;
}
function patternId(element: LabelElement): string {
  return `mb-pattern-${element.id.replace(/[^A-Za-z0-9_-]/g, '-')}`;
}
function textPathDefinition(document: LabelDocument, element: LabelElement): string {
  if (element.type !== 'text' || !element.path) return '';
  const target = element.path.element;
  const path = activePage(document).elements.find((item) => item.id === target && item.type === 'path');
  if (!path || path.type !== 'path') return '';
  const bounds = elementRootBounds(document, path);
  return `<path id="mb-text-path-${escapeXml(path.id)}" d="${pathData(path, bounds.x, bounds.y, bounds.width, bounds.height)}" fill="none" transform="rotate(${n(fromMillidegrees(path.transform.rotation))} ${n(bounds.x + bounds.width / 2)} ${n(bounds.y + bounds.height / 2)})"/>`;
}
/** A colour as SVG attributes: the colour, and its alpha as the attribute's opacity when it has one. */
function colourAttributes(attribute: 'fill' | 'stroke' | 'stop', colour: ColorRef): string {
  const alpha = colourAlpha(colour);
  const name = attribute === 'stop' ? 'stop-color' : attribute;
  return `${name}="${opaqueHex(colour)}"${alpha < 1 ? ` ${attribute === 'stop' ? 'stop' : attribute}-opacity="${n(alpha)}"` : ''}`;
}
/** The colour a stroke's paint draws a line in: a solid's, a gradient's first stop's, a pattern's foreground. */
function strokeColour(paint: Paint): ColorRef {
  return paint.type === 'solid'
    ? paint.color
    : paint.type === 'pattern'
      ? paint.foreground
      : (paint.stops[0]?.color ?? '#000000');
}
function strokeAttributes(stroke: Stroke | undefined): string {
  if (!stroke) return 'stroke="none"';
  return `${colourAttributes('stroke', strokeColour(stroke.paint))} stroke-width="${n(fromMicrometres(stroke.width))}" stroke-dasharray="${dashArray(stroke.dash)}" stroke-linecap="${stroke.cap ?? 'butt'}" stroke-linejoin="${stroke.join ?? 'miter'}"`;
}
function fillAttributes(element: LabelElement, fill: Paint): string {
  if (fill.type === 'pattern') return `fill="url(#${patternId(element)})"`;
  if (fill.type === 'solid') return colourAttributes('fill', fill.color);
  return fill.stops.length >= 2
    ? `fill="url(#${gradientId(element)})"`
    : colourAttributes('fill', fill.stops[0]?.color ?? '#000000');
}
function gradientDefinition(element: LabelElement): string {
  const fill = isPainted(element) ? element.fill : undefined;
  if (!fill || (fill.type !== 'linear' && fill.type !== 'radial') || fill.stops.length < 2) return '';
  const stops = fill.stops
    .map(
      (stop) =>
        `<stop offset="${n(Math.max(0, Math.min(1000, stop.offset)) / 10)}%" ${colourAttributes('stop', stop.color)}/>`,
    )
    .join('');
  return fill.type === 'radial'
    ? `<radialGradient id="${gradientId(element)}" cx="50%" cy="50%" r="50%">${stops}</radialGradient>`
    : `<linearGradient id="${gradientId(element)}" x1="0%" y1="0%" x2="100%" y2="0%" gradientTransform="rotate(${n(fromMillidegrees(fill.angle ?? 0))} .5 .5)">${stops}</linearGradient>`;
}
function patternDefinition(element: LabelElement): string {
  const pattern = isPainted(element) ? (element as Painted).fill : undefined;
  if (!pattern || pattern.type !== 'pattern') return '';
  const scale = Math.max(0.5, Math.min(20, fromThousandths(pattern.scale ?? 1000)));
  const dots = colourAttributes('fill', pattern.foreground);
  const lines = colourAttributes('stroke', pattern.foreground);
  const background = colourAttributes('fill', pattern.background);
  const content =
    pattern.pattern === 'dots'
      ? `<rect width="${n(scale)}" height="${n(scale)}" ${background}/><circle cx="${n(scale / 2)}" cy="${n(scale / 2)}" r="${n(scale * 0.12)}" ${dots}/>`
      : pattern.pattern === 'diagonal'
        ? `<rect width="${n(scale)}" height="${n(scale)}" ${background}/><path d="M-${n(scale * 0.25)} ${n(scale * 0.25)}L${n(scale * 0.25)} -${n(scale * 0.25)}M0 ${n(scale)}L${n(scale)} 0M${n(scale * 0.75)} ${n(scale * 1.25)}L${n(scale * 1.25)} ${n(scale * 0.75)}" ${lines} stroke-width="${n(scale * 0.2)}"/>`
        : `<rect width="${n(scale)}" height="${n(scale)}" ${background}/><path d="M0 0H${n(scale)}M0 0V${n(scale)}" ${lines} stroke-width="${n(scale * 0.1)}"/>`;
  return `<pattern id="${patternId(element)}" patternUnits="userSpaceOnUse" width="${n(scale)}" height="${n(scale)}">${content}</pattern>`;
}
function pathData(
  element: Extract<LabelElement, { type: 'path' }>,
  x: number,
  y: number,
  width: number,
  height: number,
): string {
  return pathDataCommands(element.commands, x, y, width, height);
}
function pathDataCommands(
  commands: import('../model/model.js').PathCommand[],
  x: number,
  y: number,
  width: number,
  height: number,
): string {
  return commands
    .map((command) => {
      const v = command.values;
      if (command.kind === 'Z') return 'Z';
      const values = v.map((value, index) => `${n((index % 2 ? y : x) + value * (index % 2 ? height : width))}`);
      return `${command.kind}${values.join(' ')}`;
    })
    .join(' ');
}
