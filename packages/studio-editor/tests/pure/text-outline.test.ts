import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import type { OutlineFont } from '../../src/core/text/text-outline.js';
import type { Story, TextElement } from '../../src/model/model.js';

/** A document font with the bytes of its file. */
const font: OutlineFont = { id: 'font', bytes: new Uint8Array(readFileSync('assets/fonts/inter-400.ttf')) };
const story: Story = { id: 'text', defaults: { font: 'font', size: 4000, align: 'left' }, text: 'ABC' };
const text: TextElement = {
  id: 'text',
  name: 'Label',
  type: 'text',
  story: 'text',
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
    const path = outlineTextElement(text, story, font);
    expect(path.type).toBe('path');
    // The text and the font it was outlined from, as v6 writes them (story E3-15).
    expect(path.outlinedText).toEqual({ text: 'ABC', font: 'font' });
    expect(path.commands.length).toBeGreaterThan(3);
    expect(path.commands.flatMap((command) => command.values).every((value) => value >= 0 && value <= 1)).toBe(true);
  });
});
