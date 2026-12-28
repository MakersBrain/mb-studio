// SPDX-License-Identifier: AGPL-3.0-or-later
// `--package` (story E3-18): runs write-package.ts, Studio's package writer and reader, with vite-node in a child
// process, which gets the environment the converter gets, without the access token.
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const REPOSITORY = join(HERE, '../..');
const SCRIPT = join(HERE, 'write-package.ts');
/** The media type of a `.mbs` package (P12), which the Drive file takes when it is updated. */
export const PACKAGE_MEDIA_TYPE = 'application/vnd.makersbrain.studio+zip';

/** `meta.json`'s generator version: this repository's version, as the tool writes it. */
export function generatorVersion() {
  const { version } = JSON.parse(readFileSync(join(REPOSITORY, 'package.json'), 'utf8'));
  return `${version}+convert-drive`;
}

/** The Drive name of the package made from a file named `name`: its `.mbs.json` or `.json` ending becomes `.mbs`. */
export function packageName(name) {
  const stem = name.replace(/\.mbs\.json$/i, '').replace(/\.json$/i, '');
  return `${stem}.mbs`;
}

/**
 * Writes the converted document at `input` as the package `output`. Resolves with `{ written: true, sha256, size }`,
 * or `{ written: false, message }` with the writer's, the reader's or the Studio module's reason.
 */
export function writePackageFile({ input, output, env }) {
  const require = createRequire(import.meta.url);
  const viteNode = join(dirname(require.resolve('vite-node/package.json')), 'vite-node.mjs');
  return new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      [viteNode, SCRIPT, input, output, generatorVersion()],
      { env, cwd: REPOSITORY, maxBuffer: 1 << 24, timeout: 600_000 },
      (error, stdout, stderr) => {
        if (error && typeof error.code !== 'number')
          return reject(new Error(`Cannot run the package writer: ${error.message}`));
        if (!error) {
          const { sha256, size } = JSON.parse(String(stdout).trim().split('\n').at(-1));
          return resolve({ written: true, sha256, size });
        }
        const line = String(stderr)
          .split('\n')
          .find((text) => text.startsWith('refused: '));
        const message = line ? line.slice('refused: '.length).trim() : String(stderr).trim();
        resolve({ written: false, message: message.slice(0, 4000) });
      },
    );
  });
}
