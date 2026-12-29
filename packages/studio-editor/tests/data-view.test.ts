// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { defaultDocument } from '../src/model/model.js';
import { emptyQuery, queryTable, type Condition } from '../src/data/query.js';
import * as studioNode from '@makersbrain/studio-sdk/node';
import { recordsFor, suggestMapping, prepareDraft, starterBindings } from '../src/data/mapping.js';
import { parseDocument, serializeDocument } from '../src/formats/files.js';
import { emptyCarry } from '../src/core/v5-carry.js';
import { createInlineHost } from '../src/engine/inline-host.js';
import { createStudioMethods } from '../src/engine/printer-sdk-adapter.js';
import type { StudioSdkWasm } from '../src/engine/printer-sdk-adapter.js';
import { fieldsDocument } from '../src/engine/template-hosts.js';
import type { LabelDocument } from '../src/model/model.js';

// The engine lists a layout's inputs and fills its records (story E3-22).
const studio = studioNode as unknown as StudioSdkWasm;
const engine = createInlineHost(studio);
const inputsOf = (layout: LabelDocument) => engine.fields(fieldsDocument(layout)).inputs;

const fields = ['SKU', 'Price', 'Date', 'Copies'];
const table = {
  fields,
  rows: [
    ['0018', '10', '2024-02-29', '4'],
    ['0018', '2,5', '2024-03-02', '2'],
    ['0023', '2.50', '2024-02-30', '0'],
    ['0034', '', '', ''],
  ],
};
const price: Condition = { field: 'Price', op: 'between', value: '2', end: '3' };
const date: Condition = { field: 'Date', op: 'dates', value: '2024-02-29', end: '2024-03-03' };
describe('data selection', () => {
  it('combines search with numeric and calendar ranges while keeping source display strings', () => {
    const q = { ...emptyQuery(), filters: [price, date] };
    expect(queryTable(table, q)).toEqual({ matches: [1], invalid: 2 });
    expect(queryTable(table, { ...q, any: true }).matches).toEqual([0, 1, 2]);
    expect(queryTable(table, { ...q, any: true, search: '18', column: 'SKU' }).matches).toEqual([0, 1]);
    expect(table.rows[1]).toEqual(['0018', '2,5', '2024-03-02', '2']);
  });
  it('keeps duplicates stable, puts invalid values last and flags stale columns or bad ranges', () => {
    const q = emptyQuery();
    expect(queryTable(table, { ...q, sort: { field: 'Price', mode: 'number', descending: false } }).matches).toEqual([
      1, 2, 0, 3,
    ]);
    expect(queryTable(table, { ...q, sort: { field: 'Price', mode: 'number', descending: true } }).matches).toEqual([
      0, 1, 2, 3,
    ]);
    expect(() => queryTable(table, { ...q, column: 'Missing' })).toThrow('missing');
    expect(() => queryTable(table, { ...q, filters: [{ ...date, end: '2024-02-30' }] })).toThrow('date');
  });
  it('keeps the working copy isolated, including formulas, constants and an explicit quantity column', async () => {
    const original = defaultDocument();
    const layout = prepareDraft(original, { fields: [{ key: 'sku' }], records: [], previewRecord: 0 }, 'Copies', [
      'code',
      'brand',
    ]).document;
    layout.data!.derived = [{ name: 'code', expression: '{{sku|prefix:ID-}}' }];
    const mapping = suggestMapping(inputsOf(layout), fields);
    expect(mapping.bindings).toContainEqual({ name: 'sku', source: 'SKU' });
    mapping.bindings.find((b) => b.name === 'brand')!.constant = 'Maker';
    mapping.quantity = 'Copies';
    const { data, quantity } = recordsFor(table, [1, 0], layout, mapping);
    expect(data.records).toEqual([
      { brand: 'Maker', sku: '0018', Copies: '2' },
      { brand: 'Maker', sku: '0018', Copies: '4' },
    ]);
    const draft = prepareDraft(layout, data, quantity, []);
    expect(layout.data!.records).toEqual([]);
    expect(draft.document.id).not.toBe(layout.id);
    const filled = await createStudioMethods(studio).materializeRecord(draft.document, data.records[1]);
    expect(filled.stories).toMatchObject([{ text: 'ID-0018' }, { text: 'Maker' }]);
    expect(parseDocument(await serializeDocument(draft.document, emptyCarry())).data).toMatchObject({
      quantityField: 'Copies',
      records: data.records,
    });
    expect(
      suggestMapping(inputsOf(layout), ['New column'], mapping).bindings.find((b) => b.name === 'sku')?.source,
    ).toBe('');
  });
  it('keeps source columns named Copies, avoids placeholder injection and uses an independent count', () => {
    const layout = defaultDocument();
    const source = { fields: ['Copies', '{{sku}}', '@date', '__proto__'], rows: [['2', 'abc', '123', 'id']] };
    const bindings = starterBindings(source.fields, layout);
    const mapped = recordsFor(source, [0], layout, { bindings, quantity: '', fixed: 5 });
    expect(mapped.quantity).toBe('Copies 2');
    expect(mapped.data.records[0]).toMatchObject({
      Copies: '2',
      'Copies 2': '5',
      'Field 2': 'abc',
      'Field 3': '123',
    });
    expect(Object.hasOwn(mapped.data.records[0], '__proto__')).toBe(true);
  });
});
