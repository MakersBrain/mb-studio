// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import {
  activePage,
  createEditorStore,
  defaultDocument,
  updateDocument,
  withPage,
  type LabelDocument,
} from '../src/index.js';
import { emptyCarry } from '../src/core/v5-carry.js';
import { pageHeight, type PreviewSource } from '../src/ui/canvas/preview-source.js';
import { setPage } from './helpers/page.js';

/** A continuous roll 50 mm wide stored with the length `height`, whose length fits its content. */
function roll(height: number): LabelDocument {
  return setPage(defaultDocument(), {
    shape: 'continuous',
    height,
    continuous: {
      version: 1,
      lengthMode: 'fit-content',
      fixedLengthMm: 30,
      leadingMarginMm: 2,
      trailingMarginMm: 2,
      batchLengthMode: 'per-record',
    },
  });
}
/** The preview of `document` as the proof preview prepares it, measured `length` long. */
function prepared(document: LabelDocument, length: number): LabelDocument {
  return withPage(document, { size: { ...activePage(document).size, height: length * 1000 } });
}

describe('the page height of the canvas', () => {
  it('is a continuous label’s prepared length, from the preview of the open document, edits since included', () => {
    const editor = createEditorStore(roll(44.67));
    const source: PreviewSource = { editor, document: editor.document, session: editor.documentSession };
    const preview = prepared(editor.document, 52.5);
    expect(pageHeight(editor, preview, source)).toBe(52.5);
    // An edit made while the next preview waits for its debounce keeps the last one.
    editor.execute(updateDocument({ title: 'Edited while the preview waits' }));
    expect(editor.document).not.toBe(source.document);
    expect(pageHeight(editor, preview, source)).toBe(52.5);
  });

  it('is the stored length of a continuous label opened after another, until its own preview arrives', () => {
    const editor = createEditorStore(defaultDocument());
    // The preview of the 50 by 30 mm label the editor opened with.
    const source: PreviewSource = { editor, document: editor.document, session: editor.documentSession };
    const preview = prepared(editor.document, 30);
    editor.replace(roll(44.67), emptyCarry());
    expect(pageHeight(editor, preview, source)).toBe(44.67);
    // A continuous label opened after another continuous label, as a short roll, and the same file opened again.
    const short = roll(9.76);
    editor.replace(short, emptyCarry());
    const shortSource: PreviewSource = { editor, document: editor.document, session: editor.documentSession };
    const shortPreview = prepared(editor.document, 9.76);
    editor.replace(roll(44.67), emptyCarry());
    expect(pageHeight(editor, shortPreview, shortSource)).toBe(44.67);
    editor.replace(short, emptyCarry());
    expect(pageHeight(editor, shortPreview, shortSource)).toBe(9.76);
    expect(pageHeight(editor, undefined, undefined)).toBe(9.76);
  });

  it('is never the length of a preview made for another editor, whatever its session', () => {
    const original = createEditorStore(defaultDocument());
    const source: PreviewSource = { editor: original, document: original.document, session: original.documentSession };
    const copy = createEditorStore(roll(44.67));
    expect(copy.documentSession).toBe(source.session);
    expect(pageHeight(copy, prepared(original.document, 30), source)).toBe(44.67);
  });

  it('keeps the preview of the design a saved copy carries into a new session', () => {
    const editor = createEditorStore(roll(30));
    const source: PreviewSource = { editor, document: editor.document, session: editor.documentSession };
    const preview = prepared(editor.document, 44.67);
    editor.fork('copy', editor.document);
    expect(editor.documentSession).not.toBe(source.session);
    expect(editor.document.id).toBe('copy');
    expect(pageHeight(editor, preview, source)).toBe(44.67);
  });

  it('is the media height of a label of any other shape, whatever the preview holds', () => {
    const editor = createEditorStore(roll(44.67));
    const source: PreviewSource = { editor, document: editor.document, session: editor.documentSession };
    const preview = prepared(editor.document, 44.67);
    const label = defaultDocument();
    setPage(label, { height: 40, width: 80 });
    editor.replace(label, emptyCarry());
    expect(pageHeight(editor, preview, source)).toBe(40);
    const same: PreviewSource = { editor, document: editor.document, session: editor.documentSession };
    expect(pageHeight(editor, prepared(editor.document, 12), same)).toBe(40);
  });
});
