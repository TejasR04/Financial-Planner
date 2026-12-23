import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import AccountsPage from "@/app/(app)/accounts/page";
import type { Account, Institution } from "@/lib/data";
import { setAmountsHidden } from "@/lib/visibility";

const mocks = vi.hoisted(() => ({ institutionId: null as string | null, replace: vi.fn(), linkedAccounts: [] as Account[] }));
const baseAccount = { mask: "1234", status: "manual", updated: "Today" } as const;
const accounts: Account[] = [
  { ...baseAccount, id: "cash", name: "Checking", type: "Depository", balance: 1000, institutionId: "bank" },
  { ...baseAccount, id: "card", name: "Credit card", type: "Credit", balance: -250, institutionId: "bank" },
  { ...baseAccount, id: "loan", name: "Auto loan", type: "Loan", balance: 100 },
];
const institutions: Institution[] = [
  { id: "bank", name: "Example Bank", provider: "plaid", status: "healthy", lastSyncedAt: null, accountCount: 2 },
];

vi.mock("@/lib/auth-context", () => ({ useAuth: () => ({ isDemo: false }) }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: mocks.replace }),
  useSearchParams: () => new URLSearchParams(mocks.institutionId ? { institution: mocks.institutionId } : {}),
}));
vi.mock("@/lib/data-provider", () => ({
  useAccountsData: () => mocks.linkedAccounts.length ? mocks.linkedAccounts : accounts,
  useInstitutionsData: () => institutions,
  useDataRefresh: () => vi.fn(),
}));
vi.mock("@/components/manual-account-dialog", () => ({ ManualAccountDialog: () => null }));
vi.mock("@/components/financial-details-dialog", () => ({
  FinancialDetailsDialog: ({ account }: { account: Account | null }) =>
    account && <div role="dialog">{account.name} details</div>,
}));
vi.mock("@/components/debt-plan-dialog", () => ({
  DebtPlanDialog: ({ accounts }: { accounts: Account[] }) =>
    <div role="dialog">{accounts.map((account) => account.id).join(",")}</div>,
}));
vi.mock("@/components/plaid-link-button", () => ({ PlaidLinkButton: () => null }));

afterEach(() => {
  cleanup();
  institutions[0].status = "healthy";
  setAmountsHidden(false);
  mocks.institutionId = null;
  mocks.replace.mockClear();
  mocks.linkedAccounts = [];
});

it("explains partial balances separately from a failed sync", () => {
  mocks.institutionId = "bank";
  institutions[0].status = "partial";
  render(<AccountsPage />);
  expect(screen.getByText("Partial sync")).toBeVisible();
  expect(screen.getByText(/Check individual update dates/)).toBeVisible();
  expect(screen.queryByText("Sync failed")).toBeNull();
});

it("matches the API's absolute liabilities and signed net worth", () => {
  render(<AccountsPage />);
  expect(screen.getByText("Total assets").nextElementSibling).toHaveTextContent("$1,000.00");
  expect(screen.getByText("Total liabilities").nextElementSibling).toHaveTextContent("$350.00");
  expect(screen.getByText("Net worth").nextElementSibling).toHaveTextContent("$850.00");
});

it("scopes totals to the selected institution and hides balance details in privacy mode", async () => {
  mocks.institutionId = "bank";
  render(<AccountsPage />);
  expect(screen.getByRole("button", { name: /Example Bank/ })).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByText("Total liabilities").nextElementSibling).toHaveTextContent("$250.00");
  expect(screen.getByText("Net worth").nextElementSibling).toHaveTextContent("$750.00");
  expect(screen.queryByText("Auto loan")).toBeNull();
  await userEvent.click(screen.getAllByRole("button", { name: "Account details for Credit card" })[0]);
  expect(screen.getByRole("dialog")).toHaveTextContent("Credit card details");

  act(() => setAmountsHidden(true));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByText("$250.00")).toBeNull();
  expect(screen.queryByRole("button", { name: "Plan payoff" })).toBeNull();
  for (const button of screen.getAllByRole("button", { name: "Account details for Credit card" })) {
    expect(button).toBeDisabled();
  }
  await userEvent.click(screen.getByRole("button", { name: "Show all accounts" }));
  expect(mocks.replace).toHaveBeenCalledWith("/accounts");
});

it("groups linked credit balances as assets and offers payoff only for amounts owed", async () => {
  const linked = { ...baseAccount, institutionId: "bank", status: "connected" } as const;
  mocks.linkedAccounts = [
    { ...linked, id: "overpaid", name: "Overpaid card", type: "Credit", balance: 75 },
    { ...linked, id: "refund", name: "Loan refund", type: "Loan", balance: 25 },
    { ...linked, id: "paid", name: "Paid loan", type: "Loan", balance: 0 },
  ];
  const { rerender } = render(<AccountsPage />);
  const assets = screen.getByRole("heading", { name: "Assets" }).closest("section");
  expect(assets).toHaveTextContent("Overpaid card");
  expect(assets).toHaveTextContent("Loan refund");
  expect(screen.getByRole("heading", { name: "Liabilities" }).closest("section")).toHaveTextContent("Paid loan");
  expect(screen.getByText("Total assets").nextElementSibling).toHaveTextContent("$100.00");
  expect(screen.getByText("Total liabilities").nextElementSibling).toHaveTextContent("$0.00");
  expect(screen.queryByRole("button", { name: "Plan payoff" })).toBeNull();

  mocks.linkedAccounts = [...mocks.linkedAccounts, accounts[1]];
  rerender(<AccountsPage />);
  expect(screen.getByText("Total liabilities").nextElementSibling).toHaveTextContent("$250.00");
  await userEvent.click(screen.getByRole("button", { name: "Plan payoff" }));
  expect(screen.getByRole("dialog")).toHaveTextContent(/^card$/);
});
