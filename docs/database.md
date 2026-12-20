# Database and seed data

The API uses MySQL. Production `DATABASE_URL` values must use the `mysql://`
scheme. Use `npm run local -- mysql` to open a MySQL client against the local
database.

## Schema migrations

The API applies schema changes itself on startup (and `npm run local -- db:setup` runs the same code). Changes live in
the ordered `migrations` list in `api/src/db/schema.js`; each entry runs once per database, under a MySQL advisory lock
so overlapping containers cannot race, and is recorded in the `schema_migrations` table only after it succeeds.

To change the schema, append an entry with the next number (`0002_add_something`) and an `up(connection)` function.
Never edit or reorder an entry that has shipped. MySQL commits DDL implicitly, so write each `up` so it is safe to
retry if the process dies partway through. `0001_baseline` creates every table and catches pre-migration databases up;
it is idempotent and must not grow.

## Client people

A client's contacts are its `people`: a JSON list of `{ name, email, include_on_invoices }`. Invoice emails go to the first
person included on invoices and are copied to the other included people. A client's `email` in API responses is that first
person's address; it is worked out, not stored.

Before people, a client had a `contact` name and up to three accounting emails (`email_accounting`, `_2`, `_3`).
Migration `0012` built people from them (email 1 took the contact's name; the others were named after their address) and
`0013` dropped the four columns. `api/src/db/legacy-people.js` keeps the conversion for those migrations and for importing
the old Rails database; nothing else reads those fields. The API ignores them if an older client still sends them.

## Seeding

On a fresh local stack, load the sample records with:

```bash
npm run local -- seed
```

The seed generates about three years of history relative to today: a set of sample
clients with their invoices and expenses across a wide range of amounts, recurring
invoice and expense rules (with their past runs already recorded, and one ended
rule), and scheduled one-off invoices from days to months ahead. It also logs about
three months of time entries across the clients, with times of day. Alpha Holdings is
the sample retainer client, so its time is unbillable, and time older than a month is
already archived on the client's next invoice.

The seed command creates the schema if needed and can be rerun on the same day
to refresh its sample records; to start over on a later day, reseed (below) or
reset the database first. It also creates `rob@seferdesign.com` with password
`example123` on first seed, with two-factor login disabled.

Related commands:

| Command | What it does |
| --- | --- |
| `npm run local -- reseed` | Drops every local table and loads fresh seed data. Asks first unless you pass `--yes`. |
| `npm run local -- seed-user` | Creates or preserves only the local sign-in account on an existing database, without changing sample records. |
| `npm run local -- seed-time` | Adds about three months of sample time entries (billable or unbillable per client, older ones archived on invoices) to a database that is already seeded. Safe to rerun; does nothing if they were already added. |
| `npm run local -- seed-recurring` | Adds the three original sample recurring expenses without reseeding or changing existing records. Safe to rerun. |
| `npm run local -- db:setup` | Adds the users and device-session tables to an existing API database. |

Existing accounts are never reset by rerunning the seed. Production user
seeding requires both `ALLOW_PRODUCTION_SEED=true` and `SEED_USER_PASSWORD`.

On an existing database, legacy user rows must be migrated before anyone can
sign in; preserve the Devise `encrypted_password` and encrypted OTP fields.

## Importing a legacy dump

To import a legacy live Rails/PostgreSQL dump into local MySQL, run:

```bash
npm run local -- import-live /absolute/path/to/dump.sql.gz
```

This loads the dump into a temporary PostgreSQL container and then runs the
reconciliation importer that maps data into the current MySQL schema.

By default, imported users have OTP disabled and legacy OTP secrets cleared so
you can sign in locally and re-enroll two-factor authentication with your local
`OTP_SECRET_ENCRYPTION_KEY`. To keep imported OTP data, set
`PRESERVE_IMPORTED_OTP=true` for that import run.

## Refreshing the screenshots

The screenshots in `docs/screenshots/` come from the demo seed data. To regenerate them:

```bash
npm run docs:screenshots            # asks before wiping the local database
npm run docs:screenshots -- --yes   # skip the confirmation
```

This starts the stack if needed, reseeds the local database, restarts the web
container, captures desktop (full page) and iPhone-sized mobile screenshots of
key pages into `docs/screenshots/` using Chrome through Playwright. It stops without replacing anything if a page fails to
load. The capture script is `scripts/screenshots.mjs`.
