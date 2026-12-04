# Current Handoff

Updated: 2026-12-04

This file is the current task and verified state. It is deliberately short.
The chronological session narrative from 2026-08-19 to 2026-08-24 was moved to
`docs/archive/ai/2026-08-handoff-sessions.md`; durable knowledge lives in the
documents that own it, listed there and under Related Files below.

## 2026-12-04 — Quality audit phase 2 via Codex

Dispatched as Codex cards (`.agent-runs/cards/`, excluded from Git), each
re-verified by Claude and reviewed by Codex astra (max two rounds).

- Merged to local master (fast-forward, `c30050c..5d9b16b`, review R2b
  passed): ledger order determinism (FIFO id tiebreak, fallback price/FX,
  inferred funding credits-before-debits), paginated transactions/cashflows
  reads in the browser and in the quote Worker's ledger refresh, demo data
  removed from production routes, quote ticks revalue only the last point,
  goal Monte Carlo no longer reruns per tick, concurrent daily-price pages,
  A-class dead code and six unused dependencies removed. Full CI-equivalent
  set, both Worker `tsc`, and the release budget (186.1 / 194 KiB) pass.
  Released 2026-12-05 with owner authorization: see
  `docs/release/2026-12-05-ledger-determinism-pagination.md`.
- Not merged: branch `agent/T1-import` (worktree `../dca-agent-import`,
  `5b0a422`, rebased on `5d9b16b`). Language-independent IBKR keys,
  withholding tax as tax, split rows blocked, three-account transfer
  matching, one-to-one stored-key matching, append gating, and a
  2,300-row pagination workflow test. Round 3 (owner-authorized) fixed all
  R1b items, but review R1c found two new blockers, both correct on
  `5d9b16b`/`bbb0267`:
  1. `ibkrMatching.ts:161`: a canonical `buy` key written by the current
     version for a `Bought` row is exact-claimed by a later `Buy` row
     (legacy base equals canonical base). Prefix append of
     [Bought 1@10, Buy 1@20, Buy 1@10, Sell 2@30] gives FIFO realized
     40/remaining cost 20 instead of 30/10. Fix: exact-legacy priority only
     when the legacy base differs from the canonical base.
  2. `ibkrMatching.ts:184`: two same-day internal transfers (ref 101 booked
     by old single-account files, ref 202 not) — the booked 101 legs are
     split across pairs, so 202 is written: deposits/withdrawals 200/100
     instead of 150/50, TWR 5% instead of 6.67%. Fix: pair booked legs of
     the same transfer first while keeping a maximum matching.
  Suggestion: assert set equality of all 4,600 stored keys in
  `verify-portfolio-import-workflow.mjs`.
  Round 4 (T1d, `5b0a422`) fixed both R1c samples and the 4,600-key set
  check, but review R1d found three new blockers (all correct on `0ea93e8`):
  a later partial sell after a reordered same-cost-total buy append gives
  FIFO 50/20 instead of 40/10 (`ibkrFifo.ts` only checks within one file);
  two withdrawals sharing one legacy key let ref 202 claim it, writing 2
  extra rows (TWR 5% vs 6.67%); a pure new-key append with a sell is
  wrongly blocked (`ibkrFifo.ts:85`, other-account history moved first).
  Each round has traded old blockers for new ones in the same matching
  heuristics. Owner decision 2026-12-05: park the branch unmerged. If
  resumed, prefer a conservative rule (block any identity group whose
  stored legacy keys cannot be attributed unambiguously) over another
  heuristic round. Review files live in `.agent-runs/out/` (not in Git).
- Follow-ups from review: offset pagination can duplicate/skip a row when a
  write lands between pages; zero-balance float residue decides whether a
  -100% day counts.

## 2026-12-04 — Quality audit phase 1 (read-only, not committed)

Four read-only audits (performance, removable code, fixed bugs → property
tests, implicit invariants) are in `docs/research/2026-12-quality-audit/`; the
README there holds the phase-2 priority list. No code, database, or deployment
change. Open: reproduced correctness issues (IBKR import_key depends on export
language; Worker `restGet` and `usePortfolio` reads are unpaginated; stock
splits are ignored silently; withholding tax classified as dividend). Next
step: owner picks which phase-2 items to authorize.

Phase 2a (test infrastructure, not committed): `fast-check` devDependency,
`npm run test:properties` (`scripts/properties/`), and CI now also runs
`test:portfolio-import`, `test:ibkr-ytd`, `test:csv-import`, `test:schwab`.
`test:portfolio-import` needs the untracked synthetic fixture
`docs/research/competitive/2026-08/fixtures/ibkr-transaction-history-header-data-multicurrency.csv`
(dropped from `8bec7d9`); commit it with this change or CI fails. Open defects
are listed as `knownBug` entries in the two property files (12 total, 4 found
by these suites: same-day equal-`created_at` FIFO order, missing-close
fallback order, three-account transfer pairing order, zero-amount FX row
blocking — the last is unconfirmed against real exports).

## 2026-12-04 — YTD import fixes, IBKR transfer pairing, SIVE.ST (released)

Owner authorized push and Pages release; `1bf8db3` served. Owner applied
migration `0061_stockholm_ticker_suffix.sql` (SEK trades renamed to `.ST`,
data only) in the SQL editor. Record:
`docs/release/2026-12-04-import-ytd-transfers-stockholm.md`. Follow-up:
Stockholm dividend/tax rows also get `.ST` (`24efb9c`); the owner applied
migration `0062_stockholm_cash_event_suffix.sql` (data only). No open item.

## 2026-10-29 — iPhone portrait/landscape layout (pushed to master)

Owner authorized commit, push, and Pages release. Front end only: one-row
phone header, slimmer landscape bottom nav with side safe-area insets, phone
transaction rows that keep the full ticker, and 买/卖 chips without a dot.
Record: `docs/release/2026-10-29-iphone-layout.md`. Post-deploy checks on
`dca-tracker-git.pages.dev` are still open (host denied from the release
session); next step is the cache-busted bundle and route check from a machine
that can reach it, plus a look on a real iPhone in landscape.

## 2026-10-28 — QLD look-through, linked-account transfers, DST display (released)

Released 2026-10-28 (owner authorized): `cd39666` (with `d3fdcbb`, `b1da1b1`)
pushed; owner applied 0060 in the SQL editor first; Pages entry
`index-DQatRxp5.js`. Record: `docs/release/2026-10-28-qld-transfers-dst.md`.
No Worker change. The notes below describe the QLD part.

### QLD look-through

- QLD was shown as a single stock. `src/lib/calc/lookThrough.ts` now reads
  `etf-holdings.json._meta.leveraged` (QLD = 2x, underlying QQQM/QQQ, the one
  with the newest snapshot) and looks through at notional exposure; the excess
  over market value is `leverageFinancing`, so look-through + long tail + cash
  = NAV + leverageFinancing. Exposure page shows it as 杠杆名义敞口.
- Migration `0060_etf_universe_leveraged_underlying.sql`: both ETF universe
  functions report QQQ for a net-long QLD, so QLD-only holders get dynamic QQQ
  holdings and reconcile keeps QQQ's set. No table, grant, or Worker change.
- Verified: `test:etf-holdings` (new look-through cases), CI-equivalent set
  with `build:local`, migration numbering/overloads, 0060 executed twice on a
  throwaway local Postgres 15 with a mock `transactions` table, and the
  exposure page in local demo mode with a QLD buy.

## 2026-10-21 — Schwab overnight quotes (released)

- Schwab's `/quotes` `extended` node carries overnight trades (seen live
  22:14 ET); the `quote` node stops at 20:00 ET. The earlier "no overnight"
  finding was wrong. Details and the fix in
  `docs/release/2026-10-06-schwab-quote-session.md` (2026-10-21 correction).
- Worker: `workers/quote/src/marketData.ts` reads `extended`;
  `provisionalDailyPriceRows` skips overnight quotes. No frontend change; the
  overnight polling slowdown tried first was withdrawn once the data was found.
