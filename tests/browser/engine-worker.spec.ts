// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { expect, type Page } from '@playwright/test';
import { test } from './engine-fixture.js';
import { openPanel } from './panels.js';
import { serveRelease } from './release-server.js';

/**
 * The engine worker of E2-28: the SDKs' document calls run in apps/pwa/src/app/engine-worker.ts, behind the
 * `BrowserSdk` that `loadPrinterSdk()` returns, and give what they gave on the page. E2-33 runs this spec in Firefox
 * and WebKit too.
 *
 * Each module runs in its host (E2-34): the worker loads the Studio module, compiles it and posts it in `ready`, and the
 * page instantiates it as its inline host without compiling it (E2-29). Since E2-45a the worker compiles the printer
 * module too, the small printers-only build (E2-18), warms it up and posts it in a message of its own, apart from
 * `ready`; the page instantiates it for the catalogue, the status and `execute`. A print renders and plans in the
 * worker. The project `chromium-module-withheld` of playwright.config.ts runs this spec again with `withholdModule`
 * (./engine-fixture.ts): the page receives neither module, as where a browser cannot post one, and then has no inline
 * host and compiles the printer module itself.
 */
/**
 * The module functions the page may call itself: the printer module's build, catalogue, media, status and execute, and
 * its plan, which the page makes only where it warms up a module it compiled itself (E2-45a).
 */
const PRINTER_FUNCTIONS = [
  'buildInfo',
  'printerCapabilities',
  'mediaPresets',
  'statusPlan',
  'parseStatus',
  'plan',
  'executePlan',
];
const root = new URL('../../', import.meta.url).pathname;
/** The SDK glue the app imports, of each SDK, served by the dev server from where it resolves. */
const glue = (name: string) => `/@fs${fileURLToPath(import.meta.resolve(`${name}/web`))}`;
const GLUE = { studioGlue: glue('@makersbrain/studio-sdk'), printerGlue: glue('@makersbrain/printer-sdk') };

test('the page compiles no module, and instantiates both modules the worker posts', async ({
  page,
  withholdModule,
}) => {
  // Every way the page could compile a module, by URL where it streams one, and each instantiation of a compiled one:
  // of a module the page compiled itself (`own`), or of another (`posted`). The constructors count too: wasm-bindgen's
  // `initSync` compiles with `new WebAssembly.Module(bytes)` and instantiates with `new WebAssembly.Instance`.
  await page.addInitScript(() => {
    const seen = ((
      window as unknown as { __mbWasm: { compiled: string[]; instantiated: { own: number; posted: number } } }
    ).__mbWasm = { compiled: [], instantiated: { own: 0, posted: 0 } });
    const own = new WeakSet<WebAssembly.Module>();
    const wasm = WebAssembly as unknown as Record<string, (...args: unknown[]) => unknown>;
    const keep = (result: unknown) => {
      Promise.resolve(result).then(
        (module) => module instanceof WebAssembly.Module && own.add(module),
        () => undefined,
      );
      return result;
    };
    for (const name of ['compileStreaming', 'instantiateStreaming']) {
      const original = wasm[name];
      wasm[name] = function (this: unknown, source: unknown, ...rest: unknown[]) {
        const entry = seen.compiled.push(name) - 1;
        Promise.resolve(source).then(
          (response) => (seen.compiled[entry] = `${name} ${new URL((response as Response).url).pathname}`),
          () => undefined,
        );
        return keep(original.call(this, source, ...rest));
      };
    }
    const compile = wasm.compile;
    wasm.compile = function (this: unknown, ...args: unknown[]) {
      seen.compiled.push('compile');
      return keep(compile.apply(this, args));
    };
    const instantiate = wasm.instantiate;
    wasm.instantiate = function (this: unknown, source: unknown, ...rest: unknown[]) {
      if (source instanceof WebAssembly.Module) seen.instantiated[own.has(source) ? 'own' : 'posted']++;
      else seen.compiled.push('instantiate');
      return instantiate.call(this, source, ...rest);
    };
    WebAssembly.Module = new Proxy(WebAssembly.Module, {
      construct(target, args: [BufferSource]) {
        seen.compiled.push('Module');
        const module = new target(...args);
        own.add(module);
        return module;
      },
    });
    WebAssembly.Instance = new Proxy(WebAssembly.Instance, {
      construct(target, args: [WebAssembly.Module, WebAssembly.Imports?]) {
        seen.instantiated[own.has(args[0]) ? 'own' : 'posted']++;
        return new target(...args);
      },
    });
  });
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  // The printer catalogue comes from the page's own instance.
  await expect.poll(() => page.evaluate(() => window.__mbPerf?.page ?? [])).toContain('printerCapabilities');
  const seen = await page.evaluate(
    () =>
      (window as unknown as { __mbWasm: { compiled: string[]; instantiated: { own: number; posted: number } } })
        .__mbWasm,
  );
  // The page compiles nothing: the worker posts both modules (E2-45a). Where it posts none, the page compiles the
  // printer module, while it downloads, and the Studio module never.
  if (withholdModule) {
    expect(seen.compiled).toHaveLength(1);
    expect(seen.compiled[0]).toMatch(/^compileStreaming \/.*mb_printer_wasm_bg\.wasm$/);
  } else expect(seen.compiled).toEqual([]);
  expect(seen.instantiated).toEqual(withholdModule ? { own: 1, posted: 0 } : { own: 0, posted: 2 });
});

test("the footer shows the Studio SDK's version and names both builds in its tooltip", async ({ page }) => {
  await page.goto('/');
  const label = page.locator('footer .build span', { hasText: /^sdk-/ });
  await expect(label).toHaveText(/^sdk-[0-9]/, { timeout: 20000 });
  const build = (sdk: string, name: string) => `${sdk} ${name} [^ ,]+, commit [0-9a-f]{40}(?: \\(modified tree\\))?\\.`;
  await expect(label).toHaveAttribute(
    'title',
    new RegExp(`^${build('Studio SDK', 'mb-studio-wasm')} ${build('Printer SDK', 'mb-printer-wasm')}$`),
  );
  // The label is the Studio SDK's version: the version its tooltip names first.
  const [, version] = /^Studio SDK \S+ ([^ ,]+),/.exec((await label.getAttribute('title')) ?? '') ?? [];
  await expect(label).toHaveText(new RegExp(`^sdk-${version.replaceAll('.', '\\.')}`));
});

test('no document call runs on the main thread', async ({ page }) => {
  const fixture = await readFile(new URL('../fixtures/product-label.mbs.json', import.meta.url));
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  await page.locator('input[type=file][accept*=".mbs.json"]').setInputFiles({
    name: 'fixture.mbs.json',
    mimeType: 'application/json',
    buffer: fixture,
  });
  await expect(page.locator('footer')).toContainText('Opened');
  // The thermal preview renders through the SDK.
  await page.getByRole('group', { name: 'Rendering mode' }).getByRole('button', { name: 'Proof' }).click();
  await expect.poll(() => page.evaluate(() => window.__mbPerf?.render ?? 0)).toBeGreaterThan(0);
  await expect(page.locator('.media canvas')).toBeAttached({ timeout: 20000 });

  // Every other document method, through the SDK the app holds.
  const results = await page.evaluate(
    async ({ base, source }) => {
      const { loadPrinterSdk } = await import('/src/app/printer-sdk.js');
      // The product label is a v6 file since story E3-23: its document, its resources carrying their bytes.
      const { fromV6Document } = await import(`${base}packages/studio-editor/dist/core/index.js`);
      const { defaultDocument } = await import(`${base}packages/studio-editor/dist/model/index.js`);
      const sdk = await loadPrinterSdk();
      const label = fromV6Document(source);
      const materialized = await sdk.materializeRecord(defaultDocument(), {});
      const measured = await sdk.measure!(label);
      const png = await sdk.exportPng(label);
      const { bytes: pdf } = await sdk.exportPdf([label]);
      const raster = await sdk.render(label);
      const validation = await sdk.validate(label);
      const printers = await sdk.printerDefinitions();
      return {
        materialized: materialized.pages[0].size.width,
        measured: measured.elements.length,
        png: [...png.subarray(0, 4)],
        pdf: [...pdf.subarray(0, 4)],
        raster: raster.width > 0 && raster.rgba.length === raster.width * raster.height * 4,
        valid: validation.valid,
        printers: printers.length,
        pageCalls: [...new Set(window.__mbPerf!.page)],
      };
    },
    { base: `/@fs${root}`, source: JSON.parse(fixture.toString('utf8')) as unknown },
  );
  expect(results).toMatchObject({
    png: [137, 80, 78, 71],
    pdf: [37, 80, 68, 70],
    raster: true,
    valid: true,
  });
  expect(results.materialized).toBeGreaterThan(0);
  expect(results.measured).toBeGreaterThan(0);
  expect(results.printers).toBeGreaterThan(0);
  expect(results.pageCalls).toContain('printerCapabilities');
  expect(results.pageCalls.filter((name) => !PRINTER_FUNCTIONS.includes(name))).toEqual([]);
});

test('the PDF module loads in the worker on the first PDF import, and never on the page (E2-38)', async ({
  page,
  context,
}) => {
  // Every request of the page and its workers for the PDF module. Its glue is part of the engine worker, which the dev
  // server serves as a module of its own. So is the module's URL (`?import&url`), which the release build inlines:
  // that one holds only the URL, so it is left out.
  const pdfModule = /mb_studio_pdf_bg/;
  const requested: string[] = [];
  context.on('request', (request) => {
    const url = request.url();
    if (pdfModule.test(url) && !url.endsWith('?import&url')) requested.push(url);
  });
  const fixture = await readFile(new URL('../fixtures/product-label.mbs.json', import.meta.url));
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  await page.locator('input[type=file][accept*=".mbs.json"]').setInputFiles({
    name: 'fixture.mbs.json',
    mimeType: 'application/json',
    buffer: fixture,
  });
  await expect(page.locator('footer')).toContainText('Opened');
  await page.getByRole('group', { name: 'Rendering mode' }).getByRole('button', { name: 'Proof' }).click();
  await expect.poll(() => page.evaluate(() => window.__mbPerf?.render ?? 0)).toBeGreaterThan(0);

  // The document calls, the PDF exports included, never load it. The sheet PDF, the label in the middle of each cell of
  // a 3 by 8 grid on A4, is the La Poste sheet the import reads below.
  const exported = await page.evaluate(
    async ({ base, source }) => {
      const { loadPrinterSdk } = await import('/src/app/printer-sdk.js');
      // The product label is a v6 file since story E3-23: its document, its resources carrying their bytes.
      const { fromV6Document } = await import(`${base}packages/studio-editor/dist/core/index.js`);
      const sdk = await loadPrinterSdk();
      const label = fromV6Document(source);
      await sdk.validate(label);
      await sdk.exportPng(label);
      await sdk.exportPdf([label]);
      const slots = Array.from({ length: 24 }, (_, index) => ({
        xUm: (index % 3) * 70_000 + 20_000,
        yUm: Math.floor(index / 3) * 37_125 + 8_562,
        widthUm: 30_000,
        heightUm: 20_000,
      }));
      const layout = { kind: 'explicit' as const, id: 'grid', paperWidthUm: 210_000, paperHeightUm: 297_000, slots };
      return [...(await sdk.exportSheetPdf(Array(24).fill(label), layout, { firstSlot: 0, dpi: 150 })).bytes];
    },
    { base: `/@fs${root}`, source: JSON.parse(fixture.toString('utf8')) as unknown },
  );
  expect(requested).toEqual([]);

  // The first import loads it in the worker; the page itself fetches nothing of it.
  const imported = await page.evaluate(async (pdf) => {
    const { loadPrinterSdk } = await import('/src/app/printer-sdk.js');
    const sdk = await loadPrinterSdk();
    const bytes = new Uint8Array(pdf);
    const image = await sdk.importFirstPdfPage(bytes, 72);
    const stamps = await sdk.inspectLaPoste(bytes, 'L24A');
    return {
      image: [image.mimeType, Math.round(image.widthMm), Math.round(image.heightMm), image.data.length > 8],
      stamps: stamps.filter((stamp) => stamp.occupied).length,
      pageEntries: performance
        .getEntriesByType('resource')
        .map((entry) => entry.name)
        .filter((name) => name.includes('mb_studio_pdf_bg')),
      worker: [...new Set(window.__mbPerf!.worker)],
      page: [...new Set(window.__mbPerf!.page)],
    };
  }, exported);
  expect(imported.image).toEqual(['image/png', 210, 297, true]);
  expect(imported.stamps).toBeGreaterThan(0);
  expect(imported.pageEntries).toEqual([]);
  // Through the v6 imports since story E3-21b: the v5 ones run nowhere.
  expect(imported.worker).toEqual(expect.arrayContaining(['importPdf', 'importLaPoste']));
  for (const name of ['importPdf', 'importLaPoste', 'normalizePdf', 'extractLaPostePdf'])
    expect(imported.page, name).not.toContain(name);
  expect(imported.worker).not.toContain('normalizePdf');
  expect(imported.worker).not.toContain('extractLaPostePdf');
  expect(requested.some((url) => /mb_studio_pdf_bg[^/]*\.wasm/.test(url))).toBe(true);
  // Loaded once: a second import fetches nothing more.
  const before = requested.length;
  await page.evaluate(async (pdf) => {
    const { loadPrinterSdk } = await import('/src/app/printer-sdk.js');
    await (await loadPrinterSdk()).importFirstPdfPage(new Uint8Array(pdf), 72);
  }, exported);
  expect(requested).toHaveLength(before);
});

