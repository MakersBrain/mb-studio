// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * A port of the reference reader's writer check, `check_writer_rules` in mb-studio-sdk
 * `crates/mb-studio-render/tests/package_support/reader.rs` at the pin `.github/studio-sdk-ref` (P19 of
 * `schema/studio-package.md`), on the editor's eager reader (story E3-17), for the package writer's tests (story
 * E3-18): the package is accepted with no notice, its entries are `mimetype`, `document.json`, `meta.json`,
 * `thumbnail.png` if there is one, then one `resources/<sha256>` per resource of the document in hash order, and every
 * entry but `document.json` and `meta.json` is stored. One check goes past the Rust function, which leaves it to the
 * reader's ratio check: a deflated entry is not more than 100 times smaller than its data (P19).
 */
import {
  PACKAGE_LIMITS,
  bytesSource,
  isPackageError,
  openPackage,
  type PackageEntryRole,
  type PackageSource,
  type ValidationResult,
} from '../../../src/engine/index.js';

const NAMES: Partial<Record<PackageEntryRole, string>> = {
  mimetype: 'mimetype',
  document: 'document.json',
  meta: 'meta.json',
  thumbnail: 'thumbnail.png',
};

/**
 * The first writer rule `bytes` breaks, or `undefined` when it keeps them all. `checkFloor` is off in Node, whose
 * `DecompressionStream` accepts bytes after a final deflate block.
 */
export async function checkWriterRules(
  bytes: Uint8Array | PackageSource,
  validate: (json: Uint8Array) => ValidationResult | Promise<ValidationResult>,
  { checkFloor = false }: { checkFloor?: boolean } = {},
): Promise<string | undefined> {
  let opened;
  try {
    opened = await openPackage(bytes instanceof Uint8Array ? bytesSource(bytes) : bytes, {
      validate,
      mode: 'eager',
      checkFloor,
    });
  } catch (error) {
    if (!isPackageError(error)) throw error;
    return `refused: ${error.code} ${JSON.stringify(error.details ?? {})}`;
  }
  const notices = await opened.notices();
  if (notices.length) return `notices: ${notices.map((notice) => notice.code).join(', ')}`;
  const entries = opened.entries();
  const names = entries.map((entry) =>
    entry.role === 'resource' ? `resources/${entry.hash}` : (NAMES[entry.role] ?? '(an entry no layout defines)'),
  );
  const hashes = [...new Set((opened.document.resources ?? []).map((resource) => resource.sha256))].sort();
  const expected = [
    'mimetype',
    'document.json',
    'meta.json',
    ...(names.includes('thumbnail.png') ? ['thumbnail.png'] : []),
    ...hashes.map((hash) => `resources/${hash}`),
  ];
  if (JSON.stringify(names) !== JSON.stringify(expected)) return "entries are not in the writer's order";
  for (const entry of entries) {
    const text = entry.role === 'document' || entry.role === 'meta';
    if (entry.method !== 0 && !text) return `${names[entry.index]} is not stored`;
    if (entry.method !== 0 && entry.size > PACKAGE_LIMITS.ratio * entry.compressed)
      return `${names[entry.index]} is deflated past the ratio`;
  }
  return undefined;
}
