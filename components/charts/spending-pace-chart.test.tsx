import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import type { ApiBudgetSummary } from "@/lib/api-client";
import { SpendingPaceChart } from "./spending-pace-chart";

vi.mock("recharts", () => ({
  ResponsiveContainer: () => null, CartesianGrid: () => null, Line: () => null, LineChart: () => null,
  ReferenceLine: () => null, Tooltip: () => null, XAxis: () => null, YAxis: () => null,
}));
afterEach(cleanup);

it("compares through the latest current day against the average, not last month", () => {
  const summary: ApiBudgetSummary = { month: "2026-09-01", categories: [], uncategorized: { spent: "0", pending: "0", transaction_count: 0 },
    daily_spending: ["100", "150", null], average_daily_spending: ["50", "100", "200"],
    previous_daily_spending: ["1000", "2000", "3000"], average_month_count: 3,
  };
  render(<SpendingPaceChart summary={summary} month="2026-09" budget={0} loading={false} />);
  expect(screen.getByText("$50.00 more")).toBeInTheDocument();
  expect(screen.getByText("than your average through day 2")).toBeInTheDocument();
  expect(screen.getByText("Average (3 completed months) — dashed")).toBeInTheDocument();
});

it("does not substitute zero or last month for missing average history", () => {
  render(<SpendingPaceChart summary={null} month="2026-09" budget={0} loading={false} />);
  expect(screen.getByText("A completed month of history is needed for comparison.")).toBeInTheDocument();
});
const summary: ApiBudgetSummary = {
  month: "2026-02",
  as_of: "2026-02-03",
  average_month_count: 2,
  categories: [],
  uncategorized: { spent: "0", pending: "0", transaction_count: 0 },
  daily_spending: ["25", "40", "75", null],
  average_daily_spending: ["20", "55", "65", "70"],
};

it("compares the latest observed day and switches to day-only amounts for the selected date", async () => {
  render(<SpendingPaceChart month={summary.month} summary={summary} budget={200} loading={false} />);
  const date = screen.getByRole("combobox", { name: "Pin day" });
  expect(date).toHaveValue("3");
  expect(screen.queryByRole("option", { name: "Feb 4, 2026" })).toBeNull();
  expect(screen.getByText("$10.00 more")).toBeInTheDocument();
  expect(screen.getByText("than your average through day 3")).toBeInTheDocument();

  await userEvent.click(screen.getByRole("button", { name: "Day 3 only" }));
  expect(screen.getByText("$25.00 more")).toBeInTheDocument();
  expect(screen.getByText("than your average on day 3")).toBeInTheDocument();

  await userEvent.selectOptions(date, "2");
  expect(screen.getByRole("button", { name: "Day 2 only" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByText("$20.00 less")).toBeInTheDocument();
});

it("shows available dates when there is no historical comparison", () => {
  render(<SpendingPaceChart month={summary.month} summary={{ ...summary, average_daily_spending: [] }} budget={200} loading={false} />);
  expect(screen.getByRole("combobox", { name: "Pin day" })).toHaveValue("3");
  expect(screen.getByText("A completed month of history is needed for comparison.")).toBeInTheDocument();
});
