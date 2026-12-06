// The version `biz --version` prints. Releases are numbered YYYY.MM.NNN, which Cargo's own `version` field cannot hold
// (semver forbids leading zeros), so cli/install.sh passes the number in BIZ_VERSION instead (and also stamps it on the
// throwaway copy it builds, as 0.0.0+<number>, so Cargo's "Compiling biz-cli v..." line is accurate too).
// A plain `cargo build` or `cargo install --path cli` is not a release and reports "dev".
fn main() {
    println!("cargo:rerun-if-env-changed=BIZ_VERSION");
    let version = std::env::var("BIZ_VERSION").ok().filter(|value| !value.is_empty())
        .unwrap_or_else(|| "dev".to_string());
    println!("cargo:rustc-env=BIZ_VERSION={version}");
}
