//! biz: offline-first time tracking for Biz.
//!
//! Time lives in a readable CSV on this computer (`biz path` shows where). Every command except `login` and `sync` works
//! without a network; `biz sync` exchanges changes with the server whenever you like.

mod api;
mod duration;
mod model;
mod oauth;
mod out;
mod release;
mod store;
mod sync;
mod update;

use std::collections::{BTreeMap, BTreeSet};
use std::io::{BufRead, IsTerminal, Write};
use std::process::{Command, Stdio};
use std::time::Duration;

use anyhow::{Context, Result, anyhow, bail};
use chrono::{DateTime, Datelike, Duration as Span, Local, NaiveDate, SecondsFormat, Utc};
use clap::{Args, Parser, Subcommand};
use serde_json::{Value, json};

use api::Api;
use duration::{clock12, format_duration, format_hours, format_total_hours, parse_date, parse_duration, parse_time};
use model::{Client, Entry, Timer};
use out::Out;
use store::{Config, Paths};

/// The release this build belongs to (YYYY.MM.NNN), `dev-<commit>` for a build of a branch, or `dev` for one made by hand.
const VERSION: &str = env!("BIZ_VERSION");

#[derive(Parser)]
#[command(name = "biz", version = VERSION, about = "Offline-first time tracking for Biz", arg_required_else_help = true)]
struct Cli {
    /// Print one JSON object instead of text, for other programs (it never asks questions)
    #[arg(long, global = true)]
    json: bool,
    #[command(subcommand)]
    command: Cmd,
}

#[derive(Subcommand)]
enum Cmd {
    /// Sign in on this computer, through your browser or with a code
    Login(LoginArgs),
    /// Forget the saved login (your time entries stay)
    Logout,
    /// Show who is signed in and whether the server accepts the saved key
    Whoami,
    /// Show the timer, unsynced changes, and the last sync
    Status,
    /// Log time, for example: biz log acme 1h30m "Homepage wireframes"
    #[command(alias = "add")]
    Log(LogArgs),
    /// Start a timer for a client
    Start(StartArgs),
    /// Stop the timer and log the time
    Stop(StopArgs),
    /// Show the running timer
    Timer,
    /// List logged time (the last 7 days by default)
    #[command(alias = "ls")]
    List(ListArgs),
    /// Totals per client: open and archived, billable and unbillable
    #[command(alias = "s")]
    Summary,
    /// List clients
    Clients(ClientsArgs),
    /// Change an entry
    Edit(EditArgs),
    /// Delete an entry
    #[command(alias = "rm")]
    Remove(RemoveArgs),
    /// Send your changes to the server and fetch everyone else's
    Sync(SyncArgs),
    /// Turn automatic syncing after each write on or off
    Autosync(AutosyncArgs),
    /// Update biz itself from the Biz repository
    Update(UpdateArgs),
    /// Turn automatic updates (installing a newer release in the background) on or off
    Autoupdate(AutosyncArgs),
    /// Print where Biz keeps its files
    Path,
    /// Open the time CSV in your editor
    Open,
}

#[derive(Args)]
struct LoginArgs {
    /// The API address, such as https://api.biz.localhost (BIZ_API_URL also works)
    #[arg(long)]
    url: Option<String>,
    /// Your email, for --password (BIZ_EMAIL also works)
    #[arg(long)]
    email: Option<String>,
    /// A two-factor code, if you use one (only with --password)
    #[arg(long)]
    otp: Option<String>,
    /// Sign in with a code you enter on any device, for a terminal that cannot open a browser (chosen for you over SSH)
    #[arg(long, conflicts_with = "password")]
    device: bool,
    /// Sign in with your email and password and save an API key, for scripts (BIZ_PASSWORD does this too)
    #[arg(long)]
    password: bool,
}

#[derive(Args)]
struct LogArgs {
    /// Client name (part of it is enough) or id
    client: String,
    /// How long: 90, 1.5h, 1h30m, 30m, or 1:30
    duration: String,
    /// What you did
    description: Vec<String>,
    /// The day: YYYY-MM-DD, today, or yesterday (default today)
    #[arg(short, long)]
    date: Option<String>,
    /// Time of day, such as 14:05 or 2:05pm (default now)
    #[arg(short, long)]
    time: Option<String>,
    /// Bill this time even if the client's time is usually unbillable
    #[arg(long, conflicts_with = "unbillable")]
    billable: bool,
    /// Do not bill this time
    #[arg(long)]
    unbillable: bool,
}

#[derive(Args)]
struct StartArgs {
    /// Client name (part of it is enough) or id
    client: String,
    /// What you are doing
    description: Vec<String>,
    #[arg(long, conflicts_with = "unbillable")]
    billable: bool,
    #[arg(long)]
    unbillable: bool,
}

#[derive(Args)]
struct StopArgs {
    /// Log this long instead of the elapsed time (for a timer left running)
    #[arg(long)]
    duration: Option<String>,
    /// Throw the timer away without logging anything
    #[arg(long, conflicts_with = "duration")]
    discard: bool,
}

#[derive(Args)]
struct ListArgs {
    /// Only today
    #[arg(long)]
    today: bool,
    /// The last 7 days (the default)
    #[arg(long)]
    week: bool,
    /// This calendar month
    #[arg(long)]
    month: bool,
    /// Everything
    #[arg(long)]
    all: bool,
    /// Only this client
    #[arg(short, long)]
    client: Option<String>,
    /// Only open time (not yet archived on an invoice)
    #[arg(long, conflicts_with = "archived")]
    open: bool,
    /// Only archived time
    #[arg(long)]
    archived: bool,
    /// Only billable time
    #[arg(long, conflicts_with = "unbillable")]
    billable: bool,
    /// Only unbillable time
    #[arg(long)]
    unbillable: bool,
    /// Show only the most recent N entries
    #[arg(short = 'n', long)]
    limit: Option<usize>,
}

#[derive(Args)]
struct SyncArgs {
    /// Used by the automatic sync that follows a write: quiet, and does nothing when there is nothing to send
    #[arg(long, hide = true)]
    background: bool,
}

#[derive(Args)]
struct UpdateArgs {
    /// Do not ask before running the install script
    #[arg(short, long)]
    yes: bool,
    /// Print the install script and stop, so you can read it first
    #[arg(long, conflicts_with = "yes")]
    show: bool,
    /// Install this branch or tag instead of the latest release (BIZ_REF also works)
    #[arg(long)]
    branch: Option<String>,
    /// Download the script from here instead of GitHub (for testing)
    #[arg(long, hide = true)]
    url: Option<String>,
}

#[derive(Args)]
struct AutosyncArgs {
    /// "on" or "off"; leave out to see the current setting
    #[arg(value_parser = ["on", "off"])]
    setting: Option<String>,
}

#[derive(Args)]
struct ClientsArgs {
    /// Fetch the list from the server first
    #[arg(long)]
    refresh: bool,
}

#[derive(Args)]
struct EditArgs {
    /// The entry's id, as shown by `biz list` (the first few characters are enough)
    id: String,
    #[arg(long)]
    duration: Option<String>,
    #[arg(long)]
    description: Option<String>,
    #[arg(long)]
    client: Option<String>,
    #[arg(short, long)]
    date: Option<String>,
    #[arg(short, long)]
    time: Option<String>,
    #[arg(long, conflicts_with = "unbillable")]
    billable: bool,
    #[arg(long)]
    unbillable: bool,
}

