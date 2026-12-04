#!/usr/bin/env bash
# Reseeds the local database, then refreshes docs/screenshots and the README gallery.
# Usage: npm run docs:screenshots [-- --yes]   (--yes skips the reseed confirmation)
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(dirname "$SCRIPT_DIR")"
cd "$REPO_ROOT"

echo "==> Starting the local stack (if needed)"
bash scripts/local.sh start

echo "==> Reseeding the local database"
bash scripts/local.sh reseed "$@"

# The dev server can hold stale routes from before newer pages existed; restart it so every page resolves.
echo "==> Restarting the web container"
docker compose --env-file build.env -f docker-compose.local.yml restart web

echo "==> Capturing screenshots"
set -a
# shellcheck disable=SC1091
source build.env
[[ -f .env ]] && source .env
set +a
node scripts/screenshots.mjs
