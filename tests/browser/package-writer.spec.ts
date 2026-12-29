// SPDX-License-Identifier: AGPL-3.0-or-later
import { fileURLToPath } from 'node:url';
import * as studioNode from '@makersbrain/studio-sdk/node';
import { expect, test, type Page } from '@playwright/test';
import { createLocalEngine, type StudioSdkWasm } from '../../packages/studio-editor/src/engine/index.js';
import { sdkText } from '../../packages/studio-editor/tests/helpers/package/sdk.js';
import { checkWriterRules } from '../../packages/studio-editor/tests/helpers/package/writer-rules.js';

/**
 * Story E3-18: the `.mbs` writer in the browser, where it runs (in the engine worker; here on the page, as the
 * reader's spec runs it), in Chromium, and in Firefox and WebKit through CI's engines job (`PLAYWRIGHT_ALL_ENGINES=1`,
 * the pinned image of `npm run test:engines` locally). Each browser has its own `CompressionStream`, so the writer's
 * choice of deflate or store for `document.json` is the browser's: the page writes the flat fixtures `label-thermal`
 * and `leaflet-a5` of the pinned SDK and a document of 10,000 near-identical elements, reads each back with the
 * reader and its browser floor, saves a package opened lazily (each checked resource a slice of the opened file), and
 * refuses the save of one with a resource corrupted on disk. The runner holds each package the page wrote to the
 * writer rules too, with the Node reader. The page imports the editor's `/engine` entry (`npm run build` first).
 */

// The page builds everything itself: no route, and no service worker in the way.
test.use({ serviceWorkers: 'block' });

const root = new URL('../../', import.meta.url).pathname;
const studioGlue = `/@fs${fileURLToPath(import.meta.resolve('@makersbrain/studio-sdk/web'))}`;
// The editor's `Engine` in one host (story E3-21b).
const nodeEngine = createLocalEngine(studioNode as unknown as StudioSdkWasm);
const validate = (json: Uint8Array) => nodeEngine.validate(json, { container: 'package' });

interface Written {
  name: string;
  /** How many times smaller this browser's deflate makes `document.json`. */
  ratio: number;
  /** The package, base64, when it is under 1 MB. */
  base64: string;
  methods: [string, number][];
  /** What the reader gives for it on the page. */
  outcome: unknown;
  /** The resources the reader handed on are those written. */
  sameResources: boolean;
  sameDocument: boolean;
}

/** Opens the app, writes and reads the packages on the page, and returns what it saw. */
async function writeOnPage(page: Page, fixtures: Record<string, string>) {
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  return page.evaluate(
    async ({ base, glue, fixtures }) => {
      const engine = await import(`${base}packages/studio-editor/dist/engine/index.js`);
      const studio = await import(glue);
      await studio.default();
      const local = engine.createLocalEngine(studio);
      const validate = (json: Uint8Array) => local.validate(json, { container: 'package' });
      const toBase64 = (bytes: Uint8Array) => {
        let binary = '';
        for (let at = 0; at < bytes.length; at += 0x8000)
          binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
        return btoa(binary);
      };
      const fromBase64 = (text: string) => Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
      const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((byte, at) => byte === b[at]);
      type Doc = {
        title: string;
        pages: { elements: { type: string; id: string }[] }[];
        resources?: { sha256: string; dataBase64?: string }[];
        stories?: unknown[];
        fonts?: unknown[];
      };
      /** Opens a package, collecting the bytes the reader hands on, by SHA-256. */
      const open = async (source: unknown, mode: 'eager' | 'lazy') => {
        const blobs = new Map<string, Uint8Array>();
        const sinks = {
          putBlob: (resource: { sha256: string }, bytes: Uint8Array) => void blobs.set(resource.sha256, bytes),
        };
        const opened = await engine.openPackage(source, { validate, mode, sinks });
        return { opened, blobs };
      };
      const outcomeOf = async (written: { blob: Blob }) => {
        try {
          const { opened, blobs } = await open(engine.blobSource(written.blob), 'eager');
          return { outcome: { accepted: true, notices: await opened.notices() }, opened, blobs };
        } catch (error) {
          return { outcome: engine.isPackageError(error) ? error.wire() : { thrown: String(error) } };
        }
      };
      const documents: Record<string, Doc> = Object.fromEntries(
        Object.entries(fixtures).map(([name, text]) => [name, JSON.parse(text) as Doc]),
      );
      // The 10,000 near-identical paths of tests/package-writer.test.ts (`manyElements`).
      const label = documents['label-thermal'];
      const border = label.pages[0].elements.find((element) => element.type === 'rectangle')!;
      const { cornerRadius: _, ...shape } = border as typeof border & { cornerRadius?: number };
      const commands = [
        { kind: 'M', values: [0, 0] },
        ...Array.from({ length: 6 }, () => ({ kind: 'L', values: [0, 0] })),
      ];
      documents['many-elements'] = {
        ...label,
        pages: [
          {
            ...label.pages[0],
            elements: Array.from({ length: 10_000 }, (_, at) => ({ ...shape, type: 'path', id: `r${at}`, commands })),
          },
        ],
        stories: [],
        fonts: [],
        resources: [],
      };
      /** How many times smaller this browser's CompressionStream makes the document's text. */
      const ratioOf = async (document: Doc) => {
        const json: Uint8Array = engine.packageDocumentJson(document);
        const stream = new Blob([json as Uint8Array<ArrayBuffer>])
          .stream()
          .pipeThrough(new CompressionStream('deflate-raw'));
        return json.length / (await new Response(stream).arrayBuffer()).byteLength;
      };
      const written: Written[] = [];
      for (const [name, document] of Object.entries(documents)) {
        const result = await engine.writePackage({ document, generatorVersion: 'browser-test' });
        const read = await outcomeOf(result);
        const wanted = new Map(
          (document.resources ?? []).map((resource) => [resource.sha256, fromBase64(resource.dataBase64!)]),
        );
        written.push({
          name,
          ratio: await ratioOf(document),
          // The runner reads the small packages again; the 16 MB one stays on the page.
          base64: result.blob.size < 1_000_000 ? toBase64(new Uint8Array(await result.blob.arrayBuffer())) : '',
          methods: result.entries.map((entry: { name: string; method: number }) => [entry.name, entry.method]),
          outcome: read.outcome,
          sameResources:
            read.blobs?.size === wanted.size &&
            [...wanted].every(([hash, bytes]) => read.blobs?.get(hash) && same(read.blobs.get(hash)!, bytes)),
          sameDocument:
            !!read.opened &&
            same(engine.packageDocumentJson(read.opened.document), engine.packageDocumentJson(document)),
        });
      }

      // A package opened lazily, its resources read, then saved with a new title: slices of the opened file.
      const first = await engine.writePackage({ document: documents['leaflet-a5'], generatorVersion: 'browser-test' });
      let reads = 0;
      const plain = engine.blobSource(first.blob);
      const counting = {
        blob: first.blob,
        size: plain.size,
        read: (offset: number, length: number) => (reads++, plain.read(offset, length)),
      };
      const { opened } = await open(counting, 'lazy');
      await opened.loadResources((opened.document.resources ?? []).map((_: unknown, item: number) => item));
      const before = reads;
      const resaved = await engine.writePackage({
        document: { ...opened.document, title: 'Saved again' },
        generatorVersion: 'browser-test',
        resources: engine.openedPackageResources(opened),
      });
      const readsDuringSave = reads - before;
      const resavedRead = await outcomeOf(resaved);
      const resavedTitle = resavedRead.opened?.document.title;
      const leaflet = documents['leaflet-a5'];
      const resavedResources = (leaflet.resources ?? []).every((resource) => {
        const bytes = resavedRead.blobs?.get(resource.sha256);
        return !!bytes && same(bytes, fromBase64(resource.dataBase64!));
      });

      // One byte of a resource flipped on disk: the save is refused with the reader's code, and writes nothing.
      const good = new Uint8Array(await first.blob.arrayBuffer());
      const target = first.entries.find((entry: { name: string }) => entry.name.startsWith('resources/'))!;
      good[target.dataOffset + 100] ^= 0xff;
      const damaged = await open(engine.blobSource(new Blob([good])), 'lazy');
      let refusal: unknown;
      try {
        await engine.writePackage({
          document: damaged.opened.document,
          generatorVersion: 'browser-test',
          resources: engine.openedPackageResources(damaged.opened),
        });
        refusal = 'written';
      } catch (error) {
        refusal = engine.isPackageError(error) ? error.wire() : String(error);
      }
      return {
        floor: await engine.checkDeflateFloor(),
        written,
        resaved: { readsDuringSave, outcome: resavedRead.outcome, title: resavedTitle, resources: resavedResources },
        corrupt: { refusal, index: first.entries.indexOf(target) },
      };
    },
    { base: `/@fs${root}`, glue: studioGlue, fixtures },
  );
}

