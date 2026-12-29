// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { openPanel } from './panels.js';

/**
 * Performance budget for one pointer drag on a label with an embedded image
 * and 40 extra text elements. The numbers only go down; each remediation
 * commit tightens the entry it fixes (see docs/editor-remediation-plan.md).
 */
const budget = {
  /** Longest task while the pointer is down: the drag must never stall a frame. */
  dragTaskMs: 50,
  /**
   * Longest task in the 2.5 s after release. The drag happens in the SVG editor, which draws the label
   * itself: only the debounced output preparation and the autosave run, and no task above 50 ms has been
   * measured (0 ms). The thermal preview, which rasterises through synchronous WASM, is off during the drag.
   */
  settleTaskMs: 150,
  idbWriteTransactions: 1,
  /**
   * SDK renders during the drag and settle. The drag is in the SVG editor, where 0 are measured because
   * only the thermal preview renders through the SDK; the warm-up proves that the counter counts.
   */
  sdkRenders: 2,
  /** SDK measures during the drag and settle: 0 measured, since only continuous labels are measured. */
  sdkMeasures: 2,
};

declare global {
  interface Window {
    __mbIdb: { mode: string; stores: string[] }[];
    __mbLongTasks: number[];
  }
}

test.describe.configure({ retries: 1 });

test('a drag stays within the interaction budget', async ({ page }) => {
  test.slow();
  await page.addInitScript(() => {
    window.__mbIdb = [];
    window.__mbLongTasks = [];
    const transaction = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (this: IDBDatabase, stores, mode, options) {
      window.__mbIdb.push({ mode: mode ?? 'readonly', stores: Array.isArray(stores) ? [...stores] : [String(stores)] });
      return transaction.call(this, stores, mode, options);
    } as typeof transaction;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) window.__mbLongTasks.push(entry.duration);
    }).observe({ type: 'longtask', buffered: true });
  });

  const fixture = await readFile(new URL('../fixtures/product-label.mbs.json', import.meta.url));
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  const input = page.locator('input[type=file][accept*=".mbs.json"]');
  await input.setInputFiles({ name: 'fixture.mbs.json', mimeType: 'application/json', buffer: fixture });
  await expect(page.locator('footer')).toContainText('Opened');
  // Warm-up: only the thermal preview renders through the SDK, so show it until the opened label has
  // rendered once. A render counter that is not wired fails here instead of passing every budget at 0.
  const mode = page.getByRole('group', { name: 'Rendering mode' });
  await mode.getByRole('button', { name: 'Thermal preview' }).click();
  await expect
    .poll(() => page.evaluate(() => window.__mbPerf?.render ?? 0), { message: 'SDK renders in the warm-up' })
    .toBeGreaterThan(0);
  // The thermal preview hides the editing layers: drag in the SVG editor, where a render is a regression.
  await mode.getByRole('button', { name: 'SVG editor' }).click();
  await expect(mode.getByRole('button', { name: 'SVG editor' })).toHaveAttribute('aria-pressed', 'true');

  const insertText = page.getByRole('button', { name: 'Text', exact: true }).first();
  const insertStart = Date.now();
  for (let i = 0; i < 40; i++) await insertText.click();
  const insertMs = Date.now() - insertStart;
  await expect(page.locator('.element')).toHaveCount(46);
  // Let the insert-phase autosave land so only the drag's own writes are counted.
  await page.waitForTimeout(2500);

  await page.evaluate(() => {
    window.__mbPerf?.reset();
    window.__mbIdb.length = 0;
    window.__mbLongTasks.length = 0;
  });

  const target = page.locator('.element').last();
  const box = (await target.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2 + 60, { steps: 100 });
  const dragTasks = await page.evaluate(() => window.__mbLongTasks.splice(0));
  await page.mouse.up();
  await page.waitForTimeout(2500);

  const measured = await page.evaluate(() => ({
    settleTaskMs: Math.max(0, ...window.__mbLongTasks),
    idbWriteTransactions: window.__mbIdb.filter((item) => item.mode === 'readwrite').length,
    idbWrites: window.__mbIdb.filter((item) => item.mode === 'readwrite').map((item) => item.stores.join('+')),
    sdkRenders: window.__mbPerf?.render ?? 0,
    sdkMeasures: window.__mbPerf?.measure ?? 0,
  }));
  const dragTaskMs = Math.max(0, ...dragTasks);
  test.info().annotations.push({ type: 'perf', description: JSON.stringify({ insertMs, dragTaskMs, ...measured }) });
  console.log('perf', JSON.stringify({ insertMs, dragTaskMs, ...measured }));

  expect(dragTaskMs, 'longest task during the drag').toBeLessThanOrEqual(budget.dragTaskMs);
  expect(measured.settleTaskMs, 'longest task after release').toBeLessThanOrEqual(budget.settleTaskMs);
  expect(measured.idbWriteTransactions, 'IndexedDB write transactions during the drag').toBeLessThanOrEqual(
    budget.idbWriteTransactions,
  );
  expect(measured.sdkRenders, 'SDK renders during the drag').toBeLessThanOrEqual(budget.sdkRenders);
  expect(measured.sdkMeasures, 'SDK measures during the drag').toBeLessThanOrEqual(budget.sdkMeasures);
});