test('a print renders and plans in the worker, as in one host, and the inline store holds nothing', async ({
  page,
  withholdModule,
}) => {
  const fixture = await readFile(new URL('../fixtures/product-label.mbs.json', import.meta.url));
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  const result = await page.evaluate(
    async ({ base, studioGlue, printerGlue, source }) => {
      // The module as the app loaded it (the dev server may add a query to its URL), for its inline host.
      const url = performance
        .getEntriesByType('resource')
        .map((entry) => entry.name)
        .find((name) => new URL(name).pathname === '/src/app/printer-sdk.ts')!;
      const { inlineHost, loadPrinterSdk } = (await import(
        url
      )) as typeof import('../../apps/pwa/src/app/printer-sdk.js');
      const engine = await import(`${base}packages/studio-editor/dist/engine/index.js`);
      const [studio, printers] = await Promise.all([import(studioGlue), import(printerGlue)]);
      await Promise.all([studio.default(), printers.default()]);
      const inline = engine.createPrinterSdk(studio, printers);
      const sdk = await loadPrinterSdk();
      const perf = window.__mbPerf!;
      // The product label, a v6 file since story E3-23, carries its bytes itself, as a caller outside the editor gives
      // them.
      const { fromV6Document } = await import(`${base}packages/studio-editor/dist/core/index.js`);
      const label = fromV6Document(source);
      const definitions = await sdk.printerDefinitions();
      // A printer whose head is wide enough for the label, and a Brother one for the batch.
      const settled = await Promise.allSettled(
        definitions.map((printer) => inline.plan(label, printer, { copies: 1 })),
      );
      const printer = definitions[settled.findIndex(({ status }) => status === 'fulfilled')];
      const brother = definitions.find(
        (item, index) => item.protocols.includes('brother') && settled[index].status === 'fulfilled',
      )!;
      perf.reset();
      const single = await sdk.plan(label, printer, { copies: 2 });
      const batch = await sdk.planBatch!([label, label], brother, { copies: 1 });
      const calls = { page: [...perf.page], worker: [...perf.worker] };
      const host = inlineHost();
      return {
        single: JSON.stringify(single) === JSON.stringify(await inline.plan(label, printer, { copies: 2 })),
        batch:
          JSON.stringify(batch) === JSON.stringify(await inline.planBatch!([label, label], brother, { copies: 1 })),
        actions: single.actions.length,
        calls,
        inline: host && { resources: host.resources.size, build: host.buildInfo.commit === sdk.buildInfo.commit },
      };
    },
    { base: `/@fs${root}`, ...GLUE, source: JSON.parse(fixture.toString('utf8')) as unknown },
  );
  expect(result.actions).toBeGreaterThan(0);
  expect(result.single).toBe(true);
  expect(result.batch).toBe(true);
  // Three pages rendered in the worker and planned there in two calls (E2-45a); the page makes neither call.
  expect(result.calls.worker.filter((name) => name === 'renderMonoPageV6')).toHaveLength(3);
  expect(result.calls.worker.filter((name) => name === 'plan')).toHaveLength(2);
  expect(result.calls.page).not.toContain('plan');
  expect(result.calls.page).not.toContain('renderMonoPageV6');
  // The page's instance of the posted Studio module, with an empty store (E2 keeps no resource inline).
  expect(result.inline).toEqual(withholdModule ? undefined : { resources: 0, build: true });
});

// Story E3-22: the canvas evaluates its texts with the engine, in the inline host, or where the page has none in the
// worker, whose answer it shows when it comes.
test("the canvas shows each record's evaluated text, from the worker where the page has no inline host", async ({
  page,
  withholdModule,
}) => {
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  await page.evaluate(() => window.__mbPerf!.reset());
  await page.getByRole('button', { name: 'Text', exact: true }).click();
  const textField = page.locator('#sidebar-panel-properties').getByLabel('Text', { exact: true });
  await textField.fill('{{name | upper}} {{price | number:2}}');
  await textField.press('Tab');
  await openPanel(page, 'Records');
  const panel = page.locator('#sidebar-panel-data');
  await panel
    .locator('input[type=file]')
    .setInputFiles({ name: 'items.csv', mimeType: 'text/csv', buffer: Buffer.from('name,price\nJam,4.5\nTea,3\n') });
  const text = page.locator('.element.text span.text-body');
  await expect(text).toHaveText('JAM 4.50');
  await panel.getByRole('button', { name: 'Preview record 2' }).click();
  await expect(text).toHaveText('TEA 3.00');
  // The data panel's record preview (folded), from the same engine.
  await expect(panel.getByText('Text: TEA 3.00', { exact: true })).toBeAttached();
  const worker = await page.evaluate(() => [...window.__mbPerf!.worker]);
  if (withholdModule) expect(worker).toContain('evaluate');
  else expect(worker).not.toContain('evaluate');
});

// Decision 18 of the E3 stories: the canvas and the panels evaluate in the browser's language and on today's date in
// its time zone, as every output fills a record, so a derived column shows on the canvas what prints.
test.describe('in a browser set to French on 2026-12-29', () => {
  test.use({ locale: 'fr-FR', timezoneId: 'Europe/Paris' });

  test("the canvas, the data panel, the data sheet and the thermal preview show a derived column in the browser's language and on today's date", async ({
    page,
  }) => {
    // The page's clock only: the page reads the locale and date and sends them to the worker with every call.
    await page.clock.setFixedTime(new Date('2026-12-29T10:00:00Z'));
    await page.goto('/');
    await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
    const expected = '4,50 2026-12-29';
    await page.getByRole('button', { name: 'Text', exact: true }).click();
    const textField = page.locator('#sidebar-panel-properties').getByLabel('Text', { exact: true });
    await textField.fill('{{line}}');
    await textField.press('Tab');
    await openPanel(page, 'Records');
    const panel = page.locator('#sidebar-panel-data');
    await panel
      .locator('input[type=file]')
      .setInputFiles({ name: 'items.csv', mimeType: 'text/csv', buffer: Buffer.from('name,price\nJam,4.5\n') });
    await panel.getByRole('button', { name: 'Add derived column' }).click();
    const form = panel.getByRole('form', { name: 'Derived column' });
    await form.getByLabel('Column name').fill('line');
    await form.getByLabel('Formula').fill('{{price | number:2}} {{@date}}');
    await expect(form.locator('.preview')).toHaveText(`= ${expected}`);
    await form.getByRole('button', { name: 'Add column' }).click();
    await expect(page.locator('.element.text span.text-body')).toHaveText(expected);
    const sheet = panel.getByRole('table', { name: 'Data records' });
    await expect(sheet.locator('td.derived').first()).toHaveText(expected);
    await expect(panel.locator('dd', { hasText: expected })).toBeAttached();
    const download = page.waitForEvent('download');
    await panel.getByRole('button', { name: 'Export CSV' }).click();
    const csv = Buffer.concat(await (await (await download).createReadStream()).toArray()).toString();
    // The CSV quotes the value, whose decimal comma would otherwise split it.
    expect(csv).toContain(`Jam,4.5,"${expected}"`);
    // The thermal preview, which the engine fills in the worker, prints what the canvas shows: the same raster as the
    // text written out.
    const preview = page.locator('canvas[aria-label^="Proof of "]');
    const shown = () =>
      preview.evaluate((node) => {
        const canvas = node as HTMLCanvasElement;
        const data = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
        let ink = 0;
        let hash = 0;
        for (let at = 0; at < data.length; at += 4) {
          if (data[at] < 128) ink++;
          hash = (Math.imul(hash, 31) + data[at]) | 0;
        }
        return { width: canvas.width, height: canvas.height, ink, hash };
      });
    const renders = () => page.evaluate(() => window.__mbPerf!.worker.filter((name) => name === 'renderPage').length);
    await page.evaluate(() => window.__mbPerf!.reset());
    await page.getByRole('group', { name: 'Rendering mode' }).getByRole('button', { name: 'Proof' }).click();
    await expect(preview).toBeAttached({ timeout: 30000 });
    await expect.poll(renders, { timeout: 30000 }).toBeGreaterThan(0);
    await page.waitForTimeout(500);
    const derived = await shown();
    expect(derived.ink).toBeGreaterThan(0);
    // The text, still selected, written out in Properties, back in Design: Proof allows no edits (story E3-44).
    const modes = page.getByRole('group', { name: 'Rendering mode' });
    await modes.getByRole('button', { name: 'Design' }).click();
    await openPanel(page, 'Properties');
    await textField.fill(expected);
    await textField.press('Tab');
    await page.evaluate(() => window.__mbPerf!.reset());
    await modes.getByRole('button', { name: 'Proof' }).click();
    await expect.poll(renders, { timeout: 30000 }).toBeGreaterThan(0);
    await expect.poll(shown, { timeout: 30000 }).toEqual(derived);
  });

  test("the canvas, the data panel, the template syntax reference and the data mapping evaluate a text in the browser's language and on today's date", async ({
    page,
  }) => {
    // A little after midnight in Paris, while it is still 2026-12-28 in UTC.
    await page.clock.setFixedTime(new Date('2026-12-28T23:30:00Z'));
    await page.goto('/');
    await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
    await page.getByRole('button', { name: 'Text', exact: true }).click();
    const textField = page.locator('#sidebar-panel-properties').getByLabel('Text', { exact: true });
    await textField.fill('{{@date}} {{price | number:2}}');
    await textField.press('Tab');
    await openPanel(page, 'Records');
    const panel = page.locator('#sidebar-panel-data');
    await panel
      .locator('input[type=file]')
      .setInputFiles({ name: 'items.csv', mimeType: 'text/csv', buffer: Buffer.from('name,price\nJam,4.5\n') });
    await expect(page.locator('.element.text span.text-body')).toHaveText('2026-12-29 4,50');
    await expect(panel.getByText('Text: 2026-12-29 4,50', { exact: true })).toBeAttached();
    // The template syntax reference, against the record the canvas shows.
    await page.locator('summary', { hasText: 'Help' }).click();
    await page.getByRole('button', { name: 'Template syntax…' }).click();
    const dialog = page.getByRole('dialog', { name: 'Template syntax' });
    await expect(dialog.locator('output')).toHaveText('EUR 4,50');
    await dialog.getByLabel('Expression').fill('{{@date}}');
    await expect(dialog.locator('output')).toHaveText('2026-12-29');
    await page.keyboard.press('Escape');
    // The data mapping's preview of a row of another file on the label.
    await page.getByRole('group', { name: 'Workspace' }).getByRole('button', { name: 'Data', exact: true }).click();
    await page
      .locator('input[aria-label="Data file"]')
      .setInputFiles({ name: 'more.csv', mimeType: 'text/csv', buffer: Buffer.from('name,price\nTea,3\n') });
    await page.getByRole('button', { name: 'Select 1 match', exact: true }).click();
    await page.getByRole('button', { name: 'Map 1 row', exact: true }).click();
    const picture = page.getByRole('img', { name: 'Mapped label' });
    await expect(picture).toBeVisible({ timeout: 20000 });
    const svg = await picture.evaluate(async (node) => (await fetch((node as HTMLImageElement).src)).text());
    expect(svg).toContain('2026-12-29 3,00');
  });
});

