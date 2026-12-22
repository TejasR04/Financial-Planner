"use client";

import { useEffect, useState } from "react";
import { api, type ApiTransaction } from "@/lib/api-client";
import { groupBudgetCashFlowTransactions } from "@/lib/budget-cash-flow";
import { useCurrencyFormatter } from "@/lib/visibility";
import { useDataGeneration, useDataRefresh } from "@/lib/data-provider";
import { TransactionEditDialog } from "./transaction-edit-dialog";
import { DialogShell } from "./ui/dialog-shell";
import { Button } from "./ui/button";

export function CashFlowDetails({ month, direction, until, onClose }: {
  month: string;
  direction: "inflow" | "outflow";
  until?: string;
  onClose: () => void;
}) {
  const generation = useDataGeneration();
  const refresh = useDataRefresh();
  const formatCurrency = useCurrencyFormatter();
  const [groups, setGroups] = useState<ReturnType<typeof groupBudgetCashFlowTransactions>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [selected, setSelected] = useState<ApiTransaction | null>(null);
  const [year, monthNumber] = month.split("-").map(Number);
  const label = new Date(year, monthNumber - 1, 1).toLocaleDateString("en-US", { month: "long", year: "numeric" });
  const title = `${label} ${direction === "outflow" ? "budget expenses" : "income"}`;
  const queryEnd = until ?? `${month}-${new Date(year, monthNumber, 0).getDate()}`;
  const [loadedScope, setLoadedScope] = useState("");
  const scope = `${month}|${queryEnd}|${direction}`;

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    Promise.all([
      api.transactions.listAll({ since: `${month}-01`, until: queryEnd }, controller.signal),
      api.budgets.categories(controller.signal),
    ]).then(([transactions, categories]) => {
      if (controller.signal.aborted) return;
      setGroups(groupBudgetCashFlowTransactions(transactions, direction,
        new Set(categories.filter((category) => category.active).map((category) => category.id))));
      setLoadedScope(scope);
    }).catch((err) => {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "Couldn't load this month's transactions.");
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [month, queryEnd, direction, generation, retry, scope]);

  const records = groups.flatMap((group) => group.transactions);
  const index = selected ? records.findIndex(({ id }) => id === selected.id) : -1;

  return <><div inert={!!selected}>
    <DialogShell onClose={onClose} ariaLabel={title} closeDisabled={!!selected} panelClassName="max-w-3xl p-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold">{title}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{direction === "outflow"
            ? "Assigned expenses and transfers, net of refunds and reimbursements. Includes pending activity and omits budget exclusions."
            : "Income includes paychecks and interest, less any income reversals."}</p>
        </div>
        <Button size="sm" variant="outline" onClick={onClose}>Close</Button>
      </div>
      {loading && <p role="status" className="py-3 text-sm">{loadedScope === scope ? "Updating transactions…" : "Loading transactions."}</p>}
      {error && <div className="py-3"><p role="alert" className="text-sm text-destructive">{error}</p><Button className="mt-3" size="sm" onClick={() => setRetry((value) => value + 1)}>Retry</Button></div>}
      {loadedScope === scope && <>
        <p className="my-4 text-sm font-semibold">{direction === "outflow" ? "Net budget expenses" : "Total income"}: {formatCurrency(groups.reduce((sum, group) => sum + group.total, 0))}</p>
        {groups.length === 0 && <p className="py-4 text-sm text-muted-foreground">No matching transactions this month.</p>}
        {groups.map((group) => <section key={group.id} className="mt-4 border-t border-border">
          <div className="flex justify-between gap-3 bg-muted/40 px-3 py-2 text-sm font-medium"><h3>{group.name}</h3><span>{formatCurrency(group.total)}</span></div>
          <ul className="divide-y divide-border">{group.transactions.map((transaction) => <li key={transaction.id}>
            <button type="button" disabled={loading} className="flex min-h-12 w-full items-center justify-between gap-3 p-3 text-left text-sm hover:bg-muted/40" onClick={() => setSelected(transaction)}>
              <span className="min-w-0"><span className="block break-words">{transaction.merchant}</span><span className="block break-words text-xs text-muted-foreground">{new Date(`${transaction.posted_at}T00:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" })} · {transaction.account_name ?? "Account"}{transaction.status === "pending" ? " · Pending" : ""}</span></span>
              <span className="shrink-0 tabular-nums">{formatCurrency(Number(transaction.amount), { sign: true })}</span>
            </button>
          </li>)}</ul>
        </section>)}
      </>}
    </DialogShell>
  </div>
    {selected && <TransactionEditDialog key={selected.id} transaction={selected}
      onClose={() => setSelected(null)} onAskMeriClose={onClose} onSaved={() => { setSelected(null); refresh(); }}
      onPrevious={index > 0 ? () => setSelected(records[index - 1]) : undefined}
      onNext={index >= 0 && index + 1 < records.length ? () => setSelected(records[index + 1]) : undefined} />}
  </>;
}
