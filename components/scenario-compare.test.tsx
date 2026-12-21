import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ScenarioCompare } from "@/components/scenario-compare";
import { scenarioAgePoints } from "@/components/charts/scenario-chart";
import type { Scenario } from "@/lib/data";

const mocks = vi.hoisted(() => ({ duplicate: vi.fn(), refresh: vi.fn() }));
vi.mock("@/lib/api-client", () => ({
  ApiError: class extends Error {},
  api: { scenarios: { duplicate: mocks.duplicate } },
}));
vi.mock("@/lib/data-provider", () => ({ useDataRefresh: () => mocks.refresh }));
vi.mock("@/components/charts/scenario-chart", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/components/charts/scenario-chart")>(),
  ScenarioChart: () => null,
}));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

function scenario(overrides: Partial<Scenario> = {}): Scenario {
  return {
    id: "reference",
    name: "Reference plan",
    description: "",
    netWorthAt65: 150000,
    monthlyIncomeAtLifeExpectancy: 500,
    withdrawalRateCapacity: 500,
    retirementAge: 61,
    monthlyContribution: 500,
    expectedReturn: 0.065,
    inflationRate: 0.1,
    desiredMonthlyIncomeToday: null,
    withdrawalRate: 0.04,
    retirementYear: "2031",
    successRate: 80,
    projectionStatus: "available",
    color: "#3c68c3",
    series: [0.05, 0.1],
    withdrawals: [],
    years: ["2030", "2031"],
    ...overrides,
  };
}

const reference = scenario();
const longer = scenario({
  id: "longer",
  name: "Later plan",
  retirementAge: 62,
  retirementYear: "2032",
  series: [0.05, 0.15, 0.2],
  years: ["2030", "2031", "2032"],
});

it("aligns each calendar-year observation with its chart age and keeps values outside coverage absent", () => {
  expect(scenarioAgePoints([reference, longer], "today")).toEqual([
    { age: 60, values: { reference: 50000, longer: 50000 } },
    { age: 61, values: { reference: 100000, longer: 150000 } },
    { age: 62, values: { longer: 200000 } },
  ]);
});

it("pins one age and compares the same observations across display units", () => {
  const onDuplicated = vi.fn();
  const { rerender } = render(<ScenarioCompare scenarios={[reference, longer]} currentAge={60} dollarDisplay="today" onDuplicated={onDuplicated} />);
  fireEvent.change(screen.getByLabelText("Comparison reference"), { target: { value: "reference" } });
  fireEvent.change(screen.getByLabelText("Pin an age"), { target: { value: "61" } });
  const row = () => within(screen.getByRole("table", { name: /net worth at age 61/i })).getByRole("row", { name: /later plan/i });
  expect(within(row()).getByText("+$50,000.00")).toBeVisible();

  rerender(<ScenarioCompare scenarios={[reference, longer]} currentAge={60} dollarDisplay="future" onDuplicated={onDuplicated} />);
  expect(within(row()).getByText("+$55,000.00")).toBeVisible();
  rerender(<ScenarioCompare scenarios={[reference, longer]} currentAge={60} dollarDisplay="today" onDuplicated={onDuplicated} />);
  expect(within(row()).getByText("+$50,000.00")).toBeVisible();

  fireEvent.change(screen.getByLabelText("Pin an age"), { target: { value: "62" } });
  const table = within(screen.getByRole("table", { name: /net worth at age 62/i }));
  expect(within(table.getByRole("row", { name: /^reference plan/i })).getAllByText("Unavailable")).toHaveLength(2);
  expect(within(table.getByRole("row", { name: /later plan/i })).getByText("$200,000.00")).toBeVisible();

  rerender(<ScenarioCompare scenarios={[longer]} currentAge={60} dollarDisplay="today" onDuplicated={onDuplicated} />);
  expect(screen.getByLabelText("Comparison reference")).toHaveValue("");
  expect(screen.queryByRole("columnheader", { name: /difference from/i })).not.toBeInTheDocument();
});

it("hands off the server-created copy before the source list has refreshed", async () => {
  const copy = { id: "copy", name: "Later plan (copy)" };
  mocks.duplicate.mockResolvedValue(copy);
  const onDuplicated = vi.fn();
  render(<ScenarioCompare scenarios={[reference, longer]} currentAge={60} dollarDisplay="today" onDuplicated={onDuplicated} />);
  fireEvent.change(screen.getByLabelText("Scenario to duplicate"), { target: { value: "longer" } });
  fireEvent.click(screen.getByRole("button", { name: "Duplicate & edit scenario" }));

  await screen.findByRole("button", { name: "Duplicate & edit scenario" });
  expect(mocks.duplicate).toHaveBeenCalledWith("longer");
  expect(onDuplicated).toHaveBeenCalledWith(copy);
  expect(mocks.refresh).toHaveBeenCalledOnce();
});
