// SPDX-License-Identifier: AGPL-3.0-or-later
import { SvelteSet } from 'svelte/reactivity';
import { updateDocument, type Command } from '../core/commands.js';
import type { EditorPort } from '../core/editor-port.js';
import { DocumentHistory, type HistoryState } from '../core/history.js';
import {
  activePage,
  indexDocument,
  type Id,
  type LabelDocument,
  type LabelElement,
  type Point,
  type Story,
} from '../model/model.js';
import type { CharacterChange } from '../core/text/text-runs.js';
import type { FontTable } from '../core/text/faces.js';
import { clampZoom, type ViewportSize } from '../core/view.js';
import { defaultToolDefaults, type InsertType, type ToolDefaults } from '../core/insert.js';
import { copyCarryEntries, emptyCarry, type V5Carry, type V5DocumentCarry } from '../core/v5-carry.js';

/**
 * A text element being edited in place: its draft and selected characters, so the Inspector can
 * show and change the selection's character settings, as InDesign and Figma do.
 */
export interface TextEditSession {
  /** The text frame being edited. */
  id: Id;
  /** The draft of its story as typed, which may be ahead of the document. */
  story: Story;
  /** The fonts the draft may name, the document's and those it adds when committed (story E3-12). */
  table: FontTable;
  start: number;
  end: number;
  /** Applies character settings to the selection (or the whole draft when nothing is selected). */
  apply(change: CharacterChange): void;
}
export interface ViewState {
  zoom: number;
  pan: Point;
  gridSize: number;
  showGrid: boolean;
  showRulers: boolean;
  /** Distances from the selection to the label's trim edges, drawn on the canvas and never printed. */
  showMeasure: boolean;
  snapping: boolean;
  guides: { axis: 'x' | 'y'; value: number }[];
  manualGuides: { axis: 'x' | 'y'; value: number }[];
  /** Size of the canvas viewport in CSS pixels, reported by the canvas. */
  viewport: ViewportSize;
  /** `fit` keeps the whole label in view until the user zooms or pans by hand. */
  zoomMode: 'fit' | 'manual';
  /**
   * The trim line drawn on the canvas, never printed. A view setting since story E3-14, outside the undo history: a v5
   * file's editor state holds it, so `replace` takes it from the carry and `setShowCutLine` keeps it there.
   */
  showCutLine: boolean;
}

/**
 * The carry's document values as undo and redo restore them (story E3-14): the roll settings held or left to their
 * defaults and the exact forms change with the page and its profile (`updatePageSetup`), so a step restores them with
 * the document. Show cut line, a view setting, stays as it is.
 */
function documentValues(carry: V5Carry): V5DocumentCarry {
  const { showCutLine: _showCutLine, ...values } = carry.document;
  return structuredClone(values);
}
function restoreDocumentValues(carry: V5Carry, values: V5DocumentCarry): void {
  const document = carry.document;
  for (const key of Object.keys(document) as (keyof V5DocumentCarry)[]) if (key !== 'showCutLine') delete document[key];
  Object.assign(document, structuredClone(values));
}

const defaultView = (): ViewState => ({
  zoom: 1,
  pan: { x: 0, y: 0 },
  gridSize: 1,
  showGrid: true,
  showRulers: true,
  showMeasure: false,
  snapping: true,
  guides: [],
  manualGuides: [],
  viewport: { width: 0, height: 0 },
  zoomMode: 'fit',
  showCutLine: false,
});

/**
 * Editor state as fine-grained runes. Reading `editor.view.zoom` inside a
 * component tracks only `zoom`; reading `editor.document` tracks only the
 * document, which commands replace wholesale and never mutate, so it is held
 * as raw state without a deep proxy.
 */
export class EditorStore implements EditorPort {
  /** Changes when another document is opened, including another copy with the same ID. */
  #documentSession = $state(0);
  get documentSession(): number {
    return this.#documentSession;
  }
  document: LabelDocument = $state.raw(undefined as unknown as LabelDocument);
  /**
   * What the open document's v5 file holds and its model has no place for (story E3-07, `core/v5-carry.ts`): kept
   * beside the document and written with it. Only `replace` swaps it; duplicate and paste add the entries of their
   * copies, and no entry is removed until then, so undo and redo always find it. Its document values but Show cut line
   * follow undo and redo, as a change to the page and its profile changes them (story E3-14). Raw state, so a component
   * given `editor.carry` sees the swap; adding an entry changes nothing shown.
   */
  carry: V5Carry = $state.raw(emptyCarry());
  readonly selection = new SvelteSet<Id>();
  view: ViewState = $state(defaultView());
  /** Monitor calibration: render scale corresponding to physical 100%. */
  screenScale = $state(1);
  /** An armed drawing tool: the next drag on the label draws that element instead of panning. */
  tool: InsertType | undefined = $state(undefined);
  /** Per-tool creation defaults; changing these does not enter document history. */
  toolDefaults: ToolDefaults = $state(defaultToolDefaults());
  nodeSelection = $state<{ pathId?: Id; keys: Set<string> }>({ keys: new Set() });
  /** Pointer position over the label in millimetres, for the status bar; undefined when the pointer is elsewhere. */
  pointer: Point | undefined = $state.raw(undefined);
  /** Set while a text element is edited in place on the canvas. */
  textEdit: TextEditSession | undefined = $state.raw(undefined);
  canUndo = $state(false);
  canRedo = $state(false);
  undoLabel = $state<string | undefined>(undefined);
  redoLabel = $state<string | undefined>(undefined);
  readonly selectedElements: LabelElement[] = $derived(
    this.document ? activePage(this.document).elements.filter((item) => this.selection.has(item.id)) : [],
  );
  readonly #history: DocumentHistory;
  /** Whether edits are held back now: see `readOnly` and `holdEdits`. */
  #held = $state.raw<() => boolean>(() => false);

