// SPDX-License-Identifier: AGPL-3.0-or-later
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as studioNode from '@makersbrain/studio-sdk/node';
import { describe, expect, it } from 'vitest';
import {
  pageZones,
  activePage,
  addElements,
  assertGroupInvariants,
  booleanElements,
  copyElements,
  indexDocument,
  joinLineElements,
  joinPathElements,
  materializeZonePages,
  pasteElements,
  createGroup,
  defaultDocument,
  DocumentHistory,
  duplicateElements,
  EditorStore,
  emptyCarry,
  groupElements,
  moveToGroup,
  moveToPaintPosition,
  paintIndex,
  parentGroup,
  patchElement,
  removeElements,
  reorderElement,
  toThermalDocument,
  ungroup,
  v5PaintOrder,
  type Command,
  type LabelDocument,
  type LabelElement,
  type ShapeElement,
} from '../src/index.js';
import { zoneFromMm } from './helpers/page.js';
import { parseV5Document, serializeV5Document, storedV5Documents } from '../src/formats/v5-file.js';

/**
 * Story E3-09 (decision W2): the element list is the paint order, bottom first, and a group's `children` name its
 * children. The fixtures in `fixtures/paint-order/` hold what a build before E3-09 made of one entry:
 *
 * - `stored-entry.json`, the in-memory model of version 4 a build before E3-07 stored in IndexedDB, with gaps and a
 *   repeat in `zIndex`, an array order unlike the paint order, a group whose `childIds` are not in paint order, and a
 *   child whose `groupId` came last, as `groupElements` added it;
 * - `before.mbs.json`, the v5 file that build saved for it, which kept those gaps, the repeat and the array order in
 *   `zOrder`;
 * - `before.thermal-input.json`, what that build printed for the file as opened.
 *
 * `after.mbs.json` is what today's editor saves for `before.mbs.json`.
 */
const fixtures = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'paint-order');
const fixture = (name: string) => readFileSync(join(fixtures, name), 'utf8');
const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n';
const ids = (document: LabelDocument) => activePage(document).elements.map((element) => element.id);

function open(text: string) {
  const carry = emptyCarry();
  return { document: parseV5Document(text, carry), carry };
}
type FileElement = Record<string, unknown> & { id: string; zOrder: number };
interface V5File {
  elements: FileElement[];
  resources: { id: string }[];
  extensions: {
    'makersbrain.editor:state': {
      resourceNames: Record<string, string>;
      elements: Record<string, { fallback?: Record<string, unknown> }>;
    };
  };
}
/**
 * `file` with its elements in paint order and `zOrder` renumbered from 0, with what follows them: the editor state of
 * each element and the drawing generated for a shape printed as one, in the same order, and the `zIndex` of each
 * thermal fallback, which repeats `zOrder`. The only changes E3-09 makes to the bytes of a file it opens and saves.
 */
function renumbered(text: string): string {
  const file = JSON.parse(text) as V5File;
  const elements = v5PaintOrder(file.elements).map((element, index) => ({ ...element, zOrder: index }));
  const position = new Map(elements.map((element, index) => [element.id, index]));
  // The drawings come after the other resources, in the order of their elements.
  const drawn = (id: string) => position.get(id.replace(/^thermal-svg-/, '')) ?? -1;
  const inPaintOrder = <T>(items: T[], id: (item: T) => string) => [
    ...items.filter((item) => drawn(id(item)) < 0),
    ...items.filter((item) => drawn(id(item)) >= 0).sort((a, b) => drawn(id(a)) - drawn(id(b))),
  ];
  const state = file.extensions['makersbrain.editor:state'];
  state.resourceNames = Object.fromEntries(inPaintOrder(Object.entries(state.resourceNames), ([id]) => id));
  state.elements = Object.fromEntries(
    elements.map(({ id }) => {
      const saved = state.elements[id];
      return [id, saved.fallback ? { ...saved, fallback: { ...saved.fallback, zIndex: position.get(id) } } : saved];
    }),
  );
  const resources = inPaintOrder(file.resources, (resource) => resource.id);
  return json({ ...file, elements, resources });
}

