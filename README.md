# Biz

An internal tool that allows tracking of clients, invoices, vendors, expenses, and goals, on a monthly and yearly basis.

<!-- screenshots:start -->
## Screenshots

Generated from the demo seed data by `npm run docs:screenshots`.

### Light

| Page | Desktop | Mobile |
| --- | --- | --- |
| Dashboard | <img src="docs/screenshots/dashboard-desktop.png" alt="Dashboard (desktop, light)" width="520"> | <img src="docs/screenshots/dashboard-mobile.png" alt="Dashboard (mobile, light)" width="170"> |
| Invoices | <img src="docs/screenshots/invoices-desktop.png" alt="Invoices (desktop, light)" width="520"> | <img src="docs/screenshots/invoices-mobile.png" alt="Invoices (mobile, light)" width="170"> |
| Recurring invoices | <img src="docs/screenshots/recurring-invoices-desktop.png" alt="Recurring invoices (desktop, light)" width="520"> | <img src="docs/screenshots/recurring-invoices-mobile.png" alt="Recurring invoices (mobile, light)" width="170"> |
| Client | <img src="docs/screenshots/client-desktop.png" alt="Client (desktop, light)" width="520"> | <img src="docs/screenshots/client-mobile.png" alt="Client (mobile, light)" width="170"> |
| Expenses | <img src="docs/screenshots/expenses-desktop.png" alt="Expenses (desktop, light)" width="520"> | <img src="docs/screenshots/expenses-mobile.png" alt="Expenses (mobile, light)" width="170"> |
| Year | <img src="docs/screenshots/year-desktop.png" alt="Year (desktop, light)" width="520"> | <img src="docs/screenshots/year-mobile.png" alt="Year (mobile, light)" width="170"> |

### Dark

| Page | Desktop | Mobile |
| --- | --- | --- |
| Dashboard | <img src="docs/screenshots/dashboard-desktop-dark.png" alt="Dashboard (desktop, dark)" width="520"> | <img src="docs/screenshots/dashboard-mobile-dark.png" alt="Dashboard (mobile, dark)" width="170"> |
| Invoices | <img src="docs/screenshots/invoices-desktop-dark.png" alt="Invoices (desktop, dark)" width="520"> | <img src="docs/screenshots/invoices-mobile-dark.png" alt="Invoices (mobile, dark)" width="170"> |
| Recurring invoices | <img src="docs/screenshots/recurring-invoices-desktop-dark.png" alt="Recurring invoices (desktop, dark)" width="520"> | <img src="docs/screenshots/recurring-invoices-mobile-dark.png" alt="Recurring invoices (mobile, dark)" width="170"> |
| Client | <img src="docs/screenshots/client-desktop-dark.png" alt="Client (desktop, dark)" width="520"> | <img src="docs/screenshots/client-mobile-dark.png" alt="Client (mobile, dark)" width="170"> |
| Expenses | <img src="docs/screenshots/expenses-desktop-dark.png" alt="Expenses (desktop, dark)" width="520"> | <img src="docs/screenshots/expenses-mobile-dark.png" alt="Expenses (mobile, dark)" width="170"> |
| Year | <img src="docs/screenshots/year-desktop-dark.png" alt="Year (desktop, dark)" width="520"> | <img src="docs/screenshots/year-mobile-dark.png" alt="Year (mobile, dark)" width="170"> |
<!-- screenshots:end -->

## Running it locally

The local stack builds the same Docker images that run in production, so local
and cloud differ only by configuration. You need Docker (give its VM at least
8 GB, since `next build` and the Turbopack dev compiler need roughly 2 GB on
their own) and Homebrew for `mkcert`:

```bash
colima stop && colima start --cpu 4 --memory 8   # if you use Colima
```

1. **One-time setup** installs `mkcert` if missing, trusts its local CA, generates
   the `biz.loc` certificates, and adds `biz.loc` and `api.biz.loc` to `/etc/hosts`
   (asking for `sudo` only if needed):

   ```bash
   npm run local -- setup
   ```

2. **Start the stack:**

   ```bash
   npm start
   ```

3. **Load the demo data** (about three years of clients, invoices, expenses,
   recurring rules, and scheduled invoices, plus the local sign-in account):

   ```bash
   npm run local -- seed
   ```

4. **Sign in** at https://biz.loc:9443 with `rob@seferdesign.com` and
   `example123`.

| URL | Service |
| --- | --- |
| https://biz.loc:9443 | Next.js web client |
| https://api.biz.loc:9443/v1/... | Express API |
| https://api.biz.loc:9443/v1/docs | Swagger UI |
| http://127.0.0.1:9082 | AdminNeo (MySQL) |
| http://127.0.0.1:18026 | Mailpit |

`npm start` prints these (plus the direct, non-TLS ports) once the stack is up; `npm run local -- urls` prints them again.

Day to day:

```bash
npm run restart           # rebuild images and restart
npm stop                  # stop, keeping volumes
npm run local -- logs web
npm run local -- reset    # recreate and wipe volumes
```

## Documentation

- [Database and seed data](docs/database.md): seeding, reseeding, importing a legacy dump, refreshing the screenshots
- [Authentication and API access](docs/authentication.md): sign-in, sessions, password reset, API tokens, CORS
- [MCP server](docs/mcp-server.md): the stdio and remote MCP servers for the REST API
- [Project layout](docs/project-layout.md): Docker images, compose files, and configuration
