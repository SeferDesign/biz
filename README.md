# Biz

An internal tool that allows tracking of clients, invoices, vendors, expenses, time, and goals, on a monthly and yearly basis.

## Running it locally

The local stack builds the same Docker images that run in production, so local
and cloud differ only by configuration. You need Docker (give its VM at least
8 GB, since `next build` and the Turbopack dev compiler need roughly 2 GB on
their own) and Homebrew for `mkcert`:

```bash
colima stop && colima start --cpu 4 --memory 8   # if you use Colima
```

1. **One-time setup** installs `mkcert` if missing, trusts its local CA, generates
   the `biz.localhost` certificates, and routes `biz.localhost` and `api.biz.localhost`
   through Local by Flywheel with `devproxy` (rsefer/dotfiles; asks for `sudo`).
   Local must be running:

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

4. **Sign in** at https://biz.localhost with `rob@seferdesign.com` and
   `example123`.

| URL | Service |
| --- | --- |
| https://biz.localhost | Next.js web client |
| https://api.biz.localhost/v1/... | Express API |
| https://api.biz.localhost/v1/docs | Swagger UI |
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

## Tracking time

Log time in the web app (the **Time** section, the **Log Time** button on a client, or the command palette) or from the
terminal with the `biz` command, which keeps a readable CSV on your computer, works offline, and syncs in the background:

```bash
npm run cli:install                        # builds biz from source; needs Rust
biz login --url https://api.biz.localhost   # signs in through your browser (--device for a terminal with none)
biz log acme 1h30m "Homepage wireframes"
biz start acme && biz stop                 # or use a timer
```

Time is stored in whole minutes and is billable or unbillable (a client's **Time is billable** setting is the default,
which suits retainer clients) and open or archived (creating an invoice, or a recurring invoice run, can archive a client's
open time). See [Time tracking](docs/time-tracking.md) and [The biz command line tool](docs/cli.md).

## Documentation

- [Taxes](docs/taxes.md): each year's Schedule C figures for TurboTax, Stripe summary and checklist
- [Time tracking](docs/time-tracking.md): billable and unbillable time, archiving, the sync protocol, and the CSV export
- [The `biz` command line tool](docs/cli.md): install, update, everyday use, `--json` for other programs, and syncing
- [Database and seed data](docs/database.md): seeding, reseeding, refreshing the screenshots
- [The Apple app](docs/apple.md): the iPhone, iPhone Duo, iPad and Mac app in `apple/`, how to build and install it
- [Authentication and API access](docs/authentication.md): sign-in, sessions, password reset, API tokens, CORS
- [MCP server](docs/mcp-server.md): the stdio and remote MCP servers for the REST API, including OAuth sign-in and read/write scopes
- [Operations](docs/operations.md): alerts, backups and restore checks, the database volume, releases and rolling back
- [Project layout](docs/project-layout.md): Docker images, compose files, and configuration
