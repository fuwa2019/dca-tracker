// Property tests for the broker import pipeline (IBKR transaction history and
// Schwab), run by `npm run test:properties`.
//
// Every input is synthetic: generated rows below, or the committed synthetic
// fixtures under docs/research/competitive/2026-08/fixtures/. The IBKR
// generator mirrors the English fixture header
// (`ibkr-transaction-history-en.csv`) plus the `Account` and `Exchange Rate`
// columns of IBKR's Transaction History export, which linked-account transfers
// and non-USD (SEK) rows need.
import { readFileSync } from 'node:fs';
import { describe, fc, finish, knownBug, property } from './harness.ts';
import {
  buildPreviewReconciliation,
  decimalAdd,
  decimalDivide,
  decimalMultiply,
  decimalSubtract,
  parseDecimal,
} from '../../src/lib/import/common.ts';
import {
  ibkrImportAdapter,
  newLedgerItemsForAppend,
  schwabImportAdapter,
} from '../../src/lib/import/index.ts';
import { SCHWAB_HEADERS, parseSchwabTransactions } from '../../src/lib/schwabTransactions.ts';
import type { AccountAfterImport, AccountLedgerEntry, AuditOptions, ImportPreview } from '../../src/lib/import/types.ts';

const FIXTURES = new URL('../../docs/research/competitive/2026-08/fixtures/', import.meta.url);
const readFixture = (name: string) => readFileSync(new URL(name, FIXTURES), 'utf8');

// ---------------------------------------------------------------------------
// Exact rational reference (BigInt), independent of common.ts.
// ---------------------------------------------------------------------------
interface Q { n: bigint; d: bigint }
const abs = (value: bigint) => (value < 0n ? -value : value);
const pow10 = (places: number) => 10n ** BigInt(places);

/** Canonical decimal string "−?\d+(\.\d+)?" to an exact rational. */
function q(value: string): Q {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value);
  if (!match) throw new Error(`reference: not canonical: ${value}`);
  const n = BigInt(`${match[2]}${match[3] ?? ''}`);
  return { n: match[1] ? -n : n, d: pow10((match[3] ?? '').length) };
}
const qAdd = (a: Q, b: Q): Q => ({ n: a.n * b.d + b.n * a.d, d: a.d * b.d });
const qNeg = (a: Q): Q => ({ n: -a.n, d: a.d });
const qMul = (a: Q, b: Q): Q => ({ n: a.n * b.n, d: a.d * b.d });
const qDiv = (a: Q, b: Q): Q => (b.n < 0n ? { n: -a.n * b.d, d: a.d * -b.n } : { n: a.n * b.d, d: a.d * b.n });
const qEq = (a: Q, b: Q) => a.n * b.d === b.n * a.d;

/** Rounds half away from zero (what formatScaled and decimalDivide do) to `places`. */
function qRound(value: Q, places: number): string {
  const scaled = abs(value.n) * pow10(places);
  let units = scaled / value.d;
  if ((scaled % value.d) * 2n >= value.d) units += 1n;
  const sign = value.n < 0n && units !== 0n ? '-' : '';
  if (places === 0) return `${sign}${units}`;
  return `${sign}${units / pow10(places)}.${String(units % pow10(places)).padStart(places, '0')}`;
}
/** Exact decimal string of a rational whose denominator is a power of ten. */
function qExact(value: Q): string {
  const places = String(value.d).length - 1;
  return qRound(value, places).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
}
const fmt = (units: bigint, scale: number) => qExact({ n: units, d: pow10(scale) });

// ---------------------------------------------------------------------------
// Synthetic IBKR transaction history (English layout).
// ---------------------------------------------------------------------------
const EN_HEADER = 'Date,Action,Symbol,Quantity,Price,Fees & Comm,Amount,Currency,Description,Account,Exchange Rate';
const A1 = 'U***00001';
const A2 = 'U***00002';
const A3 = 'U***00003';

type Kind = 'buy' | 'sell' | 'deposit' | 'withdrawal' | 'dividend' | 'interest' | 'tax' | 'fee' | 'fx';
const ACTION_TEXT: Record<Kind, string> = {
  buy: 'Buy',
  sell: 'Sell',
  deposit: 'Deposit',
  withdrawal: 'Withdrawal',
  dividend: 'Dividend',
  interest: 'Interest',
  tax: 'Withholding Tax',
  fee: 'Fee',
  fx: 'Forex Trade Component',
};

interface Row {
  date: string;
  action: string;
  symbol: string;
  qty: string;
  price: string;
  fee: string;
  amount: string;
  currency: 'USD' | 'SEK';
  description: string;
  account: string;
  fx: string;
}

const csvLine = (row: Row) => [
  row.date, row.action, row.symbol, row.qty, row.price, row.fee, row.amount,
  row.currency, row.description, row.account, row.fx,
].join(',');
const ibkrText = (rows: readonly Row[]) => [EN_HEADER, ...rows.map(csvLine)].join('\n');

const BASE_DATE = Date.UTC(2026, 0, 2);
const isoDay = (offset: number) => new Date(BASE_DATE + offset * 86_400_000).toISOString().slice(0, 10);

/** A positive decimal: units in [min, max] at `scale` places. */
const positive = (min: number, max: number, maxScale: number, minScale = 0) => fc
  .tuple(fc.integer({ min, max }), fc.integer({ min: minScale, max: maxScale }))
  .map(([units, scale]) => fmt(BigInt(units), scale));
