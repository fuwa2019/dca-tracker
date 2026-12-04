# 2026-12-04 YTD import reconciliation, IBKR transfer pairing, SIVE.ST

Scope: the SPA and Supabase migration 0061 (data only). No Worker deploy,
secret, or KV change. Owner authorized push and release of the SPA.

## Change

- `a3998a2` Schwab `MoneyLink Deposit` is a broker deposit (sign-sensitive,
  like `MoneyLink Transfer`); `MoneyLink Withdrawal` is a withdrawal.
- `ea1f24d` An append audited against the account ledger reconciles the
  account after the import (ledger rows plus new rows, duplicates once, the
  IBKR statement anchor on the same basis). The review step labels the basis
  and keeps the file-only figures; a warning names tickers whose shares go
  negative and the file's first date. New synthetic `test:ibkr-ytd`.
- This change, IBKR importer:
  - Linked-account transfer pairs are dropped only when both legs are
    internal cash transfers (现金转账 / Cash Transfer). An external
    电子资金转账/wire/ACH deposit and an external withdrawal of the same amount
    on the same day in the other account stay as two flows.
  - Append over a ledger built from single-account exports: when one or both
    legs of a pair are already booked under the same import key, the pair is
    kept; the booked leg deduplicates and the other is written, so the two
    net to zero. Replace mode and appends with no booked leg drop the pair.
  - SEK listings get the Stockholm suffix (`SIVE` -> `SIVE.ST`). Their import
    keys keep the bare symbol, so earlier imports still deduplicate.
  - `exposureConfig.ts` lists `SIVE.ST` (and `SIVE`) in the AI 铲子线.
- Migration `0061_stockholm_ticker_suffix.sql` renames stored SEK trades
  without a suffix to `<symbol>.ST`, keeping `import_key`, with the oversell
  trigger suspended for the statement and the renamed timelines checked
  afterwards. Executed twice on a throwaway local Postgres 15 with a mock
  `transactions` table carrying the real `_check_sell_shares`,
  `_clear_transaction_import_identity_on_edit` and symbol normalization
  triggers: a plain rename is refused by the oversell guard, the migration
  succeeds and is idempotent, keys are kept, the trigger is re-enabled.

## Order

The SPA is safe before the migration: keys are unchanged, so re-imports
deduplicate either way. Until 0061 runs, existing rows show `SIVE` and any
newly imported SEK trade shows `SIVE.ST`.

## Verification before release

`test:portfolio-import`, `test:ibkr-ytd`, `test:csv-import`,
`test:etf-holdings`, `test:ui`, `test:finance`, `test:email-reminder`,
`test:quote-status`, `test:share-privacy`, `test:migration-numbering`,
`test:migration-overloads`, `typecheck`, `build:local`, `test:release-budget`
passed. The owner's real Schwab and IBKR YTD exports were audited locally
(read only, not committed).

## Production

- Pages: pushed to `origin/master`; see the commit's Cloudflare Pages check.
- Pages: `1bf8db3` served; the production transactions chunk contains the
  new transfer-pairing copy.
- Migration 0061 applied by the owner in the Supabase SQL editor on
  2026-12-04 (not run by this session); the editor showed the `set_config`
  result and no error. This session did not re-verify it against the
  database. The owner then ran a check query: 3 trades under `SIVE.ST`, all
  with their import key.

## Follow-up: Stockholm cash events

- IBKR dividend and withholding-tax rows on a Stockholm listing get `.ST`
  too: a SEK currency column, a Swedish ISIN in the description (base-currency
  exports leave the currency as "-"), or a same-file trade of the symbol as
  `.ST`. Keys keep the bare symbol when the importer added the suffix; a
  symbol the file already spells with `.ST` keeps it.
- Migration `0062_stockholm_cash_event_suffix.sql` (data only) renames stored
  cash events on the same three signals, keeping `import_key`. Executed twice
  on a throwaway local Postgres 15 with a mock `cashflows` table and the real
  `_clear_cashflow_import_identity_on_edit` trigger: SEK, SE-ISIN and
  held-as-.ST rows renamed, US/HK/deposit rows untouched, keys and
  descriptions kept, second run a no-op.
- Migration 0062 applied by the owner in the Supabase SQL editor on
  2026-12-04 (not run by this session); `set_config` result, no error. The
  owner's check query found no SIVE dividend or tax rows, as expected.
