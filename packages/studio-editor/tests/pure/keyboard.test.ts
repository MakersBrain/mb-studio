// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it, vi } from 'vitest';
import { addElement, patchElement } from '../../src/core/commands.js';
import { defaultToolDefaults, insertElement, type InsertType } from '../../src/core/insert.js';
import { ZOOM_STEP } from '../../src/core/view.js';
import { activePage, defaultDocument, type Id, type PathElement } from '../../src/model/model.js';
import { transformFromMm } from '../../src/model/units.js';
import { createEditorKeys, type KeyboardEditor } from '../../src/ui/shell/keyboard.js';

type Patch = { zoomMode?: 'fit' | 'manual'; showRulers?: boolean; showMeasure?: boolean };

/** An editor without Svelte: commands apply in place and the history and view calls are recorded. */
function plainEditor() {
  let document = defaultDocument();
  const selection = new Set<Id>();
  const executed: string[] = [];
  const view = {
    zoom: 2,
    pan: { x: 0, y: 0 },
    viewport: { width: 400, height: 300 },
    gridSize: 1,
    showRulers: true,
    showMeasure: false,
  };
  const editor = {
    get document() {
      return document;
    },
    selection,
    get selectedElements() {
      return activePage(document).elements.filter((element) => selection.has(element.id));
    },
    nodeSelection: { keys: new Set<string>() } as { pathId?: Id; keys: Set<string> },
    tool: undefined as InsertType | undefined,
    view,
    screenScale: 3,
    toolDefaults: defaultToolDefaults(),
    executed,
    execute(command) {
      executed.push(command.label);
      document = command.apply(document);
    },
    select(ids, additive = false) {
      if (!additive) selection.clear();
      for (const id of ids) selection.add(id);
    },
    clearSelection() {
      selection.clear();
      editor.nodeSelection = { keys: new Set() };
    },
    clearNodeSelection() {
      editor.nodeSelection = { keys: new Set() };
    },
    setTool(tool) {
      editor.tool = tool;
    },
    undo: vi.fn(),
    redo: vi.fn(),
    setZoom: vi.fn(),
    setView: vi.fn((patch: Patch) => Object.assign(view, patch)),
  } satisfies KeyboardEditor & { executed: string[] };
  return editor;
}

type Init = Partial<Pick<KeyboardEvent, 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey' | 'code'>> & {
  target?: { tagName: string; isContentEditable?: boolean; closest?(selector: string): object | null };
};
/** A key press as the window handler sees it; `defaultPrevented` records whether the shortcut claimed it. */
function press(handler: (event: KeyboardEvent) => void, key: string, init: Init = {}) {
  const event = {
    key,
    code: init.code ?? '',
    ctrlKey: init.ctrlKey ?? false,
    metaKey: init.metaKey ?? false,
    shiftKey: init.shiftKey ?? false,
    altKey: init.altKey ?? false,
    target: { isContentEditable: false, ...(init.target ?? { tagName: 'BODY' }) },
    defaultPrevented: false,
    preventDefault() {
      event.defaultPrevented = true;
    },
  };
  handler(event as unknown as KeyboardEvent);
  return event;
}

function setup(root: { checkVisibility?(): boolean } | undefined = { checkVisibility: () => true }) {
  const editor = plainEditor();
  const toggleShortcuts = vi.fn();
  const keys = createEditorKeys({ editor, root: () => root, toggleShortcuts });
  const a = insertElement(editor, 'rectangle');
  const b = insertElement(editor, 'ellipse');
  editor.clearSelection();
  return { editor, keys, toggleShortcuts, a, b };
}

function addPath(editor: ReturnType<typeof plainEditor>) {
  const path: PathElement = {
    id: 'path',
    name: 'Path',
    type: 'path',
    transform: transformFromMm({ x: 5, y: 5, width: 10, height: 10, rotation: 0 }),
    visible: true,
    locked: false,
    stroke: { paint: { type: 'solid', color: '#000000' }, width: 300 },
    commands: [
      { kind: 'M', values: [0, 0] },
      { kind: 'L', values: [1, 0] },
      { kind: 'L', values: [1, 1] },
      { kind: 'L', values: [0, 1] },
      { kind: 'Z', values: [] },
    ],
  };
  editor.execute(addElement(path));
  editor.select([path.id]);
  return path;
}
const pathOf = (editor: ReturnType<typeof plainEditor>) =>
  activePage(editor.document).elements.find((element) => element.id === 'path') as PathElement;

