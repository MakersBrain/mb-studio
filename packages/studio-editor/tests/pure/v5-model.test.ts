// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import * as studioNode from '@makersbrain/studio-sdk/node';
import * as printerNode from '@makersbrain/printer-sdk/node';
import { readCommittedCorpus } from '../../../../tools/convert-v5-corpus/check.js';
import { copyCarryEntries, emptyCarry, moduleCarry } from '../../src/core/v5-carry.js';
import { duplicateElements, patchElement, removeElements, updateDocument } from '../../src/core/commands.js';
import { storedData } from '../../src/core/v5-data.js';
import { replacementId } from '../../src/core/v5-model.js';
import { documentTexts, toThermalDocument } from '../../src/engine/sdk-document.js';
import { createPrinterSdk, type PrinterSdkWasm, type StudioSdkWasm } from '../../src/engine/printer-sdk-adapter.js';
import { prepareDocumentForOutput } from '../../src/output/output-preparation.js';
import { cropField, croppedTo } from '../../src/ui/inspector/fields.js';
import { activePage, type LabelDocument, type LabelElement } from '../../src/model/model.js';
import { parseV5Document, serializeV5Document } from '../../src/formats/v5-file.js';

/**
 * Story E3-15 on the v5 corpus: the model holds what v6 allows, and the carry what it does not, so that saving an
 * unchanged file gives its bytes (`npm run check:v5-corpus`) and an edit changes only what it edits.
 */
const committed = readCommittedCorpus();
const open = (name: string) => {
  const text = committed.files.get(`${name}.mbs.json`)!;
  const carry = emptyCarry();
  return { text, carry, document: parseV5Document(text, carry) };
};
interface V5File {
  name: string;
  currentRecord?: number;
  fields?: { key: string; label: string }[];
  elements: ({ id: string; type: string; groupId: string | null; children?: string[] } & Record<string, unknown>)[];
  resources: { id: string }[];
  extensions: Record<string, unknown> & {
    'makersbrain.editor:state': {
      template?: Record<string, unknown>;
      resourceOrigins?: Record<string, unknown>;
      elements: Record<string, Record<string, unknown> & { fallback?: Record<string, unknown> }>;
    };
  };
}
const saved = async (document: LabelDocument, carry = emptyCarry()) =>
  JSON.parse(await serializeV5Document(document, carry)) as V5File;
const state = (file: V5File, id: string) => file.extensions['makersbrain.editor:state'].elements[id];
const element = (document: LabelDocument, id: string) => activePage(document).elements.find((item) => item.id === id)!;
const sdk = () => createPrinterSdk(studioNode as unknown as StudioSdkWasm, printerNode as unknown as PrinterSdkWasm);
/** The dots the Studio module prints for a v5 document's JSON. */
const raster = (json: string) =>
  Buffer.from(
    (studioNode as unknown as { renderMonoPage: (json: string) => { pixels: Uint8Array } }).renderMonoPage(json).pixels,
  ).toString('base64');
/** The element `id` of the JSON the adapter gives the Studio module for `document` (`moduleCarry`). */
const moduleElement = async (document: LabelDocument, id: string) =>
  (
    toThermalDocument(document, moduleCarry(), await documentTexts(document)) as unknown as {
      elements: ({ id: string } & Record<string, unknown>)[];
    }
  ).elements.find((item) => item.id === id)!;

describe('constraints (story E3-15, decision W8)', () => {
  it('keeps preserveAspect and zone in the model, inside-media and min-size in the carry', async () => {
    const { text, carry, document } = open('common');
    for (const item of activePage(document).elements)
      expect(Object.keys(item.constraints ?? {}).filter((key) => key !== 'preserveAspect' && key !== 'zone')).toEqual(
        [],
      );
    expect(element(document, 'text-zone').constraints).toEqual({ zone: 'left' });
    expect(state(await saved(document, carry), 'text-zone').constraints).toEqual([
      { kind: 'zone', value: 'left' },
      { kind: 'inside-media' },
    ]);
    expect(await serializeV5Document(document, carry)).toBe(text);
  });

  it('changes only the entries an edit changes, and keeps the others', async () => {
    const { carry, document } = open('common');
    const moved = patchElement('text-zone', { constraints: { zone: 'right' } }).apply(document);
    const file = await saved(moved, carry);
    expect(state(file, 'text-zone').constraints).toEqual([{ kind: 'inside-media' }, { kind: 'zone', value: 'right' }]);
    expect(file.elements.find((item) => item.id === 'text-zone')?.constraints).toEqual({
      preserveAspect: false,
      zone: 'right',
    });
    const kept = patchElement('text-zone', { constraints: { zone: 'left', preserveAspect: true } }).apply(document);
    expect(state(await saved(kept, carry), 'text-zone').constraints).toEqual([
      { kind: 'zone', value: 'left' },
      { kind: 'inside-media' },
      { kind: 'aspect' },
    ]);
  });

  it('gives a duplicate the entries of its source', async () => {
    const { carry, document } = open('common');
    const command = duplicateElements(['text-zone']);
    const duplicated = command.apply(document);
    copyCarryEntries(carry, command.copied!);
    const [copy] = [...command.copied!.keys()];
    expect(state(await saved(duplicated, carry), copy).constraints).toEqual([
      { kind: 'zone', value: 'left' },
      { kind: 'inside-media' },
    ]);
  });
});

