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

# sdc-update (SeferDesign/app-utils) does the install itself, so the apps share one way of doing it.
HELPER="$HOME/.sdc-update/bin/sdc-update"
if ! grep -q ' replace ' <<<"$("$HELPER" 2>/dev/null || true)"; then
  echo "Installing needs a current sdc-update: run 'make install TEAM=<team id>' in app-utils." >&2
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
# Asks the installed copy to quit and replaces it; if it stays running, it is left alone. The app used to be called "Sefer Biz":
# that copy is quit and removed too.
"$HELPER" replace "$SOURCE_APP" "$DEST_APP" --also "$DESTINATION_DIR/Sefer Biz.app" --no-open

# The biz command goes with the app (SKIP_CLI=1 leaves it out). The app is installed either way if this cannot build.
if [[ "${SKIP_CLI:-0}" != "1" ]]; then
  bash "$SCRIPT_DIR/install_cli.sh" || echo "The app is installed, but the biz command was not (see above)." >&2
fi
