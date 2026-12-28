#!/usr/bin/env sh
# SPDX-License-Identifier: AGPL-3.0-or-later
# Makes packages/studio-editor/tests/fixtures/package-reference.json again: the result of
# mb-studio-sdk's reference reader for each package of the package reader's differential test
# (story E3-17), with the SDK pin and the packages' SHA-256. Run it after `npm run sdk:pin` moves
# the Studio SDK, or after a change to the packages the test builds: the test fails until then.
#
# It writes the packages to a folder, reads each with the reference reader at the pin
# (crates/mb-studio-render/tests/package_support), and has the test compare the editor's reader
# with those results and record them. The reader runs in a copy of the SDK at the pin, in a
# temporary folder: with the SDK's own test over a folder, tests/package_folder.rs (added for
# E3-18), when the pin has it; at an older pin, from a crate of its own beside that copy, which
# goes once the pin has the test. Needs Node and Rust, and mb-studio-sdk beside this repository
# (or MB_STUDIO_SDK_DIR) with the pinned commit fetched. MB_CARGO names the cargo command
# (default: cargo).
#
#   scripts/package-reference.sh            # the differential test's reference results
#   scripts/package-reference.sh <folder>   # the reference reader's result for each .mbs file of
#                                           # <folder>, one JSON line each, on stdout (E3-18)
set -eu
folder=
if [ $# -gt 0 ]; then folder=$(cd "$1" && pwd); fi
cd "$(dirname "$0")/.."
sdk=$(cd "${MB_STUDIO_SDK_DIR:-../mb-studio-sdk}" && pwd)
pin=$(cat .github/studio-sdk-ref)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/sdk" "$work/reader/src"
git -C "$sdk" archive "$pin" | tar -x -C "$work/sdk"
# The SDK's lockfile, so that the reader builds with the crate versions the SDK tests with.
cp "$work/sdk/Cargo.lock" "$work/reader/Cargo.lock"
cat >"$work/reader/Cargo.toml" <<'EOF'
[package]
name = "package-reference"
version = "0.0.0"
edition = "2024"
publish = false

[workspace]

[dependencies]
mb-studio-render = { path = "../sdk/crates/mb-studio-render", default-features = false, features = ["model"] }
crc32fast = "1"
flate2 = "1"
serde_json = "1"
sha2 = "0.10"
EOF
cat >"$work/reader/src/main.rs" <<'EOF'
//! package-reference <folder>: the reference reader's result for each `.mbs` file of the folder,
//! one JSON line each, sorted by name: `{ file, accepted: true, notices: [{ code, item }] }` or
//! `{ file, accepted: false, code, item }`, `file` being the name without `.mbs`.
#![allow(dead_code)]
#[path = "../../sdk/crates/mb-studio-render/tests/package_support/mod.rs"]
mod package_support;

use package_support::reader::read_package;
use serde_json::json;

fn main() {
    let folder = std::env::args().nth(1).expect("package-reference <folder>");
    let mut paths: Vec<_> = std::fs::read_dir(&folder)
        .expect("a readable folder")
        .map(|entry| entry.expect("a readable entry").path())
        .filter(|path| path.extension().is_some_and(|extension| extension == "mbs"))
        .collect();
    paths.sort();
    for path in paths {
        let bytes = std::fs::read(&path).expect("a readable package");
        let file = path.file_stem().expect("a name").to_string_lossy().into_owned();
        let line = match read_package(&bytes) {
            Ok(package) => json!({
                "file": file,
                "accepted": true,
                "notices": package
                    .notices
                    .iter()
                    .map(|notice| json!({ "code": notice.code.as_str(), "item": notice.item }))
                    .collect::<Vec<_>>(),
            }),
            Err(report) => json!({
                "file": file,
                "accepted": false,
                "code": report.code.as_str(),
                "item": report.item,
            }),
        };
        println!("{line}");
    }
}
EOF
# The reference reader's line for each .mbs file of the folder $1, on stdout.
read_folder() {
  if git -C "$sdk" cat-file -e "$pin:crates/mb-studio-render/tests/package_folder.rs" 2>/dev/null; then
    # shellcheck disable=SC2086 # MB_CARGO may hold a command and its arguments.
    MB_PACKAGE_FOLDER="$1" MB_PACKAGE_RESULTS="$work/results.jsonl" ${MB_CARGO:-cargo} test --release \
      --quiet --locked --manifest-path "$work/sdk/Cargo.toml" -p mb-studio-render --features model \
      --test package_folder >&2
    cat "$work/results.jsonl"
  else
    # shellcheck disable=SC2086 # MB_CARGO may hold a command and its arguments.
    ${MB_CARGO:-cargo} run --release --quiet --manifest-path "$work/reader/Cargo.toml" -- "$1"
  fi
}
if [ -n "$folder" ]; then
  read_folder "$folder"
  exit 0
fi
cd packages/studio-editor
MB_PACKAGE_CASES_DIR="$work/cases" npx vitest run tests/package-differential.test.ts
read_folder "$work/cases" >"$work/reference.jsonl"
MB_PACKAGE_REFERENCE="$work/reference.jsonl" npx vitest run tests/package-differential.test.ts
echo "Wrote packages/studio-editor/tests/fixtures/package-reference.json at mb-studio-sdk $pin"
