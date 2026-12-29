// SPDX-License-Identifier: AGPL-3.0-or-later
import * as printerNode from '@makersbrain/printer-sdk/node';
import * as studioNode from '@makersbrain/studio-sdk/node';
import { describe, expect, it } from 'vitest';
import { cutName, toV6Document } from '../src/core/v6-document.js';
import { combinedDocument, engineDocument, outputProfile, sheetProfile } from '../src/engine/engine-document.js';
import { createPrinterSdk, type PrinterSdkWasm, type StudioSdkWasm } from '../src/engine/printer-sdk-adapter.js';
import { StudioSdkError } from '../src/engine/studio-errors.js';
import type { StudioDocument } from '../src/model/generated.js';
import {
  BITMAP_FONT,
  activePage,
  defaultDocument,
  type LabelDocument,
  type LabelElement,
  type TextElement,
} from '../src/model/model.js';
import { studioMethods } from './helpers/studio-methods.js';

/**
 * Story E3-21: the one step from the editor's model to a document v6 accepts (`toV6Document`), which the outputs send
 * to the engine (`engineDocument`) and E3-23's writer writes; the documents the batch and sheet outputs combine; and
 * the message of a valid design the engine cannot draw yet (`render.unsupported`, task 7).
 */
const studio = studioNode as unknown as StudioSdkWasm;
const printers = printerNode as unknown as PrinterSdkWasm;
const validate = studioMethods(studio).engine.validate;
const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
/** A name of 300 code points, outside the Basic Multilingual Plane, as 600 UTF-16 code units. */
const LONG = '\u{1D400}'.repeat(300);
const SHA = 'ab'.repeat(32);
const common = (id: string) => ({ id, name: id, visible: true, locked: false });
const box = { x: 1_000, y: 1_000, width: 10_000, height: 5_000, rotation: 0 };

/** A text frame showing story `story`, with the built-in face. */
function textFrame(id: string, story: string, extra: Partial<TextElement> = {}): TextElement {
  return {
    ...common(id),
    type: 'text',
    story,
    overflow: 'word-wrap',
    verticalAlign: 'top',
    transform: { ...box, width: 30_000 },
    ...extra,
  };
}

/** A design holding each value of story E3-15's review that v6 refuses, with what else the model always holds. */
function refusedValues(): LabelDocument {
  const document = defaultDocument();
  document.title = LONG;
  const page = activePage(document);
  page.name = LONG;
  page.zones = [{ id: 'zone', name: LONG, bounds: { x: 0, y: 0, width: 20_000, height: 20_000 } }];
  page.elements = [
    { ...common('rect'), name: LONG, type: 'rectangle', transform: box, constraints: { zone: 'gone' } },
    { ...common('kept-zone'), type: 'ellipse', transform: box, constraints: { zone: 'zone', preserveAspect: true } },
    { ...common('empty'), type: 'group', transform: box, children: [] },
    { ...common('outer'), type: 'group', transform: box, children: ['inner', 'kept'] },
    { ...common('inner'), type: 'group', transform: box, children: [] },
    { ...common('kept'), type: 'rectangle', transform: box },
    // A group whose only child is an empty group, before it: it is left empty once that one goes.
    { ...common('shell'), type: 'group', transform: box, children: ['hollow'] },
    { ...common('hollow'), type: 'group', transform: box, children: [] },
    textFrame('text', 'story', { path: { element: 'gone' } as TextElement['path'] }),
    {
      ...common('image'),
      type: 'image',
      resource: SHA,
      fit: 'contain',
      transform: box,
      crop: { x: -100, y: 1_200, width: 1_300, height: 0 },
    },
  ] as LabelElement[];
  document.stories = [{ id: 'story', text: 'Hello', defaults: { font: BITMAP_FONT.id, size: 3_000 } }];
  document.fonts = [BITMAP_FONT];
  document.resources = [{ sha256: SHA, name: LONG, mediaType: 'image/png', byteLength: 67 }];
  document.lineBoxes = { kept: { line: { type: 'line', transform: box } as never, box } };
  return document;
}