#[derive(Args)]
struct RemoveArgs {
    /// The entry's id, as shown by `biz list`
    id: String,
    /// Do not ask first
    #[arg(short, long)]
    yes: bool,
}

fn main() {
    // A mistyped command line is reported as JSON too when --json was asked for, so a program never has to parse usage text.
    let json_requested = std::env::args().any(|argument| argument == "--json");
    let cli = match Cli::try_parse() {
        Ok(cli) => cli,
        Err(error) if json_requested && error.use_stderr() => {
            println!("{}", out::usage_failure(&error.to_string()));
            std::process::exit(2);
        }
        Err(error) => error.exit(),
    };
    let out = Out { json: cli.json };
    // Updating and the background sync have no use for a reminder.
    let remind = release::wanted(cli.json) && !matches!(cli.command, Cmd::Update(_) | Cmd::Autosync(_) | Cmd::Autoupdate(_));
    if let Err(error) = run(cli, &out) {
        if out.json {
            println!("{}", out::failure(&error));
        } else {
            eprintln!("biz: {error:#}");
        }
        std::process::exit(1);
    }
    if remind && let Ok(paths) = Paths::discover() {
        release::remind(&paths, VERSION);
    }
}

fn run(cli: Cli, out: &Out) -> Result<()> {
    let paths = Paths::discover()?;
    match cli.command {
        Cmd::Login(args) => return login(&paths, out, args),
        // Updating has to work even when something else is broken, so it needs no saved login.
        Cmd::Update(args) => return update::run(out, update::Options { yes: args.yes, show: args.show, branch: args.branch, url: args.url }),
        Cmd::Autoupdate(args) => return autoupdate(&paths, out, args),
        _ => {}
    }
    // Everything else needs a saved login, even the commands that never touch the network.
    let config = store::load_config(&paths)?.ok_or_else(|| out::coded("not_signed_in", "you are not signed in. Run `biz login` first"))?;
    match cli.command {
        Cmd::Login(_) | Cmd::Update(_) | Cmd::Autoupdate(_) => unreachable!(),
        Cmd::Logout => logout(&paths, out, &config),
        Cmd::Whoami => whoami(&paths, out, &config),
        Cmd::Status => status(&paths, out, &config),
        Cmd::Log(args) => log_time(&paths, out, &config, args),
        Cmd::Start(args) => start_timer(&paths, out, args),
        Cmd::Stop(args) => stop_timer(&paths, out, &config, args),
        Cmd::Timer => show_timer(&paths, out),
        Cmd::List(args) => list(&paths, out, args),
        Cmd::Summary => summary(&paths, out),
        Cmd::Clients(args) => clients(&paths, out, &config, args),
        Cmd::Edit(args) => edit(&paths, out, &config, args),
        Cmd::Remove(args) => remove(&paths, out, &config, args),
        Cmd::Sync(args) => sync_command(&paths, out, &config, if args.background { SyncMode::Background } else { SyncMode::Manual }),
        Cmd::Autosync(args) => autosync(&paths, out, config, args),
        Cmd::Path => {
            out.done(format!("{}\n{}", paths.dir.display(), paths.csv().display()), json!({ "dir": paths.dir, "time_file": paths.csv(), "config": paths.config() }));
            Ok(())
        }
        Cmd::Open => open_csv(&paths, out),
    }
}

// ------------------------------------------------------------------------------------------------------------ helpers

fn now_iso() -> String {
    Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true)
}

fn today() -> NaiveDate {
    Local::now().date_naive()
}

fn prompt(label: &str, default: Option<&str>) -> Result<String> {
    match default {
        Some(default) => eprint!("{label} [{default}]: "),
        None => eprint!("{label}: "),
    }
    std::io::stderr().flush().ok();
    let mut line = String::new();
    std::io::stdin().lock().read_line(&mut line)?;
    let line = line.trim();
    Ok(if line.is_empty() { default.unwrap_or("").to_string() } else { line.to_string() })
}

fn hostname() -> String {
    Command::new("hostname")
        .output()
        .ok()
        .and_then(|output| String::from_utf8(output.stdout).ok())
        .map(|name| name.trim().to_string())
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| "this computer".to_string())
}

fn day_label(date: NaiveDate) -> String {
    let today = today();
    if date == today {
        "today".into()
    } else if Some(date) == today.checked_sub_signed(Span::days(1)) {
        "yesterday".into()
    } else {
        date.to_string()
    }
}

/// Reads the time file. Rows you added by hand have no id; they get one, saved right away (under the data lock, re-reading
/// so a concurrent write is not lost), so the ids stay the same from now on.
fn load_entries(paths: &Paths) -> Result<Vec<Entry>> {
    let (entries, assigned) = read_filled(paths)?;
    if !assigned {
        return Ok(entries);
    }
    let _lock = store::lock_data(paths)?;
    read_assigning(paths)
}

/// Reads the time file. A row typed by hand with the billable column left blank takes its client's default: a client
/// whose time is usually unbillable never gets billable time by accident. The second value says something was filled in.
fn read_filled(paths: &Paths) -> Result<(Vec<Entry>, bool)> {
    let clients = store::load_clients(paths)?;
    let defaults: BTreeMap<u64, bool> = clients.iter().map(|client| (client.id, client.time_billable)).collect();
    let (mut entries, mut filled_in) = store::read_entries(&paths.csv(), &|client_id| defaults.get(&client_id).copied().unwrap_or(true))?;
    // A row typed with only a client id gets the client's name too.
    for entry in entries.iter_mut().filter(|entry| entry.client.is_empty()) {
        if let Some(client) = clients.iter().find(|client| client.id == entry.client_id) {
            entry.client = client.name.clone();
            filled_in = true;
        }
    }
    Ok((entries, filled_in))
}

/// Like `load_entries`, for callers that already hold the data lock.
fn read_assigning(paths: &Paths) -> Result<Vec<Entry>> {
    let (entries, assigned) = read_filled(paths)?;
    if assigned {
        store::write_entries(&paths.csv(), &entries)?;
    }
    Ok(entries)
}

/// After a write, start a sync in the background and return at once, so logging stays instant and works offline. The
/// sync runs on its own, and if it cannot reach the server `biz status` says so.
fn auto_sync(paths: &Paths, config: &Config) -> bool {
    if !config.auto_sync || std::env::var("BIZ_NO_AUTO_SYNC").is_ok_and(|value| !value.is_empty()) {
        return false;
    }
    let Ok(program) = std::env::current_exe() else { return false };
    let mut command = Command::new(program);
    command.args(["sync", "--background"]).env("BIZ_HOME", &paths.dir).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    #[cfg(unix)]
    {
        // Its own process group, so closing the terminal or pressing Ctrl-C does not stop it.
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }
    command.spawn().is_ok()
}

fn invalid(message: impl Into<String>) -> anyhow::Error {
    out::coded("invalid_input", message)
}