/** A share price, 1.00 to 99,999.99 (at 2-4 places): a nine-figure price is not a real ETF or stock quote. */
const priceArb = positive(100, 9_999_999, 4, 2);

const USD_TICKERS = ['VGT', 'SMH', 'VOO', 'QQQM'];
/** SEK→USD at four places, 0.0900-0.1100: a real SEK rate is never 0.00009. */
const sekFxArb = fc.integer({ min: 900, max: 1100 }).map((units) => fmt(BigInt(units), 4));
// SEK listings get the Stockholm suffix (1bf8db3, 24efb9c).
const SEK_TICKERS = ['SIVE', 'ERIC', 'VOLV'];

const tradeArb = (dates: fc.Arbitrary<string>) => fc
  .record({
    date: dates,
    side: fc.constantFrom<'buy' | 'sell'>('buy', 'sell'),
    sek: fc.boolean(),
    usdTicker: fc.constantFrom(...USD_TICKERS),
    sekTicker: fc.constantFrom(...SEK_TICKERS),
    qty: positive(1, 5000, 2),
    price: priceArb,
    fee: positive(0, 500, 2),
    sekFx: sekFxArb,
  })
  .map((t): Row => {
    const gross = qMul(q(t.qty), q(t.price));
    // A sell whose commission exceeds its proceeds has no real counterpart.
    const fee = t.side === 'sell' && !(q(t.fee).n * gross.d < gross.n * q(t.fee).d) ? '0' : t.fee;
    const net = t.side === 'buy' ? qNeg(qAdd(gross, q(fee))) : qAdd(gross, qNeg(q(fee)));
    return {
      date: t.date,
      action: ACTION_TEXT[t.side],
      symbol: t.sek ? t.sekTicker : t.usdTicker,
      qty: t.qty,
      price: t.price,
      fee,
      amount: qExact(net),
      currency: t.sek ? 'SEK' : 'USD',
      description: `Synthetic ${t.side}`,
      account: A1,
      fx: t.sek ? t.sekFx : '1',
    };
  });

const cashArb = (dates: fc.Arbitrary<string>) => fc
  .record({
    date: dates,
    kind: fc.constantFrom<Kind>('deposit', 'withdrawal', 'dividend', 'interest', 'tax', 'fee', 'fx'),
    amount: fc.oneof(positive(1, 10_000_000, 2), positive(1, 99_999, 10)),
    // SEK income is quoted in öre at most; a sub-öre SEK dividend (0.0000001)
    // rounds to 0 USD and does not occur in real exports.
    sekAmount: positive(1, 10_000_000, 2),
    ticker: fc.constantFrom(...USD_TICKERS, ...SEK_TICKERS),
    sign: fc.boolean(),
    sekFx: sekFxArb,
  })
  .map((c): Row => {
    const negative = c.kind === 'withdrawal' || c.kind === 'tax' || c.kind === 'fee' || (c.kind === 'fx' && c.sign);
    const withTicker = c.kind === 'dividend' || c.kind === 'tax';
    const sek = withTicker && SEK_TICKERS.includes(c.ticker);
    return {
      date: c.date,
      action: ACTION_TEXT[c.kind],
      symbol: withTicker ? c.ticker : '',
      qty: '1',
      price: '1',
      fee: '0',
      amount: `${negative ? '-' : ''}${sek ? c.sekAmount : c.amount}`,
      currency: sek ? 'SEK' : 'USD',
      description: `Synthetic ${c.kind}`,
      account: A1,
      fx: sek ? c.sekFx : '1',
    };
  });

/** A single-account statement, with some rows repeated verbatim (genuine repeats). */
const statementArb = (maxDay = 20) => {
  const dates = fc.integer({ min: 0, max: maxDay }).map(isoDay);
  return fc
    .tuple(
      fc.array(fc.oneof(tradeArb(dates), cashArb(dates)), { minLength: 1, maxLength: 14 }),
      fc.array(fc.nat(), { maxLength: 3 }),
    )
    .map(([rows, repeats]) => [...rows, ...repeats.map((index) => rows[index % rows.length])]);
};

// ---------------------------------------------------------------------------
// Helpers over previews.
// ---------------------------------------------------------------------------
const auditIbkr = (rows: readonly Row[], options?: AuditOptions) => ibkrImportAdapter.audit({ text: ibkrText(rows), fileName: 'synthetic.csv' }, options);

const keyStatus = (preview: ImportPreview) => preview.rows
  .map((row) => `${row.item?.import_key ?? `<${row.action}>`}#${row.status}`)
  .sort();

/** What the ledger holds after writing an append preview's new rows. */
function entriesOf(preview: ImportPreview): AccountLedgerEntry[] {
  const added = newLedgerItemsForAppend(preview);
  return [
    ...added.trades.map((trade) => ({
      date: trade.effective_date,
      usd_amount: Number(trade.usd_amount),
      kind: 'trade',
      import_key: trade.import_key,
      ticker: trade.ticker,
      shares: trade.side === 'buy' ? Number(trade.shares) : -Number(trade.shares),
    })),
    ...added.cash_events.map((event) => ({
      date: event.effective_date,
      usd_amount: Number(event.usd_amount),
      kind: event.event_type,
      import_key: event.import_key,
    })),
  ];
}

const appendOptions = (ledger: AccountLedgerEntry[]): AuditOptions => ({
  mode: 'append',
  existing_import_keys: new Set(ledger.map((entry) => entry.import_key!)),
  account_ledger: ledger,
});

