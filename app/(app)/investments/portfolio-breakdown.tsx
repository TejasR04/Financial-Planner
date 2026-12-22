"use client";

import { Fragment, useState, type ReactNode } from "react";
import { ArrowUpRight, Landmark, X } from "lucide-react";
import type { ApiInvestmentDashboard } from "@/lib/api-client";
import { formatPercent } from "@/lib/data";
import { cn } from "@/lib/utils";
import { HIDDEN_AMOUNT, useAmountsHidden, useCurrencyFormatter } from "@/lib/visibility";

type Holding = ApiInvestmentDashboard["holdings"][number];
type Account = ApiInvestmentDashboard["accounts"][number];
type AccountGroup = Pick<Account, "id" | "name"> & { balance: string | null; holdings: Holding[] };

export type InvestmentSelection = { accountId: string; accountName: string; symbol: string | null };

const ASSET_CLASSES: Record<string, { label: string; color: string }> = {
  equity: { label: "Equities", color: "var(--chart-1)" },
  fixed_income: { label: "Fixed income", color: "var(--chart-2)" },
  real_estate: { label: "Real estate", color: "var(--chart-4)" },
  cash: { label: "Cash", color: "var(--chart-3)" },
  alternatives: { label: "Alternatives", color: "var(--chart-5)" },
  unclassified: { label: "Unclassified funds", color: "var(--muted-foreground)" },
};

function assetClassLabel(assetClass: string) {
  return ASSET_CLASSES[assetClass]?.label ?? assetClass.replaceAll("_", " ");
}