describe('reading the paint order of a v5 file', () => {
  it('sorts on zOrder, keeping ties in array order, as the v5 renderer does', () => {
    const before = JSON.parse(fixture('before.mbs.json')) as V5File;
    expect(before.elements.map(({ id, zOrder }) => `${id}:${zOrder}`)).toEqual([
      'base:10',
      'cover:20',
      'under:5',
      'tie:20',
      'badge:7',
      'ring:25',
      'dot:3',
    ]);
    const { document } = open(fixture('before.mbs.json'));
    // dot 3, under 5, badge 7, base 10, then cover and tie at 20 in array order, ring 25.
    expect(ids(document)).toEqual(['dot', 'under', 'badge', 'base', 'cover', 'tie', 'ring']);
    expect(ids(document).map((id) => paintIndex(document, id))).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(activePage(document).elements.some((element) => 'zIndex' in element || 'groupId' in element)).toBe(false);
    // A group's children stay as the file lists them; each child knows its group from that list.
    expect(activePage(document).elements.find((element) => element.id === 'badge')).toMatchObject({
      children: ['ring', 'tie'],
    });
    expect(parentGroup(document, 'ring')?.id).toBe('badge');
    expect(parentGroup(document, 'base')).toBeUndefined();
  });

  it('reads a missing or invalid zOrder as 0', () => {
    const order = v5PaintOrder([
      { id: 'a', zOrder: 2 },
      { id: 'b' },
      { id: 'c', zOrder: Number.NaN },
      { id: 'd', zOrder: -1 },
      { id: 'e', zOrder: 0 },
    ]);
    expect(order.map((element) => element.id)).toEqual(['d', 'b', 'c', 'e', 'a']);
  });
});

