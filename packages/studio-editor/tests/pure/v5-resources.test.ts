// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readCommittedCorpus } from '../../../../tools/convert-v5-corpus/check.js';
import { copyElements, pasteElements } from '../../src/core/clipboard.js';
import { addElements, duplicateElements, removeElements } from '../../src/core/commands.js';
import { emptyLayout, emptyLayoutCarry } from '../../src/core/template/layout.js';
import { fontFile, shownResources } from '../../src/core/resources.js';
import { copyCarryEntries, emptyCarry, moduleCarry } from '../../src/core/v5-carry.js';
import { documentTexts, toSdkDocument, toThermalDocument } from '../../src/engine/sdk-document.js';
import { readStoredEntry } from '../../src/formats/stored-model.js';
import { templateDocument } from '../../src/sources/asset-insert.js';
import { activePage, defaultDocument, type LabelElement, type ResourceFile } from '../../src/model/model.js';
import { storedDefault } from '../helpers/stored.js';
import { parseV5Document, serializeV5Document, storedV5Documents } from '../../src/formats/v5-file.js';

/**
 * Resources by hash, fonts by source (story E3-13), against the v5 files of the corpus, whose ids the carry keeps:
 * the same bytes under two ids are one resource in the model, and saving writes both ids again.
 */
const committed = readCommittedCorpus();
const open = (name: string) => {
  const text = committed.files.get(`${name}.mbs.json`)!;
  const carry = emptyCarry();
  return { text, carry, document: parseV5Document(text, carry) };
};
const v5 = (text: string) =>
  JSON.parse(text) as {
    resources: { id: string; sha256: string }[];
    elements: { id: string; resource?: string }[];
    extensions: Record<string, { resourceNames?: Record<string, string>; fonts?: { id: string }[] }>;
  };
const resourceOf = (text: string, id: string) => v5(text).elements.find((element) => element.id === id)?.resource;

describe('resources by hash', () => {
  it('reads the same bytes under two ids as one resource, with the first name, and writes both ids again', async () => {
    const { text, carry, document } = open('images');
    const ramp = v5(text).resources.find(({ id }) => id === 'res-ramp')!.sha256;
    expect(document.resources.map(({ name }) => name)).toEqual(['ramp.png', 'ramp-1000.png', 'ramp-1200.png']);
    expect(document.resources[0].sha256).toBe(ramp);
    const named = (id: string) =>
      activePage(document).elements.find((element) => element.id === id) as { resource?: string };
    expect([named('contain').resource, named('cover').resource]).toEqual([ramp, ramp]);
    expect(await serializeV5Document(document, carry)).toBe(text);
  });

  it('keeps the id an image was read with when it is duplicated, deleted and restored', async () => {
    const { text, carry, document } = open('images');
    // Duplicate copies the source's entry to the copy, as the editor's store does: both name the source's id.
    const duplicate = duplicateElements(['cover']);
    const duplicated = duplicate.apply(document);
    const [[copy]] = [...duplicate.copied!];
    const saved = await serializeV5Document(duplicated, carry);
    copyCarryEntries(carry, duplicate.copied!);
    const kept = await serializeV5Document(duplicated, carry);
    // Without an entry, as a new element has none, a copy names the first id of its bytes.
    expect([resourceOf(saved, 'cover'), resourceOf(saved, copy)]).toEqual(['res-ramp-copy', 'res-ramp']);
    expect([resourceOf(kept, 'cover'), resourceOf(kept, copy)]).toEqual(['res-ramp-copy', 'res-ramp-copy']);
    // Deleted, the file still lists the resource; restored (Undo gives the document back), the image names its id.
    const deleted = await serializeV5Document(removeElements(['cover']).apply(document), carry);
    expect(v5(deleted).resources.map(({ id }) => id)).toContain('res-ramp-copy');
    expect(await serializeV5Document(document, carry)).toBe(text);
  });

  it('keeps the name and origin of the first id of the same bytes, and writes the twin without an origin', async () => {
    const { text, carry, document } = open('resources');
    const browser = v5(text).resources.find(({ id }) => id === 'res-browser')!.sha256;
    expect(document.resources).toHaveLength(7);
    expect(document.resources.find(({ sha256 }) => sha256 === browser)).toMatchObject({
      name: 'browser.png',
      origin: { source: 'browser' },
    });
    expect(await serializeV5Document(document, carry)).toBe(text);
  });

  it('writes a new resource under an id of its hash, once however many images show it', () => {
    const document = defaultDocument('2026-12-28T00:00:00Z');
    const sha256 = 'c'.repeat(64);
    const logo: ResourceFile = { sha256, name: 'logo.png', mediaType: 'image/png', byteLength: 3, dataBase64: 'AAAA' };
    document.resources = [logo];
    // An image of the corpus, so that the test names no field but the ones it is about.
    const corpusImage = activePage(open('images').document).elements.find(
      (element): element is Extract<LabelElement, { type: 'image' }> => element.type === 'image',
    )!;
    const image = (id: string): LabelElement => ({ ...structuredClone(corpusImage), id, name: id, resource: sha256 });
    activePage(document).elements = [image('a'), image('b')];
    const sdk = toSdkDocument(document, emptyCarry());
    expect(sdk.resources.map(({ id }) => id)).toEqual([`res-${sha256.slice(0, 16)}`]);
    expect(sdk.elements.map(({ resource }) => resource)).toEqual([
      `res-${sha256.slice(0, 16)}`,
      `res-${sha256.slice(0, 16)}`,
    ]);
  });
});

