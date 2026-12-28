// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import {
  checkFiles,
  checkStoredEntries,
  committedFile,
  corpusNames,
  readCommittedCorpus,
  type CommittedCorpus,
} from '../../../../tools/convert-v5-corpus/check.js';
import { parseDocument, storedDocuments } from '../../src/formats/files.js';
import type { StoredDocumentCodec } from '../../src/persistence/database.js';
import { documentTexts, toThermalDocument } from '../../src/engine/sdk-document.js';
import { emptyCarry, moduleCarry } from '../../src/core/v5-carry.js';
import { isPainted } from '../../src/core/v5-paint.js';
import * as studioNode from '@makersbrain/studio-sdk/node';

/**
 * `npm run check:v5-corpus` in the form story E3-07 gives it: today's editor must open, save and print every corpus
 * file mb-studio-sdk has committed at `.github/studio-sdk-ref` byte for byte. It reads the corpus from the sibling
 * checkout, as the check does.
 */
const committed = readCommittedCorpus();
/** The committed corpus with `name` changed by `edit`, which must change exactly one byte. */
function withOneByte(name: string, edit: (text: string) => string): CommittedCorpus {
  const before = committed.files.get(name)!;
  const after = edit(before);
  expect(after.length).toBe(before.length);
  expect([...after].filter((character, index) => character !== before[index])).toHaveLength(1);
  return { ...committed, files: new Map(committed.files).set(name, after) };
}
/** Replaces the first digit after `"<key>": ` with the next digit. */
const nextDigit = (key: string) => (text: string) =>
  text.replace(new RegExp(`("${key}": )(\\d)`), (_, prefix: string, digit: string) => prefix + ((+digit + 1) % 10));

describe('the v5 corpus check', () => {
  it('passes on the committed corpus', async () => {
    expect(committed.files.size).toBe(54);
    expect(await checkFiles(committed)).toEqual([]);
  });

  it('fails when one byte of a v5 file changes', async () => {
    // A byte the editor writes differently: a tab for the first space of the indentation.
    expect(await checkFiles(withOneByte('common.mbs.json', (text) => text.replace('\n  "', '\n\t "')))).toEqual([
      'common.mbs.json: the editor no longer saves it byte for byte',
    ]);
    // A value the editor reads and writes back: the label it prints is no longer the one recorded.
    expect(await checkFiles(withOneByte('groups.mbs.json', nextDigit('x')))).toEqual([
      'groups.thermal-input.json: the editor no longer prints it byte for byte',
    ]);
    // A known file, which the editor did not write, must stay the copy in this repository.
    expect(await checkFiles(withOneByte('product-label.mbs.json', nextDigit('dpi')))).toContainEqual(
      `product-label: tests/fixtures/product-label.mbs.json differs from product-label.mbs.json in ${committed.source}`,
    );
  });

  it('fails when one byte of a thermal input changes', async () => {
    expect(await checkFiles(withOneByte('text.thermal-input.json', nextDigit('width')))).toEqual([
      'text.thermal-input.json: the editor no longer prints it byte for byte',
    ]);
  });

  it('no longer compares the in-memory model the corpus recorded with today’s', async () => {
    expect(await checkFiles(withOneByte('common.editor.json', nextDigit('x')))).toEqual([]);
  });
});

/**
 * Each <name>.editor.json is what a build before E3-07 stored in IndexedDB for that file. The browser converts such
 * an entry when it reads it; E3-08 to E3-15 change the model and the writer, and an entry nobody has read yet must
 * still become the file it was (`checkStoredEntries`).
 */
describe('entries stored before E3-07', () => {
  it('convert to the committed v5 files', () => {
    expect(checkStoredEntries(committed)).toEqual([]);
  });

  it('fail when the conversion loses a field, as converting with a renamed model field would', () => {
    // E3-08 renamed `value` to `data`: a conversion that no longer read the stored `value` (`readStoredEntry`,
    // formats/stored-model.ts)
    // would drop the value of every code element.
    const renamed: StoredDocumentCodec = {
      ...storedDocuments,
      decode(value) {
        const model = structuredClone(value) as { elements: Record<string, unknown>[] };
        for (const element of model.elements)
          if (element.type === 'qr' || element.type === 'barcode') delete element.value;
        return storedDocuments.decode(model);
      },
    };
    const problems = checkStoredEntries(committed, renamed);
    expect(problems).toContain(
      'elements.editor.json: stored before E3-07, it converts to other bytes than elements.mbs.json',
    );
    expect(problems).toContainEqual(expect.stringMatching(/^product-label\.editor\.json: .* at elements\[3\]\.data$/));
  });

  it('fail when one byte of what was stored changes', () => {
    expect(checkStoredEntries(withOneByte('common.editor.json', nextDigit('x')))).toEqual([
      'common.editor.json: stored before E3-07, it converts to other bytes than common.mbs.json',
    ]);
    expect(checkStoredEntries(withOneByte('example-label.editor.json', nextDigit('x')))).toEqual([
      expect.stringMatching(
        /^example-label\.editor\.json: stored before E3-07, it converts to a file that differs from example-label\.mbs\.json at /,
      ),
    ]);
  });
});

