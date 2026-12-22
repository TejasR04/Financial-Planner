import type { AccountActivity, InvestmentEvent } from "./api-client";

type Point = { date: string; value: number };

// Plaid signs cash credits negative. A combined purchase/contribution may
// instead be positive. Ordinary trades move cash inside the account.
export function externalFlow(event: InvestmentEvent): number | null {
  const { kind, subtype, amount, currency } = event;
  if (currency !== "USD") return null;
  if (["deposit", "withdrawal", "contribution"].includes(subtype)) {
    if (amount == null || !Number.isFinite(Number(amount))) return null;
    const cents = Math.round(Number(amount) * 100);
    if (subtype === "contribution") return Math.abs(cents);
    if ((subtype === "deposit" && cents > 0) || (subtype === "withdrawal" && cents < 0)) return null;
    return -cents;
  }
  if (["transfer", "adjustment", "distribution", "send", "pending credit", "pending debit"].includes(subtype)) return null;
  if (["buy", "sell", "fee"].includes(kind)) return 0;
  if (/dividend|interest|capital gain|tax|fee|return of principal/.test(subtype)) return 0;
  return null;
}

// Chain observed intervals. With gaps, weight each end-of-day flow by the
// remaining fraction of that interval (Modified Dietz). Never treat the
// opening day's deposits as new money already absent from the first balance.
export function investmentReturn(points: Point[], accounts: AccountActivity[]) {
  const start = points[0], end = points.at(-1);
  if (!start || !end || start.date >= end.date || !accounts.length) return null;
  const flows = new Map<string, number>();
  for (const account of accounts) {
    if (!account.observed_from || account.observed_from > start.date ||
        !account.as_of || account.as_of < end.date ||
        !account.first_balance || account.first_balance > start.date ||
        !account.last_balance || account.last_balance < end.date) return null;
    for (const event of account.events) {
      if (event.day <= start.date || event.day > end.date) continue;
      const flow = externalFlow(event);
      if (flow === null) return null;
      if (flow) flows.set(event.day, (flows.get(event.day) ?? 0) + flow);
    }
  }
  const ordered = [...flows].sort(([a], [b]) => a.localeCompare(b));
  let index = 0, net = 0, factor = 1;
  for (let i = 1; i < points.length; i++) {
    const before = points[i - 1], after = points[i];
    const opening = Math.round(before.value * 100);
    const elapsed = Date.parse(after.date) - Date.parse(before.date);
    if (elapsed <= 0 || opening <= 0) return null;
    let invested = opening, flow = 0;
    while (index < ordered.length && ordered[index][0] <= after.date) {
      const [day, cents] = ordered[index++];
      flow += cents;
      invested += cents * (Date.parse(after.date) - Date.parse(day)) / elapsed;
    }
    const gain = Math.round(after.value * 100) - opening - flow;
    if (invested <= 0 || gain < -invested) return null;
    factor *= 1 + gain / invested;
    net += flow;
  }
  if (!Number.isFinite(factor)) return null;
  return { percent: (factor - 1) * 100, net: net / 100,
    gain: (Math.round(end.value * 100) - Math.round(start.value * 100) - net) / 100 };
}
