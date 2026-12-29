// SPDX-License-Identifier: AGPL-3.0-or-later
import { addElements, deletePathNode, movePathNodes, removeElements } from '../../core/commands.js';
import { copyElements, pasteElements } from '../../core/clipboard.js';
import type { V5Carry } from '../../core/v5-carry.js';
import type { EditorPort } from '../../core/editor-port.js';
import { hasNoHeight } from '../../core/geometry/line-geometry.js';
import { elementRootBounds, selectionBounds } from '../../core/geometry/zones.js';
import { toolForKey, type InsertType } from '../../core/insert.js';
import { executeSelectionRequest } from '../../core/selection-operations.js';
import { ZOOM_STEP } from '../../core/view.js';
import { activePage, isEffectivelyLocked, type Id, type LabelDocument, type LabelElement } from '../../model/model.js';
import { fromMillidegrees, toMicrometres } from '../../model/units.js';
import type { ViewState } from '../store.svelte.js';

/** The parts of the editor the shortcuts read and drive. `EditorStore` implements it; a test can pass a plain object. */
export interface KeyboardEditor extends EditorPort {
  readonly selection: ReadonlySet<Id>;
  readonly selectedElements: readonly LabelElement[];
  readonly nodeSelection: { readonly pathId?: Id; readonly keys: ReadonlySet<string> };
  readonly tool: InsertType | undefined;
  readonly view: EditorPort['view'] & Pick<ViewState, 'showRulers' | 'showMeasure'>;
  readonly screenScale: number;
  /** The carry kept beside the document (story E3-07), which copy and paste keep for the copied elements. */
  readonly carry?: V5Carry;
  undo(): void;
  redo(): void;
  clearNodeSelection(): void;
  setTool(tool: InsertType | undefined): void;
  setZoom(zoom: number): void;
  setView(patch: Partial<ViewState>): void;
}

export interface EditorKeysOptions {
  /** Read on every key press, so that a new editor prop takes effect. */
  readonly editor: KeyboardEditor;
  /** The editor's root element: while it is hidden, the shortcuts do nothing. */
  root(): { checkVisibility?(): boolean } | undefined;
  /**
   * True while the label allows no edits, as in Proof (story E3-44): only the shortcuts that change no document act
   * (`changesNothing`). Read on every key press.
   */
  readOnly?(): boolean;
  /** Opens the shortcut viewer, or closes it when it is open. */
  toggleShortcuts(): void;
}

export function groupSelected(editor: KeyboardEditor) {
  executeSelectionRequest(editor, { kind: 'group', ids: editor.selection });
}
/**
 * How far the segments of a selection of lines reach across and down the label, in millimetres, each drawn across the
 * middle of its box and turned about its centre; undefined when the selection holds anything but lines.
 */
function lineReach(document: LabelDocument, ids: readonly Id[]): { width: number; height: number } | undefined {
  const lines = activePage(document).elements.filter((element) => ids.includes(element.id));
  if (!lines.length || lines.some((element) => element.type !== 'line')) return undefined;
  const ends = lines.flatMap((element) => {
    const { x, y, width, height } = elementRootBounds(document, element);
    const angle = (fromMillidegrees(element.transform.rotation) * Math.PI) / 180;
    const [dx, dy] = [(Math.cos(angle) * width) / 2, (Math.sin(angle) * width) / 2];
    const [cx, cy] = [x + width / 2, y + height / 2];
    return [
      { x: cx - dx, y: cy - dy },
      { x: cx + dx, y: cy + dy },
    ];
  });
  const span = (values: number[]) => Math.max(...values) - Math.min(...values);
  return { width: span(ends.map((end) => end.x)), height: span(ends.map((end) => end.y)) };
}

/**
 * Keyboard resize grows or shrinks the selection's bounding box from its top-left, mirroring the south-east handle. An
 * axis the key does not change keeps its size, so a level line's box of no height is not raised to 0.1 mm, which would
 * move the line to the middle of the taller box (story E3-52). Nor does a key change an axis on which the selection, or
 * the segments of a selection of lines, has no size, 2 µm or less: Mod+Up and Mod+Down leave a level line as it is,
 * and Mod+Left and Mod+Right an upright one, rather than move the line half a step and drop the box its file gave it.
 */
