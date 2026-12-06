#!/usr/bin/env bash
# Installs or updates the `biz` command line tool by building it from source.
#
# `biz update` downloads this file from the Biz repository and runs it. You can also run it yourself, which is how to
# install on a new computer:
#
#   curl -fsSL https://raw.githubusercontent.com/SeferDesign/biz/master/cli/install.sh | bash
#
# It needs git and Rust (cargo). Everything below is optional:
#
#   BIZ_REF             branch or tag to install                     (default: master)
#   BIZ_GIT_URL         repository to fetch the source from          (default: https://github.com/SeferDesign/biz.git)
#   CARGO_INSTALL_ROOT  where biz is installed, in its bin/ folder   (default: ~/.cargo)
set -euo pipefail

ref="${BIZ_REF:-master}"
git_url="${BIZ_GIT_URL:-https://github.com/SeferDesign/biz.git}"

need() {
  command -v "$1" >/dev/null 2>&1 || { echo "biz: $1 is required. $2" >&2; exit 1; }
}
need git "Install it from https://git-scm.com."
need cargo "Install Rust from https://rustup.rs, then run this again."

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

echo "Fetching the biz source ($ref)..."
# Only the cli folder, no history: this is a small download.
git clone --quiet --depth 1 --branch "$ref" --filter=blob:none --sparse "$git_url" "$work/repo"
git -C "$work/repo" sparse-checkout set cli

echo "Building biz (the first build takes a minute; later ones reuse the cache)..."
export CARGO_TARGET_DIR="${XDG_CACHE_HOME:-$HOME/.cache}/biz-cli/target"
cargo install --path "$work/repo/cli" --locked --force

root="${CARGO_INSTALL_ROOT:-${CARGO_HOME:-$HOME/.cargo}}"
echo
echo "Installed: $("$root/bin/biz" --version)"
case ":$PATH:" in
  *":$root/bin:"*) ;;
  *) echo "Note: $root/bin is not on your PATH, so your shell will not find biz yet." ;;
esac
