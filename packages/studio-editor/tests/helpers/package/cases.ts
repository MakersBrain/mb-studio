// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The packages the `.mbs` reader (story E3-17) is held to beyond the committed fixtures, built in TypeScript as the
 * SDK builds them:
 *
 * - `builtCases`: the contract's built cases (`BUILT` of `tests/package_contract.rs`), each with what the reference
 *   reader gives, as the SDK's test of the same name builds and checks it;
 * - `differentialCases`: the 3,315 packages of S7's differential test, a port of the generator of S7's review
 *   (`spikes/s7/rust/check/src/bin/diff-cases.rs` on the spike branch): the built cases but the 500 MB one, crafted
 *   deflate streams and JSON, and seeded mutants of every committed fixture, byte for byte the same.
 *
 * Node only: the browser tests build them in the test runner and hand the bytes to the page.
 */
import {
  MARKER,
  labelThumbnail,
  loadParts,
  metaJson,
  partsEntries,
  serdeJson,
  sha256Hex,
  type Parts,
} from './fixtures.js';
import { sdkFolder } from './sdk.js';
import { STORED, build, bytes, concat, deflate, deflated, png, stored, zip, type ZipEntry } from './zip-writer.js';

export { MARKER };

/** The contract's limits, as `tests/package_support/reader.rs` states them. */
export const LIMITS = {
  package: 500_000_000,
  entries: 1_004,
  document: 16 * 1024 * 1024,
  resource: 50 * 1024 * 1024,
  total: 500_000_000,
  ratio: 100,
  meta: 64 * 1024,
  thumbnail: 512 * 1024,
};
/** The whitespace after the label's `document.json` in `document-deflated-past-ratio.mbs` (fixtures.rs). */
export const DEFLATE_PAST_RATIO_PADDING = 400 * 1024;

/** A refusal or notice as the tables write it. */
export interface Report {
  code: string;
  item: number | null;
}
/** What the reference reader gives for a package. */
export type Outcome = { accepted: true; notices: Report[] } | ({ accepted: false } & Report);

export interface PackageCase {
  name: string;
  bytes: Uint8Array;
}

let label: Parts | undefined;
/** The thermal label's parts: mimetype (0), document.json (1), meta.json (2), thumbnail.png (3) and its logo (4). */
export const labelParts = () => (label ??= loadParts('label-thermal'));
const labelEntries = () => partsEntries(labelParts(), labelThumbnail());

/** An entry with a declared size and arbitrary compressed bytes, for limits checked before anything is inflated. */
function declared(name: string, size: number, compressedLength: number): ZipEntry {
  return {
    ...deflated(name, new Uint8Array(0)),
    compressed: new Uint8Array(compressedLength).fill(0x5a),
    declaredSize: size,
  };
}

const padded = (data: Uint8Array, length: number, fill: number) => {
  const out = new Uint8Array(length).fill(fill);
  out.set(data.subarray(0, length));
  return out;
};

/**
 * The built cases, by the name of the SDK test that builds them, each package with the reference reader's result.
 * `package_size_limit` is a size, not bytes: 500 MB and one byte of zeros, and 500 MB of them.
 */
