// SPDX-License-Identifier: AGPL-3.0-or-later
import { untrack } from 'svelte';
import { SvelteDate } from 'svelte/reactivity';
import {
  createAutosaver,
  fileErrorMessage,
  FileChangedSinceError,
  type FileFingerprint,
  SaveCancelledError,
  missingBytesNotice,
  openedFileNotices,
  studioFileErrorText,
  studioFileName,
  type EditorDatabase,
  type EditorStore,
  type LabelDocument,
  type OpenedPackageFile,
  type StudioFileKind,
} from '@makersbrain/studio-editor';
import {
  PACKAGE_CLOSED,
  crashedError,
  fileChangedError,
  isEngineError,
  isFileReadError,
} from '@makersbrain/studio-editor/engine';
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
  /** The content fingerprint of the handle's file, taken with `modified`. */
  fingerprint?: FileFingerprint;
  package?: OpenedPackageFile;
}

/** How a save goes to the linked file: as usual, over it unchecked, or to a new file next to it (question 20). */
type SaveTarget = 'linked' | 'replace' | 'copy';

/** The status line once a file has opened: its title, then what the editor cannot show of it yet (story E3-23). */
export function openedStatus(document: Pick<LabelDocument, 'title' | 'pages' | 'outputs'>): string {
  const notices = openedFileNotices(document);
  return notices.length ? `Opened ${document.title}. ${notices.join(' ')}` : `Opened ${document.title}`;
}

/** The question when a design opened from a flat file no longer fits in one (story E3-23, English copy). */
export const flatFileGrownText = (name: string) =>
  `${name} no longer fits in a .mbs.json file (16 MiB). Save it as a Studio design (.mbs)?`;

/** The question when the linked file changed since it was opened or saved (story E3-23, question 20). */
export const fileChangedSinceText = (name: string) =>
  `${name} has changed since you opened or last saved it here. Replace it with this design and lose those changes, or save this design as a new file?`;

