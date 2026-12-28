import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import type { OutlineFont } from '../../src/core/text/text-outline.js';
import type { TextElement } from '../../src/model/model.js';

const base64 = readFileSync('assets/fonts/inter-400.ttf').toString('base64');
/** A document font with the bytes of its file. */
const font: OutlineFont = { id: 'font', dataBase64: base64 };
const text: TextElement = {
  id: 'text',
  name: 'Label',
  type: 'text',
  text: 'ABC',
  fontFamily: 'Inter',
  fontSize: 4,
  fontWeight: 400,
  fontResourceId: 'font',
  horizontalAlign: 'left',
  verticalAlign: 'top',
  overflow: 'clip',
  transform: { x: 1_000, y: 2_000, width: 20_000, height: 8_000, rotation: 0 },
  visible: true,
  locked: false,
};

describe('text outlines', () => {
  let outlineTextElement: typeof import('../../src/core/text/text-outline.js').outlineTextElement;
  beforeAll(async () => {
    (globalThis as unknown as { self: unknown }).self = globalThis;
    ({ outlineTextElement } = await import('../../src/core/text/text-outline.js'));
  });
  it('converts embedded glyphs into normalized editable paths', () => {
    const path = outlineTextElement(text, font);
    expect(path.type).toBe('path');
    expect(path.sourceText).toBe('ABC');
    expect(path.sourceFontResourceId).toBe('font');
    expect(path.commands.length).toBeGreaterThan(3);
    expect(path.commands.flatMap((command) => command.values).every((value) => value >= 0 && value <= 1)).toBe(true);
  });
});
