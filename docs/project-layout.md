# Project layout

- `Dockerfile`: multi-stage build with `api-local`, `api-production`, `web-local`, and `web-production` targets.
- `docker-compose.yml`: shared build definitions extended by the local and cloud files.
- `docker-compose.local.yml`: nginx (TLS), API, web, MySQL, AdminNeo, Mailpit.
- `docker-compose.cloud.yml`: production image definitions.
- `build.env`: versions and ports shared by every compose file.
- `.env.sample`: copy to `.env` for secrets and cloud endpoints.
- `api/`, `web/`, `company/`, `mcp/`: the Express API, the Next.js client, shared company details, and the MCP server (npm workspaces).
- `web/app/(app)/` is the signed-in app (and the public invoice and payment pages), with the sidebar shell in its layout; `web/app/(auth)/` holds the sign-in, password-reset and OAuth consent pages, which have no shell. `web/proxy.js` checks the session once per request and passes the user to the layout.
- `api/src/db/store.js` and `api/src/db/store/`: the MySQL store. One module per resource (`invoices.js`, `expenses.js`, `users.js`, …) holds that resource's queries; `store.js` mixes them into the single `MySqlStore` class, and `shared.js` holds the helpers they share.
- `cli/`: the `biz` command, a Rust program for offline-first time tracking. It is not part of the npm workspaces or the Docker images; install it with `npm run cli:install` and see [cli.md](cli.md).
- `apple/`: the Sefer Biz app for iPhone, iPhone Duo, iPad and Mac (SwiftUI, one Xcode project). It is not part of the npm workspaces or the Docker images; see [apple.md](apple.md).
- `tests/`: the cross-cutting tests, and a map of every test suite in the repository ([tests/README.md](../tests/README.md)). `tests/e2e/` holds the Playwright smoke tests (sign-in, key pages, time tracking, creating, editing and deleting records, marking an invoice paid, and the public payment pages) that drive Chrome against the running, seeded local stack; run `npm run test:e2e` after `npm start` and a seed. They are not part of `npm test` or CI because they need the Docker stack.
- `scripts/`: `local.sh` and `cloud.sh` (behind `npm run local` and `npm run cloud`), the live-database importer, and the screenshot tooling.
- `docs/`: this documentation and the generated screenshots.

## Resource requirements

`next build` and the Turbopack dev compiler need roughly 2 GB on their own. Give
the Docker VM at least 8 GB:

```bash
colima stop && colima start --cpu 4 --memory 8
```
