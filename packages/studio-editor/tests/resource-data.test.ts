// SPDX-License-Identifier: AGPL-3.0-or-later
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ResourceData,
  adoptDocument,
  adoptResource,
  adoptTexts,
  fileReadError,
  resourceBytes,
  resourceTexts,
  type ResourceDataChange,
} from '../src/core/resource-data.js';
import type { ResourceFile } from '../src/model/model.js';
import { parseDocument, serializeDocument } from '../src/formats/files.js';

/**
 * Story E3-20: the page's index of resource bytes (src/core/resource-data.ts), which every reader asks since the
 * document holds none: one form of each hash's bytes, checked at most once, an object URL made once and revoked when the
 * index lets the hash go, and the hashes kept while a list, a pin or a put since the last list names them.
 */

afterEach(() => {
  vi.restoreAllMocks();
});

const bytesOf = (seed: number, length = 64) => Uint8Array.from({ length }, (_, index) => (index * 13 + seed) & 255);
const hashOf = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const base64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');
/** A resource that carries the bytes of `seed`, as a file or an import hands it over. */
const file = (seed: number, mediaType = 'image/png'): ResourceFile => {
  const bytes = bytesOf(seed);
  return { sha256: hashOf(bytes), name: `${seed}.png`, mediaType, byteLength: bytes.length, dataBase64: base64(bytes) };
};
/** Counts the object URLs made and revoked. */
function urls() {
  const made = vi.spyOn(URL, 'createObjectURL');
  const revoked = vi.spyOn(URL, 'revokeObjectURL');
  return { made, revoked };
}