// The review of E3-22: where the engine refuses the design, the CSV export and the data view's mapping show its
// message.
test("the CSV export and the data mapping show the engine's message for a formula it refuses", async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  await openPanel(page, 'Records');
  const panel = page.locator('#sidebar-panel-data');
  await panel
    .locator('input[type=file]')
    .setInputFiles({ name: 'items.csv', mimeType: 'text/csv', buffer: Buffer.from('name,price\nJam,4.5\n') });
  await panel.getByRole('button', { name: 'Add derived column' }).click();
  const form = panel.getByRole('form', { name: 'Derived column' });
  await form.getByLabel('Column name').fill('long');
  // Longer than a derived column's formula may be.
  await form.getByLabel('Formula').fill(`{{price}}${' '.repeat(5000)}`);
  await form.getByRole('button', { name: 'Add column' }).click();
  const message = 'The label document is invalid.';
  let downloads = 0;
  page.on('download', () => downloads++);
  await expect(panel.getByRole('alert')).toHaveCount(0);
  await panel.getByRole('button', { name: 'Export CSV' }).click();
  await expect(panel.getByRole('alert')).toHaveText(message);
  expect(downloads).toBe(0);
  await page.getByRole('group', { name: 'Workspace' }).getByRole('button', { name: 'Data', exact: true }).click();
  await page
    .locator('input[aria-label="Data file"]')
    .setInputFiles({ name: 'more.csv', mimeType: 'text/csv', buffer: Buffer.from('name,price\nTea,3\n') });
  await page.getByRole('button', { name: 'Select 1 match', exact: true }).click();
  await page.getByRole('button', { name: 'Choose template', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText(message);
});

// In a time zone west of UTC, where a `now` late in the evening is on the next day in UTC: the inline host sends `now`
// as its UTC date, as the TypeScript evaluator reads it, never its local one.
test.describe('west of UTC', () => {
  test.use({ timezoneId: 'America/New_York' });

  test('the inline host evaluates every template of the SDK corpus as the TypeScript evaluator does', async ({
    page,
    withholdModule,
  }) => {
    const corpus = JSON.parse(
      await readFile(new URL('../../../mb-studio-sdk/fixtures/template/corpus.json', import.meta.url), 'utf8'),
    ) as { cases: { name: string; template: string; fields: Record<string, string>; locale: string; date: string }[] };
    await page.goto('/');
    await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
    const result = await page.evaluate(
      async ({ base, cases }) => {
        const url = performance
          .getEntriesByType('resource')
          .map((entry) => entry.name)
          .find((name) => new URL(name).pathname === '/src/app/printer-sdk.ts')!;
        const { inlineHost, loadPrinterSdk } = (await import(
          url
        )) as typeof import('../../apps/pwa/src/app/printer-sdk.js');
        const { evaluateTemplate } = await import(`${base}packages/studio-editor/dist/index.js`);
        await loadPrinterSdk();
        const host = inlineHost();
        if (!host) return undefined;
        // Which failure is tests/inline-host.test.ts's to compare, on the same module's Node build.
        const outcome = (run: () => string) => {
          try {
            return run();
          } catch {
            return 'throws';
          }
        };
        const now = new Date('2026-12-24T23:30:00-05:00');
        const contexts = cases.flatMap((test) => [
          { source: test.template, context: { record: test.fields, locale: test.locale, currentDate: test.date } },
          // `now`, which the page sends as `currentDate`.
          { source: test.template, context: { record: test.fields, locale: test.locale, now } },
        ]);
        return {
          count: contexts.length,
          differ: contexts
            .map(({ source, context }) => ({
              source,
              engine: outcome(() => host.evaluate(source, context)),
              typescript: outcome(() => evaluateTemplate(source, context) as string),
            }))
            .filter(({ engine, typescript }) => engine !== typescript),
          date: outcome(() => host.evaluate('{{@date}}', { record: {}, now })),
          localDay: now.getDate(),
        };
      },
      { base: `/@fs${root}`, cases: corpus.cases },
    );
    if (withholdModule) {
      expect(result).toBeUndefined();
      return;
    }
    expect(result).toEqual({ count: corpus.cases.length * 2, differ: [], date: '2026-12-25', localDay: 24 });
  });
});

// Story E3-04: the v6 methods in the browser, against mb-studio-sdk's fixtures at the pin, as
// packages/studio-editor/tests/engine-v6.test.ts runs them in Node.
test("the worker's renderPage gives each converted golden its thermal record's raster, and fields and resolveRecord what the TypeScript gives", async ({
  page,
  withholdModule,
}) => {
  const sdkFile = async <T>(path: string) =>
    JSON.parse(await readFile(new URL(`../../../mb-studio-sdk/${path}`, import.meta.url), 'utf8')) as T;
  type Json = Record<string, unknown>;
  const engineV6 = await sdkFile<{ pages: { document: string; page: string; options: Json; raster: Json }[] }>(
    'fixtures/engine-v6.json',
  );
  const templates = await sdkFile<{
    documents: { name: string; validate?: false; v6: Json; typescript: Json }[];
    materialize: { document: string; record: Record<string, unknown>; locale: string; currentDate: string }[];
  }>('fixtures/template/v6-documents.json');
  const fileForm = async (value: Json) => (typeof value.$file === 'string' ? sdkFile<Json>(value.$file) : value);
  const goldens = await Promise.all(
    engineV6.pages.map(async (test) => ({ ...test, document: await sdkFile<Json>(test.document) })),
  );
  // Each v4 form with the names E3-08 gave QR codes and code data, as today's editor reads it.
  const editorForm = (document: Json) => ({
    ...document,
    elements: (document.elements as Json[]).map((element) => {
      const { value, ...rest } = element;
      const type = element.type === 'qr' ? 'qr-code' : element.type;
      return value === undefined ? { ...rest, type } : { ...rest, type, data: value };
    }),
  });
  const documents = await Promise.all(
    templates.documents
      .filter((entry) => entry.validate !== false)
      .map(async (entry) => ({
        name: entry.name,
        v6: await fileForm(entry.v6),
        editor: editorForm(await fileForm(entry.typescript)),
      })),
  );
  const records = templates.materialize
    .filter((test) => documents.some(({ name }) => name === test.document))
    .map((test) => ({
      ...test,
      record: Object.fromEntries(
        Object.entries(test.record).map(([key, value]) => [
          key,
          typeof value === 'string' ? value : String((value as Json).$string).repeat(Number((value as Json).$times)),
        ]),
      ),
    }));
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  const result = await page.evaluate(
    async ({ base, goldens, documents, records }) => {
      const url = performance
        .getEntriesByType('resource')
        .map((entry) => entry.name)
        .find((name) => new URL(name).pathname === '/src/app/printer-sdk.ts')!;
      const { inlineHost, loadPrinterSdk } = (await import(
        url
      )) as typeof import('../../apps/pwa/src/app/printer-sdk.js');
      const core = await import(`${base}packages/studio-editor/dist/core/index.js`);
      type Engine = import('../../packages/studio-editor/src/engine/index.js').EditorEngine;
      // The editor's `Engine` (story E3-21b); its template calls as the worker answers them, beside the inline host's.
      const sdk = (await loadPrinterSdk()).engine as Engine;
      const host = inlineHost();
      // The raster as the thermal records describe it, its keys in byte order; `other` counts the pixels that are
      // neither opaque black nor opaque white.
      const rasterOf = async ({ kind, width, height, pixels, media }: Awaited<ReturnType<Engine['renderPage']>>) => {
        const stride = Math.ceil(width / 8);
        const packed = new Uint8Array(stride * height);
        let black = 0;
        let other = 0;
        for (let index = 0; index < width * height; index++) {
          const [red, green, blue, alpha] = pixels.subarray(index * 4, index * 4 + 4);
          if (alpha !== 255 || red !== green || green !== blue || (red !== 0 && red !== 255)) other++;
          if (red !== 0) continue;
          packed[Math.floor(index / width) * stride + Math.floor((index % width) / 8)] |= 0x80 >> ((index % width) % 8);
          black++;
        }
        const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', packed));
        const sha256 = [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('');
        return { kind, media: Boolean(media), other, raster: { black, height, sha256, width } };
      };
      const rasters = [];
      for (const test of goldens)
        rasters.push(await rasterOf(await sdk.renderPage(test.document as never, test.page, test.options as never)));
      // The code of the engine's error for each failure of the TypeScript evaluator (tests/inline-host.test.ts).
      const codes: Record<string, string> = {
        'unclosed expression': 'template.unclosed',
        'unknown field': 'template.unknown_field',
        'unknown transform': 'template.unknown_transform',
        'template limit exceeded': 'template.too_large',
        'invalid numeric/date value': 'template.invalid_value',
      };
      // Objects compared with their keys sorted: the module returns a record's fields in byte order.
      const sorted = (value: unknown) =>
        JSON.stringify(value, (_, item: unknown) =>
          item && typeof item === 'object' && !Array.isArray(item)
            ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1)))
            : item,
        );
      const typescript = (run: () => unknown) => {
        try {
          return sorted(run());
        } catch (error) {
          return codes[(error as Error).message.split(':')[0]];
        }
      };
      const engine = async (run: () => unknown) => {
        try {
          return sorted(await run());
        } catch (error) {
          return (error as { code?: string }).code;
        }
      };
      const differ: string[] = [];
      let compared = 0;
      const compare = async (what: string, expected: string | undefined, run: (inline: boolean) => unknown) => {
        for (const inline of host ? [true, false] : [false]) {
          compared++;
          if ((await engine(() => run(inline))) !== expected) differ.push(`${what}, ${inline ? 'inline' : 'worker'}`);
        }
      };
      // The recorded model holds text as v4 did: a frame and its story since story E3-12, as the v5 reader reads it.
      // Its template is v6's data since story E3-15.
      const { readTexts } = await import(`${base}packages/studio-editor/dist/core/v5-text.js`);
      const { storedData } = await import(`${base}packages/studio-editor/dist/core/v5-data.js`);
      for (const document of documents) {
        const editor = document.editor as Json & { elements: Json[]; fonts?: Json[] };
        const v4 = editor.elements.map((element) =>
          element.type === 'text'
            ? {
                fontFamily: 'sans-serif',
                fontSize: 4,
                fontWeight: 400,
                horizontalAlign: 'left',
                verticalAlign: 'top',
                overflow: 'word-wrap',
                ...element,
              }
            : element,
        );
        const read = readTexts(v4, editor.fonts ?? [], { fonts: editor.fonts ?? [] }, undefined);
        // Its elements are the first page's since story E3-14, which the fields and records do not size.
        const { elements: _elements, media: _media, template, ...rest } = editor;
        const pages = [{ id: 'page-1', size: { width: 50_000, height: 30_000 }, elements: read.elements }];
        const data = template === undefined ? undefined : storedData(template);
        document.editor = {
          ...rest,
          pages,
          stories: read.stories,
          fonts: read.fonts,
          ...(data && { data }),
        } as typeof document.editor;
      }
      for (const { name, v6, editor } of documents) {
        const inputs = core.documentInputs(editor);
        const fields = typescript(() => ({
          placeholders: core.documentFields(editor),
          inputs: inputs.fields,
          derived: inputs.derived.map(({ name: column, expression }: Json) => ({ name: column, expression })),
        }));
        await compare(`fields of ${name}`, fields, (inline) =>
          inline ? host!.fields(v6 as never) : sdk.templates.worker.fields(v6 as never),
        );
      }
      for (const test of records) {
        const { v6, editor } = documents.find(({ name }) => name === test.document)!;
        for (const lenient of [false, true]) {
          const options = { locale: test.locale, currentDate: test.currentDate, lenient };
          await compare(
            `resolveRecord of ${test.document} ${JSON.stringify(test.record).slice(0, 40)}, lenient ${lenient}`,
            typescript(() => core.resolveRecord(editor.data, test.record, options)),
            (inline) =>
              inline
                ? host!.resolveRecord(v6 as never, test.record, options)
                : sdk.templates.worker.resolveRecord(v6 as never, test.record, options),
          );
        }
      }
      return { rasters, differ, compared, inline: Boolean(host) };
    },
    { base: `/@fs${root}`, goldens, documents, records },
  );
  expect(result.rasters).toEqual(
    engineV6.pages.map((test) => ({
      kind: 'rgba',
      media: true,
      other: 0,
      raster: Object.fromEntries(
        Object.keys(test.raster)
          .sort()
          .map((key) => [key, test.raster[key]]),
      ),
    })),
  );
  expect(result.inline).toBe(!withholdModule);
  expect(result.differ).toEqual([]);
  expect(result.compared).toBe((documents.length + records.length * 2) * (withholdModule ? 1 : 2));
});

