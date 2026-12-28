// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

/**
 * Story E3-07's performance criteria, at 4x CPU throttling in desktop Chromium, the median of five runs (X2): the
 * autosave of the largest corpus file, `product-label.mbs.json`, stays under 100 ms, and Home's recent list shows
 * 50 stored documents in under 1 s. Each autosave writes the v5 file's value (`toSdkDocument`), and each listed
 * document is read back with `fromSdkDocument`. Story E3-19's: the autosave of a design with 50 MB of images stays
 * under 100 ms after the first save, which puts the images in the blob store. Not a required browser test: run it
 * with MB_STUDIO_PERF=1.
 */
test.skip(!process.env.MB_STUDIO_PERF, 'A measurement: run with MB_STUDIO_PERF=1.');
test.skip(!!process.env.PLAYWRIGHT_BASE_URL, 'The measurement imports the editor modules Vite serves.');

const root = fileURLToPath(new URL('../../', import.meta.url));
const runs = 7;
const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

async function throttle(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
}

test('an autosave of product-label stays under 100 ms at 4x CPU throttling', async ({ page }) => {
  test.setTimeout(120_000);
  const text = await readFile(new URL('../fixtures/product-label.mbs.json', import.meta.url), 'utf8');
  expect(Buffer.byteLength(text)).toBe(181_742);
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  // Loads the modules before the clock starts, as the open app has them.
  await page.evaluate(async (base) => {
    await import(`${base}packages/studio-editor/src/formats/files.ts`);
    await import(`${base}packages/studio-editor/src/persistence/database.ts`);
  }, `/@fs${root}`);
  await throttle(page);
  const times = await page.evaluate(
    async ({ base, text, runs }) => {
      const { parseDocument, storedDocuments } = await import(`${base}packages/studio-editor/src/formats/files.ts`);
      const { EditorDatabase } = await import(`${base}packages/studio-editor/src/persistence/database.ts`);
      const { emptyCarry } = await import(`${base}packages/studio-editor/src/core/v5-carry.ts`);
      const database = new EditorDatabase(storedDocuments);
      const carry = emptyCarry();
      const document = parseDocument(text, carry);
      await database.autosave(document, carry);
      const times: number[] = [];
      for (let run = 0; run < runs; run++) {
        // Each autosave is of an edited document, as the autosaver sees it.
        const edited = { ...document, title: `${document.title} ${run}` };
        const started = performance.now();
        await database.autosave(edited, carry);
        times.push(performance.now() - started);
      }
      await database.removeDocument(document.id);
      return times;
    },
    { base: `/@fs${root}`, text, runs },
  );
  const result = median(times);
  console.log(
    `E3-07 autosave of product-label at 4x: median ${result.toFixed(1)} ms of ${times.map((t) => t.toFixed(1)).join(', ')}`,
  );
  expect(result).toBeLessThan(100);
});

test("Home's recent list shows 50 stored documents in under 1 s at 4x CPU throttling", async ({ page }) => {
  test.setTimeout(180_000);
  const text = await readFile(new URL('../fixtures/product-label.mbs.json', import.meta.url), 'utf8');
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  // Fifty copies of the largest corpus file, stored as the editor stores them.
  await page.evaluate(
    async ({ base, text }) => {
      const { parseDocument, storedDocuments } = await import(`${base}packages/studio-editor/src/formats/files.ts`);
      const { EditorDatabase } = await import(`${base}packages/studio-editor/src/persistence/database.ts`);
      const { emptyCarry } = await import(`${base}packages/studio-editor/src/core/v5-carry.ts`);
      const database = new EditorDatabase(storedDocuments);
      const source = parseDocument(text);
      for (let index = 0; index < 50; index++) {
        const id = `e3-07-perf-${index}`;
        const modifiedAt = new Date(Date.UTC(2026, 11, 1, 0, index)).toISOString();
        await database.saveDocument({ ...source, id, title: `Stored ${index}`, modifiedAt }, emptyCarry());
      }
    },
    { base: `/@fs${root}`, text },
  );
  await throttle(page);
  const recent = page.getByRole('region', { name: 'Recent' });
  const times: number[] = [];
  for (let run = 0; run < 5; run++) {
    // A new page each run, starting in the editor: Home reads the stored documents each time it shows, and would
    // otherwise show the list it read before while it reads them again.
    await page.evaluate(() => localStorage.setItem('mb-studio:view', 'editor'));
    await page.reload();
    await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 60000 });
    await page.getByLabel('Editor menus').getByText('File', { exact: true }).click();
    const started = Date.now();
    await page.getByRole('button', { name: 'New', exact: true }).click();
    await expect(recent.getByRole('button', { name: /Stored 49/ })).toBeVisible({ timeout: 20000 });
    times.push(Date.now() - started);
    await expect(recent.getByRole('button')).toHaveCount(6);
  }
  const result = median(times);
  console.log(`E3-07 Home recent list of 50 at 4x: median ${result} ms of ${times.join(', ')}`);
  expect(result).toBeLessThan(1000);
});

