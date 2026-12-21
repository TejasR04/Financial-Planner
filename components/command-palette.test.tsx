import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useState } from "react";
import { HIDDEN_AMOUNT, setAmountsHidden } from "@/lib/visibility";
import { CommandPalette } from "./command-palette";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  refresh: vi.fn(),
  accounts: [],
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/components/theme-provider", () => ({ useTheme: () => ({ theme: "light", toggle: vi.fn() }) }));
vi.mock("@/lib/data-provider", () => ({
  useAccountsData: () => mocks.accounts,
  useDataRefresh: () => mocks.refresh,
}));
vi.mock("@/lib/api-client", () => ({ api: { transactions: { list: mocks.list } } }));
vi.mock("@/components/transaction-edit-dialog", () => ({
  TransactionEditDialog: ({ transaction, onNext }: { transaction: { id: string }; onNext: () => void }) => (
    <div role="dialog" aria-label={transaction.id}><button onClick={onNext}>Next transaction</button></div>
  ),
}));

afterEach(() => {
  cleanup();
  window.sessionStorage.clear();
});

it("opens a server search result by keyboard and continues through matching merchant transactions", async () => {
  mocks.list.mockResolvedValue({ data: [
    { id: "first", merchant: "Blue Bottle", posted_at: "2026-12-07", amount: "-8" },
    { id: "second", merchant: "Blue Bottle", posted_at: "2026-12-05", amount: "-5" },
  ] });
  function PaletteHarness() {
    const [open, setOpen] = useState(true);
    return <CommandPalette open={open} onOpenChange={setOpen} />;
  }
  render(<PaletteHarness />);
  const search = screen.getByRole("textbox", { name: "Search commands and merchants" });
  fireEvent.change(search, { target: { value: "blue" } });
  expect(await screen.findAllByRole("button", { name: /Blue Bottle/ })).toHaveLength(2);
  expect(mocks.list).toHaveBeenCalledWith({ search: "blue", limit: 40 }, expect.any(AbortSignal));
  fireEvent.keyDown(search, { key: "Enter" });
  expect(screen.getByRole("dialog", { name: "first" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Next transaction" }));
  expect(screen.getByRole("dialog", { name: "second" })).toBeInTheDocument();
});

it("masks merchant amounts in visible search results and accessible names", async () => {
  setAmountsHidden(true);
  mocks.list.mockResolvedValue({ data: [
    { id: "purchase", merchant: "Blue Bottle", posted_at: "2026-12-07", amount: "-1234567.89" },
  ] });
  render(<CommandPalette open onOpenChange={vi.fn()} />);
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "blue" } });
  const result = await screen.findByRole("button", { name: /Blue Bottle/ });
  expect(result).toHaveTextContent(HIDDEN_AMOUNT);
  expect(result).not.toHaveAccessibleName(/1,234,567/);
  expect(screen.getByRole("dialog")).not.toHaveTextContent(/1,234,567/);
});
