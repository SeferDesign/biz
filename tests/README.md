# Tests

Where every test suite lives, how to run it, and what it needs. Unit tests sit next to the code they test; only the
tests that span the whole running application live here.

| Suite | Where | Run it | Needs |
| --- | --- | --- | --- |
| API (Express routes, store, jobs, sync) | `api/test/`, with an in-memory store in `api/test-support/` | `npm test --workspace @seferbiz/api` | Nothing; set `TEST_DATABASE_URL` to also run the store contract tests on MySQL (below) |
| Web (form definitions, parsing, formatting, breadcrumbs) | `web/test/` | `npm test --workspace @seferbiz/web` | Nothing |
| MCP server | `mcp/test/` | `npm test --workspace @seferbiz/mcp` | Nothing |
| CDK deploy provider (Python) | `cdk/test/` | `npm run test:cdk` | `python3` |
| Release numbering (`scripts/next-version.mjs`) | `scripts/*.test.mjs` | `npm run test:scripts` | Nothing |
| OpenAPI spec is valid | `api/src/openapi/openapi.yaml` | `npm run openapi:validate` | Nothing |
| `biz` command line tool (Rust) | `#[cfg(test)]` modules in `cli/src/` | `npm run test:cli` | `cargo` |
| Apple app (formatting, decoding, finance maths) | `apple/SeferBizTests/` | `make -C apple test` | Xcode 27; not part of `npm test` (CI runs it through `apple.yml`) |
| **End to end** (Chrome against the running stack) | `tests/e2e/` | `npm run test:e2e` | `npm start` and a seed, Chrome |

`npm test` runs the workspace suites, the script tests, the CDK tests, and the OpenAPI check. The workflows run them like this:

| Workflow | When | What |
| --- | --- | --- |
| `ci.yml` | Every pull request, and called by `deploy.yml` | Lint and the CDK type-check, and `npm test` (with a MySQL service so the store contract tests run), as parallel jobs; the `check` job summarizes both |
| `deploy.yml` | Push to `master` | `ci.yml` and an npm audit in parallel, then the deploy, then the release (see [operations.md](../docs/operations.md#releases-and-versions)) |
| `cli.yml` | Pull requests and pushes that touch `cli/` | `cargo test`, clippy, and shellcheck on the install script |
| `apple.yml` | Pull requests and pushes that touch `apple/` | On the `xcode-27` runner, as two parallel jobs: `make check` and the unit tests on the Mac, and a Debug build for the iOS Simulator |
| `e2e.yml` | Nightly and on demand | Starts the Docker stack, seeds it, and runs `tests/e2e/` |

## Store contract tests

Most API tests run on the in-memory store in `api/test-support/memory-store.js`, which is fast but is a second
implementation of everything in `api/src/db/store/`. `api/test/store-contract.test.js` runs the same assertions against
both, so the two cannot drift apart unnoticed. When you change a store method or its in-memory twin, add or adjust a
contract test.

The MySQL half runs when `TEST_DATABASE_URL` points at a server where the user can create and drop databases. Each run
makes its own throwaway database (`biz_test_<random>`), applies the real schema, and drops it afterwards. With the local
stack up:

```bash
TEST_DATABASE_URL='mysql://root:local-root-only@127.0.0.1:9432' npm test --workspace @seferbiz/api
```

Without it the MySQL tests are reported as skipped.

To run the API tests exactly as the stack does, inside its container: `npm run local -- test`.

## Why the unit tests are not in this folder

They import the code beside them with relative paths, each package runs its own suite (`npm test --workspace ...`), the API
suite is run inside the API container (which only has `api/`), and Rust and Python tests follow their languages'
conventions. Gathering them here would break all of that for no gain; this file is the map instead.

## End to end

`tests/e2e/smoke.test.mjs` signs in as the demo user and checks the pages that matter. It depends on the demo seed (for
example, Alpha Holdings is the sample retainer client, so its time is unbillable), and the tests that create records delete
them afterwards. Settings: `E2E_BASE_URL` (default `https://biz.loc:9443`), `E2E_API_URL` (default `api.` plus the base URL's host, plus `/v1`), `SEED_USER_EMAIL`, `SEED_USER_PASSWORD`.

`tests/e2e/records.test.mjs` covers what the smoke tests skip: creating, editing and deleting a vendor and an expense through the forms and the delete dialog, cancelling the dialog, editing an invoice and marking it paid, deleting an invoice, and the pages a client reaches without signing in (`/payment`, `/payments`, and an invoice link, which opens only with its access token). `tests/e2e/support.mjs` holds the sign-in and page helpers both files share.

The suites run one after another (`--test-concurrency=1`), because they share the seeded data. The API limits each user to 300 requests a minute and each address to 20 sign-in and other `/v1/auth` writes every 15 minutes, and each file signs in once, so leave a minute or two between runs when you are running them repeatedly (a 429 in a failure means you hit a limit).

## API test files

`api/test/` has one file per area of the API (`auth`, `invoices`, `time-entries`, `time-entries-sync`, `years`,
`payments`, and so on), plus unit tests for pure modules (`finance`, `date`) and the store contract tests. Shared setup
(the app wired to the in-memory store, and an authenticated client) is in `api/test-support/helpers.js`; import
`createTestApp` and `request` from there instead of redefining them.
