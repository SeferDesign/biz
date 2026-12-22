# The Apple app (iPhone, iPhone Duo, iPad, Mac)

`apple/` holds **Biz**, one SwiftUI app for iOS 27 and macOS 27 (Swift 6, Xcode 27). It shows what the web app's
Overview, Clients, Invoices (with Recurring and Templates), Time (with Charts), Vendors, Expenses (with Recurring) and
Years sections show, and nothing from the Insights group, and it can make a few changes (below). The rest of creating
and editing records, and the Insights pages, are for later rounds of [#13](https://github.com/SeferDesign/biz/issues/13).

It talks to the same API as the web app (`<server>/v1/...`). There is no separate backend.

## What it can change

Online only (there is no offline queue; the `biz` command is the offline way to log time), and no deletes:

- **Time:** log a time entry (Time tab, or **Log Time** on a client) and edit one. The form matches the web app's: client,
  date, optional time of day, time spent (`90`, `1.5h`, `1h30m`, `1:30`, up to 24 hours), description, and Billable, which
  starts out as the client's "Time is billable" setting.
- **Invoices:** **Mark as Paid** (a paid date and payment method, defaulting to today and the client's preferred method)
  and **Send Invoice** for a draft that is not scheduled, which asks first and then emails the client's billing contacts
  (`POST /v1/invoices/:id/email`, which also marks the draft sent).
- **Triage:** dismiss an item on the Overview, and **Restore** all dismissed items.
- **Expenses, vendors, clients, years, invoice templates:** add and edit (New buttons on the lists, **Edit** on each
  record, **New Expense** on a vendor, and tapping a template). Each form follows the web app's form for that record
  (`web/lib/record-fields.js`): a client has its people (name, optional email, and whether invoice emails go to them: the first included is the recipient, the others are copied), payment terms and method, the time
  options and the address; a year takes its tax rate as a percentage, an annual goal and twelve monthly goals; a template
  can be for every client or one. - **Invoices:** **New Invoice** (the Invoices list, or on a client) and **Edit**. Client, date, description (with an
  **Insert Template** menu), line items (hours times rate is worked out; or type an amount), currency, and for a new one whether
  to keep a draft, **Send now** (asks first, then emails it), or, for a future date, schedule it for a send time; plus whether
  to archive the client's open time. The first line of a new invoice bills the client's open billable time at their rate, as on
  the web. Editing can also change the status (a draft moved to Sent is emailed, after asking). A line can be removed while
  editing; whole invoices cannot be deleted.
- **Recurring invoices and recurring expenses:** add, edit, and **Pause**/**Resume** (More menu on Invoices and Expenses).
  A rule's description and line descriptions keep their `{placeholders}` until each invoice is made.

After any save, every list and detail on screen reloads (`AppSession.dataVersion`). The server's validation messages are
shown in the form. When testing writes, use the local stack; `npm run local -- seed` puts the demo data back.

## Links into the app (`seferbiz://`)

The iPhone, iPad and Mac apps open `seferbiz://` links, so other apps, Shortcuts, notes or the terminal can link straight to
a record. iOS asks "Open in Biz?" the first time a link comes from another app; the Mac goes to the existing window.

| Link | Opens |
| --- | --- |
| `seferbiz://invoice/279` | that invoice (also `client/10`, `expense/5`, `vendor/2`, `time/126` for a time entry, `year/2026`) |
| `seferbiz://invoices` | a section: `overview`, `clients`, `invoices`, `time`, `vendors`, `expenses`, `years`, `settings` |
| `seferbiz://recurring-invoices` | `recurring-expenses`, `templates` and `time-charts` too |

The ids are the ones in the API and the web app's URLs (`https://biz…/invoices/279` is `seferbiz://invoice/279`). Names are
not case sensitive, and plural names work with an id (`invoices/279`).

It also speaks [x-callback-url](http://x-callback-url.com): `seferbiz://x-callback-url/invoice/279?x-success=other://done`
(the id may be `?id=279` instead of a path part). `x-success` is opened once the link has been followed, with `target=invoice/279`
added; `x-error` is opened with `errorCode` and `errorMessage` if the link cannot be followed (an unknown name or a bad id).
Callbacks may open other apps but never web pages or files. Without `x-error`, the app shows an alert. A link that arrives
before anyone is signed in is followed after sign-in. Links only navigate for now; they do not create or change anything,
so `x-cancel` is accepted and unused.

```bash
open "seferbiz://invoice/279"                                    # Mac
xcrun simctl openurl booted "seferbiz://client/10"               # a simulator
```

## Look

The Apple apps share one look with the web app, pm and the rest of Sefer Design Co.: the brand package's (`SeferBrand` and
`SeferUI`, from github.com/SeferDesign/brand, applied once with `.brandTheme(.biz)`). Calm and roomy rather than dense: 14 pt
text (a tenth larger on iPhone and iPad), a 28 pt page title, one 40 pt line per record (44 pt on a touch screen), hairline
dividers, capsule labels, a quiet sidebar, and one blue accent (`Theme.accent`, `AccentColor` in the asset catalog, written by
`brand accent biz`). Money in, money out and the goal are the brand's `success`, `danger` and muted roles, and chart series are
`chart-1` to `chart-5`.

- **Tokens and parts:** `UI/Theme.swift` (names the brand's colors, type and row heights; change a value in the brand's tokens,
  never there), `UI/Components.swift` (`StatusBadge`, `StatCard`, `EmptyState`, `MoneyRow`, `DetailForm`, `PageScroll`),
  `UI/ButtonStyles.swift` (`.quiet`, `.prominent`, `.hover`) and `SeferUI` (`Hairline`, `Chip`). A line between two parts of a page
  is `Hairline()`, never `Divider()`. `npm run lint` runs `brand literals apple` too: no color value or SF Symbol in the app.
- **Icons** are [Lucide](https://lucide.dev)'s, as on the web, never an SF Symbol: `Lucide("name")`, `Label("Title", icon: "name")`,
  `Button("Title", icon: "name")` (`UI/Icon.swift`). A new icon goes in the list in `scripts/lucide.py`; `make icons` rebuilds
  `Assets.xcassets/Lucide` (it downloads `lucide-static`, so needs `npm`).
- **Navigation:** a sidebar once the window is 700 pt wide or more (the Mac, an iPad, an unfolded Duo), a tab bar on a phone
  (`UI/RootView.swift`). The Mac has one window (`Window`, not `WindowGroup`), so a `seferbiz://` link never opens a second.
- **Project layout:** `App/` (the app and its scenes), `Core/` (models, API, platform differences in `Platform.swift`),
  `UI/` (SwiftUI), `Mac/` (AppKit and Mac-only code: Sparkle, the menu icons, `DebugSnapshots.swift`). New Swift files are picked
  up automatically (synchronised folders); do not edit `project.pbxproj` for them.

## Layout on each device

- **Folded iPhone Duo or any iPhone:** a tab bar (extra sections fall into More); each list opens its records one after
  the other.
- **Unfolded iPhone Duo, iPad, Mac:** a sidebar for the sections, and inside Clients, Invoices, Time, Vendors,
  Expenses and Years a list with the selected record beside it. Cards (Overview, Years) flow into as many columns as fit.
- On the Mac, Biz › Settings… and Command-comma open the standard Settings window (the same account, sign out and
  version screen as the Settings tab).
- Records link to each other (an invoice to its client, a year to its invoices, …) inside the detail side.
- The Duo's status icons and tab rail sit in a strip beside the content; the app only uses the safe area, so nothing
  needs special handling. Size classes inside a split view report `compact` on foldables, so layout decisions use the
  available width (adaptive grids, `NavigationSplitView`) and not the size class.

## Signing in

**Sign In** opens the Biz sign-in page in the system's web sign-in sheet (`ASWebAuthenticationSession`: a sheet on the
iPhone and iPad, a window on the Mac). The page is the web app's own, so saved passwords, passkeys and two-factor codes
work as they do in Safari, and the app never sees your password. It is OAuth with PKCE against the API (see
[Signing in apps with OAuth](authentication.md#signing-in-apps-with-oauth)):

1. The app finds the endpoints in the server's discovery document and registers this install as a client
   ("Biz app on …"), with `seferbiz://oauth/callback` as its redirect address.
2. The sheet opens `/oauth/authorize`. You sign in if needed and approve; the consent page offers **Read** (always) and
   **Write**, and the app asks for both. Write starts unticked (see [Scopes](mcp-server.md#scopes)): tick it, or the app can
   only read and every save fails with a "read-only" error.
3. The page sends the sheet back to `seferbiz://oauth/callback`, and the app trades the code for an access token (an hour)
   and a refresh token (30 days, renewed on every use), keeping both in the Keychain.

`APIClient` gets its token from `Credentials`, which refreshes it shortly before it expires and once more if the server
turns a request away with 401. Several requests that find the token expired together share one refresh, because a refresh
token works once. A refresh that fails because the server refused it (the device was disconnected) shows the sign-in
screen; a refresh that fails because you are offline does not.

Each device shows up under **Settings › Account › API Keys › Connected apps** on the web, where **Disconnect** signs it out
remotely. **Sign Out** in the app also revokes the connection on the server (best effort, so it works offline).

Installs from before this change hold an **API key** instead; it keeps working until you sign out, and signing in again
replaces it with OAuth tokens.

### Saved logins (1Password, iCloud Keychain)

The web sign-in sheet is Safari-backed, so iOS offers the saved `biz.seferdesign.com` login there (1Password fills through the same
Password AutoFill), and passkeys work. The app keeps its association with the web app's domain, which Password AutoFill and passkeys rely on. Two halves make that work:

- The app declares `webcredentials:biz.seferdesign.com` (`apple/SeferBiz/SeferBiz.entitlements`). Automatic signing adds the
  Associated Domains capability to the Apple developer account on the first signed build.
- The web app serves `/.well-known/apple-app-site-association` (`web/public/.well-known/`), naming
  `<team id>.com.seferdesign.biz`. `web/next.config.mjs` serves it as JSON and `web/proxy.js` keeps it public, because
  Apple fetches it without a session and refuses redirects.

Apple's CDN caches the file, so a new install can take a while to start suggesting the login. For a development build, add
`?mode=developer` to the entitlement value and turn on Settings › Developer › Associated Domains Development on the phone to
fetch the file directly. It only applies to the production domain; the local `biz.loc` stack is not reachable by Apple.
Changing the bundle identifier or team means changing the file too.

The server address defaults to `https://api.biz.seferdesign.com` and can be changed under **Server** on the sign-in
screen, for example to the local stack: `https://api.biz.loc:9443`.

## Working on it

Everything runs from `apple/` and follows the same pattern as the other Apple apps. Copy the sample environment first:

```bash
cd apple
cp .env.sample .env      # SIMULATOR_ID from `make simulators`, DEVICE_ID from `make devices` (comma-separate several)
```

Your Apple Team ID goes in `apple/SeferBiz/LocalSigning.xcconfig` (git-ignored): `DEVELOPMENT_TEAM = ABCDE12345`. In a git
worktree, where git-ignored files do not exist, the build scripts link to the main checkout's copy
(`scripts/local_signing.sh`), so a build from a worktree is signed with your team too (the Keychain, and so the sign-in,
belongs to the code signature; an ad hoc build cannot use it).
The bundle identifier is `com.seferdesign.biz` (`apple/Config/Base.xcconfig`).

| Command | What it does |
| --- | --- |
| `make dev` | Rebuilds and relaunches in the simulator on every edit; app data and the sign-in survive |
| `make run` | Builds the Debug Mac app (signed with your team when there is one) and opens it from `apple/build/`, without touching `/Applications` |
| `make icons` | Rebuilds the Lucide icons in the asset catalog from `scripts/lucide.py` ([Look](#look)) |
| `make install-simulator` | One build, install and launch in the `.env` simulator |
| `make install-iphone` | Builds, installs and launches on every `DEVICE_ID`; when a phone cannot be reached it sends the build over Tailscale instead (`IPHONE_FALLBACK=0` turns that off) |
| `make send-iphone`, `make send-iphone-stop` | Builds the iPhone app and serves an install page on your tailnet, with no cable and no TestFlight; `-stop` ends it ([below](#away-from-home)) |
| `make release-mac` | Builds the downloadable Mac app (Developer ID, notarized) and its update feed into `apple/build/release/` ([below](#downloadable-mac-app-and-automatic-updates)) |
| `make install-mac` | Builds the Release Mac app (incremental Swift compilation, so a rebuild after an edit takes seconds), installs it into `/Applications`, then installs the `biz` command ([cli.md](cli.md)) from the same checkout; `SKIP_CLI=1` leaves `biz` out |
| `make install-cli` | Installs just `biz`, at the same version as the app (needs Rust; without it `install-mac` still installs the app and says so) |
| `make install` | iPhone, Mac and `biz`, built side by side; each runs to the end even if another fails. Also works from the repository root |
| `make test` | Unit tests (Swift Testing) on the Mac; `make test-ios` runs them in the simulator |
| `make build-ios`, `make build-mac` | Debug builds, for checking that it compiles (the Mac one is signed with your team when `LocalSigning.xcconfig` has one) |
| `make check` | Script syntax and whitespace |
| `make beta-ios`, `make beta-mac`, `make beta` | Archive and upload to TestFlight (below) |

### Away from home

`make send-iphone` builds the iPhone and iPad app signed for development (the same Debug build as `make install-iphone`, in a folder of its own that is kept, so a rebuild takes seconds) and hands it to [tailflight](https://github.com/SeferDesign/tailflight), which serves an install page on your tailnet with `tailscale serve` (HTTPS with a real certificate, tailnet only, never public). Open the address it prints (`https://<this-mac>.<tailnet>.ts.net:38453`) on the iPhone with Tailscale on and tap **Install**; iOS installs the app over the one already there. The page shows the app's name and icon, its version, build and when it was built, and how to install.

Install tailflight once with `pipx install git+https://github.com/SeferDesign/tailflight` (or set `TAILFLIGHT` to a checkout's `bin/tailflight`). It needs Tailscale on the Mac with **HTTPS Certificates** turned on (admin console, DNS), the phone registered on your developer account (a first `make install-iphone` does that), and the Mac awake and online while it installs. It stops serving by itself after `OTA_MINUTES` (10; `0` keeps it up), and each send starts the time again; `make send-iphone-stop` ends it sooner. `OTA_PORT` (38453; never 443) and `OTA_LOCAL_PORT` (38454) change the ports, `OTA_BUILD=0 make send-iphone` serves the last build again (after a restart). A development profile lasts a year, so the app stops opening then until you send a new build.

CI does not build or test the Apple app (GitHub's `xcode-27` runner often never picked the job up). Before merging a change to `apple/`, run `make check`, `make test` and `make build-ios` from `apple/`.

Use a dedicated simulator for this app (`xcrun simctl create "Biz - iPhone Duo" com.apple.CoreSimulator.SimDeviceType.iPhone-Duo com.apple.CoreSimulator.SimRuntime.iOS-27-2-iPhone19-4`)
so its data stays apart from your other apps.

### Against the local stack

Start the stack and seed it ([README](../README.md#running-it-locally)), then sign in with `https://api.biz.loc:9443`.
The Mac trusts the certificate through mkcert. `make install-simulator` adds the mkcert root CA to the simulator's keychain
(when `mkcert` is installed), and the simulator shares the Mac's `/etc/hosts`. A physical iPhone cannot reach
`api.biz.loc`; use the production address there.

The web sign-in sheet needs the web app to keep its session in Safari, which the local `.loc` hostnames do not do in the
simulator (in testing, Safari there did not keep the session cookie the API sets for `biz.loc`, in the sheet or in Safari itself). In Debug builds only, the sign-in screen
therefore also has a **Sign in with a password** section that saves an API key, as older versions did, and is prefilled
from the launch environment, which saves typing:

```bash
SIMCTL_CHILD_SEFERBIZ_SERVER=https://api.biz.loc:9443 \
SIMCTL_CHILD_SEFERBIZ_EMAIL=rob@seferdesign.com \
SIMCTL_CHILD_SEFERBIZ_PASSWORD=example123 make install-simulator
```

### Version

The app reports the same release number as `biz --version` (`YYYY.MM.NNN`, see [operations.md](operations.md#releases-and-versions)),
shown under Settings › About. `scripts/version.sh` works it out the way `cli/install.sh` does: a checkout that is exactly
the newest release tag, with no uncommitted changes, is that release; anything else is `dev-<commit>`, like a manual deploy.
`make install-iphone`, `make install-mac` and the TestFlight builds stamp it; `make dev`, `make install-simulator` and plain
Xcode builds say `dev`. Set `BIZ_VERSION=2026.12.002` to force a number.

Apple's own version field only takes plain integers, so it gets the same number without the zero padding (`2026.12.2`) and
the exact string travels in the `BizVersion` Info.plist key. The build number is separate: a UTC timestamp on TestFlight builds.
To release the app at the version of a tag, check that tag out before running the install command.

### TestFlight

`make beta-ios` and `make beta-mac` archive a Release build, sign it, and upload it to App Store Connect
(`scripts/beta.sh`); `make beta` does both with one build number. The build number is a UTC timestamp, so each upload beats
the last. `BETA_UPLOAD=0 make beta-ios` exports the signed build into `apple/build/beta/` without uploading.

One-time setup: create the app in App Store Connect with bundle identifier `com.seferdesign.biz` (iOS and macOS),
create an API key (Users and Access › Integrations › Keys, App Manager role) and keep its `.p8` in
`~/.appstoreconnect/private_keys/`, then `cp .env.beta.sample .env.beta` and fill in `ASC_KEY_ID` and `ASC_ISSUER_ID`.
Xcode's export step fails with "Copy failed" when Homebrew's rsync shadows the system one, so `beta.sh` puts `/usr/bin` first.

### Downloadable Mac app and automatic updates

Besides TestFlight, every release has a Mac app anyone can download from its GitHub Release (`SeferBiz-<release>.zip`),
signed with Developer ID and notarized. That copy updates itself with [Sparkle](https://sparkle-project.org): it checks
every six hours and installs a new release when the app quits. **Settings › Updates** can switch off the installing (it then asks
first) and has **Check for Updates…**, which is also in the Biz menu. Builds from Xcode, `make install-mac` and
TestFlight have no update feed, so they never look for updates and show neither.

How it fits together:

- The Deploy workflow's `mac-app` job runs `scripts/release_mac.sh` (`make release-mac`) for each release and attaches the
  zip and `appcast.xml` to it. The app's feed is `https://github.com/SeferDesign/biz/releases/latest/download/appcast.xml`,
  which GitHub sends to the newest release's copy, so nothing else is hosted. A release whose `mac-app` job failed has no
  appcast, so until the next good release the apps find nothing (and say nothing).
- Only `release_mac.sh` sets the feed (`SPARKLE_FEED_URL`) and signs with `Config/Direct.entitlements`: the usual
  entitlements plus the sandbox exception Sparkle's installer needs, kept out of the TestFlight builds. Keep its shared
  entitlements in step with `SeferBiz/SeferBiz.entitlements`.
- Sparkle checks each update against `SPARKLE_PUBLIC_KEY` in `Config/Base.xcconfig`. The private key is in the
  maintainer's login keychain (account `seferbiz`, made with Sparkle's `generate_keys --account seferbiz`) and in the
  `SPARKLE_PRIVATE_KEY` secret. Losing it means shipping a new public key, which installed copies would reject: they
  would need one manual download.
- Sparkle compares build numbers, which are UTC timestamps (like TestFlight), so every release is higher than the last.
- The TestFlight Mac app and the downloaded one share a bundle identifier and data; keep one of them in `/Applications`.

Repository secrets the `mac-app` job needs (Settings › Secrets and variables › Actions); without them it skips with a notice:

| Secret | What |
| --- | --- |
| `DEVELOPER_ID_CERT_P12` | The "Developer ID Application" certificate and its private key, exported from Keychain Access as `.p12`, base64-encoded |
| `DEVELOPER_ID_CERT_PASSWORD` | The password chosen for that export |
| `DEVELOPER_ID_PROFILE` | A manually managed Developer ID provisioning profile for `com.seferdesign.biz` (the associated domains need one), base64-encoded |
| `ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_KEY_P8` | An App Store Connect API key, to notarize (the `.p8` file's contents) |
| `SPARKLE_PRIVATE_KEY` | The Sparkle private key (`generate_keys --account seferbiz -x key.txt`) |

To build one locally, `make release-mac` signs with your Xcode account (or with `DEVELOPER_ID_PROFILE` set to an installed
profile's name, as CI does) and notarizes with the `.env.beta` key; `SKIP_NOTARIZE=1` skips that for a trial build.
`FEED_URL` and `DOWNLOAD_URL` point a trial build at a local server, to try an update end to end.

## Code map

- `apple/SeferBiz/Core/`: `APIClient` (reads and writes), `AppSession` (sign-in, server address), `OAuth` (the sign-in
  requests and parsing), `Credentials` (the token, refreshed as needed), `Keychain`, the decoded `Models`, `Format` (US dollars, hours to the hundredth, UTC calendar days, like the web app),
  `Finance` and `TimeStats` (the run-rate, tax-estimate and time-chart maths ported from `web/lib/chart-data.js` and
  `web/lib/time-chart-data.js`).
- `apple/SeferBiz/App/`: the app entry point and `AppUpdater` (Sparkle, Mac only).
- `apple/SeferBiz/UI/`: one file per section, `Navigation.swift` (the `Route` every screen can link to, and
  `MasterDetail`), `Components.swift` (`Loaded`, `PagedList`, cards, rows).
- `apple/SeferBizTests/`: unit tests for formatting, decoding and the finance maths.

Models are `nonisolated` (the project defaults to main-actor isolation). The API sends MySQL booleans as `0`/`1` on some
routes and `true`/`false` on others, which `FlexBool` absorbs. Lists load 30 at a time with `page` and `page_size`
(the API allows up to 100); Clients' invoices, a vendor's expenses and the Years screens read whole collections, as the web app does.
