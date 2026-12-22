"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowDownLeft, ArrowLeftRight, BriefcaseBusiness, ChevronRight, Coffee, CreditCard, House, Package, ShoppingBasket, TrainFront, Zap } from "lucide-react";
import { useAccountsData, useDataRefresh, useTransactionsData } from "@/lib/data-provider";
import { useCurrencyFormatter } from "@/lib/visibility";
import { Button } from "./ui/button";
import { TransactionEditDialog } from "./transaction-edit-dialog";
import type { ApiTransaction } from "@/lib/api-client";
import type { Transaction } from "@/lib/data";

function merchantIcon(transaction: Transaction) {
  if (transaction.type === "income") return BriefcaseBusiness;
  if (transaction.type === "transfer") return ArrowLeftRight;
  if (transaction.type === "credit_card_payment") return CreditCard;
  if (transaction.type === "contribution") return ArrowDownLeft;
  const name = `${transaction.category} ${transaction.merchant}`.toLowerCase();
  if (/grocery|groceries|market/.test(name)) return ShoppingBasket;
  if (/dining|cafe|coffee|restaurant/.test(name)) return Coffee;
  if (/transport|metro|transit/.test(name)) return TrainFront;
  if (/utilities|electric/.test(name)) return Zap;
  if (/housing|rent|mortgage/.test(name)) return House;
  return Package;
}

export function TransactionsTable() {
  const transactions = useTransactionsData().slice(0, 8);
  const accounts = useAccountsData();
  const refresh = useDataRefresh();
  const formatCurrency = useCurrencyFormatter();
  const [expanded, setExpanded] = useState(false);
  const [selected, setSelected] = useState<ApiTransaction | null>(null);
  const source = transactions.flatMap(({ record }) => record ? [record] : []);
  const index = selected ? source.findIndex(({ id }) => id === selected.id) : -1;
  const viewAll = <Link href="/transactions?since=&until=" className="flex min-h-11 items-center gap-1 text-sm font-medium text-primary hover:underline">View all <ChevronRight size={14} /></Link>;

  return <>
    {transactions.length ? <ul className="divide-y divide-border">
      {transactions.map((transaction, rowIndex) => {
        const Icon = merchantIcon(transaction);
        const label = <><span className="flex min-w-0 items-center gap-2.5"><span className="grid size-8 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground"><Icon aria-hidden size={16} /></span><span className="min-w-0">
          <span className="block break-words font-medium">{transaction.merchant}</span>
          <span className="block break-words text-xs text-muted-foreground">{transaction.date} · {transaction.account}{transaction.status === "pending" ? " · Pending" : ""}</span>
        </span></span><span className="shrink-0 text-right">
          <span className="block font-medium tabular-nums">{formatCurrency(transaction.amount, { sign: true })}</span>
          <span className="hidden text-xs text-muted-foreground sm:block">{transaction.category}</span>
        </span></>;
        return <li key={transaction.id} className={!expanded && rowIndex >= 4 ? "hidden xl:block" : undefined}>
          {transaction.record ? <button type="button" className="flex min-h-12 w-full items-center justify-between gap-3 py-2 text-left text-sm hover:bg-muted/40" onClick={() => setSelected(transaction.record!)}>{label}</button>
            : <div className="flex min-h-12 items-center justify-between gap-3 py-2 text-sm">{label}</div>}
        </li>;
      })}
    </ul> : <p className="py-5 text-sm text-muted-foreground">No recent transactions.</p>}
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-1">
      {viewAll}
      {transactions.length > 4 && <Button variant="ghost" className="min-h-11 xl:hidden" aria-expanded={expanded} onClick={() => setExpanded((value) => !value)}>{expanded ? "Show fewer" : "Show more"}</Button>}
    </div>
    {selected && <TransactionEditDialog key={selected.id} transaction={selected} account={accounts.find(({ id }) => id === selected.account_id)}
      onClose={() => setSelected(null)} onSaved={() => { setSelected(null); refresh(); }}
      onPrevious={index > 0 ? () => setSelected(source[index - 1]) : undefined}
      onNext={index >= 0 && index + 1 < source.length ? () => setSelected(source[index + 1]) : undefined} />}
  </>;
}
