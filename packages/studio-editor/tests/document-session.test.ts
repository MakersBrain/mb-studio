// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync } from 'svelte';
import {
  createDocumentSession,
  fileChangedSinceText,
  flatFileGrownText,
  openedStatus,
  REOPEN_LIMIT_MS,
  type DocumentSessionDependencies,
} from '../../../apps/pwa/src/app/document-session.svelte.js';
import { createEditorStore, defaultDocument, updateDocument, type LabelDocument } from '../src/index.js';
import { effectScope } from './helpers/runes.svelte.js';
import { emptyCarry, type V5Carry } from '../src/core/v5-carry.js';
import {
  FileChangedSinceError,
  SaveCancelledError,
  SaveStoppedError,
  type OpenedDocumentFile,
} from '../src/formats/files.js';
import type { OpenedPackageFile } from '../src/formats/studio-file.js';

type DocumentFiles = DocumentSessionDependencies['files'];
type SavedFile = Awaited<ReturnType<DocumentFiles['save']>>;
/** A flat file `files.open` read, without a handle unless one is given. */
const opened = (
  document: LabelDocument,
  more: Partial<Omit<OpenedDocumentFile, 'document' | 'carry'>> = {},
): OpenedDocumentFile => ({ kind: 'flat', document, carry: emptyCarry(), name: 'opened.mbs.json', ...more });
/** A file handle of `name`, whose `getFile` gives a file of that name. */
const handleOf = (name: string) => ({
  name,
  getFile: vi.fn(async () => new File(['saved'], name)),
  createWritable: vi.fn(),
});

/** What a save gives `files.save` beside `options`: the call that raises its wait before the file is written. */
const withWait = (options: object) => ({ ...options, beforeWrite: expect.any(Function) });

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
  vi.useRealTimers();
});

function fixture() {
  const editor = createEditorStore(defaultDocument());
  const recovered = defaultDocument();
  const database = {
    autosave: vi.fn(async (_document: LabelDocument, _carry: V5Carry) => {}),
    latestAutosave: vi.fn(async () => ({
      document: recovered,
      carry: emptyCarry(),
      missing: [] as string[],
      savedAt: '2026-01-01T00:00:00Z',
    })),
    saveRecent: vi.fn(async () => {}),
    saveDocument: vi.fn(async (_document: LabelDocument, _carry: V5Carry) => {}),
    saveTemplate: vi.fn(async () => {}),
  };
  const files = {
    open: vi.fn<DocumentFiles['open']>(async () => opened(defaultDocument())),
    read: vi.fn<DocumentFiles['read']>(async () => opened(defaultDocument())),
    save: vi.fn<DocumentFiles['save']>(async (_document, { kind }) => ({ kind })),
    copyResources: vi.fn<DocumentFiles['copyResources']>(async () => ({ stored: [], refused: [] })),
    reopen: vi.fn<DocumentFiles['reopen']>(async (previous) => previous),
    close: vi.fn<DocumentFiles['close']>(),
  } satisfies DocumentFiles;
  const prepare = vi.fn(async (document: LabelDocument) => ({ document }));
  const status = vi.fn();
  /** The order of the engine's `replacing` (story E2-47), its end, and what the file service did. */
  const order: string[] = [];
  const replacing = vi.fn(() => {
    order.push('replacing');
    return () => order.push('ended');
  });
  const scope = effectScope(() => createDocumentSession({ editor, database, files, prepare, status, replacing }));
  const dispose = async () => {
    scope.dispose();
    await scope.value.dispose();
  };
  cleanups.push(dispose);
  return { editor, recovered, database, files, prepare, status, order, replacing, session: scope.value, dispose };
}

describe('PWA document session', () => {
  it('stops the engine keeping the document once a file is chosen, before its check, and ends that after', async () => {
    const f = fixture();
    const next = defaultDocument();
    vi.mocked(f.files.open).mockImplementation(async (_file, beforeCheck) => {
      f.order.push('picked');
      beforeCheck?.();
      f.order.push('check');
      return opened(next);
    });
    expect(await f.session.open()).toBe(true);
    expect(f.order).toEqual(['picked', 'replacing', 'check', 'ended']);
    expect(f.editor.document.id).toBe(next.id);
    // A file that fails its check ends it too.
    f.order.length = 0;
    vi.mocked(f.files.open).mockImplementation(async (_file, beforeCheck) => {
      beforeCheck?.();
      throw new Error('Document validation failed: bad');
    });
    expect(await f.session.open(new File(['{}'], 'bad.mbs.json'))).toBe(false);
    expect(f.order).toEqual(['replacing', 'ended']);
  });

  it('leaves the engine keeping the document when the picker is cancelled', async () => {
    const f = fixture();
    vi.mocked(f.files.open).mockRejectedValue(new DOMException('The user aborted a request.', 'AbortError'));
    expect(await f.session.open()).toBe(false);
    expect(f.replacing).not.toHaveBeenCalled();
    expect(f.order).toEqual([]);
  });

  it('restores before arming autosave and flushes the last snapshot on disposal', async () => {
    vi.useFakeTimers();
    const f = fixture();
    const restore = deferred<Awaited<ReturnType<typeof f.database.latestAutosave>>>();
    f.database.latestAutosave.mockReturnValue(restore.promise);
    const start = f.session.start();
    flushSync();
    await vi.advanceTimersByTimeAsync(2000);
    expect(f.database.autosave).not.toHaveBeenCalled();
    restore.resolve({ document: f.recovered, carry: emptyCarry(), missing: [], savedAt: '2026-01-01T00:00:00Z' });
    await start;
    flushSync();
    expect(f.editor.document.id).toBe(f.recovered.id);
    expect(f.session.saveState).toBe('Unsaved changes');
    await vi.advanceTimersByTimeAsync(1500);
    expect(f.database.autosave).toHaveBeenCalledOnce();
    expect(f.session.saveState).toBe('Saved');
    f.editor.execute(updateDocument({ title: 'pending edit' }));
    flushSync();
    await f.dispose();
    expect(f.database.autosave).toHaveBeenLastCalledWith(f.editor.document, f.editor.carry);
    await vi.advanceTimersByTimeAsync(6000);
    expect(f.database.autosave).toHaveBeenCalledTimes(2);
  });

  // The database may make the session wait, as while a tab of an older build holds it during an upgrade (story
  // E3-19): the editor can be used meanwhile, and the autosave read afterwards must not replace what was done. The app
  // restores the preferences before it starts the session, and that read may be the one that waits, so edits made
  // before `start` count as much as edits made while it reads the autosave.
  for (const when of ['before the session starts', 'while it reads the autosave'] as const)
    it(`keeps the edits made ${when}, and autosaves them once armed (story E3-19)`, async () => {
      vi.useFakeTimers();
      const f = fixture();
      const restore = deferred<Awaited<ReturnType<typeof f.database.latestAutosave>>>();
      f.database.latestAutosave.mockReturnValue(restore.promise);
      const edit = () => {
        f.editor.execute(updateDocument({ title: 'Work done while waiting' }));
        flushSync();
      };
      if (when === 'before the session starts') edit();
      const start = f.session.start();
      if (when === 'while it reads the autosave') edit();
      const edited = f.editor.document;
      restore.resolve({ document: f.recovered, carry: emptyCarry(), missing: [], savedAt: '2026-01-01T00:00:00Z' });
      await start;
      flushSync();
      expect(f.editor.document).toBe(edited);
      expect(f.editor.document.title).toBe('Work done while waiting');
      expect(f.database.saveRecent).not.toHaveBeenCalled();
      expect(f.status).toHaveBeenCalledWith(
        expect.stringMatching(/^Kept the changes made here; the autosave from .+ was not opened$/),
      );
      await vi.advanceTimersByTimeAsync(1500);
      expect(f.database.autosave).toHaveBeenCalledOnce();
      expect(f.database.autosave).toHaveBeenCalledWith(edited, f.editor.carry);
      expect(f.session.saveState).toBe('Saved');
    });

  it('saves the captured document while edits arrive during preparation', async () => {
    const f = fixture();
    const snapshot = f.editor.document;
    const carry = f.editor.carry;
    const prepared = deferred<{ document: LabelDocument }>();
    f.prepare.mockReturnValue(prepared.promise);
    const saving = f.session.save();
    f.editor.execute(updateDocument({ title: 'new edit' }));
    prepared.resolve({ document: snapshot });
    await saving;
    // A new design saves as a package (story E3-23).
    expect(f.files.save).toHaveBeenCalledWith(snapshot, withWait({ kind: 'package' }));
    expect(f.database.saveDocument).toHaveBeenCalledWith(snapshot, carry);
    expect(f.editor.document.title).toBe('new edit');
  });

  it('does not attach a late file handle to a reopened copy with the same ID', async () => {
    const f = fixture();
    const write = deferred<Awaited<ReturnType<typeof f.files.save>>>();
    vi.mocked(f.files.save).mockReturnValueOnce(write.promise);
    const first = f.session.save();
    await Promise.resolve();
    f.editor.replace(structuredClone(f.editor.document), emptyCarry());
    write.resolve({ kind: 'package', handle: handleOf('Label.mbs') });
    await first;
    await f.session.save();
    expect(f.files.save).toHaveBeenLastCalledWith(f.editor.document, withWait({ kind: 'package' }));
  });

  it('persists records under a new copy ID even when the template object is unchanged', async () => {
    vi.useFakeTimers();
    const f = fixture();
    await f.session.start();
    f.editor.execute(
      updateDocument({ data: { fields: [{ key: 'name' }], records: [{ name: 'one' }], previewRecord: 0 } }),
    );
    const original = f.editor.document;
    flushSync();
    await vi.advanceTimersByTimeAsync(1500);
    f.editor.fork('copy', original);
    flushSync();
    await vi.advanceTimersByTimeAsync(1500);
    expect(f.database.saveTemplate.mock.calls).toEqual([
      [original.id, original.data],
      ['copy', original.data],
    ]);
    expect(f.database.autosave).toHaveBeenLastCalledWith(f.editor.document, f.editor.carry);
  });

  it('cancels a pending template write when disposed', async () => {
    vi.useFakeTimers();
    const f = fixture();
    await f.session.start();
    f.editor.execute(
      updateDocument({ data: { fields: [{ key: 'name' }], records: [{ name: 'one' }], previewRecord: 0 } }),
    );
    flushSync();
    await f.dispose();
    await vi.advanceTimersByTimeAsync(2000);
    expect(f.database.saveTemplate).not.toHaveBeenCalled();
    expect(f.database.autosave).toHaveBeenCalledWith(f.editor.document, f.editor.carry);
  });

  it('reports persistence failure without marking an unsaved snapshot saved', async () => {
    vi.useFakeTimers();
    const f = fixture();
    f.database.autosave.mockRejectedValue(new Error('quota'));
    await f.session.start();
    flushSync();
    await vi.advanceTimersByTimeAsync(1500);
    expect(f.status).toHaveBeenCalledWith('Autosave unavailable: quota');
    expect(f.session.saveState).toBe('Unsaved changes');
    vi.mocked(f.files.save).mockRejectedValue(new Error('write failed'));
    await f.session.save();
    expect(f.status).toHaveBeenCalledWith('write failed');
    expect(f.database.saveDocument).not.toHaveBeenCalled();
  });
});