// Story E3-05: the v6 exports, imports and print in the browser, against mb-studio-sdk's fixtures at the pin, as
// packages/studio-editor/tests/engine-v6-outputs.test.ts runs them in Node: each runs in the worker, the page calls no
// module function of them, and each gives the bytes the module gives natively.
test("the worker's export, planSheet, imports and planPrint of a v6 document give the module's own results", async ({
  page,
}) => {
  const sdkFile = async (path: string) => readFile(new URL(`../../../mb-studio-sdk/${path}`, import.meta.url));
  const sdkJson = async <T>(path: string) => JSON.parse((await sdkFile(path)).toString('utf8')) as T;
  type Json = Record<string, unknown>;
  const outputs = await sdkJson<{
    documents: { template: Json };
    calls: { export: string; args: Json[]; sha256: string; notices?: unknown[] }[];
  }>('fixtures/engine-outputs.json');
  const pdfCases = await sdkJson<{
    cases: {
      call: string;
      pdf: string;
      code?: string;
      dpi: number;
      rasters: { slot?: number; pixelsSha256: string }[];
    }[];
  }>('fixtures/pdf-import/records.json');
  const laPoste = pdfCases.cases.find((test) => test.call === 'extractLaPostePdf' && test.code === 'L24A')!;
  const pdf = [...(await sdkFile(`fixtures/pdf-import/${laPoste.pdf}`))];
  // Each call's arguments, the documents read from their files.
  const calls = await Promise.all(
    outputs.calls.map(async (call) => ({
      ...call,
      args: await Promise.all(
        call.args.map((arg) =>
          arg.$document ? outputs.documents.template : arg.$file ? sdkJson<Json>(String(arg.$file)) : arg.$json,
        ),
      ),
    })),
  );
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  const result = await page.evaluate(
    async ({ base, studioGlue, printerGlue, calls, template, pdf, dpi }) => {
      const { loadPrinterSdk } = await import('/src/app/printer-sdk.js');
      const engine = await import(`${base}packages/studio-editor/dist/engine/index.js`);
      // The editor's `Engine`, through the worker and in one host (story E3-21b).
      const sdk = (await loadPrinterSdk()).engine;
      const [studio, printers] = await Promise.all([import(studioGlue), import(printerGlue)]);
      await Promise.all([studio.default(), printers.default()]);
      const inline = engine.createPrinterSdk(studio, printers).engine as typeof sdk;
      const perf = window.__mbPerf!;
      perf.reset();
      const sha256 = async (bytes: Uint8Array) =>
        [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
          .map((byte) => byte.toString(16).padStart(2, '0'))
          .join('');
      const digests = [];
      for (const call of calls) {
        if (call.export === 'exportDocument') {
          // An export's file and its notices (story E4-24), which the fixture records beside its digest.
          const file = await sdk.export(call.args[0] as never, call.args[1] as never);
          digests.push(
            (await sha256(file.bytes)) === call.sha256 && JSON.stringify(file.notices) === JSON.stringify(call.notices),
          );
        } else {
          const plan = new TextEncoder().encode(JSON.stringify(await sdk.planSheet(call.args[0] as never)));
          digests.push((await sha256(plan)) === call.sha256);
        }
      }
      // The stamps' PNGs decode to the grey pixels the fixture records.
      const stamps = await sdk.importLaPoste(new Uint8Array(pdf), { format: 'L24A', dpi });
      const pixels = [];
      for (const stamp of stamps) {
        const bitmap = await createImageBitmap(new Blob([stamp.image.bytes], { type: 'image/png' }));
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
        const context = canvas.getContext('2d')!;
        context.drawImage(bitmap, 0, 0);
        const rgba = context.getImageData(0, 0, bitmap.width, bitmap.height).data;
        pixels.push({ slot: stamp.slot, sha256: await sha256(rgba.filter((_, offset) => offset % 4 === 0)) });
      }
      // A batch of the template's three records, rendered and planned in the worker as in one host.
      const options = { copies: 1, streaming: false, lzo: false, batch: true };
      const source = { template, records: { indices: [0, 1, 2] } };
      const plan = await sdk.planPrint(source as never, 'ql-1100', options);
      const same = JSON.stringify(plan) === JSON.stringify(await inline.planPrint(source as never, 'ql-1100', options));
      // The engine writes SVG since mb-studio-sdk's E4-29, and refuses `cut` until E6b.
      const unsupported = await sdk
        .export(template as never, { format: 'cut', profile: 'thermal' })
        .catch((error: unknown) => error);
      return {
        digests,
        pixels,
        same,
        actions: plan.actions.length,
        unsupported,
        worker: [...new Set(perf.worker)],
        page: [...new Set(perf.page)],
      };
    },
    { base: `/@fs${root}`, ...GLUE, calls, template: outputs.documents.template, pdf, dpi: laPoste.dpi },
  );
  expect(result.digests).toEqual(calls.map(() => true));
  expect(result.pixels).toEqual(laPoste.rasters.map((raster) => ({ slot: raster.slot, sha256: raster.pixelsSha256 })));
  expect(result.same).toBe(true);
  expect(result.actions).toBeGreaterThan(0);
  expect(result.unsupported).toEqual({
    version: 1,
    code: 'export.unsupported',
    message: 'This export format is not available yet.',
  });
  const v6Functions = ['exportDocument', 'planSheetV6', 'importLaPoste', 'renderMonoPageV6', 'plan'];
  expect(result.worker).toEqual(expect.arrayContaining(v6Functions));
  expect(result.page.filter((name) => v6Functions.includes(name))).toEqual([]);
});

test('the equivalence fixture renders to the same bytes through the worker as on the page', async ({ page }) => {
  const fixture = JSON.parse(
    await readFile(new URL('../../../mb-studio-sdk/fixtures/wasm/equivalence.json', import.meta.url), 'utf8'),
  ) as { document: Record<string, unknown>; expectedPackedHex: string };
  await page.goto('/');
  const result = await page.evaluate(
    async ({ base, studioGlue, printerGlue, document }) => {
      const { loadPrinterSdk } = await import('/src/app/printer-sdk.js');
      // The /engine entry the app loads, and an adapter on the page of the SDK glue the app loads.
      const engine = await import(`${base}packages/studio-editor/dist/engine/index.js`);
      const [studio, printers] = await Promise.all([import(studioGlue), import(printerGlue)]);
      await Promise.all([studio.default(), printers.default()]);
      const inline = engine.createPrinterSdk(studio, printers);
      const worker = await loadPrinterSdk();
      const label = engine.fromSdkDocument(document);
      const hex = (bytes: Uint8Array) => [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
      // One bit per dot, set for a dark dot, rows padded to whole bytes: the fixture's packed raster.
      const packed = ({ width, height, rgba }: { width: number; height: number; rgba: Uint8Array }) => {
        const stride = Math.ceil(width / 8);
        const bytes = new Uint8Array(stride * height);
        for (let y = 0; y < height; y++)
          for (let x = 0; x < width; x++)
            if (rgba[(y * width + x) * 4] < 128) bytes[y * stride + (x >> 3)] |= 0x80 >> (x & 7);
        return hex(bytes);
      };
      const raster = [await worker.render(label), await inline.render(label)];
      return {
        png: [hex(await worker.exportPng(label)), hex(await inline.exportPng(label))],
        pdf: [hex((await worker.exportPdf([label])).bytes), hex((await inline.exportPdf([label])).bytes)],
        rgba: raster.map((item) => hex(item.rgba)),
        packed: raster.map(packed),
      };
    },
    // The fixture is a v4 document; read as v5, its one filled rectangle is the same document.
    {
      base: `/@fs${root}`,
      ...GLUE,
      document: { ...fixture.document, version: 5 },
    },
  );
  expect(result.png[0].length).toBeGreaterThan(16);
  expect(result.png[0]).toBe(result.png[1]);
  expect(result.pdf[0]).toBe(result.pdf[1]);
  expect(result.rgba[0]).toBe(result.rgba[1]);
  expect(result.packed).toEqual([fixture.expectedPackedHex, fixture.expectedPackedHex]);
});

// Story E2-33: the worker host in every Playwright engine. Firefox and WebKit run this spec in CI's engines job and in
// the pinned image (`npm run test:engines`); docs/engine-worker-browsers.md records what each engine does.

/**
 * Whether the worker's `ready` carries the compiled module in each engine (E2-29: the page compiles it itself where
 * it does not), as Playwright 1.62.1's builds behave. docs/engine-worker-browsers.md records the same table.
 */
const READY_CARRIES_MODULE: Record<string, boolean> = { chromium: true, firefox: true, webkit: true };

type EngineMessage = {
  from: 'page' | 'worker';
  type: unknown;
  id: unknown;
  method: unknown;
  module: boolean;
  code: unknown;
  /** The module function a `mb-perf-worker-call` names (test mode only). */
  name: unknown;
};

/**
 * Keeps a summary of each message between the page and the engine worker in `window.__mbEngineMessages` (an init
 * script, so it works in the release build too): who sent it, its type, call id and method, whether it carried a
 * compiled module, the code of its error and the module function its call log names. A message the page could not
 * deserialize shows as `messageerror`. The worker's messages are kept in the order it posted them.
 */
function recordEngineMessages() {
  const log: EngineMessage[] = ((window as unknown as { __mbEngineMessages: EngineMessage[] }).__mbEngineMessages = []);
  const summary = (from: EngineMessage['from'], data: unknown): EngineMessage => {
    const message = (typeof data === 'object' && data !== null ? data : {}) as Record<string, unknown>;
    const error = message.error as { code?: unknown } | undefined;
    const module = message.module instanceof WebAssembly.Module;
    const { type, id, method, name } = message;
    return { from, type, id, method, module, code: error?.code, name };
  };
  // No class fields: Playwright's transform of an init script would call helpers the page lacks.
  const engines = new WeakSet<Worker>();
  class RecordedWorker extends Worker {
    constructor(url: string | URL, options?: WorkerOptions) {
      super(url, options);
      if (!String(url).includes('engine-worker')) return;
      engines.add(this);
      this.addEventListener('message', (event) => log.push(summary('worker', event.data)));
      this.addEventListener('messageerror', () => log.push(summary('worker', { type: 'messageerror' })));
    }
    postMessage(message: unknown, transfer?: Transferable[] | StructuredSerializeOptions) {
      if (engines.has(this)) log.push(summary('page', message));
      super.postMessage(message, transfer as Transferable[]);
    }
  }
  window.Worker = RecordedWorker;
}
const engineMessages = (page: Page) =>
  page.evaluate(() => (window as unknown as { __mbEngineMessages: EngineMessage[] }).__mbEngineMessages);
/** How the worker started, from the messages recorded: `ready` (with or without the module) or its failure. */
const engineStarts = async (page: Page) =>
  (await engineMessages(page))
    .filter(({ from, type }) => from === 'worker' && ['ready', 'start-failed', 'messageerror'].includes(String(type)))
    .map(({ type, module, code }) => ({ type, module, code }));

/** Turns on the thermal preview in the editor, which the engine worker renders; the button waits for the engine. */
async function renderThermalPreview(page: Page) {
  await page
    .getByRole('group', { name: 'Rendering mode' })
    .getByRole('button', { name: 'Proof' })
    .click({ timeout: 30000 });
  await expect(page.locator('canvas[aria-label^="Proof of "]')).toBeAttached({ timeout: 30000 });
}
/** Opens the release build in the editor, as a returning user would: the release server is an origin of its own. */
const openEditor = (page: Page) => page.addInitScript(() => localStorage.setItem('mb-studio:view', 'editor'));

test('the worker answers ready, with the compiled module where the engine posts one', async ({
  page,
  browserName,
  withholdModule,
}) => {
  await page.addInitScript(recordEngineMessages);
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  const starts = await engineStarts(page);
  test.info().annotations.push({ type: 'ready', description: JSON.stringify(starts) });
  expect(starts).toEqual([
    { type: 'ready', module: !withholdModule && READY_CARRIES_MODULE[browserName], code: undefined },
  ]);
  // The printer module, compiled and warmed up, in a message of its own, which `ready` does not wait for (E2-45a).
  const posted = (await engineMessages(page))
    .filter(({ from, type }) => from === 'worker' && ['printer-module', 'ready'].includes(String(type)))
    .map(({ type, module }) => ({ type, module }));
  const carries = !withholdModule && READY_CARRIES_MODULE[browserName];
  expect(posted).toHaveLength(2);
  expect(posted).toEqual(
    expect.arrayContaining([
      { type: 'printer-module', module: carries },
      { type: 'ready', module: carries },
    ]),
  );
});

test('a cancelled queued call rejects with engine.cancelled and never runs in the worker', async ({ page }) => {
  await page.addInitScript(recordEngineMessages);
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  const result = await page.evaluate(
    async ({ base }) => {
      const url = performance
        .getEntriesByType('resource')
        .map((entry) => entry.name)
        .find((name) => new URL(name).pathname === '/src/app/printer-sdk.ts')!;
      const { loadPrinterSdk } = (await import(url)) as typeof import('../../apps/pwa/src/app/printer-sdk.js');
      const { defaultDocument } = await import(`${base}packages/studio-editor/dist/model/index.js`);
      const sdk = await loadPrinterSdk();
      const log = (window as unknown as { __mbEngineMessages: EngineMessage[] }).__mbEngineMessages;
      const until = async (found: () => EngineMessage | undefined) => {
        for (let tries = 0; tries < 600; tries++) {
          const message = found();
          if (message) return message;
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        throw new Error('the engine worker never sent the message awaited');
      };
      window.__mbPerf!.reset();
      // Three PDFs of 100 labels keep the worker busy, so the render posted after them waits in its queue.
      const labels = Array.from({ length: 100 }, () => defaultDocument());
      const busy = Promise.all(Array.from({ length: 3 }, () => sdk.exportPdf(labels)));
      const controller = new AbortController();
      const render = sdk.render(defaultDocument(), undefined, { signal: controller.signal }).then(
        () => 'resolved',
        (error: unknown) => (error instanceof DOMException ? [error.name, error.message] : String(error)),
      );
      // The adapter's render is the `Engine`'s `renderPage` on the wire (story E3-21b).
      const posted = await until(() => log.find(({ from, method }) => from === 'page' && method === 'renderPage'));
      controller.abort();
      // The page rejects at once; the worker drops the call from its queue and answers its own error.
      const rejected = await render;
      const answer = await until(() => log.find(({ from, id }) => from === 'worker' && id === posted.id));
      await busy;
      const worker = [...window.__mbPerf!.worker];
      return { rejected, answer: { type: answer.type, code: answer.code }, worker };
    },
    { base: `/@fs${root}` },
  );
  expect(result.rejected).toEqual(['AbortError', 'The call was cancelled.']);
  expect(result.answer).toEqual({ type: 'error', code: 'engine.cancelled' });
  expect(result.worker.filter((name) => name === 'exportDocument')).toHaveLength(3);
  expect(result.worker).not.toContain('renderPage');
});

test('the worker serves offline after one online start of the release build', async ({
  page,
  context,
  browserName,
}) => {
  test.slow();
  const release = await serveRelease();
  try {
    await page.addInitScript(recordEngineMessages);
    await openEditor(page);
    // One online start: the service worker installs, precaching the engine, and the engine worker starts.
    await page.goto(release.url);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await expect.poll(() => engineStarts(page), { timeout: 20000 }).toHaveLength(1);
    // The online start ends once the service worker controls the page and the page has loaded the Studio glue of its
    // inline host, which it imports only after a `ready` that carries the module. Going offline sooner fails a request
    // of the online start: the glue still on its way, from the network while the page is not yet controlled, or
    // aborted by the reload.
    const [{ module: inlineHost }] = await engineStarts(page);
    await expect
      .poll(
        () =>
          page.evaluate(() => ({
            controlled: navigator.serviceWorker.controller !== null,
            glue: performance
              .getEntriesByType('resource')
              .some(({ name }) => /\/assets\/mb_studio_wasm-[^/]*\.js$/.test(name)),
          })),
        { timeout: 20000 },
      )
      .toEqual({ controlled: true, glue: inlineHost });
    // Offline: the server stops. Playwright's WebKit fails any navigation while the context is set offline, even one
    // the service worker answers, so there the stopped server alone stands for the network.
    await release.stop();
    if (browserName !== 'webkit') await context.setOffline(true);
    const failed: string[] = [];
    page.on('requestfailed', (request) => failed.push(request.url()));
    await page.reload();
    // The engine starts from the precache first, so a file missing there fails here, naming the start.
    await expect
      .poll(async () => (await engineStarts(page)).map(({ type }) => type), { timeout: 20000 })
      .toEqual(['ready']);
    await renderThermalPreview(page);
    expect(failed).toEqual([]);
  } finally {
    await context.setOffline(false);
    await release.close();
  }
});

/**
 * The Content-Security-Policy a deployment could set without changing the app: scripts and workers from the app's
 * origin, and WebAssembly compilation. mb-studio sets none today; docs/engine-worker-browsers.md says why each part.
 */
const POLICY = "script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'";

test('a PDF import that could not fetch the PDF module fails alone, and the next one loads it in the same worker', async ({
  page,
  context,
}) => {
  // E2-38: the worker fetches the PDF module on the first import, and fetches it again where that failed. WebKit keeps
  // a failed dynamic import() for the worker's life, so the module's glue is part of the worker and only the module
  // is fetched then. The release build, as the service worker serves it in every engine.
  test.slow();
  const release = await serveRelease();
  const requested: string[] = [];
  context.on('request', (request) => {
    if (/mb_studio_pdf_bg/.test(request.url())) requested.push(request.url());
  });
  try {
    await page.addInitScript(recordEngineMessages);
    await openEditor(page);
    await page.goto(release.url);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await expect.poll(() => engineStarts(page), { timeout: 20000 }).toHaveLength(1);
    await renderThermalPreview(page);
    expect(requested).toEqual([]);

    await page.getByRole('group', { name: 'Workspace' }).getByRole('button', { name: 'Review', exact: true }).click();
    await page.getByRole('tablist', { name: 'Output' }).getByRole('tab', { name: 'La Poste sheets' }).click();
    const laposte = page.getByRole('tabpanel', { name: 'La Poste sheets' });
    const status = laposte.locator('p[aria-live="polite"]');
    const broken = { name: 'broken.pdf', mimeType: 'application/pdf', buffer: Buffer.from('not a PDF') };
    // The server stops: the module cannot be fetched, and the import fails with the fetch's error.
    await release.stop();
    await laposte.locator('input[type=file]').setInputFiles(broken);
    await expect(status).not.toBeEmpty({ timeout: 20000 });
    await expect(status).not.toContainText('PDF is malformed');
    // The server runs again: the same worker fetches the module, and the module reads the file.
    await release.start();
    await laposte.locator('input[type=file]').setInputFiles([]);
    await laposte.locator('input[type=file]').setInputFiles(broken);
    await expect(status).toHaveText('The PDF is malformed or not supported.', { timeout: 20000 });
    expect(await engineStarts(page)).toHaveLength(1);
    expect(requested.length).toBeGreaterThan(0);
  } finally {
    await release.close();
  }
});

/** A file of the Studio SDK checkout the app is built from (`.github/studio-sdk-ref` in CI). */
const studioSdkFile = (path: string) => readFile(new URL(`../../../mb-studio-sdk/${path}`, import.meta.url));
/** What the PDF module's importer refuses a PDF that exhausts the module's memory with (story E3-51). */
const PDF_TOO_LARGE = 'The PDF is larger than the label engine imports.';

test('a PDF that exhausts the PDF module shows its message, costs a worker of its own, and the next import reads its PDF (E3-51)', async ({
  page,
}) => {
  test.slow();
  // A PDF of 8 KB whose content inflates to 3 GiB: the module aborts at its 512 MiB in the call's worker.
  const bomb = {
    name: 'bomb.pdf',
    mimeType: 'application/pdf',
    buffer: await studioSdkFile('fixtures/pdf-bombs/content-3gib.pdf'),
  };
  const sheet = {
    name: 'sheet.pdf',
    mimeType: 'application/pdf',
    buffer: await studioSdkFile('fixtures/pdf-import/vector-a4.pdf'),
  };
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  const engineWorkers = () => page.evaluate(() => window.__mbPerf!.workers);
  const started = await engineWorkers();
  // The asset import shows the code's message...
  await openPanel(page, 'Assets');
  await page.locator('input[type=file][accept*="application/pdf"]').first().setInputFiles(bomb);
  await expect(page.getByRole('status').filter({ hasText: 'PDF is larger' })).toHaveText(PDF_TOO_LARGE, {
    timeout: 20000,
  });
  // ...and so does the La Poste panel, whose next import, in the same engine worker, reads its sheet.
  await page.getByRole('group', { name: 'Workspace' }).getByRole('button', { name: 'Review', exact: true }).click();
  await page.getByRole('tablist', { name: 'Output' }).getByRole('tab', { name: 'La Poste sheets' }).click();
  const laposte = page.getByRole('tabpanel', { name: 'La Poste sheets' });
  const status = laposte.locator('p[aria-live="polite"]');
  await laposte.locator('input[type=file]').setInputFiles(bomb);
  await expect(status).toHaveText(PDF_TOO_LARGE, { timeout: 20000 });
  await laposte.locator('input[type=file]').setInputFiles([]);
  await laposte.locator('input[type=file]').setInputFiles(sheet);
  await expect(status).toHaveText(/^Found [1-9]\d* occupied stamps\.$/, { timeout: 20000 });
  // No engine worker stopped: the editor's served the three imports.
  expect(await engineWorkers()).toBe(started);
  // The v6 import, in the same engine worker, gives the refusal's details, and the next import its pages.
  const v6 = await page.evaluate(
    async ([bombBytes, sheetBytes]) => {
      // The module as the app loaded it (the dev server may add a query to its URL): another URL would load a second
      // instance, with an engine worker of its own.
      const url = performance
        .getEntriesByType('resource')
        .map((entry) => entry.name)
        .find((name) => new URL(name).pathname === '/src/app/printer-sdk.ts')!;
      const { loadPrinterSdk } = (await import(url)) as typeof import('../../apps/pwa/src/app/printer-sdk.js');
      const sdk = await loadPrinterSdk();
      const refused = await sdk.engine.importPdf(new Uint8Array(bombBytes), { dpi: 300 }).then(
        () => null,
        (error: unknown) => error,
      );
      const pages = (await sdk.engine.importPdf(new Uint8Array(sheetBytes), { dpi: 72, pages: [1] })).pages.length;
      return { refused, pages };
    },
    [[...bomb.buffer], [...sheet.buffer]],
  );
  expect(v6).toEqual({
    refused: { version: 1, code: 'pdf.too_large', message: PDF_TOO_LARGE, details: { limit: 'memory' } },
    pages: 1,
  });
  expect(await engineWorkers()).toBe(started);
  // Each import ran in a worker of its own, terminated once it was answered.
  expect(await page.evaluate(() => window.__mbPerf!.pdfWorkers)).toEqual(
    Array.from({ length: 5 }, () => ['start', 'terminate']).flat(),
  );
});

test('a PDF import cancelled while it runs terminates its worker, and the next import runs (E3-51)', async ({
  page,
}) => {
  const sheet = [...(await studioSdkFile('fixtures/pdf-import/vector-a4.pdf'))];
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  const result = await page.evaluate(async (bytes) => {
    // The module as the app loaded it, whose engine worker `holdNext` reaches: another URL would load a second
    // instance, with an engine worker of its own, whose call the hold would never hold.
    const url = performance
      .getEntriesByType('resource')
      .map((entry) => entry.name)
      .find((name) => new URL(name).pathname === '/src/app/printer-sdk.ts')!;
    const { loadPrinterSdk } = (await import(url)) as typeof import('../../apps/pwa/src/app/printer-sdk.js');
    const sdk = (await loadPrinterSdk()).engine;
    const perf = window.__mbPerf!;
    const options = { dpi: 72, pages: [1] };
    const until = async (done: () => boolean, ms = 10_000) => {
      const started = performance.now();
      while (!done() && performance.now() - started < ms) await new Promise((resolve) => setTimeout(resolve, 10));
    };
    const seconds = (count: number) =>
      new Promise<'waiting'>((resolve) => setTimeout(() => resolve('waiting'), count * 1000));
    // The first import loads the module, so that the next starts its worker at once.
    await sdk.importPdf(new Uint8Array(bytes), options);
    perf.pdfWorkers.length = 0;
    const workers = perf.workers;
    // The held call never reaches its worker, which lives until the cancel reaches the importer, else until the
    // importer's 32 s.
    perf.holdNext('importPdf');
    const controller = new AbortController();
    const pending = sdk.importPdf(new Uint8Array(bytes), options, { signal: controller.signal }).then(
      () => 'resolved',
      (error: { code?: string }) => error.code,
    );
    await until(() => perf.pdfWorkers.includes('start'));
    const running = [...perf.pdfWorkers];
    // Still waiting while it is held.
    const held = await Promise.race([pending, seconds(1)]);
    controller.abort();
    const outcome = await pending;
    // The page rejects the call at once, and the cancel terminates its worker in the engine worker as soon.
    await until(() => perf.pdfWorkers.includes('terminate'), 2000);
    const cancelled = [...perf.pdfWorkers];
    // The next import runs at once, where a held call that the cancel never reached would keep the engine worker busy.
    const next = sdk.importPdf(new Uint8Array(bytes), options).then(({ pages }) => pages.length);
    const pages = await Promise.race([next, seconds(5)]);
    return { running, held, outcome, cancelled, pages, all: [...perf.pdfWorkers], restarted: perf.workers - workers };
  }, sheet);
  expect(result).toEqual({
    running: ['start'],
    held: 'waiting',
    outcome: 'engine.cancelled',
    cancelled: ['start', 'terminate'],
    pages: 1,
    all: ['start', 'terminate', 'start', 'terminate'],
    restarted: 0,
  });
});

test('a PDF import works offline once one import ran online, from the module and the worker the service worker keeps (E3-51)', async ({
  page,
  context,
  browserName,
}) => {
  // The engine worker starts the worker of each PDF call from the release build's chunk, which the service worker
  // precaches as it installs; it caches the module on the first import (question 11 of the E2 stories).
  test.slow();
  const sheet = {
    name: 'sheet.pdf',
    mimeType: 'application/pdf',
    buffer: await studioSdkFile('fixtures/pdf-import/vector-a4.pdf'),
  };
  const release = await serveRelease();
  const laPoste = async () => {
    await page.getByRole('group', { name: 'Workspace' }).getByRole('button', { name: 'Review', exact: true }).click();
    await page.getByRole('tablist', { name: 'Output' }).getByRole('tab', { name: 'La Poste sheets' }).click();
    const panel = page.getByRole('tabpanel', { name: 'La Poste sheets' });
    await panel.locator('input[type=file]').setInputFiles(sheet);
    await expect(panel.locator('p[aria-live="polite"]')).toHaveText(/^Found [1-9]\d* occupied stamps\.$/, {
      timeout: 20000,
    });
  };
  try {
    await page.addInitScript(recordEngineMessages);
    await openEditor(page);
    await page.goto(release.url);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await expect.poll(() => engineStarts(page), { timeout: 20000 }).toHaveLength(1);
    await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
    const cached = () =>
      page.evaluate(async () => {
        const keys = await Promise.all((await caches.keys()).map(async (key) => (await caches.open(key)).keys()));
        return keys.flat().map((request) => new URL(request.url).pathname);
      });
    const worker = (paths: string[]) => paths.some((path) => /\/assets\/pdf_worker-[\w-]+\.js$/.test(path));
    const module = (paths: string[]) => paths.some((path) => /\/assets\/mb_studio_pdf_bg-[\w-]+\.wasm$/.test(path));
    // Installed, before any import: the precache holds the worker chunk, but not the module.
    const installed = await cached();
    expect([worker(installed), module(installed)]).toEqual([true, false]);
    await laPoste();
    const imported = await cached();
    expect([worker(imported), module(imported)]).toEqual([true, true]);
    // Offline: the server stops (WebKit fails any navigation while the context is set offline, as above).
    await release.stop();
    if (browserName !== 'webkit') await context.setOffline(true);
    const failed: string[] = [];
    page.on('requestfailed', (request) => failed.push(request.url()));
    await page.reload();
    await expect
      .poll(async () => (await engineStarts(page)).map(({ type }) => type), { timeout: 20000 })
      .toEqual(['ready']);
    await laPoste();
    expect(failed).toEqual([]);
  } finally {
    await context.setOffline(false);
    await release.close();
  }
});

test('the engine runs under a strict Content-Security-Policy, which it would break without wasm-unsafe-eval', async ({
  page,
  withholdModule,
}) => {
  test.slow();
  const policies = [POLICY, "script-src 'self'; worker-src 'self'"];
  const [release, strict] = await Promise.all(
    policies.map((policy) => serveRelease({ 'content-security-policy': policy })),
  );
  try {
    await page.addInitScript(recordEngineMessages);
    // The document's violations only: the worker's are not reported here, and its ready or start-failed covers it.
    await page.addInitScript(() => {
      const violations: string[] = ((window as unknown as { __violations: string[] }).__violations = []);
      document.addEventListener('securitypolicyviolation', (event) =>
        violations.push(`${event.effectiveDirective} ${event.blockedURI}`),
      );
    });
    await openEditor(page);
    await page.goto(release.url);
    await renderThermalPreview(page);
    expect(await engineStarts(page)).toEqual([{ type: 'ready', module: !withholdModule, code: undefined }]);
    expect(await page.evaluate(() => (window as unknown as { __violations: string[] }).__violations)).toEqual([]);

    // The control: without 'wasm-unsafe-eval' the worker cannot compile the module, so the policy is in force.
    await page.goto(strict.url);
    await expect
      .poll(async () => (await engineStarts(page)).map(({ type }) => type), { timeout: 20000 })
      .toEqual(['start-failed']);
  } finally {
    await Promise.all([release.close(), strict.close()]);
  }
});

test('a sheet PDF export still reports its time, and a failed one its code, in the status line', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  // The panel replaces the diagnostics status with its own as soon as the PDF is built: keep every status shown.
  await page.evaluate(() => {
    const seen: string[] = ((window as unknown as { __statuses: string[] }).__statuses = []);
    const footer = document.querySelector('footer')!;
    new MutationObserver(() => seen.push(footer.textContent ?? '')).observe(footer, {
      subtree: true,
      childList: true,
      characterData: true,
    });
  });
  await page.locator('.menubar').getByText('Print', { exact: true }).click();
  await page.getByRole('button', { name: 'Label sheet…' }).click();
  const dialog = page.getByRole('tabpanel', { name: 'Label sheet' });
  await dialog.getByRole('combobox', { name: 'Label sheet' }).selectOption({ label: 'Custom grid…' });
  await expect(dialog.getByText(/1 page · 24 labels per full sheet/)).toBeVisible();
  const pending = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Export sheet PDF' }).click();
  await pending;
  await expect(page.locator('footer')).toContainText('Sheet PDF ready: 1 page.');
  const statuses = await page.evaluate(() => (window as unknown as { __statuses: string[] }).__statuses);
  expect(statuses.some((text) => /Sheet PDF built in \d+ ms\./.test(text))).toBe(true);

  // A sheet export the SDK refuses, with its code's fixed message (story E2-36): its diagnostics name the SDK's code. The SDK is the app's own, which reports to
  // the status line: the module as the app loaded it (the dev server may add a query to its URL).
  const error = await page.evaluate(async () => {
    const url = performance
      .getEntriesByType('resource')
      .map((entry) => entry.name)
      .find((name) => new URL(name).pathname === '/src/app/printer-sdk.ts')!;
    const { loadPrinterSdk } = (await import(url)) as typeof import('../../apps/pwa/src/app/printer-sdk.js');
    const sdk = await loadPrinterSdk();
    const layout = {
      kind: 'explicit' as const,
      id: 'one-slot',
      paperWidthUm: 210_000,
      paperHeightUm: 297_000,
      slots: [{ xUm: 0, yUm: 0, widthUm: 50_000, heightUm: 30_000 }],
    };
    return sdk.exportSheetPdf([], layout, { firstSlot: 0, dpi: 0 }).then(
      () => 'resolved',
      (reason: unknown) => [reason instanceof Error, reason instanceof Error ? reason.message : String(reason)],
    );
  });
  expect(error).toEqual([true, 'The sheet resolution must be positive.']);
  await expect(page.locator('footer')).toContainText('Sheet export failed (sheet.invalid_dpi).');
});

test("an SDK error reaches the status line with its code's fixed message", async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  const broken = { name: 'broken.pdf', mimeType: 'application/pdf', buffer: Buffer.from('not a PDF') };
  // The SDK rejects with the code `pdf.invalid` and its fixed message (story E2-36), where it threw the Rust error's
  // text before: the asset import shows the message...
  await openPanel(page, 'Assets');
  await page.locator('input[type=file][accept*="application/pdf"]').first().setInputFiles(broken);
  await expect(page.getByRole('status').filter({ hasText: 'PDF is malformed' })).toHaveText(
    'The PDF is malformed or not supported.',
  );
  // ...and so does the La Poste panel, which shows `String(error)`: the message alone, not "Error: ...".
  await page.getByRole('group', { name: 'Workspace' }).getByRole('button', { name: 'Review', exact: true }).click();
  await page.getByRole('tablist', { name: 'Output' }).getByRole('tab', { name: 'La Poste sheets' }).click();
  const laposte = page.getByRole('tabpanel', { name: 'La Poste sheets' });
  await laposte.locator('input[type=file]').setInputFiles(broken);
  await expect(laposte).toContainText('The PDF is malformed or not supported.');
  await expect(laposte).not.toContainText('Error: The PDF');
  await expect(laposte).not.toContainText('StudioSdkError');
});

test("a fixed message of the adapter reaches the canvas's preview error", async ({ page }) => {
  // The product label's fields are not in the imported CSV, so the preview's materialization fails in the worker with
  // a DocumentMaterializationError, whose fixed message the canvas shows.
  const fixture = await readFile(new URL('../fixtures/product-label.mbs.json', import.meta.url));
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  await page.locator('input[type=file][accept*=".mbs.json"]').setInputFiles({
    name: 'fixture.mbs.json',
    mimeType: 'application/json',
    buffer: fixture,
  });
  await expect(page.locator('footer')).toContainText('Opened');
  await openPanel(page, 'Records');
  await page
    .locator('#sidebar-panel-data input[type=file][accept*=".csv"]')
    .setInputFiles({ name: 'other.csv', mimeType: 'text/csv', buffer: Buffer.from('other\n1\n') });
  await expect(page.getByRole('alert').filter({ hasText: 'Fit preview unavailable' })).toHaveText(
    'Fit preview unavailable: A template expression could not be evaluated.',
  );
  // It was the worker's call: the page called no materialize function itself.
  const calls = await page.evaluate(() => ({
    materialize: window.__mbPerf?.materialize ?? 0,
    page: window.__mbPerf?.page ?? [],
  }));
  expect(calls.materialize).toBeGreaterThan(0);
  expect(calls.page.filter((name) => !PRINTER_FUNCTIONS.includes(name))).toEqual([]);
});

// Story E2-30: stale previews are cancelled, and a batch runs chunk by chunk with progress. `window.__mbPerf.worker`
// lists the module functions the engine worker called, in the order they started (test mode only).

/**
 * Opens the editor with one selected text element in the thermal preview, rendered once, and clears the counters.
 * With `records`, the label first gets the sample CSV's records, so each preview's preparation materializes the current
 * record in the worker before it renders.
 */
async function thermalPreviewWithSelection(page: Page, { records = false } = {}) {
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  await page.getByRole('button', { name: 'Text', exact: true }).first().click();
  await expect(page.locator('.element.selected')).toHaveCount(1);
  if (records) {
    await openPanel(page, 'Records');
    const panel = page.locator('#sidebar-panel-data');
    await panel.getByRole('button', { name: 'Load sample CSV' }).click();
    await expect(panel.getByText('3 records · 3 columns')).toBeVisible();
    await expect(page.locator('.element.selected')).toHaveCount(1);
  }
  await page.getByRole('group', { name: 'Rendering mode' }).getByRole('button', { name: 'Proof' }).click();
  await expect
    .poll(() => page.evaluate(() => window.__mbPerf!.worker.filter((name) => name === 'renderPage').length))
    .toBeGreaterThan(0);
  // Let the preview settle: the insert and the mode switch may each have asked for one.
  await page.waitForTimeout(500);
  await page.evaluate(() => window.__mbPerf!.reset());
}

/** Nudges the selection right once per delay, as `count` key presses on the page (not in a form field). */
function nudge(page: Page, count: number, delayMs: number) {
  return page.evaluate(
    async ({ count, delayMs }) => {
      for (let index = 0; index < count; index++) {
        if (index) await new Promise((resolve) => setTimeout(resolve, delayMs));
        document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      }
    },
    { count, delayMs },
  );
}
/**
 * Switches the printer model in the toolbar once per delay, `count` times, between two models, and returns the last.
 * Each switch prepares the label again for its printer and asks the proof for a new raster, as an edit does in
 * Design; Proof allows no edits (story E3-44), so the tests that need the proof change the printer instead.
 */
function switchPrinter(page: Page, count: number, delayMs: number) {
  return page.evaluate(
    async ({ count, delayMs }) => {
      const list = document.querySelector<HTMLSelectElement>('select[aria-label="Printer model"]')!;
      for (let index = 0; index < count; index++) {
        if (index) await new Promise((resolve) => setTimeout(resolve, delayMs));
        list.value = list.value === 'm110' ? 'ql-1110nwb' : 'm110';
        list.dispatchEvent(new Event('change', { bubbles: true }));
      }
      return list.value;
    },
    { count, delayMs },
  );
}

/**
 * Chooses the record shown once per delay, `count` times, through the Records panel's record slider, cycling through
 * the records, and returns the last index. Each choice changes the document, the one change Proof allows (story E3-44).
 */
function chooseRecords(page: Page, count: number, delayMs: number) {
  return page.evaluate(
    async ({ count, delayMs }) => {
      const slider = document.querySelector<HTMLInputElement>('#sidebar-panel-data input[type=range]')!;
      const records = Number(slider.max) + 1;
      let index = Number(slider.value);
      for (let step = 0; step < count; step++) {
        if (step) await new Promise((resolve) => setTimeout(resolve, delayMs));
        index = (index + 1) % records;
        slider.value = String(index);
        slider.dispatchEvent(new Event('input', { bubbles: true }));
      }
      return index;
    },
    { count, delayMs },
  );
}

const workerRenders = (page: Page) =>
  page.evaluate(() => window.__mbPerf!.worker.filter((name) => name === 'renderPage').length);

test('ten changes within the debounce cause at most two worker renders', async ({ page }) => {
  await thermalPreviewWithSelection(page);
  // Each change 40 ms after the last, inside the preview's 120 ms debounce.
  const last = await switchPrinter(page, 10, 40);
  await expect.poll(() => workerRenders(page)).toBeGreaterThan(0);
  await page.waitForTimeout(1000);
  expect(await workerRenders(page)).toBeLessThanOrEqual(2);
  // The changes landed.
  await expect(page.getByLabel('Printer model')).toHaveValue(last);
});

test('ten edits of the document within the debounce cause at most two worker renders, and the proof shows the last', async ({
  page,
}) => {
  await thermalPreviewWithSelection(page, { records: true });
  // Each choice of the record shown 40 ms after the last, inside the preview's 120 ms debounce.
  const last = await chooseRecords(page, 10, 40);
  await expect.poll(() => workerRenders(page)).toBeGreaterThan(0);
  await page.waitForTimeout(1000);
  expect(await workerRenders(page)).toBeLessThanOrEqual(2);
  // The edits landed, and the render after them prepared the last record.
  await expect(
    page.locator('#sidebar-panel-data').getByRole('button', { name: `Preview record ${last + 1}` }),
  ).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => window.__mbPerf!.worker.includes('materialize'))).toBe(true);
});

