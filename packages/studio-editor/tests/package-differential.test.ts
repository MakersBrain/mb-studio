// SPDX-License-Identifier: AGPL-3.0-or-later
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as studioNode from '@makersbrain/studio-sdk/node';
import { describe, expect, it } from 'vitest';
import {
  bytesSource,
  isPackageError,
  openPackage,
  type OpenPackageOptions,
  type StudioSdkWasm,
} from '../src/engine/index.js';
import { MARKER, differentialCases, type Outcome } from './helpers/package/cases.js';
import {
  CaseDigest,
  REFERENCE_FILE,
  compareWithReference,
  knownDivergences,
  loadReference,
  readReferenceLines,
  writeReference,
} from './helpers/package/reference.js';
import { sdkRef } from './helpers/package/sdk.js';
import { studioMethods } from './helpers/studio-methods.js';

/**
 * Story E3-17, task 8: the differential test of S7's review. `differentialCases` builds its 3,315 packages byte for
 * byte as the review's generator does: the contract's built cases but the 500 MB one, crafted deflate streams and
 * JSON, and 40 seeded mutants of each committed fixture. Here the reader reads each in eager and lazy mode, with step 5
 * first and beside the content's reads, and must give the same result in all four, a package error or an acceptance
 * and never another exception, and no report that repeats the package.
 *
 * Each result must be the reference reader's, which `tests/fixtures/package-reference.json` holds for the SDK pin
 * with the packages' SHA-256, but the known divergences of `tests/fixtures/package-divergences.json`, each of which
 * must still diverge as listed (`helpers/package/reference.ts`). The divergences are S7's: 97 deflate streams that the
 * reference reads as `package.size_mismatch` (95) or `package.crc_mismatch` (2) and every browser refuses as
 * `package.malformed` ("invalid distance too far back"; S7's SDK follow-up 2), and in Node 8 more, whose bytes after
 * the final deflate block Node's `DecompressionStream` ignores where the reference refuses them as `package.malformed`.
 * `tests/browser/package-reader.spec.ts` compares the browsers with the same file, where only the 97 differ.
 *
 * `scripts/package-reference.sh` makes the file again when the pin moves: `MB_PACKAGE_CASES_DIR=<dir>` writes the
 * packages to a folder and nothing else, a reader over that folder prints the reference's results, one JSON line each,
 * and `MB_PACKAGE_REFERENCE=<file>` compares with those instead and, when they agree, writes them to the fixture with
 * the pin and the packages' SHA-256.
 */

const methods = studioMethods(studioNode as unknown as StudioSdkWasm);
const validate = (json: Uint8Array) => methods.engine.validate(json, { container: 'package' });
const MODES: Pick<OpenPackageOptions, 'mode' | 'localHeaders'>[] = [
  { mode: 'eager', localHeaders: 'first' },
  { mode: 'lazy', localHeaders: 'first' },
  { mode: 'eager', localHeaders: 'beside' },
  { mode: 'lazy', localHeaders: 'beside' },
];

async function outcome(bytes: Uint8Array, mode: (typeof MODES)[number]): Promise<{ outcome: Outcome; wire: string }> {
  try {
    const opened = await openPackage(bytesSource(bytes), { validate, checkFloor: false, ...mode });
    if (mode.mode === 'lazy') await opened.loadResources((opened.document.resources ?? []).map((_, item) => item));
    const notices = await opened.notices();
    return {
      outcome: {
        accepted: true,
        notices: notices.map((notice) => ({ code: notice.code, item: notice.details?.item ?? null })),
      },
      wire: JSON.stringify(notices),
    };
  } catch (error) {
    if (!isPackageError(error)) throw error;
    return {
      outcome: { accepted: false, code: error.code, item: error.details?.item ?? null },
      wire: JSON.stringify(error.wire()),
    };
  }
}

describe('the differential test of S7', () => {
  const lines = process.env.MB_PACKAGE_REFERENCE;
  it('compares with reference results made at the SDK pin', () => {
    // scripts/package-reference.sh makes them again.
    if (lines || process.env.MB_PACKAGE_CASES_DIR) return;
    expect(
      loadReference().sdk,
      `${REFERENCE_FILE} was made at another mb-studio-sdk commit: run scripts/package-reference.sh`,
    ).toBe(sdkRef);
  });
  it(
    'reads each of the 3,315 packages alike in every mode, with package errors only, as the reference reader does',
    { timeout: 120_000 },
    async () => {
      const out = process.env.MB_PACKAGE_CASES_DIR;
      if (out) {
        mkdirSync(out, { recursive: true });
        for (const item of differentialCases()) writeFileSync(join(out, `${item.name}.mbs`), item.bytes);
        return;
      }
      const committed = lines ? undefined : loadReference();
      const reference = committed?.outcomes ?? readReferenceLines(lines!);
      const digest = new CaseDigest();
      const results = new Map<string, Outcome>();
      for (const item of differentialCases()) {
        digest.update(item);
        const read = [];
        for (const mode of MODES) read.push(await outcome(item.bytes, mode));
        const [eager] = read;
        for (const other of read.slice(1)) expect(other.outcome, item.name).toEqual(eager.outcome);
        expect(eager.wire, item.name).not.toContain(MARKER);
        results.set(item.name, eager.outcome);
      }
      expect(results.size).toBe(3_315);
      const sha256 = digest.digest();
      if (committed)
        expect(sha256, 'The packages changed: run scripts/package-reference.sh for their reference results').toBe(
          committed.sha256,
        );
      const known = knownDivergences('node');
      expect(known.size).toBe(105);
      expect(compareWithReference(results, reference, known)).toEqual([]);
      if (lines) writeReference({ sdk: sdkRef, sha256, outcomes: reference });
    },
  );
});
