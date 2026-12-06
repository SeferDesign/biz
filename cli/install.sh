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
#   BIZ_REF             branch or tag to install                     (default: the latest release)
#   BIZ_GIT_URL         repository to fetch the source from          (default: https://github.com/SeferDesign/biz.git)
#   CARGO_INSTALL_ROOT  where biz is installed, in its bin/ folder   (default: ~/.cargo)
set -euo pipefail

ref="${BIZ_REF:-}"
git_url="${BIZ_GIT_URL:-https://github.com/SeferDesign/biz.git}"
release_pattern='^[0-9]{4}\.(0[1-9]|1[0-2])\.[0-9]{3}$'

need() {
  command -v "$1" >/dev/null 2>&1 || { echo "biz: $1 is required. $2" >&2; exit 1; }
}
need git "Install it from https://git-scm.com."
need cargo "Install Rust from https://rustup.rs, then run this again."

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

# Releases are tagged YYYY.MM.NNN, zero-padded, so the newest one sorts last.
if [[ -z "$ref" ]]; then
  echo "Finding the latest release..."
  ref="$(git ls-remote --tags --refs "$git_url" '[0-9]*.[0-9]*.[0-9]*' | sed 's|.*refs/tags/||' | { grep -E "$release_pattern" || true; } | sort | tail -n 1)"
  if [[ -z "$ref" ]]; then
    echo "No releases found; installing from master."
    ref=master
  fi
fi

echo "Fetching the biz source ($ref)..."
# Only the cli folder, no history: this is a small download.
git clone --quiet --depth 1 --branch "$ref" --filter=blob:none --sparse "$git_url" "$work/repo"
git -C "$work/repo" sparse-checkout set cli

# What `biz --version` prints: the release number for a release, otherwise the commit that was built.
if [[ "$ref" =~ $release_pattern ]]; then
  BIZ_VERSION="$ref"
else
  BIZ_VERSION="dev-$(git -C "$work/repo" rev-parse --short HEAD)"
fi
export BIZ_VERSION

# Cargo prints the package version while it compiles ("Compiling biz-cli v..."). A release number cannot be a Cargo version
# (semver forbids leading zeros), but build metadata can hold it, so the throwaway copy is stamped with 0.0.0+<number>.
# Cargo.toml and Cargo.lock change together, so --locked still holds. Nothing in the repository needs to name a version.
stamp="0.0.0+$BIZ_VERSION"
stamp_file() { # file, sed script
  sed "$2" "$1" > "$1.stamped" && mv "$1.stamped" "$1"
}
stamp_file "$work/repo/cli/Cargo.toml" "s/^version = \"0\.0\.0\"\$/version = \"$stamp\"/"
stamp_file "$work/repo/cli/Cargo.lock" "/^name = \"biz-cli\"\$/{n;s/^version = .*/version = \"$stamp\"/;}"
for file in Cargo.toml Cargo.lock; do
  if ! grep -qFx "version = \"$stamp\"" "$work/repo/cli/$file"; then
    echo "biz: could not stamp the version $stamp on the build ($file); the checkout does not look right." >&2
    exit 1
  fi
done

echo "Building biz $BIZ_VERSION (the first build takes a minute; later ones reuse the cache)..."
export CARGO_TARGET_DIR="${XDG_CACHE_HOME:-$HOME/.cache}/biz-cli/target"
cargo install --path "$work/repo/cli" --locked --force

root="${CARGO_INSTALL_ROOT:-${CARGO_HOME:-$HOME/.cargo}}"
echo
echo "Installed: $("$root/bin/biz" --version)"
case ":$PATH:" in
  *":$root/bin:"*) ;;
  *) echo "Note: $root/bin is not on your PATH, so your shell will not find biz yet." ;;
esac