describe('editor keys: guards', () => {
  it('ignores every key while the editor is hidden, for example behind Review', () => {
    const { editor, keys, toggleShortcuts, a } = setup({ checkVisibility: () => false });
    editor.select([a.id]);
    for (const key of ['Delete', 'ArrowRight', 'r', '?', 'm'])
      expect(press(keys, key).defaultPrevented, key).toBe(false);
    expect(press(keys, 'z', { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(editor.executed).toEqual(['Add rectangle', 'Add ellipse']);
    expect(editor.undo).not.toHaveBeenCalled();
    expect(editor.tool).toBeUndefined();
    expect(toggleShortcuts).not.toHaveBeenCalled();
    expect(editor.view.showMeasure).toBe(false);
  });

  it('acts while the editor is visible, without a root yet, and where checkVisibility is missing', () => {
    for (const root of [{ checkVisibility: () => true }, undefined, {}]) {
      const { editor, keys, a } = setup(root);
      editor.select([a.id]);
      expect(press(keys, 'Delete').defaultPrevented).toBe(true);
      expect(activePage(editor.document).elements.map((element) => element.id)).not.toContain(a.id);
    }
  });

  it('leaves keys typed into form fields and editable text alone', () => {
    const targets = [
      { tagName: 'INPUT' },
      { tagName: 'TEXTAREA' },
      { tagName: 'SELECT' },
      { tagName: 'DIV', isContentEditable: true },
      { tagName: 'SPAN', isContentEditable: true },
    ];
    for (const target of targets) {
      const { editor, keys, toggleShortcuts, a } = setup();
      editor.select([a.id]);
      for (const key of ['Delete', 'Backspace', 'ArrowLeft', 'r', '?', ']'])
        expect(press(keys, key, { target }).defaultPrevented, `${target.tagName} ${key}`).toBe(false);
      expect(press(keys, 'a', { ctrlKey: true, target }).defaultPrevented).toBe(false);
      expect(activePage(editor.document).elements).toHaveLength(2);
      expect(editor.selection).toEqual(new Set([a.id]));
      expect(editor.tool).toBeUndefined();
      expect(toggleShortcuts).not.toHaveBeenCalled();
    }
  });

  it('leaves keys pressed in a modal dialog to the dialog, such as the import notice over the selection', () => {
    const { editor, keys, toggleShortcuts, a } = setup();
    editor.select([a.id]);
    const inDialog = {
      tagName: 'BUTTON',
      closest: (selector: string) => (selector === '[aria-modal="true"]' ? { role: 'dialog' } : null),
    };
    for (const key of ['Delete', 'Backspace', 'ArrowLeft', 'r', '?', ']', 'Escape'])
      expect(press(keys, key, { target: inDialog }).defaultPrevented, key).toBe(false);
    for (const key of ['z', 'a', 'c', 'v', 'd'])
      expect(press(keys, key, { ctrlKey: true, target: inDialog }).defaultPrevented, `Ctrl+${key}`).toBe(false);
    expect(editor.executed).toEqual(['Add rectangle', 'Add ellipse']);
    expect(editor.selection).toEqual(new Set([a.id]));
    expect(editor.undo).not.toHaveBeenCalled();
    expect(editor.tool).toBeUndefined();
    expect(toggleShortcuts).not.toHaveBeenCalled();
    // Outside the dialog the same key acts.
    expect(press(keys, 'Delete', { target: { tagName: 'BUTTON', closest: () => null } }).defaultPrevented).toBe(true);
    expect(activePage(editor.document).elements).toHaveLength(1);
  });

  it('acts on keys from buttons and other elements that are not form fields', () => {
    const { editor, keys, a } = setup();
    editor.select([a.id]);
    expect(press(keys, 'Delete', { target: { tagName: 'BUTTON' } }).defaultPrevented).toBe(true);
    expect(activePage(editor.document).elements).toHaveLength(1);
  });

  it('leaves unclaimed keys to the browser', () => {
    const { editor, keys } = setup();
    // Nothing selected: arrows scroll the page. Browser shortcuts such as Mod+R keep working.
    expect(press(keys, 'ArrowDown').defaultPrevented).toBe(false);
    expect(press(keys, 'r', { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(press(keys, '?', { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(press(keys, 'Escape').defaultPrevented).toBe(false);
    expect(press(keys, 'x').defaultPrevented).toBe(false);
    expect(editor.executed).toEqual(['Add rectangle', 'Add ellipse']);
  });

  it('changes nothing in Proof, which allows no edits, and still zooms, selects, copies and shows the shortcuts', () => {
    const editor = plainEditor();
    const toggleShortcuts = vi.fn();
    let proof = false;
    const keys = createEditorKeys({ editor, root: () => undefined, readOnly: () => proof, toggleShortcuts });
    const a = insertElement(editor, 'rectangle');
    press(keys, 'c', { ctrlKey: true });
    proof = true;
    const before = editor.document;
    const edits: [string, Init?][] = [
      ['Delete'],
      ['Backspace'],
      ['ArrowRight'],
      ['ArrowDown', { shiftKey: true }],
      ['ArrowRight', { ctrlKey: true }],
      ['ArrowLeft', { ctrlKey: true, altKey: true }],
      [']'],
      ['v', { ctrlKey: true }],
      ['v', { metaKey: true }],
      ['g', { ctrlKey: true }],
      ['G', { ctrlKey: true, shiftKey: true }],
      ['z', { ctrlKey: true }],
      ['Z', { metaKey: true, shiftKey: true }],
      ['y', { ctrlKey: true }],
      ['r'],
      ['p'],
    ];
    for (const [key, init] of edits) expect(press(keys, key, init).defaultPrevented, key).toBe(false);
    expect(editor.document).toBe(before);
    expect(editor.executed).toEqual(['Add rectangle']);
    expect(editor.undo).not.toHaveBeenCalled();
    expect(editor.redo).not.toHaveBeenCalled();
    expect(editor.tool).toBeUndefined();
    expect(editor.selection).toEqual(new Set([a.id]));
    // What changes no document still acts.
    press(keys, '=', { ctrlKey: true });
    press(keys, '0', { metaKey: true, code: 'Digit0' });
    press(keys, '!', { shiftKey: true, code: 'Digit1' });
    press(keys, 'R', { shiftKey: true, code: 'KeyR' });
    press(keys, 'm');
    press(keys, '?', { shiftKey: true, code: 'Slash' });
    press(keys, '-', { ctrlKey: true });
    press(keys, '@', { shiftKey: true, code: 'Digit2' });
    expect(editor.setZoom.mock.calls).toEqual([[ZOOM_STEP * 2], [3], [2 / ZOOM_STEP], [2]]);
    expect(editor.setView).toHaveBeenCalledWith({ zoomMode: 'fit' });
    expect(editor.view).toMatchObject({ showRulers: false, showMeasure: true });
    expect(toggleShortcuts).toHaveBeenCalledTimes(1);
    editor.clearSelection();
    expect(press(keys, 'a', { ctrlKey: true }).defaultPrevented).toBe(true);
    expect(editor.selection).toEqual(new Set([a.id]));
    // Renamed by the test, the rectangle copied in Proof is the one a paste in Design gives, not the one copied before.
    editor.execute(patchElement(a.id, { name: 'Copied in Proof' }));
    expect(press(keys, 'c', { ctrlKey: true }).defaultPrevented).toBe(true);
    // Escape still puts an armed tool away, though Proof arms none.
    editor.setTool('pen');
    expect(press(keys, 'Escape').defaultPrevented).toBe(true);
    expect(editor.tool).toBeUndefined();
    // Design again: the same keys edit.
    proof = false;
    press(keys, 'ArrowRight');
    press(keys, 'v', { ctrlKey: true });
    expect(editor.executed).toEqual(['Add rectangle', 'Edit element', 'Move elements', 'Add rectangle']);
    expect(activePage(editor.document).elements.map((element) => element.name)).toEqual([
      'Copied in Proof',
      'Copied in Proof copy',
    ]);
  });
});

describe('editor keys: shortcuts', () => {
  it('reads the editor on every key press, so a new editor prop takes effect', () => {
    const first = plainEditor();
    const second = plainEditor();
    let current = first;
    const keys = createEditorKeys({
      get editor() {
        return current;
      },
      root: () => undefined,
      toggleShortcuts: () => {},
    });
    current = second;
    press(keys, 'r');
    expect(second.tool).toBe('rectangle');
    expect(first.tool).toBeUndefined();
  });

  it('undoes and redoes with Mod+Z, Mod+Shift+Z and Mod+Y', () => {
    const { editor, keys } = setup();
    expect(press(keys, 'z', { ctrlKey: true }).defaultPrevented).toBe(true);
    expect(editor.undo).toHaveBeenCalledTimes(1);
    press(keys, 'Z', { metaKey: true, shiftKey: true });
    press(keys, 'y', { ctrlKey: true });
    expect(editor.redo).toHaveBeenCalledTimes(2);
  });

  it('selects all, copies and pastes offset copies that become the selection', () => {
    const { editor, keys, a, b } = setup();
    press(keys, 'a', { ctrlKey: true });
    expect(editor.selection).toEqual(new Set([a.id, b.id]));
    editor.select([a.id]);
    press(keys, 'c', { ctrlKey: true });
    expect(press(keys, 'v', { metaKey: true }).defaultPrevented).toBe(true);
    const [copy] = editor.selectedElements;
    expect(activePage(editor.document).elements).toHaveLength(3);
    expect(copy).toMatchObject({ name: `${a.name} copy`, type: 'rectangle' });
    expect(copy.id).not.toBe(a.id);
    expect(copy.transform.x).toBe(a.transform.x + 1000);
  });

  it('pastes a group with its children in one command', () => {
    const { editor, keys, a, b } = setup();
    editor.select([a.id, b.id]);
    press(keys, 'g', { ctrlKey: true });
    press(keys, 'c', { ctrlKey: true });
    const executed = editor.executed.length;
    press(keys, 'v', { ctrlKey: true });
    expect(editor.executed.slice(executed)).toEqual(['Add elements']);
    expect(activePage(editor.document).elements).toHaveLength(6);
  });

  it('groups with Mod+G and ungroups with Mod+Shift+G', () => {
    const { editor, keys, a, b } = setup();
    editor.select([a.id, b.id]);
    press(keys, 'g', { ctrlKey: true });
    expect(editor.selectedElements).toMatchObject([{ type: 'group', children: [a.id, b.id] }]);
    press(keys, 'G', { ctrlKey: true, shiftKey: true });
    expect(activePage(editor.document).elements.some((element) => element.type === 'group')).toBe(false);
    expect(editor.executed.slice(-2)).toEqual(['Group elements', 'Ungroup elements']);
  });

  it('zooms, fits, toggles the rulers and Measure', () => {
    const { editor, keys } = setup();
    press(keys, '0', { ctrlKey: true });
    expect(editor.setZoom).toHaveBeenLastCalledWith(3);
    press(keys, ')', { ctrlKey: true, code: 'Digit0' });
    expect(editor.setZoom).toHaveBeenLastCalledWith(3);
    press(keys, '=', { ctrlKey: true });
    expect(editor.setZoom).toHaveBeenLastCalledWith(2 * ZOOM_STEP);
    press(keys, '+', { metaKey: true });
    expect(editor.setZoom).toHaveBeenLastCalledWith(2 * ZOOM_STEP);
    press(keys, '-', { ctrlKey: true });
    expect(editor.setZoom).toHaveBeenLastCalledWith(2 / ZOOM_STEP);
    press(keys, '@', { shiftKey: true, code: 'Digit2' });
    expect(editor.setZoom).toHaveBeenLastCalledWith(2);
    press(keys, '!', { shiftKey: true, code: 'Digit1' });
    expect(editor.setView).toHaveBeenLastCalledWith({ zoomMode: 'fit' });
    press(keys, 'R', { shiftKey: true, code: 'KeyR' });
    expect(editor.view.showRulers).toBe(false);
    press(keys, 'm');
    expect(editor.view.showMeasure).toBe(true);
    expect(press(keys, 'M', { shiftKey: true }).defaultPrevented).toBe(false);
    expect(press(keys, 'm', { altKey: true }).defaultPrevented).toBe(false);
    expect(editor.view.showMeasure).toBe(true);
  });

  it('arms a tool with its letter, puts it away with the same letter or Escape', () => {
    const { editor, keys } = setup();
    press(keys, 'r');
    expect(editor.tool).toBe('rectangle');
    press(keys, 'R');
    expect(editor.tool).toBeUndefined();
    press(keys, 't');
    press(keys, 'e');
    expect(editor.tool).toBe('ellipse');
    expect(press(keys, 'Escape').defaultPrevented).toBe(true);
    expect(editor.tool).toBeUndefined();
    expect(press(keys, 'l', { shiftKey: true }).defaultPrevented).toBe(false);
  });

  it('toggles the shortcut viewer with ?', () => {
    const { keys, toggleShortcuts } = setup();
    expect(press(keys, '?', { shiftKey: true }).defaultPrevented).toBe(true);
    expect(toggleShortcuts).toHaveBeenCalledTimes(1);
  });

  it('deletes the selection with Delete or Backspace', () => {
    const { editor, keys, a, b } = setup();
    editor.select([a.id]);
    press(keys, 'Backspace');
    expect(activePage(editor.document).elements.map((element) => element.id)).toEqual([b.id]);
    expect(editor.selection.size).toBe(0);
  });

  it('nudges by 0.1 mm, or 1 mm with Shift', () => {
    const { editor, keys, a } = setup();
    editor.select([a.id]);
    const { x, y } = a.transform;
    press(keys, 'ArrowRight');
    press(keys, 'ArrowDown', { shiftKey: true });
    // Whole micrometres (story E3-10).
    expect(editor.selectedElements[0].transform.x).toBe(x + 100);
    expect(editor.selectedElements[0].transform.y).toBe(y + 1000);
  });

  it('returns an element to its start after a hundred nudges right then left (story E3-10)', () => {
    const { editor, keys, a } = setup();
    editor.select([a.id]);
    const start = structuredClone(a.transform);
    for (let i = 0; i < 100; i++) press(keys, 'ArrowRight');
    expect(editor.selectedElements[0].transform.x).toBe(start.x + 10_000);
    for (let i = 0; i < 100; i++) press(keys, 'ArrowLeft');
    expect(editor.selectedElements[0].transform).toEqual(start);
    // Past the label's edge the place is negative, still in whole micrometres.
    const steps = Math.ceil(start.y / 1000) + 3;
    for (let i = 0; i < steps; i++) press(keys, 'ArrowUp', { shiftKey: true });
    expect(editor.selectedElements[0].transform.y).toBe(start.y - steps * 1000);
    expect(editor.selectedElements[0].transform.y).toBeLessThan(0);
    for (let i = 0; i < steps; i++) press(keys, 'ArrowDown', { shiftKey: true });
    expect(editor.selectedElements[0].transform).toEqual(start);
  });

  it('resizes from the top-left with Mod+Arrow and keeps at least 0.1 mm', () => {
    const { editor, keys, a } = setup();
    editor.select([a.id]);
    const { width, height } = a.transform;
    press(keys, 'ArrowRight', { ctrlKey: true });
    press(keys, 'ArrowUp', { ctrlKey: true, shiftKey: true });
    expect(editor.selectedElements[0].transform).toMatchObject({ x: a.transform.x, y: a.transform.y });
    expect(editor.selectedElements[0].transform.width).toBe(width + 100);
    expect(editor.selectedElements[0].transform.height).toBe(height - 1000);
    for (let i = 0; i < 40; i++) press(keys, 'ArrowLeft', { ctrlKey: true, shiftKey: true });
    expect(editor.selectedElements[0].transform.width).toBe(100);
  });

  it('resizes a level line along its length with Mod+Arrow and leaves it on its row (story E3-52)', () => {
    const { editor, keys } = setup();
    const line = insertElement(editor, 'line');
    editor.select([line.id]);
    // A box of no height, which the selection's bounds take as they are: 0.002 mm high.
    expect(line.transform.height).toBe(2);
    const { x, y, width } = line.transform;
    for (let i = 0; i < 10; i++) press(keys, 'ArrowRight', { ctrlKey: true });
    press(keys, 'ArrowLeft', { ctrlKey: true, shiftKey: true });
    expect(editor.selectedElements[0].transform).toMatchObject({ x, y, width: width, height: 2 });
    press(keys, 'ArrowRight', { ctrlKey: true, shiftKey: true });
    expect(editor.selectedElements[0].transform).toMatchObject({ x, y, width: width + 1000, height: 2 });
  });

  it('leaves a level line as it is with Mod+Up and Mod+Down, whose box has no height to change (story E3-52)', () => {
    const { editor, keys } = setup();
    const line = insertElement(editor, 'line');
    editor.select([line.id]);
    const executed = editor.executed.length;
    for (const key of ['ArrowDown', 'ArrowUp'])
      for (const shiftKey of [false, true]) press(keys, key, { ctrlKey: true, shiftKey });
    // No command, so a line read with its file's box keeps it (`LabelDocument.lineBoxes`).
    expect(editor.executed.length).toBe(executed);
    expect(editor.selectedElements[0].transform).toEqual(line.transform);
  });

  it('leaves an upright line as it is with Mod+Left and Mod+Right, as across it it has no width (story E3-52)', () => {
    const { editor, keys } = setup();
    const inserted = insertElement(editor, 'line');
    // Turned upright about its middle: its segment is 2 µm wide across the label, as long as the line down it, while
    // the selection's bounds, which do not turn, are its box, of no height.
    editor.execute(patchElement(inserted.id, { transform: { ...inserted.transform, rotation: 90000 } }));
    const [line] = activePage(editor.document).elements.filter((element) => element.id === inserted.id);
    editor.select([line.id]);
    const executed = editor.executed.length;
    for (const key of ['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp'])
      for (const shiftKey of [false, true]) press(keys, key, { ctrlKey: true, shiftKey });
    expect(editor.executed.length).toBe(executed);
    expect(editor.selectedElements[0].transform).toEqual(line.transform);
    // Turned 45 degrees, it reaches across and down, and Mod+Right lengthens it.
    editor.execute(patchElement(inserted.id, { transform: { ...inserted.transform, rotation: 45000 } }));
    press(keys, 'ArrowRight', { ctrlKey: true });
    expect(editor.selectedElements[0].transform).toMatchObject({ width: line.transform.width + 100, height: 2 });
  });

  it('keeps the width of a selection Mod+Down makes taller, a level line in it included (story E3-52)', () => {
    const { editor, keys } = setup();
    // A level line 20.005 mm long, off the hundredth of a millimetre the keys round a size they change to, above a
    // rectangle, so that the selection has a height to change.
    const rule = insertElement(editor, 'line');
    editor.execute(patchElement(rule.id, { transform: { x: 5000, y: 4999, width: 20005, height: 2, rotation: 0 } }));
    const box = insertElement(editor, 'rectangle');
    editor.execute(patchElement(box.id, { transform: { x: 5000, y: 10000, width: 10000, height: 5005, rotation: 0 } }));
    editor.select([rule.id, box.id]);
    press(keys, 'ArrowDown', { ctrlKey: true });
    const transform = (id: Id) => activePage(editor.document).elements.find((element) => element.id === id)!.transform;
    expect(transform(rule.id)).toMatchObject({ x: 5000, width: 20005, height: 2 });
    expect(transform(box.id)).toMatchObject({ x: 5000, width: 10000 });
    expect(transform(box.id).height).toBeGreaterThan(5005);
  });

  it('rotates one element with [ and ], Shift for 1 degree, and Mod+Alt+Arrow', () => {
    const { editor, keys, a, b } = setup();
    editor.select([a.id]);
    press(keys, '[');
    // Millidegrees (story E3-10), wrapped into 0 to 360 degrees.
    expect(editor.selectedElements[0].transform.rotation).toBe(345_000);
    press(keys, ']', { shiftKey: true });
    press(keys, 'ArrowDown', { ctrlKey: true, altKey: true });
    expect(editor.selectedElements[0].transform.rotation).toBe(347_000);
    press(keys, 'ArrowLeft', { metaKey: true, altKey: true });
    expect(editor.selectedElements[0].transform.rotation).toBe(346_000);
    // Two elements: the key is claimed but nothing turns, like the rotate handle.
    editor.select([a.id, b.id]);
    const before = editor.document;
    expect(press(keys, ']').defaultPrevented).toBe(true);
    expect(editor.document).toBe(before);
  });

  it('deletes the last node of a selected path instead of the path', () => {
    const { editor, keys } = setup();
    addPath(editor);
    press(keys, 'Delete');
    expect(pathOf(editor).commands.map((command) => command.kind)).toEqual(['M', 'L', 'L', 'Z']);
    expect(editor.selection).toEqual(new Set(['path']));
  });

  it('moves and deletes selected nodes outside the Nodes tool', () => {
    const { editor, keys } = setup();
    addPath(editor);
    editor.nodeSelection = { pathId: 'path', keys: new Set(['1:0', '2:0']) };
    press(keys, 'ArrowLeft');
    expect(editor.executed.at(-1)).toBe('Move path nodes');
    press(keys, 'Delete');
    expect(pathOf(editor).commands.map((command) => command.kind)).toEqual(['M', 'L', 'Z']);
    expect(editor.nodeSelection.keys.size).toBe(0);
  });
});

describe('editor keys: Nodes tool', () => {
  it('clears the node selection with Escape, then puts the tool away', () => {
    const { editor, keys } = setup();
    addPath(editor);
    editor.setTool('nodes');
    editor.nodeSelection = { pathId: 'path', keys: new Set(['1:0']) };
    expect(press(keys, 'Escape').defaultPrevented).toBe(true);
    expect(editor.nodeSelection.keys.size).toBe(0);
    expect(editor.tool).toBe('nodes');
    press(keys, 'Escape');
    expect(editor.tool).toBeUndefined();
  });

  it('deletes only the selected nodes, highest index first, and never the path', () => {
    const { editor, keys } = setup();
    addPath(editor);
    editor.setTool('nodes');
    expect(press(keys, 'Delete').defaultPrevented).toBe(true);
    expect(pathOf(editor).commands).toHaveLength(5);
    editor.nodeSelection = { pathId: 'path', keys: new Set(['1:0', '3:0', '3:2']) };
    press(keys, 'Backspace');
    expect(pathOf(editor).commands.map((command) => command.kind)).toEqual(['M', 'L', 'Z']);
    expect(pathOf(editor).commands[1].values).toEqual([1, 1]);
    expect(editor.nodeSelection.keys.size).toBe(0);
  });

  it('nudges the selected nodes and not the path', () => {
    const { editor, keys } = setup();
    const path = addPath(editor);
    editor.setTool('nodes');
    editor.nodeSelection = { pathId: 'path', keys: new Set(['1:0']) };
    press(keys, 'ArrowDown', { shiftKey: true });
    expect(editor.executed.at(-1)).toBe('Move path nodes');
    expect(pathOf(editor).transform.x).toBe(path.transform.x);
    // Shortcuts outside the node keys still work in the tool.
    press(keys, 'z', { ctrlKey: true });
    expect(editor.undo).toHaveBeenCalledTimes(1);
  });
});