describe('the forms of the bytes', () => {
  it('keeps canonical base64 as a Blob of its bytes, and gives back the same text', async () => {
    const data = new ResourceData();
    const image = file(1);
    data.putText(image.sha256, image.dataBase64, image.mediaType);
    const blob = data.blob(image.sha256)!;
    expect(blob).toBeInstanceOf(Blob);
    expect(blob.type).toBe('image/png');
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(bytesOf(1));
    expect(await data.text(image.sha256)).toBe(image.dataBase64);
    expect(data.rawText(image.sha256)).toBeUndefined();
    expect(data.textLength(image.sha256)).toBe(image.dataBase64.length);
  });

  it.each([
    ['a data: prefix', (text: string) => `data:image/png;base64,${text}`],
    ['line breaks', (text: string) => `${text.slice(0, 20)}\n${text.slice(20)}`],
    ['no padding', (text: string) => text.replace(/=+$/, '')],
    ['stray bits', (text: string) => text.replace(/.=$/, 'B=')],
  ])(
    'keeps text with %s as it is, writes it back as it was, and reads its bytes as the Studio module does',
    async (_, form) => {
      const data = new ResourceData();
      const image = file(2);
      const text = form(image.dataBase64);
      expect(text).not.toBe(image.dataBase64);
      data.putText(image.sha256, text, image.mediaType);
      expect(data.blob(image.sha256)).toBeUndefined();
      expect(data.rawText(image.sha256)).toBe(text);
      expect(await data.text(image.sha256)).toBe(text);
      expect(data.textLength(image.sha256)).toBe(JSON.stringify(text).length - 2);
      // Text is never checked, and never goes to the blob store.
      expect(await data.check(image.sha256)).toBe(false);
      expect(data.url(image.sha256)).toBe(`data:image/png;base64,${text}`);
      if (!text.endsWith('B=')) expect(await data.bytes(image.sha256)).toEqual(bytesOf(2));
    },
  );

  it("keeps the first form of a hash's bytes until checked bytes, or any bytes once its own failed their check, come", async () => {
    const data = new ResourceData();
    const image = file(3);
    data.putText(image.sha256, `data:image/png;base64,${image.dataBase64}`, image.mediaType);
    // Another file's form of the same bytes: the first one stays, as E3-13 writes the second of two such resources.
    data.putText(image.sha256, image.dataBase64, image.mediaType);
    expect(await data.text(image.sha256)).toBe(`data:image/png;base64,${image.dataBase64}`);
    // Bytes known to hash to it replace it.
    const checked = new Blob([bytesOf(3)], { type: 'image/png' });
    data.put(image.sha256, checked, true);
    expect(data.blob(image.sha256)).toBe(checked);
    expect(data.checked(image.sha256)).toBe(true);
    // And are never replaced.
    data.putText(image.sha256, image.dataBase64, image.mediaType);
    data.put(image.sha256, new Blob([bytesOf(3)]), true);
    expect(data.blob(image.sha256)).toBe(checked);
    // Bytes that fail their check give way to the next bytes put.
    const damaged = file(4);
    data.putText(damaged.sha256, base64(bytesOf(5)), damaged.mediaType);
    expect(await data.check(damaged.sha256)).toBe(false);
    data.putText(damaged.sha256, damaged.dataBase64, damaged.mediaType);
    expect(await data.check(damaged.sha256)).toBe(true);
    expect(await data.text(damaged.sha256)).toBe(damaged.dataBase64);
  });

  it("gives a second file's bytes once their form is weighed, when asked for them first", async () => {
    const data = new ResourceData();
    const image = file(16);
    data.putText(image.sha256, base64(bytesOf(17)), image.mediaType);
    data.putText(image.sha256, image.dataBase64, image.mediaType);
    expect(await data.bytes(image.sha256)).toEqual(bytesOf(16));
  });

  it("keeps a second file's form of a hash where the first file's bytes fail their check", async () => {
    // A damaged copy opened first: canonical base64 of other bytes, kept under the hash unchecked.
    const data = new ResourceData();
    const image = file(7);
    data.putText(image.sha256, base64(bytesOf(8)), image.mediaType);
    expect(data.checked(image.sha256)).toBe(false);
    // The good file opened after it: its text is weighed against the first, which fails, and comes in checked.
    data.putText(image.sha256, image.dataBase64, image.mediaType);
    expect(await data.text(image.sha256)).toBe(image.dataBase64);
    expect(await data.bytes(image.sha256)).toEqual(bytesOf(7));
    expect(await data.check(image.sha256)).toBe(true);
    // The same with text that is not canonical: the good form comes in as it is.
    const other = file(9);
    data.putText(other.sha256, `data:image/png;base64,${base64(bytesOf(10))}`, other.mediaType);
    data.putText(other.sha256, `${other.dataBase64}\n`, other.mediaType);
    expect(await data.text(other.sha256)).toBe(`${other.dataBase64}\n`);
    // A good first form stays whatever comes after it, and so does a damaged one that nothing better replaces.
    const good = file(11);
    data.putText(good.sha256, good.dataBase64, good.mediaType);
    data.putText(good.sha256, base64(bytesOf(12)), good.mediaType);
    expect(await data.text(good.sha256)).toBe(good.dataBase64);
    expect(await data.check(good.sha256)).toBe(true);
    const lost = file(13);
    data.putText(lost.sha256, base64(bytesOf(14)), lost.mediaType);
    data.putText(lost.sha256, `${base64(bytesOf(15))}\n`, lost.mediaType);
    expect(await data.text(lost.sha256)).toBe(base64(bytesOf(14)));
  });

  it('saves a good file with its own bytes after a damaged copy of it was opened in the same page', async () => {
    const text = readFileSync(
      resolve(dirname(fileURLToPath(import.meta.url)), '../../../tests/fixtures/product-label.mbs.json'),
      'utf8',
    );
    type Value = { resources: { sha256: string; dataBase64: string }[] };
    const target = (JSON.parse(text) as Value).resources.find((resource) => resource.dataBase64.length > 64)!;
    const bytes = Uint8Array.from(Buffer.from(target.dataBase64, 'base64'));
    bytes[40] ^= 0xff;
    const damaged = JSON.parse(text) as Value;
    damaged.resources.find((resource) => resource.sha256 === target.sha256)!.dataBase64 = base64(bytes);
    const data = new ResourceData();
    parseDocument(JSON.stringify(damaged), data);
    const saved = await serializeDocument(parseDocument(text, data), data);
    const resource = (JSON.parse(saved) as Value).resources.find((item) => item.sha256 === target.sha256)!;
    expect(resource.dataBase64).toBe(target.dataBase64);
  });

  it('checks bytes against their hash once, however often it is asked', async () => {
    const data = new ResourceData();
    const image = file(6);
    data.putText(image.sha256, image.dataBase64, image.mediaType);
    const digest = vi.spyOn(crypto.subtle, 'digest');
    const [first, second] = await Promise.all([data.check(image.sha256), data.check(image.sha256)]);
    expect([first, second, await data.check(image.sha256)]).toEqual([true, true, true]);
    expect(digest).toHaveBeenCalledOnce();
    // Not a SHA-256, or a hash the index lacks: false, without hashing.
    data.putText('h-not-a-hash', image.dataBase64, image.mediaType);
    expect(await data.check('h-not-a-hash')).toBe(false);
    expect(await data.check('0'.repeat(64))).toBe(false);
    expect(digest).toHaveBeenCalledOnce();
  });
});

