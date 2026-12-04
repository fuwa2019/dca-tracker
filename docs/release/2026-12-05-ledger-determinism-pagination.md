# 2026-12-05 Ledger determinism, paginated ledger reads, perf and cleanup

Scope: the SPA and the quote Worker. No migration, secret, KV, or email
Worker change. Owner authorized push and release on 2026-12-05.

## Change

- `6dab0c8` Test infrastructure: `fast-check` property suites
  (`npm run test:properties`, `scripts/properties/`); CI also runs the
  import, IBKR YTD, CSV, and Schwab checks.
- `c30050c` Same-day ordering is deterministic: FIFO ties break by id,
  fallback price/FX lookups use a cursor, inferred funding settles same-day
  credits before debits. Transactions and cashflows are read in pages with
  an id tiebreak, in the browser (`usePortfolio`) and in the quote Worker's
  ledger refresh (`ledgerPerformance.restGet`). Before this, an account with
  more than 1,000 rows was silently truncated.
- `feaf98f` Demo data is not bundled in production routes; quote ticks
  revalue only the terminal ledger point; goal Monte Carlo reruns only when
  the ledger, target, or monthly amount changes; daily-price pages load
  four at a time.
- `79ff70c` Unused components, calc helpers, and six dependencies removed.
- `5d9b16b` `buildLedger` orders trades (date, created_at, id) and cash
  events (date, id) once, so the browser and the Worker produce the same
  series; `tests/fixtures/ledger/terminal-valuation-c30050c.json` pins it.

Not included: branch `agent/T1-import` (IBKR import key rework), parked
after review; see `HANDOFF.md`.

## Verification before release

`test:finance`, `test:email-reminder`, `test:quote-status`,
`test:share-privacy`, `test:properties`, `test:portfolio-import`,
`test:ibkr-ytd`, `test:csv-import`, `test:schwab`, `test:ui`, `typecheck`
(SPA and both Workers), a production `build` with placeholder public env,
and `test:release-budget` (first-load 186.08 / 194 KiB gzip, JS
174.91 / 182) passed on `5d9b16b`.

## Production

- Pushed `d8e1035` to `origin/master`. Its GitHub checks all succeeded:
  `Cloudflare Pages` (deployment `8c8f5b52`), `Workers Builds: dca-quote`
  (build `286d5ba9`), and CI `verify`. The quote Worker deploys through
  Workers Builds on push; local `wrangler deploy` was not used (its OAuth
  session had expired).
- Pages: cache-busted canonical and deployment URLs serve the same
  `index-CmIPQPd7.js` and `index-C7TFu7N1.css`; the vendor chunks
  (`react`, `motion`, `supabase`, `classnames`) are byte-named identically
  to the local release build. `/`, `/login`, `/dashboard`, `/transactions`,
  `/performance`, `/exposure`, `/settings`, and `/share/x` return 200.
  `/login` renders the email form with zero console messages, so the build
  had its public `VITE_` values.
- Quote Worker: `/health` 200; `/api/market/quotes?symbols=VOO` returns a
  quote; unauthenticated `POST /api/ledger-performance/refresh` returns 401.
- Not verified: the paginated ledger refresh against real data (needs an
  authenticated refresh or the next cron run), an authenticated dashboard,
  and Lighthouse/cross-browser probes.