const nonZeroShares = (shares: Record<string, string>) => Object.fromEntries(
  Object.entries(shares).filter(([, value]) => Math.abs(Number(value)) >= 1e-8).map(([ticker, value]) => [ticker, Number(value)]),
);

/**
 * Same cash and shares within ledger float noise: AccountLedgerEntry.usd_amount
 * is a JS number by contract, so a $10^9 ledger row read back through
 * toFixed(10) is off by up to ~1e-6. The tolerance is relative for that reason.
 */
const close = (a: number, b: number) => Math.abs(a - b) <= 1e-6 + 1e-12 * Math.max(Math.abs(a), Math.abs(b));
function sameAccount(left: AccountAfterImport, right: { ending_cash_usd: string; ending_shares: Record<string, string> }): boolean {
  if (!close(Number(left.ending_cash_usd), Number(right.ending_cash_usd))) return false;
  const a = nonZeroShares(left.ending_shares);
  const b = nonZeroShares(right.ending_shares);
  const tickers = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...tickers].every((ticker) => close(a[ticker] ?? 0, b[ticker] ?? 0));
}

const fail = (message: string, detail?: unknown): never => {
  throw new Error(detail === undefined ? message : `${message}: ${JSON.stringify(detail)}`);
};

// ===========================================================================
describe('P-import: generator sanity');

property('every generated IBKR row imports or merges; none blocks', [statementArb()], (rows) => {
  const preview = auditIbkr(rows);
  if (preview.status_counts.block > 0) fail('blocked', preview.errors);
  return preview.detection.supported && preview.rows.length === rows.length;
});

// ===========================================================================
describe('P-import idempotence / order independence');

property('re-auditing a file is deterministic, and appending it onto its own import adds nothing (d11433d, ea1f24d)', [statementArb()], (rows) => {
  const first = auditIbkr(rows, { mode: 'append', existing_import_keys: new Set(), account_ledger: [] });
  const again = auditIbkr(rows, { mode: 'append', existing_import_keys: new Set(), account_ledger: [] });
  if (JSON.stringify(keyStatus(first)) !== JSON.stringify(keyStatus(again))) fail('audit not deterministic');
  const ledger = entriesOf(first);
  const second = auditIbkr(rows, appendOptions(ledger));
  if (second.status_counts.import !== 0) fail('re-append imports rows', second.status_counts);
  if (second.status_counts.duplicate !== first.status_counts.import) fail('every imported row must now be duplicate', [first.status_counts, second.status_counts]);
  const added = newLedgerItemsForAppend(second);
  if (added.trades.length + added.cash_events.length !== 0) fail('write boundary still sends rows');
  return sameAccount(second.reconciliation.account_after_import!, first.reconciliation.account_after_import!);
});

property('shuffling data rows keeps import keys, statuses and ending cash/shares (1bf8db3, ibkr-ytd shuffle)', [
  statementArb().chain((rows) => fc.tuple(fc.constant(rows), fc.shuffledSubarray(rows, { minLength: rows.length, maxLength: rows.length }))),
], ([rows, shuffled]) => {
  const a = auditIbkr(rows);
  const b = auditIbkr(shuffled);
  if (JSON.stringify(keyStatus(a)) !== JSON.stringify(keyStatus(b))) fail('keys/statuses differ');
  if (JSON.stringify(a.status_counts) !== JSON.stringify(b.status_counts)) fail('status counts differ');
  return a.reconciliation.ending_cash_usd === b.reconciliation.ending_cash_usd
    && JSON.stringify(a.reconciliation.ending_shares) === JSON.stringify(b.reconciliation.ending_shares);
});

/** Linked-account internal transfers: same day, same amount, opposite sign. */
const transferPairArb = (dates: fc.Arbitrary<string>, accounts: string[], amounts: fc.Arbitrary<string>) => fc
  .record({
    date: dates,
    from: fc.constantFrom(...accounts),
    to: fc.constantFrom(...accounts),
    amount: amounts,
    description: fc.constantFrom('Cash Transfer', 'Internal Transfer', 'Transfer to U***00002', '现金转账'),
  })
  .filter((pair) => pair.from !== pair.to)
  .map((pair): Row[] => [
    { date: pair.date, action: 'Withdrawal', symbol: '', qty: '1', price: '1', fee: '0', amount: `-${pair.amount}`, currency: 'USD', description: pair.description, account: pair.from, fx: '1' },
    { date: pair.date, action: 'Deposit', symbol: '', qty: '1', price: '1', fee: '0', amount: pair.amount, currency: 'USD', description: pair.description, account: pair.to, fx: '1' },
  ]);

// Two linked accounts. With three, pairing is order dependent: see the
// knownBug "internal transfer pairing ... three linked accounts" below.
property('shuffling a two-account file with internal transfers keeps keys, statuses, ending cash and flows (1bf8db3)', [
  fc.tuple(statementArb(3), fc.array(transferPairArb(fc.constantFrom(isoDay(0), isoDay(1)), [A1, A2], fc.constantFrom('50', '75')), { minLength: 1, maxLength: 4 }))
    .map(([rows, pairs]) => [...rows, ...pairs.flat()])
    .chain((rows) => fc.tuple(fc.constant(rows), fc.shuffledSubarray(rows, { minLength: rows.length, maxLength: rows.length }))),
], ([rows, shuffled]) => {
  const a = auditIbkr(rows);
  const b = auditIbkr(shuffled);
  if (JSON.stringify(a.status_counts) !== JSON.stringify(b.status_counts)) fail('status counts differ', [a.status_counts, b.status_counts]);
  if (JSON.stringify(keyStatus(a)) !== JSON.stringify(keyStatus(b))) fail('keys/statuses differ');
  return a.reconciliation.ending_cash_usd === b.reconciliation.ending_cash_usd
    && a.reconciliation.investor_inflows_usd === b.reconciliation.investor_inflows_usd
    && a.reconciliation.investor_outflows_usd === b.reconciliation.investor_outflows_usd;
});

