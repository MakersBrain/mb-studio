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
  `layoutEdit`. `web/editor.js` and `web/index.html`: the editor, both
  proxies, and the EditContext's hidden copy for screen readers
  (`?host=separate&mirror=1`, edited with `replaceData` with `&copy=data`,
  its DOM selection set after the paint with `&copy=late`).
- `data/frames.json`: S2's keystroke frame (`body`, 661 characters, justified,
  four runs), the same text in a 110 x 45 mm shrink-to-fit frame that wraps
  (`body-shrink`), S2's label `label-0` (shrink-to-fit on one line, as today's
  canvas shrinks), `body` eight times as eight paragraphs (`long`), and S2's
  13 stress frames.
- `server.mjs`: serves `web/`, `wasm/`, `data/` and the editor's DejaVu Sans
  faces, on port 4197 (`E40_PORT`), on 127.0.0.1 or, with `E40_HOST=0.0.0.0`,
  on the LAN.
- `run.mjs` (through `run.sh`): `checks`, `bench`, `bench-other`,
  `edit-cost`, `bench-cdp` and `ax`, described at its top. `phone-run.sh`:
  the phone gate.
- `results/`: every run the record cites.

## Setup

Every command runs in a dev shell; `S` names the shared profiles:

```sh
S=path:$HOME/projects-caddy/nix-dev-shells
```

Check out the branch (origin's `spike/e4-40-text-input`) in an mb-studio
checkout that sits beside mb-printer-sdk, mb-studio-sdk and mb-ui, as
mb-studio's own does (`npm ci` installs the SDK packages from there), then,
from the checkout's root:

```sh
nix develop --no-write-lock-file "$S/web" -c npm ci
cd spikes/e4-40
nix develop --no-write-lock-file "$S/makersbrain" -c tools/build-wasm.sh
nix develop --no-write-lock-file "$S/makersbrain" -c bash -c 'cd engine && cargo reapi -- test --release --locked'
```

The makersbrain shell's own Rust (1.99.1 when this was written) builds the
module and passes its tests, to 1,147,546 bytes. The results were built with
Rust 1.98.0, the SDKs' toolchain, to 1,141,850 bytes: for that, put a Rust
1.98.0 with the `wasm32-unknown-unknown` target first on `PATH` inside the
shell before `tools/build-wasm.sh`.

## Runs

From `spikes/e4-40`; `run.sh` enters the `web` shell itself:

```sh
./run.sh checks chromium firefox webkit
./run.sh bench 5 1 4 6
./run.sh bench-other 3 firefox webkit
./run.sh edit-cost 1 4
./run.sh ax
```

`E40_PROXIES` and `E40_FRAMES` choose the bench's proxies and frames
(`E40_FRAMES=long` for the long story), `E40_ORDER=paired` takes each run
through every proxy in turn, so that a change in the machine's load falls on
all of them alike, and `E40_INPUT=compose` types each word as composition
updates, as Gboard sends Latin words. The record's paired set:

```sh
P=editcontext,editcontext-a11y,editcontext-a11y-late,textarea
E40_ORDER=paired E40_TAG=paired E40_PROXIES=$P ./run.sh bench 5 1 4 6
E40_ORDER=paired E40_TAG=paired-long E40_FRAMES=body,long \
  E40_PROXIES=editcontext,editcontext-a11y,editcontext-a11y-data,editcontext-a11y-late,textarea ./run.sh bench 5 1 4
E40_ORDER=paired E40_TAG=paired-compose E40_INPUT=compose E40_FRAMES=body,body-shrink:fallback \
  E40_PROXIES=$P ./run.sh bench 5 1 4
```

Chromium is the `web` shell's (`PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`, Chromium
156), which has `EditContext`. The shell's Firefox and WebKit builds are
Playwright 1.59's, older than mb-studio's Playwright 1.62.1, whose protocol
they do not speak; give run.mjs the playwright-core 1.59.1 they were built
with:

```sh
E40_PLAYWRIGHT_CORE=$(ls -d /nix/store/*-playwright-core-1.59.1 | head -n 1) ./run.sh checks firefox webkit
```

## Owner steps

The record's "Not measured, and who runs it" lists the rows and what each
checks. Serve the harness from `spikes/e4-40` on the workstation:

- **Over adb** (Android: a secure context, nothing on the LAN), with the
  phone connected over wireless debugging:

  ```sh
  nix develop --no-write-lock-file "$S/android" -c adb -s <host:port> reverse tcp:4197 tcp:4197
  nix develop --no-write-lock-file "$S/web" -c node server.mjs
  ```

  and open
  `http://localhost:4197/web/index.html?frame=body&host=separate&mirror=1&copy=late`
  on the phone: EditContext with its hidden copy, as the product would have
  it, where Chrome has EditContext.
- **On the LAN** (iPad, iPhone, or a phone without adb):

  ```sh
  E40_HOST=0.0.0.0 nix develop --no-write-lock-file "$S/web" -c node server.mjs
  ```

  prints `http://<address>:4197/web/index.html`; the workstation's firewall
  must let port 4197 in.

The header shows the proxy in use. `?proxy=textarea` forces the textarea,
`?frame=label-0` or `?frame=body-shrink&fit=fallback` choose a frame,
`?autocorrect=0` turns autocorrect, capitalisation and spelling off on
either proxy, `?log=1` shows the events as they arrive, and **Report** puts
the last 300 events, the text and the browser into a box to copy.

The phone's keystroke cost with the proxy (the gate), after the setup above
and with the phone unlocked:

```sh
ADB_DEVICE=<host:port> nix develop --no-write-lock-file "$S/android" -c ./phone-run.sh
```

It sets up the adb forwards itself and, per run, types CDP key events into
the four frames, then composition updates (`E40_INPUT=compose`) into `body`
and the shrink-to-fit fallback, through EditContext with its hidden copy
(its DOM selection set after the paint, then at once) where Chrome has it
and the textarea, at 1x on the phone's own screen; three runs of five per
frame and proxy, 45 s apart. It writes `results/bench-phone-run-<n>.json`,
`results/bench-phone-run-<n>-compose.json` and `results/phone-runs.txt`.
CDP's composition updates come without the key event Gboard sends with
each, so those samples have no dispatch share.
