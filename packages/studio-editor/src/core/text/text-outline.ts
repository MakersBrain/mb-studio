// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Font } from 'opentype.js';
import type { Id, PathCommand, PathElement, Story, TextElement } from '../../model/model.js';
import { fromMicrometres } from '../../model/units.js';
import { parseFont as parseOpenType } from './opentype.js';
import { resolveRun, runLines } from './text-runs.js';
import { BLACK } from '../colour.js';
import { solidPaint } from '../paint.js';

/**
 * A document font with the bytes of its resource (`fontFile`, `core/resources.ts`), which the page's index holds
 * (story E3-20, `core/resource-data.ts`).
 */
export interface OutlineFont {
  id: Id;
  bytes: Uint8Array;
}

function parseFont(font: OutlineFont): Font {
  const { bytes } = font;
  return parseOpenType(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
}

/**
 * Converts a text frame whose story is in an embedded font to normalized editable path commands. Each styled run
 * is drawn in its own embedded face (`fontFor`) and size; a run whose face is not embedded uses
 * the story's, `font`.
 */
export function outlineTextElement(
  element: TextElement,
  story: Story,
  font: OutlineFont,
  fontFor: (id: string | undefined) => OutlineFont | undefined = () => undefined,
): PathElement {
  const parsed = new Map<string, Font>();
  const faceOf = (resource: OutlineFont) => {
    if (!parsed.has(resource.id)) parsed.set(resource.id, parseFont(resource));
    return parsed.get(resource.id)!;
  };
  const commands: PathCommand[] = [];
  const points: number[] = [];
  let baseline = 0;
  runLines(story).forEach((line) => {
    const styles = (line.length ? line : [{ text: '' }]).map((run) => resolveRun(story, run));
    baseline += fromMicrometres(Math.max(...styles.map((style) => style.size))) * 1.2;
    let cursor = 0;
    for (const run of line) {
      const style = resolveRun(story, run);
      const face = faceOf(fontFor(style.font) ?? font);
      const size = fromMicrometres(style.size);
      const spacing = fromMicrometres(style.letterSpacing);
      for (const character of run.text) {
        const glyph = face.charToGlyph(character);
        const path = glyph.getPath(cursor, baseline, size, undefined, face);
        cursor += ((glyph.advanceWidth ?? face.unitsPerEm) / face.unitsPerEm) * size + spacing;
        for (const command of path.commands) {
          if (command.type === 'M' || command.type === 'L') {
            commands.push({ kind: command.type, values: [command.x, command.y] });
            points.push(command.x, command.y);
          } else if (command.type === 'C') {
            commands.push({
              kind: 'C',
              values: [command.x1, command.y1, command.x2, command.y2, command.x, command.y],
            });
            points.push(command.x1, command.y1, command.x2, command.y2, command.x, command.y);
          } else if (command.type === 'Q') {
            commands.push({ kind: 'Q', values: [command.x1, command.y1, command.x, command.y] });
            points.push(command.x1, command.y1, command.x, command.y);
          } else if (command.type === 'Z') commands.push({ kind: 'Z', values: [] });
        }
      }
    }
  });
  if (!points.length) throw new Error('The selected text has no drawable glyph outlines.');
  const xs = points.filter((_, index) => index % 2 === 0),
    ys = points.filter((_, index) => index % 2 === 1);
  const minX = Math.min(...xs),
    minY = Math.min(...ys),
    width = Math.max(1e-9, Math.max(...xs) - minX),
    height = Math.max(1e-9, Math.max(...ys) - minY);
  return {
    id: element.id,
    name: `${element.name} outline`,
    type: 'path',
    commands: commands.map((command) => ({
      kind: command.kind,
      values: command.values.map(
        (value, index) => (index % 2 ? value - minY : value - minX) / (index % 2 ? height : width),
      ) as never,
    })) as PathCommand[],
    // Filled in black without an outline (story E3-11: a stroke 0 wide is none).
    fill: solidPaint(BLACK),
    // The text and the font it was outlined from (story E3-15: v6's `outlinedText`).
    outlinedText: { text: story.text, font: font.id },
    transform: structuredClone(element.transform),
    visible: element.visible,
    locked: element.locked,
    constraints: structuredClone(element.constraints),
  };
}