/** A statement plus a split date; real exports are cut at day boundaries. */
const splitArb = fc.tuple(statementArb(), fc.integer({ min: 0, max: 21 })).map(([rows, cut]) => {
  const at = isoDay(cut);
  return { all: rows, prefix: rows.filter((row) => row.date < at), suffix: rows.filter((row) => row.date >= at) };
});

property('prefix import then suffix append ends where one combined import does (ea1f24d)', [splitArb], ({ all, prefix, suffix }) => {
  const combined = auditIbkr(all, { mode: 'append', existing_import_keys: new Set(), account_ledger: [] });
  const ledger = prefix.length > 0
    ? entriesOf(auditIbkr(prefix, { mode: 'append', existing_import_keys: new Set(), account_ledger: [] }))
    : [];
  const target = combined.reconciliation.account_after_import!;
  if (suffix.length > 0) {
    const appended = auditIbkr(suffix, appendOptions(ledger));
    if (appended.status_counts.duplicate !== 0) fail('a later period must not deduplicate against an earlier one', appended.status_counts);
    if (!sameAccount(appended.reconciliation.account_after_import!, target)) fail('suffix append differs', [appended.reconciliation.account_after_import, target]);
  }
  // The overlapping export (whole period again) reaches the same state too.
  const overlap = auditIbkr(all, appendOptions(ledger));
  if (!sameAccount(overlap.reconciliation.account_after_import!, target)) fail('overlap append differs', [overlap.reconciliation.account_after_import, target]);
  // buildPreviewReconciliation is what both previews use; recompute it from the rows.
  const recomputed = buildPreviewReconciliation(overlap, overlap.rows, appendOptions(ledger));
  return sameAccount(recomputed.account_after_import!, target);
});

const sekRowArb = fc.record({
  symbol: fc.constantFrom(...SEK_TICKERS),
  spelling: fc.constantFrom('bare', 'lower', 'padded'),
  side: fc.constantFrom('Buy', 'Dividend', 'Withholding Tax'),
  qty: positive(1, 500, 0),
  price: positive(100, 99_999, 2),
  fx: sekFxArb,
  isinOnly: fc.boolean(),
});

property('a SEK listing is suffixed .ST but its import key keeps the bare symbol; a spelled .ST keeps it (1bf8db3, 24efb9c)', [sekRowArb], (r) => {
  const written = r.spelling === 'bare' ? r.symbol : r.spelling === 'lower' ? r.symbol.toLowerCase() : ` ${r.symbol} `;
  const amount = r.side === 'Buy'
    ? qExact(qNeg(qMul(q(r.qty), q(r.price))))
    : r.side === 'Dividend' ? r.price : `-${r.price}`;
  const trade = r.side === 'Buy';
  // A base-currency cash row on a Stockholm listing carries its ISIN, not SEK (24efb9c).
  const viaIsin = !trade && r.isinOnly;
  const row = (symbol: string): Row => ({
    date: isoDay(3),
    action: r.side,
    symbol,
    qty: trade ? r.qty : '1',
    price: trade ? r.price : '1',
    fee: '0',
    amount: viaIsin ? qExact(qMul(q(amount), q(r.fx))) : amount,
    currency: viaIsin ? 'USD' : 'SEK',
    description: viaIsin ? `${r.symbol}(SE0000000001) Cash Dividend` : 'Synthetic SEK row',
    account: A1,
    fx: viaIsin ? '1' : r.fx,
  });
  const bare = auditIbkr([row(written)]);
  const item = bare.trades[0] ?? bare.cash_events[0];
  if (!item) fail('row did not import', bare.errors);
  if (item.ticker !== `${r.symbol}.ST`) fail('ticker', item.ticker);
  if (item.import_key.split('|')[3] !== r.symbol) fail('key must carry the bare symbol', item.import_key);
  const spelled = auditIbkr([row(`${r.symbol}.ST`)]);
  const spelledItem = spelled.trades[0] ?? spelled.cash_events[0];
  return spelledItem.ticker === `${r.symbol}.ST` && spelledItem.import_key.split('|')[3] === `${r.symbol}.ST`
    && spelledItem.import_key.replace(`|${r.symbol}.ST|`, `|${r.symbol}|`) === item.import_key;
});

// ===========================================================================
describe('P-cash conservation');

property('an internal transfer pair between linked accounts changes neither external flow nor ending cash (d3fdcbb)', [
  statementArb(),
  transferPairArb(fc.integer({ min: 0, max: 20 }).map(isoDay), [A1, A2], positive(1, 10_000_000, 2)),
  fc.nat(),
  fc.nat(),
], (rows, pair, at1, at2) => {
  const withPair = [...rows];
  withPair.splice(at1 % (withPair.length + 1), 0, pair[0]);
  withPair.splice(at2 % (withPair.length + 1), 0, pair[1]);
  const base = auditIbkr(rows).reconciliation;
  const preview = auditIbkr(withPair);
  const after = preview.reconciliation;
  if (preview.status_counts.ignore - auditIbkr(rows).status_counts.ignore !== 2) fail('both legs must be ignored', preview.status_counts);
  return after.ending_cash_usd === base.ending_cash_usd
    && after.investor_inflows_usd === base.investor_inflows_usd
    && after.investor_outflows_usd === base.investor_outflows_usd;
});

