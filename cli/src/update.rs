//! `biz update`: download the install script from the Biz repository and run it, which rebuilds biz from source and
//! replaces the installed binary. The script lives in the repo (`cli/install.sh`) so it changes with the code.

use std::io::IsTerminal;
use std::process::Command;

use anyhow::{Context, Result, bail};
use serde_json::json;

use crate::api;
use crate::out::{Out, coded};

const REPO: &str = "SeferDesign/biz";
const DEFAULT_REF: &str = "master";
const MAX_SCRIPT_BYTES: usize = 64 * 1024;

pub struct Options {
    pub yes: bool,
    pub show: bool,
    pub branch: Option<String>,
    pub url: Option<String>,
}

/// Where the install script for a branch or tag lives. The repository is public, so no credentials are needed.
pub fn script_url(repo: &str, reference: &str) -> String {
    format!("https://raw.githubusercontent.com/{repo}/{reference}/cli/install.sh")
}

/// Refuses anything that is not plainly a shell script: an error page, a login page, an empty or oversized file.
pub fn check_script(text: &str) -> Result<()> {
    if text.len() > MAX_SCRIPT_BYTES {
        bail!("that file is {} bytes, far larger than an install script should be", text.len());
    }
    let first_line = text.lines().next().unwrap_or("");
    if !(first_line.starts_with("#!") && first_line.contains("sh")) {
        bail!("that does not look like a shell script (it does not start with #!/usr/bin/env bash)");
    }
    if !text.contains("biz") {
        bail!("that script never mentions biz");
    }
    Ok(())
}

/// The GitHub repository releases and the install script come from (BIZ_REPO overrides it, for testing).
pub fn repo() -> String {
    std::env::var("BIZ_REPO").ok().filter(|repo| !repo.is_empty()).unwrap_or_else(|| REPO.to_string())
}

pub fn run(out: &Out, options: Options) -> Result<()> {
    // Without a branch or tag the install script installs the latest release; the script itself is read from master.
    let requested = options.branch.or_else(|| std::env::var("BIZ_REF").ok()).filter(|branch| !branch.is_empty());
    let reference = requested.clone().unwrap_or_else(|| DEFAULT_REF.to_string());
    let repo = repo();
    let url = options.url.or_else(|| std::env::var("BIZ_UPDATE_URL").ok()).filter(|url| !url.is_empty()).unwrap_or_else(|| script_url(&repo, &reference));

    let script = match api::get_text(&url) {
        Ok((200, text)) => text,
        Ok((404, _)) => return Err(coded("not_found", format!("{url} was not found. Is \"{reference}\" a branch or tag in {repo} that has cli/install.sh?"))),
        Ok((status, _)) => bail!("{url} answered HTTP {status}"),
        Err(error) => return Err(error.context(format!("could not download {url}"))),
    };
    check_script(&script).with_context(|| format!("refusing to run {url}"))?;

    if options.show {
        if out.json {
            out.done("", json!({ "url": url, "reference": reference, "script": script }));
        } else {
            print!("{script}");
        }
        return Ok(());
    }
    out.say(format!("This will download and run the install script from {url} ({} lines).", script.lines().count()));
    let what = requested.as_ref().map_or_else(|| "the latest release".to_string(), |name| format!("{name} (a branch or tag)"));
    out.say(format!("It installs biz from {what}, as the prebuilt release when there is one for this computer and otherwise built with cargo, and replaces the installed copy. Read it first with `biz update --show`."));
    if !options.yes {
        if out.json {
            return Err(coded("invalid_input", "pass --yes to run the install script: --json never asks questions"));
        }
        if !std::io::stdin().is_terminal() {
            bail!("pass --yes to run it without being asked");
        }
        let answer = crate::prompt("Continue? [Y/n]", None)?;
        if matches!(answer.to_lowercase().as_str(), "n" | "no") {
            println!("Not updated.");
            return Ok(());
        }
    }
    let output = run_script(&script, requested.as_deref(), out.json)?;
    out.done("", json!({ "updated": true, "url": url, "reference": requested, "output": output }));
    Ok(())
}

