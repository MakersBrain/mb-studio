// SPDX-License-Identifier: AGPL-3.0-or-later
import { readTexts, type V4Text } from '../../src/core/v5-text.js';
import { activePage, type LabelDocument, type LabelElement } from '../../src/model/model.js';

/** The fields of a v4 text a test may leave out, as the editor made new text. */
const V4_TEXT = {
  fontFamily: 'sans-serif',
  fontSize: 4,
  fontWeight: 400,
  horizontalAlign: 'left',
  verticalAlign: 'top',
  overflow: 'word-wrap',
} as const;

/**
 * Sets the elements of `document`, a text element written as before story E3-12 (a v4 text: its text, face and sizes
 * in millimetres on the element) becoming a frame and its story, as the v5 reader reads it, with the fonts of the
 * built-in face it names. Returns the document.
 */
export function withElements<T extends LabelDocument>(document: T, elements: (LabelElement | V4Text)[]): T {
  const v4 = elements.map((element) =>
    element.type === 'text' && !('story' in element) ? ({ ...V4_TEXT, ...element } as V4Text) : element,
  );
  const read = readTexts(v4, document.fonts, document, undefined);
  activePage(document).elements = read.elements;
  document.stories = read.stories;
  document.fonts = read.fonts;
  return document;
}
