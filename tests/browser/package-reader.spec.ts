// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import {
  CRAFTED_OUTCOMES,
  MARKER,
  builtCases,
  differentialCases,
  longNamePackages,
  pagesPackage,
  type Outcome,
  type PackageCase,
} from '../../packages/studio-editor/tests/helpers/package/cases.js';
import { contractTables, sdkFolder } from '../../packages/studio-editor/tests/helpers/package/sdk.js';

/**
 * Story E3-17: the `.mbs` reader in the browser, where it runs (in the engine worker; here on the page, as S7's harness
 * ran it), in Chromium, and in Firefox and WebKit through CI's engines job (`PLAYWRIGHT_ALL_ENGINES=1`, the pinned
 * image of `npm run test:engines` locally). Unlike Node's, the browsers' `DecompressionStream` refuses bytes after a
 * final deflate block, so the reader opens packages with its browser floor checked, and `deflate-trailing-bytes.mbs`
 * is refused here.
 *
 * The packages are built in the test runner, as `packages/studio-editor/tests/package-*.test.ts` builds them (the
 * pinned SDK's fixtures, read with `git show`, and the ports of its writer and of S7's generator), and served to the
 * page in one response. The page reads them with the editor's `/engine` entry (`npm run build` first) and validates
 * with the Studio module, as the engine worker will.
 *
 * `PACKAGE_PERF=1` adds the timing of the story's perf criterion (Chromium only, never a required test): the first
 * page of a package of 20 pages and 50 MB of images at 4x CPU throttling on the main thread, `putResource` of its
 * resources into the Studio module included, the median of 7 runs.
 */

// The page fetches the packages from routes, which a service worker would answer instead.
test.use({ serviceWorkers: 'block' });

const root = new URL('../../', import.meta.url).pathname;
const studioGlue = `/@fs${fileURLToPath(import.meta.resolve('@makersbrain/studio-sdk/web'))}`;
const divergences = JSON.parse(
  readFileSync(
    new URL('../../packages/studio-editor/tests/fixtures/package-divergences.json', import.meta.url),
    'utf8',
  ),
) as Record<'browsers' | 'node', { file: string; reference: string; item: number }[]>;

interface Served {
  paths: string[];
  index: { name: string; offset: number; length: number }[];
}
let served = 0;
/** The most bytes of one response: the DevTools protocol carries a route's body in one message. */
const CHUNK = 32 * 1024 * 1024;
/** Serves `cases` to the page as one blob, in responses of at most 32 MiB; the page slices it. */
async function serve(page: Page, cases: Iterable<PackageCase>): Promise<Served> {
  const index: Served['index'] = [];
  const parts: Buffer[] = [];
  let offset = 0;
  for (const item of cases) {
    index.push({ name: item.name, offset, length: item.bytes.length });
    parts.push(Buffer.from(item.bytes.buffer, item.bytes.byteOffset, item.bytes.length));
    offset += item.bytes.length;
  }
  const body = Buffer.concat(parts);
  const paths: string[] = [];
  const id = served++;
  for (let at = 0; at < body.length || at === 0; at += CHUNK) {
    const path = `/__package-reader/${id}-${paths.length}.bin`;
    const chunk = body.subarray(at, at + CHUNK);
    await page.route(`**${path}`, (route) => route.fulfill({ body: chunk, contentType: 'application/octet-stream' }));
    paths.push(path);
  }
  return { paths, index };
}

/** A package's result on the page, and the reports it made on the wire. */
interface PageResult {
  name: string;
  outcome: Outcome | { thrown: string };
  wire: string;
}

