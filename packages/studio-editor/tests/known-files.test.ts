// SPDX-License-Identifier: AGPL-3.0-or-later
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Story E3-23, task 6: the four known files of Appendix A are their converted goldens, byte for byte, as the runbook's
 * step 4 writes them (`docs/v6-schema/README.md`, "The known files"): mb-studio-sdk `fixtures/v6/converted/`, read at
 * the commit in .github/studio-sdk-ref with `git show`, as the Sheets contract test reads them.
 */
const root = resolve(import.meta.dirname, '../../..');
const sdk = process.env.MB_STUDIO_SDK_DIR ?? resolve(root, '../mb-studio-sdk');
const sdkRef = readFileSync(resolve(root, '.github/studio-sdk-ref'), 'utf8').trim();

/** Each known file, by its corpus name, and its copy in this repository. */
const KNOWN = {
  'atelier-products': 'integrations/google-sheets/atelier-products.mbs.json',
  'example-label': 'integrations/google-sheets/example-label.json',
  'product-label': 'tests/fixtures/product-label.mbs.json',
  'sdk-v5-text': 'packages/studio-editor/tests/fixtures/sdk-v5-text.mbs.json',
};

/** The bytes of `path` at the pinned Studio SDK commit. */
function committed(path: string): Buffer {
  try {
    return execFileSync('git', ['-C', sdk, 'show', `${sdkRef}:${path}`], { stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (error) {
    const reason = (error as { stderr?: Buffer }).stderr?.toString().trim() || (error as Error).message;
    throw new Error(
      `Cannot read ${path} at ${sdkRef} from ${sdk}: ${reason}\n` +
        'Clone mb-studio-sdk beside this repository and fetch the commit in .github/studio-sdk-ref.',
    );
  }
}

describe('the known files are their converted goldens (story E3-23)', () => {
  it.each(Object.entries(KNOWN))('%s', (name, copy) => {
    const golden = committed(`fixtures/v6/converted/${name}.mbs.json`);
    expect(readFileSync(resolve(root, copy)).equals(golden)).toBe(true);
  });
});
