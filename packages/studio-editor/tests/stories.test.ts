// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import {
  addElement,
  addElements,
  duplicateElements,
  editStory,
  removeElements,
  replaceElement,
  setStoryText,
} from '../src/core/commands.js';
import { copyElements, pasteElements } from '../src/core/clipboard.js';
import { DocumentHistory } from '../src/core/history.js';
import { FontTable } from '../src/core/text/faces.js';
import { clipboardRuns, newText, pastedRuns, printedFont, storyFontIds } from '../src/core/text/stories.js';
import { boxStyle } from '../src/core/text/text-runs.js';
import { emptyCarry } from '../src/core/v5-carry.js';
import {
  activePage,
  defaultDocument,
  storyOf,
  type Font,
  type LabelDocument,
  type PathElement,
  type TextElement,
} from '../src/model/model.js';
import { transformFromMm } from '../src/model/units.js';
import { toSdkDocument } from '../src/index.js';
import { withElements } from './helpers/text.js';
import { parseV5Document, serializeV5Document } from '../src/formats/v5-file.js';

const base = (id: string) => ({
  id,
  name: id,
  transform: transformFromMm({ x: 1, y: 1, width: 30, height: 7, rotation: 0 }),
  visible: true,
  locked: false,
});
const inter: Font = { id: 'inter', family: 'Inter', weight: 400, style: 'normal', source: { resource: 'sha-inter' } };
/** A document with the text frame `text`, its story and the font of the built-in face it names. */
function labelWithText(): LabelDocument {
  const document = defaultDocument('2026-12-28T00:00:00Z');
  const text = newText(document.fonts, base('text'), { text: 'Jam' });
  return addElement(text.frame, { stories: [text.story], fonts: text.fonts }).apply(document);
}

describe('new text', () => {
  it('is a frame that shows a story of its own id, in the editor sans-serif, with the line height v6 gives new text', () => {
    const text = newText([], base('t'));
    expect(text.frame).toEqual({ ...base('t'), type: 'text', story: 't', verticalAlign: 'top', overflow: 'word-wrap' });
    expect(text.story).toEqual({
      id: 't',
      defaults: { font: 'bitmap-8x8:sans-serif:400', size: 4000, align: 'left', lineHeight: 1200 },
      text: 'Text',
    });
    expect(text.fonts).toEqual([
      {
        id: 'bitmap-8x8:sans-serif:400',
        family: 'sans-serif',
        weight: 400,
        style: 'normal',
        source: { builtin: 'bitmap-8x8' },
      },
    ]);
    // A document that has the font already gains none.
    expect(newText(text.fonts, base('u')).fonts).toEqual([]);
  });

  it('is written to the v5 file as the editor wrote new text before story E3-12', () => {
    const sdk = JSON.parse(JSON.stringify(toSdkDocument(labelWithText(), emptyCarry())));
    expect(sdk.elements[0]).toMatchObject({
      type: 'text',
      text: 'Jam',
      fontResource: null,
      fontSize: 4000,
      lineHeightPermille: 1200,
    });
    const state = sdk.extensions['makersbrain.editor:state'] as { elements: Record<string, unknown>; fonts?: unknown };
    expect(state.elements.text).toMatchObject({ fontFamily: 'sans-serif', fontWeight: 400 });
    expect(state.elements.text).not.toHaveProperty('lineHeight');
    // The font of the built-in face is no font of the editor state.
    expect(state.fonts ?? []).toEqual([]);
  });
});

