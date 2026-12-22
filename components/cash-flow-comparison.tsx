"use client";

import { useEffect, useState } from "react";
import { api, type ApiBudgetCategory, type ApiTransaction } from "@/lib/api-client";
import { cashFlowChange, cashFlowDrivers, type CashFlowPeriod } from "@/lib/cash-flow-comparison";
import { useCurrencyFormatter } from "@/lib/visibility";
import { Button } from "./ui/button";

function periodLabel(period: CashFlowPeriod) {
  const date = new Date(`${period.until}T00:00:00`);
  const label = date.toLocaleDateString("en-US", { month: "long", year: "numeric" });
  return `${label}, days 1–${date.getDate()}${period.partialHistory ? " (partial history)" : ""}`;
}

export function CashFlowComparison({ earlier, later }: { earlier: CashFlowPeriod; later: CashFlowPeriod }) {
  const formatCurrency = useCurrencyFormatter();
  const [result, setResult] = useState<{
    earlierRows: ApiTransaction[];
    laterRows: ApiTransaction[];
    categories: ApiBudgetCategory[];
  } | null>(null);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const { since: earlierStart, until: earlierEnd } = earlier;
  const { since: laterStart, until: laterEnd } = later;

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([
      api.transactions.listAll({ since: earlierStart, until: earlierEnd }, controller.signal),
      api.transactions.listAll({ since: laterStart, until: laterEnd }, controller.signal),
      api.budgets.categories(controller.signal),
    ]).then(([earlierRows, laterRows, categories]) => {
      if (!controller.signal.aborted) setResult({ earlierRows, laterRows, categories });
    }).catch(() => {
      if (!controller.signal.aborted) {
        controller.abort();
        setError(true);
      }
    });
    return () => controller.abort();
  }, [earlierStart, earlierEnd, laterStart, laterEnd, retry]);

  const change = cashFlowChange(earlier, later);
  const drivers = result && cashFlowDrivers(earlier, later, result.earlierRows, result.laterRows,
    new Map(result.categories.filter(({ active }) => active).map(({ id, name }) => [id, name])));
  return <div className="grid gap-3 text-sm">
    <p className="text-xs text-muted-foreground">{periodLabel(earlier)} to {periodLabel(later)}</p>
    <dl className="grid grid-cols-3 gap-2 tabular-nums">
      {[
        { label: "Income change", value: change.income },
        { label: "Spending change", value: change.spending },
        { label: "Net change", value: change.net },
      ].map(({ label, value }) => <div key={label} className="min-w-0">
        <dt className="text-xs text-muted-foreground">{label}</dt>
        <dd className="break-words text-base font-semibold">{formatCurrency(value, { sign: true })}</dd>
      </div>)}
    </dl>
    {error ? <div className="flex flex-wrap items-center gap-2">
      <p role="alert" className="text-muted-foreground">Category changes could not load.</p>
      <Button size="sm" variant="outline" onClick={() => { setError(false); setRetry((attempt) => attempt + 1); }}>
        Retry category changes
      </Button>
    </div> : !result ? <p role="status" className="text-muted-foreground">Loading category changes.</p>
      : drivers === null ? <p className="text-muted-foreground">Category changes are unavailable because the ledger totals differ from the displayed totals.</p>
      : drivers.length === 0 ? <p className="text-muted-foreground">No category changes.</p>
      : <div>
        <h4 className="font-medium">Category changes</h4>
        <ul className="divide-y divide-border">
          {drivers.map(({ id, name, direction, change }) => <li key={id}
            className="flex min-h-12 items-center justify-between gap-3 py-2">
            <span className="min-w-0 break-words">{name}<span className="block text-xs text-muted-foreground">{direction}</span></span>
            <span className="shrink-0 tabular-nums">{formatCurrency(change, { sign: true })}</span>
          </li>)}
        </ul>
      </div>}
  </div>;
}
