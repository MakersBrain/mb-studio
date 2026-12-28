// SPDX-License-Identifier: AGPL-3.0-or-later
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { renderPng, validateDocument } from '@makersbrain/studio-sdk/node';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Font, LabelDocument, Resource, ResourceFile, Story, TextElement } from '../src/model/model.js';
import {
  MIXED,
  boxStyle,
  faceToggle,
  insertRuns,
  normalizeRuns,
  rangeStyle,
  replaceRange,
  sliceRuns,
  styleRange,
  withText,
} from '../src/core/text/text-runs.js';
import { FontTable } from '../src/core/text/faces.js';
import { mergeText } from '../src/core/template/materialize.js';
import { setStoryText } from '../src/core/commands.js';
import { bundledFace, withThermalFallback } from '../src/sources/fonts/bundled-fonts.js';
import {
  activePage,
  defaultDocument,
  downgradeSdkDocument,
  exportSvg,
  fromSdkDocument,
  toSdkDocument,
} from '../src/index.js';
import { emptyCarry } from '../src/core/v5-carry.js';
import { transformFromMm } from '../src/model/units.js';

/** The file of an Inter face, as a document resource. */
const file = (path: string, weight: number): ResourceFile => ({
  sha256: createHash('sha256').update(readFileSync(path)).digest('hex'),
  name: `Inter ${weight}`,
  mediaType: 'font/ttf',
  byteLength: readFileSync(path).length,
  dataBase64: readFileSync(path).toString('base64'),
});
const files = [file('assets/fonts/inter-400.ttf', 400), file('assets/fonts/inter-700.ttf', 700)];
const face = (id: string, source: Resource, weight: number): Font => ({
  id,
  family: 'Inter',
  weight,
  style: 'normal',
  source: { resource: source.sha256 },
});
const regular = face('inter-400', files[0], 400);
const bold = face('inter-700', files[1], 700);
/** A font with its bytes, as outlining takes it. */
const outline = (font: Font) => ({
  id: font.id,
  bytes: new Uint8Array(
    Buffer.from(
      files.find(({ sha256 }) => 'resource' in font.source && font.source.resource === sha256)!.dataBase64,
      'base64',
    ),
  ),
});

/** The story of the frame `text`, in Inter Regular 4 mm unless `patch` says otherwise. */
const text = (patch: Partial<Story> = {}, defaults: Partial<Story['defaults']> = {}): Story => ({
  id: 'text',
  defaults: { font: 'inter-400', size: 4000, align: 'left', lineHeight: 1200, ...defaults },
  text: 'Hello world',
  ...patch,
});
const frame: TextElement = {
  id: 'text',
  name: 'Label',
  type: 'text',
  story: 'text',
  verticalAlign: 'top',
  overflow: 'word-wrap',
  transform: transformFromMm({ x: 1, y: 2, width: 40, height: 10, rotation: 0 }),
  visible: true,
  locked: false,
};
const boldFace = { font: 'inter-700' };
/** Fonts of the built-in face, as the editor names them for text in a family the label has no file for. */
const builtins = new FontTable([regular, bold]);
const sans = builtins.builtin('sans-serif', 400);
const sansBold = builtins.builtin('sans-serif', 700);
const interBuiltin = builtins.builtin('Inter', 400);
const label = (story: Story): LabelDocument => {
  const document = defaultDocument('2026-12-20T00:00:00Z');
  document.resources = structuredClone(files);
  document.fonts = [
    regular,
    bold,
    ...[sans, sansBold, interBuiltin].filter((font) => JSON.stringify(story).includes(`"${font.id}"`)),
  ];
  activePage(document).elements = [structuredClone(frame)];
  document.stories = [story];
  return document;
};