describe('opening and saving v6 files (story E3-23)', () => {
  /** A package `files.open` read: its open package, which the session keeps until the design is replaced. */
  const packageFile = (id: string) =>
    ({ info: { id }, file: new Blob(), slices: new Map() }) as unknown as OpenedPackageFile;

  it('saves a flat file back through its handle, under its name, while it fits', async () => {
    const f = fixture();
    const handle = handleOf('Shelf.mbs.json');
    const next = { ...defaultDocument(), title: 'Shelf' };
    f.files.open.mockResolvedValueOnce(opened(next, { name: 'Shelf.mbs.json', handle }));
    expect(await f.session.open()).toBe(true);
    expect(f.status).toHaveBeenLastCalledWith('Opened Shelf');
    await f.session.save();
    expect(f.files.save).toHaveBeenLastCalledWith(next, withWait({ kind: 'flat', existing: handle }));
    expect(f.status).toHaveBeenLastCalledWith('Saved');
    // Without a handle, as from Upload, the picker suggests the file's own name.
    f.files.open.mockResolvedValueOnce(opened(next, { name: 'Upload.mbs.json' }));
    await f.session.open(new File(['{}'], 'Upload.mbs.json'));
    await f.session.save();
    expect(f.files.save).toHaveBeenLastCalledWith(next, withWait({ kind: 'flat', suggestedName: 'Upload.mbs.json' }));
  });

  it('asks before saving a flat file grown past 16 MiB as a .mbs, and saves nothing on Cancel', async () => {
    const f = fixture();
    const handle = handleOf('Big.mbs.json');
    const next = defaultDocument();
    f.files.open.mockResolvedValueOnce(opened(next, { name: 'Big.mbs.json', handle }));
    await f.session.open();
    const tooLarge = { version: 1, code: 'format.flat_file_too_large', message: 'too large' };
    f.files.save.mockRejectedValueOnce(tooLarge);
    await f.session.save();
    expect(f.session.grownFlatFile).toBe('Big.mbs.json');
    expect(flatFileGrownText('Big.mbs.json')).toBe(
      'Big.mbs.json no longer fits in a .mbs.json file (16 MiB). Save it as a Studio design (.mbs)?',
    );
    await f.session.answerGrownFlatFile(false);
    expect(f.session.grownFlatFile).toBeUndefined();
    expect(f.files.save).toHaveBeenCalledOnce();
    f.files.save.mockRejectedValueOnce(tooLarge);
    await f.session.save();
    // Save as .mbs: a new package, through the picker, not over the flat file.
    const saved = handleOf('Big.mbs');
    f.files.save.mockResolvedValueOnce({ kind: 'package', handle: saved });
    await f.session.answerGrownFlatFile(true);
    // One picker, which suggests the file's name as a package's.
    expect(f.files.save).toHaveBeenLastCalledWith(next, withWait({ kind: 'package', suggestedName: 'Big.mbs' }));
    await f.session.save();
    expect(f.files.save).toHaveBeenLastCalledWith(next, withWait({ kind: 'package', existing: saved }));
  });

  it('says why a file does not open and leaves the open design as it was', async () => {
    const f = fixture();
    const before = f.editor.document;
    f.files.open.mockRejectedValueOnce(new Error('old.mbs.json uses an older Studio format and cannot be opened.'));
    expect(await f.session.open(new File(['{}'], 'old.mbs.json'))).toBe(false);
    expect(f.editor.document).toBe(before);
    expect(f.status).toHaveBeenLastCalledWith('old.mbs.json uses an older Studio format and cannot be opened.');
  });

  it('says what the editor cannot show yet of the file it opened', () => {
    const page = defaultDocument().pages[0];
    const document = { ...defaultDocument(), title: 'Leaflet', pages: [page, { ...page, id: 'p2' }] };
    expect(openedStatus(document)).toBe(
      'Opened Leaflet. Showing page 1 of 2. The other pages are kept and saved with the design.',
    );
    expect(openedStatus({ ...document, pages: [page], outputs: [] })).toBe(
      'Opened Leaflet. This design has no thermal output. Its other outputs are kept and saved with it. It cannot be ' +
        'printed on a label printer yet.',
    );
  });

  it('copies a package in the background, opens it again after a save over it, and lets it go when replaced', async () => {
    const f = fixture();
    const handle = handleOf('Design.mbs');
    const first = packageFile('first');
    const again = packageFile('again');
    f.files.open.mockResolvedValueOnce(
      opened(defaultDocument(), { kind: 'package', name: 'Design.mbs', handle, package: first }),
    );
    await f.session.open();
    expect(f.files.copyResources).toHaveBeenLastCalledWith(first, expect.any(AbortSignal));
    f.files.save.mockResolvedValueOnce({ kind: 'package', handle });
    f.files.reopen.mockResolvedValueOnce(again);
    await f.session.save();
    expect(f.files.save).toHaveBeenLastCalledWith(
      f.editor.document,
      withWait({
        kind: 'package',
        existing: handle,
        opened: first,
      }),
    );
    // The browser no longer reads the old file: the package opens again from the saved one.
    expect(handle.getFile).toHaveBeenCalled();
    expect(f.files.reopen).toHaveBeenCalledWith(first, expect.any(File));
    expect(f.files.copyResources).toHaveBeenLastCalledWith(again, expect.any(AbortSignal));
    await f.session.save();
    expect(f.files.save).toHaveBeenLastCalledWith(
      f.editor.document,
      withWait({
        kind: 'package',
        existing: handle,
        opened: again,
      }),
    );
    // Another design replaces it: the package closes.
    f.editor.replace(defaultDocument(), emptyCarry());
    flushSync();
    expect(f.files.close).toHaveBeenCalledWith(again);
  });

  it('says a write the browser stopped, never silently, and nothing for the save picker closed', async () => {
    const f = fixture();
    f.files.save.mockRejectedValueOnce(
      new SaveStoppedError(new DOMException('Blocked by Safe Browsing.', 'AbortError')),
    );
    await f.session.save();
    expect(f.status).toHaveBeenLastCalledWith('Stopped. Nothing was written.');
    expect(f.database.saveDocument).not.toHaveBeenCalled();
    f.status.mockClear();
    f.files.save.mockRejectedValueOnce(
      new SaveCancelledError(new DOMException('The user aborted a request.', 'AbortError')),
    );
    await f.session.save();
    expect(f.status).not.toHaveBeenCalled();
  });

  it('says an AbortError that is no save cancelled, which a read the browser aborted gives', async () => {
    const f = fixture();
    f.files.save.mockRejectedValueOnce(new DOMException('The operation was aborted.', 'AbortError'));
    await f.session.save();
    expect(f.status).toHaveBeenLastCalledWith('The operation was aborted.');
  });

  it('stops the copy from the old file at once, and opens the package again before it stores the design', async () => {
    const f = fixture();
    const handle = handleOf('Design.mbs');
    const first = packageFile('first');
    const again = packageFile('again');
    f.files.open.mockResolvedValueOnce(
      opened(defaultDocument(), { kind: 'package', name: 'Design.mbs', handle, package: first }),
    );
    // The copy from the opened file runs on until the save stops it.
    const order: string[] = [];
    f.files.copyResources.mockImplementation(
      (pkg, signal) =>
        new Promise((resolve) => {
          order.push(`copy ${pkg.info.id}`);
          signal?.addEventListener('abort', () => {
            order.push(`stopped ${pkg.info.id}`);
            resolve({ stored: [], refused: [] });
          });
        }),
    );
    await f.session.open();
    f.files.save.mockResolvedValueOnce({ kind: 'package', handle, modified: 8 });
    f.files.reopen.mockImplementationOnce(async () => {
      order.push('reopen');
      return again;
    });
    f.database.saveDocument.mockImplementationOnce(async () => void order.push('store'));
    await f.session.save();
    // The storage checks the bytes it has not from the saved file, which the package opened again reads.
    expect(order).toEqual(['copy first', 'stopped first', 'reopen', 'store', 'copy again']);
    expect(f.status).toHaveBeenLastCalledWith('Saved');
  });

  it('lets the package opened again go where the design is replaced, or saved again, while it opens or fails', async () => {
    for (const [meanwhile, outcome] of [
      ['replaced', 'opens'],
      ['saved again', 'opens'],
      ['replaced', 'fails'],
      ['saved again', 'fails'],
    ] as const) {
      const label = `${meanwhile}, ${outcome}`;
      const f = fixture();
      const handle = handleOf('Design.mbs');
      const first = packageFile('first');
      const again = packageFile('again');
      const third = packageFile('third');
      const design = { ...defaultDocument(), title: 'Design' };
      f.files.open.mockResolvedValueOnce(
        opened(design, { kind: 'package', name: 'Design.mbs', handle, package: first }),
      );
      await f.session.open();
      let settle!: { resolve: (opened: OpenedPackageFile) => void; reject: (error: unknown) => void };
      const reopen = new Promise<OpenedPackageFile>((resolve, reject) => (settle = { resolve, reject }));
      const [write, later] = [deferred<SavedFile>(), deferred<SavedFile>()];
      f.files.save
        .mockReturnValueOnce(write.promise)
        .mockReturnValueOnce(later.promise)
        .mockResolvedValue({ kind: 'package', handle, modified: 8 });
      f.files.reopen.mockReturnValueOnce(reopen).mockResolvedValueOnce(third);
      const saving = f.session.save();
      // Saved again while the first write runs: a save that starts while the package opens again waits for it.
      const again2 = meanwhile === 'saved again' ? f.session.save() : undefined;
      await vi.waitFor(() => expect(f.files.save).toHaveBeenCalledTimes(again2 ? 2 : 1));
      write.resolve({ kind: 'package', handle, modified: 8 });
      await vi.waitFor(() => expect(f.files.reopen).toHaveBeenCalledTimes(1));
      if (meanwhile === 'replaced') {
        f.editor.replace(defaultDocument(), emptyCarry());
        flushSync();
      } else {
        later.resolve({ kind: 'package', handle, modified: 8 });
        await again2;
      }
      f.status.mockClear();
      f.database.saveDocument.mockClear();
      if (outcome === 'opens') settle.resolve(again);
      else settle.reject(new DOMException('The file could not be read.', 'NotReadableError'));
      await saving;
      if (outcome === 'opens') expect(f.files.close, label).toHaveBeenCalledWith(again);
      expect(f.files.copyResources, label).not.toHaveBeenCalledWith(again, expect.anything());
      expect(f.status, label).not.toHaveBeenCalled();
      if (meanwhile === 'replaced') {
        // The library keeps the design the file was written for.
        expect(f.database.saveDocument, label).toHaveBeenCalledWith(design, expect.anything());
        continue;
      }
      // The later save's package stays linked, and the later save stores: the next save writes from its package.
      expect(f.database.saveDocument, label).not.toHaveBeenCalled();
      await f.session.save();
      expect(f.files.save).toHaveBeenLastCalledWith(
        f.editor.document,
        withWait({
          kind: 'package',
          existing: handle,
          modified: 8,
          opened: third,
        }),
      );
    }
  });

  it('saves, and autosaves, only once the package has opened again from the file a save wrote', async () => {
    vi.useFakeTimers();
    const f = fixture();
    f.database.latestAutosave.mockResolvedValueOnce(undefined as never);
    await f.session.start();
    const handle = handleOf('Design.mbs');
    const [first, again] = [packageFile('first'), packageFile('again')];
    f.files.open.mockResolvedValueOnce(
      opened(
        { ...defaultDocument(), title: 'Design' },
        { kind: 'package', name: 'Design.mbs', handle, package: first },
      ),
    );
    await f.session.open();
    const reopen = deferred<OpenedPackageFile>();
    f.files.reopen.mockReturnValueOnce(reopen.promise);
    f.files.save.mockResolvedValue({ kind: 'package', handle, modified: 8 });
    f.editor.execute(updateDocument({ title: 'First' }));
    flushSync();
    const saving = f.session.save();
    await vi.advanceTimersByTimeAsync(0);
    expect(f.files.reopen).toHaveBeenCalledOnce();
    // Edited and saved again, then autosaved, while the package opens again from the saved file: both wait, since
    // the link and the page's index still name the file the first save replaced.
    f.editor.execute(updateDocument({ title: 'Second' }));
    flushSync();
    const second = f.editor.document;
    const savingAgain = f.session.save();
    const autosaves = f.database.autosave.mock.calls.length;
    await vi.advanceTimersByTimeAsync(6000);
    expect(f.files.save).toHaveBeenCalledOnce();
    expect(f.database.autosave).toHaveBeenCalledTimes(autosaves);
    reopen.resolve(again);
    await saving;
    await savingAgain;
    await vi.advanceTimersByTimeAsync(0);
    expect(f.files.save).toHaveBeenLastCalledWith(
      second,
      withWait({
        kind: 'package',
        existing: handle,
        modified: 8,
        opened: again,
      }),
    );
    expect(f.database.autosave).toHaveBeenLastCalledWith(second, expect.anything());
    expect(f.status).toHaveBeenLastCalledWith('Saved');
    expect(f.session.saveState).toBe('Saved');
  });

  it('tries an autosave once more, from the saved file, where a save over the package replaced it during the read', async () => {
    vi.useFakeTimers();
    const f = fixture();
    f.database.latestAutosave.mockResolvedValueOnce(undefined as never);
    await f.session.start();
    const handle = handleOf('Design.mbs');
    const [first, again] = [packageFile('first'), packageFile('again')];
    f.files.open.mockResolvedValueOnce(
      opened(
        { ...defaultDocument(), title: 'Design' },
        { kind: 'package', name: 'Design.mbs', handle, package: first },
      ),
    );
    await f.session.open();
    await vi.advanceTimersByTimeAsync(0);
    f.editor.execute(updateDocument({ title: 'Edited' }));
    flushSync();
    const edited = f.editor.document;
    // The autosave of the edit reads the old file's slices while the save writes over it.
    let fail!: (error: unknown) => void;
    f.database.autosave.mockImplementationOnce(() => new Promise<void>((_, reject) => (fail = reject)));
    await vi.advanceTimersByTimeAsync(1500);
    expect(f.database.autosave).toHaveBeenLastCalledWith(edited, expect.anything());
    const calls = f.database.autosave.mock.calls.length;
    const reopen = deferred<OpenedPackageFile>();
    f.files.reopen.mockReturnValueOnce(reopen.promise);
    f.files.save.mockResolvedValue({ kind: 'package', handle, modified: 8 });
    const saving = f.session.save();
    await vi.advanceTimersByTimeAsync(0);
    expect(f.files.reopen).toHaveBeenCalledOnce();
    fail(new DOMException('The file could not be read.', 'NotReadableError'));
    await vi.advanceTimersByTimeAsync(0);
    // It waits for the package to open again, then tries once more.
    expect(f.database.autosave).toHaveBeenCalledTimes(calls);
    reopen.resolve(again);
    await saving;
    await vi.advanceTimersByTimeAsync(0);
    expect(f.database.autosave).toHaveBeenCalledTimes(calls + 1);
    expect(f.database.autosave).toHaveBeenLastCalledWith(edited, expect.anything());
    expect(f.status).not.toHaveBeenCalledWith(expect.stringMatching(/^Autosave unavailable/));
    expect(f.status).toHaveBeenLastCalledWith('Saved');
    expect(f.session.saveState).toBe('Saved');
  });

  it('tries an autosave once more at most, and says the second failure, though another save replaced the file again', async () => {
    vi.useFakeTimers();
    const f = fixture();
    f.database.latestAutosave.mockResolvedValueOnce(undefined as never);
    await f.session.start();
    const handle = handleOf('Design.mbs');
    f.files.open.mockResolvedValueOnce(
      opened(
        { ...defaultDocument(), title: 'Design' },
        { kind: 'package', name: 'Design.mbs', handle, package: packageFile('first') },
      ),
    );
    await f.session.open();
    await vi.advanceTimersByTimeAsync(0);
    f.editor.execute(updateDocument({ title: 'Edited' }));
    flushSync();
    const fails: Array<(error: unknown) => void> = [];
    f.database.autosave.mockImplementation(() => new Promise<void>((_, reject) => fails.push(reject)));
    f.files.save.mockResolvedValue({ kind: 'package', handle, modified: 8 });
    await vi.advanceTimersByTimeAsync(1500);
    const calls = f.database.autosave.mock.calls.length;
    const unreadable = () => new DOMException('The file could not be read.', 'NotReadableError');
    // Each read fails while a save writes over the file again.
    for (const attempt of [0, 1]) {
      await f.session.save();
      fails[fails.length - 1](unreadable());
      await vi.advanceTimersByTimeAsync(0);
      // Tried once more after the first save, and not again after the second.
      expect(f.database.autosave, `after save ${attempt + 1}`).toHaveBeenCalledTimes(calls + 1);
    }
    expect(f.status).toHaveBeenLastCalledWith('Autosave unavailable: The file changed while loading. Open it again.');
  });

  it("says nothing of a replaced design's autosave that fails, and still says the open design's", async () => {
    vi.useFakeTimers();
    const f = fixture();
    f.database.latestAutosave.mockResolvedValueOnce(undefined as never);
    await f.session.start();
    f.editor.execute(updateDocument({ title: 'Replaced' }));
    flushSync();
    f.database.autosave.mockRejectedValueOnce(new DOMException('The file could not be read.', 'NotReadableError'));
    // Another design replaces it before its autosave ran: the draft is autosaved at once, and fails.
    f.editor.replace({ ...defaultDocument(), title: 'Opened' }, emptyCarry());
    flushSync();
    f.status('Opened Opened');
    await vi.advanceTimersByTimeAsync(0);
    expect(f.database.autosave).toHaveBeenCalledOnce();
    expect(f.status).toHaveBeenLastCalledWith('Opened Opened');
    // The open design's own autosave that fails is said.
    f.database.autosave.mockRejectedValueOnce(new DOMException('The file could not be read.', 'NotReadableError'));
    await vi.advanceTimersByTimeAsync(1500);
    expect(f.database.autosave).toHaveBeenCalledTimes(2);
    expect(f.status).toHaveBeenLastCalledWith('Autosave unavailable: The file changed while loading. Open it again.');
  });

  /** A started session whose design was opened from the package `Design.mbs` through a handle, with fake timers. */
  async function packageSession() {
    vi.useFakeTimers();
    const f = fixture();
    f.database.latestAutosave.mockResolvedValueOnce(undefined as never);
    await f.session.start();
    const handle = handleOf('Design.mbs');
    const first = packageFile('first');
    f.files.open.mockResolvedValueOnce(
      opened(
        { ...defaultDocument(), title: 'Design' },
        { kind: 'package', name: 'Design.mbs', handle, package: first },
      ),
    );
    await f.session.open();
    await vi.advanceTimersByTimeAsync(0);
    /** Gives the design `title`, as the user would, and returns it. */
    const edit = (title: string) => {
      f.editor.execute(updateDocument({ title }));
      flushSync();
      return f.editor.document;
    };
    return { f, handle, first, edit };
  }
  /** A write of `saved` that raises the save's wait, as the browser's does before its writable, then waits for `write`. */
  const writing =
    (saved: SavedFile, write: Promise<unknown> = Promise.resolve()) =>
    async (_document: LabelDocument, options: Parameters<DocumentFiles['save']>[1]) => {
      options.beforeWrite?.();
      await write;
      return saved;
    };
  const unreadable = () => new DOMException('The file could not be read.', 'NotReadableError');

  it('makes saves and autosaves wait from before the file is written, and tries again an autosave it interrupted', async () => {
    const { f, handle, first, edit } = await packageSession();
    const edited = edit('Edited');
    // The autosave of the edit reads the old file's slices, and fails once the write has begun.
    let fail!: (error: unknown) => void;
    f.database.autosave.mockImplementationOnce(() => new Promise<void>((_, reject) => (fail = reject)));
    await vi.advanceTimersByTimeAsync(1500);
    const calls = f.database.autosave.mock.calls.length;
    const write = deferred<void>();
    f.files.save
      .mockImplementationOnce(writing({ kind: 'package', handle, modified: 8 }, write.promise))
      .mockResolvedValue({ kind: 'package', handle, modified: 9 });
    const saving = f.session.save();
    await vi.advanceTimersByTimeAsync(0);
    fail(unreadable());
    // Edited, saved again and autosaved while the file is written: they wait, though the write has not ended.
    const again = edit('Again');
    const savingAgain = f.session.save();
    await vi.advanceTimersByTimeAsync(6000);
    expect(f.files.save).toHaveBeenCalledOnce();
    expect(f.database.autosave).toHaveBeenCalledTimes(calls);
    write.resolve();
    await saving;
    await savingAgain;
    await vi.advanceTimersByTimeAsync(0);
    expect(f.files.save).toHaveBeenLastCalledWith(
      again,
      withWait({ kind: 'package', existing: handle, modified: 8, opened: first }),
    );
    // The autosave the write interrupted is tried once more, then the later edit's is written.
    expect(f.database.autosave.mock.calls.slice(calls).map(([document]) => document)).toEqual([edited, again]);
    expect(f.status).not.toHaveBeenCalledWith(expect.stringMatching(/^Autosave unavailable/));
    expect(f.status).toHaveBeenLastCalledWith('Saved');
  });

  it('ends the wait of a save whose write the browser stops', async () => {
    const { f, handle, edit } = await packageSession();
    f.files.save.mockImplementationOnce(async (_document, options) => {
      options.beforeWrite?.();
      throw new SaveStoppedError(new DOMException('Blocked by Safe Browsing.', 'AbortError'));
    });
    await f.session.save();
    expect(f.status).toHaveBeenLastCalledWith('Stopped. Nothing was written.');
    // Neither the next save nor the next autosave waits.
    const edited = edit('Edited');
    f.files.save.mockResolvedValueOnce({ kind: 'package', handle, modified: 8 });
    const saving = f.session.save();
    await vi.advanceTimersByTimeAsync(1500);
    expect(f.files.save).toHaveBeenCalledTimes(2);
    expect(f.database.autosave).toHaveBeenLastCalledWith(edited, expect.anything());
    await saving;
    expect(f.status).toHaveBeenLastCalledWith('Saved');
  });

  it('keeps the wait of a later save that begins its write while an earlier one opens the package again', async () => {
    const { f, handle, first, edit } = await packageSession();
    const reopen = deferred<OpenedPackageFile>();
    f.files.reopen.mockReturnValueOnce(reopen.promise);
    let later!: () => void;
    const write = deferred<void>();
    f.files.save
      .mockImplementationOnce(writing({ kind: 'package', handle, modified: 8 }))
      .mockImplementationOnce(async (_document, options) => {
        later = () => options.beforeWrite?.();
        await write.promise;
        return { kind: 'package', handle, modified: 9 };
      });
    // Saved twice at once: neither waits for the other, as neither has begun its write.
    const saving = f.session.save();
    const savingAgain = f.session.save();
    await vi.advanceTimersByTimeAsync(0);
    expect(f.files.save).toHaveBeenCalledTimes(2);
    expect(f.files.reopen).toHaveBeenCalledOnce();
    // The later save begins its write while the earlier one opens the package again, which then ends.
    later();
    reopen.resolve(packageFile('again'));
    await saving;
    const edited = edit('Edited');
    const calls = f.database.autosave.mock.calls.length;
    await vi.advanceTimersByTimeAsync(6000);
    expect(f.database.autosave).toHaveBeenCalledTimes(calls);
    write.resolve();
    await savingAgain;
    await vi.advanceTimersByTimeAsync(0);
    expect(f.database.autosave).toHaveBeenLastCalledWith(edited, expect.anything());
    expect(f.files.reopen).toHaveBeenLastCalledWith(first, expect.anything());
  });

  it('tries an autosave once more only where it failed to read the file', async () => {
    const { f, handle, edit } = await packageSession();
    edit('Edited');
    let fail!: (error: unknown) => void;
    f.database.autosave.mockImplementationOnce(() => new Promise<void>((_, reject) => (fail = reject)));
    await vi.advanceTimersByTimeAsync(1500);
    const calls = f.database.autosave.mock.calls.length;
    const reopen = deferred<OpenedPackageFile>();
    f.files.reopen.mockReturnValueOnce(reopen.promise);
    f.files.save.mockImplementationOnce(writing({ kind: 'package', handle, modified: 8 }));
    const saving = f.session.save();
    await vi.advanceTimersByTimeAsync(0);
    // The browser's storage refuses the draft while the save writes over the file: no read of it failed.
    fail(new Error('The storage is full.'));
    reopen.resolve(packageFile('again'));
    await saving;
    await vi.advanceTimersByTimeAsync(0);
    expect(f.database.autosave).toHaveBeenCalledTimes(calls);
    expect(f.status).toHaveBeenCalledWith('Autosave unavailable: The storage is full.');
  });

  it("stores a design another replaced while its save waited, and says nothing in the new design's status line", async () => {
    const { f, handle, edit } = await packageSession();
    const reopen = deferred<OpenedPackageFile>();
    f.files.reopen.mockReturnValueOnce(reopen.promise);
    f.files.save.mockResolvedValue({ kind: 'package', handle, modified: 8 });
    edit('First');
    const saving = f.session.save();
    await vi.advanceTimersByTimeAsync(0);
    expect(f.files.reopen).toHaveBeenCalledOnce();
    const second = edit('Second');
    const waiting = f.session.save();
    f.editor.replace({ ...defaultDocument(), title: 'Small' }, emptyCarry());
    flushSync();
    f.status.mockClear();
    f.database.saveDocument.mockClear();
    // The library cannot store it either.
    f.database.saveDocument.mockRejectedValue(unreadable());
    await vi.advanceTimersByTimeAsync(0);
    // It waits for its own design's package to open again, from which it is stored.
    expect(f.database.saveDocument).not.toHaveBeenCalled();
    reopen.resolve(packageFile('again'));
    await saving;
    await waiting;
    // No write, no picker, no question and no status: the library is asked to keep it.
    expect(f.files.save).toHaveBeenCalledOnce();
    expect(f.database.saveDocument).toHaveBeenCalledWith(second, expect.anything());
    expect(f.status).not.toHaveBeenCalled();
    expect(f.session.changedFile).toBeUndefined();
  });

  it('lets the next design save, and autosave, while the package of the one it replaced never opens again', async () => {
    const { f, handle, edit } = await packageSession();
    f.files.reopen.mockReturnValueOnce(new Promise<OpenedPackageFile>(() => {}));
    f.files.save.mockResolvedValueOnce({ kind: 'package', handle, modified: 8 });
    edit('First');
    const saving = f.session.save();
    await vi.advanceTimersByTimeAsync(0);
    // Edited, saved and autosaved while the package does not open again: they wait.
    const second = edit('Second');
    const waiting = f.session.save();
    await vi.advanceTimersByTimeAsync(1500);
    const calls = f.database.autosave.mock.calls.length;
    expect(f.files.save).toHaveBeenCalledOnce();
    // Another design replaces it: the replaced design's autosave goes at once.
    f.editor.replace({ ...defaultDocument(), title: 'Small' }, emptyCarry());
    flushSync();
    await vi.advanceTimersByTimeAsync(0);
    expect(f.database.autosave).toHaveBeenCalledTimes(calls + 1);
    expect(f.database.autosave).toHaveBeenLastCalledWith(second, expect.anything());
    // The new design's save and autosave wait for nothing of it.
    const small = edit('Small edited');
    const write = deferred<void>();
    f.files.save.mockImplementationOnce(writing({ kind: 'package', handle: handleOf('Small.mbs') }, write.promise));
    const savingSmall = f.session.save();
    await vi.advanceTimersByTimeAsync(0);
    expect(f.files.save).toHaveBeenLastCalledWith(small, withWait({ kind: 'package' }));
    // The replaced design's save gives up on its package at the limit, while the new design's write runs: it stores
    // that design, and the one waiting behind it, without waiting for the new design's write.
    f.status.mockClear();
    f.database.saveDocument.mockClear();
    await vi.advanceTimersByTimeAsync(REOPEN_LIMIT_MS);
    await saving;
    await waiting;
    expect(f.database.saveDocument).toHaveBeenCalledWith(second, expect.anything());
    expect(f.status).not.toHaveBeenCalled();
    write.resolve();
    await savingSmall;
    expect(f.status).toHaveBeenLastCalledWith('Saved');
    await vi.advanceTimersByTimeAsync(1500);
    expect(f.database.autosave).toHaveBeenLastCalledWith(small, expect.anything());
  });

  it('takes a package that has not opened again within a minute as failed, and lets it go once a later save has the link', async () => {
    // The minute is the decision; the tests below count from it.
    expect(REOPEN_LIMIT_MS).toBe(60_000);
    const { f, handle, edit } = await packageSession();
    // A package that opens again in time is kept past the limit.
    const again = packageFile('again');
    f.files.reopen.mockResolvedValueOnce(again);
    f.files.save.mockResolvedValue({ kind: 'package', handle, modified: 8 });
    await f.session.save();
    await vi.advanceTimersByTimeAsync(REOPEN_LIMIT_MS);
    expect(f.files.close).not.toHaveBeenCalled();
    expect(f.status).toHaveBeenLastCalledWith('Saved');
    // One that does not, as a `getFile` or an engine call that never answers.
    const late = deferred<OpenedPackageFile>();
    f.files.reopen.mockReturnValueOnce(late.promise);
    edit('First');
    const saving = f.session.save();
    await vi.advanceTimersByTimeAsync(0);
    const second = edit('Second');
    const waiting = f.session.save();
    await vi.advanceTimersByTimeAsync(REOPEN_LIMIT_MS - 1);
    expect(f.files.save).toHaveBeenCalledTimes(2);
    f.database.saveDocument.mockClear();
    await vi.advanceTimersByTimeAsync(1);
    await saving;
    // It is said as a package that cannot be read, and the design is stored all the same.
    expect(f.status).toHaveBeenCalledWith('The file changed while loading. Open it again.');
    expect(f.database.saveDocument).toHaveBeenCalled();
    // The save waiting behind it goes on, with the package it had.
    await waiting;
    expect(f.files.save).toHaveBeenLastCalledWith(
      second,
      withWait({ kind: 'package', existing: handle, modified: 8, opened: again }),
    );
    // The package that opens after all goes: the later save has the link.
    const opensLate = packageFile('late');
    late.resolve(opensLate);
    await vi.advanceTimersByTimeAsync(0);
    expect(f.files.close).toHaveBeenCalledWith(opensLate);
  });

  it("keeps a package that opens again just past the limit, where the link and the design are still the save's", async () => {
    const { f, handle, edit } = await packageSession();
    const late = deferred<OpenedPackageFile>();
    f.files.reopen.mockReturnValueOnce(late.promise);
    f.files.save.mockResolvedValue({ kind: 'package', handle, modified: 8 });
    const first = edit('First');
    // The storage and the autosave at the limit read the file the save replaced, and fail.
    f.database.saveDocument.mockClear();
    f.database.saveDocument.mockRejectedValueOnce(unreadable());
    f.database.autosave.mockRejectedValueOnce(unreadable());
    const saving = f.session.save();
    await vi.advanceTimersByTimeAsync(REOPEN_LIMIT_MS);
    await saving;
    expect(f.status).toHaveBeenCalledWith('The file changed while loading. Open it again.');
    expect(f.status).toHaveBeenCalledWith('Autosave unavailable: The file changed while loading. Open it again.');
    expect(f.session.saveState).toBe('Unsaved changes');
    const autosaves = f.database.autosave.mock.calls.length;
    const opensLate = packageFile('late');
    late.resolve(opensLate);
    await vi.advanceTimersByTimeAsync(0);
    // It is the link's, the copy goes on from it, the design is stored again and the save says Saved.
    expect(f.files.close).not.toHaveBeenCalledWith(opensLate);
    expect(f.files.copyResources).toHaveBeenLastCalledWith(opensLate, expect.anything());
    expect(f.database.saveDocument.mock.calls.map(([document]) => document)).toEqual([first, first]);
    expect(f.status).toHaveBeenLastCalledWith('Saved');
    // The design is autosaved again, with no edit, and the badge settles.
    await vi.advanceTimersByTimeAsync(1500);
    expect(f.database.autosave).toHaveBeenCalledTimes(autosaves + 1);
    expect(f.database.autosave).toHaveBeenLastCalledWith(first, expect.anything());
    expect(f.session.saveState).toBe('Saved');
    await f.session.save();
    expect(f.files.save).toHaveBeenLastCalledWith(
      first,
      withWait({ kind: 'package', existing: handle, modified: 8, opened: opensLate }),
    );
  });

  it("lets a package that opens past the limit go where another design replaced the save's meanwhile", async () => {
    const { f, handle, edit } = await packageSession();
    const late = deferred<OpenedPackageFile>();
    f.files.reopen.mockReturnValueOnce(late.promise);
    f.files.save.mockResolvedValueOnce({ kind: 'package', handle, modified: 8 });
    edit('First');
    const saving = f.session.save();
    await vi.advanceTimersByTimeAsync(REOPEN_LIMIT_MS);
    await saving;
    f.editor.replace({ ...defaultDocument(), title: 'Small' }, emptyCarry());
    flushSync();
    f.status.mockClear();
    const copies = f.files.copyResources.mock.calls.length;
    const opensLate = packageFile('late');
    late.resolve(opensLate);
    await vi.advanceTimersByTimeAsync(0);
    expect(f.files.close).toHaveBeenCalledWith(opensLate);
    expect(f.files.copyResources).toHaveBeenCalledTimes(copies);
    expect(f.status).not.toHaveBeenCalled();
    // The new design's save writes as a new design's does.
    f.files.save.mockResolvedValueOnce({ kind: 'package' });
    await f.session.save();
    expect(f.files.save).toHaveBeenLastCalledWith(f.editor.document, withWait({ kind: 'package' }));
  });

  it("says nothing of the reopen's failure once a package that opened just past the limit has the link", async () => {
    const { f, handle, edit } = await packageSession();
    const late = deferred<OpenedPackageFile>();
    f.files.reopen.mockReturnValueOnce(late.promise);
    f.files.save.mockResolvedValue({ kind: 'package', handle, modified: 8 });
    edit('First');
    // The storage after the limit takes a while, and the package opens meanwhile.
    const store = deferred<void>();
    f.database.saveDocument.mockReturnValueOnce(store.promise);
    const saving = f.session.save();
    await vi.advanceTimersByTimeAsync(REOPEN_LIMIT_MS);
    late.resolve(packageFile('late'));
    await vi.advanceTimersByTimeAsync(0);
    expect(f.status).toHaveBeenLastCalledWith('Saved');
    store.resolve();
    await saving;
    expect(f.status).not.toHaveBeenCalledWith('The file changed while loading. Open it again.');
  });

  it('stores a replaced design whose save fails, and says nothing, and asks nothing, of that failure', async () => {
    for (const failure of [
      new SaveStoppedError(new DOMException('Blocked by Safe Browsing.', 'AbortError')),
      new FileChangedSinceError('Design.mbs'),
    ]) {
      const { f, edit } = await packageSession();
      const edited = edit('Edited');
      let fail!: (error: unknown) => void;
      f.files.save.mockReturnValueOnce(new Promise<SavedFile>((_, reject) => (fail = reject)));
      const saving = f.session.save();
      await vi.advanceTimersByTimeAsync(0);
      f.editor.replace({ ...defaultDocument(), title: 'Small' }, emptyCarry());
      flushSync();
      f.status.mockClear();
      f.database.saveDocument.mockClear();
      fail(failure);
      await saving;
      expect(f.database.saveDocument, failure.name).toHaveBeenCalledWith(edited, expect.anything());
      expect(f.status, failure.name).not.toHaveBeenCalled();
      expect(f.session.changedFile, failure.name).toBeUndefined();
    }
  });

  it('stores a design another replaced during its write, where the browser then stops the write', async () => {
    const { f, edit } = await packageSession();
    const edited = edit('Unsaved edit');
    // The write has begun, and is held, when another design replaces this one; then the browser stops it.
    const write = deferred<void>();
    f.files.save.mockImplementationOnce(async (_document, options) => {
      options.beforeWrite?.();
      await write.promise;
      throw new SaveStoppedError(new DOMException('Blocked by Safe Browsing.', 'AbortError'));
    });
    const saving = f.session.save();
    await vi.advanceTimersByTimeAsync(0);
    f.editor.replace({ ...defaultDocument(), title: 'Small' }, emptyCarry());
    flushSync();
    f.status.mockClear();
    f.database.saveDocument.mockClear();
    write.resolve();
    await saving;
    // Nothing was written: the library keeps the edit, and the new design's status line says nothing of it.
    expect(f.database.saveDocument).toHaveBeenCalledWith(edited, expect.anything());
    expect(f.status).not.toHaveBeenCalled();
    // The new design's save waits for nothing.
    f.files.save.mockResolvedValueOnce({ kind: 'package', handle: handleOf('Small.mbs') });
    const small = edit('Small edited');
    await f.session.save();
    expect(f.files.save).toHaveBeenLastCalledWith(small, withWait({ kind: 'package' }));
    expect(f.status).toHaveBeenLastCalledWith('Saved');
  });

  it("raises no wait for a replaced design's save that writes later, which holds back none of the new design's", async () => {
    const { f, handle, edit } = await packageSession();
    let lateWrite!: () => void;
    const picked = deferred<void>();
    const write = deferred<void>();
    f.files.save.mockImplementationOnce(async (_document, options) => {
      await picked.promise;
      lateWrite = () => options.beforeWrite?.();
      lateWrite();
      await write.promise;
      return { kind: 'package', handle, modified: 8 };
    });
    const replaced = f.session.save();
    await vi.advanceTimersByTimeAsync(0);
    f.editor.replace({ ...defaultDocument(), title: 'Small' }, emptyCarry());
    flushSync();
    // The new design's write begins, then the replaced design's.
    const smallWrite = deferred<void>();
    f.files.save.mockImplementationOnce(
      writing({ kind: 'package', handle: handleOf('Small.mbs') }, smallWrite.promise),
    );
    const saving = f.session.save();
    await vi.advanceTimersByTimeAsync(0);
    picked.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(lateWrite).toBeDefined();
    const small = edit('Small edited');
    await vi.advanceTimersByTimeAsync(6000);
    const calls = f.database.autosave.mock.calls.length;
    // The new design's autosave waits for its own save alone.
    smallWrite.resolve();
    await saving;
    await vi.advanceTimersByTimeAsync(0);
    expect(f.database.autosave).toHaveBeenCalledTimes(calls + 1);
    expect(f.database.autosave).toHaveBeenLastCalledWith(small, expect.anything());
    write.resolve();
    await replaced;
  });

  it("passes the file's time back on a save to its handle, and keeps the time the save gives", async () => {
    const f = fixture();
    const handle = handleOf('Shelf.mbs.json');
    const next = { ...defaultDocument(), title: 'Shelf' };
    f.files.open.mockResolvedValueOnce(opened(next, { name: 'Shelf.mbs.json', handle, modified: 5 }));
    await f.session.open();
    f.files.save.mockResolvedValueOnce({ kind: 'flat', handle, modified: 9 });
    await f.session.save();
    expect(f.files.save).toHaveBeenLastCalledWith(next, withWait({ kind: 'flat', existing: handle, modified: 5 }));
    await f.session.save();
    expect(f.files.save).toHaveBeenLastCalledWith(next, withWait({ kind: 'flat', existing: handle, modified: 9 }));
  });

  it('asks before saving over a file changed since, and writes nothing until it is answered (question 20)', async () => {
    const f = fixture();
    const handle = handleOf('Shelf tags.mbs.json');
    const next = { ...defaultDocument(), title: 'Shelf tags' };
    const first = { size: 5, sha256: 'a'.repeat(64) };
    f.files.open.mockResolvedValueOnce(
      opened(next, { name: 'Shelf tags.mbs.json', handle, modified: 5, fingerprint: first }),
    );
    await f.session.open();
    const checked = { kind: 'flat', existing: handle, modified: 5, fingerprint: first };
    const refuse = () => f.files.save.mockRejectedValueOnce(new FileChangedSinceError('Shelf tags.mbs.json'));
    refuse();
    f.status.mockClear();
    await f.session.save();
    expect(f.files.save).toHaveBeenLastCalledWith(next, withWait(checked));
    expect(f.session.changedFile).toBe('Shelf tags.mbs.json');
    expect(fileChangedSinceText('Shelf tags.mbs.json')).toBe(
      'Shelf tags.mbs.json has changed since you opened or last saved it here. Replace it with this design and lose those changes, or save this design as a new file?',
    );
    // Nothing written, nothing said, and the design is not marked saved.
    expect(f.database.saveDocument).not.toHaveBeenCalled();
    expect(f.status).not.toHaveBeenCalled();
    // Cancel: no save, and the next Save checks against the same time and content.
    await f.session.answerChangedFile('cancel');
    expect(f.session.changedFile).toBeUndefined();
    expect(f.files.save).toHaveBeenCalledOnce();
    refuse();
    await f.session.save();
    expect(f.files.save).toHaveBeenLastCalledWith(next, withWait(checked));
    // Replace: once through the same handle, unchecked; the new time and content are kept for the next Save.
    const replaced = { size: 9, sha256: 'b'.repeat(64) };
    f.files.save.mockResolvedValueOnce({ kind: 'flat', handle, modified: 8, fingerprint: replaced });
    await f.session.answerChangedFile('replace');
    expect(f.files.save).toHaveBeenLastCalledWith(next, withWait({ kind: 'flat', existing: handle }));
    expect(f.status).toHaveBeenLastCalledWith('Saved');
    await f.session.save();
    expect(f.files.save).toHaveBeenLastCalledWith(next, withWait({ ...checked, modified: 8, fingerprint: replaced }));
  });

  it('stores the design a file was written for, though another design replaced it during the write', async () => {
    const f = fixture();
    const saved = { ...defaultDocument(), title: 'Original file' };
    f.editor.replace(saved, emptyCarry());
    flushSync();
    const write = deferred<Awaited<ReturnType<typeof f.files.save>>>();
    vi.mocked(f.files.save).mockReturnValueOnce(write.promise);
    const first = f.session.save();
    await Promise.resolve();
    f.editor.replace(defaultDocument(), emptyCarry());
    flushSync();
    write.resolve({ kind: 'flat', handle: handleOf('Label.mbs.json'), modified: 8 });
    await first;
    expect(f.database.saveDocument).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Original file' }),
      expect.anything(),
    );
    expect(f.status).not.toHaveBeenCalledWith('Saved');
    // The design that replaced it is linked to no file: its Save opens the picker.
    await f.session.save();
    expect(f.files.save).toHaveBeenLastCalledWith(f.editor.document, withWait({ kind: 'package' }));
  });

  it('keeps the time and content a save wrote where the storage then fails, so the next Save writes without asking', async () => {
    const f = fixture();
    const handle = handleOf('Shelf tags.mbs.json');
    const next = { ...defaultDocument(), title: 'Shelf tags' };
    const first = { size: 5, sha256: 'a'.repeat(64) };
    f.files.open.mockResolvedValueOnce(
      opened(next, { name: 'Shelf tags.mbs.json', handle, modified: 5, fingerprint: first }),
    );
    await f.session.open();
    const written = { size: 9, sha256: 'b'.repeat(64) };
    f.files.save.mockResolvedValueOnce({ kind: 'flat', handle, modified: 8, fingerprint: written });
    // The site's storage is full, or blocked: the file holds the design all the same.
    f.database.saveDocument.mockRejectedValueOnce(
      new DOMException('The quota has been exceeded.', 'QuotaExceededError'),
    );
    await f.session.save();
    expect(f.status).toHaveBeenLastCalledWith('Saved. Autosave unavailable: The quota has been exceeded.');
    // The next Save compares with what the save wrote: it writes, and asks nothing.
    await f.session.save();
    expect(f.files.save).toHaveBeenLastCalledWith(
      next,
      withWait({
        kind: 'flat',
        existing: handle,
        modified: 8,
        fingerprint: written,
      }),
    );
    expect(f.session.changedFile).toBeUndefined();
    expect(f.status).toHaveBeenLastCalledWith('Saved');
    // The browser's words for a file it no longer reads are never shown: the file changed, as E3-28 says.
    f.database.saveDocument.mockRejectedValueOnce(
      new DOMException(
        'The requested file could not be read, typically due to permission problems.',
        'NotReadableError',
      ),
    );
    await f.session.save();
    expect(f.status).toHaveBeenLastCalledWith(
      'Saved. Autosave unavailable: The file changed while loading. Open it again.',
    );
  });

  it('keeps the link a save made where the package then fails to open again', async () => {
    const f = fixture();
    const handle = handleOf('Shelf tags.mbs');
    const pkg = packageFile('first');
    const first = { size: 5, sha256: 'a'.repeat(64) };
    f.files.open.mockResolvedValueOnce(
      opened(defaultDocument(), {
        kind: 'package',
        name: 'Shelf tags.mbs',
        handle,
        modified: 5,
        fingerprint: first,
        package: pkg,
      }),
    );
    await f.session.open();
    const written = { size: 9, sha256: 'b'.repeat(64) };
    f.files.save.mockResolvedValueOnce({ kind: 'package', handle, modified: 8, fingerprint: written });
    f.files.reopen.mockRejectedValueOnce(new DOMException('The file could not be read.', 'NotReadableError'));
    f.database.saveDocument.mockClear();
    await f.session.save();
    expect(f.status).toHaveBeenLastCalledWith('The file changed while loading. Open it again.');
    // The design is stored all the same, and no copy starts.
    expect(f.database.saveDocument).toHaveBeenCalledOnce();
    expect(f.files.copyResources).toHaveBeenCalledTimes(1);
    await f.session.save();
    expect(f.files.save).toHaveBeenLastCalledWith(
      expect.anything(),
      withWait({
        kind: 'package',
        existing: handle,
        modified: 8,
        fingerprint: written,
        opened: pkg,
      }),
    );
  });

  it('forgets the changed-file question once another design replaces the linked one', async () => {
    const f = fixture();
    const handle = handleOf('Shelf tags.mbs.json');
    f.files.open.mockResolvedValueOnce(
      opened(defaultDocument(), {
        name: 'Shelf tags.mbs.json',
        handle,
        modified: 5,
        fingerprint: { size: 1, sha256: '' },
      }),
    );
    await f.session.open();
    f.files.save.mockRejectedValueOnce(new FileChangedSinceError('Shelf tags.mbs.json'));
    await f.session.save();
    expect(f.session.changedFile).toBe('Shelf tags.mbs.json');
    f.editor.replace(defaultDocument(), emptyCarry());
    flushSync();
    expect(f.session.changedFile).toBeUndefined();
  });

  it('saves a copy next to a changed file, and links the design to it; a closed picker says nothing', async () => {
    const f = fixture();
    const handle = handleOf('Shelf tags.mbs');
    const next = defaultDocument();
    f.files.open.mockResolvedValueOnce(
      opened(next, {
        kind: 'package',
        name: 'Shelf tags.mbs',
        handle,
        modified: 5,
        fingerprint: { size: 1, sha256: '' },
      }),
    );
    await f.session.open();
    f.files.save.mockRejectedValueOnce(new FileChangedSinceError('Shelf tags.mbs'));
    await f.session.save();
    f.status.mockClear();
    // The picker closed without a choice: nothing written, and the status line stays.
    f.files.save.mockRejectedValueOnce(
      new SaveCancelledError(new DOMException('The user aborted a request.', 'AbortError')),
    );
    await f.session.answerChangedFile('copy');
    const copy = { kind: 'package', suggestedName: 'Shelf tags copy.mbs', startIn: handle };
    expect(f.files.save).toHaveBeenLastCalledWith(next, withWait(copy));
    expect(f.status).not.toHaveBeenCalled();
    expect(f.session.changedFile).toBeUndefined();
    // Save as…, then Save: the design saves to the new file, with its time, and never to the changed one.
    f.files.save.mockRejectedValueOnce(new FileChangedSinceError('Shelf tags.mbs'));
    await f.session.save();
    const saved = handleOf('Shelf tags copy.mbs');
    f.files.save.mockResolvedValueOnce({
      kind: 'package',
      handle: saved,
      modified: 7,
      fingerprint: { size: 2, sha256: '' },
    });
    await f.session.answerChangedFile('copy');
    expect(f.files.save).toHaveBeenLastCalledWith(next, withWait(copy));
    await f.session.save();
    expect(f.files.save).toHaveBeenLastCalledWith(
      next,
      withWait({
        kind: 'package',
        existing: saved,
        modified: 7,
        fingerprint: { size: 2, sha256: '' },
      }),
    );
  });

  it('opens a package again where the worker that held it stopped, and never says it closed', async () => {
    const closed = { version: 1 as const, code: 'package.closed', message: 'The package is no longer open.' };
    const f = fixture();
    const first = packageFile('first');
    const again = packageFile('again');
    f.files.copyResources.mockRejectedValueOnce(closed);
    f.files.reopen.mockResolvedValueOnce(again);
    f.files.open.mockResolvedValueOnce(
      opened(defaultDocument(), { kind: 'package', name: 'Design.mbs', package: first }),
    );
    await f.session.open();
    // The same file opens again in the next worker, and the copy goes on from there.
    await vi.waitFor(() => expect(f.files.copyResources).toHaveBeenLastCalledWith(again, expect.any(AbortSignal)));
    expect(f.files.reopen).toHaveBeenCalledWith(first, first.file);
    f.files.save.mockResolvedValueOnce({ kind: 'package' });
    await f.session.save();
    expect(f.files.save).toHaveBeenLastCalledWith(
      f.editor.document,
      withWait({
        kind: 'package',
        suggestedName: 'Design.mbs',
        opened: again,
      }),
    );
    // A worker that stops again is said as any stopped call is.
    const g = fixture();
    g.files.copyResources.mockRejectedValue(closed);
    g.files.reopen.mockResolvedValueOnce(again);
    g.files.open.mockResolvedValueOnce(
      opened(defaultDocument(), { kind: 'package', name: 'Design.mbs', package: first }),
    );
    await g.session.open();
    await vi.waitFor(() => expect(g.status).toHaveBeenLastCalledWith('The label engine stopped. Try again.'));
    expect(g.files.reopen).toHaveBeenCalledOnce();
    for (const call of [...f.status.mock.calls, ...g.status.mock.calls])
      expect(call[0]).not.toContain('no longer open');
  });

  it('saves with the package the copy opened again while the save was being prepared', async () => {
    const closed = { version: 1 as const, code: 'package.closed', message: 'The package is no longer open.' };
    const f = fixture();
    const first = packageFile('first');
    const again = packageFile('again');
    const gate = deferred<void>();
    f.prepare.mockImplementationOnce(async (document: LabelDocument) => {
      await gate.promise;
      return { document };
    });
    let fail!: (error: unknown) => void;
    f.files.copyResources.mockImplementationOnce(() => new Promise((_, reject) => (fail = reject)));
    f.files.reopen.mockResolvedValueOnce(again);
    f.files.open.mockResolvedValueOnce(
      opened(defaultDocument(), { kind: 'package', name: 'Design.mbs', package: first }),
    );
    await f.session.open();
    const saving = f.session.save();
    fail(closed);
    await vi.waitFor(() => expect(f.files.copyResources).toHaveBeenLastCalledWith(again, expect.any(AbortSignal)));
    gate.resolve();
    await saving;
    expect(f.files.save).toHaveBeenLastCalledWith(f.editor.document, expect.objectContaining({ opened: again }));
  });

  it('stops the background copy once another design replaces the one it copies', async () => {
    const f = fixture();
    let signal: AbortSignal | undefined;
    f.files.copyResources.mockImplementationOnce(async (_opened, given) => {
      signal = given;
      return new Promise(() => {});
    });
    f.files.open.mockResolvedValueOnce(
      opened(defaultDocument(), { kind: 'package', name: 'Design.mbs', package: packageFile('first') }),
    );
    await f.session.open();
    expect(signal?.aborted).toBe(false);
    f.editor.replace(defaultDocument(), emptyCarry());
    flushSync();
    expect(signal?.aborted).toBe(true);
  });

  it('opens the package again from the saved file where a save over it, after an Upload, made the old one unreadable', async () => {
    const f = fixture();
    // Opened through Upload: no handle. Its File no longer reads once the save picker writes over it.
    let reads = true;
    const file = {
      slice: () => ({
        arrayBuffer: async () => {
          if (reads) return new ArrayBuffer(1);
          throw new DOMException('The file could not be read.', 'NotReadableError');
        },
      }),
    } as unknown as Blob;
    const first = { info: { id: 'first' }, file, slices: new Map() } as unknown as OpenedPackageFile;
    const again = packageFile('again');
    f.files.open.mockResolvedValueOnce(
      opened(defaultDocument(), { kind: 'package', name: 'Design.mbs', package: first }),
    );
    await f.session.open();
    // Saved to another file: the old one still reads, and stays the package.
    const other = handleOf('Other.mbs');
    f.files.save.mockResolvedValueOnce({ kind: 'package', handle: other });
    await f.session.save();
    expect(f.files.reopen).not.toHaveBeenCalled();
    // Saved over the file it came from, picked again: the package opens from what the save wrote.
    const picked = handleOf('Design.mbs');
    f.files.save.mockResolvedValueOnce({ kind: 'package', handle: picked });
    f.files.reopen.mockResolvedValueOnce(again);
    reads = false;
    f.files.open.mockResolvedValueOnce(
      opened(defaultDocument(), { kind: 'package', name: 'Design.mbs', package: first }),
    );
    await f.session.open();
    await f.session.save();
    expect(picked.getFile).toHaveBeenCalled();
    expect(f.files.reopen).toHaveBeenCalledWith(first, expect.any(File));
    expect(f.files.copyResources).toHaveBeenLastCalledWith(again, expect.any(AbortSignal));
  });

  it('says so when a resource of the package is refused in the background', async () => {
    const f = fixture();
    const refusal = { version: 1 as const, code: 'package.resource_hash', message: 'hash' };
    f.files.copyResources.mockResolvedValueOnce({ stored: [], refused: [{ sha256: 'a'.repeat(64), error: refusal }] });
    f.files.open.mockResolvedValueOnce(
      opened(defaultDocument(), { kind: 'package', name: 'Damaged.mbs', package: packageFile('damaged') }),
    );
    await f.session.open();
    await vi.waitFor(() =>
      expect(f.status).toHaveBeenLastCalledWith(
        "Could not open Damaged.mbs: A resource entry's bytes do not hash to its name.",
      ),
    );
  });
});
