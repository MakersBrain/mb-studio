#!/usr/bin/env sh
# SPDX-License-Identifier: AGPL-3.0-or-later
# Runs tests/browser/engine-worker.spec.ts (story E2-33), tests/browser/format-worker.spec.ts
# (story E5-07), tests/browser/package-reader.spec.ts (story E3-17),
# tests/browser/package-writer.spec.ts (story E3-18) and tests/browser/blob-store.spec.ts (story
# E3-19) in Firefox and WebKit inside the Playwright
# image pinned to the installed Playwright version: the dev shell's Firefox and WebKit builds do
# not speak its protocol. The engine-worker spec's offline and Content-Security-Policy tests serve
# the release build, and the package specs import the editor package's dist, so run
# `npm run build` first. The package and blob-store specs read mb-studio-sdk's fixtures at the
# pinned commit with git. Playwright starts the dev server in the
# container on PLAYWRIGHT_PORT: 4561 by default, since a running Studio may hold 4173. The
# workspace's sibling checkouts (mb-ui, the printer and Studio SDKs) are linked relatively, so the
# parent directory is mounted at its own path.
set -eu
cd "$(dirname "$0")/.."
version=$(node -p "require('@playwright/test/package.json').version")
parent=$(dirname "$PWD")
exec docker run --rm --network host --ipc=host \
  -u "$(id -u):$(id -g)" -e HOME=/tmp -e PLAYWRIGHT_ALL_ENGINES=1 -e PLAYWRIGHT_PORT="${PLAYWRIGHT_PORT:-4561}" \
  -v "$parent:$parent" -w "$PWD" \
  "mcr.microsoft.com/playwright:v${version}-noble" \
  npx playwright test tests/browser/engine-worker.spec.ts tests/browser/format-worker.spec.ts \
  tests/browser/package-reader.spec.ts tests/browser/package-writer.spec.ts \
  tests/browser/blob-store.spec.ts \
  --project firefox --project webkit "$@"
