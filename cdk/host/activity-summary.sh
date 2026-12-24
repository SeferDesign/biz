#!/usr/bin/env bash
set -euo pipefail

period="${1:-}"
case "$period" in
        weekly|monthly) ;;
        *) echo "Usage: $0 <weekly|monthly>" >&2; exit 2 ;;
esac

# Deploys alternate between biz-api-blue and biz-api-green; the state file names the running one.
api="$(jq -er .api /opt/biz/deploy-state.json)"
docker exec "$api" node /app/api/src/jobs/activity-summary.js "$period"
