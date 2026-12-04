// Regression checks for a full year-to-date IBKR Transaction History export
// (Chinese locale, Header/Data multi-section, two linked sub-accounts in one
// file) appended onto a ledger that already holds shorter, overlapping exports
// of the same structure. All numbers and account ids are invented; the row
// shapes follow the real export (newest first, base-currency 总额/净额,
// Price Currency + 汇率 columns, "-" placeholders, scientific notation).
import assert from 'node:assert/strict';
import {
  ibkrImportAdapter,
  newLedgerItemsForAppend,
  STATEMENT_ANCHOR_ACTION,
  STATEMENT_ANCHOR_MAX_USD,
} from '../src/lib/import/index.ts';
import { decimalAdd, decimalMultiply } from '../src/lib/import/common.ts';
import type { AccountLedgerEntry, ImportPreview, LedgerCashEvent, LedgerTrade } from '../src/lib/import/types.ts';

const A1 = 'U***00001';
const A2 = 'U***00002';

type Row = { line: string; net: string };

/** Plain 10-place decimal of a value that may be written in E notation. */
const plain = (value: string) => Number(value).toFixed(10);
const neg = (value: string) => (value.startsWith('-') ? value.slice(1) : `-${value}`);

/** A 买/卖 row: 总额 = ∓qty × price × fx (base currency), 净额 = 总额 + 佣金. */
function trade(date: string, account: string, name: string, side: '买' | '卖', ticker: string, qty: string, price: string, currency: string, fx: string, commission: string): Row {
  const notional = decimalMultiply(decimalMultiply(qty, price, 10), fx, 10);
  const gross = side === '买' ? neg(notional) : notional;
  const net = decimalAdd(gross, plain(commission), 10);
  const signedQty = side === '买' ? qty : neg(qty);
  return { line: `${date},${account},${name},${side},${ticker},${signedQty},${price},${currency},${gross},${commission},${net},-,${fx},-,1.0`, net };
}

/** A cash row without a security: 存款 / 取款 / 调整, currency "-". */
function cash(date: string, account: string, description: string, type: string, net: string, fx = '1.0', code = '-'): Row {
  return { line: `${date},${account},${description},${type},${code},-,-,-,${net},-,${net},-,${fx},-,1.0`, net };
}

/** One 外汇交易组成部分 leg; 净额 is the base-currency P&L of the leg. */
function fxLeg(date: string, account: string, pair: string, quantityText: string, quantity: string, price: string, currency: string, net: string, fx: string): Row {
  const description = `外汇交易基础货币净额: ${quantityText} ${pair}`;
  const quoted = description.includes(',') ? `"${description}"` : description;
  return { line: `${date},${account},${quoted},外汇交易组成部分,${pair},${quantity},${price},${currency},${net},-,${net},-,${fx},-,1.0`, net };
}

function income(date: string, account: string, type: '股息' | '外国预扣税', ticker: string, isin: string, perShare: string, net: string): Row {
  const suffix = type === '外国预扣税' ? ' - US Tax' : ' ';
  return { line: `${date},${account},${ticker}(${isin}) 现金红利 USD ${perShare} 每股${suffix},${type},${ticker},-,-,-,${net},-,${net},-,1.0,-,1.0`, net };
}

const sum = (rows: Row[]) => rows.reduce((total, row) => decimalAdd(total, plain(row.net), 10), '0');

function statement(period: string, opening: string, rows: Row[], order: 'newest-first' | 'as-given' = 'newest-first'): { text: string; ending: string } {
  const ending = decimalAdd(opening, sum(rows), 10);
  const dataRows = order === 'newest-first'
    ? [...rows].sort((left, right) => right.line.slice(0, 10).localeCompare(left.line.slice(0, 10)))
    : rows;
  const text = [
    'Statement,Header,域名称,域值',
    'Statement,Data,Title,Transaction History',
    `Statement,Data,Period,"${period}"`,
    'Statement,Data,WhenGenerated,"2026-12-04, 03:00:00 EST"',
    '总结,Header,域名称,域值',
    '总结,Data,基础货币,USD',
    `总结,Data,期初现金,${opening}`,
    `总结,Data,变更,${sum(rows)}`,
    `总结,Data,期末现金,${ending}`,
    'Transaction History,Header,日期,账户,说明,交易类型,代码,数量,价格,Price Currency,总额,佣金,净额,子类型,汇率,交易费用,乘数',
    ...dataRows.map((row) => `Transaction History,Data,${row.line}`),
  ].join('\n');
  return { text, ending };
}