describe('toV6Document (story E3-21)', () => {
  it('gives each value of the review the form v6 accepts, which the engine validates', async () => {
    const document = refusedValues();
    const before = structuredClone(document);
    const v6 = toV6Document(document);
    // The document given is not changed.
    expect(document).toEqual(before);
    // The line boxes of a v5 file, which v6 has no place for.
    expect(v6).not.toHaveProperty('lineBoxes');
    // Names cut to 256 code points: the title, the page's, a zone's, an element's and a resource's.
    const cut = '\u{1D400}'.repeat(256);
    expect([...v6.title]).toHaveLength(256);
    expect(v6.title).toBe(cut);
    expect(v6.pages[0].name).toBe(cut);
    expect(v6.pages[0].zones![0].name).toBe(cut);
    expect(v6.resources[0].name).toBe(cut);
    const elements = new Map(v6.pages[0].elements.map((element) => [element.id, element]));
    expect(elements.get('rect')!.name).toBe(cut);
    // A group without children (`empty`, `inner`, `hollow`) goes, out of the page and of its parent's children, and
    // so does a group whose children all go (`shell`).
    expect([...elements.keys()]).toEqual(['rect', 'kept-zone', 'outer', 'kept', 'text', 'image']);
    expect(elements.get('outer')).toMatchObject({ children: ['kept'] });
    // A zone and a text path that name nothing on the page; a zone the page has stays.
    expect(elements.get('rect')).not.toHaveProperty('constraints');
    expect(elements.get('kept-zone')).toMatchObject({ constraints: { zone: 'zone', preserveAspect: true } });
    expect(elements.get('text')).not.toHaveProperty('path');
    // A crop clamped as the converter clamps it.
    expect(elements.get('image')).toMatchObject({ crop: { x: 0, y: 1_000, width: 1_000, height: 1 } });
    // What the model always holds stays: the names, visibility and lock, the frame's alignment, the image's fit.
    expect(elements.get('kept')).toMatchObject({ name: 'kept', visible: true, locked: false });
    expect(elements.get('text')).toMatchObject({ verticalAlign: 'top' });
    expect(elements.get('image')).toMatchObject({ fit: 'contain' });

    expect(await validate(encode(document), { container: 'package' })).toMatchObject({ valid: false });
    expect(await validate(encode(v6), { container: 'package' })).toMatchObject({ valid: true });
  });

  it('gives a design v6 already accepts back with the same values', () => {
    const document = defaultDocument();
    activePage(document).elements = [{ ...common('kept'), type: 'rectangle', transform: box }];
    expect(toV6Document(document)).toEqual(document);
  });

  it('cuts by code points, never inside a pair of UTF-16 code units', () => {
    expect(cutName('a'.repeat(256))).toBe('a'.repeat(256));
    expect(cutName(`${'a'.repeat(255)}\u{1D400}b`)).toBe(`${'a'.repeat(255)}\u{1D400}`);
  });
});

describe('engineDocument (story E3-21)', () => {
  it("prints with the dither of the label's image, and carries each resource's bytes as the module reads them", () => {
    const document = refusedValues();
    activePage(document).elements = activePage(document).elements.map((element) =>
      element.type === 'image' ? { ...element, rasterHint: { dither: 'floyd-steinberg', threshold: 100 } } : element,
    );
    const sent = engineDocument(document, (resource) => (resource.sha256 === SHA ? 'AAAA' : undefined));
    expect(sent.outputs[0].raster).toEqual({ dither: 'floyd-steinberg', threshold: 100 });
    expect(sent.resources).toEqual([expect.objectContaining({ sha256: SHA, dataBase64: 'AAAA' })]);
    // The label's own raster stays the model's.
    expect(document.outputs[0].raster).toEqual({ dither: 'auto', threshold: 128 });
  });

  it('prints through the default profile when it is thermal, else the first thermal one, else the default', () => {
    const document = defaultDocument();
    const thermal = document.outputs[0];
    const pdf = { id: 'pdf', name: 'PDF', kind: 'pdf' as const, colour: { space: 'srgb' as const } };
    expect(outputProfile({ outputs: [pdf, thermal], defaultOutput: 'pdf' })).toBe(thermal);
    expect(outputProfile({ outputs: [pdf], defaultOutput: 'pdf' })).toBe(pdf);
    expect(outputProfile(document)).toBe(thermal);
  });
});

