import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { NetWorthHistoryChart, rangeStart } from "@/components/charts/net-worth-history-chart";
import { HistoryExplorer, balanceChange, closestDate } from "@/components/charts/history-explorer";

const mocks = vi.hoisted(() => ({ netWorthHistory: vi.fn() }));
vi.mock("@/components/ask-meri-button", () => ({ AskMeriButton: () => null }));
vi.mock("@/lib/api-client", () => ({ api: { accounts: mocks } }));
vi.mock("@/lib/data-provider", () => ({ useDataGeneration: () => 0, useLedgerWindow: () => null, useNetWorthSeries: () => [], useKpis: () => [] }));

afterEach(() => { cleanup(); vi.clearAllMocks(); });

it("keeps observed dates, switches metrics and reports debt as positive amounts owed", async () => {
  mocks.netWorthHistory.mockResolvedValue([
    { date: "2026-09-26", assets: "1200", liabilities: "200", net: "1000" },
    { date: "2026-09-28", assets: "1300", liabilities: "150", net: "1150" },
  ]);
  render(<NetWorthHistoryChart />);
  const chart = await screen.findByRole("slider");
  expect(chart).toHaveAttribute("aria-valuemax", "1");
  expect(chart).toHaveAttribute("aria-valuetext", "Sep 28, 2026 $1,150.00");
  fireEvent.keyDown(chart, { key: "ArrowLeft" });
  expect(chart).toHaveAttribute("aria-valuetext", "Sep 26, 2026 $1,000.00");
  fireEvent.click(screen.getByRole("button", { name: /Total assets/ }));
  expect(screen.getByRole("slider")).toHaveAttribute("aria-valuetext", "Sep 28, 2026 $1,300.00");
  fireEvent.click(screen.getByRole("button", { name: /Liabilities/ }));
  expect(screen.getByRole("slider")).toHaveAttribute("aria-valuetext", "Sep 28, 2026 $150.00");
  expect(screen.getByText(/-\$50.00 \(-25.00%\)/)).toBeInTheDocument();
  expect(mocks.netWorthHistory).toHaveBeenCalledOnce();
});

it("dates the first observation and waits for a second day before drawing a line", async () => {
  mocks.netWorthHistory.mockResolvedValue([{ date: "2026-09-28", assets: "1200", liabilities: "200", net: "1000" }]);
  render(<NetWorthHistoryChart />);
  expect(await screen.findByText(/Recorded Sep 28, 2026/)).toBeInTheDocument();
  expect(screen.queryByRole("slider")).not.toBeInTheDocument();
});

it("clamps month ends and uses calendar YTD", () => {
  expect(rangeStart("2024-03-31", "1M")).toBe("2024-02-29");
  expect(rangeStart("2024-02-29", "1Y")).toBe("2023-02-28");
  expect(rangeStart("2026-12-21", "YTD")).toBe("2026-01-01");
  expect(closestDate([1,2,20], 8)).toBe(1);
  expect(balanceChange(0, 10)).toEqual({ delta: 10, percent: null });
  expect(balanceChange(-100, -80)).toEqual({ delta: 20, percent: null });
});

it("extends a selection backward, clears it and allows exact date selection", () => {
  render(<HistoryExplorer label="Portfolio" points={[
    { date: "2026-01-01", value: 100 }, { date: "2026-01-10", value: 120 }, { date: "2026-01-20", value: 150 },
  ]} />);
  const plot = screen.getByRole("slider");
  fireEvent.keyDown(plot, { key: "ArrowLeft", shiftKey: true });
  expect(screen.getByText(/\+\$30.00 \(\+25.00%\)/)).toBeInTheDocument();
  fireEvent.keyDown(plot, { key: "Escape" });
  expect(screen.getByText(/\+\$50.00/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Dates" }));
  fireEvent.change(screen.getByLabelText("Start"), { target: { value: "2026-01-09" } });
  expect(screen.getByLabelText("Start")).toHaveValue("2026-01-10");
});
