const financialCalendar = new Intl.DateTimeFormat("en-US", {
  timeZone: process.env.NEXT_PUBLIC_FINANCIAL_TIMEZONE || "America/New_York",
  year: "numeric", month: "numeric", day: "numeric",
});

// Reconstruct a calendar date for existing month arithmetic, independent of device timezone.
export function financialToday(now = new Date()) {
  const parts = financialCalendar.formatToParts(now);
  const field = (type: string) => Number(parts.find(p => p.type === type)?.value);
  return new Date(field("year"), field("month") - 1, field("day"), 12);
}

function localDateParts(date: Date) {
  return {
    year: date.getFullYear(),
    month: String(date.getMonth() + 1).padStart(2, "0"),
    day: String(date.getDate()).padStart(2, "0"),
  };
}

export function localDateKey(date = financialToday()) {
  const { year, month, day } = localDateParts(date);
  return `${year}-${month}-${day}`;
}

export function localMonthKey(date = financialToday()) {
  const { year, month } = localDateParts(date);
  return `${year}-${month}`;
}

export function monthRange(date = financialToday()) {
  return [localDateKey(new Date(date.getFullYear(), date.getMonth(), 1)),
    localDateKey(new Date(date.getFullYear(), date.getMonth() + 1, 0))];
}
