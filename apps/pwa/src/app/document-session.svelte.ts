// SPDX-License-Identifier: AGPL-3.0-or-later
import { untrack } from 'svelte';
import { SvelteDate } from 'svelte/reactivity';
import {
  createAutosaver,
  missingBytesNotice,
  type EditorDatabase,
  type EditorStore,
  type LabelDocument,
} from '@makersbrain/studio-editor';
import type { DocumentFileHandle, DocumentFileService } from './document-files.js';
import { debounced } from './persistence-timer.js';

export interface DocumentSessionDependencies {
  editor: EditorStore;
  database: Pick<EditorDatabase, 'autosave' | 'latestAutosave' | 'saveRecent' | 'saveDocument' | 'saveTemplate'>;
  files: DocumentFileService;
  prepare(document: LabelDocument): Promise<{ document: LabelDocument }>;
  status(message: string): void;
  /**
   * Called once a file that is to replace the editor's document is chosen, before it is checked, since the check runs
   * in the engine, which puts its resources: the engine stops keeping the current document's (story E2-47). A
   * cancelled picker calls nothing. Call what it returns once the open has ended, however it ended.
   */
  replacing?(): () => void;
}

/** Owns one editor's persistence lifecycle; create inside a Svelte effect scope. */
export function createDocumentSession({
  editor,
  database,
  files,
  prepare,
  status,
  replacing,
}: DocumentSessionDependencies) {
  let handle: DocumentFileHandle | undefined;
  let handleSession = -1;
  let savedDocument = $state.raw<LabelDocument | undefined>();
  /** Show cut line as the last autosave wrote it: a view setting since E3-14, which the saved file still keeps. */
  let savedCutLine = $state<boolean | undefined>();
  let armed = $state(false);
  let lastTemplateId: string | undefined;
  let lastTemplate: LabelDocument['template'];
  /**
   * The document the editor starts with. The autosave replaces it only while it is unchanged: the database may make
   * `start` wait, for instance while another tab holds it during an upgrade (story E3-19), and what the user did in the
   * meantime is kept, and autosaved once the session is armed.
   */
  const initial = untrack(() => editor.document);
  const report = (label: string) => (error: unknown) => status(`${label}: ${message(error)}`);
  const autosave = createAutosaver(database, 1500, report('Autosave unavailable'), 5000, (document, carry) => {
    savedDocument = document;
    savedCutLine = carry.document.showCutLine === true;
  });
  const templateSaver = debounced(1500, (id: string, template: NonNullable<LabelDocument['template']>) =>
    database.saveTemplate(id, template).catch(report('Records not saved')),
  );
  $effect(() => {
    if (!armed) return;
    const document = editor.document;
    // Switching Show cut line changes the saved file but not the document (story E3-14): it is autosaved too, with the
    // carry's document values as they are now, which go with this document.
    void editor.view.showCutLine;
    untrack(() => autosave(document, { ...editor.carry, document: { ...editor.carry.document } }));
  });
  $effect(() => {
    if (!armed) return;
    const id = editor.document.id;
    const template = editor.document.template;
    if (template && (id !== lastTemplateId || template !== lastTemplate)) {
      lastTemplateId = id;
      lastTemplate = template;
      untrack(() => templateSaver(id, template));
    }
  });
  function rememberRecent(id: string) {
    database
      .saveRecent({ id, kind: 'document', openedAt: new SvelteDate().toISOString() })
      .catch(report('Recent list not updated'));
  }
  return {
    get ready() {
      return armed;
    },
    get saveState() {
      return !armed
        ? ''
        : editor.document === savedDocument && editor.view.showCutLine === savedCutLine
          ? 'Saved'
          : 'Unsaved changes';
    },
    async start() {
      try {
        const recovered = await database.latestAutosave();
        const time = recovered && new SvelteDate(recovered.savedAt).toLocaleTimeString();
        if (recovered && editor.document !== initial)
          status(`Kept the changes made here; the autosave from ${time} was not opened`);
        else if (recovered) {
          editor.replace(recovered.document, recovered.carry);
          rememberRecent(recovered.document.id);
          status(
            recovered.missing.length ? missingBytesNotice(recovered.document.title) : `Recovered autosave from ${time}`,
          );
        }
      } catch (error) {
        report('Autosave recovery unavailable')(error);
      }
      armed = true;
    },
    /** Resolves true once a document has replaced the current one. */
    async open(file?: File) {
      let leaving: (() => void) | undefined;
      try {
        const opened = await files.open(file, () => {
          leaving = replacing?.();
        });
        editor.replace(opened.document, opened.carry);
        rememberRecent(opened.document.id);
        handle = opened.handle;
        handleSession = editor.documentSession;
        status(`Opened ${opened.document.title}`);
        return true;
      } catch (error) {
        status(message(error));
        return false;
      } finally {
        leaving?.();
      }
    },
    async save() {
      const document = editor.document;
      const carry = editor.carry;
      const session = editor.documentSession;
      const existing = handleSession === session ? handle : undefined;
      try {
        const prepared = await prepare(document);
        const savedHandle = await files.save(prepared.document, carry, existing);
        await database.saveDocument(document, carry);
        if (editor.documentSession === session) {
          handle = savedHandle;
          handleSession = session;
          status('Saved');
        }
      } catch (error) {
        status(message(error));
      }
    },
    async dispose() {
      templateSaver.cancel();
      await autosave.dispose();
    },
  };
}
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
