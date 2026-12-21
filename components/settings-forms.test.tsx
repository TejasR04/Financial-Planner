import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { SettingsForms } from "./settings-forms";

const mocks = vi.hoisted(() => ({
  archived: vi.fn(),
  summary: vi.fn(),
  restore: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/lib/data-provider", () => ({
  useAccountsData: () => [],
  useInstitutionsData: () => [],
  useUserAccount: () => null,
  useDataRefresh: () => mocks.refresh,
}));
vi.mock("@/lib/api-client", () => ({
  api: {
    incomeSources: { list: async () => [] },
    accounts: {
      archived: mocks.archived,
      disconnectedImportedDataSummary: mocks.summary,
      restore: mocks.restore,
    },
  },
  ApiError: class ApiError extends Error {},
}));
vi.mock("./integrations-settings", () => ({ IntegrationsSettings: () => <p>Integration settings</p> }));

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

it("restores an eligible account and reloads both affected counts", async () => {
  window.history.replaceState(null, "", "#archived");
  mocks.archived.mockResolvedValue([{ id: "manual-1", name: "Archived checking", type: "depository", status: "manual", archived_at: "2026-12-01" }]);
  mocks.summary.mockResolvedValueOnce({ account_count: 2, transaction_count: 20 })
    .mockResolvedValueOnce({ account_count: 1, transaction_count: 12 });

  render(<SettingsForms />);
  expect(await screen.findByText("2 accounts")).toBeInTheDocument();
  expect(screen.getByText("20 transactions")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Restore" }));
  expect(await screen.findByText("1 account")).toBeInTheDocument();
  expect(screen.getByText("12 transactions")).toBeInTheDocument();
  expect(mocks.restore).toHaveBeenCalledWith("manual-1");
  expect(screen.queryByText("Archived checking")).not.toBeInTheDocument();

  fireEvent.change(screen.getByLabelText("Settings section"), { target: { value: "integrations" } });
  expect(window.location.hash).toBe("#integrations");
  expect(screen.getByText("Integration settings")).toBeInTheDocument();
});
