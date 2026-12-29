// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Story E3-12, as a property: no sequence of commands leaves a frame without its story, a story without its frame, two
 * frames showing one story, a story naming a missing font, or a font of the built-in face that no story names; undo
 * and redo restore each document exactly, and the v5 round trip keeps every frame's text. From the story's review.
 */
import { describe, expect, it } from 'vitest';
import {
  addElement,
  addElements,
  duplicateElements,
  editStory,
  groupElements,
  moveElements,
  moveToGroup,
  removeElements,
  reorderElement,
  replaceElement,
  setStoryText,
  ungroup,
  createGroup,
} from '../src/core/commands.js';
import { copyElements, pasteElements } from '../src/core/clipboard.js';
import { DocumentHistory } from '../src/core/history.js';
import { FontTable, isBuiltinFont, namedFonts } from '../src/core/text/faces.js';
import { newText } from '../src/core/text/stories.js';
import { boxStyle, styleRange, withRuns } from '../src/core/text/text-runs.js';
import { emptyCarry } from '../src/core/v5-carry.js';
import * as studioNode from '@makersbrain/studio-sdk/node';
import { expandClonedZones } from '../src/core/geometry/zones.js';
import { materializeRecord, materializeZonePages } from '../src/core/template/materialize.js';
import { type StudioSdkWasm } from '../src/engine/printer-sdk-adapter.js';
import { emptyLayout } from '../src/core/template/layout.js';
import {
  pageZones,
  activePage,
  defaultDocument,
  storyOf,
  type Font,
  type LabelDocument,
  type LabelElement,
  type TextElement,
} from '../src/model/model.js';
import { transformFromMm } from '../src/model/units.js';
import { fromSdkDocument, toSdkDocument } from '../src/engine/sdk-document.js';
import { zoneFromMm } from './helpers/page.js';
import { studioMethods } from './helpers/studio-methods.js';

// The engine fills the editor's records since story E3-22; the TypeScript materialization stays until E3-26.
const engine = studioMethods(studioNode as unknown as StudioSdkWasm);

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

function invariants(document: LabelDocument, where: string) {
  const frames = activePage(document).elements.filter((element): element is TextElement => element.type === 'text');
  const storyIds = document.stories.map((story) => story.id);
  expect(new Set(storyIds).size, `${where}: story ids unique`).toBe(storyIds.length);
  const shown = frames.map((frame) => frame.story);
  expect(new Set(shown).size, `${where}: no two frames share a story`).toBe(shown.length);
  for (const frame of frames)
    expect(storyOf(document, frame), `${where}: frame ${frame.id} has its story`).toBeTruthy();
  const shownSet = new Set(shown);
  for (const story of document.stories)
    expect(shownSet.has(story.id), `${where}: story ${story.id} has a frame`).toBe(true);
  const fontIds = new Set(document.fonts.map((font) => font.id));
  for (const id of namedFonts(document.stories)) expect(fontIds.has(id), `${where}: font ${id} exists`).toBe(true);
  const named = namedFonts(document.stories);
  const unused = document.fonts.filter((font) => isBuiltinFont(font) && !named.has(font.id)).map((font) => font.id);
  expect(unused, `${where}: no unused built-in fonts`).toEqual([]);
  const elementIds = activePage(document).elements.map((element) => element.id);
  expect(new Set(elementIds).size, `${where}: element ids unique`).toBe(elementIds.length);
}

const families = ['sans-serif', 'Oswald', 'Inter', 'serif'];
const inter: Font = {
  id: 'inter',
  family: 'Inter',
  weight: 400,
  style: 'normal',
  source: { resource: 'a'.repeat(64) },
};

