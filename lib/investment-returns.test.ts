import { describe, expect, it } from "vitest";
import type { AccountActivity, InvestmentEvent } from "./api-client";
import { investmentReturn } from "./investment-returns";

const points = [{ date: "2026-01-01", value: 5000 }, { date: "2026-01-02", value: 9750 }];
const deposit: InvestmentEvent = { day: points[1].date, amount: "-5000", kind: "cash", subtype: "deposit",
  symbol: null, quantity: null, fees: null, price: null, currency: "USD" };
const account: AccountActivity = { account_id: "demo", first_balance: points[0].date, last_balance: "2026-01-05",
  observed_from: points[0].date, as_of: "2026-01-05", events: [deposit] };

describe("investment returns", () => {
  it("separates a $5000 deposit from a 5% loss and ignores trades and dividends as flows", () => {
    const result = investmentReturn(points, [{ ...account, events: [deposit,
      { ...deposit, kind: "buy", subtype: "buy", amount: "5000" },
      { ...deposit, subtype: "dividend", amount: "-5" },
      { ...deposit, day: points[0].date }] }]);
    expect(result?.percent).toBeCloseTo(-5);
    expect(result?.gain).toBe(-250);
    expect(result?.net).toBe(5000);
  });

  it("reports a loss on a covered no-activity day and withholds it for a missing sync", () => {
    const dates = [{ date: "2026-12-21", value: 4085.45 }, { date: "2026-12-22", value: 4061.80 }];
    const quiet = { ...account, events: [], observed_from: dates[0].date, as_of: dates[1].date, last_balance: dates[1].date };
    const result = investmentReturn(dates, [quiet]);
    expect(result?.percent).toBeCloseTo(-0.58);
    expect(result?.net).toBe(0);
    expect(result?.gain).toBe(-23.65);
    expect(investmentReturn(dates, [{ ...quiet, as_of: null }])).toBeNull();
  });

  it("chains returns and removes withdrawals", () => {
    const result = investmentReturn([...points, { date: "2026-01-03", value: 9725 }], [{
      ...account, events: [deposit, { ...deposit, day: "2026-01-03", amount: "1000", subtype: "withdrawal" }],
    }]);
    expect(result?.percent).toBeCloseTo(4.5);
    expect(result?.net).toBe(4000);
  });

  it("weights a mid-interval contribution when a day is missing", () => {
    expect(investmentReturn([points[0], { date: "2026-01-03", value: 10750 }], [account])?.percent).toBeCloseTo(10);
  });

  it("declines ambiguous transfers, stale accounts and missing history", () => {
    expect(investmentReturn(points, [{ ...account, events: [{ ...deposit, subtype: "transfer" }] }])).toBeNull();
    expect(investmentReturn(points, [account, { ...account, as_of: null }])).toBeNull();
    expect(investmentReturn(points, [{ ...account, first_balance: points[1].date }])).toBeNull();
  });
});
