// SPDX-License-Identifier: AGPL-3.0-or-later
import * as studioNode from '@makersbrain/studio-sdk/node';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createStudioMethods, type StudioSdkWasm } from '../src/engine/printer-sdk-adapter.js';
import { fieldsDocument, templateOptions, type TemplateHosts } from '../src/engine/template-hosts.js';
import { createTextFit } from '../src/ui/canvas/text-fit.js';
import { defaultDocument } from '../src/model/model.js';
import { transformFromMm } from '../src/model/units.js';
import { withElements } from './helpers/text.js';
import { printingTemplateHosts, TemplateEngine } from '../src/ui/data/template-engine.svelte.js';
import { engine as inline } from './helpers/template-engine.js';

/** The worker host over the inline host, each call answered a turn later, counted. */
function worker() {
  return {
    evaluate: vi.fn(async (...args: Parameters<typeof inline.evaluate>) => inline.evaluate(...args)),
    fields: vi.fn(async (...args: Parameters<typeof inline.fields>) => inline.fields(...args)),
    resolveRecord: vi.fn(async (...args: Parameters<typeof inline.resolveRecord>) => inline.resolveRecord(...args)),
  };
}
const answered = () => new Promise((resolve) => setTimeout(resolve, 40));
const context = { record: { name: 'Ada', price: '4.5' } };

// Story E3-22: the canvas and the panels evaluate through one `TemplateEngine` over the services' hosts.
describe('TemplateEngine', () => {
  it('answers at once from the inline host', () => {
    const engine = new TemplateEngine(() => ({ inline }));
    expect(engine.evaluate('{{name | upper}}', context)).toEqual({ value: 'ADA' });
    expect(engine.explain('{{nme}}', context)).toEqual({ error: 'unknown field: nme' });
    const data = { derived: [{ name: 'short', expression: '{{price | number:0}}' }] };
    expect(engine.resolveRecord(data, context.record)).toEqual({ value: { ...context.record, short: '5' } });
  });

  it('answers from the worker once it has answered, asking it once for each call', async () => {
    const host = worker();
    const engine = new TemplateEngine(() => ({ worker: host }));
    expect(engine.evaluate('{{name | upper}}', context)).toBeUndefined();
    expect(engine.explain('{{nme}}', context)).toBeUndefined();
    await answered();
    expect(engine.evaluate('{{name | upper}}', context)).toEqual({ value: 'ADA' });
    expect(engine.explain('{{nme}}', context)).toEqual({ error: 'unknown field: nme' });
    expect(host.evaluate).toHaveBeenCalledTimes(2);
    // Another worker, which replaced one that stopped, is asked again.
    const next = worker();
    const replaced = new TemplateEngine(() => ({ worker: next }));
    expect(replaced.evaluate('{{name | upper}}', context)).toBeUndefined();
    expect(next.evaluate).toHaveBeenCalledOnce();
  });

  it('gives a record without derived columns as it is, and nothing without an engine', async () => {
    const record = { name: 'Ada' };
    const kept = new TemplateEngine(() => undefined).resolveRecord({ derived: [] }, record);
    expect(kept && 'value' in kept && kept.value).toBe(record);
    const none = new TemplateEngine(() => undefined);
    expect(none.evaluate('{{name}}', context)).toBeUndefined();
    const derived = [{ name: 'upper', expression: '{{name | upper}}' }];
    expect(none.previewRecord({ fields: [], records: [record], previewRecord: 0 })).toBe(record);
    expect(none.previewRecord({ fields: [], records: [record], previewRecord: 0, derived })).toBeUndefined();
    expect(await none.resolveRecords({ derived }, [record])).toEqual([record]);
    const host = worker();
    expect(await new TemplateEngine(() => ({ worker: host })).resolveRecords({ derived }, [record])).toEqual([
      { name: 'Ada', upper: 'ADA' },
    ]);
  });
});

