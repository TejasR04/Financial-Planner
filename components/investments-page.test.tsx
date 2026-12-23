import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { InvestmentActivity } from "@/components/investment-activity";
import InvestmentsPage from "@/app/(app)/investments/page";
import type { ApiInvestmentDashboard, ApiInvestmentHoldingHistory } from "@/lib/api-client";
import { localDateKey } from "@/lib/local-date";
import { setAmountsHidden } from "@/lib/visibility";

const mocks = vi.hoisted(() => ({
  activity: vi.fn(), dashboard: vi.fn(), generation: vi.fn(), holdingHistory: vi.fn(), accountHistory: vi.fn(), retry: vi.fn(),
}));
vi.mock("@/lib/api-client", () => ({ ApiError: class extends Error {}, api: { investments: mocks } }));
vi.mock("@/lib/data-provider", () => ({
  useDataGeneration: mocks.generation,
  useInvestmentDashboard: mocks.dashboard,
}));
vi.mock("@/components/charts/history-explorer", () => ({
  HistoryExplorer: ({ points, changeLabel }: { points: { date: string; value: number }[]; changeLabel: string }) => (
    <div data-testid="investment-chart-data" data-dates={points.map((point) => point.date).join("|")}
      data-values={points.map((point) => point.value).join("|")} data-change-label={changeLabel} />
  ),
}));

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 8, 28, 12));
  mocks.generation.mockReturnValue(0);
  mocks.activity.mockResolvedValue([]);
});

afterEach(() => {
  cleanup();
  setAmountsHidden(false);
  vi.useRealTimers();
});

function setDashboard(data: Partial<ApiInvestmentDashboard>) {
  mocks.dashboard.mockReturnValue({ loading: false, error: null, retry: mocks.retry, dashboard: {
    total_value: "0", total_holdings_value: "0", total_cost_basis: "0", total_gain_loss: null,
    account_count: 0, holding_count: 0, accounts: [], holdings: [], allocation: [], history: [],
    ...data,
  } });
}

function holding(data: Partial<ApiInvestmentDashboard["holdings"][number]> = {}) {
  return {
    account_id: "one", account_name: "Brokerage", symbol: "VOO", quantity: "10", cost_basis: null,
    market_value: "1400", gain_loss: null, asset_class: "equity", as_of: "2026-09-26", last_price: null,
    price_as_of: null, ...data,
  };
}

function dateDaysAgo(days: number) {
  const date = new Date();
  date.setDate(date.getDate() - days);
  return localDateKey(date);
}

it("shows cash without fabricated gains and explains the holdings and account balances", () => {
  setDashboard({
    total_value: "11000", total_holdings_value: "10000", excluded_gain_loss_value: "10000", account_count: 1, holding_count: 1,
    holdings: [holding({ symbol: "SPAXX", quantity: "10000", market_value: "10000", asset_class: "cash" })],
  });
  render(<InvestmentsPage />);
  const row = screen.getByText("SPAXX").closest("tr")!;
  expect(row).toHaveTextContent("Basis —");
  expect(row).toHaveTextContent("Gain / loss —");
  expect(row).not.toHaveTextContent("+$10,000.00");
  expect(screen.getByText("Investment account balances")).toBeInTheDocument();
  expect(screen.getByText("Reported holdings value")).toBeInTheDocument();
  expect(screen.getByText(/cash or positions with unknown cost basis is excluded/)).toBeInTheDocument();
  expect(screen.getByText(/balance[s]? and reported holdings describe the same portfolio/i)).toBeInTheDocument();
});

