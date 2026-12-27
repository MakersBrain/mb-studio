// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The differential test, after the independent review of the S7 record: the spike's reader over every package that
 * rust/target/release/diff-cases wrote (out/diff/cases, with the reference reader's results in out/diff/ref.jsonl),
 * read whole in 'open' and in 'parallel' mode, in Node and in each browser named. Prints one JSON line per runtime and
 * mode: the rows, how many diverge from the reference reader (code and item, or the notices), and the divergences
 * grouped by (reference, reader) outcome with up to three files each.
 *
 *   rust/target/release/diff-cases out/diff/cases 40 > out/diff/ref.jsonl
 *   node tools/diff-test.mjs node,chromium,firefox,webkit[,chromium-shell] [file-regex]
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { benchPage, launch, root, startServers, versions } from './lib.mjs';

const [runtimes = 'node', filter] = process.argv.slice(2);
const only = filter ? new RegExp(filter) : null;
const refs = readFileSync(resolve(root, 'out/diff/ref.jsonl'), 'utf8')
  .trim()
  .split('\n')
  .map((line) => JSON.parse(line))
  .filter((ref) => !only || only.test(ref.file));
const bytesOf = (file) => readFileSync(resolve(root, 'out/diff/cases', file + '.mbs'));
const outcome = (r) =>
  r.accepted
    ? `accepted ${JSON.stringify((r.notices ?? []).map((n) => [n.code, n.item]))}`
    : `${r.code} ${r.item ?? null}`;
const group = (r) => (r.accepted ? 'accepted' : r.code);

function report(runtime, results) {
  const byFile = new Map(refs.map((ref) => [ref.file, ref]));
  for (const mode of ['open', 'parallel']) {
    const groups = new Map();
    let diverge = 0;
    for (const result of results) {
      const ref = byFile.get(result.file);
      const got = result[mode];
      if (outcome(ref) === outcome(got)) continue;
      diverge++;
      const key = `${group(ref)} -> ${group(got)}${got.code === 'exception' ? ` (${got.message?.slice(0, 60)})` : ''}`;
      const entry = groups.get(key) ?? { count: 0, files: [] };
      entry.count++;
      if (entry.files.length < 3) entry.files.push(`${result.file}: ${outcome(ref)} / ${outcome(got)}`);
      groups.set(key, entry);
    }
    console.log(
      JSON.stringify({
        runtime,
        mode,
        rows: results.length,
        diverge,
        groups: Object.fromEntries([...groups].sort((a, b) => b[1].count - a[1].count)),
      }),
    );
  }
}

const names = runtimes.split(',');
if (names.includes('node')) {
  const { readWhole } = await import('../src/conformance.ts');
  const glue = await import(resolve(root, 'out/wasm/base/s7_wasm_base.js'));
  glue.initSync({ module: readFileSync(resolve(root, 'out/wasm/base/s7_wasm_base_bg.wasm')) });
  const validate = (bytes) => JSON.parse(glue.validate(bytes, '{"container":"package"}')).valid === true;
  const results = [];
  for (const ref of refs) {
    const blob = new Blob([bytesOf(ref.file)]);
    results.push({
      file: ref.file,
      open: await readWhole(blob, { localHeaders: 'open' }, validate),
      parallel: await readWhole(blob, { localHeaders: 'parallel' }, validate),
    });
  }
  report(`node ${process.versions.node}`, results);
}
const browsers = names.filter((name) => name !== 'node');
if (browsers.length) {
  const stop = await startServers();
  try {
    for (const name of browsers) {
      const browser = await launch(name);
      const { context, page } = await benchPage(browser, name, {});
      const results = [];
      for (let i = 0; i < refs.length; i += 50) {
        const rows = refs
          .slice(i, i + 50)
          .map((ref) => ({ file: ref.file, base64: bytesOf(ref.file).toString('base64') }));
        results.push(...(await page.evaluate((r) => window.s7.diff(r), rows)));
      }
      report(versions(browser, name), results);
      await context.close();
      await browser.close();
    }
  } finally {
    stop();
  }
}