export function formatInvestmentDate(value: string | null | undefined) {
  if (!value) return null;
  const date = new Date(value.length === 10 ? `${value}T00:00:00` : value);
  return Number.isNaN(date.getTime()) ? null : date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function SectionHeading({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <div className="mb-3">
      <h2 id={id} className="text-xl font-semibold tracking-tight">{title}</h2>
      <p className="mt-1 text-sm text-muted-foreground">{children}</p>
    </div>
  );
}

function ChartJump() {
  return (
    <button type="button" aria-controls="investment-value-chart" onClick={(event) => {
      event.stopPropagation();
      const chart = document.getElementById("investment-value-chart");
      chart?.focus({ preventScroll: true });
      chart?.scrollIntoView?.({ block: "start" });
    }} className="inline-flex min-h-11 items-center gap-1 rounded-sm text-xs font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      Go to chart <ArrowUpRight className="size-3" aria-hidden="true" />
    </button>
  );
}

export function PortfolioBreakdown({
  dashboard, loading, selected, onSelect,
}: {
  dashboard: ApiInvestmentDashboard | null;
  loading: boolean;
  selected: InvestmentSelection | null;
  onSelect: (selection: InvestmentSelection) => void;
}) {
  const [assetClassFilter, onFilter] = useState<string | null>(null);
  const [assetClassPreview, onPreview] = useState<string | null>(null);
  const formatCurrency = useCurrencyFormatter();
  const hideAmounts = useAmountsHidden();
  const holdings = dashboard?.holdings ?? [];
  const accounts = dashboard?.accounts ?? [];
  const totalHoldings = Number(dashboard?.total_holdings_value ?? 0);
  const totalBasis = Number(dashboard?.total_cost_basis ?? 0);
  const gain = dashboard?.total_gain_loss == null ? null : Number(dashboard.total_gain_loss);
  const excludedValue = Number(dashboard?.excluded_gain_loss_value ?? 0);
  const coveredCount = dashboard?.gain_loss_holding_count ?? holdings.filter((holding) => holding.gain_loss != null).length;
  const holdingCount = dashboard?.holding_count ?? 0;

  const accountGroups = new Map<string, AccountGroup>(accounts.map((account) => [
    account.id, { id: account.id, name: account.name, balance: account.balance, holdings: [] },
  ]));
  for (const holding of holdings) {
    const group = accountGroups.get(holding.account_id) ?? {
      id: holding.account_id, name: holding.account_name, balance: null, holdings: [],
    };
    if (!accountGroups.has(group.id)) accountGroups.set(group.id, group);
    group.holdings.push(holding);
  }
  const groups = [...accountGroups.values()].map((account) => ({
    ...account,
    visibleHoldings: account.holdings.filter((holding) => !assetClassFilter || holding.asset_class === assetClassFilter),
  })).filter((account) => !assetClassFilter || account.visibleHoldings.length > 0);
  const displayedCount = groups.reduce((count, account) => count + account.visibleHoldings.length, 0);
  const allocation = dashboard?.allocation ?? [];
  const highlighted = assetClassFilter ?? assetClassPreview;
  const classPositions = holdings.filter(h => h.asset_class === highlighted);
  const priced = classPositions.filter(h => h.gain_loss != null && h.cost_basis != null && h.asset_class !== "cash");
  const classBasis = priced.reduce((sum, h) => sum + Number(h.cost_basis), 0);
  const classGain = priced.reduce((sum, h) => sum + Number(h.gain_loss), 0);
  const canPlotAllocation = !hideAmounts && totalHoldings > 0 && allocation.every((item) => Number(item.weight) >= 0);

  const labelFor = (holding: Holding) => `View ${holding.symbol} in ${holding.account_name} chart`;
  const isSelected = (accountId: string, symbol: string | null) => selected?.accountId === accountId && selected.symbol === symbol;
  const gainColor = (gain: number | null) => !hideAmounts && gain ? gain > 0 ? "text-positive" : "text-destructive" : "";
  const amount = (value: string | null) => value == null ? "—" : formatCurrency(Number(value));

  return (
    <>
      <section aria-label="Reported positions summary" className="mt-7">
        <dl className="grid grid-cols-1 gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-3">
          <div className="min-w-0 bg-card p-4">
            <dt className="text-sm font-medium text-muted-foreground">Reported holdings value</dt>
            <dd className="mt-1 break-words text-2xl font-semibold tracking-tight tabular-nums">{dashboard ? formatCurrency(totalHoldings) : "—"}</dd>
            <dd className="mt-1 text-xs text-muted-foreground">{dashboard ? `${holdingCount} reported ${holdingCount === 1 ? "position" : "positions"}, including cash` : "Market value of reported positions"}</dd>
          </div>
          <div className="min-w-0 bg-card p-4">
            <dt className="text-sm font-medium text-muted-foreground">Known cost basis</dt>
            <dd className="mt-1 break-words text-2xl font-semibold tracking-tight tabular-nums">{gain === null ? "—" : formatCurrency(totalBasis)}</dd>
            <dd className="mt-1 text-xs text-muted-foreground">{dashboard ? `${coveredCount} of ${holdingCount} positions covered` : "Cost basis for covered non-cash positions"}</dd>
          </div>
          <div className="min-w-0 bg-card p-4">
            <dt className="text-sm font-medium text-muted-foreground">Unrealized gain / loss</dt>
            <dd className={cn("mt-1 break-words text-2xl font-semibold tracking-tight tabular-nums", gainColor(gain))}>{gain === null ? "—" : formatCurrency(gain, { sign: true })}</dd>
            <dd className="mt-1 text-xs text-muted-foreground">
              {gain !== null && totalBasis > 0 && !hideAmounts ? `${formatPercent(gain / totalBasis * 100, { sign: true })} relative to known cost basis` :
                dashboard && gain === null ? "No non-cash positions with known basis" : "Market value less cost basis"}
            </dd>
          </div>
        </dl>
        <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
          Account balances and reported holdings describe the same portfolio. Differences can reflect cash, unreported positions, or update times.
          {excludedValue !== 0 && ` ${formatCurrency(excludedValue)} in cash or positions with unknown cost basis is excluded from gain/loss.`}
        </p>
      </section>

      <div className="mt-8 grid grid-cols-[repeat(auto-fit,minmax(min(100%,23rem),1fr))] items-start gap-x-8 gap-y-7">
        <section aria-labelledby="investment-allocation-title">
          <SectionHeading id="investment-allocation-title" title="Allocation">Shares of total reported holdings by asset class.</SectionHeading>
          {allocation.some(item => item.asset_class === "unclassified") && (
            <p className="mb-3 text-xs text-muted-foreground">The provider did not specify the asset mix for some funds. The equity target comparison is unavailable.</p>
          )}
          {allocation.length ? (
            <>
              {canPlotAllocation && (
                <div aria-hidden="true" className="mb-2 flex h-4 gap-0.5 overflow-hidden rounded-md bg-muted">
                  {allocation.filter((item) => Number(item.weight) > 0).map(({ asset_class, weight }) => (
                    <div key={asset_class} data-active={highlighted === asset_class}
                      onMouseEnter={() => onPreview(asset_class)} onMouseLeave={() => onPreview(null)}
                      onClick={() => onFilter(assetClassFilter === asset_class ? null : asset_class)}
                      className={cn("min-w-0 cursor-pointer transition-opacity", (assetClassPreview || assetClassFilter) && "opacity-40 data-[active=true]:opacity-100")}
                      style={{ flex: Number(weight), backgroundColor: ASSET_CLASSES[asset_class]?.color ?? "var(--muted-foreground)" }} />
                  ))}
                </div>
              )}
              <ul className="divide-y divide-border border-y border-border">
                {allocation.map(({ asset_class, market_value, weight }) => (
                  <li key={asset_class}>
                    <button type="button" aria-pressed={assetClassFilter === asset_class} aria-controls="investment-positions"
                      onMouseEnter={() => onPreview(asset_class)} onMouseLeave={() => onPreview(null)}
                      onFocus={() => onPreview(asset_class)} onBlur={() => onPreview(null)}
                      onClick={() => onFilter(assetClassFilter === asset_class ? null : asset_class)}
                      className={cn("grid min-h-12 w-full grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3 px-1 text-left text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", assetClassFilter === asset_class && "bg-accent text-accent-foreground")}>
                      <span className="flex min-w-0 items-center gap-2">
                        <span className="size-2.5 shrink-0 rounded-sm" style={{ backgroundColor: ASSET_CLASSES[asset_class]?.color ?? "var(--muted-foreground)" }} />
                        <span>{assetClassLabel(asset_class)}</span>
                      </span>
                      <span className="break-all text-right tabular-nums text-muted-foreground">{amount(market_value)}</span>
                      <span className="min-w-11 text-right font-medium tabular-nums">{hideAmounts ? HIDDEN_AMOUNT : totalHoldings > 0 ? formatPercent(Number(weight) * 100) : "—"}</span>
                    </button>
                  </li>
                ))}
              </ul>
              <div className="min-h-24 py-3 text-xs text-muted-foreground" aria-label="Asset class details" role="group">
                {highlighted ? <>
                  <p className="mb-2 font-medium text-foreground">{assetClassLabel(highlighted)} · {priced.length} of {classPositions.length} positions with basis</p>
                  {priced.length ? <dl className="grid grid-cols-2 gap-3 tabular-nums">
                    <div><dt>Class cost basis</dt><dd className="mt-1 break-all text-sm font-medium text-foreground">{formatCurrency(classBasis)}</dd></div>
                    <div><dt>Unrealized change</dt><dd className={cn("mt-1 break-words text-sm font-medium", gainColor(classGain))}>
                      {formatCurrency(classGain, { sign: true })}
                      {!hideAmounts && classBasis > 0 && " (" + formatPercent(classGain / classBasis * 100, { sign: true }) + ")"}
                    </dd></div>
                  </dl> : <p>Cash and positions without a known cost basis are excluded from growth calculations.</p>}
                </> : <p>Hover to inspect cost basis and gains. Select a class to filter positions.</p>}
              </div>
            </>
          ) : <p className="border-y border-border py-4 text-sm text-muted-foreground">{loading ? "Loading allocation." : "Allocation will appear when account holdings are available."}</p>}
        </section>

        <section aria-labelledby="investment-accounts-title">
          <SectionHeading id="investment-accounts-title" title="Investment accounts">Select an account to chart its balance history.</SectionHeading>
          {accounts.length ? (
            <ul className="divide-y divide-border border-y border-border">
              {accounts.map((account) => {
                const active = isSelected(account.id, null);
                const updated = formatInvestmentDate(account.updated_at);
                return (
                  <li key={account.id} className="flex flex-wrap items-center gap-x-2">
                    <button type="button" aria-pressed={active} aria-controls="investment-value-chart"
                      onClick={() => onSelect({ accountId: account.id, accountName: account.name, symbol: null })}
                      className={cn("flex min-h-14 min-w-0 flex-1 items-center justify-between gap-2 px-1 py-2 text-left text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", active && "bg-accent text-accent-foreground")}>
                      <span className="flex min-w-0 items-center gap-2">
                        <Landmark className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                        <span className="min-w-0">
                          <span className="block break-words font-medium">{account.name}</span>
                          <span className="block break-words text-xs text-muted-foreground">{account.institution ?? (account.type === "retirement" ? "Retirement" : "Brokerage")}{updated && ` · As of ${updated}`}</span>
                        </span>
                      </span>
                      <span className="shrink-0 text-right font-semibold tabular-nums">{amount(account.balance)}</span>
                    </button>
                    {active && <ChartJump />}
                  </li>
                );
              })}
            </ul>
          ) : <p className="border-y border-border py-4 text-sm text-muted-foreground">{loading ? "Loading accounts." : "No brokerage or retirement accounts are connected."}</p>}
        </section>
      </div>

      <section id="investment-positions" aria-labelledby="investment-positions-title" className="@container/positions mt-8">
        <SectionHeading id="investment-positions-title" title="Positions">
          Select a position to chart its value. Weights use all reported holdings.
        </SectionHeading>
        {assetClassFilter && (
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => { onFilter(null); onPreview(null); }} aria-label={`Clear ${assetClassLabel(assetClassFilter)} filter`}
              className="inline-flex min-h-11 items-center gap-2 rounded-md bg-accent px-3 text-sm font-medium text-accent-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              {assetClassLabel(assetClassFilter)} <X className="size-4" aria-hidden="true" />
            </button>
            <p className="text-sm text-muted-foreground" role="status">{displayedCount} of {holdingCount} positions</p>
          </div>
        )}
        {groups.length ? (
          <table aria-labelledby="investment-positions-title" className="w-full table-fixed border-y border-border text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs text-muted-foreground">
                <th scope="col" className="w-1/2 py-2.5 pr-2 font-medium @min-[45rem]/positions:w-[28%]">Investment</th>
                <th scope="col" className="hidden px-2 py-2.5 text-right font-medium @min-[45rem]/positions:table-cell">Quantity</th>
                <th scope="col" className="hidden px-2 py-2.5 text-right font-medium @min-[45rem]/positions:table-cell">Cost basis</th>
                <th scope="col" className="py-2.5 text-right font-medium">Market value</th>
                <th scope="col" className="hidden px-2 py-2.5 text-right font-medium @min-[45rem]/positions:table-cell">Weight</th>
                <th scope="col" className="hidden py-2.5 pl-2 text-right font-medium @min-[45rem]/positions:table-cell">Gain / loss</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {groups.map((account) => {
                const selection = { accountId: account.id, accountName: account.name, symbol: null };
                const active = isSelected(account.id, null);
                return (
                  <Fragment key={account.id}>
                    <tr onClick={() => onSelect(selection)} className={cn("cursor-pointer bg-muted/60 hover:bg-muted", active && "bg-accent text-accent-foreground")}>
                      <td className="py-1 pl-2 pr-2">
                        <button type="button" aria-label={`View ${account.name} account chart`} aria-pressed={active} aria-controls="investment-value-chart"
                          onClick={(event) => { event.stopPropagation(); onSelect(selection); }}
                          className="inline-flex min-h-11 items-center gap-2 rounded-sm text-left font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                          <Landmark className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" /><span className="min-w-0 break-words">{account.name}</span>
                        </button>
                        <p className="pb-1 text-xs text-muted-foreground">
                          {assetClassFilter ? `${account.visibleHoldings.length} of ${account.holdings.length} positions` : `${account.holdings.length} ${account.holdings.length === 1 ? "position" : "positions"}`}
                        </p>
                        {active && <div><ChartJump /></div>}
                      </td>
                      <td className="hidden @min-[45rem]/positions:table-cell" colSpan={2} />
                      <td className="py-2 text-right font-semibold tabular-nums">
                        <span className="mb-0.5 block text-xs font-normal text-muted-foreground">Account balance</span>
                        {amount(account.balance)}
                      </td>
                      <td className="hidden @min-[45rem]/positions:table-cell" colSpan={2} />
                    </tr>
                    {account.visibleHoldings.map((holding, index) => {
                      const symbol = holding.symbol.trim().toUpperCase();
                      const active = isSelected(holding.account_id, symbol);
                      const selection = { accountId: holding.account_id, accountName: holding.account_name, symbol };
                      const holdingGain = holding.gain_loss == null ? null : Number(holding.gain_loss);
                      const gainDisplay = holdingGain == null ? "—" : formatCurrency(holdingGain, { sign: true });
                      const weight = hideAmounts ? HIDDEN_AMOUNT : totalHoldings > 0 ? formatPercent(Number(holding.market_value) / totalHoldings * 100) : "—";
                      const quantity = hideAmounts ? HIDDEN_AMOUNT : Number(holding.quantity).toLocaleString("en-US", { maximumFractionDigits: 6 });

                      return (
                        <tr key={`${symbol}-${index}`} onClick={() => onSelect(selection)}
                          className={cn("cursor-pointer transition-colors hover:bg-muted/60", (active || assetClassPreview === holding.asset_class) && "bg-accent text-accent-foreground")}>
                          <td className="py-1 pl-4 pr-2 @min-[45rem]/positions:pl-7">
                            <button type="button" aria-label={labelFor(holding)} aria-pressed={active} aria-controls="investment-value-chart"
                              onClick={(event) => { event.stopPropagation(); onSelect(selection); }}
                              className="inline-flex min-h-11 min-w-0 flex-col justify-center rounded-sm text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                              <span className="break-all font-mono font-semibold">{holding.symbol}</span>
                              <span className="text-xs text-muted-foreground">{assetClassLabel(holding.asset_class)}</span>
                            </button>
                            <p className="pb-1 text-xs text-muted-foreground @min-[45rem]/positions:hidden">Qty {quantity}</p>
                            <p className="pb-1 text-xs text-muted-foreground @min-[45rem]/positions:hidden">Basis {amount(holding.cost_basis)}</p>
                            {active && <ChartJump />}
                          </td>
                          <td className="hidden px-2 py-2 text-right tabular-nums @min-[45rem]/positions:table-cell">{quantity}</td>
                          <td className="hidden px-2 py-2 text-right tabular-nums @min-[45rem]/positions:table-cell">{amount(holding.cost_basis)}</td>
                          <td className="py-2 text-right tabular-nums">
                            <span className="font-semibold">{amount(holding.market_value)}</span>
                            <span className="mt-0.5 block text-xs text-muted-foreground @min-[45rem]/positions:hidden">Weight {weight}</span>
                            <span className={cn("mt-0.5 block text-xs @min-[45rem]/positions:hidden", gainColor(holdingGain))}>Gain / loss {gainDisplay}</span>
                          </td>
                          <td className="hidden px-2 py-2 text-right tabular-nums @min-[45rem]/positions:table-cell">{weight}</td>
                          <td className={cn("hidden py-2 pl-2 text-right font-medium tabular-nums @min-[45rem]/positions:table-cell", gainColor(holdingGain))}>{gainDisplay}</td>
                        </tr>
                      );
                    })}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        ) : (
          <p className="border-y border-border py-4 text-sm text-muted-foreground">
            {loading ? "Loading positions." : assetClassFilter ? "There are no reported positions in this asset class." : "No holdings were reported. Some institutions do not provide holdings through Plaid. Accounts linked before Investments access was enabled can report holdings after you reconnect and sync."}
          </p>
        )}
        {!!groups.length && <p className="mt-3 text-xs text-muted-foreground">A dash indicates missing data or gain/loss that is excluded for cash.</p>}
      </section>
    </>
  );
}