/** Opens the app and defines, on the page, how to read packages: `window.__packageReader`. */
async function openReader(page: Page) {
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  await page.evaluate(
    async ({ base, glue }) => {
      const engine = await import(`${base}packages/studio-editor/dist/engine/index.js`);
      const studio = await import(glue);
      await studio.default();
      const methods = engine.createStudioMethods(studio);
      const validate = (json: Uint8Array) => methods.validateV6(json, { container: 'package' });
      type Options = { mode?: 'eager' | 'lazy'; localHeaders?: 'first' | 'beside'; firstPage?: number; sinks?: object };
      /** What the reader gives for a source: in lazy mode after reading every resource, as eager mode does at open. */
      const read = async (source: unknown, options: Options = { mode: 'eager' }) => {
        try {
          const opened = await engine.openPackage(source, { validate, ...options });
          if (options.mode === 'lazy')
            await opened.loadResources(opened.document.resources.map((_: unknown, item: number) => item));
          const notices = await opened.notices();
          return {
            outcome: {
              accepted: true,
              notices: notices.map((notice: { code: string; details?: { item?: number } }) => ({
                code: notice.code,
                item: notice.details?.item ?? null,
              })),
            },
            wire: JSON.stringify(notices),
          };
        } catch (error) {
          if (!engine.isPackageError(error)) return { outcome: { thrown: String(error) }, wire: '' };
          const wire = (error as { wire(): { code: string; details?: { item?: number } } }).wire();
          return {
            outcome: { accepted: false, code: wire.code, item: wire.details?.item ?? null },
            wire: JSON.stringify(wire),
          };
        }
      };
      /** The blob of a response of `serve`. */
      const blobOf = async (paths: string[]) =>
        new Blob(await Promise.all(paths.map(async (path) => (await fetch(path)).blob())));
      /** Reads every package of a response of `serve`. */
      const readServed = async (
        paths: string[],
        index: { name: string; offset: number; length: number }[],
        options?: Options,
      ) => {
        const blob = await blobOf(paths);
        const results = [];
        for (const { name, offset, length } of index)
          results.push({ name, ...(await read(engine.blobSource(blob.slice(offset, offset + length)), options)) });
        return results;
      };
      (window as unknown as { __packageReader: unknown }).__packageReader = {
        engine,
        studio,
        validate,
        read,
        blobOf,
        readServed,
      };
    },
    { base: `/@fs${root}`, glue: studioGlue },
  );
}

async function readServed(page: Page, served: Served, options?: object): Promise<PageResult[]> {
  return page.evaluate(
    ({ paths, index, options }) =>
      (
        window as unknown as {
          __packageReader: {
            readServed: (paths: string[], index: Served['index'], options?: object) => Promise<PageResult[]>;
          };
        }
      ).__packageReader.readServed(paths, index, options),
    { ...served, options },
  );
}

/** No report repeats the package: none holds the marker the SDK's fixtures put in every name and added byte. */
function expectSafe(results: PageResult[]) {
  expect(results.filter((result) => 'thrown' in result.outcome)).toEqual([]);
  expect(results.filter((result) => result.wire.includes(MARKER)).map((result) => result.name)).toEqual([]);
}

test('the eager reader gives the results of the contract tables over every committed fixture', async ({ page }) => {
  test.setTimeout(90_000);
  const tables = contractTables();
  const expected = new Map<string, Outcome>([
    ...tables.valid.map((row): [string, Outcome] => [`valid/${row.file}`, { accepted: true, notices: row.notices }]),
    ...tables.invalid.map((row): [string, Outcome] => [
      `invalid/${row.file}`,
      { accepted: false, code: row.code, item: row.item },
    ]),
  ]);
  const files = (['valid', 'invalid'] as const).flatMap((kind) =>
    sdkFolder(`fixtures/package/${kind}`).map(([name, bytes]) => ({ name: `${kind}/${name}`, bytes })),
  );
  expect(files.map((file) => file.name).sort()).toEqual([...expected.keys()].sort());
  await openReader(page);
  const response = await serve(page, files);
  for (const options of [{ mode: 'eager' }, { mode: 'lazy', localHeaders: 'beside' }]) {
    const results = await readServed(page, response, options);
    expectSafe(results);
    for (const result of results)
      expect(result.outcome, `${result.name}, ${options.mode}`).toEqual(expected.get(result.name));
  }
});

