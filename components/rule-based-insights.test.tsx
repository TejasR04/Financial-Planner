import { expect, it } from "vitest";
import { insightPeriodHref } from "./rule-based-insights";

it("links only checks with a recognized supporting month span", () => {
  expect(insightPeriodHref("2 completed months (Jan 2024 to Feb 2024)"))
    .toBe("/transactions?since=2024-01-01&until=2024-02-29&cash_flow_only=true");
  expect(insightPeriodHref("Savings / 1 completed month (Feb 2025 to Feb 2025)"))
    .toBe("/transactions?since=2025-02-01&until=2025-02-28&cash_flow_only=true");
  expect(insightPeriodHref("1 completed month (Mar 2025 to Feb 2025)")).toBeUndefined();
  expect(insightPeriodHref("Insufficient transaction history")).toBeUndefined();
});
