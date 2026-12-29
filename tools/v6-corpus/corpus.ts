// SPDX-License-Identifier: AGPL-3.0-or-later
// What the corpus guard of story E3-21 reads (check.ts says what it compares), apart from the editor's modules so
// that the browser test of the thermal preview (tests/browser/v6-output.spec.ts) reads the same files: the converted
// goldens, their thermal records and the plan records of mb-studio-sdk, and the printer errors of mb-printer-sdk, each
// with `git show` at the commit mb-studio pins; and the packing of a raster the records describe.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = new URL('../../', import.meta.url);
/** Where the converted goldens and their thermal records are in mb-studio-sdk. */
export const SDK_CORPUS = 'tools/convert-v5/fixtures/expected';
/** Where the v5 files the goldens are converted from are in mb-studio-sdk. */
export const SDK_V5_CORPUS = 'tools/convert-v5/fixtures/v5';

/** A raster as the thermal records describe one. */
export interface RecordedRaster {
  width: number;
  height: number;
  black: number;
  sha256: string;
}
/** A plan's length and SHA-256, or the printer module's error text. */
export type RecordedPlan = { length: number; sha256: string } | { error: string };
/** One E2-02 plan record (fixtures/thermal-plan/records.json). */
export interface PlanRecord {
  name: string;
  call: 'single' | 'batch';
  documents: string[];
  model: string;
  options: string;
  plan: RecordedPlan;
}
/** What the check reads from the SDK and the printer SDK at their pinned commits. */
export interface V6Corpus {
  /** Each golden's file text, by name. */
  goldens: Map<string, string>;
  /** The text of the v5 file each golden is converted from, by name. */
  v5Files: Map<string, string>;
  /** Each golden's thermal record (`<name>.thermal.json`), parsed, by name. */
  thermal: Map<string, { editor: RecordedRaster; v6?: RecordedRaster }>;
  /** The E2-02 plan records. */
  plans: PlanRecord[];
  /** The plans of fixtures/engine-print.json, by record name. */
  v6Plans: Map<string, RecordedPlan>;
  /** Each printer error text of fixtures/printer-errors.json and its code. */
  printerErrors: Map<string, string>;
  /** Where it was read, for the messages. */
  source: string;
}
/** The sibling checkout of `repository`, or the clone `variable` names. */
export const sibling = (variable: string, repository: string) =>
  process.env[variable] ?? fileURLToPath(new URL(`../${repository}/`, root));
/** The commit `.github/<file>` pins. */
export const pinned = (file: string) => readFileSync(new URL(`.github/${file}`, root), 'utf8').trim();
const git = (dir: string, ...command: string[]) =>
  execFileSync('git', ['-C', dir, ...command], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 1 << 28,
  });
/** The text of `path` at `ref` in the checkout at `dir`, with `git show`. */
export function committed(dir: string, ref: string, path: string): string {
  try {
    return git(dir, 'show', `${ref}:${path}`);
  } catch (error) {
    const reason = (error as { stderr?: string }).stderr?.trim() || (error as Error).message;
    throw new Error(`Cannot read ${path} at ${ref} from ${dir}: ${reason}`, { cause: error });
  }
}

/**
 * Reads the corpus with `git show`: the goldens, their v5 files, their thermal records and the plan records from the sibling
 * mb-studio-sdk checkout (or `MB_STUDIO_SDK_DIR`) at `.github/studio-sdk-ref` (or `sdkRef`), and the printer errors
 * from the sibling mb-printer-sdk checkout (or `MB_PRINTER_SDK_DIR`) at `.github/printer-sdk-ref`.
 */
export function readCommittedCorpus(
  sdkRef = pinned('studio-sdk-ref'),
  sdkDir = sibling('MB_STUDIO_SDK_DIR', 'mb-studio-sdk'),
  printerRef = pinned('printer-sdk-ref'),
  printerDir = sibling('MB_PRINTER_SDK_DIR', 'mb-printer-sdk'),
): V6Corpus {
  const show = (path: string) => committed(sdkDir, sdkRef, path);
  const names = git(sdkDir, 'ls-tree', '--name-only', `${sdkRef}:${SDK_CORPUS}`)
    .split('\n')
    .flatMap((file) => (file.endsWith('.mbs.json') ? [file.slice(0, -'.mbs.json'.length)] : []))
    .sort();
  const errors = JSON.parse(committed(printerDir, printerRef, 'fixtures/printer-errors.json')) as {
    cases: { text: string; error: { code: string } }[];
  };
  return {
    goldens: new Map(names.map((name) => [name, show(`${SDK_CORPUS}/${name}.mbs.json`)])),
    v5Files: new Map(names.map((name) => [name, show(`${SDK_V5_CORPUS}/${name}.mbs.json`)])),
    thermal: new Map(names.map((name) => [name, JSON.parse(show(`${SDK_CORPUS}/${name}.thermal.json`)) as never])),
    plans: (JSON.parse(show('fixtures/thermal-plan/records.json')) as { records: PlanRecord[] }).records,
    v6Plans: new Map(
      (
        JSON.parse(show('fixtures/engine-print.json')) as { records: { name: string; plan: RecordedPlan }[] }
      ).records.map((record) => [record.name, record.plan]),
    ),
    printerErrors: new Map(errors.cases.map((item) => [item.text, item.error.code])),
    source: `mb-studio-sdk ${SDK_CORPUS} at ${sdkRef}`,
  };
}

export const sha256 = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');

/**
 * The text of `path` in mb-studio-sdk at `.github/studio-sdk-ref`, from the sibling checkout or `MB_STUDIO_SDK_DIR`:
 * a v5 file of the corpus, for instance.
 */
export const committedSdkFile = (path: string) =>
  committed(sibling('MB_STUDIO_SDK_DIR', 'mb-studio-sdk'), pinned('studio-sdk-ref'), path);

/** The raster the records describe of RGBA pixels, or the index of the first pixel that is neither black nor white. */
export function packedRaster(width: number, height: number, pixels: Uint8Array): RecordedRaster | { pixel: number } {
  const stride = Math.ceil(width / 8);
  const packed = new Uint8Array(stride * height);
  let black = 0;
  for (let index = 0; index < width * height; index++) {
    const [r, g, b, a] = pixels.subarray(index * 4, index * 4 + 4);
    if (r === 0 && g === 0 && b === 0 && a === 255) {
      const x = index % width;
      packed[Math.floor(index / width) * stride + (x >> 3)] |= 0x80 >> (x & 7);
      black++;
    } else if (!(r === 255 && g === 255 && b === 255 && a === 255)) return { pixel: index };
  }
  return { width, height, black, sha256: sha256(packed) };
}
