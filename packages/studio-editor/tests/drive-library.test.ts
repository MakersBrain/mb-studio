// SPDX-License-Identifier: AGPL-3.0-or-later
/// <reference types="vite/client" />
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { driveConfig } from '../../../apps/pwa/src/integrations/google-drive/config.js';
import * as google from '../../../apps/pwa/src/integrations/google-drive/google.js';
import { createDrive, type GoogleDriveService } from '../../../apps/pwa/src/integrations/google-drive/index.js';
import { discover, checkFolder, recheck } from '../../../apps/pwa/src/integrations/google-drive/folders.js';
import { driveCache } from '../../../apps/pwa/src/integrations/google-drive/cache.js';
import {
  parseSettings,
  serializeSettings,
  settingsStore,
} from '../../../apps/pwa/src/integrations/google-drive/settings.js';
import type { DriveSession } from '../../../apps/pwa/src/integrations/google-drive/session.svelte.js';
import type { StorageFile } from '../../../apps/pwa/src/integrations/google-drive/storage.js';
import { kindOf, parseLink, validateAsset } from '../../../apps/pwa/src/integrations/google-drive/assets.js';

async function connection(scope: typeof google.fileScope | typeof google.settingsScope = google.fileScope) {
  vi.spyOn(google, 'authorize').mockResolvedValue({ token: 'synthetic', until: Date.now() + 3600000 });
  const drive = createDrive(
    driveConfig({
      VITE_GOOGLE_CLIENT_ID: '123456789012-demo.apps.googleusercontent.com',
      VITE_GOOGLE_PICKER_API_KEY: 'AIza' + 'x'.repeat(35),
      VITE_GOOGLE_CLOUD_PROJECT_NUMBER: '123456789012',
    })!,
    scope,
  );
  await drive.connect();
  return drive.storage!;
}

const file = { id: 'one', name: 'logo.svg', version: '1', mimeType: 'image/svg+xml' };
function folder(id: string, role: string, parent: string, lib = 'library') {
  return {
    ...file,
    id,
    parents: [parent],
    ownedByMe: true,
    capabilities: { canAddChildren: true, canEdit: true },
    mimeType: google.folderType,
    appProperties: { mbLibraryId: lib, mbRole: role },
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Drive discovery', () => {
  it('restarts a rejected token once and follows empty pages, keeping only the complete result', async () => {
    const api = await connection();
    const request = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ files: [{ ...file, id: 'old' }], nextPageToken: 'reject' }))
      .mockResolvedValueOnce(new Response(null, { status: 400 }))
      .mockResolvedValueOnce(Response.json({ files: [], nextPageToken: 'more' }))
      .mockResolvedValueOnce(Response.json({ files: [file, file] }));
    vi.stubGlobal('fetch', request);
    expect(await api.children('folder')).toEqual([file]);
    const params = request.mock.calls.map(([url]) => new URL(url).searchParams);
    expect(params.map((p) => p.get('pageToken'))).toEqual([null, 'reject', null, 'more']);
    expect(params.every((p) => p.get('spaces') === 'drive' && p.get('q')?.includes("'folder' in parents"))).toBe(true);
    expect(() => api.children("bad'")).toThrow();
  });
  it('does not silently accept partial or canceled listings', async () => {
    const api = await connection();
    const request = vi.fn().mockResolvedValueOnce(Response.json({ files: [file], incompleteSearch: true }));
    vi.stubGlobal('fetch', request);
    await expect(api.children('folder')).rejects.toThrow();
    await expect(api.children('folder', AbortSignal.abort())).rejects.toThrow();
    expect(request).toHaveBeenCalledOnce();
  });
  it('isolates duplicate roles, moved subfolders and interrupted setup from healthy libraries', async () => {
    const api = await connection();
    const root = folder('root1', 'root', 'home');
    const assets = folder('assets', 'assets', 'root1');
    const files = [
      root,
      assets,
      folder('pending', 'root', 'home', 'second'),
      folder('x', 'root', 'home', 'dupe'),
      folder('y', 'root', 'home', 'dupe'),
      folder('z', 'root', 'home', 'moved'),
      folder('a', 'assets', 'outside', 'moved'),
    ];
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ files })));
    const result = await discover(api, new AbortController().signal);
    expect(result.libraries).toEqual([{ id: 'library', root, assets, folders: {} }]);
    expect(result.problems).toHaveLength(2);
    expect(result.unfinished).toEqual([{ id: 'second', mode: 'root', folder: files[2] }]);
    for (const delta of [
      { driveId: 'shared' },
      { ownedByMe: false },
      { trashed: true },
      { mimeType: 'application/vnd.google-apps.shortcut' },
      { capabilities: { canEdit: false } },
    ])
      expect(() => checkFolder({ ...root, ...delta })).toThrow();
  });
  it('never sends bytes to an unexpected resumable session origin', async () => {
    const api = await connection();
    const request = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ ids: ['new'] }))
      .mockResolvedValueOnce(
        new Response(null, { headers: { Location: 'https://example.test/upload/drive/v3/files?upload_id=x' } }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 404 }));
    vi.stubGlobal('fetch', request);
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() });
    const data = new Blob([new Uint8Array(5000001)], { type: 'image/png' });
    await expect(api.create({ permissionId: 'user' }, 'folder', 'asset.png', {}, data)).rejects.toThrow();
    expect(request.mock.calls.map(([, init]) => init.method)).toEqual(['GET', 'POST', 'GET']);
    expect(request.mock.calls.every(([url]) => new URL(url).origin === 'https://www.googleapis.com')).toBe(true);
  });
});