- Verified: `test:schwab`, `test:quote-status`, `test:nyse-calendar-sync`,
  `typecheck`.
- Deployed `dca-quote` version `8e9bf038` (owner authorized); live check at
  22:19 ET returned `session: overnight` / 夜盘 for VOO, QQQ, NVDA, SMH.
  No database or Pages change. The code is not committed yet.

## 2026-10-07 — user-facing copy cleanup (released)

- Debug-style hints (layout explanations, changelog asides, RPC / cursor /
  dirty / proxy / hex-token wording) were removed or reworded across overview,
  exposure, performance, share, import, data health, and settings.
- Released 2026-10-07 (owner authorized): `f4f5411`, recorded in
  `docs/release/2026-10-07-copy-cleanup.md`. Frontend copy only; no database,
  Worker, or secret change.

## 2026-10-06 — Schwab quote session detection (released)

- Schwab quotes now carry `session`, pre/post-market prices and frontend-matching
  labels (早盘/盘中/盘后/夜盘/休市); first by the New York clock, now by the
  last trade time (below).
- Released 2026-10-06 (owner authorized): `4f1a68a`, `dca-quote` version
  `ce713b1b`, recorded in `docs/release/2026-10-06-schwab-quote-session.md`.
  Live pre-market check returned `sessionLabel: 早盘` from Schwab.
- `test:schwab` benchmark assertion fixed in `3148532` (it still looked for
  `selectedBenchmark`, renamed in `5573e11`).
- Schwab `/quotes` has no overnight trades (checked live 2026-10-06 21:45 ET).
  Since `40f003d` (`dca-quote` version `3e73bf61`) the Schwab session follows
  the last trade time, so overnight quotes read 盘后, and snapshot-served quotes
  match fresh ones. Details in the release record above.
- Not yet observed live: a regular-session and an after-hours (16:00-20:00 ET)
  fetch after this change.

## 2026-09-29 — IBKR statement-anchored append (released)

- Problem: the owner appended a 7-day IBKR export (2026-09-22..28) and the
  health page blocked on statement cash (ledger $5.72 vs statement $5.88).
  IBKR books "FX Translations P&L" as one lump on the period end covering the
  whole export period; the stored 1-year export's lump (2026-09-24) and the
  7-day lump both counted Sep 22-24. Diff reproduced to the cent.
- Fix (front end only, no migration): `src/lib/import/statementAnchor.ts`.
  An IBKR append with a statement opening cash adds a calibration
  `fx_conversion` row the day before the period (opening cash − account ledger
  cash) and reverses superseded FX rows dated inside the period. Calibration
  above $1 blocks the append (missing rows). Replace modes warn when the file
  does not start from zero cash. Contract in
  `docs/architecture/import-and-ledger.md`.
- Verified on the owner's two real exports in a scratch script (not in the
  repo): re-appending the 7-day file adds −0.0429 @ 09-21 and +0.2047 @ 09-24,
  ledger 5.877766 = statement; a second re-import adds nothing. Synthetic cases
  in `test:portfolio-import`. Passed the CI set (`build` with stub public env).
- Released 2026-09-29 (owner authorized): `d11433d`, Pages deployment
  `5d1bed1c`, recorded in `docs/release/2026-09-29-ibkr-statement-anchor.md`.
- Next: owner re-imports `U19133918.TRANSACTIONS.7D.csv` with 「新增导入」
  (expect 2 对账单校准 rows, everything else duplicate) and confirms the
  health page passes.

## 2026-09-29 — overview/performance loading repair (released)

- Core transactions, cashflows, and settings reads now have a 12-second request
  deadline; overview and performance show an error and retry rather than an
  empty ledger when a core read fails.
- Daily prices first read stored closes, then backfill missing symbols in
  independent batches of at most 10. Provider delay no longer holds the core
  page load; failed or incomplete prices keep dependent figures unavailable.
  Overview quotes cover held symbols, watchlist, and benchmark only, and do not
  gate the page. Missing quote-derived holding values display placeholders.
- Passed `test:finance`, `test:ui` (including synthetic loading cases),
  `test:share-privacy`, `test:quote-status`, `typecheck`, `build:local`, and
  `test:release-budget`. Offline browser checks passed for overview and
  performance at 390px with no horizontal overflow or console errors.
- No database, Worker, or secret change. The owner authorized commit and Pages
  release on 2026-09-29; the frontend release is recorded in
  `docs/release/2026-09-29-loading.md`.
- Follow-up: the offline preview exposed a separate first-navigation stall from
  `/performance` to `/`. Route chunks returned 200, but calculating the long
  ledger series during the first render repeatedly restarted the Suspense
  transition. `useLedger` now commits a loading state before building the
  series in an effect; it checks input identities before showing a result.
  Fresh browser contexts passed both first-navigation directions. Local-mode
  builds now disable PWA generation so a preview rebuild cannot keep serving
  obsolete chunks from a Service Worker. The clean offline preview is on
  `http://127.0.0.1:4185/`; production PWA behavior is unchanged.
- Release checks after a fresh `npm ci` in all three packages: CI-equivalent
  tests, `test:ui`, typecheck, offline build and transfer budget passed; a
  synthetic-public-config build confirmed production PWA generation. Blink
  cross-browser checks passed all 18 combinations and the AX-tree audit passed
  26 desktop/mobile views. Lighthouse recheck: overview mobile CLS 0 and
  performance 78; the only full-gate failure is the previously documented
  `/settings` desktop CLS 0.358, reproduced on an unchanged earlier build in
  `docs/release/2026-09-28-overview.md`. The follow-up fix keys the temporary
  overview and ready overview roots separately; mobile CLS attribution fell
  from 0.1234 to 0.0001 across two runs. WebKit, Gecko, authenticated cloud
  routes and real-account data were not tested.

## 2026-09-25 — unified ledger rebuild (local, not deployed)

Commits `5573e11`, `c2615d5`, `cd0cfbd`, `8dfe3ea`, `6dd71b8` on local
`master`; **not pushed** (a push deploys Pages through the Git integration).

What changed, in contract terms (details in
`docs/decisions/2026-09-25-unified-portfolio-ledger.md` and
`docs/architecture/import-and-ledger.md`):

- Every private figure (NAV, cash, net invested, total return, TWR, XIRR, NAV
  bridge, daily P&L, goal outlook) comes from `src/lib/calc/portfolioLedger.ts`
  through `useLedger`. External flows are broker deposits/withdrawals; the old
  trade-inferred SQL V1 curve is no longer read by private pages.
- `src/lib/calc/ledgerChecks.ts` drives the Data Health "账务核对" list and the
  "数据未对账" markers; the NAV bridge reports "无法校验" for empty windows.
- Only Schwab/IBKR files import; TradingView is export-only. IBKR FX legs and
  FX Translations P&L merge into one daily `fx_conversion` event; the IBKR
  statement's ending cash is stored on the account and reconciled.
- Exports: full ledger CSV and TradingView six-column CSV.
- Migration `0058_ledger_accounts_and_fx_conversion.sql` (backup schema,
  `accounts`, `account_id`, `fx_conversion`). Replayed 0001-0058 on local
  Postgres 15 and imported the owner's real IBKR + Schwab exports through the
  real RPC there: accounts assigned, re-import idempotent, RLS isolated, IBKR
  ledger cash = statement ending cash to the cent. Rollback:
  `docs/runbooks/0058-ledger-accounts-rollback.sql`.
- Quote Worker: V2 cache writer now uses `portfolioLedger`; new authenticated
  `POST /api/ledger-performance/refresh`.

Real-data figures (engine on public Yahoo closes, 2026-09-24):

| | Live before | IBKR rows as in DB | After re-import IBKR + Schwab |
|---|---|---|---|
| Total return | +$27.66 | +$30.04 | +$17.27 |
| TWR | −73.74% | −24.62% | −1.83% |
| XIRR | +15.48% | +17.42% | +2.21% |
| Excess vs SPY | −74.31% | −27.74% | −4.75% |
| Cash reconciliation | not checked (display $19.65 vs ledger $22.03) | $0.00 | IBKR statement $96.28 = ledger $96.28 |
| Goal ($60/mo → $1M) | "19 年 1 个月" (single path) vs model ">40 年" | P50 >40 年 · 20 年 0% | P50 >40 年 · 20 年 0% · 40 年 8% |

