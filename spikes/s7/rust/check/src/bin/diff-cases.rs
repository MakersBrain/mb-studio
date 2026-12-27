// SPDX-License-Identifier: AGPL-3.0-or-later
//! `diff-cases <out-dir> <mutants-per-fixture>`: packages for a differential
//! test of the spike's TypeScript reader against the reference reader of
//! mb-studio-sdk (`tests/package_support/reader.rs`, unchanged). Written by
//! the independent review of the S7 record (pull request 100), with JSON
//! cases added for the fixes that review asked for.
//!
//! Writes `<out-dir>/<name>.mbs` and prints one JSON line per package with
//! the reference reader's result: the contract's built cases (all but the
//! 500 MB package-size case), crafted deflate streams and JSON, and seeded
//! mutants of every committed fixture. `tools/diff-test.mjs` runs the
//! TypeScript reader over the same packages and compares.
#![allow(dead_code)]

#[path = "../../../../../../../mb-studio-sdk/crates/mb-studio-render/tests/package_support/mod.rs"]
mod package_support;

use std::path::Path;

use package_support::fixtures::{self, Parts, sha256_hex};
use package_support::reader::{self, read_package};
use package_support::writer::{deflate, png, Archive, Entry, STORED};

fn crate_dir() -> &'static Path {
    Path::new(concat!(env!("CARGO_MANIFEST_DIR"), "/../../../../../mb-studio-sdk/crates/mb-studio-render"))
}

fn label() -> Parts {
    Parts::load(crate_dir(), "label-thermal")
}
fn label_entries() -> Vec<Entry> {
    label().entries(Some(fixtures::label_thumbnail()))
}
fn declared(name: &str, size: u32, compressed_length: usize) -> Entry {
    let mut entry = Entry::deflated(name, Vec::new());
    entry.compressed = Some(vec![0x5A; compressed_length]);
    entry.declared_size = Some(size);
    entry
}

struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }
    fn below(&mut self, n: usize) -> usize {
        (self.next() % n.max(1) as u64) as usize
    }
}

fn emit(out: &Path, name: &str, bytes: &[u8]) {
    std::fs::write(out.join(format!("{name}.mbs")), bytes).unwrap();
    let line = match read_package(bytes) {
        Ok(package) => serde_json::json!({
            "file": name, "accepted": true,
            "notices": package.notices.iter().map(|n| serde_json::json!({"code": n.code.as_str(), "item": n.item})).collect::<Vec<_>>(),
        }),
        Err(report) => serde_json::json!({"file": name, "accepted": false, "code": report.code.as_str(), "item": report.item}),
    };
    println!("{line}");
}

/// A raw deflate stream: one non-final stored block holding `data`, then
/// `tail` (for example a final block with the reserved type, or nothing).
fn stored_block(data: &[u8], last: bool) -> Vec<u8> {
    let mut out = vec![if last { 1 } else { 0 }];
    let len = data.len() as u16;
    out.extend_from_slice(&len.to_le_bytes());
    out.extend_from_slice(&(!len).to_le_bytes());
    out.extend_from_slice(data);
    out
}