/**
 * Story E3-22: the canvas and the panels evaluate their templates in the engine's inline host, synchronously. While
 * typing in a text with five expressions, at 4x CPU throttling, the engine's calls in any one main-thread task take
 * no more than a frame, 16 ms, in all. Each call of the inline host is timed, and the calls are grouped by the task
 * they ran in: a group closes in the next task (a message posted to the page's own channel).
 */
test('evaluation while typing in a text with five expressions stays within a frame at 4x throttling', async ({
  page,
}) => {
  test.slow();
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  await page.getByRole('button', { name: 'Text', exact: true }).click();
  const textField = page.locator('#sidebar-panel-properties').getByLabel('Text', { exact: true });
  await textField.fill('{{name | upper}} {{price | number:2}} {{sku}} {{qty | number:0}} {{@date}}');
  await textField.press('Tab');
  await openPanel(page, 'Records');
  await page
    .locator('#sidebar-panel-data')
    .locator('input[type=file]')
    .setInputFiles({
      name: 'items.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('name,price,sku,qty\nJam,4.5,J-1,3\nTea,3,T-2,1\n'),
    });
  const text = page.locator('.element.text span.text-body');
  await expect(text).toHaveText(/^JAM 4\.50 J-1 3 \d{4}-\d{2}-\d{2}$/);
  const timed = await page.evaluate(async () => {
    const url = performance
      .getEntriesByType('resource')
      .map((entry) => entry.name)
      .find((name) => new URL(name).pathname === '/src/app/printer-sdk.ts')!;
    const { inlineHost } = (await import(url)) as typeof import('../../apps/pwa/src/app/printer-sdk.js');
    const host = inlineHost() as unknown as Record<string, (...args: unknown[]) => unknown> | undefined;
    if (!host) return false;
    const state = window as unknown as { __mbEngineTasks: number[] };
    state.__mbEngineTasks = [];
    let open = false;
    const channel = new MessageChannel();
    channel.port1.onmessage = () => (open = false);
    for (const name of ['evaluate', 'fields', 'resolveRecord']) {
      const call = host[name].bind(host);
      host[name] = (...args: unknown[]) => {
        const start = performance.now();
        try {
          return call(...args);
        } finally {
          const spent = performance.now() - start;
          if (!open) {
            open = true;
            state.__mbEngineTasks.push(0);
            channel.port2.postMessage(null);
          }
          state.__mbEngineTasks[state.__mbEngineTasks.length - 1] += spent;
        }
      };
    }
    return true;
  });
  expect(timed, 'the page has an inline host').toBe(true);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  // Typing in place, which commits when it ends, and then ten edits of the inspector's text, each committed.
  await page.locator('.element.text').dblclick();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' made here', { delay: 80 });
  await page.keyboard.press('Control+Enter');
  await expect(text).toHaveText(/^JAM 4\.50 J-1 3 \d{4}-\d{2}-\d{2} made here$/, { timeout: 20000 });
  await openPanel(page, 'Properties');
  const source = await textField.inputValue();
  for (let edit = 1; edit <= 10; edit++) {
    await textField.fill(`${source} ${edit}`);
    await textField.press('Tab');
    await expect(text).toHaveText(new RegExp(` made here ${edit}$`), { timeout: 20000 });
  }
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  const tasks = await page.evaluate(() => (window as unknown as { __mbEngineTasks: number[] }).__mbEngineTasks);
  const sorted = [...tasks].sort((a, b) => a - b);
  const measured = {
    tasks: tasks.length,
    medianMs: Number(sorted[Math.floor(sorted.length / 2)].toFixed(2)),
    maxMs: Number(sorted[sorted.length - 1].toFixed(2)),
  };
  test.info().annotations.push({ type: 'perf', description: JSON.stringify(measured) });
  console.log('evaluation perf', JSON.stringify(measured));
  // At least one task with engine calls for each committed edit.
  expect(measured.tasks).toBeGreaterThanOrEqual(11);
  expect(measured.maxMs, 'engine calls in one main-thread task, at 4x throttling').toBeLessThanOrEqual(16);
});
