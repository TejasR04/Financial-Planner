import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { FinancialDetailsDialog } from "./financial-details-dialog";
import { api } from "@/lib/api-client";

vi.mock("@/lib/data-provider", () => ({ useDataRefresh: () => vi.fn() }));
vi.mock("@/components/ask-meri-button", () => ({ AskMeriButton: () => null }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("selects a merchant from transaction history before saving a future payment rule", async () => {
  vi.spyOn(api.accounts, "liability").mockResolvedValue(null);
  vi.spyOn(api.accounts, "balanceRules").mockResolvedValue([]);
  const search = vi.spyOn(api.transactions, "merchants").mockResolvedValue(["Acme Auto Loan"]);
  const save = vi.spyOn(api.accounts, "createBalanceRule").mockResolvedValue({
    id: "rule", account_id: "loan", mode: "merchant", merchant_pattern: "acme auto loan",
    amount: null, frequency: null, next_run_date: null, active: true, created_at: "2026-09-15",
  });
  const user = userEvent.setup();
  render(<FinancialDetailsDialog account={{ id: "loan", name: "Auto loan", type: "Loan", mask: "", balance: -500, status: "manual", updated: "Today" }} onClose={vi.fn()} />);
  expect(screen.getByRole("textbox", { name: "Search payment merchants" })).toBeVisible();
  const add = screen.getByRole("button", { name: "Add automatic payment" });
  expect(add).toBeDisabled();
  await user.type(screen.getByRole("textbox", { name: "Search payment merchants" }), "A");
  await waitFor(() => expect(search).toHaveBeenCalledWith("A", expect.any(AbortSignal)));
  expect(add).toBeDisabled();
  await user.click(await screen.findByRole("button", { name: "Acme Auto Loan" }));
  expect(screen.getByRole("status")).toHaveTextContent("Selected transaction merchant: Acme Auto Loan");
  expect(add).toBeEnabled();
  await user.click(add);
  await waitFor(() => expect(save).toHaveBeenCalledWith("loan", { mode: "merchant", merchant_pattern: "Acme Auto Loan" }));
  expect(await screen.findByText(/Merchant matches/)).toBeInTheDocument();
});

it("does not let a late debt response populate a different account", async () => {
  let resolveFirst!: (value: Awaited<ReturnType<typeof api.accounts.liability>>) => void;
  vi.spyOn(api.accounts, "liability").mockImplementation((id) => id === "first"
    ? new Promise((resolve) => { resolveFirst = resolve; })
    : Promise.resolve(null));
  vi.spyOn(api.accounts, "balanceRules").mockResolvedValue([]);
  const first = { id: "first", name: "First loan", type: "Loan" as const, mask: "", balance: -1000, status: "manual" as const, updated: "Today" };
  const second = { ...first, id: "second", name: "Second loan" };
  const view = render(<FinancialDetailsDialog account={first} onClose={vi.fn()} />);

  view.rerender(<FinancialDetailsDialog account={second} onClose={vi.fn()} />);
  await waitFor(() => expect(screen.getByRole("button", { name: "Save" })).toBeEnabled());
  resolveFirst({ id: "details", account_id: "first", principal: "1000", interest_rate: "0.05", term_months: 12, minimum_payment: "100", origination_date: null });

  await waitFor(() => expect(screen.getByPlaceholderText("Original principal (optional)")).toHaveValue(null));
  expect(screen.getByText(/Second loan/)).toBeVisible();
});

it("adds a monthly contribution rule to a manual retirement account", async () => {
  const holdings = vi.spyOn(api.accounts, "holdings").mockResolvedValueOnce([]).mockResolvedValue([{
    id: "position", account_id: "retirement", symbol: "VTI", quantity: "12.5",
    cost_basis: "1050", market_value: "1250", asset_class: "equity", as_of: "2026-09-30",
    pricing_mode: "manual", last_price: null,
  }]);
  vi.spyOn(api.accounts, "contributionRules").mockResolvedValue([]);
  const save = vi.spyOn(api.accounts, "createContributionRule").mockResolvedValue({
    id: "contribution-rule",
    account_id: "retirement",
    amount: "250",
    day_of_month: 30,
    next_run_date: "2026-09-30",
    active: true,
    created_at: "2026-09-22T00:00:00Z",
  });
  const user = userEvent.setup();
  render(<FinancialDetailsDialog account={{ id: "retirement", name: "401(k)", type: "Retirement", mask: "", balance: 1000, status: "manual", updated: "Today" }} onClose={vi.fn()} />);

  await user.type(await screen.findByRole("spinbutton", { name: "Contribution amount" }), "250");
  await user.selectOptions(screen.getByRole("combobox", { name: "Contribution day" }), "30");
  await user.click(screen.getByRole("button", { name: "Add recurring contribution" }));

  await waitFor(() => expect(save).toHaveBeenCalledWith("retirement", { amount: "250", day_of_month: 30 }));
  expect(await screen.findByText(/\$250\.00 on the 30th/)).toBeInTheDocument();
  expect(await screen.findByText(/VTI/)).toBeInTheDocument();
  expect(holdings).toHaveBeenCalledTimes(2);
});

it("saves a linked investment account's cash without creating a holding", async () => {
  vi.spyOn(api.accounts, "holdings").mockResolvedValue([]);
  const saveCash = vi.spyOn(api.accounts, "saveReportedCash").mockResolvedValue({
    id: "brokerage", name: "Brokerage", type: "investment", balance: "10000",
    reported_cash_balance: "750.00", reported_cash_is_liquid: true,
    currency: "USD", mask: null, apy: null, status: "connected",
    institution: "Broker", institution_id: "institution", institution_status: "healthy",
    institution_last_synced_at: null, updated_at: null,
  });
  const addHolding = vi.spyOn(api.accounts, "addHolding");
  const user = userEvent.setup();
  render(<FinancialDetailsDialog account={{
    id: "brokerage", name: "Brokerage", type: "Investment", institutionId: "institution",
    mask: "", balance: 10000, status: "connected", updated: "Today",
  }} onClose={vi.fn()} />);
  await user.type(screen.getByRole("spinbutton", { name: "Cash balance" }), "750");
  await user.click(screen.getByRole("checkbox", { name: /Count this cash as a liquid asset/ }));
  await user.click(await screen.findByRole("button", { name: "Save cash balance" }));
  await waitFor(() => expect(saveCash).toHaveBeenCalledWith("brokerage", { balance: "750", is_liquid: true }));
  expect(addHolding).not.toHaveBeenCalled();
});

it("enables ticker pricing for an existing manual holding", async () => {
  const holding = {
    id: "position", account_id: "retirement", symbol: "VTI", quantity: "10",
    cost_basis: "2000", market_value: "2500", asset_class: "equity" as const,
    as_of: "2026-09-25", pricing_mode: "manual" as const, last_price: null,
  };
  vi.spyOn(api.accounts, "holdings").mockResolvedValue([holding]);
  vi.spyOn(api.accounts, "contributionRules").mockResolvedValue([]);
  const update = vi.spyOn(api.accounts, "updateHolding").mockResolvedValue({ ...holding, pricing_mode: "automatic" });
  const user = userEvent.setup();
  render(<FinancialDetailsDialog account={{
    id: "retirement", name: "401(k)", type: "Retirement", mask: "", balance: 2500,
    status: "manual", updated: "Today",
  }} onClose={vi.fn()} />);

  const autoUpdate = await screen.findByRole("checkbox", { name: "Update VTI from ticker during sync" });
  expect(autoUpdate).not.toBeChecked();
  await user.click(autoUpdate);
  await waitFor(() => expect(update).toHaveBeenCalledWith("position", { pricing_mode: "automatic" }));
  await waitFor(() => expect(autoUpdate).toBeChecked());
});

it("retries unavailable payment rules without losing the draft", async () => {
  vi.spyOn(api.accounts, "liability").mockResolvedValue(null);
  vi.spyOn(api.transactions, "merchants").mockResolvedValue([]);
  const load = vi.spyOn(api.accounts, "balanceRules").mockRejectedValueOnce(new Error("Offline")).mockResolvedValueOnce([{
    id: "payment", account_id: "loan", mode: "scheduled", amount: "20", frequency: "once",
    merchant_pattern: null, next_run_date: null, active: false, created_at: "2026-09-15",
  }]);
  const user = userEvent.setup();
  render(<FinancialDetailsDialog account={{
    id: "loan", name: "Personal loan", type: "Loan", balance: -1000,
    mask: "-", status: "manual", updated: "Today",
  }} onClose={vi.fn()} />);

  expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t load saved rules.");
  expect(screen.queryByText("No rules set up yet.")).toBeNull();
  await user.selectOptions(screen.getByRole("combobox", { name: "Payment rule type" }), "scheduled");
  await user.type(screen.getByRole("spinbutton", { name: "Payment amount" }), "42");
  await user.click(screen.getByRole("button", { name: "Retry loading rules" }));

  expect(await screen.findByText("One time · $20.00 · Inactive")).toBeVisible();
  expect(screen.getByRole("spinbutton", { name: "Payment amount" })).toHaveValue(42);
  expect(load).toHaveBeenCalledTimes(2);
});

it("distinguishes a linked quote without a date from manual pricing", async () => {
  vi.spyOn(api.accounts, "holdings").mockResolvedValue([{
    id: "position", account_id: "brokerage", symbol: "FUND", quantity: "0.000031",
    market_value: "0", cost_basis: null, price_as_of: null, asset_class: "unclassified",
    as_of: "2026-09-30", last_price: "0.004", pricing_mode: "manual",
  }]);
  render(<FinancialDetailsDialog account={{
    id: "brokerage", name: "Brokerage", type: "Investment", institutionId: "institution",
    mask: "", balance: 10000, status: "connected", updated: "Today",
  }} onClose={vi.fn()} />);
  expect(await screen.findByText("Institution price $0.004 (date unavailable)")).toBeVisible();
  expect(screen.getByText(/Cost basis unavailable/)).toBeVisible();
  expect(screen.queryByText(/Manual pricing/)).not.toBeInTheDocument();
});