The −73.74% came from 2026-06-04: V1 charged the SIVE buy's same-day
valuation gap to a $3.03 SGOV base (−0.24% → −58.37% in one day). A negative
TWR remains correct for the IBKR sleeve alone (SIVE and AAOI fell while it was
~$100); XIRR/total return are positive because most money arrived later.

### Production steps — each needs explicit authorization, in this order

Progress — steps 1-6 completed 2026-09-26 (owner authorized):
- Step 1: 0057 was already live (`20260905162138`); no change.
- Step 2: 0058 applied by the owner in the SQL editor (not registered in
  `supabase_migrations.schema_migrations`). Verified: backups hold 14
  transactions / 42 cashflows, existing IBKR rows all assigned, constraint,
  importer allowlist and both triggers present.
- Step 3: quote Worker version `dd41abe8-8f8c-4cfa-bcaa-fe4e3b822757`.
- Step 4: Pages deployed from `0e23b35` (entry `index-BUqNc3sH.js`), then the
  holdings fix `f684cf0`.
- Step 5: IBKR `replace_source` (16 trades, 21 cash events, 56 removed) and
  Schwab append (43 trades, 10 cash events) through the site's importer.
  IBKR statement cash 96.2843796710 @ 2026-09-24 stored on the account.
- Step 6: owner's `performance_method = ledger_twr_v2`; share cache refreshed
  through the Worker. Health page: cash and statement checks pass, share page
  cumulative equals the ledger.
- The position check caught a phantom 0.2582 IBIT (Schwab same-day Sell stored
  before Buy); fixed in `f684cf0`.
- Step 7 (share links) untouched — owner's decision.
- Follow-up 2026-09-26: the monthly P&L calendar drops Saturday/Sunday
  (`f5247d9`, front end only). Pages direct upload `5b056902` from `f5247d9`,
  entry `index-CXM3dabW.js`; built with the public `VITE_*` values taken from
  the live bundle. `master` was then pushed through `ssh.github.com:443`
  (port 22 is intercepted by the local proxy); the Git build `db63bd03` of
  `6d626dd` produced the identical entry and is the current production.
- Follow-up 2026-09-26: the overview value curve no longer clips its lowest
  stroke (`d462d36`, bottom margin 0 → 4, front end only). Git build
  `6f65a04e` of `d462d36` on `dca-tracker-git`, entry `index-D0SLv9uS.js`.

1. Check whether `0057_fix_portfolio_import_validator_privilege` is applied
   (the owner does not remember); apply it if not.
2. Apply `0058` (it backs up `transactions`/`cashflows` into
   `ledger_backup.*_0058` first and prints unassigned manual-row counts).
3. Deploy the quote Worker (`workers/quote`).
4. Push `master` (Pages deploy). Must follow step 2: the new IBKR adapter
   emits `fx_conversion`, which production rejects until 0058 exists.
5. Re-import: IBKR with `replace_source`, then Schwab (approved in principle
   by the owner on 2026-09-25; confirm again before writing).
6. Set the owner's `settings.performance_method = 'ledger_twr_v2'` and refresh
   the share cache, so the share page shows the new TWR. Until then the
   health page flags the share cache (`share_cache` check).
7. Share links: 1 active link `4dc395…1982` (146 visits, last 2026-08-30) and
   3 revoked — the owner decides; nothing was revoked.

Known limits: foreign positions without a daily FX series are valued at the
trade rate (flagged as a warning); a daily FX source (e.g. SEKUSD) is a
follow-up. The in-repo TradingView parser still expects signed cash outflows;
it is no longer an import path.

## Current Goal (before 2026-09-25)

Complete the Portfolio Ledger transition: accept trusted cross-broker imports,
including IBKR multi-currency and individual/foreign-market securities, while
keeping calculations, privacy, and the existing single-owner portfolio boundary
safe.

The implementation and production release are complete. Migrations 0054, 0055,
and 0056 are applied, the Pages/Worker changes are deployed, and public smoke checks
pass. A real private IBKR file remains
intentionally unverified in this session; the owner can select it in the
production importer for the final account-specific check.

The follow-up database fixes were applied as migrations `0055` and `0056` to production. The
frontend error-detail fix is included in this release and is deployed through
the existing Pages Git integration.

## Where things stand

| Area | State |
|---|---|
| Frontend | Portfolio Ledger is live on the existing `dca-tracker-git` Pages project; the importer fix is released through its Git integration |
| Supabase | Migrations applied through `0056`; same-day import ordering and post-batch share validation are live; **no user is on `ledger_twr_v2`** |
| Quote Worker | Version `a6164e6b-2777-4be4-9198-81147c59ada2`, deployed 2026-09-04; foreign symbols route to Yahoo and compatible US symbols keep Schwab |
| Email Worker | Version `b949cda2-f64d-4920-bcc8-eb69abb8d600`, deployed 2026-09-04; reminder copy uses Portfolio Ledger and generic cross-broker wording |
| Working tree | Import-order release changes are limited to the migration, importer UI, and regression contracts; existing untracked artifacts remain outside the release |

Repository: `/Users/junxihuo/Workspace/dca_system`, branch `master` tracking
`origin/master`.

## Release completed — 2026-09-05

- Fixed the unified importer guard that incorrectly disabled `replace_source`
  and `reset_all` when every valid source row was already marked duplicate.
  Append still requires at least one new row; replacement modes can now rebuild
  the complete normalized payload after the explicit scope confirmation.
- Cloudflare Pages project `dca-tracker-git` deployed commit `28a8557` as
  deployment `560ace9b`; the preview URL was
  `https://560ace9b.dca-tracker-git.pages.dev`.
- Cache-busted canonical and preview checks returned 200. The deployed entry
  is `index-Czlx6YmQ.js`, and the transaction chunk is
  `transactions-C0chZhyW.js`; both loaded with HTTP 200 and the latter contains
  the RPC error-detail formatter and import call.
- The production entry bundle contained the Supabase host and no entry-level
  `http://localhost` stub. In a clean real-browser session, `/login` rendered
  with zero console errors/warnings; same-origin Auth health returned 200, and
  a local route mock verified the application POST to `/auth/v1/otp` without
  sending an OTP or reading account data.
- Cache-busted `/`, `/login`, `/transactions`, `/transactions/all`,
  `/performance`, `/exposure`, `/cashflows`, `/health`, and `/settings` all
  returned 200. Migration 0055 is applied; no account-data write was performed
  for this follow-up.

## Follow-up import incident — 2026-09-05

- Production API/Postgres logs show the unified import RPC reaches the database
  and then rolls back during same-day share-order validation; the local parser
  preview itself reports all 51 rows as importable.
- The defect is in the 0050 write contract: rows are inserted by ascending
  `source_index`, but `created_at` was offset by subtracting that index, so a
  later same-day source row sorted before an earlier one.
- Production migration `0055_fix_portfolio_import_source_order.sql` patches the
  renamed legacy function used by the 0054 wrapper. The importer UI keeps
  PostgREST `message`, `details`, `hint`, and `code` visible on failure.
- No account-data write was performed for this follow-up; the migration and
  frontend release use separate, audited paths.


## Release completed — 2026-09-04
## Release completed — 2026-09-05 (0056)

- Applied `0056_validate_imported_share_days` to Supabase project
  `igwacbeojogblacektxr` as version `20260905093842`.
- During the authenticated import transaction only, the row-level share trigger
  now defers validation until the complete batch is present. The new private
  helper nets transactions by ticker and trade date, then rejects any negative
  running position; manual writes retain the strict trigger.
- Structural checks confirmed the trigger marker, post-batch helper call,
  helper grouping, and authenticated/anonymous execute privileges. No account
  rows were read, imported, repaired, or deleted by the migration release.


