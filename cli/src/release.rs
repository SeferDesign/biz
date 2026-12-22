//! Tells a person at a terminal when a newer release of biz exists. Releases are numbered YYYY.MM.NNN (zero-padded), so
//! the newest one is simply the largest string.
//!
//! This must never get in the way of an offline-first tool, so it asks GitHub at most every six hours, waits two seconds
//! at most, remembers the answer in `release-check.json`, and says nothing when anything goes wrong. It stays quiet for
//! programs (`--json`), for pipes, for builds that are not a release, and when BIZ_NO_UPDATE_CHECK is set.
//!
//! With `biz autoupdate on`, it installs the newer release in the background instead of only mentioning it: a detached
//! `biz update --yes` that takes the prebuilt binary or nothing (it never compiles), started at most every six hours.
//! Only Linux has prebuilt binaries, so on a Mac it just mentions the release.

use std::io::IsTerminal;

use anyhow::Result;
use serde_json::Value;

use crate::api;
use crate::store::{self, Paths};
use crate::update;

const CHECK_EVERY_SECONDS: i64 = 6 * 60 * 60;
const WAIT_SECONDS: u64 = 2;
/// Releases carry binaries for Linux only, and an automatic update never compiles, so elsewhere it only reminds.
pub const HAS_PREBUILT: bool = cfg!(target_os = "linux");

/// True for `YYYY.MM.NNN`: four digits, a month from 01 to 12, and three digits.
pub fn is_release(version: &str) -> bool {
    let parts: Vec<&str> = version.split('.').collect();
    let digits = |part: &str, length: usize| part.len() == length && part.bytes().all(|byte| byte.is_ascii_digit());
    matches!(parts.as_slice(), [year, month, number] if digits(year, 4) && digits(month, 2) && digits(number, 3) && (1..=12).contains(&month.parse::<u8>().unwrap_or(0)))
}

/// Only a release can be out of date: a build from a branch or from source (`dev...`) has no place in the sequence.
pub fn is_newer(current: &str, latest: &str) -> bool {
    is_release(current) && is_release(latest) && latest > current
}

/// The release number in GitHub's "latest release" answer.
pub fn parse_latest(body: &str) -> Option<String> {
    let tag = serde_json::from_str::<Value>(body).ok()?.get("tag_name")?.as_str()?.to_string();
    is_release(&tag).then_some(tag)
}

pub fn message(current: &str, latest: &str) -> String {
    format!("A newer release of biz is available: {latest} (this is {current}). Run `biz update` to install it.")
}

/// The newer release to tell the person about, if any. `fetch` asks for the newest release and is called only when the
/// saved answer is old; a failed lookup keeps the old answer and is not retried until the next interval.
pub fn newer_release(paths: &Paths, current: &str, now: i64, fetch: impl FnOnce() -> Option<String>) -> Result<Option<String>> {
    if !is_release(current) {
        return Ok(None);
    }
    let mut check = store::load_release_check(paths).unwrap_or_default();
    if now - check.checked_at >= CHECK_EVERY_SECONDS || check.checked_at > now {
        check.checked_at = now;
        check.latest = fetch().or(check.latest);
        store::save_release_check(paths, &check)?;
    }
    Ok(check.latest.filter(|latest| is_newer(current, latest)))
}

/// Whether to start an automatic update now: only when it is turned on, and at most every six hours, so a release whose
/// binaries are not attached yet (or an update that failed) is tried again later instead of on every command. Records the
/// attempt when it says yes.
pub fn claim_auto_update(paths: &Paths, now: i64) -> Result<bool> {
    if !store::load_settings(paths).unwrap_or_default().auto_update {
        return Ok(false);
    }
    let mut check = store::load_release_check(paths).unwrap_or_default();
    if now - check.auto_update_at < CHECK_EVERY_SECONDS && check.auto_update_at <= now {
        return Ok(false);
    }
    check.auto_update_at = now;
    store::save_release_check(paths, &check)?;
    Ok(true)
}

/// Whether this run is a person looking at a terminal, who would want to know.
pub fn wanted(json: bool) -> bool {
    !json && std::io::stdout().is_terminal() && std::io::stderr().is_terminal() && std::env::var_os("BIZ_NO_UPDATE_CHECK").is_none()
}

