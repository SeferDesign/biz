// The version `biz --version` prints. Releases are numbered YYYY.MM.NNN, which Cargo's own `version` field cannot hold
// (semver forbids leading zeros), so the release workflow and cli/install.sh pass the number in BIZ_VERSION instead.
// A plain `cargo build` gets the Cargo.toml version marked as a development build.
fn main() {
    println!("cargo:rerun-if-env-changed=BIZ_VERSION");
    let version = std::env::var("BIZ_VERSION").ok().filter(|value| !value.is_empty())
        .unwrap_or_else(|| format!("{}-dev", std::env::var("CARGO_PKG_VERSION").expect("cargo sets CARGO_PKG_VERSION")));
    println!("cargo:rustc-env=BIZ_VERSION={version}");
}
