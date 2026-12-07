# Agents Instructions

Guide for working on the Apple app in this folder. See [docs/apple.md](../docs/apple.md) for how it works and the commands.

## Overview

**General Context**
  - The app must work on iPhone, iPhone Duo (folded and unfolded, in every orientation), iPad and macOS.
  - Target the latest operating systems: iOS 27, iPadOS 27, macOS 27, with no backward-compatibility constraints.
  - Decide layout from available width (adaptive grids, `NavigationSplitView`), not size classes: split-view columns
    report `compact` on foldables.
  - Extract reusable UI into components (`UI/Components.swift`).
  - The app reads everything the web app shows (except Insights) and writes some things: time entries, expenses,
    vendors, clients, years, invoice templates, invoices (with line items) and recurring invoices and expenses (add and
    edit, and pause or resume rules), marking an invoice paid, emailing a draft invoice, and dismissing or restoring triage
    items. It needs a connection (no offline queue) and has no deletes. New writes follow the
    same pattern: a typed body in `Core/Requests.swift`, a form built on `FormSheet`, `APIClient.write`/`action`; the sheet
    calls `session.didChangeData()` after a save so every screen reloads.
    Anything irreversible or outward-facing (sending an email) asks for confirmation first. The API is the source of truth for what a
    screen shows: when the web app changes a page, port the change.

  - Screens are reachable by `seferbiz://` links (`Core/DeepLink.swift`). A new screen or record type gets a `Route` and a name
    in `DeepLink.parse`, plus a line in [docs/apple.md](../docs/apple.md#links-into-the-app-seferbiz).

**Code Standards**
  - Comments are welcome but prefer clear, concise code with meaningful names.
  - Prefer curly-brace syntax over alternative syntax.
  - Models and the API client are `nonisolated`; UI is main-actor by default.

**Accessibility:** aim for WCAG 2.1 AA: labels on charts (`accessibilityLabel`/`accessibilityChartDescriptor`), combined
elements for rows, no colour-only status (statuses are text badges).

## Development loop
- Use the simulator as the default destination, not the real iPhone or `/Applications`. `apple/.env` selects it through
  `SIMULATOR_ID` (a dedicated "Biz - iPhone Duo" simulator). After app changes and focused checks, run
  `make install-simulator` from `apple/` so the change can be tried immediately, and confirm the process stays running.
- If `make dev` is already watching this checkout, let it deploy instead of starting a competing build.
- Preserve simulator app data. Never erase it or copy credentials from real devices. Use `make install-iphone` or
  `make install-mac` only when asked.
- Run `make test` before declaring work done. `make build-ios` and `make build-mac` check that both platforms compile.
- The local stack (`npm start`, then `npm run local -- seed` from the repository root) serves
  `https://api.biz.loc:9443`; its demo sign-in is in the README. The prefill environment variables in
  [docs/apple.md](../docs/apple.md#against-the-local-stack) avoid typing it into the simulator.
- Builds made with `CODE_SIGNING_ALLOWED=NO` cannot use the Keychain, so sign-in fails in them; install with
  `make install-simulator`, which signs ad hoc.
