// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PROFILE_DPI,
  activePage,
  createEditorStore,
  defaultDocument,
  defaultProfile,
  documentDpi,
  fromSdkDocument,
  pageShape,
  registrationMarks,
  toSdkDocument,
  updatePageSetup,
  withPageElements,
  withPageSetup,
  withProfile,
  type ImageElement,
  type LabelDocument,
} from '../src/index.js';
import { continuousSettings } from '../src/core/continuous.js';
import type { PageSetup } from '../src/core/page-setup.js';
import { printRaster } from '../src/core/raster.js';
import { emptyCarry } from '../src/core/v5-carry.js';
import { shownPaperColour } from '../src/core/v5-media.js';
import { resolveContinuousDocument } from '../src/output/continuous-media.js';
import type { EditorStore } from '../src/ui/store.svelte.js';
import { transformFromMm } from '../src/model/units.js';
import { setPage } from './helpers/page.js';
import { serializeV5Document } from '../src/formats/v5-file.js';

type EditorState = { mediaLayout?: Record<string, unknown>; continuousSettings?: Record<string, unknown> };
const stateOf = (document: LabelDocument, carry = emptyCarry()) =>
  toSdkDocument(document, carry).extensions['makersbrain.editor:state'] as EditorState;
/** The v5 file of `document` written with `carry`, read back: the document and the carry it reads with. */
function reread(document: LabelDocument, carry = emptyCarry()) {
  const file = toSdkDocument(document, carry);
  const read = emptyCarry();
  return { file, document: fromSdkDocument(JSON.parse(JSON.stringify(file)), read), carry: read };
}

