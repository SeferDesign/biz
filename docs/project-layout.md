# Project layout

- `Dockerfile`: multi-stage build with `api-local`, `api-production`, `web-local`, and `web-production` targets.
- `docker-compose.yml`: shared build definitions extended by the local and cloud files.
- `docker-compose.local.yml`: nginx (TLS), API, web, MySQL, AdminNeo, Mailpit.
- `docker-compose.cloud.yml`: production image definitions.
- `build.env`: versions and ports shared by every compose file.
- `.env.sample`: copy to `.env` for secrets and cloud endpoints.
- `api/`, `web/`, `company/`, `mcp/`: the Express API, the Next.js client, shared company details, and the MCP server (npm workspaces).
- `scripts/`: `local.sh` and `cloud.sh` (behind `npm run local` and `npm run cloud`), the live-database importer, and the screenshot tooling.
- `docs/`: this documentation and the generated screenshots.

## Resource requirements

`next build` and the Turbopack dev compiler need roughly 2 GB on their own. Give
the Docker VM at least 8 GB:

```bash
colima stop && colima start --cpu 4 --memory 8
```