// ---------------------------------------------------------------------------
// Synthetic rows. Export A: May 1 - Sep 10. Export B: Sep 1 - Oct 5.
// YTD: Jan 1 - Dec 3, containing every A and B row except their period-end
// FX Translations P&L lumps, plus later activity.
// ---------------------------------------------------------------------------
const earlyRows: Row[] = [
  cash('2026-05-06', A1, '电子资金转账', '存款', '1450.5', '0.1443'),
  fxLeg('2026-05-06', A1, 'USD.HKD', '0.00041', '4.1E-4', '7.83991233', 'HKD', '-2.0470999999992754E-6', '0.1277'),
  fxLeg('2026-05-06', A1, 'USD.HKD', '9.25', '9.25', '7.8401', 'HKD', '-0.0021', '0.1277'),
  trade('2026-05-07', A1, 'ISHARES 0-3 MONTH TREASURY BO', '买', 'SGOV', '0.5', '100.5', 'USD', '1.0', '-0.35'),
  trade('2026-06-10', A1, 'SIVERS SEMICONDUCTORS AB', '买', 'SIVE', '10', '80', 'SEK', '0.105', '-1.7'),
  fxLeg('2026-06-10', A1, 'USD.SEK', '-86.0', '-86.0', '9.5238', 'SEK', '-0.013', '0.105'),
  trade('2026-06-20', A1, 'SIVERS SEMICONDUCTORS AB', '卖', 'SIVE', '4', '95', 'SEK', '0.104', '-1.8'),
  income('2026-07-01', A1, '股息', 'SGOV', 'US0000000001', '0.30', '0.15'),
  income('2026-07-01', A1, '外国预扣税', 'SGOV', 'US0000000001', '0.30', '-0.02'),
  cash('2026-08-03', A1, '电子资金转账', '存款', '1200.0', '0.1489'),
  trade('2026-08-03', A1, 'INVESCO NASDAQ 100 ETF', '买', 'QQQM', '4', '280', 'USD', '1.0', '-0.35'),
  fxLeg('2026-08-03', A1, 'USD.CNH', '1,328.44', '1328.44', '6.72227', 'CNH', '-0.9888042', '0.1489'),
  // Zero-quantity cross leg: quantity "-", amount in scientific notation.
  fxLeg('2026-08-03', A1, 'CNH.HKD', '0', '-', '1.16632165', 'HKD', '3.8270999999999996E-10', '0.1276'),
  cash('2026-08-20', A1, '现金转账', '取款', '-100.0'),
  cash('2026-08-20', A2, '现金转账', '存款', '100.0'),
];
const septemberRows: Row[] = [
  fxLeg('2026-09-10', A1, 'USD.SEK', '-1.58', '-1.58', '9.59439', 'SEK', '0.0088290651', '0.1048'),
  trade('2026-09-10', A1, 'SIVERS SEMICONDUCTORS AB', '卖', 'SIVE', '6', '22', 'SEK', '0.1048', '-1.58'),
];
const lumpA = cash('2026-09-10', A1, 'FX Translations P&L', '调整', '-0.21');
const exportBRows: Row[] = [
  cash('2026-09-22', A1, '电子资金转账', '存款', '74.5', '0.149'),
  fxLeg('2026-09-22', A1, 'USD.CNH', '74.42', '74.42', '6.71766', 'CNH', '-0.054312475', '0.149'),
  trade('2026-09-22', A1, 'INVESCO NASDAQ 100 ETF', '买', 'QQQM', '0.25', '300', 'USD', '1.0', '-0.35'),
  fxLeg('2026-10-05', A1, 'USD.SEK', '3.56', '3.56', '10.03079', 'SEK', '-0.007711665', '0.0999'),
];
const lumpB = cash('2026-10-05', A1, 'FX Translations P&L', '调整', '0.05');
const lateRows: Row[] = [
  // U***00002 sells shares it held before the export period.
  trade('2026-10-14', A2, 'INVESCO NASDAQ 100 ETF', '卖', 'QQQM', '1.2', '292', 'USD', '1.0', '-0.36'),
  cash('2026-10-20', A1, '现金转账', '存款', '300.0'),
  cash('2026-10-20', A2, '现金转账', '取款', '-300.0'),
  // Two identical rows on one day: told apart only by the ordinal.
  trade('2026-10-20', A1, 'BOXX ETF', '买', 'BOXX', '1.0', '118.77', 'USD', '1.0', '-2.03E-4'),
  trade('2026-10-20', A1, 'BOXX ETF', '买', 'BOXX', '1.0', '118.77', 'USD', '1.0', '-2.03E-4'),
  cash('2026-11-02', A1, '电子资金转账', '存款', '120.35199999999999', '0.1504'),
  cash('2026-11-02', A1, '现金转账', '取款', '-60.0'),
  cash('2026-11-02', A2, '现金转账', '存款', '60.0'),
  trade('2026-11-02', A2, 'INVESCO NASDAQ 100 ETF', '买', 'QQQM', '0.2', '286', 'USD', '1.0', '-0.3503'),
  cash('2026-12-01', A2, '电子资金转账', '存款', '60.019999999999996', '0.15005'),
  fxLeg('2026-12-01', A2, 'USD.CNH', '59.97', '59.97', '6.66913', 'CNH', '-0.04215630130499903', '0.15005'),
  trade('2026-12-01', A2, 'INVESCO NASDAQ 100 ETF', '买', 'QQQM', '0.2', '275', 'USD', '1.0', '-0.3503'),
  fxLeg('2026-12-01', A2, 'USD.CNH', '0.00784066', '0.00784066', '6.66702917', 'CNH', '-3.0389950999992754E-6', '0.15005'),
];
const lumpYtd = cash('2026-12-03', A1, 'FX Translations P&L', '调整', '-0.4');

