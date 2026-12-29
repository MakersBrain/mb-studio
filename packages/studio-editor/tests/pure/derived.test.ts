// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import type { LabelData } from '../../src/model/model.js';
import { allFieldNames, validateDerivedField } from '../../src/core/template/context.js';
import { resolvedRecords } from '../../src/core/template/derived.js';
import { defaultDocument } from '../../src/model/model.js';
import { withElements } from '../helpers/text.js';
import { evaluators, thrown } from '../helpers/template-engine.js';

const template: LabelData = {
  fields: [{ key: 'name' }, { key: 'price' }],
  records: [
    { name: 'Jam', price: '4.5' },
    { name: 'Tea', price: '3' },
  ],
  previewRecord: 0,
  derived: [
    { name: 'price_short', expression: '{{price | number:0}} €' },
    { name: 'line', expression: '{{name | upper}} · {{price_short}}' },
  ],
};

// Each case runs against the TypeScript evaluator and the engine's (story E3-22).
describe.each(evaluators)('derived fields ($name)', (evaluator) => {
  it('resolves derived columns in order so later ones can use earlier ones', () => {
    expect(evaluator.resolveRecord(template, template.records[0])).toEqual({
      name: 'Jam',
      price: '4.5',
      price_short: '5 €',
      line: 'JAM · 5 €',
    });
    expect(template.records.map((record) => evaluator.resolveRecord(template, record).line)).toEqual([
      'JAM · 5 €',
      'TEA · 3 €',
    ]);
    if (evaluator.name === 'TypeScript')
      expect(resolvedRecords(template).map((record) => record.line)).toEqual(['JAM · 5 €', 'TEA · 3 €']);
    expect(allFieldNames(template)).toEqual(['name', 'price', 'price_short', 'line']);
  });
  it('returns the raw record untouched when nothing is derived', () => {
    const record = { name: 'Jam' };
    expect(evaluator.resolveRecord({ ...template, derived: [] }, record)).toBe(record);
  });
  it('throws on a broken formula unless lenient, which shows the error in the cell', () => {
    const broken: LabelData = { ...template, derived: [{ name: 'x', expression: '{{missing}}' }] };
    const error = thrown(() => evaluator.resolveRecord(broken, template.records[0]));
    // TypeScript throws the text the cell shows; the engine its coded error, of the same text in the cell.
    if (evaluator.name === 'TypeScript') expect(error).toEqual(new Error('unknown field: missing'));
    else expect(error).toMatchObject({ code: 'template.unknown_field' });
    expect(evaluator.resolveRecord(broken, template.records[0], { lenient: true }).x).toContain(
      'unknown field: missing',
    );
  });
  it('materialises elements with derived values', async () => {
    const document = defaultDocument();
    document.data = template;
    withElements(document, [
      {
        id: 't',
        name: 't',
        type: 'text',
        text: '{{line}}',
        fontFamily: 'sans-serif',
        fontSize: 4,
        fontWeight: 400,
        horizontalAlign: 'left',
        verticalAlign: 'top',
        overflow: 'clip',
        transform: { x: 0, y: 0, width: 20_000, height: 5_000, rotation: 0 },
        visible: true,
        locked: false,
      },
    ]);
    const result = await evaluator.materializeRecord(document, 1);
    expect(result.stories[0].text).toBe('TEA · 3 €');
  });
});

// The column checks evaluate nothing: `context.ts` keeps them (story E3-22), and the engine checks the formula.
describe('derived field names', () => {
  it('validates names and formulas', () => {
    expect(validateDerivedField(template, { name: 'price', expression: '{{price}}' })).toContain(
      'already a data column',
    );
    expect(validateDerivedField(template, { name: 'line', expression: '{{price}}' })).toContain(
      'already a derived column',
    );
    expect(validateDerivedField(template, { name: 'line', expression: '{{price}}' }, 'line')).toBeUndefined();
    expect(validateDerivedField(template, { name: '{{x}}', expression: '{{price}}' })).toContain('plain column name');
    expect(validateDerivedField(template, { name: 'total', expression: 'no fields' })).toContain('at least one');
    expect(validateDerivedField(template, { name: 'total', expression: '{{price}}' })).toBeUndefined();
  });
});
