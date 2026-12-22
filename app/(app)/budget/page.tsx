"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, ChevronLeft, ChevronRight, Plus, Tag, Trash2 } from "lucide-react";
import { PageContainer, PageHeader } from "@/components/page-container";
import { Panel, PanelHeader } from "@/components/panel";
import { Button } from "@/components/ui/button";
import { DialogShell } from "@/components/ui/dialog-shell";
import {
  api,
  ApiError,
  type ApiBudgetCategory,
  type ApiBudgetSummary,
  type ApiUncategorizedBudgetTransaction,
} from "@/lib/api-client";
import { useAmountsHidden, useCurrencyFormatter } from "@/lib/visibility";
import { useReviewQueue } from "@/lib/review-queue";
import { BudgetCategoryPreview } from "@/components/budget-category-preview";
import { localMonthKey } from "@/lib/local-date";
import { SpendingPaceChart } from "@/components/charts/spending-pace-chart";
import { BudgetBreakdown } from "@/components/budget-breakdown";
import { useDataGeneration, useDataRefresh } from "@/lib/data-provider";


function shiftMonth(value: string, amount: number) {
  const [year, month] = value.split("-").map(Number);
  const date = new Date(year, month - 1 + amount, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function formatMonth(value: string) {
  const [year, month] = value.split("-").map(Number);
  return new Date(year, month - 1, 1).toLocaleDateString("en-US", { month: "long", year: "numeric" });
}

type PendingAssignment = {
  transaction: ApiUncategorizedBudgetTransaction;
  categoryId?: string;
  transactionType?: "income" | "transfer" | "credit_card_payment";
  treatmentName: string;
};

export default function BudgetPage() {
  const router = useRouter();
  const refreshData = useDataRefresh();
  const generation = useDataGeneration();
  const formatCurrency = useCurrencyFormatter();
  const amountsHidden = useAmountsHidden();
  const queue = useReviewQueue(generation);
  const uncategorized = queue.rows ?? [];
  const [reviewNotice, setReviewNotice] = useState("");
  const [nextReviewId, setNextReviewId] = useState<string | null>(null);
  const reviewSection = useRef<HTMLDivElement>(null);
  const [month, setMonth] = useState(() => localMonthKey());
  const [summary, setSummary] = useState<ApiBudgetSummary | null>(null);
  const [categories, setCategories] = useState<ApiBudgetCategory[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [categoryName, setCategoryName] = useState("");
  const [groupName, setGroupName] = useState("Other");
  const [limit, setLimit] = useState("");
  const [pendingAssignment, setPendingAssignment] = useState<PendingAssignment | null>(null);
  const [assigning, setAssigning] = useState(false);
  const [categoryOrder, setCategoryOrder] = useState("over");
  const [limitDraft, setLimitDraft] = useState<{ id: string; value: string; sliderMax: number } | null>(null);
  const [savingLimit, setSavingLimit] = useState(false);
  const [limitError, setLimitError] = useState("");
  const [preview, setPreview] = useState<{ id: string; name: string; total: number } | null>(null);
  const [retry, setRetry] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [approving, setApproving] = useState<string | null>(null);
  const limitRequest = useRef(false);
  const draftLimit = limitDraft?.value.trim() ? Number(limitDraft.value) : NaN;
  const limitValid = Number.isFinite(draftLimit) && draftLimit >= 0;

  const activeCategories = useMemo(() => categories.filter((category) => category.active), [categories]);
  const chartData = useMemo(
    () => (summary?.categories ?? []).map((item) => ({
      name: item.name,
      budgeted: Number(item.budgeted),
      spent: Number(item.spent) + Number(item.pending),
    })),
    [summary],
  );
  const totalBudgeted = chartData.reduce((sum, item) => sum + item.budgeted, 0);
  const totalSpent = chartData.reduce((sum, item) => sum + item.spent, 0);
  const unassignedSpent = Number(summary?.uncategorized.spent ?? 0) + Number(summary?.uncategorized.pending ?? 0);
  const allSpent = totalSpent + unassignedSpent;
  const reviewTotals = (["cleared", "pending"] as const).map(status => {
    const rows = uncategorized.filter(row => row.status === status);
    return {
      status,
      incoming: rows.reduce((sum, row) => sum + Math.max(0, Number(row.amount)), 0),
      outgoing: rows.reduce((sum, row) => sum + Math.max(0, -Number(row.amount)), 0),
    };
  });
  const orderedCategories = useMemo(() => {
    const rows = [...(summary?.categories ?? [])];
    if (categoryOrder === "over") rows.sort((a, b) => Number(a.remaining) - Number(b.remaining));
    if (categoryOrder === "group") rows.sort((a, b) => {
      const groups = ["Needs", "Wants", "Other"];
      const rank = (group: string) => groups.includes(group) ? groups.indexOf(group) : 3;
      return rank(a.group_name) - rank(b.group_name) || a.group_name.localeCompare(b.group_name) || a.name.localeCompare(b.name);
    });
    return rows;
  }, [summary, categoryOrder]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLoadError(null);
    void Promise.all([
      api.budgets.summary(month, controller.signal),
      api.budgets.categories(controller.signal),
    ]).then(([nextSummary, nextCategories]) => {
      if (controller.signal.aborted) return;
      setSummary(nextSummary);
      setCategories(nextCategories);
    }).catch((cause) => {
      if (!controller.signal.aborted) setLoadError(cause instanceof ApiError ? cause.message : "Couldn't load your budget.");
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [month, generation, retry]);

  useEffect(() => {
    if (amountsHidden) {
      setLimitDraft(null);
      setPreview(null);
      setLimit("");
    }
  }, [amountsHidden]);

  useEffect(() => {
    if (nextReviewId === null || pendingAssignment) return;
    const controls = Array.from(reviewSection.current?.querySelectorAll<HTMLElement>("[data-review-control]") ?? []);
    const next = controls.find((control) => control.dataset.reviewControl === nextReviewId) ?? controls[0];
    next?.focus();
    setNextReviewId(null);
  }, [nextReviewId, pendingAssignment, queue.rows]);

  const nextReviewAfter = (id: string) => {
    const index = uncategorized.findIndex((row) => row.id === id);
    return uncategorized[index + 1]?.id ?? uncategorized[index - 1]?.id ?? "";
  };

  const changeMonth = (offset: number) => {
    setLoading(true);
    setSummary(null);
    setPreview(null);
    setLimitDraft(null);
    setError(null);
    setMonth((value) => shiftMonth(value, offset));
  };

  const createCategory = async (event: React.FormEvent) => {
    event.preventDefault();
    try {
      await api.budgets.createCategory({ name: categoryName, group_name: groupName, monthly_limit: limit || "0" });
      setCategoryName("");
      setLimit("");
      refreshData();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't create the category.");
    }
  };

  const saveLimit = async () => {
    if (!limitDraft || !limitValid || limitRequest.current) return;
    limitRequest.current = true;
    setSavingLimit(true);
    setLimitError("");
    try {
      await api.budgets.updateCategory(limitDraft.id, { monthly_limit: draftLimit.toFixed(2) });
      setSummary((current) => current && ({
        ...current,
        categories: current.categories.map((row) => row.budget_category_id === limitDraft.id
          ? { ...row, budgeted: draftLimit.toFixed(2), remaining: (draftLimit - Number(row.spent) - Number(row.pending)).toFixed(2) }
          : row),
      }));
      setLimitDraft(null);
      refreshData();
    } catch (cause) {
      setLimitError(cause instanceof ApiError ? cause.message : "Couldn't update the monthly budget.");
    } finally {
      limitRequest.current = false;
      setSavingLimit(false);
    }
  };

  const deleteCategory = async (category: ApiBudgetCategory) => {
    if (!window.confirm(`Delete ${category.name}? Assigned transactions will become uncategorized and its merchant rules will be removed.`)) return;
    setError(null);
    try {
      await api.budgets.deleteCategory(category.id);
      refreshData();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't delete the category.");
    }
  };

  const requestAssignment = (transaction: ApiUncategorizedBudgetTransaction, categoryId: string) => {
    if (!categoryId) return;
    setError(null);
    const categoryNameForId = activeCategories.find((category) => category.id === categoryId)?.name;
    if (!categoryNameForId) return;
    setPendingAssignment({ transaction, categoryId, treatmentName: categoryNameForId });
  };

  const completeAssignment = async (createRule: boolean, advance = false) => {
    if (!pendingAssignment || assigning) return;
    setAssigning(true);
    setError(null);
    let transactionAssigned = false;
    let classificationChanged = false;
    try {
      if (pendingAssignment.transactionType) {
        await api.transactions.updateClassification(pendingAssignment.transaction.id, pendingAssignment.transactionType);
      } else if (pendingAssignment.categoryId) {
        if (pendingAssignment.transaction.type !== "expense" && pendingAssignment.transaction.type !== "transfer") {
          await api.transactions.updateClassification(pendingAssignment.transaction.id, "expense");
          classificationChanged = true;
        }
        await api.transactions.updateBudgetCategory(pendingAssignment.transaction.id, pendingAssignment.categoryId);
      }
      transactionAssigned = true;
      if (createRule) {
        await api.budgets.createMerchantRule({
          ...(pendingAssignment.categoryId ? { budget_category_id: pendingAssignment.categoryId } : {}),
          ...(pendingAssignment.transactionType ? { transaction_type: pendingAssignment.transactionType } : {}),
          merchant_pattern: pendingAssignment.transaction.merchant,
        });
      }
      queue.remove(pendingAssignment.transaction.id);
      setPendingAssignment(null);
      setReviewNotice(`${pendingAssignment.transaction.merchant} reviewed.`);
      if (advance) setNextReviewId(nextReviewAfter(pendingAssignment.transaction.id));
      refreshData();
    } catch (err) {
      if (transactionAssigned) {
        queue.remove(pendingAssignment.transaction.id);
        setPendingAssignment(null);
        setReviewNotice(`${pendingAssignment.transaction.merchant} reviewed.`);
        setError(err instanceof ApiError ? `Transaction assigned, but the merchant rule wasn't saved: ${err.message}` : "Transaction assigned, but the merchant rule wasn't saved.");
        refreshData();
      } else {
        setError(err instanceof ApiError ? err.message : "Couldn't assign that transaction.");
        if (classificationChanged) refreshData();
      }
    } finally {
      setAssigning(false);
    }
  };

  const approveTransaction = async (transactionId: string) => {
    if (approving) return;
    setApproving(transactionId);
    setError(null);
    try {
      await api.transactions.markReviewed(transactionId);
      queue.remove(transactionId);
      setNextReviewId(nextReviewAfter(transactionId));
      refreshData();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't approve that transaction.");
    } finally {
      setApproving(null);
    }
  };

  const applySpecialTreatment = async (transactionId: string, type: "transfer" | "income" | "credit_card_payment") => {
    setError(null);
    const transaction = uncategorized.find((row) => row.id === transactionId);
    if (!transaction) return;
    setPendingAssignment({
      transaction,
      transactionType: type,
      treatmentName: type === "income" ? "Income" : type === "credit_card_payment" ? "Credit card payment" : "Transfer",
    });
  };

  const [year, monthNumber] = month.split("-").map(Number);
  const since = `${month}-01`;
  const until = summary?.as_of?.slice(0, 7) === month ? summary.as_of : `${month}-${String(new Date(year, monthNumber, 0).getDate()).padStart(2, "0")}`;
  const categoryLedger = (categoryId: string) => `/transactions?${new URLSearchParams({ budget_category_id: categoryId, since, until })}`;
  const viewCategoryTransactions = (categoryId: string) => router.push(categoryLedger(categoryId));

  return (
    <PageContainer>
      <PageHeader
        title="Budget"
        description="Monthly spending and category limits"
        actions={
          <div className="flex items-center rounded-md border border-border bg-card p-0.5">
            <Button variant="ghost" size="sm" className="size-11 px-0" onClick={() => changeMonth(-1)} aria-label="Previous month"><ChevronLeft /></Button>
            <span className="min-w-28 px-2 text-center text-[12px] font-medium text-foreground">{formatMonth(month)}</span>
            <Button variant="ghost" size="sm" className="size-11 px-0" onClick={() => changeMonth(1)} aria-label="Next month"><ChevronRight /></Button>
          </div>
        }
      />

      {error && <p className="mb-4 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive" role="alert">{error}</p>}
      {loadError && <div role="alert" className="mb-4 flex items-center gap-3 text-sm text-destructive">{loadError}<Button variant="outline" onClick={() => setRetry((value) => value + 1)}>Retry</Button></div>}
      {summary?.as_of && <p className="mb-2 text-xs text-muted-foreground">{summary.as_of.slice(0, 7) === month ? "Month to date through" : "Data as of"} {summary.as_of}{loading ? " · Refreshing" : ""}</p>}
      <div className="mb-6 grid grid-cols-2 gap-x-4 gap-y-5 lg:grid-cols-4">
        {[{ label: "Budgeted", amount: totalBudgeted }, { label: "Spent including pending", amount: allSpent }, { label: allSpent > totalBudgeted ? "Over budget" : "Remaining", amount: Math.abs(totalBudgeted - allSpent) }, { label: "Uncategorized spending", amount: unassignedSpent }].map((item) => <div key={item.label} className="min-w-0 border-t border-border pt-3"><p className="text-xs text-muted-foreground">{item.label}</p><p className="mt-1 break-words text-xl font-semibold tabular-nums sm:text-2xl">{summary ? formatCurrency(item.amount) : "—"}</p></div>)}
      </div>

      {summary?.reconciliation && <details className="mb-6 border-y border-border py-3 text-xs">
        <summary className="cursor-pointer font-medium">How budget spending relates to cash flow</summary>
        <div className="mt-3 grid gap-2 sm:grid-cols-4">
          <p>Cash-flow expenses, net of refunds<br /><strong>{formatCurrency(Number(summary.reconciliation.cash_flow_expenses))}</strong></p>
          <p>Less expenses excluded from budget<br /><strong>{formatCurrency(Number(summary.reconciliation.excluded_expenses))}</strong></p>
          <p>Less assigned reimbursements<br /><strong>{formatCurrency(Number(summary.reconciliation.reimbursements))}</strong></p>
          <p>Plus categorized outgoing transfers<br /><strong>{formatCurrency(Number(summary.reconciliation.categorized_transfer_spending ?? 0))}</strong></p>
          <p>Total budget spending<br /><strong>{formatCurrency(Number(summary.reconciliation.budget_spending))}</strong></p>
        </div>
        <p className="mt-3 text-muted-foreground">Includes pending transactions and uncategorized expenses for {formatMonth(month)}. Categorized outgoing transfers count as spending; categorized incoming transfers reimburse it. Unassigned transfers, income, and credit-card payments are excluded. Leave transfers between your own accounts uncategorized.</p>
      </details>}

      <div className="mb-8 grid items-start gap-6 xl:grid-cols-2">
      <SpendingPaceChart key={month} summary={summary} month={month} budget={totalBudgeted} loading={loading && !summary} />
      <BudgetBreakdown summary={summary} loading={loading && !summary} onSelect={viewCategoryTransactions} />

      </div>

      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-3">
        <Panel className="xl:col-span-2">
          <PanelHeader title="Monthly plan" description={loading ? "Loading your budget…" : `${formatCurrency(totalSpent)} categorized · ${formatMonth(month)}`} actions={<select aria-label="Category order" value={categoryOrder} onChange={(event) => setCategoryOrder(event.target.value)} disabled={limitDraft !== null} className="h-8 rounded-md border border-border bg-background px-2 text-xs"><option value="over">Over budget first</option><option value="existing">Existing order</option><option value="group">Group by Needs / Wants / Other</option></select>} />
          {month === localMonthKey() && <p className="border-b border-border py-3 text-xs text-muted-foreground">Pace estimates extend spending so far across the full month. Fixed bills and one-time purchases may make this estimate too high; it is not a prediction of upcoming charges.</p>}
          <div className="divide-y divide-border">
            {orderedCategories.map((item, index) => {
              const budgeted = Number(item.budgeted);
              const spent = Number(item.spent);
              const pending = Number(item.pending);
              const used = spent + pending;
              const editing = limitDraft?.id === item.budget_category_id && !amountsHidden;
              const visibleLimit = editing && limitValid ? draftLimit : budgeted;
              const remaining = editing ? visibleLimit - used : Number(item.remaining);
              const ratio = visibleLimit > 0 ? Math.min(100, Math.max(0, used / visibleLimit * 100)) : used > 0 ? 100 : 0;
              const overBudget = remaining < 0;
              return <div key={item.budget_category_id} className="py-4">
                {categoryOrder === "group" && (index === 0 || orderedCategories[index - 1].group_name !== item.group_name) && <h3 className="mb-4 border-b border-border pb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{item.group_name}</h3>}
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <button type="button" onClick={() => viewCategoryTransactions(item.budget_category_id)} className="font-medium text-foreground hover:underline" aria-label={`View ${item.name} transactions`}>{item.name}</button>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">{item.group_name}{pending !== 0 ? ` · ${formatCurrency(pending)} pending` : ""}</p>
                  </div>
                  <div className="flex items-center gap-1">
                    {!amountsHidden && <Button type="button" variant="ghost" size="sm" disabled={limitDraft !== null} onClick={() => {
                      setLimitError("");
                      setLimitDraft({ id: item.budget_category_id, value: budgeted.toFixed(2), sliderMax: Math.max(100, Math.ceil(Math.max(budgeted, used) * 2)) });
                    }} aria-label={`Edit limit for ${item.name}`}>Edit limit</Button>}
                    <Button type="button" variant="ghost" size="icon-sm" className="text-destructive" disabled={limitDraft !== null} aria-label={`Delete ${item.name}`} onClick={() => { const category = categories.find((row) => row.id === item.budget_category_id); if (category) void deleteCategory(category); }}><Trash2 /></Button>
                  </div>
                </div>
                {editing && <form className="mt-3 grid gap-2 rounded-md bg-muted/50 p-3" onSubmit={(event) => { event.preventDefault(); void saveLimit(); }}
                  onKeyDown={(event) => { if (event.key === "Escape" && !savingLimit) { event.preventDefault(); setLimitDraft(null); } }}>
                  <div className="flex flex-wrap items-end gap-3">
                    <label className="min-w-36 flex-1 text-xs text-muted-foreground">Adjust limit
                      <input className="block h-9 w-full accent-primary" type="range" min="0" max={limitDraft.sliderMax} step="0.01" disabled={savingLimit}
                        value={limitValid ? Math.min(limitDraft.sliderMax, draftLimit) : 0} onChange={(event) => setLimitDraft({ ...limitDraft, value: event.target.value })} />
                    </label>
                    <label className="text-xs text-muted-foreground">Monthly budget for {item.name}
                      <input type="number" min="0" step="0.01" required value={limitDraft.value} disabled={savingLimit}
                        className="mt-1 block h-9 w-32 rounded border border-border bg-background px-2 text-right tabular-nums text-foreground"
                        onChange={(event) => setLimitDraft({ ...limitDraft, value: event.target.value })}
                        onBlur={() => { if (limitValid && draftLimit > limitDraft.sliderMax) setLimitDraft((current) => current && { ...current, sliderMax: Math.ceil(draftLimit * 2) }); }} />
                    </label>
                  </div>
                  <p className="text-xs text-muted-foreground">This category limit applies across every month. Revised monthly plan total {limitValid ? formatCurrency(totalBudgeted - budgeted + draftLimit) : "—"}.</p>
                  {limitError && <p role="alert" className="text-xs text-destructive">{limitError}</p>}
                  <div className="flex justify-end gap-2">
                    <Button type="button" size="sm" variant="ghost" disabled={savingLimit} onClick={() => setLimitDraft(null)}>Cancel</Button>
                    <Button type="submit" size="sm" disabled={!limitValid || savingLimit}>{savingLimit ? "Saving…" : "Save"}</Button>
                  </div>
                </form>}
                <div className="mt-3 flex items-baseline justify-between gap-3 text-sm">
                  <span className="tabular-nums text-foreground"><button type="button" className="rounded text-primary underline-offset-4 hover:underline" aria-label={`Preview ${item.name} spending`} onClick={() => setPreview({ id: item.budget_category_id, name: item.name, total: used })}>{formatCurrency(used)}</button> / {formatCurrency(visibleLimit)}</span>
                  <span className={overBudget ? "font-mono tabular-nums text-destructive" : "font-mono tabular-nums text-positive"}>{overBudget ? `${formatCurrency(Math.abs(remaining))} over` : `${formatCurrency(remaining)} left`}</span>
                </div>
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted" aria-label={`${item.name}: ${formatCurrency(used)} of ${formatCurrency(visibleLimit)}`}>
                  <div className={overBudget ? "h-full bg-destructive" : "h-full bg-primary"} style={{ width: `${ratio}%` }} />
                </div>
                {month === localMonthKey() && <p className="mt-1.5 text-[11px] text-muted-foreground">If spending continues at this rate: {formatCurrency(Number(item.forecast))} by month end</p>}
              </div>;
            })}
          </div>
          {!loading && summary?.categories.length === 0 && <p className="p-5 text-sm text-muted-foreground">Start with a few categories such as Groceries, Housing, and Dining.</p>}
        </Panel>

        <div className="flex flex-col gap-4">
          <Panel>
            <PanelHeader title="Review progress" description="Review new activity and confirm how each transaction should be treated." />
            <div className="py-3">
              <p className="text-2xl font-semibold text-foreground">{queue.rows ? uncategorized.length : "—"}</p>
              <p className="mt-1 text-[12px] text-muted-foreground">transactions awaiting review across all time</p>
              {queue.rows && <>{reviewTotals.map(({ status, incoming, outgoing }) => (
                <p key={status} className="mt-2 text-xs tabular-nums text-muted-foreground">
                  {status === "cleared" ? "Posted" : "Pending"} {formatCurrency(incoming)} in / {formatCurrency(outgoing)} out
                </p>
              ))}
              <a href="#transaction-review" className="mt-3 inline-block rounded text-xs font-medium text-primary underline underline-offset-4">Review {uncategorized.length} transaction{uncategorized.length === 1 ? "" : "s"}</a></>}
            </div>
          </Panel>
          <details className="border-y border-border">
            <summary className="cursor-pointer py-4 text-sm font-medium">Add category</summary>
            <form onSubmit={createCategory} className="flex flex-col gap-2 pb-4">
              <label className="text-[11px] font-medium text-muted-foreground">Category name<input required value={categoryName} onChange={(event) => setCategoryName(event.target.value)} placeholder="e.g. Pet care" className="mt-1 h-8 w-full rounded-md border border-border bg-background px-2 text-[12px] text-foreground outline-none focus:border-ring" /></label>
              <div className="grid grid-cols-2 gap-2"><label className="text-[11px] font-medium text-muted-foreground">Group<select value={groupName} onChange={(event) => setGroupName(event.target.value)} className="mt-1 h-8 w-full rounded-md border border-border bg-background px-2 text-[12px] text-foreground outline-none focus:border-ring"><option>Needs</option><option>Wants</option><option>Other</option></select></label><label className="text-[11px] font-medium text-muted-foreground">Monthly budget<input required disabled={amountsHidden} type="number" min="0" step="0.01" inputMode="decimal" value={limit} onChange={(event) => setLimit(event.target.value)} placeholder="0.00" className="mt-1 h-8 w-full rounded-md border border-border bg-background px-2 text-[12px] text-foreground outline-none focus:border-ring" /></label></div>
              <Button size="sm" type="submit" disabled={amountsHidden}><Plus /> Add category</Button>
            </form>
          </details>
        </div>
      </div>

      <div ref={reviewSection}><Panel id="transaction-review" className="mt-8 scroll-mt-4">
        <PanelHeader title="Transactions to review" description="Confirm each new transaction, change its category, or create a rule for matching activity. Incoming payments and transfers appear here too." />
        {reviewNotice && <p className="pb-2 text-sm text-positive" role="status">{reviewNotice}</p>}
        {queue.error && <div role="alert" className="flex items-center gap-3 text-sm text-destructive">{queue.error}<Button variant="outline" onClick={() => void queue.reload()}>Retry</Button></div>}
        {queue.loading && !queue.rows && <p className="py-4 text-sm text-muted-foreground">Loading review queue.</p>}
        {uncategorized.length > 0 ? <div className="divide-y divide-border">
          {uncategorized.map((transaction) => {
            const pending = pendingAssignment?.transaction.id === transaction.id ? pendingAssignment : null;
            const special = (type: string) => ["transfer", "income", "credit_card_payment"].includes(type) ? `__${type}__` : "";
            const value = pending ? pending.categoryId ?? special(pending.transactionType ?? "") : transaction.budget_category_id ?? special(transaction.type);
            return <div key={transaction.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 py-3 text-sm sm:grid-cols-[minmax(0,1fr)_minmax(12rem,1fr)_auto] sm:gap-x-4">
              <div className="row-start-1 min-w-0">
                <p className="break-words font-medium text-foreground">{transaction.merchant}</p>
                <p className="break-words text-xs text-muted-foreground">{transaction.posted_at} · {transaction.provider_category || transaction.type}{transaction.status === "pending" ? " · Pending" : ""}{transaction.ignored_from_budget ? " · Excluded" : ""}</p>
              </div>
              <div className="col-start-2 row-start-1 text-right tabular-nums sm:col-start-3">{formatCurrency(Number(transaction.amount), { sign: true })}</div>
              <select data-review-control={transaction.id} aria-label={`Treatment for ${transaction.merchant}`} value={value}
                onChange={(event) => {
                  const selected = event.target.value;
                  if (selected === "__credit_card_payment__") void applySpecialTreatment(transaction.id, "credit_card_payment");
                  else if (selected === "__transfer__") void applySpecialTreatment(transaction.id, "transfer");
                  else if (selected === "__income__") void applySpecialTreatment(transaction.id, "income");
                  else requestAssignment(transaction, selected);
                }}
                className="col-start-1 row-start-2 min-h-11 min-w-0 rounded-md border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-ring sm:col-start-2 sm:row-span-2 sm:row-start-1">
                <option value="">Choose your category</option>
                <option value="__transfer__">Transfer - exclude from cash flow</option>
                <option value="__income__">Income - exclude from budget</option>
                <option value="__credit_card_payment__">Credit card payment - exclude from budget and cash flow</option>
                {activeCategories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
              </select>
              <Button className="col-start-2 row-start-2 min-h-11 justify-self-end sm:col-start-3" type="button" variant="outline" size="sm" disabled={approving !== null} onClick={() => void approveTransaction(transaction.id)}><Check /> Approve</Button>
            </div>;
          })}
        </div> : queue.rows && <div className="flex items-center gap-2 py-5 text-sm text-positive" tabIndex={-1} data-review-control=""><Tag className="size-4" />You're all caught up. Every transaction has been reviewed.</div>}
      </Panel></div>

      {preview && !amountsHidden && <BudgetCategoryPreview {...preview} since={since} until={until} href={categoryLedger(preview.id)} onClose={() => setPreview(null)} />}

      {pendingAssignment && <DialogShell onClose={() => setPendingAssignment(null)} closeDisabled={assigning} ariaLabelledBy="merchant-rule-title" panelClassName="max-w-md">
          <div className="border-b border-border py-3"><h2 id="merchant-rule-title" className="text-sm font-semibold text-foreground">Create a merchant rule?</h2><p className="mt-1 text-xs text-muted-foreground">Automatically classify matching transactions from {pendingAssignment.transaction.merchant} as {pendingAssignment.treatmentName}. More specific rules take priority. Manually reviewed transactions stay unchanged.</p></div>
          {error && <p role="alert" className="px-4 pt-3 text-sm text-destructive">{error}</p>}
          <div className="flex flex-wrap justify-end gap-2 p-3"><Button type="button" variant="outline" size="sm" onClick={() => completeAssignment(false)} disabled={assigning}>Only this transaction</Button><Button type="button" variant="outline" size="sm" onClick={() => completeAssignment(true)} disabled={assigning}>{assigning ? "Saving…" : "Create rule"}</Button><Button type="button" size="sm" onClick={() => void completeAssignment(false, true)} disabled={assigning}>Save and next</Button></div>
      </DialogShell>}
    </PageContainer>
  );
}
