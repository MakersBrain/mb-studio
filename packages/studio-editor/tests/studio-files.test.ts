// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultDocument } from '../src/model/index.js';
import {
  isStudioFileName,
  labelFileTypes,
  openDocument,
  saveDocument,
  serializeDocument,
  studioFileKindOfName,
  studioFileName,
  studioFileTypes,
  StudioFileOpenError,
} from '../src/formats/files.js';
import { STUDIO_FILE_MEDIA_TYPES, STUDIO_FILE_TYPES, type StudioFileEngine } from '../src/formats/studio-file.js';
import { crashedError, type EngineError, type ValidationResult } from '../src/engine/engine.js';
import { fileChangedError } from '../src/engine/package-host.js';
import { ResourceData } from '../src/core/resource-data.js';
import { ResourceDataMissingError } from '../src/engine/output-document.js';
import { withPage, type ImageElement, type LabelDocument } from '../src/model/model.js';
import type { StudioDocument } from '../src/model/generated.js';

describe('MakersBrain Studio filenames (story E3-23)', () => {
  it('suggests a package for a new file, and a flat file where one is asked for', () => {
    expect(studioFileName('Bols')).toBe('Bols.mbs');
    expect(studioFileName('Bols.json')).toBe('Bols.mbs');
    expect(studioFileName('Bols.mbs')).toBe('Bols.mbs');
    expect(studioFileName('Bols', '', 'flat')).toBe('Bols.mbs.json');
    expect(studioFileName('Bols.MBS.JSON', ' - copie', 'flat')).toBe('Bols - copie.mbs.json');
    expect(studioFileName('Bols.mbs', ' - copie', 'flat')).toBe('Bols - copie.mbs.json');
    expect(studioFileName('1.2', ' - modèle', 'flat')).toBe('1.2 - modèle.mbs.json');
    expect(studioFileName('  ')).toBe('Untitled.mbs');
  });
  it('knows both extensions, and only recognizes Studio filenames in the Drive library', () => {
    expect(isStudioFileName('Bols.MBS.JSON')).toBe(true);
    expect(isStudioFileName('Bols.mbs')).toBe(true);
    expect(isStudioFileName('Bols.mbs', 'flat')).toBe(false);
    expect(isStudioFileName('Bols.mbs.json', 'flat')).toBe(true);
    expect(isStudioFileName('Bols.mbs.json', 'package')).toBe(false);
    expect(studioFileKindOfName('Bols.MBS')).toBe('package');
    expect(studioFileKindOfName('Bols.mbs.json')).toBe('flat');
    expect(studioFileKindOfName('Bols.json')).toBeUndefined();
    for (const name of ['Bols.json', 'Bols.mb-link.json', 'Bols.mb-label.json', 'Bols.mbs.json.txt', 'Bols.mbsx'])
      expect(isStudioFileName(name)).toBe(false);
  });
  it('offers both types in the pickers, the asked one first', () => {
    expect(labelFileTypes.map((type) => type.description)).toEqual([
      'MakersBrain Studio design',
      'MakersBrain Studio flat file',
    ]);
    expect(studioFileTypes('flat').map((type) => Object.values(type.accept)[0])).toEqual([['.mbs.json'], ['.mbs']]);
  });
});

/** An engine whose `validate` records the order it runs in, with what the picker did, and accepts every file. */
function recorder() {
  const order: string[] = [];
  const engine = {
    validate: vi.fn(async (json: Uint8Array): Promise<ValidationResult> => {
      order.push('check');
      return { valid: true, document: JSON.parse(new TextDecoder().decode(json)) as StudioDocument };
    }),
    packages: {
      writePackage: vi.fn(async () => new Blob(['PK'], { type: STUDIO_FILE_MEDIA_TYPES.package })),
    } as unknown as StudioFileEngine['packages'],
  } satisfies StudioFileEngine;
  return { order, engine, beforeCheck: () => order.push('before check') };
}

describe('opening a Studio file (E2-47)', () => {
  afterEach(() => vi.unstubAllGlobals());
  const text = async () => await serializeDocument(defaultDocument());

  it('runs beforeCheck once a file is picked, before the check', async () => {
    const { order, engine, beforeCheck } = recorder();
    const file = new File([await text()], 'label.mbs.json');
    vi.stubGlobal('window', {
      showOpenFilePicker: async () => {
        order.push('picked');
        return [{ name: file.name, getFile: async () => file, createWritable: vi.fn() }];
      },
    });
    const opened = await openDocument(undefined, engine, beforeCheck);
    expect(order).toEqual(['picked', 'before check', 'check']);
    expect(opened).toMatchObject({ kind: 'flat', name: 'label.mbs.json' });
    expect(opened.handle?.name).toBe('label.mbs.json');
  });

  it('runs nothing when the picker is cancelled', async () => {
    const { order, engine, beforeCheck } = recorder();
    vi.stubGlobal('window', {
      showOpenFilePicker: async () => {
        throw new DOMException('The user aborted a request.', 'AbortError');
      },
    });
    await expect(openDocument(undefined, engine, beforeCheck)).rejects.toThrow('aborted');
    expect(order).toEqual([]);
  });

  it('runs beforeCheck before the check of a given file', async () => {
    const { order, engine, beforeCheck } = recorder();
    await openDocument(new File([await text()], 'label.mbs.json'), engine, beforeCheck);
    expect(order).toEqual(['before check', 'check']);
  });

  it("names the file in a refusal: a v5 file's is the old-format message of E3-16", async () => {
    const { engine } = recorder();
    const v5 = JSON.stringify({ version: 5, coordinateSystem: {}, elements: [] });
    const refusal = await openDocument(new File([v5], 'Old.mbs.json'), engine).catch((error: unknown) => error);
    expect(refusal).toBeInstanceOf(StudioFileOpenError);
    expect(refusal).toMatchObject({
      fileName: 'Old.mbs.json',
      refused: true,
      message: 'Old.mbs.json uses an older Studio format and cannot be opened.',
    });
    expect(engine.validate).not.toHaveBeenCalled();
  });
});