describe('data (story E3-15)', () => {
  it('holds the template as v6 data, and writes the template the file held until it changes', async () => {
    const { text, carry, document } = open('template');
    expect(document.data).toEqual({
      fields: [
        { key: 'name', label: 'Product' },
        { key: 'price', label: 'Price' },
        { key: 'qty', label: 'Copies' },
      ],
      quantityField: 'qty',
      // A derived column's label has no place in v6.
      derived: [{ name: 'caption', expression: '{{name}} at {{price}}' }],
      // The records as typed: the file holds them with their derived values, which the reader recomputes.
      records: [
        { name: 'Alpha', price: '1.00', qty: '2' },
        { name: 'Beta', price: '2.50', qty: '1' },
      ],
      previewRecord: 1,
    });
    expect(await serializeV5Document(document, carry)).toBe(text);
    const previewed = updateDocument({ data: { ...document.data!, previewRecord: 0 } }).apply(document);
    const file = await saved(previewed, carry);
    const before = JSON.parse(text) as V5File;
    expect(file.extensions['makersbrain.editor:state'].template).toEqual({
      ...before.extensions['makersbrain.editor:state'].template,
      currentRecord: 0,
    });
    expect(file.fields).toEqual(before.fields);
  });

  it('keeps a derived column’s label the file held when a field is added', async () => {
    const { text, carry, document } = open('template');
    const data = document.data!;
    const added = updateDocument({ data: { ...data, fields: [...data.fields, { key: 'extra' }] } }).apply(document);
    const file = await saved(added, carry);
    const before = JSON.parse(text) as V5File;
    const template = file.extensions['makersbrain.editor:state'].template!;
    // v6 has no place for `caption`'s label, which the carry keeps: the fields follow the model, the labels the file.
    expect(template.fieldLabels).toEqual(before.extensions['makersbrain.editor:state'].template!.fieldLabels);
    expect(template.fields).toEqual(['name', 'price', 'qty', 'extra', 'caption']);
    expect(file.fields).toContainEqual({ key: 'caption', label: 'Caption' });
    expect(file.fields).toContainEqual({ key: 'extra', label: 'extra' });
  });

  it('reads the templates store in both forms', () => {
    const data = { fields: [{ key: 'name', label: 'Name' }], records: [{ name: 'Ada' }], previewRecord: 0 };
    expect(storedData(data)).toEqual(data);
    // Before E3-15 the store kept the v4 template, its derived columns apart.
    expect(
      storedData({
        fields: ['name'],
        fieldLabels: { name: 'Name' },
        derived: [{ name: 'upper', expression: '{{name|upper}}' }],
        records: [{ name: 'Ada' }],
        currentRecord: 4,
      }),
    ).toEqual({ ...data, derived: [{ name: 'upper', expression: '{{name|upper}}' }] });
    expect(storedData({ fields: 'name' })).toBeUndefined();
    expect(storedData(null)).toBeUndefined();
  });
});