describe('the equivalence guard', () => {
  it('saves a file it opens with the elements reordered and zOrder renumbered, and nothing else', async () => {
    const before = fixture('before.mbs.json');
    const opened = open(before);
    const saved = await serializeV5Document(opened.document, opened.carry);
    expect(saved).toBe(fixture('after.mbs.json'));
    expect(saved).toBe(renumbered(before));
    // The thermal fallback keeps the key order the file held, `groupId` last where a command had added it.
    const state = (JSON.parse(saved) as V5File).extensions['makersbrain.editor:state'].elements;
    expect(Object.keys(state.ring.fallback!).at(-1)).toBe('groupId');
    expect(Object.keys(state.tie.fallback!).slice(3, 7)).toEqual(['zIndex', 'visible', 'locked', 'groupId']);
    // Opened again, it is the same document, and saving keeps its bytes.
    const again = open(saved);
    expect(again.document).toEqual(opened.document);
    expect(await serializeV5Document(again.document, again.carry)).toBe(saved);
  });

  it('prints the same raster before and after', () => {
    const page = (input: string) => {
      const { width, height, pixels } = studioNode.renderMonoPage(input);
      return { width, height, pixels: Buffer.from(pixels).toString('base64') };
    };
    const before = page(fixture('before.thermal-input.json'));
    const opened = open(fixture('before.mbs.json'));
    const after = page(JSON.stringify(toThermalDocument(opened.document, opened.carry)));
    expect(after).toEqual(before);
    // The v5 files paint the same too, and the order matters: drawn in array order, the label differs.
    expect(page(fixture('after.mbs.json'))).toEqual(page(fixture('before.mbs.json')));
    const file = JSON.parse(fixture('before.mbs.json')) as V5File;
    const arrayOrder = { ...file, elements: file.elements.map((element, index) => ({ ...element, zOrder: index })) };
    expect(page(JSON.stringify(arrayOrder)).pixels).not.toBe(before.pixels);
  });

  // The converter (mb-studio-sdk `tools/convert-v5`) is a Rust command: CI's static job builds it at the Studio SDK
  // pin and names it in MB_CONVERT_V5. Elsewhere set MB_CONVERT_V5 to a built `convert-v5`, or the check is skipped.
  it.skipIf(!process.env.MB_CONVERT_V5)('converts the files before and after to the same v6 document', () => {
    const folder = mkdtempSync(join(tmpdir(), 'paint-order-'));
    try {
      const convert = (name: string, text: string) => {
        writeFileSync(join(folder, `${name}.mbs.json`), text);
        execFileSync(process.env.MB_CONVERT_V5!, [
          join(folder, `${name}.mbs.json`),
          '-o',
          join(folder, `${name}.v6.json`),
          '--report',
          join(folder, `${name}.report.json`),
        ]);
        return readFileSync(join(folder, `${name}.v6.json`), 'utf8');
      };
      expect(convert('after', fixture('after.mbs.json'))).toBe(convert('before', fixture('before.mbs.json')));
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});

describe('an entry stored before E3-07', () => {
  it('converts to the file that build saved, with the elements reordered and zOrder renumbered', () => {
    const entry = JSON.parse(fixture('stored-entry.json')) as { elements: { id: string; zIndex: number }[] };
    // The entry's elements are neither sorted nor contiguous in zIndex, with a repeat: the corpus entries never are.
    expect(entry.elements.map(({ id, zIndex }) => `${id}:${zIndex}`)).toEqual([
      'base:10',
      'cover:20',
      'under:5',
      'tie:20',
      'badge:7',
      'ring:25',
      'dot:3',
    ]);
    const read = storedV5Documents.decode(entry);
    expect(ids(read.document)).toEqual(['dot', 'under', 'badge', 'base', 'cover', 'tie', 'ring']);
    expect(activePage(read.document).elements.find((element) => element.id === 'badge')).toMatchObject({
      children: ['ring', 'tie'],
    });
    expect(json(read.upgraded)).toBe(renumbered(fixture('before.mbs.json')));
    expect(read.document).toEqual(open(fixture('before.mbs.json')).document);
  });
});

const rectangle = (id: string, x = 0): LabelElement => ({
  id,
  name: id,
  type: 'rectangle',
  transform: { x: x * 1000, y: 0, width: 4_000, height: 4_000, rotation: 0 },
  visible: true,
  locked: false,
  fill: { type: 'solid', color: '#000000' },
});
const group = (id: string, children: string[]): LabelElement => ({
  id,
  name: id,
  type: 'group',
  transform: { x: 0, y: 0, width: 4_000, height: 4_000, rotation: 0 },
  visible: true,
  locked: false,
  children,
});
/** a, b, g (holding c and e, not in a row), c, d, e, f: a group whose children are apart in the paint order. */
function label(): LabelDocument {
  const document = defaultDocument('2026-12-28T00:00:00Z');
  activePage(document).elements = [
    rectangle('a', 0),
    rectangle('b', 2),
    group('g', ['c', 'e']),
    rectangle('c', 4),
    rectangle('d', 6),
    rectangle('e', 8),
    rectangle('f', 10),
  ];
  assertGroupInvariants(document);
  return document;
}
const children = (document: LabelDocument, id: string) =>
  (activePage(document).elements.find((element) => element.id === id) as Extract<LabelElement, { type: 'group' }>)
    .children;

describe('arrange and group commands', () => {
  const cases: [string, () => Command, (document: LabelDocument) => void][] = [
    ['brings to front', () => reorderElement('c', 'front'), (d) => expect(ids(d).at(-1)).toBe('c')],
    ['sends to back', () => reorderElement('e', 'back'), (d) => expect(ids(d)[0]).toBe('e')],
    ['brings forward', () => reorderElement('c', 'forward'), (d) => expect(paintIndex(d, 'c')).toBe(4)],
    ['sends backward', () => reorderElement('c', 'backward'), (d) => expect(paintIndex(d, 'c')).toBe(2)],
    ['moves to a layer', () => moveToPaintPosition('a', 6), (d) => expect(paintIndex(d, 'a')).toBe(5)],
    ['duplicates', () => duplicateElements(['g', 'd']), (d) => expect(activePage(d).elements).toHaveLength(11)],
    ['groups', () => groupElements(['a', 'd']), (d) => expect(activePage(d).elements).toHaveLength(8)],
    ['adds a group', () => createGroup(), (d) => expect(activePage(d).elements.at(-1)?.type).toBe('group')],
    ['moves into a group', () => moveToGroup(['f', 'a'], 'g'), (d) => expect(children(d, 'g')).toHaveLength(4)],
    ['moves out of a group', () => moveToGroup(['e'], undefined), (d) => expect(parentGroup(d, 'e')).toBeUndefined()],
    ['ungroups', () => ungroup('g'), (d) => expect(ids(d)).not.toContain('g')],
    ['deletes a group', () => removeElements(['g']), (d) => expect(ids(d)).not.toContain('g')],
    [
      'combines shapes',
      () => booleanElements(['a', 'b'], 'union'),
      (d) => expect(activePage(d).elements).toHaveLength(6),
    ],
  ];
  it.each(cases)('%s, and undo and redo restore the list exactly', (_name, command, check) => {
    const history = new DocumentHistory(label());
    const before = structuredClone(history.document);
    history.execute(command());
    const after = structuredClone(history.document);
    check(after);
    assertGroupInvariants(after);
    history.undo();
    expect(history.document).toEqual(before);
    expect(ids(history.document)).toEqual(ids(before));
    history.redo();
    expect(history.document).toEqual(after);
    expect(ids(history.document)).toEqual(ids(after));
  });

  it('moves an element in the list and keeps its group’s children in paint order', () => {
    let document = reorderElement('c', 'front').apply(label());
    expect(ids(document)).toEqual(['a', 'b', 'g', 'd', 'e', 'f', 'c']);
    expect(children(document, 'g')).toEqual(['e', 'c']);
    document = reorderElement('c', 'back').apply(document);
    expect(ids(document)).toEqual(['c', 'a', 'b', 'g', 'd', 'e', 'f']);
    expect(children(document, 'g')).toEqual(['c', 'e']);
    // At the ends a step does nothing.
    expect(ids(reorderElement('c', 'backward').apply(document))).toEqual(ids(document));
    expect(ids(reorderElement('f', 'forward').apply(document))).toEqual(ids(document));
  });

  it('moves to a paint position counted from 1 at the bottom, clamped to the list', () => {
    const document = label();
    expect(ids(moveToPaintPosition('f', 1).apply(document))).toEqual(['f', 'a', 'b', 'g', 'c', 'd', 'e']);
    expect(ids(moveToPaintPosition('a', 3).apply(document))).toEqual(['b', 'g', 'a', 'c', 'd', 'e', 'f']);
    expect(ids(moveToPaintPosition('a', 99).apply(document)).at(-1)).toBe('a');
    expect(ids(moveToPaintPosition('f', -4).apply(document))[0]).toBe('f');
    // Typing positions one after another makes one undo step.
    const history = new DocumentHistory(document);
    history.execute(moveToPaintPosition('a', 2));
    history.execute(moveToPaintPosition('a', 5));
    history.undo();
    expect(ids(history.document)).toEqual(ids(document));
  });

  it('puts each duplicated tree just above the topmost element of its source', () => {
    const command = duplicateElements(['g', 'a']);
    const document = command.apply(label());
    const copyOf = new Map([...command.copied!].map(([copy, source]) => [source, copy]));
    const [ga, gg, gc, ge] = ['a', 'g', 'c', 'e'].map((id) => copyOf.get(id)!);
    // a's copy goes above a; the copied group, with copies of c and e, above e, the topmost element of g's tree.
    expect(ids(document)).toEqual(['a', ga, 'b', 'g', 'c', 'd', 'e', gg, gc, ge, 'f']);
    expect(children(document, gg)).toEqual([gc, ge]);
    expect(children(document, 'g')).toEqual(['c', 'e']);
    assertGroupInvariants(document);
  });

  it('adds the copy of a grouped element to its group, just above its source', () => {
    const command = duplicateElements(['c']);
    const document = command.apply(label());
    const [copy] = command.copied!.keys();
    expect(ids(document)).toEqual(['a', 'b', 'g', 'c', copy, 'd', 'e', 'f']);
    expect(children(document, 'g')).toEqual(['c', copy, 'e']);
  });

  it('places a new group just above its topmost child', () => {
    const command = groupElements(['d', 'a']);
    const document = command.apply(label());
    expect(ids(document)).toEqual(['a', 'b', 'g', 'c', 'd', command.createdId, 'e', 'f']);
    expect(children(document, command.createdId)).toEqual(['a', 'd']);
    expect(() => groupElements(['c', 'd']).apply(label())).toThrow(/Ungroup nested elements/);
  });

  it('keeps every element in its place when elements change groups or a group goes', () => {
    let document = moveToGroup(['f', 'a', 'd'], 'g').apply(label());
    expect(ids(document)).toEqual(ids(label()));
    expect(children(document, 'g')).toEqual(['a', 'c', 'd', 'e', 'f']);
    document = groupElements(['b', 'f']).apply(moveToGroup(['f'], undefined).apply(document));
    const outer = activePage(document).elements.find((element) => element.type === 'group' && element.id !== 'g')!;
    document = moveToGroup(['g'], outer.id).apply(document);
    document = ungroup('g').apply(document);
    expect(ids(document)).toEqual(['a', 'b', 'c', 'd', 'e', 'f', outer.id]);
    expect(children(document, outer.id)).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
  });

  it('takes the place of the upper shape for a combined path', () => {
    const document = defaultDocument('2026-12-28T00:00:00Z');
    activePage(document).elements = [rectangle('x'), rectangle('a'), rectangle('y'), rectangle('b', 1), rectangle('z')];
    const command = booleanElements(['b', 'a'], 'union');
    expect(ids(command.apply(document))).toEqual(['x', 'y', command.createdId, 'z']);
  });

  it('refuses a generic patch of the paint order and the group links', () => {
    const document = label();
    for (const field of ['children', 'zIndex', 'groupId', 'childIds'])
      expect(() => patchElement('g', { [field]: [] } as Partial<LabelElement>).apply(document)).toThrow(
        /dedicated command/,
      );
  });
});

describe('assertGroupInvariants', () => {
  const broken = (elements: LabelElement[]) => {
    const document = defaultDocument('2026-12-28T00:00:00Z');
    activePage(document).elements = elements;
    return () => assertGroupInvariants(document);
  };
  it('accepts groups that own their children, wherever they paint', () => {
    expect(broken([rectangle('a'), group('outer', ['inner', 'a']), group('inner', [])])).not.toThrow();
  });
  it('rejects a missing child, the group itself, a child twice, two groups and a cycle', () => {
    expect(broken([group('g', ['missing'])])).toThrow(/missing child/);
    expect(broken([group('g', ['g'])])).toThrow(/itself/);
    expect(broken([rectangle('a'), group('g', ['a', 'a'])])).toThrow(/duplicate child/);
    expect(broken([rectangle('a'), group('g', ['a']), group('h', ['a'])])).toThrow(/belongs to groups/);
    expect(broken([group('g', ['h']), group('h', ['g'])])).toThrow(/cycle/);
  });
});

describe('the thermal fallback of an edited element', () => {
  const fallback = (text: string, id: string) =>
    (JSON.parse(text) as V5File).extensions['makersbrain.editor:state'].elements[id].fallback!;

  it('keeps the key order the file held while the element keeps its keys', async () => {
    const { document, carry } = open(fixture('before.mbs.json'));
    const editor = new EditorStore(document, carry);
    const ring = activePage(editor.document).elements.find((element) => element.id === 'ring') as ShapeElement;
    editor.execute(patchElement('ring', { stroke: { ...ring.stroke!, width: 800 } }));
    const saved = await serializeV5Document(editor.document, editor.carry);
    expect(fallback(saved, 'ring')).toMatchObject({ strokeWidth: 0.8, zIndex: 6, groupId: 'badge' });
    expect(Object.keys(fallback(saved, 'ring'))).toEqual(Object.keys(fallback(fixture('after.mbs.json'), 'ring')));
  });

  it('writes the place and group the element has now, and gives a duplicate its source’s key order', async () => {
    const { document, carry } = open(fixture('before.mbs.json'));
    const editor = new EditorStore(document, carry);
    const command = duplicateElements(['ring']);
    editor.execute(command);
    const [copy] = command.copied!.keys();
    editor.execute(moveToGroup(['tie'], undefined));
    const saved = await serializeV5Document(editor.document, editor.carry);
    expect(Object.keys(fallback(saved, copy)).at(-1)).toBe('groupId');
    expect(fallback(saved, copy)).toMatchObject({ id: copy, zIndex: 7, groupId: 'badge' });
    expect(fallback(saved, 'tie')).not.toHaveProperty('groupId');
    expect(fallback(saved, 'tie').zIndex).toBe(5);
  });

  it('writes zIndex before visible and groupId after locked for an element the file did not hold', async () => {
    const document = defaultDocument('2026-12-28T00:00:00Z');
    activePage(document).elements = [
      { ...rectangle('dashed'), stroke: { paint: { type: 'solid', color: '#000000' }, width: 200, dash: 'dashed' } },
      group('g', ['dashed']),
    ] as LabelElement[];
    const saved = await serializeV5Document(document, emptyCarry());
    expect(Object.keys(fallback(saved, 'dashed')).slice(0, 7)).toEqual([
      'id',
      'name',
      'type',
      'transform',
      'zIndex',
      'visible',
      'locked',
    ]);
    expect(Object.keys(fallback(saved, 'dashed'))[7]).toBe('groupId');
  });
});

describe('the group links other commands keep', () => {
  const line = (id: string, x: number): LabelElement => ({
    id,
    name: id,
    type: 'line',
    transform: { x: x * 1000, y: 2_000, width: 4_000, height: 0, rotation: 0 },
    visible: true,
    locked: false,
    stroke: { paint: { type: 'solid', color: '#000000' }, width: 200 },
  });
  const path = (id: string, x: number): LabelElement => ({
    id,
    name: id,
    type: 'path',
    transform: { x: x * 1000, y: 0, width: 4_000, height: 4_000, rotation: 0 },
    visible: true,
    locked: false,
    stroke: { paint: { type: 'solid', color: '#000000' }, width: 200 },
    commands: [
      { kind: 'M', values: [0, 0] },
      { kind: 'L', values: [1, 1] },
    ],
  });

  it('copies a group with its children, and pastes them in one step that one undo takes back', () => {
    const editor = new EditorStore(label(), emptyCarry());
    const before = structuredClone(editor.document);
    expect(copyElements(editor.document, ['g'], editor.carry)).toBe(3);
    const { elements: pasted } = pasteElements(undefined, editor.carry);
    expect(pasted.map((element) => element.name)).toEqual(['g copy', 'c copy', 'e copy']);
    const copy = pasted[0] as Extract<LabelElement, { type: 'group' }>;
    expect(copy.children).toEqual([pasted[1].id, pasted[2].id]);
    editor.execute(addElements(pasted));
    expect(ids(editor.document).slice(-3)).toEqual(pasted.map((element) => element.id));
    assertGroupInvariants(editor.document);
    editor.undo();
    expect(editor.document).toEqual(before);
    // A child copied without its group is pasted at the root.
    copyElements(editor.document, ['c'], editor.carry);
    const [alone] = pasteElements(undefined, editor.carry).elements;
    editor.execute(addElements([alone]));
    expect(parentGroup(editor.document, alone.id)).toBeUndefined();
  });

  it('gives each record’s copy of a group the copies of its children', () => {
    const document = label();
    activePage(document).zones = [{ id: 'left', name: 'Left', x: 0, y: 0, width: 20, height: 20 }].map(zoneFromMm);
    document.data = { fields: [{ key: 'name' }], records: [{ name: 'A' }, { name: 'B' }], previewRecord: 0 };
    const pages = materializeZonePages(document, pageZones(document));
    const groups = pages.flatMap((page) => activePage(page).elements.filter((element) => element.type === 'group'));
    expect(groups.map((copy) => copy.children)).toEqual([
      ['c:record:0:zone:left', 'e:record:0:zone:left'],
      ['c:record:1:zone:left', 'e:record:1:zone:left'],
    ]);
    for (const page of pages) assertGroupInvariants(page);
  });

  it('takes joined lines and paths out of their groups', () => {
    const lines = defaultDocument('2026-12-28T00:00:00Z');
    activePage(lines).elements = [line('l1', 0), line('l2', 4), group('g', ['l1', 'l2'])];
    const joined = joinLineElements(['l1', 'l2']).apply(lines);
    expect(children(joined, 'g')).toEqual(['l1']);
    expect(activePage(joined).elements.find((element) => element.id === 'l1')?.type).toBe('path');
    assertGroupInvariants(joined);
    const paths = defaultDocument('2026-12-28T00:00:00Z');
    activePage(paths).elements = [path('p1', 0), path('p2', 4), group('g', ['p1', 'p2'])];
    const merged = joinPathElements(['p1', 'p2']).apply(paths);
    expect(children(merged, 'g')).toEqual(['p1']);
    assertGroupInvariants(merged);
  });

  it('gives an element listed by two groups the lower group as its parent', () => {
    // The commands never write this; a file may hold it, and the index then takes the first group in paint order.
    const document = defaultDocument('2026-12-28T00:00:00Z');
    activePage(document).elements = [rectangle('a'), group('low', ['a']), group('high', ['a'])];
    expect(indexDocument(document).parent.get('a')?.id).toBe('low');
    expect(parentGroup(document, 'a')?.id).toBe('low');
  });
});