fn resolve_client<'a>(clients: &'a [Client], query: &str) -> Result<&'a Client> {
    let query = query.trim();
    if clients.is_empty() {
        return Err(invalid("no clients are saved on this computer yet. Run `biz sync` while online first"));
    }
    if let Ok(id) = query.parse::<u64>()
        && let Some(client) = clients.iter().find(|client| client.id == id)
    {
        return Ok(client);
    }
    let normalize = |text: &str| text.chars().filter(|c| c.is_alphanumeric()).flat_map(char::to_lowercase).collect::<String>();
    let target = normalize(query);
    if target.is_empty() {
        return Err(invalid("name a client, such as `biz log acme 30m`"));
    }
    if let Some(client) = clients.iter().find(|client| normalize(&client.name) == target) {
        return Ok(client);
    }
    let matches: Vec<&Client> = clients.iter().filter(|client| normalize(&client.name).contains(&target)).collect();
    let starting: Vec<&&Client> = matches.iter().filter(|client| normalize(&client.name).starts_with(&target)).collect();
    match (matches.len(), starting.len()) {
        (0, _) => Err(invalid(format!("no client matches \"{query}\". `biz clients` lists them"))),
        (1, _) => Ok(matches[0]),
        (_, 1) => Ok(starting[0]),
        _ => {
            let names: Vec<String> = matches.iter().take(8).map(|client| format!("{} ({})", client.name, client.id)).collect();
            Err(invalid(format!("\"{query}\" matches several clients: {}. Be more specific, or use the id", names.join(", "))))
        }
    }
}

fn find_entry(entries: &[Entry], prefix: &str) -> Result<usize> {
    let prefix = prefix.trim().to_lowercase();
    if prefix.len() < 4 {
        return Err(invalid("give at least the first 4 characters of the entry's id (`biz list` shows them)"));
    }
    let matches: Vec<usize> = entries.iter().enumerate().filter(|(_, entry)| entry.uuid.starts_with(&prefix)).map(|(index, _)| index).collect();
    match matches.as_slice() {
        [] => Err(out::coded("not_found", format!("no entry has an id starting with \"{prefix}\""))),
        [index] => Ok(*index),
        _ => Err(invalid(format!("more than one entry starts with \"{prefix}\"; type a few more characters"))),
    }
}

fn billable_choice(billable: bool, unbillable: bool) -> Option<bool> {
    if billable {
        Some(true)
    } else if unbillable {
        Some(false)
    } else {
        None
    }
}

fn read_duration(text: &str) -> Result<u32> {
    parse_duration(text).ok_or_else(|| invalid(format!("\"{text}\" is not a duration. Try 90, 1.5h, 1h30m, or 1:30 (at most 24 hours)")))
}

fn read_date(text: &str) -> Result<NaiveDate> {
    parse_date(text, today()).ok_or_else(|| invalid(format!("\"{text}\" is not a date. Use YYYY-MM-DD, today, or yesterday")))
}

fn read_time(text: &str) -> Result<String> {
    parse_time(text).ok_or_else(|| invalid(format!("\"{text}\" is not a time. Try 14:05 or 2:05pm")))
}

fn table(headers: &[&str], rows: &[Vec<String>], right: &[usize]) -> String {
    let width = |text: &str| text.chars().count();
    let mut widths: Vec<usize> = headers.iter().map(|header| width(header)).collect();
    for row in rows {
        for (index, cell) in row.iter().enumerate() {
            widths[index] = widths[index].max(width(cell));
        }
    }
    let line = |cells: &[String]| {
        cells
            .iter()
            .enumerate()
            .map(|(index, cell)| {
                let fill = " ".repeat(widths[index] - width(cell));
                if right.contains(&index) { format!("{fill}{cell}") } else { format!("{cell}{fill}") }
            })
            .collect::<Vec<_>>()
            .join("  ")
            .trim_end()
            .to_string()
    };
    let head: Vec<String> = headers.iter().map(|header| header.to_string()).collect();
    let rule = widths.iter().map(|width| "-".repeat(*width)).collect::<Vec<_>>().join("  ");
    let mut lines = vec![line(&head), rule];
    lines.extend(rows.iter().map(|row| line(row)));
    lines.join("\n")
}

fn status_label(entry: &Entry) -> String {
    match entry.invoice {
        Some(invoice) => format!("archived #{invoice}"),
        None => "open".into(),
    }
}

fn billing_label(billable: bool) -> &'static str {
    if billable { "billable" } else { "unbillable" }
}

// ------------------------------------------------------------------------------------------------------------- login

#[derive(Clone, Copy, PartialEq, Debug)]
enum LoginMethod {
    Browser,
    Device,
    Password,
}

/// Picks how to sign in. A password in the environment keeps working for scripts; otherwise the browser, or a code when there is
/// no browser to open.
fn choose_login_method(args: &LoginArgs, env: &dyn Fn(&str) -> Option<String>) -> LoginMethod {
    if args.password || env("BIZ_PASSWORD").is_some() {
        LoginMethod::Password
    } else if args.device || oauth::looks_headless(env) {
        LoginMethod::Device
    } else {
        LoginMethod::Browser
    }
}

fn login(paths: &Paths, out: &Out, args: LoginArgs) -> Result<()> {
    let existing = store::load_config(paths)?;
    let env = |name: &str| std::env::var(name).ok().filter(|value| !value.is_empty());
    // With --json nothing may ask a question, so everything must come from flags, the environment, or the last login.
    let url = match args.url.clone().or_else(|| env("BIZ_API_URL")).or_else(|| existing.as_ref().map(|config| config.url.clone())) {
        Some(url) => url,
        None if out.json => return Err(invalid("pass --url (or set BIZ_API_URL): --json never asks questions")),
        None => prompt("API address (https://api.biz.localhost for the local stack)", Some("https://api.biz.seferdesign.com"))?,
    };
    let url = api::normalize_url(&url);
    // Always say which server this is for, since it may have come from a flag, the environment, or an earlier login.
    out.say(format!("Signing in to {url}"));
    let auto_sync = existing.as_ref().is_none_or(|config| config.auto_sync);
    let method = choose_login_method(&args, &env);
    let config = match method {
        LoginMethod::Password => login_with_password(out, &args, existing.as_ref(), &url, auto_sync, &env)?,
        LoginMethod::Browser | LoginMethod::Device => login_with_oauth(out, &url, auto_sync, method == LoginMethod::Device, &env)?,
    };
    store::save_config(paths, &config)?;
    // A login made before this one may have been an OAuth one; end it on the server now that it is replaced.
    if let Some(old) = existing.as_ref().filter(|old| old.oauth.is_some() && old.oauth != config.oauth) {
        oauth::revoke(old);
    }
    out.say(format!("Signed in as {}.", config.email));
    let kind = if config.oauth.is_some() { "connection" } else { "API key" };
    out.say(format!("Saved this computer's {kind} (\"{}\") in {}. Disconnect it any time under Settings > Account > API Keys.", config.label, paths.config().display()));
    out.say(format!("Your time file is {}.\n", paths.csv().display()));

    let first_sync = sync_now(paths, &config, SyncMode::Manual);
    match &first_sync {
        Ok(Some(report)) => out.say(sync_message(report)),
        Ok(None) => {}
        Err(error) => out.warn(format!("biz: signed in, but the first sync failed: {error:#}\nRun `biz sync` to try again.")),
    }
    out.done(
        "",
        json!({
            "email": config.email, "url": url, "key_label": config.label, "method": match method { LoginMethod::Browser => "browser", LoginMethod::Device => "device", LoginMethod::Password => "password" },
            "time_file": paths.csv(), "config": paths.config(),
            "sync": first_sync.as_ref().ok().and_then(|report| report.as_ref()).map(sync_json),
            "sync_error": first_sync.as_ref().err().map(|error| format!("{error:#}")),
        }),
    );
    Ok(())
}