describe('object URLs', () => {
  it('makes one object URL per hash when first asked, and revokes it when the index lets the hash go', () => {
    const { made, revoked } = urls();
    const data = new ResourceData();
    const image = file(7);
    data.putText(image.sha256, image.dataBase64, image.mediaType);
    expect(made).not.toHaveBeenCalled();
    const url = data.url(image.sha256)!;
    expect(url).toMatch(/^blob:/);
    expect(data.url(image.sha256)).toBe(url);
    expect(made).toHaveBeenCalledOnce();
    expect(made).toHaveBeenCalledWith(data.blob(image.sha256));
    // Kept while a list names it.
    data.retain([image.sha256]);
    data.retain([image.sha256]);
    expect(revoked).not.toHaveBeenCalled();
    data.retain([]);
    expect(revoked).toHaveBeenCalledExactlyOnceWith(url);
    expect(data.url(image.sha256)).toBeUndefined();
  });

  it('revokes the object URL of bytes it replaces, and of every hash a test clears', () => {
    const { revoked } = urls();
    const data = new ResourceData();
    const image = file(8);
    data.putText(image.sha256, base64(bytesOf(9)), image.mediaType);
    const damaged = data.url(image.sha256)!;
    data.put(image.sha256, new Blob([bytesOf(8)], { type: 'image/png' }), true);
    expect(revoked).toHaveBeenCalledExactlyOnceWith(damaged);
    const url = data.url(image.sha256)!;
    expect(url).not.toBe(damaged);
    data.clear();
    expect(revoked).toHaveBeenLastCalledWith(url);
    expect(data.hashes()).toEqual([]);
  });

  it('revokes nothing for text, whose URL is a data URL', () => {
    const { made, revoked } = urls();
    const data = new ResourceData();
    data.putText('a'.repeat(64), 'AAA', 'image/png');
    expect(data.url('a'.repeat(64))).toBe('data:image/png;base64,AAA');
    data.retain([]);
    data.retain([]);
    expect(made).not.toHaveBeenCalled();
    expect(revoked).not.toHaveBeenCalled();
  });
});

describe('moving bytes to another blob of them (story E3-23)', () => {
  it('moves an entry to a blob of the same size, as checked as it says, and revokes the old URL', async () => {
    const data = new ResourceData();
    const image = file(5);
    const { revoked } = urls();
    // A package's resource, as a slice of the opened file, unchecked.
    const opened = new Blob([new Uint8Array(8), bytesOf(5), new Uint8Array(8)]).slice(8, 72, 'image/png');
    data.put(image.sha256, opened);
    const url = data.url(image.sha256)!;
    const changes: ResourceDataChange[] = [];
    data.subscribe((change) => changes.push(change));
    changes.length = 0;
    // To the blob store's copy, checked.
    const stored = new Blob([bytesOf(5)], { type: 'image/png' });
    expect(data.rebase(image.sha256, stored, true)).toBe(true);
    expect(data.blob(image.sha256)).toBe(stored);
    expect(data.checked(image.sha256)).toBe(true);
    expect(revoked).toHaveBeenCalledWith(url);
    expect(changes).toEqual([{ added: [], removed: [], replaced: [image.sha256] }]);
    // To the same resource in a file saved since, unchecked until it is checked again.
    const saved = new Blob([bytesOf(5)], { type: 'image/png' });
    expect(data.rebase(image.sha256, saved, false)).toBe(true);
    expect(data.checked(image.sha256)).toBe(false);
    expect(await data.check(image.sha256)).toBe(true);
    expect(new Uint8Array(await data.blob(image.sha256)!.arrayBuffer())).toEqual(bytesOf(5));
  });

  it('leaves an entry of text, of another size, the same blob, or a hash it lacks as it is', () => {
    const data = new ResourceData();
    const image = file(6);
    const blob = new Blob([bytesOf(6)], { type: 'image/png' });
    expect(data.rebase(image.sha256, blob, true)).toBe(false);
    expect(data.has(image.sha256)).toBe(false);
    data.put(image.sha256, blob, true);
    expect(data.rebase(image.sha256, blob, false)).toBe(false);
    expect(data.rebase(image.sha256, new Blob([bytesOf(6, 10)]), true)).toBe(false);
    expect(data.blob(image.sha256)).toBe(blob);
    expect(data.checked(image.sha256)).toBe(true);
    const text = file(7);
    data.putText(text.sha256, `data:image/png;base64,${text.dataBase64}`, text.mediaType);
    expect(data.rebase(text.sha256, new Blob([bytesOf(7)]), true)).toBe(false);
    expect(data.rawText(text.sha256)).toBe(`data:image/png;base64,${text.dataBase64}`);
  });
});