describe('a story goes with its frame', () => {
  it('through delete and undo', () => {
    const history = new DocumentHistory(labelWithText());
    const before = history.document;
    history.execute(removeElements(['text']));
    expect(activePage(history.document).elements).toEqual([]);
    expect(history.document.stories).toEqual([]);
    // No story names the font of the built-in face any more.
    expect(history.document.fonts).toEqual([]);
    history.undo();
    expect(history.document).toEqual(before);
  });

  it('through duplicate, which gives the copy a story of its own', () => {
    const document = labelWithText();
    const copied = duplicateElements(['text']).apply(document);
    const copy = activePage(copied).elements[1] as TextElement;
    expect(copy.story).toBe(copy.id);
    expect(copy.story).not.toBe('text');
    expect(storyOf(copied, copy)).toEqual({ ...document.stories[0], id: copy.id });
    // Editing the copy leaves the source's story as it was.
    const edited = setStoryText(copy.id, 'Honey').apply(copied);
    expect(edited.stories.map((story) => story.text)).toEqual(['Jam', 'Honey']);
  });

  it('through copy and paste into another document, with the fonts the story names', () => {
    const source = labelWithText();
    source.fonts.push(inter);
    const styled = editStory('text', (story) => boxStyle(story, { font: 'inter' })).apply(source);
    expect(styled.fonts.map((font) => font.id)).toEqual(['inter']);
    expect(copyElements(styled, ['text'])).toBe(1);
    const pasted = pasteElements();
    const target = addElements(pasted.elements, pasted).apply(defaultDocument());
    const frame = activePage(target).elements[0] as TextElement;
    expect(frame.story).toBe(frame.id);
    expect(storyOf(target, frame)).toMatchObject({ text: 'Jam', defaults: { font: 'inter' } });
    expect(target.fonts).toEqual([inter]);
    // Pasted twice, each copy has its own story; the font is added once.
    const again = pasteElements();
    const twice = addElements(again.elements, again).apply(target);
    expect(twice.stories.map((story) => story.id)).toEqual([frame.id, again.elements[0].id]);
    expect(twice.fonts).toEqual([inter]);
  });

  it('through convert to outlines, which replaces the frame and drops the story', () => {
    const document = labelWithText();
    const converted = replaceElement('text', {
      ...base('text'),
      type: 'path',
      commands: [
        { kind: 'M', values: [0, 0] },
        { kind: 'L', values: [1, 1] },
      ],
    }).apply(document);
    expect(converted.stories).toEqual([]);
    expect(converted.fonts).toEqual([]);
  });

  it('while moving many frames copies no story', () => {
    const history = new DocumentHistory(labelWithText());
    const stories = history.document.stories;
    history.execute(duplicateElements(['text']));
    const duplicated = history.document.stories;
    expect(duplicated).not.toBe(stories);
    history.execute(setStoryText('text', 'Jam!'));
    history.execute(removeElements([]));
    expect(history.document.stories[0].text).toBe('Jam!');
  });
});

describe('the fonts a story prints in', () => {
  it('match a font with a file of the family, weight and style of a font of the built-in face, as before E3-12', () => {
    const italic: Font = { ...inter, id: 'inter-italic', style: 'italic' };
    const table = new FontTable([inter, italic]);
    const family = table.builtin('Inter', 400);
    expect(printedFont(table.fonts, family, false)).toBe(inter);
    expect(printedFont(table.fonts, family, true)).toBe(italic);
    expect(printedFont(table.fonts, table.builtin('Inter', 700), false)).toBeUndefined();
    expect(printedFont(table.fonts, inter, true)).toBe(inter);
    const story = {
      id: 's',
      defaults: { font: family.id, size: 4000 },
      text: 'ab',
      runs: [{ text: 'a' }, { text: 'b', italic: true }],
    };
    expect([...storyFontIds(table.fonts, story)].sort()).toEqual([family.id, 'inter', 'inter-italic']);
  });
});

describe('the clipboard of text runs', () => {
  it('holds the runs as before E3-12, and pastes them as a story holds them', () => {
    const table = new FontTable([inter]);
    const sans = table.builtin('sans-serif', 700);
    const runs = clipboardRuns(
      [
        { text: 'A', font: 'inter', size: 4000, italic: false, underline: false, letterSpacing: 0 },
        { text: 'b', font: sans.id, size: 2500, italic: true, underline: true, letterSpacing: 120, color: '#c0392b' },
      ],
      table.fonts,
    );
    expect(JSON.stringify(runs)).toBe(
      JSON.stringify([
        {
          text: 'A',
          fontFamily: 'Inter',
          fontWeight: 400,
          fontSize: 4,
          fontStyle: 'normal',
          underline: false,
          letterSpacing: 0,
          fontResourceId: 'inter',
        },
        {
          text: 'b',
          fontFamily: 'sans-serif',
          fontWeight: 700,
          fontSize: 2.5,
          fontStyle: 'italic',
          underline: true,
          letterSpacing: 0.12,
          color: '#c0392b',
        },
      ]),
    );
    // Into a label without Inter: the face by family and weight, a font of the built-in face the label gains.
    const target = new FontTable([]);
    expect(pastedRuns(runs, target)).toEqual([
      {
        text: 'A',
        font: 'bitmap-8x8:inter:400',
        size: 4000,
        italic: false,
        underline: false,
        letterSpacing: 0,
      },
      {
        text: 'b',
        font: 'bitmap-8x8:sans-serif:700',
        size: 2500,
        color: '#c0392b',
        italic: true,
        underline: true,
        letterSpacing: 120,
      },
    ]);
    expect(target.added.map((font) => font.id)).toEqual(['bitmap-8x8:inter:400', 'bitmap-8x8:sans-serif:700']);
    // Back into the label that has it: the font by id.
    expect(pastedRuns(runs, new FontTable([inter]))[0].font).toBe('inter');
  });
});

