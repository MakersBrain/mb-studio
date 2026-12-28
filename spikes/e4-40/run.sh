#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
# Runs run.mjs in the web dev shell with its Chromium (CHROMIUM_PATH, which has EditContext) and Playwright's
# Firefox and WebKit. Build wasm/e40.wasm first (tools/build-wasm.sh) and run `npm ci` in mb-studio.
#   ./run.sh checks [chromium] [firefox] [webkit]
#   ./run.sh bench <runs> [rate...]
#   ./run.sh bench-other <runs> [firefox] [webkit]
#   ./run.sh ax
# E40_PORT (default 4197) is the harness server's port.
here=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
# The inner script is single-quoted on purpose: the dev shell expands it.
# shellcheck disable=SC2016
cd "$here" && exec nix develop --no-write-lock-file "path:$HOME/projects-caddy/nix-dev-shells/web" -c bash -c \
  'export CHROMIUM_PATH="${CHROMIUM_PATH:-$PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH}"; node run.mjs "$@"' run "$@"