it("charts a symbol in the selected account and returns to the total view", async () => {
  setDashboard({
    total_value: "3000", total_holdings_value: "3000", account_count: 2, holding_count: 2,
    history: [{ date: "2026-09-24", value: "2700" }, { date: "2026-09-25", value: "3000" }],
    holdings: [holding(), holding({ account_id: "two", account_name: "Retirement" })],
  });
  mocks.holdingHistory.mockResolvedValue({
    account_id: "two", symbol: "VOO", last_price: "158.50", price_as_of: "2026-09-25",
    history: [{ date: "2026-09-24", value: "1000" }, { date: "2026-09-25", value: "1100" }],
  });
  render(<InvestmentsPage />);
  fireEvent.click(screen.getByRole("button", { name: "View VOO in Retirement chart" }));
  expect(mocks.holdingHistory).toHaveBeenCalledWith("two", "VOO");
  expect(screen.getByRole("heading", { name: "VOO value" })).toBeInTheDocument();
  const chart = await screen.findByTestId("investment-chart-data");
  expect(chart).toHaveAttribute("data-values", "1000|1100");
  expect(chart).toHaveAttribute("data-change-label", "Position value change");
  expect(screen.getByText("Price as of Sep 25, 2026")).toBeInTheDocument();
  expect(screen.getByText("$158.50")).toBeInTheDocument();
  expect(screen.getByText(/Current position value/).nextElementSibling).toHaveTextContent("$1,400.00");
  expect(screen.getByText(/Current position value/)).toHaveTextContent("Sep 26, 2026");
  fireEvent.click(screen.getByRole("button", { name: "Back to total" }));
  expect(screen.getByRole("heading", { name: "Investment account balances" })).toBeInTheDocument();
  expect(screen.getByTestId("investment-chart-data")).toHaveAttribute("data-values", "2700|3000");
});

it("uses calendar ranges and reports a 1D gap using the last two actual records", () => {
  const dates = [dateDaysAgo(370), dateDaysAgo(200), dateDaysAgo(40), dateDaysAgo(20), dateDaysAgo(3), dateDaysAgo(0)];
  setDashboard({
    total_value: "1400", account_count: 1,
    history: dates.map((date, index) => ({ date, value: String(800 + index * 100) })).reverse(),
  });
  render(<InvestmentsPage />);
  expect(screen.getByTestId("investment-chart-data")).toHaveAttribute("data-dates", dates.slice(1).join("|"));
  expect(screen.queryByText("Latest asset price")).not.toBeInTheDocument();
  const ranges = screen.getByRole("group", { name: "Investment value history range" });
  const expected = { "1D": dates.slice(-2), "1M": dates.slice(-3), "6M": dates.slice(-4), YTD: dates.slice(1), "All time": dates };
  for (const [range, dates] of Object.entries(expected)) {
    const button = within(ranges).getByRole("button", { name: range });
    fireEvent.click(button);
    expect(button).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("investment-chart-data")).toHaveAttribute("data-dates", dates.join("|"));
    if (range === "1D") expect(screen.getByText("Last two records · Sep 25, 2026 to Sep 28, 2026")).toBeInTheDocument();
  }
});

it("dates a single daily value and handles a pending holding price", async () => {
  let resolveHistory!: (history: ApiInvestmentHoldingHistory) => void;
  setDashboard({ holdings: [holding({ symbol: "XYZ" })] });
  mocks.holdingHistory.mockImplementation(() => new Promise((resolve) => { resolveHistory = resolve; }));

  render(<InvestmentsPage />);
  fireEvent.click(screen.getByRole("button", { name: "View XYZ in Brokerage chart" }));
  expect(screen.getByRole("status")).toHaveTextContent("Loading XYZ history");
  await act(async () => resolveHistory({
    account_id: "one", symbol: "XYZ", last_price: null, price_as_of: null,
    history: [{ date: "2026-09-25", value: "1000" }],
  }));
  expect(screen.getByText("Recorded Sep 25, 2026")).toBeInTheDocument();
  expect(screen.getByText("$1,000.00")).toBeInTheDocument();
  expect(screen.getByText("No price is available for this position.")).toBeInTheDocument();
  expect(screen.queryByTestId("investment-chart-data")).not.toBeInTheDocument();
});