describe('templates', () => {
  it('refuse a v5 file in which two ids declare one SHA-256 over different data', () => {
    const text = committed.files.get('resources.mbs.json')!;
    // Twins of the same bytes open, as text or as JSON.
    expect(templateDocument(text, 'Twins').resources).toHaveLength(7);
    expect(templateDocument(JSON.parse(text), 'Twins').resources).toHaveLength(7);
    const file = JSON.parse(text);
    const twin = file.resources.find(({ id }: { id: string }) => id === 'res-browser-twin');
    twin.dataBase64 = file.resources.find(({ id }: { id: string }) => id === 'res-drive').dataBase64;
    const refused = /res-browser and res-browser-twin declare one SHA-256 over different data/;
    expect(() => templateDocument(JSON.stringify(file), 'Liar')).toThrow(refused);
    expect(() => templateDocument(file, 'Liar')).toThrow(refused);
  });
});

describe('templates without data', () => {
  it('keep the resource ids their layout names, and no origin, as emptyLayout keeps the resources', async () => {
    // `cover` names the twin id of the bytes `contain` names; without it, nothing names the twin.
    const images = open('images');
    const layout = emptyLayout(removeElements(['cover']).apply(images.document));
    const ids = (text: string) => v5(text).resources.map(({ id }) => id);
    expect(ids(await serializeV5Document(layout, images.carry))).toContain('res-ramp-copy');
    const saved = await serializeV5Document(layout, emptyLayoutCarry(layout, images.carry));
    expect(ids(saved)).not.toContain('res-ramp-copy');
    expect(resourceOf(saved, 'contain')).toBe('res-ramp');
    // A twin with an origin after a first id without one: today's writer gives the twin its own origin back while the
    // resource has none, which a template, whose resources lose their origins, must not.
    const value = JSON.parse(committed.files.get('resources.mbs.json')!);
    const origins = value.extensions['makersbrain.editor:state'].resourceOrigins;
    origins['res-browser-twin'] = { key: 'browser::twin', source: 'browser' };
    delete origins['res-browser'];
    const text = `${JSON.stringify(value, null, 2)}\n`;
    const carry = emptyCarry();
    const document = parseV5Document(text, carry);
    const before = await serializeV5Document(document, carry);
    const template = emptyLayout(document);
    const stateOf = (written: string) =>
      v5(written).extensions['makersbrain.editor:state'] as {
        resourceOrigins?: Record<string, unknown>;
        fonts: Record<string, unknown>[];
      };
    expect(stateOf(await serializeV5Document(template, carry)).resourceOrigins).toHaveProperty('res-browser-twin');
    const written = await serializeV5Document(template, emptyLayoutCarry(template, carry));
    expect(stateOf(written).resourceOrigins).toBeUndefined();
    expect(stateOf(written).fonts.map((font) => 'origin' in font)).toEqual([false]);
    const named = (file: string) =>
      v5(file)
        .elements.filter(({ resource }) => resource)
        .map(({ resource }) => resource);
    expect(named(written)).toEqual(named(text));
    // The carry it was made from is unchanged.
    expect(await serializeV5Document(document, carry)).toBe(before);
  });
});

