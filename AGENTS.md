## Keep every client in step
- When a feature is added or changed, apply it to every client that exposes it: the web app, the `biz` CLI, the MCP server, and the Apple apps (`apple/`), plus their docs. If a client can't or shouldn't get it, say which one and why in the PR.

## Brand and style
- Biz's look is Sefer Design Co.'s, taken from the brand package, never copied: `@seferdesign/brand` on the web (`web/app/globals.css` imports `css/biz`, `tailwind`, `@seferdesign/ui/css` and the page shell `@seferdesign/ui/shell`: `page-heading`, `record-form`, `task-row` and the rest; add biz-only classes beside it, never a copy of a shared one) and `SeferBrand` on Apple (`Theme` in `apple/SeferBiz/UI/Theme.swift` only names `BrandTheme.biz`, `BrandFont` and `BrandLayout`). The basic components (`Button`, `Badge`, `Alert`, `Card`, `Empty`, `Table`, `Tabs`, `Input`, `Textarea`, `Kbd`, `Skeleton`, `Spinner`, `Toaster`, `DropdownMenu`, `PageHeading`, `SegmentedControl`, `DatePicker`, `Calendar`, `Popover`, `Pagination`, `Breadcrumb`, `AlertDialog`, `Avatar`, `Checkbox`) come from `@seferdesign/ui`; the sidebar, the ⌘K palette (`CommandPalette`, wrapped by `OmniSearch`) and the sign-in page (`LoginForm`) are the package's too; a control or variant an app needs is added to the package, not here.
- Follow the guidelines in `node_modules/@seferdesign/brand/guidelines/` (or https://github.com/SeferDesign/brand/tree/main/guidelines). Take colors, type, radius and motion from the package (roles such as `bg-muted`, `var(--primary)`, `Theme.secondary`), never a literal value, and icons from Lucide. Money in, money out and the goal are `success`, `danger` and `muted-foreground`; other chart series are `chart-1` to `chart-5`.
- `npm run lint` enforces it: the `brandLiterals` ESLint block (no color value in web code), the brand's Stylelint config (none in CSS), the `a11y` ESLint block and `brand literals web|apple` (counts color values and non-Lucide icons; `apple/.brand-literals.json` is a baseline that only goes down, and is absent while it is zero). A color that is data says so on its line: `// eslint-disable-next-line brand/no-color-literals -- why` on the web, `brand-allow` in a comment on Apple.
- A value the package lacks (a role, a size, a motion) is added to the tokens in the brand repo and released, not to biz. Raise it in the PR.
- Where this file and the guidelines disagree, this file wins for biz; say so in the PR so the guideline can change.

## Commands
- `npm run lint` and `npm test` (API, web, MCP, scripts, CDK, OpenAPI). The MySQL store tests only run when `TEST_DATABASE_URL`
  is set (see `api/test/store-contract.test.js`); CI sets it, so run them with a throwaway MySQL when you change `api/src/db`.
- `npm run test:e2e` needs the local stack running and seeded. `npm run test:cli` is the Rust CLI.
- `npm start` / `npm stop` run the local stack; `npm run local -- seed` loads sample data.

## Do not run without asking
- `npm run local -- reseed` or `reset` (wipe the local database), and `npm run docs:screenshots` (it reseeds).
- `make install` (replaces the installed Mac app and the phone's app), `cdk deploy`, and anything that pushes to or merges into
  `master`: every merge deploys to production (see `docs/operations.md`).
