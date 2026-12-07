#!/usr/bin/env bash

# Archives the Release macOS app and installs it into /Applications (or DESTINATION_DIR), then installs the biz command
# from this checkout (see install_cli.sh; SKIP_CLI=1 skips it).

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APPLE_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
source "$SCRIPT_DIR/version.sh"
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

ARCHIVE_PATH="$APPLE_DIR/build/archives/SeferBiz-$(date +%Y%m%d-%H%M%S).xcarchive"
mkdir -p "$(dirname "$ARCHIVE_PATH")"

release_version_settings
echo "Creating archive at: $ARCHIVE_PATH"
xcodebuild \
  -project "$PROJECT" \
  -scheme SeferBiz \
  -configuration Release \
  -destination 'generic/platform=macOS' \
  -archivePath "$ARCHIVE_PATH" \
  -allowProvisioningUpdates \
  ${VERSION_SETTINGS[@]+"${VERSION_SETTINGS[@]}"} \
  archive

SOURCE_APP="$(find "$ARCHIVE_PATH/Products/Applications" -maxdepth 1 -type d -name '*.app' | head -n 1 || true)"
if [[ -z "$SOURCE_APP" || ! -d "$SOURCE_APP" ]]; then
  echo "Could not find the archived .app in $ARCHIVE_PATH/Products/Applications" >&2
  exit 1
fi

DEST_APP="$DESTINATION_DIR/$(basename "$SOURCE_APP")"
echo "Installing $(basename "$SOURCE_APP") to $DESTINATION_DIR"
if [[ -w "$DESTINATION_DIR" ]]; then
  rm -rf "$DEST_APP"
  ditto "$SOURCE_APP" "$DEST_APP"
else
  sudo rm -rf "$DEST_APP"
  sudo ditto "$SOURCE_APP" "$DEST_APP"
fi

echo "Installed: $DEST_APP"

# The biz command goes with the app (SKIP_CLI=1 leaves it out). The app is installed either way if this cannot build.
if [[ "${SKIP_CLI:-0}" != "1" ]]; then
  echo
  bash "$SCRIPT_DIR/install_cli.sh" || echo "The app is installed, but the biz command was not (see above)." >&2
fi
