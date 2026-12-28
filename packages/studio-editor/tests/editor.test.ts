// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  activePage,
  addElement,
  addResource,
  alignElements,
  alignElementsToBounds,
  assertGroupInvariants,
  createGroup,
  defaultDocument,
  fromSdkDocument,
  distributeElements,
  DocumentHistory,
  duplicateElements,
  groupElements,
  insertPathNode,
  deletePathNode,
  moveElements,
  moveToGroup,
  pathOperation,
  joinPathElements,
  rebasePathCommands,
  patchElement,
  removeElements,
  resizeElements,
  setLocked,
  setVisibility,
  toSdkDocument,
  ungroup,
  parentGroup,
  type LabelDocument,
  type LabelElement,
} from '../src/index.js';
import { setPathSegmentKind } from '../src/core/geometry/path-operations.js';
import { emptyCarry } from '../src/core/v5-carry.js';
import { transformFromMm } from '../src/model/units.js';
import type { ResourceFile } from '../src/model/model.js';
import { zoneFromMm } from './helpers/page.js';

/** The element at `index` of the page of `document`, when it is of `type` (story E3-14 moved the elements). */
const typed = <T extends LabelElement['type']>(document: LabelDocument, type: T, index = 0) => {
  const element = activePage(document).elements[index];
  return element?.type === type ? (element as Extract<LabelElement, { type: T }>) : undefined;
};
const shape = (id: string, x: number): LabelElement => ({
  id,
  name: id,
  type: 'rectangle',
  transform: transformFromMm({ x, y: 1, width: 5, height: 5, rotation: 0 }),
  visible: true,
  locked: false,
  stroke: { paint: { type: 'solid', color: '#000000' }, width: 200 },
});

it('converts path segments between straight and cubic geometry', () => {
  const line = [
    { kind: 'M' as const, values: [0, 0] as [number, number] },
    { kind: 'L' as const, values: [1, 1] as [number, number] },
  ];
  const curve = setPathSegmentKind(line, 1, 'curve');
  expect(curve[1]).toMatchObject({
    kind: 'C',
    values: [0.3333333333333333, 0.3333333333333333, 0.6666666666666666, 0.6666666666666666, 1, 1],
  });
  expect(setPathSegmentKind(curve, 1, 'line')).toEqual(line);
});