/// Signs in through the web page, in the browser or with a code, and keeps short-lived tokens that refresh themselves.
fn login_with_oauth(out: &Out, url: &str, auto_sync: bool, device: bool, env: &dyn Fn(&str) -> Option<String>) -> Result<Config> {
    let api = Api::new(url, None);
    let endpoints = oauth::discover(&api)?;
    let label = format!("biz CLI on {}", hostname());
    let client_id = oauth::register(&api, &endpoints, &label)?;
    let tokens = if device {
        let start = oauth::device_start(&api, &endpoints, &client_id)?;
        // These lines are the instructions, so they go to stderr even with --json, which keeps stdout for the result.
        eprintln!("To sign in, open this page on any device:\n\n  {}\n\nand enter the code:\n\n  {}\n", start.verification_uri, start.user_code);
        if let Some(complete) = &start.verification_uri_complete {
            eprintln!("(Or open {complete} directly.) Waiting for you to approve...");
        }
        oauth::device_wait(&api, &endpoints, &client_id, &start)?
    } else {
        oauth::browser_login(&api, &endpoints, &client_id, env("BIZ_NO_BROWSER").is_none())?
    };
    let email = oauth::email_for(&api, &endpoints, &tokens.access_token).unwrap_or_else(|| "your account".to_string());
    out.say("Approved.");
    Ok(Config { url: url.to_string(), api_key: String::new(), oauth: Some(oauth::login_from(&endpoints, &client_id, tokens)), email, label, auto_sync })
}

/// The older sign-in, still there for scripts: trade an email and password for an API key that does not expire.
fn login_with_password(out: &Out, args: &LoginArgs, existing: Option<&Config>, url: &str, auto_sync: bool, env: &dyn Fn(&str) -> Option<String>) -> Result<Config> {
    let email = match args.email.clone().or_else(|| env("BIZ_EMAIL")).or_else(|| existing.map(|config| config.email.clone())) {
        Some(email) if !email.is_empty() => email,
        _ if out.json => return Err(invalid("pass --email (or set BIZ_EMAIL): --json never asks questions")),
        _ => prompt("Email", None)?,
    };
    let password = match env("BIZ_PASSWORD") {
        Some(password) => password,
        None if out.json => return Err(invalid("set BIZ_PASSWORD: --json never asks for a password")),
        None => rpassword::prompt_password("Password: ").context("could not read the password")?,
    };

    let api = Api::new(url, None);
    let mut otp = args.otp.clone();
    let session = loop {
        match api.login(&email, &password, otp.as_deref())? {
            Some(token) => break token,
            None if otp.is_none() && !out.json && std::io::stdin().is_terminal() => {
                let code = prompt("Sign-in failed. If you use two-factor, enter a code (blank to cancel)", None)?;
                if code.is_empty() {
                    bail!("sign-in cancelled");
                }
                otp = Some(code);
            }
            None => {
                return Err(out::coded(
                    "unauthorized",
                    format!("sign-in failed. Check your email and password{}", if otp.is_some() { " and the two-factor code" } else { " (add --otp CODE if you use two-factor)" }),
                ));
            }
        }
    };

    // The session expires, so trade it for an API key that does not.
    let label = format!("biz CLI on {}", hostname());
    let key = format!("biz_{}{}", uuid::Uuid::new_v4().simple(), uuid::Uuid::new_v4().simple());
    api.register_key(&session, &label, &key)?;
    api.end_session(&session);
    Ok(Config { url: url.to_string(), api_key: key, oauth: None, email, label, auto_sync })
}

fn logout(paths: &Paths, out: &Out, config: &Config) -> Result<()> {
    std::fs::remove_file(paths.config()).context("could not remove the saved login")?;
    // An OAuth login can be ended on the server, so signing out really disconnects this computer. An API key cannot.
    oauth::revoke(config);
    let ended = if config.oauth.is_some() {
        "This computer was disconnected from your account.".to_string()
    } else {
        format!("The API key \"{}\" still works until you revoke it under Settings > Account > API Keys.", config.label)
    };
    out.done(
        format!("Signed out. Your time entries are still in {}.\n{ended}", paths.csv().display()),
        json!({ "time_file": paths.csv(), "key_label": config.label, "disconnected": config.oauth.is_some() }),
    );
    Ok(())
}

fn whoami(paths: &Paths, out: &Out, config: &Config) -> Result<()> {
    let what = if config.oauth.is_some() { "connection" } else { "key" };
    let checked = oauth::bearer(paths, config).and_then(|token| Api::new(&config.url, Some(&token)).check());
    let (server, http_status, detail, text) = match checked {
        Ok(200) => ("accepted", Some(200), None, format!("The server accepts this {what}.")),
        Ok(401) => ("rejected", Some(401), None, format!("The server rejected this {what} (it may have been revoked). Run `biz login`.")),
        Ok(status) => ("error", Some(status), None, format!("The server answered HTTP {status}.")),
        Err(error) => ("unreachable", None, Some(format!("{error:#}")), format!("Offline or unreachable ({error:#}). Everything except `biz sync` still works.")),
    };
    out.done(
        format!("{} at {}\n{}: {}\n{text}", config.email, config.url, if config.oauth.is_some() { "Connection" } else { "API key" }, config.label),
        json!({
            "email": config.email, "url": config.url, "key_label": config.label, "server": server, "http_status": http_status, "detail": detail,
            "sign_in": if config.oauth.is_some() { "oauth" } else { "api_key" }, "scope": config.oauth.as_ref().map(|login| login.scope.clone()),
        }),
    );
    Ok(())
}

fn status(paths: &Paths, out: &Out, config: &Config) -> Result<()> {
    let entries = load_entries(paths)?;
    let state = store::load_state(paths)?;
    let unsynced = sync::plan(&entries, &state, &now_iso()).len();
    let timer = store::load_timer(paths)?;
    let local = |at: &str| DateTime::parse_from_rfc3339(at).ok().map(|at| at.with_timezone(&Local));

    let mut lines = vec![
        format!("Signed in as {} at {}", config.email, config.url),
        format!("{} entries in {}", entries.len(), paths.csv().display()),
        match unsynced {
            0 => "Nothing waiting to sync.".to_string(),
            1 => "1 change waiting to sync.".to_string(),
            n => format!("{n} changes waiting to sync."),
        },
    ];
    lines.push(match &state.last_sync {
        Some(at) => format!("Last sync: {}", local(at).map_or_else(|| at.clone(), |at| at.format("%Y-%m-%d %-I:%M %p").to_string())),
        None => "Last sync: never. Run `biz sync`.".to_string(),
    });
    if let Some(error) = &state.last_error {
        let when = state.last_error_at.as_deref().and_then(local).map(|at| at.format(" at %-I:%M %p").to_string()).unwrap_or_default();
        lines.push(format!("The last sync failed{when}: {error}\nIt will try again after your next change, or run `biz sync`."));
    }
    lines.push(format!("Automatic sync after each change: {}.", if config.auto_sync { "on" } else { "off (`biz autosync on` turns it on)" }));
    lines.push(timer.as_ref().map_or_else(|| "No timer running.".to_string(), describe_timer));
    out.done(
        lines.join("\n"),
        json!({
            "email": config.email, "url": config.url, "time_file": paths.csv(), "entries": entries.len(), "unsynced": unsynced,
            "last_sync": state.last_sync,
            "last_error": state.last_error.as_ref().map(|message| json!({ "message": message, "at": state.last_error_at })),
            "auto_sync": config.auto_sync, "timer": timer.as_ref().map(timer_json),
        }),
    );
    Ok(())
}

