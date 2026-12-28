// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The refusals and notices of the `.mbs` package (story E3-17): mb-studio-sdk `schema/studio-package.md`, "Errors and
 * notices", at the pin `.github/studio-sdk-ref`. Each is the safe wire error of the architecture review plan (8.2): a
 * code, its fixed English message and at most `details.item` and `details.field`. Nothing read from the package is
 * ever reported: no entry name, path, size or byte (P17 of E2, shared criterion 6 of the E3 stories).
 * `tests/package-reader.test.ts` holds the two tables below to the contract's table of codes.
 *
 * `details.field` is the contract's `"resources"`, not a JSON pointer, so a package error is not an `EngineError`
 * (`isEngineError` takes a pointer such as `/resources`): whoever sends one across the engine worker's envelope, E3-23,
 * maps it there.
 */

/** The refusals, in the contract's order, with their fixed messages. */
export const PACKAGE_REFUSALS = {
  'package.too_large': 'The package is larger than 500 MB.',
  'package.malformed': 'The package is not a readable zip file.',
  'package.zip64': 'The package uses ZIP64, which Studio packages never need.',
  'package.multiple_disks': 'The package is split across several disks.',
  'package.too_many_entries': 'The package has more than 1,004 entries.',
  'package.encrypted': 'The package has an encrypted entry.',
  'package.compression_method': 'An entry uses a compression method other than stored or deflate.',
  'package.unsafe_name': 'An entry name is absolute, could reach outside the package, or is changed by an extra field.',
  'package.symlink': 'An entry is a symbolic link.',
  'package.duplicate_name': 'Two entries have the same name.',
  'package.entry_too_large': 'An entry is larger than its limit.',
  'package.compression_ratio': 'An entry would inflate to more than 100 times its compressed size.',
  'package.total_too_large': 'The entries inflate to more than 500 MB in total.',
  'package.local_header_mismatch': 'A local header does not match the central directory.',
  'package.mimetype': 'The package does not start with the Studio mimetype entry.',
  'package.missing_document': 'The package has no document.json.',
  'package.document_invalid': 'document.json is not a valid Studio v6 document.',
  'package.data_base64': 'A resource in document.json carries dataBase64, which a package keeps in resources/.',
  'package.missing_resource': 'A resource of the document has no entry in resources/.',
  'package.resource_length': "A resource entry's length is not the resource's byteLength.",
  'package.resource_hash': "A resource entry's bytes do not hash to its name.",
  'package.size_mismatch': "An entry's data is not the size the central directory declares.",
  'package.crc_mismatch': "An entry's data does not match its CRC-32.",
} as const;

/** The notices, which never refuse a package, in the contract's order (the order notices of one item sort in). */
export const PACKAGE_NOTICES = {
  'package.unknown_entry': 'An entry the package format does not define was ignored.',
  'package.unreferenced_resource': 'A resource entry the document does not name was ignored.',
  'package.meta_ignored':
    'meta.json is missing, unreadable or disagrees with document.json, so document.json was used.',
  'package.thumbnail_ignored': 'thumbnail.png is not a PNG within the size limits and was ignored.',
} as const;

/**
 * Studio's own refusal, not the contract's: the browser's `DecompressionStream('deflate-raw')` is missing or accepts
 * bytes after the final deflate block, so it cannot refuse P11's trailing bytes (`checkDeflateFloor`). Its message is
 * shown alone, without "Could not open".
 */
export const PACKAGE_UNSUPPORTED_BROWSER = 'browser.package_unsupported';
export const PACKAGE_UNSUPPORTED_BROWSER_MESSAGE =
  'This browser cannot open Studio designs (.mbs) safely. Update it, or open a .mbs.json file.';

export type PackageRefusalCode = keyof typeof PACKAGE_REFUSALS;
export type PackageNoticeCode = keyof typeof PACKAGE_NOTICES;
export type PackageErrorCode = PackageRefusalCode | PackageNoticeCode | typeof PACKAGE_UNSUPPORTED_BROWSER;

/**
 * Where a refusal or notice is: `item` is the entry's index in the central directory, except for the codes about a
 * resource of the document (`package.data_base64`, `package.missing_resource`, `package.resource_length` and
 * `package.resource_hash`), where it is the index in `document.json`'s `resources` and `field` is `"resources"`.
 */
export interface PackageErrorDetails {
  item?: number;
  field?: 'resources';
}

/** A refusal or notice on the wire, as the contract and the reference reader's `Report::wire` write it. */
export interface PackageWireError {
  version: 1;
  code: PackageErrorCode;
  message: string;
  details?: PackageErrorDetails;
}

const RESOURCE_CODES: ReadonlySet<PackageErrorCode> = new Set<PackageErrorCode>([
  'package.data_base64',
  'package.missing_resource',
  'package.resource_length',
  'package.resource_hash',
]);

/** The fixed message of a code. */
export function packageMessage(code: PackageErrorCode): string {
  if (code === PACKAGE_UNSUPPORTED_BROWSER) return PACKAGE_UNSUPPORTED_BROWSER_MESSAGE;
  return code in PACKAGE_REFUSALS
    ? PACKAGE_REFUSALS[code as PackageRefusalCode]
    : PACKAGE_NOTICES[code as PackageNoticeCode];
}

/**
 * A refusal, which the reader throws, or a notice, which it returns. `item` is the entry's or the resource's index, as
 * the code says; the resource codes get `field: "resources"` themselves.
 */
export class PackageError extends Error {
  readonly code: PackageErrorCode;
  readonly details?: PackageErrorDetails;
  constructor(code: PackageErrorCode, item?: number) {
    super(packageMessage(code));
    this.name = 'PackageError';
    this.code = code;
    if (item !== undefined) this.details = RESOURCE_CODES.has(code) ? { item, field: 'resources' } : { item };
  }
  /** The plain wire error, which crosses `postMessage` as it is. */
  wire(): PackageWireError {
    return {
      version: 1,
      code: this.code,
      message: this.message,
      ...(this.details && { details: { ...this.details } }),
    };
  }
}

export const isPackageError = (value: unknown): value is PackageError => value instanceof PackageError;

/**
 * What the editor shows when a package does not open (E3-17's English copy, for E3-23): "Could not open {name}: "
 * and the code's fixed message, or the browser's message alone. A notice is not shown.
 */
export function packageOpenMessage(name: string, error: Pick<PackageWireError, 'code'>): string {
  if (error.code === PACKAGE_UNSUPPORTED_BROWSER) return PACKAGE_UNSUPPORTED_BROWSER_MESSAGE;
  return `Could not open ${name}: ${packageMessage(error.code)}`;
}