property('a transfer pair whose deposit leg is already booked still nets to zero in the account (1bf8db3)', [
  transferPairArb(fc.integer({ min: 0, max: 20 }).map(isoDay), [A1, A2], positive(1, 10_000_000, 2)),
], (pair) => {
  const single = ibkrImportAdapter.audit({ text: ibkrText([pair[1]]), fileName: 'single.csv' }, { mode: 'append', existing_import_keys: new Set(), account_ledger: [] });
  const ledger = entriesOf(single);
  if (ledger.length !== 1) fail('a lone internal leg is an ordinary deposit');
  const preview = auditIbkr(pair, appendOptions(ledger));
  return preview.status_counts.duplicate === 1 && preview.status_counts.import === 1
    && Math.abs(Number(preview.reconciliation.account_after_import!.ending_cash_usd)) < 1e-9;
});

// 3cd32c2 first ignored "FX Translations P&L". c2615d5 (daily FX P&L) then
// made it part of the day's FX conversion on purpose: it is a real change in
// the statement's base-currency cash, and the ledger misses the statement's
// ending cash without it (see the comment in parseIbkrRow). The property
// therefore checks the current contract: never blocked, never an investor
// flow, and ending cash moves by exactly the adjustment.
property('an "FX Translations P&L" adjustment never blocks, is not a flow, and moves cash by its amount (3cd32c2, c2615d5)', [
  statementArb(),
  // Nonzero: a zero amount is checked separately below.
  fc.tuple(positive(1, 99_999_999, 6), fc.boolean()).map(([value, negative]) => (negative ? `-${value}` : value)),
  fc.constantFrom('FX Translations P&L', 'FX Translation P&L', 'fx translations p/l', 'FX Translations P&L Adjustment'),
  fc.integer({ min: 0, max: 20 }),
], (rows, amount, description, day) => {
  const adjustment: Row = { date: isoDay(day), action: 'Adjustment', symbol: '', qty: '', price: '', fee: '', amount, currency: 'USD', description, account: A1, fx: '1' };
  const base = auditIbkr(rows);
  const preview = auditIbkr([...rows, adjustment]);
  if (preview.status_counts.block !== 0) fail('blocked', preview.errors);
  const expected = qExact(qAdd(q(base.reconciliation.ending_cash_usd), q(amount)));
  return qEq(q(preview.reconciliation.ending_cash_usd), q(expected))
    && preview.reconciliation.investor_inflows_usd === base.reconciliation.investor_inflows_usd
    && preview.reconciliation.investor_outflows_usd === base.reconciliation.investor_outflows_usd
    && preview.trades.length === base.trades.length;
});

property('IBKR ending cash is exactly the sum of rows that import; ignored (merged, paired) rows add nothing', [
  fc.tuple(statementArb(), fc.array(transferPairArb(fc.integer({ min: 0, max: 20 }).map(isoDay), [A1, A2], positive(1, 99_999, 2)), { maxLength: 2 }))
    .map(([rows, pairs]) => [...rows, ...pairs.flat()]),
], (rows) => {
  const preview = auditIbkr(rows);
  const sum = preview.rows
    .filter((row) => row.status === 'import' && row.item)
    .reduce((total, row) => qAdd(total, q(row.item!.usd_amount.replace(/0+$/, '').replace(/\.$/, ''))), q('0'));
  return qEq(q(preview.reconciliation.ending_cash_usd), sum);
});

// --- Schwab ---------------------------------------------------------------
const money = (value: string) => (value.startsWith('-') ? `-$${value.slice(1)}` : `$${value}`);
const usDate = (iso: string) => `${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(0, 4)}`;
const schwabText = (lines: readonly string[]) => ['Transactions for account SYNTHETIC-001', SCHWAB_HEADERS.join('\t'), ...lines].join('\n');

const schwabRowArb = fc.record({
  day: fc.integer({ min: 0, max: 20 }),
  kind: fc.constantFrom('Buy', 'Sell', 'Reinvest Shares', 'Wire Received', 'MoneyLink Transfer', 'MoneyLink Deposit', 'MoneyLink Withdrawal', 'Cash Dividend', 'Bank Interest', 'Withholding Tax', 'Fee'),
  ticker: fc.constantFrom(...USD_TICKERS),
  qty: positive(1, 5000, 2),
  price: priceArb,
  amount: positive(1, 10_000_000, 2),
  outflow: fc.boolean(),
}).map((r) => {
  const date = usDate(isoDay(r.day));
  if (r.kind === 'Buy' || r.kind === 'Sell' || r.kind === 'Reinvest Shares') {
    const gross = qExact(qMul(q(r.qty), q(r.price)));
    const amount = r.kind === 'Sell' ? gross : `-${gross}`;
    return [date, r.kind, r.ticker, `Synthetic ${r.kind}`, r.qty, money(r.price), '', money(amount)].join('\t');
  }
  const negative = r.kind === 'MoneyLink Withdrawal' || r.kind === 'Withholding Tax' || r.kind === 'Fee'
    || (r.kind === 'MoneyLink Transfer' && r.outflow);
  const symbol = r.kind === 'Cash Dividend' || r.kind === 'Withholding Tax' ? r.ticker : '';
  return [date, r.kind, symbol, `Synthetic ${r.kind}`, '', '', '', money(negative ? `-${r.amount}` : r.amount)].join('\t');
});