/** What the question about a changed file was answered: Save as…, Replace or Cancel. */
export type ChangedFileAnswer = 'copy' | 'replace' | 'cancel';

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
  /**
   * The wait of the last save to write through a file handle (story E3-23): raised before the writable is created, and
   * ended once the save has opened the package again from the file it wrote, or has ended otherwise. Until then the link
   * and the page's index may name a file that no longer reads, so the design's saves and autosaves wait for it. It is
   * the open design's alone: another design replacing that one releases its autosaves at once and drops the wait, and a
   * replaced design's save raises none (`raiseWait`).
   */
  let reopening: SaveWait | undefined;
  /** How many times a save has raised its wait (`reopening`). */
  let reopens = 0;
  /** The document session of each document given to the autosave: a replaced design's autosave says nothing. */
  const autosaved = new WeakMap<LabelDocument, number>();
  /** The name of the flat file the last save found grown past 16 MiB, while the editor asks what to do. */
  let grownFlatFile = $state<string | undefined>();
  /** The name of the file the last save found changed since it was opened or saved, while the editor asks. */
  let changedFile = $state<string | undefined>();
  let savedDocument = $state.raw<LabelDocument | undefined>();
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
  const autosave = createAutosaver(
    {
      async autosave(document, carry) {
        const session = autosaved.get(document);
        for (let again = false; ; again = true) {
          // A save writing over the file goes first (`reopening`).
          while (reopening) await reopening.released;
          const began = reopens;
          try {
            return await database.autosave(document, carry);
          } catch (error) {
            // A save wrote over the package's file while this autosave read it: it tries once more, from the saved
            // file, once the package has opened again from it.
            if (!again && reopens !== began && isFileReadError(error)) continue;
            // The status line is the new design's once another replaced this one: its autosave says nothing.
            throw session === undefined || session === editor.documentSession ? error : new ReplacedAutosave(error);
          }
        }
      },
    },
    1500,
    (error) => {
      if (!(error instanceof ReplacedAutosave)) report('Autosave unavailable')(error);
    },
    5000,
    (document) => {
      savedDocument = document;
    },
  );
  const templateSaver = debounced(1500, (id: string, template: NonNullable<LabelDocument['data']>) =>
    database.saveTemplate(id, template).catch(report('Records not saved')),
  );
  /** Gives the autosave `document`, the design open now, with its carry. */
  function autosaveDocument(document: LabelDocument) {
    autosaved.set(document, editor.documentSession);
    autosave(document, { ...editor.carry, document: { ...editor.carry.document } });
  }
  $effect(() => {
    if (!armed) return;
    const document = editor.document;
    // Show cut line is a view setting (story E3-14) that v6 files and the stored form no longer keep (story E3-23):
    // switching it neither autosaves nor marks the design unsaved.
    untrack(() => autosaveDocument(document));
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
    changedFile = undefined;
  }
  // Another design replacing the linked one, from Home, the library, Drive or a recovered autosave, lets the file go.
  $effect(() => {
    const session = editor.documentSession;
    if (linked && linked.session !== session) untrack(unlink);
    // The replaced design's autosaves waiting for its save go at once: the autosaver writes one draft at a time, and
    // the next design's would wait behind them.
    if (reopening && reopening.session !== session) {
      reopening.release();
      reopening = undefined;
    }
  });
  /**
   * Raises the wait of a save of the design of `session` (`reopening`), unless another design has replaced it: that
   * save holds back none of the design open now. What it gives ends the wait, once or more.
   */
  function raiseWait(session: number) {
    let end!: () => void;
    let release!: () => void;
    const ended = new Promise<void>((done) => (end = done));
    const wait: SaveWait = {
      session,
      ended,
      released: Promise.race([ended, new Promise<void>((done) => (release = done))]),
      release: () => release(),
    };
    if (session === editor.documentSession) {
      reopening = wait;
      reopens++;
    }
    return () => {
      if (reopening === wait) reopening = undefined;
      end();
    };
  }
  /** Keeps a design another replaced in the library, and says nothing: the status line is the new design's. */
  const storeReplaced = (document: LabelDocument, carry: EditorStore['carry']) =>
    database.saveDocument(document, carry).catch(() => {});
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
  async function saveTo(kind: StudioFileKind | undefined, target: SaveTarget) {
    const document = editor.document;
    const carry = editor.carry;
    const session = editor.documentSession;
    // A save while an earlier one of this design writes over its file, or opens the package again from the file it
    // wrote, waits for that: until then the link names the old file, which no longer reads, and this save would refuse
    // it as changed.
    while (reopening && reopening.session === session) await reopening.ended;
    // Another design replaced this one meanwhile: the library keeps it, and the status line and the picker are the
    // new design's.
    if (editor.documentSession !== session) return storeReplaced(document, carry);
    const file = linked?.session === session ? linked : undefined;
    const writing = kind ?? file?.kind ?? 'package';
    const same = file?.kind === writing;
    const through = same && file.handle && target !== 'copy' ? file.handle : undefined;
    grownFlatFile = undefined;
    changedFile = undefined;
    /** Ends this save's wait (`reopening`), once raised. */
    let endWait: (() => void) | undefined;
    try {
      const prepared = await prepare(document);
      // The package as it is now: the background copy opens it again once the worker that held it stopped.
      const opened = (linked?.session === session ? linked : file)?.package;
      const saved = await files.save(prepared.document, {
        kind: writing,
        // Replace writes over the file unchecked: without its time, the save does not compare.
        ...(through && {
          existing: through,
          ...(target === 'linked' && file!.modified !== undefined && { modified: file!.modified }),
          ...(target === 'linked' && file!.fingerprint && { fingerprint: file!.fingerprint }),
        }),
        // The file's own name, or, for the other kind, its name with that kind's extension ("Grown.mbs"); a copy's
        // "{name} copy", in the file's folder.
        ...(file &&
          !through && {
            suggestedName:
              target === 'copy'
                ? studioFileName(file.name, ' copy', writing)
                : same
                  ? file.name
                  : studioFileName(file.name, '', writing),
          }),
        ...(target === 'copy' && file?.handle && { startIn: file.handle }),
        ...(opened && { opened }),
        // From the writable on, the file may no longer read as it did: the design's saves and autosaves wait.
        beforeWrite: () => void (endWait ??= raiseWait(session)),
      });
      if (editor.documentSession !== session) {
        // Another design replaced this one while its file was written: the library keeps what was saved all the same.
        await storeReplaced(document, carry);
        return;
      }
      // The file is written: the link follows it at once, whatever the browser's storage and the reopen below do, so
      // that the next save compares the file with what this one wrote.
      const name = saved.handle?.name ?? (same && target !== 'copy' ? file.name : undefined);
      const next: LinkedFile = {
        session,
        kind: saved.kind,
        name: name ?? file?.name ?? '',
        ...(saved.handle && { handle: saved.handle }),
        ...(saved.modified !== undefined && { modified: saved.modified }),
        ...(saved.fingerprint && { fingerprint: saved.fingerprint }),
        ...(opened && { package: opened }),
      };
      linked = next;
      // A package written over the file it was opened from, which then no longer reads (S7): through the same
      // handle, or picked in the save picker after an Upload, which only a read of the old file tells. The copy from
      // the old file stops at once, and the package opens again from the saved file before the design is stored, so
      // that the storage, which checks the bytes it has not, and then the copy read the saved file, never the old one.
      let current = next;
      // A package that fails to open again keeps the link, and the error is said. The design is stored all the same,
      // with the resources the page can still read, in effect those the background copy had stored; where that fails
      // too, the error said is still the reopen's.
      let reopenFailed: { error: unknown } | undefined;
      let left = false;
      /**
       * Stores the design, then, unless another design or a later save has taken the link from `link` meanwhile, copies
       * the package opened again and says how the save ended. A failure of the storage is said beside "Saved": the file
       * holds the design.
       */
      const finish = async (link: LinkedFile, failed?: { error: unknown }) => {
        const stored = await database.saveDocument(document, carry).then(
          () => undefined,
          (error: unknown) => ({ error }),
        );
        if (linked !== link || editor.documentSession !== session) return;
        if (link !== next) copyResources(link as LinkedFile & { package: OpenedPackageFile });
        if (failed) status(message(failed.error));
        else status(stored ? `Saved. Autosave unavailable: ${message(stored.error)}` : 'Saved');
      };
      // A download raised no wait before it wrote: saves and autosaves wait for the reopen below all the same.
      const end = (endWait ??= raiseWait(session));
      try {
        if (
          saved.kind === 'package' &&
          saved.handle &&
          opened &&
          (saved.handle === file?.handle || !(await stillReads(opened.file)))
        ) {
          if (linked === next) {
            copying?.abort();
            copying = undefined;
          }
          const handle = saved.handle;
          const reopened = await withinReopenLimit(
            Promise.resolve().then(async () => files.reopen(opened, await handle.getFile())),
            (late) => {
              // A package that opens past the limit already holds the page's index (`reopenPackage`): where the link
              // is still this save's, it is kept, and the save ends as one whose package opened again. Another design
              // replacing this one has let the link go (`unlink`).
              if (linked !== next) return files.close(late);
              finish((linked = { ...next, package: late })).catch(() => {});
              // The autosave that failed at the limit, from the file the save replaced, is not tried again by itself:
              // the design open now is autosaved once more, from the index the package moved to the saved file.
              if (armed) autosaveDocument(editor.document);
            },
          ).catch((error: unknown) => void (reopenFailed = { error }));
          // Replaced or saved again meanwhile: the package opened again goes.
          if (linked !== next || editor.documentSession !== session) {
            if (reopened) files.close(reopened);
            left = true;
          } else if (reopened) current = linked = { ...next, package: reopened };
        }
      } finally {
        end();
      }
      // A replaced design is stored all the same, and one saved again is the later save's to store.
      if (left) {
        if (editor.documentSession !== session) await storeReplaced(document, carry);
        return;
      }
      await finish(current, reopenFailed);
    } catch (error) {
      // Another design replaced this one: the library keeps it all the same, and the status line and the questions
      // are the new design's.
      if (editor.documentSession !== session) {
        await storeReplaced(document, carry);
        return;
      }
      if (writing === 'flat' && isEngineError(error) && error.code === 'format.flat_file_too_large' && file) {
        grownFlatFile = file.name;
        return;
      }
      if (error instanceof FileChangedSinceError && file) {
        changedFile = file.name;
        return;
      }
      // The save picker closed without a choice: nothing was written, and there is nothing to say. Any other AbortError
      // is said, a write the browser stopped as "Stopped. Nothing was written." (`SaveStoppedError`).
      if (error instanceof SaveCancelledError) return;
      status(message(error));
    } finally {
      // A save that ends before the reopen above, failed or replaced, ends its wait too.
      endWait?.();
    }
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
    /** The name of the linked file, changed since it was opened or saved, while the editor asks what to do. */
    get changedFile() {
      return changedFile;
    },
    get saveState() {
      return !armed ? '' : editor.document === savedDocument ? 'Saved' : 'Unsaved changes';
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
          ...(opened.fingerprint && { fingerprint: opened.fingerprint }),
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
     * (`grownFlatFile`); `kind` 'package' then saves it as a new `.mbs`. A linked file changed since it was opened or
     * saved asks too (`changedFile`, question 20), and nothing is written until it is answered. A save picker closed
     * without a choice writes nothing and says nothing.
     */
    save(kind?: StudioFileKind) {
      return saveTo(kind, 'linked');
    },
    /** The answer to `grownFlatFile`: save the design as a new `.mbs`, or keep it as it is. */
    answerGrownFlatFile(saveAsPackage: boolean) {
      grownFlatFile = undefined;
      return saveAsPackage ? saveTo('package', 'linked') : Promise.resolve();
    },
    /**
     * The answer to `changedFile`: save the design as a new file next to it, suggesting "{name} copy", to which it is
     * linked from then on; write over it; or leave everything as it was, so that the next Save asks again.
     */
    answerChangedFile(answer: ChangedFileAnswer) {
      changedFile = undefined;
      return answer === 'cancel' ? Promise.resolve() : saveTo(undefined, answer);
    },
    async dispose() {
      unlink();
      templateSaver.cancel();
      await autosave.dispose();
    },
  };
}
const message = fileErrorMessage;
/**
 * A save's wait (`reopening`): `ended` settles once the save ends it, and `released` then too, or as soon as `release`
 * says that another design replaced the save's.
 */
interface SaveWait {
  session: number;
  ended: Promise<void>;
  released: Promise<void>;
  release(): void;
}
/**
 * How long a save waits for the package to open again from the file it wrote before it takes the reopen as failed: a
 * `getFile` or an engine call that never answers would otherwise hold back the design's saves and autosaves. No other
 * timeout in the editor ends a call that does not answer, so this one is its own: a minute, far more than a package
 * takes to open, even in an engine worker that has to start first.
 */
export const REOPEN_LIMIT_MS = 60_000;
/**
 * Settles as `reopen` does, or rejects with `file.changed`, as a reopen that cannot read the file does, once
 * `REOPEN_LIMIT_MS` has passed; a package `reopen` opens after that goes to `late`.
 */
function withinReopenLimit(reopen: Promise<OpenedPackageFile>, late: (opened: OpenedPackageFile) => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      void reopen.then(late, () => {});
      reject(fileChangedError());
    }, REOPEN_LIMIT_MS);
  });
  return Promise.race([reopen, limit]).finally(() => clearTimeout(timer));
}
/** The failure of an autosave of a design another replaced since, which the status line does not say. */
class ReplacedAutosave {
  constructor(readonly error: unknown) {}
}
/** Whether the browser still reads `file`: one picked before a save over it no longer does. */
const stillReads = (file: Blob) =>
  file
    .slice(0, 1)
    .arrayBuffer()
    .then(
      () => true,
      () => false,
    );
