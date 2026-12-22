import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import TransactionsPage from "@/app/(app)/transactions/page";

const mocks = vi.hoisted(() => ({ list: vi.fn(), get: vi.fn(), categories: vi.fn(), refresh: vi.fn(), accounts: [], updateBudgetCategory: vi.fn(), updateClassification: vi.fn(), markReviewed: vi.fn() }));
vi.mock("@/lib/data-provider", () => ({ useAccountsData: () => mocks.accounts, useDataRefresh: () => mocks.refresh, useDataGeneration: () => 0 }));
vi.mock("@/lib/api-client", () => ({ ApiError: class extends Error {}, api: { transactions: mocks, budgets: mocks } }));
vi.mock("@/components/transaction-entry-dialog", () => ({ TransactionEntryDialog: () => null }));
vi.mock("@/components/transaction-edit-dialog", () => ({ TransactionEditDialog: ({ transaction }: { transaction: { merchant: string } }) => <div role="dialog">{transaction.merchant}</div> }));

afterEach(cleanup);

beforeEach(() => {
  vi.clearAllMocks();
  window.history.replaceState({}, "", "/transactions");
  window.sessionStorage.clear();
});

describe("transaction ledger", () => {
  it("marks partial selection and supports keyboard select-all without opening a transaction", async () => {
    const user = userEvent.setup();
    mocks.categories.mockResolvedValue([]);
    const data = ["one", "two"].map(id => ({
      id, account_id: "a", merchant: "Cafe", amount: "-10", posted_at: "2026-09-01", type: "expense", status: "cleared",
    }));
    mocks.list.mockResolvedValue({ data, total: 2, totals: { income: "0", spending: "20", net_cash_flow: "-20" } });
    render(<TransactionsPage />);
    const first = await screen.findByRole("checkbox", { name: "Select Cafe one" });
    const all = screen.getByRole("checkbox", { name: /Select all transactions/ });
    await user.click(first.closest("label")!);
    expect(all).toBePartiallyChecked();
    all.focus();
    await user.keyboard(" ");
    expect(all).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Select Cafe two" })).toBeChecked();
    await user.keyboard(" ");
    expect(first).not.toBeChecked();
    expect(all).not.toBePartiallyChecked();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens a directly linked transaction even when the ledger list fails", async () => {
    window.history.replaceState({}, "", "/transactions?transaction_id=linked");
    mocks.categories.mockResolvedValue([]);
    mocks.list.mockRejectedValue(new Error("Ledger unavailable"));
    mocks.get.mockResolvedValue({ id: "linked", merchant: "Linked merchant" });

    render(<TransactionsPage />);

    expect(await screen.findByRole("dialog")).toHaveTextContent("Linked merchant");
    expect(mocks.get).toHaveBeenCalledExactlyOnceWith("linked", expect.any(AbortSignal));
    expect(await screen.findByText("Couldn't load transactions.")).toBeInTheDocument();
  });

  it("uses totals for all matches and preserves exclusions when assigning a category", async () => {
    mocks.categories.mockResolvedValue([{ id: "food", name: "Food", active: true }]);
    mocks.list.mockResolvedValue({ data: [{ id: "one", account_id: "a", merchant: "Cafe", amount: "-10", posted_at: "2026-09-01", type: "expense", status: "cleared", budget_category_id: null, budget_category_name: null, ignored_from_budget: true }], total: 51, totals: { income: "25", spending: "500", net_cash_flow: "-475" } });
    mocks.updateBudgetCategory.mockResolvedValue({});
    render(<TransactionsPage />);
    await waitFor(() => expect(screen.getByText("$500.00")).toBeInTheDocument());
    const now = new Date();
    const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    expect(mocks.list).toHaveBeenCalledWith(expect.objectContaining({ since: `${month}-01`, until: `${month}-${new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate()}` }), expect.any(AbortSignal));
    expect(screen.queryByText("Net movement")).not.toBeInTheDocument();
    expect(screen.getByText("Net cash flow")).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Category for Cafe" })).not.toBeInTheDocument();
    expect(screen.getByText("Excluded from budget")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Edit category for Cafe" }));
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Category for Cafe" }), "food");
    await userEvent.click(screen.getByRole("button", { name: "Only this transaction" }));
    await waitFor(() => expect(mocks.updateBudgetCategory).toHaveBeenCalledWith("one", "food"));
    expect(mocks.list).toHaveBeenCalledWith(expect.objectContaining({ includeTotals: true }), expect.any(AbortSignal));
    await userEvent.click(screen.getByRole("button", { name: "Previous month" }));
    const previous = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    await waitFor(() => expect(mocks.list).toHaveBeenLastCalledWith(expect.objectContaining({ since: `${previous.getFullYear()}-${String(previous.getMonth() + 1).padStart(2, "0")}-01`, offset: 0 }), expect.any(AbortSignal)));
  });

  it("reclassifies a mistaken income transaction before assigning an expense category", async () => {
    mocks.categories.mockResolvedValue([{ id: "food", name: "Food", active: true }]);
    mocks.list.mockResolvedValue({ data: [{ id: "income-row", account_id: "a", merchant: "Cafe refund", amount: "10", posted_at: "2026-09-01", type: "income", status: "cleared", budget_category_id: null, budget_category_name: null, ignored_from_budget: false }], total: 1, totals: { income: "10", spending: "0", net_cash_flow: "10" } });
    mocks.updateClassification.mockResolvedValue({});
    mocks.updateBudgetCategory.mockResolvedValue({});

    render(<TransactionsPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Edit category for Cafe refund" }));
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Category for Cafe refund" }), "food");
    await userEvent.click(screen.getByRole("button", { name: "Only this transaction" }));

    await waitFor(() => expect(mocks.updateBudgetCategory).toHaveBeenCalledWith("income-row", "food"));
    expect(mocks.updateClassification).toHaveBeenCalledWith("income-row", "expense");
    expect(mocks.updateClassification.mock.invocationCallOrder.at(-1)).toBeLessThan(mocks.updateBudgetCategory.mock.invocationCallOrder.at(-1)!);
  });
});
