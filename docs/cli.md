# The `biz` command line tool

`biz` tracks time from the terminal. It keeps everything in a readable CSV on your computer, so logging time is
instant and works without a network, and `biz sync` exchanges changes with the server whenever you like. Anything you
log shows up in the web app, and anything logged there or on another computer shows up in your CSV after a sync.

## Install

Two ways. Either way `biz` lands in `~/.cargo/bin`, so make sure that directory is on your `PATH`. A checkout builds it
from source, so that needs Rust (`cargo`, version 1.89 or newer). The install script downloads a prebuilt release on Linux; on
a Mac it builds from source too.

### Option 1: from a checkout of the repository

```bash
npm run cli:install        # same as: cargo install --path cli --locked --force --quiet
```

Run it again to upgrade after pulling new code. `npm run test:cli` runs the tests.

On a Mac, `make -C apple install-mac` installs the Biz app and then `biz` from the same checkout, and `make -C apple install-cli`
installs just `biz`; both stamp it with the same version as the app (the release number from a tagged checkout, otherwise
`dev-<commit>`; see [apple.md](apple.md#version)). `biz update` goes back to the latest release.

### Option 2: the raw install script (no checkout needed)

`cli/install.sh` in the repository installs or updates `biz` by itself. It needs git, plus curl and tar. It finds the latest
release. On Linux (Intel and ARM) it downloads the prebuilt `biz` the Deploy workflow attached to it (see
[Releases](operations.md#releases-and-versions)), checks its checksum, and installs it, with no Rust needed. On a Mac it
builds that release from source. This is the way to set up a new computer:

```bash
curl -fsSL https://raw.githubusercontent.com/SeferDesign/biz/master/cli/install.sh | bash
```

To read the script before running it, download it first:

```bash
curl -fsSL https://raw.githubusercontent.com/SeferDesign/biz/master/cli/install.sh -o install.sh
less install.sh
bash install.sh
```

To install another branch or tag, put its name in both the URL and `BIZ_REF`:

```bash
curl -fsSL https://raw.githubusercontent.com/SeferDesign/biz/my-branch/cli/install.sh | BIZ_REF=my-branch bash
```

When there is no prebuilt binary (a branch, a platform not built, a release whose files are not attached yet, a failed
checksum, or `BIZ_FROM_SOURCE=1`), it falls back to fetching just the `cli/` folder at that tag or branch and building it,
which does need Rust.

`BIZ_GIT_URL` (the repository to fetch from), `BIZ_FROM_SOURCE` and `CARGO_INSTALL_ROOT` (where `biz` is installed) can be set the same way.
`biz update`, below, downloads and runs this same script for you.

### Update

```bash
biz update
```

This downloads `cli/install.sh` from the repository (the copy on `master`), shows where it came from, asks before
running it, and then the script finds the **latest release**, downloads the prebuilt `biz` for this computer (Linux), and
replaces the installed copy (a few seconds). Add `--yes` to skip the question, or `--show` to read the script without running it. It
needs no saved login, so it still works if something else is broken. If there is no prebuilt binary it clones just the
`cli/` folder at that tag and builds it instead: the first build takes a minute; later ones reuse a build cache in
`~/.cache/biz-cli`. If the script fails, the installed copy is left as it was.

Things to know:

- `biz --version` prints the release it was built from, for example `biz 2026.12.001`. Releases are numbered
  `YYYY.MM.NNN` (see [Releases](operations.md#releases-and-versions)). The release workflow passes the number to the
  build of each prebuilt binary, and a source build by the install script gets it the same way (and is also stamped on its
  throwaway copy as `0.0.0+2026.12.001`, so even Cargo's "Compiling biz-cli v..." line shows the real release).
  `Cargo.toml` keeps the placeholder `0.0.0` and never needs bumping.
- Until the first release exists, and for `--branch NAME` (a branch), it builds that branch from source instead (a tag with
  attached binaries installs the binary). A build from
  a branch reports `dev-<commit>`, and a plain `cargo build` or `npm run cli:install` reports `dev`.
- `BIZ_REF`, `BIZ_GIT_URL`, and `CARGO_INSTALL_ROOT` change which branch or tag, repository, and install folder the script
  uses. If you change a dependency in `cli/Cargo.toml`, commit the updated `cli/Cargo.lock` too, because the script
  builds with `--locked`.

### Being told when you are behind

When you run `biz` in a terminal and your copy is not the latest release, it adds a line after the command's output:

```text
A newer release of biz is available: 2026.12.004 (this is 2026.12.001). Run `biz update` to install it.
```

It asks GitHub for the latest release at most every six hours (waiting two seconds at most) and keeps the answer in
`~/.biz/release-check.json`, so it costs nothing the rest of the time and is silent whenever it cannot reach GitHub. It
says nothing with `--json`, when the output is piped, in `biz update` and the background sync, or for a `dev` build. Set
`BIZ_NO_UPDATE_CHECK=1` to turn it off.

### Updating automatically

```bash
biz autoupdate on     # or off; leave it out to see the setting
```

With automatic updates on, the same check installs the newer release instead of only mentioning it: it starts
`biz update --yes` in the background and says so (`Updating biz to 2026.12.004 in the background ...`). The command you
ran is not slowed down, and the new copy is in place a few seconds later. It is off unless you turn it on, and it is a
setting of the computer (`~/.biz/settings.json`), not of the login, so it needs no sign-in and survives `biz logout`.

- On a Mac there is no prebuilt binary, so it only shows the reminder.
- It only ever installs a release's **prebuilt** binary (the install script runs with `BIZ_PREBUILT_ONLY=1`), never
  compiling in the background. A release whose binaries are not attached yet is simply tried again later.
- It starts an update at most every six hours, so a failed one is not retried on every command; until it succeeds the
  ordinary reminder shows instead.
- It runs only when the check does: in a terminal, not with `--json` or in a pipe, and not when `BIZ_NO_UPDATE_CHECK` is
  set. A `dev` build is never updated automatically; `biz update` moves it to the latest release.

## Sign in

```bash
biz login --url https://api.biz.localhost        # local stack
biz login --url https://api.biz.seferdesign.com # production
```

The address is asked for the first time (or taken from `--url`, `BIZ_API_URL`, or an earlier login) and saved in
`~/.biz/config.json`, so every later command knows where to point. To switch servers, run `biz login --url ...` again.

`biz login` signs in through the web page, so passkeys, saved passwords and two-factor codes work as they do on the web and
`biz` never sees your password. The sign-in page starts with **Write** unticked, so tick it to let `biz` log and sync time; with
only **Read** it can show your time but not save any. It is OAuth (see [Signing in apps with OAuth](authentication.md#signing-in-apps-with-oauth)),
in one of three ways:

| How | When | What happens |
| --- | --- | --- |
| **Browser** (the default) | You are at the computer | `biz` opens your browser on the Biz sign-in page and waits for it to be sent back to a temporary address on this computer. The address is also printed, in case no browser opens. |
| **Device code** (`--device`) | A terminal with no browser, such as an SSH session (chosen for you when `SSH_CONNECTION` or `SSH_TTY` is set, or a Linux machine has no display) | `biz` prints a code like `BCDF-GHJK` and a page address. Open it on any device, sign in, check the code matches, and approve; `biz` is waiting and finishes by itself. |
| **Password** (`--password`) | Scripts and CI | Asks for your email and password (and a two-factor code if you use one), creates an API key named "biz CLI on <this computer>", saves it, and discards the short-lived session. Also used whenever `BIZ_PASSWORD` is set. |

On the approval page you choose what this computer may do: **Read**, and **Write**, which `biz` needs to log and edit time.
Browser and device logins save short-lived tokens that `biz` renews on its own, and the computer shows up under
**Settings > Account > API Keys > Connected apps** on the web, where **Disconnect** signs it out. A command that runs while
the token is being renewed (a background sync, say) waits for the renewal instead of racing it. Then `login` runs a first
sync. **Every command except `login` requires a saved login.** The login lives in `~/.biz/config.json`, readable by you
only. `biz logout` forgets it locally and, for a browser or device login, disconnects the computer on the server too; it
keeps your time file. An API key from `--password` stays valid until you revoke it under Settings > Account > API Keys.
`BIZ_EMAIL`, `BIZ_PASSWORD`, and `BIZ_API_URL` are read when set, and `BIZ_NO_BROWSER=1` prints the sign-in address
without trying to open it.

A login made before this existed holds an API key, and keeps working. Run `biz login` again to switch to the browser sign-in.

## Everyday use

```bash
biz log acme 1h30m "Homepage wireframes"   # client (part of its name, or its id), duration, description
biz log acme 90 --date yesterday --time 2:05pm --unbillable
biz start acme "Phone call"                 # a timer; it keeps running when the terminal closes
biz stop                                    # logs the time, starting when the timer started
biz stop --duration 45m                     # for a timer you forgot (also --discard)
biz list                                    # the last 7 days; also --today --month --all -c CLIENT --open --archived
biz summary                                 # per client: open and archived, billable and unbillable hours
biz edit 3a9f --duration 2h --description "Wireframes v2"
biz rm 3a9f
biz sync
```

- **Durations:** `90` (minutes), `30m`, `1.5h`, `1h30m`, `1:30`. One entry is at most 24 hours.
- **Billable or not:** say nothing and the entry takes the client's **Time is billable** setting from the web app, so a
  retainer client's time is unbillable. Add `--billable` or `--unbillable` to override it for one entry (in `log`, `start`,
  and `edit`); the confirmation line always says which it chose. `biz sync` keeps each client's setting up to date, and
  a later change to the setting only affects time you log afterwards. The client list is saved by `biz sync`;
  `biz clients` shows it.
- **Entry ids:** `biz list` shows the first 8 characters; the first 4 are enough for `edit` and `rm`.
- **Times** are shown in 12-hour form and stored as 24-hour `HH:MM` in your computer's time zone.
- **Open and archived:** creating an invoice in the web app with its archive option (or a recurring invoice run whose rule has
  it on) archives the client's open time, and `biz sync` brings that back as `archived #<invoice>`.

## For other programs: `--json`

Add `--json` to any command and it prints **one JSON object** on stdout, nothing else, so something like a Raycast
extension can run it and parse the result. In this mode `biz` never asks a question: a password `login` needs `--url`, `--email`, and
`BIZ_PASSWORD` (a browser or `--device` login asks nothing either, but prints its instructions on stderr); `rm` and `update` need `--yes`; and `open` is unavailable (use `path`). The flag works before or after the
command name.

```bash
biz list --today --json
biz log acme 90 "Homepage wireframes" --json
```

Success is `{"ok": true, ...}` with exit status 0. Failure is `{"ok": false, "error": "...", "code": "..."}` with exit status
1 (or 2 for a mistyped command line), and stderr stays empty. The `code` is stable, so react to it instead of the English:

| `code` | Meaning |
| --- | --- |
| `not_signed_in` | There is no saved login. Run `biz login`. |
| `unauthorized` | The server rejected the sign-in or the saved key. Run `biz login`. |
| `offline` | The server could not be reached. Everything except `sync` still works. |
| `invalid_input` | A duration, date, time, client, or option was wrong (or `--yes` was missing). |
| `not_found` | No entry has that id, or the update script was not found. |
| `no_timer`, `timer_running` | `stop` with no timer, or `start` while one is running. |
| `busy` | Another sync was still running. |
| `update_failed` | The install script failed; `error` ends with the last lines of its output. |
| `usage` | The command line itself was wrong. |
| `error` | Anything else. |

What each command returns, besides `ok`:

| Command | Fields |
| --- | --- |
| `log`, `stop`, `edit` | `entry`, `auto_sync` (whether a background sync was started) |
| `rm` | `removed` (the entry that was deleted), `auto_sync` |
| `start`, `timer` | `timer` (`client`, `description`, `billable`, `started_at`, `elapsed_minutes`), or `null` when none is running |
| `stop --discard` | `discarded`, `timer` |
| `list` | `entries` (oldest first), `totals` (`entries`, `minutes`, `hours`, `billable_minutes`, `unbillable_minutes`) |
| `summary` | `clients` (open and archived minutes, billable and unbillable) and `totals` |
| `clients` | `clients` (`id`, `name`, `rate`, `time_billable`, `created_at`, `latest_invoice_at`; the last two are `null` when unknown, and `biz sync` fills them in) |
| `sync` | `sent`, `added`, `updated`, `removed`, `archived`, `clients_refreshed` |
| `status` | `entries`, `unsynced`, `last_sync`, `last_error` (`message`, `at`) or `null`, `auto_sync`, `timer` |
| `whoami` | `email`, `url`, `key_label`, `sign_in` (`oauth` or `api_key`), `scope`, `server` (`accepted`, `rejected`, `unreachable`, or `error`) |
| `autosync` | `auto_sync` |
| `autoupdate` | `auto_update` |
| `path` | `dir`, `time_file`, `config` |
| `login` | `email`, `url`, `key_label`, `method` (`browser`, `device`, or `password`), `sync` (as for `sync`) and `sync_error` |
| `update` | `updated`, `url`, `reference`, `output`; with `--show`, `script` instead |

An `entry` looks like this. `minutes` is the exact value; `hours` is rounded for display only, so add up `minutes` and
convert once at the end:

```json
{"id": "3a9f12bc", "uuid": "3a9f12bc-…", "date": "2026-12-05", "time": "14:05", "client_id": 7, "client": "Acme",
 "minutes": 90, "hours": 1.5, "duration": "1h 30m", "billable": true, "archived": false, "invoice": null,
 "description": "Homepage wireframes"}
```

`time` is 24-hour `HH:MM` (or `null`); format it however you like. `archived` is true once an invoice has archived the entry,
and `invoice` is that invoice's id.

## Where things are

`biz path` prints the folder (`~/.biz`, or `$BIZ_HOME`):

| File | What it is |
| --- | --- |
| `time.csv` | Your time: `date,time,client id,client,minutes,billable,invoice,description,id`. The same columns as the server's CSV export. |
| `config.json` | The saved login (private to you). |
| `sync-state.json` | What the last sync agreed on, so the next one knows what changed. |
| `clients.json` | The client list, for resolving names offline. |
| `timer.json` | The running timer, if any. |
| `data.lock`, `sync.lock` | Empty files used to keep two commands from stepping on each other. Safe to ignore. |

`biz open` opens `time.csv` in `$EDITOR`. **You can edit it by hand.** Change a row, delete a row, or add a row (leave `id`
blank and it gets one; `client` and `billable` can be blank too, and take the client's name and billable default) and the next `biz sync` sends it. Columns are found by name, so you can
reorder them. If a row can't be understood, the command stops and names the line, and nothing is lost. The `invoice`
column and the `id` come from the server; don't change them.

## Sync

**Every change syncs automatically.** After `log`, `stop`, `edit`, and `rm`, `biz` saves to your CSV first, then starts a
sync in the background and returns immediately, so it stays instant and works offline. If you are offline, nothing
breaks: the change waits, `biz status` says the last sync failed, and the next change (or `biz sync`) sends everything
that is waiting. `biz autosync off` turns it off (`on` turns it back on; `BIZ_NO_AUTO_SYNC=1` skips it for one command).

`biz sync` does the same thing by hand, and always asks the server, which is how you pick up what was logged on another
computer or in the web app. A sync sends every entry you added, changed, or removed, and fetches what changed elsewhere,
in one request. If two computers change the same entry, the later change wins, and deletes sync too.

A few things worth knowing:

- Keep working while a sync runs. Anything you log, edit, or delete in the meantime is kept and goes out with the next
  sync; a slow network never makes a write wait.
- Only one sync runs at a time; extra ones wait their turn, and finish quickly because there is nothing left to send.
- Automatic sync sends your changes (and brings back what changed on the server at the same moment). To pull other
  computers' work without making a change yourself, run `biz sync`, or add it to a schedule with `crontab -e`:

```
*/15 * * * * $HOME/.cargo/bin/biz sync >/dev/null 2>&1
```

The protocol is described in [time-tracking.md](time-tracking.md).

## Troubleshooting

- **"you are not signed in"**: run `biz login`.
- **"The server rejected this key" or "this computer was disconnected"**: the key was revoked, the computer was disconnected under
  Connected apps, or the database was reset; run `biz login` again.
- **A sync error naming an entry**: usually its client no longer exists. Fix it with `biz edit <id> --client ...` or in the CSV.
- **Certificate errors against the local stack**: `biz` trusts your system certificate store, so run `npm run local -- setup`
  once to install the local certificate authority.