- Supabase project `igwacbeojogblacektxr` registered migration
  `0054_portfolio_multi_currency` at version `20260904053829`. Metadata checks
  confirmed native-currency fields on `transactions`/`cashflows`; anonymous
  execution of both import functions is denied and authenticated execution is
  allowed as designed.
- Cloudflare Pages project `dca-tracker-git` deployed the working-tree build;
  the deployment preview was `c2ea2b63.dca-tracker-git.pages.dev`, and the
  production domain returned 200 with title `Portfolio Ledger · 组合账本`.
- Quote Worker `dca-quote` deployed version
  `a6164e6b-2777-4be4-9198-81147c59ada2`; `/health` returned 200 and public
  `7203.T` quote routing returned Yahoo/JPY data.
- Email Worker `dca-email-cron` deployed version
  `b949cda2-f64d-4920-bcc8-eb69abb8d600`; its public root returned 200 without
  invoking the protected `/run` mail trigger.
- Cloudflare Pages auth-config revalidation: the production `VITE_*` variables
  were present in the `dca-tracker-git` project config, the current working-tree
  build received them only in-process, and production deployment
  `9a4c9291-81eb-4800-ab70-61abff5f286e` completed successfully. Cache-busted
  canonical and preview checks returned 200; all 37 JavaScript assets loaded,
  the browser login page had zero console messages/errors/warnings, and Supabase
  Auth health/CORS checks returned 200. No OTP was sent and no Supabase rows or
  Worker code/configuration were changed.
- No private transaction CSV was read or uploaded by this session. The
  migration's USD backfill is the only production-row write performed; no
  account-specific rows were manually changed.

## Verified production state

### Pages + quote Worker — 2026-12-05 ledger determinism and pagination

`d8e1035` pushed; Pages deployment `8c8f5b52` and Workers Builds `286d5ba9`
succeeded. Canonical and deployment URLs serve `index-CmIPQPd7.js` /
`index-C7TFu7N1.css`; eight routes return 200; `/login` has zero console
messages; Worker `/health` and quotes respond, ledger refresh requires auth.
The paginated Worker ledger refresh was not exercised on real data. Details:
`docs/release/2026-12-05-ledger-determinism-pagination.md`.

### Pages — 2026-09-29 loading repair

Commits `fcdd9f5` and `ba54ce3` were pushed to `master`. The Pages Git build
`a738641b-726a-4aab-8252-41f5eea9b4e7` deployed `ba54ce3`; cache-busted
canonical and deployment URLs served the same `index-ChsNYlPv.js` and
`index-CsfFh8Ax.css`. Seven public routes returned 200. The isolated `/login`
browser check rendered the email form with zero console warnings/errors and no
account access. No database, Worker, secret, or private-data operation was
performed. Details and the known `/settings` desktop CLS 0.358 limit are in
`docs/release/2026-09-29-loading.md`.

### Database — migration 0052 baseline

Applied by the owner. Independently corroborated from the project's own
Postgres logs (project `igwacbeojogblacektxr`):

- a transaction at `2026-08-24T09:43:47.970Z` ran SQL whose text is
  **character-identical to the repository file**
  `supabase/migrations/0052_ledger_performance_cache_v2.sql` — six distinctive
  markers spanning the whole file (`performance_method`,
  `write_ledger_performance_cache`, `to service_role`, `history_cache_missing`,
  `_public_share_sanitize_history`, `ledger_performance_refresh_universe`) all
  sit at a constant 49-character offset from their position in the file;
- the same statement continues into a `supabase_migrations.schema_migrations`
  registration. The version label `20260824094347` matches the transaction
  timestamp to the second.

**Verified by the owner, not re-verified here:** that the live
`performance_method` default is `adjusted_proxy_v1`, that existing settings
rows remain on V1, that the V2 writer and refresh-universe RPCs are
service-role only, and that `shared_performance_history` still projects through
the sanitizer. This session has only read-only *log* access to the project, not
SQL execution, so those runtime facts are recorded as the owner's verification.

Migration `0054_portfolio_multi_currency` was applied to production on
2026-09-04 and registered as version `20260904053829`. Live catalog checks
confirmed the native-currency columns and the authenticated-only import RPC
contract. The migration backfilled existing USD rows and did not manually alter
any account-specific records.

Earlier migrations `0047`–`0051` were verified in production when applied; see
the archive for each one's checks.

### Frontend — prior release baseline (superseded 2026-09-04)

`master` pushed to `dc3433b` with explicit authorization; Pages rebuilt within
about 100 seconds (entry hash changed from the prior release's
`index-VFqTamI9.js` to `index-CWyiYIX-.js`, confirming the rebuild landed). This
release is the `/transactions` skeleton-footprint CLS fix and the 0.186 hunt
recorded in section 6 of `docs/release/2026-08-24-release-gates.md`, on top of
the route-splitting release at `d17831e`. Checks, all cache-busted:

- `/`, `/transactions`, `/performance`, `/login` and `/health` all return 200;
- driven headless against production, `/` and `/transactions` (unauthenticated,
  so both redirect to `/login`) render with a **silent console**.

This was a smaller change than the route-splitting release, so verification was
scoped accordingly — the full `__vite__mapDeps` content-type audit and the
12-route sweep were not repeated. No login was attempted and no private data
was read. The authenticated routes and a populated `/share/<token>` remain
**unverified in production**, as for every previous release.

**`https://dca-tracker-git.netlify.app` returns 401** — site-level protection on
the Netlify entrypoint added in `9805af6`. That target has never been verified.

### Quote Worker — prior deployment baseline (superseded 2026-09-04)

`workers/quote` at `45f56e8` was deployed with explicit authorization. New
version `e5bd372b-1090-4955-b072-867bbc14180a`, 100% of traffic; upload
100.69 KiB, 23.75 KiB gzip. Bindings, secrets and the four cron triggers are
unchanged.

**This corrects the previous handoff's baseline.** It recorded the live Worker
as `8d63a31a-2d64-4997-a039-a95dee51816e` without the V2 refresh code. Both
halves are wrong, per `wrangler deployments list` and `wrangler versions view`:

- `8d63a31a` was created 2026-08-19T13:42:20Z and superseded five seconds later
  by `7e097e7f`. Three further deployments followed it.
- The version actually serving traffic before this one was
  `0aeeb1bc-a7d7-45f0-871b-e659d9816bec`, created **2026-08-24T09:39:35Z** —
  13m40s after `45f56e8` was authored (09:25:55Z) and 4m12s before migration
  `0052` was applied (09:43:47Z). Its `ALLOWED_ORIGINS` already carries the
  Netlify entry from `9805af6`, so it was uploaded from a tree at or after that
  commit.

So the V2 refresh code was almost certainly already live from 2026-08-24, and
this deployment re-published the same commit rather than landing it. That is
timing evidence plus one binding, not proof: wrangler cannot show a past
version's code, so `0aeeb1bc`'s exact contents stay unproven. What is certain is
that the ALLOWED_ORIGINS Netlify entry was **not** new in this deployment.

Pre-deploy: `npm run typecheck` and `npm run test:finance` pass, and
`wrangler deploy --dry-run` builds the bundle — the relevant check, because
`ledgerPerformance.ts` imports `src/lib/calc/ledgerTwr.ts` across the repository
boundary. `npm ci --prefix workers/quote` was not re-run; the existing
`workers/quote/node_modules` built it.

Post-deploy, all cache-busted: `/health` 200, refresh CORS preflight 200 for
both `https://dca-tracker.pages.dev` and `https://dca-tracker-git.netlify.app`
(each echoed back in `access-control-allow-origin`), unauthenticated refresh
401, and `/api/quote?symbols=VOO` 200 with a real snapshot quote.

**Not verified:** the V2 refresh has never executed against a real portfolio,
because `ledger_performance_refresh_universe` selects only settings rows with
`performance_method = 'ledger_twr_v2'` and no user is on V2. It returns an empty
set, so nothing is computed and nothing is written — that was true before this
deployment too.