describe('the page and the output profile (story E3-14)', () => {
  it('gives a new document one page and one thermal profile, as the converter maps a v5 file', () => {
    const document = defaultDocument('2026-12-28T00:00:00Z');
    expect(document.pages).toEqual([
      {
        id: 'page-1',
        size: { width: 50_000, height: 30_000 },
        safeArea: { x: 0, y: 0, width: 50_000, height: 30_000 },
        elements: [],
      },
    ]);
    expect(document.outputs).toEqual([
      {
        id: 'thermal',
        name: 'Thermal 50 × 30 mm, 203 dpi',
        kind: 'thermal',
        colour: { space: 'mono' },
        dpi: 203,
        raster: { dither: 'auto', threshold: 128 },
      },
    ]);
    expect(activePage(document)).toBe(document.pages[0]);
    expect(defaultProfile(document)).toBe(document.outputs[0]);
    expect(document).not.toHaveProperty('media');
    expect(document).not.toHaveProperty('elements');
  });

  it("takes the document's dpi from the default profile, and 300 from a profile without one", () => {
    const document = defaultDocument();
    expect(documentDpi(document)).toBe(203);
    const pdf = { id: 'pdf', name: 'PDF', kind: 'pdf' as const, colour: { space: 'srgb' as const } };
    const both = { ...document, outputs: [...document.outputs, pdf], defaultOutput: 'pdf' };
    expect(defaultProfile(both)).toBe(pdf);
    expect(documentDpi(both)).toBe(DEFAULT_PROFILE_DPI);
    expect(documentDpi(withProfile(document, { dpi: undefined }))).toBe(300);
    expect(documentDpi({ ...both, defaultOutput: 'thermal' })).toBe(203);
  });

  it("reads a v5 file's media into the page and the profile, and writes the same file back", () => {
    const source = setPage(defaultDocument('2026-12-28T00:00:00Z'), {
      width: 40,
      height: 40,
      dpi: 300,
      shape: 'round',
      bleedMm: 1.5,
      safeArea: { x: 2, y: 2, width: 36, height: 36 },
      printableBounds: { x: 1, y: 0, width: 38, height: 40 },
      registrationMarks: true,
      paperColor: '#fdf6e3',
      background: '#f5f0e6',
    });
    const carry = emptyCarry();
    carry.document.orientation = 'portrait';
    carry.document.showCutLine = true;
    const { file, document, carry: read } = reread(source, carry);
    expect(file.media).toMatchObject({
      width: 40_000,
      height: 40_000,
      dpi: 300,
      orientation: 'portrait',
      shape: 'round',
      printableBounds: { x: 1_000, y: 0, width: 38_000, height: 40_000 },
      background: '#f5f0e6',
    });
    expect(activePage(document)).toEqual({
      id: 'page-1',
      size: { width: 40_000, height: 40_000 },
      bleed: 1_500,
      safeArea: { x: 2_000, y: 2_000, width: 36_000, height: 36_000 },
      paperColor: '#fdf6e3',
      background: { type: 'solid', color: '#f5f0e6' },
      trim: { shape: 'round' },
      elements: [],
    });
    expect(defaultProfile(document)).toEqual({
      id: 'thermal',
      name: 'Thermal 40 × 40 mm, 300 dpi',
      kind: 'thermal',
      colour: { space: 'mono' },
      dpi: 300,
      raster: { dither: 'auto', threshold: 128 },
      media: { printableBounds: { x: 1_000, y: 0, width: 38_000, height: 40_000 } },
      marks: { registration: 'generic' },
    });
    expect(pageShape(document)).toBe('round');
    // The orientation and Show cut line have no place in v6: the carry keeps them for the next save.
    expect(read.document).toMatchObject({ orientation: 'portrait', showCutLine: true });
    expect(JSON.stringify(toSdkDocument(document, read))).toBe(JSON.stringify(file));
  });

  it('keeps out of the carry what the writer falls back to, and Show cut line out of a file that had none', () => {
    const { file, carry } = reread(defaultDocument());
    expect(file.media.orientation).toBe('landscape');
    expect(stateOf(defaultDocument()).mediaLayout?.showCutLine).toBe(false);
    expect(carry).toEqual(emptyCarry());
    const state = file.extensions['makersbrain.editor:state'] as EditorState;
    delete state.mediaLayout!.showCutLine;
    const read = emptyCarry();
    const document = fromSdkDocument(JSON.parse(JSON.stringify(file)), read);
    expect(read.document.showCutLine).toBeNull();
    expect(stateOf(document, read).mediaLayout).not.toHaveProperty('showCutLine');
  });

  it('prints registration marks as the file says, and none where it says nothing', () => {
    const document = defaultDocument();
    expect(registrationMarks(document)).toBeUndefined();
    expect(stateOf(document).mediaLayout).not.toHaveProperty('registrationMarks');
    for (const marks of [true, false]) {
      const set = withPageSetup(document, { registrationMarks: marks });
      expect(defaultProfile(set).marks).toEqual({ registration: marks ? 'generic' : 'none' });
      expect(registrationMarks(set)).toBe(marks);
      expect(stateOf(set).mediaLayout?.registrationMarks).toBe(marks);
      expect(defaultProfile(reread(set).document).marks).toEqual(defaultProfile(set).marks);
    }
  });

  it('renames a thermal profile still named after its page and dpi, and keeps a name the user gave', () => {
    const resized = withPageSetup(defaultDocument(), { width: 62, dpi: 300 });
    expect(defaultProfile(resized).name).toBe('Thermal 62 × 30 mm, 300 dpi');
    const named = withProfile(resized, { name: 'Shop roll' });
    expect(defaultProfile(withPageSetup(named, { height: 100 })).name).toBe('Shop roll');
  });

  it('keeps the roll settings of a label that stops being continuous, and gives them back', () => {
    const settings = {
      version: 1 as const,
      lengthMode: 'fit-content' as const,
      fixedLengthMm: 0,
      leadingMarginMm: 3,
      trailingMarginMm: 4,
      batchLengthMode: 'uniform-longest' as const,
    };
    const roll = setPage(defaultDocument(), { shape: 'continuous', continuous: settings });
    const carry = emptyCarry();
    const rectangle = updatePageSetup({ shape: 'rectangle' }, carry).apply(roll);
    expect(pageShape(rectangle)).toBe('rectangle');
    expect(defaultProfile(rectangle).media?.continuous).toBeUndefined();
    // As the editor kept them in its media before E3-14, the file keeps them in its editor state.
    expect(stateOf(rectangle, carry).continuousSettings).toEqual(settings);
    const { document: read, carry: readCarry } = reread(rectangle, carry);
    expect(defaultProfile(read).media?.continuous).toBeUndefined();
    expect(readCarry.document.heldContinuous).toEqual(defaultProfile(roll).media?.continuous);
    const again = updatePageSetup({ shape: 'continuous' }, readCarry).apply(read);
    expect(defaultProfile(again).media?.continuous).toEqual(defaultProfile(roll).media?.continuous);
  });

  it('keeps each image’s dither and inversion as its raster hint, and prints with the dither v5 prefers', () => {
    const image = (id: string, dither: 'bayer' | 'atkinson', invert?: boolean): ImageElement => ({
      id,
      name: id,
      type: 'image',
      resource: 'a'.repeat(64),
      fit: 'contain',
      rasterHint: { dither, threshold: 100, ...(invert !== undefined ? { invert } : {}) },
      transform: transformFromMm({ x: 0, y: 0, width: 10, height: 10, rotation: 0 }),
      visible: true,
      locked: false,
    });
    const document = withPageElements(defaultDocument(), [image('first', 'bayer'), image('second', 'atkinson', true)]);
    expect(defaultProfile(document).raster).toEqual({ dither: 'auto', threshold: 128 });
    expect(printRaster(document)).toEqual({ dither: 'atkinson', threshold: 100 });
    const file = toSdkDocument(document, emptyCarry());
    expect(file.extensions['makersbrain.render:dither']).toEqual({ algorithm: 'atkinson', threshold: 100 });
    expect(file.extensions['makersbrain.render:images']).toEqual({ second: { invert: true } });
    const read = fromSdkDocument(JSON.parse(JSON.stringify(file)));
    expect(activePage(read).elements.map((element) => (element as ImageElement).rasterHint)).toEqual([
      { dither: 'bayer', threshold: 100, invert: false },
      { dither: 'atkinson', threshold: 100, invert: true },
    ]);
    expect(defaultProfile(read).raster).toEqual({ dither: 'auto', threshold: 128 });
    expect(printRaster(withPageElements(read, []))).toEqual({ dither: 'auto', threshold: 128 });
  });
});