describe('text read from a v5 file', () => {
  /** A v4 text element as the editor held it before E3-12. */
  const v4 = {
    ...base('t'),
    type: 'text' as const,
    text: 'Navy',
    fontFamily: 'sans-serif',
    fontSize: 3.1234,
    fontWeight: 400,
    horizontalAlign: 'center' as const,
    verticalAlign: 'middle' as const,
    overflow: 'clip' as const,
    color: 'navy',
    letterSpacing: 0.1234,
    lineHeight: 1.25,
  };

  it('holds micrometres, permille and hex, and saves the fields the file held while they are unchanged', async () => {
    const file = JSON.parse(await serializeV5Document(withElements(defaultDocument(), [v4]), emptyCarry()));
    // A letter spacing finer than a micrometre, as the editor state of a file saved before E3-12 can hold it.
    file.extensions['makersbrain.editor:state'].elements.t.letterSpacing = 0.1234;
    const text = JSON.stringify(file);
    const carry = emptyCarry();
    const read = parseV5Document(text, carry);
    expect(read.stories[0]).toEqual({
      id: 't',
      defaults: {
        font: 'bitmap-8x8:sans-serif:400',
        size: 3123,
        color: '#000080',
        align: 'center',
        lineHeight: 1250,
        letterSpacing: 123,
      },
      text: 'Navy',
    });
    const state = (saved: string) => JSON.parse(saved).extensions['makersbrain.editor:state'].elements.t;
    expect(state(await serializeV5Document(read, carry))).toMatchObject({ letterSpacing: 0.1234, lineHeight: 1.25 });
    // Changed, a field is written from the story; the others keep the file's.
    const recoloured = editStory('t', (story) => boxStyle(story, { color: '#ff0000' })).apply(read);
    expect(state(await serializeV5Document(recoloured, carry))).toMatchObject({ letterSpacing: 0.1234 });
    const spaced = editStory('t', (story) => boxStyle(story, { letterSpacing: 200 })).apply(read);
    expect(state(await serializeV5Document(spaced, carry))).toMatchObject({ letterSpacing: 0.2, lineHeight: 1.25 });
  });

  it("keeps a run's CSS colour when another field of the run changes", async () => {
    const runs = [
      { text: 'Na', color: '#0000ff', fontSize: 2 },
      { text: 'vy', fontSize: 2 },
    ];
    const file = JSON.parse(
      await serializeV5Document(withElements(defaultDocument(), [{ ...v4, runs }]), emptyCarry()),
    );
    const saved = file.extensions['makersbrain.editor:state'].elements.t;
    saved.runs[0].color = 'rgb(0, 0, 255)';
    const carry = emptyCarry();
    const read = parseV5Document(JSON.stringify(file), carry);
    const state = async (document: LabelDocument) =>
      JSON.parse(await serializeV5Document(document, carry)).extensions['makersbrain.editor:state'].elements.t;
    expect((await state(read)).runs[0]).toEqual({ text: 'Na', fontSize: 2, color: 'rgb(0, 0, 255)' });
    // The first run's size changes: its colour keeps the file's text, and the other run is written as before.
    const resized = editStory('t', (story) => ({
      ...story,
      runs: story.runs!.map((run, index) => (index === 0 ? { ...run, size: 3000 } : run)),
    })).apply(read);
    expect((await state(resized)).runs).toEqual([
      { text: 'Na', fontSize: 3, color: 'rgb(0, 0, 255)' },
      { text: 'vy', fontSize: 2 },
    ]);
    // Its colour changes: the new colour is written as hex.
    const recoloured = editStory('t', (story) => ({
      ...story,
      runs: story.runs!.map((run, index) => (index === 0 ? { ...run, color: '#ff0000' } : run)),
    })).apply(read);
    expect((await state(recoloured)).runs[0]).toEqual({ text: 'Na', fontSize: 2, color: '#ff0000' });
  });

  it('sets text along a path by the path element and the offset in permille', async () => {
    const path: PathElement = {
      ...base('curve'),
      type: 'path',
      commands: [
        { kind: 'M', values: [0, 0] },
        { kind: 'L', values: [1, 1] },
      ],
    };
    const document = withElements(defaultDocument(), [path, { ...v4, textPathId: 'curve', textPathOffset: 12.5 }]);
    expect(activePage(document).elements[1]).toMatchObject({ path: { element: 'curve', offset: 125 } });
    const carry = emptyCarry();
    const text = await serializeV5Document(document, carry);
    expect(JSON.parse(text).extensions['makersbrain.editor:state'].elements.t).toMatchObject({
      textPathId: 'curve',
      textPathOffset: 12.5,
    });
  });
});
