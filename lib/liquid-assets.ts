import type { ApiAccount } from "./api-client";

type Position = { account_id: string; market_value: string; asset_class: string };

export function liquidBalance(accounts: ApiAccount[], holdings: Position[]) {
  const taxableInvestmentIds = new Set(
    accounts
      .filter((account) => account.type === "investment" && account.reported_cash_balance == null)
      .map((account) => account.id),
  );
  const cashHoldings = holdings
    .filter((holding) => holding.asset_class === "cash" && taxableInvestmentIds.has(holding.account_id))
    .reduce((sum, holding) => sum + Math.max(0, Number(holding.market_value)), 0);
  const reportedLiquidCash = accounts
    .filter((account) => (account.type === "investment" || account.type === "retirement") && account.reported_cash_is_liquid && account.reported_cash_balance != null)
    .reduce((sum, account) => sum + Math.max(0, Number(account.reported_cash_balance)), 0);
  return accounts
    .filter((a) => a.type === "depository" && parseFloat(a.balance) > 0)
    .reduce((s, a) => s + parseFloat(a.balance), 0) + cashHoldings + reportedLiquidCash;
}
