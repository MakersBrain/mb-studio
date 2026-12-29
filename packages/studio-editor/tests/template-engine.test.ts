// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it, vi } from 'vitest';
import type { TemplateHosts } from '../src/engine/template-hosts.js';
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