/**
 * The printer module gets `toThermalDocument(document, moduleCarry())` (engine/printer-sdk-adapter.ts), not the
 * document's carry, while `checkFiles` compares the thermal input written with the carry the open filled. The
 * module reads only the `makersbrain.render:*` extensions, so the two may differ only where the carry writes and
 * the module does not read: the editor state, and the media's `orientation`, which the module does not read either.
 *
 * Since story E3-11 the carry also holds the paint a file wrote in a form v6 does not keep, and the module gets the
 * form the model writes: a colour as hex, a filled native shape's colour when it is black, and no outline width where
 * the outline has no colour and the shape is filled, which the module draws without one. Those are compared as
 * the module prints them, and the drawings of shapes and paths, whose SVG writes the colours, by the raster the
 * module prints from either input.
 *
 * Since story E3-52 the model holds a line the SDK drew along its box's diagonal as that diagonal, in a box of no
 * height (`core/v5-line.ts`), and the carry keeps the file's box: the module gets the model's box, which prints the
 * same place with other dots, the `v6` raster of the converter's thermal record for the file.
 */
describe('the thermal input the printer module receives', () => {
  it('differs from the one the corpus check compares only in the editor state, orientation, resource ids, paint the module prints the same and the box of a line the SDK drew along its diagonal', async () => {
    // The module input names each resource by an id of its hash, once per hash (story E3-13): resources are compared
    // by hash, as the module reads them.
    const outsideTheCarry = (value: ReturnType<typeof toThermalDocument>) => {
      const copy = structuredClone(value) as unknown as {
        media: Record<string, unknown>;
        extensions: Record<string, unknown>;
        resources: { id: string; sha256: string }[];
        elements: ({
          resource?: string;
          fontResource?: string | null;
          runs?: { fontResource?: string | null }[];
        } & Record<string, unknown>)[];
      };
      delete copy.media.orientation;
      delete copy.extensions['makersbrain.editor:state'];
      const hashOf = new Map(copy.resources.map(({ id, sha256 }) => [id, sha256]));
      const byHash = new Map(copy.resources.map((resource) => [resource.sha256, { ...resource, id: resource.sha256 }]));
      copy.resources = [...byHash.values()].sort((a, b) => a.sha256.localeCompare(b.sha256));
      const named = <T extends { resource?: string; fontResource?: string | null }>(item: T): T => ({
        ...item,
        ...(item.resource ? { resource: hashOf.get(item.resource) ?? item.resource } : {}),
        ...(item.fontResource ? { fontResource: hashOf.get(item.fontResource) ?? item.fontResource } : {}),
      });
      copy.elements = copy.elements.map((element) => ({
        ...named(printed(element)),
        ...(element.runs ? { runs: element.runs.map(named) } : {}),
      }));
      // A drawing of a shape or path, compared by the raster below: its resource by the element it draws.
      copy.resources = copy.resources.filter(({ sha256 }) => !drawn.has(sha256));
      copy.elements = copy.elements.map((element) =>
        element.resource && drawn.has(element.resource)
          ? { ...element, resource: `drawing of ${drawn.get(element.resource)}` }
          : element,
      );
      return copy;
    };
    /** A native shape's fields as the module prints them (story E3-11). */
    const printed = <T extends Record<string, unknown>>(element: T): T => {
      if (!nativeShapes.has(element.type as string) || element.fill !== true) return element;
      const { strokeWidth, ...rest } = element;
      return {
        ...rest,
        fillColor: element.fillColor ?? '#000000',
        ...(element.strokeColor !== undefined ? { strokeWidth } : {}),
      } as unknown as T;
    };
    const nativeShapes = new Set(['rectangle', 'ellipse', 'line', 'triangle']);
    let drawn = new Map<string, string>();
    /** The hashes of the drawings of the shapes and paths in `value`, each with the id of the element it draws. */
    const drawingsOf = (value: ReturnType<typeof toThermalDocument>, painted: Set<string>) => {
      const hashOf = new Map(value.resources.map(({ id, sha256 }) => [id, sha256]));
      return new Map<string, string>(
        value.elements
          .filter((element) => painted.has(String(element.id)) && element.type === 'svg')
          .map((element) => [hashOf.get((element as { resource: string }).resource)!, String(element.id)]),
      );
    };
    // The raster of one page, or the module's refusal: a label too large to render (the crop corpus file) is refused
    // for both inputs alike.
    /** The raster of one page as the converter's thermal records hold it (`tools/convert-v5/tests/support`). */
    const raster = (value: ReturnType<typeof toThermalDocument>) => {
      const { width, height, pixels } = studioNode.renderMonoPage(JSON.stringify(value));
      const black = Array.from(pixels).reduce((sum, byte) => {
        let bits = 0;
        for (let bit = byte; bit; bit >>= 1) bits += bit & 1;
        return sum + bits;
      }, 0);
      return { black, height, sha256: createHash('sha256').update(pixels).digest('hex'), width };
    };
    let lines = 0;
    const page = (value: ReturnType<typeof toThermalDocument>) => {
      try {
        const { width, height, pixels } = studioNode.renderMonoPage(JSON.stringify(value));
        return { width, height, pixels: Buffer.from(pixels).toString('base64') };
      } catch (error) {
        return { refused: (error as { message?: string }).message ?? String(error) };
      }
    };
    for (const name of corpusNames(committed)) {
      const carry = emptyCarry();
      const document = parseDocument(committed.files.get(`${name}.mbs.json`)!, carry);
      // A carry with an entry for every element, as E3-08 to E3-13 fill it.
      for (const element of document.elements)
        carry.elements[element.id] = {
          ...carry.elements[element.id],
          exact: { marker: { value: undefined, exact: 'carry-sentinel' } },
        };
      const data = await documentTexts(document);
      const checked = toThermalDocument(document, carry, data);
      const received = toThermalDocument(document, moduleCarry(), data);
      // The module gets the model's box of each line the SDK drew along its box's diagonal, the saved file the file's.
      const read = structuredClone(checked);
      for (const line of document.elements.filter((element) => carry.elements[element.id]?.lineBox)) {
        const inDocument = (value: typeof checked) => value.elements.find((element) => element.id === line.id)!;
        const { x, y, width, height, rotation } = line.transform;
        expect(inDocument(received).transform, name).toEqual({ x, y, width, height, rotationMillidegrees: rotation });
        const file = carry.elements[line.id].lineBox!.exact;
        expect(inDocument(checked).transform, name).toEqual({
          ...file,
          rotation: undefined,
          rotationMillidegrees: file.rotation,
        });
        inDocument(read).transform = structuredClone(inDocument(received).transform);
      }
      if (document.elements.length) expect(JSON.stringify(checked), name).toContain('carry-sentinel');
      expect(JSON.stringify(received), name).not.toContain('carry-sentinel');
      const painted = new Set(document.elements.filter(isPainted).map((element) => element.id));
      drawn = new Map([...drawingsOf(checked, painted), ...drawingsOf(received, painted)]);
      expect(outsideTheCarry(received), name).toEqual(outsideTheCarry(read));
      const printedPage = page(received);
      const record = JSON.parse(committedFile(`tools/convert-v5/fixtures/expected/${name}.thermal.json`)) as {
        v6?: Record<string, unknown> & { reason: string };
      };
      if (record.v6?.reason.startsWith('E3-52: ')) {
        const { reason: _reason, dither: _dither, ...v6 } = record.v6;
        expect(raster(received), name).toEqual(v6);
        expect(printedPage, name).not.toEqual(page(checked));
        lines += 1;
      } else expect(printedPage, name).toEqual(page(checked));
      // Every file that draws a shape or path is compared by its raster.
      if ('refused' in printedPage) expect(drawn.size, name).toBe(0);
    }
    expect(lines).toBe(3);
  });
});

describe('a line the SDK drew along its box’s diagonal (story E3-52)', () => {
  it('is in the model where the converter puts it, every other line too', () => {
    let native = 0;
    let lines = 0;
    for (const name of corpusNames(committed)) {
      const carry = emptyCarry();
      const document = parseDocument(committed.files.get(`${name}.mbs.json`)!, carry);
      const golden = JSON.parse(committedFile(`tools/convert-v5/fixtures/expected/${name}.mbs.json`)) as {
        pages: { elements: { id: string; transform: unknown }[] }[];
      };
      for (const line of document.elements.filter((element) => element.type === 'line')) {
        const converted = golden.pages[0].elements.find((element) => element.id === line.id);
        expect(converted?.transform, `${name} ${line.id}`).toEqual(line.transform);
        if (carry.elements[line.id]?.lineBox) native += 1;
        lines += 1;
      }
    }
    // colours, common (two), elements and media-continuous-fit; and the four drawn lines of shapes-drawn.
    expect([native, lines]).toEqual([5, 9]);
  });
});
