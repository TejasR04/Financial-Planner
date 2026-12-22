import type { ApiTransaction } from "./api-client";
import { groupBudgetCashFlowTransactions } from "./budget-cash-flow";
import type { CashflowPoint } from "./data";

export type CashFlowPeriod = {
  since: string;
  until: string;
  income: number;
  expenses: number;
  partialHistory?: boolean;
};

export function cashFlowMonthLabel(month: string) {
  return new Date(`${month}-01T00:00:00`).toLocaleDateString("en-US", {
    month: "long", year: "numeric",
  });
}

export function cashFlowMonthEnd(month: string) {
  const [year, monthNumber] = month.split("-").map(Number);
  return `${month}-${new Date(year, monthNumber, 0).getDate()}`;
}

export function cashFlowComparisonPeriods(first: CashflowPoint, second: CashflowPoint, today: string) {
  if (!first.monthKey || !second.monthKey || first.available === false || second.available === false
    || first.monthKey === second.monthKey) return null;

  const ordered = first.monthKey < second.monthKey;
  const [earlier, later] = ordered ? [first, second] : [second, first];
  const [earlierMonth, laterMonth] = ordered ? [first.monthKey, second.monthKey] : [second.monthKey, first.monthKey];
  const matched = later.incomplete && later.sameElapsedDays?.through.slice(0, 7) === earlierMonth
    ? later.sameElapsedDays : undefined;
  const period = (point: CashflowPoint, month: string): CashFlowPeriod => ({
    since: `${month}-01`,
    until: point.incomplete ? today : cashFlowMonthEnd(month),
    income: point.income,
    expenses: point.expenses,
    partialHistory: point.partialHistory,
  });

  const earlierPeriod = period(earlier, earlierMonth);
  return {
    earlier: matched ? {
      ...earlierPeriod, income: matched.income, expenses: matched.expenses, until: matched.through,
    } : earlierPeriod,
    later: period(later, laterMonth),
  };
}

const toCents = (amount: number) => Math.round(amount * 100);

export function cashFlowChange(earlier: CashFlowPeriod, later: CashFlowPeriod) {
  const income = toCents(later.income) - toCents(earlier.income);
  const spending = toCents(later.expenses) - toCents(earlier.expenses);
  return { income: income / 100, spending: spending / 100, net: (income - spending) / 100 };
}

type Driver = { id: string; name: string; direction: "Income" | "Spending"; cents: number };

function monthlyDrivers(
  transactions: ApiTransaction[], period: CashFlowPeriod, activeCategoryNames: ReadonlyMap<string, string>,
) {
  const rows = transactions.filter(({ posted_at }) => posted_at >= period.since && posted_at <= period.until);
  const activeCategoryIds = new Set(activeCategoryNames.keys());
  const spending = groupBudgetCashFlowTransactions(rows, "outflow", activeCategoryIds).map((group): Driver => ({
    id: `spending:${group.id}`,
    name: activeCategoryNames.get(group.id) ?? group.name,
    direction: "Spending",
    cents: toCents(group.total),
  }));
  const incomeGroups = new Map<string, number>();
  for (const { transactions } of groupBudgetCashFlowTransactions(rows, "inflow", activeCategoryIds)) {
    for (const transaction of transactions) {
      const id = transaction.category.trim().toLowerCase().replace(/[_-]+/g, " ");
      incomeGroups.set(id, (incomeGroups.get(id) ?? 0) + Number(transaction.amount));
    }
  }
  const income = Array.from(incomeGroups, ([id, total]): Driver => ({
    id: `income:${id}`,
    name: id ? id[0].toUpperCase() + id.slice(1) : "Uncategorized",
    direction: "Income",
    cents: toCents(total),
  }));

  return income.reduce((sum, row) => sum + row.cents, 0) === toCents(period.income)
    && spending.reduce((sum, row) => sum + row.cents, 0) === toCents(period.expenses)
    ? [...income, ...spending] : null;
}

export function cashFlowDrivers(
  earlier: CashFlowPeriod,
  later: CashFlowPeriod,
  earlierRows: ApiTransaction[],
  laterRows: ApiTransaction[],
  activeCategoryNames: ReadonlyMap<string, string>,
) {
  const before = monthlyDrivers(earlierRows, earlier, activeCategoryNames);
  const after = monthlyDrivers(laterRows, later, activeCategoryNames);
  if (!before || !after) return null;

  const changes = new Map(before.map((row) => [row.id, { ...row, cents: -row.cents }]));
  for (const row of after) {
    changes.set(row.id, { ...row, cents: row.cents + (changes.get(row.id)?.cents ?? 0) });
  }
  return Array.from(changes.values())
    .filter(({ cents }) => cents !== 0)
    .sort((a, b) => Math.abs(b.cents) - Math.abs(a.cents) || a.name.localeCompare(b.name))
    .map(({ id, name, direction, cents }) => ({ id, name, direction, change: cents / 100 }));
}