describe('text runs', () => {
  it('keep only what differs from the box, merged and joined to the text', () => {
    const element = text({
      runs: [
        { text: 'Hel', size: 4000 },
        { text: 'lo', font: 'inter-400' },
        { text: ' wor', color: '#ff0000' },
        { text: '', underline: true },
        { text: 'ld', color: '#ff0000' },
      ],
    });
    expect(normalizeRuns(element)).toEqual([{ text: 'Hello' }, { text: ' world', color: '#ff0000' }]);
    // Nothing styled: no runs at all.
    expect(normalizeRuns(text({ runs: [{ text: 'Hello ', size: 4000 }, { text: 'world' }] }))).toBeUndefined();
    // Runs that no longer spell the text are dropped, not misapplied.
    expect(normalizeRuns(text({ runs: [{ text: 'Help', color: '#ff0000' }] }))).toBeUndefined();
  });

  it('style a selection, and report mixed settings', () => {
    const element = text();
    const runs = styleRange(element, 6, 11, boldFace);
    expect(runs).toEqual([{ text: 'Hello ' }, { text: 'world', ...boldFace }]);
    const styled = text({ runs });
    expect(rangeStyle(styled).font).toBe(MIXED);
    expect(rangeStyle(styled, 6, 11).font).toBe('inter-700');
    expect(rangeStyle(styled, 0, 5).font).toBe('inter-400');
    // A caret reports the character before it.
    expect(rangeStyle(styled, 8, 8).font).toBe('inter-700');
    // Styling back to the story's settings leaves plain text.
    expect(styleRange(styled, 0, 11, { font: 'inter-400' })).toBe(undefined);
  });

  it('styling the box makes every run forget that setting', () => {
    const styled = text({
      runs: [
        { text: 'Hello ', color: '#ff0000' },
        { text: 'world', size: 6000, color: '#0000ff' },
      ],
    });
    const story = boxStyle(styled, { color: '#008000' });
    expect(story.defaults.color).toBe('#008000');
    expect(story.runs).toEqual([{ text: 'Hello ' }, { text: 'world', size: 6000 }]);
    expect(boxStyle(styled, { size: 6000, color: '#008000' }).runs).toBeUndefined();
  });

  it('typing takes the style of the character before it', () => {
    const styled = text({ runs: [{ text: 'Hello ' }, { text: 'world', color: '#ff0000' }] });
    expect(replaceRange(styled, 11, 11, '!').runs).toEqual([{ text: 'Hello ' }, { text: 'world!', color: '#ff0000' }]);
    expect(replaceRange(styled, 6, 6, 'big ').runs).toEqual([
      { text: 'Hello big ' },
      { text: 'world', color: '#ff0000' },
    ]);
    expect(replaceRange(styled, 0, 0, '>').runs).toEqual([{ text: '>Hello ' }, { text: 'world', color: '#ff0000' }]);
    // Deleting the styled word removes its run.
    expect(replaceRange(styled, 6, 11, '').runs).toBeUndefined();
    // Typing at a caret just before the styled word stays out of it.
    expect(withText(styled, 'Hello wide world', 11).runs).toEqual([
      { text: 'Hello wide ' },
      { text: 'world', color: '#ff0000' },
    ]);
    // A whole new text keeps styles on the characters that did not change.
    expect(withText(styled, 'Hello wide world').runs).toEqual([
      { text: 'Hello wide ' },
      { text: 'world', color: '#ff0000' },
    ]);
  });

  it('copied characters keep their look when pasted into another box', () => {
    const source = text({ runs: [{ text: 'Hello ' }, { text: 'world', ...boldFace, color: '#c0392b' }] });
    const copied = sliceRuns(source, 4, 9);
    expect(copied.map((run) => run.text)).toEqual(['o ', 'wor']);
    expect(copied[1]).toMatchObject({ ...boldFace, color: '#c0392b', size: 4000 });
    // Into a bigger, italic box: the copied characters stay upright at their size.
    const target = text({ text: 'Say !' }, { size: 6000, italic: true });
    const pasted = insertRuns(target, 4, 4, copied);
    expect(pasted.text).toBe('Say o wor!');
    expect(pasted.runs).toEqual([
      { text: 'Say ' },
      { text: 'o ', size: 4000, italic: false },
      { text: 'wor', ...boldFace, size: 4000, italic: false, color: '#c0392b' },
      { text: '!' },
    ]);
    // Pasted over a selection, back into the box it came from: nothing left to say.
    expect(insertRuns(source, 0, 11, sliceRuns(source, 0, 11))).toEqual({ text: 'Hello world', runs: source.runs });
  });

  it('data merge keeps each value in the style of its placeholder', () => {
    const element = text({
      text: 'Hi {{name}}! {{date | default:""}}',
      runs: [
        { text: 'Hi {{na' },
        { text: 'me}}! ', color: '#ff0000' },
        { text: '{{date | default:""}}', underline: true },
      ],
    });
    const merged = mergeText(element, { record: { name: 'Ada' } });
    expect(merged.text).toBe('Hi Ada! ');
    expect(merged.runs).toEqual([{ text: 'Hi Ada' }, { text: '! ', color: '#ff0000' }]);
  });
});

