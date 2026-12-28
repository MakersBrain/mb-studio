// SPDX-License-Identifier: AGPL-3.0-or-later
import type { LabelElement, PathCommand } from '../model/model.js';
import type { V5Resource } from '../core/v5-resources.js';
import { shapePathData, shapeVertices } from '../core/geometry/shape-geometry.js';
import { pathSubpaths } from '../core/geometry/canvas-geometry.js';
import { fromMicrometres, fromPermille } from '../model/units.js';
import { sha256Hex } from '../core/sha256.js';
import { v4PrintsAsSvg, type V4Painted, type V4Path, type V4Shape } from '../core/v5-paint.js';

/** A shape or path in the v4 form the v5 writer draws (story E3-11, `toV4Painted`). */
export type ThermalElement = V4Painted;

/**
 * Elements the printer SDK receives as an SVG drawing: shapes it has no native element for, native
 * shapes using paint it cannot draw (gradients, patterns, dashes, rounded corners or line ends),
 * and a line or unfilled shape without an outline, which v5 refuses (story E3-11). Plain shapes
 * stay native so they print exactly as before. It reads the v4 form.
 */
export function printsAsSvg(element: ThermalElement): boolean {
  return v4PrintsAsSvg(element);
}

/**
 * The drawing the SDK prints for `element`, in its v4 form (story E3-11): its CSS colours and millimetres as the file
 * held them while unedited (`toV4Painted`). `box` is its size in millimetres and its opacity as a fraction, by default
 * the element's own; the v5 writer passes the v4 units of its carry (`v4Units`, story E3-10), so a size or opacity the
 * model rounded draws as it was read.
 */
export function thermalSvgResource(
  element: ThermalElement,
  box: { width: number; height: number; opacity: number; scale?: number } = {
    width: fromMicrometres(element.transform.width),
    height: fromMicrometres(element.transform.height),
    opacity: fromPermille(element.opacity ?? 1000),
  },
): V5Resource & { dataBase64: string } {
  const { width, height } = box;
  const fill = element.filled
    ? element.fillPattern
      ? `url(#pattern-${element.id})`
      : element.fillGradient && element.fillGradient.stops.length >= 2
        ? `url(#gradient-${element.id})`
        : escapeXml(element.fillColor ?? 'black')
    : 'none';
  const stroke = escapeXml(element.strokeColor ?? 'black');
  const strokeWidth = Math.max(0, element.strokeWidth);
  const style = `fill="${fill}" stroke="${stroke}" stroke-width="${n(strokeWidth)}" stroke-dasharray="${dash(element.strokeDash)}" stroke-linecap="${element.strokeCap ?? 'butt'}" stroke-linejoin="${element.strokeJoin ?? 'miter'}" opacity="${n(Math.max(0, Math.min(1, box.opacity)))}"`;
  const faceFills =
    element.type === 'path' && element.generator?.kind === 'box3d' ? element.generator.faceFills : undefined;
  // Native SDK shapes keep their outline inside the box; so do these.
  const inset = strokeWidth / 2;
  const content =
    element.type === 'rectangle'
      ? `<rect x="${n(inset)}" y="${n(inset)}" width="${n(Math.max(0, width - strokeWidth))}" height="${n(Math.max(0, height - strokeWidth))}" rx="${n(Math.max(0, Math.min(Math.min(width, height) / 2, element.cornerRadius ?? 0)))}" ${style}/>`
      : element.type === 'ellipse'
        ? `<ellipse cx="${n(width / 2)}" cy="${n(height / 2)}" rx="${n(Math.max(0, width / 2 - inset))}" ry="${n(Math.max(0, height / 2 - inset))}" ${style}/>`
        : element.type === 'line'
          ? `<line x1="0" y1="${n(height / 2)}" x2="${n(width)}" y2="${n(height / 2)}" ${style.replace(/^fill="[^"]*"/, 'fill="none"')}/>`
          : element.type === 'triangle'
            ? `<polygon points="${n(width / 2)},0 ${n(width)},${n(height)} 0,${n(height)}" ${style}/>`
            : element.type === 'path'
              ? faceFills?.length
                ? pathSubpaths(element.commands)
                    .map(
                      (commands, index) =>
                        `<path d="${pathData(commands, width, height)}" fill="${escapeXml(faceFills[index] ?? 'none')}" stroke="${stroke}" stroke-width="${n(strokeWidth)}" stroke-linecap="${element.strokeCap ?? 'butt'}" stroke-linejoin="${element.strokeJoin ?? 'miter'}"/>`,
                    )
                    .join('')
                : `<path d="${pathData(element.commands, width, height)}" fill-rule="${element.fillRule ?? 'nonzero'}" ${style}/>`
              : (element.rounded ?? 0) > 0
                ? `<path d="${shapePathData(element, width, height)}" ${style}/>`
                : `<polygon points="${polygonPoints(element as V4Shape, width, height)}" ${style}/>`;
  const gradient =
    element.fillGradient && element.fillGradient.stops.length >= 2
      ? element.fillGradient.type === 'radial'
        ? `<radialGradient id="gradient-${element.id}" cx="50%" cy="50%" r="50%">${gradientStops(element.fillGradient.stops)}</radialGradient>`
        : `<linearGradient id="gradient-${element.id}" x1="0%" y1="0%" x2="100%" y2="0%" gradientTransform="rotate(${n(element.fillGradient.angle)} .5 .5)">${gradientStops(element.fillGradient.stops)}</linearGradient>`
      : '';
  const pattern = element.fillPattern ? thermalPattern(element) : '';
  const defs = `${gradient}${pattern}`;
  // The size the drawing declares, which the SDK rasterizes it at: its box's, or `box.scale` times it (`drawingScale`).
  const scale = box.scale ?? 1;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n(width)} ${n(height)}" width="${n(width * scale)}mm" height="${n(height * scale)}mm"><defs>${defs}</defs>${content}</svg>`;
  return svgResource(element, svg);
}

