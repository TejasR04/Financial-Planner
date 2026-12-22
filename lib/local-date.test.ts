import { describe, expect, it } from "vitest";
import { financialToday, localDateKey, localMonthKey } from "@/lib/local-date";

describe("local date keys", () => {
  it("formats local calendar fields without converting through UTC", () => {
    const localDate = new Date(2026, 0, 2, 23, 59, 59);

    expect(localDateKey(localDate)).toBe("2026-01-02");
    expect(localMonthKey(localDate)).toBe("2026-01");
  });

  it("pads single-digit months and days", () => {
    expect(localDateKey(new Date(2026, 8, 7))).toBe("2026-09-07");
  });
});

it("uses the financial date across a UTC year boundary", () => {
  expect(localDateKey(financialToday(new Date("2027-01-01T00:30:00Z")))).toBe("2026-12-31");
  expect(localDateKey(financialToday(new Date("2027-01-01T05:00:00Z")))).toBe("2027-01-01");
});
