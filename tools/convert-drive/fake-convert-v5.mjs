// SPDX-License-Identifier: AGPL-3.0-or-later
// A stand-in for mb-studio-sdk's `convert-v5`, for the tests of convert-drive: CI's static job builds no Rust. It
// takes the same command line (one file with --report, or a folder) and refuses the way the converter's messages read
// (docs/v6-schema/README.md, "Reading the report"), driven by a `fakeRefusal` member of the input. Its output is not
// v6; the tests only need bytes that depend on the input and the time. It fails when the access token's variable
// reaches it, which convert-drive removes from the converter's environment.
//
// For `--package` (story E3-18) it has the converter's `--allow-over-flat-limit`, which `--help` lists unless
// FAKE_CONVERT_V5_NO_PACKAGE_OPTION is set, as the converter before mb-studio-sdk's change for E3-18. A `fakeLarge`
// input is refused as `document.too_large` alone without it, and with it written as a valid v6 document over 16 MiB,
// which convert-drive's package step validates; `fakeLarge: 'without-outputs'` writes one without its output, which
// that step refuses.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const INVALID_V6 = 'the converted document is not a valid v6 document, so it is not written: ';
const TOO_LARGE =
  'document.too_large: the document is larger than the 16 MiB a flat .mbs.json may be; the converter writes flat ' +
  'files only; E3 writes it as a .mbs package';
const USAGE = 'Usage: convert-v5 <input> -o <output> [--report <file>] [--converted-at <time>]\n';
const PACKAGE_OPTION =
  '      --allow-over-flat-limit write a document larger than the 16 MiB a flat .mbs.json may be\n';
const REFUSALS = {
  'too-large':
    INVALID_V6 +
    TOO_LARGE +
    '; document.data_expression at /stories/0/text (v5 element 2): an ' +
    'expression does not parse',
  expression: INVALID_V6 + 'document.data_expression at /stories/0/text (v5 element 2): an expression does not parse',
  'not-representable':
    'the file cannot be converted without changing what it prints: data field 3 has a key longer than 128 characters',
};

/** The bytes of the large document's photo: 12.6 MB, so that the document is over 16 MiB with its base64. */
const PHOTO_BYTES = 12_600_000;

/**
 * A valid v6 document over 16 MiB: one page with one photo, whose bytes are the PNG signature then a pattern that
 * depends on `seed`.
 */
export function largeDocument(seed, convertedAt, { withoutOutputs = false } = {}) {
  const photo = Buffer.alloc(PHOTO_BYTES);
  for (let index = 0; index < photo.length; index++) photo[index] = (index * 31 + seed.length * 7) & 0xff;
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(photo);
  const sha256 = createHash('sha256').update(photo).digest('hex');
  const document = {
    format: 'makersbrain.studio',
    version: 6,
    id: `v5-${seed}`,
    title: 'Fake large label',
    createdAt: convertedAt,
    modifiedAt: convertedAt,
    pages: [
      {
        id: 'p1',
        size: { width: 50000, height: 30000 },
        elements: [
          {
            id: 'photo',
            type: 'image',
            transform: { x: 0, y: 0, width: 50000, height: 30000 },
            resource: sha256,
          },
        ],
      },
    ],
    resources: [{ sha256, mediaType: 'image/png', byteLength: photo.length, dataBase64: photo.toString('base64') }],
    outputs: withoutOutputs
      ? []
      : [
          {
            id: 'o-m110',
            name: 'M110 50 x 30',
            kind: 'thermal',
            colour: { space: 'mono' },
            dpi: 203,
            raster: { dither: 'threshold', threshold: 128 },
            marks: { registration: 'generic' },
            media: { preset: '50x30' },
            printer: { model: 'm110' },
          },
        ],
  };
  return Buffer.from(JSON.stringify(document, null, 2) + '\n');
}

/** What the stand-in writes for `bytes`, or the reason it refuses them; `overFlatLimit` is the converter's option. */
export function fakeConvert(bytes, convertedAt, { overFlatLimit = false } = {}) {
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
  const notices = (value.fakeNotices ?? []).map((code) => ({ code, message: 'A fake notice.' }));
  if (value.fakeLarge) {
    if (!overFlatLimit) return { refusal: INVALID_V6 + TOO_LARGE };
    return {
      document: largeDocument(value.id ?? 'large', convertedAt, {
        withoutOutputs: value.fakeLarge === 'without-outputs',
      }),
      report: Buffer.from(JSON.stringify({ notices }) + '\n'),
    };
  }
  const document = {
    format: 'makersbrain.studio',
    version: 6,
    id: value.id ?? 'v5-fake',
    createdAt: convertedAt,
    pages: [{ elements: value.elements ?? [] }],
  };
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
  const packageOption = !('FAKE_CONVERT_V5_NO_PACKAGE_OPTION' in process.env);
  if (args.includes('--help')) {
    process.stdout.write(USAGE + (packageOption ? PACKAGE_OPTION : ''));
    return 0;
  }
  if (!packageOption && args.includes('--allow-over-flat-limit')) {
    process.stderr.write('convert-v5: unknown option --allow-over-flat-limit\n');
    return 2;
  }
  const value = (flag) => args[args.indexOf(flag) + 1];
  const input = args[0];
  const output = value('-o');
  const convertedAt = value('--converted-at');
  const overFlatLimit = args.includes('--allow-over-flat-limit');
  const convert = (from, to, report) => {
    const result = fakeConvert(readFileSync(from), convertedAt, { overFlatLimit });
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