describe('a slice of an opened file (story E3-23)', () => {
  it("reads a slice of an opened file as every browser refuses a changed one, Firefox's AbortError as NotReadableError", async () => {
    // Firefox rejects every failed read of a Blob with AbortError, where Chromium says NotReadableError.
    class AbortedSlice extends Blob {
      override arrayBuffer(): Promise<ArrayBuffer> {
        return Promise.reject(new DOMException('The operation was aborted. ', 'AbortError'));
      }
    }
    const data = new ResourceData();
    const [image, held] = [file(24), file(25)];
    data.put(image.sha256, new AbortedSlice([bytesOf(24)], { type: 'image/png' }), false, true);
    const failure = (promise: Promise<unknown>) =>
      promise.then(
        () => 'read',
        (error: unknown) => (error as Error).name,
      );
    expect(await failure(data.check(image.sha256))).toBe('NotReadableError');
    expect(await failure(data.bytes(image.sha256))).toBe('NotReadableError');
    expect(await failure(data.text(image.sha256))).toBe('NotReadableError');
    // A blob of the page's own, which is no slice of a file, keeps its error as it is.
    data.put(held.sha256, new AbortedSlice([bytesOf(25)], { type: 'image/png' }));
    expect(await failure(data.bytes(held.sha256))).toBe('AbortError');
    expect(await failure(data.text(held.sha256))).toBe('AbortError');
    expect(fileReadError(new DOMException('x', 'NotFoundError'))).toBeInstanceOf(DOMException);
    expect((fileReadError(new DOMException('x', 'NotFoundError')) as DOMException).name).toBe('NotFoundError');
  });

  it('gives way to the bytes a check reads, put or moved as one, and a blob of bytes stays itself', async () => {
    const data = new ResourceData();
    const [image, moved, plain, bad] = [file(20), file(21), file(22), file(23)];
    const sliceOf = (bytes: Uint8Array) =>
      new Blob([new Uint8Array(8), bytes as Uint8Array<ArrayBuffer>, new Uint8Array(8)]).slice(
        8,
        8 + bytes.length,
        'image/png',
      );
    const slice = sliceOf(bytesOf(20));
    data.put(image.sha256, slice, false, true);
    const url = data.url(image.sha256)!;
    const { revoked } = urls();
    const changes: ResourceDataChange[] = [];
    data.subscribe((change) => changes.push(change));
    changes.length = 0;
    expect(await data.check(image.sha256)).toBe(true);
    const own = data.blob(image.sha256)!;
    expect(own).not.toBe(slice);
    expect(own.type).toBe('image/png');
    expect(new Uint8Array(await own.arrayBuffer())).toEqual(bytesOf(20));
    expect(data.checked(image.sha256)).toBe(true);
    // The canvas loads the new blob: the old URL goes, and the hash is replaced.
    expect(revoked).toHaveBeenCalledWith(url);
    expect(changes).toEqual([{ added: [], removed: [], replaced: [image.sha256] }]);
    // Checked once: a second check keeps the blob.
    expect(await data.check(image.sha256)).toBe(true);
    expect(data.blob(image.sha256)).toBe(own);
    // Moved to the same resource in a file saved since, as a slice of it.
    data.put(moved.sha256, new Blob([bytesOf(21)], { type: 'image/png' }), true);
    const saved = sliceOf(bytesOf(21));
    expect(data.rebase(moved.sha256, saved, false, true)).toBe(true);
    expect(await data.check(moved.sha256)).toBe(true);
    expect(data.blob(moved.sha256)).not.toBe(saved);
    // A blob that is no slice of a file stays itself.
    const blob = new Blob([bytesOf(22)], { type: 'image/png' });
    data.put(plain.sha256, blob);
    expect(await data.check(plain.sha256)).toBe(true);
    expect(data.blob(plain.sha256)).toBe(blob);
    // Bytes that fail their check stay the slice they were, checked as failing.
    const wrong = sliceOf(bytesOf(99));
    data.put(bad.sha256, wrong, false, true);
    expect(await data.check(bad.sha256)).toBe(false);
    expect(data.blob(bad.sha256)).toBe(wrong);
  });

  it('keeps an entry put meanwhile, rather than the bytes a check read of the slice before', async () => {
    const data = new ResourceData();
    const image = file(24);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const bytes = bytesOf(24);
    // A slice whose read waits, as a large file's does, while the blob store's copy comes in.
    const slow = new Blob([bytes], { type: 'image/png' });
    vi.spyOn(slow, 'arrayBuffer').mockImplementation(async () => {
      await gate;
      return bytes.slice().buffer;
    });
    data.put(image.sha256, slow, false, true);
    const checking = data.check(image.sha256);
    const stored = new Blob([bytes], { type: 'image/png' });
    expect(data.rebase(image.sha256, stored, true)).toBe(true);
    release();
    expect(await checking).toBe(true);
    expect(data.blob(image.sha256)).toBe(stored);
  });
});