describe('combinedDocument and sheetProfile (story E3-21)', () => {
  it('holds each document as pages of one, every id renamed, each resource once', async () => {
    const first = refusedValues();
    const second = refusedValues();
    second.title = 'second';
    const sent = [first, second].map((document) => engineDocument(document, () => ''));
    const combined = combinedDocument(sent);
    expect(combined.pages.map((page) => page.id)).toEqual(['p0', 'p1']);
    expect(combined.pages[1].elements.map((element) => element.id)).toEqual([
      'd1e0',
      'd1e1',
      'd1e2',
      'd1e3',
      'd1e4',
      'd1e5',
    ]);
    expect(combined.pages[1].elements.find((element) => element.type === 'group')).toMatchObject({
      children: ['d1e3'],
    });
    expect(combined.pages[1].elements.find((element) => element.type === 'text')).toMatchObject({ story: 'd1s0' });
    expect(combined.stories!.map((story) => [story.id, story.defaults.font])).toEqual([
      ['d0s0', 'd0f0'],
      ['d1s0', 'd1f0'],
    ]);
    expect(combined.resources).toHaveLength(1);
    expect(combined.title).toBe(sent[0].title);
    expect(combined.pages[1].zones!.map((zone) => zone.id)).toEqual(['d1z0']);
    expect(combined.pages[1].elements[1]).toMatchObject({ constraints: { zone: 'd1z0' } });
    const { resources, ...rest } = combined;
    const stored = { ...rest, resources: resources!.map(({ dataBase64: _data, ...resource }) => resource) };
    expect(await validate(encode(stored), { container: 'package' })).toMatchObject({ valid: true });
  });

  /**
   * A label naming every kind of id `combinedDocument` renames: a text on a path, a path of outlined text in a font, a
   * story whose run names another font, a zone cloned from another, and an element constrained to the clone.
   */
  function references(): LabelDocument {
    const document = defaultDocument();
    const page = activePage(document);
    page.zones = [
      { id: 'top', name: 'Top', bounds: { x: 0, y: 0, width: 20_000, height: 10_000 } },
      { id: 'copy', name: 'Copy', bounds: { x: 0, y: 10_000, width: 20_000, height: 10_000 }, cloneOf: 'top' },
    ];
    page.elements = [
      {
        ...common('curve'),
        type: 'path',
        transform: box,
        commands: [
          { kind: 'M', values: [0, 0] },
          { kind: 'L', values: [1, 1] },
        ],
        stroke: { paint: { type: 'solid', color: '#000000' }, width: 300 },
      },
      textFrame('along', 'story', { path: { element: 'curve' } as TextElement['path'] }),
      {
        ...common('outline'),
        type: 'path',
        transform: box,
        commands: [
          { kind: 'M', values: [0, 0] },
          { kind: 'L', values: [1, 0] },
        ],
        fill: { type: 'solid', color: '#000000' },
        outlinedText: { text: 'Hi', font: 'serif' },
        constraints: { zone: 'copy' },
      },
    ] as LabelElement[];
    document.stories = [
      {
        id: 'story',
        text: 'Hello',
        defaults: { font: BITMAP_FONT.id, size: 3_000 },
        runs: [{ text: 'He' }, { text: 'llo', font: 'serif' }],
      },
    ];
    document.fonts = [
      BITMAP_FONT,
      { id: 'serif', family: 'Serif', weight: 400, style: 'normal', source: { resource: SHA } },
    ];
    document.resources = [{ sha256: SHA, name: 'serif.ttf', mediaType: 'font/ttf', byteLength: 100 }];
    return document;
  }

  it('renames the ids a text path, outlined text, a run and a cloned zone name, in each document its own', async () => {
    const sent = [references(), references()].map((document) => engineDocument(document, () => ''));
    const combined = combinedDocument(sent);
    for (const [index, page] of combined.pages.entries()) {
      const d = `d${index}`;
      expect(page.zones).toEqual([
        expect.objectContaining({ id: `${d}z0` }),
        expect.objectContaining({ id: `${d}z1`, cloneOf: `${d}z0` }),
      ]);
      expect(page.elements.map((element) => element.id)).toEqual([`${d}e0`, `${d}e1`, `${d}e2`]);
      expect(page.elements[1]).toMatchObject({ story: `${d}s0`, path: { element: `${d}e0` } });
      expect(page.elements[2]).toMatchObject({
        outlinedText: { text: 'Hi', font: `${d}f1` },
        constraints: { zone: `${d}z1` },
      });
    }
    expect(combined.fonts!.map((font) => font.id)).toEqual(['d0f0', 'd0f1', 'd1f0', 'd1f1']);
    expect(
      combined.stories!.map((story) => [story.id, story.defaults.font, story.runs!.map((run) => run.font)]),
    ).toEqual([
      ['d0s0', 'd0f0', [undefined, 'd0f1']],
      ['d1s0', 'd1f0', [undefined, 'd1f1']],
    ]);
    const { resources, ...rest } = combined;
    const stored = { ...rest, resources: resources!.map(({ dataBase64: _data, ...resource }) => resource) };
    expect(await validate(encode(stored), { container: 'package' })).toMatchObject({ valid: true });
  });

  it('builds the label-sheet profile of a v5 sheet layout under an id the document lacks', () => {
    const document = engineDocument(defaultDocument(), () => '');
    const taken = { ...document, outputs: [...document.outputs, { ...document.outputs[0], id: 'sheet' }] };
    const grid = {
      kind: 'grid' as const,
      id: 'a4',
      paperWidthUm: 210_000,
      paperHeightUm: 297_000,
      rows: 12,
      columns: 3,
      labelWidthUm: 60_000,
      labelHeightUm: 22_000,
      marginLeftUm: 10_000,
      marginTopUm: 5_500,
      gapXUm: 5_000,
      gapYUm: 2_000,
      fillOrder: 'column-major' as const,
    };
    expect(sheetProfile(taken as StudioDocument, grid, { firstSlot: 2, dpi: 300 })).toEqual({
      id: 'sheet-2',
      name: 'Sheet',
      kind: 'label-sheet',
      colour: { space: 'mono' },
      dpi: 300,
      raster: { dither: 'auto', threshold: 128 },
      imposition: {
        sheet: {
          kind: 'grid',
          paperWidth: 210_000,
          paperHeight: 297_000,
          rows: 12,
          columns: 3,
          labelWidth: 60_000,
          labelHeight: 22_000,
          marginLeft: 10_000,
          marginTop: 5_500,
          gapX: 5_000,
          gapY: 2_000,
        },
        firstSlot: 2,
        fillOrder: 'column-major',
      },
    });
  });
});

