import assert from 'node:assert/strict';
import { refreshLedgerPerformanceForUser } from '../workers/quote/src/ledgerPerformance.ts';
import { buildLedger, buildLedgerSeries } from '../src/lib/calc/portfolioLedger.ts';
import { fetchAllRows, fetchHistoryPages, symbolsNeedingBackfill } from '../src/lib/priceBackfill.ts';

const today = '2026-09-29';
const prices = new Map([
  ['HELD', new Map([['2026-01-02', 10], ['2026-09-28', 11]])],
  ['SOLD', new Map([['2026-01-02', 10], ['2026-02-02', 12]])],
]);
const bounds = new Map([
  ['HELD', { startDate: '2026-01-02', endDate: today }],
  ['SOLD', { startDate: '2026-01-02', endDate: '2026-02-02' }],
]);
assert.deepEqual(symbolsNeedingBackfill(prices, ['HELD', 'SOLD'], '2026-01-02', today, bounds), []);
assert.deepEqual(symbolsNeedingBackfill(prices, ['HELD', 'SOLD', 'MISSING'], '2026-01-02', today, bounds), ['MISSING']);
assert.deepEqual(symbolsNeedingBackfill(new Map([['HELD', new Map([['2026-01-02', 10]])]]), ['HELD'], '2026-01-02', today, bounds), ['HELD']);

const symbols = Array.from({ length: 12 }, (_, i) => `T${i}`);
const batches = [];
const pages = await fetchHistoryPages(symbols, '1y', async (params) => {
  const batch = params.get('symbols').split(',');
  batches.push(batch);
  return {
    series: batch.map((ticker) => ({ ticker })),
  };
});
assert.deepEqual(batches, [symbols.slice(0, 10), symbols.slice(10)]);
assert.deepEqual(pages.flatMap((page) => page.series.map((row) => row.ticker)), symbols);

let resolveSlow;
const slow = fetchHistoryPages(['HELD'], '1y', () => new Promise((resolve) => { resolveSlow = resolve; }));
assert.equal(typeof resolveSlow, 'function', 'slow request remains pending without blocking other work');
resolveSlow({ series: [{ ticker: 'HELD' }], hasMore: false });
assert.equal((await slow)[0].series[0].ticker, 'HELD');

await assert.rejects(fetchHistoryPages(['HELD'], '1y', async () => { throw new Error('provider failed'); }), /provider failed/);
await assert.rejects(fetchHistoryPages(['HELD'], '1y', async () => new Promise((_, reject) => {
  setTimeout(() => reject(new Error('timeout')), 10);
})), /timeout/);
const partial = new Map([['HELD', prices.get('HELD')]]);
assert.deepEqual(symbolsNeedingBackfill(partial, ['HELD', 'MISSING'], '2026-01-02', today, bounds), ['MISSING']);
// Short window whose stored series ends before the window starts (truncated read).
const stale = new Map([['QLD', new Map([['2026-05-13', 90], ['2026-09-22', 97.82]])]]);
const shortBounds = new Map([['QLD', { startDate: '2026-10-26', endDate: '2026-10-28' }]]);
assert.deepEqual(symbolsNeedingBackfill(stale, ['QLD'], '2026-05-13', '2026-10-28', shortBounds), ['QLD']);
// A worker merge may append older dates after newer stored dates.
const mergedOutOfOrder = new Map([['QLD', new Map([['2026-10-27', 88.03], ['2026-10-23', 90]])]]);
assert.deepEqual(symbolsNeedingBackfill(mergedOutOfOrder, ['QLD'], '2026-05-13', '2026-10-28', shortBounds), []);
// Short window with fresh coverage, or a start on a weekend, is not flagged.
const fresh = new Map([['QLD', new Map([['2026-10-23', 90], ['2026-10-27', 88.03]])]]);
assert.deepEqual(symbolsNeedingBackfill(fresh, ['QLD'], '2026-05-13', '2026-10-28', shortBounds), []);
const weekend = new Map([['QLD', new Map([['2026-10-23', 90]])]]);
assert.deepEqual(symbolsNeedingBackfill(weekend, ['QLD'], '2026-10-24', '2026-10-25', new Map([['QLD', { startDate: '2026-10-24', endDate: '2026-10-25' }]])), []);

// Paging: full pages continue, a short page (or an exact-multiple empty page) ends.
const all = Array.from({ length: 2500 }, (_, i) => i);
const ranges = [];
const read = (rows) => fetchAllRows(async (from, to) => { ranges.push([from, to]); return rows.slice(from, to + 1); });
assert.deepEqual(await read(all), all);
assert.deepEqual(ranges, [[0, 999], [1000, 1999], [2000, 2999]]);
ranges.length = 0;
assert.equal((await read(all.slice(0, 2000))).length, 2000);
assert.equal(ranges.length, 3);
await assert.rejects(fetchAllRows(async () => { throw new Error('page failed'); }), /page failed/);

// Price pages finish out of order, but each batch consumes only the serial prefix.
for (const count of [0, 999, 1000, 1001, 4000, 4001, 5000, 5001, 9123]) {
  const source = Array.from({ length: count }, (_, i) => i);
  const ranges = [];
  let inFlight = 0;
  let peak = 0;
  const result = await fetchAllRows(async (from, to) => {
    if (from === 1000) assert.equal(inFlight, 0, 'the first page must settle before batching');
    ranges.push(from);
    peak = Math.max(peak, ++inFlight);
    await new Promise((resolve) => setTimeout(resolve, 5 - ((from / 1000) % 5)));
    inFlight--;
    return source.slice(from, to + 1);
  }, 1000, 4);
  assert.deepEqual(result, source);
  assert.equal(peak, count < 1000 ? 1 : 4);
  const requests = 1 + 4 * Math.ceil(Math.floor(count / 1000) / 4);
  assert.deepEqual(ranges, Array.from({ length: requests }, (_, i) => i * 1000));
}
await assert.rejects(fetchAllRows(async (from) => {
  if (from === 1000) throw new Error('required page failed');
  return all.slice(from, from + 1000);
}, 1000, 4), /required page failed/);
assert.deepEqual(await fetchAllRows(async (from) => {
  if (from > 1000) throw new Error('speculative page failed');
  return all.slice(from, Math.min(from + 1000, 1001));
}, 1000, 4), all.slice(0, 1001));

