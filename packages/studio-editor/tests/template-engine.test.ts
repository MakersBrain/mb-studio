// SPDX-License-Identifier: AGPL-3.0-or-later
import * as printerNode from '@makersbrain/printer-sdk/node';
import * as studioNode from '@makersbrain/studio-sdk/node';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPrinterSdk, type PrinterSdkWasm, type StudioSdkWasm } from '../src/engine/printer-sdk-adapter.js';
import { fieldsDocument, templateOptions, type TemplateHosts } from '../src/engine/template-hosts.js';
import { createTextFit, textView } from '../src/ui/canvas/text-fit.js';
import { activePage, defaultDocument, type TextElement } from '../src/model/model.js';
import { transformFromMm } from '../src/model/units.js';
import { withElements } from './helpers/text.js';
import { digest, printingTemplateHosts, TemplateEngine } from '../src/ui/data/template-engine.svelte.js';
import { engine as inline, thrown } from './helpers/template-engine.js';
import { derivedValue } from './helpers/runes.svelte.js';
import { explainTemplate } from '../src/engine/template-hosts.js';
import { unknownError } from '../src/engine/host.js';
import { studioMethods } from './helpers/studio-methods.js';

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
    // An SDK that answers only some of the three calls is no host.
    const { resolveRecord: _resolveRecord, ...partial } = sdk;
    expect(printingTemplateHosts({ sdk: partial as never })).toBeUndefined();
    expect(printingTemplateHosts(undefined)).toBeUndefined();
  });

  it("gives the hosts of an SDK's editor Engine, as createPrinterSdk makes it, to a host that gives no templates", async () => {
    // Story E3-21b: the adapter no longer spreads the module's calls, so its SDK answers no template call itself; its
    // `engine` holds the hosts. An embedder that gives `printing: { sdk }` alone still evaluates templates.
    const sdk = createPrinterSdk(studioNode as unknown as StudioSdkWasm, printerNode as unknown as PrinterSdkWasm);
    expect((sdk as unknown as Partial<TemplateHosts['worker']>)?.evaluate).toBeUndefined();
    const hosts = printingTemplateHosts({ sdk });
    expect(hosts).toBe(sdk.engine.templates);
    expect(hosts?.inline?.evaluate('{{a}}!', { record: { a: 'x' } })).toBe('x!');
    expect(await hosts?.worker?.evaluate('{{a}}!', { record: { a: 'x' } })).toBe('x!');
    // The canvas's engine over those hosts answers at once from the inline host.
    expect(new TemplateEngine(() => printingTemplateHosts({ sdk })).evaluate('{{a}}!', { record: { a: 'x' } })).toEqual(
      {
        value: 'x!',
      },
    );
    // `templates` still wins over the SDK's.
    const given: TemplateHosts = { inline };
    expect(printingTemplateHosts({ sdk, templates: given })).toBe(given);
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

  it('fill the runs of a text the canvas draws', () => {
    frenchEvening();
    const document = withElements(defaultDocument('2026-12-29T00:00:00Z'), [
      {
        id: 't',
        name: 't',
        type: 'text',
        text: '{{@date}} {{price | number:2}}',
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
    const fit = createTextFit({
      record: () => ({ price: '4.5' }),
      evaluate: (source, context) => inline.evaluate(source, context),
    });
    const runs = fit.displayRuns(textView(document, activePage(document).elements[0] as TextElement));
    expect(runs.map((run) => run.text).join('')).toBe('2026-12-29 4,50');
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
    const filled = await studioMethods(studioNode as unknown as StudioSdkWasm).materializeRecord(
      document,
      document.data.records[0],
    );
    expect(filled.stories.map((story) => story.text)).toEqual(['4,50 2026-12-29']);
  });
});

// The review of E3-22: what the worker answers is kept per call, a failure of the worker's own is asked again, and a
// reader reads again once an answer comes.
describe('TemplateEngine and the worker', () => {
  const crashed = { version: 1, code: 'engine.crashed', message: 'The label engine stopped. Try again.' };

  it("asks again after a failure of the worker's own, and keeps a template's error", async () => {
    let calls = 0;
    const host = {
      ...worker(),
      evaluate: vi.fn(async (source: string, context: Parameters<typeof inline.evaluate>[1]) => {
        if (++calls === 1) throw crashed;
        return inline.evaluate(source, context);
      }),
    };
    const engine = new TemplateEngine(() => ({ worker: host }));
    expect(engine.evaluate('{{name}}', context)).toBeUndefined();
    await answered();
    // The crash is not kept: the read asks the worker, started again, once more.
    expect(engine.evaluate('{{name}}', context)).toBeUndefined();
    await answered();
    expect(engine.evaluate('{{name}}', context)).toEqual({ value: 'Ada' });
    expect(host.evaluate).toHaveBeenCalledTimes(2);
    // A template's own error is the engine's answer to the call, and is kept.
    expect(engine.evaluate('{{nme}}', context)).toBeUndefined();
    await answered();
    expect(engine.evaluate('{{nme}}', context)).toEqual({
      error: expect.objectContaining({ code: 'template.unknown_field' }),
    });
    expect(host.evaluate).toHaveBeenCalledTimes(3);
  });

  it('keeps the error of a call that stops every worker after three more tries', async () => {
    const host = { ...worker(), evaluate: vi.fn(async () => Promise.reject(crashed)) };
    const engine = new TemplateEngine(() => ({ worker: host }));
    for (let read = 0; read < 6; read++) {
      engine.evaluate('{{name}}', context);
      await answered();
    }
    expect(host.evaluate).toHaveBeenCalledTimes(4);
    expect(engine.evaluate('{{name}}', context)).toEqual({ error: crashed });
  });

  it('asks once more for a call whose crash it kept, once the worker answers another call', async () => {
    let crashing = true;
    const host = {
      ...worker(),
      evaluate: vi.fn(async (source: string, context: Parameters<typeof inline.evaluate>[1]) => {
        if (crashing && source === '{{name}}') throw crashed;
        return inline.evaluate(source, context);
      }),
    };
    const engine = new TemplateEngine(() => ({ worker: host }));
    for (let read = 0; read < 5; read++) {
      engine.evaluate('{{name}}', context);
      await answered();
    }
    expect(engine.evaluate('{{name}}', context)).toEqual({ error: crashed });
    expect(host.evaluate).toHaveBeenCalledTimes(4);
    // Another call answered: the crash is dropped and the call asked once more, its next crash kept at once.
    engine.evaluate('{{price}}', context);
    await answered();
    expect(engine.evaluate('{{name}}', context)).toBeUndefined();
    await answered();
    expect(engine.evaluate('{{name}}', context)).toEqual({ error: crashed });
    expect(host.evaluate).toHaveBeenCalledTimes(6);
    // A template's own error is no sign that the worker answers again.
    engine.evaluate('{{nme}}', context);
    await answered();
    expect(engine.evaluate('{{name}}', context)).toEqual({ error: crashed });
    crashing = false;
    engine.evaluate('{{price | number:2}}', context);
    await answered();
    expect(engine.evaluate('{{name}}', context)).toBeUndefined();
    await answered();
    expect(engine.evaluate('{{name}}', context)).toEqual({ value: 'Ada' });
    expect(host.evaluate).toHaveBeenCalledTimes(9);
    // The template's error stays kept through those answers.
    expect(engine.evaluate('{{nme}}', context)).toEqual({
      error: expect.objectContaining({ code: 'template.unknown_field' }),
    });
    expect(host.evaluate).toHaveBeenCalledTimes(9);
  });

  it("keeps a document's error, which the engine gives the same call again", async () => {
    const host = worker();
    const engine = new TemplateEngine(() => ({ worker: host }));
    const document = defaultDocument('2026-12-29T00:00:00Z');
    // Longer than the v6 schema allows a derived column's formula.
    document.data = {
      fields: [{ key: 'price' }],
      records: [],
      previewRecord: 0,
      derived: [{ name: 'long', expression: `{{price}}${' '.repeat(5000)}` }],
    };
    expect(engine.fields(document)).toBeUndefined();
    await answered();
    expect(engine.fields(document)).toEqual({ error: expect.objectContaining({ code: 'document.invalid' }) });
    await answered();
    expect(engine.fields(document)).toEqual({ error: expect.objectContaining({ code: 'document.invalid' }) });
    expect(host.fields).toHaveBeenCalledOnce();
  });

  it('drops the answers kept when its worker changes', async () => {
    let host = worker();
    const engine = new TemplateEngine(() => ({ worker: host }));
    engine.evaluate('{{name}}', context);
    await answered();
    expect(engine.evaluate('{{name}}', context)).toEqual({ value: 'Ada' });
    const first = host;
    host = worker();
    expect(engine.evaluate('{{name}}', context)).toBeUndefined();
    expect(first.evaluate).toHaveBeenCalledOnce();
    expect(host.evaluate).toHaveBeenCalledOnce();
  });

  it('tells a reader to read again once the worker has answered', async () => {
    const host = worker();
    const engine = new TemplateEngine(() => ({ worker: host }));
    const shown = derivedValue(() => engine.evaluate('{{name | upper}}', context));
    expect(shown.current).toBeUndefined();
    await answered();
    expect(shown.current).toEqual({ value: 'ADA' });
  });

  it('keeps a call of a long document under a digest, telling two documents apart', async () => {
    const host = worker();
    const engine = new TemplateEngine(() => ({ worker: host }));
    const layout = (field: string) =>
      withElements(defaultDocument('2026-12-29T00:00:00Z'), [
        {
          id: 't',
          name: 'x'.repeat(300),
          type: 'text',
          text: `{{${field}}}`,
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
    const [name, sku] = [layout('name'), layout('sku')];
    engine.fields(name);
    engine.fields(sku);
    await answered();
    const inputs = (document: typeof name) => {
      const result = engine.fields(document);
      return result && 'value' in result ? result.value.inputs : undefined;
    };
    expect([inputs(name), inputs(sku)]).toEqual([['name'], ['sku']]);
    expect(host.fields).toHaveBeenCalledTimes(2);
  });

  it('digests a long key in two lanes, which tell apart two keys of one length that one lane confuses', () => {
    const short = `{{${'x'.repeat(252)}}}`;
    expect(digest(short)).toBe(short);
    // FNV-1a in 32 bits, as the digest's first lane: two keys of one length whose hashes are equal, found by search.
    const step = (hash: number, text: string) => {
      for (let index = 0; index < text.length; index++) hash = Math.imul(hash ^ text.charCodeAt(index), 16777619);
      return hash >>> 0;
    };
    const prefix = 'x'.repeat(300);
    const start = step(0x811c9dc5, prefix);
    const seen = new Map<number, string>();
    let pair: [string, string] | undefined;
    for (let index = 0; !pair; index++) {
      const tail = index.toString(36).padStart(4, '0');
      const hash = step(start, tail);
      const other = seen.get(hash);
      if (other === undefined) seen.set(hash, tail);
      else pair = [prefix + other, prefix + tail];
    }
    const [first, second] = pair;
    expect(step(0x811c9dc5, first)).toBe(step(0x811c9dc5, second));
    expect(digest(first)).toMatch(/^304:[0-9a-f]{16}$/);
    expect(digest(first)).not.toBe(digest(second));
  });

  it("computes the preview record leniently, each failing column's error in its cell", () => {
    const engine = new TemplateEngine(() => ({ inline }));
    const data = {
      fields: [{ key: 'name' }],
      records: [{ name: 'Ada' }],
      previewRecord: 0,
      derived: [{ name: 'broken', expression: '{{nme}}' }],
    };
    expect(engine.previewRecord(data)).toEqual({ name: 'Ada', broken: '\u26a0 unknown field: nme' });
  });

  it('rejects a download of derived columns without an engine, which would leave them empty', async () => {
    const derived = [{ name: 'upper', expression: '{{name | upper}}' }];
    const none = new TemplateEngine(() => undefined);
    await expect(none.resolveRecords({ derived }, [{ name: 'Ada' }])).rejects.toEqual(unknownError());
    expect(await none.resolveRecords({ derived: [] }, [{ name: 'Ada' }])).toEqual([{ name: 'Ada' }]);
  });
});

describe('TemplateEngine.explain', () => {
  it("gives the message of an error that is not a template's", () => {
    const failing = (error: unknown) =>
      new TemplateEngine(() => ({
        inline: {
          ...inline,
          evaluate: () => {
            throw error;
          },
        },
      }));
    expect(failing(unknownError()).explain('{{name}}', context)).toEqual({ error: unknownError().message });
    expect(failing(new Error('A trap.')).explain('{{name}}', context)).toEqual({ error: 'A trap.' });
    expect(failing('broken').explain('{{name}}', context)).toEqual({ error: 'broken' });
  });
});

describe('explainTemplate', () => {
  it("throws an error that is not a template's", () => {
    const host = {
      ...inline,
      evaluate: () => {
        throw unknownError();
      },
    };
    expect(thrown(() => explainTemplate(host, '{{name}}', context))).toEqual(unknownError());
  });

  it('gives the engine message of a source longer than a derived column, without asking for its text', () => {
    const host = { ...inline, resolveRecord: vi.fn(inline.resolveRecord) };
    const source = `{{nme}}${' '.repeat(5000)}`;
    expect(explainTemplate(host, source, context)).toEqual({
      error: 'A template expression names a field that the record does not have.',
    });
    expect(host.resolveRecord).not.toHaveBeenCalled();
    expect(explainTemplate(host, '{{nme}}', context)).toEqual({ error: 'unknown field: nme' });
    expect(host.resolveRecord).toHaveBeenCalledOnce();
  });
});

describe('the zone batch (decision 18)', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('sends the locale and date it is given, else those of the browser', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 29, 12, 0));
    vi.stubGlobal('navigator', { language: 'de-CH' });
    const refused = { version: 1, code: 'document.invalid', message: 'The label document is invalid.' };
    const materializeZoneBatchV6 = vi.fn((_bytes: Uint8Array, _json: string): string => {
      throw refused;
    });
    const module = { ...studioNode, materializeZoneBatchV6 } as unknown as StudioSdkWasm;
    const methods = studioMethods(module);
    const document = defaultDocument('2026-12-29T00:00:00Z');
    const records = [{ name: 'Ada' }];
    await expect(
      methods.materializeZoneBatch(document, records, { zoneIds: ['z'], locale: 'fr', currentDate: '2026-01-02' }),
    ).rejects.toMatchObject({ code: 'materialize.invalid_document' });
    await expect(methods.materializeZoneBatch(document, records, { zoneIds: ['z'] })).rejects.toMatchObject({
      code: 'materialize.invalid_document',
    });
    const sent = materializeZoneBatchV6.mock.calls.map(([, json]) => JSON.parse(json) as Record<string, unknown>);
    expect(sent).toEqual([
      { records: { rows: records }, zones: ['z'], locale: 'fr', currentDate: '2026-01-02' },
      { records: { rows: records }, zones: ['z'], locale: 'de-CH', currentDate: '2026-12-29' },
    ]);
  });
});