describe('a valid design the engine cannot draw yet (story E3-21, task 7)', () => {
  const MESSAGE = 'This design is valid, but part of it cannot be previewed or printed until a later update draws it.';
  /** A label whose one text is justified, which v5 cannot draw. */
  function justified(): LabelDocument {
    const document = defaultDocument();
    activePage(document).elements = [textFrame('text', 'story')];
    document.stories = [
      { id: 'story', text: 'Hello', defaults: { font: BITMAP_FONT.id, size: 3_000, align: 'justify' } },
    ];
    document.fonts = [BITMAP_FONT];
    return document;
  }

  it('is refused with render.unsupported and its message, not "The label document is invalid."', async () => {
    const sdk = createPrinterSdk(studio, printers);
    for (const call of [() => sdk.render(justified()), () => sdk.exportPng(justified())]) {
      const error = await call().catch((thrown: unknown) => thrown);
      expect(error).toBeInstanceOf(StudioSdkError);
      expect(error).toMatchObject({
        code: 'render.unsupported',
        message: MESSAGE,
        details: { field: '/pages/0/elements/0' },
      });
    }
    // The same text aligned left is drawn.
    const left = justified();
    left.stories[0].defaults.align = 'left';
    await expect(sdk.render(left)).resolves.toMatchObject({ width: 400, height: 240 });
  });
});
