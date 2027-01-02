#!/usr/bin/env bash
# Replaces the biz database with a backup: restore.sh [latest|<s3 key>]
# The current database is first saved under pre-restore/. SKIP_PRE_RESTORE_DUMP=1 restores one that cannot be dumped.
set -euo pipefail

# No deploy may start the API, and no backup or patching reboot may run, while the database is half loaded. Same order
# as patch.sh.
exec 9>/var/lock/biz-deploy.lock
flock 9
exec 8>/var/lock/biz-backup.lock
flock 8

set -a
# shellcheck disable=SC1091
source /opt/biz/host.env
set +a

# The running API container (blue or green), looked up before anything is replaced.
api="$(jq -er .api /opt/biz/deploy-state.json)"

key="${1:-latest}"
if [[ "$key" == "latest" ]]; then
	key="$(aws s3api list-objects-v2 --bucket "$BACKUP_BUCKET" --prefix mysql/ \
		--query 'sort_by(Contents, &LastModified)[-1].Key' --output text)"
fi
if [[ -z "$key" || "$key" == "None" ]]; then
	echo "No backup found in s3://${BACKUP_BUCKET}/mysql/" >&2
	exit 1
fi

# Downloaded and checked before anything is stopped, so a wrong key or a broken download changes nothing.
dump="$(mktemp /opt/biz/restore.XXXXXX)"
trap 'rm -f "$dump"' EXIT
aws s3 cp "s3://${BACKUP_BUCKET}/${key}" "$dump" --only-show-errors
gunzip -t "$dump"

# The API's workers send whatever the database says is due, so it stays stopped until the checks below are done.
for container in biz-api-blue biz-api-green; do
	if docker container inspect "$container" >/dev/null 2>&1; then docker stop --time 70 "$container" >/dev/null; fi
done

# Kept apart from mysql/ (so "latest" never picks it) and from monthly/ (so it overwrites nothing).
if [[ "${SKIP_PRE_RESTORE_DUMP:-}" != 1 ]]; then
	saved="pre-restore/biz-$(date -u +%Y-%m-%dT%H%M%SZ).sql.gz"
	if ! docker exec biz-mysql sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysqldump -uroot --single-transaction --routines --triggers --set-gtid-purged=OFF --databases "$MYSQL_DATABASE"' |
		gzip -9 |
		aws s3 cp - "s3://${BACKUP_BUCKET}/${saved}" --only-show-errors; then
		docker start "$api" >/dev/null
		echo "Could not save the current database, so nothing was changed. To restore anyway: SKIP_PRE_RESTORE_DUMP=1 $0 $key" >&2
		exit 1
	fi
	echo "Saved the current database to s3://${BACKUP_BUCKET}/${saved}"
fi

trap 'echo "Restore failed; the API is still stopped. Fix the cause and run restore.sh again." >&2' ERR

gunzip -c "$dump" | docker exec -i biz-mysql sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysql -uroot'

query() {
	docker exec -i biz-mysql sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysql -uroot "$@" "$MYSQL_DATABASE"' sh "$@"
}
has_column() {
	[[ "$(query -N <<<"SELECT COUNT(*) FROM information_schema.columns
		WHERE table_schema = DATABASE() AND table_name = '$1' AND column_name = '$2'")" == 1 ]]
}

# Anything due in the restored data may already have gone out after the backup was made, so none of it is sent again
# automatically. The host's time zone is the business's (see deploy.sh). Old backups may predate these columns.
today="$(date +%F)"
now="$(date +%H:%M)"
if has_column recurring_invoice_rules next_date; then
	due="active AND (next_date < '$today' OR (next_date = '$today' AND run_time <= '$now'))"
	echo "Recurring invoices paused (check what was sent, then reactivate):"
	query --table <<<"SELECT id, name, client_id, next_date, run_time FROM recurring_invoice_rules WHERE $due;
		UPDATE recurring_invoice_rules SET active = FALSE WHERE $due;"
fi
if has_column invoices scheduled_date; then
	due="status = 'draft' AND paid = FALSE AND (scheduled_date < '$today' OR (scheduled_date = '$today' AND scheduled_time <= '$now'))"
	echo "Scheduled invoices unscheduled (check what was sent, then send or reschedule):"
	query --table <<<"SELECT id, client_id, cost, scheduled_date, scheduled_time FROM invoices WHERE $due;
		UPDATE invoices SET scheduled_date = NULL, scheduled_time = NULL WHERE $due;"
fi

docker start "$api" >/dev/null
echo "Restored s3://${BACKUP_BUCKET}/${key}"
