import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ProjectionAssumptions } from "@/components/projection-assumptions";

const mocks = vi.hoisted(() => ({
  profile: null as null | Record<string, unknown>,
  retirement: vi.fn(),
  createScenario: vi.fn(),
}));

vi.mock("@/lib/data-provider", () => ({
  useProfileSummary: () => mocks.profile,
  useCurrentRetirementBalance: () => 100000,
  useDataRefresh: () => vi.fn(),
}));

vi.mock("@/lib/api-client", () => ({
  ApiError: class extends Error {},
  api: {
    simulations: { retirement: mocks.retirement },
    scenarios: { create: mocks.createScenario },
  },
}));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  mocks.profile = null;
});

function profile(currentAge: number) {
  mocks.profile = {
    currentAge,
    currentRetirementBalance: 100000,
    netWorthToday: 100000,
    targetRetirementAge: 65,
    expectedReturn: "0.065",
    inflationRate: "0.028",
    defaultWithdrawalRate: 0.04,
    monthlySurplusEstimate: 500,
  };
}

function result(balance: number, years: number) {
  return {
    projected_balance_at_retirement: String(balance),
    monthly_sustainable_withdrawal: String(balance * 0.04 / 12),
    years_to_retirement: years,
  };
}

it("keeps the retirement age slider valid for users age 80 to 93", () => {
  profile(80);
  render(<ProjectionAssumptions dollarDisplay="today" />);

  const slider = screen.getByLabelText<HTMLInputElement>("Target retirement age");
  expect(slider.min).toBe("81");
  expect(slider.max).toBe("94");
  expect(slider.value).toBe("81");
  expect(slider).toBeEnabled();
  expect(screen.getByRole("spinbutton", { name: "Exact retirement age" })).toHaveValue(81);
});

it("explains and disables quick projections when no retirement year remains before age 95", () => {
  profile(94);
  render(<ProjectionAssumptions dollarDisplay="today" />);

  expect(screen.getByText(/use age 95 as the life expectancy/)).toBeInTheDocument();
  expect(screen.getByLabelText("Target retirement age")).toBeDisabled();
  expect(screen.getByRole("button", { name: "Save as scenario" })).toBeDisabled();
  expect(mocks.retirement).not.toHaveBeenCalled();
});

it("requires a birth date for age-based actions", () => {
  render(<ProjectionAssumptions dollarDisplay="today" />);
  expect(screen.getByText(/add your date of birth/i)).toBeVisible();
  expect(screen.getByRole("button", { name: "Run projection" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Save as scenario" })).toBeDisabled();
});

it("keeps the last result tied to its submitted assumptions and converts using its own horizon", async () => {
  profile(60);
  mocks.retirement.mockResolvedValueOnce(result(100000, 5)).mockResolvedValueOnce(result(200000, 6));
  const { rerender } = render(<ProjectionAssumptions dollarDisplay="today" />);
  const age = screen.getByRole("spinbutton", { name: "Exact retirement age" });

  expect(mocks.retirement).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Run projection" }));
  expect(await screen.findByText("$100,000.00", { selector: "p" })).toBeVisible();

  fireEvent.change(age, { target: { value: "66" } });
  expect(screen.getByText("Retirement balance at age 65")).toBeVisible();
  expect(screen.getByText(/showing the last run/i)).toBeVisible();
  rerender(<ProjectionAssumptions dollarDisplay="future" />);
  expect(screen.getByText("$114,806.26", { selector: "p" })).toBeVisible();
  rerender(<ProjectionAssumptions dollarDisplay="today" />);
  expect(screen.getByText("$100,000.00", { selector: "p" })).toBeVisible();
  expect(mocks.retirement).toHaveBeenCalledTimes(1);

  fireEvent.click(screen.getByRole("button", { name: "Run projection" }));
  expect(await screen.findByText("Retirement balance at age 66")).toBeVisible();
  fireEvent.click(screen.getByText("What changed?"));
  expect(screen.getByRole("columnheader", { name: "Previous run" })).toBeVisible();
  expect(screen.getByRole("cell", { name: "$200,000.00" })).toBeVisible();
  expect(mocks.createScenario).not.toHaveBeenCalled();
});

it("ignores older responses when submitting changed assumptions before a run resolves", async () => {
  profile(60);
  let resolveOlder!: (value: ReturnType<typeof result>) => void;
  let resolveNewer!: (value: ReturnType<typeof result>) => void;
  mocks.retirement
    .mockImplementationOnce(() => new Promise((resolve) => { resolveOlder = resolve; }))
    .mockImplementationOnce(() => new Promise((resolve) => { resolveNewer = resolve; }));
  render(<ProjectionAssumptions dollarDisplay="today" />);

  fireEvent.click(screen.getByRole("button", { name: "Run projection" }));
  fireEvent.change(screen.getByRole("spinbutton", { name: "Exact retirement age" }), { target: { value: "67" } });
  fireEvent.click(screen.getByRole("button", { name: "Run projection" }));

  await act(async () => { resolveNewer(result(200000, 7)); });
  await act(async () => { resolveOlder(result(100000, 5)); });

  expect(screen.getByText("Retirement balance at age 67")).toBeVisible();
  expect(screen.queryByText("Retirement balance at age 65")).not.toBeInTheDocument();
  expect(mocks.retirement.mock.calls.map(([input]) => input.retirement_age)).toEqual([65, 67]);
});