/** A drawing the editor generates for printing, as a resource of the v5 file it writes. */
export function svgResource(
  element: Pick<LabelElement, 'id' | 'name'>,
  svg: string,
): V5Resource & { dataBase64: string } {
  const bytes = new TextEncoder().encode(svg);
  return {
    id: `thermal-svg-${element.id}`,
    name: `${element.name}.svg`,
    mediaType: 'image/svg+xml',
    sha256: sha256Hex(bytes),
    dataBase64: base64(bytes),
  };
}

function polygonPoints(element: V4Shape, width: number, height: number): string {
  return shapeVertices(element)
    .map(([x, y]) => `${n(x * width)},${n(y * height)}`)
    .join(' ');
}

function pathData(commands: PathCommand[], width: number, height: number): string {
  return commands
    .map((command) => {
      if (command.kind === 'Z') return 'Z';
      const values = command.values.map((value, index) => n(value * (index % 2 ? height : width)));
      return `${command.kind}${values.join(' ')}`;
    })
    .join(' ');
}

function n(value: number): string {
  return Number.isFinite(value) ? String(Math.round(value * 1000) / 1000) : '0';
}
function escapeXml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[character]!,
  );
}
function dash(value: ThermalElement['strokeDash']): string {
  return value === 'dashed' ? '3 2' : value === 'dotted' ? '0.6 1.4' : 'none';
}
function gradientStops(stops: NonNullable<V4Path['fillGradient']>['stops']): string {
  return stops
    .map(
      (stop) =>
        `<stop offset="${n(Math.max(0, Math.min(1, stop.offset)) * 100)}%" stop-color="${escapeXml(stop.color)}" stop-opacity="${n(Math.max(0, Math.min(1, stop.opacity ?? 1)))}"/>`,
    )
    .join('');
}
function thermalPattern(element: ThermalElement): string {
  const pattern = element.fillPattern!;
  const scale = Math.max(0.5, Math.min(20, pattern.scale));
  const foreground = escapeXml(pattern.foreground);
  const background = escapeXml(pattern.background);
  const content =
    pattern.type === 'dots'
      ? `<rect width="${n(scale)}" height="${n(scale)}" fill="${background}"/><circle cx="${n(scale / 2)}" cy="${n(scale / 2)}" r="${n(scale * 0.12)}" fill="${foreground}"/>`
      : pattern.type === 'diagonal'
        ? `<rect width="${n(scale)}" height="${n(scale)}" fill="${background}"/><path d="M0 ${n(scale)}L${n(scale)} 0" stroke="${foreground}" stroke-width="${n(scale * 0.2)}"/>`
        : `<rect width="${n(scale)}" height="${n(scale)}" fill="${background}"/><path d="M0 0H${n(scale)}M0 0V${n(scale)}" stroke="${foreground}" stroke-width="${n(scale * 0.1)}"/>`;
  return `<pattern id="pattern-${element.id}" patternUnits="userSpaceOnUse" width="${n(scale)}" height="${n(scale)}">${content}</pattern>`;
}
function base64(bytes: Uint8Array): string {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  return btoa(binary);
}
