# MCP server

The repository includes a stdio MCP server for calling the Biz REST API:

```bash
BIZ_API_URL=https://api.biz.localhost/v1 \
BIZ_API_TOKEN=local-development-api-token \
npm run mcp
```

Set `BIZ_API_TOKEN` to an API key or bearer token. The server provides specific tools for the everyday jobs (below), and
nothing else: there is no generic "call any path" tool.

## Tools

Each tool has typed inputs, a description written for a model, and annotations that say whether it only reads or changes
things, so a client can let the read tools run without asking and ask before the others. They are thin wrappers over the REST
API, which validates the values, enforces the token's scopes and records the change history.

**Read** (`GET` only): `list_clients`, `get_client`, `list_client_invoices`, `list_invoices`, `get_invoice`,
`get_invoice_lines`, `list_time_entries`, `get_time_summary`, `list_expenses`, `get_expense`, `list_vendors`, `get_vendor`,
`list_years`, `get_year`, `get_schedule_c`, `get_invoice_payments`, `list_recurring_invoices`, `list_recurring_expenses`, `list_history`,
`get_dashboard`, and `search`. Lists are paged (25 by default, up to 100).

**Write** (need the `write` scope):

| To | Tools |
| --- | --- |
| Time | `log_time`, `update_time_entry` |
| Clients | `create_client`, `update_client` |
| Vendors | `create_vendor`, `update_vendor` |
| Expenses | `create_expense`, `update_expense` |
| Invoices | `create_invoice`, `update_invoice`, `replace_invoice_lines`, `mark_invoice_paid`, `email_invoice` |
| Recurring rules | `set_recurring_invoice_active`, `set_recurring_expense_active` (pause or resume) |

A client's `people` (its contacts: a name, an optional email, and `include_on_invoices`) is one list that `create_client` and `update_client` replace as a whole. `email_invoice` sends to the first person included on invoices and copies the other included people. The update tools take only the fields to change; for a field that can be cleared, send `null`. `create_invoice` can take the invoice's `line_items` in the same call. `replace_invoice_lines`
replaces all of an invoice's lines, so it is flagged destructive, and `email_invoice` sends a real email, so it is flagged
destructive and open-world: a client should ask before running either.

**Not covered:** there are no delete tools, and nothing for creating or editing recurring rules, invoice templates, editing
years, Stripe or backups. Those are done in the web app (or the REST API directly). A job that comes up often
enough gets its own tool in `mcp/src/tools.js`.

### Tools follow the token's scopes

The remote endpoint knows the scopes of the key or OAuth token in use, so a **read-only** connection is only shown the read
tools. A connection with `write` sees everything. The stdio
server cannot know the scopes of `BIZ_API_TOKEN`, so it lists everything and the API refuses what the token may not do. If a
write is refused, the tool says the connection is read-only and has to be reconnected with write access.

## Remote endpoint

The API also hosts the same tools as a remote, stateless Streamable HTTP MCP
endpoint at `/v1/mcp` (for production, `https://api.biz.seferdesign.com/v1/mcp`).
Send `Authorization: Bearer <API key>`; the key is forwarded to the API, so each
client has exactly the access of its key.

The URL is also shown under **Settings > Account > API Keys** in the web app, with a copy button.

## Signing in with OAuth

MCP clients that support the MCP authorization flow (claude.ai custom connectors, ChatGPT, MCP Inspector, and others)
need no API key. Add the URL above as a remote MCP server and the client does the rest:

1. It calls `/v1/mcp` without a token, gets a `401` whose `WWW-Authenticate` header points at
   `/.well-known/oauth-protected-resource/v1/mcp`, and from there finds the authorization server
   (`/.well-known/oauth-authorization-server`), which is the API itself.
2. It registers itself at `/v1/oauth/register` (open dynamic client registration; public clients only, no secret).
3. It sends you to `https://<web host>/oauth/authorize`. You sign in if needed, then see what the app is asking for and
   choose its **scopes**. Approve or deny.
4. It exchanges the code at `/v1/oauth/token` using PKCE (`S256` is required) and uses the access token as
   `Authorization: Bearer <token>` on `/v1/mcp`.

### Scopes

| Scope | Lets the app |
| --- | --- |
| `read` | Make `GET` requests: view clients, invoices, expenses, time, and reports. Always granted. |
| `write` | Make every other request: create, edit, and delete records, and send invoices. |

Anyone can register an app under any name, so the consent page says the name is not checked and shows the address you will
be sent back to, and **Write** is never ticked for you: tick it only for an app you started yourself and that needs to change
things (the `biz` tool and the remote MCP connectors do). Leave it unticked and the app can only read. The API enforces
scopes on every request, including the ones the MCP server makes for the app, so a read-only app that tries to change
something gets a `403` with `insufficient_scope`. The consent page always starts from read only. OAuth tokens never reach the account routes (`/v1/auth/...`), the same as API keys.

### Tokens and revoking

Access tokens last an hour. Refresh tokens last 30 days and rotate on every use; presenting a spent one again, more than 30
seconds after it was used, is treated as theft and revokes the whole connection. Tokens are stored only as SHA-256 digests. Connected apps are listed under
**Settings > Account > API Keys > Connected apps**, where **Disconnect** revokes all of an app's tokens at once. An app can
also revoke itself at `/v1/oauth/revoke`.

### Configuration

The discovery documents need the API's public address, from `PUBLIC_API_URL` (when it is unset, the address of the
request is used), and the web app's address, from `PUBLIC_APP_URL`, which hosts the consent page. Without
`PUBLIC_APP_URL` the discovery endpoints return `404` and OAuth is off. Redirect URIs must be `https`, loopback `http`
(any port), or an app's own URL scheme, and must match the registered value exactly.

API keys keep working as before, for clients that let you set a header (Claude Code, Cursor, scripts). Each key has the
same two levels as the scopes above, so create a **Read only** key to limit a client to reading. Keys made before access
levels existed keep full access.