### Market data

- Quote Worker `e5bd372b-1090-4955-b072-867bbc14180a` serves health 200, refresh
  CORS preflight 200, and unauthenticated refresh 401. SMH's primary channel is
  StockAnalysis' public HTML holdings page, checked against the verified
  2026-08-18 official snapshot so older data cannot overwrite newer.
- `src/data/etf-holdings.json` holds VanEck's official SMH holdings as of
  2026-08-18: 25 equity constituents totaling 99.93%, cash rows excluded.
- A real SMH refresh through the deployed Worker remains **unverified**; direct
  local `curl` to VanEck still resets the connection.

## The 42725 nightly failure — found and fixed in the repo this session

The chained cron **does complete**, which answers the previous handoff's first
next step. From the project's own Postgres and edge logs, the 2026-08-31 04:10
firing ran `active_monitor_universe` → four `upsert_daily_prices` (all 200) →
`refresh_due_performance_caches` → `ledger_performance_refresh_universe` (200,
body `[]`, as expected while no user is on V2). The 12:15 retry ran the same
chain with nine `upsert_daily_prices`, all 200. A price-sync rejection would
have stopped the chain before the V2 call, so the daily prices are being
written and `daily_prices` is current.

What the same logs also show is a failure that had never surfaced.
`refresh_due_performance_caches` returns **400 on every firing**:

```
42725  function public._performance_source_hash(uuid) is not unique
```

`0028` removed the default from `_performance_source_hash(uuid, text)` on
purpose, because the one-argument wrapper makes a defaulted two-argument form
unresolvable. `0043` (authored 2026-07-28) put `default 'SPY'` back and `0047`
carried it. `create or replace function` adds a default without complaint, so
both applied cleanly and only the call failed. `refreshDuePerformanceCaches` in
`workers/quote/src/index.ts` catches and `console.warn`s, so the nightly cache
warm-up has been a silent no-op for about a month.

Impact is bounded: nothing is written wrong, and the cache is still refreshed
on demand by the client (`refresh_performance_history_cache` returns 200 in the
same logs). The cost is that the first dashboard load after a data change pays
the full recompute.

`supabase/migrations/0053_fix_performance_source_hash_ambiguity.sql` drops the
two-argument form and recreates it with the 0047 body and no default —
`create or replace` cannot remove a default — and ends with a `do $$ … $$` that
resolves a one-argument call so a future regression fails the migration loudly.
`npm run test:migration-overloads` (new, `scripts/verify-function-overloads.mjs`)
replays every create/drop across the migration set in file order and fails on
the whole 42725 class. It is mutation-tested both ways: removing `0053`
reproduces the production error, reintroducing the default inside `0053` fails
it. Rationale, the four registered pre-existing ambiguities, and rollback:
`docs/decisions/2026-08-31-function-overload-ambiguity.md`.

Migration `0053` was applied to production at `2026-09-03T17:20:24Z` and
registered as `fix_performance_source_hash_ambiguity`. Live catalog inspection
showed both `_performance_source_hash` overloads without argument defaults,
with the existing `security definer` and service-role-only ACL unchanged. The
04:10 UTC cron on 2026-09-04 returned HTTP 200 for
`refresh_due_performance_caches`; no post-migration 42725/`not unique` appeared.
Two cache rows received refresh attempts and updates, and the dirty count was
0 afterward, confirming that the warm-up completed. No user
`performance_method` was changed.

## The V2 performance method — read this before touching it

Migration `0052` added the storage and write surface for `ledger_twr_v2`. It
changes nothing until a user's `settings.performance_method` is flipped, and
**no user has been flipped**.

- V2 rows sit beside V1 in `performance_history_cache`, which was already keyed
  `(user_id, benchmark, method)`. V1 is untouched and remains the default.
- The engine is **not** in the database. `src/lib/calc/ledgerTwr.ts` is the one
  implementation — the module `test:finance` reconciles against Portfolio
  Performance 0.86.0 — and `workers/quote/src/ledgerPerformance.ts` imports it
  directly rather than copying it.
- `write_ledger_performance_cache` validates against an allowlist and then
  *builds* the payload itself, so a caller contributes values and never keys.
- **Do not add a silent V1 fallback.** When a user is on V2 with no V2 row, both
  readers return `history_cache_missing` naming the method, on purpose: a
  fallback would let the dashboard and the share report different methods.
- `return_pct_user` is a **fraction**, not a percent, in V1 and V2 alike.

Rationale and rejected alternatives:
`docs/decisions/2026-08-24-ledger-twr-v2-cache-writer.md`.

## Next steps

1. **The Portfolio Ledger release is complete.** Migration `0054` is applied,
   the Pages/quote/email deployments are live, and public smoke checks pass.
   The remaining account-specific check is for the owner to select the private
   IBKR export in production; this session intentionally did not read that file.
2. **B2 — the `ledger_twr_v2` switch.** B1 closed on 2026-08-23. What remains is
   a full re-import and a V1 regression, both needing authorized cloud work.
   Only after those should any user's `performance_method` be flipped. Flipping
   it is a deliberate database action; there is no UI for it by design.
3. **Cross-browser: WebKit and Gecko.** `docs/release/probes/cross-browser-check.mjs`
   already drives Safari over the built-in `safaridriver`; it needs Safari →
   设置 → 高级 → 显示网页开发者功能, then 开发 → 允许远程自动化, turned on by
   hand. Re-running it then fills the WebKit row with no code change. Gecko
   needs Firefox installed, which the owner declined.
4. **Accessibility: a real assistive-technology pass.** The mechanical half is
   done (0 findings over 26 scans). What is open is VoiceOver/NVDA announcement
   order, live-region timing, braille, rotor and gesture navigation, plus the
   cloud-only routes (`/cashflows`, a populated `/share/<token>`, the
   authenticated login flow).
5. **Performance follow-ups — released; the two items behind them are now
   settled, but the second fix is not deployed.** Route-level code splitting and
   the reserved-height work shipped in `1f3e027`; sections 5 and 6 of
   `docs/release/2026-08-24-release-gates.md` carry the numbers. First-load JS
   went 427.41 → 171.65 KiB gzip with the budget ratcheted to match, and
   emulated-mobile Lighthouse performance went 66–84 → 86–92 across the six
   measured routes.

   `/transactions` is fixed and **released at `dc3433b`**: its recent-ledger
   placeholder was `h-24` against a 324/402 px list, which pushed the section
   below it off screen. `TxnListSkeleton` now carries that footprint and the
   route reads 0 CLS on both form factors, down from 0.015 mobile and 0.044
   desktop.

   The intermittent 0.186 class on `/performance` desktop **did not recur** in
   33 runs, 30 of them driven concurrently with a full Lighthouse sweep — the
   contention the original spike needed — plus two full gate sweeps under that
   contention, worst run 0.005. Its deterministic causes are gone and nothing
   left on the route changes size after first paint. That is not proof it is
   impossible; `docs/release/probes/cls-attribution.mjs` (now with
   `PROBE_FORM_FACTOR=desktop` and `PROBE_RUNS`) makes the next occurrence
   attributable in one run instead of a sweep.

   Still untouched: `supabase` (52.17 KiB gzip) is first-load because the auth
   check runs before any route renders. Looked at on 2026-08-31 and **not
   changed, on purpose.** It is already its own chunk and reaches the browser
   as a `modulepreload` in the head, so it is fetched in parallel with the
   entry, not after it. Making `useAuth` import it dynamically would take
   52 KiB out of the measured first-load set, but the session check would then
   start a round trip later — a real win for a logged-out visitor landing on
   `/login`, and a real loss on every warm authenticated load. This is one
   person's portfolio and that person is nearly always signed in, so the trade
   goes the wrong way. Revisit only if the anonymous `/share/<token>` route
   becomes the common entry point.

   What did change on 2026-08-31: the budget's `externalRenderBlockingOrigins`
   gate was counting the Google Fonts stylesheet inside `<noscript>`, and
   because it counts distinct *origins*, that phantom made a genuinely
   render-blocking fonts stylesheet in the head read as the same `1`. The gate
   passed on a build carrying the exact regression `ce2cd21` removed.
   `scripts/verify-release-budget.mjs` now strips `<noscript>` and the budget is
   ratcheted `1 → 0`; both directions are mutation-tested. Section 7 of
   `docs/release/2026-08-24-release-gates.md` has the table. No page bytes
   moved — first-load JS is still 171.65 KiB gzip.
