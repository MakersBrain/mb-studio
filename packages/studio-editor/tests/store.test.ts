// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import {
  addElement,
  defaultDocument,
  EditorStore,
  groupElements,
  moveElements,
  ungroup,
  type LabelElement,
} from '../src/index.js';
import { transformFromMm } from '../src/model/units.js';
import { updateDocument } from '../src/core/commands.js';

const shape = (id: string, x: number): LabelElement => ({
  id,
  name: id,
  type: 'rectangle',
  transform: transformFromMm({ x, y: 1, width: 5, height: 5, rotation: 0 }),
  visible: true,
  locked: false,
  stroke: { paint: { type: 'solid', color: '#000000' }, width: 200 },
});

describe('runes editor store', () => {
  it('prunes removed selections after undo, redo and ungroup while retaining surviving selections', () => {
    const editor = new EditorStore(defaultDocument());
    editor.execute(addElement(shape('a', 2)));
    editor.execute(addElement(shape('b', 9)));
    editor.select(['a', 'b']);
    editor.undo();
    expect([...editor.selection]).toEqual(['a']);
    expect(() => editor.execute(moveElements(editor.selection, { x: 1, y: 0 }))).not.toThrow();
    editor.execute(addElement(shape('b', 9)));
    const group = groupElements(['a', 'b']);
    editor.execute(group);
    editor.select([group.createdId]);
    editor.execute(ungroup(group.createdId));
    expect(editor.selection.size).toBe(0);
    editor.undo();
    editor.select([group.createdId, 'a']);
    editor.redo();
    expect([...editor.selection]).toEqual(['a']);
  });
  it('replaces the document identity on commands and derives the selection', () => {
    const editor = new EditorStore(defaultDocument('2026-01-01T00:00:00Z'));
    const original = editor.document;
    editor.execute(addElement(shape('a', 2)));
    expect(editor.document).not.toBe(original);
    expect(editor.canUndo).toBe(true);
    editor.select(['a']);
    expect(editor.selectedElements.map((item) => item.id)).toEqual(['a']);
    editor.execute(moveElements(['a'], { x: 1, y: 0 }));
    expect(editor.selectedElements[0].transform.x).toBe(3000);
    editor.select(['missing'], true);
    expect([...editor.selection]).toEqual(['a', 'missing']);
    editor.clearSelection();
    expect(editor.selectedElements).toEqual([]);
    editor.undo();
    editor.undo();
    expect(editor.document).toBe(original);
    expect(editor.canUndo).toBe(false);
    expect(editor.canRedo).toBe(true);
  });

  it('holds every edit back while the Proof shows, and lets the record shown change (story E3-44)', () => {
    const document = defaultDocument('2026-01-01T00:00:00Z');
    document.data = { fields: [{ key: 'name' }], records: [{ name: 'Ada' }, { name: 'Lin' }], previewRecord: 0 };
    const editor = new EditorStore(document);
    editor.execute(addElement(shape('a', 2)));
    editor.execute(addElement(shape('b', 9)));
    editor.undo();
    const designed = editor.document;
    let proof = true;
    const release = editor.holdEdits(() => proof);
    expect(editor.readOnly).toBe(true);
    editor.execute(moveElements(['a'], { x: 1, y: 0 }));
    editor.execute(updateDocument({ title: 'Renamed in Proof' }));
    editor.undo();
    editor.redo();
    editor.setTool('rectangle');
    expect(editor.document).toBe(designed);
    expect(editor.tool).toBeUndefined();
    expect([editor.canUndo, editor.canRedo]).toEqual([true, true]);
    // The record shown is what the proof prints, not the design: the one change it allows.
    editor.showRecord(1);
    expect(editor.document.data?.previewRecord).toBe(1);
    expect(editor.document.pages).toEqual(designed.pages);
    expect(editor.document.title).toBe(designed.title);
    // Asked at each call: a host that hides the editor edits again, and so does Design.
    proof = false;
    expect(editor.readOnly).toBe(false);
    editor.setTool('rectangle');
    expect(editor.tool).toBe('rectangle');
    editor.setTool(undefined);
    proof = true;
    editor.setTool(undefined);
    expect(editor.tool).toBeUndefined();
    release();
    expect(editor.readOnly).toBe(false);
    // Choosing the record is an undo step, as it has been.
    editor.undo();
    expect(editor.document.data?.previewRecord).toBe(0);
    editor.redo();
    expect(editor.document.data?.previewRecord).toBe(1);
    expect(editor.document.pages[0].elements.map((item) => item.id)).toEqual(['a']);
  });

  it('lets a released hold leave a newer one in place', () => {
    const editor = new EditorStore(defaultDocument());
    const first = editor.holdEdits(() => true);
    const second = editor.holdEdits(() => true);
    first();
    expect(editor.readOnly).toBe(true);
    second();
    expect(editor.readOnly).toBe(false);
  });

  it('patches the view without replacing untouched fields', () => {
    const editor = new EditorStore(defaultDocument());
    editor.setView({ zoom: 2 });
    expect(editor.view.zoom).toBe(2);
    expect(editor.view.gridSize).toBe(1);
    editor.setView({ guides: [{ axis: 'x', value: 4 }] });
    expect(editor.view.guides).toEqual([{ axis: 'x', value: 4 }]);
  });
});
