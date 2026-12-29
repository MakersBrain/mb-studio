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
import { fromMicrometres, fromMillidegrees, fromPermille } from '../model/units.js';
import { colourAlpha, colourHex, opaqueHex } from '../core/colour.js';
import {
  backgroundLayout,
  elementPaintLayout,
  layOutPaint,
  svgPaintServer,
  type PaintLayout,
  type SvgPaintServer,
} from '../core/paint-layout.js';
import { isPainted } from '../core/v5-paint.js';
import type { ColorRef, Paint } from '../model/model.js';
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
  const paints = new Map(visible.map((element) => [element, elementPaints(document, element)]));
  const backgroundPaint = pagePaint(document);
  const background = fill
    ? `<rect data-mb="background"${pageRect} fill="${escapeXml(fill)}"/>`
    : backgroundPaint
      ? `<rect data-mb="background"${pageRect} ${backgroundPaint.attributes}/>`
      : '';
  const body = `${background}${visible.map((element) => renderElement(document, element, paints.get(element)!, resources, sourceById.get(element.id), options.text)).join('')}${printsRegistrationMarks(document) ? registrationMarks(pageSizeMm(document).width, pageSizeMm(document).height) : ''}`;
  const clip = pageShape(document) === 'round' ? ' clip-path="url(#media-clip)"' : '';
  const defs = `${options.css ? `<style>${options.css}</style>` : ''}${
    pageShape(document) === 'round'
      ? `<clipPath id="media-clip"><rect${pageRect} rx="${n(Math.min(page.width, page.height) / 2)}"/></clipPath>`
      : ''
  }${backgroundPaint?.definition ?? ''}${visible.map((element) => paints.get(element)!.definitions).join('')}${visible.flatMap((element) => textPathDefinition(document, element)).join('')}`;
  const svg = `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${n(page.width)}mm" height="${n(page.height)}mm" viewBox="${n(page.x)} ${n(page.y)} ${n(page.width)} ${n(page.height)}">${defs}<g${clip}>${body}</g></svg>\n`;
  return new TextEncoder().encode(svg);
}