describe('text runs kept in step', () => {
  it('a data merge ignores runs left behind by a text change', () => {
    const element = text({ text: '{{name}} is here', runs: [{ text: 'a', color: '#ff0000' }, { text: 'bc' }] });
    expect(mergeText(element, { record: { name: 'Bob' } })).toEqual({ text: 'Bob is here', runs: undefined });
  });

  it('a command that sets only the text carries the runs along', () => {
    const element = text({ runs: [{ text: 'Hello ' }, { text: 'world', color: '#ff0000' }] });
    const changed = setStoryText('text', 'Hello big world').apply(label(element)).stories[0];
    expect(changed.runs).toEqual([{ text: 'Hello big ' }, { text: 'world', color: '#ff0000' }]);
    const replaced = setStoryText('text', '{{name}}').apply(label(element)).stories[0];
    expect(replaced.runs?.map((run) => run.text).join('') ?? replaced.text).toBe('{{name}}');
  });

  it('Bold and Italic change only their own attribute, run by run', () => {
    const element = text({ text: 'foo bar', runs: [{ text: 'foo ' }, { text: 'bar', italic: true }] });
    const fonts = new FontTable([regular, bold]);
    const runs = styleRange(element, 0, 7, faceToggle('bold', true, fonts));
    expect(runs).toEqual([
      { text: 'foo ', ...boldFace },
      { text: 'bar', ...boldFace, italic: true },
    ]);
    const italic = styleRange(
      text({ text: 'plain bold', runs: [{ text: 'plain ' }, { text: 'bold', ...boldFace }] }),
      0,
      10,
      faceToggle('italic', true, fonts),
    );
    expect(italic).toEqual([
      { text: 'plain ', italic: true },
      { text: 'bold', ...boldFace, italic: true },
    ]);
    // A family the label has no file for takes the weight, a font of the built-in face; an embedded face without
    // a bold one stays as it prints (story E3-12).
    const table = new FontTable([regular]);
    expect(styleRange(text(), 0, 5, faceToggle('bold', true, table))).toBeUndefined();
    const unembedded = new FontTable([sans]);
    expect(styleRange(text({}, { font: sans.id }), 0, 5, faceToggle('bold', true, unembedded))).toEqual([
      { text: 'Hello', font: 'bitmap-8x8:sans-serif:700' },
      { text: ' world' },
    ]);
    expect(unembedded.added.map((font) => [font.id, font.source])).toEqual([
      ['bitmap-8x8:sans-serif:700', { builtin: 'bitmap-8x8' }],
    ]);
  });
});