6. **Prior SMH follow-up.** Verify the authenticated
   `POST /api/etf-holdings/refresh` with a synthetic account, including partial
   provider failure, final-holder deletion, and re-buy refresh, and SMH access
   to the VanEck JSON dataset from the deployed Worker runtime.

## Known issues recorded but not fixed

- **Legacy share fallback projects warnings only, not series.** The
  `portfolio_history_cache` fallback branch in `shared_performance_history`
  returns `public_history` with only its `warnings` projected; an injected
  `nav_user` in its *series* would reach an anonymous reader. **Not a live
  leak** — migration `0023` truncated that table and no migration since writes
  `public_history`, so the branch is unreachable. Close it deliberately if that
  table is ever repopulated.
- **Four zero-argument RPC overloads are ambiguous the same way.**
  `performance_history`, `performance_cache_status`,
  `refresh_performance_history_cache` and `tracked_symbol_coverage` each have a
  `(p_benchmark text default …)` form plus an explicit zero-argument wrapper, so
  a no-argument call has two candidates. **No production failure observed** —
  the client passes `p_benchmark` by name, which PostgREST resolves — but the
  zero-argument fallback branches in `src/hooks/usePerformanceCache.ts`,
  `usePortfolio.ts` and `useDemoDcaData.ts` would raise 42725 instead of falling
  back. Registered as non-blocking warnings in
  `scripts/verify-function-overloads.mjs`; fixing them drops and recreates four
  functions granted to `authenticated`, one of them part of the 0052 V2 cache
  contract, so it is a separate authorized change.
- **The quote Worker swallows RPC failures from the daily sync.**
  `refreshDuePerformanceCaches` catches and `console.warn`s, which is why the
  42725 breakage above ran for a month unnoticed. Changing that is a Worker
  deploy and was not done.
- **The writer's magnitude check is a smell test.** It rejects a return outside
  ±1000, which catches a NAV like `138499.04` in a return field but not a small
  amount — `921.53` passes. The guarantee is the key allowlist, not this bound.
- **`test:share-privacy` reads migration text**, so it cannot audit the cache
  writer chain. `_performance_history_for_user_fast_base` has no static
  definition anywhere: `0029` created it by renaming and `0037`/`0043`/`0047`
  patch it in place. That is exactly why the public boundary projects rather
  than trusts.

## Standing constraints

- Production deploys, secrets updates, OAuth flows, and production database
  changes each require explicit authorization for that exact operation. Deploys
  are authorized one at a time.
- Keep the synthetic-file import smoke test separate from real brokerage data.
  The user-provided real CSV has never been read, copied, or imported.
- `VITE_LEDGER_IMPORT_V2=0` is an explicit compatibility rollback only.
- The competitive scorecard's choice of Wealthfolio as the interaction reference
  is a research decision, never a production release authorization.
- Import icons from `src/components/icons.tsx`, never `lucide-react` directly.
- Do not run Prettier on this repository — there is no config, so it reformats
  whole files to defaults that do not match the surrounding code.
- Do not extend `portfolio_history_cache`; it is legacy compatibility surface.

## Risks and boundaries

- Full reset deletes all current-user transactions, cashflows, and funding
  batches before rebuilding ETF trades and imported cash events. Any validation
  or write error must roll back the whole RPC transaction.
- Dividends, interest, withdrawals, taxes, and unsupported cash events remain
  omitted from the Schwab compatibility write path. The adapters and unified
  preview normalize them locally; the ledger performance method stays separately
  gated.
- Public share responses remain percentage-only. Absolute settled and allocation
  amounts stay behind owner RLS and are never added to public JSON contracts.
- The Pages edge can serve a cached `index.html` naming the previous bundle for
  a few minutes after a deploy. Always verify with a cache-busting query
  parameter before concluding a deploy has or has not landed.

## Verification

Default CI-equivalent set, plus the budget gate that now runs after build:

```bash
npm run test:finance
npm run test:email-reminder
npm run test:quote-status
npm run test:share-privacy
npm run typecheck
npm run build
npm run test:release-budget
```

Migration changes additionally need the two scoped static checks, neither of
which is in CI:

```bash
npm run test:migration-numbering
npm run test:migration-overloads
```

Release-time browser probes are not in CI and are run by hand:
`docs/release/probes/` (Lighthouse, cross-browser, layout-shift attribution) and
`docs/accessibility/probes/` (axe, keyboard, reduced motion, reflow and target
size, accessibility tree). `docs/release/README.md` carries the release
checklist.

## Related files

- `PROJECT.md`, `PRODUCT.md`, `DESIGN.md`, `AGENTS.md`
- `docs/PERFORMANCE_SPEC.md`, `docs/LOOKTHROUGH_SPEC.md`
- `docs/architecture/performance-and-privacy.md`,
  `docs/architecture/import-and-ledger.md`
- `docs/release/README.md`, `docs/release/2026-08-24-release-gates.md`
- `docs/accessibility/2026-08-20-wcag-route-audit.md`
- `docs/decisions/2026-08-24-ledger-twr-v2-cache-writer.md`,
  `docs/decisions/2026-08-23-public-share-warning-projection.md`
- `docs/research/competitive/2026-08/requirements-audit.md`
- `docs/tasks/2026-08-19-competitive-learning-rectification-plan.md`
- `docs/runbooks/deployment.md`, `docs/runbooks/database-migrations.md`
- `supabase/migrations/0052_ledger_performance_cache_v2.sql`
- `supabase/migrations/0053_fix_performance_source_hash_ambiguity.sql`,
  `scripts/verify-function-overloads.mjs`,
  `docs/decisions/2026-08-31-function-overload-ambiguity.md`
- `supabase/migrations/0054_portfolio_multi_currency.sql`,
  `src/lib/import/ibkr.ts`, `src/lib/import/schwabLedger.ts`,
  `scripts/verify-portfolio-multi-currency.mjs`
- `workers/quote/src/ledgerPerformance.ts`, `src/lib/calc/ledgerTwr.ts`
- `src/components/icons.tsx`, `src/lib/import/`
- `docs/archive/ai/2026-08-handoff-sessions.md` — the 2026-08 session narrative

## 2026-09-28 — overview compact layout release

Owner authorized commit and Pages release. Small portfolios (0-2 holdings)
use a full-width holdings section followed by three equal-height panels on
desktop; the next-check section is a compact action row. No database or Worker
changes. DEV-only `demoHoldings=1|2` fixtures rebuild synthetic funding and
trades together; production ignores the query parameter.

Verified locally: finance, email-reminder, quote-status, share-privacy,
typecheck, UI checks, offline build and release budget. Desktop two-position
layout and 390px one-position layout inspected; no horizontal page overflow.
Blink compatibility (18 runs) and accessibility-tree audit passed. Safari and
Firefox were not covered. Release details: `docs/release/2026-09-28-overview.md`.

Lighthouse overview passed; full gate has existing performance/settings desktop CLS failures, reproduced on bc274b3. Verified production: `a4752f0` (UI commit `9286d22`), Pages deployment
`db3950c5-f83d-4461-8891-c1bedd710da2`; entry `index-DkGZ9zPm.js`, stylesheet
`index-YLJTJvRC.css`, overview chunk `dashboard-Flsp_m4t.js`. Cache-busted
production assets contain compact holdings layout, equal-height panels and
compact footer. Root/login/performance/transactions/health return successfully.
Login rendered without missing-config warning or console errors. Private data
was not inspected. GitHub CI failed only at production build due to absent
public VITE configuration; Pages production build succeeded independently.
Follow-up: repair CI build environment and existing performance/settings CLS.
This receipt is included with the subsequent performance layout release.

