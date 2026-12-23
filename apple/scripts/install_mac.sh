#!/usr/bin/env bash

# Builds the Release macOS app and installs it into /Applications (or DESTINATION_DIR), then installs the biz command
# from this checkout (see install_cli.sh; SKIP_CLI=1 skips it).

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APPLE_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
source "$SCRIPT_DIR/version.sh"
source "$SCRIPT_DIR/quiet.sh"
source "$SCRIPT_DIR/local_signing.sh"
use_local_signing "$APPLE_DIR"
PROJECT="$APPLE_DIR/SeferBiz.xcodeproj"
DESTINATION_DIR="${DESTINATION_DIR:-/Applications}"

if ! command -v xcodebuild >/dev/null 2>&1; then
  echo "xcodebuild is required but not found in PATH." >&2
  exit 1
fi
if [[ ! -d "$DESTINATION_DIR" ]]; then
  echo "Destination directory does not exist: $DESTINATION_DIR" >&2
  exit 1
fi

release_version_settings

# sdc-update builds what "Update available" asks for from the checkout registered here. A worktree is left out.
helper="$HOME/.sdc-update/bin/sdc-update"
if [[ -x "$helper" && -d "$APPLE_DIR/../.git" ]]; then
  "$helper" register com.seferdesign.biz "$(cd "$APPLE_DIR/.." && pwd)" --make update-mac || true
fi
# Incremental Swift compilation keeps -O but uses every core and only rebuilds what changed. It gives up some cross-file
# inlining, which a local install does not need; the TestFlight and release builds keep whole-module.
SPEED=(SWIFT_COMPILATION_MODE=incremental)
run_quiet "Building Biz (Release)" xcodebuild \
  -project "$PROJECT" \
  -scheme SeferBiz \
  -configuration Release \
  -destination 'generic/platform=macOS' \
  -derivedDataPath "$APPLE_DIR/build/mac-install" \
  -allowProvisioningUpdates \
  "${SPEED[@]}" \
  ${VERSION_SETTINGS[@]+"${VERSION_SETTINGS[@]}"} \
  build

SOURCE_APP="$APPLE_DIR/build/mac-install/Build/Products/Release/Biz.app"
if [[ ! -d "$SOURCE_APP" ]]; then
  echo "Could not find the built app at $SOURCE_APP" >&2
  exit 1
fi

DEST_APP="$DESTINATION_DIR/$(basename "$SOURCE_APP")"
# A running copy keeps the old binary open; ask it to quit (not kill it) before it is replaced. If it stays running, the old copy is left alone.
"$SCRIPT_DIR/quit_mac.sh"
if [[ -w "$DESTINATION_DIR" ]]; then
  rm -rf "$DEST_APP"
  ditto "$SOURCE_APP" "$DEST_APP"
else
  sudo rm -rf "$DEST_APP"
  sudo ditto "$SOURCE_APP" "$DEST_APP"
fi

# The app used to be called "Sefer Biz": take the old copy away so there is only one.
OLD_APP="$DESTINATION_DIR/Sefer Biz.app"
if [[ -d "$OLD_APP" ]]; then
  if [[ -w "$DESTINATION_DIR" ]]; then rm -rf "$OLD_APP"; else sudo rm -rf "$OLD_APP"; fi
fi

echo "Installed: $DEST_APP"

# The biz command goes with the app (SKIP_CLI=1 leaves it out). The app is installed either way if this cannot build.
if [[ "${SKIP_CLI:-0}" != "1" ]]; then
  bash "$SCRIPT_DIR/install_cli.sh" || echo "The app is installed, but the biz command was not (see above)." >&2
fi
