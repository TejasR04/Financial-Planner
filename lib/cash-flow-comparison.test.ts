import { describe, expect, it } from "vitest";
import type { ApiTransaction } from "./api-client";
import { cashFlowChange, cashFlowComparisonPeriods, cashFlowDrivers } from "./cash-flow-comparison";

const row = (id: string, overrides: Partial<ApiTransaction>): ApiTransaction => ({
  id, merchant: id, amount: "-10", posted_at: "2026-08-10", type: "expense", status: "cleared",
  category: "dining", budget_category_id: "food", budget_category_name: "Food",
  account_id: "checking", account_archived: false, account_name: "Checking", ignored_from_budget: false,
  ...overrides,
});

const earlier = { since: "2026-08-01", until: "2026-08-31", income: 100, expenses: 25 };
const later = { since: "2026-09-01", until: "2026-09-30", income: 120, expenses: 30 };
const categories = new Map([["food", "Food"], ["housing", "Housing"]]);

describe("cash-flow month comparison", () => {
  it("orders reversed selections and uses matching elapsed days for the prior month", () => {
    const august = { month: "Aug", monthKey: "2026-08", income: 300, expenses: 80 };
    const september = { month: "Sep", monthKey: "2026-09", income: 120, expenses: 30, incomplete: true,
      sameElapsedDays: { income: 100, expenses: 25, through: "2026-08-12" } };
    expect(cashFlowComparisonPeriods(september, august, "2026-09-12")).toMatchObject({
      earlier: { ...earlier, until: "2026-08-12" },
      later: { ...later, until: "2026-09-12" },
    });
  });

  it("uses actual calendar bounds and rejects unavailable and duplicate months", () => {
    const feb = { month: "Feb", monthKey: "2024-02", income: 0, expenses: 0 };
    const march = { month: "Mar", monthKey: "2024-03", income: 0, expenses: 0, incomplete: true };
    expect(cashFlowComparisonPeriods(feb, march, "2024-03-04")).toMatchObject({
      earlier: { until: "2024-02-29" }, later: { until: "2024-03-04" },
    });
    expect(cashFlowComparisonPeriods(feb, feb, "2024-03-04")).toBeNull();
    expect(cashFlowComparisonPeriods(feb, { ...march, available: false }, "2024-03-04")).toBeNull();
  });

  it("ranks changes in reconciled real categories and nets refunds, transfers and pending activity", () => {
    const august = [
      row("wages", { type: "income", category: "INCOME_WAGES", amount: "100" }),
      row("housing", { budget_category_id: "housing", amount: "-15" }),
      row("food", {}),
    ];
    const september = [
      row("wages", { type: "income", category: "INCOME_WAGES", amount: "120" }),
      row("food", { amount: "-36.03", status: "pending" }),
      row("refund", { amount: "2.02" }),
      row("reimbursement", { type: "transfer", amount: "4.01" }),
      row("excluded", { ignored_from_budget: true }),
      row("unassigned", { budget_category_id: null }),
      row("inactive", { budget_category_id: "inactive" }),
      row("credit-card payment", { type: "credit_card_payment" }),
    ].map((transaction) => ({ ...transaction, posted_at: "2026-09-10" }));
    expect(cashFlowChange(earlier, later)).toEqual({ income: 20, spending: 5, net: 15 });
    expect(cashFlowDrivers(earlier, later, august, september, categories)).toEqual([
      { id: "spending:food", name: "Food", direction: "Spending", change: 20 },
      { id: "income:income wages", name: "Income wages", direction: "Income", change: 20 },
      { id: "spending:housing", name: "Housing", direction: "Spending", change: -15 },
    ]);
    expect(cashFlowDrivers(earlier, { ...later, expenses: 30.01 }, august, september, categories)).toBeNull();
  });

  it("includes empty months and discards rows outside the selected scope", () => {
    const emptyAugust = { ...earlier, income: 0, expenses: 0 };
    const emptySeptember = { ...later, income: 0, expenses: 0, until: "2026-09-02" };
    expect(cashFlowDrivers(emptyAugust, emptySeptember, [], [row("after cutoff", { posted_at: "2026-09-03" })], categories))
      .toEqual([]);
  });
});