describe('saving a Studio file (story E3-23)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('offers both types in the save picker and writes the kind of the name chosen', async () => {
    const written: Blob[] = [];
    const handle = {
      name: 'Shelf.mbs.json',
      getFile: vi.fn(),
      createWritable: async () => ({
        write: async (data: Blob | string) => void written.push(data as Blob),
        close: async () => {},
      }),
    };
    const picker = vi.fn(async (_options: unknown) => handle);
    vi.stubGlobal('window', { showSaveFilePicker: picker });
    const document = { ...defaultDocument(), title: 'Shelf' };
    const { engine } = recorder();
    const saved = await saveDocument(document, { kind: 'package', engine, generatorVersion: 'test' });
    expect(picker.mock.calls[0][0]).toMatchObject({ suggestedName: 'Shelf.mbs', types: labelFileTypes });
    // The name chosen ends in .mbs.json: a flat file is written.
    expect(saved).toEqual({ kind: 'flat', handle });
    expect(written[0].type).toBe('application/json');
    expect(JSON.parse(await written[0].text())).toMatchObject({ format: 'makersbrain.studio', version: 6 });
  });

  /** A handle of `name` whose file has the times `times`, one per `getFile`, the last one after that. */
  function timedHandle(name: string, times: number[], write?: (data: Blob | string) => Promise<void>) {
    const written: Blob[] = [];
    const abort = vi.fn(async () => {});
    const handle = {
      name,
      getFile: vi.fn(async () => new File(['x'], name, { lastModified: times.length > 1 ? times.shift() : times[0] })),
      createWritable: async () => ({
        write: write ?? (async (data: Blob | string) => void written.push(data as Blob)),
        close: async () => {},
        abort,
      }),
    };
    return { handle, written, abort };
  }

  it('writes through the handle while its file is unchanged, and gives the time it has after', async () => {
    vi.stubGlobal('window', { showSaveFilePicker: vi.fn() });
    const { handle, written } = timedHandle('Shelf.mbs.json', [10, 20]);
    const { engine } = recorder();
    const saved = await saveDocument(defaultDocument(), {
      kind: 'flat',
      existing: handle,
      modified: 10,
      engine,
      generatorVersion: 't',
    });
    expect(saved).toEqual({ kind: 'flat', handle, modified: 20 });
    expect(written).toHaveLength(1);
  });

  it('opens the save picker, with the name of the file, where another program saved over it since', async () => {
    const picked = timedHandle('Shelf copy.mbs.json', [30]);
    const picker = vi.fn(async (_options: unknown) => picked.handle);
    vi.stubGlobal('window', { showSaveFilePicker: picker });
    const changed = timedHandle('Shelf.mbs.json', [11]);
    const { engine } = recorder();
    const saved = await saveDocument(defaultDocument(), {
      kind: 'flat',
      existing: changed.handle,
      modified: 10,
      engine,
      generatorVersion: 't',
    });
    expect(picker.mock.calls[0][0]).toMatchObject({ suggestedName: 'Shelf.mbs.json' });
    expect(changed.written).toEqual([]);
    expect(saved).toEqual({ kind: 'flat', handle: picked.handle, modified: 30 });
    expect(picked.written).toHaveLength(1);
  });

  it('aborts a write that fails, so the browser keeps the file, and says the opened file changed', async () => {
    vi.stubGlobal('window', { showSaveFilePicker: vi.fn() });
    const unreadable = async () => {
      throw new DOMException('The file could not be read.', 'NotReadableError');
    };
    const { handle, abort } = timedHandle('Shelf.mbs.json', [10], unreadable);
    const { engine } = recorder();
    const options = { kind: 'flat' as const, existing: handle, modified: 10, engine, generatorVersion: 't' };
    await expect(saveDocument(defaultDocument(), options)).rejects.toEqual(fileChangedError());
    expect(abort).toHaveBeenCalledOnce();
    const other = timedHandle('Other.mbs.json', [10], async () => {
      throw new Error('Disk full');
    });
    await expect(saveDocument(defaultDocument(), { ...options, existing: other.handle })).rejects.toThrow('Disk full');
    expect(other.abort).toHaveBeenCalledOnce();
  });

  it('writes through a handle without a time to compare, and opens no picker', async () => {
    const picker = vi.fn();
    vi.stubGlobal('window', { showSaveFilePicker: picker });
    const { handle, written } = timedHandle('Shelf.mbs.json', [10, 20]);
    const { engine } = recorder();
    const saved = await saveDocument(defaultDocument(), {
      kind: 'flat',
      existing: handle,
      engine,
      generatorVersion: 't',
    });
    expect(picker).not.toHaveBeenCalled();
    expect(saved).toEqual({ kind: 'flat', handle, modified: 10 });
    expect(written).toHaveLength(1);
  });

  /** A design with an image of `bytes`, which `data` holds checked, or lacks where `bytes` is undefined. */
  async function withImage(bytes: Uint8Array<ArrayBuffer> | undefined, data: ResourceData): Promise<LabelDocument> {
    const content = bytes ?? new Uint8Array([1, 2, 3]);
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', content));
    const sha256 = Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
    if (bytes) data.putBytes(sha256, bytes, 'application/octet-stream', true);
    const image = {
      id: 'big',
      name: 'Big',
      visible: true,
      locked: false,
      type: 'image',
      resource: sha256,
      fit: 'contain',
      transform: { x: 1000, y: 1000, width: 10000, height: 10000, rotation: 0 },
    } as ImageElement;
    const document = defaultDocument('2026-12-29T00:00:00.000Z');
    return {
      ...withPage(document, { elements: [image] }),
      resources: [{ sha256, name: 'big', mediaType: 'application/octet-stream', byteLength: content.length }],
    };
  }

  it('builds the file before any save picker opens, so that a refusal leaves no file where the user chose', async () => {
    const picker = vi.fn(async () => timedHandle('Picked.mbs', [1]).handle);
    vi.stubGlobal('window', { showSaveFilePicker: picker });
    const data = new ResourceData();
    // Over 16 MiB as a flat file: the grown-file question comes before any picker.
    const large = await withImage(
      new Uint8Array(13 * 1024 * 1024).map((_, at) => (at * 7919) & 255),
      data,
    );
    const refusals: [string, Promise<unknown>][] = [
      ['too large', saveDocument(large, { kind: 'flat', engine: recorder().engine, generatorVersion: 't', data })],
      [
        'missing bytes',
        saveDocument(await withImage(undefined, data), {
          kind: 'package',
          engine: recorder().engine,
          generatorVersion: 't',
          data,
        }),
      ],
    ];
    // The package writer's refusals, a file that changed, and a worker that stopped.
    const refusing = (error: EngineError) => {
      const { engine } = recorder();
      engine.packages.writePackage = vi.fn(async () => Promise.reject(error));
      return engine;
    };
    const packageRefusal = { version: 1 as const, code: 'package.resource_hash', message: 'hash' };
    for (const [name, error] of [
      ['package', packageRefusal],
      ['file changed', fileChangedError()],
      ['worker stopped', crashedError()],
    ] as const)
      refusals.push([
        name,
        saveDocument(defaultDocument(), { kind: 'package', engine: refusing(error), generatorVersion: 't' }),
      ]);
    const outcomes = await Promise.all(
      refusals.map(([, saving]) =>
        saving.then(
          () => 'saved',
          (error: unknown) => error,
        ),
      ),
    );
    expect((outcomes[0] as EngineError).code).toBe('format.flat_file_too_large');
    expect(outcomes[1]).toBeInstanceOf(ResourceDataMissingError);
    expect(outcomes.slice(2)).toEqual([packageRefusal, fileChangedError(), crashedError()]);
    expect(picker).not.toHaveBeenCalled();
    // The same large design as a package: the picker opens once, offering the package type alone.
    const saved = await saveDocument(large, {
      kind: 'package',
      engine: recorder().engine,
      generatorVersion: 't',
      data,
    });
    expect(picker).toHaveBeenCalledOnce();
    expect(picker.mock.calls[0]).toEqual([
      expect.objectContaining({ suggestedName: 'Untitled label.mbs', types: [STUDIO_FILE_TYPES.package] }),
    ]);
    expect(saved.kind).toBe('package');
  });

  it('downloads with the media type of the kind where there is no picker', async () => {
    const anchors: { href: string; download: string; click: () => void }[] = [];
    const types: string[] = [];
    vi.stubGlobal('window', {});
    vi.stubGlobal('document', {
      createElement: () => {
        const anchor = { href: '', download: '', click: vi.fn() };
        anchors.push(anchor);
        return anchor;
      },
    });
    vi.stubGlobal('URL', {
      createObjectURL: (blob: Blob) => (types.push(blob.type), 'blob:test'),
      revokeObjectURL: vi.fn(),
    });
    const { engine } = recorder();
    const saved = await saveDocument(
      { ...defaultDocument(), title: 'Shelf' },
      { kind: 'flat', engine, generatorVersion: 't' },
    );
    expect(saved).toEqual({ kind: 'flat' });
    expect(anchors[0].download).toBe('Shelf.mbs.json');
    expect(types).toEqual(['application/json']);
  });
});