export function builtCases(): Record<string, { name: string; bytes?: Uint8Array; size?: number; outcome: Outcome }[]> {
  const notices = (...list: [string, number | null][]): Outcome => ({
    accepted: true,
    notices: list.map(([code, item]) => ({ code, item })),
  });
  const refusal = (code: string, item: number | null = null): Outcome => ({ accepted: false, code, item });
  const c = built();
  const extra = (from: number, to: number) =>
    Array.from({ length: to - from }, (_, i): [string, number] => ['package.unknown_entry', from + i]);
  return {
    package_size_limit: [
      { name: 'built-package-size-over', size: LIMITS.package + 1, outcome: refusal('package.too_large') },
      { name: 'built-package-size-at-limit', size: LIMITS.package, outcome: refusal('package.malformed') },
    ],
    entry_count_limit: [
      { ...c['built-entry-count-at-limit'], outcome: notices(...extra(5, LIMITS.entries)) },
      { ...c['built-entry-count-over'], outcome: refusal('package.too_many_entries') },
    ],
    resource_size_limit: [
      { ...c['built-resource-size-over'], outcome: refusal('package.entry_too_large', 5) },
      { ...c['built-resource-size-at-limit'], outcome: notices() },
    ],
    document_size_limit: [{ ...c['built-document-size-over'], outcome: refusal('package.entry_too_large', 1) }],
    total_uncompressed_limit: [
      { ...c['built-total-at-limit'], outcome: notices(['package.unknown_entry', 5]) },
      { ...c['built-total-over'], outcome: refusal('package.total_too_large') },
    ],
    meta_and_thumbnail_size_limits: [
      { ...c['built-meta-at-limit'], outcome: notices() },
      { ...c['built-meta-over'], outcome: notices(['package.meta_ignored', 2]) },
      { ...c['built-thumbnail-at-limit'], outcome: notices() },
      { ...c['built-thumbnail-over'], outcome: notices(['package.thumbnail_ignored', 3]) },
    ],
    a_document_stored_past_the_ratio_is_read: [{ ...c['built-document-stored-past-ratio'], outcome: notices() }],
  };
}

/** The built cases as `diff-cases.rs` writes them, by name, in its order. */
function built(): Record<string, PackageCase> {
  const out: Record<string, PackageCase> = {};
  const add = (name: string, data: Uint8Array) => (out[name] = { name, bytes: data });
  {
    const entries = labelEntries();
    while (entries.length < LIMITS.entries)
      entries.push(stored(`extra/${String(entries.length).padStart(4, '0')}`, new Uint8Array(0)));
    add('built-entry-count-at-limit', zip(entries));
    add('built-entry-count-over', zip([...entries, stored('extra/last', new Uint8Array(0))]));
  }
  add(
    'built-resource-size-over',
    zip([...labelEntries(), declared(`resources/${'a'.repeat(64)}`, LIMITS.resource + 1, 16)]),
  );
  {
    const parts = labelParts();
    const big = new Uint8Array(LIMITS.resource).fill(0x2e);
    const hash = sha256Hex(big);
    const document = JSON.parse(new TextDecoder().decode(parts.document));
    document.resources.push({ sha256: hash, mediaType: 'application/octet-stream', byteLength: LIMITS.resource });
    const entries = partsEntries(parts);
    entries[1] = { ...entries[1], data: bytes(serdeJson(document)) };
    add('built-resource-size-at-limit', zip([...entries, stored(`resources/${hash}`, big)]));
  }
  {
    const entries = labelEntries();
    entries[1] = declared('document.json', LIMITS.document + 1, 16);
    add('built-document-size-over', zip(entries));
  }
  {
    const entries = labelEntries();
    const used = entries.reduce((sum, item) => sum + item.data.length, 0);
    const filler = (size: number) => declared('filler.bin', size, Math.ceil(size / LIMITS.ratio));
    add('built-total-at-limit', zip([...entries, filler(LIMITS.total - used)]));
    add('built-total-over', zip([...entries, filler(LIMITS.total - used + 1)]));
  }
  for (const [name, length] of [
    ['built-meta-at-limit', LIMITS.meta],
    ['built-meta-over', LIMITS.meta + 1],
  ] as const) {
    const entries = labelEntries();
    entries[2] = { ...entries[2], data: padded(entries[2].data, length, 0x20), method: STORED };
    add(name, zip(entries));
  }
  for (const [name, length] of [
    ['built-thumbnail-at-limit', LIMITS.thumbnail],
    ['built-thumbnail-over', LIMITS.thumbnail + 1],
  ] as const) {
    const entries = labelEntries();
    entries[3] = { ...entries[3], data: padded(png(100, 100), length, 0) };
    add(name, zip(entries));
  }
  {
    const entries = labelEntries();
    const data = padded(entries[1].data, entries[1].data.length + DEFLATE_PAST_RATIO_PADDING, 0x20);
    entries[1] = { ...entries[1], data, method: STORED };
    add('built-document-stored-past-ratio', zip(entries));
  }
  return out;
}

