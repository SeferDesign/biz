# Operations

## Alerts

The CDK stack creates an SNS topic (`biz-prod` output `AlertsTopicArn`) with an email subscription to
`ALERT_EMAIL` (default: `ACME_EMAIL`). **AWS emails a confirmation link the first time; alerts are not delivered until it
is clicked.** Each alarm also emails when it returns to OK.

| Alarm | Fires when |
| --- | --- |
| `HostStatusCheckAlarm` | The EC2 instance fails its status checks for 10 minutes (or reports nothing). |
| `RootDiskAlarm` | The root volume is more than 80% full for 15 minutes. |
| `BackupStaleAlarm` | The last successful database backup is older than 26 hours, **or** the host stopped reporting for 30 minutes. |
| `InvoiceProblemsAlarm` | The API logged a recurring invoice that could not be created or sent, a scheduled invoice that could not be sent, a failure of the invoice worker, or a Stripe payment whose amount no longer matches its invoice (the payment is recorded and flagged in the change history, and the invoice stays unpaid). A metric filter on the container log group counts these lines; look in **History** for the invoice and in the container logs for the reason. |
| `AppHealthCheckAlarm`, `ApiHealthCheckAlarm` | Route 53 checks from outside AWS cannot reach `https://<app>/healthz` or `https://<api>/v1/health` for about 90 seconds. Only created in `us-east-1` when `HOSTED_ZONE_ID` is set. |

Disk usage and backup age come from `cdk/host/report-metrics.sh`, which `biz-metrics.timer` runs every five minutes and
which publishes to the `Biz/Host` CloudWatch namespace. `BackupAgeHours` is published only once a backup has succeeded,
so a new stack alarms until its first nightly backup completes.

Rough cost: about $0.10 per alarm per month, $0.30 per custom metric, and about $0.50 per Route 53 health check.

## Backups and restore verification

`biz-backup.timer` streams a gzipped `mysqldump` to the backup bucket nightly (08:00 UTC); objects expire after 30 days.
`cdk/host/restore.sh [latest|<key>]` restores one onto the live host.

A backup nobody has restored is only a hope, so the **Verify backup** workflow (`.github/workflows/verify-backup.yml`)
runs every Monday at 09:17 UTC. It assumes the read-only `biz-prod-github-backup-verify` role, downloads the newest
dump, loads it into a throwaway `mysql` container, and checks the key tables exist and the `users`, `clients` and
`invoices` tables have rows. It also fails if the newest backup is more than 36 hours old. A failed run is emailed by
GitHub. Run it on demand from the Actions tab, or locally with AWS credentials via `scripts/verify-backup.sh`. Set
`DUMP_FILE=/path/to/backup.sql.gz` to check a dump you already have.

The role is created by the CDK stack, so the first run only works after that stack change has been deployed.

## Database volume and snapshots

MySQL's data directory lives on a dedicated 10 GiB encrypted gp3 EBS volume (stack output `DataVolumeId`), mounted at
`/opt/biz/data` (data in `/opt/biz/data/mysql`). The volume is retained if the stack is deleted, has its own disk-usage
alarm (`DataDiskAlarm`), and is snapshotted daily at 09:30 UTC by Data Lifecycle Manager, keeping seven. Snapshots are
crash-consistent: MySQL recovers from one like it would from a power cut. They restore a whole database in minutes; the
nightly S3 dumps remain the way back from a logical mistake.

**First deploy after this change moves the data.** `cdk/host/deploy.sh` formats the new volume (only if it is blank),
mounts it, and, if the database still lives in the old `biz_mysql` Docker volume, takes a backup, stops MySQL cleanly,
copies the files across, and restarts it on the new volume. Expect about a minute of downtime once. If the backup or the
copy fails, MySQL keeps running on the old volume and the next deploy tries again. The old `biz_mysql` volume is left in
place as a fallback; once you are happy, free the space with `docker volume rm biz_mysql` on the host.

Once the move has happened a marker file (`/opt/biz/mysql-on-data-volume`) is written, and a deploy refuses to start
MySQL if the data volume is not mounted, rather than starting it on the stale old copy.

**Growing the volume:** raise `Size.gibibytes(10)` in `cdk/lib/biz-stack.ts`, deploy, then on the host run
`xfs_growfs /opt/biz/data`.

**Restoring from a snapshot:** create a volume from the snapshot in the instance's availability zone, stop `biz-mysql`,
unmount `/opt/biz/data`, swap the attached volume (CloudFormation owns the attachment, so update the stack to point at
the new volume or restore into the existing one by detaching it first), mount it, and start `biz-mysql`. For most
incidents, `cdk/host/restore.sh` with the latest S3 dump is simpler.

## Shutdown and timeouts