// ------------------------------------------------------------------------------------------------------ logging time

fn log_time(paths: &Paths, out: &Out, config: &Config, args: LogArgs) -> Result<()> {
    let clients = store::load_clients(paths)?;
    let client = resolve_client(&clients, &args.client)?;
    let minutes = read_duration(&args.duration)?;
    let date = match &args.date {
        Some(text) => read_date(text)?,
        None => today(),
    };
    let time = match &args.time {
        Some(text) => read_time(text)?,
        None => Local::now().format("%H:%M").to_string(),
    };
    let billable = billable_choice(args.billable, args.unbillable).unwrap_or(client.time_billable);
    let entry = Entry {
        uuid: uuid::Uuid::new_v4().to_string(),
        date,
        time: Some(time),
        client_id: client.id,
        client: client.name.clone(),
        minutes,
        billable,
        invoice: None,
        description: args.description.join(" "),
    };
    record(paths, &entry)?;
    let syncing = auto_sync(paths, config);
    out.done(logged_message(&entry), json!({ "entry": out::entry_json(&entry), "auto_sync": syncing }));
    Ok(())
}

fn record(paths: &Paths, entry: &Entry) -> Result<()> {
    paths.ensure_dir()?;
    let _lock = store::lock_data(paths)?;
    store::append_entry(&paths.csv(), entry)?;
    let mut state = store::load_state(paths)?;
    state.touched.insert(entry.uuid.clone(), now_iso());
    store::save_state(paths, &state)
}

fn logged_message(entry: &Entry) -> String {
    format!(
        "Logged {} ({} h) for {} · {} {} · {} [{}]",
        format_duration(entry.minutes),
        format_hours(entry.minutes),
        entry.client,
        day_label(entry.date),
        entry.time.as_deref().map(clock12).unwrap_or_else(|| "—".into()),
        billing_label(entry.billable),
        entry.short_id()
    )
}

// ---------------------------------------------------------------------------------------------------------- timer

fn timer_started(timer: &Timer) -> Option<DateTime<Local>> {
    DateTime::parse_from_rfc3339(&timer.started_at).ok().map(|at| at.with_timezone(&Local))
}

fn describe_timer(timer: &Timer) -> String {
    match timer_started(timer) {
        Some(started) => {
            let minutes = (Local::now() - started).num_minutes().max(0);
            let note = if timer.description.is_empty() { String::new() } else { format!(" · {}", timer.description) };
            format!(
                "Timer running for {}: {} (since {} {}){note}",
                timer.client,
                format_duration(u32::try_from(minutes).unwrap_or(u32::MAX)),
                day_label(started.date_naive()),
                clock12(&started.format("%H:%M").to_string())
            )
        }
        None => format!("Timer running for {} (start time unreadable)", timer.client),
    }
}

fn timer_json(timer: &Timer) -> Value {
    json!({
        "client_id": timer.client_id,
        "client": timer.client,
        "description": timer.description,
        "billable": timer.billable,
        "started_at": timer.started_at,
        "elapsed_minutes": timer_started(timer).map(|started| (Local::now() - started).num_minutes().max(0)),
    })
}

fn start_timer(paths: &Paths, out: &Out, args: StartArgs) -> Result<()> {
    if let Some(timer) = store::load_timer(paths)? {
        return Err(out::coded(
            "timer_running",
            format!("a timer is already running. {}. Stop it with `biz stop`, or throw it away with `biz stop --discard`", describe_timer(&timer)),
        ));
    }
    let clients = store::load_clients(paths)?;
    let client = resolve_client(&clients, &args.client)?;
    let timer = Timer {
        client_id: client.id,
        client: client.name.clone(),
        description: args.description.join(" "),
        billable: billable_choice(args.billable, args.unbillable).unwrap_or(client.time_billable),
        started_at: Local::now().to_rfc3339_opts(SecondsFormat::Secs, false),
    };
    store::save_timer(paths, &timer)?;
    out.done(
        format!("Started the timer for {} at {}.", client.name, clock12(&Local::now().format("%H:%M").to_string())),
        json!({ "timer": timer_json(&timer) }),
    );
    Ok(())
}

fn show_timer(paths: &Paths, out: &Out) -> Result<()> {
    let timer = store::load_timer(paths)?;
    out.done(timer.as_ref().map_or_else(|| "No timer running.".to_string(), describe_timer), json!({ "timer": timer.as_ref().map(timer_json) }));
    Ok(())
}

fn stop_timer(paths: &Paths, out: &Out, config: &Config, args: StopArgs) -> Result<()> {
    let timer = store::load_timer(paths)?.ok_or_else(|| out::coded("no_timer", "no timer is running. Start one with `biz start <client>`"))?;
    if args.discard {
        store::clear_timer(paths)?;
        out.done(format!("Discarded the timer for {}.", timer.client), json!({ "discarded": true, "timer": timer_json(&timer) }));
        return Ok(());
    }
    let started = timer_started(&timer).context("the saved timer is unreadable; `biz stop --discard` clears it")?;
    let minutes = match &args.duration {
        Some(text) => read_duration(text)?,
        None => {
            let seconds = (Local::now() - started).num_seconds().max(0);
            let minutes = u32::try_from((seconds + 30) / 60).unwrap_or(u32::MAX).max(1);
            if minutes > duration::MAX_MINUTES {
                return Err(invalid(format!(
                    "the timer has been running for {} (more than 24 hours). Log what it should be with `biz stop --duration 90m`, or `biz stop --discard`",
                    format_duration(minutes)
                )));
            }
            minutes
        }
    };
    let entry = Entry {
        uuid: uuid::Uuid::new_v4().to_string(),
        date: started.date_naive(),
        time: Some(started.format("%H:%M").to_string()),
        client_id: timer.client_id,
        client: timer.client.clone(),
        minutes,
        billable: timer.billable,
        invoice: None,
        description: timer.description.clone(),
    };
    record(paths, &entry)?;
    store::clear_timer(paths)?;
    let syncing = auto_sync(paths, config);
    out.done(logged_message(&entry), json!({ "entry": out::entry_json(&entry), "auto_sync": syncing }));
    Ok(())
}

// ------------------------------------------------------------------------------------------------ looking at time