test('the built cases and the crafted cases of S7 give their codes', async ({ page }) => {
  test.setTimeout(90_000);
  const built = Object.values(builtCases()).flat();
  const crafted = [...differentialCases()].filter((item) => item.name.startsWith('crafted-'));
  expect(crafted.map((item) => item.name).sort()).toEqual(Object.keys(CRAFTED_OUTCOMES).sort());
  await openReader(page);
  const response = await serve(page, [
    ...built.filter((item) => item.bytes).map((item) => item as PackageCase),
    ...crafted,
  ]);
  const results = await readServed(page, response);
  expectSafe(results);
  const want = new Map<string, Outcome>([
    ...built.map((item): [string, Outcome] => [item.name, item.outcome]),
    ...Object.entries(CRAFTED_OUTCOMES),
  ]);
  for (const result of results) expect(result.outcome, result.name).toEqual(want.get(result.name));
  // 500 MB and one byte, and 500 MB, of zeros: read as a source of that size, never held.
  const sizes = await page.evaluate(async () => {
    const { read } = (
      window as unknown as { __packageReader: { read: (source: unknown) => Promise<{ outcome: Outcome }> } }
    ).__packageReader;
    const zeros = (size: number) => ({ size, read: async (_offset: number, length: number) => new Uint8Array(length) });
    return [(await read(zeros(500_000_001))).outcome, (await read(zeros(500_000_000))).outcome];
  });
  expect(sizes).toEqual(builtCases().package_size_limit.map((item) => item.outcome));
});

test('the differential test of S7: the 3,315 packages give the reference results but the known divergences', async ({
  page,
}) => {
  test.setTimeout(240_000);
  await openReader(page);
  const response = await serve(page, differentialCases());
  expect(response.index).toHaveLength(3_315);
  const results = await readServed(page, response);
  expectSafe(results);
  const reference = process.env.MB_PACKAGE_REFERENCE
    ? new Map(
        readFileSync(process.env.MB_PACKAGE_REFERENCE, 'utf8')
          .split('\n')
          .filter(Boolean)
          .map((line) => {
            const { file, ...row } = JSON.parse(line) as { file: string } & Outcome;
            return [
              file,
              row.accepted
                ? { accepted: true, notices: row.notices }
                : { accepted: false, code: row.code, item: row.item },
            ];
          }),
      )
    : undefined;
  const known = new Map(divergences.browsers.map((row) => [row.file, row]));
  const differ: string[] = [];
  for (const result of results) {
    const divergence = known.get(result.name);
    // The browsers refuse the 97 streams the reference reads to their end, and, unlike Node, the trailing bytes.
    if (divergence)
      expect(result.outcome, result.name).toEqual({
        accepted: false,
        code: 'package.malformed',
        item: divergence.item,
      });
    const trailing = divergences.node.find((row) => row.file === result.name);
    if (trailing)
      expect(result.outcome, result.name).toEqual({ accepted: false, code: trailing.reference, item: trailing.item });
    const want = reference?.get(result.name);
    if (reference && JSON.stringify(want) !== JSON.stringify(result.outcome)) differ.push(result.name);
  }
  if (reference) expect(differ.sort()).toEqual([...known.keys()].sort());
});

test('a browser whose DecompressionStream accepts bytes after the final block cannot open packages', async ({
  page,
}) => {
  await openReader(page);
  const file = sdkFolder('fixtures/package/valid').find(([name]) => name === 'label-thermal.mbs')![1];
  const response = await serve(page, [{ name: 'label-thermal', bytes: file }]);
  const result = await page.evaluate(async ({ paths }) => {
    const { engine, read, blobOf } = (
      window as unknown as {
        __packageReader: {
          engine: Record<string, (...args: unknown[]) => unknown>;
          read: (source: unknown) => Promise<{ outcome: unknown; wire: string }>;
          blobOf: (paths: string[]) => Promise<Blob>;
        };
      }
    ).__packageReader;
    const blob = await blobOf(paths);
    const floor = await engine.checkDeflateFloor();
    const opened = await read(engine.blobSource(blob));
    // Inflates as the browser does, but ends the output where the stream ends instead of erroring after it.
    const Native = DecompressionStream;
    class Lenient {
      readable: ReadableStream<Uint8Array>;
      writable: WritableStream<Uint8Array>;
      constructor(format: CompressionFormat) {
        const chunks: Uint8Array[] = [];
        const stream = new TransformStream<Uint8Array, Uint8Array>({
          transform(chunk) {
            chunks.push(chunk);
          },
          async flush(controller) {
            const native = new Native(format);
            const writer = native.writable.getWriter();
            const reader = native.readable.getReader();
            const pump = (async () => {
              for (const chunk of chunks) await writer.write(chunk as Uint8Array<ArrayBuffer>);
              await writer.close();
            })().catch(() => undefined);
            try {
              for (;;) {
                const { value, done } = await reader.read();
                if (done) break;
                controller.enqueue(value);
              }
            } catch {
              // The bytes after the final block: ignored, as Node's DecompressionStream ignores them.
            }
            await pump;
          },
        });
        this.readable = stream.readable;
        this.writable = stream.writable;
      }
    }
    (globalThis as { DecompressionStream: unknown }).DecompressionStream = Lenient;
    try {
      const lenientFloor = await engine.checkDeflateFloor();
      const refused = await read(engine.blobSource(blob));
      return { floor, opened, lenientFloor, refused };
    } finally {
      (globalThis as { DecompressionStream: unknown }).DecompressionStream = Native;
    }
  }, response);
  // This browser holds the floor, and opens the label.
  expect(result.floor).toBe(true);
  expect(result.opened.outcome).toEqual({ accepted: true, notices: [] });
  expect(result.lenientFloor).toBe(false);
  expect(result.refused.outcome).toEqual({ accepted: false, code: 'browser.package_unsupported', item: null });
  expect(JSON.parse(result.refused.wire).message).toBe(
    'This browser cannot open Studio designs (.mbs) safely. Update it, or open a .mbs.json file.',
  );
});

