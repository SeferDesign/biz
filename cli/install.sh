#!/usr/bin/env bash
# Installs or updates the `biz` command line tool. A release is installed as the prebuilt binary the Deploy workflow
# attached to it (no Rust needed); a branch, a release without a binary for this computer, or BIZ_FROM_SOURCE=1 builds
# from source instead. Releases have binaries for Linux only,
# so a Mac always builds from source.
#
# `biz update` downloads this file from the Biz repository and runs it. You can also run it yourself, which is how to
# install on a new computer:
#
#   curl -fsSL https://raw.githubusercontent.com/SeferDesign/biz/master/cli/install.sh | bash
#
# It needs git, plus curl and tar for the prebuilt binary (Linux), or Rust (cargo) to build from source. Everything below is
# optional:
#
#   BIZ_REF             branch or tag to install                     (default: the latest release)
#   BIZ_GIT_URL         repository to fetch from                     (default: https://github.com/SeferDesign/biz.git)
#   BIZ_FROM_SOURCE     set to 1 to build from source even when there is a prebuilt binary
#   BIZ_PREBUILT_ONLY   set to 1 to install the prebuilt binary or nothing, never building from source (automatic updates)
#   CARGO_INSTALL_ROOT  where biz is installed, in its bin/ folder   (default: ~/.cargo)
set -euo pipefail

ref="${BIZ_REF:-}"
git_url="${BIZ_GIT_URL:-https://github.com/SeferDesign/biz.git}"
release_pattern='^[0-9]{4}\.(0[1-9]|1[0-2])\.[0-9]{3}$'
root="${CARGO_INSTALL_ROOT:-${CARGO_HOME:-$HOME/.cargo}}"

need() {
  command -v "$1" >/dev/null 2>&1 || { echo "biz: $1 is required. $2" >&2; exit 1; }
}
need git "Install it from https://git-scm.com."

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

finish() {
  echo
  echo "Installed: $("$root/bin/biz" --version)"
  case ":$PATH:" in
    *":$root/bin:"*) ;;
    *) echo "Note: $root/bin is not on your PATH, so your shell will not find biz yet." ;;
  esac
}

# The Deploy workflow attaches biz-<release>-<target>.tar.gz (holding just `biz`) and a .sha256 file to every release, for
# Linux only: anywhere else this builds from source.
prebuilt_target() {
  case "$(uname -s)-$(uname -m)" in
    Linux-x86_64) echo x86_64-unknown-linux-gnu ;;
    Linux-aarch64 | Linux-arm64) echo aarch64-unknown-linux-gnu ;;
    *) return 1 ;;
  esac
}

# Installs the prebuilt binary of release $ref. Returns 1, leaving the installed biz alone, when anything is missing or
# wrong (no binary for this computer, a failed download or checksum, a binary that will not run), so the caller can build
# from source instead.
install_prebuilt() {
  command -v curl >/dev/null 2>&1 && command -v tar >/dev/null 2>&1 || return 1
  local target name base expected actual
  target="$(prebuilt_target)" || return 1
  name="biz-$ref-$target.tar.gz"
  base="${git_url%.git}/releases/download/$ref"
  echo "Downloading biz $ref for $target..."
  if ! curl -fsSL "$base/$name" -o "$work/$name" || ! curl -fsSL "$base/$name.sha256" -o "$work/$name.sha256"; then
    echo "There is no prebuilt biz $ref for this computer (yet); building it from source instead."
    return 1
  fi
  expected="$(awk '{ print $1 }' "$work/$name.sha256")"
  if command -v sha256sum >/dev/null 2>&1; then
    actual="$(sha256sum "$work/$name" | awk '{ print $1 }')"
  else
    actual="$(shasum -a 256 "$work/$name" | awk '{ print $1 }')"
  fi
  if [[ -z "$expected" || "$expected" != "$actual" ]]; then
    echo "The download of biz $ref did not match its checksum; building it from source instead." >&2
    return 1
  fi
  mkdir -p "$work/unpacked" "$root/bin"
  tar -xzf "$work/$name" -C "$work/unpacked" biz || return 1
  # Written beside the final name and moved into place, so a running biz is replaced and never overwritten half way.
  cp "$work/unpacked/biz" "$root/bin/.biz-new" && chmod 755 "$root/bin/.biz-new" || return 1
  if [[ "$("$root/bin/.biz-new" --version 2>/dev/null)" != "biz $ref" ]]; then
    rm -f "$root/bin/.biz-new"
    echo "The prebuilt biz $ref will not run on this computer; building it from source instead." >&2
    return 1
  fi
  mv -f "$root/bin/.biz-new" "$root/bin/biz"
}

if [[ "$ref" =~ $release_pattern && -z "${BIZ_FROM_SOURCE:-}" ]] && install_prebuilt; then
  finish
  exit 0
fi

if [[ -n "${BIZ_PREBUILT_ONLY:-}" ]]; then
  echo "biz: there is no prebuilt biz $ref for this computer, and BIZ_PREBUILT_ONLY is set, so nothing was installed." >&2
  exit 1
fi

need cargo "Install Rust from https://rustup.rs, then run this again."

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

finish
