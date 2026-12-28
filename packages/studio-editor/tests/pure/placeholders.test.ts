// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { documentFields, documentInputs, placeholderFields } from '../../src/core/template/placeholders.js';
import { activePage, defaultDocument } from '../../src/model/model.js';

describe('placeholderFields', () => {
  it('collects unique field names in order and ignores transforms and built-ins', () => {
    expect(placeholderFields(['{{name | upper}} {{price|number:2}}', '{{@date}} {{ name }}', 'plain'])).toEqual([
      'name',
      'price',
    ]);
  });
  it('reads the text, barcode and qr elements of a document', () => {
    const document = defaultDocument();
    activePage(document).elements = [
      { ...activePage(document).elements[0], id: 't', type: 'text', story: 't' } as never,
      { ...activePage(document).elements[0], id: 'b', type: 'barcode', data: '{{sku}}' } as never,
      { ...activePage(document).elements[0], id: 'r', type: 'rectangle' } as never,
    ];
    // A text frame's text is its story's (story E3-12).
    document.stories = [{ id: 't', defaults: { font: 'sans', size: 4000 }, text: '{{name}}' }];
    expect(documentFields(document)).toEqual(['name', 'sku']);
  });
  it('only asks for template inputs used by the layout and its formula dependencies', () => {
    const document = defaultDocument();
    activePage(document).elements = [
      { type: 'text', story: 't' } as never,
      { type: 'qr-code', data: '{{ticket}}' } as never,
      { type: 'barcode', data: '{{ticket}}' } as never,
    ];
    document.stories = [{ id: 't', defaults: { font: 'sans', size: 4000 }, text: '{{formatted}} {{@date}}' }];
    const derived = [
      { name: 'full', expression: '{{first}} {{last}}' },
      { name: 'formatted', expression: '{{full | upper}}' },
      { name: 'unused', expression: '{{sensitive}}' },
    ];
    document.data = {
      fields: [{ key: 'ticket' }, { key: 'first' }, { key: 'last' }, { key: 'sensitive' }],
      records: [],
      previewRecord: 0,
      derived,
    };
    expect(documentInputs(document)).toEqual({ fields: ['ticket', 'first', 'last'], derived: derived.slice(0, 2) });
  });
});