it("preserves the selected range across account history and position chart views", async () => {
  setDashboard({
    accounts: [
      { id: "one", name: "Brokerage", balance: "1000", type: "investment", institution: null, updated_at: null },
      { id: "two", name: "Retirement", balance: "2000", type: "retirement", institution: null, updated_at: "2026-09-26" },
    ],
    holdings: [holding({ account_id: "two", account_name: "Retirement" }), holding({ symbol: "VTI" })],
  });
  mocks.accountHistory.mockResolvedValue({ account_id: "two", history: [{ date: "2026-09-25", value: "1800" }, { date: "2026-09-28", value: "2000" }] });
  mocks.holdingHistory.mockResolvedValue({ account_id: "two", symbol: "VOO", last_price: null, price_as_of: null, history: [] });
  const view = render(<InvestmentsPage />);
  const rows = screen.getByRole("table").querySelectorAll("tbody tr");
  expect(Array.from(rows).map((row) => row.textContent)).toEqual([
    expect.stringContaining("Brokerage"), expect.stringContaining("VTI"), expect.stringContaining("Retirement"), expect.stringContaining("VOO"),
  ]);
  fireEvent.click(screen.getByRole("button", { name: "1D" }));
  const account = screen.getByRole("button", { name: "View Retirement account chart" });
  fireEvent.click(account);
  expect(screen.getByText("Retirement value")).toBeInTheDocument();
  expect(mocks.accountHistory).toHaveBeenCalledWith("two");
  expect(await screen.findByTestId("investment-chart-data")).toHaveAttribute("data-values", "1800|2000");
  expect(screen.queryByText("Latest asset price")).not.toBeInTheDocument();
  expect(screen.getByText(/Current account balance/)).toHaveTextContent("Sep 26, 2026");
  fireEvent.click(account);
  expect(screen.getByRole("heading", { name: "Investment account balances" })).toBeInTheDocument();
  const position = screen.getByRole("button", { name: "View VOO in Retirement chart" });
  fireEvent.click(position);
  await screen.findByText(/No values were recorded in this range/);
  expect(screen.getByRole("button", { name: "1D" })).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(position);
  expect(screen.getByRole("heading", { name: "Investment account balances" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "1D" })).toHaveAttribute("aria-pressed", "true");
  view.unmount();
  render(<InvestmentsPage />);
  expect(screen.getByRole("button", { name: "YTD" })).toHaveAttribute("aria-pressed", "true");
});

