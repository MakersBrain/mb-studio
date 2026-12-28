#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
# Builds the harness's engine (engine/, spike S2's parley module with E4-40's editing data) for wasm32 as S2's
# build-wasm.sh builds its release module: opt-level "z", fat LTO through `cargo rustc --crate-type cdylib`, then
# `wasm-opt -Oz`. Run inside the makersbrain dev shell, Rust 1.98.0 with wasm32-unknown-unknown first on PATH:
#   nix develop --no-write-lock-file "path:$HOME/projects-caddy/nix-dev-shells/makersbrain" -c tools/build-wasm.sh
# Writes wasm/e40.wasm.
set -eu
here=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
cd "$here/engine"
cargo reapi -- rustc --release --locked --target wasm32-unknown-unknown --lib --crate-type cdylib
mkdir -p "$here/wasm"
wasm-opt -Oz --enable-bulk-memory --enable-nontrapping-float-to-int --enable-sign-ext --enable-mutable-globals \
  target/wasm32-unknown-unknown/release/e40_textlayout.wasm -o "$here/wasm/e40.wasm"
ls -l "$here/wasm/e40.wasm"
