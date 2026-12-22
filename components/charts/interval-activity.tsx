"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowUpRight } from "lucide-react";
import { api, type ApiTransaction } from "@/lib/api-client";
import { budgetCashFlowAmounts } from "@/lib/budget-cash-flow";
import { useLedgerWindow } from "@/lib/data-provider";
import { useCurrencyFormatter } from "@/lib/visibility";
import { AskMeriButton } from "@/components/ask-meri-button";

type Period = { since: string; until: string };

export function summarizeInterval(rows: ApiTransaction[], categories: ReadonlySet<string>, { since, until }: Period) {
  let income = 0, spending = 0, count = 0;
  for (const row of rows) {
    if (row.posted_at < since || row.posted_at > until) continue;
    const amounts = budgetCashFlowAmounts(row, categories);
    income += Math.round(amounts.income * 100);
    spending += Math.round(amounts.expenses * 100);
    count++;
  }
  return { count, income: income / 100, spending: spending / 100, net: (income - spending) / 100 };
}

export function IntervalActivity({ since, until, metric, closeFocus }: Period & {
  metric: string; closeFocus: () => void;
}) {
  const ledger = useLedgerWindow();
  const money = useCurrencyFormatter();
  const [older, setOlder] = useState<ApiTransaction[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const extended = ledger !== null && since < ledger.since;

  useEffect(() => {
    if (!extended) return;
    const controller = new AbortController();
    setOlder(null);
    setFailed(false);
    // Keyboard navigation and drag previews must not create a stream of requests.
    const timer = window.setTimeout(() => {
      api.transactions.listAll({ since, until }, controller.signal).then(rows => {
        if (!controller.signal.aborted) setOlder(rows);
      }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    }, 300);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [extended, ledger, since, until, retry]);

  const rows = extended ? older : ledger?.rows;
  const totals = ledger && rows && summarizeInterval(rows, ledger.activeCategoryIds, { since, until });
  const partial = !ledger?.historyStart || since < ledger.historyStart;
  const dates = since === until ? "on " + since : "from " + since + " through " + until;
  return <section aria-label="Selected dates" className="mt-4 rounded-lg border bg-muted/30 px-4 py-3">
    <div className="flex flex-wrap items-center justify-between gap-x-4 text-sm">
      <h3 className="font-semibold">Account activity</h3>
      <div className="flex flex-wrap items-center gap-3">
        <Link className="inline-flex min-h-10 items-center gap-1 text-primary hover:underline"
          href={"/transactions?since=" + since + "&until=" + until}>
          View transactions <ArrowUpRight size={14} />
        </Link>
        <AskMeriButton question={"Review my " + metric.toLowerCase() + " " + dates + ". Both dates are inclusive. The starting balance may already include activity on the first day. Separate recorded cash flow from changes you cannot explain with the available data."}
          beforeOpen={open => { closeFocus(); open(); }} />
      </div>
    </div>
    {!ledger ? <p className="text-sm">Activity unavailable. Refresh to try again.</p>
      : failed ? <p role="alert" className="text-sm">Couldn’t load earlier transactions. <button className="text-primary underline" onClick={() => setRetry(n => n + 1)}>Retry</button></p>
      : !totals ? <p role="status" className="text-sm">Loading earlier transactions…</p>
      : !totals.count ? <p className="text-sm">No transactions recorded for these dates.</p>
      : <dl className="mt-1 grid grid-cols-3 gap-2 tabular-nums">
        {[["Income", money(totals.income)], ["Budget spending", money(totals.spending)], ["Net cash flow", money(totals.net, { sign: true })]].map(([title, amount]) =>
          <div key={title} className="min-w-0"><dt className="text-xs text-muted-foreground">{title}</dt><dd className="break-all text-sm font-medium sm:text-lg">{amount}</dd></div>)}
      </dl>}
    <p className="mt-2 text-xs text-muted-foreground">{partial && "History may be incomplete. "}Includes both selected dates across all accounts. Cash flow covers recorded income and assigned spending, including pending activity. The first balance may already reflect some activity on that date.</p>
  </section>;
}