describe('Show cut line (story E3-14)', () => {
  it('is a view setting: switching it is no undo step and leaves the document as it is', async () => {
    const editor = createEditorStore(defaultDocument());
    const document = editor.document;
    expect(editor.view.showCutLine).toBe(false);
    editor.setShowCutLine(true);
    expect(editor.view.showCutLine).toBe(true);
    expect(editor.document).toBe(document);
    expect(editor.canUndo).toBe(false);
    // The file still keeps it, in its editor state, as it did when the media held it.
    const saved = JSON.parse(await serializeV5Document(editor.document, editor.carry));
    expect(saved.extensions['makersbrain.editor:state'].mediaLayout.showCutLine).toBe(true);
    const read = emptyCarry();
    const reopened = fromSdkDocument(saved, read);
    const other = createEditorStore(defaultDocument());
    other.replace(reopened, read);
    expect(other.view.showCutLine).toBe(true);
    other.replace(defaultDocument(), emptyCarry());
    expect(other.view.showCutLine).toBe(false);
  });

  it('goes to the carry when a view set by `setView` changes it, and leaves a file without it as it was read', () => {
    const read = emptyCarry();
    read.document.showCutLine = null;
    const editor = createEditorStore(defaultDocument(), read);
    // A working copy takes the view of the label it was made from (`useData`), the same Show cut line included.
    editor.setView({ ...editor.view, zoomMode: 'fit' });
    expect(editor.carry.document.showCutLine).toBeNull();
    editor.setView({ showCutLine: true });
    expect(editor.view.showCutLine).toBe(true);
    expect(editor.carry.document.showCutLine).toBe(true);
    expect(editor.canUndo).toBe(false);
  });
});

/**
 * The Media & zones dialog, the printer panels and undo, through the editor as the app runs them (story E3-14, its
 * review): what the carry holds beside the page and its profile follows undo and redo, a value the dialog gives is
 * the label's own, and the file and the print come out as the editor made them before E3-14.
 */
