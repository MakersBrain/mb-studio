// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The reference reader's results for the packages of the differential test (story E3-17, task 8), and the known
 * divergences from them. `tests/fixtures/package-reference.json` holds, for the SDK pin it was made at, the SHA-256 of
 * the 3,315 packages `differentialCases` builds and the result of mb-studio-sdk's reference reader
 * (`crates/mb-studio-render/tests/package_support/reader.rs`) for each, so that every run compares the reader with the
 * reference, in Node and in the browsers, without Rust. `scripts/package-reference.sh` makes it again after the pin
 * moves (README, "Building against the SDKs"). `tests/fixtures/package-divergences.json` lists the results the reader
 * gives differently, which S7 explains. Node only.
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { Outcome, PackageCase, Report } from './cases.js';

const fixtures = resolve(import.meta.dirname, '../../fixtures');
export const REFERENCE_FILE = resolve(fixtures, 'package-reference.json');
const DIVERGENCES_FILE = resolve(fixtures, 'package-divergences.json');

export interface PackageReference {
  /** The mb-studio-sdk commit whose reference reader gave the results. */
  sdk: string;
  /** The SHA-256 of the packages, as `CaseDigest` computes it. */
  sha256: string;
  outcomes: Map<string, Outcome>;
}

const PREFIX = 'package.';
const strip = (code: string) => (code.startsWith(PREFIX) ? code.slice(PREFIX.length) : code);

/**
 * A result as one line of the reference file: a refusal's code without `package.` and its item (`malformed 1`, or
 * `malformed` with none); an acceptance as `accepted`, then each notice's code and item, with a run of items of one code
 * written once (`accepted unknown_entry@5-1003 meta_ignored`).
 */
export function encodeOutcome(outcome: Outcome): string {
  if (!outcome.accepted) return outcome.item === null ? strip(outcome.code) : `${strip(outcome.code)} ${outcome.item}`;
  const parts = ['accepted'];
  const notices = outcome.notices;
  for (let i = 0; i < notices.length;) {
    const { code, item } = notices[i];
    let end = i + 1;
    if (item !== null)
      while (end < notices.length && notices[end].code === code && notices[end].item === item + (end - i)) end++;
    const last = notices[end - 1].item;
    parts.push(item === null ? strip(code) : end - i > 1 ? `${strip(code)}@${item}-${last}` : `${strip(code)}@${item}`);
    i = end;
  }
  return parts.join(' ');
}

export function decodeOutcome(line: string): Outcome {
  const [head, ...rest] = line.split(' ');
  if (head !== 'accepted') return { accepted: false, code: PREFIX + head, item: rest.length ? Number(rest[0]) : null };
  const notices: Report[] = [];
  for (const part of rest) {
    const [code, items] = part.split('@');
    if (items === undefined) {
      notices.push({ code: PREFIX + code, item: null });
      continue;
    }
    const [from, to = from] = items.split('-').map(Number);
    for (let item = from; item <= to; item++) notices.push({ code: PREFIX + code, item });
  }
  return { accepted: true, notices };
}

/** The committed reference results. */
export function loadReference(path = REFERENCE_FILE): PackageReference {
  const file = JSON.parse(readFileSync(path, 'utf8')) as {
    sdk: string;
    sha256: string;
    outcomes: Record<string, string>;
  };
  return {
    sdk: file.sdk,
    sha256: file.sha256,
    outcomes: new Map(Object.entries(file.outcomes).map(([name, line]) => [name, decodeOutcome(line)])),
  };
}

/** Writes the reference results, sorted by package name. */
export function writeReference(reference: PackageReference, path = REFERENCE_FILE): void {
  const names = [...reference.outcomes.keys()].sort();
  const outcomes = Object.fromEntries(names.map((name) => [name, encodeOutcome(reference.outcomes.get(name)!)]));
  writeFileSync(path, `${JSON.stringify({ sdk: reference.sdk, sha256: reference.sha256, outcomes }, null, 2)}\n`);
}

