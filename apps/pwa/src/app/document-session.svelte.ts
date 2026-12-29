// SPDX-License-Identifier: AGPL-3.0-or-later
import { untrack } from 'svelte';
import { SvelteDate } from 'svelte/reactivity';
import {
  createAutosaver,
  fileErrorMessage,
  missingBytesNotice,
  openedFileNotices,
  studioFileErrorText,
  type EditorDatabase,
  type EditorStore,
  type LabelDocument,
  type OpenedPackageFile,
  type StudioFileKind,
} from '@makersbrain/studio-editor';
import { PACKAGE_CLOSED, crashedError, isEngineError } from '@makersbrain/studio-editor/engine';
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

/**
 * The file the design open in the editor was opened from or last saved to (story E3-23), while that design is open:
 * its kind, which Save writes again, its name and handle, and for a package, the open package a save copies resources
 * from.
 */
interface LinkedFile {
  session: number;
  kind: StudioFileKind;
  name: string;
  handle?: DocumentFileHandle;
  /** The `lastModified` of the handle's file when the design was opened from it or last saved to it. */
  modified?: number;
  package?: OpenedPackageFile;
}

/** The status line once a file has opened: its title, then what the editor cannot show of it yet (story E3-23). */
export function openedStatus(document: Pick<LabelDocument, 'title' | 'pages' | 'outputs'>): string {
  const notices = openedFileNotices(document);
  return notices.length ? `Opened ${document.title}. ${notices.join(' ')}` : `Opened ${document.title}`;
}

/** The question when a design opened from a flat file no longer fits in one (story E3-23, English copy). */
export const flatFileGrownText = (name: string) =>
  `${name} no longer fits in a .mbs.json file (16 MiB). Save it as a Studio design (.mbs)?`;

