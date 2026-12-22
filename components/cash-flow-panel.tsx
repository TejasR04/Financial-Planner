"use client";

import { useEffect, useState } from "react";
import { ArrowRight, Download } from "lucide-react";
import Link from "next/link";
import { Panel, PanelHeader } from "./panel";
import { Button } from "./ui/button";
import { CashflowChart } from "./charts/cashflow-chart";
import { useCashflowSeries, useDataGeneration, useTransactionsData } from "@/lib/data-provider";
import { financialToday, localDateKey } from "@/lib/local-date";
import { api } from "@/lib/api-client";
import { useReviewQueue } from "@/lib/review-queue";
import type { CashflowPoint } from "@/lib/data";
import { cashFlowComparisonPeriods, cashFlowMonthLabel } from "@/lib/cash-flow-comparison";
import { confirmVisibleExport, useCurrencyFormatter } from "@/lib/visibility";
import { exportTransactionsCsv } from "@/lib/transaction-export";
import { CashFlowComparison } from "./cash-flow-comparison";
import { CashFlowDetails } from "./cash-flow-details";

type Direction = "inflow" | "outflow";

export function CashFlowPanel() {
  const actuals = useCashflowSeries();
  const transactions = useTransactionsData();
  const generation = useDataGeneration();
  const { rows: reviewRows } = useReviewQueue(generation);
  const formatCurrency = useCurrencyFormatter();
  const [months, setMonths] = useState<6 | 12>(12);
  const [mode, setMode] = useState<"actuals" | "outlook">("actuals");
  const [outlook, setOutlook] = useState<CashflowPoint[]>([]);
  const [note, setNote] = useState("");
  const [loading, setLoading] = useState(false);
  const [details, setDetails] = useState<{ month: string; direction: Direction; until?: string } | null>(null);
  const [pinnedMonth, setPinnedMonth] = useState("");
  const [previewMonth, setPreviewMonth] = useState("");
  const [comparison, setComparison] = useState<{ first: string; second: string } | null>(null);
  useEffect(() => {
    if (mode !== "outlook") return;
    let cancelled = false;
    setLoading(true);
    setOutlook([]);
    setNote("Loading planning outlook.");
    api.simulations.cashFlow(months).then((result) => {
      if (cancelled) return;
      const today = financialToday();
      setOutlook(result.series.map((point) => {
        const date = new Date(today.getFullYear(), today.getMonth() + point.month_index, 1);
        return { month: date.toLocaleDateString("en-US", { month: "short", year: "2-digit" }), income: Number(point.income), expenses: Number(point.expenses) };
      }));
      setNote(`${result.income_source} · ${result.expense_source}`);
    }).catch((error) => { if (!cancelled) setNote(error instanceof Error ? error.message : "Outlook unavailable."); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [mode, months, transactions]);
  const today = financialToday();
  const dateToday = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  const isActual = mode === "actuals";
  const visible = isActual ? actuals.slice(-months) : outlook;
  const available = visible.filter((point) => point.available !== false);
  const completed = available.filter((point) => !point.incomplete && !point.partialHistory);
  const income = available.reduce((sum, point) => sum + point.income, 0);
  const expenses = available.reduce((sum, point) => sum + point.expenses, 0);
  const average = completed.length ? completed.reduce((sum, point) => sum + point.income - point.expenses, 0) / completed.length : null;
  const pinned = available.find((point) => point.monthKey === pinnedMonth) ?? available.at(-1);
  const readout = visible.find((point) => point.monthKey === previewMonth) ?? pinned;
  const comparisonMonths = available.filter((point): point is CashflowPoint & { monthKey: string } => !!point.monthKey);
  const firstMonth = comparisonMonths.find((point) => point.monthKey === comparison?.first);
  const secondMonth = comparisonMonths.find((point) => point.monthKey === comparison?.second);
  const periods = firstMonth && secondMonth ? cashFlowComparisonPeriods(firstMonth, secondMonth, dateToday) : null;
  const pin = (point: CashflowPoint) => {
    if (!point.monthKey || point.available === false) return;
    setPinnedMonth(point.monthKey);
    setPreviewMonth("");
  };
  const openTransactions = (point: CashflowPoint, direction: Direction) => {
    if (!point.monthKey || point.available === false) return;
    pin(point);
    setDetails({ month: point.monthKey, direction, until: point.incomplete ? dateToday : undefined });
  };
  const selectComparisonMonth = (month: string) => {
    setComparison((selected) => selected && { ...selected, second: selected.first === month ? "" : month });
    setPreviewMonth("");
  };

  const exportRows = () => {
    if (!confirmVisibleExport()) return;
    const cutoff = new Date(today.getFullYear(), today.getMonth() - months + 1, 1);
    exportTransactionsCsv(transactions.filter((row) => row.postedAt >= localDateKey(cutoff) && row.postedAt <= dateToday), `meridian-transactions-last-${months}-months.csv`);
  };
  return <Panel>
    <PanelHeader title="Cash flow" description={isActual ? "Income and assigned budget spending" : note} actions={<div className="flex flex-wrap items-center gap-2">
      <Button size="sm" aria-pressed={isActual} variant={isActual ? "outline" : "ghost"} onClick={() => setMode("actuals")}>Actuals</Button>
      <Button size="sm" aria-pressed={!isActual} variant={!isActual ? "outline" : "ghost"} onClick={() => setMode("outlook")}>Outlook</Button>
      <select aria-label="Cash-flow period" value={months} onChange={(event) => {
        setMonths(Number(event.target.value) as 6 | 12);
        setComparison(null);
      }} className="min-h-11 rounded-md border border-border bg-background px-2 text-xs">
        <option value={6}>{isActual ? "Last" : "Next"} 6 months</option><option value={12}>{isActual ? "Last" : "Next"} 12 months</option>
      </select>
      {isActual && actuals.length > 0 && <Button size="sm" variant="outline" onClick={exportRows} title="Export all ledger transactions in the selected date window"><Download />Export period CSV</Button>}
    </div>} />
    {isActual && <div className="mt-3 grid min-h-40 content-start gap-2 border-y border-border py-3 text-sm">
      {readout?.monthKey ? <>
        <p className="text-xs font-medium text-muted-foreground">{new Date(`${readout.monthKey}-01T00:00:00`).toLocaleDateString("en-US", { month: "long", year: "numeric" })}{readout.incomplete ? " · MTD" : readout.partialHistory ? " · Partial history" : ""}</p>
        {readout.available === false ? <p className="text-muted-foreground">History unavailable.</p> : <>
          <dl className="grid grid-cols-3 gap-2 tabular-nums">
            {[{ key: "Income", value: readout.income }, { key: "Spending", value: readout.expenses }, { key: "Net", value: readout.income - readout.expenses }].map(({ key, value }) => <div key={key} className="min-w-0"><dt className="text-xs text-muted-foreground">{key}</dt><dd className="break-words text-lg font-semibold tracking-tight sm:text-xl">{formatCurrency(value, { sign: key === "Net" })}</dd></div>)}
          </dl>
          {readout.unassignedOutflows !== undefined && <p className="text-xs text-muted-foreground">Unassigned outflows {formatCurrency(readout.unassignedOutflows)}</p>}
          {readout.sameElapsedDays && <p className="text-xs text-muted-foreground">Net change vs. prior month through day {today.getDate()} {formatCurrency(readout.income - readout.expenses - readout.sameElapsedDays.income + readout.sameElapsedDays.expenses, { sign: true })}</p>}
        </>}
      </> : <p className="text-muted-foreground">{actuals.length ? "No recorded months available." : "Cash flow unavailable. Refresh to try again."}</p>}
    </div>}
    <div className="mt-3 flex flex-wrap gap-4 text-xs text-muted-foreground">
      <span><span aria-hidden className="mr-1.5 inline-block size-2 rounded-sm bg-[var(--meridian-cash-in,#3a60da)]" />Income</span>
      <span><span aria-hidden className="mr-1.5 inline-block size-2 rounded-sm bg-[var(--meridian-cash-out,#a7b7d9)]" />Spending</span>
    </div>
    {loading && !isActual ? <p className="py-8 text-sm text-muted-foreground">Loading planning outlook.</p> : <CashflowChart data={visible} onSelect={isActual ? openTransactions : undefined}
      onPreview={isActual ? (point) => setPreviewMonth(point?.monthKey ?? "") : undefined}
      onPin={isActual ? (point) => firstMonth && point.monthKey ? selectComparisonMonth(point.monthKey) : pin(point) : undefined}
      comparisonMonths={firstMonth ? [firstMonth.monthKey, secondMonth?.monthKey ?? ""] : undefined}
      pinnedMonth={pinned?.monthKey} />}
    {isActual && pinned && <div className="flex flex-wrap items-center gap-2 pb-3">
      <select aria-label="Month to review" value={pinned.monthKey ?? ""} onChange={(event) => { setComparison(null); setPinnedMonth(event.target.value); setPreviewMonth(""); }}
        className="min-h-11 rounded-md border border-border bg-background px-2 text-xs">
        {available.map((point) => <option key={point.monthKey} value={point.monthKey}>{point.monthKey}</option>)}
      </select>
      {(["inflow", "outflow"] as const).map((direction) => <Button key={direction} size="sm" variant="outline" onClick={() => openTransactions(pinned, direction)}>View {direction === "outflow" ? "spending" : "income"}</Button>)}
      {comparisonMonths.length > 1 && pinned.monthKey && <Button size="sm" variant="outline"
        onClick={() => setComparison(firstMonth ? null : { first: pinned.monthKey ?? "", second: "" })}>
        {firstMonth ? "Clear comparison" : "Compare months"}
      </Button>}
    </div>}
    {isActual && firstMonth?.monthKey && <section aria-label="Cash-flow comparison" className="grid gap-3 border-t border-border py-3">
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor="cash-flow-comparison-month" className="text-sm font-medium">Compare {cashFlowMonthLabel(firstMonth.monthKey)} with</label>
        <select id="cash-flow-comparison-month" value={secondMonth?.monthKey ?? ""}
          onChange={(event) => selectComparisonMonth(event.target.value)}
          className="min-h-11 rounded-md border border-border bg-background px-2 text-xs">
          <option value="">Select another month</option>
          {comparisonMonths.filter((point) => point !== firstMonth).map(({ monthKey }) =>
            <option key={monthKey} value={monthKey}>{cashFlowMonthLabel(monthKey)}</option>)}
        </select>
      </div>
      {periods && <CashFlowComparison key={`${periods.earlier.since}:${periods.earlier.until}:${periods.later.since}:${periods.later.until}:${generation}`}
        earlier={periods.earlier} later={periods.later} />}
    </section>}
    <dl className="grid grid-cols-2 gap-x-4 gap-y-3 border-t border-border py-4 lg:grid-cols-4">
      {[{ label: "Total income", value: income }, { label: "Total spending", value: expenses }, { label: "Net cash flow", value: income - expenses }, { label: isActual ? "Average net per completed month" : "Average net per projected month", value: average }].map((item) => <div key={item.label}><dt className="text-xs text-muted-foreground">{item.label}</dt><dd className="mt-1 text-lg font-semibold tabular-nums">{available.length && item.value !== null ? formatCurrency(item.value) : "—"}</dd></div>)}
    </dl>
    {isActual && !!reviewRows?.length && <Link href="/budget#transaction-review" className="flex min-h-11 self-start items-center gap-2 text-sm font-medium text-primary hover:underline">Review {reviewRows.length} transaction{reviewRows.length === 1 ? "" : "s"}<ArrowRight size={14} /></Link>}
    {isActual && <p className="border-t border-border pt-3 text-xs text-muted-foreground">Spending includes assigned categories and pending activity. Refunds and categorized incoming transfers reduce spending. The average uses completed months with full history. CSV includes all ledger activity in the date window.</p>}
    {details && <CashFlowDetails month={details.month} direction={details.direction} until={details.until} onClose={() => setDetails(null)} />}
  </Panel>;
}
