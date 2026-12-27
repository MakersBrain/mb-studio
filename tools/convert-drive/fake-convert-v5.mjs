// SPDX-License-Identifier: AGPL-3.0-or-later
// A stand-in for mb-studio-sdk's `convert-v5`, for the tests of convert-drive: CI's static job builds no Rust. It
// takes the same command line (one file with --report, or a folder) and refuses the way the converter's messages read
// (docs/v6-schema/README.md, "Reading the report"), driven by a `fakeRefusal` member of the input. Its output is not
// v6; the tests only need bytes that depend on the input and the time. It fails when the access token's variable
// reaches it, which convert-drive removes from the converter's environment.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const INVALID_V6 = 'the converted document is not a valid v6 document, so it is not written: ';
const REFUSALS = {
  'too-large':
    INVALID_V6 +
    'document.too_large: the document is larger than the 16 MiB a flat .mbs.json may be; the converter writes flat ' +
    'files only; E3 writes it as a .mbs package; document.data_expression at /stories/0/text (v5 element 2): an ' +
    'expression does not parse',
  expression: INVALID_V6 + 'document.data_expression at /stories/0/text (v5 element 2): an expression does not parse',
  'not-representable':
    'the file cannot be converted without changing what it prints: data field 3 has a key longer than 128 characters',
};

/** What the stand-in writes for `bytes`, or the reason it refuses them. */
export function fakeConvert(bytes, convertedAt) {
  let value;
  try {
    value = JSON.parse(Buffer.from(bytes).toString('utf8'));
  } catch (error) {
    return { refusal: `the file is not JSON: ${error.message}` };
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { refusal: 'the file is not a JSON object' };
  if (value.version !== 5)
    return { refusal: `convert-v5 reads version 5 files only, and this file has version ${value.version}` };
  if (value.fakeRefusal) return { refusal: REFUSALS[value.fakeRefusal] };
  const document = {
    format: 'makersbrain.studio',
    version: 6,
    id: value.id ?? 'v5-fake',
    createdAt: convertedAt,
    pages: [{ elements: value.elements ?? [] }],
  };
  const notices = (value.fakeNotices ?? []).map((code) => ({ code, message: 'A fake notice.' }));
  return {
    document: Buffer.from(JSON.stringify(document) + '\n'),
    report: Buffer.from(JSON.stringify({ notices }) + '\n'),
  };
}

function main(args) {
  if ('CONVERT_DRIVE_TOKEN' in process.env) {
    process.stderr.write('fake-convert-v5: the access token reached the converter\n');
    return 3;
  }
  const value = (flag) => args[args.indexOf(flag) + 1];
  const input = args[0];
  const output = value('-o');
  const convertedAt = value('--converted-at');
  const convert = (from, to, report) => {
    const result = fakeConvert(readFileSync(from), convertedAt);
    if (result.refusal) {
      process.stderr.write(`convert-v5: ${from}: refused: ${result.refusal}\n`);
      return false;
    }
    writeFileSync(to, result.document);
    if (report) writeFileSync(report, result.report);
    process.stderr.write(`convert-v5: ${from} -> ${to}\n`);
    return true;
  };
  if (!args.includes('--report')) {
    mkdirSync(output, { recursive: true });
    const names = readdirSync(input)
      .filter((name) => name.endsWith('.mbs.json'))
      .sort();
    const done = names.filter((name) =>
      convert(join(input, name), join(output, name), join(output, name.replace(/\.mbs\.json$/, '.report.json'))),
    );
    return done.length === names.length ? 0 : 1;
  }
  return convert(input, output, value('--report')) ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  process.exitCode = main(process.argv.slice(2));