describe('the Resource list of an image or SVG', () => {
  it('offers the resources of its media types, and not the font files the document holds', () => {
    const { document } = open('resources');
    const twin = activePage(document).elements.find((element) => element.id === 'image-res-browser-twin');
    if (twin?.type !== 'image') throw new Error('expected the twin image');
    expect(document.resources.some(({ mediaType }) => mediaType.startsWith('font/'))).toBe(true);
    const names = shownResources(document, twin).map(({ name }) => name);
    expect(names).toEqual(
      document.resources.filter(({ mediaType }) => mediaType === 'image/png').map(({ name }) => name),
    );
    expect(names).not.toContain('Corpus Demo 400 normal.ttf');
    // Nor a file a font names, whatever its media type says.
    const misnamed = structuredClone(document);
    misnamed.resources.find(({ mediaType }) => mediaType.startsWith('font/'))!.mediaType = 'application/octet-stream';
    expect(shownResources(misnamed, twin).map(({ name }) => name)).toEqual(names);
    // An SVG of the same document is offered no PNG, but still the resource it shows.
    expect(shownResources(document, { type: 'svg', resource: twin.resource }).map(({ sha256 }) => sha256)).toEqual([
      twin.resource,
    ]);
  });
});

describe('fonts by source', () => {
  it('reads two fonts of the same file as two fonts of one resource', async () => {
    const { text, carry, document } = open('text');
    const file = v5(text).resources.find(({ id }) => id === 'font-demo')!.sha256;
    const builtin = { builtin: 'bitmap-8x8' };
    expect(document.fonts).toEqual([
      { id: 'font-demo', family: 'Corpus Demo', weight: 400, style: 'normal', source: { resource: file } },
      { id: 'font-demo-italic', family: 'Corpus Demo', weight: 400, style: 'italic', source: { resource: file } },
      // The fonts of the built-in face the text in families without a file names (story E3-12).
      { id: 'bitmap-8x8:sans-serif:400', family: 'sans-serif', weight: 400, style: 'normal', source: builtin },
      { id: 'bitmap-8x8:sans-serif:700', family: 'sans-serif', weight: 700, style: 'normal', source: builtin },
    ]);
    expect(document.resources.filter(({ sha256 }) => sha256 === file)).toHaveLength(1);
    expect(fontFile(document, document.fonts[1])).toMatchObject({
      name: 'Corpus Demo 400 normal.ttf',
      family: 'Corpus Demo',
    });
    expect(await serializeV5Document(document, carry)).toBe(text);
  });

  it('keeps the key order and the other keys of a font of the editor state while it is unchanged', async () => {
    const file = JSON.parse(committed.files.get('text.mbs.json')!);
    const fonts = file.extensions['makersbrain.editor:state'].fonts as Record<string, unknown>[];
    // Another program's order and key; today's editor writes `id` first and knows no `foundry`.
    const { id, family, weight, style, ...rest } = fonts[0];
    fonts[0] = { family, id, weight, ...rest, style, foundry: 'Other program' };
    const text = `${JSON.stringify(file, null, 2)}\n`;
    const carry = emptyCarry();
    const document = parseV5Document(text, carry);
    expect(await serializeV5Document(document, carry)).toBe(text);
    // Changed, the font is written as today's editor writes it.
    const bold = structuredClone(document);
    bold.fonts[0].weight = 700;
    const written = v5(await serializeV5Document(bold, carry)).extensions['makersbrain.editor:state'].fonts![0];
    expect(Object.keys(written)).toEqual(['id', 'name', 'mimeType', 'sha256', 'data', 'family', 'weight', 'style']);
    // A font with an origin, the origin first: the editor state's reader puts it last, as it always has.
    const library = JSON.parse(committed.files.get('resources.mbs.json')!);
    const state = library.extensions['makersbrain.editor:state'].fonts as Record<string, unknown>[];
    const { origin, ...face } = state[0];
    state[0] = { origin, ...face, foundry: 'Other program' };
    const first = `${JSON.stringify(library, null, 2)}\n`;
    const read = emptyCarry();
    const saved = v5(await serializeV5Document(parseV5Document(first, read), read)).extensions[
      'makersbrain.editor:state'
    ].fonts!;
    expect(saved[0]).toEqual(state[0]);
    expect(Object.keys(saved[0])).toEqual([...Object.keys(face), 'foundry', 'origin']);
  });

  it('leaves text without a face of its own in the built-in face when the file has a font resource of its family', async () => {
    // `shared-face` names a font resource no font of the editor state is, which only other programs write; `plain-text`
    // has that face's family but names no face, so prints in the built-in face.
    const text = readFileSync(new URL('../fixtures/face-beside-font-resource.mbs.json', import.meta.url), 'utf8');
    const carry = emptyCarry();
    const document = parseV5Document(text, carry);
    const library = v5(text).resources.find(({ id }) => id === 'font-library')!.sha256;
    // Story E3-12 gives the font resource a font under its id, and `plain-text` names the font of the built-in face in
    // its family.
    expect(document.fonts.map(({ id, family, source }) => [id, family, source])).toEqual([
      ['font-library', 'Corpus Demo.ttf', { resource: library }],
      ['bitmap-8x8:corpus-demo:400', 'Corpus Demo', { builtin: 'bitmap-8x8' }],
    ]);
    expect(document.stories.map(({ id, defaults }) => [id, defaults.font])).toEqual([
      ['shared-face', 'font-library'],
      ['plain-text', 'bitmap-8x8:corpus-demo:400'],
    ]);
    expect(await serializeV5Document(document, carry)).toBe(text);
    const faces = (sdk: ReturnType<typeof toSdkDocument>) => {
      const named = Object.fromEntries(sdk.elements.map((element) => [element.id, element.fontResource]));
      return {
        shared: sdk.resources.find(({ id }) => id === named['shared-face'])?.sha256,
        plain: named['plain-text'],
      };
    };
    const data = await documentTexts(document);
    expect(faces(toThermalDocument(document, carry, data))).toEqual({ shared: library, plain: null });
    expect(faces(toThermalDocument(document, moduleCarry(), data))).toEqual({ shared: library, plain: null });
  });

  it('names a face by the id it was read with when the text is pasted into a document without its bytes', async () => {
    const text = readFileSync(new URL('../fixtures/face-beside-font-resource.mbs.json', import.meta.url), 'utf8');
    const carry = emptyCarry();
    const source = parseV5Document(text, carry);
    const target = open('images');
    copyElements(source, ['shared-face'], carry);
    const pasted = pasteElements(undefined, target.carry);
    const document = addElements(pasted.elements, pasted).apply(target.document);
    expect(document.resources.some(({ mediaType }) => mediaType.startsWith('font/'))).toBe(false);
    const saved = JSON.parse(await serializeV5Document(document, target.carry)) as {
      elements: { id: string; fontResource?: string | null }[];
    };
    expect(saved.elements.find(({ id }) => id === pasted.elements[0].id)?.fontResource).toBe('font-library');
  });
});

