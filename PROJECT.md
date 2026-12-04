# Portfolio Ledger Project

## Product

Portfolio Ledger is a private, responsive PWA for tracking a cross-broker,
multi-currency portfolio. It accepts Schwab, IBKR, and TradingView exports,
including individual stocks and foreign-market securities; transactions,
cashflows, settings, and market data remain application-owned rather than
being read from a brokerage account.

The current product includes:

- email magic-link authentication;
- transaction, funding-batch, and cashflow tracking;
- average-cost and FIFO position views;
- account NAV, daily and cumulative P&L, XIRR, and TWR reporting;
- selectable benchmarks and historical performance;
- price-coverage and performance-cache health workflows;
- read-only share links with a per-link scope: percentage-only report
  (default) or owner-authorized full read-only view;
- monthly funding reminder email;
- an offline local demo mode;
- draft-only X content operations and analysis scripts.

## Product Goal and Scope

- Users: one authenticated portfolio owner and recipients of read-only share
  links.
- Core problem: maintain an application-owned record of a multi-currency,
  multi-market portfolio and report trustworthy holdings, cashflow, and
  performance metrics without exposing private financial data.
- Current stage: the SPA, two Workers, Supabase schema, local demo, and
  verification workflows are implemented and maintained from this repository.
- In scope: portfolio records, market-data ingestion, performance calculation,
  data-health operations, reminders, private authentication, and sanitized
  sharing.
- Out of scope: brokerage order execution, brokerage account or position sync,
  anonymous reconstruction of private history, and disclosure of absolute
  portfolio amounts through report-scope links. Amounts reach a share visitor
  only through a link the owner set to full scope.

## Sources of Truth

Use project facts in this order:

1. Current repository files and Git state.
2. Source code, migrations, lockfiles, and deployment configuration.
3. Tests and locally verified command results.
4. Maintained project documentation.
5. Verified deployment or database results.

Sessions, chat history, auto memory, external plans, and app caches are only
leads. Do not turn them into project facts until the repository or a current
verification confirms them.

## Deployable Architecture

The system has three deployables sharing one Supabase Postgres database:

```text
Browser SPA on Cloudflare Pages
  |-- Supabase Auth, RLS tables, and RPCs
  `-- dca-quote Worker
        |-- Schwab Market Data or Yahoo Finance fallback
        |-- KV caches
        `-- daily_prices and performance-cache refresh RPCs

dca-email-cron Worker
  |-- Supabase settings and email_log through service role
  |-- KV delivery deduplication
  `-- Resend