describe('Drive content checks', () => {
  it('deletes a backup whose version alone moved and keeps one whose head revision moved', async () => {
    const api = await connection(google.settingsScope);
    const backup = {
      ...file,
      mimeType: 'application/json',
      headRevisionId: 'one',
      appProperties: { mbKind: 'settings' },
    };
    const request = vi.fn(async (_url: string, init?: RequestInit) =>
      init?.method === 'DELETE' ? new Response(null, { status: 204 }) : Response.json({ ...backup, version: '2' }),
    );
    vi.stubGlobal('fetch', request);
    await api.removeSnapshot(backup);
    expect(request.mock.calls.map(([, init]) => init?.method)).toEqual(['GET', 'DELETE']);
    request.mockImplementation(async () => Response.json({ ...backup, version: '3', headRevisionId: 'two' }));
    await expect(api.removeSnapshot(backup)).rejects.toThrow();
    expect(request).toHaveBeenCalledTimes(3);
  });
  it('offers an old backup whose version alone moved during a backup for removal', async () => {
    const backups = Array.from({ length: 10 }, (_, i) => ({
      ...file,
      id: 'old-' + i,
      mimeType: 'application/json',
      headRevisionId: 'one',
      modifiedTime: new Date(Date.UTC(2026, 0, i + 1)).toISOString(),
      appProperties: { mbKind: 'settings' },
    }));
    const preferences = { theme: 'dark' as const, gridSize: 2, showGrid: true, showRulers: false, snapping: true };
    for (const [moved, older] of [
      [{ version: '2' }, ['old-0']],
      [{ version: '2', headRevisionId: 'two' }, []],
    ] as const) {
      let data = new Blob();
      let created: StorageFile | undefined;
      let listings = 0;
      const storage = {
        account: async () => ({ permissionId: 'user' }),
        // The second listing, after the new backup, sees every old backup moved.
        list: async () => (listings++ ? [...backups.map((item) => ({ ...item, ...moved })), created] : backups),
        create: async (_user: unknown, _parent: string, name: string, _properties: unknown, blob: Blob) => {
          data = blob;
          created = { ...backups[0], id: 'new', name, size: String(blob.size), modifiedTime: new Date().toISOString() };
          return created;
        },
      };
      const service = { storage, connect: async () => {}, open: async () => new File([data], 'new.json') };
      const drive = { identity: async () => undefined };
      const store = settingsStore(
        service as unknown as GoogleDriveService,
        drive as unknown as DriveSession,
        new AbortController().signal,
      );
      await store.connect();
      const verified = await store.backup(preferences);
      expect(verified.older.map((item) => item.id)).toEqual(older);
    }
  });
  it('still takes any version move of a folder for a change', async () => {
    const api = await connection();
    const root = folder('root1', 'root', 'home');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(root)));
    await expect(recheck(api, root, new AbortController().signal)).resolves.toEqual(root);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ ...root, version: '2' })));
    await expect(recheck(api, root, new AbortController().signal)).rejects.toThrow();
  });
  it('keys offline copies by head revision, or by version for a file without one', async () => {
    const cache = driveCache('account', 'library');
    const signal = new AbortController().signal;
    const stored = { ...file, headRevisionId: 'one' };
    await cache.write(stored, new File(['a'], 'logo.svg'), signal);
    expect(await cache.has({ ...stored, version: '2' })).toBe(true);
    expect(await cache.has({ ...stored, version: '3', headRevisionId: 'two' })).toBe(false);
    const plain = { ...file, id: 'plain' };
    await cache.write(plain, new File(['b'], 'plain.svg'), signal);
    expect(await cache.has(plain)).toBe(true);
    expect(await cache.has({ ...plain, version: '2' })).toBe(false);
    await cache.clear();
  });
});

