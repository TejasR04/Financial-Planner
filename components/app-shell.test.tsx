import { cleanup, render, screen, within, waitFor, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { AppShell } from "@/components/app-shell";

vi.mock("next/navigation", () => ({ usePathname: () => "/" }));
vi.mock("@/lib/data-provider", () => ({ useDataError: () => null, useDataGeneration: () => 0, useUserAccount: () => null }));
vi.mock("@/lib/review-queue", () => ({ useReviewQueue: () => ({ rows: [{ id: "one" }] }) }));
vi.mock("@/lib/auth-context", () => ({ useAuth: () => ({ logout: vi.fn() }) }));
vi.mock("@/components/theme-provider", () => ({ ThemeProvider: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("@/components/command-palette", () => ({ CommandPalette: ({ open }: { open: boolean }) => open ? <div role="dialog" aria-label="Search Meridian" aria-modal="true" /> : null }));
vi.mock("@/components/meri-chat-context", () => ({ MeriChatProvider: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("@/components/meri-chat-dock", () => ({ MeriChatDock: () => null }));
vi.mock("@/components/topbar", () => ({ Topbar: ({ onOpenNavigation }: { onOpenNavigation: () => void }) => <button onClick={onOpenNavigation}>Open navigation</button> }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("opens navigation, traps focus, and closes on Escape, outside click, or navigation", async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  const user = userEvent.setup();
  render(<AppShell><p>Page content</p></AppShell>);
  const trigger = screen.getByRole("button", { name: "Open navigation" });
  await user.click(trigger);
  const dialog = screen.getByRole("dialog", { name: "Navigation" });
  expect(within(dialog).getByRole("link", { name: "Transactions" })).toHaveAccessibleDescription("1 awaiting review");
  const close = within(dialog).getByRole("button", { name: "Close navigation" });
  await waitFor(() => expect(close).toHaveFocus());
  await user.tab({ shift: true });
  expect(within(dialog).getByRole("button", { name: "Sign out" })).toHaveFocus();
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(trigger).toHaveFocus();
  await user.click(trigger);
  fireEvent.mouseDown(screen.getByRole("dialog").parentElement!);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  await user.click(trigger);
  await user.click(within(screen.getByRole("dialog")).getByRole("link", { name: "Overview" }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

it("keeps an editor open when the command shortcut is pressed", () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  const view = render(<AppShell><div role="dialog" aria-modal="true"><input defaultValue="Unsaved merchant" /></div></AppShell>);
  fireEvent.keyDown(screen.getByRole("textbox"), { key: "k", ctrlKey: true });
  expect(screen.queryByLabelText("Search Meridian")).toBeNull();
  view.rerender(<AppShell>Overview</AppShell>);
  fireEvent.keyDown(window, { key: "k", ctrlKey: true });
  expect(screen.getByLabelText("Search Meridian")).toBeInTheDocument();
  fireEvent.keyDown(window, { key: "k", ctrlKey: true });
  expect(screen.queryByLabelText("Search Meridian")).toBeNull();
});
