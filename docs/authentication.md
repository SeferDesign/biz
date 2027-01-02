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

Ten failed sign-ins for one email address (a wrong password or a wrong two-factor code) lock password sign-in for that
address until the 15 minutes since the first of them have passed, whichever network they come from, on top of the limit per network address. The counts are kept in the
API process, so a restart clears them. Passkeys, open sessions and API keys are unaffected.

The session cookie is set for the web app's own domain (`SESSION_COOKIE_DOMAIN`, which the deploy sets to the app's host so it
covers the API's subdomain), so other sites under the same parent domain never receive it. Without the setting the API falls
back to the parent of its own host, which is right for `biz.localhost` locally but too wide for a real domain.

## Two-factor authentication

Set `OTP_SECRET_ENCRYPTION_KEY` to the legacy OTP encryption key when
two-factor accounts are used. Local Compose uses a development-only key by
default so the web setup flow is available; override it with the legacy key
when the database holds users whose two-factor secrets were encrypted with it.

## API access

Protected API routes accept the opaque user session or
`Authorization: Bearer <API_ACCESS_TOKEN>`. Local Compose uses
`local-development-api-token` unless overridden; production generates one. It is
accepted only in that header, never in the URL. Health, OpenAPI, and docs routes remain public; invoice and
client links grant access only to matching reads (and checkout), and never to a draft invoice.

A signed-in user's JSON reads are sent `Cache-Control: private, no-cache` with an ETag, so their own client may keep them,
asks again every time, and gets an empty `304` when nothing changed. Everything else is `no-store`: sign-in, account and
payment routes, errors, files, reads through a public link, and any response that carries a token (which includes a single
client or invoice that has a public link; lists leave the token out, so they are kept). Signing out sends `Clear-Site-Data: "cache"`; the Apple apps keep reads in memory only.

Signed-in users can also create personal API keys under **Settings > API keys** and send them as
`Authorization: Bearer <key>`. A key can use the resource routes (clients, invoices, time entries, and so on) but not the
account routes under `/v1/auth`, which need a browser session. `biz login --password` (and a script that sets `BIZ_PASSWORD`) creates one
for itself, labeled "biz CLI on <computer name>"; plain `biz login` uses OAuth instead. Revoke a key from the same settings
page; the next `biz` request then reports it as rejected.

A key's value is shown once, when you create or rotate it. The API stores only a SHA-256 digest (and a preview of the first and
last four characters, so you can tell keys apart in the list), so a database dump or backup holds nothing that works as a key.
Keys created before that change were converted in place and keep working. A lost key is rotated (**Rotate** on the settings
page), not recovered. A new or rotated key must be at least 32 characters. A password **reset** (not a change) also deletes every API key and disconnects every connected app, since
a reset is how you recover from a lost or exposed password; sign in to the `biz` tool and the apps again afterwards.

Each key has an access level, chosen when you create it and changeable later: **Read and write** (the default, and what
the `biz` tool and the Apple apps create) or **Read only**, which allows `GET` requests and answers every other request
with `403` and `"code": "insufficient_scope"`. Keys that existed before access levels keep full access. Over the API, send
`"scope": "read"` or `"scope": "read write"` when creating or updating a key.

A two-factor code works once: after it is used, only a later code is accepted.

Remote MCP clients can instead sign in with OAuth and be limited to `read` or `read` plus `write` scopes; their access
tokens work like API keys (resource routes only, never `/v1/auth`) but are short-lived and can be revoked from **Connected
apps** on the same settings page. See [MCP server](mcp-server.md#signing-in-with-oauth).

## Signing in apps with OAuth

Apps that sign you in for yourself (the Apple apps, `biz login`, remote MCP clients) can use OAuth instead of a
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
`api.biz.localhost` locally. Because the client and API are separate origins, the API
only accepts browser requests from the hosts listed in `CORS_ALLOWED_ORIGINS`.
