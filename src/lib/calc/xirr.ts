import type { LedgerCashflowKind } from '../database.types.ts';

interface CashEvent {
  /** Negative = money in (you invested). Positive = money out (you received). */
  amount: number;
  when: Date;
}

/**
 * Build the standard XIRR event stream:
 *   - Each deposit (USD inflow into Schwab) → negative amount on its USD-in date
 *   - Withdrawals (none in V1) would be positive on their date
 *   - Plus a final "virtual redemption" = current marketValue on today's date (positive)
 */
export function buildXirrEvents(args: {
  cashflows: Array<{
    usd_in_date: string | null;
    usd_amount: number | null;
    cashflow_kind?: LedgerCashflowKind;
  }>;
  currentMarketValueUsd: number;
  asOf?: Date;
}): CashEvent[] {
  const events: CashEvent[] = [];
  const importedDeposits = args.cashflows.filter((cashflow) =>
    cashflow.cashflow_kind === 'broker_deposit');
  const fundingCashflows = importedDeposits.length > 0
    ? args.cashflows.filter((cashflow) =>
        cashflow.cashflow_kind === 'broker_deposit'
        || cashflow.cashflow_kind === 'stock_allocation')
    : args.cashflows;
  for (const c of fundingCashflows) {
    if (!c.usd_in_date || !c.usd_amount) continue;
    events.push({ amount: -Number(c.usd_amount), when: new Date(c.usd_in_date + 'T00:00:00Z') });
  }
  if (args.currentMarketValueUsd > 0) {
    events.push({ amount: args.currentMarketValueUsd, when: args.asOf ?? new Date() });
  }
  return events;
}