/// Prints the reminder to stderr (after the command's own output) when there is one, or starts the update in the
/// background when automatic updates are on. Never fails and never waits long.
pub fn remind(paths: &Paths, current: &str) {
    let now = chrono::Utc::now().timestamp();
    let url = format!("https://api.github.com/repos/{}/releases/latest", update::repo());
    let Ok(Some(latest)) = newer_release(paths, current, now, || api::get_json_quickly(&url, WAIT_SECONDS).and_then(|body| parse_latest(&body))) else {
        return;
    };
    if HAS_PREBUILT && claim_auto_update(paths, now).unwrap_or(false) && update::start_in_background(paths) {
        eprintln!("\nUpdating biz to {latest} in the background (this is {current}). `biz autoupdate off` turns this off.");
    } else {
        eprintln!("\n{}", message(current, &latest));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::ReleaseCheck;

    /// The reminder `remind` prints when automatic updates are off.
    fn reminder(paths: &Paths, current: &str, now: i64, fetch: impl FnOnce() -> Option<String>) -> Result<Option<String>> {
        Ok(newer_release(paths, current, now, fetch)?.map(|latest| message(current, &latest)))
    }
    use std::cell::Cell;
    use std::path::PathBuf;

    fn paths(name: &str) -> Paths {
        let dir: PathBuf = std::env::temp_dir().join(format!("biz-cli-release-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        Paths { dir }
    }

    #[test]
    fn only_year_month_number_is_a_release() {
        for good in ["2026.12.001", "2027.01.100", "2026.03.999"] {
            assert!(is_release(good), "{good}");
        }
        for bad in ["", "dev", "dev-1a2b3c4", "0.0.0-dev", "2026.12.01", "2026.1.001", "2026.13.001", "2026.00.001", "v2026.12.001", "2026.12.001.1", "2026.12.00a"] {
            assert!(!is_release(bad), "{bad}");
        }
    }

    #[test]
    fn a_later_release_is_newer_and_nothing_else_is() {
        assert!(is_newer("2026.12.001", "2026.12.002"));
        assert!(is_newer("2026.12.009", "2026.12.010"));
        assert!(is_newer("2026.12.999", "2027.01.001"));
        assert!(!is_newer("2026.12.002", "2026.12.002"));
        assert!(!is_newer("2026.12.002", "2026.12.001"));
        // A build from source or a branch is never told it is behind, and nonsense from the network is ignored.
        assert!(!is_newer("dev", "2026.12.001"));
        assert!(!is_newer("dev-1a2b3c4", "2026.12.001"));
        assert!(!is_newer("2026.12.001", "latest"));
    }

    #[test]
    fn the_release_number_is_read_from_githubs_answer() {
        assert_eq!(parse_latest(r#"{"tag_name":"2026.12.003","name":"2026.12.003"}"#).as_deref(), Some("2026.12.003"));
        for bad in ["", "not json", "{}", r#"{"tag_name":null}"#, r#"{"tag_name":"v1.0"}"#, r#"{"message":"Not Found"}"#] {
            assert_eq!(parse_latest(bad), None, "{bad}");
        }
    }

    #[test]
    fn it_asks_only_now_and_then_and_remembers_the_answer() {
        let paths = paths("remembers");
        let asked = Cell::new(0);
        let ask = |answer: Option<&str>| { asked.set(asked.get() + 1); answer.map(String::from) };
        let start = 1_800_000_000;

        // The first run asks, and says so when there is something newer.
        let first = reminder(&paths, "2026.12.001", start, || ask(Some("2026.12.004"))).unwrap().unwrap();
        assert!(first.contains("2026.12.004") && first.contains("2026.12.001") && first.contains("biz update"), "{first}");
        // Within the interval it does not ask again, and still says it.
        let again = reminder(&paths, "2026.12.001", start + 60, || panic!("asked again too soon")).unwrap();
        assert_eq!(again.as_deref(), Some(first.as_str()));
        // After the interval it asks again; a lookup that fails keeps the old answer, and is not retried at once.
        let later = start + CHECK_EVERY_SECONDS;
        assert_eq!(reminder(&paths, "2026.12.001", later, || ask(None)).unwrap().as_deref(), Some(first.as_str()));
        assert_eq!(asked.get(), 2);
        assert!(reminder(&paths, "2026.12.001", later + 60, || panic!("retried a failed lookup too soon")).unwrap().is_some());
        // Once up to date there is nothing to say.
        assert_eq!(reminder(&paths, "2026.12.004", later + 2 * CHECK_EVERY_SECONDS, || ask(Some("2026.12.004"))).unwrap(), None);
        std::fs::remove_dir_all(&paths.dir).unwrap();
    }

    #[test]
    fn a_build_that_is_not_a_release_never_asks() {
        let paths = paths("dev");
        assert_eq!(reminder(&paths, "dev", 1_800_000_000, || panic!("a dev build must not look anything up")).unwrap(), None);
        assert!(!paths.release_check().exists());
    }

    #[test]
    fn a_clock_set_backwards_does_not_hide_a_new_release_for_long() {
        let paths = paths("clock");
        store::save_release_check(&paths, &ReleaseCheck { checked_at: 2_000_000_000, latest: Some("2026.12.002".into()), ..Default::default() }).unwrap();
        let text = reminder(&paths, "2026.12.001", 1_800_000_000, || Some("2026.12.005".into())).unwrap().unwrap();
        assert!(text.contains("2026.12.005"), "{text}");
        std::fs::remove_dir_all(&paths.dir).unwrap();
    }

    #[test]
    fn an_automatic_update_starts_only_when_turned_on_and_then_at_most_every_six_hours() {
        let paths = paths("auto");
        let start = 1_800_000_000;
        // Off unless turned on.
        assert!(!claim_auto_update(&paths, start).unwrap());
        store::save_settings(&paths, &store::Settings { auto_update: true }).unwrap();
        assert!(claim_auto_update(&paths, start).unwrap());
        // Not again within the interval, so a failed or not-yet-possible update is not retried on every command.
        assert!(!claim_auto_update(&paths, start + 60).unwrap());
        assert!(claim_auto_update(&paths, start + CHECK_EVERY_SECONDS).unwrap());
        // A clock set backwards does not block it for long.
        assert!(claim_auto_update(&paths, start).unwrap());
        // The attempt is remembered beside the release check without disturbing it.
        store::save_release_check(&paths, &ReleaseCheck { checked_at: start, latest: Some("2026.12.002".into()), auto_update_at: 0 }).unwrap();
        assert!(claim_auto_update(&paths, start + 1).unwrap());
        assert_eq!(store::load_release_check(&paths).unwrap().latest.as_deref(), Some("2026.12.002"));
        std::fs::remove_dir_all(&paths.dir).unwrap();
    }
}