test('the writer writes packages this browser and the reference rules read back, and saves opened ones', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const fixtures = Object.fromEntries(
    ['label-thermal', 'leaflet-a5'].map((name) => [name, sdkText(`fixtures/v6/valid/${name}.json`)]),
  );
  const result = await writeOnPage(page, fixtures);
  expect(result.floor).toBe(true);
  expect(result.written.map((item) => item.name)).toEqual(['label-thermal', 'leaflet-a5', 'many-elements']);
  // The runner reads the fixtures' packages again. The 10,000 elements' package is read again only where it is under
  // 1 MB, which this browser's deflate decides: stored (16 MB) where it would make document.json more than 100 times
  // smaller, as in Chromium and Firefox, and deflated where it would not, as in WebKit.
  expect(result.written.map((item) => item.base64 !== '').slice(0, 2)).toEqual([true, true]);
  for (const item of result.written) {
    expect(item.outcome, item.name).toEqual({ accepted: true, notices: [] });
    expect(item.sameResources, item.name).toBe(true);
    expect(item.sameDocument, item.name).toBe(true);
    // Stored exactly where this browser's deflate would make it more than 100 times smaller.
    expect(new Map(item.methods).get('document.json'), `${item.name}, ratio ${item.ratio}`).toBe(
      item.ratio > 100 ? 0 : 8,
    );
    // The package the browser wrote keeps the writer rules, read in Node.
    if (item.base64)
      expect(
        await checkWriterRules(new Uint8Array(Buffer.from(item.base64, 'base64')), validate),
        item.name,
      ).toBeUndefined();
  }
  test.info().annotations.push({
    type: 'deflate ratios',
    description: result.written.map((item) => `${item.name} ${item.ratio.toFixed(2)}`).join(', '),
  });
  // The fixtures' text deflates within the ratio in every browser. Whether the 10,000 elements' text would deflate past
  // it is the browser's deflate (126.54 times in Chromium, under 100 in WebKit), so the loop above holds the writer to
  // that browser's own result; tests/package-writer.test.ts holds the stored case in Node.
  expect(result.written.map((item) => item.ratio > 100).slice(0, 2)).toEqual([false, false]);
  // Checked at open, every resource was copied as a slice of the opened file, never read again.
  expect(result.resaved).toEqual({
    readsDuringSave: 0,
    outcome: { accepted: true, notices: [] },
    title: 'Saved again',
    resources: true,
  });
  expect(result.corrupt.refusal).toMatchObject({
    code: 'package.crc_mismatch',
    details: { item: result.corrupt.index },
  });
});