test('the reader holds less than 50 MB more after opening the long-name files', async ({ page, browserName }) => {
  test.setTimeout(120_000);
  const files = longNamePackages();
  await openReader(page);
  const response = await serve(page, [
    { name: 'refused', bytes: files.refused },
    { name: 'valid', bytes: files.valid },
  ]);
  await page.evaluate(async ({ paths }) => {
    const reader = window as unknown as {
      __packageReader: { blobOf: (paths: string[]) => Promise<Blob> };
      __longNames: Blob;
    };
    reader.__longNames = await reader.__packageReader.blobOf(paths);
  }, response);
  // The JavaScript heap and the array buffers outside it, after a collection (Chromium's DevTools protocol).
  const cdp = browserName === 'chromium' ? await page.context().newCDPSession(page) : undefined;
  const memory = async () => {
    if (!cdp) return 0;
    await cdp.send('HeapProfiler.collectGarbage');
    const usage = (await cdp.send('Runtime.getHeapUsage')) as { usedSize: number; backingStorageSize?: number };
    expect(usage.backingStorageSize, 'Chromium reports the memory of array buffers').toBeDefined();
    return usage.usedSize + usage.backingStorageSize!;
  };
  for (const [offset, item] of response.index.entries()) {
    const before = await memory();
    const result = await page.evaluate(
      async ({ offset: start, length }) => {
        const reader = window as unknown as {
          __packageReader: { engine: Record<string, (...args: unknown[]) => unknown>; validate: unknown };
          __longNames: Blob;
          __opened?: unknown;
        };
        const { engine, validate } = reader.__packageReader;
        const source = engine.blobSource(reader.__longNames.slice(start, start + length));
        try {
          // Kept open, as the editor keeps an open package.
          const opened = (await engine.openPackage(source, { validate })) as { notices(): Promise<unknown[]> };
          reader.__opened = opened;
          return { accepted: true, notices: (await opened.notices()).length };
        } catch (error) {
          return { accepted: false, code: (error as { code?: string }).code };
        }
      },
      { offset: item.offset, length: item.length },
    );
    const grown = (await memory()) - before;
    expect(result).toEqual(
      offset === 0 ? { accepted: false, code: 'package.malformed' } : { accepted: true, notices: 999 },
    );
    if (cdp) {
      const description = `${item.name} (${(item.length / 1e6).toFixed(1)} MB): ${(grown / 1e6).toFixed(1)} MB more`;
      test.info().annotations.push({ type: 'memory', description });
      console.log(`E3-17 memory after the open: ${description}`);
      expect(grown, `${item.name}: memory after the open`).toBeLessThan(50_000_000);
    }
  }
});

