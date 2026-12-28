// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { readCommittedCorpus } from '../../../../tools/convert-v5-corpus/check.js';
import { parseDocument, serializeDocument } from '../../src/formats/files.js';
import { copyCarryEntries, emptyCarry } from '../../src/core/v5-carry.js';
import { duplicateElements, patchElement, updateDocument } from '../../src/core/commands.js';
import { storedData } from '../../src/core/v5-data.js';
import { replacementId } from '../../src/core/v5-model.js';
import { activePage, type LabelDocument, type LabelElement } from '../../src/model/model.js';

/**
 * Story E3-15 on the v5 corpus: the model holds what v6 allows, and the carry what it does not, so that saving an
 * unchanged file gives its bytes (`npm run check:v5-corpus`) and an edit changes only what it edits.
 */
const committed = readCommittedCorpus();
const open = (name: string) => {
  const text = committed.files.get(`${name}.mbs.json`)!;
  const carry = emptyCarry();
  return { text, carry, document: parseDocument(text, carry) };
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
  JSON.parse(await serializeDocument(document, carry)) as V5File;
const state = (file: V5File, id: string) => file.extensions['makersbrain.editor:state'].elements[id];
const element = (document: LabelDocument, id: string) => activePage(document).elements.find((item) => item.id === id)!;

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
    expect(await serializeDocument(document, carry)).toBe(text);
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
    expect(await serializeDocument(document, carry)).toBe(text);
    const previewed = updateDocument({ data: { ...document.data!, previewRecord: 0 } }).apply(document);
    const file = await saved(previewed, carry);
    const before = JSON.parse(text) as V5File;
    expect(file.extensions['makersbrain.editor:state'].template).toEqual({
      ...before.extensions['makersbrain.editor:state'].template,
      currentRecord: 0,
    });
    expect(file.fields).toEqual(before.fields);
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
    expect(await serializeDocument(document, carry)).toBe(text);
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
    const document = parseDocument(text, carry);
    const id = replacementId('ligne é', new Set());
    expect(element(document, id).type).toBe('line');
    expect(Object.keys(document.lineBoxes ?? {})).toContain(id);
    expect(Object.keys(document.lineBoxes ?? {})).not.toContain('ligne é');
    expect(await serializeDocument(document, carry)).toBe(text);
  });

  it('cuts the title and a name at 256 characters, and writes the file’s while they are unchanged', async () => {
    const { text, carry, document } = open('common');
    const before = JSON.parse(text) as V5File;
    expect([...before.name].length).toBeGreaterThan(256);
    expect([...document.title].length).toBe(256);
    expect(before.name.startsWith(document.title)).toBe(true);
    for (const item of activePage(document).elements) expect([...item.name].length).toBeLessThanOrEqual(256);
    expect(await serializeDocument(document, carry)).toBe(text);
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
    expect(await serializeDocument(document, carry)).toBe(text);
    const ids = (await saved(document, carry)).elements.map((item) => item.id);
    expect(ids.indexOf('empty')).toBe((JSON.parse(text) as V5File).elements.findIndex((item) => item.id === 'empty'));
  });

  it('leaves out a text path that names no path, and writes it while the frame keeps no other', async () => {
    const { text, carry, document } = open('text');
    const frame = element(document, 'on-rectangle');
    expect(frame.type === 'text' && frame.path).toBeUndefined();
    expect(await serializeDocument(document, carry)).toBe(text);
  });

  it('reads an image’s crop in permille', () => {
    const { document } = open('image-crop-small');
    expect(element(document, 'crop-small')).toMatchObject({ crop: { x: 250, y: 250, width: 500, height: 500 } });
  });

  it('keeps a resource origin of a source v6 does not know in the carry', async () => {
    const { text, carry, document } = open('resources');
    const origins = document.resources.map((resource) => resource.origin?.source);
    expect(origins).not.toContain('mystery');
    expect(origins).toEqual(expect.arrayContaining(['browser', 'drive', 'library', 'external', 'team']));
    expect(await serializeDocument(document, carry)).toBe(text);
  });

  it('holds an outlined path’s text and font as outlinedText', async () => {
    const { text, carry, document } = open('shapes-drawn');
    expect(element(document, 'outlined-text')).toMatchObject({
      type: 'path',
      outlinedText: { text: 'A', font: 'font-demo' },
    });
    expect(await serializeDocument(document, carry)).toBe(text);
  });

  it('keeps only other programs’ extensions in the model', () => {
    for (const name of ['common', 'template', 'resources']) {
      const { document } = open(name);
      for (const key of Object.keys(document.extensions ?? {})) expect(key).not.toMatch(/^makersbrain[.:]/);
    }
  });
});
