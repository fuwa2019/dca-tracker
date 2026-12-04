-- Stockholm listings carry the .ST suffix.
--
-- The IBKR importer now qualifies a SEK-priced listing the way it already
-- qualified HKD, GBP, JPY and others (SIVE -> SIVE.ST), so quotes resolve on
-- the Stockholm exchange instead of a US symbol of the same name. This
-- migration renames the trades already stored under the bare symbol.
--
-- Data only; no schema, RLS, RPC or grant changes.
--
-- - Only trades whose source currency is SEK and whose ticker has no
--   exchange suffix or prefix are renamed.
-- - import_key is unchanged: the importer keeps the bare symbol in SEK keys,
--   so re-importing an earlier export still deduplicates these rows. The
--   transaction-local import marker stops the edit trigger from treating
--   the rename as a hand edit and clearing the import identity.
-- - The oversell check runs per row against one ticker's timeline, so
--   renaming a buy before its sell (or the reverse) would trip it halfway
--   through; it is suspended for this statement and the renamed timelines
--   are checked afterwards instead.
-- - The rename fires the existing triggers that register SIVE.ST in
--   tracked_symbols and mark the performance history cache dirty.
-- - Cash events (dividends) are left alone: the importer does not suffix a
--   cash event's ticker, and no SEK listing has one stored today.

begin;

select set_config('dca.import_portfolio_ledger', '1', true);

alter table public.transactions disable trigger transactions_check_sell_shares;

update public.transactions
set ticker = upper(trim(ticker)) || '.ST'
where upper(coalesce(source_currency, '')) = 'SEK'
  and position('.' in ticker) = 0
  and position(':' in ticker) = 0;

alter table public.transactions enable trigger transactions_check_sell_shares;

do $$
declare
    v_bad record;
begin
    select user_id, ticker, trade_date, running
    into v_bad
    from (
        select
            user_id,
            ticker,
            trade_date,
            sum(case when side = 'buy' then shares else -shares end)
                over (partition by user_id, upper(ticker) order by trade_date, created_at, id) as running
        from public.transactions
        where upper(ticker) like '%.ST'
    ) timeline
    where running < -1e-9
    limit 1;

    if found then
        raise exception 'stockholm rename left an oversold timeline: % on % (%)',
            v_bad.ticker, v_bad.trade_date, v_bad.running;
    end if;
end;
$$;

commit;
