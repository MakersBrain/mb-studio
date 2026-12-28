// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The files of mb-studio-sdk that the `.mbs` reader's tests (story E3-17) hold it to, read at the commit in
 * `.github/studio-sdk-ref` with `git show`, as E1-06 reads the schema: the package fixtures, the flat v6 fixtures they
 * are built from, and the expected results of `tests/package_contract.rs`. The checkout is `MB_STUDIO_SDK_DIR`, or
 * mb-studio-sdk beside this repository (in CI, the job's checkout of the pin). Node only.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../../../../..');
export const sdkDir = process.env.MB_STUDIO_SDK_DIR ?? resolve(root, '../mb-studio-sdk');
export const sdkRef = readFileSync(resolve(root, '.github/studio-sdk-ref'), 'utf8').trim();

function git(args: string[]): Buffer {
  try {
    return execFileSync('git', ['-C', sdkDir, ...args], { stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 30 });
  } catch (error) {
    const reason = (error as { stderr?: Buffer }).stderr?.toString().trim() || (error as Error).message;
    throw new Error(
      `Cannot read mb-studio-sdk at ${sdkRef} from ${sdkDir}: ${reason}\n` +
        'Clone mb-studio-sdk beside this repository and fetch the commit in .github/studio-sdk-ref.',
    );
  }
}

/** A file of the SDK at the pin. */
export const sdkFile = (path: string): Uint8Array => new Uint8Array(git(['show', `${sdkRef}:${path}`]));
export const sdkText = (path: string): string => git(['show', `${sdkRef}:${path}`]).toString('utf8');

/** The files of a folder of the SDK at the pin, sorted by name: `[name, bytes]`. */
export function sdkFolder(path: string): [string, Uint8Array][] {
  const names = git(['ls-tree', '--name-only', `${sdkRef}:${path}`])
    .toString('utf8')
    .split('\n')
    .filter(Boolean)
    .sort();
  return names.map((name) => [name, sdkFile(`${path}/${name}`)]);
}

/** A refusal or notice as the contract's tables write it. */
export interface TableReport {
  code: string;
  item: number | null;
}
export interface ContractTables {
  valid: { file: string; rules: string[]; notices: TableReport[] }[];
  invalid: ({ file: string; rule: string } & TableReport)[];
  /** The built cases: test name, rules and codes. */
  built: { test: string; rules: string[]; codes: string[] }[];
}

/** The `VALID`, `INVALID` and `BUILT` tables of `crates/mb-studio-render/tests/package_contract.rs` at the pin. */
export function contractTables(): ContractTables {
  const source = sdkText('crates/mb-studio-render/tests/package_contract.rs');
  const table = (name: string) => {
    const start = source.indexOf(`const ${name}:`);
    if (start < 0) throw new Error(`package_contract.rs has no table ${name}.`);
    return source.slice(source.indexOf('= &[', start) + 4, source.indexOf('\n];', start));
  };
  const item = (text: string) => (text.trim() === 'None' ? null : Number(/Some\((\d+)\)/.exec(text)![1]));
  const invalid = [
    ...table('INVALID').matchAll(/\(\s*"([^"]+\.mbs)",\s*"(P\d+)",\s*"([a-z0-9_.]+)",\s*(None|Some\(\d+\)),?\s*\)/g),
  ].map((m) => ({ file: m[1], rule: m[2], code: m[3], item: item(m[4]) }));
  const valid = [
    ...table('VALID').matchAll(/\(\s*"([^"]+\.mbs)",\s*&\[([^\]]*)\],\s*&\[((?:[^[\]]|\[[^\]]*\])*)\],?\s*\)/g),
  ].map((m) => ({
    file: m[1],
    rules: [...m[2].matchAll(/"(P\d+)"/g)].map((r) => r[1]),
    notices: [...m[3].matchAll(/\("([a-z0-9_.]+)",\s*(None|Some\(\d+\))\)/g)].map((n) => ({
      code: n[1],
      item: item(n[2]),
    })),
  }));
  const built = [...table('BUILT').matchAll(/\(\s*"([a-z0-9_]+)",\s*&\[([^\]]*)\],\s*&\[([^\]]*)\],?\s*\)/g)].map(
    (m) => ({
      test: m[1],
      rules: [...m[2].matchAll(/"(P\d+)"/g)].map((r) => r[1]),
      codes: [...m[3].matchAll(/"([a-z0-9_.]+)"/g)].map((r) => r[1]),
    }),
  );
  return { valid, invalid, built };
}
