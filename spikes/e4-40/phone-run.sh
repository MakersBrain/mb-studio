#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# E4-40 phone gate: the keystroke bench (run.mjs bench-cdp) on an Android phone's Chrome over adb, typed through the
# input proxy (EditContext with its hidden copy where Chrome has it, then the hidden textarea), RUNS times, at each
# CPU throttling rate in RATES (default 1x, at the phone's own screen size, as E4-36 asks), with a pause between runs,
# logging the device, the Chrome version, the battery level and the temperature. Each run types CDP key events into
# the four frames, then, as Gboard sends Latin words, composition updates into two (E40_INPUT=compose). As spike S2's
# phone-run.sh, with the harness's port.
#   ADB_DEVICE=<host:port> nix develop --no-write-lock-file "path:$HOME/projects-caddy/nix-dev-shells/android" -c ./phone-run.sh
# Build wasm/e40.wasm first (tools/build-wasm.sh) and run `npm ci` in mb-studio. Wireless debugging must be on, the
# phone unlocked and Chrome allowed to run in front. The script sets the screen timeout to 30 minutes for the run and
# puts the old value back, then removes its adb forwards.
# Writes results/bench-phone-<prefix>-<run>.json, results/bench-phone-<prefix>-<run>-compose.json and
# results/phone-runs.txt.
set -u
cd "$(dirname "$0")" || exit 1
D=${ADB_DEVICE:?set ADB_DEVICE to the phone adb device}
PORT=${E40_PORT:-4197}
adb -s "$D" forward tcp:9222 localabstract:chrome_devtools_remote
adb -s "$D" reverse "tcp:$PORT" "tcp:$PORT"
old=$(adb -s "$D" shell settings get system screen_off_timeout | tr -d '\r')
adb -s "$D" shell settings put system screen_off_timeout 1800000
adb -s "$D" shell am start -n com.android.chrome/com.google.android.apps.chrome.Main -d about:blank >/dev/null
sleep 5
temp() { adb -s "$D" shell dumpsys battery | tr -d '\r' | awk -F': ' '/temperature/{print $2/10 " C"} /^ *level:/{print "battery " $2 "%"}' | paste -sd' '; }
model=$(adb -s "$D" shell getprop ro.product.model | tr -d '\r')
chrome=$(adb -s "$D" shell dumpsys package com.android.chrome | tr -d '\r' | awk -F= '/versionName/{print $2; exit}')
mkdir -p results
log=results/phone-runs.txt
echo "== $(date +%F) device $model, Chrome $chrome" | tee -a "$log"
for run in ${RUNS:-1 2 3}; do
  echo "== run $run start $(date +%T) $(temp)" | tee -a "$log"
  # RATES is a list of rates, split on purpose.
  # shellcheck disable=SC2086
  E40_CDP=http://127.0.0.1:9222 E40_PORT=$PORT E40_TAG=${E40_TAG_PREFIX:-run}-$run \
    nix develop --no-write-lock-file "path:$HOME/projects-caddy/nix-dev-shells/web" -c node run.mjs bench-cdp "${RUNS_PER:-5}" ${RATES:-1} \
    > "phone-run-$run.log" 2>&1
  echo "   keys exit $? $(date +%T) $(temp)" | tee -a "$log"
  # shellcheck disable=SC2086
  E40_CDP=http://127.0.0.1:9222 E40_PORT=$PORT E40_TAG=${E40_TAG_PREFIX:-run}-$run-compose E40_INPUT=compose \
    E40_FRAMES=body,body-shrink:fallback \
    nix develop --no-write-lock-file "path:$HOME/projects-caddy/nix-dev-shells/web" -c node run.mjs bench-cdp "${RUNS_PER:-5}" ${RATES:-1} \
    >> "phone-run-$run.log" 2>&1
  echo "   compose exit $? end $(date +%T) $(temp)" | tee -a "$log"
  grep -E "^x" "phone-run-$run.log" | tee -a "$log"
  rm -f "phone-run-$run.log"
  sleep "${PAUSE:-45}"
done
adb -s "$D" shell settings put system screen_off_timeout "$old"
adb -s "$D" forward --remove tcp:9222
adb -s "$D" reverse --remove "tcp:$PORT"