describe('printingTemplateHosts', () => {
  it("gives the services' hosts, or their SDK where it answers the template calls", () => {
    const hosts: TemplateHosts = { inline };
    expect(printingTemplateHosts({ templates: hosts })).toBe(hosts);
    const sdk = { ...worker(), render: vi.fn() };
    expect(printingTemplateHosts({ sdk: sdk as never })).toEqual({ worker: sdk });
    expect(printingTemplateHosts({ sdk: { render: vi.fn() } as never })).toBeUndefined();
    expect(printingTemplateHosts(undefined)).toBeUndefined();
  });
});

describe('fieldsDocument', () => {
  it('lists the fields of a design whose image the browser could not read back, which has no size', () => {
    const document = withElements(defaultDocument('2026-12-29T00:00:00Z'), [
      {
        id: 't',
        name: 't',
        type: 'text',
        text: '{{name}}',
        fontFamily: 'sans-serif',
        fontSize: 4,
        fontWeight: 400,
        horizontalAlign: 'left',
        verticalAlign: 'top',
        overflow: 'clip',
        transform: transformFromMm({ x: 1, y: 1, width: 20, height: 10, rotation: 0 }),
        visible: true,
        locked: false,
      },
    ]);
    document.resources = [{ sha256: 'a'.repeat(64), name: 'logo', mediaType: 'image/png', byteLength: 0 }];
    expect(fieldsDocument(document)).not.toHaveProperty('resources');
    expect(inline.fields(fieldsDocument(document)).inputs).toEqual(['name']);
  });
});

// Decision 18 of the E3 stories: every record is filled, and every template evaluated, in the browser's language and
// on today's date in its time zone, so that the canvas and the panels show what every output prints.
describe('the locale and date of every record (decision 18)', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  /** A French browser on 2026-12-29, a little before midnight in its time zone. */
  function frenchEvening() {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 29, 23, 30));
    vi.stubGlobal('navigator', { language: 'fr-FR' });
  }
  const derived = [{ name: 'line', expression: '{{price | number:2}} {{@date}}' }];

  it("are the browser's language, else en, and today's date in its time zone", () => {
    frenchEvening();
    expect(templateOptions()).toEqual({ locale: 'fr-FR', currentDate: '2026-12-29' });
    expect(templateOptions(new Date(2027, 0, 2, 0, 5))).toEqual({ locale: 'fr-FR', currentDate: '2027-01-02' });
    vi.stubGlobal('navigator', undefined);
    expect(templateOptions().locale).toBe('en');
  });

  it("fill the canvas's preview record and its texts", () => {
    frenchEvening();
    const engine = new TemplateEngine(() => ({ inline }));
    const data = { fields: [{ key: 'price' }], records: [{ price: '4.5' }], previewRecord: 0, derived };
    expect(engine.previewRecord(data)).toEqual({ price: '4.5', line: '4,50 2026-12-29' });
    const evaluate = vi.fn((source: string, context: Parameters<typeof inline.evaluate>[1]) =>
      inline.evaluate(source, context),
    );
    const fit = createTextFit({ record: () => ({ price: '4.5' }), evaluate });
    expect(fit.merged('{{price | number:2}} {{@date}}')).toBe('4,50 2026-12-29');
    expect(evaluate).toHaveBeenCalledWith('{{price | number:2}} {{@date}}', {
      record: { price: '4.5' },
      locale: 'fr-FR',
      currentDate: '2026-12-29',
    });
    // The engine's own defaults stay for a caller that passes neither.
    expect(engine.evaluate('{{@date}}', { record: {} })).toEqual({ value: '1970-01-01' });
  });

  it('fill a record an output prints, as the canvas shows it', async () => {
    frenchEvening();
    const document = withElements(defaultDocument('2026-12-29T00:00:00Z'), [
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
        transform: transformFromMm({ x: 1, y: 1, width: 40, height: 10, rotation: 0 }),
        visible: true,
        locked: false,
      },
    ]);
    document.data = { fields: [{ key: 'price' }], records: [{ price: '4.5' }], previewRecord: 0, derived };
    const filled = await createStudioMethods(studioNode as unknown as StudioSdkWasm).materializeRecord(
      document,
      document.data.records[0],
    );
    expect(filled.stories.map((story) => story.text)).toEqual(['4,50 2026-12-29']);
  });
});
