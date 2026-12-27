// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { checkFiles, readCommittedCorpus, type CommittedCorpus } from '../../../../tools/convert-v5-corpus/check.js';

/**
 * `npm run check:v5-corpus` in the form story E3-07 gives it: today's editor must open, save and print every corpus
 * file mb-studio-sdk has committed at `.github/studio-sdk-ref` byte for byte. It reads the corpus from the sibling
 * checkout, as the check does.
 */
const committed = readCommittedCorpus();
/** The committed corpus with `name` changed by `edit`, which must change exactly one byte. */
function withOneByte(name: string, edit: (text: string) => string): CommittedCorpus {
  const before = committed.files.get(name)!;
  const after = edit(before);
  expect(after.length).toBe(before.length);
  expect([...after].filter((character, index) => character !== before[index])).toHaveLength(1);
  return { ...committed, files: new Map(committed.files).set(name, after) };
}
/** Replaces the first digit after `"<key>": ` with the next digit. */
const nextDigit = (key: string) => (text: string) =>
  text.replace(new RegExp(`("${key}": )(\\d)`), (_, prefix: string, digit: string) => prefix + ((+digit + 1) % 10));

describe('the v5 corpus check', () => {
  it('passes on the committed corpus', () => {
    expect(committed.files.size).toBe(54);
    expect(checkFiles(committed)).toEqual([]);
  });

  it('fails when one byte of a v5 file changes', () => {
    // A byte the editor writes differently: a tab for the first space of the indentation.
    expect(checkFiles(withOneByte('common.mbs.json', (text) => text.replace('\n  "', '\n\t "')))).toEqual([
      'common.mbs.json: the editor no longer saves it byte for byte',
    ]);
    // A value the editor reads and writes back: the label it prints is no longer the one recorded.
    expect(checkFiles(withOneByte('groups.mbs.json', nextDigit('x')))).toEqual([
      'groups.thermal-input.json: the editor no longer prints it byte for byte',
    ]);
    // A known file, which the editor did not write, must stay the copy in this repository.
    expect(checkFiles(withOneByte('product-label.mbs.json', nextDigit('dpi')))).toContainEqual(
      `product-label: tests/fixtures/product-label.mbs.json differs from product-label.mbs.json in ${committed.source}`,
    );
  });

  it('fails when one byte of a thermal input changes', () => {
    expect(checkFiles(withOneByte('text.thermal-input.json', nextDigit('width')))).toEqual([
      'text.thermal-input.json: the editor no longer prints it byte for byte',
    ]);
  });

  it('no longer compares the in-memory model the corpus recorded', () => {
    expect(checkFiles(withOneByte('common.editor.json', nextDigit('x')))).toEqual([]);
  });
});
