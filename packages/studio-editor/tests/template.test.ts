// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import corpus from '../../../../mb-studio-sdk/fixtures/template/corpus.json';
import { mapCsvFields, parseCsv } from '../src/index.js';
import { evaluators, thrown } from './helpers/template-engine.js';
describe('shared SDK template parity', () => {
  it('parses quoted CSV and explicit field maps', () => {
    const parsed = parseCsv('source,city\n"Doe, Jane",Paris\n');
    expect(parsed).toEqual({ fields: ['source', 'city'], records: [{ source: 'Doe, Jane', city: 'Paris' }] });
    expect(mapCsvFields(parsed.records, { name: 'source', place: 'city' })).toEqual([
      { name: 'Doe, Jane', place: 'Paris' },
    ]);
  });
});

// Each case runs against the TypeScript evaluator and the engine's (story E3-22). An error is matched on its text as
// the panels show it: TypeScript's message, which the engine gives as a lenient column's text (`explainTemplate`).
describe.each(evaluators)('shared SDK template parity ($name)', ({ evaluate, explain }) => {
  it.each(corpus.cases)('$name matches the canonical SDK corpus', (entry) => {
    const context = { record: entry.fields as Record<string, string>, locale: entry.locale, currentDate: entry.date };
    if ('error' in entry) {
      expect(thrown(() => evaluate(entry.template, context))).toBeDefined();
      expect(explain(entry.template, context)).toEqual({ error: expect.stringContaining(entry.error as string) });
    } else expect(evaluate(entry.template, context)).toBe(entry.output);
  });
  it('rejects transforms outside the allowlist', () => {
    const context = { record: { name: 'Ada' } };
    expect(thrown(() => evaluate('{{name|eval}}', context))).toBeDefined();
    expect(explain('{{name|eval}}', context)).toEqual({ error: expect.stringContaining('unknown transform: eval') });
  });
  it('decimals:N keeps only the digits a value needs', () => {
    const run = (value: string, locale = 'en') => evaluate('{{v|decimals:2}}', { record: { v: value }, locale });
    expect(run('30.0')).toBe('30');
    expect(run('30')).toBe('30');
    expect(run('4.5')).toBe('4.5');
    expect(run('4.50')).toBe('4.5');
    expect(run('4.256')).toBe('4.26');
    expect(run('-0.001')).toBe('0');
    expect(run('2.675', 'fr-FR')).toBe('2,68');
    expect(thrown(() => run('abc'))).toBeDefined();
  });
});
