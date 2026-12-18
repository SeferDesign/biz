#!/usr/bin/env bash

# Builds the Debug app for the Mac (`make build-mac`, and `make run` after it). Signed with your team when SeferBiz/LocalSigning.xcconfig
# has one (so the Keychain keeps the sign-in between builds), else unsigned.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APPLE_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
source "$SCRIPT_DIR/local_signing.sh"
use_local_signing "$APPLE_DIR"

SIGNING=(CODE_SIGNING_ALLOWED=NO)
if has_signing_team "$APPLE_DIR"; then
  SIGNING=(-allowProvisioningUpdates)
else
  echo "No DEVELOPMENT_TEAM in SeferBiz/LocalSigning.xcconfig: this build is unsigned, so it cannot use the Keychain and sign-in fails." >&2
fi

cd "$APPLE_DIR"
xcodebuild -project SeferBiz.xcodeproj -scheme SeferBiz -configuration Debug \
  -destination 'platform=macOS' -derivedDataPath build/macos "${SIGNING[@]}" build