The API handles `SIGTERM` and `SIGINT` (what `docker stop` sends): it stops the background workers, stops accepting
connections, lets requests in flight finish, closes the database pool, and exits, forcing an exit after 8 seconds so it
beats Docker's 10-second kill. An uncaught exception is logged and handled the same way (exit status 1, so the restart
policy starts a fresh process); an unhandled promise rejection is only logged.

Every outbound call gives up rather than hanging: database connects after 10 seconds, SMTP connects and greetings after 10
and a silent SMTP socket after 30 (`api/src/email/transport.js`, shared by every mailer), Stripe calls after 20 seconds
(with two retries), and the MCP server's and the web app's calls to the API after 30 and 15 seconds.

## Releases and versions

Every deploy of the default branch is a release, numbered **`YYYY.MM.NNN`**: the year and month (UTC) and the count of
releases made that month, zero-padded to three digits (`2026.12.001`, `2026.12.002`, and `2027.01.001` for the next
month). `scripts/next-version.mjs` picks the number: one more than the highest tag already made for the month.

The **Deploy** workflow (`.github/workflows/deploy.yml`) does it in these steps:

1. `verify` (the CI workflow: lint, the CDK type-check, and every test, including the MySQL store tests) and `audit` run
   side by side. A push to the default branch skips `verify`, because the branch ruleset only merges a pull request whose
   `check` already passed on an up-to-date branch; a manual run on any other branch or tag still verifies first.
2. `deploy` works out the version, passes it to the image build as `APP_VERSION`, and deploys.
3. `release` runs only if the deploy succeeded. It creates the tag and a GitHub Release with generated notes, pointing at
   the commit that was deployed.
4. `cli-binaries` builds `biz` for macOS and Linux (Intel and ARM) stamped with the release number and attaches
   `biz-<release>-<target>.tar.gz` and its `.sha256` to the GitHub Release. `cli/install.sh` and `biz update` install those
   and fall back to building from source until they are attached.
5. `mac-app` builds the Mac app signed with Developer ID, notarizes it, and attaches `SeferBiz-<release>.zip` and the
   Sparkle `appcast.xml` to the GitHub Release, which is how installed copies update themselves (see
   [apple.md](apple.md#downloadable-mac-app-and-automatic-updates)). Until its signing secrets are set it only leaves a notice.
6. A manual run of the workflow from another branch deploys as `dev-<commit>` and does not tag anything.

Where the version shows up:

| Where | How |
| --- | --- |
| API | `GET /v1/health` (`version`) and the OpenAPI document (`info.version`) |
| Web app | `GET /healthz` (`version`) and the account menu in the sidebar (**Version ...**) |
| MCP server | the server version it reports when a client connects |
| `biz` command line tool | `biz --version`, and a reminder in a terminal when it is behind; `biz update` installs the latest release's prebuilt binary (see [cli.md](cli.md)) |
| Apple app | Settings › About; the downloadable Mac app is built at the release and updates itself; the install and TestFlight scripts stamp the newest release when the checkout is exactly that release, otherwise `dev-<commit>` (see [apple.md](apple.md#version)) |

Locally and in tests the version is `dev`. The `package.json` and `Cargo.toml` versions are placeholders, not the release
number: npm and Cargo only accept semver, which forbids the leading zeros in `2026.03.001`.

A new release number changes only the last layer of each image (`ARG APP_VERSION` sits after the dependency install and
the Next.js build in the Dockerfile), so it does not slow the build, but it does mean every deploy replaces the running
containers.

## Rolling back

A merge to the default branch deploys on its own, so know the way back before you need it.

- **Normal path: revert and merge.** Open a pull request that reverts the bad change (`git revert <merge commit>`), merge it, and
  the Deploy workflow ships it as the next release. This is the route to use unless the site is down.
- **Faster, from an older release.** In **Actions › Deploy › Run workflow**, choose the previous release's tag (the dialog lists
  tags as well as branches). That rebuilds and deploys that exact commit as `dev-<commit>`, with `verify` first, and does not
  tag anything. Revert on the default branch afterwards, or the next merge deploys the bad change again.
- **A failed deploy rolls itself back.** `cdk/host/deploy.sh` only switches traffic to the new containers once their health
  checks pass; otherwise the previous ones keep serving. The cases above are for a release that passes its health checks and is
  still wrong.
- **Database changes do not roll back.** Schema migrations only run forward, so after a rollback the database keeps whatever
  the bad release's migration did, and older code may not understand it (for example, the release that hashed API keys left
  them unreadable to code from before it). Check `api/src/db/schema.js` for new migrations before rolling back past one. Use
  the backups (`cdk/host/restore.sh`, above) only for damaged data, not to undo a release.