const exportA = statement('五月 1, 2026 - 九月 10, 2026', '0.0', [...earlyRows, ...septemberRows, lumpA]);
// B's opening is the broker's cash at Aug 31: A's rows before Sep 1 plus
// 0.12 of revaluation that A only booked inside its Sep 10 lump.
const openingB = decimalAdd(sum(earlyRows), '0.12', 10);
const exportB = statement('九月 1, 2026 - 十月 5, 2026', openingB, [...septemberRows, ...exportBRows, lumpB]);
const ytdRows = [...earlyRows, ...septemberRows, ...exportBRows, ...lateRows, lumpYtd];
const ytd = statement('一月 1, 2026 - 十二月 3, 2026', '0.0', ytdRows);

const audit = (text: string, ledger?: AccountLedgerEntry[]) => ibkrImportAdapter.audit(
  { text, fileName: 'U***00001.TRANSACTIONS.YTD.csv' },
  ledger ? { mode: 'append', existing_import_keys: new Set(ledger.map((entry) => entry.import_key!)), account_ledger: ledger } : undefined,
);
const entriesOf = (preview: ImportPreview): AccountLedgerEntry[] => {
  const added = newLedgerItemsForAppend(preview);
  return [
    ...added.trades.map((row) => ({ date: row.effective_date, usd_amount: Number(row.usd_amount), kind: 'trade', import_key: row.import_key })),
    ...added.cash_events.map((row) => ({ date: row.effective_date, usd_amount: Number(row.usd_amount), kind: row.event_type, import_key: row.import_key })),
  ];
};
const cashOf = (entries: AccountLedgerEntry[]) => entries.reduce((total, entry) => decimalAdd(total, entry.usd_amount.toFixed(10), 10), '0');
const near = (actual: string, expected: string, message: string) => assert.ok(Math.abs(Number(actual) - Number(expected)) < 1e-8, `${message}: ${actual} vs ${expected}`);
const anchorRowsOf = (preview: ImportPreview) => preview.rows.filter((row) => row.action === STATEMENT_ANCHOR_ACTION);
const fxByDate = (preview: ImportPreview) => Object.fromEntries(
  preview.cash_events.filter((row) => row.event_type === 'fx_conversion').map((row) => [row.effective_date, row.usd_amount]),
);

