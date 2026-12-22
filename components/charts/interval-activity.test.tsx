import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import type { ApiTransaction } from "@/lib/api-client";
import { IntervalActivity, summarizeInterval } from "./interval-activity";

const state = vi.hoisted(() => ({ listAll: vi.fn() }));
vi.mock("@/lib/api-client", () => ({ api: { transactions: state } }));
vi.mock("@/components/ask-meri-button", () => ({ AskMeriButton: () => null }));
vi.mock("@/lib/data-provider", () => ({
  useLedgerWindow: () => ({
    since: "2026-02-01", historyStart: "2026-02-14", rows: [], activeCategoryIds: new Set(["rent"]),
  }),
}));

function row(posted_at: string, amount: string, changes: Partial<ApiTransaction> = {}) {
  return { posted_at, amount, merchant: "Example", category: "Housing", type: "expense", status: "cleared",
    budget_category_id: "rent", ignored_from_budget: false, ...changes } as ApiTransaction;
}

afterEach(() => { cleanup(); vi.clearAllMocks(); });

it("reconciles the inclusive interval to the same assigned spending as Cash flow", () => {
  const rows = [
    row("2026-02-09", "-100"),
    row("2026-02-10", "2350.10", { type: "income" }),
    row("2026-02-10", "-1100.21", { status: "pending" }),
    row("2026-02-11", "-9", { ignored_from_budget: true }),
    row("2026-02-11", "-8", { budget_category_id: "inactive" }),
    row("2026-02-12", "14.09"),
    row("2026-02-13", "-500"),
  ];
  expect(summarizeInterval(rows, new Set(["rent"]), { since: "2026-02-10", until: "2026-02-12" }))
    .toEqual({ income: 2350.10, spending: 1086.12, net: 1263.98, count: 5 });
});

it("links a single day to the ledger and labels partial history without another fetch", () => {
  render(<IntervalActivity since="2026-02-10" until="2026-02-10" metric="Net worth" closeFocus={vi.fn()} />);
  expect(screen.getByRole("link")).toHaveAttribute("href", "/transactions?since=2026-02-10&until=2026-02-10");
  expect(screen.getByText(/History may be incomplete/)).toBeVisible();
  expect(state.listAll).not.toHaveBeenCalled();
});

it("requests the full range when the selection crosses the loaded window", async () => {
  state.listAll.mockResolvedValueOnce([row("2026-01-31", "-14")]);
  render(<IntervalActivity since="2026-01-31" until="2026-02-15" metric="Net worth" closeFocus={vi.fn()} />);
  expect(await screen.findByText("$14.00")).toBeVisible();
  expect(state.listAll).toHaveBeenCalledWith({ since: "2026-01-31", until: "2026-02-15" }, expect.any(AbortSignal));
});