/**
 * The crafted packages of `differentialCases`, with the reference reader's results: P11's bound and P13's hardening.
 * The story asks for nesting past the bound to be refused as `malformed`; the reference refuses it as
 * `document_invalid` in document.json and ignores meta.json, and the reader follows the reference.
 */
export const CRAFTED_OUTCOMES: Record<string, Outcome> = {
  'crafted-meta-dup-low-surrogate': { accepted: true, notices: [{ code: 'package.meta_ignored', item: 2 }] },
  'crafted-meta-dup-lone-surrogate': { accepted: true, notices: [{ code: 'package.meta_ignored', item: 2 }] },
  'crafted-meta-dup-high-then-letter': { accepted: true, notices: [{ code: 'package.meta_ignored', item: 2 }] },
  'crafted-meta-pair-surrogates': { accepted: true, notices: [] },
  'crafted-meta-dup-unsafe-integer': { accepted: true, notices: [] },
  'crafted-meta-dup-1e-400': { accepted: true, notices: [] },
  'crafted-meta-dup-1e400': { accepted: true, notices: [{ code: 'package.meta_ignored', item: 2 }] },
  'crafted-meta-depth-127': { accepted: true, notices: [] },
  'crafted-meta-depth-128': { accepted: true, notices: [{ code: 'package.meta_ignored', item: 2 }] },
  'crafted-meta-depth-200': { accepted: true, notices: [{ code: 'package.meta_ignored', item: 2 }] },
  'crafted-meta-depth-30000': { accepted: true, notices: [{ code: 'package.meta_ignored', item: 2 }] },
  'crafted-document-dup-lone-surrogate-database64': { accepted: false, code: 'package.document_invalid', item: null },
  'crafted-document-dup-1e400-database64': { accepted: false, code: 'package.document_invalid', item: null },
  'crafted-document-depth-127-database64': { accepted: false, code: 'package.data_base64', item: 0 },
  'crafted-document-depth-128-database64': { accepted: false, code: 'package.document_invalid', item: null },
  'crafted-document-depth-200-database64': { accepted: false, code: 'package.document_invalid', item: null },
  'crafted-document-depth-100000': { accepted: false, code: 'package.document_invalid', item: null },
  'crafted-overflow-junk-1000': { accepted: false, code: 'package.size_mismatch', item: 1 },
  'crafted-overflow-invalid-1000': { accepted: false, code: 'package.malformed', item: 1 },
  'crafted-overflow-exact-then-invalid-1000': { accepted: false, code: 'package.malformed', item: 1 },
  'crafted-overflow-junk-40000': { accepted: false, code: 'package.size_mismatch', item: 1 },
  'crafted-overflow-invalid-40000': { accepted: false, code: 'package.malformed', item: 1 },
  'crafted-overflow-exact-then-invalid-40000': { accepted: false, code: 'package.malformed', item: 1 },
};

/** The xorshift64 of `diff-cases.rs`. */
class Rng {
  private state: bigint;
  constructor(seed: bigint) {
    this.state = seed;
  }
  next(): bigint {
    const mask = (1n << 64n) - 1n;
    let x = this.state;
    x ^= (x << 13n) & mask;
    x ^= x >> 7n;
    x ^= (x << 17n) & mask;
    this.state = x;
    return x;
  }
  below(n: number): number {
    return Number(this.next() % BigInt(Math.max(n, 1)));
  }
  byte(): number {
    return Number(this.next() & 0xffn);
  }
  bytes(n: number): Uint8Array {
    return Uint8Array.from({ length: n }, () => this.byte());
  }
}

/** A raw deflate stream of one stored block holding `data`, final or not. */
function storedBlock(data: Uint8Array, last: boolean): Uint8Array {
  const length = data.length;
  return concat(Uint8Array.of(last ? 1 : 0, length & 0xff, length >> 8, ~length & 0xff, (~length >> 8) & 0xff), data);
}