/**
 * Keeps the engine worker busy with 300 batch PDF chunks of 100 labels posted at once, on the SDK the previews use, so
 * that a call posted after them waits in the worker's queue: on a fast runner the worker takes seconds to start them
 * all. `stopBusyWorker` aborts the chunks not yet started, so the test never waits for them.
 */
function keepWorkerBusy(page: Page) {
  return page.evaluate(
    async ({ base }) => {
      const url = performance
        .getEntriesByType('resource')
        .map((entry) => entry.name)
        .find((name) => new URL(name).pathname === '/src/app/printer-sdk.ts')!;
      const { loadPrinterSdk } = (await import(url)) as typeof import('../../apps/pwa/src/app/printer-sdk.js');
      const { defaultDocument } = await import(`${base}packages/studio-editor/dist/model/index.js`);
      const sdk = await loadPrinterSdk();
      const labels = Array.from({ length: 100 }, () => defaultDocument());
      const controller = new AbortController();
      const busy = Promise.allSettled(
        Array.from({ length: 300 }, () => sdk.exportPdf(labels, { signal: controller.signal })),
      );
      (window as unknown as { __busy: { controller: AbortController; busy: Promise<unknown> } }).__busy = {
        controller,
        busy,
      };
    },
    { base: `/@fs${root}` },
  );
}
/**
 * Aborts the batch chunks the worker has not started yet. Their promises on the page settle at once; the worker drops
 * the queued chunks as the cancels arrive, and finishes the one it is running.
 */