  constructor(document: LabelDocument, carry: V5Carry = emptyCarry()) {
    this.carry = carry;
    this.view.showCutLine = carry.document.showCutLine === true;
    this.#history = new DocumentHistory(document, 100, {
      read: () => documentValues(this.carry),
      restore: (values) => restoreDocumentValues(this.carry, values as V5DocumentCarry),
    });
    this.#sync(this.#history.state);
  }

  /**
   * True while the editor shows its Proof (story E3-44; U6, group 2, decision 5), so that an edit never lands on a
   * proof: `execute`, `undo` and `redo` then change nothing, `setTool` arms no tool, and `showRecord` is the one change
   * left, as the record shown is what the proof prints, not the design. Controls that edit read it to be disabled.
   */
  get readOnly(): boolean {
    return this.#held();
  }
  /**
   * Holds every edit back while `when` returns true, as `LabelEditor` does while its Proof shows and the host keeps it
   * `active`, and returns the function that lets them through again. `when` is asked at each call, so the hold follows
   * Proof and the host's page without being set again.
   */
  holdEdits(when: () => boolean): () => void {
    this.#held = when;
    return () => {
      if (this.#held === when) this.#held = () => false;
    };
  }
  execute(command: Command): void {
    if (this.readOnly) return;
    const state = this.#history.execute(command);
    if (command.copied) copyCarryEntries(this.carry, command.copied);
    this.#sync(state);
  }
  undo(): void {
    if (this.readOnly) return;
    this.#sync(this.#history.undo());
  }
  redo(): void {
    if (this.readOnly) return;
    this.#sync(this.#history.redo());
  }
  /**
   * Shows record `index` of the document's records on the label, the one change the Proof allows (`readOnly`): an
   * undo step, as choosing the record has been. Nothing happens without records or when it is the record shown.
   */
  showRecord(index: number): void {
    const data = this.document.data;
    if (!data || data.previewRecord === index) return;
    this.#sync(this.#history.execute(updateDocument({ data: { ...data, previewRecord: index } })));
  }
  /**
   * The hashes the undo and redo history uses (`DocumentHistory.resourceHashes`), read without tracking: the page's
   * index of resource bytes keeps them (story E3-20).
   */
  historyHashes(): Set<string> {
    return this.#history.resourceHashes();
  }
  /** Return the saved snapshot in the new session, keeping edits made during the save. */
  fork(id: Id, snapshot: LabelDocument): LabelDocument {
    const saved = this.#history.fork(id, snapshot);
    this.#documentSession += 1;
    this.#sync(this.#history.state);
    return saved;
  }
  /** Opens `next` with the carry it was read with, or `emptyCarry()` for a new design (story E3-07). */
  replace(next: LabelDocument, carry: V5Carry): void {
    this.carry = carry;
    this.view.showCutLine = carry.document.showCutLine === true;
    this.#documentSession += 1;
    const state = this.#history.replace(next);
    this.#sync(state);
    this.selection.clear();
    this.view.zoomMode = 'fit';
  }
  select(ids: Iterable<Id>, additive = false): void {
    const next = [...ids];
    if (!additive) for (const id of [...this.selection]) if (!next.includes(id)) this.selection.delete(id);
    for (const id of next) this.selection.add(id);
  }
  clearSelection(): void {
    this.selection.clear();
    this.nodeSelection = { keys: new Set() };
  }
  setNodeSelection(pathId: Id, keys: Iterable<string>): void {
    this.nodeSelection = { pathId, keys: new Set(keys) };
  }
  clearNodeSelection(): void {
    this.nodeSelection = { keys: new Set() };
  }
  /** Arms `tool`, or puts the armed tool away with undefined; while `readOnly`, no tool is armed. */
  setTool(tool: InsertType | undefined): void {
    if (tool !== undefined && this.readOnly) return;
    this.tool = tool;
  }
  setView(patch: Partial<ViewState>): void {
    const { showCutLine, ...rest } = patch;
    Object.assign(this.view, rest);
    // Show cut line is the file's too: a change goes to the carry, and the same value leaves the file as it was read.
    if (showCutLine !== undefined && showCutLine !== this.view.showCutLine) this.setShowCutLine(showCutLine);
  }
  /**
   * Shows or hides the trim line (story E3-14): a view setting, so it is no undo step, kept in the carry so that the
   * saved file keeps it, as the editor state has.
   */
  setShowCutLine(show: boolean): void {
    this.view.showCutLine = show;
    this.carry.document.showCutLine = show;
  }
  /**
   * Zooms by hand, keeping the label point under `anchor` (an offset from the
   * viewport centre, in pixels) where it is. Leaves fit mode.
   */
  setZoom(zoom: number, anchor: Point = { x: 0, y: 0 }): void {
    const next = clampZoom(zoom);
    const ratio = next / this.view.zoom;
    const pan = {
      x: this.view.pan.x + (anchor.x - this.view.pan.x) * (1 - ratio),
      y: this.view.pan.y + (anchor.y - this.view.pan.y) * (1 - ratio),
    };
    Object.assign(this.view, { zoom: next, pan, zoomMode: 'manual' });
  }

  #sync(state: HistoryState): void {
    if (state.document !== this.document) this.document = state.document;
    const existing = indexDocument(state.document).byId;
    for (const id of this.selection) if (!existing.has(id)) this.selection.delete(id);
    this.canUndo = state.canUndo;
    this.canRedo = state.canRedo;
    this.undoLabel = state.undoLabel;
    this.redoLabel = state.redoLabel;
  }
}

export const createEditorStore = (document: LabelDocument, carry: V5Carry = emptyCarry()): EditorStore =>
  new EditorStore(document, carry);
