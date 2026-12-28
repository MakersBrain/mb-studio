<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# E4-40 text input harness

The harness behind `docs/spikes/e4-40-text-input.md`. It lives on the branch
`spike/e4-40-text-input` of mb-studio, which is kept and never merged, as
`spike/e2-41-harness` is: mb-studio has no folder for spikes, and the E4 test
level "perf" keeps timings out of the required browser suite.

It is an editor on a text frame that the engine draws: the frame is laid out
by spike S2's parley module and drawn as S2's piece-mode SVG (one `<text>`
per run on a line), the caret, the selection and the composition underline
are drawn from the engine's clusters, and the keyboard, IMEs and screen
readers talk to an input proxy: `EditContext` where the browser has it, else
a hidden `textarea` kept under the caret.

## Files

- `engine/`: spike S2's module (mb-printer-sdk `spike/s2-text-layout`,
  `3398782`, `spikes/s2/textlayout/`), copied in its first commit, with the
  parley engine only and S2's `Cargo.lock` (parley 0.14.0 from crates.io, not
  the MakersBrain fork E4 pins; the fork differs for soft hyphens). The second
  commit adds what an editor needs: every line's box and every cluster's x,
  advance and flags in UTF-16 offsets (`EditLine`, `EditCluster`,
  `e40_layout`), and E4-10's shrink-to-fit search on wrapped text
  (`shrinkWrap`, at most 11 layouts) or a layout at a fixed scale
  (`fixedScale`, the typing fallback). `tests/edit.rs` checks the clusters
  against the glyphs and the search.
- `web/engine.js`: S2's loader and piece-mode drawing, copied, with
  `layoutEdit`. `web/editor.js` and `web/index.html`: the editor and both
  proxies.
- `data/frames.json`: S2's keystroke frame (`body`, 661 characters, justified,
  four runs), the same text in a 110 x 45 mm shrink-to-fit frame that wraps
  (`body-shrink`), S2's label `label-0` (shrink-to-fit on one line, as today's
  canvas shrinks), and S2's 13 stress frames.
- `server.mjs`: serves `web/`, `wasm/`, `data/` and the editor's DejaVu Sans
  faces, on port 4197 (`E40_PORT`), on 127.0.0.1 or, with `E40_HOST=0.0.0.0`,
  on the LAN.
- `run.mjs` (through `run.sh`): `checks`, `bench`, `bench-other`,
  `edit-cost`, `bench-cdp` and `ax`, described at its top. `phone-run.sh`:
  the phone gate.
- `results/`: every run the record cites.

## Setup

In the worktree, with mb-studio's dependencies installed (`npm ci` in the
`web` dev shell):

```sh
S=path:$HOME/projects-caddy/nix-dev-shells
# Rust 1.98.0 with wasm32-unknown-unknown first on PATH inside the shell, as the SDKs build.
nix develop --no-write-lock-file "$S/makersbrain" -c tools/build-wasm.sh
nix develop --no-write-lock-file "$S/makersbrain" -c bash -c 'cd engine && cargo reapi -- test --release --locked'
```

## Runs

```sh
./run.sh checks chromium firefox webkit
./run.sh bench 5 1 4 6
./run.sh bench-other 3 firefox webkit
./run.sh edit-cost 1 4
./run.sh ax
```

`E40_PROXIES` and `E40_FRAMES` choose the bench's proxies and frames
(`E40_FRAMES=long` for the long story). Chromium is the `web` shell's (`PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`, Chromium
156), which has `EditContext`. The shell's Firefox and WebKit builds are
Playwright 1.59's, older than mb-studio's Playwright 1.62.1, whose protocol
they do not speak; give run.mjs a playwright-core 1.59 for them:
`E40_PLAYWRIGHT_CORE=<store path of playwright-core-1.59.1> ./run.sh checks firefox webkit`
(the store path the shell's `playwright-browsers` was built with).

## Owner steps

Serve the harness from the workstation:

- **Over adb** (Android, a secure context, nothing on the LAN):
  `adb reverse tcp:4197 tcp:4197`, then start the server in the `web` shell
  (`node server.mjs`) and open `http://localhost:4197/web/index.html` on the
  phone.
- **On the LAN** (iPad, iPhone, or a phone without adb):
  `E40_HOST=0.0.0.0 node server.mjs` in the `web` shell prints
  `http://<address>:4197/web/index.html`; the workstation's firewall must
  let port 4197 in.

The header shows the proxy in use. `?proxy=textarea` forces the textarea,
`?frame=label-0` or `?frame=body-shrink&fit=fallback` choose a frame,
`?autocorrect=0` turns autocorrect, capitalisation and spelling off on the
textarea, `?log=1` shows the events as they arrive, and **Report** puts the
last 300 events, the text and the browser into a box to copy. The record
lists the rows to fill in and what each step checks.

The phone's keystroke cost with the proxy (the gate):

```sh
ADB_DEVICE=<host:port> nix develop --no-write-lock-file "$S/android" -c ./phone-run.sh
```

It types through CDP's key events into the proxy, at 1x on the phone's own
screen, three runs of five per frame and proxy, and writes
`results/bench-phone-run-<n>.json` and `results/phone-runs.txt`.