const stopBusyWorker = (page: Page) =>
  page.evaluate(async () => {
    const { controller, busy } = (
      window as unknown as { __busy: { controller: AbortController; busy: Promise<unknown> } }
    ).__busy;
    controller.abort();
    await busy;
  });

/**
 * `dropped` where the worker dropped the first call of `method` posted after the batch from its queue while it still
 * had batch chunks to start: it answered that call with `engine.cancelled`, and then started a chunk. The worker posts
 * its answers and its call log in one stream, so their order is the order of what happened there, however fast the
 * machine is; the call waited behind every chunk not yet started, so it never ran. Otherwise, what is missing: `no
 * call after batch`, `not cancelled by worker` or `no chunk after cancel`.
 */
const droppedBehindBatch = async (page: Page, method: string) => {
  const messages = await engineMessages(page);
  const posted = (message: EngineMessage, name: string) =>
    message.from === 'page' && message.type === 'call' && message.method === name;
  // The batch's PDF is the `Engine`'s `export` on the wire (story E3-21b).
  const batch = messages.map((message) => posted(message, 'export')).lastIndexOf(true);
  const first = batch < 0 ? undefined : messages.slice(batch + 1).find((message) => posted(message, method));
  if (!first) return 'no call after batch';
  const dropped = messages.findIndex(
    (message) => message.from === 'worker' && message.id === first.id && message.code === 'engine.cancelled',
  );
  if (dropped < 0) return 'not cancelled by worker';
  const chunkAfter = messages
    .slice(dropped)
    .some(
      (message) =>
        message.from === 'worker' && message.type === 'mb-perf-worker-call' && message.name === 'exportDocument',
    );
  return chunkAfter ? 'dropped' : 'no chunk after cancel';
};

