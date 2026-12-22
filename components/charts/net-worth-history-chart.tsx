"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { api, type ApiNetWorthHistoryPoint } from "@/lib/api-client";
import { useDataGeneration, useNetWorthSeries, useKpis } from "@/lib/data-provider";
import { useAmountsHidden, useCurrencyFormatter } from "@/lib/visibility";
import { localDateKey } from "@/lib/local-date";
import { IntervalActivity } from "./interval-activity";
import { HistoryExplorer } from "./history-explorer";

const ranges = ["1M", "3M", "6M", "YTD", "1Y", "All"] as const;
type Range = typeof ranges[number];
const labels = { net: "Net worth", assets: "Total assets", liabilities: "Liabilities", liquid_assets: "Liquid assets" };

export function rangeStart(end: string, range: Range) {
  if (range === "All") return "";
  if (range === "YTD") return end.slice(0, 4) + "-01-01";
  const d = new Date(end + "T00:00:00Z");
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - (range === "1Y" ? 12 : parseInt(range)));
  const monthEnd = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0));
  d.setUTCDate(Math.min(day, monthEnd.getUTCDate()));
  return d.toISOString().slice(0, 10);
}

function Sparkline({ data }: { data: { date: string; value: number }[] }) {
  if (data.length < 2) return null;
  const values = data.map(row => row.value);
  const min = Math.min(...values), spread = Math.max(...values) - min;
  const first = Date.parse(data[0].date), span = Date.parse(data.at(-1)!.date) - first;
  if (!span) return null;
  return <svg aria-hidden viewBox="0 0 100 32" className="hidden w-24 shrink-0 xl:block">
    <polyline fill="none" stroke="currentColor" strokeWidth="1.5" points={data.map(p =>
      ((Date.parse(p.date) - first) * 100 / span) + "," + (spread ? 30 - 28 * (p.value - min) / spread : 16)
    ).join(" ")} />
  </svg>;
}

export function NetWorthHistoryChart() {
  const generation = useDataGeneration();
  const current = useNetWorthSeries()[0];
  const liquid = useKpis().find(k => k.id === "liquid");
  const currency = useCurrencyFormatter();
  const hidden = useAmountsHidden();
  const [history, setHistory] = useState<ApiNetWorthHistoryPoint[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [range, setRange] = useState<Range>("6M");
  const [metric, setMetric] = useState<keyof typeof labels>("net");

  useEffect(() => {
    let cancelled = false;
    api.accounts.netWorthHistory()
      .then(rows => {
        if (cancelled) return;
        setHistory([...rows].sort((a, b) => a.date.localeCompare(b.date)));
        setError(false);
      })
      .catch(() => { if (!cancelled) setError(true); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [generation, retry]);

  const observed = (key: keyof typeof labels) => key === "liquid_assets"
    ? history.filter(row => row.liquid_assets != null) : history;
  const dates = observed(metric);
  const last = dates.at(-1);
  const start = history.length ? rangeStart(history.at(-1)!.date, range) : "";
  const series = (key: keyof typeof labels) => observed(key).filter(row => row.date >= start).map(row => ({
    date: row.date, value: key === "liabilities" ? Math.abs(Number(row[key])) : Number(row[key]),
  }));
  const points = series(metric);
  const balance = (key: keyof typeof labels, compact = false) => {
    const latest = observed(key).at(-1);
    const recorded = latest?.[key];
    const live = key === "liquid_assets" ? liquid?.raw : current?.[key];
    const value = key === "liquid_assets" && latest?.date === localDateKey() && recorded != null
      ? Number(recorded) : live ?? (recorded == null ? null : Number(recorded));
    return value == null ? "—" : currency(key === "liabilities" ? Math.abs(value) : value, { compact });
  };
  const [whole, cents] = balance(metric).split(".");
  return <>
    <div className="mb-2 flex flex-wrap items-start justify-between gap-3">
      <div>
        <button className="text-sm font-medium text-muted-foreground hover:text-primary" onClick={() => setMetric("net")}>
          {metric === "net" ? "Net worth" : "Net worth / " + labels[metric] + " · Reset"}
        </button>
        <h2 className="mt-1 break-all text-[clamp(2rem,4.4vw,3.75rem)] leading-tight font-medium tracking-[-0.045em] tabular-nums">
          {whole}{cents && <span className="text-[.67em] text-muted-foreground">.{cents}</span>}
        </h2>
        {last && last.date !== localDateKey() && <p className="mt-1 text-xs text-muted-foreground">
          {current ? "Current balance" : "Recorded balance"} · History through {last.date}
        </p>}
      </div>
      <div className="flex flex-wrap items-center gap-1" role="group" aria-label="History range">
        {ranges.map(r => <button key={r} className="rounded-md px-2.5 py-2 text-xs font-medium hover:bg-muted aria-pressed:bg-primary/10 aria-pressed:text-primary"
          aria-pressed={range === r} onClick={() => setRange(r)}>{r}</button>)}
      </div>
    </div>
    {error && <p role="alert" className="py-3 text-sm">Couldn’t load net worth history. <button className="text-primary underline" onClick={() => setRetry(n => n + 1)}>Retry</button></p>}
    {loading ? <p role="status" className="grid h-56 place-items-center">Loading net worth history.</p>
      : points.length >= 2 ? <HistoryExplorer key={metric + range} label={labels[metric]} points={points}
        renderSelection={(from, to, closeFocus) => <IntervalActivity closeFocus={closeFocus} key={from.date + to.date}
          since={from.date} until={to.date} metric={labels[metric]} />} />
      : !error && <div className="grid h-48 place-content-center text-center text-sm text-muted-foreground">
        {last ? <>Recorded {new Date(last.date + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}.
          {dates.length > 1 ? <button onClick={() => setRange("All")} className="text-primary">Show all recorded dates</button> : " A second recorded day is needed to show change."}</> : metric === "liquid_assets" ? "No liquid asset balances recorded yet." : "No recorded net worth yet."}
      </div>}
    <div className="my-6 grid grid-cols-3 divide-x border-y py-4">
      {(["assets", "liabilities", "liquid_assets"] as const).map(key => <button key={key} aria-pressed={metric === key}
        className="flex min-w-0 items-center justify-between gap-2 px-2 text-left first:pl-0 hover:text-primary aria-pressed:text-primary md:px-6"
        onClick={() => setMetric(metric === key ? "net" : key)}>
        <span className="min-w-0"><span className="block text-xs text-muted-foreground sm:text-sm">{labels[key]}</span>
          <span className="mt-1 block break-all text-sm font-medium tracking-tight tabular-nums sm:text-lg lg:text-2xl">{balance(key)}</span>
        </span>
        {!hidden && <span className={key === "liabilities" ? "text-warning" : "text-primary"}><Sparkline data={series(key)} /></span>}
      </button>)}
    </div>
    {metric === "liquid_assets" && <p className="-mt-3 mb-6 text-xs text-muted-foreground">
      Positive deposit balances, cash marked liquid and eligible brokerage cash.{" "}
      <Link href="/accounts" className="text-primary hover:underline">View accounts</Link>
    </p>}
  </>;
}