// ---------------------------------------------------------------------------
// 1. Row mapping of the YTD file on its own.
// ---------------------------------------------------------------------------
const ytdPreview = audit(ytd.text);
assert.equal(ytdPreview.detection.supported, true);
assert.equal(ytdPreview.format, 'ibkr-transaction-history-header-data');
assert.equal(ytdPreview.errors.length, 0, ytdPreview.errors.join('\n'));
assert.equal(ytdPreview.status_counts.block, 0);
assert.equal(ytdPreview.detection.context?.statement_period_start, '2026-01-01');
assert.equal(ytdPreview.detection.context?.statement_as_of, '2026-12-03');
assert.equal(ytdPreview.reconciliation.ending_cash_usd, ytd.ending, 'ledger cash equals the statement ending cash');
assert.equal(ytdPreview.detection.context?.statement_ending_cash, ytd.ending);

// Trades: settlement cash is 净额 (commission included), never 总额.
const trades = ytdPreview.trades;
const qqqmBuy = trades.find((row) => row.ticker === 'QQQM' && row.effective_date === '2026-08-03') as LedgerTrade;
assert.equal(qqqmBuy.usd_amount, '-1120.3500000000');
assert.equal(qqqmBuy.fees_usd, '0.3500000000');
assert.equal(qqqmBuy.price, '280.000000000000');
// SEK-priced Swedish stock: price converted with the row's 汇率; 佣金 and 净额
// are already base currency.
const siveBuy = trades.find((row) => row.ticker === 'SIVE.ST' && row.side === 'buy') as LedgerTrade;
assert.equal(siveBuy.source_currency, 'SEK');
assert.equal(siveBuy.source_price, '80.000000000000');
assert.equal(siveBuy.price, '8.400000000000');
assert.equal(siveBuy.fees_usd, '1.7000000000');
assert.equal(siveBuy.usd_amount, '-85.7000000000');
assert.equal(siveBuy.fx_rate_to_usd, '0.105000000000');
assert.equal(siveBuy.source_amount, '-816.1904761905', 'source amount is 净额 back in SEK');
const siveSell = trades.find((row) => row.ticker === 'SIVE.ST' && row.effective_date === '2026-09-10') as LedgerTrade;
assert.equal(siveSell.usd_amount, '12.2536000000');
assert.equal(siveSell.shares, '6.0000000000');
assert.equal(ytdPreview.reconciliation.ending_shares['SIVE.ST'] ?? '0.0000000000', '0.0000000000');
// Scientific-notation commission.
const boxx = trades.filter((row) => row.ticker === 'BOXX');
assert.equal(boxx.length, 2);
assert.deepEqual(boxx.map((row) => row.fees_usd), ['0.0002030000', '0.0002030000']);
assert.deepEqual(boxx.map((row) => row.import_key.split('|').at(-1)).sort(), ['1', '2'], 'identical rows keep both, told apart by ordinal');
// QQQM: U***00002 sells shares held before the period; combined holdings
// never go negative, and the shares reconcile.
assert.equal(ytdPreview.reconciliation.ending_shares.QQQM, '3.4500000000');
assert.equal(ytdPreview.reconciliation.ending_shares.BOXX, '2.0000000000');

// Dividends and withholding.
const dividends = ytdPreview.cash_events.filter((row) => row.event_type === 'dividend');
const taxes = ytdPreview.cash_events.filter((row) => row.event_type === 'tax');
assert.deepEqual(dividends.map((row) => [row.ticker, row.usd_amount]), [['SGOV', '0.1500000000']]);
assert.deepEqual(taxes.map((row) => [row.ticker, row.usd_amount]), [['SGOV', '-0.0200000000']]);

