// SPDX-License-Identifier: AGPL-3.0-or-later
// Checks the converted goldens of the v5 corpus through the editor's v6 output path (story E3-21, task 6; check.ts
// says what it compares):
//
//   npm run check:v6-corpus                                          # the SDKs at .github/*-sdk-ref
//   MB_STUDIO_SDK_DIR=<clone> npm run check:v6-corpus -- --sdk-ref <commit>
//
// The corpus is read with `git show <sdk-ref>:<path>` from the sibling mb-studio-sdk checkout, or the clone
// MB_STUDIO_SDK_DIR points at; the modules are the Node builds the editor links (`@makersbrain/studio-sdk/node`,
// `@makersbrain/printer-sdk/node`).
import * as printerNode from '@makersbrain/printer-sdk/node';
import * as studioNode from '@makersbrain/studio-sdk/node';
import type { PrinterSdkWasm, StudioSdkWasm } from '../../packages/studio-editor/src/engine/printer-sdk-adapter.js';
import { checkCorpus, readCommittedCorpus } from './check.js';

const args = process.argv.slice(2);
const option = (name: string) => {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : undefined;
};
if (!args.includes('--check')) {
  console.error('Usage: build.ts --check [--sdk-ref <commit>]');
  process.exit(2);
}
let corpus: ReturnType<typeof readCommittedCorpus>;
try {
  corpus = readCommittedCorpus(option('--sdk-ref'));
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}
const result = await checkCorpus(corpus, {
  studio: studioNode as unknown as StudioSdkWasm,
  printers: printerNode as unknown as PrinterSdkWasm,
});
const count = corpus.goldens.size;
if (result.problems.length) {
  for (const problem of result.problems) console.error(problem);
  console.error(`${result.problems.length} problem(s) in the ${count} converted goldens of ${corpus.source}.`);
  process.exit(1);
}
console.log(
  `v6 corpus: the editor opens the ${count} converted goldens of ${corpus.source}, and the engine prints ` +
    `${result.rasters} rasters and ${result.plans} plans of their records byte for byte, the plans through the ` +
    "editor's print of the goldens and of the v5 files too.",
);