/** `json` with `member` inserted after its first `{`. */
function withMember(json: Uint8Array, member: string): Uint8Array {
  const at = json.indexOf(0x7b) + 1;
  return concat(json.subarray(0, at), bytes(member), json.subarray(at));
}

const nest = (levels: number) => `"z": ${'['.repeat(levels)}${']'.repeat(levels)},`;

/** The committed fixtures the mutants start from, as `diff-cases.rs` lists them: valid, then invalid, by name. */
export function committedFixtures(): [string, Uint8Array][] {
  return ['valid', 'invalid'].flatMap((kind) =>
    sdkFolder(`crates/mb-studio-render/fixtures/package/${kind}`).map(([name, data]): [string, Uint8Array] => [
      name.replace(/\.mbs$/, ''),
      data,
    ]),
  );
}

const SIGNATURES = [0x04034b50, 0x02014b50, 0x06054b50, 0x08074b50];
const FIELDS: Record<number, [number, number][]> = {
  0x04034b50: [
    [4, 2],
    [6, 2],
    [8, 2],
    [14, 4],
    [18, 4],
    [22, 4],
    [26, 2],
    [28, 2],
  ],
  0x02014b50: [
    [4, 2],
    [8, 2],
    [10, 2],
    [16, 4],
    [20, 4],
    [24, 4],
    [28, 2],
    [30, 2],
    [32, 2],
    [34, 2],
    [38, 4],
    [42, 4],
  ],
  0x06054b50: [
    [4, 2],
    [6, 2],
    [8, 2],
    [10, 2],
    [12, 4],
    [16, 4],
    [20, 2],
  ],
  0x08074b50: [
    [4, 4],
    [8, 4],
    [12, 4],
  ],
};
const BOUNDARY = [0, 1, 2, 0x7f, 0xff, 0xffff, 0x10000, 0x7fffffff, 0xfffffffe, 0xffffffff];