fn list(paths: &Paths, out: &Out, args: ListArgs) -> Result<()> {
    let clients = store::load_clients(paths)?;
    let client_id = args.client.as_deref().map(|query| resolve_client(&clients, query).map(|client| client.id)).transpose()?;
    let today = today();
    let week_start = today.checked_sub_signed(Span::days(6)).unwrap_or(today);
    let mut entries: Vec<Entry> = load_entries(paths)?
        .into_iter()
        .filter(|entry| {
            let in_period = if args.all {
                true
            } else if args.today {
                entry.date == today
            } else if args.month {
                entry.date.year() == today.year() && entry.date.month() == today.month()
            } else {
                entry.date >= week_start
            };
            in_period
                && client_id.is_none_or(|id| entry.client_id == id)
                && (!args.open || !entry.archived())
                && (!args.archived || entry.archived())
                && (!args.billable || entry.billable)
                && (!args.unbillable || !entry.billable)
        })
        .collect();
    entries.sort_by(|left, right| (left.date, left.time.as_deref().unwrap_or(""), &left.uuid).cmp(&(right.date, right.time.as_deref().unwrap_or(""), &right.uuid)));
    if let Some(limit) = args.limit {
        let skip = entries.len().saturating_sub(limit);
        entries.drain(..skip);
    }
    let total = |wanted: Option<bool>| entries.iter().filter(|entry| wanted.is_none_or(|billable| entry.billable == billable)).map(|entry| i64::from(entry.minutes)).sum::<i64>();
    let (all, billable, unbillable) = (total(None), total(Some(true)), total(Some(false)));
    let data = json!({
        "entries": entries.iter().map(out::entry_json).collect::<Vec<_>>(),
        "totals": { "entries": entries.len(), "minutes": all, "hours": all as f64 / 60.0, "billable_minutes": billable, "unbillable_minutes": unbillable },
    });
    if entries.is_empty() {
        out.done("No time logged for that.", data);
        return Ok(());
    }
    let rows: Vec<Vec<String>> = entries
        .iter()
        .map(|entry| {
            vec![
                entry.short_id().to_string(),
                entry.date.to_string(),
                entry.time.as_deref().map(clock12).unwrap_or_else(|| "—".into()),
                entry.client.clone(),
                format_hours(entry.minutes),
                billing_label(entry.billable).to_string(),
                status_label(entry),
                entry.description.clone(),
            ]
        })
        .collect();
    let text = format!(
        "{}\n\n{} entries · {} h ({} billable, {} unbillable)",
        table(&["ID", "Date", "Time", "Client", "Hours", "Billing", "Status", "Description"], &rows, &[4]),
        entries.len(),
        format_total_hours(all),
        format_total_hours(billable),
        format_total_hours(unbillable)
    );
    out.done(text, data);
    Ok(())
}

fn summary(paths: &Paths, out: &Out) -> Result<()> {
    #[derive(Default, Clone)]
    struct Totals {
        client_id: u64,
        name: String,
        open_billable: i64,
        open_unbillable: i64,
        archived_billable: i64,
        archived_unbillable: i64,
    }
    impl Totals {
        fn json(&self) -> Value {
            json!({
                "client_id": self.client_id, "client": self.name, "open_billable_minutes": self.open_billable,
                "open_unbillable_minutes": self.open_unbillable, "archived_billable_minutes": self.archived_billable,
                "archived_unbillable_minutes": self.archived_unbillable,
            })
        }
    }
    let mut by_client: BTreeMap<u64, Totals> = BTreeMap::new();
    for entry in load_entries(paths)? {
        let totals = by_client.entry(entry.client_id).or_default();
        totals.client_id = entry.client_id;
        totals.name = entry.client.clone();
        let minutes = i64::from(entry.minutes);
        match (entry.archived(), entry.billable) {
            (false, true) => totals.open_billable += minutes,
            (false, false) => totals.open_unbillable += minutes,
            (true, true) => totals.archived_billable += minutes,
            (true, false) => totals.archived_unbillable += minutes,
        }
    }
    let mut totals: Vec<Totals> = by_client.into_values().collect();
    totals.sort_by_key(|row| row.name.to_lowercase());
    let sum = |pick: fn(&Totals) -> i64| totals.iter().map(pick).sum::<i64>();
    let overall = Totals {
        client_id: 0,
        name: "Total".into(),
        open_billable: sum(|r| r.open_billable),
        open_unbillable: sum(|r| r.open_unbillable),
        archived_billable: sum(|r| r.archived_billable),
        archived_unbillable: sum(|r| r.archived_unbillable),
    };
    let data = json!({ "clients": totals.iter().map(Totals::json).collect::<Vec<_>>(), "totals": overall.json() });
    if totals.is_empty() {
        out.done("No time logged yet. Try `biz log <client> 30m`.", data);
        return Ok(());
    }
    let hours = |minutes: i64| format_total_hours(minutes);
    let rows: Vec<Vec<String>> = totals
        .iter()
        .chain(std::iter::once(&overall))
        .map(|row| vec![row.name.clone(), hours(row.open_billable), hours(row.open_unbillable), hours(row.archived_billable), hours(row.archived_unbillable)])
        .collect();
    let text = format!(
        "{}\n\nHours. Open time is not yet archived on an invoice.",
        table(&["Client", "Open billable", "Open unbillable", "Archived billable", "Archived unbillable"], &rows, &[1, 2, 3, 4])
    );
    out.done(text, data);
    Ok(())
}

fn clients(paths: &Paths, out: &Out, config: &Config, args: ClientsArgs) -> Result<()> {
    if args.refresh {
        let fetched = Api::new(&config.url, Some(&oauth::bearer(paths, config)?)).clients()?;
        store::save_clients(paths, &fetched)?;
    }
    let clients = store::load_clients(paths)?;
    let data = json!({
        "clients": clients.iter().map(|client| json!({ "id": client.id, "name": client.name, "rate": client.rate, "time_billable": client.time_billable, "created_at": client.created_at, "latest_invoice_at": client.latest_invoice_at })).collect::<Vec<_>>(),
    });
    if clients.is_empty() {
        out.done("No clients are saved yet. Run `biz sync` while online.", data);
        return Ok(());
    }
    let rows: Vec<Vec<String>> = clients
        .iter()
        .map(|client| {
            vec![
                client.id.to_string(),
                client.name.clone(),
                client.rate.filter(|rate| *rate > 0.0).map(|rate| format!("${rate:.2}/h")).unwrap_or_else(|| "—".into()),
                billing_label(client.time_billable).to_string(),
            ]
        })
        .collect();
    out.done(table(&["ID", "Client", "Rate", "Time is usually"], &rows, &[0]), data);
    Ok(())
}

// ------------------------------------------------------------------------------------------- changing and removing