function step(random: () => number, history: DocumentHistory, other: DocumentHistory, counter: { n: number }) {
  const document = history.document;
  const pick = <T>(items: readonly T[]) => items[Math.floor(random() * items.length)];
  const roots = activePage(document).elements.filter(
    (element) =>
      !activePage(document).elements.some((group) => group.type === 'group' && group.children.includes(element.id)),
  );
  const texts = activePage(document).elements.filter((element): element is TextElement => element.type === 'text');
  const some = (items: readonly LabelElement[]) => items.filter(() => random() < 0.4).map((item) => item.id);
  let op = Math.floor(random() * 16);
  // Keep the label small: duplicate and paste grow it geometrically.
  if (activePage(document).elements.length > 40 && (op === 2 || op === 6 || op <= 1)) op = 3;
  switch (op) {
    case 0:
    case 1: {
      const id = `t${counter.n++}`;
      const text = newText(
        document.fonts,
        {
          id,
          name: id,
          transform: transformFromMm({ x: random() * 20, y: random() * 20, width: 20, height: 7, rotation: 0 }),
          visible: true,
          locked: false,
        },
        { text: `Text ${id}`, family: pick(families), weight: random() < 0.5 ? 400 : 700 },
      );
      history.execute(addElement(text.frame, { stories: [text.story], fonts: text.fonts }));
      return 'add';
    }
    case 2:
      history.execute(duplicateElements(some(activePage(document).elements)));
      return 'duplicate';
    case 3:
      history.execute(removeElements(some(activePage(document).elements)));
      return 'remove';
    case 4: {
      const ids = some(roots);
      if (ids.length >= 2) history.execute(groupElements(ids));
      return 'group';
    }
    case 5: {
      const group = pick(activePage(document).elements.filter((element) => element.type === 'group'));
      if (group) history.execute(ungroup(group.id));
      return 'ungroup';
    }
    case 6: {
      copyElements(document, some(activePage(document).elements), emptyCarry());
      const pasted = pasteElements(undefined, emptyCarry());
      if (pasted.elements.length) (random() < 0.5 ? history : other).execute(addElements(pasted.elements, pasted));
      return 'copy-paste';
    }
    case 7: {
      const text = pick(texts);
      if (text)
        history.execute(
          replaceElement(text.id, {
            id: text.id,
            name: text.name,
            transform: text.transform,
            visible: true,
            locked: false,
            type: 'path',
            commands: [
              { kind: 'M', values: [0, 0] },
              { kind: 'L', values: [1, 1] },
            ],
          }),
        );
      return 'outline';
    }
    case 8: {
      const text = pick(texts);
      if (text) history.execute(setStoryText(text.id, `typed ${random().toFixed(3)}`));
      return 'type';
    }
    case 9: {
      const text = pick(texts);
      if (!text) return 'font';
      const table = new FontTable(document.fonts);
      const font = table.builtin(pick(families), random() < 0.5 ? 400 : 700);
      history.execute(editStory(text.id, (story) => boxStyle(story, { font: font.id }), { fonts: table.added }));
      return 'font';
    }
    case 10: {
      const text = pick(texts);
      if (!text) return 'range';
      const table = new FontTable(document.fonts);
      const font = table.builtin(pick(families), 700);
      history.execute(
        editStory(
          text.id,
          (story) =>
            withRuns(story, story.text, styleRange(story, 0, Math.ceil(story.text.length / 2), { font: font.id })),
          { fonts: table.added },
        ),
      );
      return 'range';
    }
    case 11:
      history.execute(moveElements(some(activePage(document).elements), { x: 1, y: 0.5 }));
      return 'move';
    case 12: {
      const element = pick(activePage(document).elements);
      if (element) history.execute(reorderElement(element.id, pick(['front', 'back', 'forward', 'backward'] as const)));
      return 'reorder';
    }
    case 13: {
      const add = createGroup('G');
      history.execute(add);
      const ids = some(roots.filter((item) => item.type !== 'group'));
      if (ids.length) history.execute(moveToGroup(ids, add.createdId));
      return 'moveToGroup';
    }
    case 14:
      history.undo();
      return 'undo';
    default:
      history.redo();
      return 'redo';
  }
}