## 2026-09-28 — performance layout discussion demo

Standalone local prototype: `outputs/performance-demo.html` and
`outputs/performance-demo.js`, served by the existing Vite dev server at
`/outputs/performance-demo.html`. Synthetic data only. Calendar shows amount
and TWR together with pale gain/loss backgrounds; curve and three period
metrics update together. Supporting explanations and daily rows collapse.
Verified month navigation, date selection, 1M/3M metric changes and 390px
page width without horizontal overflow. Production React code, database and
Workers unchanged; not committed or deployed. Next: collect owner feedback
before integrating the selected layout into the real performance page.


## 2026-09-28 — performance layout implemented locally

Owner selected the calendar/curve demo and requested local integration.
Changed `src/app/performance.tsx`, `src/components/MonthlyPerformanceCalendar.tsx`,
`src/components/IbkrPerformancePanel.tsx`, and the obsolete calendar mode
assertions in `scripts/verify-ui-behavior.mjs`. Calendar is first, showing both
USD P&L and daily TWR with pale gain/loss backgrounds and selectable full-value
details. Monthly totals with missing inputs display a dash. Curve metrics use
the last rebased chart point, so period selection updates all three metrics.
Ledger explanation/status tools are in a collapsed section; reconciliation,
price and refresh-error warnings remain visible. Existing ledger calculations
and public share are unchanged.

Verified: typecheck, UI/calendar checks, finance fixtures, offline build,
release budget and diff whitespace checks. Browser: All to 1Y changed portfolio
return from +1557.73% to +21.77% on bundled demo data; May/June navigation and
May 6 selection showed matching full daily amounts. At 390px, calendar and
curve fit without horizontal page overflow. No production data accessed.
No database/Worker/deployment changes; not committed or pushed. Next: owner
reviews `http://127.0.0.1:4173/performance`, then requests any refinements or a
separately authorized release. Prior CI configuration/CLS issues remain tracked
in the overview release record; no new Lighthouse claim is made here.

Follow-up: owner requested smooth performance curves. Both portfolio and
benchmark lines now use monotone interpolation; data and period calculations
are unchanged. Local only.

Performance release authorized by owner. Full default tests, offline build and
resource budget passed; Pages Git integration will build production with its
configured public environment. See docs/release/2026-09-28-performance.md.

Pre-push release gates: performance Lighthouse mobile 84 / desktop 100,
accessibility 100, CLS rounds to zero. Full gate still fails on unchanged
settings desktop CLS 0.358 (previously baselined); Blink and AX audits pass.

## Verified production — performance layout, 2026-09-28

Published `14aaad7`; Pages `ab856a83-93b9-4262-a95e-cb8dae514b92`. Entry
`index-CKwP3OAD.js`, CSS `index-CNCpIXKu.css`, performance chunk
`performance-8pAmlbzz.js`. Cache-busted live assets verified combined calendar,
period metrics and monotone curves. Root/performance/login load; login has no
missing-config warning or console warnings/errors. No private account viewed,
no Worker/database changes. Remaining issues: existing settings CLS and CI
public-environment configuration; see release record. Receipt included with
the subsequent exposure layout release.

## 2026-09-29 — exposure layout discussion demo

Owner requested a standalone demo after discussing mobile bars appearing equal.
Added `outputs/exposure-demo.html` using synthetic data only, served at
`http://127.0.0.1:4174/exposure-demo.html`. Bars scale relative to the largest
weight with the scale stated explicitly; true NAV weights remain visible.
Mobile rows put labels above full-width segmented bars. Native details show
source contributions; top-eight list expands to fourteen. Compact coverage
summary and desktop/mobile preview switch included. Browser verified mobile
preview, source expansion and show-more/collapse interactions. Screenshot:
`outputs/exposure-demo-preview.png`. No application, database or Worker changes;
not committed or deployed. Next: owner reviews demo before local integration.

## 2026-09-29 — exposure layout release authorized

Owner approved the demo and requested commit/deployment. Implemented in
`src/app/exposure.tsx`: relative bar scale, full-width mobile bars, native source
disclosures, compact coverage summary and 8/14-stock toggle. Calculations,
database, Workers and public share unchanged. Local checks, Blink compatibility
and AX audit pass; Lighthouse and deployment pending. Details and known limits:
`docs/release/2026-09-29-exposure.md`.

Before commit/push, owner raised that a dominant holding still makes long-tail
bars look like dots under linear scaling. Release has not been committed or
pushed. Proposed a small-holdings focus toggle (exclude the largest chart row,
keep it in the summary, clearly relabel the scale); alternatives are separately
scaled groups or a numeric tail list. Awaiting the owner's display preference
before further UI changes and production release. Existing tests remain valid
for the first implementation; rerun affected checks after the chosen revision.

Owner requested all three alternatives as demos before choosing. Created
`outputs/exposure-compare.html`, opened in the built-in browser at
`http://127.0.0.1:4174/exposure-compare.html`. Same synthetic 60%-to-0.1%
portfolio for each: A focus toggle excludes largest row; B separately scaled
>=5% and <5% groups; C numeric two-column tail below 5%. Source disclosures and
mode toggles verified, all three fit 320px without overflow. No console errors.
Original demo preserved. Screenshot: `outputs/exposure-compare-preview.png`.
Next: owner chooses the candidate; integrate and verify before the already
authorized commit/release. No commit/push/deployment performed in this turn.
Initial candidate Lighthouse completed: exposure 88/100, AX100, CLS0; full
suite still fails solely on known settings desktop CLS0.358. Release record
updated. Other pre-existing working-tree files preserved.

## 2026-09-29 — selected C, adaptive-boundary demo

Owner selected C but requested continued demo work and removal of the fixed 5%
boundary. Added `outputs/exposure-c-demo.html` and `outputs/exposure-c-demo.js`;
opened at `http://127.0.0.1:4174/exposure-c-demo.html`. Auto groups by a minimum
24px visible bar length using measured track width and maximum weight, rounded
up to a displayed 0.1 percentage point. Manual slider overrides the boundary.
Concentrated and balanced synthetic portfolios both sum to 82% decomposed.
Verified concentrated phone/desktop boundaries 4.5%/2.4%, balanced desktop
0.5%, manual all-numeric/all-bar endpoints, disclosures and 320px no overflow.
Console errors/warnings empty. Numeric disclosures expand to a full row.
Screenshot `outputs/exposure-c-preview.png`. Production React remains the prior
uncommitted candidate; this adaptive C revision is demo-only. No deployment or
database/Worker changes. Next: owner reviews C before integration and release.

C demo follow-up: owner requested better automatic grouping for diversified
holdings. Auto now combines the 24px readability floor with a six-row mobile /
eight-row desktop bar budget. Equal weights stay together; a tied group crossing
the budget moves entirely to numbers. Rank-derived boundaries use the actual
smallest retained weight, not a fixed percentage. Manual override unchanged.
Browser verified diversified phone 6 bars (52% NAV) / 8 numeric (30%), desktop
8 bars (62%) / 6 numeric (20%); concentrated phone still 2 bars / 12 numeric.
Demo remains on diversified desktop view. Screenshot:
`outputs/exposure-c-balanced-preview.png`. Changed only the standalone demo
HTML/JS and this handoff in this follow-up; no deployment or database impact.

## 2026-09-29 — automatic C implemented locally

Owner requested removing manual adjustment and integrating C locally for review.
Updated `src/app/exposure.tsx`, added `src/lib/exposureDisplay.ts`, and added
behavior fixtures to `scripts/verify-ui-behavior.mjs`. Actual track measurement
via ResizeObserver combines a 24px readability floor with 6/8 mobile/desktop
bar limits; ties are kept together. Numeric holdings use two columns and expand
full-width for source details. Existing top-14 scope and remainder disclosure
retained. Removed manual controls from standalone C demo too. Financial
calculations, database, Workers and production unchanged; nothing committed.