describe('what v6 refuses (story E3-15)', () => {
  it('replaces an id v6 refuses, and writes the file’s again', async () => {
    const { text, carry, document } = open('common');
    const id = replacementId('élément 1', new Set());
    expect(id).toMatch(/^v5-[0-9a-f]{32}$/);
    expect(element(document, id).type).toBe('rectangle');
    expect(activePage(document).elements.some((item) => item.id === 'élément 1')).toBe(false);
    expect(carry.ids).toEqual({ [id]: 'élément 1' });
    expect(await serializeV5Document(document, carry)).toBe(text);
    // An edit of that element is written under the file's id.
    const edited = patchElement(id, { visible: false }).apply(document);
    const file = await saved(edited, carry);
    expect(file.elements.find((item) => item.id === 'élément 1')?.visible).toBe(false);
    expect(file.elements.some((item) => item.id === id)).toBe(false);
  });

  it('keeps the box of a line whose id it replaces, under the model’s id, and writes it under the file’s', async () => {
    // The corpus's line in a zone, under an id v6 refuses: its box has a height, which the file keeps (story E3-52).
    const text = committed.files.get('common.mbs.json')!.replaceAll('"line-zone"', '"ligne é"');
    const carry = emptyCarry();
    const document = parseV5Document(text, carry);
    const id = replacementId('ligne é', new Set());
    expect(element(document, id).type).toBe('line');
    expect(Object.keys(document.lineBoxes ?? {})).toContain(id);
    expect(Object.keys(document.lineBoxes ?? {})).not.toContain('ligne é');
    expect(await serializeV5Document(document, carry)).toBe(text);
  });

  it('cuts the title and a name at 256 characters, and writes the file’s while they are unchanged', async () => {
    const { text, carry, document } = open('common');
    const before = JSON.parse(text) as V5File;
    expect([...before.name].length).toBeGreaterThan(256);
    expect([...document.title].length).toBe(256);
    expect(before.name.startsWith(document.title)).toBe(true);
    for (const item of activePage(document).elements) expect([...item.name].length).toBeLessThanOrEqual(256);
    expect(await serializeV5Document(document, carry)).toBe(text);
    const renamed = updateDocument({ title: 'Short' }).apply(document);
    expect((await saved(renamed, carry)).name).toBe('Short');
  });

  it('takes a group without children out of the model, and writes it back where it was', async () => {
    const { text, carry, document } = open('groups');
    const groups = activePage(document).elements.filter(
      (item): item is Extract<LabelElement, { type: 'group' }> => item.type === 'group',
    );
    expect(groups.map((group) => group.id)).not.toContain('empty');
    expect(groups.every((group) => group.children.length > 0)).toBe(true);
    expect(await serializeV5Document(document, carry)).toBe(text);
    const ids = (await saved(document, carry)).elements.map((item) => item.id);
    expect(ids.indexOf('empty')).toBe((JSON.parse(text) as V5File).elements.findIndex((item) => item.id === 'empty'));
  });

  it('writes a group without children after the element before it when other elements are deleted', async () => {
    const { text, carry, document } = open('groups');
    const order = (JSON.parse(text) as V5File).elements.map((item) => item.id);
    // `between`, before it in the paint order; that and `hidden-child`, after it, so that its index and the element
    // after it no longer place it; then the `interleaved` group right before it, with its children, so that it goes
    // before the element that came after it. The build before E3-15 kept it in place each time.
    for (const deleted of [['between'], ['between', 'hidden-child'], ['interleaved']]) {
      const file = await saved(removeElements(deleted).apply(document), carry);
      const ids = file.elements.map((item) => item.id);
      expect(ids).toEqual(order.filter((id) => ids.includes(id)));
      expect(ids).toContain('empty');
      const empty = file.elements.find((item) => item.id === 'empty')!;
      expect(empty.zOrder).toBe(ids.indexOf('empty'));
      // The file's box of it, which a group of the model would have had as its children's.
      expect(empty.transform).toEqual({ x: 0, y: 0, width: 5000, height: 5000, rotationMillidegrees: 0 });
    }
  });

  it('leaves out a text path that names no path, and writes it while the frame keeps no other', async () => {
    const { text, carry, document } = open('text');
    const frame = element(document, 'on-rectangle');
    expect(frame.type === 'text' && frame.path).toBeUndefined();
    expect(await serializeV5Document(document, carry)).toBe(text);
  });

  it('reads an image’s crop in permille', () => {
    const { document } = open('image-crop-small');
    expect(element(document, 'crop-small')).toMatchObject({ crop: { x: 250, y: 250, width: 500, height: 500 } });
  });

  it('replaces the id of a text frame’s path, and writes the file’s back after edits, a duplicate and a delete', async () => {
    // A v5 file whose frame `on-rectangle` is set on a path whose id v6 refuses, as the writer writes it.
    const { document: base } = open('text');
    activePage(base).elements.push({
      ...element(base, 'frame'),
      id: 'chemin é',
      name: 'chemin é',
      type: 'path',
      commands: [
        { kind: 'M', values: [0, 0] },
        { kind: 'L', values: [1, 0] },
        { kind: 'L', values: [1, 1] },
        { kind: 'Z', values: [] },
      ],
      stroke: { paint: { type: 'solid', color: '#000000' }, width: 200 },
    } as unknown as LabelElement);
    const onRectangle = element(base, 'on-rectangle');
    if (onRectangle.type === 'text') onRectangle.path = { element: 'chemin é', offset: 100 };
    const text = await serializeV5Document(base, emptyCarry());
    expect(text).toContain('"textPathId": "chemin é"');

    const carry = emptyCarry();
    const document = parseV5Document(text, carry);
    const id = replacementId('chemin é', new Set());
    expect(element(document, id).type).toBe('path');
    const frame = element(document, 'on-rectangle');
    expect(frame.type === 'text' && frame.path?.element).toBe(id);
    expect(await serializeV5Document(document, carry)).toBe(text);
    // The module prints the model, under the model's ids.
    expect(await moduleElement(document, id)).toBeDefined();

    const textPathId = (file: V5File) => state(file, 'on-rectangle').textPathId;
    const moved = patchElement('on-rectangle', { transform: { ...frame.transform, x: frame.transform.x + 1000 } });
    const movedFrame = await saved(moved.apply(document), carry);
    expect(textPathId(movedFrame)).toBe('chemin é');
    expect(movedFrame.elements.some((item) => item.id === id)).toBe(false);

    const path = element(document, id);
    const movedPath = await saved(patchElement(id, { transform: { ...path.transform, x: 1 } }).apply(document), carry);
    expect((movedPath.elements.find((item) => item.id === 'chemin é')!.transform as { x: number }).x).toBe(1);
    expect(textPathId(movedPath)).toBe('chemin é');

    const command = duplicateElements([id]);
    const duplicated = command.apply(document);
    copyCarryEntries(carry, command.copied!);
    const withCopy = await saved(duplicated, carry);
    expect(withCopy.elements.map((item) => item.id)).toContain('chemin é');
    expect(withCopy.elements.filter((item) => item.id.startsWith('v5-'))).toEqual([]);
    expect(textPathId(withCopy)).toBe('chemin é');

    // Deleted, the frame names no path; it is written as the file named it.
    expect(textPathId(await saved(removeElements([id]).apply(document), carry))).toBe('chemin é');
  });

  it('keeps a roll label’s settings when it is prepared for output with a line whose id it replaces', async () => {
    // `media-continuous-fit` on the roll's defaults: the copy resolved for output is written with the settings it was
    // resolved with, which its resolution stamp holds, kept when the writer gives the line its file id (`fileForm`).
    const settings = async (lineId?: string, withLine = true) => {
      const file = JSON.parse(committed.files.get('media-continuous-fit.mbs.json')!) as V5File;
      delete (file.extensions['makersbrain.editor:state'] as Record<string, unknown>).continuousSettings;
      if (!withLine) file.elements = file.elements.filter((item) => item.type !== 'line');
      let text = `${JSON.stringify(file, null, 2)}\n`;
      if (lineId) text = text.replaceAll('"fit-rule"', JSON.stringify(lineId));
      const carry = emptyCarry();
      const document = parseV5Document(text, carry);
      expect(Object.keys(carry.ids ?? {})).toHaveLength(lineId ? 1 : 0);
      const prepared = await prepareDocumentForOutput(document, { measurer: sdk(), materializer: sdk() });
      const written = await saved(prepared.document, carry);
      return (written.extensions['makersbrain.editor:state'] as Record<string, unknown>).continuousSettings;
    };
    const plain = await settings();
    expect(plain).toBeDefined();
    expect(await settings('ligne é')).toEqual(plain);
    expect(await settings(undefined, false)).toEqual(plain);
  });

  it('keeps a resource origin of a source v6 does not know in the carry', async () => {
    const { text, carry, document } = open('resources');
    const origins = document.resources.map((resource) => resource.origin?.source);
    expect(origins).not.toContain('mystery');
    expect(origins).toEqual(expect.arrayContaining(['browser', 'drive', 'library', 'external', 'team']));
    expect(await serializeV5Document(document, carry)).toBe(text);
  });

  it('holds an outlined path’s text and font as outlinedText', async () => {
    const { text, carry, document } = open('shapes-drawn');
    expect(element(document, 'outlined-text')).toMatchObject({
      type: 'path',
      outlinedText: { text: 'A', font: 'font-demo' },
    });
    expect(await serializeV5Document(document, carry)).toBe(text);
  });

  it('keeps only other programs’ extensions in the model', () => {
    for (const name of ['common', 'template', 'resources']) {
      const { document } = open(name);
      for (const key of Object.keys(document.extensions ?? {})) expect(key).not.toMatch(/^makersbrain[.:]/);
    }
  });
});

