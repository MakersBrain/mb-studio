// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import {
  withPageElements,
  activePage,
  addElement,
  cloneCarry,
  copyElements,
  defaultDocument,
  duplicateElements,
  EditorStore,
  emptyCarry,
  exactValue,
  groupElements,
  pasteElements,
  patchElement,
  removeElements,
  toSdkDocument,
  toThermalDocument,
  type LabelDocument,
  type LabelElement,
  type ShapeElement,
  type V5Carry,
} from '../src/index.js';
import { fromMicrometres, fromPermille, transformFromMm, transformInMm } from '../src/model/units.js';
import { adoptResource, adoptTexts } from '../src/core/resource-data.js';
import { storedDefault } from './helpers/stored.js';
import { parseV5Document, serializeV5Document, storedV5Documents } from '../src/formats/v5-file.js';

/**
 * The carry (story E3-07, `core/v5-carry.ts`). Most of these tests give it an exact form by hand: the opacity a v5
 * file's editor state held as 0.70000001, which the model reads as 700 permille (story E3-10).
 */
const shape = (id: string, x: number): LabelElement => ({
  id,
  name: id,
  type: 'rectangle',
  transform: transformFromMm({ x, y: 1, width: 5, height: 5, rotation: 0 }),
  visible: true,
  locked: false,
  stroke: { paint: { type: 'solid', color: '#000000' }, width: 200 },
  opacity: 700,
});
const exactOpacity = () => ({ exact: { opacity: { value: 700, exact: 0.70000001 } } });
function label() {
  const document = defaultDocument('2026-12-27T00:00:00Z');
  activePage(document).elements = [shape('box', 2)];
  const carry = emptyCarry();
  carry.elements.box = exactOpacity();
  return { document, carry };
}
/** The opacity each element's editor state holds in the v5 file `document` saves as with `carry`. */
async function savedOpacities(document: LabelDocument, carry: V5Carry) {
  const file = JSON.parse(await serializeV5Document(document, carry)) as {
    extensions: { 'makersbrain.editor:state': { elements: Record<string, { opacity?: number }> } };
  };
  return Object.fromEntries(
    Object.entries(file.extensions['makersbrain.editor:state'].elements).map(([id, state]) => [id, state.opacity]),
  );
}

