"use client";

import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { api, type ApiBudgetCategory, type ApiTransaction } from "@/lib/api-client";
import type { Account } from "@/lib/data";
import { useAmountsHidden, useCurrencyFormatter } from "@/lib/visibility";
import { Button } from "@/components/ui/button";
import { DialogShell } from "@/components/ui/dialog-shell";
import { AskMeriButton } from "@/components/ask-meri-button";

const input = "mt-1 h-11 w-full rounded-md border border-border bg-background px-3 text-sm";
const types = { expense: "Expense", income: "Income", transfer: "Transfer", credit_card_payment: "Credit card payment", contribution: "Contribution" };

export function TransactionEditDialog({ transaction, account, onClose, onAskMeriClose = onClose, onSaved, onPrevious, onNext, navigating = false, navigationError }: {
  transaction: ApiTransaction;
  account?: Account;
  onClose: () => void;
  onAskMeriClose?: () => void;
  onSaved: (transactionId: string) => void;
  onPrevious?: () => void;
  onNext?: () => void;
  navigating?: boolean;
  navigationError?: string | null;
}) {
  const [current, setCurrent] = useState(transaction);
  const [values, setValues] = useState({ posted_at: transaction.posted_at, merchant: transaction.merchant, amount: transaction.amount, type: transaction.type });
  const [categories, setCategories] = useState<ApiBudgetCategory[]>([]);
  const [budgetCategoryId, setBudgetCategoryId] = useState(transaction.budget_category_id ?? "");
  const [ignoredFromBudget, setIgnoredFromBudget] = useState(transaction.ignored_from_budget);
  const [error, setError] = useState("");
  const [categoryError, setCategoryError] = useState(false);
  const [categoryRetry, setCategoryRetry] = useState(0);
  const [loadingCategories, setLoadingCategories] = useState(true);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [discardAction, setDiscardAction] = useState<(() => void) | null>(null);
  const hidden = useAmountsHidden();
  const formatCurrency = useCurrencyFormatter();
  const locked = transaction.bank_managed ?? (Boolean(account?.institutionId) || account?.status !== "manual");
  const categoryEligible = values.type === "expense" || values.type === "transfer";
  const desiredCategory = categoryEligible ? budgetCategoryId || null : null;
  const desiredExclusion = categoryEligible && ignoredFromBudget;
  const amountChanged = !hidden && values.amount !== current.amount;
  const detailChanged = !locked && (values.posted_at !== current.posted_at || values.merchant !== current.merchant || amountChanged);
  const dirty = detailChanged || values.type !== current.type || desiredCategory !== current.budget_category_id || desiredExclusion !== current.ignored_from_budget;

  useEffect(() => {
    const controller = new AbortController();
    setLoadingCategories(true);
    setCategoryError(false);
    void api.budgets.categories(controller.signal)
      .then((result) => { if (!controller.signal.aborted) setCategories(result); })
      .catch(() => { if (!controller.signal.aborted) setCategoryError(true); })
      .finally(() => { if (!controller.signal.aborted) setLoadingCategories(false); });
    return () => controller.abort();
  }, [categoryRetry]);

  function leave(action: () => void) {
    if (saving) return;
    if (dirty) setDiscardAction(() => action);
    else action();
  }

  async function save() {
    if (saving || navigating) return;
    if (detailChanged && (!values.posted_at || !values.merchant.trim() || !values.amount || !Number.isFinite(Number(values.amount)) || Number(values.amount) === 0)) {
      setError("Enter a date, merchant and nonzero amount.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      let saved = current;
      if (detailChanged || (!locked && values.type !== current.type)) {
        saved = await api.transactions.update(transaction.id, {
          ...(values.posted_at !== current.posted_at ? { posted_at: values.posted_at } : {}),
          ...(values.merchant !== current.merchant ? { merchant: values.merchant } : {}),
          ...(amountChanged ? { amount: values.amount } : {}),
          ...(values.type !== current.type ? { type: values.type } : {}),
        });
        setCurrent((previous) => ({ ...previous, ...saved }));
      } else if (values.type !== current.type) {
        saved = await api.transactions.updateClassification(transaction.id, values.type);
        setCurrent((previous) => ({ ...previous, ...saved }));
      }
      if (desiredCategory !== saved.budget_category_id || desiredExclusion !== saved.ignored_from_budget) {
        await api.transactions.updateBudgetCategory(transaction.id, desiredCategory, desiredExclusion);
      }
      onSaved(transaction.id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to update transaction.");
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    setSaving(true);
    setError("");
    try {
      await api.transactions.delete(transaction.id);
      onSaved(transaction.id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to delete transaction.");
      setConfirmDelete(false);
    } finally {
      setSaving(false);
    }
  }

  return (
    <DialogShell onClose={() => discardAction ? setDiscardAction(null) : leave(onClose)} closeDisabled={saving} ariaLabelledBy="transaction-edit-title"
      overlayClassName="justify-end p-0" panelClassName="h-dvh max-h-none max-w-lg rounded-none border-y-0 border-r-0">
      <div className="space-y-6 p-5 sm:p-7" onKeyDown={(event) => {
        const target = event.target as HTMLElement;
        if (navigating || discardAction || confirmDelete || target.closest("input, select, textarea, [contenteditable], [role='combobox']")) return;
        const action = event.key === "ArrowLeft" ? onPrevious : event.key === "ArrowRight" ? onNext : undefined;
        if (action) { event.preventDefault(); leave(action); }
      }}>
        <header className="flex items-center justify-between gap-2 border-b border-border pb-4">
          <h2 id="transaction-edit-title" className="text-sm font-medium text-muted-foreground">Edit transaction</h2>
          <div className="flex gap-1">
            <Button size="icon" className="size-11" variant="ghost" aria-label="Previous transaction" disabled={!onPrevious || navigating || saving || !!discardAction} onClick={() => onPrevious && leave(onPrevious)}><ChevronLeft /></Button>
            <Button size="icon" className="size-11" variant="ghost" aria-label="Next transaction" disabled={!onNext || navigating || saving || !!discardAction} onClick={() => onNext && leave(onNext)}><ChevronRight /></Button>
            <Button size="icon" className="size-11" variant="ghost" aria-label="Close transaction" disabled={saving} onClick={() => leave(onClose)}><X /></Button>
          </div>
        </header>
        <div>
          <p className="break-words text-xl font-semibold">{current.merchant}</p>
          <p className="mt-1 text-3xl font-semibold tabular-nums">{formatCurrency(Number(current.amount), { sign: true })}</p>
          <p className="mt-1 break-words text-sm text-muted-foreground">{transaction.account_name ?? account?.name ?? "Account"}{transaction.account_archived ? " · Disconnected" : ""}{current.status === "pending" ? " · Pending" : ""}</p>
        </div>
        {navigating && <p role="status" className="text-sm text-muted-foreground">Loading transactions.</p>}
        {navigationError && <p role="alert" className="text-sm text-destructive">{navigationError}</p>}
        {discardAction ? <div role="alert" className="space-y-3 border-t border-border pt-4">
          <p>Discard your unsaved changes?</p>
          <div className="flex flex-wrap gap-2"><Button variant="outline" onClick={() => setDiscardAction(null)}>Keep editing</Button><Button variant="destructive" onClick={() => { setDiscardAction(null); discardAction(); }}>Discard changes</Button></div>
        </div> : <form onSubmit={(event) => { event.preventDefault(); void save(); }} className="space-y-5">
          <p className="text-sm text-muted-foreground">{locked ? "The date, merchant and amount are read-only for this transaction." : "You can correct the date, merchant and amount."}</p>
          <fieldset disabled={saving || navigating} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className="text-sm text-muted-foreground">Date<input aria-label="Transaction date" className={input} type="date" disabled={locked} value={values.posted_at} onChange={(event) => setValues({ ...values, posted_at: event.target.value })} /></label>
            <label className="text-sm text-muted-foreground">Merchant<input className={input} disabled={locked} value={values.merchant} onChange={(event) => setValues({ ...values, merchant: event.target.value })} /></label>
            <label className="text-sm text-muted-foreground">Amount{hidden ? <span className="mt-1 block py-2">Amounts hidden</span> : <input className={input} type="number" step="any" inputMode="decimal" disabled={locked} value={values.amount} onChange={(event) => setValues({ ...values, amount: event.target.value })} />}</label>
            <label className="text-sm text-muted-foreground">Transaction type<select className={input} value={values.type} onChange={(event) => setValues({ ...values, type: event.target.value as ApiTransaction["type"] })}>
              {Object.entries(types).map(([type, label]) => <option key={type} value={type}>{label}</option>)}
            </select></label>
            <label className="text-sm text-muted-foreground sm:col-span-2">Budget category<select className={input} disabled={loadingCategories || categoryError || !categoryEligible} value={categoryEligible ? budgetCategoryId : ""} onChange={(event) => setBudgetCategoryId(event.target.value)}><option value="">{categoryEligible ? "Uncategorized" : "Not included in budget"}</option>{categories.filter((category) => category.active || category.id === budgetCategoryId).map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label>
            {categoryEligible && <label className="flex min-h-11 items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={ignoredFromBudget} onChange={(event) => setIgnoredFromBudget(event.target.checked)} />Exclude from budget</label>}
          </fieldset>
          {categoryError && <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">Unable to load budget categories.<Button type="button" variant="outline" onClick={() => setCategoryRetry((value) => value + 1)}>Retry categories</Button></div>}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <div className="flex flex-wrap gap-2 border-t border-border pt-4">
            <Button type="submit" disabled={saving || navigating || !dirty}>{saving ? "Saving…" : "Save changes"}</Button>
            <Button type="button" variant="outline" disabled={saving} onClick={() => leave(onClose)}>Cancel</Button>
            <AskMeriButton
              question={`How is my ${current.merchant} transaction on ${current.posted_at} reflected in my cash flow and budget?`}
              disabled={saving || navigating || confirmDelete}
              beforeOpen={(openDraft) => leave(() => { onAskMeriClose(); openDraft(); })}
            />
          </div>
          {confirmDelete ? <div className="space-y-3 border-t border-border pt-4">
            <p className="text-sm">Delete this transaction everywhere in Meridian?</p>
            <div className="flex flex-wrap gap-2"><Button type="button" variant="destructive" onClick={() => void remove()} disabled={saving}>Confirm delete</Button><Button type="button" variant="ghost" onClick={() => setConfirmDelete(false)} disabled={saving}>Keep</Button></div>
          </div> : <Button type="button" variant="ghost" className="text-destructive" onClick={() => setConfirmDelete(true)} disabled={saving}>Delete transaction</Button>}
        </form>}
      </div>
    </DialogShell>
  );
}
