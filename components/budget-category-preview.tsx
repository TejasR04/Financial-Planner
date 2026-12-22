"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { api, ApiError, type ApiTransactionList } from "@/lib/api-client";
import { useCurrencyFormatter } from "@/lib/visibility";
import { Button, buttonVariants } from "@/components/ui/button";
import { DialogShell } from "@/components/ui/dialog-shell";

const PAGE_SIZE = 10;

export function BudgetCategoryPreview({ id, name, since, until, total, href, onClose }: {
  id: string; name: string; since: string; until: string; total: number; href: string; onClose: () => void;
}) {
  const formatCurrency = useCurrencyFormatter();
  const [page, setPage] = useState(0);
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<ApiTransactionList | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    setError("");
    setResult(null);
    void api.transactions.list({ budgetCategoryId: id, since, until, limit: PAGE_SIZE, offset: page * PAGE_SIZE }, controller.signal)
      .then((rows) => { if (!controller.signal.aborted) setResult(rows); })
      .catch((cause) => {
        if (!controller.signal.aborted) setError(cause instanceof ApiError ? cause.message : "Couldn't load these transactions.");
      });
    return () => controller.abort();
  }, [id, since, until, page, retry]);

  return (
    <DialogShell onClose={onClose} ariaLabelledBy="budget-preview-title" panelClassName="max-w-lg rounded-lg bg-card p-5">
      <h2 id="budget-preview-title" className="text-xl font-semibold">{name} spending</h2>
      <p className="mt-1 text-xs text-muted-foreground">{since} through {until}</p>
      <p className="mt-3 text-sm">Net budget spending <strong className="tabular-nums">{formatCurrency(total)}</strong></p>
      <p className="mb-4 mt-1 text-xs text-muted-foreground">Includes pending spending and reimbursements. The list shows category activity and flags items excluded from the budget.</p>
      {error ? <div role="alert" className="flex items-center gap-3 text-sm text-destructive">{error}<Button variant="outline" onClick={() => setRetry((value) => value + 1)}>Retry</Button></div>
        : !result ? <p role="status" className="text-sm text-muted-foreground">Loading category activity.</p>
        : result.data.length > 0 ? <ul className="divide-y divide-border border-y border-border">
          {result.data.map((row) => <li className="flex min-h-12 items-center justify-between gap-4 py-2 text-sm" key={row.id}>
            <div className="min-w-0"><p className="break-words font-medium">{row.merchant}</p><p className="text-xs text-muted-foreground">{row.posted_at}{row.status === "pending" ? " · Pending" : ""}{row.ignored_from_budget ? " · Excluded" : ""}</p></div>
            <span className="shrink-0 tabular-nums">{formatCurrency(Number(row.amount), { sign: true })}</span>
          </li>)}
        </ul> : <p className="text-sm text-muted-foreground">No transactions for this category in the selected month.</p>}
      {result && result.total > PAGE_SIZE && <div className="mt-3 flex items-center justify-between gap-2 text-xs">
        <Button type="button" variant="outline" disabled={page === 0} onClick={() => setPage((value) => value - 1)}>Previous</Button>
        <span>{page * PAGE_SIZE + 1}–{Math.min((page + 1) * PAGE_SIZE, result.total)} of {result.total}</span>
        <Button type="button" variant="outline" disabled={(page + 1) * PAGE_SIZE >= result.total} onClick={() => setPage((value) => value + 1)}>Next</Button>
      </div>}
      <div className="mt-5 flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onClose}>Close</Button>
        <Link className={buttonVariants({})} href={href}>View ledger</Link>
      </div>
    </DialogShell>
  );
}
