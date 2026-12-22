"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { InvestmentActivity, useInvestmentActivity } from "@/components/investment-activity";
import { HistoryExplorer } from "@/components/charts/history-explorer";
import { PageContainer, PageHeader } from "@/components/page-container";
import { AskMeriButton } from "@/components/ask-meri-button";
import { ApiError, api, type ApiInvestmentDashboard, type ApiInvestmentHoldingHistory } from "@/lib/api-client";
import { formatUnitPrice } from "@/lib/data";
import { localDateKey } from "@/lib/local-date";
import { useDataGeneration, useInvestmentDashboard } from "@/lib/data-provider";
import { HIDDEN_AMOUNT, useAmountsHidden, useCurrencyFormatter } from "@/lib/visibility";
import { formatInvestmentDate, PortfolioBreakdown, type InvestmentSelection } from "./portfolio-breakdown";

const HISTORY_RANGES = ["1D", "1M", "6M", "YTD", "All time"] as const;
type HistoryRange = typeof HISTORY_RANGES[number];

const control = "inline-flex min-h-11 items-center gap-2 rounded-md px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

function getRangeHistory(history: ApiInvestmentDashboard["history"], range: HistoryRange, today: string) {
  const now = new Date(`${today}T00:00:00`);
  const dated = history
    .map((point) => ({ date: point.date, value: Number(point.value) }))
    .filter((point) => point.date <= today && Number.isFinite(point.value))
    .sort((a, b) => a.date.localeCompare(b.date));

  if (range === "1D") return dated.slice(-2);
  if (range === "All time") return dated;
  if (range === "YTD") return dated.filter((point) => point.date >= `${now.getFullYear()}-01-01`);

  const start = new Date(now.getFullYear(), now.getMonth() - (range === "1M" ? 1 : 6), 1);
  const lastDay = new Date(start.getFullYear(), start.getMonth() + 1, 0).getDate();
  start.setDate(Math.min(now.getDate(), lastDay));
  const firstDate = localDateKey(start);
  return dated.filter((point) => point.date >= firstDate);
}

type SelectionHistory = {
  request: number;
  generation: number;
  selection: InvestmentSelection;
  data: ApiInvestmentHoldingHistory | null;
  error: string | null;
};