const schwabIgnoredArb = fc.record({
  day: fc.integer({ min: 0, max: 20 }),
  action: fc.constantFrom('Journaled Shares', 'Security Transfer', 'Name Change'),
  ticker: fc.constantFrom(...USD_TICKERS),
  qty: positive(1, 5000, 2),
}).map((r) => [usDate(isoDay(r.day)), r.action, r.ticker, `Synthetic ${r.action}`, r.qty, '', '', ''].join('\t'));

property('Schwab: unsupported rows are ignored and never change ending cash or shares; MoneyLink rows never ignored (a3998a2)', [
  fc.array(schwabRowArb, { minLength: 1, maxLength: 12 }),
  fc.array(schwabIgnoredArb, { minLength: 1, maxLength: 3 }),
], (rows, ignoredRows) => {
  const base = schwabImportAdapter.audit({ text: schwabText(rows), fileName: 's.tsv' });
  const mixed = schwabImportAdapter.audit({ text: schwabText([...ignoredRows, ...rows]), fileName: 's.tsv' });
  if (base.status_counts.block !== 0 || base.status_counts.ignore !== 0) fail('generated Schwab row not imported', base.errors);
  if (base.rows.some((row) => /moneylink/i.test(row.action) && row.status !== 'import')) fail('MoneyLink row not imported');
  if (mixed.status_counts.ignore !== ignoredRows.length) fail('ignored count', mixed.status_counts);
  const sum = base.rows.filter((row) => row.status === 'import').reduce((total, row) => qAdd(total, q(row.item!.usd_amount.replace(/0+$/, '').replace(/\.$/, ''))), q('0'));
  return qEq(q(base.reconciliation.ending_cash_usd), sum)
    && mixed.reconciliation.ending_cash_usd === base.reconciliation.ending_cash_usd
    && JSON.stringify(mixed.reconciliation.ending_shares) === JSON.stringify(base.reconciliation.ending_shares);
});

property('Schwab: appending the same export twice imports nothing the second time', [fc.array(schwabRowArb, { minLength: 1, maxLength: 12 })], (rows) => {
  const first = schwabImportAdapter.audit({ text: schwabText(rows), fileName: 's.tsv' }, { mode: 'append', existing_import_keys: new Set(), account_ledger: [] });
  const ledger = entriesOf(first);
  const second = schwabImportAdapter.audit({ text: schwabText(rows), fileName: 's.tsv' }, appendOptions(ledger));
  return second.status_counts.import === 0 && second.status_counts.duplicate === first.status_counts.import
    && sameAccount(second.reconciliation.account_after_import!, first.reconciliation.account_after_import!);
});

// ===========================================================================
describe('P-normalization');

const caseNoise = (text: string, mask: number[]) => [...text]
  .map((char, index) => ((mask[index % mask.length] ?? 0) % 2 ? char.toLowerCase() : char.toUpperCase()))
  .join('');
const portfolioCsv = (symbol: string) => `Symbol,Side,Qty,Fill Price,Commission,Closing Time\n${symbol},Buy,1,100,0,2026-01-02`;
const portfolioTicker = (symbol: string) => parseSchwabTransactions(portfolioCsv(symbol)).rows[0]?.ticker;

property('normalizePortfolioTicker: EXCH:SYM → SYM, trims and upper-cases, idempotent (ea8f44e)', [
  fc.stringMatching(/^[A-Z][A-Z0-9._-]{0,7}$/),
  fc.stringMatching(/^[A-Z][A-Z0-9.]{0,6}$/),
  fc.array(fc.nat(), { minLength: 1, maxLength: 8 }),
  fc.constantFrom('', ' ', '  '),
  fc.boolean(),
], (exchange, symbol, mask, pad, qualified) => {
  const written = `${pad}${caseNoise(qualified ? `${exchange}:${symbol}` : symbol, mask)}${pad}`;
  const ticker = portfolioTicker(written);
  return ticker === symbol && portfolioTicker(ticker) === ticker;
});

// Copied from ibkr.ts ACTION_ALIASES (not exported). If the table gains an
// alias, add it here.
const ACTION_ALIASES: Record<string, string> = {
  buy: 'buy', bought: 'buy', purchase: 'buy', 'buy to open': 'buy', 'buy to cover': 'buy',
  'dividend reinvestment': 'buy', 'reinvest dividend': 'buy', 'reinvest shares': 'buy', 股息再投资: 'buy', 买: 'buy', 买入: 'buy',
  sell: 'sell', sold: 'sell', sale: 'sell', 'sell to close': 'sell', 卖: 'sell', 卖出: 'sell',
  dividend: 'dividend', dividends: 'dividend', 'cash dividend': 'dividend', 'payment in lieu': 'dividend',
  'payment in lieu of dividend': 'dividend', 股息: 'dividend', 股息收入: 'dividend',
  入金: 'broker_deposit', 存款: 'broker_deposit', deposit: 'broker_deposit', 'cash deposit': 'broker_deposit', 'wire received': 'broker_deposit',
  提款: 'broker_withdrawal', 取款: 'broker_withdrawal', 出金: 'broker_withdrawal', withdrawal: 'broker_withdrawal',
  'cash withdrawal': 'broker_withdrawal', 'wire sent': 'broker_withdrawal',
  利息: 'interest', interest: 'interest', 'bank interest': 'interest', 'credit interest': 'interest', 'debit interest': 'interest',
  预扣税: 'tax', tax: 'tax', 'withholding tax': 'tax', withholding: 'tax', 'foreign tax withholding': 'tax', 税: 'tax',
  费用: 'fee', fee: 'fee', fees: 'fee', commission: 'fee', 手续费: 'fee',
  'fx transfer': 'fx_conversion', 'forex trade component': 'fx_conversion', forex: 'fx_conversion', 外汇交易组成部分: 'fx_conversion', 换汇: 'fx_conversion',
};
const NEGATIVE_KINDS = new Set(['broker_withdrawal', 'tax', 'fee']);