/** The packages of S7's differential test, in the generator's order: 35 built and crafted, then 82 times 40 mutants. */
export function* differentialCases(perFixture = 40): Generator<PackageCase> {
  const rng = new Rng(0x5eed_1234_abcd_0001n);
  yield* Object.values(built());

  // document.json inflates one byte past its declared size, then junk after the final block or an invalid block.
  for (const size of [1_000, 40_000]) {
    const data = rng.bytes(size + 1);
    const streams: [string, Uint8Array][] = [
      ['junk', concat(deflate(data), Uint8Array.of(0, 1, 2))],
      ['invalid', concat(storedBlock(data, false), Uint8Array.of(0x07))],
      ['exact-then-invalid', concat(storedBlock(data.subarray(0, size), false), Uint8Array.of(0x07))],
    ];
    for (const [kind, stream] of streams) {
      const entries = labelEntries();
      entries[1] = { ...deflated('document.json', data.slice(0, size)), compressed: stream };
      yield { name: `crafted-overflow-${kind}-${size}`, bytes: zip(entries) };
    }
  }

  // JSON that JSON.parse and serde_json read differently: in meta.json, a lone surrogate or 1e400 in a member that a
  // later duplicate replaces, and nesting (the member sits in the top-level object, so k brackets nest k + 1 levels).
  const parts = labelParts();
  for (const [name, member] of [
    ['crafted-meta-dup-low-surrogate', '"z": "\\udc00", "z": 1,'],
    ['crafted-meta-dup-high-then-letter', '"z": "\\ud800\\u0041", "z": 1,'],
    ['crafted-meta-pair-surrogates', '"z": "\\ud83d\\ude00",'],
    ['crafted-meta-dup-unsafe-integer', '"z": 9007199254740993, "z": 1,'],
    ['crafted-meta-dup-1e-400', '"z": 1e-400, "z": 1,'],
    ['crafted-meta-depth-127', nest(126)],
    ['crafted-meta-depth-128', nest(127)],
    ['crafted-meta-dup-lone-surrogate', '"z": "\\ud800", "z": 1,'],
    ['crafted-meta-dup-1e400', '"z": 1e400, "z": 1,'],
    ['crafted-meta-depth-200', nest(200)],
    ['crafted-meta-depth-30000', nest(30_000)],
  ]) {
    const entries = labelEntries();
    entries[2] = { ...entries[2], data: withMember(parts.meta, member), method: STORED };
    yield { name, bytes: zip(entries) };
  }
  // The same in document.json, with a dataBase64 member (P14 runs on the value P13 reads, before validation).
  const document = JSON.parse(new TextDecoder().decode(parts.document));
  document.resources[0].dataBase64 = null;
  const withDataBase64 = bytes(serdeJson(document, true));
  for (const [name, member] of [
    ['crafted-document-dup-lone-surrogate-database64', '"z": "\\ud800", "z": 1,'],
    ['crafted-document-dup-1e400-database64', '"z": 1e400, "z": 1,'],
    ['crafted-document-depth-200-database64', nest(200)],
    ['crafted-document-depth-127-database64', nest(126)],
    ['crafted-document-depth-128-database64', nest(127)],
  ]) {
    const entries = labelEntries();
    entries[1] = { ...entries[1], data: withMember(withDataBase64, member), method: STORED };
    yield { name, bytes: zip(entries) };
  }
  {
    const entries = labelEntries();
    entries[1] = { ...entries[1], data: bytes(`${'['.repeat(100_000)}${']'.repeat(100_000)}`), method: STORED };
    yield { name: 'crafted-document-depth-100000', bytes: zip(entries) };
  }

  // Mutants of every committed fixture.
  for (const [base, original] of committedFixtures()) {
    const view = new DataView(original.buffer, original.byteOffset, original.byteLength);
    const signatures: [number, number][] = [];
    for (let i = 0; i < Math.max(0, original.length - 3); i++) {
      const signature = view.getUint32(i, true);
      if (SIGNATURES.includes(signature)) signatures.push([i, signature]);
    }
    for (let m = 0; m < perFixture; m++) {
      if (original.length === 0) break;
      let b = original.slice();
      const kind = rng.below(6);
      if (kind === 0) {
        const times = 1 + rng.below(3);
        for (let t = 0; t < times; t++) {
          const at = rng.below(b.length);
          b[at] ^= 1 + rng.below(255);
        }
      } else if ((kind === 1 || kind === 2) && signatures.length > 0) {
        const [at, signature] = signatures[rng.below(signatures.length)];
        const fields = FIELDS[signature];
        const [offset, width] = fields[rng.below(fields.length)];
        const p = at + offset;
        if (p + width <= b.length) {
          const fieldView = new DataView(b.buffer, b.byteOffset, b.byteLength);
          const old = width === 2 ? fieldView.getUint16(p, true) : fieldView.getUint32(p, true);
          const choice = rng.below(3);
          const next =
            choice === 0
              ? BOUNDARY[rng.below(BOUNDARY.length)]
              : choice === 1
                ? (old + rng.below(9) - 4) >>> 0
                : (old ^ (1 << rng.below(width * 8))) >>> 0;
          if (width === 2) fieldView.setUint16(p, next & 0xffff, true);
          else fieldView.setUint32(p, next, true);
        }
      } else if (kind === 3) {
        b = b.slice(0, rng.below(b.length));
      } else if (kind === 4) {
        const at = rng.below(b.length + 1);
        const count = 1 + rng.below(8);
        b = concat(b.subarray(0, at), rng.bytes(count), b.subarray(at));
      } else {
        // Overwrite a run inside entry data (deflate streams included).
        const at = rng.below(b.length);
        const n = Math.min(1 + rng.below(4), b.length - at);
        for (let i = 0; i < n; i++) b[at + i] = rng.byte();
      }
      yield { name: `mut-${base}-${String(m).padStart(3, '0')}-k${kind}`, bytes: b };
    }
  }
}

/**
 * A package of `pages` pages with an image of `imageBytes` bytes on each (20 pages and 50 MB of images by default, as
 * the reader's counting test and its timing ask): the thermal label's page first, its own image added, then pages of
 * one image each. Each image's bytes are a xorshift sequence of its index; they are stored, as P19 asks.
 */
