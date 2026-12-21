import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { Topbar } from "./topbar";
import { confirmVisibleExport, HIDDEN_AMOUNT, useCurrencyFormatter } from "@/lib/visibility";
import { formatCurrency } from "@/lib/data";

const { refresh, sync, toggle, toggleDemo } = vi.hoisted(() => ({
  refresh: vi.fn(), sync: vi.fn(), toggle: vi.fn(), toggleDemo: vi.fn(),
}));

vi.mock("next/navigation", () => ({ usePathname: () => "/transactions" }));
vi.mock("@/lib/data-provider", () => ({ useDataRefresh: () => refresh, useInstitutionsData: () => [] }));
vi.mock("@/lib/plaid-sync", () => ({ requestDataRefresh: sync }));
vi.mock("@/lib/auth-context", () => ({ useAuth: () => ({ isDemo: false, toggleDemo }) }));
vi.mock("./theme-provider", () => ({ useTheme: () => ({ theme: "light", toggle }) }));
vi.mock("./plaid-link-button", () => ({ PlaidLinkButton: () => <button>Link account</button> }));

afterEach(() => {
  cleanup();
  window.sessionStorage.clear();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

function Balance() {
  const display = useCurrencyFormatter();
  return <output aria-label={`Balance ${display(-1234567.89)}`}>{display(-1234567.89)}</output>;
}

function toolbar() {
  return <Topbar collapsed={false} onToggleSidebar={vi.fn()} onOpenNavigation={vi.fn()} onOpenCommand={vi.fn()} />;
}

it("keeps balances and their accessible labels private across remounts and confirms an unmasked export", async () => {
  const user = userEvent.setup();
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  const original = render(<>{toolbar()}<Balance /></>);
  expect(screen.getByText("-$1,234,567.89")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Hide amounts" }));
  expect(screen.queryByLabelText(/1,234/)).toBeNull();
  expect(screen.getByText(HIDDEN_AMOUNT)).toBeInTheDocument();
  expect(formatCurrency(-1234567.89)).toBe("-$1,234,567.89");
  original.unmount();
  render(<>{toolbar()}<Balance /></>);
  expect(screen.getByLabelText(`Balance ${HIDDEN_AMOUNT}`)).toBeInTheDocument();
  expect(confirmVisibleExport()).toBe(false);
  confirm.mockReturnValue(true);
  expect(confirmVisibleExport()).toBe(true);
  await user.click(screen.getByRole("button", { name: "Show amounts" }));
  expect(screen.getByText("-$1,234,567.89")).toBeInTheDocument();
  expect(confirmVisibleExport()).toBe(true);
  expect(confirm).toHaveBeenCalledTimes(2);
});

it("separates institution and price failures while refreshing successful results once", async () => {
  const user = userEvent.setup();
  sync.mockResolvedValue({
    institutions: [{ institution_name: "North Bank", error: "Reconnect" }],
    market: { errors: { ABC: "Quote unavailable" } },
  });
  render(toolbar());
  await user.click(screen.getByRole("button", { name: "Sync all financial data" }));
  const status = within(await screen.findByRole("status"));
  expect(status.getByText("Institutions")).toBeInTheDocument();
  expect(status.getByText("North Bank: Reconnect")).toBeInTheDocument();
  expect(status.getByText("Ticker prices")).toBeInTheDocument();
  expect(status.getByText("ABC: Quote unavailable")).toBeInTheDocument();
  expect(refresh).toHaveBeenCalledTimes(1);
  await user.click(status.getByRole("button", { name: "Dismiss sync result" }));
  expect(screen.queryByRole("status")).toBeNull();
});

it("retains theme, link and demo controls in the actions dialog", async () => {
  const user = userEvent.setup();
  render(toolbar());
  await user.click(screen.getByRole("button", { name: "More actions" }));
  const dialog = within(screen.getByRole("dialog", { name: "More actions" }));
  expect(dialog.getByRole("button", { name: "Link account" })).toBeInTheDocument();
  await user.click(dialog.getByRole("button", { name: "Toggle theme" }));
  expect(toggle).toHaveBeenCalledOnce();
  await user.click(dialog.getByRole("button", { name: "Demo mode" }));
  expect(toggleDemo).toHaveBeenCalledOnce();
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("keeps private sync errors masked until amounts are shown", async () => {
  const user = userEvent.setup();
  sync.mockResolvedValue({
    institutions: [{ institution_name: "North Bank", error: "Invalid amount $123.45" }],
    market: { errors: { ABC: "Unexpected quote $99.99" } },
  });
  render(toolbar());
  await user.click(screen.getByRole("button", { name: "Hide amounts" }));
  await user.click(screen.getByRole("button", { name: "Sync all financial data" }));
  const status = await screen.findByRole("status");
  expect(status).toHaveTextContent("Some updates need attention");
  expect(status).not.toHaveTextContent(/\$/);
  await user.click(screen.getByRole("button", { name: "Show amounts" }));
  expect(status).toHaveTextContent("$123.45");
  expect(status).toHaveTextContent("$99.99");
});
