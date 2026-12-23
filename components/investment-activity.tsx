"use client";

import { useEffect, useState } from "react";
import { api, type AccountActivity, type ApiInvestmentDashboard } from "@/lib/api-client";
import { externalFlow, investmentReturn } from "@/lib/investment-returns";
import { useAmountsHidden, useCurrencyFormatter } from "@/lib/visibility";

type Point = { date: string; value: number };

export function useInvestmentActivity(generation: number) {
  const [result, setResult] = useState<{ generation: number; rows: AccountActivity[] | null }>();
  useEffect(() => {
    let active = true;
    api.investments.activity().then(
      rows => { if (active) setResult({ generation, rows }); },
      () => { if (active) setResult({ generation, rows: null }); },
    );
    return () => { active = false; };
  }, [generation]);
  return result?.generation === generation ? result.rows : undefined;
}

function unavailableReason(accounts: ApiInvestmentDashboard["accounts"], scope: AccountActivity[], from: string, to: string) {
  for (const account of accounts) {
    const row = scope.find(r => r.account_id === account.id);
    const prefix = accounts.length > 1 ? account.name + " · " : "";
    if (row?.source === "manual") return prefix + "Manual balance edits can include deposits or withdrawals. A return can’t be verified.";
    if (!row?.as_of || !row.observed_from) return prefix + "Investment activity hasn’t synced. Try Sync. Some institutions only share balances.";
    if (row.as_of < to) return prefix + "Investment activity is only available through " + row.as_of + ". Sync or select an earlier end date.";
    if (row.observed_from > from) return prefix + "Investment activity starts on " + row.observed_from + ". Select a later start date.";
    if (!row.first_balance || !row.last_balance || row.first_balance > from || row.last_balance < to)
      return prefix + "This account lacks balances for the full range. Select a shorter period.";
    const unclear = row.events.find(e => e.day > from && e.day <= to && externalFlow(e) === null);
    if (unclear) return prefix + "A transaction on " + unclear.day + " could be a deposit or withdrawal. Its effect on returns is unclear.";
  }
  return "A return needs a positive starting balance and two distinct dates.";
}

export function InvestmentActivity({ rows, accounts, symbol, points, from, to }: {
  rows: AccountActivity[] | null | undefined;
  accounts: ApiInvestmentDashboard["accounts"];
  symbol?: string;
  points: Point[];
  from: string;
  to: string;
}) {
  const money = useCurrencyFormatter();
  const hidden = useAmountsHidden();
  if (hidden || !accounts.length) return null;
  if (!rows) return <p className="mt-4 text-sm text-muted-foreground">
    {rows === null ? "Investment activity unavailable. Sync to retry." : "Loading investment activity…"}
  </p>;
  const names = new Map(accounts.map(a => [a.id, a.name]));
  const scope = rows.filter(r => names.has(r.account_id));
  const period = points.filter(p => p.date >= from && p.date <= to);
  const result = symbol || scope.length !== accounts.length ? null : investmentReturn(period, scope);
  const events = scope.flatMap(r => r.events.filter(e =>
    (from === to ? e.day === to : e.day > from && e.day <= to) &&
    (!symbol || e.symbol?.toUpperCase() === symbol.toUpperCase())
  ).map(e => ({ ...e, account: names.get(r.account_id) }))).sort((a,b) => b.day.localeCompare(a.day));
  const metric = (label: string, value: string, positive?: boolean) => <div className="min-w-0">
    <dt className="text-xs text-muted-foreground">{label}</dt>
    <dd className={"mt-1 break-all text-sm font-medium tabular-nums sm:text-lg " +
      (positive == null ? "" : positive ? "text-positive" : "text-destructive")}>{value}</dd>
  </div>;
  return <div className="mt-4 border-t pt-4">
    {result ? <>
      <dl className="grid grid-cols-3 gap-3">
        {metric("Est. return", (result.percent > 0 ? "+" : "") + result.percent.toFixed(2) + "%", result.percent >= 0)}
        {metric("Net deposits", money(result.net, { sign: true }))}
        {metric("Investment gain/loss", money(result.gain, { sign: true }), result.gain >= 0)}
      </dl>
      <p className="mt-2 text-xs text-muted-foreground">Based on recorded cash flows after the opening balance.
        Assumes end-of-day deposits and withdrawals. Gaps use weighted cash flows.</p>
    </> : !symbol && from && from !== to && <p className="text-xs text-muted-foreground">
      Return unavailable. {unavailableReason(accounts, scope, from, to)}
    </p>}
    <details className="mt-3 text-sm" key={from + to + symbol}>
      <summary className="cursor-pointer py-2 font-medium">Investment activity {events.length || scope.every(r => r.as_of && r.as_of >= to && r.observed_from && r.observed_from <= from) ? "(" + events.length + ")" : "· incomplete"}</summary>
      {!events.length && <p className="text-xs text-muted-foreground">No recorded activity for this selection.</p>}
      <ul className="max-h-72 divide-y overflow-auto">
        {events.map((e, i) => {
          const flow = externalFlow(e);
          const amount = e.amount == null || e.currency !== "USD" ? "—" :
            flow ? money(flow / 100, { sign: true }) : money(Math.abs(Number(e.amount)));
          return <li key={i} className="flex items-center justify-between gap-2 py-2">
            <div className="min-w-0 break-words">
              <span className="capitalize">{e.subtype || e.kind}</span>{e.symbol && " · " + e.symbol}
              <p className="text-xs text-muted-foreground">{e.day} · {e.account}</p>
            </div>
            <span className="tabular-nums">{amount}</span>
          </li>;
        })}
      </ul>
    </details>
  </div>;
}