property('every ACTION_ALIASES key still maps after case and whitespace noise (8bec7d9)', [
  fc.constantFrom(...Object.keys(ACTION_ALIASES)),
  fc.array(fc.nat(), { minLength: 1, maxLength: 8 }),
  fc.constantFrom(' ', '  ', ' ', '   '),
  fc.constantFrom('', ' ', '  '),
], (alias, mask, gap, pad) => {
  const expected = ACTION_ALIASES[alias];
  const action = `${pad}${caseNoise(alias, mask).replace(/ /g, gap)}${pad}`;
  const trade = expected === 'buy' || expected === 'sell';
  const amount = expected === 'buy' ? '-10' : NEGATIVE_KINDS.has(expected) ? '-10' : '10';
  const row: Row = {
    date: isoDay(0), action, symbol: trade ? 'VGT' : '', qty: '1', price: '10', fee: '0', amount,
    currency: 'USD', description: 'Synthetic alias', account: A1, fx: '1',
  };
  const preview = auditIbkr([row]);
  const item = preview.trades[0] ?? preview.cash_events[0];
  if (!item) fail('blocked', preview.errors);
  return ('side' in item ? item.side : item.event_type) === expected;
});

// ===========================================================================
describe('P-decimal reference');

const decimalArb = (maxScale: number) => fc
  .tuple(fc.bigInt({ min: -(10n ** 15n), max: 10n ** 15n }), fc.integer({ min: 0, max: maxScale }))
  .map(([units, scale]) => fmt(units, scale));

/** Writes a canonical decimal the way broker exports do: $, thousands commas, (neg), +, padding zeros. */
const formattedArb = fc.record({
  value: decimalArb(12),
  dollar: fc.boolean(),
  commas: fc.boolean(),
  parens: fc.boolean(),
  plus: fc.boolean(),
  leadZeros: fc.integer({ min: 0, max: 2 }),
  trailZeros: fc.integer({ min: 0, max: 2 }),
  pad: fc.constantFrom('', ' '),
}).map((f) => {
  const negative = f.value.startsWith('-');
  const [whole, fraction = ''] = f.value.replace(/^-/, '').split('.');
  const grouped = f.commas ? whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',') : whole;
  const frac = fraction || f.trailZeros > 0 ? `.${fraction}${'0'.repeat(f.trailZeros)}` : '';
  const body = `${f.dollar ? '$' : ''}${'0'.repeat(f.leadZeros)}${grouped}${frac}`;
  const signed = negative ? (f.parens ? `(${body})` : `-${body}`) : `${f.plus ? '+' : ''}${body}`;
  return { text: `${f.pad}${signed}${f.pad}`, value: f.value, writtenPlaces: frac ? frac.length - 1 : 0 };
});

property('parseDecimal returns the canonical value, or null past maxPlaces', [formattedArb, fc.integer({ min: 0, max: 14 })], (f, places) => {
  const parsed = parseDecimal(f.text, places);
  if (f.writtenPlaces > places) return parsed === null;
  return parsed === f.value;
});

/** Same number, ignoring the sign of a zero result (see the knownBug below). */
const sameValue = (actual: string, expected: string) => qEq(q(actual), q(expected));

property('decimalAdd / decimalSubtract / decimalMultiply match the rational reference, rounding half away from zero (0cd25ea)', [
  decimalArb(12), decimalArb(12), fc.integer({ min: 1, max: 12 }),
], (a, b, places) => {
  const add = decimalAdd(a, b, places);
  const sub = decimalSubtract(a, b, places);
  const mul = decimalMultiply(a, b, places);
  const checks: Array<[string, string, string]> = [
    ['add', add, qRound(qAdd(q(a), q(b)), places)],
    ['subtract', sub, qRound(qAdd(q(a), qNeg(q(b))), places)],
    ['multiply', mul, qRound(qMul(q(a), q(b)), places)],
  ];
  for (const [name, actual, expected] of checks) {
    if (!sameValue(actual, expected) || actual.replace(/^-/, '') !== expected.replace(/^-/, '')) fail(name, { a, b, places, actual, expected });
  }
  return true;
});

property('decimalDivide matches the rational reference, rounding half away from zero (0cd25ea)', [
  decimalArb(12), decimalArb(12).filter((value) => q(value).n !== 0n), fc.integer({ min: 0, max: 12 }),
], (a, b, places) => decimalDivide(a, b, places) === qRound(qDiv(q(a), q(b)), places));

property('f(-a, b) = -f(a, b) for multiply and divide; add/subtract are antisymmetric (0cd25ea)', [
  decimalArb(12), decimalArb(12).filter((value) => q(value).n !== 0n), fc.integer({ min: 1, max: 12 }),
], (a, b, places) => {
  const negA = qExact(qNeg(q(a)));
  const negB = qExact(qNeg(q(b)));
  const negated = (value: string) => qNeg(q(value));
  return qEq(q(decimalMultiply(negA, b, places)), negated(decimalMultiply(a, b, places)))
    && qEq(q(decimalDivide(negA, b, places)), negated(decimalDivide(a, b, places)))
    && qEq(q(decimalAdd(negA, negB, places)), negated(decimalAdd(a, b, places)))
    && qEq(q(decimalSubtract(b, a, places)), negated(decimalSubtract(a, b, places)));
});