// External 电子资金转账 存款 (CNH wired in, booked in base currency) is the
// investor inflow; internal 现金转账 pairs are dropped.
const deposits = ytdPreview.cash_events.filter((row) => row.event_type === 'broker_deposit');
assert.deepEqual(
  deposits.map((row) => [row.effective_date, row.usd_amount, row.source_currency, row.fx_rate_to_usd]).sort(),
  [
    ['2026-05-06', '1450.5000000000', 'USD', '1.000000000000'],
    ['2026-08-03', '1200.0000000000', 'USD', '1.000000000000'],
    ['2026-09-22', '74.5000000000', 'USD', '1.000000000000'],
    ['2026-11-02', '120.3520000000', 'USD', '1.000000000000'],
    ['2026-12-01', '60.0200000000', 'USD', '1.000000000000'],
  ],
);
assert.equal(ytdPreview.cash_events.filter((row) => row.event_type === 'broker_withdrawal').length, 0);
assert.equal(ytdPreview.reconciliation.investor_inflows_usd, '2905.3720000000');
assert.equal(ytdPreview.reconciliation.investor_outflows_usd, '0.0000000000');
const transferRows = ytdPreview.rows.filter((row) => /账户间内部互转/.test(row.reason ?? ''));
assert.equal(transferRows.length, 6, 'three internal transfers, both legs ignored');
assert.ok(transferRows.every((row) => row.status === 'ignore' && !row.item));

// FX components (and the period-end translation lump) merge into one row per
// day; the CNH.HKD "-" quantity leg and E-notation amounts parse.
assert.deepEqual(fxByDate(ytdPreview), {
  '2026-05-06': '-0.0021020471',
  '2026-06-10': '-0.0130000000',
  '2026-08-03': '-0.9888041996',
  '2026-09-10': '0.0088290651',
  '2026-09-22': '-0.0543124750',
  '2026-10-05': '-0.0077116650',
  '2026-12-01': '-0.0421593403',
  '2026-12-03': '-0.4000000000',
});
const crossLeg = ytdPreview.rows.find((row) => row.source_fields?.description === '外汇交易基础货币净额: 0 CNH.HKD');
assert.ok(crossLeg, 'zero-quantity CNH.HKD leg is read');
assert.equal(crossLeg!.status, 'ignore');
assert.match(crossLeg!.reason ?? '', /已并入 2026-08-03 换汇损益/);
assert.ok(
  ytdPreview.rows.some((row) => row.source_fields?.description === '外汇交易基础货币净额: 1,328.44 USD.CNH'),
  'quoted description with a thousands separator stays one field',
);

// ---------------------------------------------------------------------------
// 2. Row order inside the file does not change keys, merges or pairing.
// ---------------------------------------------------------------------------
const keysOf = (preview: ImportPreview) => [...preview.trades, ...preview.cash_events].map((row) => row.import_key).sort();
const permutations: Row[][] = [
  [...ytdRows],
  [...ytdRows].reverse(),
  ytdRows.map((row, index) => ({ row, rank: (index * 7919) % 101 })).sort((left, right) => left.rank - right.rank).map(({ row }) => row),
];
for (const rows of permutations) {
  const shuffled = audit(statement('一月 1, 2026 - 十二月 3, 2026', '0.0', rows, 'as-given').text);
  assert.deepEqual(keysOf(shuffled), keysOf(ytdPreview), 'import keys do not depend on row order');
  assert.deepEqual(fxByDate(shuffled), fxByDate(ytdPreview));
  assert.deepEqual(shuffled.status_counts, ytdPreview.status_counts);
  assert.equal(shuffled.reconciliation.ending_cash_usd, ytd.ending);
}

// A quoted base-currency amount with a thousands separator parses too.
const quotedAmount = audit(statement('五月 1, 2026 - 五月 6, 2026', '0.0', []).text.replace(
  /\nTransaction History,Header.*$/s,
  (header) => `${header}\nTransaction History,Data,2026-05-06,${A1},电子资金转账,存款,-,-,-,-,"1,450.5",-,"1,450.5",-,0.1443,-,1.0`,
));
assert.equal(quotedAmount.errors.length, 0);
assert.equal(quotedAmount.cash_events[0]?.usd_amount, '1450.5000000000');