describe('the page setup, undo and the carry (story E3-14)', () => {
  type File = { extensions: Record<string, Record<string, unknown>> };
  /** `document` saved as a v5 file, its editor state changed by `edit`, and opened in the editor. */
  function open(document: LabelDocument, edit: (state: Record<string, unknown>) => void = () => {}) {
    const file = JSON.parse(JSON.stringify(toSdkDocument(document, emptyCarry()))) as File;
    edit(file.extensions['makersbrain.editor:state']);
    const carry = emptyCarry();
    return createEditorStore(fromSdkDocument(file, carry), carry);
  }
  // As MediaPanel.svelte and App.svelte change the page.
  const media = (editor: EditorStore, setup: PageSetup) => editor.execute(updatePageSetup(setup, editor.carry));
  const roll = (editor: EditorStore, patch: Partial<ReturnType<typeof continuousSettings>>) =>
    media(editor, {
      continuous: { ...continuousSettings(editor.document), ...patch },
      ...(patch.fixedLengthMm === undefined ? {} : { height: patch.fixedLengthMm }),
    });
  const printer = (editor: EditorStore, width: number, height: number) =>
    media(editor, { width, height, shape: 'continuous', rollDefaults: true });
  const saved = async (editor: EditorStore) => await serializeV5Document(editor.document, editor.carry);
  const savedState = async (editor: EditorStore) =>
    (JSON.parse(await saved(editor)) as File).extensions['makersbrain.editor:state'] as EditorState;
  const length = (editor: EditorStore) => resolveContinuousDocument(editor.document).resolvedLengthMm;
  const rectangle = () => setPage(defaultDocument('2026-12-28T00:00:00Z'), { width: 56, height: 40 });
  /** A continuous file without roll settings of its own, as Home and the printer panels make one. */
  const bareRoll = () =>
    open(setPage(defaultDocument('2026-12-28T00:00:00Z'), { shape: 'continuous' }), (state) => {
      delete state.continuousSettings;
    });

  it('restores on undo the roll settings a label holds, so the label prints as long as it did', async () => {
    const plain = open(rectangle());
    const held = open(rectangle(), (state) => {
      state.continuousSettings = { ...defaultContinuousSettingsAt(33), leadingMarginMm: 1.5 };
    });
    for (const [editor, expected] of [
      [plain, 50],
      [held, 33],
    ] as const) {
      const unedited = await saved(editor);
      media(editor, { shape: 'continuous' });
      media(editor, { shape: 'rectangle' });
      editor.undo();
      editor.undo();
      expect(await saved(editor)).toBe(unedited);
      media(editor, { height: 50 });
      media(editor, { shape: 'continuous' });
      expect(length(editor)).toBe(expected);
    }
  });

  it('writes the file it opened with after undoing a continuous label made a rectangle', async () => {
    for (const editor of [bareRoll(), open(rectangle())]) {
      const unedited = await saved(editor);
      if (pageShape(editor.document) !== 'continuous') media(editor, { shape: 'continuous' });
      media(editor, { shape: 'rectangle' });
      while (editor.canUndo) editor.undo();
      expect(await saved(editor)).toBe(unedited);
      // Redone, the rectangle holds the roll settings again, as the editor's media did.
      while (editor.canRedo) editor.redo();
      expect(pageShape(editor.document)).toBe('rectangle');
    }
  });

  it('gives back on undo a paper colour the page holds as hex, as the file wrote it', async () => {
    for (const colour of ['tomato', 'rgb(250, 248, 240)']) {
      const editor = open(rectangle(), (state) => {
        state.mediaLayout = { ...(state.mediaLayout as object), paperColor: colour };
      });
      const unedited = await saved(editor);
      media(editor, { paperColor: '#ff0000' });
      expect((await savedState(editor)).mediaLayout?.paperColor).toBe('#ff0000');
      editor.undo();
      expect(shownPaperColour(editor.document, editor.carry)).toBe(colour);
      expect(await saved(editor)).toBe(unedited);
      editor.redo();
      expect((await savedState(editor)).mediaLayout?.paperColor).toBe('#ff0000');
    }
  });

  it("makes the roll settings the dialog gives the label's own, so they no longer follow its height", async () => {
    // Cut length 45, as long as the page it sets, then a rectangle 30 mm high made continuous again: 45 mm.
    const cut = bareRoll();
    roll(cut, { fixedLengthMm: 45 });
    expect((await savedState(cut)).continuousSettings).toEqual(defaultContinuousSettingsAt(45));
    media(cut, { shape: 'rectangle' });
    media(cut, { height: 30 });
    media(cut, { shape: 'continuous' });
    expect(length(cut)).toBe(45);
    // A leading margin changed and changed back is the label's own, and a printer's roll keeps it.
    const margin = bareRoll();
    roll(margin, { leadingMarginMm: 3 });
    roll(margin, { leadingMarginMm: 2 });
    printer(margin, 62, 29);
    expect(length(margin)).toBe(30);
    expect((await savedState(margin)).continuousSettings).toEqual(defaultContinuousSettingsAt(30));
    // Cut length 45 then a printer's 62 x 29 roll: 45 mm.
    const thenPrinter = bareRoll();
    roll(thenPrinter, { fixedLengthMm: 45 });
    printer(thenPrinter, 62, 29);
    expect(length(thenPrinter)).toBe(45);
    // A continuous stock in the dialog writes the defaults for its height as the label's own.
    const stock = bareRoll();
    media(stock, { width: 62, height: 40, shape: 'continuous' });
    expect((await savedState(stock)).continuousSettings).toEqual(defaultContinuousSettingsAt(40));
    // The printer panels' roll still follows the page.
    const follows = bareRoll();
    printer(follows, 62, 29);
    expect(length(follows)).toBe(29);
    expect((await savedState(follows)).continuousSettings).toBeUndefined();
  });

  it('writes a value typed finer than a micrometre as typed, and keeps the exact form of the fields left alone', async () => {
    const bleed = open(rectangle(), (state) => {
      state.mediaLayout = { ...(state.mediaLayout as object), bleedMm: 1.23456 };
    });
    media(bleed, { bleedMm: 1.2345678 });
    expect((await savedState(bleed)).mediaLayout?.bleedMm).toBe(1.2345678);
    media(bleed, { bleedMm: 1.5 });
    expect((await savedState(bleed)).mediaLayout?.bleedMm).toBe(1.5);
    bleed.undo();
    expect((await savedState(bleed)).mediaLayout?.bleedMm).toBe(1.2345678);
    const settings = open(setPage(defaultDocument('2026-12-28T00:00:00Z'), { shape: 'continuous' }), (state) => {
      state.continuousSettings = { ...defaultContinuousSettingsAt(40.0006), leadingMarginMm: 2.0004 };
    });
    roll(settings, { trailingMarginMm: 0 });
    expect((await savedState(settings)).continuousSettings).toEqual({
      ...defaultContinuousSettingsAt(40.0006),
      leadingMarginMm: 2.0004,
      trailingMarginMm: 0,
    });
    roll(settings, { leadingMarginMm: 2.5 });
    expect((await savedState(settings)).continuousSettings).toMatchObject({
      fixedLengthMm: 40.0006,
      leadingMarginMm: 2.5,
    });
    // A resized safe area keeps the insets the file held.
    const area = open(rectangle(), (state) => {
      state.mediaLayout = { safeArea: { x: 3.0004, y: 2.9996, width: 53.9992, height: 34.0001 } };
    });
    media(area, { width: 70 });
    expect((await savedState(area)).mediaLayout?.safeArea).toEqual({
      x: 3.0004,
      y: 2.9996,
      width: 70 - (56 - 53.9992),
      height: 34.0001,
    });
  });

  it('writes the preferred lengths after the batch length, as the dialog added them', async () => {
    const editor = bareRoll();
    roll(editor, { preferredMinimumLengthMm: 10, preferredMaximumLengthMm: 200 });
    expect(Object.keys((await savedState(editor)).continuousSettings ?? {})).toEqual([
      'version',
      'lengthMode',
      'fixedLengthMm',
      'leadingMarginMm',
      'trailingMarginMm',
      'batchLengthMode',
      'preferredMinimumLengthMm',
      'preferredMaximumLengthMm',
    ]);
  });
});

/** The roll settings the editor gives a label `height` millimetres high. */
function defaultContinuousSettingsAt(height: number) {
  return {
    version: 1,
    lengthMode: 'fixed',
    fixedLengthMm: height,
    leadingMarginMm: 2,
    trailingMarginMm: 2,
    batchLengthMode: 'per-record',
  };
}