export function resizeSelection(editor: KeyboardEditor, dw: number, dh: number) {
  const ids = [...editor.selection].filter((id) => {
    const item = activePage(editor.document).elements.find((element) => element.id === id);
    return item && !isEffectivelyLocked(editor.document, item);
  });
  const bounds = selectionBounds(editor.document, ids);
  if (!bounds) return;
  const reach = lineReach(editor.document, ids);
  const sized = (size: number | undefined) => size === undefined || !hasNoHeight({ height: toMicrometres(size) });
  const width = sized(bounds.width) && sized(reach?.width) ? dw : 0;
  const height = sized(bounds.height) && sized(reach?.height) ? dh : 0;
  if (!width && !height) return;
  executeSelectionRequest(editor, {
    kind: 'resize',
    ids,
    bounds: {
      ...bounds,
      width: width ? Math.max(0.1, Math.round((bounds.width + width) * 100) / 100) : bounds.width,
      height: height ? Math.max(0.1, Math.round((bounds.height + height) * 100) / 100) : bounds.height,
    },
  });
}
/** Keyboard rotation applies to a single non-group element, like the rotate handle. */
export function rotateSelection(editor: KeyboardEditor, delta: number) {
  const [only] = editor.selectedElements;
  if (editor.selectedElements.length !== 1 || !only || only.type === 'group') return;
  executeSelectionRequest(editor, {
    kind: 'rotate',
    ids: [only.id],
    degrees: (((fromMillidegrees(only.transform.rotation) + delta) % 360) + 360) % 360,
  });
}

/**
 * Whether the shortcut of `event` changes no document: select all, copy, the zoom and fit keys, the rulers, the
 * measurements, the shortcut viewer and Escape, which puts an armed tool away, as `createEditorKeys` reads them. Proof
 * allows only these (story E3-44).
 */
export function changesNothing(event: KeyboardEvent): boolean {
  const key = event.key.toLowerCase();
  if (event.ctrlKey || event.metaKey)
    return (
      key === 'a' || key === 'c' || key === '0' || event.code === 'Digit0' || key === '=' || key === '+' || key === '-'
    );
  if (event.shiftKey && ['Digit1', 'Digit2', 'KeyR'].includes(event.code)) return true;
  return (!event.altKey && !event.shiftKey && key === 'm') || event.key === '?' || event.key === 'Escape';
}