test('an autosave of a design with 50 MB of images stays under 100 ms after the first save at 4x CPU throttling', async ({
  page,
}) => {
  test.setTimeout(300_000);
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  // Five images of 10 MB of random bytes, held as base64 by the document as until E3-20, and the first autosave, which
  // checks their bytes and puts them in the blob store; unthrottled, since the criterion starts after it.
  const first = await page.evaluate(
    async ({ base }) => {
      const { storedDocuments } = await import(`${base}packages/studio-editor/src/formats/files.ts`);
      const { EditorDatabase } = await import(`${base}packages/studio-editor/src/persistence/database.ts`);
      const { emptyCarry } = await import(`${base}packages/studio-editor/src/core/v5-carry.ts`);
      const { defaultDocument } = await import(`${base}packages/studio-editor/src/model/model.ts`);
      const resources = [];
      for (let index = 0; index < 5; index++) {
        const bytes = new Uint8Array(10_000_000);
        for (let offset = 0; offset < bytes.length; offset += 65536)
          crypto.getRandomValues(bytes.subarray(offset, offset + 65536));
        const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
        let binary = '';
        for (let offset = 0; offset < bytes.length; offset += 0x8000)
          binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
        resources.push({
          sha256: Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join(''),
          name: `photo-${index}.png`,
          mediaType: 'image/png',
          byteLength: bytes.length,
          dataBase64: btoa(binary),
        });
      }
      const document = {
        ...defaultDocument(),
        id: 'e3-19-perf',
        title: '50 MB of images',
        resources,
        elements: resources.map((resource, index) => ({
          id: `photo-${index}`,
          name: resource.name,
          type: 'image' as const,
          visible: true,
          locked: false,
          transform: { x: 2000 + index * 4000, y: 2000, width: 10_000, height: 10_000, rotation: 0 },
          resource: resource.sha256,
          fit: 'contain' as const,
        })),
      };
      const carry = emptyCarry();
      const database = new EditorDatabase(storedDocuments);
      const started = performance.now();
      await database.autosave(document, carry);
      const time = performance.now() - started;
      Object.assign(window, { e319: { document, carry, database, storedDocuments } });
      return time;
    },
    { base: `/@fs${root}` },
  );
  await throttle(page);
  const { times, inline } = await page.evaluate(async (runs) => {
    type Perf = {
      document: { id: string; elements: { transform: { x: number } }[] } & Record<string, unknown>;
      carry: unknown;
      database: {
        autosave(document: unknown, carry: unknown): Promise<void>;
        put(store: string, key: string, value: unknown): Promise<void>;
        removeDocument(id: string): Promise<void>;
        collectBlobs(): Promise<void>;
        entries(store: string): Promise<unknown[]>;
      };
      storedDocuments: { encode(document: unknown, carry: unknown): unknown };
    };
    const { document, carry, database, storedDocuments } = Reflect.get(window, 'e319') as Perf;
    // Each autosave is of an edited document, as the autosaver sees it: an image moved.
    const edited = (run: number) => ({
      ...document,
      elements: document.elements.map((element, index) =>
        index === 0
          ? { ...element, transform: { ...element.transform, x: element.transform.x + (run + 1) * 1000 } }
          : element,
      ),
    });
    const times: number[] = [];
    for (let run = 0; run < runs; run++) {
      const next = edited(run);
      const started = performance.now();
      await database.autosave(next, carry);
      times.push(performance.now() - started);
    }
    // For the record, what the same autosave cost before E3-19: the v5 file's value with every image as base64.
    const inline: number[] = [];
    for (let run = 0; run < 3; run++) {
      const next = edited(run);
      const started = performance.now();
      await database.put('autosaves', 'e3-19-perf-inline', {
        document: storedDocuments.encode(next, carry),
        savedAt: new Date().toISOString(),
      });
      inline.push(performance.now() - started);
    }
    const blobs = (await database.entries('blobs')).length;
    await database.removeDocument(document.id);
    await database.removeDocument('e3-19-perf-inline');
    await database.collectBlobs();
    if (blobs !== 5) throw new Error(`Expected 5 blobs, found ${blobs}`);
    return { times, inline };
  }, runs);
  const result = median(times);
  console.log(
    `E3-19 autosave of 50 MB of images at 4x: median ${result.toFixed(1)} ms of ${times.map((t) => t.toFixed(1)).join(', ')}` +
      `; first save (1x) ${first.toFixed(0)} ms; inline base64 as before E3-19 (4x): ${inline.map((t) => t.toFixed(0)).join(', ')} ms`,
  );
  expect(result).toBeLessThan(100);
});
