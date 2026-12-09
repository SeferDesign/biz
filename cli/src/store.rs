//! Everything lives in one directory (`~/.biz`, or $BIZ_HOME): the readable time CSV, the saved login, and a few small
//! JSON files. Nothing here talks to the network.

use std::collections::BTreeMap;
use std::fs::{self, File, OpenOptions, TryLockError};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use anyhow::{Context, Result, bail};
use chrono::NaiveDate;
use serde::{Deserialize, Serialize, de::DeserializeOwned};

use crate::duration::{MAX_MINUTES, parse_time};
use crate::model::{Client, Entry, Timer};

pub struct Paths {
    pub dir: PathBuf,
}

impl Paths {
    pub fn discover() -> Result<Self> {
        let dir = match std::env::var_os("BIZ_HOME") {
            Some(dir) if !dir.is_empty() => PathBuf::from(dir),
            _ => PathBuf::from(std::env::var_os("HOME").context("HOME is not set; set BIZ_HOME to choose where Biz keeps its files")?).join(".biz"),
        };
        Ok(Self { dir })
    }

    pub fn config(&self) -> PathBuf {
        self.dir.join("config.json")
    }
    pub fn csv(&self) -> PathBuf {
        self.dir.join("time.csv")
    }
    pub fn state(&self) -> PathBuf {
        self.dir.join("sync-state.json")
    }
    pub fn clients(&self) -> PathBuf {
        self.dir.join("clients.json")
    }
    pub fn timer(&self) -> PathBuf {
        self.dir.join("timer.json")
    }
    pub fn release_check(&self) -> PathBuf {
        self.dir.join("release-check.json")
    }
    pub fn settings(&self) -> PathBuf {
        self.dir.join("settings.json")
    }
    fn lock_file(&self, name: &str) -> PathBuf {
        self.dir.join(name)
    }

    pub fn ensure_dir(&self) -> Result<()> {
        fs::create_dir_all(&self.dir).with_context(|| format!("cannot create {}", self.dir.display()))?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&self.dir, fs::Permissions::from_mode(0o700)).ok();
        }
        Ok(())
    }
}

// ----------------------------------------------------------------------------------------------------- saved login

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Config {
    pub url: String,
    /// An API key, for logins made with `biz login --password` (and every login before OAuth). Empty when `oauth` is set.
    #[serde(default)]
    pub api_key: String,
    /// A login made in the browser or with a device code: short-lived tokens that `oauth::bearer` refreshes as needed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub oauth: Option<OAuthLogin>,
    pub email: String,
    pub label: String,
    /// Start a background sync after every write. On unless you turn it off with `biz autosync off`.
    #[serde(default = "yes")]
    pub auto_sync: bool,
}

/// What an OAuth login keeps: the tokens, and what refreshing and signing out need.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct OAuthLogin {
    pub client_id: String,
    pub access_token: String,
    pub refresh_token: String,
    /// When the access token stops working, in seconds since 1970.
    pub expires_at: i64,
    pub token_url: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub revoke_url: Option<String>,
    pub scope: String,
}

fn yes() -> bool {
    true
}

pub fn load_config(paths: &Paths) -> Result<Option<Config>> {
    let path = paths.config();
    if !path.exists() {
        return Ok(None);
    }
    let text = fs::read_to_string(&path).with_context(|| format!("cannot read {}", path.display()))?;
    Ok(Some(serde_json::from_str(&text).with_context(|| format!("{} is not valid; run `biz login` again", path.display()))?))
}

/// The API key and the tokens are passwords: the file is readable by this user only.
pub fn save_config(paths: &Paths, config: &Config) -> Result<()> {
    paths.ensure_dir()?;
    write_private(&paths.config(), &serde_json::to_string_pretty(config)?)
}

fn write_private(path: &Path, text: &str) -> Result<()> {
    let temp = path.with_extension("tmp");
    let mut options = OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(&temp).with_context(|| format!("cannot write {}", temp.display()))?;
    file.write_all(text.as_bytes())?;
    file.sync_all()?;
    fs::rename(&temp, path).with_context(|| format!("cannot replace {}", path.display()))?;
    Ok(())
}

// ----------------------------------------------------------------------------------------------- small JSON files