it('rebases edited path bounds without clamping horizontal geometry', () => {
  const rebased = rebasePathCommands(
    [
      { kind: 'M', values: [0.2, 0.5] },
      { kind: 'L', values: [1.5, 0.5] },
    ],
    transformFromMm({ x: 10, y: 5, width: 10, height: 5, rotation: 0 }),
  );
  expect(rebased.transform).toMatchObject({ x: 12_000, width: 13_000, height: 100 });
  expect(rebased.commands).toEqual([
    { kind: 'M', values: [0, 0.5] },
    { kind: 'L', values: [1, 0.5] },
  ]);
});
it('joins compatible path elements into one editable path', () => {
  const document = defaultDocument('2026-01-01T00:00:00Z');
  const makePath = (id: string, x: number): LabelElement => ({
    id,
    name: id,
    type: 'path',
    transform: transformFromMm({ x, y: 1, width: 2, height: 2, rotation: 0 }),
    visible: true,
    locked: false,
    stroke: { paint: { type: 'solid', color: '#000000' }, width: 200 },
    commands: [
      { kind: 'M', values: [0, 0] },
      { kind: 'L', values: [1, 1] },
    ],
  });
  activePage(document).elements = [makePath('a', 1), makePath('b', 5)];
  const joined = joinPathElements(['a', 'b']).apply(document);
  expect(activePage(joined).elements).toHaveLength(1);
  expect(activePage(joined).elements[0].type).toBe('path');
  expect(
    (activePage(joined).elements[0] as Extract<LabelElement, { type: 'path' }>).commands.filter(
      (command) => command.kind === 'M',
    ),
  ).toHaveLength(2);
});
describe('editor commands and history', () => {
  it('undoes and redoes immutable edits', () => {
    const original = defaultDocument('2026-01-01T00:00:00Z');
    const history = new DocumentHistory(original);
    history.execute(addElement(shape('a', 2)));
    history.execute(moveElements(['a'], { x: 3, y: 4 }));
    expect(activePage(history.document).elements[0].transform.x).toBe(5000);
    expect(activePage(history.undo().document).elements[0].transform.x).toBe(2000);
    expect(activePage(history.redo().document).elements[0].transform.x).toBe(5000);
    expect(activePage(original).elements).toHaveLength(0);
  });
  it('does not record no-op commands and coalesces consecutive moves', () => {
    const document = defaultDocument('2026-01-01T00:00:00Z');
    activePage(document).elements = [shape('a', 2)];
    activePage(document).elements[0].locked = true;
    const history = new DocumentHistory(document);
    history.execute(moveElements(['a'], { x: 1, y: 1 }));
    expect(history.state.canUndo).toBe(false);
    activePage(document).elements[0].locked = false;
    history.replace(document);
    history.execute(moveElements(['a'], { x: 1, y: 0 }));
    history.execute(moveElements(['a'], { x: 2, y: 0 }));
    expect(activePage(history.document).elements[0].transform.x).toBe(5000);
    expect(activePage(history.undo().document).elements[0].transform.x).toBe(2000);
  });
  it('returns the same document for no-op commands and shares resources across undo entries', async () => {
    const raw = JSON.parse(
      await readFile(
        resolve(dirname(fileURLToPath(import.meta.url)), '../../../tests/fixtures/product-label.mbs.json'),
        'utf8',
      ),
    );
    // The v5 file read as a document: the model holds the page, which the file does not (story E3-14).
    const read = fromSdkDocument(raw);
    const target = activePage(read).elements[0].id;
    activePage(read).elements[1].locked = true;
    const history = new DocumentHistory(read);
    const original = history.document;
    expect(original.resources.length).toBeGreaterThan(0);
    history.execute(moveElements([activePage(read).elements[1].id], { x: 1, y: 1 }));
    expect(history.document).toBe(original);
    expect(history.state.canUndo).toBe(false);
    for (let step = 0; step < 100; step++) history.execute(moveElements([target], { x: 0.1, y: 0 }));
    expect(history.document).not.toBe(original);
    expect(history.document.resources).toBe(original.resources);
    expect(history.document.fonts).toBe(original.fonts);
    history.undo();
    expect(history.document.resources).toBe(original.resources);
  });
  it('coalesces repeated edits with the same key into one undo step', () => {
    const document = defaultDocument('2026-01-01T00:00:00Z');
    activePage(document).elements = [shape('a', 2)];
    const history = new DocumentHistory(document);
    for (let step = 0; step < 100; step++) history.execute(patchElement('a', { name: `name ${step}` }));
    expect(activePage(history.document).elements[0].name).toBe('name 99');
    history.undo();
    expect(activePage(history.document).elements[0].name).toBe('a');
    expect(history.state.canUndo).toBe(false);
  });
  it('restores the state kept beside the documents with them, and takes a change to it alone as a step', () => {
    // The editor keeps its carry's document values so (story E3-14): a change to the page can change them as it applies.
    let side = { held: 0 };
    const history = new DocumentHistory(defaultDocument('2026-01-01T00:00:00Z'), 100, {
      read: () => structuredClone(side),
      restore: (state) => (side = structuredClone(state as typeof side)),
    });
    const hold = (coalesceKey?: string) => ({
      label: 'Hold',
      coalesceKey,
      apply: (document: LabelDocument) => {
        side.held += 1;
        return document;
      },
    });
    history.execute(hold());
    expect(history.state.canUndo).toBe(true);
    history.execute(hold('roll'));
    history.execute(hold('roll'));
    expect(side.held).toBe(3);
    history.undo();
    expect(side.held).toBe(1);
    history.undo();
    expect(side.held).toBe(0);
    expect(history.state.canUndo).toBe(false);
    history.redo();
    history.redo();
    expect(side.held).toBe(3);
    // A command that changes neither the document nor the state is no step.
    history.execute({ label: 'Nothing', apply: (document: LabelDocument) => document });
    expect(history.undo().undoLabel).toBe('Hold');
    expect(side.held).toBe(1);
  });
  it('aligns, distributes, groups, and removes selections', () => {
    let doc = defaultDocument();
    activePage(doc).elements = [shape('a', 0), shape('b', 10), shape('c', 30)];
    doc = alignElements(['a', 'b', 'c'], 'top').apply(doc);
    doc = distributeElements(['a', 'b', 'c'], 'horizontal').apply(doc);
    expect(activePage(doc).elements[1].transform.x).toBe(15_000);
    doc = groupElements(['a', 'b']).apply(doc);
    const group = activePage(doc).elements.find((item) => item.type === 'group');
    expect(group && group.type === 'group' && group.children).toEqual(['a', 'b']);
    doc = removeElements(['a']).apply(doc);
    expect(activePage(doc).elements.some((item) => item.id === 'a')).toBe(false);
  });
  it('simplifies and offsets closed paths through undoable commands', () => {
    const doc = defaultDocument();
    activePage(doc).elements = [
      {
        id: 'path',
        name: 'path',
        type: 'path',
        transform: transformFromMm({ x: 5, y: 5, width: 10, height: 10, rotation: 0 }),
        visible: true,
        locked: false,
        stroke: { paint: { type: 'solid', color: '#000000' }, width: 200 },
        fill: { type: 'solid', color: '#000000' },
        commands: [
          { kind: 'M', values: [0, 0] },
          { kind: 'L', values: [0.5, 0] },
          { kind: 'L', values: [1, 0] },
          { kind: 'L', values: [1, 1] },
          { kind: 'L', values: [0, 1] },
          { kind: 'Z', values: [] },
        ],
      },
    ];
    const simplified = pathOperation('path', { kind: 'simplify', toleranceMm: 0.1 }).apply(doc);
    expect(typed(simplified, 'path')?.commands).toHaveLength(5);
    const offset = pathOperation('path', { kind: 'offset', distanceMm: 1 }).apply(simplified);
    expect(activePage(offset).elements[0]).toMatchObject({
      transform: { x: 4000, y: 4000, width: 12_000, height: 12_000 },
    });
    const inset = pathOperation('path', { kind: 'inset', distanceMm: 1 }).apply(offset);
    expect(activePage(inset).elements[0]).toMatchObject({
      transform: { x: 5000, y: 5000, width: 10_000, height: 10_000 },
    });
  });
  it('reverses path direction without changing its bounds', () => {
    const document = defaultDocument();
    activePage(document).elements = [
      {
        id: 'path',
        name: 'path',
        type: 'path',
        transform: transformFromMm({ x: 1, y: 2, width: 10, height: 8, rotation: 0 }),
        visible: true,
        locked: false,
        stroke: { paint: { type: 'solid', color: '#000000' }, width: 200 },
        fill: { type: 'solid', color: '#000000' },
        commands: [
          { kind: 'M', values: [0, 0] },
          { kind: 'L', values: [0.5, 0] },
          { kind: 'C', values: [0.5, 1, 1, 1, 1, 0] },
          { kind: 'Z', values: [] },
        ],
      },
    ];
    const result = pathOperation('path', { kind: 'reverse' }).apply(document);
    expect(activePage(result).elements[0]).toMatchObject({
      transform: { x: 1000, y: 2000, width: 10_000, height: 8000 },
    });
    expect(typed(result, 'path')?.commands).toEqual([
      { kind: 'M', values: [1, 0] },
      { kind: 'C', values: [1, 1, 0.5, 1, 0.5, 0] },
      { kind: 'L', values: [0, 0] },
      { kind: 'Z', values: [] },
    ]);
  });
  it('inserts and deletes editable line nodes without changing the path box', () => {
    const document = defaultDocument();
    activePage(document).elements = [
      {
        id: 'path',
        name: 'path',
        type: 'path',
        transform: transformFromMm({ x: 1, y: 2, width: 10, height: 8, rotation: 0 }),
        visible: true,
        locked: false,
        stroke: { paint: { type: 'solid', color: '#000000' }, width: 200 },
        fill: { type: 'solid', color: '#000000' },
        commands: [
          { kind: 'M', values: [0, 0] },
          { kind: 'L', values: [1, 0] },
          { kind: 'L', values: [1, 1] },
          { kind: 'Z', values: [] },
        ],
      },
    ];
    const inserted = insertPathNode('path', 0, { x: 0.5, y: 0 }).apply(document);
    expect(typed(inserted, 'path')?.commands).toHaveLength(5);
    expect(typed(inserted, 'path')?.commands[1]).toEqual({
      kind: 'L',
      values: [0.5, 0],
    });
    const deleted = deletePathNode('path', 1).apply(inserted);
    expect(typed(deleted, 'path')?.commands).toHaveLength(4);
  });
  it('joins subpaths and breaks them at editable anchors', () => {
    const document = defaultDocument();
    activePage(document).elements = [
      {
        id: 'path',
        name: 'path',
        type: 'path',
        transform: transformFromMm({ x: 1, y: 2, width: 10, height: 8, rotation: 0 }),
        visible: true,
        locked: false,
        stroke: { paint: { type: 'solid', color: '#000000' }, width: 200 },
        fill: { type: 'solid', color: '#000000' },
        commands: [
          { kind: 'M', values: [0, 0] },
          { kind: 'L', values: [0.5, 0] },
          { kind: 'Z', values: [] },
          { kind: 'M', values: [0.5, 1] },
          { kind: 'L', values: [1, 1] },
          { kind: 'Z', values: [] },
        ],
      },
    ];
    const joined = pathOperation('path', { kind: 'join' }).apply(document);
    expect(typed(joined, 'path')?.commands.filter((item) => item.kind === 'M')).toHaveLength(1);
    const broken = pathOperation('path', { kind: 'break', commandIndex: 1 }).apply(joined);
    expect(typed(broken, 'path')?.commands.filter((item) => item.kind === 'M')).toHaveLength(2);
  });
  it('converts line nodes to smooth curves and back to corners', () => {
    const document = defaultDocument();
    activePage(document).elements = [
      {
        id: 'path',
        name: 'path',
        type: 'path',
        transform: transformFromMm({ x: 1, y: 2, width: 10, height: 8, rotation: 0 }),
        visible: true,
        locked: false,
        stroke: { paint: { type: 'solid', color: '#000000' }, width: 200 },
        fill: { type: 'solid', color: '#000000' },
        commands: [
          { kind: 'M', values: [0, 0] },
          { kind: 'L', values: [0.5, 0.5] },
          { kind: 'L', values: [1, 0] },
          { kind: 'Z', values: [] },
        ],
      },
    ];
    const smooth = pathOperation('path', { kind: 'smooth', commandIndex: 1 }).apply(document);
    expect(typed(smooth, 'path')?.commands[1].kind).toBe('C');
    const corner = pathOperation('path', { kind: 'corner', commandIndex: 1 }).apply(smooth);
    expect(typed(corner, 'path')?.commands[1]).toEqual({
      kind: 'L',
      values: [0.5, 0.5],
    });
  });
  it('allocates a stable group identity before applying the command', () => {
    const original = defaultDocument();
    activePage(original).elements = [shape('a', 0), shape('b', 10)];
    const command = groupElements(['a', 'b']);
    const first = command.apply(original);
    const second = command.apply(original);
    expect(activePage(first).elements.find((item) => item.type === 'group')?.id).toBe(command.createdId);
    expect(activePage(second).elements.find((item) => item.type === 'group')?.id).toBe(command.createdId);
  });
  it('moves a selected group and its children as one unit', () => {
    let doc = defaultDocument();
    activePage(doc).elements = [shape('a', 0), shape('b', 10)];
    doc = groupElements(['a', 'b']).apply(doc);
    const group = activePage(doc).elements.find((item) => item.type === 'group')!;
    doc = moveElements([group.id], { x: 2, y: -1 }).apply(doc);
    expect(activePage(doc).elements.find((item) => item.id === 'a')?.transform).toMatchObject({ x: 2000, y: 0 });
    expect(activePage(doc).elements.find((item) => item.id === 'b')?.transform).toMatchObject({ x: 12_000, y: 0 });
    expect(activePage(doc).elements.find((item) => item.id === group.id)?.transform).toMatchObject({ x: 2000, y: 0 });
  });
  it('resizes and aligns a selected group with all of its children', () => {
    let doc = defaultDocument();
    activePage(doc).elements = [shape('a', 0), shape('b', 10)];
    doc = groupElements(['a', 'b']).apply(doc);
    const group = activePage(doc).elements.find((item) => item.type === 'group')!;
    doc = resizeElements([group.id], { x: 0, y: 1, width: 30, height: 10 }).apply(doc);
    expect(activePage(doc).elements.find((item) => item.id === 'a')?.transform).toMatchObject({
      x: 0,
      width: 10_000,
      height: 10_000,
    });
    expect(activePage(doc).elements.find((item) => item.id === 'b')?.transform).toMatchObject({
      x: 20_000,
      width: 10_000,
      height: 10_000,
    });
    doc = alignElementsToBounds([group.id], 'right', { x: 0, y: 0, width: 50, height: 30 }).apply(doc);
    expect(activePage(doc).elements.find((item) => item.id === group.id)?.transform.x).toBe(20_000);
    expect(activePage(doc).elements.find((item) => item.id === 'a')?.transform.x).toBe(20_000);
    expect(activePage(doc).elements.find((item) => item.id === 'b')?.transform.x).toBe(40_000);
  });
  it('asks the printer to preserve the aspect ratio of artwork the canvas letterboxes', () => {
    const doc = defaultDocument();
    const art: ResourceFile = {
      sha256: 'art',
      name: 'art.svg',
      mediaType: 'image/svg+xml',
      byteLength: 0,
      dataBase64: '',
    };
    doc.resources = [art];
    const base = {
      transform: transformFromMm({ x: 1, y: 1, width: 20, height: 10, rotation: 0 }),
      visible: true,
      locked: false,
    };
    activePage(doc).elements = [
      { ...base, id: 'svg', name: 'svg', type: 'svg', resource: 'art' },
      { ...base, id: 'contain', name: 'contain', type: 'image', resource: 'art', fit: 'contain' },
      { ...base, id: 'stretch', name: 'stretch', type: 'image', resource: 'art', fit: 'stretch' },
      {
        ...base,
        id: 'zoned',
        name: 'zoned',
        type: 'svg',
        resource: 'art',
        constraints: [{ kind: 'zone', value: 'right' }],
      },
    ];
    const canonical = toSdkDocument(doc, emptyCarry());
    const constraints = (id: string) => canonical.elements.find((item) => item.id === id)?.constraints;
    expect(constraints('svg')).toMatchObject({ preserveAspect: true });
    expect(constraints('contain')).toMatchObject({ preserveAspect: true });
    expect(constraints('stretch')).toBeNull();
    expect(constraints('zoned')).toMatchObject({ preserveAspect: true, zone: 'right' });
  });
  it('creates empty groups and moves elements in and out of them without moving them on the label', () => {
    let doc = defaultDocument();
    activePage(doc).elements = [shape('a', 0), shape('b', 10)];
    const created = createGroup('Header');
    doc = created.apply(doc);
    const group = activePage(doc).elements.find((item) => item.id === created.createdId)!;
    expect(group).toMatchObject({ type: 'group', name: 'Header', children: [], transform: { width: 0, height: 0 } });
    doc = moveToGroup(['a', 'b'], group.id).apply(doc);
    expect(activePage(doc).elements.find((item) => item.id === 'a')).toMatchObject({ transform: { x: 0, y: 1000 } });
    expect(parentGroup(doc, 'a')?.id).toBe(group.id);
    expect(activePage(doc).elements.find((item) => item.id === group.id)).toMatchObject({
      children: ['a', 'b'],
      transform: { x: 0, y: 1000, width: 15_000, height: 5000 },
    });
    expect(() => assertGroupInvariants(doc)).not.toThrow();
    doc = moveToGroup(['a'], undefined).apply(doc);
    expect(parentGroup(doc, 'a')).toBeUndefined();
    expect(activePage(doc).elements.find((item) => item.id === group.id)).toMatchObject({
      children: ['b'],
      transform: { x: 10_000, width: 5000 },
    });
    expect(() => moveToGroup([group.id], group.id).apply(doc)).toThrow(/itself/);
    const inner = createGroup();
    doc = inner.apply(doc);
    doc = moveToGroup([inner.createdId], group.id).apply(doc);
    expect(() => moveToGroup([group.id], inner.createdId).apply(doc)).toThrow(/itself/);
  });
  it('keeps group bounds fitted to their children after any edit', () => {
    let doc = defaultDocument();
    activePage(doc).elements = [shape('a', 0), shape('b', 10)];
    const command = groupElements(['a', 'b']);
    doc = command.apply(doc);
    doc = moveElements(['b'], { x: 20, y: 9 }).apply(doc);
    expect(activePage(doc).elements.find((item) => item.id === command.createdId)?.transform).toMatchObject({
      x: 0,
      y: 1000,
      width: 35_000,
      height: 14_000,
    });
    doc = resizeElements(['a'], { x: 0, y: 1, width: 2, height: 2 }).apply(doc);
    doc = removeElements(['b']).apply(doc);
    expect(activePage(doc).elements.find((item) => item.id === command.createdId)?.transform).toMatchObject({
      x: 0,
      y: 1000,
      width: 2000,
      height: 2000,
    });
  });
  it('inherits lock and visibility from enclosing groups', () => {
    let doc = defaultDocument();
    activePage(doc).elements = [shape('a', 0), shape('b', 10)];
    const command = groupElements(['a', 'b']);
    doc = command.apply(doc);
    doc = setLocked([command.createdId], true).apply(doc);
    doc = moveElements(['a'], { x: 5, y: 5 }).apply(doc);
    expect(activePage(doc).elements.find((item) => item.id === 'a')?.transform).toMatchObject({ x: 0, y: 1000 });
    doc = setLocked([command.createdId], false).apply(doc);
    doc = setVisibility([command.createdId], false).apply(doc);
    const canonical = toSdkDocument(doc, emptyCarry());
    expect(canonical.elements.find((item) => item.id === 'a')).toMatchObject({ visible: false });
    expect(activePage(doc).elements.find((item) => item.id === 'a')?.visible).toBe(true);
  });
  it('serializes logical group containers without translating their root-coordinate children twice', () => {
    let doc = defaultDocument();
    activePage(doc).elements = [shape('a', 0), shape('b', 10)];
    doc = groupElements(['a', 'b']).apply(doc);
    const group = activePage(doc).elements.find((item) => item.type === 'group')!;
    doc = alignElementsToBounds([group.id], 'right', { x: 0, y: 0, width: 50, height: 30 }).apply(doc);
    const canonical = toSdkDocument(doc, emptyCarry());
    const encodedGroup = canonical.elements.find((item) => item.id === group.id)!;
    expect(encodedGroup.transform).toMatchObject({ x: 0, y: 0, rotationMillidegrees: 0 });
    expect(canonical.elements.find((item) => item.id === 'a')?.transform).toMatchObject({ x: 35000 });
    expect(canonical.elements.find((item) => item.id === 'b')?.transform).toMatchObject({ x: 45000 });
  });
  it('aligns and resizes zone-local elements in root coordinates without applying the zone twice', () => {
    let doc = defaultDocument();
    const zone = { id: 'right', name: 'Right', x: 20, y: 5, width: 20, height: 15 };
    activePage(doc).zones = [zone].map(zoneFromMm);
    const zoned = shape('a', 3);
    zoned.constraints = [{ kind: 'zone', value: 'right' }];
    activePage(doc).elements = [zoned];
    doc = alignElementsToBounds(['a'], 'left', zone).apply(doc);
    expect(activePage(doc).elements[0].transform.x).toBe(0);
    doc = alignElementsToBounds(['a'], 'bottom', zone).apply(doc);
    expect(activePage(doc).elements[0].transform.y).toBe(10_000);
    doc = resizeElements(['a'], { x: 20, y: 5, width: 10, height: 8 }).apply(doc);
    expect(activePage(doc).elements[0].transform).toMatchObject({ x: 0, y: 0, width: 10_000, height: 8000 });
  });
  it('calculates group bounds from zone-local children in root coordinates', () => {
    let doc = defaultDocument();
    activePage(doc).zones = [{ id: 'right', name: 'Right', x: 20, y: 5, width: 20, height: 15 }].map(zoneFromMm);
    const a = shape('a', 1);
    const b = shape('b', 9);
    a.constraints = [{ kind: 'zone', value: 'right' }];
    b.constraints = [{ kind: 'zone', value: 'right' }];
    activePage(doc).elements = [a, b];
    const command = groupElements(['a', 'b']);
    doc = command.apply(doc);
    expect(activePage(doc).elements.find((item) => item.id === command.createdId)?.transform).toMatchObject({
      x: 21_000,
      y: 6000,
      width: 13_000,
      height: 5000,
    });
  });
  it('aligns a group of zone-local children inside that zone', () => {
    let doc = defaultDocument();
    const zone = { id: 'right', name: 'Right', x: 20, y: 5, width: 20, height: 15 };
    activePage(doc).zones = [zone].map(zoneFromMm);
    const a = shape('a', 1);
    const b = shape('b', 9);
    a.constraints = [{ kind: 'zone', value: 'right' }];
    b.constraints = [{ kind: 'zone', value: 'right' }];
    activePage(doc).elements = [a, b];
    const command = groupElements(['a', 'b']);
    doc = command.apply(doc);
    doc = alignElementsToBounds([command.createdId], 'right', zone).apply(doc);
    expect(activePage(doc).elements.find((item) => item.id === command.createdId)?.transform.x).toBe(27_000);
    expect(activePage(doc).elements.find((item) => item.id === 'a')?.transform.x).toBe(7000);
    expect(activePage(doc).elements.find((item) => item.id === 'b')?.transform.x).toBe(15_000);
  });
  it('ungroups surviving children when their group is deleted', () => {
    let doc = defaultDocument();
    activePage(doc).elements = [shape('a', 0), shape('b', 10)];
    doc = groupElements(['a', 'b']).apply(doc);
    const group = activePage(doc).elements.find((item) => item.type === 'group')!;
    doc = removeElements([group.id]).apply(doc);
    expect(activePage(doc).elements.map((item) => item.id)).toEqual(['a', 'b']);
    expect(activePage(doc).elements.every((item) => parentGroup(doc, item.id) === undefined)).toBe(true);
    expect(() => assertGroupInvariants(doc)).not.toThrow();
  });
  it('duplicates a complete group subtree with internally consistent IDs', () => {
    let doc = defaultDocument();
    activePage(doc).elements = [shape('a', 0), shape('b', 10)];
    doc = groupElements(['a', 'b']).apply(doc);
    const original = activePage(doc).elements.find((item) => item.type === 'group')!;
    doc = duplicateElements([original.id]).apply(doc);
    const groups = activePage(doc).elements.filter((item) => item.type === 'group');
    expect(groups).toHaveLength(2);
    const duplicate = groups.find((item) => item.id !== original.id)!;
    expect(duplicate.children).toHaveLength(2);
    expect(duplicate.children).not.toEqual(original.children);
    for (const id of duplicate.children) expect(parentGroup(doc, id)?.id).toBe(duplicate.id);
    expect(() => assertGroupInvariants(doc)).not.toThrow();
  });
  it('promotes children into the parent when ungrouping a nested group', () => {
    let doc = defaultDocument();
    activePage(doc).elements = [shape('a', 0), shape('b', 10), shape('c', 20)];
    doc = groupElements(['a', 'b']).apply(doc);
    const inner = activePage(doc).elements.find((item) => item.type === 'group')!;
    doc = groupElements([inner.id, 'c']).apply(doc);
    const outer = activePage(doc).elements.find((item) => item.type === 'group' && item.id !== inner.id)!;
    doc = ungroup(inner.id).apply(doc);
    const savedOuter = activePage(doc).elements.find((item) => item.id === outer.id);
    expect(savedOuter?.type === 'group' && savedOuter.children).toEqual(['a', 'b', 'c']);
    expect(parentGroup(doc, 'a')?.id).toBe(outer.id);
    expect(() => assertGroupInvariants(doc)).not.toThrow();
  });
  it('rejects generic patches to identity and group links', () => {
    const doc = defaultDocument();
    activePage(doc).elements = [shape('a', 0)];
    expect(() => patchElement('a', { id: 'replacement' }).apply(doc)).toThrow(/dedicated command/);
    expect(() => patchElement('a', { children: ['missing'] } as Partial<LabelElement>).apply(doc)).toThrow(
      /dedicated command/,
    );
    expect(() => patchElement('a', { groupId: 'missing' } as Partial<LabelElement>).apply(doc)).toThrow(
      /dedicated command/,
    );
  });
  it('keeps one resource, with the first name and origin, when identical bytes are added again (W6)', () => {
    let doc = defaultDocument();
    const first = {
      sha256: 'same-content',
      name: 'photo.png',
      mediaType: 'image/png',
      byteLength: 1,
      origin: { key: 'browser::resource/a', source: 'browser' },
      dataBase64: 'AA==',
    };
    const second = { ...first, name: 'photo copy.png', origin: undefined };
    doc = addResource(first).apply(doc);
    const same = addResource(second).apply(doc);
    expect(same).toBe(doc);
    // The document holds no bytes (story E3-20).
    const { dataBase64: _bytes, ...metadata } = first;
    expect(same.resources).toEqual([metadata]);
  });
});