export default function InvestmentsPage() {
  const { dashboard, error, loading, retry } = useInvestmentDashboard();
  const dataGeneration = useDataGeneration();
  const activity = useInvestmentActivity(dataGeneration);
  const formatCurrency = useCurrencyFormatter();
  const hideAmounts = useAmountsHidden();
  const [selected, setSelected] = useState<InvestmentSelection | null>(null);
  const [historyRange, setHistoryRange] = useState<HistoryRange>("YTD");
  const [history, setHistory] = useState<SelectionHistory | null>(null);
  const [historyRequest, setHistoryRequest] = useState(0);

  useEffect(() => {
    if (!selected) return;
    let cancelled = false;

    const request = selected.symbol
      ? api.investments.holdingHistory(selected.accountId, selected.symbol)
      : api.investments.accountHistory(selected.accountId).then((data) => ({
          ...data, symbol: "", last_price: null, price_as_of: null,
        }));
    request.then(
      (data) => {
        if (!cancelled) setHistory({ request: historyRequest, generation: dataGeneration, selection: selected, data, error: null });
      },
      (error: unknown) => {
        if (cancelled) return;
        const message = error instanceof ApiError ? error.message : "Couldn't load this investment history.";
        setHistory((previous) => ({
          request: historyRequest, generation: dataGeneration, selection: selected,
          data: previous?.selection === selected ? previous.data : null,
          error: message,
        }));
      },
    );
    return () => { cancelled = true; };
  }, [selected, dataGeneration, historyRequest]);

  function selectInvestment(selection: InvestmentSelection) {
    setSelected((previous) =>
      previous?.accountId === selection.accountId && previous.symbol === selection.symbol ? null : selection,
    );
  }

  const account = dashboard?.accounts.find((item) => item.id === selected?.accountId);
  const positions = selected?.symbol ? dashboard?.holdings.filter((item) =>
    item.account_id === selected.accountId && item.symbol.trim().toUpperCase() === selected.symbol,
  ) ?? [] : [];
  const combined = positions.length > 1;
  const position = positions.length === 1 ? positions[0] : undefined;
  const selectedHistory = history?.selection === selected ? history : null;
  const selectedHistoryLoading = selected != null && (
    !selectedHistory || selectedHistory.generation !== dataGeneration || selectedHistory.request !== historyRequest
  );
  const historyData = selected ? selectedHistory?.data?.history : dashboard?.history;
  const today = localDateKey();
  const chartPoints = useMemo(() => getRangeHistory(historyData ?? [], historyRange, today), [historyData, historyRange, today]);
  const renderActivity = (from: string, to: string) => <InvestmentActivity rows={activity}
    accounts={selected ? (account ? [account] : []) : dashboard?.accounts ?? []}
    symbol={selected?.symbol ?? undefined} points={chartPoints} from={from} to={to} />;
  const first = chartPoints[0];
  const last = chartPoints.at(-1);
  const firstDate = formatInvestmentDate(first?.date);
  const lastDate = formatInvestmentDate(last?.date);
  const sparseDailyRange = historyRange === "1D" && first && last && Date.parse(last.date) - Date.parse(first.date) > 86_400_000;

  const chartTitle = selected ? `${selected.symbol ?? selected.accountName} value` : "Investment value";
  const symbolValue = positions.length
    ? positions.reduce((cents, item) => cents + Math.round(Number(item.market_value) * 100), 0) / 100
    : null;
  const currentValue = selected?.symbol ? symbolValue : selected ? account?.balance : dashboard?.total_value;
  const currentValueDate = formatInvestmentDate(selected?.symbol ? position?.as_of : account?.updated_at);
  const holdingQuote = selectedHistory?.data;
  const useHistoryQuote = holdingQuote?.last_price != null && (
    position?.last_price == null || (holdingQuote.price_as_of ?? "") > (position.price_as_of ?? "")
  );
  const latestPrice = position && (useHistoryQuote ? holdingQuote.last_price : position.last_price);
  const quoteDate = formatInvestmentDate(useHistoryQuote ? holdingQuote.price_as_of : position?.price_as_of);
  const dashboardUnavailable = !dashboard && !loading;

  return (
    <PageContainer className="pb-10">
      <PageHeader title="Investments" />
      {error && (
        <div className="mb-5 flex flex-wrap items-center gap-2 rounded-md border border-destructive/30 bg-destructive/5 px-3 text-sm">
          <p role="alert" className="text-destructive">{error}</p>
          <button type="button" className={`${control} text-primary hover:bg-accent`} onClick={retry}>Try again</button>
        </div>
      )}
      <section id="investment-value-chart" tabIndex={-1} aria-labelledby="investment-value-title" className="scroll-mt-24">
        <div className="flex flex-wrap items-start justify-between gap-x-8 gap-y-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <h2 id="investment-value-title" className="text-lg font-semibold tracking-tight">{selected ? chartTitle : "Investment account balances"}</h2>
              {selected?.symbol && <span className="text-sm text-muted-foreground">{selected.accountName}</span>}
            </div>
            {selected && (
              <p className="mt-1 text-sm text-muted-foreground">
                {combined ? `Combined value of ${positions.length} positions sharing this symbol`
                  : selected.symbol ? "Current position value" : "Current account balance"}
                {currentValueDate && ` · As of ${currentValueDate}`}
              </p>
            )}
            <p className="mt-1 break-words text-[clamp(2.25rem,4.5vw,3.5rem)] leading-tight font-medium tracking-tight tabular-nums">
              {currentValue == null ? "—" : formatCurrency(Number(currentValue))}
            </p>
            {!selected && dashboard && dashboard.account_count > 0 && (
              <p className="mt-1 text-xs text-muted-foreground">
                {dashboard.account_count} {dashboard.account_count === 1 ? "brokerage or retirement account" : "brokerage and retirement accounts"} · Includes cash
              </p>
            )}
          </div>
          <div className="flex w-full flex-col items-start gap-2 sm:w-auto sm:items-end">
            {selected && (
              <button type="button" className={`${control} border border-border text-muted-foreground hover:bg-accent hover:text-foreground`} onClick={() => setSelected(null)}>
                <ArrowLeft className="size-4" aria-hidden="true" /> Back to total
              </button>
            )}
            {selected?.symbol && (
              <div className="sm:text-right">
                <AskMeriButton className="mb-2 min-h-11"
                  question={`What can my portfolio allocation tell me, and how can I review changes over the ${historyRange} chart range?`} />
                {combined ? <p className="text-xs text-muted-foreground">No single price for these positions.</p> : <>
                <p className="text-sm text-muted-foreground">Latest asset price</p>
                <p className="text-xl font-semibold tabular-nums">{latestPrice == null ? "—" : hideAmounts ? HIDDEN_AMOUNT : formatUnitPrice(Number(latestPrice))}</p>
                <p className="text-xs text-muted-foreground">
                  {latestPrice != null
                    ? quoteDate ? `Price as of ${quoteDate}` : "Price date unavailable"
                    : selectedHistoryLoading ? "Loading latest price." : "No price is available for this position."}
                </p>
                </>}
              </div>
            )}
            <div role="group" aria-label={selected?.symbol ? "Position value history range" : "Investment value history range"} className="flex max-w-full flex-wrap items-center gap-1 rounded-lg border border-border p-1">
              {HISTORY_RANGES.map((range) => (
                <button key={range} type="button" aria-pressed={historyRange === range} onClick={() => setHistoryRange(range)}
                  className={`min-h-11 rounded-md px-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:px-3 ${historyRange === range ? "bg-accent text-accent-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`}>
                  {range}
                </button>
              ))}
            </div>
          </div>
        </div>
        <div className="mt-4 border-t border-border pt-3" aria-busy={selectedHistoryLoading || (loading && !dashboard)}>
          {selectedHistory?.error && !selectedHistoryLoading && (
            <div className="flex flex-wrap items-center gap-2 rounded-md border border-destructive/30 bg-destructive/5 px-3 text-sm">
              <p role="alert" className="text-destructive">{selectedHistory.error}</p>
              <button type="button" className={`${control} text-primary hover:bg-accent`} onClick={() => setHistoryRequest((request) => request + 1)}>Try again</button>
            </div>
          )}
          {sparseDailyRange && <p className="mb-2 text-xs text-muted-foreground" role="status">Last two records · {firstDate} to {lastDate}</p>}
          {chartPoints.length > 1 ? (
            <HistoryExplorer key={JSON.stringify([selected?.accountId, selected?.symbol, historyRange])} points={chartPoints}
              renderPeriod={(a,b) => renderActivity(a.date, b.date)}
              label={chartTitle} changeLabel={selected?.symbol ? "Position value change" : "Balance change"} />
          ) : chartPoints.length === 1 ? (
            <div className="grid min-h-44 place-items-center rounded-lg bg-muted/40 px-4 text-center">
              <div>
                <p className="font-semibold tabular-nums">{formatCurrency(first.value)}</p>
                <p className="mt-1 text-xs text-muted-foreground">Recorded {firstDate}</p>
                <p className="mt-1 text-sm text-muted-foreground">One dated record. Sync on future days to compare values.</p>
              </div>
            </div>
          ) : (
            <div className="grid min-h-44 place-items-center rounded-lg bg-muted/40 px-4 text-center text-sm text-muted-foreground">
              {selectedHistoryLoading || (loading && !dashboard) ? (
                <p role="status">Loading {selected ? selected.symbol ?? selected.accountName : "investment"} history.</p>
              ) : dashboardUnavailable || selectedHistory?.error ? (
                <p>Value history is unavailable.</p>
              ) : selected || dashboard?.account_count ? (
                <p>No values were recorded in this range. Try a longer range or sync again to build history.</p>
              ) : <p>Connect a brokerage or retirement account to start recording investment values.</p>}
            </div>
          )}
        </div>
        {chartPoints.length < 2 && !selectedHistoryLoading && renderActivity("", today)}
        <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
          {!selected && "History covers currently active accounts only. Archiving an account removes it from every date. "}
          {selected?.symbol
            ? "Daily position values change with both price and quantity."
            : "The chart shows balance changes, including deposits and withdrawals. Drag to compare a period."}
        </p>
      </section>

      <PortfolioBreakdown dashboard={dashboard} loading={loading} selected={selected} onSelect={selectInvestment} />
    </PageContainer>
  );
}