/**
 * The reference reader's results as a reader over a folder prints them, one JSON line per package:
 * `{ file, accepted: true, notices: [{ code, item }] }` or `{ file, accepted: false, code, item }`, `file` being the
 * package's name without `.mbs` (`scripts/package-reference.sh`).
 */
export function readReferenceLines(path: string): Map<string, Outcome> {
  const rows = readFileSync(path, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as { file: string } & Outcome);
  return new Map(
    rows.map(({ file, ...row }): [string, Outcome] => [
      file,
      row.accepted ? { accepted: true, notices: row.notices } : { accepted: false, code: row.code, item: row.item },
    ]),
  );
}

/** The SHA-256 of a set of packages: each package's name, its length and its bytes, in the order given. */
export class CaseDigest {
  private readonly hash = createHash('sha256');
  update(item: PackageCase): void {
    this.hash.update(`${item.name}\n${item.bytes.length}\n`);
    this.hash.update(item.bytes);
  }
  digest(): string {
    return this.hash.digest('hex');
  }
}

interface Divergence {
  file: string;
  reference: string;
  item: number;
}
interface Known {
  /** The reference's result, as the divergence lists it. */
  reference: Outcome;
  /** The reader's, where it is known. */
  reader?: Outcome;
}

/**
 * The known divergences where the reader runs. Everywhere, S7's 97 deflate streams that the reference reads to their
 * end and finds too short (`package.size_mismatch`) or wrong (`package.crc_mismatch`), which every
 * `DecompressionStream` refuses as malformed ("invalid distance too far back"; S7's SDK follow-up 2). In Node also 8
 * packages whose bytes after the final deflate block the reference refuses as malformed and Node's
 * `DecompressionStream` ignores, so that the reader reads on to another result.
 */
export function knownDivergences(where: 'node' | 'browser'): Map<string, Known> {
  const lists = JSON.parse(readFileSync(DIVERGENCES_FILE, 'utf8')) as Record<'browsers' | 'node', Divergence[]>;
  const refusal = (code: string, item: number): Outcome => ({ accepted: false, code, item });
  return new Map([
    ...lists.browsers.map((row): [string, Known] => [
      row.file,
      { reference: refusal(row.reference, row.item), reader: refusal('package.malformed', row.item) },
    ]),
    ...(where === 'node' ? lists.node : []).map((row): [string, Known] => [
      row.file,
      { reference: refusal(row.reference, row.item) },
    ]),
  ]);
}

const show = (outcome: Outcome | undefined) => (outcome ? encodeOutcome(outcome) : 'nothing');

/**
 * Every way the reader's `results` differ from the reference's but the known divergences, and every known divergence
 * that no longer holds; empty when they agree.
 */
export function compareWithReference(
  results: Map<string, Outcome>,
  reference: Map<string, Outcome>,
  known: Map<string, Known>,
): string[] {
  const problems: string[] = [];
  for (const name of reference.keys()) if (!results.has(name)) problems.push(`${name}: not built`);
  for (const [name, outcome] of results) {
    const want = reference.get(name);
    const divergence = known.get(name);
    if (!want) problems.push(`${name}: no reference result`);
    else if (!divergence) {
      if (!isDeepStrictEqual(outcome, want)) problems.push(`${name}: reference ${show(want)}, reader ${show(outcome)}`);
    } else if (!isDeepStrictEqual(want, divergence.reference))
      problems.push(`${name}: the reference gives ${show(want)}, not the listed ${show(divergence.reference)}`);
    else if (isDeepStrictEqual(outcome, want)) problems.push(`${name}: no longer diverges from ${show(want)}`);
    else if (divergence.reader && !isDeepStrictEqual(outcome, divergence.reader))
      problems.push(`${name}: the reader gives ${show(outcome)}, not the listed ${show(divergence.reader)}`);
  }
  return problems;
}