fn edit(paths: &Paths, out: &Out, config: &Config, args: EditArgs) -> Result<()> {
    let lock = store::lock_data(paths)?;
    let mut entries = read_assigning(paths)?;
    let index = find_entry(&entries, &args.id)?;
    let mut changed = false;
    if let Some(text) = &args.duration {
        entries[index].minutes = read_duration(text)?;
        changed = true;
    }
    if let Some(text) = &args.description {
        entries[index].description = text.clone();
        changed = true;
    }
    if let Some(query) = &args.client {
        let clients = store::load_clients(paths)?;
        let client = resolve_client(&clients, query)?;
        entries[index].client_id = client.id;
        entries[index].client = client.name.clone();
        changed = true;
    }
    if let Some(text) = &args.date {
        entries[index].date = read_date(text)?;
        changed = true;
    }
    if let Some(text) = &args.time {
        entries[index].time = Some(read_time(text)?);
        changed = true;
    }
    if let Some(billable) = billable_choice(args.billable, args.unbillable) {
        entries[index].billable = billable;
        changed = true;
    }
    if !changed {
        return Err(invalid("nothing to change. Pass --duration, --description, --client, --date, --time, --billable, or --unbillable"));
    }
    store::write_entries(&paths.csv(), &entries)?;
    let mut state = store::load_state(paths)?;
    state.touched.insert(entries[index].uuid.clone(), now_iso());
    store::save_state(paths, &state)?;
    drop(lock);
    let entry = &entries[index];
    let syncing = auto_sync(paths, config);
    let mut text = format!(
        "Updated [{}]: {} ({} h) for {} · {} {} · {}",
        entry.short_id(),
        format_duration(entry.minutes),
        format_hours(entry.minutes),
        entry.client,
        day_label(entry.date),
        entry.time.as_deref().map(clock12).unwrap_or_else(|| "—".into()),
        billing_label(entry.billable)
    );
    if entry.archived() {
        text.push_str("\nNote: this entry is already archived on an invoice.");
    }
    out.done(text, json!({ "entry": out::entry_json(entry), "auto_sync": syncing }));
    Ok(())
}

fn remove(paths: &Paths, out: &Out, config: &Config, args: RemoveArgs) -> Result<()> {
    let entries = load_entries(paths)?;
    let index = find_entry(&entries, &args.id)?;
    let entry = entries[index].clone();
    drop(entries);
    if !args.yes {
        if out.json {
            return Err(invalid("pass --yes to delete: --json never asks questions"));
        }
        if !std::io::stdin().is_terminal() {
            bail!("pass --yes to delete without being asked");
        }
        let answer = prompt(&format!("Delete {} ({} h) for {} on {}? [y/N]", format_duration(entry.minutes), format_hours(entry.minutes), entry.client, entry.date), None)?;
        if !matches!(answer.to_lowercase().as_str(), "y" | "yes") {
            println!("Kept it.");
            return Ok(());
        }
    }
    {
        // Read again under the lock: the question above may have taken a while, and a sync may have run meanwhile.
        let _lock = store::lock_data(paths)?;
        let mut entries = read_assigning(paths)?;
        let Some(index) = entries.iter().position(|candidate| candidate.uuid == entry.uuid) else { return Err(out::coded("not_found", "that entry is already gone")) };
        entries.remove(index);
        store::write_entries(&paths.csv(), &entries)?;
        let mut state = store::load_state(paths)?;
        state.touched.remove(&entry.uuid);
        state.removed.insert(entry.uuid.clone(), now_iso());
        store::save_state(paths, &state)?;
    }
    let syncing = auto_sync(paths, config);
    out.done(format!("Deleted [{}].", entry.short_id()), json!({ "removed": out::entry_json(&entry), "auto_sync": syncing }));
    Ok(())
}

fn open_csv(paths: &Paths, out: &Out) -> Result<()> {
    if out.json {
        return Err(invalid("open starts an editor, so it is not available with --json. `biz path --json` gives the file's location"));
    }
    paths.ensure_dir()?;
    if !paths.csv().exists() {
        store::write_entries(&paths.csv(), &[])?;
    }
    let editor = std::env::var("VISUAL").ok().or_else(|| std::env::var("EDITOR").ok()).filter(|editor| !editor.is_empty());
    let status = match editor {
        Some(editor) => {
            let mut parts = editor.split_whitespace();
            let program = parts.next().unwrap_or("vi");
            Command::new(program).args(parts).arg(paths.csv()).status()
        }
        None => Command::new("open").arg(paths.csv()).status(),
    };
    status.context("could not start an editor; set $EDITOR")?;
    Ok(())
}

// ------------------------------------------------------------------------------------------------------------ sync

/// Turns "entries[2]: Client not found" into a message that says which entry that is.
fn explain(error: anyhow::Error, items: &[Value], offset: usize, entries: &[Entry]) -> anyhow::Error {
    let text = format!("{error:#}");
    let index = text.split_once("entries[").and_then(|(_, rest)| rest.split_once(']')).and_then(|(number, _)| number.parse::<usize>().ok());
    let Some(item) = index.and_then(|index| items.get(offset + index)) else { return error };
    let uuid = item.get("uuid").and_then(Value::as_str).unwrap_or("");
    let label = entries
        .iter()
        .find(|entry| entry.uuid == uuid)
        .map(|entry| format!("{} on {} for {} (client id {})", entry.short_id(), entry.date, entry.client, entry.client_id))
        .unwrap_or_else(|| uuid.chars().take(8).collect());
    anyhow!("{text}\n  That is entry {label}. Fix it with `biz edit`, or in the CSV, then sync again")
}

#[derive(Clone, Copy, PartialEq)]
enum SyncMode {
    /// You ran `biz sync` (or just signed in): always asks the server, says what happened, and refreshes the client list.
    Manual,
    /// The sync that follows a write: quiet, and skips the trip entirely when there is nothing to send.
    Background,
}

/// What a sync did.
struct SyncReport {
    sent: usize,
    applied: sync::Applied,
    /// Why the client list could not be refreshed, when it could not.
    clients_error: Option<String>,
}

fn sync_message(report: &SyncReport) -> String {
    let archived = match report.applied.archived {
        0 => String::new(),
        count => format!(", {count} archived or reopened by an invoice"),
    };
    let mut text = format!(
        "Synced. Sent {} change{}; received {} new, {} updated, {} removed{archived}.",
        report.sent,
        if report.sent == 1 { "" } else { "s" },
        report.applied.added,
        report.applied.updated,
        report.applied.removed
    );
    if let Some(error) = &report.clients_error {
        text.push_str(&format!("\nbiz: could not refresh the client list: {error}"));
    }
    text
}

fn sync_json(report: &SyncReport) -> Value {
    json!({
        "sent": report.sent, "added": report.applied.added, "updated": report.applied.updated, "removed": report.applied.removed,
        "archived": report.applied.archived, "clients_refreshed": report.clients_error.is_none(), "clients_error": report.clients_error,
    })
}

/// `biz sync` (and the hidden `--background` form that follows a write).
fn sync_command(paths: &Paths, out: &Out, config: &Config, mode: SyncMode) -> Result<()> {
    if let Some(report) = sync_now(paths, config, mode)? {
        out.done(sync_message(&report), sync_json(&report));
    }
    Ok(())
}

/// One sync at a time. A second one waits for the first to finish (and usually finds nothing left to do).
fn sync_now(paths: &Paths, config: &Config, mode: SyncMode) -> Result<Option<SyncReport>> {
    paths.ensure_dir()?;
    let Some(_sync_lock) = store::lock_sync(paths, Duration::from_secs(120))? else {
        return if mode == SyncMode::Manual { Err(out::coded("busy", "another sync is still running; try again in a moment")) } else { Ok(None) };
    };
    let result = sync_locked(paths, config, mode);
    if let Err(error) = &result {
        // Nobody may be watching a background sync, so keep the reason where `biz status` can show it.
        if let Ok(_lock) = store::lock_data(paths)
            && let Ok(mut state) = store::load_state(paths)
        {
            state.last_error = Some(format!("{error:#}"));
            state.last_error_at = Some(now_iso());
            let _ = store::save_state(paths, &state);
        }
    }
    if mode == SyncMode::Background { Ok(None) } else { result }
}