describe('stories stay with their frames', () => {
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
    it(`seed ${seed}: 250 random commands keep the invariants, undo and redo restore exactly`, () => {
      const random = rng(seed);
      const start = defaultDocument('2026-12-28T00:00:00Z');
      start.fonts = [inter];
      const history = new DocumentHistory(start, 100000);
      const other = new DocumentHistory(defaultDocument('2026-12-28T00:00:00Z'));
      const counter = { n: 0 };
      const snapshots: LabelDocument[] = [];
      for (let index = 0; index < 250; index++) {
        const name = step(random, history, other, counter);
        invariants(history.document, `seed ${seed} step ${index} ${name}`);
        invariants(other.document, `seed ${seed} step ${index} ${name} (other)`);
        snapshots.push(history.document);
        if (index % 25 === 0) {
          const sdk = JSON.parse(JSON.stringify(toSdkDocument(history.document, emptyCarry())));
          const read = fromSdkDocument(sdk, emptyCarry());
          invariants(read, `seed ${seed} step ${index} round trip`);
          const textOf = (document: LabelDocument) =>
            Object.fromEntries(
              activePage(document)
                .elements.filter((element): element is TextElement => element.type === 'text')
                .map((frame) => [frame.id, storyOf(document, frame)?.text]),
            );
          expect(textOf(read)).toEqual(textOf(history.document));
        }
      }
      while (history.state.canRedo) history.redo();
      const end = history.document;
      invariants(end, `seed ${seed} tip`);
      while (history.state.canUndo) history.undo();
      expect(history.document).toEqual(start);
      while (history.state.canRedo) history.redo();
      expect(history.document).toEqual(end);
      // Derived documents: zones, records, templates.
      invariants(emptyLayout(end), 'emptyLayout');
    });
  }

  it('zone clones and zone pages give each placed frame its own story', async () => {
    const document = defaultDocument('2026-12-28T00:00:00Z');
    activePage(document).zones = [
      { id: 'a', name: 'A', x: 0, y: 0, width: 20, height: 20 },
      { id: 'b', name: 'B', x: 20, y: 0, width: 20, height: 20, cloneOf: 'a' },
    ].map(zoneFromMm);
    const text = newText(document.fonts, {
      id: 't',
      name: 't',
      transform: transformFromMm({ x: 1, y: 1, width: 10, height: 5, rotation: 0 }),
      visible: true,
      locked: false,
      constraints: { zone: 'a' },
    });
    const withText = addElement(text.frame, { stories: [text.story], fonts: text.fonts }).apply(document);
    const expanded = expandClonedZones(withText);
    invariants(expanded, 'expandClonedZones');
    expect(expanded.stories.length).toBe(2);
    withText.data = { fields: [], records: [{}, {}, {}], previewRecord: 0 };
    const zoneIds = [pageZones(withText)[0].id];
    const filled = await engine.materializeZoneBatch(withText, withText.data.records, { zoneIds });
    for (const pages of [materializeZonePages(withText, [pageZones(withText)[0]]), filled]) {
      expect(pages).toHaveLength(3);
      for (const page of pages) {
        const frames = activePage(page).elements.filter((element): element is TextElement => element.type === 'text');
        expect(frames.length).toBeGreaterThan(0);
        for (const frame of frames) expect(storyOf(page, frame)).toBeTruthy();
      }
    }
  });

  it('a record merges each story and keeps one story per frame', async () => {
    const document = defaultDocument('2026-12-28T00:00:00Z');
    const text = newText(
      document.fonts,
      {
        id: 't',
        name: 't',
        transform: transformFromMm({ x: 1, y: 1, width: 10, height: 5, rotation: 0 }),
        visible: true,
        locked: false,
      },
      { text: 'Hi {{name}}' },
    );
    const doc = addElement(text.frame, { stories: [text.story], fonts: text.fonts }).apply(document);
    doc.data = { fields: [{ key: 'name' }], records: [{ name: 'Ann' }], previewRecord: 0 };
    const record = materializeRecord(doc, 0);
    invariants(record, 'materializeRecord');
    expect(record.stories[0].text).toBe('Hi Ann');
    const filled = await engine.materializeRecord(doc, doc.data.records[0]);
    invariants(filled, 'the engine materialize');
    expect(filled.stories[0].text).toBe('Hi Ann');
  });
});