// ===========================================================================
describe('Known open bugs');

knownBug(
  'IBKR English and Chinese exports of the same activity share import keys',
  'ibkr.ts:420,435 put normalizeAction(raw action text) in the key',
  { en: readFixture('ibkr-transaction-history-en.csv'), zh: readFixture('ibkr-transaction-history-zh.csv') },
  ({ en, zh }) => {
    const keys = (text: string) => {
      const preview = ibkrImportAdapter.audit({ text, fileName: 'x.csv' });
      return [...preview.trades, ...preview.cash_events].map((item) => item.import_key).sort();
    };
    return JSON.stringify(keys(en)) === JSON.stringify(keys(zh));
  },
);

knownBug(
  '"Dividend Withholding Tax" / "股息预扣税" classify as tax',
  'ibkr.ts:346-357 tests "dividend"/"股息" before "withholding"/"预扣"',
  ['Dividend Withholding Tax', '股息预扣税'],
  (actions) => actions.every((action) => {
    const preview = auditIbkr([{ date: isoDay(8), action, symbol: 'VGT', qty: '1', price: '1', fee: '0', amount: '-0.30', currency: 'USD', description: 'Synthetic tax', account: A1, fx: '1' }]);
    return preview.cash_events[0]?.event_type === 'tax';
  }),
);

knownBug(
  'Schwab "Stock Split" row blocks or warns instead of silently keeping pre-split shares',
  'schwabLedger.ts parseActionKind → null → ignore',
  schwabText([
    '01/02/2026\tMoneyLink Transfer\t\tSynthetic deposit\t\t\t\t$1000.00',
    '01/02/2026\tBuy\tNVDA\tSynthetic buy\t1\t$1000.00\t\t-$1000.00',
    '06/10/2026\tStock Split\tNVDA\tSTOCK SPLIT\t9\t\t\t',
  ]),
  (text) => {
    const preview = schwabImportAdapter.audit({ text, fileName: 'split.tsv' });
    const row = preview.rows.find((entry) => entry.action === 'Stock Split');
    return row?.status === 'block' || preview.warnings.some((warning) => /split|拆股|拆分/i.test(warning))
      || preview.reconciliation.ending_shares.NVDA === '10.0000000000';
  },
);

knownBug(
  'parseDecimal rejects a European-formatted "1.234,56"',
  'common.ts parseDecimal strips every comma, so it reads 1.23456',
  '1.234,56',
  (text) => parseDecimal(text, 10) === null,
);

knownBug(
  'decimalAdd / decimalMultiply never write a negative zero',
  'common.ts formatScaled takes the sign before rounding',
  [['-0.001', '0', 2], ['-0.1', '0.01', 2]] as Array<[string, string, number]>,
  (cases) => cases.every(([a, b, places]) => !decimalAdd(a, b, places).startsWith('-0.00') && !decimalMultiply(a, b, places).startsWith('-0.00')),
);

// NEW (found by the multi-account shuffle property, shrunk by hand).
// dropInternalTransfers pairs greedily: each withdrawal takes the first
// same-day, same-amount deposit in another account. With three linked
// accounts, A1→A3 and A2→A1 of 50 each, listing A2's withdrawal first pairs it
// with A3's deposit and strands A1's withdrawal next to A1's own deposit, so
// two internal legs are written as a real 50 deposit and a 50 withdrawal.
// Cash still nets, but investor inflows/outflows (TWR flows) depend on row order.
knownBug(
  'internal transfer pairing does not depend on row order with three linked accounts',
  'ibkr.ts dropInternalTransfers greedy first-match (NEW)',
  [
    `2026-01-03,Withdrawal,,1,1,0,-50,USD,Cash Transfer,${A2},1`,
    `2026-01-03,Withdrawal,,1,1,0,-50,USD,Cash Transfer,${A1},1`,
    `2026-01-03,Deposit,,1,1,0,50,USD,Cash Transfer,${A3},1`,
    `2026-01-03,Deposit,,1,1,0,50,USD,Cash Transfer,${A1},1`,
  ],
  (lines) => {
    const audit = (order: string[]) => ibkrImportAdapter.audit({ text: [EN_HEADER, ...order].join('\n'), fileName: 'x.csv' });
    const given = audit(lines);
    const swapped = audit([lines[1], lines[0], lines[2], lines[3]]);
    return given.status_counts.ignore === 4 && swapped.status_counts.ignore === 4
      && given.reconciliation.investor_inflows_usd === swapped.reconciliation.investor_inflows_usd;
  },
);

// NEW candidate: any zero-amount cash row blocks the whole file
// ("现金事件金额不能为零"), including an FX Translations P&L or FX leg of 0.
// Not confirmed against a real export whether IBKR ever writes 0.00 there.
knownBug(
  'a zero-amount "FX Translations P&L" adjustment does not block the file',
  'ibkr.ts parseIbkrRow zero cash-event check also applies to fx_conversion (NEW, unconfirmed)',
  { date: isoDay(0), action: 'Adjustment', symbol: '', qty: '', price: '', fee: '', amount: '0', currency: 'USD', description: 'FX Translations P&L', account: A1, fx: '1' } as Row,
  (row) => auditIbkr([row]).status_counts.block === 0,
);

finish();