/** The editor's window `keydown` handler: history, clipboard, view, tools, node editing and selection shortcuts. */
export function createEditorKeys(options: EditorKeysOptions): (event: KeyboardEvent) => void {
  return function keys(event: KeyboardEvent) {
    // A host may hide the editor behind another page, such as Review; its shortcuts must not act unseen.
    if (options.root()?.checkVisibility?.() === false) return;
    const target = event.target as HTMLElement;
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable) return;
    // A modal dialog takes every key pressed in it: Delete on its button must not remove the selection behind it.
    if (target.closest?.('[aria-modal="true"]')) return;
    // Proof allows no edits: a key that would change the label, arm a tool or step the history does nothing.
    if (options.readOnly?.() && !changesNothing(event)) return;
    const editor = options.editor;
    const modifier = event.ctrlKey || event.metaKey;
    if (editor.tool === 'nodes') {
      const path =
        editor.selectedElements.length === 1 && editor.selectedElements[0].type === 'path'
          ? editor.selectedElements[0]
          : undefined;
      if (event.key === 'Escape') {
        event.preventDefault();
        if (editor.nodeSelection.keys.size) editor.clearNodeSelection();
        else editor.setTool(undefined);
        return;
      }
      if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault();
        if (path && editor.nodeSelection.pathId === path.id && editor.nodeSelection.keys.size) {
          const indices = [...editor.nodeSelection.keys]
            .map((key) => Number(key.split(':', 1)[0]))
            .filter(Number.isInteger)
            .sort((a, b) => b - a);
          for (const index of [...new Set(indices)]) editor.execute(deletePathNode(path.id, index));
          editor.clearNodeSelection();
        }
        return;
      }
      if (
        editor.nodeSelection.pathId &&
        editor.nodeSelection.keys.size &&
        ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)
      ) {
        event.preventDefault();
        const selectedPath = activePage(editor.document).elements.find(
          (item) => item.id === editor.nodeSelection.pathId,
        );
        if (selectedPath?.type === 'path') {
          const nodes = [...editor.nodeSelection.keys].map((key) => {
            const [commandIndex, valueOffset] = key.split(':').map(Number);
            return { commandIndex, valueOffset };
          });
          const step = event.shiftKey ? 1 : 0.1;
          editor.execute(
            movePathNodes(selectedPath.id, nodes, {
              x: event.key === 'ArrowRight' ? step : event.key === 'ArrowLeft' ? -step : 0,
              y: event.key === 'ArrowDown' ? step : event.key === 'ArrowUp' ? -step : 0,
            }),
          );
        }
        return;
      }
    }
    if (modifier && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      event.shiftKey ? editor.redo() : editor.undo();
    } else if (modifier && event.key.toLowerCase() === 'y') {
      event.preventDefault();
      editor.redo();
    } else if (modifier && event.key.toLowerCase() === 'a') {
      event.preventDefault();
      editor.select(activePage(editor.document).elements.map((e) => e.id));
    } else if (modifier && event.key.toLowerCase() === 'c') {
      event.preventDefault();
      copyElements(editor.document, editor.selection, editor.carry);
    } else if (modifier && event.key.toLowerCase() === 'v') {
      event.preventDefault();
      const pasted = pasteElements(undefined, editor.carry);
      if (pasted.elements.length) editor.execute(addElements(pasted.elements, pasted));
      editor.select(pasted.elements.map((i) => i.id));
    } else if (modifier && event.key.toLowerCase() === 'g') {
      event.preventDefault();
      if (event.shiftKey) {
        executeSelectionRequest(editor, {
          kind: 'ungroup',
          ids: editor.selectedElements.filter((item) => item.type === 'group').map((item) => item.id),
          selection: 'retain-survivors',
        });
      } else groupSelected(editor);
    } else if (modifier && (event.key === '0' || event.code === 'Digit0')) {
      event.preventDefault();
      editor.setZoom(editor.screenScale);
    } else if (modifier && (event.key === '=' || event.key === '+')) {
      event.preventDefault();
      editor.setZoom(editor.view.zoom * ZOOM_STEP);
    } else if (modifier && event.key === '-') {
      event.preventDefault();
      editor.setZoom(editor.view.zoom / ZOOM_STEP);
    } else if (!modifier && event.shiftKey && event.code === 'Digit1') {
      event.preventDefault();
      editor.setView({ zoomMode: 'fit' });
    } else if (!modifier && event.shiftKey && event.code === 'Digit2') {
      event.preventDefault();
      editor.setZoom(2);
    } else if (!modifier && event.shiftKey && event.code === 'KeyR') {
      event.preventDefault();
      editor.setView({ showRulers: !editor.view.showRulers });
    } else if (!modifier && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'm') {
      event.preventDefault();
      editor.setView({ showMeasure: !editor.view.showMeasure });
    } else if (event.key === 'Escape' && editor.tool) {
      event.preventDefault();
      editor.setTool(undefined);
    } else if (!modifier && !event.altKey && !event.shiftKey && toolForKey(event.key)) {
      event.preventDefault();
      const tool = toolForKey(event.key);
      editor.setTool(editor.tool === tool ? undefined : tool);
    } else if (event.key === '?' && !modifier) {
      event.preventDefault();
      options.toggleShortcuts();
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      const path =
        editor.selectedElements.length === 1 && editor.selectedElements[0].type === 'path'
          ? editor.selectedElements[0]
          : undefined;
      const nodePath = path && editor.nodeSelection.pathId === path.id ? path : undefined;
      if (nodePath && editor.nodeSelection.keys.size) {
        const indices = [...editor.nodeSelection.keys]
          .map((key) => Number(key.split(':', 1)[0]))
          .filter(Number.isInteger)
          .sort((a, b) => b - a);
        for (const index of [...new Set(indices)]) editor.execute(deletePathNode(nodePath.id, index));
        editor.clearNodeSelection();
      } else if (path) {
        const index = [...path.commands]
          .map((command, index) => ({ command, index }))
          .reverse()
          .find(({ command }) => command.kind !== 'M' && command.kind !== 'Z')?.index;
        if (index !== undefined) editor.execute(deletePathNode(path.id, index));
      } else {
        editor.execute(removeElements(editor.selection));
        editor.clearSelection();
      }
    } else if (
      editor.nodeSelection.pathId &&
      editor.nodeSelection.keys.size &&
      ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)
    ) {
      event.preventDefault();
      const path = activePage(editor.document).elements.find((item) => item.id === editor.nodeSelection.pathId);
      if (path?.type === 'path') {
        const nodes = [...editor.nodeSelection.keys].map((key) => {
          const [commandIndex, valueOffset] = key.split(':').map(Number);
          return { commandIndex, valueOffset };
        });
        const step = event.shiftKey ? 1 : 0.1;
        editor.execute(
          movePathNodes(path.id, nodes, {
            x: event.key === 'ArrowRight' ? step : event.key === 'ArrowLeft' ? -step : 0,
            y: event.key === 'ArrowDown' ? step : event.key === 'ArrowUp' ? -step : 0,
          }),
        );
      }
    } else if (editor.selection.size && (event.key === '[' || event.key === ']')) {
      event.preventDefault();
      rotateSelection(editor, (event.key === ']' ? 1 : -1) * (event.shiftKey ? 1 : 15));
    } else if (
      editor.selection.size &&
      modifier &&
      event.altKey &&
      ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)
    ) {
      event.preventDefault();
      rotateSelection(editor, event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1);
    } else if (
      editor.selection.size &&
      modifier &&
      ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)
    ) {
      event.preventDefault();
      const step = event.shiftKey ? 1 : 0.1;
      resizeSelection(
        editor,
        event.key === 'ArrowRight' ? step : event.key === 'ArrowLeft' ? -step : 0,
        event.key === 'ArrowDown' ? step : event.key === 'ArrowUp' ? -step : 0,
      );
    } else if (editor.selection.size && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
      event.preventDefault();
      const step = event.shiftKey ? 1 : 0.1;
      executeSelectionRequest(editor, {
        kind: 'move',
        ids: editor.selection,
        delta: {
          x: event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0,
          y: event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0,
        },
      });
    }
  };
}