it("retries a failed position history without losing the selection", async () => {
  setDashboard({ holdings: [holding()] });
  mocks.holdingHistory.mockRejectedValueOnce(new Error("Failed")).mockResolvedValueOnce({
    account_id: "one", symbol: "VOO", last_price: null, price_as_of: null,
    history: [{ date: "2026-09-25", value: "1300" }, { date: "2026-09-26", value: "1400" }],
  });
  render(<InvestmentsPage />);
  fireEvent.click(screen.getByRole("button", { name: "View VOO in Brokerage chart" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load this investment history.");
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByTestId("investment-chart-data")).toHaveAttribute("data-values", "1300|1400");
  expect(screen.getByRole("heading", { name: "VOO value" })).toBeInTheDocument();
  expect(mocks.holdingHistory).toHaveBeenCalledTimes(2);
});

it("highlights and filters holdings by class without changing portfolio weights or cost basis", () => {
  setDashboard({
    total_holdings_value: "2000", total_cost_basis: "1200", total_gain_loss: "200", gain_loss_holding_count: 1, holding_count: 2,
    allocation: [{ asset_class: "equity", market_value: "1400", weight: "0.7" }, { asset_class: "cash", market_value: "600", weight: "0.3" }],
    holdings: [holding({ cost_basis: "1200", gain_loss: "200" }), holding({ symbol: "SPAXX", market_value: "600", asset_class: "cash" })],
  });
  render(<InvestmentsPage />);
  const equities = screen.getByRole("button", { name: /Equities/ });
  const equityRow = screen.getByText("VOO").closest("tr")!;
  const cashRow = screen.getByText("SPAXX").closest("tr")!;
  fireEvent.mouseEnter(equities);
  const details = screen.getByRole("group", { name: "Asset class details" });
  expect(details).toHaveTextContent("$1,200.00");
  expect(details).toHaveTextContent("+$200.00 (+16.7%)");
  expect(equityRow).toHaveClass("bg-accent");
  expect(cashRow).not.toHaveClass("bg-accent");
  fireEvent.click(equities);
  expect(screen.getByRole("status")).toHaveTextContent("1 of 2 positions");
  expect(screen.queryByText("SPAXX")).not.toBeInTheDocument();
  expect(equityRow).toHaveTextContent("70.0%");
  expect(screen.getByText("Known cost basis").nextElementSibling).toHaveTextContent("$1,200.00");
  expect(screen.getByText("Unrealized gain / loss").nextElementSibling).toHaveTextContent("+$200.00");
  fireEvent.click(screen.getByRole("button", { name: "Clear Equities filter" }));
  expect(screen.getByText("SPAXX")).toBeInTheDocument();
});

it("hides monetary values, quantities, and weights with the shared display preference", () => {
  setDashboard({
    total_value: "1500", total_holdings_value: "1400", total_cost_basis: "1200", total_gain_loss: "200", holding_count: 1,
    allocation: [{ asset_class: "equity", market_value: "1400", weight: "1" }],
    holdings: [holding({ cost_basis: "1200", gain_loss: "200" })],
  });
  const { container } = render(<InvestmentsPage />);
  expect(container).toHaveTextContent("$1,500.00");
  act(() => setAmountsHidden(true));
  expect(container).not.toHaveTextContent(/\$\d/);
  expect(container).not.toHaveTextContent("100.0%");
  expect(container).not.toHaveTextContent("Qty 10");
});

it("combines identical account symbols in the headline and avoids a misleading unit quote", async () => {
  setDashboard({
    holdings: [
      holding({ symbol: "UNKNOWN", market_value: "40", last_price: "4" }),
      holding({ symbol: "unknown", market_value: "60", last_price: "6" }),
      holding({ account_id: "two", symbol: "UNKNOWN", market_value: "10" }),
    ],
  });
  mocks.holdingHistory.mockResolvedValue({
    account_id: "one", symbol: "UNKNOWN", last_price: null, price_as_of: null,
    history: [{ date: "2026-09-24", value: "80" }, { date: "2026-09-25", value: "100" }],
  });
  render(<InvestmentsPage />);
  expect(screen.getByText(/History covers currently active accounts only/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "View unknown in Brokerage chart" }));
  expect(await screen.findByTestId("investment-chart-data")).toHaveAttribute("data-values", "80|100");
  expect(screen.getByText(/Combined value of 2 positions/).nextElementSibling).toHaveTextContent("$100.00");
  expect(screen.queryByText("Latest asset price")).not.toBeInTheDocument();
});

it("keeps fractional units and sub-cent quotes visible only in unmasked mode", async () => {
  setDashboard({
    holdings: [holding({ quantity: "0.000031", last_price: "0.004" })],
    allocation: [{ asset_class: "unclassified", market_value: "1400", weight: "1" }],
  });
  mocks.holdingHistory.mockResolvedValue({ account_id: "one", symbol: "VOO", history: [] });
  render(<InvestmentsPage />);
  expect(screen.getByText(/The provider did not specify/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "View VOO in Brokerage chart" }));
  await screen.findByText(/No values were recorded/);
  expect(screen.getByText("Qty 0.000031")).toBeInTheDocument();
  expect(screen.getByText("$0.004")).toBeInTheDocument();
  expect(screen.getByText("Price date unavailable")).toBeInTheDocument();
  act(() => setAmountsHidden(true));
  expect(screen.queryByText(/0.000031|0.004/)).not.toBeInTheDocument();
});

it("distinguishes an empty investment day from a missing sync or manual balance", () => {
  const points = [{ date: "2026-12-21", value: 4085.45 }, { date: "2026-12-22", value: 4061.80 }];
  const props = { points, from: points[0].date, to: points[1].date,
    accounts: [{ id: "one", name: "Brokerage", type: "investment" as const, balance: "4061.80",
      institution: null, updated_at: points[1].date }] };
  const synced = { account_id: "one", first_balance: props.from, last_balance: props.to,
    observed_from: props.from, as_of: props.to, events: [] };
  const { rerender } = render(<InvestmentActivity {...props} rows={[synced]} />);
  expect(screen.getByText("-0.58%")).toBeVisible();
  expect(screen.getByText("-$23.65")).toBeVisible();
  expect(screen.getByText("$0.00")).toBeVisible();
  rerender(<InvestmentActivity {...props} rows={[{ ...synced, as_of: null }]} />);
  expect(screen.queryByText("-0.58%")).toBeNull();
  expect(screen.getByText(/Try Sync/)).toBeVisible();
  rerender(<InvestmentActivity {...props} rows={[{ ...synced, source: "manual", observed_from: null }]} />);
  expect(screen.getByText(/Manual balance edits/)).toBeVisible();
});
