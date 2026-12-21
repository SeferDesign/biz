#!/usr/bin/env bash

# Asks a running Biz to quit the way ⌘Q does, and waits for it. Exits 0 when the app is not running or has quit, 1 when it is
# still running, so the caller leaves it alone. Never `pkill` the app to replace it: let it close its windows and save its state.
# WAIT_SECONDS (default 30) is how long to wait.

set -euo pipefail

BUNDLE_ID="${APP_BUNDLE_ID:-com.seferdesign.biz}"
PROCESS_NAME="Biz"
# The app was called "Sefer Biz" before; a copy of that one still running has to be asked to quit too.
OLD_PROCESS_NAME="Sefer Biz"
WAIT_SECONDS="${WAIT_SECONDS:-30}"

running() { pgrep -x "$PROCESS_NAME" >/dev/null 2>&1 || pgrep -x "$OLD_PROCESS_NAME" >/dev/null 2>&1; }

running || exit 0

echo "Asking $PROCESS_NAME to quit…"
osascript -e "tell application id \"$BUNDLE_ID\" to quit" >/dev/null 2>&1 || true

for ((waited = 0; waited < WAIT_SECONDS; waited++)); do
  running || exit 0
  sleep 1
done

echo "$PROCESS_NAME is still running. Not replacing it." >&2
exit 1