Verified typecheck, UI (including concentrated/dispersed/ties/all-equal/empty/
single-stock grouping), finance, offline build, release budget and diff checks.
Browser: desktop 4 bars/10 numbers, mobile 3 bars/11 numbers with bundled local
data; source disclosure works, 390px and 320px no overflow. Current preview:
`http://127.0.0.1:4182/exposure` (new port avoids stale service-worker assets on
4180). Screenshot `outputs/exposure-c-local-preview.png`. Owner reviewed the
local implementation and authorized release. Final C checks: finance,
email-reminder, quote-status, share-privacy, UI, typecheck, offline build,
release budget, Blink (18 combinations), and AX tree (26 views) pass.
Lighthouse `/exposure` mobile/desktop performance 88/100, accessibility 100/100
and CLS 0/0; the full-route gate still fails on the previously known
`/settings` desktop CLS 0.358. See `docs/release/2026-09-29-exposure.md`.

## Verified production — exposure C layout, 2026-09-29

Published `406f703`; Pages deployment
`9527e87f-e983-4b52-8dfa-195c5855b637` is Active. Production entry
`index-9sNdg11K.js`, CSS `index-CsfFh8Ax.css`, exposure chunk
`exposure-6D5kg4jZ.js`. Cache-busted root, exposure, login and other named
deep links returned HTTP 200; the exposure chunk includes automatic grouping
and numeric-list UI. The production login form rendered without a missing
configuration warning or console errors/warnings. No private account, database
or Worker was accessed or changed; details are in the release record.

## 2026-10-09 — share permission demo

Owner asked for per-link share permissions with two levels: 1) the current
report view (percentages only), 2) full read-only — the owner's own layout
with every page except settings, minus the important write actions (add,
edit, delete). Local only, not committed or deployed.

- Owner side: `outputs/share-permission-demo.html` / `.js` (synthetic links),
  served by `dev-local` at
  `http://localhost:5174/outputs/share-permission-demo.html`. Choose the level
  when creating a link; switch it per link (upgrade needs a confirmation that
  lists what becomes visible; downgrade is immediate); comparison table.
- Visitor side embeds the real app rather than a mock. Report links open the
  real local share page; full read-only opens the real pages with
  `?sharePreview=full` (`src/lib/sharePreview.ts`, `READ_ONLY_SHARE`;
  development builds only, kept per tab in sessionStorage, `?sharePreview=off`
  or the banner's 退出预览 clears it). In that mode: no settings in either nav
  (the phone bottom nav shows 健康 in its place), `/settings/*` renders
  `ReadOnlySettingsBlocked`, a banner sits above the top bar, and these are
  hidden: manual entry, the import panel, row edit/delete menus, cashflow
  add/edit/delete, exposure/share-cache/performance-cache refresh, price
  backfill, Schwab reauthorize, closed-symbol delete, the share-link audit,
  the goal-planner link, the dev seed panel, and ledger export.
- Production: `READ_ONLY_SHARE` folds to `false`; a stub-env build contains
  none of the preview code.
- Checks: typecheck, test:ui, test:share-privacy, test:finance, build (stub
  public env) and release budget (first load 184.05 / 194 KiB gzip) pass.
  Browser: all seven views plus `/settings` and `/settings/share` in
  read-only mode at desktop width, ledger page at 390px with no overflow,
  report link renders the real share page with no amounts, no console errors.
- Open decision: full read-only conflicts with the public-share privacy
  contract (PROJECT.md, AGENTS.md, `test:share-privacy`). Shipping it needs a
  decision record amending that contract, a new migration (`share_links.scope`
  plus authenticated-by-token RPCs for the amounts), a scope-aware privacy
  check, and wiring `READ_ONLY_SHARE` to the link's scope instead of a dev flag.
- Released 2026-10-09 (owner authorized): `bdaf36d`, Pages entry
  `index-DpTC8GEk.js`, recorded in `docs/release/2026-10-09-share-preview.md`.
  Production behavior is unchanged; the preview runs only in development.
  Next: owner decides on the privacy contract before real full read-only links.

## 2026-10-09 — full read-only share scope (released)

Owner amended the privacy rule and asked for a real release of full read-only
links. Decision: `docs/decisions/2026-10-09-full-read-only-share-scope.md`;
PROJECT.md, AGENTS.md and `docs/architecture/performance-and-privacy.md` now
state the rule per scope.

- Migration `0059_share_link_scope.sql`: `share_links.scope` (`report` default
  | `full`), `shared_link_scope(token)` (scope only, no visit count) and
  `shared_full_ledger(token)` (full, unrevoked, unexpired links only; settings,
  accounts, transactions, cashflows from a column allowlist; no user id, import
  key, batch id or reminder email; counts a visit).
- Front end: `/share/<token>` checks the scope; a full link stores the token
  per tab (`src/lib/shareSession.ts`) and reloads into the normal pages, whose
  hooks read `shared_full_ledger` (`src/lib/sharedLedger.ts`) and the existing
  share history cache. Settings, write controls, and owner-only maintenance
  reads are hidden. Settings → 分享链接 chooses the scope on creation and per
  link, with a confirmation before raising a link to full.
- `test:share-privacy` has a separate full-scope allowlist plus checks for the
  scope / revocation / expiry gate, owner filtering, and no whole-row
  serialization; four mutations of 0059 each fail it.
- Verified on a scratch local Postgres 15 (all 59 migrations replayed, Supabase
  roles stubbed): anon gets only its own link's owner rows; report, revoked,
  expired and unknown tokens get an error; no email / import key / user id in
  the payload; anon and another user cannot change a link's scope (RLS); the
  owner can. Local browser: owner scope controls and confirmation, full link →
  read-only pages without settings, report link → percentages only.
- CI set, UI, migration numbering/overloads, offline build and budget
  (183.47 / 194 KiB) pass.

Released 2026-10-09: the owner applied 0059 in the SQL editor; anonymous
probes confirmed both functions; `c295986` deployed as Pages entry
`index-DsLEnpKb.js`. Record: `docs/release/2026-10-09-full-share-scope.md`.
Existing links stay `report`. Next: the owner creates or raises a link to
`完整只读` and opens it in a private window to confirm the real end-to-end path,
which no one has exercised in production yet.

## 2026-10-13 — overview goal progress uses observed deposits (released)

The overview「目标进度」panel no longer feeds `settings.monthly_dca_usd` into the
goal simulation. `src/lib/calc/contributionPace.ts` reads the ledger's external
cash flows: window = last 12 months, or from the first deposit for a younger
ledger (that first deposit is opening capital, excluded); withdrawals offset;
under 30 days of history gives no estimate. The panel shows the pace and the
deposit count. The settings goal planner still uses the typed
amount, and the reminder email Worker is unchanged.

Verified: `test:finance` (new pace assertions in `verify-goal-probability.mjs`),
`test:ui`, `test:share-privacy`, `typecheck`, `build:local`, release budget
(183.46 / 194 KiB). Browser on bundled demo data: panel shows the pace and
P50 / 20-year figures, 375px with no horizontal overflow, no console errors.
No database or Worker change. Release record:
`docs/release/2026-10-13-goal-observed-pace.md`.

## 2026-10-28 — P&L calendar wrong on 10-26/10-27 (front-end fix, not deployed)

Cause: `readFromSupabase` hit PostgREST's 1000-row cap (the owner needs 1146
rows), so stored closes stopped ~2026-09-22; `symbolsNeedingBackfill` did not
flag QLD/BOXX (window start 10-26 is under 7 days from the end), so 09-22
closes were carried forward. Fix: `fetchAllRows` pages `daily_prices`
(`trade_date`, `ticker` order, `.range`), and the backfill check also flags a
symbol whose stored series ends more than 4 days before its window start.
Tests in `scripts/verify-price-loading.mjs` (`test:ui`). No DB change.
Same 1000-row risk remains, unfixed, in `usePortfolio.ts` (`transactions`,
`cashflows`) and `useEtfHoldings.ts` (`etf_holdings`). The 10-27 intraday Yahoo
rows should be overwritten by the nightly Schwab job.