fn load_json<T: DeserializeOwned + Default>(path: &Path) -> Result<T> {
    if !path.exists() {
        return Ok(T::default());
    }
    let text = fs::read_to_string(path).with_context(|| format!("cannot read {}", path.display()))?;
    serde_json::from_str(&text).with_context(|| format!("{} is not valid JSON", path.display()))
}

fn save_json<T: Serialize>(path: &Path, value: &T) -> Result<()> {
    let temp = path.with_extension("tmp");
    fs::write(&temp, serde_json::to_string_pretty(value)?).with_context(|| format!("cannot write {}", temp.display()))?;
    fs::rename(&temp, path).with_context(|| format!("cannot replace {}", path.display()))?;
    Ok(())
}

/// The newest release seen the last time biz asked GitHub, and when it asked (Unix seconds), so it asks only now and then.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct ReleaseCheck {
    pub checked_at: i64,
    pub latest: Option<String>,
    /// When biz last started an automatic update in the background (Unix seconds), so it tries at most now and then.
    #[serde(default)]
    pub auto_update_at: i64,
}

/// Choices that belong to this computer rather than to a login, so they survive `biz logout`.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Settings {
    /// Install a newer release in the background when biz notices one. Off unless you turn it on with `biz autoupdate on`.
    #[serde(default)]
    pub auto_update: bool,
}

/// What the last sync agreed on, plus changes made since that the CSV alone cannot show (when you edited or removed an
/// entry), so a sync can tell what to push.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct State {
    /// The server's clock at the start of the last sync; the next sync asks for changes after it.
    pub since: Option<String>,
    pub last_sync: Option<String>,
    /// Entries as they stood after the last sync, by id.
    pub known: BTreeMap<String, Known>,
    /// When entries were last changed here, for the ones this tool changed.
    pub touched: BTreeMap<String, String>,
    /// When entries were removed here, for the ones this tool removed.
    pub removed: BTreeMap<String, String>,
    /// Why the most recent sync failed, and when; cleared by the next success. Background syncs have nowhere else to say it.
    #[serde(default)]
    pub last_error: Option<String>,
    #[serde(default)]
    pub last_error_at: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Known {
    pub updated_at: String,
    pub fingerprint: String,
}

pub fn load_state(paths: &Paths) -> Result<State> {
    load_json(&paths.state())
}
pub fn save_state(paths: &Paths, state: &State) -> Result<()> {
    paths.ensure_dir()?;
    save_json(&paths.state(), state)
}
pub fn load_release_check(paths: &Paths) -> Result<ReleaseCheck> {
    load_json(&paths.release_check())
}
pub fn save_release_check(paths: &Paths, check: &ReleaseCheck) -> Result<()> {
    paths.ensure_dir()?;
    save_json(&paths.release_check(), check)
}
pub fn load_settings(paths: &Paths) -> Result<Settings> {
    load_json(&paths.settings())
}
pub fn save_settings(paths: &Paths, settings: &Settings) -> Result<()> {
    paths.ensure_dir()?;
    save_json(&paths.settings(), settings)
}
pub fn load_clients(paths: &Paths) -> Result<Vec<Client>> {
    load_json(&paths.clients())
}
pub fn save_clients(paths: &Paths, clients: &[Client]) -> Result<()> {
    paths.ensure_dir()?;
    save_json(&paths.clients(), &clients)
}
pub fn load_timer(paths: &Paths) -> Result<Option<Timer>> {
    let path = paths.timer();
    if !path.exists() {
        return Ok(None);
    }
    load_json::<Option<Timer>>(&path)
}
pub fn save_timer(paths: &Paths, timer: &Timer) -> Result<()> {
    paths.ensure_dir()?;
    save_json(&paths.timer(), timer)
}
pub fn clear_timer(paths: &Paths) -> Result<()> {
    match fs::remove_file(paths.timer()) {
        Err(error) if error.kind() != std::io::ErrorKind::NotFound => Err(error.into()),
        _ => Ok(()),
    }
}

// -------------------------------------------------------------------------------------------------------------- locks

// Two advisory file locks, which the operating system releases when a process ends, so a crash cannot leave one stuck.
//
// * the data lock covers every read-modify-write of time.csv and sync-state.json, and is only ever held for a few
//   milliseconds (never across a network call), so a write never waits on a slow sync;
// * the sync lock is held for a whole sync, so only one runs at a time. Others wait their turn.