describe('documents stored before E3-07', () => {
  it('read their resources and fonts by id as the v5 file the editor wrote for them, ids included', () => {
    const sha = 'd'.repeat(64);
    const face = 'e'.repeat(64);
    const base = {
      transform: { x: 0, y: 0, width: 10_000, height: 10_000, rotation: 0 },
      visible: true,
      locked: false,
    };
    // The model the browser stored until E3-07, resources and fonts with ids, images naming theirs by `resourceId`.
    const stored = {
      ...storedDefault('2026-12-28T00:00:00Z'),
      resources: [
        { id: 'r1', name: 'a.png', mimeType: 'image/png', sha256: sha, data: 'AAAA' },
        { id: 'r2', name: 'b.png', mimeType: 'image/png', sha256: sha, data: 'AAAA' },
      ],
      fonts: [
        {
          id: 'f1',
          name: 'Face.ttf',
          mimeType: 'font/ttf',
          sha256: face,
          data: 'AAAA',
          family: 'Face',
          weight: 700,
          style: 'italic',
        },
      ],
      elements: [
        { ...base, id: 'a', name: 'a', type: 'image', resourceId: 'r1', fit: 'contain', zIndex: 0 },
        { ...base, id: 'b', name: 'b', type: 'image', resourceId: 'r2', fit: 'contain', zIndex: 1 },
        {
          ...base,
          id: 't',
          name: 't',
          type: 'text',
          text: 'Face',
          fontFamily: 'Face',
          fontSize: 3,
          fontWeight: 700,
          fontStyle: 'italic',
          fontResourceId: 'f1',
          horizontalAlign: 'left',
          verticalAlign: 'top',
          overflow: 'clip',
          zIndex: 2,
        },
      ],
    };
    // The model holds no bytes (story E3-20): the reader gives them beside it.
    const texts = new Map<string, string>();
    const read = storedV5Documents.decode(stored, texts);
    const upgraded = read.upgraded as ReturnType<typeof toSdkDocument>;
    expect(upgraded.resources.map(({ id }) => id)).toEqual(['r1', 'r2', 'f1']);
    expect(upgraded.elements.map(({ resource, fontResource }) => resource ?? fontResource)).toEqual(['r1', 'r2', 'f1']);
    const state = upgraded.extensions['makersbrain.editor:state'] as {
      resourceNames: unknown;
      fonts: { id: string }[];
    };
    expect(state.resourceNames).toEqual({ r1: 'a.png', r2: 'b.png', f1: 'Face.ttf' });
    expect(state.fonts.map(({ id }) => id)).toEqual(['f1']);
    expect(read.document.resources.map(({ sha256, name }) => [sha256, name])).toEqual([
      [sha, 'a.png'],
      [face, 'Face.ttf'],
    ]);
    expect(read.document.fonts).toEqual([
      { id: 'f1', family: 'Face', weight: 700, style: 'italic', source: { resource: face } },
    ]);
    // Saved with the carry it was read with, it writes the resources, fonts and ids it was converted to.
    const resources = (sdk: ReturnType<typeof toSdkDocument>) => ({
      resources: sdk.resources,
      named: sdk.elements.map(({ resource, fontResource }) => resource ?? fontResource),
      state: (({ resourceNames, resourceOrigins, fonts }) => ({ resourceNames, resourceOrigins, fonts }))(
        sdk.extensions['makersbrain.editor:state'] as Record<string, unknown>,
      ),
    });
    expect(resources(toSdkDocument(read.document, read.carry, (resource) => texts.get(resource.sha256)!))).toEqual(
      resources(upgraded),
    );
  });

  it('read through every step of the stored reader in one entry', () => {
    // A QR code with its v4 names (E3-08), in a group by `childIds` and `groupId` (E3-09), beside two images that name
    // the same bytes by two ids and text whose face is a resource no font is (E3-13); the `zIndex` values are not in
    // array order (E3-09).
    const sha = 'f'.repeat(64);
    const face = 'a'.repeat(64);
    const base = {
      transform: { x: 0, y: 0, width: 10_000, height: 10_000, rotation: 0 },
      visible: true,
      locked: false,
    };
    const stored = {
      ...storedDefault('2026-12-28T00:00:00Z'),
      resources: [
        { id: 'r1', name: 'a.png', mimeType: 'image/png', sha256: sha, data: 'AAAA' },
        { id: 'r2', name: 'b.png', mimeType: 'image/png', sha256: sha, data: 'AAAA' },
        { id: 'r3', name: 'Face.ttf', mimeType: 'font/ttf', sha256: face, data: 'AAAA' },
      ],
      fonts: [],
      elements: [
        { ...base, id: 'a', name: 'a', type: 'image', resourceId: 'r1', fit: 'contain', zIndex: 1 },
        {
          ...base,
          id: 't',
          name: 't',
          type: 'text',
          text: 'Face',
          fontFamily: 'Face',
          fontSize: 3,
          fontWeight: 400,
          fontResourceId: 'r3',
          horizontalAlign: 'left',
          verticalAlign: 'top',
          overflow: 'clip',
          zIndex: 4,
        },
        { ...base, id: 'g', name: 'Group', type: 'group', childIds: ['qr'], zIndex: 3 },
        {
          ...base,
          id: 'qr',
          name: 'QR',
          type: 'qr',
          value: '{{link}}',
          errorCorrection: 'M',
          quietZone: 1,
          zIndex: 2,
          groupId: 'g',
        },
        { ...base, id: 'b', name: 'b', type: 'image', resourceId: 'r2', fit: 'contain', zIndex: 0 },
      ],
    };
    // Each step adds to an element's carry entry and none replaces it: the key order E3-09's step keeps beside the ids
    // E3-13's step keeps.
    const { carry } = readStoredEntry(stored);
    const keys = Object.fromEntries(stored.elements.map((element) => [element.id, Object.keys(element)]));
    expect(carry.elements).toEqual({
      a: { fallbackKeys: keys.a, resource: { value: sha, exact: 'r1' } },
      // The face is a font under the resource's id since story E3-12, whose family is the resource's name: the carry
      // keeps the family the text named.
      t: {
        fallbackKeys: keys.t,
        text: {
          forms: { face: { value: 'r3', exact: { fontFamily: 'Face', fontWeight: 400, fontResourceId: 'r3' } } },
        },
      },
      g: { fallbackKeys: keys.g },
      qr: { fallbackKeys: keys.qr },
      b: { fallbackKeys: keys.b, resource: { value: sha, exact: 'r2' } },
    });
    // The model holds no bytes (story E3-20): the reader gives them beside it.
    const texts = new Map<string, string>();
    const read = storedV5Documents.decode(stored, texts);
    const upgraded = read.upgraded as ReturnType<typeof toSdkDocument>;
    expect(upgraded.resources.map(({ id }) => id)).toEqual(['r1', 'r2', 'r3']);
    expect(
      upgraded.elements.map(({ id, type, zOrder, groupId, resource, data, fontResource }) => [
        id,
        type,
        zOrder,
        groupId,
        resource ?? data ?? fontResource,
      ]),
    ).toEqual([
      ['b', 'image', 0, null, 'r2'],
      ['a', 'image', 1, null, 'r1'],
      ['qr', 'qr-code', 2, 'g', '{{link}}'],
      ['g', 'group', 3, null, undefined],
      ['t', 'text', 4, null, 'r3'],
    ]);
    expect(read.document.resources.map(({ sha256 }) => sha256)).toEqual([sha, face]);
    expect(
      activePage(read.document).elements.map((element) => [
        element.id,
        'resource' in element ? element.resource : 'data' in element ? element.data : element.type,
      ]),
    ).toEqual([
      ['b', sha],
      ['a', sha],
      ['qr', '{{link}}'],
      ['g', 'group'],
      ['t', 'text'],
    ]);
    expect(activePage(read.document).elements.find(({ id }) => id === 'g')).toMatchObject({ children: ['qr'] });
    expect(read.document.stories.find(({ id }) => id === 't')?.defaults.font).toBe('r3');
    expect(read.document.fonts).toContainEqual({
      id: 'r3',
      family: 'Face.ttf',
      weight: 400,
      style: 'normal',
      source: { resource: face },
    });
    // Saved with its carry, it writes the order, groups, ids and code it was converted to; the reader fills the
    // elements' other fields with their defaults, as for any entry.
    const written = (sdk: ReturnType<typeof toSdkDocument>) => ({
      resources: sdk.resources,
      elements: sdk.elements.map(({ id, type, zOrder, groupId, resource, data, fontResource }) => ({
        id,
        type,
        zOrder,
        groupId,
        resource,
        data,
        fontResource,
      })),
      names: (sdk.extensions['makersbrain.editor:state'] as { resourceNames: unknown }).resourceNames,
    });
    expect(written(toSdkDocument(read.document, read.carry, (resource) => texts.get(resource.sha256)!))).toEqual(
      written(upgraded),
    );
  });
});
