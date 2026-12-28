// SPDX-License-Identifier: AGPL-3.0-or-later
// Step 4 of the runbook through the converter of the pinned mb-studio-sdk (`tools/convert-v5`, built from the commit
// in .github/studio-sdk-ref as docs/v6-schema/README.md, "The converter", says). Before it converts a team file, the
// tool proves the binary is that converter: it converts the SDK's corpus at the pin, read with `git show` from the
// sibling checkout as `check:v5-corpus` reads it, and compares every document and report byte for byte with the
// goldens at the same commit (`tools/convert-v5/fixtures/expected/`, the outputs tests/golden.rs checks).
import { execFile, execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** The time the goldens were written with (tests/golden.rs, `CONVERTED_AT`). */
export const GOLDEN_TIME = '2026-12-21T12:00:00Z';
const CORPUS = 'tools/convert-v5/fixtures/v5';
const EXPECTED = 'tools/convert-v5/fixtures/expected';

/**
 * The corpus at `sdkRef`: each v5 input with the document and report the converter must write for it. `env` is the
 * environment git runs with, which holds no token.
 */
export function sdkCorpus({ sdkDir, sdkRef, env }) {
  const git = (...args) => {
    try {
      return execFileSync('git', ['-C', sdkDir, ...args], {
        stdio: ['ignore', 'pipe', 'pipe'],
        maxBuffer: 1 << 28,
        env,
      });
    } catch (error) {
      const reason = error.stderr?.toString().trim() || error.message;
      throw new Error(
        `Cannot read the converter's corpus at ${sdkRef} from ${sdkDir}: ${reason}\n` +
          'Clone mb-studio-sdk beside this repository (or set MB_STUDIO_SDK_DIR) and fetch that commit.',
      );
    }
  };
  const names = git('ls-tree', '--name-only', `${sdkRef}:${CORPUS}`)
    .toString()
    .split('\n')
    .filter((name) => name.endsWith('.mbs.json'))
    .map((name) => name.slice(0, -'.mbs.json'.length));
  if (!names.length) throw new Error(`No corpus at ${sdkRef}:${CORPUS}.`);
  return names.map((name) => ({
    name,
    input: git('show', `${sdkRef}:${CORPUS}/${name}.mbs.json`),
    document: git('show', `${sdkRef}:${EXPECTED}/${name}.mbs.json`),
    report: git('show', `${sdkRef}:${EXPECTED}/${name}.report.json`),
  }));
}

/**
 * The converter's option, from mb-studio-sdk's change for story E3-18, that writes a document over the 16 MiB of a
 * flat `.mbs.json` instead of refusing it with `document.too_large`, for `--package` to write as a package.
 */
export const OVER_FLAT_LIMIT = '--allow-over-flat-limit';

/** Runs `command` (the converter and its leading arguments) with `args`; resolves with its status and output. */
function run(command, args, env) {
  return new Promise((resolve, reject) => {
    execFile(
      command[0],
      [...command.slice(1), ...args],
      { env, maxBuffer: 1 << 24, timeout: 600_000 },
      (error, stdout, stderr) => {
        if (error && typeof error.code !== 'number')
          return reject(new Error(`Cannot run the converter: ${error.message}`));
        resolve({ status: error ? error.code : 0, stdout: String(stdout), stderr: String(stderr) });
      },
    );
  });
}

/**
 * Throws unless the converter has `--allow-over-flat-limit`, which `--package` needs, by its `--help`. The converter
 * has it since mb-studio-sdk's change for E3-18, which the pin holds since E3-04; one built from an older commit does
 * not: then `--package` stops before anything is read from Drive, and the tool without it records such files as
 * "needs a package".
 */
export async function checkPackageOption({ command, env, sdkRef }) {
  const { status, stdout, stderr } = await run(command, ['--help'], env);
  if (status === 0 && `${stdout}\n${stderr}`.includes(OVER_FLAT_LIMIT)) return;
  throw new Error(
    `--package needs the converter option ${OVER_FLAT_LIMIT} (mb-studio-sdk, story E3-18), which this converter ` +
      `does not have: it was built from a commit older than that change. Build convert-v5 from the Studio SDK ` +
      `pin ${sdkRef}, and run again. Without --package, a file the converter refuses as document.too_large is ` +
      'recorded as "needs a package" and stays unchanged.',
  );
}

/**
 * Converts the corpus in a folder of `workDir` and throws unless every output is the golden's bytes. Returns the
 * number of corpus files checked.
 */
export async function checkConverter({ command, corpus, workDir, env }) {
  const input = join(workDir, 'v5');
  const output = join(workDir, 'v6');
  mkdirSync(input, { recursive: true });
  for (const file of corpus) writeFileSync(join(input, `${file.name}.mbs.json`), file.input);
  const { status, stderr } = await run(command, [input, '-o', output, '--converted-at', GOLDEN_TIME], env);
  if (status !== 0)
    throw new Error(`The converter refused its own corpus (exit status ${status}):\n${stderr.trim().slice(-2000)}`);
  const different = corpus.flatMap((file) =>
    ['document', 'report']
      .filter((part) => {
        const path = join(output, `${file.name}.${part === 'document' ? 'mbs' : 'report'}.json`);
        try {
          return !readFileSync(path).equals(file[part]);
        } catch {
          return true;
        }
      })
      .map((part) => `${file.name} (${part})`),
  );
  if (different.length)
    throw new Error(
      'The converter is not the one at the Studio SDK pin: its output differs from the goldens for ' +
        `${different.join(', ')}. Build it from a worktree of .github/studio-sdk-ref (docs/v6-schema/README.md).`,
    );
  return corpus.length;
}

/**
 * Converts one downloaded file, with the converter options `options` after the others; on a refusal returns the
 * converter's reason without its `convert-v5: <path>:` prefix.
 */
export async function convertFile({ command, input, output, report, convertedAt, env, options = [] }) {
  const { status, stderr } = await run(
    command,
    [input, '-o', output, '--report', report, '--converted-at', convertedAt, ...options],
    env,
  );
  if (status === 0) return { converted: true };
  const line = stderr.split('\n').find((text) => text.includes(': refused: '));
  const message = line ? line.slice(line.indexOf(': refused: ') + ': refused: '.length).trim() : stderr.trim();
  return { converted: false, status, message: message.slice(0, 4000) };
}

/**
 * The reason a refusal is recorded with, from the converter's message (docs/v6-schema/README.md, "Reading the
 * report"), and the v6 error codes it names. A `document.too_large` refusal is "needs a package", the runbook's
 * wording. The reason and the codes are fixed words, never anything from the file, so the public record can count
 * them; the message stays in the private list.
 */
export function refusalReason(message) {
  const prefix = 'the converted document is not a valid v6 document, so it is not written: ';
  if (message.startsWith(prefix)) {
    const codes = [
      ...new Set(
        message
          .slice(prefix.length)
          .split('; ')
          .map((part) => /^([a-z][a-z0-9_]*\.[a-z][a-z0-9_]*)(?=[ :])/.exec(part)?.[1])
          .filter(Boolean),
      ),
    ].sort();
    return { reason: codes.includes('document.too_large') ? 'needs a package' : 'not a valid v6 document', codes };
  }
  const reasons = [
    ['the file is not JSON', 'not a Studio file'],
    ['the file is not a JSON object', 'not a Studio file'],
    ['convert-v5 reads version 5 files only', 'not version 5'],
    ['the file says version 5 but is not a v5 document', 'not a v5 document'],
    ['the file is a v5 document that the SDK refuses', 'refused by the v5 SDK'],
    ['the file has no RFC 3339', 'needs a time'],
    ['the file cannot be converted without changing what it prints', 'would print differently'],
  ];
  return { reason: reasons.find(([start]) => message.startsWith(start))?.[1] ?? 'converter failed', codes: [] };
}