describe('an image’s crop (story E3-15)', () => {
  const images = () => open('images');

  it('shows and writes the crop the inspector edits in permille, as the build before E3-15 saved it', async () => {
    const { carry, document } = images();
    const crop = (id: string) => (element(document, id) as Extract<LabelElement, { type: 'image' }>).crop;
    expect(cropField(crop('crop-1200'), 'x')).toBe(0.2);
    expect(cropField(crop('crop-1200'), 'width')).toBe(0.5);
    expect(cropField(crop('contain'), 'width')).toBe(1);
    // Typing 0.1 into x of an uncropped and of a cropped image, and 0.25 into the cropped one's width: the crops that
    // build saved from the same fractions.
    const edits: [id: string, key: 'x' | 'width', fraction: number, saved: Record<string, number>][] = [
      ['contain', 'x', 0.1, { x: 100, y: 0, width: 1000, height: 1000 }],
      ['crop-1200', 'x', 0.1, { x: 100, y: 0, width: 500, height: 1000 }],
      ['crop-1200', 'width', 0.25, { x: 200, y: 0, width: 250, height: 1000 }],
    ];
    for (const [id, key, fraction, expected] of edits) {
      const edited = patchElement(id, { crop: croppedTo(crop(id), key, fraction) }).apply(document);
      const file = await saved(edited, carry);
      expect(file.elements.find((item) => item.id === id)!.crop).toEqual(expected);
      expect((await moduleElement(edited, id)).crop).toEqual(expected);
      // The module prints it. It reads a v5 crop as pixels (question 4 of the converter), so `contain`'s ramp, narrower
      // than 100 pixels, it refuses, as it did that build's same crop; the 1200-pixel image it prints.
      if (id === 'crop-1200')
        expect(raster(JSON.stringify(toThermalDocument(edited, moduleCarry(), await documentTexts(edited))))).not.toBe(
          '',
        );
    }
  });

  it('writes a crop within v6’s range from the inspector', () => {
    expect(croppedTo(undefined, 'x', -0.5)).toEqual({ x: 0, y: 0, width: 1000, height: 1000 });
    expect(croppedTo(undefined, 'width', 0)).toEqual({ x: 0, y: 0, width: 1, height: 1000 });
    expect(croppedTo(undefined, 'height', 1.3)).toEqual({ x: 0, y: 0, width: 1000, height: 1000 });
    expect(croppedTo({ x: 200, y: 0, width: 500, height: 1000 }, 'y', 0.1234)).toEqual({
      x: 200,
      y: 123,
      width: 500,
      height: 1000,
    });
    // A crop a file held outside the range comes within it once edited.
    expect(croppedTo({ x: -100, y: 0, width: 1300, height: 1000 }, 'y', 0)).toEqual({
      x: 0,
      y: 0,
      width: 1000,
      height: 1000,
    });
  });

  it('keeps a crop outside v6’s range as the file has it, which prints as it did until the crop is edited', async () => {
    const file = JSON.parse(committed.files.get('images.mbs.json')!) as V5File;
    const image = file.elements.find((item) => item.id === 'crop-1200')!;
    image.crop = { x: -100, y: 0, width: 1300, height: 1000 };
    const text = `${JSON.stringify(file, null, 2)}\n`;
    const carry = emptyCarry();
    const document = parseV5Document(text, carry);
    expect(element(document, 'crop-1200')).toMatchObject({ crop: image.crop });
    expect(await serializeV5Document(document, carry)).toBe(text);
    // The module gets the file's crop, as before E3-15, and prints what the file itself prints.
    expect((await moduleElement(document, 'crop-1200')).crop).toEqual(image.crop);
    const texts = await documentTexts(document);
    expect(raster(JSON.stringify(toThermalDocument(document, moduleCarry(), texts)))).toBe(raster(text));
    // Edited, it is v6's.
    const crop = (element(document, 'crop-1200') as Extract<LabelElement, { type: 'image' }>).crop;
    const edited = patchElement('crop-1200', { crop: croppedTo(crop, 'y', 0) }).apply(document);
    expect((await moduleElement(edited, 'crop-1200')).crop).toEqual({ x: 0, y: 0, width: 1000, height: 1000 });
  });
});