/// Runs the script with bash, from a private temporary file. People share this terminal and see its progress; for
/// programs the output is captured instead, so stdout stays a single JSON object.
fn run_script(script: &str, reference: Option<&str>, capture: bool) -> Result<String> {
    let path = std::env::temp_dir().join(format!("biz-install-{}.sh", std::process::id()));
    write_private(&path, script)?;
    let mut command = Command::new("bash");
    command.arg(&path);
    match reference {
        Some(name) => command.env("BIZ_REF", name),
        // A BIZ_REF in the environment that was empty would otherwise pin the script to nothing.
        None => command.env_remove("BIZ_REF"),
    };
    let result = if capture {
        command.output().map(|output| {
            let text = format!("{}{}", String::from_utf8_lossy(&output.stdout), String::from_utf8_lossy(&output.stderr));
            (output.status, text)
        })
    } else {
        command.status().map(|status| (status, String::new()))
    };
    let _ = std::fs::remove_file(&path);
    let (status, text) = result.context("could not start bash")?;
    if status.success() {
        Ok(text)
    } else {
        let tail: Vec<&str> = text.lines().rev().take(6).collect::<Vec<_>>().into_iter().rev().collect();
        let detail = if tail.is_empty() { String::new() } else { format!(": {}", tail.join(" | ")) };
        Err(coded("update_failed", format!("the install script failed ({status}){detail}. biz was not changed unless it says otherwise above")))
    }
}

/// Starts `biz update --yes` as a detached process, for automatic updates (see `release::remind`). It installs the
/// prebuilt binary or nothing: BIZ_PREBUILT_ONLY stops the install script from compiling in the background. Its output
/// goes nowhere, and it carries on if the terminal closes. Returns whether it started.
pub fn start_in_background(paths: &crate::store::Paths) -> bool {
    use std::process::Stdio;
    let Ok(program) = std::env::current_exe() else { return false };
    let mut command = Command::new(program);
    command
        .args(["update", "--yes"])
        .env("BIZ_HOME", &paths.dir)
        .env("BIZ_PREBUILT_ONLY", "1")
        .env("BIZ_NO_UPDATE_CHECK", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(unix)]
    {
        // Its own process group, so closing the terminal or pressing Ctrl-C does not stop it half way.
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }
    command.spawn().is_ok()
}

fn write_private(path: &std::path::Path, text: &str) -> Result<()> {
    use std::io::Write;
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o700);
    }
    options.open(path).with_context(|| format!("cannot write {}", path.display()))?.write_all(text.as_bytes())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_script_url_points_at_the_raw_file_for_a_branch() {
        assert_eq!(script_url("SeferDesign/biz", "master"), "https://raw.githubusercontent.com/SeferDesign/biz/master/cli/install.sh");
        assert_eq!(script_url("o/r", "feat/x"), "https://raw.githubusercontent.com/o/r/feat/x/cli/install.sh");
    }

    #[test]
    fn only_something_that_looks_like_the_install_script_is_run() {
        assert!(check_script("#!/usr/bin/env bash\nset -e\ncargo install biz-cli\n").is_ok());
        assert!(check_script("#!/bin/bash\necho installing biz\n").is_ok());
        for bad in ["", "404: Not Found", "<!DOCTYPE html><html>sign in</html>", "echo no shebang biz", "#!/usr/bin/env python\nprint('biz')", "#!/usr/bin/env bash\necho hello\n"] {
            assert!(check_script(bad).is_err(), "{bad:?}");
        }
        assert!(check_script(&format!("#!/usr/bin/env bash\n# biz\n{}", "x".repeat(70_000))).unwrap_err().to_string().contains("far larger"));
    }

    #[test]
    fn a_script_runs_and_a_failure_is_reported() {
        run_script("#!/usr/bin/env bash\nexit 0\n", None, false).unwrap();
        // Captured for programs: both streams come back, and a failure names the tail of the output.
        assert_eq!(run_script("#!/usr/bin/env bash\necho hello; echo oops >&2\n", None, true).unwrap(), "hello\noops\n");
        let message = run_script("#!/usr/bin/env bash\necho trouble >&2; exit 3\n", None, true).unwrap_err().to_string();
        assert!(message.contains("install script failed") && message.contains('3') && message.contains("trouble"), "{message}");
        // The install script is told which branch or tag to build only when one was asked for; otherwise it picks the latest release.
        // (Kept in this test: the temporary file is named after the process, so scripts cannot run in parallel tests.)
        let show = "#!/usr/bin/env bash\necho \"ref=${BIZ_REF-unset}\"\n";
        assert_eq!(run_script(show, None, true).unwrap(), "ref=unset\n");
        assert_eq!(run_script(show, Some("2026.12.001"), true).unwrap(), "ref=2026.12.001\n");
        // The temporary file is cleaned up either way.
        assert!(!std::env::temp_dir().join(format!("biz-install-{}.sh", std::process::id())).exists());
    }
}