test('a preview superseded while the worker is busy never renders there', async ({ page }) => {
  await page.addInitScript(recordEngineMessages);
  await thermalPreviewWithSelection(page);
  await keepWorkerBusy(page);
  // Two changes, each past the debounce: the first preview's render waits behind the batch, and the second replaces it.
  await switchPrinter(page, 1, 0);
  await expect.poll(() => page.evaluate(() => window.__mbPerf!.render)).toBe(1);
  await switchPrinter(page, 1, 0);
  // The worker dropped the first render from its queue while it still had batch chunks to start...
  await expect.poll(() => droppedBehindBatch(page, 'renderPage')).toBe('dropped');
  // ...and the second is asked for while chunks remain queued.
  await expect.poll(() => page.evaluate(() => window.__mbPerf!.render)).toBe(2);
  await stopBusyWorker(page);
  await expect.poll(() => workerRenders(page)).toBe(1);
  await page.waitForTimeout(500);
  const log = await page.evaluate(() => ({ posted: window.__mbPerf!.render, worker: [...window.__mbPerf!.worker] }));
  // Two renders were asked for, and only the second ran, after the batch.
  expect(log.posted).toBe(2);
  expect(log.worker.filter((name) => name === 'renderPage')).toEqual(['renderPage']);
  expect(log.worker.lastIndexOf('exportDocument')).toBeLessThan(log.worker.indexOf('renderPage'));
});

test("a superseded preview's preparation never materializes its record in the worker", async ({ page }) => {
  await page.addInitScript(recordEngineMessages);
  await thermalPreviewWithSelection(page, { records: true });
  await keepWorkerBusy(page);
  // Two changes, each past the debounce: the first preparation's materialization waits behind the batch, and the
  // second change cancels that preparation.
  await switchPrinter(page, 1, 0);
  await expect.poll(() => page.evaluate(() => window.__mbPerf!.materialize)).toBe(1);
  await switchPrinter(page, 1, 0);
  // The worker dropped the first materialization from its queue while it still had batch chunks to start...
  await expect.poll(() => droppedBehindBatch(page, 'materialize')).toBe('dropped');
  // ...and the second is asked for while chunks remain queued.
  await expect.poll(() => page.evaluate(() => window.__mbPerf!.materialize)).toBe(2);
  await stopBusyWorker(page);
  await expect.poll(() => workerRenders(page)).toBe(1);
  await page.waitForTimeout(500);
  const log = await page.evaluate(() => ({
    posted: window.__mbPerf!.materialize,
    worker: [...window.__mbPerf!.worker],
  }));
  // Two materializations were asked for, and only the second ran, after the batch, before its render: in the module's
  // v6 `materialize` since story E3-22.
  expect(log.posted).toBe(2);
  expect(log.worker.filter((name) => name === 'materialize')).toEqual(['materialize']);
  expect(log.worker.lastIndexOf('exportDocument')).toBeLessThan(log.worker.indexOf('materialize'));
  expect(log.worker.indexOf('materialize')).toBeLessThan(log.worker.indexOf('renderPage'));
});

test('a 300-record batch export reports rising progress, stops within one chunk, and lets a preview in', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  const result = await page.evaluate(
    async ({ base, studioGlue, printerGlue }) => {
      const url = performance
        .getEntriesByType('resource')
        .map((entry) => entry.name)
        .find((name) => new URL(name).pathname === '/src/app/printer-sdk.ts')!;
      const { loadPrinterSdk } = (await import(url)) as typeof import('../../apps/pwa/src/app/printer-sdk.js');
      const engine = await import(`${base}packages/studio-editor/dist/engine/index.js`);
      const { defaultDocument } = await import(`${base}packages/studio-editor/dist/model/index.js`);
      const { exportBatchPdf } = await import(`${base}packages/studio-editor/dist/output/print/batch-pdf.js`);
      const { materializeBatchPages } = await import(
        `${base}packages/studio-editor/dist/output/print/batch-documents.js`
      );
      const [studio, printers] = await Promise.all([import(studioGlue), import(printerGlue)]);
      await Promise.all([studio.default(), printers.default()]);
      const inline = engine.createPrinterSdk(studio, printers);
      const sdk = await loadPrinterSdk();
      const perf = window.__mbPerf!;

      // A label with one field, and 300 records.
      const label = defaultDocument();
      label.data = {
        fields: [{ key: 'name' }],
        records: Array.from({ length: 300 }, (_, index) => ({ name: `Item ${index + 1}` })),
        previewRecord: 0,
      };
      label.pages[0].elements = [
        {
          id: 'name',
          name: 'Name',
          type: 'text',
          story: 'name',
          verticalAlign: 'top',
          overflow: 'auto-height',
          transform: { x: 2_000, y: 2_000, width: 30_000, height: 5_000, rotation: 0 },
          visible: true,
          locked: false,
        },
      ];
      // The frame's text, in the editor's sans-serif, a font of the built-in face (story E3-12).
      const sans = 'bitmap-8x8:sans-serif:400';
      label.stories = [{ id: 'name', defaults: { font: sans, size: 3_000, align: 'left' }, text: '{{name}}' }];
      label.fonts = [
        { id: sans, family: 'sans-serif', weight: 400, style: 'normal', source: { builtin: 'bitmap-8x8' } },
      ];
      const hex = (bytes: Uint8Array) => [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
      const steps = (log: { done: number; total: number }[]) => log.map(({ done, total }) => `${done}/${total}`);

      // Materialize and export through the worker, reporting progress, and on the page as before.
      perf.reset();
      const materializing: { done: number; total: number }[] = [];
      const pages = await materializeBatchPages(label, sdk, [], undefined, {
        onProgress: (step: { done: number; total: number }) => materializing.push(step),
      });
      const jobs = pages.map(({ document }: { document: unknown }) => ({ document, copies: 1 }));
      const exporting: { done: number; total: number }[] = [];
      // A preview asked for while the first chunk runs in the worker: the page asks as the worker reports the chunk.
      const push = perf.worker.push.bind(perf.worker);
      let preview: Promise<unknown> | undefined;
      perf.worker.push = (...names: string[]) => {
        if (names.includes('exportDocument')) preview ??= sdk.render(jobs[0].document);
        return push(...names);
      };
      const pdf = await exportBatchPdf(sdk, jobs, {
        signal: new AbortController().signal,
        onProgress: (step: { done: number; total: number }) => exporting.push(step),
      });
      await preview;
      perf.worker.push = push;
      const order = perf.worker.filter((name) => name === 'exportDocument' || name === 'renderPage');
      const before = await exportBatchPdf(
        inline,
        (await materializeBatchPages(label, inline, [])).map(({ document }: { document: unknown }) => ({
          document,
          copies: 1,
        })),
      );

      // Aborted as the first chunk's progress arrives: no other chunk starts.
      perf.reset();
      const controller = new AbortController();
      const aborted = await exportBatchPdf(sdk, jobs, {
        signal: controller.signal,
        onProgress: () => controller.abort(),
      }).then(
        () => 'resolved',
        (error: unknown) => (error instanceof DOMException ? error.name : String(error)),
      );
      await new Promise((resolve) => setTimeout(resolve, 300));
      return {
        materializing: steps(materializing),
        exporting: steps(exporting),
        order,
        same: hex(pdf.bytes) === hex(before.bytes),
        bytes: pdf.bytes.byteLength,
        aborted,
        chunksAfterAbort: perf.worker.filter((name) => name === 'exportDocument').length,
      };
    },
    { base: `/@fs${root}`, ...GLUE },
  );
  expect(result.materializing).toEqual([
    ...Array.from({ length: 14 }, (_, index) => `${(index + 1) * 20}/300`),
    '300/300',
  ]);
  expect(result.exporting).toEqual(['100/300', '200/300', '300/300']);
  expect(result.order).toEqual(['exportDocument', 'renderPage', 'exportDocument', 'exportDocument']);
  expect(result.bytes).toBeGreaterThan(1000);
  expect(result.same).toBe(true);
  expect(result.aborted).toBe('AbortError');
  expect(result.chunksAfterAbort).toBe(1);
});

