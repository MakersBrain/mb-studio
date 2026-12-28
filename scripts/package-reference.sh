#!/usr/bin/env sh
# SPDX-License-Identifier: AGPL-3.0-or-later
# Makes packages/studio-editor/tests/fixtures/package-reference.json again: the result of
# mb-studio-sdk's reference reader for each package of the package reader's differential test
# (story E3-17), with the SDK pin and the packages' SHA-256. Run it after `npm run sdk:pin` moves
# the Studio SDK, or after a change to the packages the test builds: the test fails until then.
#
# It writes the packages to a folder, reads each with the reference reader at the pin
# (crates/mb-studio-render/tests/package_support), and has the test compare the editor's reader
# with those results and record them. The reader is the SDK's own test over a folder,
# tests/package_folder.rs (added for E3-18), run in a copy of the SDK at the pin, in a temporary
# folder. Needs Node and Rust, and mb-studio-sdk beside this repository (or MB_STUDIO_SDK_DIR) with
# the pinned commit fetched. MB_CARGO names the cargo command (default: cargo).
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
mkdir -p "$work/sdk"
git -C "$sdk" archive "$pin" | tar -x -C "$work/sdk"
# The reference reader's line for each .mbs file of the folder $1, on stdout.
read_folder() {
  # shellcheck disable=SC2086 # MB_CARGO may hold a command and its arguments.
  MB_PACKAGE_FOLDER="$1" MB_PACKAGE_RESULTS="$work/results.jsonl" ${MB_CARGO:-cargo} test --release \
    --quiet --locked --manifest-path "$work/sdk/Cargo.toml" -p mb-studio-render --features model \
    --test package_folder >&2
  cat "$work/results.jsonl"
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
