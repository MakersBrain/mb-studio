// SPDX-License-Identifier: AGPL-3.0-or-later
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as studioNode from '@makersbrain/studio-sdk/node';
import { describe, expect, it } from 'vitest';
import {
  bytesSource,
  createStudioMethods,
  isPackageError,
  openPackage,
  type OpenPackageOptions,
  type StudioSdkWasm,
} from '../src/engine/index.js';
import divergences from './fixtures/package-divergences.json';
import { MARKER, differentialCases, type Outcome } from './helpers/package/cases.js';

/**
 * Story E3-17, task 8: the differential test of S7's review. `differentialCases` builds its 3,315 packages byte for
 * byte as the review's generator does: the contract's built cases but the 500 MB one, crafted deflate streams and
 * JSON, and 40 seeded mutants of each committed fixture. Here the reader reads each in eager and lazy mode, with step 5
 * first and beside the content's reads, and must give the same result in all four, a package error or an acceptance
 * and never another exception, and no report that repeats the package.
 *
 * The reference reader's results come from mb-studio-sdk, whose pinned commit has no test over a folder of packages
 * yet (the story's "mb-studio-sdk's test over a folder"): `MB_PACKAGE_CASES_DIR=<dir>` writes the packages to a
 * folder, a reader over that folder writes one JSON line per package (`{ file, accepted, notices }` or
 * `{ file, accepted: false, code, item }`, as the review's generator prints them), and `MB_PACKAGE_REFERENCE=<file>`
 * compares with it: every result must be the reference's but the known divergences of
 * `fixtures/package-divergences.json`, and each of those must still differ. Without the reference, each known
 * divergence must still give what the reader gives today.
 *
 * The divergences are S7's: 97 deflate streams that the reference reads as `package.size_mismatch` (95) or
 * `package.crc_mismatch` (2) and every browser refuses as `package.malformed` ("invalid distance too far back"; S7's
 * SDK follow-up 2), and in Node 8 more, whose bytes after the final deflate block Node's `DecompressionStream` ignores
 * where the reference refuses them as `package.malformed`. `tests/browser/package-reader.spec.ts` runs the same
 * packages in the browsers, where only the 97 differ.
 */

const methods = createStudioMethods(studioNode as unknown as StudioSdkWasm);
const validate = (json: Uint8Array) => methods.validateV6(json, { container: 'package' });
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

/** The reference reader's results, by package, from `MB_PACKAGE_REFERENCE`. */
function reference(): Map<string, Outcome> | undefined {
  const path = process.env.MB_PACKAGE_REFERENCE;
  if (!path) return undefined;
  const rows = readFileSync(path, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as { file: string } & Outcome);
  return new Map(
    rows.map(({ file, ...row }) => [
      file,
      row.accepted ? { accepted: true, notices: row.notices } : { accepted: false, code: row.code, item: row.item },
    ]),
  );
}

describe('the differential test of S7', () => {
  it(
    'reads each of the 3,315 packages alike in every mode, with package errors only',
    { timeout: 120_000 },
    async () => {
      const out = process.env.MB_PACKAGE_CASES_DIR;
      if (out) mkdirSync(out, { recursive: true });
      const expected = reference();
      const known = new Map([...divergences.browsers, ...divergences.node].map((row) => [row.file, row]));
      const differ: string[] = [];
      const unexpected: string[] = [];
      const stale: string[] = [];
      let count = 0;
      for (const item of differentialCases()) {
        count++;
        if (out) writeFileSync(join(out, `${item.name}.mbs`), item.bytes);
        const results = [];
        for (const mode of MODES) results.push(await outcome(item.bytes, mode));
        const [eager] = results;
        for (const other of results.slice(1)) expect(other.outcome, item.name).toEqual(eager.outcome);
        expect(eager.wire, item.name).not.toContain(MARKER);
        const divergence = known.get(item.name);
        if (divergence) {
          // What the reader gives for a known divergence: malformed where the reference reads the stream to its end, in
          // Node the reference's malformed read past the trailing bytes.
          if (divergences.browsers.includes(divergence))
            expect(eager.outcome, item.name).toEqual({
              accepted: false,
              code: 'package.malformed',
              item: divergence.item,
            });
          else
            expect(eager.outcome, item.name).not.toEqual({
              accepted: false,
              code: 'package.malformed',
              item: divergence.item,
            });
        }
        const want = expected?.get(item.name);
        if (!expected) continue;
        if (!want) {
          unexpected.push(`${item.name}: no reference result`);
          continue;
        }
        const same = JSON.stringify(want) === JSON.stringify(eager.outcome);
        if (same && divergence) stale.push(item.name);
        if (!same) {
          differ.push(item.name);
          if (!divergence)
            unexpected.push(`${item.name}: reference ${JSON.stringify(want)}, reader ${JSON.stringify(eager.outcome)}`);
          else expect(want, item.name).toEqual({ accepted: false, code: divergence.reference, item: divergence.item });
        }
      }
      expect(count).toBe(3_315);
      expect(divergences.browsers).toHaveLength(97);
      expect(divergences.node).toHaveLength(8);
      if (expected) {
        expect(expected.size).toBe(3_315);
        expect(unexpected).toEqual([]);
        expect(stale).toEqual([]);
        expect(differ).toHaveLength(known.size);
      }
    },
  );
});
