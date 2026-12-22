import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import InsightsPage from "./page";
import { setAmountsHidden } from "@/lib/visibility";

const mocks = vi.hoisted(() => ({
  health: vi.fn(),
  recommendations: vi.fn(),
  insights: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock("@/lib/api-client", () => ({
  api: {
    financialHealth: { recalculate: mocks.health },
    recommendations: { generate: mocks.recommendations },
    insights: { generate: mocks.insights },
  },
  ApiError: class ApiError extends Error {},
}));
vi.mock("@/lib/data-provider", () => ({
  useDataRefresh: () => mocks.refresh,
  useFinancialHealthData: () => ({ overall: 72, liquidity: 73, diversification: 74, debtRatio: 75, savingsDiscipline: 76 }),
  useRecommendationsData: () => [],
}));
vi.mock("@/components/meri-chat-context", () => ({ useMeriChat: () => ({ popupOpen: true }) }));
vi.mock("@/components/rule-based-insights", () => ({ RuleBasedInsights: () => <p>Existing rule checks</p> }));

afterEach(() => { cleanup(); setAmountsHidden(false); });

it("identifies a failed rerun without removing the financial health or rule checks", async () => {
  mocks.health.mockRejectedValue(new Error("offline"));
  mocks.recommendations.mockResolvedValue([]);
  mocks.insights.mockResolvedValue([]);

  render(<InsightsPage />);
  fireEvent.click(screen.getByRole("button", { name: "Refresh rule-based analysis" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Financial health · Request failed");
  expect(screen.getByText("72")).toBeInTheDocument();
  expect(screen.getByText("Existing rule checks")).toBeInTheDocument();
  expect(mocks.recommendations).toHaveBeenCalledOnce();
  expect(mocks.insights).toHaveBeenCalledOnce();
  expect(mocks.refresh).toHaveBeenCalledOnce();
});


it("masks the composite and component health scores in privacy mode", () => {
  setAmountsHidden(true);
  render(<InsightsPage />);
  expect(screen.queryByText("72")).not.toBeInTheDocument();
  expect(screen.queryByText("73")).not.toBeInTheDocument();
  expect(screen.getByText("Financial health")).toBeInTheDocument();
});
