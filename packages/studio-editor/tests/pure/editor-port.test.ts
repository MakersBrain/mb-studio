// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import type { EditorPort } from '../../src/core/editor-port.js';
import { defaultToolDefaults, insertElement } from '../../src/core/insert.js';
import { executeSelectionRequest } from '../../src/core/selection-operations.js';
import { pageSizeMm, activePage, defaultDocument, type Id } from '../../src/model/model.js';
import { toMicrometres } from '../../src/model/units.js';

/** An editor without Svelte: plain fields, a Set for the selection and commands applied in place. */
function plainEditor(): EditorPort {
  let document = defaultDocument();
  const selection = new Set<Id>();
  return {
    get document() {
      return document;
    },
    get selectedElements() {
      return activePage(document).elements.filter((element) => selection.has(element.id));
    },
    view: { zoom: 1, pan: { x: 0, y: 0 }, viewport: { width: 0, height: 0 }, gridSize: 1 },
    toolDefaults: defaultToolDefaults(),
    execute(command) {
      document = command.apply(document);
    },
    select(ids, additive = false) {
      if (!additive) selection.clear();
      for (const id of ids) selection.add(id);
    },
    clearSelection() {
      selection.clear();
    },
  };
}

describe('EditorPort', () => {
  it('inserts a shape through a plain object, centred on the label and selected', () => {
    const editor = plainEditor();
    const { width, height } = pageSizeMm(editor.document);
    const added = insertElement(editor, 'rectangle');
    expect(activePage(editor.document).elements).toEqual([added]);
    expect(editor.selectedElements).toEqual([added]);
    // A black outline the tool's width in micrometres, and no fill (story E3-11).
    expect(added).toMatchObject({
      type: 'rectangle',
      stroke: { paint: { type: 'solid', color: '#000000' }, width: 300 },
    });
    expect(added).not.toHaveProperty('fill');
    // Micrometres (story E3-10): the centre in millimetres, rounded once.
    expect(added.transform.x).toBe(toMicrometres((width - 12) / 2));
    expect(added.transform.y).toBe(toMicrometres((height - 12) / 2));
    const next = insertElement(editor, 'rectangle');
    expect(next.transform.x).toBe(added.transform.x + toMicrometres(editor.view.gridSize));
    expect(editor.selectedElements).toEqual([next]);
  });

  it('reads the tool defaults from the port', () => {
    const editor = plainEditor();
    Object.assign(editor.toolDefaults, { sides: 5, innerRadius: 0.3, fillDefault: true, fillColor: '#ff0000' });
    const star = insertElement(editor, 'star');
    expect(star).toMatchObject({
      type: 'star',
      points: 5,
      innerRadius: 300,
      fill: { type: 'solid', color: '#ff0000' },
    });
    expect(defaultToolDefaults()).toMatchObject({ sides: 6, innerRadius: 0.45, fillDefault: false });
  });

  it('groups the selection and selects the new group', () => {
    const editor = plainEditor();
    const a = insertElement(editor, 'rectangle');
    const b = insertElement(editor, 'ellipse');
    executeSelectionRequest(editor, { kind: 'group', ids: [a.id, b.id] });
    expect(editor.selectedElements).toHaveLength(1);
    expect(editor.selectedElements[0]).toMatchObject({ type: 'group', children: [a.id, b.id] });
  });
});
