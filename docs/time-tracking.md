# Time tracking

Time entries log hours against a client: a date, hours (more than 0, at most 24 per entry), an optional description,
and a billable flag. The web app has a **Time** section, and `/v1/time-entries` is the API (see `openapi.yaml`).

## Syncing offline clients

A client that keeps its own local copy (a CLI, a native or mobile app) syncs with one call,
`POST /v1/time-entries/sync`, instead of calling the CRUD endpoints:

```json
{ "since": "2026-12-05T20:00:00.000Z", "entries": [ { "uuid": "…", "client_id": 82, "date": "2026-12-05",
  "hours": 1.5, "description": "Wireframes", "billable": true, "updated_at": "2026-12-05T21:14:00.000Z" } ] }
```

- Every entry has a **uuid** the client makes up when it creates the entry offline. Entries made on the server (web,
  API) get one too.
- **updated_at** is when that device last changed the entry. The server keeps the version with the later one, so
  repeating a request, or two devices editing the same entry, never duplicates or loses the newer edit.
- **Deleting** sends `{ "uuid", "updated_at", "deleted_at" }`. The server keeps a tombstone so the delete reaches every
  other device. A later `updated_at` without `deleted_at` brings the entry back.
- The response is `{ server_time, applied, entries }`: everything the server changed after `since`, tombstones
  included. Save `server_time` and send it as `since` next time; leave `since` out to pull everything.
- The request is all or nothing: one invalid entry gives a `400` naming `entries[index]` and applies none of them.

## CSV

`GET /v1/time-entries/csv` (same `client_id`, `from`, `to`, and `billable` filters as the list) downloads one row per
entry, oldest first: `date, client id, client, hours, billable, description, id`. The last column is the sync uuid.
