#!/usr/bin/env bash

# Installs the `biz` command line tool from this checkout, stamped with the same version as the app (see version.sh), so
# `biz --version` and the app's Settings agree. `make install-mac` runs this after installing the app.
#
#   CARGO_INSTALL_ROOT  where biz is installed, in its bin/ folder   (default: ~/.cargo)
#
# To install the latest release instead of this checkout, use cli/install.sh (or `biz update`).

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"

if ! command -v cargo >/dev/null 2>&1; then
  echo "The biz command needs Rust to build. Install it from https://rustup.rs, then run 'make install-cli'." >&2
  exit 1
fi

source "$SCRIPT_DIR/version.sh"
source "$SCRIPT_DIR/quiet.sh"
release_version_settings
export "${VERSION_SETTINGS[0]}"

run_quiet "Building biz ${BIZ_VERSION} (the first build takes a minute)" cargo install --path "$REPO_ROOT/cli" --locked --force

root="${CARGO_INSTALL_ROOT:-${CARGO_HOME:-$HOME/.cargo}}"
echo "Installed: $("$root/bin/biz" --version) in $root/bin"
case ":$PATH:" in
  *":$root/bin:"*) ;;
  *) echo "Note: $root/bin is not on your PATH, so your shell will not find biz yet." ;;
esac
