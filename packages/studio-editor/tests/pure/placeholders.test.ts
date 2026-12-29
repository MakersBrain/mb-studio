// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { placeholderFields } from '../../src/core/template/placeholders.js';
import { defaultDocument, type LabelDocument, type LabelElement } from '../../src/model/model.js';
import { transformFromMm } from '../../src/model/units.js';
import { withElements } from '../helpers/text.js';
import { evaluators } from '../helpers/template-engine.js';

/** What every element of these designs shares, which a valid design needs. */
const common = (id: string) => ({
  id,
  name: id,
  visible: true,
  locked: false,
  transform: transformFromMm({ x: 1, y: 1, width: 20, height: 10, rotation: 0 }),
});
/** A text written as a v4 text (`withElements`), which becomes a frame and its story. */
const text = (id: string, value: string) => ({
  ...common(id),
  type: 'text' as const,
  text: value,
  fontFamily: 'sans-serif',
  fontSize: 4,
  fontWeight: 400,
  horizontalAlign: 'left' as const,
  verticalAlign: 'top' as const,
  overflow: 'clip' as const,
});
const barcode = (id: string, data: string): LabelElement => ({
  ...common(id),
  type: 'barcode',
  data,
  symbology: 'code128',
  humanReadable: false,
});
const qr = (id: string, data: string): LabelElement => ({ ...common(id), type: 'qr-code', data, errorCorrection: 'M' });
const design = (elements: Parameters<typeof withElements>[1]): LabelDocument =>
  withElements(defaultDocument('2026-12-29T00:00:00Z'), elements);

// Each case runs against the TypeScript evaluator and the engine's `fields` (story E3-22).
describe.each(evaluators)('placeholderFields ($name)', (evaluator) => {
  it('collects unique field names in order and ignores transforms and built-ins', () => {
    const sources = ['{{name | upper}} {{price|number:2}}', '{{@date}} {{ name }}', 'plain'];
    if (evaluator.name === 'TypeScript') expect(placeholderFields(sources)).toEqual(['name', 'price']);
    const texts = design(sources.map((source, index) => text(`t${index}`, source)));
    expect(evaluator.fields(texts).placeholders).toEqual(['name', 'price']);
  });
  it('reads the text, barcode and qr elements of a document', () => {
    // A text frame's text is its story's (story E3-12).
    const document = design([
      text('t', '{{name}}'),
      barcode('b', '{{sku}}'),
      { ...common('r'), type: 'rectangle' } as LabelElement,
    ]);
    expect(evaluator.fields(document).placeholders).toEqual(['name', 'sku']);
  });
  it('only asks for template inputs used by the layout and its formula dependencies', () => {
    const document = design([text('t', '{{formatted}} {{@date}}'), qr('q', '{{ticket}}'), barcode('b', '{{ticket}}')]);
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
    const { inputs, derived: needed } = evaluator.fields(document);
    expect({ fields: inputs, derived: needed }).toEqual({
      fields: ['ticket', 'first', 'last'],
      derived: derived.slice(0, 2),
    });
  });
});
