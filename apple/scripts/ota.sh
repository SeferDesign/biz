#!/usr/bin/env bash
# Sends a new iPhone build over your tailnet, no TestFlight and no cable: scripts/ota.sh [publish|stop|status]
#
#   publish (the default)  Build the iPhone and iPad app signed for development, then hand it to tailflight, which zips it into an
#                          IPA, writes an install page and serves it to your tailnet with `tailscale serve` (HTTPS, tailnet only).
#                          Open the printed address on the iPhone (it needs Tailscale on) and tap Install. OTA_BUILD=0 skips the
#                          build and only serves what is already in build/ota.
#   status                 Show what is being served and the address to open.
#   stop                   Stop serving (the files stay in build/ota).
#
# Serving is tailflight's (https://github.com/SeferDesign/tailflight): install it with pipx, or point TAILFLIGHT at a checkout's
# bin/tailflight. This script is what is Biz's: the build, and the app's name and icon.
#
# Signing is what `make install-iphone` uses: your development team (apple/SeferBiz/LocalSigning.xcconfig) and the Apple account
# signed in to Xcode. The iPhone has to be registered on that account, which a first `make install-iphone` does. The build is
# signed for development, so it installs only on registered devices.
# It stops serving by itself after OTA_MINUTES (default 10; 0 keeps it up), and each send starts the time again.
# OTA_PORT (default 38453; never 443) is the HTTPS port on your tailnet name and OTA_LOCAL_PORT (default 38454) the web server on
# 127.0.0.1 behind it; they differ from the other apps' so each one's page stays its own. The Mac has to be awake and online while
# the phone installs; after a restart, run this again with OTA_BUILD=0 to serve the last build.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APPLE_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
OUT="$APPLE_DIR/build/ota"
PORT="${OTA_PORT:-38453}"
LOCAL_PORT="${OTA_LOCAL_PORT:-38454}"
MINUTES="${OTA_MINUTES:-10}"
action="${1:-publish}"

if [[ $# -gt 1 || ! "$action" =~ ^(publish|stop|status)$ ]]; then
  echo "Usage: $(basename "$0") [publish|stop|status]" >&2
  exit 64
fi

TAILFLIGHT="${TAILFLIGHT:-$(command -v tailflight || true)}"
if [[ -z "$TAILFLIGHT" || ! -x "$TAILFLIGHT" ]]; then
  echo "tailflight is required but not found. Install it with pipx (https://github.com/SeferDesign/tailflight), or set TAILFLIGHT to a checkout's bin/tailflight." >&2
  exit 1
fi
ota() { "$TAILFLIGHT" "$@" --out "$OUT" --port "$PORT" --local-port "$LOCAL_PORT"; }

case "$action" in
  stop) ota stop; exit 0 ;;
  status) ota status; exit 0 ;;
esac

# The app's name, version and build come from the build itself; the icon is the app's own.
publish_args=(--icon "$APPLE_DIR/../web/public/images/biz-dark-square.svg" --minutes "$MINUTES")

if [[ "${OTA_BUILD:-1}" != "0" ]]; then
  source "$SCRIPT_DIR/version.sh"
  source "$SCRIPT_DIR/quiet.sh"
  source "$SCRIPT_DIR/local_signing.sh"
  use_local_signing "$APPLE_DIR"
  release_version_settings
  biz_version="${VERSION_SETTINGS[0]#BIZ_VERSION=}"
  build_number="${BETA_BUILD_NUMBER:-$(date -u +%y%m%d%H%M)}"

  # The same build `make install-iphone` makes (Debug, signed with your development profile, which has your registered devices), in a
  # folder of its own that is kept, so only what changed is compiled again. The build number is a UTC timestamp, so a later send is
  # always the higher one.
  derived="$APPLE_DIR/build/ota-derived"
  run_quiet "Building the iPhone app (build $build_number)" xcodebuild \
    -project "$APPLE_DIR/SeferBiz.xcodeproj" -scheme SeferBiz -configuration Debug \
    -destination "generic/platform=iOS" -derivedDataPath "$derived" \
    -allowProvisioningUpdates -allowProvisioningDeviceRegistration \
    CURRENT_PROJECT_VERSION="$build_number" \
    ${VERSION_SETTINGS[@]+"${VERSION_SETTINGS[@]}"} build

  app="$derived/Build/Products/Debug-iphoneos/Sefer Biz.app"
  [[ -d "$app" ]] || { echo "Built app not found: $app" >&2; exit 1; }
  publish_args+=(--app "$app" --app-version "$biz_version")
fi

ota publish "${publish_args[@]}"