// ---------------------------------------------------------------------------
// 3. Keys are stable between a shorter export and the YTD export.
// ---------------------------------------------------------------------------
const previewA = audit(exportA.text, []);
assert.equal(previewA.errors.length, 0, previewA.errors.join('\n'));
assert.equal(previewA.reconciliation.ending_cash_usd, exportA.ending);
const ytdKeys = new Set(keysOf(ytdPreview));
const keysA = keysOf(previewA);
const missingFromYtd = keysA.filter((key) => !ytdKeys.has(key));
assert.deepEqual(
  missingFromYtd.map((key) => key.split('|').slice(0, 3).join('|')),
  ['ibkr|fx_conversion|2026-09-10'],
  'only the day carrying A\'s FX Translations lump changes key',
);
assert.equal(
  (previewA.cash_events.find((row) => row.effective_date === '2026-08-03' && row.event_type === 'fx_conversion') as LedgerCashEvent).import_key,
  (ytdPreview.cash_events.find((row) => row.effective_date === '2026-08-03' && row.event_type === 'fx_conversion') as LedgerCashEvent).import_key,
  'a day whose FX legs are identical keeps its merged key',
);

// ---------------------------------------------------------------------------
// 4. Append chain: A, then B (overlaps A), then the YTD export, then YTD again.
// ---------------------------------------------------------------------------
let ledger = entriesOf(previewA);
near(cashOf(ledger), exportA.ending, 'after A the ledger equals A\'s ending cash');

const previewB = audit(exportB.text, ledger);
assert.equal(previewB.errors.length, 0, previewB.errors.join('\n'));
assert.deepEqual(
  anchorRowsOf(previewB).map((row) => [(row.item as LedgerCashEvent).effective_date, (row.item as LedgerCashEvent).usd_amount]),
  [['2026-08-31', '0.1200000000'], ['2026-09-10', '0.2011709349']],
  'B calibrates the revaluation drift and reverses A\'s superseded Sep 10 FX row',
);
assert.equal(previewB.rows.filter((row) => row.status === 'duplicate').length, 1, 'the Sep 10 SIVE sell is already booked');
ledger = [...ledger, ...entriesOf(previewB)];
near(cashOf(ledger), exportB.ending, 'after B the ledger equals B\'s ending cash');

const previewYtd = audit(ytd.text, ledger);
assert.equal(previewYtd.errors.length, 0, previewYtd.errors.join('\n'));
assert.equal(previewYtd.warnings.some((message) => message.includes('不在文件中')), false, 'no non-FX row of A or B is missing from the YTD');
const ytdAnchors = anchorRowsOf(previewYtd).map((row) => row.item as LedgerCashEvent);
assert.ok(ytdAnchors.every((row) => Math.abs(Number(row.usd_amount)) <= STATEMENT_ANCHOR_MAX_USD));
assert.deepEqual(
  ytdAnchors.map((row) => [row.effective_date, row.usd_amount]),
  [['2026-08-31', '-0.1200000000'], ['2026-10-05', '-0.0422883350']],
  'no opening calibration (opening 0, nothing before Jan 1); B\'s calibration and B\'s Oct 5 lump are reversed',
);
const nonAnchorImports = previewYtd.rows.filter((row) => row.status === 'import' && row.action !== STATEMENT_ANCHOR_ACTION);
const oldKeys = new Set(ledger.map((entry) => entry.import_key));
assert.ok(nonAnchorImports.every((row) => !oldKeys.has(row.item!.import_key)));
assert.ok(
  [...previewA.trades, ...previewB.trades].every((row) => previewYtd.rows.some((r) => r.status === 'duplicate' && r.item?.import_key === row.import_key)),
  'every trade of A and B is detected as a duplicate by import key',
);
ledger = [...ledger, ...entriesOf(previewYtd)];
near(cashOf(ledger), ytd.ending, 'after the YTD append the ledger equals the YTD ending cash');