export function pagesPackage(
  pages = 20,
  imageBytes = 2_500_000,
): { bytes: Uint8Array; document: { pages: unknown[]; resources: { sha256: string; byteLength: number }[] } } {
  const parts = labelParts();
  const document = JSON.parse(new TextDecoder().decode(parts.document));
  const page = document.pages[0];
  const images: [string, Uint8Array][] = [];
  for (let index = 0; index < pages; index++) {
    const image = new Uint8Array(imageBytes);
    const words = new Uint32Array(image.buffer, 0, imageBytes >> 2);
    let x = (index + 1) * 2_654_435_761;
    for (let i = 0; i < words.length; i++) {
      x ^= x << 13;
      x ^= x >>> 17;
      x ^= x << 5;
      words[i] = x >>> 0;
    }
    const sha256 = sha256Hex(image);
    images.push([sha256, image]);
    document.resources.push({ sha256, name: `image-${index + 1}.png`, mediaType: 'image/png', byteLength: imageBytes });
    const element = {
      id: `image-${index + 1}`,
      type: 'image',
      name: `Image ${index + 1}`,
      transform: { x: 1000, y: 1000, width: 10000, height: 10000 },
      resource: sha256,
    };
    if (index === 0) page.elements.push(element);
    else document.pages.push({ id: `p${index + 1}`, size: page.size, elements: [element] });
  }
  const json = bytes(`${JSON.stringify(document, null, 2)}\n`);
  const resources = [...parts.resources, ...images].sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const entries = [
    stored('mimetype', 'application/vnd.makersbrain.studio+zip'),
    deflated('document.json', json),
    deflated('meta.json', metaJson(document)),
    ...resources.map(([hash, data]) => stored(`resources/${hash}`, data)),
  ];
  return { bytes: zip(entries), document };
}

/** A name of 65,535 bytes: `a`, with `index` in its first four digits. */
export function longName(index: number): Uint8Array {
  const name = new Uint8Array(65_535).fill(0x61);
  for (let digit = 0, rest = index; digit < 4; digit++, rest = Math.floor(rest / 10)) name[digit] = 0x30 + (rest % 10);
  return name;
}

/**
 * The long-name files of S7's review (task 7): `refused`, 1,004 central-directory entries with names of 65,535 bytes,
 * an end record and nothing else (65.8 MB, refused as `package.malformed` for want of local headers); `valid`, the
 * thermal label with 999 empty entries of such names, which a reader accepts with 999 notices (131 MB).
 */
export function longNamePackages(): { refused: Uint8Array; valid: Uint8Array } {
  const names = Array.from({ length: LIMITS.entries }, (_, index) => longName(index));
  const valid = zip([...labelEntries(), ...names.slice(0, 999).map((name) => stored(name, new Uint8Array(0)))]);
  return { refused: directoryOnly(names), valid };
}

/** The central directory of empty entries named `names`, every local offset 0, and an end record that starts it at 0. */
function directoryOnly(names: Uint8Array[]): Uint8Array {
  const entries = names.map((name) => stored(name, new Uint8Array(0)));
  const whole = build({ entries });
  const directoryLength = entries.reduce((sum, item) => sum + 46 + item.name.length, 0);
  const refused = whole.slice(whole.length - 22 - directoryLength);
  const view = new DataView(refused.buffer);
  for (let at = 0, index = 0; index < names.length; at += 46 + names[index].length, index++)
    view.setUint32(at + 42, 0, true);
  view.setUint32(directoryLength + 16, 0, true);
  return refused;
}

const FNV_OFFSET = 0x811c9dc5;
const fnvStep = (hash: number, byte: number) => Math.imul(hash ^ byte, 0x01000193) >>> 0;
const fnvRun = (hash: number, block: Uint8Array) => block.reduce(fnvStep, hash);