fn sync_locked(paths: &Paths, config: &Config, mode: SyncMode) -> Result<Option<SyncReport>> {
    let token = oauth::bearer(paths, config)?;
    let api = if mode == SyncMode::Background { Api::background(&config.url, Some(&token)) } else { Api::new(&config.url, Some(&token)) };

    // 1. Decide what to send. The data lock is held only for this.
    let (items, seen, entries_then, since) = {
        let _lock = store::lock_data(paths)?;
        let entries = read_assigning(paths)?;
        let state = store::load_state(paths)?;
        (sync::plan(&entries, &state, &now_iso()), sync::snapshot(&entries), entries, state.since.clone())
    };
    if mode == SyncMode::Background && items.is_empty() {
        return Ok(None);
    }

    // 2. Talk to the server. Nothing is locked, so you can keep logging time meanwhile.
    let chunks: Vec<&[Value]> = if items.is_empty() { vec![&[]] } else { items.chunks(500).collect() };
    let mut server_time: Option<String> = None;
    let mut returned: BTreeMap<String, sync::ServerEntry> = BTreeMap::new();
    let mut offset = 0;
    for chunk in chunks {
        let response = api.sync(since.as_deref(), chunk).map_err(|error| explain(error, &items, offset, &entries_then))?;
        server_time.get_or_insert(response.server_time);
        for entry in response.entries {
            returned.insert(entry.uuid.clone(), entry);
        }
        offset += chunk.len();
    }

    // The server ignores a push that is older than what it has, and only returns what changed since the last sync. So for
    // anything we pushed that did not come back, ask for the server's full copy.
    let pushed: BTreeSet<String> = items.iter().filter_map(|item| item.get("uuid").and_then(Value::as_str).map(String::from)).collect();
    let missing: Vec<String> = pushed.iter().filter(|uuid| !returned.contains_key(*uuid)).cloned().collect();
    let mut forgotten: Vec<String> = Vec::new();
    if !missing.is_empty() {
        for entry in api.sync(None, &[])?.entries {
            if missing.contains(&entry.uuid) {
                returned.insert(entry.uuid.clone(), entry);
            }
        }
        // A delete of something the server never had: nothing more to do about it.
        forgotten = missing.into_iter().filter(|uuid| !returned.contains_key(uuid)).collect();
    }

    // 3. Fold the answer in. Read the file again first: it may have changed while we were away, and anything that did is
    // kept and sent next time.
    let applied = {
        let _lock = store::lock_data(paths)?;
        let (mut entries, _) = read_filled(paths)?;
        let mut state = store::load_state(paths)?;
        for uuid in &forgotten {
            state.known.remove(uuid);
            state.removed.remove(uuid);
        }
        let applied = sync::apply(&mut entries, &mut state, returned.into_values().collect(), &seen);
        state.since = server_time;
        state.last_sync = Some(now_iso());
        state.last_error = None;
        state.last_error_at = None;
        store::write_entries(&paths.csv(), &entries)?;
        store::save_state(paths, &state)?;
        applied
    };

    // Keep the client list (and each client's billable default) fresh. If that fails, the list we have is simply used a
    // little longer.
    let clients_error = match api.clients() {
        Ok(fetched) => {
            store::save_clients(paths, &fetched)?;
            None
        }
        Err(error) => Some(format!("{error:#}")),
    };
    Ok(Some(SyncReport { sent: items.len(), applied, clients_error }))
}

fn autosync(paths: &Paths, out: &Out, mut config: Config, args: AutosyncArgs) -> Result<()> {
    if let Some(setting) = args.setting.as_deref() {
        config.auto_sync = setting == "on";
        store::save_config(paths, &config)?;
    }
    let text = match (args.setting.as_deref(), config.auto_sync) {
        (Some(setting), _) => format!("Automatic sync after each change is now {setting}."),
        (None, true) => "Automatic sync after each change is on.".to_string(),
        (None, false) => "Automatic sync after each change is off.".to_string(),
    };
    out.done(text, json!({ "auto_sync": config.auto_sync }));
    Ok(())
}

/// Like autosync, but a setting of this computer rather than of the login, so it needs no sign-in and survives a logout.
fn autoupdate(paths: &Paths, out: &Out, args: AutosyncArgs) -> Result<()> {
    let mut settings = store::load_settings(paths)?;
    if let Some(setting) = args.setting.as_deref() {
        settings.auto_update = setting == "on";
        store::save_settings(paths, &settings)?;
    }
    let state = if settings.auto_update { "on" } else { "off" };
    let mut text = match args.setting {
        Some(_) => format!("Automatic updates are now {state}."),
        None => format!("Automatic updates are {state}."),
    };
    if settings.auto_update {
        text.push_str(" When biz notices a newer release (it checks at most every six hours, when you run it in a terminal), it installs the prebuilt release in the background.");
        if !release::HAS_PREBUILT {
            text.push_str(" Releases have no prebuilt binary for this system, so here it only says there is a newer one; `biz update` builds it.");
        }
        if !release::is_release(VERSION) {
            text.push_str(&format!(" This copy is {VERSION}, not a release, so it is never updated automatically; `biz update` installs the latest release."));
        }
    }
    out.done(text, json!({ "auto_update": settings.auto_update }));
    Ok(())
}

#[cfg(test)]
mod version_tests {
    use super::*;
    use clap::CommandFactory;

    #[test]
    fn biz_reports_the_release_or_a_marked_development_build() {
        let version = Cli::command().get_version().expect("a version is set").to_string();
        assert_eq!(version, VERSION);
        assert!(release::is_release(&version) || version.starts_with("dev"), "{version} is neither a YYYY.MM.NNN release nor a dev build");
    }

    fn args(extra: &[&str]) -> LoginArgs {
        match Cli::try_parse_from(["biz", "login"].into_iter().chain(extra.iter().copied())).unwrap().command {
            Cmd::Login(args) => args,
            _ => unreachable!(),
        }
    }

    fn env<'a>(pairs: &'a [(&'a str, &'a str)]) -> impl Fn(&str) -> Option<String> + 'a {
        move |name| pairs.iter().find(|(key, _)| *key == name).map(|(_, value)| value.to_string())
    }

    #[test]
    fn login_opens_the_browser_unless_there_is_no_browser_or_a_script_gives_a_password() {
        assert_eq!(choose_login_method(&args(&[]), &env(&[("DISPLAY", ":0")])), LoginMethod::Browser);
        // Over SSH, or when asked, a code is used instead.
        assert_eq!(choose_login_method(&args(&[]), &env(&[("SSH_CONNECTION", "1.2.3.4 22 5.6.7.8 22")])), LoginMethod::Device);
        assert_eq!(choose_login_method(&args(&["--device"]), &env(&[("DISPLAY", ":0")])), LoginMethod::Device);
        // Scripts that already pass a password keep working, and --password asks for it explicitly.
        assert_eq!(choose_login_method(&args(&[]), &env(&[("BIZ_PASSWORD", "secret"), ("SSH_TTY", "/dev/pts/0")])), LoginMethod::Password);
        assert_eq!(choose_login_method(&args(&["--password"]), &env(&[("DISPLAY", ":0")])), LoginMethod::Password);
        assert!(Cli::try_parse_from(["biz", "login", "--device", "--password"]).is_err());
    }
}