```

The browser does not call the email Worker during normal application use.
Workers hold service credentials as Cloudflare secrets; they must never be
bundled into the SPA.

More detail:

- `docs/architecture/system-overview.md`
- `docs/architecture/performance-and-privacy.md`
- `docs/PERFORMANCE_SPEC.md`
- `docs/LOOKTHROUGH_SPEC.md`

## Technology

- React 18, TypeScript, Vite, React Router, React Query, Zustand
- Tailwind CSS, Radix UI primitives, Framer Motion, Recharts,
  Lightweight Charts
- Supabase Auth and Postgres with RLS and security-definer RPCs
- Cloudflare Pages, Workers, and KV
- Schwab Market Data with Yahoo Finance compatibility/fallback paths
- Resend for reminder email
- npm with committed lockfiles; CI uses Node.js 22

## Repository Layout

- `src/app/`: route-level pages, including dashboard, performance, exposure,
  transactions, cashflows, data health, settings, login, and public share.
- `src/components/`: shared UI and chart components.
- `src/hooks/`: React Query and application orchestration hooks.
- `src/lib/calc/`: pure portfolio and performance calculations. No React,
  network, or Supabase code belongs here.
- `src/lib/`: Supabase client, quote client, local-mode helpers, formatting,
  and application utilities.
- `src/data/`: bundled offline demo dataset.
- `workers/quote/`: market-data proxy, KV cache, historical-price persistence,
  and scheduled cache refresh.
- `workers/email-cron/`: NYSE-calendar reminder scheduling and email delivery.
- `supabase/migrations/`: append-only schema and RPC history, currently through
  `0059_share_link_scope.sql`. Production state per migration is recorded in
  `HANDOFF.md` and the dated files under `docs/release/`.
- `scripts/`: regression checks, local dataset generation, operational market
  data helpers, and X content tooling.
- `tests/fixtures/`: finance and long-horizon regression fixtures.
- `docs/`: specifications, architecture, decisions, runbooks, tasks,
  migrations, archived AI notes, and X content operations.
- `docs/release/`: the release gates — the performance budget, the Lighthouse
  and cross-browser probes, the release checklist, and the dated measured
  record.
- `references/`: reviewed links to external platform and provider
  documentation.
- `artifacts/x-content/`: dated, non-runtime X content work products.

Keep this real structure. Do not reorganize the project into template
`apps/` or `packages/` directories without an explicit architectural decision.

## Local Commands

Install exactly from lockfiles:

```bash
npm ci
npm ci --prefix workers/quote
npm ci --prefix workers/email-cron
```

Development and builds:

```bash
npm run dev
npm run dev:local
npm run build
npm run build:local
npm run preview
```

Core verification:

```bash
npm run test:finance
npm run test:email-reminder
npm run test:quote-status
npm run test:share-privacy
npm run test:properties
npm run test:portfolio-import
npm run test:ibkr-ytd
npm run test:csv-import
npm run test:schwab
npm run typecheck
npm run build
npm run test:release-budget
```

`test:properties` runs the fast-check suites in `scripts/properties/`
(ledger calculations and broker imports; shared runner in `harness.ts`).
`PROPERTY_RUNS` sets runs per property (CI uses the default 100; use 10000 for
a local soak) and a failure prints `PROPERTY_SEED`/`PROPERTY_PATH` to replay
it. Reproduced defects that are not fixed yet are recorded with `knownBug`:
the entry passes while the defect still reproduces and fails once it is fixed,
so a fix must move it into a `property`.

`test:release-budget` runs after `npm run build` and gates the first-load
transfer weight of `dist/` against `docs/release/performance-budget.json`. It is
a regression ratchet, not a ceiling: raising a number there is a deliberate act
and belongs in the same commit as the change that needs it. It cannot see LCP,
TBT or CLS — those are measured by the release-time probes in `docs/release/`
and recorded, dated, in `docs/release/2026-08-24-release-gates.md`.

Additional scoped checks:

```bash
npm run test:ui
npm run test:symbols
npm run test:migration-numbering
npm run test:migration-overloads
npm run test:nyse-calendar-sync
npm run test:stress
npm run test:schwab
```

`test:migration-overloads` replays the `create function` / `drop function`
statements across `supabase/migrations/` in order and fails when a call form
ends up with more than one live candidate — the Postgres 42725 class. It exists
because `_performance_source_hash` regressed exactly that way twice: 0028
removed the default from the two-argument form, 0043 put it back and 0047
carried it, and `refresh_due_performance_caches` then failed on every nightly
run for a month without surfacing. Four pre-existing zero-argument ambiguities
are registered in the script as non-blocking warnings; see
`docs/decisions/2026-08-31-function-overload-ambiguity.md`. It reads text only,
so it cannot see functions built by dynamic SQL inside a `do $$ ... $$` block.

There is no lint script. Do not claim lint passed unless one is added and run.
CI runs the three worker/root installs followed by finance, email-reminder,
quote-status, share-privacy, typecheck, build, and release-budget.

`test:share-privacy` reads the migration set and fails if the anonymous share
surface widens, if an anonymous entry point emits a key outside its allowlist
(report and full scope have separate allowlists), if `shared_full_ledger` stops
gating on scope, revocation, expiry, or the link owner,
if the cached history stops being projected through
`_public_share_sanitize_history`, or if an anonymous path starts recomputing
instead of reading cache. It cannot audit the cache writer chain —
`_performance_history_for_user_fast_base` has no static definition, having been
renamed in 0029 and patched in place ever since — which is exactly why the
public boundary projects rather than trusts.

## Runtime Modes

Normal mode requires public `VITE_` configuration for the Supabase URL, the
Supabase anonymous key, and the quote Worker URL. Real secrets are not front-end
variables and must not be stored in project files.

`VITE_LOCAL_MODE=1` enables the bundled read-only demo. It bypasses Supabase and
the quote Worker and uses `src/data/local-dataset.json`. Never enable local mode
for the production application.

## Data, Auth, and Privacy

- Supabase Email Magic Link is the browser authentication mechanism.
- `VITE_DEV_BYPASS_AUTH` only applies in Vite dev mode and bypasses login unless
  explicitly set to `0`; `.env.example` keeps `0` as the safe default.
- User-owned tables are protected by RLS using `auth.uid() = user_id`.
- Service-role access belongs only in Workers or explicitly authorized
  administration.
- Share links have a scope (migration 0059,
  `docs/decisions/2026-10-09-full-read-only-share-scope.md`). New links default
  to `report`; the owner raises a link to `full` after a confirmation.
- `shared_portfolio(token)` and `shared_performance_history(token)` return only
  public-safe percentages, dates, labels, and holdings weights, for any scope.
  Report-scope responses must never expose USD/CNY values, cashflows,
  transaction detail, exchange loss, contact data, or private user fields.
- `shared_full_ledger(token)` answers only a valid, unexpired, unrevoked `full`
  link. It returns allowlisted settings, account, transaction, and cashflow
  columns, never user ids, import keys, batch ids, or the reminder email. The
  visitor's browser computes figures with the owner's ledger engine and sees no
  settings and no write control.
- No share path anonymously recomputes a user's history or calls a live API to
  reconstruct it; the curve is the cached share history.

## Financial Contracts

- `src/lib/calc/portfolioLedger.ts` is the single engine for every private
  return figure. Transactions and cashflows become one dated ledger; NAV,
  cash, net invested, total return, TWR, XIRR, the NAV bridge and daily P&L
  all derive from that one series. See
  `docs/decisions/2026-09-25-unified-portfolio-ledger.md`.
- External flows are broker deposits, broker withdrawals and stock-sleeve
  allocations. Inflows count at the start of their day, outflows at the end.
  Dividends, interest, taxes, fees and FX conversion P&L are internal return.
  Manual CNY->USD transfers only fund the ledger when no broker deposit
  exists; otherwise they are exchange-loss records.
- Positions are valued at the ordinary close in their own currency times the
  USD rate; the benchmark uses the adjusted close as its total-return proxy.
- A trade-only ledger infers funding from unfunded buys and is flagged.
- A broker's signed settlement amount is authoritative for trade cash;
  quantity times price plus/minus fees is only the fallback.
- `src/lib/calc/ledgerChecks.ts` reconciles cash to the cent and positions
  exactly; a failed blocking check marks figures "数据未对账".
- The quote Worker writes the percentage-only `ledger_twr_v2` share cache with
  the same module. The SQL V1 curve remains only for accounts still on
  `adjusted_proxy_v1`.
- Average cost is the default; FIFO is supported. Oversells must return a
  validation error.
- Form default dates use local calendar dates, not UTC date truncation.

## Database Discipline

- Treat committed migrations as immutable and append-only.
- Every schema, RLS, trigger, or RPC change gets a new numbered migration.
- Make new migrations safe for an already-deployed project where practical.
- Apply migration files in repository filename order on a fresh project.
- For performance-history changes, run finance fixtures and the applicable
  cache verification against a development project. Never test by changing
  production data during ordinary development.
- `portfolio_history_cache` is legacy compatibility surface; do not extend it.

## Stable Implementation Constraints

- Keep `src/lib/calc/` pure.
- Keep the Supabase client intentionally untyped at the client level; type
  individual calls instead of adding a `Database` generic.
- Keep `src/types/xirr.d.ts` for the CommonJS `xirr` package.
- Preserve `public/_redirects` for Cloudflare Pages SPA deep links.
- Keep the local date behavior in transaction and cashflow forms.
- Extend the hardcoded NYSE holiday calendar each December before the covered
  years expire.
- After adding or changing holidays, run `npm run test:nyse-calendar-sync` to
  confirm all three copies remain identical.
- Keep the performance warnings aggregation separated from the series
  aggregation; collapsing them recreates a SQL grouping failure.
- Treat quote Worker CORS as deployment-specific configuration.

## Deployment

- The SPA builds with `npm run build` and publishes `dist/` to Cloudflare Pages.
- `workers/quote` and `workers/email-cron` deploy independently with their own
  `wrangler.toml` and package scripts.
- Supabase changes are deployed by applying new migrations in order.
- Production deploys, secrets updates, OAuth flows, and production database
  changes require explicit user authorization.

Use `docs/runbooks/` for operational steps. Runbooks describe the process but
do not grant deployment authority.

## Security Rules

- Never read, print, copy, commit, or transmit real environment files, tokens,
  cookies, private keys, database passwords, private financial imports, or user
  data.
- Do not commit generated logs, Wrangler state, dependency trees, build output,
  or local AI state.
- Do not expose service-role credentials to the browser.
- Do not weaken share sanitization or RLS for convenience.
- Do not modify production systems unless the user explicitly authorizes that
  exact operation.

## AI Project Entry Points

- `PROJECT.md`: stable shared project facts.
- `AGENTS.md`: shared execution rules.
- `CLAUDE.md`: Claude Code-specific additions only.
- `HANDOFF.md`: the current unfinished task and verified state.
- `references/index.md`: reviewed external documentation used by the project.

Update durable facts in the appropriate architecture, decision, or runbook
document. Keep temporary progress in `HANDOFF.md` and the relevant task log.