describe('the v5 carry', () => {
  it('writes an exact form while the element holds the value it was read as, and today’s value once edited', async () => {
    const { document, carry } = label();
    expect(await savedOpacities(document, carry)).toEqual({ box: 0.70000001 });
    expect(await savedOpacities(document, emptyCarry())).toEqual({ box: 0.7 });
    const state = (value: ReturnType<typeof toSdkDocument>) =>
      (value.extensions['makersbrain.editor:state'] as { elements: Record<string, unknown> }).elements.box;
    expect(state(toThermalDocument(document, carry))).toEqual(state(toSdkDocument(document, carry)));
    const edited = withPageElements(document, [{ ...activePage(document).elements[0], opacity: 500 }]);
    expect(await savedOpacities(edited, carry)).toEqual({ box: 0.5 });
    // Back to the value it was read as, the element saves its original bytes again.
    const restored = withPageElements(edited, [{ ...activePage(edited).elements[0], opacity: 700 }]);
    expect(await savedOpacities(restored, carry)).toEqual({
      box: 0.70000001,
    });
  });

  it('reads an opacity permille rounds into the exact form, and saves the file as it was read (story E3-10)', async () => {
    const { document } = label();
    const file = JSON.parse(await serializeV5Document(document, emptyCarry()));
    file.extensions['makersbrain.editor:state'].elements.box.opacity = 0.70000001;
    const text = JSON.stringify(file, null, 2) + '\n';
    const read = storedV5Documents.decode(JSON.parse(text));
    expect(activePage(read.document).elements[0].opacity).toBe(700);
    expect(read.carry.elements.box).toEqual(exactOpacity());
    expect(await serializeV5Document(read.document, read.carry)).toBe(text);
  });

  it('adds the exact opacity to what the carry already holds for the element, and saves the file as it was read (story E3-10)', async () => {
    const sha256 = 'ab'.repeat(32);
    const document = defaultDocument('2026-12-28T00:00:00Z');
    document.resources = [
      adoptResource({ sha256, name: 'photo.png', mediaType: 'image/png', byteLength: 1, dataBase64: 'AA==' }),
    ];
    activePage(document).elements = [
      // A dashed rectangle prints as a drawing, so the editor state holds its thermal fallback.
      {
        ...shape('box', 2),
        stroke: { paint: { type: 'solid', color: '#000000' }, width: 200, dash: 'dashed' },
        opacity: 123,
      } as LabelElement,
      {
        id: 'picture',
        name: 'Picture',
        type: 'image',
        resource: sha256,
        fit: 'contain',
        rasterHint: { dither: 'auto', threshold: 128, invert: false },
        constraints: { preserveAspect: true },
        transform: transformFromMm({ x: 10, y: 1, width: 5, height: 5, rotation: 0 }),
        visible: true,
        locked: false,
        opacity: 123,
      },
    ];
    // The file a build before E3-10 wrote for opacities of 0.12345: in the editor state, the fallback and the drawing.
    const opacity = { value: 123, exact: 0.12345 };
    const written = emptyCarry();
    written.elements = { box: { exact: { opacity } }, picture: { exact: { opacity } } };
    const text = await serializeV5Document(document, written);
    const file = JSON.parse(text);
    const state = file.extensions['makersbrain.editor:state'].elements;
    expect([state.box.opacity, state.box.fallback.opacity, state.picture.opacity]).toEqual([0.12345, 0.12345, 0.12345]);

    // The fallback's key order (E3-09) and the image's resource id (E3-13) are in the carry before the opacity is read.
    // The model holds no bytes (story E3-20): the reader gives them, which the database keeps in the page's index.
    const texts = new Map<string, string>();
    const read = storedV5Documents.decode(file, texts);
    adoptTexts(read.document, texts);
    expect(activePage(read.document).elements.map((element) => element.opacity)).toEqual([123, 123]);
    expect(read.carry.elements.box).toEqual({ fallbackKeys: Object.keys(state.box.fallback), exact: { opacity } });
    expect(read.carry.elements.picture).toEqual({
      resource: { value: sha256, exact: file.elements[1].resource },
      exact: { opacity },
    });
    expect(await serializeV5Document(read.document, read.carry)).toBe(text);
  });

  it('saves opacity 0 and 1 as before: 0 permille written, full opacity left out (story E3-10)', async () => {
    const document = defaultDocument('2026-12-28T00:00:00Z');
    activePage(document).elements = [
      { ...shape('clear', 2), opacity: 0 },
      { ...shape('solid', 9), opacity: 1000 },
      { ...shape('plain', 16), opacity: undefined },
    ];
    const file = toSdkDocument(document, emptyCarry());
    expect(file.elements.map((element) => element.opacityPermille)).toEqual([0, undefined, undefined]);
    expect(await savedOpacities(document, emptyCarry())).toEqual({ clear: 0, solid: 1, plain: undefined });
    const read = storedV5Documents.decode(JSON.parse(JSON.stringify(file)));
    expect(activePage(read.document).elements.map((element) => element.opacity)).toEqual([0, 1000, undefined]);
    expect(read.carry).toEqual(emptyCarry());
  });

  it('compares values as JSON and copies what it writes', () => {
    const form = { value: { x: 1, y: undefined }, exact: { x: 1.0001 } };
    expect(exactValue(form, { x: 1 }, { x: 1 })).toEqual({ x: 1.0001 });
    expect(exactValue(form, { x: 2 }, { x: 2 })).toEqual({ x: 2 });
    expect(exactValue(undefined, 1, 1)).toBe(1);
    const written = exactValue(form, { x: 1 }, { x: 1 });
    written.x = 5;
    expect(form.exact.x).toBe(1.0001);
  });

  it('duplicates, deletes and undoes an element with a carry entry, and each save holds the entry’s values', async () => {
    const { document, carry } = label();
    const editor = new EditorStore(document, carry);
    expect(editor.carry).toBe(carry);
    const duplicate = duplicateElements(['box']);
    editor.execute(duplicate);
    const copy = activePage(editor.document).elements[1].id;
    expect(copy).not.toBe('box');
    expect(editor.carry.elements[copy]).toEqual(exactOpacity());
    expect(editor.carry.elements[copy]).not.toBe(editor.carry.elements.box);
    expect(await savedOpacities(editor.document, editor.carry)).toEqual({ box: 0.70000001, [copy]: 0.70000001 });

    editor.execute(removeElements(['box']));
    expect(await savedOpacities(editor.document, editor.carry)).toEqual({ [copy]: 0.70000001 });
    // The entry of a deleted element stays, so undo finds it.
    expect(editor.carry.elements.box).toEqual(exactOpacity());
    editor.undo();
    expect(await savedOpacities(editor.document, editor.carry)).toEqual({ box: 0.70000001, [copy]: 0.70000001 });
    editor.undo();
    expect(await savedOpacities(editor.document, editor.carry)).toEqual({ box: 0.70000001 });
    editor.redo();
    expect(activePage(editor.document).elements[1].id).toBe(copy);
    expect(await savedOpacities(editor.document, editor.carry)).toEqual({ box: 0.70000001, [copy]: 0.70000001 });

    // An edit of the copy saves what today's editor writes for it; the original keeps its bytes.
    editor.execute(patchElement(copy, { opacity: 400 }));
    expect(await savedOpacities(editor.document, editor.carry)).toEqual({ box: 0.70000001, [copy]: 0.4 });
    // Saved with no carry, the file round-trips the model; with this one, reading it back gives the model the same
    // permille and the carry the exact form again.
    expect(parseV5Document(await serializeV5Document(editor.document, emptyCarry()))).toEqual(editor.document);
    const reread = storedV5Documents.decode(JSON.parse(await serializeV5Document(editor.document, editor.carry)));
    expect(reread.document).toEqual(editor.document);
    expect(reread.carry.elements.box).toEqual(exactOpacity());
    expect(Object.hasOwn(reread.carry.elements, copy)).toBe(false);
  });

  it('gives the copies of a duplicated group their sources’ entries, and an inserted element none', () => {
    const { document, carry } = label();
    const editor = new EditorStore(document, carry);
    editor.execute(addElement(shape('plain', 9)));
    const group = groupElements(['box', 'plain']);
    editor.execute(group);
    editor.execute(duplicateElements([group.createdId]));
    const copies = activePage(editor.document).elements.slice(3);
    expect(copies.map((element) => element.name)).toEqual(['box copy', 'plain copy', 'Group copy']);
    expect(editor.carry.elements[copies[0].id]).toEqual(exactOpacity());
    expect(Object.hasOwn(editor.carry.elements, copies[1].id)).toBe(false);
    expect(Object.hasOwn(editor.carry.elements, copies[2].id)).toBe(false);
  });

  it('copies and pastes the entries of the copied elements into the carry of the document pasted into', () => {
    const { document, carry } = label();
    expect(copyElements(document, ['box'], carry)).toBe(1);
    // An entry added to the source after the copy is not the clipboard's.
    carry.elements.box.exact!.opacity.exact = 0.9;
    const target = emptyCarry();
    const [pasted] = pasteElements(undefined, target).elements;
    expect(target.elements[pasted.id]).toEqual(exactOpacity());
    const [again] = pasteElements(undefined, target).elements;
    expect(target.elements[again.id]).toEqual(exactOpacity());
    expect(again.id).not.toBe(pasted.id);
    // Without a carry the elements are pasted as before.
    copyElements(document, ['box']);
    const empty = emptyCarry();
    pasteElements(undefined, empty);
    expect(empty.elements).toEqual({});
  });

  it('swaps the carry with the document, and a clone shares no entry', () => {
    const { document, carry } = label();
    const editor = new EditorStore(document, carry);
    const next = emptyCarry();
    editor.replace(defaultDocument(), next);
    expect(editor.carry).toBe(next);
    const copy = cloneCarry(carry);
    copy.elements.box.exact!.opacity.exact = 1;
    expect(carry.elements.box).toEqual(exactOpacity());
  });

  it('stores the v5 file of a document, which reading back gives a carry of its own', () => {
    const { document, carry } = label();
    expect(storedV5Documents.encode(document, carry, () => null)).toEqual(toSdkDocument(document, carry));
    const stored = storedV5Documents.encode(document, emptyCarry(), () => null);
    const read = storedV5Documents.decode(stored);
    expect(read.document).toEqual(document);
    expect(read.upgraded).toBeUndefined();
    // A value the model holds exactly needs no exact form: reading fills nothing.
    expect(read.carry).toEqual(emptyCarry());
    // An entry an earlier build stored holds the model of version 4, whose elements held their paint order, their
    // transform in millimetres and degrees, their opacity as a fraction and their paint in the v4 form insert wrote (story E3-11).
    // Its media in millimetres, as `defaultDocument` made it before story E3-14 split it into the page and the profile.
    const { format: _f, version: _v, pages: _p, outputs: _o, defaultOutput: _d, ...model } = structuredClone(document);
    const entry = {
      ...storedDefault(document.createdAt),
      ...model,
      elements: activePage(document).elements.map((item) => {
        const { stroke, ...rest } = item as ShapeElement;
        return {
          ...rest,
          zIndex: 0,
          transform: transformInMm(item.transform),
          opacity: fromPermille(item.opacity!),
          strokeWidth: fromMicrometres(stroke!.width),
          filled: false,
          fillColor: '#000000',
        };
      }),
    };
    const legacy = storedV5Documents.decode(entry);
    expect(legacy.document).toEqual(document);
    expect(legacy.upgraded).toEqual(toSdkDocument(document, emptyCarry()));
  });
});
