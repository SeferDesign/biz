#!/usr/bin/env bash

# Works out the version to stamp on a build, the way cli/install.sh does for `biz`, and leaves xcodebuild arguments in
# VERSION_SETTINGS (an array; empty means "keep the project's dev defaults").
#
# Releases are tagged YYYY.MM.NNN (see docs/operations.md). A checkout that is exactly the newest release reports that number;
# anything else (a branch, uncommitted changes, no tags yet) reports dev-<commit>, like a manual deploy. Apple's own version
# field (MARKETING_VERSION) only takes plain integers, so it gets 2026.12.1; the app shows the exact number from BIZ_VERSION.
# BIZ_VERSION in the environment overrides everything.
release_version_settings() {
  VERSION_SETTINGS=()
  local repo
  repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

  local helper="$HOME/.sdc-update/bin/sdc-update" latest biz_version="${BIZ_VERSION:-}"
  # The version and the newest release are sdc-update's (SeferDesign/app-utils), the same for every app. Without it, a dev build.
  [[ -n "$biz_version" ]] || biz_version="$("$helper" version "$repo" 2>/dev/null)" || biz_version="dev"
  latest="$("$helper" version "$repo" --latest 2>/dev/null)" || latest=""

  VERSION_SETTINGS=("BIZ_VERSION=$biz_version")
  # The newest release, as Apple's version: 2026.12.001 -> 2026.12.1 (never lower than an earlier upload).
  if [[ "$biz_version" =~ ^([0-9]{4})\.([0-9]{2})\.([0-9]{3})$ ]]; then
    VERSION_SETTINGS+=("MARKETING_VERSION=${BASH_REMATCH[1]}.$((10#${BASH_REMATCH[2]})).$((10#${BASH_REMATCH[3]}))")
  elif [[ -n "$latest" && "$latest" =~ ^([0-9]{4})\.([0-9]{2})\.([0-9]{3})$ ]]; then
    VERSION_SETTINGS+=("MARKETING_VERSION=${BASH_REMATCH[1]}.$((10#${BASH_REMATCH[2]})).$((10#${BASH_REMATCH[3]}))")
  fi
  echo "Version: $biz_version (${VERSION_SETTINGS[*]:1})"
}
