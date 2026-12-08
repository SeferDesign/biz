# Authentication and API access

## Signing in

The web office requires sign-in with an existing user email and password;
accounts with two-factor login enabled also require their current code. The web
session is HttpOnly and expires 30 days after sign-in.

Each sign-in creates a database-backed device session; only a SHA-256 digest of
its opaque bearer token is stored. Signing out revokes that session, and users
can list or revoke their other sessions through `/v1/auth/sessions`. Password
changes revoke other sessions; password resets revoke all sessions. Temporary
API outages return a non-cacheable 503 response instead of redirecting
signed-in users to login.

The public web exceptions are `/payment` and matching invoice/client
access-token read links.

## Passwords

Use "Forgot your password?" on the sign-in page to request a six-hour,
single-use reset link by email. Signed-in users can change their password under
Account settings (`/settings/account/password`) after confirming their current
password. Reset mail uses the configured SMTP service and `PUBLIC_APP_URL`;
locally, mail is caught by Mailpit at http://127.0.0.1:18026.

## Two-factor authentication

Set `OTP_SECRET_ENCRYPTION_KEY` to the legacy OTP encryption key when
two-factor accounts are used. Local Compose uses a development-only key by
default so the web setup flow is available; override it with the legacy key
when importing users who already have two-factor authentication enabled.

## API access

Protected API routes accept the opaque user session or
`Authorization: Bearer <API_ACCESS_TOKEN>`. Local Compose uses
`local-development-api-token` unless overridden; cloud Compose requires a secret
`API_ACCESS_TOKEN`. Health, OpenAPI, and docs routes remain public; invoice and
client links grant access only to matching reads.

Signed-in users can also create personal API keys under **Settings > API keys** and send them as
`Authorization: Bearer <key>`. A key can use the resource routes (clients, invoices, time entries, and so on) but not the
account routes under `/v1/auth`, which need a browser session. The `biz` command line tool creates one for itself when
you run `biz login` (it is labeled "biz CLI on <computer name>", and the short-lived session it signed in with is
discarded). Revoke a key from the same settings page; the next `biz` request then reports it as rejected.

Each key has an access level, chosen when you create it and changeable later: **Read and write** (the default, and what
the `biz` tool and the Apple apps create) or **Read only**, which allows `GET` requests and answers every other request
with `403` and `"code": "insufficient_scope"`. Keys that existed before access levels keep full access. Over the API, send
`"scope": "read"` or `"scope": "read write"` when creating or updating a key.

Remote MCP clients can instead sign in with OAuth and be limited to `read` or `read` plus `write` scopes; their access
tokens work like API keys (resource routes only, never `/v1/auth`) but are short-lived and can be revoked from **Connected
apps** on the same settings page. See [MCP server](mcp-server.md#signing-in-with-oauth).

## Signing in apps with OAuth

Apps that sign you in for yourself (the Apple apps, the `biz` tool, remote MCP clients) can use OAuth instead of a
password or a pasted key, so they never see your password and passkeys and two-factor codes work as they do on the web.
Each app registers itself, you approve it on a page of the web app and choose its access (`read`, or `read` and
`write`), and it holds short-lived tokens that can be revoked per app under **Settings > Account > API Keys > Connected
apps**. See [MCP server](mcp-server.md#signing-in-with-oauth) for the endpoints. Two ways of approving are supported:

- **Browser** (authorization code with PKCE): the app opens `/oauth/authorize` and gets the result on a redirect address,
  an app URL scheme or a loopback address (any port).
- **Device code** (RFC 8628), for programs with no browser such as a terminal over SSH: the program calls
  `/v1/oauth/device_authorization` and shows a code like `BCDF-GHJK`; you open `/oauth/device` on any device, sign in,
  check the code and approve, and the program, which has been polling `/v1/oauth/token`, receives its tokens. Codes
  last ten minutes and are single use. Always check that the code on the page matches the one on your screen.

Access tokens last an hour and refresh tokens 30 days, renewed each time they are used. A refresh token that has just
been used can be presented again for 30 seconds (a retry after a lost response, or two processes refreshing together):
each answer is a working pair. Presenting a spent token after that is treated as theft and revokes the app.

## Hostnames and CORS

The API hostname mirrors production: `api.biz.seferdesign.com` maps to
`api.biz.loc` locally. Because the client and API are separate origins, the API
only accepts browser requests from the hosts listed in `CORS_ALLOWED_ORIGINS`.