describe('the hashes the index keeps', () => {
  it('keeps what the list names, what was put since the list before, and what a write pins until it ends', () => {
    const data = new ResourceData();
    const [a, b, c] = [file(10), file(11), file(12)];
    for (const item of [a, b, c]) adoptResource(item, data);
    // Put since the last list: each survives the next list once, as bytes put for a document no list names yet.
    expect(data.retain([a.sha256])).toEqual([]);
    const release = data.pin([b.sha256]);
    expect(data.retain([a.sha256])).toEqual([c.sha256]);
    expect(data.hashes().sort()).toEqual([a.sha256, b.sha256].sort());
    // A pin released after a list that does not name its hash lets it go.
    release();
    expect(data.hashes()).toEqual([a.sha256]);
    release();
    // A pin of a hash the list names keeps it after the release.
    const again = data.pin([a.sha256, a.sha256]);
    again();
    expect(data.hashes()).toEqual([a.sha256]);
  });

  it('keeps a hash two writes pin until both end', () => {
    const data = new ResourceData();
    const image = file(13);
    adoptResource(image, data);
    data.retain([]);
    const first = data.pin([image.sha256]);
    const second = data.pin([image.sha256]);
    data.retain([]);
    first();
    expect(data.has(image.sha256)).toBe(true);
    second();
    expect(data.has(image.sha256)).toBe(false);
  });

  it('tells a listener the hashes it holds, then each it adds, replaces and lets go', async () => {
    const data = new ResourceData();
    const [a, b] = [file(14), file(15)];
    adoptResource(a, data);
    const changes: ResourceDataChange[] = [];
    const stop = data.subscribe((change) => changes.push(change));
    adoptResource(b, data);
    await data.check(b.sha256);
    data.put(a.sha256, new Blob([bytesOf(14)]), true);
    data.retain([]);
    data.retain([]);
    stop();
    adoptResource(a, data);
    expect(changes).toEqual([
      { added: [a.sha256], removed: [] },
      { added: [b.sha256], removed: [] },
      { added: [], removed: [], replaced: [a.sha256] },
      { added: [], removed: [a.sha256, b.sha256] },
    ]);
  });
});

describe('what puts bytes into the index and reads them out', () => {
  it('moves the bytes a resource carries into the index, and leaves a resource without bytes as it is', async () => {
    const data = new ResourceData();
    const image = file(16);
    const adopted = adoptResource(image, data);
    expect(adopted).toEqual({ sha256: image.sha256, name: image.name, mediaType: 'image/png', byteLength: 64 });
    expect(adoptResource(adopted, data)).toBe(adopted);
    const document = { resources: [image, adopted] };
    const moved = adoptDocument(document, data);
    expect(moved.resources).toEqual([adopted, adopted]);
    expect(adoptDocument(moved, data)).toBe(moved);
    expect(await resourceTexts([adopted, adopted, { sha256: '0'.repeat(64) }], data)).toEqual(
      new Map([[image.sha256, image.dataBase64]]),
    );
    // The bytes a resource carries are read before the index's.
    expect(await resourceBytes(adopted, data)).toEqual(bytesOf(16));
    expect(await resourceBytes({ ...adopted, dataBase64: base64(bytesOf(17)) }, data)).toEqual(bytesOf(17));
  });

  it("keeps the text a file's reader gives for each resource of the document, of its media type", async () => {
    const data = new ResourceData();
    const font = file(18, 'font/ttf');
    const { dataBase64, ...metadata } = font;
    adoptTexts(
      { resources: [metadata] },
      new Map([
        [font.sha256, dataBase64],
        ['other', 'AAAA'],
      ]),
      data,
    );
    expect(data.hashes()).toEqual([font.sha256]);
    expect(data.blob(font.sha256)?.type).toBe('font/ttf');
  });
});
