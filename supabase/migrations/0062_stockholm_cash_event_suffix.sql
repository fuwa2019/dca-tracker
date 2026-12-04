-- Stockholm cash events carry the .ST suffix.
--
-- Follows 0061, which renamed SEK trades (SIVE -> SIVE.ST). The IBKR importer
-- now suffixes a dividend or withholding-tax row on a Stockholm listing the
-- same way, so its ticker matches the holding. This migration renames the
-- cash events already stored under the bare symbol.
--
-- Data only; no schema, RLS, RPC or grant changes.
--
-- A cash event is renamed when its ticker has no exchange suffix or prefix
-- and any of these holds:
-- - its source currency is SEK;
-- - its description carries a Swedish ISIN, e.g. "SIVE(SE0003917798)";
-- - the same user holds trades of that symbol under <symbol>.ST (after 0061).
--
-- import_key is unchanged: the importer keeps the bare symbol in these keys,
-- so re-importing an earlier export still deduplicates. The
-- transaction-local import marker stops the edit trigger from clearing the
-- import identity. The rename marks the history cache dirty through the
-- existing trigger. Running it again changes nothing.

begin;

select set_config('dca.import_portfolio_ledger', '1', true);

update public.cashflows c
set ticker = upper(trim(c.ticker)) || '.ST'
where c.ticker is not null
  and trim(c.ticker) <> ''
  and position('.' in c.ticker) = 0
  and position(':' in c.ticker) = 0
  and (
      upper(coalesce(c.source_currency, '')) = 'SEK'
      or coalesce(c.source_description, '') ~ '\(SE[A-Z0-9]{9}[0-9]\)'
      or exists (
          select 1
          from public.transactions t
          where t.user_id = c.user_id
            and upper(t.ticker) = upper(trim(c.ticker)) || '.ST'
      )
  );

commit;
