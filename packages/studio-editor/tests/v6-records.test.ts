// SPDX-License-Identifier: AGPL-3.0-or-later
import * as studioNode from '@makersbrain/studio-sdk/node';
import { describe, expect, it } from 'vitest';
import { toV6Document } from '../src/core/v6-document.js';
import { type StudioSdkWasm } from '../src/engine/printer-sdk-adapter.js';
import { fieldsDocument } from '../src/engine/template-hosts.js';
import { recordDocument, recordError, templateDocument } from '../src/engine/v6-records.js';
import type { StudioDocument } from '../src/model/generated.js';
import { defaultDocument, type LabelDocument, type LineBox } from '../src/model/model.js';
import { transformFromMm } from '../src/model/units.js';
import { engine as inline } from './helpers/template-engine.js';
import { withElements } from './helpers/text.js';
import { studioMethods } from './helpers/studio-methods.js';

// Story E3-22: the adapter fills records with the engine's v6 functions, over the template as `templateDocument` sends
// it (through the `Engine` since story E3-21b), and gives back each filled document in the model's form (`recordDocument`), each error with the v5 code
// (`recordError`).

const text = (id: string, value: string) => ({
  id,
  name: id,
  type: 'text' as const,
  text: value,
  fontFamily: 'sans-serif',
  fontSize: 4,
  fontWeight: 400,
  horizontalAlign: 'left' as const,
  verticalAlign: 'top' as const,
  overflow: 'clip' as const,
  transform: transformFromMm({ x: 1, y: 1, width: 40, height: 10, rotation: 0 }),
  visible: true,
  locked: false,
});
const template = () => withElements(defaultDocument('2026-12-29T00:00:00Z'), [text('t', '{{c1}}')]);
/** `template` as the engine gave it back, its first page's elements replaced by `elements`. */
const filledWith = (source: LabelDocument, elements: unknown[]) => {
  const document = toV6Document(source) as StudioDocument;
  return { ...document, pages: [{ ...document.pages[0], elements }] } as unknown as StudioDocument;
};

describe('templateDocument', () => {
  it('sends the template without its records and with no columns, which filling a record reads neither of', () => {
    const document = template();
    document.data = {
      fields: [{ key: 'c1', label: 'Column 1' }],
      records: [{ c1: 'A' }, { c1: 'B' }],
      previewRecord: 1,
      derived: [{ name: 'd', expression: '{{c1 | upper}}' }],
    };
    expect(templateDocument(document).data).toEqual({
      fields: [],
      derived: [{ name: 'd', expression: '{{c1 | upper}}' }],
    });
  });

  it("sends its resources without their data, which the engine reads from the page's index (E3-21b)", () => {
    const document = template();
    const resource = { sha256: 'a'.repeat(64), name: 'logo.png', mediaType: 'image/png', byteLength: 3 };
    document.resources = [{ ...resource, dataBase64: 'AQID' } as LabelDocument['resources'][number]];
    expect(templateDocument(document).resources).toEqual([resource]);
  });

  it('fills a template of 600 columns, more than v6 holds, and lists its inputs', async () => {
    const document = template();
    const keys = Array.from({ length: 600 }, (_, index) => `c${index}`);
    const record = Object.fromEntries(keys.map((key) => [key, key.toUpperCase()]));
    document.data = { fields: keys.map((key) => ({ key })), records: [record], previewRecord: 0 };
    const methods = studioMethods(studioNode as unknown as StudioSdkWasm);
    const filled = await methods.materializeRecord(document, record, { locale: 'en', currentDate: '2026-12-29' });
    expect(filled.stories.map((story) => story.text)).toEqual(['C1']);
    expect(inline.fields(fieldsDocument(document)).inputs).toEqual(['c1']);
  });
});

describe('recordDocument', () => {
  const line = (id: string) => ({
    id,
    name: 'line',
    type: 'line',
    transform: { x: 0, y: 0, width: 10_000, height: 0, rotation: 0 },
    stroke: { paint: { type: 'solid', color: '#000000' }, width: 200 },
    visible: true,
    locked: false,
  });
  const box: LineBox = {
    line: { type: 'line', transform: { x: 0, y: 0, width: 10_000, height: 0, rotation: 0 } },
    box: { x: 0, y: -500, width: 10_000, height: 1_000, rotation: 0 },
  };

  it("restores a closing path command's values, which v6 leaves out", () => {
    const path = {
      id: 'p',
      name: 'path',
      type: 'path',
      transform: { x: 0, y: 0, width: 10_000, height: 10_000, rotation: 0 },
      commands: [{ kind: 'M', values: [0, 0] }, { kind: 'L', values: [1, 1] }, { kind: 'Z' }],
      visible: true,
      locked: false,
    };
    const document = recordDocument(filledWith(template(), [path]), template());
    const commands = (document.pages[0].elements[0] as unknown as { commands: unknown[] }).commands;
    expect(commands).toEqual([
      { kind: 'M', values: [0, 0] },
      { kind: 'L', values: [1, 1] },
      { kind: 'Z', values: [] },
    ]);
  });

  it("keeps the template's line boxes under the ids of the record's lines", () => {
    const source = { ...template(), lineBoxes: { l1: box } };
    expect(recordDocument(filledWith(source, [line('l1')]), source).lineBoxes).toEqual({ l1: box });
    // A record without the line keeps no box.
    expect(recordDocument(filledWith(source, []), source).lineBoxes).toBeUndefined();
  });

  it('looks up the box of a line a zone batch copied by the id of the line it copied', () => {
    const source = { ...template(), lineBoxes: { l1: box } };
    const copy = 'l1:record:3:zone:right';
    expect(recordDocument(filledWith(source, [line(copy)]), source, true).lineBoxes).toEqual({ [copy]: box });
  });
});

describe('recordError', () => {
  const wire = (code: string) => ({
    version: 1 as const,
    code,
    message: 'The engine refused the call.',
    details: { item: 2, field: '/data/derived/0/expression' },
  });

  it('gives the engine codes the v5 codes', () => {
    expect(recordError(wire('template.unknown_field')).code).toBe('materialize.template');
    expect(recordError(wire('document.invalid')).code).toBe('materialize.invalid_document');
    expect(recordError(wire('document.limit_exceeded')).code).toBe('materialize.limit_exceeded');
    expect(recordError(new Error('no wire error')).code).toBe('materialize.unknown');
  });

  it('gives a batch its item, and the call of a single record none', () => {
    expect(recordError(wire('template.unknown_field')).details).toEqual({ item: 2 });
    expect(recordError(wire('template.unknown_field'), true).details).toEqual({});
  });
});
