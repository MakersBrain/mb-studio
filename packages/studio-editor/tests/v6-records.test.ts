// SPDX-License-Identifier: AGPL-3.0-or-later
import * as studioNode from '@makersbrain/studio-sdk/node';
import { describe, expect, it } from 'vitest';
import { createStudioMethods, type StudioSdkWasm } from '../src/engine/printer-sdk-adapter.js';
import { fieldsDocument } from '../src/engine/template-hosts.js';
import { templateBytes } from '../src/engine/v6-records.js';
import type { StudioDocument } from '../src/model/generated.js';
import { defaultDocument } from '../src/model/model.js';
import { transformFromMm } from '../src/model/units.js';
import { engine as inline } from './helpers/template-engine.js';
import { withElements } from './helpers/text.js';

// Story E3-22: the adapter fills records with the engine's v6 functions, over the template as `templateBytes` sends
// it.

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
const sent = (bytes: Uint8Array) => JSON.parse(new TextDecoder().decode(bytes)) as StudioDocument;
describe('templateBytes', () => {
  it('sends the template without its records and with no columns, which filling a record reads neither of', () => {
    const document = template();
    document.data = {
      fields: [{ key: 'c1', label: 'Column 1' }],
      records: [{ c1: 'A' }, { c1: 'B' }],
      previewRecord: 1,
      derived: [{ name: 'd', expression: '{{c1 | upper}}' }],
    };
    expect(sent(templateBytes(document)).data).toEqual({
      fields: [],
      derived: [{ name: 'd', expression: '{{c1 | upper}}' }],
    });
  });

  it('fills a template of 600 columns, more than v6 holds, and lists its inputs', async () => {
    const document = template();
    const keys = Array.from({ length: 600 }, (_, index) => `c${index}`);
    const record = Object.fromEntries(keys.map((key) => [key, key.toUpperCase()]));
    document.data = { fields: keys.map((key) => ({ key })), records: [record], previewRecord: 0 };
    const methods = createStudioMethods(studioNode as unknown as StudioSdkWasm);
    const filled = await methods.materializeRecord(document, record, { locale: 'en', currentDate: '2026-12-29' });
    expect(filled.stories.map((story) => story.text)).toEqual(['C1']);
    expect(inline.fields(fieldsDocument(document)).inputs).toEqual(['c1']);
  });
});
