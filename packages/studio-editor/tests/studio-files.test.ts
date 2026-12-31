// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultDocument } from '../src/model/index.js';
import {
  isStudioFileName,
  labelFileTypes,
  FileChangedSinceError,
  fileErrorMessage,
  fileFingerprint,
  openDocument,
  saveDocument,
  sha256,
  serializeDocument,
  studioFileKindOfName,
  studioFileName,
  studioFileTypes,
  StudioFileOpenError,
  SaveCancelledError,
  SaveStoppedError,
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

  it('says a write is to begin once the handle is known, before its writable is created, and only then', async () => {
    const order: string[] = [];
    const handle = {
      name: 'Shelf.mbs.json',
      getFile: async () => new File(['{}'], 'Shelf.mbs.json', { lastModified: 10 }),
      createWritable: async () => {
        order.push('writable');
        return { write: async () => void order.push('write'), close: async () => void order.push('close') };
      },
    } as unknown as FileSystemFileHandle;
    vi.stubGlobal('window', { showSaveFilePicker: async () => (order.push('picker'), handle) });
    const { engine } = recorder();
    const beforeWrite = vi.fn(() => void order.push('before write'));
    await saveDocument(defaultDocument(), { kind: 'flat', engine, generatorVersion: 't', beforeWrite });
    expect(order).toEqual(['picker', 'before write', 'writable', 'write', 'close']);
    order.length = 0;
    await saveDocument(defaultDocument(), {
      kind: 'flat',
      existing: handle,
      engine,
      generatorVersion: 't',
      beforeWrite,
    });
    expect(order).toEqual(['before write', 'writable', 'write', 'close']);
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

  /**
   * A handle of `name` over a file on disk, which gives back what was last written to it, with a time that moves at
   * each write. `touch` moves the time alone, as a sync client may; `change` writes other bytes, as another program
   * does; `remove` deletes the file; `unreadable` makes every read fail.
   */
  function diskHandle(name: string, bytes: BlobPart = 'first', time = 10) {
    const disk = { bytes: new Blob([bytes]), time, gone: false, unreadable: false };
    const written: Blob[] = [];
    const handle = {
      name,
      getFile: vi.fn(async () => {
        if (disk.gone) throw new DOMException('A requested file could not be found.', 'NotFoundError');
        if (disk.unreadable) throw new DOMException('The file could not be read.', 'NotReadableError');
        return new File([disk.bytes], name, { lastModified: disk.time });
      }),
      createWritable: async () => ({
        write: async (data: Blob | string) => {
          written.push(new Blob([data]));
          disk.bytes = new Blob([data]);
          disk.time += 10;
        },
        close: async () => {},
        abort: async () => {},
      }),
    };
    return {
      handle,
      written,
      touch: () => void (disk.time += 1),
      change: (next: BlobPart) => {
        disk.bytes = new Blob([next]);
        disk.time += 1;
      },
      remove: () => void (disk.gone = true),
      unreadable: () => void (disk.unreadable = true),
    };
  }

  it('writes through the handle while its file is unchanged, and gives the time and fingerprint it has after', async () => {
    const picker = vi.fn();
    vi.stubGlobal('window', { showSaveFilePicker: picker });
    const file = diskHandle('Shelf.mbs.json');
    const { engine } = recorder();
    const opened = await fileFingerprint(await file.handle.getFile(), 'flat');
    const saved = await saveDocument(defaultDocument(), {
      kind: 'flat',
      existing: file.handle,
      modified: 10,
      fingerprint: opened,
      engine,
      generatorVersion: 't',
    });
    expect(picker).not.toHaveBeenCalled();
    expect(file.written).toHaveLength(1);
    expect(saved).toEqual({
      kind: 'flat',
      handle: file.handle,
      modified: 20,
      fingerprint: await fileFingerprint(file.written[0], 'flat'),
    });
    // The time the save gave: the next save writes again without reading the content.
    const read = file.handle.getFile.mock.calls.length;
    await saveDocument(defaultDocument(), {
      kind: 'flat',
      existing: file.handle,
      modified: saved.modified,
      fingerprint: saved.fingerprint,
      engine,
      generatorVersion: 't',
    });
    expect(file.written).toHaveLength(2);
    expect(file.handle.getFile.mock.calls.length - read).toBe(2);
  });

  it('writes nothing and opens no picker where the time and the content changed since (question 20)', async () => {
    const picker = vi.fn();
    vi.stubGlobal('window', { showSaveFilePicker: picker });
    const { engine } = recorder();
    const beforeWrite = vi.fn();
    const save = async (file: ReturnType<typeof diskHandle>, kind: 'flat' | 'package' = 'flat') =>
      saveDocument(defaultDocument(), {
        kind,
        existing: file.handle,
        modified: 10,
        fingerprint: await fileFingerprint(new Blob(['first']), kind),
        engine,
        generatorVersion: 't',
        beforeWrite,
      }).then(
        () => 'saved',
        (error: unknown) => error,
      );
    // Other bytes of the same size: the fingerprint decides, not the size.
    const same = diskHandle('Shelf.mbs.json');
    same.change('frist');
    const refused = await save(same);
    expect(refused).toBeInstanceOf(FileChangedSinceError);
    expect((refused as FileChangedSinceError).fileName).toBe('Shelf.mbs.json');
    // Another size, and a file that does not read, ask too, flat or package.
    const longer = diskHandle('Shelf.mbs');
    longer.change('first, and more');
    expect(await save(longer, 'package')).toBeInstanceOf(FileChangedSinceError);
    const unreadable = diskHandle('Shelf.mbs.json');
    unreadable.unreadable();
    expect(await save(unreadable)).toBeInstanceOf(FileChangedSinceError);
    expect([...same.written, ...longer.written, ...unreadable.written]).toEqual([]);
    expect(picker).not.toHaveBeenCalled();
    expect(beforeWrite).not.toHaveBeenCalled();
  });

  it('writes over a file whose time alone moved, flat or package, as sync clients leave it', async () => {
    const picker = vi.fn();
    vi.stubGlobal('window', { showSaveFilePicker: picker });
    const { engine } = recorder();
    for (const kind of ['flat', 'package'] as const) {
      const file = diskHandle(kind === 'flat' ? 'Shelf.mbs.json' : 'Shelf.mbs');
      file.touch();
      const saved = await saveDocument(defaultDocument(), {
        kind,
        existing: file.handle,
        modified: 10,
        fingerprint: await fileFingerprint(new Blob(['first']), kind),
        engine,
        generatorVersion: 't',
      });
      expect(saved.handle).toBe(file.handle);
      expect(file.written).toHaveLength(1);
    }
    expect(picker).not.toHaveBeenCalled();
  });

  it('opens the save picker with the name of a file the browser can no longer find, in the folder asked', async () => {
    const picked = diskHandle('Shelf.mbs.json', '', 30);
    const picker = vi.fn(async (_options: unknown) => picked.handle);
    vi.stubGlobal('window', { showSaveFilePicker: picker });
    const gone = diskHandle('Shelf.mbs.json');
    gone.remove();
    const { engine } = recorder();
    const saved = await saveDocument(defaultDocument(), {
      kind: 'flat',
      existing: gone.handle,
      modified: 10,
      fingerprint: await fileFingerprint(new Blob(['first']), 'flat'),
      engine,
      generatorVersion: 't',
    });
    expect(picker).toHaveBeenCalledOnce();
    expect(picker.mock.calls[0][0]).toMatchObject({ suggestedName: 'Shelf.mbs.json' });
    expect(saved).toMatchObject({ kind: 'flat', handle: picked.handle, modified: 40 });
    // A save as a copy opens the picker in the linked file's folder.
    await saveDocument(defaultDocument(), {
      kind: 'flat',
      suggestedName: 'Shelf copy.mbs.json',
      startIn: gone.handle,
      engine,
      generatorVersion: 't',
    });
    expect(picker.mock.calls[1][0]).toEqual({
      suggestedName: 'Shelf copy.mbs.json',
      types: studioFileTypes('flat'),
      startIn: gone.handle,
    });
  });

  it('asks only whether to save as a package where a flat file grew past 16 MiB and changed on disk too', async () => {
    const picker = vi.fn();
    vi.stubGlobal('window', { showSaveFilePicker: picker });
    const data = new ResourceData();
    const large = await withImage(
      new Uint8Array(13 * 1024 * 1024).map((_, at) => (at * 7919) & 255),
      data,
    );
    const file = diskHandle('Big.mbs.json');
    file.change('other');
    const refusal = await saveDocument(large, {
      kind: 'flat',
      existing: file.handle,
      modified: 10,
      fingerprint: await fileFingerprint(new Blob(['first']), 'flat'),
      engine: recorder().engine,
      generatorVersion: 't',
      data,
    }).catch((error: unknown) => error);
    expect((refusal as EngineError).code).toBe('format.flat_file_too_large');
    expect(picker).not.toHaveBeenCalled();
    expect(file.written).toEqual([]);
  });

  it('fingerprints a zip64 package by its zip64 end record, and the last 64 KiB where no record holds', async () => {
    const le = (bytes: 2 | 4 | 8, value: number) => {
      const view = new DataView(new ArrayBuffer(bytes));
      if (bytes === 2) view.setUint16(0, value, true);
      else if (bytes === 4) view.setUint32(0, value, true);
      else view.setBigUint64(0, BigInt(value), true);
      return new Uint8Array(view.buffer);
    };
    const cat = (...parts: Uint8Array[]) => {
      const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
      parts.reduce((at, part) => (out.set(part, at), at + part.length), 0);
      return out;
    };
    // 70 000 bytes of entries, more than the 64 KiB a fallback hashes, then a central directory of three records.
    const data = new Uint8Array(70_000).map((_, at) => (at * 7) & 255);
    const record = (n: number) =>
      cat(le(4, 0x02014b50), new Uint8Array(12), le(4, 0x1234 + n), le(4, 9), le(4, 9), new Uint8Array(14), le(4, n));
    const directory = cat(record(0), record(1), record(2));
    const start = data.length;
    // The zip64 end record: its size, versions, disks, entry counts, the directory's size, then its offset at 48.
    const zip64 = (offset: number, signature = 0x06064b50) =>
      cat(
        ...[le(4, signature), le(8, 44), le(2, 45), le(2, 45), le(4, 0), le(4, 0), le(8, 3), le(8, 3)],
        ...[le(8, directory.length), le(8, offset)],
      );
    const locator = (at: number) => cat(le(4, 0x07064b50), le(4, 0), le(8, at), le(4, 1));
    const end = (offset: number) =>
      cat(le(4, 0x06054b50), le(4, 0), le(2, 3), le(2, 3), le(4, directory.length), le(4, offset), le(2, 0));
    const MAX = 0xffffffff;
    const fingerprintOf = async (...parts: Uint8Array[]) => {
      const file = new Blob([cat(...parts)]);
      const found = await fileFingerprint(file, 'package');
      expect(found.size).toBe(file.size);
      return { found: found.sha256, whole: file };
    };
    const hashFrom = async (file: Blob, from: number) => sha256(await file.slice(from).arrayBuffer());
    // The zip64 end record names where the directory starts.
    const good = await fingerprintOf(data, directory, zip64(start), locator(start + directory.length), end(MAX));
    expect(good.found).toBe(await hashFrom(good.whole, start));
    // Other entry bytes keep it; another record in the directory changes it.
    const other = await fingerprintOf(
      data.map((byte) => byte ^ 1),
      directory,
      zip64(start),
      locator(start + directory.length),
      end(MAX),
    );
    expect(other.found).toBe(good.found);
    const changed = directory.slice();
    changed[16] ^= 1;
    expect(
      (await fingerprintOf(data, changed, zip64(start), locator(start + directory.length), end(MAX))).found,
    ).not.toBe(good.found);
    // Where a record does not hold, the last 64 KiB: no locator, a locator past the end, a zip64 record without its
    // signature, a zip64 offset past the end, a 32-bit offset past the end, and no end record at all.
    const fallbacks = [
      [data, directory, zip64(start), new Uint8Array(20), end(MAX)],
      [data, directory, zip64(start), locator(10 ** 9), end(MAX)],
      [data, directory, zip64(start, 0x01020304), locator(start + directory.length), end(MAX)],
      [data, directory, zip64(10 ** 9), locator(start + directory.length), end(MAX)],
      [data, directory, end(10 ** 9)],
      [data, directory],
    ];
    for (const parts of fallbacks) {
      const { found, whole } = await fingerprintOf(...parts);
      expect(found).toBe(await hashFrom(whole, whole.size - 0x10000));
    }
    // A read of the zip64 record that Firefox aborts, the file having changed: a NotReadableError, as Chromium says.
    class ChangedAtRecord extends Blob {
      override slice(from?: number, to?: number): Blob {
        if (from !== start + directory.length) return super.slice(from, to);
        const aborted = new DOMException('The operation was aborted. ', 'AbortError');
        return { size: 56, arrayBuffer: () => Promise.reject(aborted) } as unknown as Blob;
      }
    }
    const changing = new ChangedAtRecord([
      cat(data, directory, zip64(start), locator(start + directory.length), end(MAX)),
    ]);
    const failure = await fileFingerprint(changing, 'package').catch((error: unknown) => error);
    expect((failure as DOMException).name).toBe('NotReadableError');
  });

  it('fingerprints a package by its central directory, and anything else whole', async () => {
    // Two stored entries, and the central directory and end record that list them.
    const entries = ['meta.json', 'document.json'];
    const enc = new TextEncoder();
    const local = (name: string, body: string) => {
      const header = new DataView(new ArrayBuffer(30));
      header.setUint32(0, 0x04034b50, true);
      header.setUint16(26, name.length, true);
      return [new Uint8Array(header.buffer), enc.encode(name), enc.encode(body)];
    };
    const directory = (bodies: string[]) => {
      const parts: Uint8Array[] = [];
      let offset = 0;
      const records: Uint8Array[] = [];
      entries.forEach((name, at) => {
        const header = new DataView(new ArrayBuffer(46));
        header.setUint32(0, 0x02014b50, true);
        header.setUint32(20, bodies[at].length, true);
        header.setUint16(28, name.length, true);
        header.setUint32(42, offset, true);
        records.push(new Uint8Array(header.buffer), enc.encode(name));
        const written = local(name, bodies[at]);
        parts.push(...written);
        offset += written.reduce((sum, part) => sum + part.length, 0);
      });
      const size = records.reduce((sum, part) => sum + part.length, 0);
      const end = new DataView(new ArrayBuffer(22));
      end.setUint32(0, 0x06054b50, true);
      end.setUint16(10, entries.length, true);
      end.setUint32(12, size, true);
      end.setUint32(16, offset, true);
      return { zip: new Blob([...parts, ...records, new Uint8Array(end.buffer)] as BlobPart[]), start: offset };
    };
    const first = directory(['{"a":1}', '{"b":2}']);
    const fingerprint = await fileFingerprint(first.zip, 'package');
    expect(fingerprint).toEqual({
      size: first.zip.size,
      sha256: await sha256(await first.zip.slice(first.start).arrayBuffer()),
    });
    // Other entry bytes of the same sizes under the same directory: the same fingerprint (a sync client's rewrite
    // keeps the CRC-32 and sizes the directory holds); another directory, another fingerprint.
    expect(await fileFingerprint(directory(['{"a":3}', '{"b":4}']).zip, 'package')).toEqual(fingerprint);
    expect((await fileFingerprint(directory(['{"a":10}', '{"b":2}']).zip, 'package')).sha256).not.toBe(
      fingerprint.sha256,
    );
    // A flat file, and a package without an end record, are hashed whole (up to its last 64 KiB).
    const flat = new Blob(['{"format":"makersbrain.studio"}']);
    expect(await fileFingerprint(flat, 'flat')).toEqual({
      size: flat.size,
      sha256: await sha256(await flat.arrayBuffer()),
    });
    expect(await fileFingerprint(flat, 'package')).toEqual(await fileFingerprint(flat, 'flat'));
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

  it("says Firefox's aborted read of a file as Chromium's, and a writable's AbortError as a write stopped", async () => {
    vi.stubGlobal('window', { showSaveFilePicker: vi.fn() });
    // Firefox rejects every failed read of a Blob with AbortError: the fingerprint's reads say NotReadableError, which
    // the open and the save report as file.changed.
    class AbortedFile extends Blob {
      override arrayBuffer(): Promise<ArrayBuffer> {
        return Promise.reject(new DOMException('The operation was aborted. ', 'AbortError'));
      }
      override slice(): Blob {
        return new AbortedFile([]);
      }
    }
    for (const kind of ['flat', 'package'] as const) {
      const failure = await fileFingerprint(new AbortedFile([new Uint8Array(64)]), kind).catch(
        (error: unknown) => error,
      );
      expect(failure, kind).toBeInstanceOf(DOMException);
      expect((failure as DOMException).name, kind).toBe('NotReadableError');
    }
    // A write the browser stops is no read of the file: a write stopped, which the editor says, and no file.changed.
    const aborted = new DOMException('The write was aborted.', 'AbortError');
    const stopped = async () => {
      throw aborted;
    };
    const { handle, abort } = timedHandle('Shelf.mbs.json', [10], stopped);
    const { engine } = recorder();
    const failure = await saveDocument(defaultDocument(), {
      kind: 'flat',
      existing: handle,
      modified: 10,
      engine,
      generatorVersion: 't',
    }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(SaveStoppedError);
    expect((failure as Error).cause).toBe(aborted);
    expect(fileErrorMessage(failure)).toBe('Stopped. Nothing was written.');
    expect(abort).toHaveBeenCalledOnce();
  });

  it("says a write stopped where Chromium's close refuses the file, as Safe Browsing does, without the user", async () => {
    const blocked = new DOMException('Blocked by Safe Browsing.', 'AbortError');
    const abort = vi.fn(async () => {});
    const written: Blob[] = [];
    const handle = {
      name: 'Shelf.mbs.json',
      getFile: async () => new File(['x'], 'Shelf.mbs.json', { lastModified: 10 }),
      createWritable: async () => ({
        write: async (data: Blob) => void written.push(data),
        close: async () => {
          throw blocked;
        },
        abort,
      }),
    } as unknown as FileSystemFileHandle;
    const { engine } = recorder();
    const failure = await saveDocument(defaultDocument(), {
      kind: 'flat',
      existing: handle,
      modified: 10,
      engine,
      generatorVersion: 't',
    }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(SaveStoppedError);
    expect((failure as Error).cause).toBe(blocked);
    expect(fileErrorMessage(failure)).toBe('Stopped. Nothing was written.');
    expect(abort).toHaveBeenCalledOnce();
  });

  it('writes nothing, and says file.changed, where the fingerprint before the write cannot read what it would write', async () => {
    vi.stubGlobal('window', { showSaveFilePicker: vi.fn() });
    // A package built from slices of a file that another program has already replaced.
    class Replaced extends Blob {
      override arrayBuffer(): Promise<ArrayBuffer> {
        return Promise.reject(new DOMException('The file changed.', 'NotReadableError'));
      }
      override slice(...args: Parameters<Blob['slice']>): Blob {
        return new Replaced([super.slice(...args)]);
      }
    }
    const { engine } = recorder();
    vi.mocked(engine.packages.writePackage).mockResolvedValueOnce(
      new Replaced([new Uint8Array(4096)], { type: STUDIO_FILE_MEDIA_TYPES.package }) as never,
    );
    const createWritable = vi.fn();
    const handle = {
      name: 'Shelf.mbs',
      getFile: async () => new File(['x'], 'Shelf.mbs', { lastModified: 20 }),
      createWritable,
    } as unknown as FileSystemFileHandle;
    expect(
      await saveDocument(defaultDocument(), { kind: 'package', existing: handle, engine, generatorVersion: 't' }).catch(
        (error: unknown) => error,
      ),
    ).toEqual(fileChangedError());
    expect(createWritable).not.toHaveBeenCalled();
  });

  it('says a save cancelled only for the save picker closed, never for another AbortError', async () => {
    const { engine } = recorder();
    // The picker closed without a choice.
    const closed = new DOMException('The user aborted a request.', 'AbortError');
    vi.stubGlobal('window', {
      showSaveFilePicker: async () => {
        throw closed;
      },
    });
    const beforeWrite = vi.fn();
    const cancel = await saveDocument(defaultDocument(), {
      kind: 'flat',
      engine,
      generatorVersion: 't',
      beforeWrite,
    }).catch((error: unknown) => error);
    expect(cancel).toBeInstanceOf(SaveCancelledError);
    expect((cancel as Error).cause).toBe(closed);
    expect(beforeWrite).not.toHaveBeenCalled();
    // An AbortError of the engine, before any picker, is no cancel: it rejects as it is.
    const engineAbort = new DOMException('The call was cancelled.', 'AbortError');
    vi.mocked(engine.packages.writePackage).mockRejectedValueOnce(engineAbort);
    expect(
      await saveDocument(defaultDocument(), { kind: 'package', engine, generatorVersion: 't' }).catch(
        (error: unknown) => error,
      ),
    ).toBe(engineAbort);
    // A writable the browser refuses to open, as Chromium does where it cannot make the file's swap copy, is a write
    // stopped, which is said.
    const refused = new DOMException('Failed to create swap file.', 'AbortError');
    const handle = {
      name: 'Shelf.mbs.json',
      getFile: async () => new File(['{}'], 'Shelf.mbs.json', { lastModified: 10 }),
      createWritable: async () => {
        throw refused;
      },
    } as unknown as FileSystemFileHandle;
    const stopped = await saveDocument(defaultDocument(), {
      kind: 'flat',
      existing: handle,
      engine,
      generatorVersion: 't',
    }).catch((error: unknown) => error);
    expect(stopped).toBeInstanceOf(SaveStoppedError);
    expect((stopped as Error).cause).toBe(refused);
    // Another refusal of the picker, or of the writable, is no cancel: it rejects as it is, and is said.
    const blocked = new DOMException('Not allowed here.', 'SecurityError');
    vi.stubGlobal('window', {
      showSaveFilePicker: async () => {
        throw blocked;
      },
    });
    expect(
      await saveDocument(defaultDocument(), { kind: 'flat', engine, generatorVersion: 't' }).catch(
        (error: unknown) => error,
      ),
    ).toBe(blocked);
    const full = new DOMException('The quota has been exceeded.', 'QuotaExceededError');
    const { handle: quota } = timedHandle('Shelf.mbs.json', [10], async () => {
      throw full;
    });
    expect(
      await saveDocument(defaultDocument(), {
        kind: 'flat',
        existing: quota,
        modified: 10,
        engine,
        generatorVersion: 't',
      }).catch((error: unknown) => error),
    ).toBe(full);
  });

  it("says file.changed where a download's read of the package aborts, as Firefox, which has no save picker, does", async () => {
    vi.stubGlobal('window', {});
    const { engine } = recorder();
    class AbortedPackage extends Blob {
      override arrayBuffer(): Promise<ArrayBuffer> {
        return Promise.reject(new DOMException('The operation was aborted. ', 'AbortError'));
      }
    }
    vi.mocked(engine.packages.writePackage).mockResolvedValueOnce(
      new AbortedPackage(['PK'], { type: STUDIO_FILE_MEDIA_TYPES.package }) as never,
    );
    expect(
      await saveDocument(defaultDocument(), { kind: 'package', engine, generatorVersion: 't' }).catch(
        (error: unknown) => error,
      ),
    ).toEqual(fileChangedError());
  });

  it('takes the fingerprint of what it writes before the write, which a package over its own file makes unreadable', async () => {
    vi.stubGlobal('window', { showSaveFilePicker: vi.fn() });
    // A package written from the file it was opened from holds slices of it: once the write replaced the file, they no
    // longer read, as in Chromium.
    let replaced = false;
    class FromTheOpenedFile extends Blob {
      override arrayBuffer(): Promise<ArrayBuffer> {
        return replaced
          ? Promise.reject(new DOMException('The file changed.', 'NotReadableError'))
          : super.arrayBuffer();
      }
      override slice(...args: Parameters<Blob['slice']>): Blob {
        return new FromTheOpenedFile([super.slice(...args)]);
      }
    }
    const bytes = new Uint8Array(4096).map((_, at) => (at * 13) & 255);
    const { engine } = recorder();
    vi.mocked(engine.packages.writePackage).mockResolvedValueOnce(
      new FromTheOpenedFile([bytes], { type: STUDIO_FILE_MEDIA_TYPES.package }) as never,
    );
    const handle = {
      name: 'Shelf.mbs',
      getFile: vi.fn(async () => new File([bytes], 'Shelf.mbs', { lastModified: 20 })),
      createWritable: async () => ({
        write: async () => {},
        close: async () => void (replaced = true),
        abort: vi.fn(),
      }),
    };
    const saved = await saveDocument(defaultDocument(), {
      kind: 'package',
      existing: handle as unknown as FileSystemFileHandle,
      engine,
      generatorVersion: 't',
    });
    expect(replaced).toBe(true);
    expect(saved).toEqual({
      kind: 'package',
      handle,
      modified: 20,
      fingerprint: await fileFingerprint(new Blob([bytes]), 'package'),
    });
  });

  it('writes through a handle without a time to compare, and opens no picker, as Replace does', async () => {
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
    expect(saved).toEqual({
      kind: 'flat',
      handle,
      modified: 10,
      fingerprint: await fileFingerprint(written[0], 'flat'),
    });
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
    const outcome = (saving: Promise<unknown>) =>
      saving.then(
        () => 'saved',
        (error: unknown) => error,
      );
    const missing = await withImage(undefined, data);
    // The package writer's refusals, a file that changed, and a worker that stopped.
    const refusing = (error: EngineError) => {
      const { engine } = recorder();
      engine.packages.writePackage = vi.fn(async () => Promise.reject(error));
      return engine;
    };
    const packageRefusal = { version: 1 as const, code: 'package.resource_hash', message: 'hash' };
    const outcomes = await Promise.all([
      outcome(saveDocument(large, { kind: 'flat', engine: recorder().engine, generatorVersion: 't', data })),
      outcome(saveDocument(missing, { kind: 'package', engine: recorder().engine, generatorVersion: 't', data })),
      ...[packageRefusal, fileChangedError(), crashedError()].map((error) =>
        outcome(saveDocument(defaultDocument(), { kind: 'package', engine: refusing(error), generatorVersion: 't' })),
      ),
    ]);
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
      expect.objectContaining({
        suggestedName: 'Untitled label.mbs',
        types: [STUDIO_FILE_TYPES.package],
        excludeAcceptAllOption: true,
      }),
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
    const beforeWrite = vi.fn();
    const saved = await saveDocument(
      { ...defaultDocument(), title: 'Shelf' },
      { kind: 'flat', engine, generatorVersion: 't', beforeWrite },
    );
    expect(saved).toEqual({ kind: 'flat' });
    expect(beforeWrite).not.toHaveBeenCalled();
    expect(anchors[0].download).toBe('Shelf.mbs.json');
    expect(types).toEqual(['application/json']);
  });
});
