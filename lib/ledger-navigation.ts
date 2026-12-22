import { api } from "./api-client";
import { financialToday, localMonthKey, monthRange } from "./local-date";

export const LEDGER_PAGE_SIZE = 50;

// Warm only the default views. Filtered ledger requests have distinct keys.
export function warmLedgerPages(now = financialToday()) {
  const [since, until] = monthRange(now);
  return Promise.allSettled([
    api.transactions.list({ limit: LEDGER_PAGE_SIZE, offset: 0, since, until, includeTotals: true }),
    api.budgets.summary(localMonthKey(now)),
  ]);
}
