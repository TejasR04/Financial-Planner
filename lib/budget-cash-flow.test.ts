import { describe, expect, it } from "vitest";
import type { ApiTransaction } from "./api-client";
import { budgetCashFlowAmounts, groupBudgetCashFlowTransactions } from "./budget-cash-flow";

const row = (overrides: Partial<ApiTransaction> = {}): ApiTransaction => ({
  id: "1", account_id: "checking", account_name: "Checking", account_archived: false,
  posted_at: "2026-09-10", merchant: "Dinner", category: "dining", amount: "-120",
  type: "expense", status: "cleared", budget_category_id: "dining", budget_category_name: "Dining",
  ignored_from_budget: false, ...overrides,
});

describe("budget-based cash flow", () => {
  it("counts housing once when Bilt reports a bank withdrawal and both card legs", () => {
    const transactions = [
      row({ merchant: "Bilt Card - HOUSING Withdrawal WITHDRAWAL", amount: "-2100" }),
      row({ merchant: "Bilt Housing Payment", amount: "-2100" }),
      row({ merchant: "Payment - Bilt Housing", type: "credit_card_payment", amount: "2100" }),
    ].map((item) => ({ ...item, budget_category_id: "housing", budget_category_name: "Housing" }));
    expect(transactions.reduce((sum, item) => sum + budgetCashFlowAmounts(item).expenses, 0)).toBe(2100);
    expect(groupBudgetCashFlowTransactions(transactions, "outflow")[0]).toMatchObject({ name: "Housing", total: 2100 });
    expect(groupBudgetCashFlowTransactions(transactions, "inflow")).toHaveLength(0);
  });

  it("uses the ledger's matched Bilt charge flag without hiding unrelated Bilt charges", () => {
    const purchases = [
      row({ merchant: "Bilt", amount: "-2180", is_duplicate_bilt_housing_charge: true }),
      row({ merchant: "Payment - Bilt Housing", amount: "2180" }),
      row({ merchant: "Bilt Card - HOUSING Withdrawal WITHDRAWAL", amount: "-2180" }),
      row({ merchant: "Internet", amount: "-49.99" }),
      row({ merchant: "Utilities", amount: "-144.61" }),
    ].map((item) => ({ ...item, budget_category_id: "housing", budget_category_name: "Housing" }));
    expect(groupBudgetCashFlowTransactions(purchases, "outflow")[0].total).toBeCloseTo(2374.60);
    expect(budgetCashFlowAmounts(row({ merchant: "Bilt", amount: "-2180" })).expenses).toBe(2180);
  });

  it("nets dining charges, refunds and both directions of categorized Zelle transfers", () => {
    const transactions = [row(), row({ id: "2", type: "transfer", merchant: "Zelle reimbursement", amount: "60" }),
      row({ id: "3", type: "transfer", merchant: "Zelle dinner", amount: "-30" }), row({ id: "4", amount: "10" })];
    expect(transactions.reduce((sum, item) => sum + budgetCashFlowAmounts(item).expenses, 0)).toBe(80);
    const groups = groupBudgetCashFlowTransactions(transactions, "outflow");
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ name: "Dining", total: 80 });
    expect(groups[0].transactions).toHaveLength(4);
  });

  it("keeps balanced categories visible in the transaction breakdown", () => {
    const groups = groupBudgetCashFlowTransactions([row(), row({ id: "2", type: "transfer", amount: "120" })], "outflow");
    expect(groups[0].total).toBe(0);
    expect(groups[0].transactions).toHaveLength(2);
  });

  it("excludes unassigned, ignored, inactive and card-payment spending", () => {
    for (const transaction of [row({ budget_category_id: null }), row({ ignored_from_budget: true }),
      row({ type: "credit_card_payment" }), row({ category: "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT" }),
      row({ budget_category_id: "inactive" })]) {
      expect(budgetCashFlowAmounts(transaction, new Set(["dining"]))).toEqual({ income: 0, expenses: 0 });
    }
  });

  it("counts positive classified income even when an old budget link remains", () => {
    expect(budgetCashFlowAmounts(row({ type: "income", budget_category_id: null, amount: "4000", ignored_from_budget: true }))).toEqual({ income: 4000, expenses: 0 });
    expect(budgetCashFlowAmounts(row({ type: "income", amount: "4000" }))).toEqual({ income: 4000, expenses: 0 });
    for (const transaction of [row({ type: "transfer", budget_category_id: null, amount: "4000" }),
      row({ type: "income", budget_category_id: null, amount: "-4000" })]) {
      expect(budgetCashFlowAmounts(transaction).income).toBe(0);
    }
  });

  it("includes pending assigned expenses and allows net reimbursements below zero", () => {
    expect(budgetCashFlowAmounts(row({ status: "pending" })).expenses).toBe(120);
    expect(budgetCashFlowAmounts(row({ type: "transfer", amount: "150" })).expenses).toBe(-150);
  });
});