describe('personal Drive files', () => {
  it('ignores folders and shortcuts, even with image names', () => {
    for (const mimeType of [google.folderType, 'application/vnd.google-apps.shortcut'])
      expect(kindOf({ ...file, mimeType })).toBeUndefined();
  });
  it('rejects invalid signatures, oversized links and wrong digests before placement', async () => {
    for (const name of ['bad.ttf', 'bad.png', 'bad.jpg'])
      await expect(validateAsset(new File(['fake'], name))).rejects.toThrow();
    const link = JSON.stringify({ title: 'shop', url: 'https://example.test', version: 1 });
    await expect(validateAsset(new File([link.padEnd(8193)], 'bad.mb-link.json'))).rejects.toThrow();
    await expect(
      validateAsset(new File([link], 'ok.mb-link.json'), { ...file, sha256Checksum: 'bad' }),
    ).rejects.toThrow();
    for (const url of ['//example.test', 'https://user@example.test', 'javascript:alert(1)', 'file:///tmp/x'])
      expect(() => parseLink(JSON.stringify({ version: 1, title: 'shop', url }))).toThrow();
  });
  it('allows only portable settings and de-duplicates scoped favorites', async () => {
    const input = {
      gridSize: 2,
      showGrid: true,
      showRulers: false,
      snapping: true,
      theme: 'dark' as const,
      defaultRoute: 'usb',
      defaultPrinterId: 'office',
      token: 'secret',
    };
    const text = await serializeSettings(input, { libraryId: 'library', files: ['one', 'one', 'two'] }).text();
    expect(text).not.toMatch(/usb|office|secret|defaultPrinterId/);
    const parsed = parseSettings(text);
    expect(parsed.favorites).toEqual({ libraryId: 'library', files: ['one', 'two'] });
    expect(parsed.preferences.theme).toBe('dark');
    expect(() => parseSettings(text.padEnd(256 * 1024 + 1))).toThrow();
    for (const delta of [
      { version: 2 },
      { favorites: { libraryId: 'library', files: ['a/b'] } },
      { createdAt: 0 },
      ...[
        { theme: 'other' },
        { gridSize: 0 },
        { snapping: 1 },
        { sheet: { version: 1, layoutId: 'bad', fillOrder: 'row-major' } },
      ].map((p) => ({ preferences: { ...input, ...p } })),
    ])
      expect(() => parseSettings(JSON.stringify({ ...parsed, ...delta }))).toThrow();
  });
});