/**
 * The FNV-1a multicollision of E3-17's review: 1,004 different names of 65,535 bytes with one FNV-1a hash, as the
 * refused long-name file lays them out (directory entries only, refused as `package.malformed` for want of local
 * headers). A prefix of `a`, then ten blocks of six bytes, each one of two blocks that take FNV-1a from the same state
 * to the same state, found by a birthday search (about 0.1 s each). With FNV-1a keys, P8's comparisons within the one
 * bucket took 55 s; the reference reader takes 0.13 s.
 */
export function fnvCollisionPackage(): Uint8Array {
  const alphabet = new TextEncoder().encode('abcdefghijklmnopqrstuvwxyz0123456789');
  const [pairs, blockLength] = [10, 6];
  const prefixLength = 65_535 - pairs * blockLength;
  const prefix = new Uint8Array(prefixLength).fill(0x61);
  let state = fnvRun(FNV_OFFSET, prefix);
  const blocks: [Uint8Array, Uint8Array][] = [];
  for (let pair = 0; pair < pairs; pair++) {
    // Random blocks until two take `state` to the same hash (xorshift32, seeded per pair).
    const seen = new Map<number, Uint8Array>();
    let x = (0x9e3779b9 + pair * 7919) >>> 0;
    for (;;) {
      const block = new Uint8Array(blockLength);
      for (let i = 0; i < blockLength; i++) {
        x ^= x << 13;
        x >>>= 0;
        x ^= x >>> 17;
        x ^= x << 5;
        x >>>= 0;
        block[i] = alphabet[x % alphabet.length];
      }
      const hash = fnvRun(state, block);
      const other = seen.get(hash);
      if (other && other.some((byte, i) => byte !== block[i])) {
        blocks.push([other, block]);
        state = hash;
        break;
      }
      seen.set(hash, block);
    }
  }
  const names = Array.from({ length: LIMITS.entries }, (_, index) => {
    const name = new Uint8Array(65_535);
    name.set(prefix);
    for (let pair = 0; pair < pairs; pair++)
      name.set(blocks[pair][(index >> pair) & 1], prefixLength + pair * blockLength);
    return name;
  });
  return directoryOnly(names);
}

/** FNV-1a, as the reader keyed P8's names before E3-17's review, for the test of `fnvCollisionPackage`. */
export const fnv1a = (bytes: Uint8Array) => fnvRun(FNV_OFFSET, bytes);

/**
 * The thermal label, its `document.json` a deflate stream led by `padding` bytes of empty stored blocks (five bytes
 * each, `00 00 00 ff ff`): a valid package whose entry's compressed data is long and inflates to little.
 */
export function paddedDocumentPackage(padding = 20 * 1024 * 1024): Uint8Array {
  const entries = labelEntries();
  const document = entries[1];
  const empty = Uint8Array.of(0, 0, 0, 0xff, 0xff);
  const blocks = new Uint8Array(Math.floor(padding / empty.length) * empty.length);
  for (let at = 0; at < blocks.length; at += empty.length) blocks.set(empty, at);
  entries[1] = { ...document, compressed: concat(blocks, deflate(document.data)) };
  return zip(entries);
}

/**
 * P1's bounds on the central directory: `short`, the thermal label with an end record that gives its five entries a
 * directory one byte shorter than five records of 46 bytes; `long`, zeros and an end record that gives one entry a
 * directory one byte longer than a record of 46 bytes and three fields of 65,535 bytes (196,652 bytes).
 */
export function directoryBoundPackages(): { short: Uint8Array; long: Uint8Array } {
  const endRecord = (total: number, size: number, offset: number) => {
    const end = new Uint8Array(22);
    const view = new DataView(end.buffer);
    view.setUint32(0, 0x06054b50, true);
    view.setUint16(8, total, true);
    view.setUint16(10, total, true);
    view.setUint32(12, size, true);
    view.setUint32(16, offset, true);
    return end;
  };
  const label = zip(labelEntries());
  const at = label.length - 22;
  const short = concat(label.subarray(0, at), endRecord(5, 46 * 5 - 1, at - (46 * 5 - 1)));
  const longSize = 46 + 3 * 0xffff + 1;
  const long = concat(new Uint8Array(longSize), endRecord(1, longSize, 0));
  return { short, long };
}

export { build, metaJson };
