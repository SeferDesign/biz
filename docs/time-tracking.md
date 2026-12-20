# Time tracking

Time entries log time against a client: a date, an optional **time of day** (24-hour `HH:MM` in the business time
zone; it defaults to now when you log an entry and can be left blank), **whole minutes** (1 to 1440 per entry), an optional description, and a
billable flag. Minutes are what is stored and synced, so totals are exact; the web app converts to hours (2 decimals)
only for display and accepts `90`, `1.5h`, or `1h30m` when you enter a duration. The web app has a **Time** section,
and `/v1/time-entries` is the API (see `openapi.yaml`).

## Time is internal

Logged time is for you only. Someone who opens a client link or an invoice link can reach only the client, its
invoices, and one invoice with its lines and payment options. They cannot reach any time route (every `/v1/time-entries`
route, search, history, recurring invoices, and the dashboard answer `401`), and what they can see is a fixed whitelist of
fields that includes no time field and none of the client's time settings. The invoice itself still shows what you chose
to bill, such as an "Hourly Work" line with its hours and rate; nothing says whether time was billable, unbillable, or
archived. A test (`a client or invoice link can neither reach nor see anything about logged time`) checks all of this
and fails if a time field is ever added to what a link exposes.

## Where to find it

- **Web app:** the **Time** section (list with Open/Archived and Billable/Unbillable filters, and the log, detail, and edit
  pages), the client page (open billable, open unbillable, and archived time, plus the client's time settings), the
  invoice form (the **Logged time** checkbox, and a first "Hourly Work" line for the client's open billable time), the
  recurring invoice form, and the command palette (**Log time**, quick views, and time entries in search).
- **Log time page:** below the form, a table of all **open time** (not yet archived on an invoice): one row per client with
  billable hours (in bold), unbillable hours and a total, and a totals row. The Apple app's **Log Time** sheet shows the
  same table. It reads `GET /v1/time-entries/summary`; the `biz summary` command and the MCP `get_time_summary` tool give
  the same figures.
- **Charts:** **Time > Charts** (`/time/charts`) shows what you logged as a GitHub-style **calendar**, a stacked
  **timeline** (by day, week, or month), a per-**client** breakdown, and a **weekday** profile. Pick a period (30 days to all
  time, or any from/to dates), any number of clients (none means all), and billable or unbillable time. Filters live in the
  URL, so a filtered chart can be bookmarked; clicking a client in the breakdown opens its calendar. It reads the same
  `/v1/time-entries` list as the Time section, so it is internal like the rest of time tracking.
- **Terminal:** the `biz` command, which keeps a local CSV and syncs in the background. See [cli.md](cli.md).
- **API:** `/v1/time-entries` (see `openapi.yaml`), described below.

## Billable, unbillable, open, archived

Every entry is **billable** or **unbillable** (retainer clients, internal time), and **open** or **archived**:

- A client's **Time is billable** setting (on by default) decides what new time starts as. For a retainer client, turn
  it off and everything tracked for them is unbillable unless an entry says otherwise. It applies to time logged
  afterwards, and to synced entries that don't say.
- Creating an invoice with `archive_time: true` (the web form's **Archive time** checkbox) **archives all of that
  client's open time, billable and unbillable**, so the client's open totals go back to zero. Nothing is deleted: the
  entries keep their history, deleting the invoice reopens them, and `invoice_id` shows which invoice archived each one.
- A client's **Archive time when an invoice is created** setting (on by default) sets that checkbox's starting value.
  Invoices created through the API only archive time when they send `archive_time: true`.
- A **recurring invoice rule** has the same option, `archive_time`. A new rule starts with the client's setting (the form
  shows it checked or not accordingly; through the API it is the default when you leave it out), and each invoice the rule
  creates archives the client's open time dated up to the invoice date. Rules that existed before this option keep leaving
  time open.
- A new invoice for a client with open, billable time starts with a first line item, "Hourly Work", for that time
  rounded up to the next half hour (at least 1 hour).
- `GET /v1/time-entries/summary` returns each client's open and archived minutes, billable and unbillable.

## Syncing offline clients

The `biz` command line tool is the main sync client (see [cli.md](cli.md)). This section describes the protocol it uses.

A client that keeps its own local copy (a CLI, a native or mobile app) syncs with one call,
`POST /v1/time-entries/sync`, instead of calling the CRUD endpoints:

```json
{ "since": "2026-12-05T20:00:00.000Z", "entries": [ { "uuid": "…", "client_id": 82, "date": "2026-12-05",
  "minutes": 90, "description": "Wireframes", "billable": true, "updated_at": "2026-12-05T21:14:00.000Z" } ] }
```

- Every entry has a **uuid** the client makes up when it creates the entry offline. Entries made on the server (web,
  API) get one too.
- **updated_at** is when that device last changed the entry. The server keeps the version with the later one, so
  repeating a request, or two devices editing the same entry, never duplicates or loses the newer edit. A tie keeps what
  the server already has, and the order of entries inside one request never changes the result. Edits made on the
  server (web, API, archiving time on an invoice) are stamped with the server's clock, so a device edit has to be
  newer than that to win; a device clock up to 10 minutes ahead is tolerated, and anything further ahead is rejected.
- **Deleting** sends `{ "uuid", "updated_at", "deleted_at" }`. The server keeps a tombstone so the delete reaches every
  other device. A later `updated_at` without `deleted_at` brings the entry back. A client that still has logged time cannot
  be deleted (the API answers `409`): deleting it would remove its entries and tombstones outright, and devices that had not
  synced yet would keep entries for a client that no longer exists. Delete the time first.
- The response is `{ server_time, applied, entries }`: everything the server changed at or after `since` (inclusive, so a change in the same millisecond is never missed; entries you just pushed come back too), tombstones
  included. Save `server_time` and send it as `since` next time; leave `since` out to pull everything.
- `invoice_id` is owned by the server. It comes back on pull, and is ignored if a client sends it.
- The request is all or nothing: one invalid entry gives a `400` naming `entries[index]` and applies none of them.

## CSV

`GET /v1/time-entries/csv` (same `client_id`, `from`, `to`, and `billable` filters as the list) downloads one row per
entry, oldest first: `date, time, client id, client, minutes, billable, invoice, description, id`. `invoice` is the invoice
id once billed, and the last column is the sync uuid.
