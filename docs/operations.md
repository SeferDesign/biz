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
