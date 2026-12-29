// SPDX-License-Identifier: AGPL-3.0-or-later
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import {
  activePage,
  createAutosaver,
  defaultDocument,
  EditorDatabase,
  type EditorPreferences,
  readStoredAsset,
  toSdkDocument,
  downgradeSdkDocument,
  type LabelDocument,
} from '../src/index.js';
import { emptyCarry } from '../src/core/v5-carry.js';
import { createAssetLibrary } from '../src/ui/assets/asset-library.svelte.js';
import { transformFromMm } from '../src/model/units.js';
import { withElements } from './helpers/text.js';
import { setPage } from './helpers/page.js';
import { storedDefault } from './helpers/stored.js';
import {
  parseV5Document,
  parseV5DocumentStrict,
  serializeV5Document,
  storedV5Documents,
} from '../src/formats/v5-file.js';
describe('local persistence', () => {
  it('round-trips saved files', async () => {
    const doc = defaultDocument('2026-01-01T00:00:00Z');
    expect(parseV5Document(await serializeV5Document(doc, emptyCarry()))).toEqual(doc);
    expect(() => parseV5Document('{"version":3}')).toThrow(/version 5/);
  });
  it('keeps shape paint and element opacity through a save', async () => {
    const doc = defaultDocument('2026-01-01T00:00:00Z');
    const common = { visible: true, locked: false };
    withElements(doc, [
      {
        ...common,
        id: 'box',
        name: 'Box',
        type: 'rectangle',
        transform: transformFromMm({ x: 1, y: 1, width: 20, height: 10, rotation: 0 }),
        // Dashes and rounded corners send a shape as SVG (see thermal-svg tests); this one stays native.
        stroke: { paint: { type: 'solid', color: '#3d3b3a' }, width: 300, join: 'round' },
        fill: { type: 'solid', color: '#839af7' },
        cornerRadius: 0,
        opacity: 700,
      },
      {
        ...common,
        id: 'rule',
        name: 'Rule',
        type: 'line',
        // The editor saves a line with a box of no height (story E3-52).
        transform: transformFromMm({ x: 1, y: 15.149, width: 30, height: 0.002, rotation: 0 }),
        stroke: { paint: { type: 'solid', color: '#ff0000' }, width: 300, cap: 'round' },
      },
      {
        id: 'label',
        name: 'Label',
        type: 'text',
        visible: true,
        locked: false,
        transform: transformFromMm({ x: 1, y: 20, width: 30, height: 5, rotation: 0 }),
        text: 'Faded',
        fontFamily: 'sans-serif',
        fontSize: 3,
        fontWeight: 400,
        horizontalAlign: 'left',
        verticalAlign: 'top',
        overflow: 'word-wrap',
        opacity: 500,
        color: '#7b4c2d',
        letterSpacing: 0.1234,
        fontStyle: 'italic',
        underline: true,
        lineHeight: 1.33,
      },
    ]);
    const saved = await serializeV5Document(doc, emptyCarry());
    expect(parseV5Document(saved)).toEqual(doc);
    // The SDK fields carry the printable form; the editor state keeps the exact values.
    const sdk = JSON.parse(saved);
    expect(sdk.version).toBe(5);
    expect(sdk.elements[0]).toMatchObject({ fillColor: '#839af7', strokeColor: '#3d3b3a', opacityPermille: 700 });
    expect(sdk.elements[2]).toMatchObject({ letterSpacing: 123, lineHeightPermille: 1330, color: '#7b4c2d' });
    // Another program's change to an SDK field wins over the stale editor state.
    sdk.elements[0].fillColor = '#00ff00';
    sdk.elements[0].opacityPermille = 250;
    sdk.elements[2].lineHeightPermille = 2000;
    const edited = parseV5Document(JSON.stringify(sdk));
    expect(activePage(edited).elements[0]).toMatchObject({
      fill: { type: 'solid', color: '#00ff00' },
      stroke: { paint: { type: 'solid', color: '#3d3b3a' } },
      opacity: 250,
    });
    // The story holds micrometres and permille (story E3-12); its carry keeps 0.1234 mm for the next save.
    expect(edited.stories[0].defaults).toMatchObject({ lineHeight: 2000, letterSpacing: 123 });
  });
  it('keeps barcode, QR and page colours through a save', async () => {
    const doc = setPage(defaultDocument('2026-01-01T00:00:00Z'), { background: '#f5f0e6', paperColor: '#fdf6e3' });
    const common = {
      visible: true,
      locked: false,
      transform: transformFromMm({ x: 1, y: 1, width: 30, height: 15, rotation: 0 }),
    };
    activePage(doc).elements = [
      {
        ...common,
        id: 'bars',
        name: 'Bars',
        type: 'barcode',
        data: 'MB-42',
        symbology: 'code128',
        humanReadable: true,
        color: '#1f2a44',
      },
      { ...common, id: 'qr', name: 'QR', type: 'qr-code', data: 'makersbrain', errorCorrection: 'M', color: '#003366' },
    ];
    const saved = await serializeV5Document(doc, emptyCarry());
    const sdk = JSON.parse(saved);
    expect(sdk.media.background).toBe('#f5f0e6');
    // Paper colour is the stock, never ink: only the editor state keeps it.
    expect(sdk.media).not.toHaveProperty('paperColor');
    expect(JSON.stringify(sdk.elements)).not.toContain('#fdf6e3');
    expect(sdk.elements.map((element: { color?: string }) => element.color)).toEqual(['#1f2a44', '#003366']);
    expect(parseV5Document(saved)).toEqual(doc);
    const old = downgradeSdkDocument(toSdkDocument(doc, emptyCarry()));
    expect(old.media).not.toHaveProperty('background');
    expect(old.elements[0]).not.toHaveProperty('color');
  });
  it('prints italic text in the family italic face when the label embeds one', () => {
    const doc = defaultDocument('2026-01-01T00:00:00Z');
    const face = (id: string, style: 'normal' | 'italic') => ({
      id,
      family: 'Open Sans',
      weight: 400,
      style,
      source: { resource: id.padEnd(64, '0') },
    });
    doc.fonts = [face('upright', 'normal'), face('slanted', 'italic')];
    doc.resources = doc.fonts.map(({ id }) => ({
      sha256: id.padEnd(64, '0'),
      name: id,
      mediaType: 'font/ttf',
      byteLength: 0,
      dataBase64: '',
    }));
    const text = (id: string, fontStyle?: 'italic') => ({
      id,
      name: id,
      type: 'text' as const,
      text: id,
      fontFamily: 'Open Sans',
      fontSize: 3,
      fontWeight: 400,
      horizontalAlign: 'left' as const,
      verticalAlign: 'top' as const,
      overflow: 'clip' as const,
      ...(fontStyle ? { fontStyle } : {}),
      transform: transformFromMm({ x: 1, y: 1, width: 30, height: 5, rotation: 0 }),
      visible: true,
      locked: false,
    });
    withElements(doc, [text('plain'), text('emphasis', 'italic')]);
    const sdk = toSdkDocument(doc, emptyCarry());
    expect(sdk.elements.map((element) => element.fontResource)).toEqual(['upright', 'slanted']);
    expect(sdk.elements[1]).toMatchObject({ fontStyle: 'italic' });
  });
  it('refuses v4 documents, which only print-only consumers receive', () => {
    const doc = defaultDocument('2026-01-01T00:00:00Z');
    activePage(doc).elements = [
      {
        id: 'box',
        name: 'Box',
        type: 'rectangle',
        visible: true,
        locked: false,
        transform: transformFromMm({ x: 1, y: 1, width: 20, height: 10, rotation: 0 }),
        fill: { type: 'solid', color: '#000080' },
        opacity: 400,
      },
    ];
    const v4 = JSON.stringify(downgradeSdkDocument(toSdkDocument(doc, emptyCarry())));
    expect(JSON.parse(v4).version).toBe(4);
    expect(() => parseV5Document(v4)).toThrow(/version 5/);
  });
  it('stores documents in IndexedDB as the value of their v5 file (story E3-07)', async () => {
    const database = new EditorDatabase(storedV5Documents);
    const doc = defaultDocument();
    await database.saveDocument(doc, emptyCarry());
    expect(await database.get('documents', doc.id)).toEqual(toSdkDocument(doc, emptyCarry()));
    expect(JSON.stringify(await database.get('documents', doc.id)) + '\n').toBe(
      JSON.stringify(JSON.parse(await serializeV5Document(doc, emptyCarry()))) + '\n',
    );
    expect(await database.getDocument(doc.id)).toEqual({ document: doc, carry: emptyCarry(), missing: [] });
    expect((await database.listDocuments()).find((item) => item.document.id === doc.id)).toEqual({
      document: doc,
      carry: emptyCarry(),
    });
    await database.autosave(doc, emptyCarry());
    expect(await database.get('autosaves', doc.id)).toMatchObject({ document: toSdkDocument(doc, emptyCarry()) });
    await database.removeDocument(doc.id);
    expect(await database.getDocument(doc.id)).toBeUndefined();
  });
  it('needs a document codec to read or write documents', async () => {
    const database = new EditorDatabase();
    expect(() => database.saveDocument(defaultDocument(), emptyCarry())).toThrow(/without a document codec/);
    expect(() => database.autosave(defaultDocument(), emptyCarry())).toThrow(/without a document codec/);
  });
  it('reads and writes back documents and autosaves stored in the old form', async () => {
    const database = new EditorDatabase(storedV5Documents);
    // What the editor stored until E3-07: the in-memory model itself, its media in millimetres.
    const stored = { ...storedDefault('2030-01-01T00:00:00Z'), title: 'Stored before E3-07' };
    const storedDraft = { ...storedDefault('2030-01-02T00:00:00Z'), title: 'Draft before E3-07' };
    // They read as today's new document, the media split into the page and the profile (story E3-14).
    const doc: LabelDocument = { ...defaultDocument('2030-01-01T00:00:00Z'), id: stored.id, title: stored.title };
    const draft: LabelDocument = {
      ...defaultDocument('2030-01-02T00:00:00Z'),
      id: storedDraft.id,
      title: storedDraft.title,
    };
    await database.put('documents', doc.id, stored);
    await database.put('autosaves', draft.id, { document: storedDraft, savedAt: '2030-01-02T00:00:00Z' });
    expect(await database.getDocument(doc.id)).toEqual({ document: doc, carry: emptyCarry(), missing: [] });
    expect((await database.listDocuments())[0]).toEqual({ document: doc, carry: emptyCarry() });
    expect(await database.latestAutosave()).toEqual({
      document: draft,
      carry: emptyCarry(),
      missing: [],
      savedAt: '2030-01-02T00:00:00Z',
    });
    await vi.waitFor(async () => {
      expect(await database.get('documents', doc.id)).toEqual(toSdkDocument(doc, emptyCarry()));
      expect(await database.get('autosaves', draft.id)).toEqual({
        document: toSdkDocument(draft, emptyCarry()),
        savedAt: '2030-01-02T00:00:00Z',
      });
    });
    await database.removeDocument(doc.id);
    await database.removeDocument(draft.id);
  });
  it('never writes a converted entry back over one saved since it was read', async () => {
    const stored = { ...storedDefault('2030-01-03T00:00:00Z'), title: 'Read in the old form' };
    const doc: LabelDocument = { ...defaultDocument('2030-01-03T00:00:00Z'), id: stored.id, title: stored.title };
    const newer: LabelDocument = { ...doc, title: 'Saved while it was converted', modifiedAt: '2030-01-04T00:00:00Z' };
    // A save that lands after `listDocuments` read the entry and before its write-back: the codec starts it while it
    // converts the entry, so its transaction comes before the write-back's.
    const codec: typeof storedV5Documents = {
      ...storedV5Documents,
      decode(value) {
        const read = storedV5Documents.decode(value);
        if (read.upgraded !== undefined && read.document.id === doc.id)
          raw
            .transaction('documents', 'readwrite')
            .objectStore('documents')
            .put(toSdkDocument(newer, emptyCarry()), doc.id);
        return read;
      },
    };
    const database = new EditorDatabase(codec);
    await database.put('documents', doc.id, stored);
    const raw = await new Promise<IDBDatabase>((done, fail) => {
      const request = indexedDB.open('makersbrain-studio');
      request.onsuccess = () => done(request.result);
      request.onerror = () => fail(request.error);
    });
    expect((await database.listDocuments()).find((item) => item.document.id === doc.id)?.document.title).toBe(
      'Read in the old form',
    );
    await new Promise((settled) => setTimeout(settled, 50));
    expect(await database.get('documents', doc.id)).toEqual(toSdkDocument(newer, emptyCarry()));
    expect((await database.getDocument(doc.id))?.document.title).toBe('Saved while it was converted');
    raw.close();
    await database.removeDocument(doc.id);
  });
  it('leaves out stored documents that cannot be read', async () => {
    const database = new EditorDatabase(storedV5Documents);
    await database.put('documents', 'broken', { version: 5, elements: 'none' });
    await database.put('autosaves', 'broken', { document: { version: 9 }, savedAt: '2999-01-01T00:00:00Z' });
    expect(await database.getDocument('broken')).toBeUndefined();
    expect((await database.listDocuments()).some((item) => item.document.id === 'broken')).toBe(false);
    expect((await database.latestAutosave())?.savedAt).not.toBe('2999-01-01T00:00:00Z');
    expect(await database.get('documents', 'broken')).toEqual({ version: 5, elements: 'none' });
    await database.removeDocument('broken');
  });
  it('stores resource origins without the account while the open document keeps the full key', async () => {
    const database = new EditorDatabase(storedV5Documents);
    const origin = { key: 'drive:account-one:file-1', source: 'drive' as const };
    const resource = {
      sha256: 'h-origin',
      name: 'R',
      mediaType: 'image/png',
      byteLength: 1,
      dataBase64: 'AA==',
      origin,
    };
    const file = { ...resource, sha256: 'h-font', mediaType: 'font/ttf' };
    const font = { id: 'f', family: 'Face', weight: 400, style: 'normal' as const, source: { resource: 'h-font' } };
    const doc = { ...defaultDocument(), resources: [resource, file], fonts: [font] };
    await database.saveDocument(doc, emptyCarry());
    await database.autosave(doc, emptyCarry());
    await database.saveAsset(resource);
    const stored = JSON.stringify([
      await database.get('documents', doc.id),
      await database.get('autosaves', doc.id),
      await database.get('assets', 'h-origin'),
    ]);
    expect(stored).not.toContain('account-one');
    expect(stored).toContain('drive::file-1');
    expect(doc.resources[0].origin.key).toBe('drive:account-one:file-1');
    expect(doc.resources[1].origin.key).toBe('drive:account-one:file-1');
    await database.removeDocument(doc.id);
    await database.delete('assets', 'h-origin');
  });
  it('reads saved resources in both forms and keeps them in the form of E3-13', async () => {
    const database = new EditorDatabase(storedV5Documents);
    const resource = { sha256: 'h-new', name: 'Logo.png', mediaType: 'image/png', byteLength: 2, dataBase64: 'AAA=' };
    await database.saveAsset(resource);
    expect(await database.get('assets', 'h-new')).toEqual(resource);
    expect(readStoredAsset(await database.get('assets', 'h-new'))).toEqual({ asset: resource, upgraded: false });
    // What the browser saved before E3-13: an id, `mimeType` and `data`.
    const origin = { key: 'browser::bundled/face', source: 'browser' };
    const old = { id: 'f', name: 'Face.ttf', mimeType: 'font/ttf', sha256: 'h-old', data: 'AAAA', origin };
    expect(readStoredAsset({ ...old, family: 'Face', weight: 700, style: 'italic' })).toEqual({
      asset: {
        sha256: 'h-old',
        name: 'Face.ttf',
        mediaType: 'font/ttf',
        byteLength: 3,
        origin,
        dataBase64: 'AAAA',
        family: 'Face',
        weight: 700,
        style: 'italic',
      },
      upgraded: true,
    });
    expect(readStoredAsset(old)?.asset).not.toHaveProperty('family');
    expect(readStoredAsset({ id: 'mine', visibility: 'private', sha256: 'h', mediaType: 'image/png' })).toBeUndefined();
    expect(readStoredAsset({ sha256: 'h', name: 'Broken' })).toBeUndefined();
    // The browser library reads both and stores the old entry in the new form.
    await database.put('assets', 'h-old', old);
    const library = createAssetLibrary(database);
    await library.restore();
    const upgraded = {
      sha256: 'h-old',
      name: 'Face.ttf',
      mediaType: 'font/ttf',
      byteLength: 3,
      origin,
      dataBase64: 'AAAA',
    };
    expect(library.savedResources.filter(({ sha256 }) => sha256.startsWith('h-'))).toEqual(
      expect.arrayContaining([resource, upgraded]),
    );
    await vi.waitFor(async () => expect(await database.get('assets', 'h-old')).toEqual(upgraded));
    await database.delete('assets', 'h-new');
    await database.delete('assets', 'h-old');
  });
  it('selects the newest autosave for crash recovery', async () => {
    const database = new EditorDatabase(storedV5Documents);
    const older = defaultDocument('2026-01-01T00:00:00Z');
    older.title = 'older';
    const newer = defaultDocument('2026-01-02T00:00:00Z');
    newer.title = 'newer';
    await database.put('autosaves', older.id, {
      document: toSdkDocument(older, emptyCarry()),
      savedAt: '2026-01-01T00:00:00Z',
    });
    await database.put('autosaves', newer.id, {
      document: toSdkDocument(newer, emptyCarry()),
      savedAt: '2026-01-02T00:00:00Z',
    });
    expect((await database.latestAutosave())?.document.title).toBe('newer');
    await database.removeDocument(older.id);
    await database.removeDocument(newer.id);
  });
});
describe('stored preferences', () => {
  // Written with the raw IndexedDB API and literal names, as the app has stored them since the database's version 1,
  // so a change to EditorDatabase cannot silently move or reshape what browsers already hold.
  const saved: EditorPreferences = {
    gridSize: 2.5,
    showGrid: false,
    showRulers: true,
    snapping: false,
    defaultPrinterId: 'phomemo-m110',
    defaultRoute: 'bluetooth',
    theme: 'dark',
    sheet: {
      version: 1,
      layoutId: 'custom',
      fillOrder: 'column-major',
      lastCustomGrid: {
        rows: 4,
        columns: 3,
        labelWidthMm: 63.5,
        labelHeightMm: 38.1,
        marginLeftMm: 7,
        marginTopMm: 15,
        gapXMm: 2.5,
        gapYMm: 0,
        fillOrder: 'column-major',
      },
    },
    continuousPrint: {
      'brother-ql-820nwb': { cutMode: 'after-job', extraFeedBeforeMm: 0, extraFeedAfterMm: 3, chainCopies: true },
    },
  };
  const stores = ['assets', 'autosaves', 'documents', 'jobs', 'preferences', 'recent', 'templates'];
  // A database of their own, which the first test creates at version 1, as every build before E3-19 created it.
  beforeAll(() => {
    globalThis.indexedDB = new IDBFactory();
  });
  /** The database at `version`, created as version 1 was when it does not exist yet; the current one by default. */
  const openRaw = (version?: number) =>
    new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('makersbrain-studio', version);
      request.onupgradeneeded = () => {
        for (const name of stores) request.result.createObjectStore(name);
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  const raw = async (mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest, version?: number) => {
    const db = await openRaw(version);
    try {
      const request = run(db.transaction('preferences', mode).objectStore('preferences'));
      return await new Promise<unknown>((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    } finally {
      db.close();
    }
  };

  it('loads preferences that an earlier version of the app saved', async () => {
    await raw('readwrite', (store) => store.put(structuredClone(saved), 'editor'), 1);
    expect(await new EditorDatabase().getPreferences()).toEqual(saved);
    // Opening it upgraded the database to version 3: the blob store of story E3-19, and the clear of story E3-24, which
    // keeps the preferences.
    const db = await openRaw();
    expect({ version: db.version, stores: [...db.objectStoreNames].sort() }).toEqual({
      version: 3,
      stores: [...stores, 'blobs'].sort(),
    });
    db.close();
  });
  it('saves preferences in the shape and place that earlier versions read', async () => {
    // The previous test left the same value under 'editor'; start without it so only savePreferences can write it.
    await raw('readwrite', (store) => store.delete('editor'));
    expect(await raw('readonly', (store) => store.get('editor'))).toBeUndefined();
    await new EditorDatabase().savePreferences(saved);
    expect(await raw('readonly', (store) => store.get('editor'))).toEqual(saved);
  });
});
describe('strict document opening', () => {
  it('passes the untouched canonical value to the authoritative validator', async () => {
    const raw = { ...toSdkDocument(defaultDocument(), emptyCarry()), unknownField: true };
    const validateCanonical = vi.fn(async (value: unknown) => ({
      valid: !(value as Record<string, unknown>).unknownField,
      errors: ['unknown field unknownField'],
    }));
    await expect(parseV5DocumentStrict(JSON.stringify(raw), { validateCanonical })).rejects.toThrow(/unknown field/);
    expect(validateCanonical).toHaveBeenCalledWith(raw);
  });
});
describe('persistence lifecycle', () => {
  it('returns keys and values from requests queued in one active transaction', async () => {
    const database = new EditorDatabase();
    const first = defaultDocument('2026-01-01T00:00:00Z');
    const second = defaultDocument('2026-01-02T00:00:00Z');
    await database.put('documents', 'first', first);
    await database.put('documents', 'second', second);
    const entries = await database.entries<typeof first>('documents');
    expect(entries.find((item) => item.key === 'first')?.value).toEqual(first);
    expect(entries.find((item) => item.key === 'second')?.value).toEqual(second);
  });
  it('flushes only the latest pending autosave and ignores schedules after disposal', async () => {
    const database = new EditorDatabase(storedV5Documents);
    const autosaver = createAutosaver(database, 60_000);
    const first = defaultDocument('2026-01-01T00:00:00Z');
    const latest = { ...first, title: 'latest' };
    const title = async () =>
      storedV5Documents.decode((await database.get<{ document: unknown }>('autosaves', first.id))?.document).document
        .title;
    autosaver(first, emptyCarry());
    autosaver(latest, emptyCarry());
    await autosaver.flush();
    expect(await title()).toBe('latest');
    await autosaver.dispose();
    const ignored = { ...first, title: 'ignored' };
    autosaver(ignored, emptyCarry());
    await autosaver.flush();
    expect(await title()).toBe('latest');
    await database.removeDocument(first.id);
  });
  it('saves at the maximum wait even while changes keep arriving, then again once they settle', async () => {
    vi.useFakeTimers();
    try {
      const autosave = vi.fn().mockResolvedValue(undefined);
      const saved: string[] = [];
      const autosaver = createAutosaver(
        { autosave } as unknown as EditorDatabase,
        1500,
        () => {},
        5000,
        (document) => saved.push(document.title),
      );
      const base = defaultDocument();
      for (let step = 0; step < 16; step++) {
        autosaver({ ...base, title: `edit ${step}` }, emptyCarry());
        await vi.advanceTimersByTimeAsync(500);
      }
      expect(autosave).toHaveBeenCalledTimes(1);
      expect(autosave.mock.calls[0][0].title).toBe('edit 9');
      await vi.advanceTimersByTimeAsync(1500);
      expect(autosave).toHaveBeenCalledTimes(2);
      expect(autosave.mock.calls[1][0].title).toBe('edit 15');
      expect(saved).toEqual(['edit 9', 'edit 15']);
      await autosaver.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
  it('reports timer-triggered autosave failures and continues with a later save', async () => {
    vi.useFakeTimers();
    try {
      const autosave = vi.fn().mockRejectedValueOnce(new Error('quota')).mockResolvedValue(undefined);
      const errors: unknown[] = [];
      const autosaver = createAutosaver({ autosave } as unknown as EditorDatabase, 10, (error) => errors.push(error));
      autosaver(defaultDocument(), emptyCarry());
      await vi.advanceTimersByTimeAsync(10);
      expect(errors).toHaveLength(1);
      autosaver(defaultDocument(), emptyCarry());
      await vi.advanceTimersByTimeAsync(10);
      expect(autosave).toHaveBeenCalledTimes(2);
      await autosaver.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});
