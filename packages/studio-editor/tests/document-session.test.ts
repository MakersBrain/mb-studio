// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync } from 'svelte';
import {
  createDocumentSession,
  type DocumentSessionDependencies,
} from '../../../apps/pwa/src/app/document-session.svelte.js';
import { createEditorStore, defaultDocument, updateDocument, type LabelDocument } from '../src/index.js';
import { effectScope } from './helpers/runes.svelte.js';
import { emptyCarry, type V5Carry } from '../src/core/v5-carry.js';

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
  const files: DocumentSessionDependencies['files'] = {
    open: vi.fn(async () => ({ document: defaultDocument(), carry: emptyCarry() })),
    save: vi.fn(async () => undefined),
  };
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
      return { document: next, carry: emptyCarry() };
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
    expect(f.files.save).toHaveBeenCalledWith(snapshot, carry, undefined);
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
    write.resolve({ getFile: vi.fn(), createWritable: vi.fn() });
    await first;
    await f.session.save();
    expect(f.files.save).toHaveBeenLastCalledWith(f.editor.document, f.editor.carry, undefined);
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
