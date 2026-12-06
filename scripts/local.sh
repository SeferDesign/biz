#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(dirname "$SCRIPT_DIR")"

usage() {
	cat <<'EOF'
Usage: npm run local -- <command> [arguments]

Commands:
  setup                Install the mkcert CA, generate certs, add the /etc/hosts entry
  start                Start the local stack
  restart              Rebuild images and restart the local stack
  stop                 Stop the local stack (keeps volumes)
  build                Build local images without starting
  pull                 Pull the third-party images
  urls                 Print the local URLs
  ps                   Show container status
  logs [service]       Tail logs (all services by default)
  test                 Run the API test suite inside the container
	db:setup             Create the local MySQL tables
	seed                 Load the legacy sample records into MySQL
	reseed [--yes]       Wipe every local table and load fresh seed data (asks first unless --yes)
	seed-recurring       Add sample recurring expenses without reseeding other records
	seed-time            Add sample time entries without reseeding other records
	seed-user            Create or preserve the local sign-in account
	import-live <path>   Import a PostgreSQL Rails dump and reconcile into local MySQL
  sh <service> [cmd]   Open a shell (or run a command) in a service container
	mysql [arguments]    Open the MySQL client against the local database
  reset                Recreate the stack and wipe volumes
  clean                Remove local and cloud compose resources including images
EOF
}

if [[ "$#" -eq 0 || "$1" == "-h" || "$1" == "--help" ]]; then
	usage
	[[ "$#" -gt 0 ]] && exit 0
	exit 2
fi

command_name="$1"
shift

load_local_env() {
	if [[ -f "$REPO_ROOT/.env" ]]; then
		set -a
		# shellcheck disable=SC1091
		source "$REPO_ROOT/.env"
		set +a
	fi
}

# The values compose sees: build.env, overridden by anything exported from .env.
print_urls() (
	set -a
	# shellcheck disable=SC1091
	source "$REPO_ROOT/build.env"
	# shellcheck disable=SC1091
	[[ -f "$REPO_ROOT/.env" ]] && source "$REPO_ROOT/.env"
	set +a
	local web="https://${APP_DOMAIN}:${HTTPS_PORT}" api="https://${API_DOMAIN}:${HTTPS_PORT}"
	printf '\nLocal URLs\n'
	printf '  %-12s %s\n' 'Web' "$web" 'API' "$api/v1" 'API docs' "$api/v1/docs" \
		'AdminNeo' 'http://127.0.0.1:9082' 'Mailpit' 'http://127.0.0.1:18026'
	printf '\nDirect, without the TLS proxy\n'
	printf '  %-12s %s\n' 'Web' 'http://127.0.0.1:9002' 'API' 'http://127.0.0.1:9001/v1' \
		'MySQL' 'mysql://biz:biz@127.0.0.1:9432/biz_db_development' 'SMTP' '127.0.0.1:11026'
	printf '\nSign in at %s\n\n' "$web"
)

compose_local() {
	docker compose --env-file "$REPO_ROOT/build.env" -f "$REPO_ROOT/docker-compose.local.yml" "$@"
}

case "$command_name" in
	setup)
		exec bash "$REPO_ROOT/docker/setup-local-ssl.sh" "$@"
		;;
	start)
		load_local_env
		compose_local up -d --pull missing
		print_urls
		;;
	urls)
		print_urls
		;;
	restart)
		load_local_env
		compose_local up -d --build --remove-orphans
		compose_local restart nginx
		print_urls
		;;
	stop)
		load_local_env
		compose_local down --remove-orphans
		;;
	build)
		load_local_env
		compose_local build "$@"
		;;
	pull)
		compose_local pull
		;;
	ps)
		compose_local ps
		;;
	logs)
		compose_local logs -f "$@"
		;;
	test)
		load_local_env
		compose_local exec api npm test
		;;
	db:setup)
		load_local_env
		compose_local exec api npm run db:setup --workspace @seferbiz/api
		;;
	seed)
		load_local_env
		compose_local exec api npm run db:seed --workspace @seferbiz/api
		;;
	reseed)
		load_local_env
		if [[ "${1:-}" != "--yes" && "${1:-}" != "-y" ]]; then
			if [[ ! -t 0 ]]; then
				printf 'reseed deletes all local data; pass --yes to confirm.\n' >&2
				exit 2
			fi
			read -r -p "This deletes ALL data in the local database and loads fresh seed data. Continue? [y/N] " answer
			[[ "$answer" =~ ^[Yy]$ ]] || { printf 'Cancelled.\n'; exit 1; }
		fi
		drop_statements="SELECT CONCAT('DROP TABLE IF EXISTS \`', table_name, '\`;') FROM information_schema.tables WHERE table_schema = 'biz_db_development'"
		{
			printf 'SET FOREIGN_KEY_CHECKS=0;\n'
			compose_local exec -T db mysql -ubiz -pbiz -N -e "$drop_statements" 2>/dev/null
		} | compose_local exec -T db mysql -ubiz -pbiz biz_db_development 2>/dev/null
		compose_local exec -T api npm run db:seed --workspace @seferbiz/api
		;;
	seed-user)
		load_local_env
		compose_local exec api npm run db:seed-user --workspace @seferbiz/api
		;;
	seed-time)
		load_local_env
		compose_local exec api npm run db:seed-time --workspace @seferbiz/api
		;;
	seed-recurring)
		load_local_env
		compose_local exec api npm run db:seed-recurring --workspace @seferbiz/api
		;;
	import-live)
		load_local_env
		exec bash "$REPO_ROOT/scripts/import-live-db.sh" "$@"
		;;
	sh)
		load_local_env
		service_name="${1:-api}"
		shift || true
		if [[ "$#" -eq 0 ]]; then
			compose_local exec "$service_name" bash
		else
			compose_local exec "$service_name" "$@"
		fi
		;;
	mysql)
		load_local_env
		compose_local exec db mysql -ubiz -pbiz biz_db_development "$@"
		;;
	reset)
		load_local_env
		compose_local down -v --remove-orphans
		compose_local up -d --build --pull missing
		print_urls
		;;
	clean)
		docker compose --env-file "$REPO_ROOT/build.env" -f "$REPO_ROOT/docker-compose.local.yml" down --rmi all -v --remove-orphans
		docker compose --env-file "$REPO_ROOT/build.env" -f "$REPO_ROOT/docker-compose.cloud.yml" down --rmi all -v --remove-orphans
		;;
	*)
		printf 'Unknown local command: %s\n\n' "$command_name" >&2
		usage >&2
		exit 2
		;;
esac