fn random_bytes(rng: &mut Rng, n: usize) -> Vec<u8> {
    (0..n).map(|_| rng.next() as u8).collect()
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let out = Path::new(&args[1]);
    let per_fixture: usize = args[2].parse().unwrap();
    std::fs::create_dir_all(out).unwrap();
    let mut rng = Rng(0x5eed_1234_abcd_0001);

    // The contract's built cases, as tests/package_contract.rs builds them
    // (all but package_size_limit, which is 500 MB of zeros).
    {
        let mut entries = label_entries();
        while entries.len() < reader::MAX_ENTRIES as usize {
            entries.push(Entry::stored(format!("extra/{:04}", entries.len()), Vec::new()));
        }
        emit(out, "built-entry-count-at-limit", &Archive::of(entries.clone()).build());
        entries.push(Entry::stored("extra/last", Vec::new()));
        emit(out, "built-entry-count-over", &Archive::of(entries).build());

        let mut entries = label_entries();
        entries.push(declared(&format!("resources/{}", "a".repeat(64)), reader::MAX_RESOURCE_BYTES as u32 + 1, 16));
        emit(out, "built-resource-size-over", &Archive::of(entries).build());
        let parts = label();
        let big = vec![0x2Eu8; reader::MAX_RESOURCE_BYTES as usize];
        let hash = sha256_hex(&big);
        let mut document: serde_json::Value = serde_json::from_slice(&parts.document).unwrap();
        document["resources"].as_array_mut().unwrap().push(serde_json::json!({
            "sha256": hash, "mediaType": "application/octet-stream", "byteLength": reader::MAX_RESOURCE_BYTES,
        }));
        let mut entries = parts.entries(None);
        entries[1].data = serde_json::to_vec(&document).unwrap();
        entries.push(Entry::stored(format!("resources/{hash}"), big));
        emit(out, "built-resource-size-at-limit", &Archive::of(entries).build());

        let mut entries = label_entries();
        entries[1] = declared("document.json", reader::MAX_DOCUMENT_BYTES as u32 + 1, 16);
        emit(out, "built-document-size-over", &Archive::of(entries).build());

        let entries = label_entries();
        let used: u64 = entries.iter().map(|entry| entry.data.len() as u64).sum();
        let filler = |size: u64| declared("filler.bin", size as u32, size.div_ceil(reader::MAX_RATIO) as usize);
        let mut at = entries.clone();
        at.push(filler(reader::MAX_TOTAL_UNCOMPRESSED - used));
        emit(out, "built-total-at-limit", &Archive::of(at).build());
        let mut over = entries;
        over.push(filler(reader::MAX_TOTAL_UNCOMPRESSED - used + 1));
        emit(out, "built-total-over", &Archive::of(over).build());

        for (name, length) in [("built-meta-at-limit", reader::MAX_META_BYTES as usize), ("built-meta-over", reader::MAX_META_BYTES as usize + 1)] {
            let mut entries = label_entries();
            let mut meta = entries[2].data.clone();
            meta.resize(length, b' ');
            entries[2].data = meta;
            entries[2].method = STORED;
            emit(out, name, &Archive::of(entries).build());
        }
        for (name, length) in [("built-thumbnail-at-limit", reader::MAX_THUMBNAIL_BYTES as usize), ("built-thumbnail-over", reader::MAX_THUMBNAIL_BYTES as usize + 1)] {
            let mut entries = label_entries();
            let mut picture = png(100, 100);
            picture.resize(length, 0);
            entries[3].data = picture;
            emit(out, name, &Archive::of(entries).build());
        }
        let mut entries = label_entries();
        let padded = entries[1].data.len() + fixtures::DEFLATE_PAST_RATIO_PADDING;
        entries[1].data.resize(padded, b' ');
        entries[1].method = STORED;
        emit(out, "built-document-stored-past-ratio", &Archive::of(entries).build());
    }

    // Crafted: document.json inflates one byte past its declared size, then
    // either junk after the final block or an invalid block follows.
    for size in [1_000usize, 40_000] {
        let data = random_bytes(&mut rng, size + 1);
        let mut junk = deflate(&data);
        junk.extend_from_slice(&[0x00, 0x01, 0x02]);
        let mut invalid = stored_block(&data, false);
        invalid.push(0x07); // BFINAL = 1, BTYPE = 11 (reserved)
        let mut exact_then_invalid = stored_block(&data[..size], false);
        exact_then_invalid.push(0x07);
        for (kind, stream) in [("junk", junk), ("invalid", invalid), ("exact-then-invalid", exact_then_invalid)] {
            let mut entries = label_entries();
            let mut entry = Entry::deflated("document.json", data[..size].to_vec());
            entry.compressed = Some(stream);
            entries[1] = entry;
            emit(out, &format!("crafted-overflow-{kind}-{size}"), &Archive::of(entries).build());
        }
    }

    // Crafted: JSON that JSON.parse and serde_json read differently.
    let parts = label();
    let document = String::from_utf8(parts.document.clone()).unwrap();
    let meta = String::from_utf8(parts.meta.clone()).unwrap();
    let with_member = |json: &str, member: &str| {
        let at = json.find('{').unwrap() + 1;
        format!("{}{}{}", &json[..at], member, &json[at..])
    };
    // A lone surrogate, or 1e400, in a member a later duplicate replaces.
    // Nesting: the member sits in the top-level object, so `[` repeated k
    // times nests k + 1 levels.
    for (name, member) in [
        ("crafted-meta-dup-low-surrogate", "\"z\": \"\\udc00\", \"z\": 1,"),
        ("crafted-meta-dup-high-then-letter", "\"z\": \"\\ud800\\u0041\", \"z\": 1,"),
        ("crafted-meta-pair-surrogates", "\"z\": \"\\ud83d\\ude00\","),
        ("crafted-meta-dup-unsafe-integer", "\"z\": 9007199254740993, \"z\": 1,"),
        ("crafted-meta-dup-1e-400", "\"z\": 1e-400, \"z\": 1,"),
        ("crafted-meta-depth-127", &format!("\"z\": {}{},", "[".repeat(126), "]".repeat(126))),
        ("crafted-meta-depth-128", &format!("\"z\": {}{},", "[".repeat(127), "]".repeat(127))),
        ("crafted-meta-dup-lone-surrogate", "\"z\": \"\\ud800\", \"z\": 1,"),
        ("crafted-meta-dup-1e400", "\"z\": 1e400, \"z\": 1,"),
        ("crafted-meta-depth-200", &format!("\"z\": {}{},", "[".repeat(200), "]".repeat(200))),
        ("crafted-meta-depth-30000", &format!("\"z\": {}{},", "[".repeat(30_000), "]".repeat(30_000))),
    ] {
        let mut entries = label_entries();
        entries[2].data = with_member(&meta, member).into_bytes();
        entries[2].method = STORED;
        emit(out, name, &Archive::of(entries).build());
    }
    // The same in document.json, together with a dataBase64 member (P14 runs
    // on the value P13 reads, before validation).
    let mut doc_value: serde_json::Value = serde_json::from_slice(&parts.document).unwrap();
    doc_value["resources"][0]["dataBase64"] = serde_json::Value::Null;
    let doc_b64 = serde_json::to_string_pretty(&doc_value).unwrap();
    for (name, member) in [
        ("crafted-document-dup-lone-surrogate-database64", "\"z\": \"\\ud800\", \"z\": 1,"),
        ("crafted-document-dup-1e400-database64", "\"z\": 1e400, \"z\": 1,"),
        ("crafted-document-depth-200-database64", &format!("\"z\": {}{},", "[".repeat(200), "]".repeat(200))),
        ("crafted-document-depth-127-database64", &format!("\"z\": {}{},", "[".repeat(126), "]".repeat(126))),
        ("crafted-document-depth-128-database64", &format!("\"z\": {}{},", "[".repeat(127), "]".repeat(127))),
    ] {
        let mut entries = label_entries();
        entries[1].data = with_member(&doc_b64, member).into_bytes();
        entries[1].method = STORED;
        emit(out, name, &Archive::of(entries).build());
    }
    let mut entries = label_entries();
    entries[1].data = format!("{}{}", "[".repeat(100_000), "]".repeat(100_000)).into_bytes();
    entries[1].method = STORED;
    emit(out, "crafted-document-depth-100000", &Archive::of(entries).build());
    let _ = document;

    // Mutants of every committed fixture.
    let mut bases = Vec::new();
    for kind in ["valid", "invalid"] {
        let dir = crate_dir().join("fixtures/package").join(kind);
        let mut names: Vec<_> = std::fs::read_dir(&dir).unwrap().map(|e| e.unwrap().path()).collect();
        names.sort();
        for path in names {
            bases.push((path.file_stem().unwrap().to_string_lossy().into_owned(), std::fs::read(&path).unwrap()));
        }
    }
    let boundary: [u32; 10] = [0, 1, 2, 0x7f, 0xff, 0xffff, 0x10000, 0x7fff_ffff, 0xffff_fffe, 0xffff_ffff];
    for (base, bytes) in &bases {
        let sigs: Vec<(usize, u32)> = (0..bytes.len().saturating_sub(3))
            .filter_map(|i| {
                let s = u32::from_le_bytes(bytes[i..i + 4].try_into().unwrap());
                [0x0403_4b50u32, 0x0201_4b50, 0x0605_4b50, 0x0807_4b50].contains(&s).then_some((i, s))
            })
            .collect();
        for m in 0..per_fixture {
            if bytes.is_empty() { break; }
            let mut b = bytes.clone();
            let kind = rng.below(6);
            match kind {
                0 => {
                    for _ in 0..1 + rng.below(3) {
                        let at = rng.below(b.len());
                        b[at] ^= 1 + rng.below(255) as u8;
                    }
                }
                1 | 2 if !sigs.is_empty() => {
                    let (at, sig) = sigs[rng.below(sigs.len())];
                    let fields: &[(usize, usize)] = match sig {
                        0x0403_4b50 => &[(4, 2), (6, 2), (8, 2), (14, 4), (18, 4), (22, 4), (26, 2), (28, 2)],
                        0x0201_4b50 => &[(4, 2), (8, 2), (10, 2), (16, 4), (20, 4), (24, 4), (28, 2), (30, 2), (32, 2), (34, 2), (38, 4), (42, 4)],
                        0x0605_4b50 => &[(4, 2), (6, 2), (8, 2), (10, 2), (12, 4), (16, 4), (20, 2)],
                        _ => &[(4, 4), (8, 4), (12, 4)],
                    };
                    let (offset, width) = fields[rng.below(fields.len())];
                    let p = at + offset;
                    if p + width <= b.len() {
                        let old = if width == 2 { u16::from_le_bytes([b[p], b[p + 1]]) as u32 } else { u32::from_le_bytes(b[p..p + 4].try_into().unwrap()) };
                        let new = match rng.below(3) {
                            0 => boundary[rng.below(boundary.len())],
                            1 => old.wrapping_add(rng.below(9) as u32).wrapping_sub(4),
                            _ => old ^ (1 << rng.below(width * 8)),
                        };
                        if width == 2 { b[p..p + 2].copy_from_slice(&(new as u16).to_le_bytes()); } else { b[p..p + 4].copy_from_slice(&new.to_le_bytes()); }
                    }
                }
                3 => {
                    let at = rng.below(b.len());
                    b.truncate(at);
                }
                4 => {
                    let at = rng.below(b.len() + 1);
                    let count = 1 + rng.below(8);
                    let insert = random_bytes(&mut rng, count);
                    b.splice(at..at, insert);
                }
                _ => {
                    // Overwrite a run inside entry data (deflate streams included).
                    let at = rng.below(b.len());
                    let n = (1 + rng.below(4)).min(b.len() - at);
                    for i in 0..n { b[at + i] = rng.next() as u8; }
                }
            }
            emit(out, &format!("mut-{base}-{m:03}-k{kind}"), &b);
        }
    }
}
