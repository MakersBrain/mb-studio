// SPDX-License-Identifier: AGPL-3.0-or-later
// Checks the v5 corpus of story E1-11 (docs/stories/e1-v6-schema.md) against today's editor code, in the form
// story E3-07 gives the check (check.ts says what it compares):
//
//   npm run check:v5-corpus                                          # the SDK at .github/studio-sdk-ref
//   MB_STUDIO_SDK_DIR=<clone> npm run check:v5-corpus -- --sdk-ref <commit>
//
// The corpus is read with `git show <sdk-ref>:<path>` from the sibling mb-studio-sdk checkout, or the clone
// MB_STUDIO_SDK_DIR points at.
import { checkCoverage, checkFiles, checkStoredEntries, corpusNames, readCommittedCorpus } from './check.js';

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
  corpus = readCommittedCorpus(undefined, option('--sdk-ref'));
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}
const coverage = checkCoverage(corpus);
const problems = [...(await checkFiles(corpus)), ...checkStoredEntries(corpus), ...coverage.problems];
const count = corpusNames(corpus).length;
if (problems.length) {
  for (const problem of problems) console.error(problem);
  console.error(`${problems.length} problem(s) in the v5 corpus of ${count} files in ${corpus.source}.`);
  process.exit(1);
}
console.log(
  `v5 corpus: today's editor saves and prints the ${count} files of ${corpus.source} byte for byte, ` +
    `and converts to them what a build before E3-07 stored; they cover ${coverage.paths} paths.`,
);