/// Holds a lock until dropped.
pub struct Lock(#[allow(dead_code)] File);

fn open_lock(paths: &Paths, name: &str) -> Result<File> {
    paths.ensure_dir()?;
    OpenOptions::new().create(true).truncate(false).write(true).open(paths.lock_file(name)).with_context(|| format!("cannot open the {name} file"))
}

pub fn lock_data(paths: &Paths) -> Result<Lock> {
    let file = open_lock(paths, "data.lock")?;
    file.lock().context("cannot lock the time file")?;
    Ok(Lock(file))
}

/// Held while the saved tokens are refreshed, so two processes do not both spend the one refresh token. Waits its turn.
pub fn lock_auth(paths: &Paths) -> Result<Lock> {
    let file = open_lock(paths, "auth.lock")?;
    file.lock().context("cannot lock the saved login")?;
    Ok(Lock(file))
}

/// Waits up to `wait` for the sync lock; `None` means another sync was still running.
pub fn lock_sync(paths: &Paths, wait: Duration) -> Result<Option<Lock>> {
    let file = open_lock(paths, "sync.lock")?;
    let started = Instant::now();
    loop {
        match file.try_lock() {
            Ok(()) => return Ok(Some(Lock(file))),
            Err(TryLockError::WouldBlock) if started.elapsed() < wait => std::thread::sleep(Duration::from_millis(100)),
            Err(TryLockError::WouldBlock) => return Ok(None),
            Err(TryLockError::Error(error)) => return Err(error).context("cannot lock sync"),
        }
    }
}

// --------------------------------------------------------------------------------------------------------- time CSV

const HEADER: [&str; 9] = ["date", "time", "client id", "client", "minutes", "billable", "invoice", "description", "id"];

/// Reads the CSV. Columns are found by name, so you can reorder them. A row you added by hand may leave the id blank (it
/// gets one) and the billable column blank (it takes `default_billable` for that client, which is the client's own "time
/// is billable" setting). The second value says whether anything was filled in, so the caller should save it; that way
/// it stays the same from then on. A row that cannot be understood stops the read with its line number, so nothing is
/// ever silently dropped.
pub fn read_entries(path: &Path, default_billable: &dyn Fn(u64) -> bool) -> Result<(Vec<Entry>, bool)> {
    if !path.exists() {
        return Ok((Vec::new(), false));
    }
    let mut reader = csv::ReaderBuilder::new().flexible(true).trim(csv::Trim::All).from_path(path)
        .with_context(|| format!("cannot read {}", path.display()))?;
    let headers = reader.headers()?.clone();
    let column = |name: &str| headers.iter().position(|header| header.eq_ignore_ascii_case(name));
    for required in ["date", "client id", "minutes"] {
        if column(required).is_none() {
            bail!("{} has no \"{required}\" column", path.display());
        }
    }
    let (date_at, time_at, client_id_at, client_at) = (column("date"), column("time"), column("client id"), column("client"));
    let (minutes_at, billable_at, invoice_at, description_at, id_at) =
        (column("minutes"), column("billable"), column("invoice"), column("description"), column("id"));

    let (mut entries, mut filled_in) = (Vec::new(), false);
    for record in reader.records() {
        let record = record.with_context(|| format!("cannot read a row of {}", path.display()))?;
        let line = record.position().map_or(0, |position| position.line());
        let field = |index: Option<usize>| index.and_then(|index| record.get(index)).unwrap_or("").to_string();
        let problem = |what: &str| anyhow::anyhow!("{} line {line}: {what}", path.display());

        let date = NaiveDate::parse_from_str(&field(date_at), "%Y-%m-%d").map_err(|_| problem("the date must look like 2026-12-05"))?;
        let client_id: u64 = field(client_id_at).parse().map_err(|_| problem("the client id must be a number"))?;
        let minutes: u32 = field(minutes_at).parse().map_err(|_| problem("minutes must be a whole number"))?;
        if !(1..=MAX_MINUTES).contains(&minutes) {
            return Err(problem(&format!("minutes must be from 1 to {MAX_MINUTES}")));
        }
        let time = match field(time_at).as_str() {
            "" => None,
            text => Some(parse_time(text).ok_or_else(|| problem("the time must look like 14:05"))?),
        };
        let billable = match field(billable_at).to_lowercase().as_str() {
            "" => {
                filled_in = true;
                default_billable(client_id)
            }
            "yes" | "y" | "true" | "1" => true,
            "no" | "n" | "false" | "0" => false,
            _ => return Err(problem("billable must be yes or no")),
        };
        let invoice = match field(invoice_at).as_str() {
            "" => None,
            text => Some(text.parse::<u64>().map_err(|_| problem("the invoice must be a number"))?),
        };
        let uuid = match field(id_at).as_str() {
            "" => {
                filled_in = true;
                uuid::Uuid::new_v4().to_string()
            }
            text => uuid::Uuid::parse_str(text).map_err(|_| problem("the id is not valid; leave it blank to get a new one"))?.to_string(),
        };
        entries.push(Entry { uuid, date, time, client_id, client: field(client_at), minutes, billable, invoice, description: field(description_at) });
    }
    Ok((entries, filled_in))
}

fn to_csv(entries: &[Entry], with_header: bool) -> Result<String> {
    let mut writer = csv::WriterBuilder::new().terminator(csv::Terminator::Any(b'\n')).from_writer(Vec::new());
    if with_header {
        writer.write_record(HEADER)?;
    }
    for entry in entries {
        writer.write_record([
            entry.date.to_string(),
            entry.time.clone().unwrap_or_default(),
            entry.client_id.to_string(),
            entry.client.clone(),
            entry.minutes.to_string(),
            if entry.billable { "yes" } else { "no" }.to_string(),
            entry.invoice.map(|invoice| invoice.to_string()).unwrap_or_default(),
            entry.description.clone(),
            entry.uuid.clone(),
        ])?;
    }
    Ok(String::from_utf8(writer.into_inner().map_err(|error| anyhow::anyhow!("cannot write the CSV: {error}"))?)?)
}

/// Rewrites the whole file, oldest first, through a temporary file so a crash cannot leave half a CSV.
pub fn write_entries(path: &Path, entries: &[Entry]) -> Result<()> {
    let mut sorted = entries.to_vec();
    sorted.sort_by(|left, right| {
        (left.date, left.time.as_deref().unwrap_or(""), &left.uuid).cmp(&(right.date, right.time.as_deref().unwrap_or(""), &right.uuid))
    });
    let temp = path.with_extension("csv.tmp");
    fs::write(&temp, to_csv(&sorted, true)?).with_context(|| format!("cannot write {}", temp.display()))?;
    fs::rename(&temp, path).with_context(|| format!("cannot replace {}", path.display()))?;
    Ok(())
}

/// Adds one row at the end without rewriting the file: this is what keeps logging instant and leaves your own edits
/// and ordering alone.
pub fn append_entry(path: &Path, entry: &Entry) -> Result<()> {
    let existing = fs::read(path).unwrap_or_default();
    let mut text = String::new();
    if !existing.is_empty() && existing.last() != Some(&b'\n') {
        text.push('\n');
    }
    text.push_str(&to_csv(std::slice::from_ref(entry), existing.is_empty())?);
    let mut file = OpenOptions::new().create(true).append(true).open(path).with_context(|| format!("cannot write {}", path.display()))?;
    file.write_all(text.as_bytes())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(uuid: &str, date: &str, time: Option<&str>, minutes: u32) -> Entry {
        Entry {
            uuid: uuid.into(),
            date: NaiveDate::parse_from_str(date, "%Y-%m-%d").unwrap(),
            time: time.map(String::from),
            client_id: 7,
            client: "Acme, Inc.".into(),
            minutes,
            billable: true,
            invoice: None,
            description: "Wireframes, \"v2\"".into(),
        }
    }

    fn temp_file(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("biz-cli-test-{}-{name}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        dir.join("time.csv")
    }

    #[test]
    fn rows_round_trip_with_commas_quotes_and_blank_fields() {
        let path = temp_file("roundtrip");
        let mut archived = entry("22222222-2222-4222-8222-222222222222", "2026-12-04", None, 20);
        archived.billable = false;
        archived.invoice = Some(280);
        let entries = vec![entry("11111111-1111-4111-8111-111111111111", "2026-12-05", Some("14:05"), 90), archived];
        write_entries(&path, &entries).unwrap();
        let (read, assigned) = read_entries(&path, &|_| true).unwrap();
        assert!(!assigned);
        // Written oldest first.
        assert_eq!(read, vec![entries[1].clone(), entries[0].clone()]);
        let text = fs::read_to_string(&path).unwrap();
        assert!(text.starts_with("date,time,client id,client,minutes,billable,invoice,description,id\n2026-12-04,,7,"));
    }

    #[test]
    fn appending_adds_a_row_without_touching_the_rest_and_repairs_a_missing_final_newline() {
        let path = temp_file("append");
        append_entry(&path, &entry("11111111-1111-4111-8111-111111111111", "2026-12-05", Some("09:00"), 30)).unwrap();
        // A hand edit that left no trailing newline.
        let mut text = fs::read_to_string(&path).unwrap();
        text.pop();
        fs::write(&path, text).unwrap();
        append_entry(&path, &entry("22222222-2222-4222-8222-222222222222", "2026-12-06", None, 45)).unwrap();
        let (read, _) = read_entries(&path, &|_| true).unwrap();
        assert_eq!(read.len(), 2);
        assert_eq!(fs::read_to_string(&path).unwrap().matches("date,time").count(), 1);
    }

    #[test]
    fn hand_written_rows_get_ids_and_columns_can_move() {
        let path = temp_file("hand");
        fs::write(&path, "id,description,minutes,client id,date\n,Quick call,15,3,2026-12-01\n33333333-3333-4333-8333-333333333333,Planning,60,3,2026-12-02\n").unwrap();
        let (read, assigned) = read_entries(&path, &|_| true).unwrap();
        assert!(assigned);
        assert_eq!(read.len(), 2);
        assert_eq!(read[0].uuid.len(), 36);
        assert_eq!((read[0].description.as_str(), read[0].minutes, read[0].billable, read[0].time.clone()), ("Quick call", 15, true, None));
        assert_eq!(read[1].uuid, "33333333-3333-4333-8333-333333333333");
    }

    #[test]
    fn a_blank_billable_takes_the_clients_default_and_is_filled_in_for_good() {
        let path = temp_file("billable");
        fs::write(
            &path,
            "date,time,client id,client,minutes,billable,invoice,description,id\n\
             2026-12-01,,1,Retainer Co,30,,,typed by hand,11111111-1111-4111-8111-111111111111\n\
             2026-12-01,,2,Hourly Co,30,,,typed by hand,22222222-2222-4222-8222-222222222222\n\
             2026-12-01,,1,Retainer Co,30,yes,,said billable,33333333-3333-4333-8333-333333333333\n\
             2026-12-01,,2,Hourly Co,30,no,,said unbillable,44444444-4444-4444-8444-444444444444\n",
        )
        .unwrap();
        // Client 1 is a retainer client (time is not billable); client 2 is not.
        let (read, filled_in) = read_entries(&path, &|client_id| client_id != 1).unwrap();
        assert!(filled_in);
        assert_eq!(read.iter().map(|entry| entry.billable).collect::<Vec<_>>(), vec![false, true, true, false]);
        // Once written back the column is no longer blank, so a later change to the client's setting cannot rewrite history.
        write_entries(&path, &read).unwrap();
        let (again, filled_in) = read_entries(&path, &|_| true).unwrap();
        assert!(!filled_in);
        assert_eq!(again.iter().map(|entry| entry.billable).collect::<Vec<_>>(), vec![false, true, true, false]);
    }

    #[test]
    fn a_bad_row_stops_the_read_with_its_line_number() {
        let path = temp_file("bad");
        for (row, expected) in [
            ("2026-13-01,,1,Acme,30,yes,,x,", "the date must look like"),
            ("2026-12-01,,x,Acme,30,yes,,x,", "the client id must be a number"),
            ("2026-12-01,,1,Acme,0,yes,,x,", "minutes must be from 1 to 1440"),
            ("2026-12-01,25:00,1,Acme,30,yes,,x,", "the time must look like"),
            ("2026-12-01,,1,Acme,30,maybe,,x,", "billable must be yes or no"),
            ("2026-12-01,,1,Acme,30,yes,,x,not-a-uuid", "the id is not valid"),
        ] {
            fs::write(&path, format!("date,time,client id,client,minutes,billable,invoice,description,id\n{row}\n")).unwrap();
            let message = read_entries(&path, &|_| true).unwrap_err().to_string();
            assert!(message.contains("line 2") && message.contains(expected), "{row}: {message}");
        }
        fs::write(&path, "date,client id\n2026-12-01,1\n").unwrap();
        assert!(read_entries(&path, &|_| true).unwrap_err().to_string().contains("no \"minutes\" column"));
    }
}