// Worker integration: mimic PostgREST's row cap for all three actual queries.
const dateAt = (i) => new Date(Date.UTC(2020, 0, i + 1)).toISOString().slice(0, 10);
const firstDay = dateAt(0);
const rowId = (i) => String(i).padStart(4, '0');
const transactions = all.map((i) => ({
  id: rowId(i), trade_date: firstDay, created_at: `${firstDay}T00:00:00Z`,
  ticker: 'AAA', side: 'buy', shares: i === 2499 ? 2 : 1, price: 10,
}));
const cashflows = all.map((i) => ({
  id: rowId(i), effective_date: firstDay, cashflow_kind: 'broker_deposit', usd_amount: i === 2499 ? 100 : 20,
}));
const dailyPrices = all.map((i) => ({ ticker: 'AAA', trade_date: dateAt(i), close: 10 + i, adjusted_close: 10 + i }));
const tables = {
  transactions: { rows: transactions, order: 'trade_date.asc,created_at.asc,id.asc' },
  cashflows: { rows: cashflows, order: 'effective_date.asc,id.asc' },
  daily_prices: { rows: dailyPrices, order: 'trade_date.asc,ticker.asc' },
};
const offsets = new Map(Object.keys(tables).map((table) => [table, []]));
let written;
const originalFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const { pathname, searchParams } = new URL(url);
  if (pathname === '/rest/v1/rpc/write_ledger_performance_cache') {
    written = JSON.parse(init.body);
    return Response.json({ ok: true, points: written.p_series.length });
  }
  const table = pathname.split('/').at(-1);
  assert.ok(Object.hasOwn(tables, table), `unexpected query: ${pathname}`);
  const { rows, order } = tables[table];
  const from = Number(searchParams.get('offset'));
  assert.equal(searchParams.get('limit'), '1000');
  offsets.get(table).push(from);
  assert.equal(searchParams.get('order'), order);
  if (table === 'transactions') {
    const selected = searchParams.get('select').split(',');
    assert.ok(selected.includes('created_at') && selected.includes('id'));
  }
  return Response.json(rows.slice(from, from + 1000));
};
try {
  const result = await refreshLedgerPerformanceForUser({ SUPABASE_URL: 'https://supabase.invalid' }, 'test-user', 'AAA');
  assert.equal(result.status, 'written');
  assert.equal(result.complete, true);
  assert.equal(result.points, 2500);
  for (const tableOffsets of offsets.values()) assert.deepEqual(tableOffsets, [0, 1000, 2000]);
  assert.deepEqual(written.p_series.map(({ date }) => date), dailyPrices.map(({ trade_date }) => trade_date));
  // The final transaction and deposit both affect the first day-to-day return.
  assert.equal(written.p_series[1].return_pct_user, (50080 + 2501) / 50080 - 1);
  assert.equal(written.p_series.at(-1).return_pct_spy, 2509 / 10 - 1);
} finally {
  globalThis.fetch = originalFetch;
}

// The Worker fetches ascending IDs. The browser fetches descending IDs;
// 10 - 0.05 - 9.95 is exactly 0, whereas 10 - 9.95 - 0.05 is not.
const cashAscending = [
  { id: 'deposit', effective_date: dateAt(0), cashflow_kind: 'broker_deposit', usd_amount: 10 },
  { id: 'a', effective_date: dateAt(1), cashflow_kind: 'fee', usd_amount: -0.05 },
  { id: 'b', effective_date: dateAt(1), cashflow_kind: 'fee', usd_amount: -9.95 },
];
const browserSeries = buildLedgerSeries({ ledger: buildLedger([], [...cashAscending].reverse()), closes: new Map() });
globalThis.fetch = async (url, init) => {
  const { pathname } = new URL(url);
  switch (pathname) {
    case '/rest/v1/transactions':
    case '/rest/v1/daily_prices':
      return Response.json([]);
    case '/rest/v1/cashflows':
      return Response.json(cashAscending);
    case '/rest/v1/rpc/write_ledger_performance_cache':
      assert.equal(init.method, 'POST');
      written = JSON.parse(init.body);
      return Response.json({ ok: true, points: written.p_series.length });
    default:
      throw new Error(`unexpected query: ${pathname}`);
  }
};
try {
  written = undefined;
  const result = await refreshLedgerPerformanceForUser({ SUPABASE_URL: 'https://supabase.invalid' }, 'test-user', 'AAA');
  assert.equal(result.status, 'written');
  assert.deepEqual(written.p_series, browserSeries.points.map((point) => ({
    date: point.date,
    return_pct_user: point.cumulativeTwr,
    return_pct_spy: point.benchmarkCumulative,
  })));
  assert.deepEqual(written.p_series.map((point) => point.return_pct_user), [0, 0]);
  assert.equal(written.p_complete, browserSeries.complete);
  assert.deepEqual(written.p_warnings, []);
} finally {
  globalThis.fetch = originalFetch;
}

console.log('price loading and Worker ledger parity checks passed');
