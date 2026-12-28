// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Command } from './commands.js';
import type { LabelDocument } from '../model/model.js';
import { cloneDocument, freezeDocument } from '../model/model.js';
import { sameValue } from './same-value.js';

export interface HistoryState {
  document: LabelDocument;
  undoLabel?: string;
  redoLabel?: string;
  canUndo: boolean;
  canRedo: boolean;
}
/** Entries reference documents; consecutive documents share untouched resources and fonts by reference. */
interface Entry {
  label: string;
  coalesceKey?: string;
  before: LabelDocument;
  after: LabelDocument;
  /** The state beside the documents before and after, when the step changed it. */
  side?: { before: unknown; after: unknown };
}
/**
 * Documents held by the history are immutable: commands return a new document
 * (or the same one when nothing changed) and readers get the stored object
 * without a defensive clone.
 *
 * `side`, when given, is state kept beside the documents that a command may change as it applies and that undo and
 * redo restore with them: the editor's is the document values of the v5 carry (`EditorStore`, story E3-14). `read`
 * returns a snapshot, which `restore` takes back; a step that changes only that state is a step too.
 */
export class DocumentHistory {
  #document: LabelDocument;
  #undo: Entry[] = [];
  #redo: Entry[] = [];
  readonly #side: { read(): unknown; restore(state: unknown): void } | undefined;
  constructor(
    document: LabelDocument,
    readonly limit = 100,
    side?: { read(): unknown; restore(state: unknown): void },
  ) {
    this.#document = freezeDocument(cloneDocument(document));
    this.#side = side;
  }
  get document() {
    return this.#document;
  }
  get state(): HistoryState {
    return {
      document: this.#document,
      canUndo: this.#undo.length > 0,
      canRedo: this.#redo.length > 0,
      undoLabel: this.#undo.at(-1)?.label,
      redoLabel: this.#redo.at(-1)?.label,
    };
  }
  execute(command: Command) {
    const before = this.#document;
    const sideBefore = this.#side?.read();
    const after = command.apply(before);
    const sideAfter = this.#side?.read();
    const side = this.#side && !sameValue(sideBefore, sideAfter) ? { before: sideBefore, after: sideAfter } : undefined;
    if (after === before && !side) return this.state;
    freezeDocument(after);
    const previous = this.#undo.at(-1);
    if (command.coalesceKey && previous?.coalesceKey === command.coalesceKey && this.#redo.length === 0) {
      previous.after = after;
      previous.label = command.label;
      if (side) previous.side = { before: previous.side ? previous.side.before : side.before, after: side.after };
    } else {
      this.#undo.push({ label: command.label, coalesceKey: command.coalesceKey, before, after, ...(side && { side }) });
      if (this.#undo.length > this.limit) this.#undo.shift();
    }
    this.#redo = [];
    this.#document = after;
    return this.state;
  }
  undo() {
    const entry = this.#undo.pop();
    if (entry) {
      this.#redo.push(entry);
      this.#document = entry.before;
      if (entry.side) this.#side?.restore(entry.side.before);
    }
    return this.state;
  }
  redo() {
    const entry = this.#redo.pop();
    if (entry) {
      this.#undo.push(entry);
      this.#document = entry.after;
      if (entry.side) this.#side?.restore(entry.side.after);
    }
    return this.state;
  }
  /** Follow a saved copy without letting undo or redo switch back to the original ID. */
  fork(id: string, snapshot: LabelDocument) {
    const copies = new Map<LabelDocument, LabelDocument>();
    const copy = (doc: LabelDocument) => {
      let next = copies.get(doc);
      if (!next) {
        next = freezeDocument({ ...doc, id });
        copies.set(doc, next);
      }
      return next;
    };
    for (const entry of [...this.#undo, ...this.#redo]) {
      entry.before = copy(entry.before);
      entry.after = copy(entry.after);
    }
    this.#document = copy(this.#document);
    return copy(snapshot);
  }
  /**
   * The SHA-256 of every resource the documents of the undo and redo history list, added to `into` (story E3-20): the
   * page's index of resource bytes keeps them, so that undo and redo never bring back a resource without its bytes.
   * Consecutive documents share an unchanged resource list, which is read once.
   */
  resourceHashes(into = new Set<string>()): Set<string> {
    const seen = new Set<readonly unknown[]>();
    const add = ({ resources }: LabelDocument) => {
      if (seen.has(resources)) return;
      seen.add(resources);
      for (const resource of resources) into.add(resource.sha256);
    };
    for (const entry of [...this.#undo, ...this.#redo]) {
      add(entry.before);
      add(entry.after);
    }
    return into;
  }
  replace(document: LabelDocument) {
    this.#document = freezeDocument(cloneDocument(document));
    this.#undo = [];
    this.#redo = [];
    return this.state;
  }
}