test('after a save to the same file handle, the old file cannot be read and the new one opens', async ({
  page,
  browserName,
}) => {
  await openReader(page);
  const file = sdkFolder('fixtures/package/valid').find(([name]) => name === 'label-thermal.mbs')![1];
  const response = await serve(page, [{ name: 'label-thermal', bytes: file }]);
  const result = await page.evaluate(async ({ paths }) => {
    const { engine, read, blobOf } = (
      window as unknown as {
        __packageReader: {
          engine: Record<string, (...args: unknown[]) => unknown>;
          read: (source: unknown) => Promise<{ outcome: Outcome | { thrown: string } }>;
          blobOf: (paths: string[]) => Promise<Blob>;
        };
      }
    ).__packageReader;
    const directory = await navigator.storage?.getDirectory?.().catch(() => undefined);
    if (!directory) return undefined;
    const handle = await directory.getFileHandle('e3-17-label.mbs', { create: true });
    if (!('createWritable' in handle)) return undefined;
    const save = async (data: Blob) => {
      const writable = await handle.createWritable();
      await writable.write(data);
      await writable.close();
    };
    const bytes = await blobOf(paths);
    await save(bytes);
    const old = engine.blobSource(await handle.getFile());
    const first = await read(old);
    await save(new Blob([bytes, new Uint8Array(0)]));
    const stale = await read(old);
    const moved = await read(await engine.fileHandleSource(handle));
    await directory.removeEntry('e3-17-label.mbs');
    return { first, stale, moved };
  }, response);
  test.skip(!result, 'This browser has no origin private file system with createWritable.');
  expect(result!.first.outcome).toEqual({ accepted: true, notices: [] });
  // The old File throws its own error, not a package error (S7: Chromium and Firefox), and the caller opens the handle's
  // new file. S7 had no WebKit with this file system; where its old File still reads, it reads the old package.
  if (browserName === 'webkit' && !('thrown' in result!.stale.outcome))
    expect(result!.stale.outcome).toEqual({ accepted: true, notices: [] });
  else expect(result!.stale.outcome).toMatchObject({ thrown: expect.any(String) });
  expect(result!.moved.outcome).toEqual({ accepted: true, notices: [] });
});

test('perf: the first page of 20 pages and 50 MB opens in under 300 ms at 4x on the main thread', async ({
  page,
  browserName,
}) => {
  test.skip(process.env.PACKAGE_PERF !== '1' || browserName !== 'chromium', 'PACKAGE_PERF=1, Chromium only.');
  test.setTimeout(180_000);
  const { bytes } = pagesPackage();
  await openReader(page);
  const response = await serve(page, [{ name: 'pages', bytes }]);
  await page.evaluate(async ({ paths }) => {
    const reader = window as unknown as {
      __packageReader: { blobOf: (paths: string[]) => Promise<Blob> };
      __pages: File;
    };
    reader.__pages = new File([await reader.__packageReader.blobOf(paths)], 'pages.mbs');
  }, response);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const runs: { total: number; putResource: number; resources: number }[] = [];
  for (let run = 0; run < 7; run++)
    runs.push(
      await page.evaluate(async () => {
        const reader = window as unknown as {
          __packageReader: {
            engine: Record<string, (...args: unknown[]) => unknown>;
            studio: {
              putResource(sha256: string, mediaType: string, bytes: Uint8Array): void;
              retainResources(keep: string): void;
            };
            validate: unknown;
          };
          __pages: File;
        };
        const { engine, studio, validate } = reader.__packageReader;
        studio.retainResources('[]');
        let putResource = 0;
        let resources = 0;
        const started = performance.now();
        await engine.openPackage(engine.blobSource(reader.__pages), {
          validate,
          firstPage: 0,
          sinks: {
            putResource: (resource: { sha256: string; mediaType: string }, data: Uint8Array) => {
              const at = performance.now();
              studio.putResource(resource.sha256, resource.mediaType, data);
              putResource += performance.now() - at;
              resources++;
            },
          },
        });
        return { total: performance.now() - started, putResource, resources };
      }),
    );
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  const median = (values: number[]) => [...values].sort((a, b) => a - b)[values.length >> 1];
  const total = median(runs.map((run) => run.total));
  const description = `median ${total.toFixed(0)} ms (putResource ${median(runs.map((run) => run.putResource)).toFixed(0)} ms, ${runs[0].resources} resources) of ${runs.map((run) => run.total.toFixed(0)).join(', ')} ms at 4x`;
  test.info().annotations.push({ type: 'perf', description });
  console.log(`E3-17 perf: ${description}`);
  expect(total).toBeLessThan(300);
});
