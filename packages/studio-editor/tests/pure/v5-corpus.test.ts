// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import {
  checkFiles,
  checkStoredEntries,
  committedFile,
  corpusNames,
  readCommittedCorpus,
  type CommittedCorpus,
} from '../../../../tools/convert-v5-corpus/check.js';
import type { StoredDocumentCodec } from '../../src/persistence/database.js';
import { documentTexts, toThermalDocument } from '../../src/engine/sdk-document.js';
import { emptyCarry, moduleCarry } from '../../src/core/v5-carry.js';
import { isPainted } from '../../src/core/v5-paint.js';
import * as studioNode from '@makersbrain/studio-sdk/node';
import * as printerNode from '@makersbrain/printer-sdk/node';
import { createPrinterSdk, type PrinterSdkWasm, type StudioSdkWasm } from '../../src/engine/printer-sdk-adapter.js';
import { prepareDocumentForOutput } from '../../src/output/output-preparation.js';
import { activePage } from '../../src/model/model.js';
import { parseV5Document, serializeV5Document, storedV5Documents } from '../../src/formats/v5-file.js';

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
    // A known file, which the editor did not write, is still printed from the corpus; its copy in this repository is
    // the converted golden since story E3-23, which `known-files.test.ts` compares instead.
    expect(await checkFiles(withOneByte('product-label.mbs.json', nextDigit('dpi')))).toEqual([
      'product-label.thermal-input.json: the editor no longer prints it byte for byte',
    ]);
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
      ...storedV5Documents,
      decode(value) {
        const model = structuredClone(value) as { elements: Record<string, unknown>[] };
        for (const element of model.elements)
          if (element.type === 'qr' || element.type === 'barcode') delete element.value;
        return storedV5Documents.decode(model);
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
 * A v5 input for the module is written with `moduleCarry()`, not the document's carry: until story E3-21 the outputs
 * sent `toThermalDocument(document, moduleCarry())`, and since then, while the outputs send the v6 document
 * (`engineDocument`), the v5 methods left (validation, record materialization and the zone batches,
 * engine/printer-sdk-adapter.ts) and the local service (output/print/local-api.ts) still send `toSdkDocument` with it,
 * the same writer without the fitted QR codes' drawing. `checkFiles` compares the thermal input written with the carry
 * the open filled. The module reads only the `makersbrain.render:*` extensions, so the two may differ only where the
 * carry writes and the module does not read: the editor state, and the media's `orientation`, which the module does
 * not read either.
 *
 * Since story E3-11 the carry also holds the paint a file wrote in a form v6 does not keep, and the module gets the
 * form the model writes: a colour as hex, a filled native shape's colour when it is black, and no outline width where
 * the outline has no colour and the shape is filled, which the module draws without one. Those are compared as
 * the module prints them, and the drawings of shapes and paths, whose SVG writes the colours, by the raster the
 * module prints from either input.
 *
 * Since story E3-52 the model holds a line the SDK drew along its box's diagonal as that diagonal, in a box of no
 * height (`core/v5-line.ts`), and the document keeps the file's box (`lineBoxes`), which the module gets as the saved
 * file does: an unedited file prints the same either way. Once its lines are edited, such a file prints the `v6`
 * raster of the converter's thermal record for it.
 *
 * Since story E3-15 the carry also holds what v6 refuses, and the module gets the model's form: an element id v6 refuses
 * replaced (`replacementId`), a title or an element name cut at 256 characters, no group without children, which
 * prints nothing, and a derived column without the label v6 has no place for, which the module does not print. Those
 * are compared under the file's ids, with the names cut, the paint order without such groups and the fields by key.
 */
describe('the v5 input written for the module with moduleCarry()', () => {
  it('differs from the one the corpus check compares only in the editor state, orientation, resource ids and paint the module prints the same', async () => {
    // The module input names each resource by an id of its hash, once per hash (story E3-13): resources are compared
    // by hash, as the module reads them.
    const outsideTheCarry = (value: ReturnType<typeof toThermalDocument>, ids: Record<string, string>) => {
      const copy = structuredClone(value) as unknown as {
        name: string;
        fields?: { key: string; label: string }[];
        media: Record<string, unknown>;
        extensions: Record<string, unknown>;
        resources: { id: string; sha256: string }[];
        elements: ({
          id: string;
          name: string;
          zOrder: number;
          groupId: string | null;
          children?: string[];
          resource?: string;
          fontResource?: string | null;
          runs?: { fontResource?: string | null }[];
        } & Record<string, unknown>)[];
      };
      const fileId = (id: string) => (Object.hasOwn(ids, id) ? ids[id] : id);
      const cut = (text: string) => (typeof text === 'string' ? [...text].slice(0, 256).join('') : text);
      copy.name = cut(copy.name);
      if (copy.fields) copy.fields = copy.fields.map(({ key }) => ({ key, label: '' }));
      copy.elements = copy.elements
        .filter((element) => element.type !== 'group' || element.children?.length)
        .sort((a, b) => a.zOrder - b.zOrder)
        .map((element, index) => ({
          ...element,
          id: fileId(element.id),
          name: cut(element.name),
          zOrder: index,
          groupId: element.groupId === null ? null : fileId(element.groupId),
          ...(element.children ? { children: element.children.map(fileId) } : {}),
        }));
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
      const document = parseV5Document(committed.files.get(`${name}.mbs.json`)!, carry);
      // A carry with an entry for every element, as E3-08 to E3-13 fill it.
      for (const element of activePage(document).elements)
        carry.elements[element.id] = {
          ...carry.elements[element.id],
          exact: { marker: { value: undefined, exact: 'carry-sentinel' } },
        };
      const data = await documentTexts(document);
      const checked = toThermalDocument(document, carry, data);
      const received = toThermalDocument(document, moduleCarry(), data);
      if (activePage(document).elements.length) expect(JSON.stringify(checked), name).toContain('carry-sentinel');
      expect(JSON.stringify(received), name).not.toContain('carry-sentinel');
      const painted = new Set(
        activePage(document)
          .elements.filter(isPainted)
          .map((element) => element.id),
      );
      drawn = new Map([...drawingsOf(checked, painted), ...drawingsOf(received, painted)]);
      expect(outsideTheCarry(received, carry.ids ?? {}), name).toEqual(outsideTheCarry(checked, {}));
      const printedPage = page(received);
      expect(printedPage, name).toEqual(page(checked));
      // Without the file's boxes, as once every line is edited, a line prints as the converted file prints it.
      const record = JSON.parse(committedFile(`tools/convert-v5/fixtures/expected/${name}.thermal.json`)) as {
        v6?: Record<string, unknown> & { reason: string };
      };
      if (record.v6?.reason.startsWith('E3-52: ')) {
        const { lineBoxes: _boxes, ...edited } = document;
        const { reason: _reason, dither: _dither, ...v6 } = record.v6;
        const editedPage = toThermalDocument(edited, moduleCarry(), data);
        expect(raster(editedPage), name).toEqual(v6);
        expect(page(editedPage), name).not.toEqual(printedPage);
        lines += 1;
      }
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
      const document = parseV5Document(committed.files.get(`${name}.mbs.json`)!, carry);
      const golden = JSON.parse(committedFile(`tools/convert-v5/fixtures/expected/${name}.mbs.json`)) as {
        pages: { elements: { id: string; transform: unknown }[] }[];
      };
      for (const line of activePage(document).elements.filter((element) => element.type === 'line')) {
        const converted = golden.pages[0].elements.find((element) => element.id === line.id);
        expect(converted?.transform, `${name} ${line.id}`).toEqual(line.transform);
        const entry = document.lineBoxes?.[line.id];
        expect(entry, `${name} ${line.id}`).toBeDefined();
        if (!isDeepStrictEqual(entry!.box, line.transform)) native += 1;
        lines += 1;
      }
    }
    // colours, common (two), elements and media-continuous-fit; and the four drawn lines of shapes-drawn, whose boxes
    // the document keeps as they are, since an edit writes them with no height.
    expect([native, lines]).toEqual([5, 9]);
  });
});

describe('the v5 corpus measured through v6 (decision 17 of the E3 stories)', () => {
  it('gives each element the bounds v5 gave it, but a line along its box’s diagonal a dot taller', async () => {
    // The v5 measure the editor no longer calls (story E3-21b), as the module still exports it.
    const studio = studioNode as unknown as StudioSdkWasm & { measureDocument(documentJson: string): string };
    const sdk = createPrinterSdk(studio, printerNode as unknown as PrinterSdkWasm);
    type Box = { x: number; y: number; width: number; height: number };
    /** v6's bounds, in millimetres, in v5's micrometres. */
    const micrometres = ({ x, y, width, height }: Box): Box => ({
      x: Math.round(x * 1000),
      y: Math.round(y * 1000),
      width: Math.round(width * 1000),
      height: Math.round(height * 1000),
    });
    // The three lines v5 drew along their box's diagonal, which v6 draws along the same diagonal with its outline's own
    // width: as wide and placed alike, and one dot at 203 dpi taller. The fit-content roll's line is its lowest element.
    const diagonal: Record<string, string> = {
      colours: 'stroke-line',
      elements: 'line',
      'media-continuous-fit': 'fit-rule',
    };
    const lowest = new Set(['media-continuous-fit']);
    const taller: string[] = [];
    const names = corpusNames(committed);
    expect(names).toHaveLength(18);
    for (const name of names) {
      // Unprepared, as the editor measures a fit-content label to prepare it.
      const document = parseV5Document(committed.files.get(`${name}.mbs.json`)!, emptyCarry());
      const now = await sdk.measure!(document);
      const thermal = JSON.stringify(toThermalDocument(document, moduleCarry(), await documentTexts(document)));
      if (name === 'image-crop-small') {
        // v5 refuses the crop outside its image, which v6 clamps and draws.
        expect(() => studio.measureDocument(thermal)).toThrow();
        expect(now.elements).toHaveLength(1);
        continue;
      }
      const before = JSON.parse(studio.measureDocument(thermal)) as {
        contentBounds: Box;
        elements: { sourceElementId: string; bounds: Box }[];
      };
      // Element by element, in order: a file may give two elements one id, as media-rectangle's zone clone does.
      expect(
        now.elements.map((element) => element.sourceElementId),
        name,
      ).toEqual(before.elements.map((element) => element.sourceElementId));
      let grown = 0;
      before.elements.forEach((element, index) => {
        const bounds = micrometres(now.elements[index].bounds);
        if (diagonal[name] !== element.sourceElementId) {
          expect(bounds, `${name} ${element.sourceElementId}`).toEqual(element.bounds);
          return;
        }
        grown = bounds.height - element.bounds.height;
        expect({ ...bounds, height: element.bounds.height }, name).toEqual(element.bounds);
        expect([125, 126], name).toContain(grown);
        taller.push(`${name} ${element.sourceElementId} ${element.bounds.height} ${bounds.height}`);
      });
      const content = before.contentBounds;
      expect(micrometres(now.contentBounds!), name).toEqual(
        lowest.has(name) ? { ...content, height: content.height + grown } : content,
      );
    }
    expect(taller).toEqual([
      'colours stroke-line 1503 1628',
      'elements line 1503 1628',
      'media-continuous-fit fit-rule 1252 1377',
    ]);
  }, 120_000);
});

describe('a fit-content label with a line the SDK drew along its box’s diagonal (story E3-52)', () => {
  it('is measured with the line the model holds, edited or not, since the outputs send v6 (story E3-21)', async () => {
    const text = committed.files.get('media-continuous-fit.mbs.json')!;
    const document = parseV5Document(text, emptyCarry());
    expect(Object.keys(document.lineBoxes ?? {})).toHaveLength(1);
    const sdk = createPrinterSdk(studioNode as unknown as StudioSdkWasm, printerNode as unknown as PrinterSdkWasm);
    const length = async (value: typeof document) =>
      (await prepareDocumentForOutput(value, { measurer: sdk })).resolvedLengthMm;
    // The editor before E3-21 measured the unedited line in its file's box, 23.146 mm, as its Export JSON wrote. v6
    // has no place for that box (the to-v6 step leaves it out), so the label is measured with the line the model
    // holds, as the golden's v6 raster draws it: 0.125 mm longer, edited or not.
    expect(await length(document)).toBe(23.271);
    const { lineBoxes: _boxes, ...edited } = document;
    expect(await length(edited)).toBe(23.271);
  });

  it('writes the roll settings it was resolved with, on roll defaults, as one without a line does', async () => {
    const sdk = createPrinterSdk(studioNode as unknown as StudioSdkWasm, printerNode as unknown as PrinterSdkWasm);
    /** The editor state's roll settings of the file saved for output, the label on roll defaults (story E3-14). */
    const preparedSettings = async (withLines: boolean) => {
      const file = JSON.parse(committed.files.get('media-continuous-fit.mbs.json')!) as {
        elements: { id: string; type: string }[];
        extensions: Record<string, Record<string, unknown>>;
      };
      delete file.extensions['makersbrain.editor:state'].continuousSettings;
      if (!withLines) file.elements = file.elements.filter((element) => element.type !== 'line');
      const carry = emptyCarry();
      const document = parseV5Document(`${JSON.stringify(file, null, 2)}\n`, carry);
      expect(activePage(document).elements.some((element) => element.type === 'line')).toBe(withLines);
      const prepared = await prepareDocumentForOutput(document, { measurer: sdk, materializer: sdk });
      const saved = JSON.parse(await serializeV5Document(prepared.document, carry)) as typeof file;
      return saved.extensions['makersbrain.editor:state'].continuousSettings;
    };
    // The document the writer puts its lines in keeps the stamp of the resolved copy (`writtenLines`), so the label
    // is written as resolved, with its settings, rather than as an unresolved one on roll defaults, which leaves them
    // out.
    const withLines = await preparedSettings(true);
    expect(withLines).toBeDefined();
    expect(withLines).toEqual(await preparedSettings(false));
  });
});
