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
