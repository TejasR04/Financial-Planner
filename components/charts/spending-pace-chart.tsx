"use client";

import { useState } from "react";
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { ApiBudgetSummary } from "@/lib/api-client";
import { useCurrencyFormatter } from "@/lib/visibility";
import { Panel, PanelHeader } from "@/components/panel";
import { Button } from "@/components/ui/button";

export function SpendingPaceChart({ summary, month, budget, loading }: { summary: ApiBudgetSummary | null; month: string; budget: number; loading: boolean }) {
  const [pinnedDay, setPinnedDay] = useState<number>();
  const [mode, setMode] = useState<"cumulative" | "daily">("cumulative");
  const formatCurrency = useCurrencyFormatter();
  const [year, monthNumber] = month.split("-").map(Number);
  const label = new Date(year, monthNumber - 1, 1).toLocaleDateString("en-US", { month: "short" });
  const averageLabel = `Average (${summary?.average_month_count ?? 0} completed months)`;
  const current = summary?.daily_spending ?? [];
  const previous = summary?.average_daily_spending ?? [];
  const daysInMonth = new Date(year, monthNumber, 0).getDate();
  const points = Array.from({ length: Math.min(daysInMonth, Math.max(current.length, previous.length)) }, (_, index) => ({
    day: index + 1,
    current: current[index] == null ? null : Number(current[index]),
    previous: previous[index] == null ? null : Number(previous[index]),
  }));
  const available = points.filter((point) => point.current !== null);
  const comparable = available.filter((point) => point.previous !== null);
  const last = comparable.at(-1);
  const selected = available.find((point) => point.day === pinnedDay) ?? last ?? available.at(-1);
  const prior = selected && selected.day > 1 ? points[selected.day - 2] : { current: 0, previous: 0 };
  const comparableSelection = selected?.current != null && selected.previous != null;
  const totalDifference = comparableSelection ? selected.current! - selected.previous! : null;
  const difference = mode === "cumulative" ? totalDifference
    : totalDifference !== null && prior?.current != null && prior.previous != null
      ? totalDifference - (prior.current - prior.previous)
      : null;
  const exactDate = (day: number) => new Date(year, monthNumber - 1, day).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  const anyData = points.some((point) => point.current !== null || point.previous !== null);

  return <Panel>
    <PanelHeader title="Spending through the month" description={`${label} compared with your historical average · includes pending spending and reimbursements`} />
    <div className="pt-3 text-sm" aria-live="polite">
      {loading ? "Loading spending history." : difference !== null && selected ? <>
        <strong className="tabular-nums">{formatCurrency(Math.abs(difference))} {difference > 0 ? "more" : difference < 0 ? "less" : "difference"}</strong>{" "}
        <span className="text-muted-foreground">than your average {mode === "daily" ? `on day ${selected.day}` : `through day ${selected.day}`}</span>
      </> : <span className="text-muted-foreground">{last ? "Comparison unavailable for this date." : "A completed month of history is needed for comparison."}</span>}
    </div>
    {selected && <div className="mt-3 flex flex-wrap items-center gap-2">
      <label className="flex items-center gap-2 text-xs text-muted-foreground">Pin day
        <select className="h-9 rounded-md border border-border bg-background px-2 text-foreground" value={selected.day} onChange={(event) => setPinnedDay(Number(event.target.value))}>
          {available.map((point) => <option key={point.day} value={point.day}>{exactDate(point.day)}</option>)}
        </select>
      </label>
      <div role="group" aria-label="Spending comparison period" className="flex flex-wrap gap-1">
        <Button type="button" size="sm" variant={mode === "cumulative" ? "secondary" : "ghost"} aria-pressed={mode === "cumulative"} onClick={() => setMode("cumulative")}>Through day {selected.day}</Button>
        <Button type="button" size="sm" variant={mode === "daily" ? "secondary" : "ghost"} aria-pressed={mode === "daily"} onClick={() => setMode("daily")}>Day {selected.day} only</Button>
      </div>
    </div>}
    <div className="h-64 pt-3">
      {!loading && anyData ? <ResponsiveContainer width="100%" height="100%"><LineChart
        data={points}
        margin={{ top: 20, right: 24, left: 0, bottom: 5 }}
        onClick={(state) => {
          const day = Number(state.activeLabel);
          if (available.some((point) => point.day === day)) setPinnedDay(day);
        }}>
        <CartesianGrid vertical={false} stroke="var(--border)" />
        <XAxis dataKey="day" ticks={[1, 5, 10, 15, 20, 25, points.length].filter((day, index, ticks) => day <= points.length && ticks.indexOf(day) === index)} tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} />
        <YAxis width={69} tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} tickFormatter={(value) => formatCurrency(Number(value), { compact: true })} />
        <Tooltip labelFormatter={(day) => `Through ${exactDate(Number(day))}`} formatter={(value) => formatCurrency(Number(value))} contentStyle={{ background: "var(--popover)", borderColor: "var(--border)", borderRadius: 8, fontSize: 12 }} />
        {selected && <ReferenceLine x={selected.day} stroke="var(--chart-1)" />}
        {budget > 0 && <ReferenceLine y={budget} ifOverflow="extendDomain" stroke="var(--muted-foreground)" strokeDasharray="5 5" label={{ value: `${formatCurrency(budget)} budget`, position: "insideTopRight", fontSize: 11, fill: "var(--muted-foreground)" }} />}
        <Line type="linear" dataKey="current" name={label} stroke="var(--chart-1)" strokeWidth={2.5} dot={false} connectNulls={false} isAnimationActive={false} />
        <Line type="linear" dataKey="previous" name={averageLabel} stroke="var(--muted-foreground)" strokeDasharray="5 5" dot={false} connectNulls={false} isAnimationActive={false} />
      </LineChart></ResponsiveContainer> : <p className="flex h-full items-center justify-center text-sm text-muted-foreground">{loading ? "Loading." : "Spending history is unavailable."}</p>}
    </div>
    <div className="flex flex-wrap gap-x-4 gap-y-1 py-2 text-xs text-muted-foreground"><span>{label} — solid</span><span>{averageLabel} — dashed</span></div>
    <p className="pb-3 text-xs text-muted-foreground">Data as of {summary?.as_of ?? "today"}. Average uses up to 12 completed months before the selected month, excluding the current and first partial month{summary?.average_period_start && summary.average_period_end ? ` (${summary.average_period_start.slice(0, 7)} to ${summary.average_period_end.slice(0, 7)})` : ""}. Shorter months carry their closing total through day 31. Imported history may be incomplete. Budget limits use current settings.</p>
  </Panel>;
}