const ytdAgain = audit(ytd.text, ledger);
assert.equal(ytdAgain.errors.length, 0);
assert.equal(ytdAgain.status_counts.import, 0, 're-importing the same YTD export adds nothing');
assert.equal(ytdAgain.warnings.some((message) => message.includes('不在文件中')), false);

// The YTD straight onto an empty ledger, twice.
const fresh = audit(ytd.text, []);
assert.equal(fresh.errors.length, 0);
assert.equal(anchorRowsOf(fresh).length, 0);
const freshLedger = entriesOf(fresh);
near(cashOf(freshLedger), ytd.ending, 'a fresh YTD import lands on the ending cash');
assert.equal(audit(ytd.text, freshLedger).status_counts.import, 0);

// A YTD export after a ledger that is missing rows before the period would be
// blocked, not silently calibrated: simulate a non-zero opening.
const gap = audit(statement('一月 1, 2026 - 十二月 3, 2026', '250.0', ytdRows).text, []);
assert.equal(gap.can_commit, false);
assert.ok(gap.errors.some((message) => message.includes('期初现金')));

// --- Internal transfer pairing -------------------------------------------
const TH_HEADER = 'Transaction History,Header,日期,账户,说明,交易类型,代码,数量,价格,Price Currency,总额,佣金,净额,子类型,汇率,交易费用,乘数';
const cashLine = (date: string, account: string, description: string, action: string, amount: string) => (
  `Transaction History,Data,${date},${account},${description},${action},-,-,-,-,${amount},-,${amount},-,1.0,-,1.0`
);

// An external deposit in one sub-account and an external withdrawal of the
// same amount in the other on the same day are two real flows, not a pair.
const externalSameDay = ibkrImportAdapter.audit({
  text: [
    TH_HEADER,
    cashLine('2026-11-10', A1, '电子资金转账', '存款', '300.0'),
    cashLine('2026-11-10', A2, '电子资金转账', '取款', '-300.0'),
  ].join('\n'),
  fileName: 'external-same-day.csv',
});
assert.equal(externalSameDay.status_counts.import, 2, 'external flows on both sides stay');
assert.equal(externalSameDay.status_counts.ignore, 0);
assert.equal(externalSameDay.reconciliation.investor_inflows_usd, '300.0000000000');
assert.equal(externalSameDay.reconciliation.investor_outflows_usd, '300.0000000000');

// A ledger built from a single-account export already holds one leg of an
// internal transfer as an ordinary deposit. The multi-account file must not
// drop the pair then: the booked leg deduplicates, the other is written.
const pairLines = [
  TH_HEADER,
  cashLine('2026-11-12', A1, '现金转账', '取款', '-75.0'),
  cashLine('2026-11-12', A2, '现金转账', '存款', '75.0'),
];
const singleAccount = ibkrImportAdapter.audit({ text: [TH_HEADER, pairLines[2]].join('\n'), fileName: 'single-a2.csv' });
assert.equal(singleAccount.cash_events.length, 1, 'a lone 现金转账 存款 is an ordinary deposit');
const bookedKey = singleAccount.cash_events[0].import_key;

const pairText = pairLines.join('\n');
const pairFresh = ibkrImportAdapter.audit({ text: pairText, fileName: 'pair.csv' }, { mode: 'append', existing_import_keys: new Set() });
assert.equal(pairFresh.status_counts.ignore, 2, 'with no booked leg the pair is dropped');

const pairOverSingle = ibkrImportAdapter.audit(
  { text: pairText, fileName: 'pair.csv' },
  { mode: 'append', existing_import_keys: new Set([bookedKey]) },
);
assert.equal(pairOverSingle.status_counts.duplicate, 1, 'the booked deposit deduplicates');
assert.equal(pairOverSingle.status_counts.import, 1, 'the withdrawal is written');
assert.equal(pairOverSingle.status_counts.ignore, 0);
const written = newLedgerItemsForAppend(pairOverSingle).cash_events;
assert.deepEqual(written.map((event) => [event.event_type, event.usd_amount]), [['broker_withdrawal', '-75.0000000000']]);
assert.match(pairOverSingle.rows.find((row) => row.status === 'import')?.reason ?? '', /补记本行使两笔合计为 0/);