test('each resource goes to the worker and its module once: a later call of the product label posts at most 4 KB', async ({
  page,
}) => {
  test.slow();
  const fixture = await readFile(new URL('../fixtures/product-label.mbs.json', import.meta.url));
  const source = JSON.parse(fixture.toString('utf8')) as { resources: { dataBase64: string }[] };
  expect(source.resources[0].dataBase64.length).toBe(178_304);
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  const result = await page.evaluate(
    async ({ base, studioGlue, printerGlue, source }) => {
      const { loadPrinterSdk } = await import('/src/app/printer-sdk.js');
      const engine = await import(`${base}packages/studio-editor/dist/engine/index.js`);
      const output = await import(`${base}packages/studio-editor/dist/output/index.js`);
      const [studio, printers] = await Promise.all([import(studioGlue), import(printerGlue)]);
      await Promise.all([studio.default(), printers.default()]);
      const inline = engine.createPrinterSdk(studio, printers);
      const sdk = await loadPrinterSdk();
      const perf = window.__mbPerf!;
      // The product label, a v6 file since story E3-23, carries its bytes itself, as a caller outside the editor gives
      // them, and the worker's resource store strips and restores them (E2-46).
      const { fromV6Document } = await import(`${base}packages/studio-editor/dist/core/index.js`);
      const label = fromV6Document(source);
      const record = (index: number) => ({
        name: `Produit ${index}`,
        price: '12.50',
        price_short: '12',
        ref: `REF-${index}`,
        batch: `L${index}`,
        qr: `https://example.test/p/${index}`,
      });
      const options = { locale: 'fr-FR', currentDate: '2026-12-23' };
      const hex = (bytes: Uint8Array) => [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
      // A materialized record gets a new id each time.
      const same = (document: { id: string }) => JSON.stringify({ ...document, id: '' });
      const calls: Record<string, (sdk: typeof inline) => Promise<string>> = {
        exportPng: async (sdk) => hex(await sdk.exportPng(label)),
        render: async (sdk) => hex((await sdk.render(label)).rgba),
        exportPdf: async (sdk) => hex((await sdk.exportPdf([label])).bytes),
        measure: async (sdk) => JSON.stringify(await sdk.measure(label)),
        validate: async (sdk) => JSON.stringify(await sdk.validate(label)),
        materializeRecord: async (sdk) => same(await sdk.materializeRecord(label, record(1), options)),
      };
      perf.reset();
      const sizes: Record<string, { posted: number[]; received: number[] }> = {};
      // Story E2-35: the module functions each call ran in the worker, with the JSON each took into WebAssembly.
      const module: Record<string, { name: string; json: number }[]> = {};
      const identical: Record<string, boolean> = {};
      for (const [name, call] of Object.entries(calls)) {
        const [worker, page] = [await call(sdk), await call(inline)];
        identical[name] = worker === page && worker.length > 16;
        sizes[name] = { posted: [...perf.posted], received: [...perf.received] };
        module[name] = perf.worker.map((call, index) => ({ name: call, json: perf.workerJson[index] }));
        perf.reset();
      }

      // A batch of 1,000 records, materialized one by one as `materializeBatchPages` does, then exported in the
      // groups `exportBatchPdf` makes: here the first hundred labels, since rendering a thousand takes minutes.
      const layout = {
        ...label,
        data: { fields: Object.keys(record(0)).map((key) => ({ key })), records: [], previewRecord: 0 },
      };
      const pages = [];
      for (let index = 0; index < 1_000; index++)
        pages.push({ document: await sdk.materializeRecord(layout, record(index), options), copies: 1 });
      const restored = pages.every(
        ({ document }) => document.resources[0].dataBase64 === source.resources[0].dataBase64,
      );
      const materialized = { posted: [...perf.posted], received: [...perf.received] };
      const batchModule = perf.worker.map((call, index) => ({ name: call, json: perf.workerJson[index] }));
      perf.reset();
      const pdf = await output.exportBatchPdf(sdk, pages.slice(0, 100));
      const exported = { posted: [...perf.posted], received: [...perf.received] };
      const inlinePdf = await output.exportBatchPdf(inline, pages.slice(0, 100));
      return {
        sizes,
        module,
        batchModule,
        identical,
        restored,
        materialized,
        exported,
        pdf: hex(pdf.bytes) === hex(inlinePdf.bytes),
      };
    },
    {
      base: `/@fs${root}`,
      ...GLUE,
      source: source as unknown,
    },
  );
  const sum = (sizes: number[]) => sizes.reduce((total, size) => total + size, 0);
  // The first call puts the artwork; every later one carries the label's structure only, and gives the same output.
  const [first, ...later] = Object.entries(result.sizes);
  expect(first[1].posted).toHaveLength(1);
  expect(first[1].posted[0]).toBeGreaterThan(178_304);
  for (const [name, { posted, received }] of later) {
    expect(posted, name).toHaveLength(1);
    expect(posted[0], name).toBeLessThanOrEqual(4_096);
    if (name === 'materializeRecord') expect(received[0], name).toBeLessThanOrEqual(4_096);
  }
  expect(result.identical).toEqual(Object.fromEntries(Object.keys(result.sizes).map((name) => [name, true])));
  // Story E2-35: the first call puts the artwork into the module, which hashes it then and only then; every call's
  // document enters WebAssembly in at most 4 KB of JSON (181,742 characters with the artwork), as the module reads the
  // artwork from its store.
  const puts = Object.values(result.module).map((calls) => calls.filter(({ name }) => name === 'putResource').length);
  expect(puts).toEqual([1, ...later.map(() => 0)]);
  for (const [name, calls] of Object.entries(result.module)) {
    const json = calls.filter((call) => call.name !== 'putResource').map((call) => call.json);
    expect(json.length, name).toBeGreaterThan(0);
    expect(Math.max(...json), name).toBeLessThanOrEqual(4_096);
  }
  // Each record filled by the module's v6 `materialize` since story E3-22.
  const batch = result.batchModule.filter(({ name }) => name === 'materialize');
  expect(batch).toHaveLength(1_000);
  expect(result.batchModule.some(({ name }) => name === 'putResource')).toBe(false);
  expect(Math.max(...batch.map(({ json }) => json))).toBeLessThanOrEqual(4_096);
  // The batch: each record in and out in at most 4 KB, and its artwork back on the page.
  expect(result.restored).toBe(true);
  expect(result.materialized.posted).toHaveLength(1_000);
  expect(Math.max(...result.materialized.posted, ...result.materialized.received)).toBeLessThanOrEqual(4_096);
  expect(result.pdf).toBe(true);
  // At this rate the whole batch, exported, posts at most 15 MB of documents (the PDF that comes back is output).
  const exportedPerLabel = sum(result.exported.posted) / 100;
  const total = sum(result.materialized.posted) + sum(result.materialized.received) + exportedPerLabel * 1_000;
  expect(total).toBeLessThanOrEqual(15_000_000);
});

// Story E2-32: a worker that stops fails the calls pending there once, and the next call runs in a new worker, started
// as the first was. `window.__mbPerf.crashOn` kills the worker as it starts calling the module function it names, and
// `window.__mbPerf.workers` counts the workers started (test mode only).

test("a worker killed during a preview's preparation fails it once, and the next preview renders and clears it", async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  await page.getByRole('button', { name: 'Text', exact: true }).first().click();
  await expect(page.locator('.element.selected')).toHaveCount(1);
  // With records, each preview's preparation materializes the current record in the worker.
  await openPanel(page, 'Records');
  const panel = page.locator('#sidebar-panel-data');
  await panel.getByRole('button', { name: 'Load sample CSV' }).click();
  await expect(panel.getByText('3 records · 3 columns')).toBeVisible();
  await expect(page.locator('.element.selected')).toHaveCount(1);
  await expect.poll(() => page.evaluate(() => window.__mbPerf!.worker.includes('materialize'))).toBe(true);
  await page.waitForTimeout(500);
  const alert = page.getByRole('alert').filter({ hasText: 'Fit preview unavailable' });
  await expect(alert).toHaveCount(0);
  // Every change of the preview error the canvas shows, from here on.
  await page.evaluate(() => {
    const shown: string[] = ((window as unknown as { __shown: string[] }).__shown = []);
    const read = () => document.querySelector('.preview-error')?.textContent?.trim() ?? '';
    new MutationObserver(() => {
      const text = read();
      if (text !== (shown.at(-1) ?? '')) shown.push(text);
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
    window.__mbPerf!.reset();
    window.__mbPerf!.crashOn = 'materialize';
  });

  await nudge(page, 1, 0);
  await expect(alert).toHaveText('Fit preview unavailable: The label engine stopped. Try again.');
  await page.waitForTimeout(500);
  await nudge(page, 1, 0);
  await expect(alert).toHaveCount(0);
  await page.waitForTimeout(500);
  const result = await page.evaluate(() => ({
    shown: (window as unknown as { __shown: string[] }).__shown,
    workers: window.__mbPerf!.workers,
    materialized: window.__mbPerf!.worker.filter((name) => name === 'materialize').length,
    crashOn: window.__mbPerf!.crashOn,
  }));
  // The error showed once, and went with the next preview, which a new worker prepared.
  expect(result.shown).toEqual(['Fit preview unavailable: The label engine stopped. Try again.', '']);
  expect(result.crashOn).toBeUndefined();
  expect(result.workers).toBe(1);
  expect(result.materialized).toBeGreaterThanOrEqual(2);
});

test("a trap in the thermal preview's render stops the worker, and the next render runs in a new one", async ({
  page,
}) => {
  await thermalPreviewWithSelection(page);
  const unavailable = page.getByText('Proof unavailable');
  await expect(unavailable).toHaveCount(0);
  // The module throws what a trap throws as the next render starts in the worker.
  await page.evaluate(() => window.__mbPerf!.trapNext('renderPage'));
  await switchPrinter(page, 1, 0);
  await expect(unavailable).toHaveAttribute('title', 'The label engine stopped. Try again.');
  await page.waitForTimeout(300);
  await switchPrinter(page, 1, 0);
  await expect(unavailable).toHaveCount(0);
  await expect(page.locator('.media canvas')).toBeAttached();
  const log = await page.evaluate(() => ({ workers: window.__mbPerf!.workers, worker: [...window.__mbPerf!.worker] }));
  // The render that trapped, then the next, in a new worker.
  expect(log.workers).toBe(1);
  expect(log.worker.filter((name) => name === 'renderPage')).toEqual(['renderPage', 'renderPage']);
});