describe('text runs in documents', () => {
  const styled = text({ runs: [{ text: 'Hello ' }, { text: 'world', ...boldFace, color: '#c0392b', size: 6000 }] });

  it('write SDK runs and read back the exact editor runs', () => {
    const sdk = toSdkDocument(label(styled), emptyCarry());
    expect(sdk.elements[0].runs).toEqual([
      { text: 'Hello ' },
      { text: 'world', fontResource: 'inter-700', fontSize: 6000, color: '#c0392b' },
    ]);
    expect(fromSdkDocument(sdk).stories[0]).toMatchObject({ text: 'Hello world', runs: styled.runs });
  });

  it('are accepted and printed by the printer SDK, and by a v4 one as a drawing', () => {
    const sdk = toSdkDocument(label(styled), emptyCarry());
    expect(JSON.parse(validateDocument(JSON.stringify(sdk)))).toEqual([]);
    expect(renderPng(JSON.stringify(sdk)).length).toBeGreaterThan(0);
    const old = downgradeSdkDocument(sdk);
    expect(JSON.parse(validateDocument(JSON.stringify(old)))).toEqual([]);
    expect(renderPng(JSON.stringify(old)).length).toBeGreaterThan(0);
  });

  it('name the face a run prints in whenever it is not the box face, null for the built-in one', () => {
    const builtin = text({ runs: [{ text: 'Hello ' }, { text: 'world', font: sans.id }] });
    const sdk = toSdkDocument(label(builtin), emptyCarry());
    expect(sdk.elements[0].runs).toEqual([{ text: 'Hello ' }, { text: 'world', fontResource: null }]);
    expect(JSON.parse(validateDocument(JSON.stringify(sdk)))).toEqual([]);
    expect(fromSdkDocument(sdk).stories[0]).toMatchObject({ runs: builtin.runs });
    // Raw SDK runs from elsewhere read null as the built-in face.
    sdk.elements[0].runs = [{ text: 'Hello ', fontResource: null }, { text: 'world' }];
    expect(fromSdkDocument(sdk).stories[0].runs).toEqual([{ text: 'Hello ', font: sans.id }, { text: 'world' }]);
    // A run that changes only italic takes the label's italic face of the same family and weight.
    const italic = { ...regular, id: 'inter-400i', style: 'italic' as const };
    const document = label(
      text({ runs: [{ text: 'Hello ' }, { text: 'world', italic: true }] }, { font: interBuiltin.id }),
    );
    document.fonts = [regular, italic, interBuiltin];
    expect(toSdkDocument(document, emptyCarry()).elements[0]).toMatchObject({
      fontResource: 'inter-400',
      runs: [{ text: 'Hello ' }, { text: 'world', fontResource: 'inter-400i', fontStyle: 'italic' }],
    });
  });

  it('print a run in the bundled face when its own face is not embedded and cannot show its text', async () => {
    const element = text({
      text: 'Thé au jasmin',
      runs: [{ text: 'Thé', font: sansBold.id }, { text: ' au jasmin' }],
    });
    const document = label(element);
    const dejavu = bundledFace('DejaVu Sans', 700)!.sha256;
    const face: ResourceFile = {
      sha256: dejavu,
      name: 'DejaVu Sans Bold',
      mediaType: 'font/ttf',
      byteLength: 0,
      dataBase64: '',
    };
    document.resources.push(face);
    document.fonts.push({
      id: 'dejavu-700',
      family: 'DejaVu Sans',
      weight: 700,
      style: 'normal',
      source: { resource: dejavu },
    });
    const second = structuredClone(document);
    second.stories[0].runs![0].text = 'Tea';
    second.stories[0].text = 'Tea au jasmin';
    const rows = await withThermalFallback([document, second]);
    // Every row's run in that face gets the same one, ASCII or not; the box keeps its own face.
    for (const row of rows) {
      expect(row.stories[0].defaults.font).toBe('inter-400');
      expect((toSdkDocument(row, emptyCarry()).elements[0].runs as unknown[])[0]).toMatchObject({
        fontResource: 'dejavu-700',
      });
    }
    expect(element.runs![0].font).toBe(sansBold.id);
    // Text the built-in face can show is left alone.
    const plain = label(text({ runs: [{ text: 'Hello ', font: sans.id }, { text: 'world' }] }));
    expect((await withThermalFallback([plain]))[0]).toBe(plain);
  });

  it('read runs another program changed from the SDK fields', () => {
    const sdk = toSdkDocument(label(styled), emptyCarry());
    sdk.elements[0].runs = [{ text: 'Hello ', color: '#00ff00' }, { text: 'world' }];
    const story = fromSdkDocument(sdk).stories[0];
    expect(story.runs).toEqual([{ text: 'Hello ', color: '#00ff00' }, { text: 'world' }]);
  });

  it('send styled text to a v4 printer as an outline drawing', () => {
    const sdk = downgradeSdkDocument(toSdkDocument(label(styled), emptyCarry()));
    const element = sdk.elements[0];
    expect(element).toMatchObject({ id: 'text', type: 'svg' });
    expect(element.runs).toBeUndefined();
    const drawing = sdk.resources.find((resource) => resource.id === element.resource)!;
    expect(drawing.mediaType).toBe('image/svg+xml');
    const svg = atob(drawing.dataBase64);
    // v4 prints in black, like plain text once its colour is dropped.
    expect(svg).toContain('fill="#000000"');
    expect(svg).not.toContain('#c0392b');
    expect(svg.match(/<path /g)?.length).toBe(2);
    // Without an embedded face there is nothing to outline: plain text, which v4 prints.
    const unembedded = text({ runs: [{ text: 'Hello ' }, { text: 'world', color: '#ff0000' }] }, { font: sans.id });
    const document = label(unembedded);
    document.fonts = [sans];
    const plain = downgradeSdkDocument(toSdkDocument(document, emptyCarry())).elements[0];
    expect(plain).toMatchObject({ type: 'text', text: 'Hello world' });
    expect(plain.runs).toBeUndefined();
  });

  it('export runs as SVG spans', async () => {
    const svg = new TextDecoder().decode(await exportSvg(label(styled)));
    expect(svg).toContain('<tspan font-family="Inter" font-weight="700" font-size="6" fill="#c0392b">world</tspan>');
    expect(svg).toContain('>Hello <tspan');
  });
});

describe('text run outlines', () => {
  let outlineTextElement: typeof import('../src/core/text/text-outline.js').outlineTextElement;
  beforeAll(async () => {
    (globalThis as unknown as { self: unknown }).self = globalThis;
    ({ outlineTextElement } = await import('../src/core/text/text-outline.js'));
  });
  it('draws each run in its own face and size', () => {
    const plain = outlineTextElement(frame, text(), outline(regular));
    const styled = outlineTextElement(
      frame,
      text({ runs: [{ text: 'Hello ' }, { text: 'world', ...boldFace, size: 8000 }] }),
      outline(regular),
      (id) => [regular, bold].map(outline).find((font) => font.id === id),
    );
    expect(styled.transform).toEqual(plain.transform);
    // The bold, larger word draws different outlines in the same box.
    expect(styled.commands).not.toEqual(plain.commands);
  });
});