function renderElement(
  document: LabelDocument,
  element: Exclude<LabelElement, { type: 'group' }>,
  paints: ElementPaints,
  resources: Map<string, ResourceFile>,
  source?: LabelElement,
  drawText?: (element: TextElement, box: Bounds) => string,
): string {
  const { x, y, width, height } = elementRootBounds(document, element);
  const transform = `transform="rotate(${n(fromMillidegrees(element.transform.rotation))} ${n(x + width / 2)} ${n(y + height / 2)})" opacity="${n(opacity(document, element))}"`;
  const { stroke, fill } = paints;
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
/**
 * The id of the paint server of an element's fill (`mb-gradient-<id>`, `mb-pattern-<id>`) or outline
 * (`mb-stroke-gradient-<id>`, `mb-stroke-pattern-<id>`).
 */
function serverId(element: LabelElement, use: 'fill' | 'stroke', server: SvgPaintServer): string {
  const kind = server.kind === 'pattern' ? 'pattern' : 'gradient';
  return `mb-${use === 'stroke' ? 'stroke-' : ''}${kind}-${element.id.replace(/[^A-Za-z0-9_-]/g, '-')}`;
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
/** An element's fill and outline as SVG attributes, and the paint servers they name. */
interface ElementPaints {
  fill: string;
  stroke: string;
  definitions: string;
}
/** A paint as the value of an SVG attribute, with its paint server when it is a gradient or a pattern. */
interface ServerPaint {
  attributes: string;
  definition: string;
}
/**
 * A paint laid out as `layout` says, as every output prints it (story E4-50, decisions 17 and 18 of the E4 stories): a
 * solid as its colour, a gradient or a pattern as a paint server in `userSpaceOnUse` units, the page's millimetres,
 * named `id`. A gradient's stops are written so that renderers mix them with straight alpha (`svgStops`).
 */
function serverPaint(
  attribute: 'fill' | 'stroke',
  paint: Paint,
  layout: PaintLayout,
  id: (server: SvgPaintServer) => string,
): ServerPaint {
  const laid = layOutPaint(paint, layout);
  if (laid.type === 'solid') return { attributes: colourAttributes(attribute, laid.color), definition: '' };
  const server = svgPaintServer(laid);
  const name = id(server);
  return { attributes: `${attribute}="url(#${name})"`, definition: paintServerXml(name, server) };
}
/**
 * The fill and the outline of an element as the export writes them, each paint laid out as the scene lays it out
 * (`core/paint-layout.ts`): in the element's box on the page for every type but a path, in the box a path's geometry
 * spans for a path. The element is drawn in page millimetres, turned about its centre by its group's transform, so the
 * paint turns with it.
 */
function elementPaints(document: LabelDocument, element: Exclude<LabelElement, { type: 'group' }>): ElementPaints {
  if (!isPainted(element)) return { fill: '', stroke: '', definitions: '' };
  const bounds = elementRootBounds(document, element);
  // The page's millimetres to micrometres, to the nanometre: the root bounds are micrometres divided by 1,000.
  const micrometres = (mm: number) => Math.round(mm * 1_000_000) / 1000;
  const layout = elementPaintLayout(element, {
    x: micrometres(bounds.x),
    y: micrometres(bounds.y),
    width: micrometres(bounds.width),
    height: micrometres(bounds.height),
  });
  const fill = element.fill
    ? serverPaint('fill', element.fill, layout, (server) => serverId(element, 'fill', server))
    : { attributes: 'fill="none"', definition: '' };
  const stroke = element.stroke
    ? serverPaint('stroke', element.stroke.paint, layout, (server) => serverId(element, 'stroke', server))
    : { attributes: 'stroke="none"', definition: '' };
  return {
    fill: fill.attributes,
    stroke: element.stroke
      ? `${stroke.attributes} stroke-width="${n(fromMicrometres(element.stroke.width))}" stroke-dasharray="${dashArray(element.stroke.dash)}" stroke-linecap="${element.stroke.cap ?? 'butt'}" stroke-linejoin="${element.stroke.join ?? 'miter'}"`
      : stroke.attributes,
    definitions: fill.definition + stroke.definition,
  };
}
/** A page's background that is a gradient or a pattern, laid out in the page's bleed box as it prints. */
function pagePaint(document: LabelDocument): ServerPaint | undefined {
  const page = activePage(document);
  if (!page.background || page.background.type === 'solid') return undefined;
  return serverPaint('fill', page.background, backgroundLayout(page.size, page.bleed ?? 0), () => 'mb-background');
}
/** A paint server as SVG. */
function paintServerXml(id: string, server: SvgPaintServer): string {
  const name = escapeXml(id);
  const colour = (attribute: string, value: { colour: string; opacity: number }) =>
    `${attribute}="${escapeXml(value.colour)}"${value.opacity < 1 ? ` ${attribute}-opacity="${n(value.opacity)}"` : ''}`;
  if (server.kind === 'pattern') {
    const transform = server.transform ? ` patternTransform="${escapeXml(server.transform)}"` : '';
    return `<pattern id="${name}" patternUnits="userSpaceOnUse" x="${server.x}" y="${server.y}" width="${server.size}" height="${server.size}"${transform}><rect width="${server.size}" height="${server.size}" ${colour('fill', server.background)}/><path d="${server.marks}" ${colour('fill', server.foreground)}/></pattern>`;
  }
  const transform = server.transform ? ` gradientTransform="${escapeXml(server.transform)}"` : '';
  const stops = server.stops
    .map(
      (stop) =>
        `<stop offset="${stop.offset}" stop-color="${escapeXml(stop.colour)}"${stop.opacity < 1 ? ` stop-opacity="${n(stop.opacity)}"` : ''}/>`,
    )
    .join('');
  return server.kind === 'linearGradient'
    ? `<linearGradient id="${name}" gradientUnits="userSpaceOnUse" x1="${server.x1}" y1="${server.y1}" x2="${server.x2}" y2="${server.y2}"${transform}>${stops}</linearGradient>`
    : `<radialGradient id="${name}" gradientUnits="userSpaceOnUse" cx="${server.cx}" cy="${server.cy}" r="${server.r}"${transform}>${stops}</radialGradient>`;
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