// Both legs booked (two single-account exports): nothing new.
const otherSingle = ibkrImportAdapter.audit({ text: [TH_HEADER, pairLines[1]].join('\n'), fileName: 'single-a1.csv' });
const pairOverBoth = ibkrImportAdapter.audit(
  { text: pairText, fileName: 'pair.csv' },
  { mode: 'append', existing_import_keys: new Set([bookedKey, otherSingle.cash_events[0].import_key]) },
);
assert.equal(pairOverBoth.status_counts.duplicate, 2);
assert.equal(pairOverBoth.status_counts.import, 0);

// Replace mode rebuilds the account from the file, so the pair is dropped.
const pairReplace = ibkrImportAdapter.audit(
  { text: pairText, fileName: 'pair.csv' },
  { mode: 'replace', existing_import_keys: new Set([bookedKey]) },
);
assert.equal(pairReplace.status_counts.ignore, 2);

// --- Stockholm dividends and withholding tax -----------------------------
// Base-currency exports leave a dividend's currency as "-"; the ISIN's SE
// prefix marks the Stockholm listing. Keys keep the bare symbol.
const divLine = (date: string, description: string, action: string, symbol: string, amount: string) => (
  `Transaction History,Data,${date},${A1},${description},${action},${symbol},-,-,-,${amount},-,${amount},-,1.0,-,1.0`
);
const stockholmCash = ibkrImportAdapter.audit({
  text: [
    TH_HEADER,
    divLine('2026-11-20', 'SIVE(SE0000000001) 现金红利 SEK 0.5 每股 (常规股息)', '股息', 'SIVE', '0.6'),
    divLine('2026-11-20', 'SIVE(SE0000000001) 现金红利 SEK 0.5 每股 - SE 税收', '外国预扣税', 'SIVE', '-0.18'),
    divLine('2026-11-21', 'QQQM(US0000000002) 现金红利 USD 0.3 每股 (常规股息)', '股息', 'QQQM', '1.2'),
  ].join('\n'),
  fileName: 'stockholm-cash.csv',
});
assert.equal(stockholmCash.status_counts.block, 0);
const siveCash = stockholmCash.cash_events.filter((event) => event.effective_date === '2026-11-20');
assert.deepEqual(siveCash.map((event) => [event.event_type, event.ticker]), [['dividend', 'SIVE.ST'], ['tax', 'SIVE.ST']]);
for (const event of siveCash) assert.match(event.import_key, /\|SIVE\|/, 'cash event keys keep the bare symbol');
assert.equal(stockholmCash.cash_events.find((event) => event.effective_date === '2026-11-21')?.ticker, 'QQQM', 'US ISIN stays bare');

// No ISIN, no SEK column: a same-file SEK trade of the symbol decides.
const alignedCash = ibkrImportAdapter.audit({
  text: [
    TH_HEADER,
    'Transaction History,Data,2026-11-02,U***00001,SIVERS SEMICONDUCTORS AB,买,SIVE,10,80,SEK,-80,-1.7,-81.7,-,0.1,-,1.0',
    divLine('2026-11-25', 'Dividend', '股息', 'SIVE', '0.4'),
  ].join('\n'),
  fileName: 'aligned-cash.csv',
});
assert.equal(alignedCash.cash_events.find((event) => event.event_type === 'dividend')?.ticker, 'SIVE.ST');

// A symbol the file already spells with the suffix keeps it in the key.
const spelled = ibkrImportAdapter.audit({
  text: [TH_HEADER, divLine('2026-11-26', 'Dividend', '股息', 'ABC.ST', '0.4')].join('\n'),
  fileName: 'spelled.csv',
});
assert.match(spelled.cash_events[0].import_key, /\|ABC\.ST\|/);

console.log('ibkr ytd import checks passed');