/** Owns one editor's persistence lifecycle; create inside a Svelte effect scope. */
export function createDocumentSession({
  editor,
  database,
  files,
  prepare,
  status,
  replacing,
}: DocumentSessionDependencies) {
  let linked: LinkedFile | undefined;
  /** Stops the background copy of the linked package's resources (S7) once the design is replaced. */
  let copying: AbortController | undefined;
  /** The name of the flat file the last save found grown past 16 MiB, while the editor asks what to do. */
  let grownFlatFile = $state<string | undefined>();
  let savedDocument = $state.raw<LabelDocument | undefined>();
  /** Show cut line as the last autosave wrote it: a view setting since E3-14, which the saved file still keeps. */
  let savedCutLine = $state<boolean | undefined>();
  let armed = $state(false);
  let lastTemplateId: string | undefined;
  let lastTemplate: LabelDocument['data'];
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
  const templateSaver = debounced(1500, (id: string, template: NonNullable<LabelDocument['data']>) =>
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
    const template = editor.document.data;
    if (template && (id !== lastTemplateId || template !== lastTemplate)) {
      lastTemplateId = id;
      lastTemplate = template;
      untrack(() => templateSaver(id, template));
    }
  });
  /** Lets the linked file go: its package closes in the engine worker, and its copy stops. */
  function unlink() {
    copying?.abort();
    copying = undefined;
    if (linked?.package) files.close(linked.package);
    linked = undefined;
    grownFlatFile = undefined;
  }
  // Another design replacing the linked one, from Home, the library, Drive or a recovered autosave, lets the file go.
  $effect(() => {
    const session = editor.documentSession;
    if (linked && linked.session !== session) untrack(unlink);
  });
  /**
   * Copies the linked package's resources into the blob store in the background (S7, "Consequences for the plan"),
   * which saving and working offline need. A resource whose bytes in the file are not the design's is said in the
   * status line with E3-17's message; the design stays open, and a save refuses it until it is replaced. Where the
   * engine worker that held the package stopped (`package.closed`), the package opens again from the same file in the
   * next worker and the copy goes on there, once; the user is never told the package closed.
   */
  function copyResources(file: LinkedFile & { package: OpenedPackageFile }, reopened = false) {
    copying?.abort();
    const controller = (copying = new AbortController());
    const current = () => !controller.signal.aborted && linked === file;
    files
      .copyResources(file.package, controller.signal)
      .then(({ refused }) => {
        if (controller.signal.aborted || !refused.length) return;
        status(studioFileErrorText(refused[0].error, file.name) ?? message(refused[0].error));
      })
      .catch(async (error: unknown) => {
        if (!current()) return;
        if (!reopened && isEngineError(error) && error.code === PACKAGE_CLOSED) {
          try {
            const next = await files.reopen(file.package, file.package.file);
            if (!current()) return files.close(next);
            linked = { ...file, package: next };
            return copyResources(linked as LinkedFile & { package: OpenedPackageFile }, true);
          } catch (again) {
            error = again;
            if (!current()) return;
          }
        }
        // A worker that stopped again says so as any stopped call does.
        if (isEngineError(error) && error.code === PACKAGE_CLOSED) error = crashedError();
        status(studioFileErrorText(error, file.name) ?? message(error));
      });
  }
  function rememberRecent(id: string) {
    database
      .saveRecent({ id, kind: 'document', openedAt: new SvelteDate().toISOString() })
      .catch(report('Recent list not updated'));
  }
  return {
    get ready() {
      return armed;
    },
    /** The name of a flat file grown past 16 MiB while the editor asks whether to save a package instead. */
    get grownFlatFile() {
      return grownFlatFile;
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
        unlink();
        editor.replace(opened.document, opened.carry);
        rememberRecent(opened.document.id);
        linked = {
          session: editor.documentSession,
          kind: opened.kind,
          name: opened.name,
          ...(opened.handle && { handle: opened.handle }),
          ...(opened.modified !== undefined && { modified: opened.modified }),
          ...(opened.package && { package: opened.package }),
        };
        status(openedStatus(opened.document));
        if (linked.package) copyResources(linked as LinkedFile & { package: OpenedPackageFile });
        return true;
      } catch (error) {
        // The open design stays as it was: nothing replaced it (story E3-16's old-format message among the errors).
        status(message(error));
        return false;
      } finally {
        leaving?.();
      }
    },
    /**
     * Saves the design (story E3-23): a new design as a package; one opened from a file as that file's kind, to its
     * handle where it has one. A design opened from a flat file that no longer fits in 16 MiB asks first
     * (`grownFlatFile`); `kind` 'package' then saves it as a new `.mbs`.
     */
    async save(kind?: StudioFileKind) {
      const document = editor.document;
      const carry = editor.carry;
      const session = editor.documentSession;
      const file = linked?.session === session ? linked : undefined;
      const writing = kind ?? file?.kind ?? 'package';
      const same = file?.kind === writing;
      grownFlatFile = undefined;
      try {
        const prepared = await prepare(document);
        const saved = await files.save(prepared.document, {
          kind: writing,
          ...(same &&
            file.handle && {
              existing: file.handle,
              ...(file.modified !== undefined && { modified: file.modified }),
            }),
          ...(same && !file.handle && { suggestedName: file.name }),
          ...(file?.package && { opened: file.package }),
        });
        await database.saveDocument(document, carry);
        if (editor.documentSession !== session) return;
        const name = saved.handle?.name ?? (same ? file.name : undefined);
        const next: LinkedFile = {
          session,
          kind: saved.kind,
          name: name ?? file?.name ?? '',
          ...(saved.handle && { handle: saved.handle }),
          ...(saved.modified !== undefined && { modified: saved.modified }),
          ...(file?.package && { package: file.package }),
        };
        // A package written over the one it was opened from through the same handle: the old file no longer reads
        // (S7), so the package is opened again from the new one, and its resources are copied from there.
        if (saved.kind === 'package' && saved.handle && file?.package && saved.handle === file.handle) {
          copying?.abort();
          copying = undefined;
          next.package = await files.reopen(file.package, await saved.handle.getFile());
        }
        if (editor.documentSession !== session) {
          if (next.package && next.package !== file?.package) files.close(next.package);
          return;
        }
        linked = next;
        if (next.package && next.package !== file?.package)
          copyResources(next as LinkedFile & { package: OpenedPackageFile });
        status('Saved');
      } catch (error) {
        if (writing === 'flat' && isEngineError(error) && error.code === 'format.flat_file_too_large' && file) {
          grownFlatFile = file.name;
          return;
        }
        status(message(error));
      }
    },
    /** The answer to `grownFlatFile`: save the design as a new `.mbs`, or keep it as it is. */
    answerGrownFlatFile(saveAsPackage: boolean) {
      grownFlatFile = undefined;
      return saveAsPackage ? this.save('package') : Promise.resolve();
    },
    async dispose() {
      unlink();
      templateSaver.cancel();
      await autosave.dispose();
    },
  };
}
const message = fileErrorMessage;
