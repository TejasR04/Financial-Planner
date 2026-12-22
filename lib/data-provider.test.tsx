import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { DataProvider, RouteContent, useCashflowSeries, useLedgerWindow } from "./data-provider";
import { api, setDemoMode } from "./api-client";

const route = vi.hoisted(() => ({ current: "/settings", demo: true }));
vi.mock("next/navigation", () => ({ usePathname: () => route.current }));
vi.mock("@/lib/auth-context", () => ({ useAuth: () => ({ status: "authenticated", isDemo: route.demo }) }));

function CurrentView() {
  const ledger = useLedgerWindow();
  return <p>{route.current} {ledger ? "ledger" : "account data"}</p>;
}
function Shell() {
  return <DataProvider><span>Navigation</span><RouteContent><CurrentView /></RouteContent></DataProvider>;
}

afterEach(() => { route.demo = true; route.current = "/settings"; cleanup(); setDemoMode(false); vi.restoreAllMocks(); });

it("keeps navigation available and loads route-specific data only when needed", async () => {
  setDemoMode(true);
  const ledger = vi.spyOn(api.transactions, "listAll");
  const portfolio = vi.spyOn(api.investments, "dashboard");
  const scenarios = vi.spyOn(api.scenarios, "list");
  const projections = vi.spyOn(api.simulations, "netWorth");
  const { rerender } = render(<Shell />);
  expect(screen.getByText("Navigation")).toBeVisible();
  expect(await screen.findByText("/settings account data")).toBeVisible();
  expect(portfolio).not.toHaveBeenCalled();
  expect(ledger).not.toHaveBeenCalled();
  expect(scenarios).not.toHaveBeenCalled();
  expect(projections).not.toHaveBeenCalled();

  route.current = "/investments";
  rerender(<Shell />);
  expect(await screen.findByText("/investments account data")).toBeVisible();
  expect(portfolio).toHaveBeenCalledTimes(1);
  expect(ledger).not.toHaveBeenCalled();

  route.current = "/";
  rerender(<Shell />);
  expect(await screen.findByText("/ ledger")).toBeVisible();
  expect(ledger).toHaveBeenCalledTimes(1);
  expect(projections).toHaveBeenCalledTimes(1);
  expect(scenarios).not.toHaveBeenCalled();
});

it("shows signed-in activity and allocation while accounts and insights are stalled", async () => {
  route.current = "/";
  route.demo = false;
  setDemoMode(true);
  const summary = await api.activity.summary();
  const read = vi.spyOn(api.activity, "overview").mockResolvedValue({
    summary, transactions: [], active_category_ids: [],
  });
  const ledger = vi.spyOn(api.transactions, "listAll");
  vi.spyOn(api.accounts, "list").mockImplementation(() => new Promise(() => {}));
  vi.spyOn(api.insights, "list").mockImplementation(() => new Promise(() => {}));
  render(<DataProvider>
    <RouteContent panel="activity"><CurrentView /></RouteContent>
    <RouteContent panel="allocation">Allocation ready</RouteContent>
    <RouteContent panel="insights">Insights ready</RouteContent>
  </DataProvider>);
  expect(await screen.findByText("/ ledger")).toBeVisible();
  expect(await screen.findByText("Allocation ready")).toBeVisible();
  expect(screen.queryByText("Insights ready")).toBeNull();
  expect(read).toHaveBeenCalledTimes(1);
  expect(ledger).not.toHaveBeenCalled();
});

it("starts the overview chart independently of the ledger", async () => {
  route.current = "/";
  setDemoMode(true);
  let release!: () => void;
  vi.spyOn(api.transactions, "listAll").mockImplementationOnce(() => new Promise(resolve => {
    release = () => resolve([]);
  }));
  render(<DataProvider><RouteContent allowOverview>
    <span>History</span><RouteContent><CurrentView /></RouteContent>
  </RouteContent></DataProvider>);
  expect(screen.getByText("History")).toBeVisible();
  expect(screen.queryByText("/ ledger")).toBeNull();
  release();
  expect(await screen.findByText("/ ledger")).toBeVisible();
});

it("keeps previous page data out of a failed navigation and retries in place", async () => {
  setDemoMode(true);
  const { rerender } = render(<Shell />);
  await screen.findByText("/settings account data");
  vi.spyOn(api.accounts, "list").mockRejectedValueOnce(new Error("offline"));
  route.current = "/";
  rerender(<Shell />);
  const retry = await screen.findByRole("button", { name: "Retry loading this page" });
  expect(screen.queryByText("/ account data")).toBeNull();
  expect(screen.getByText("Navigation")).toBeVisible();
  fireEvent.click(retry);
  expect(await screen.findByText("/ ledger")).toBeVisible();
});

it.each(["ledger", "categories"])("does not render zero months after a failed %s request", async source => {
  route.current = "/";
  setDemoMode(true);
  if (source === "ledger") vi.spyOn(api.transactions, "listAll").mockRejectedValueOnce(new Error("offline"));
  else vi.spyOn(api.budgets, "categories").mockRejectedValueOnce(new Error("offline"));
  function Chart() {
    return <p>Available months {useCashflowSeries().length}</p>;
  }
  render(<DataProvider><RouteContent><Chart /></RouteContent></DataProvider>);
  expect(await screen.findByText("Available months 0")).toBeVisible();
});
