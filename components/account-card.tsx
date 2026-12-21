"use client";

import {
  Landmark,
  LineChart,
  PiggyBank,
  CreditCard,
  Building2,
  CircleDollarSign,
  ArrowUpRight,
  ArrowDownRight,
  type LucideIcon,
} from "lucide-react";
import { type Account, formatPercent } from "@/lib/data";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { useAmountsHidden, useCurrencyFormatter } from "@/lib/visibility";

const typeIcon: Record<Account["type"], LucideIcon> = {
  Investment: LineChart,
  Depository: Landmark,
  Retirement: PiggyBank,
  Credit: CreditCard,
  Loan: CircleDollarSign,
  Property: Building2,
};

const statusBadge: Record<
  Account["status"],
  { label: string; variant: "positive" | "warning" | "outline" }
> = {
  connected: { label: "Connected", variant: "positive" },
  attention: { label: "Needs attention", variant: "warning" },
  manual: { label: "Manual", variant: "outline" },
};

export function AccountCard({ account, actions, onBalanceClick }: { account: Account; actions?: React.ReactNode; onBalanceClick?: () => void }) {
  const Icon = typeIcon[account.type];
  const formatCurrency = useCurrencyFormatter();
  const amountsHidden = useAmountsHidden();
  const badge = statusBadge[account.status];

  return (
    <div className="flex min-w-0 flex-col border-b border-border py-3 last:border-0">
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted/60 text-muted-foreground">
            <Icon className="size-4" />
          </span>
          <div>
            <p className="break-words font-medium text-foreground">
              {account.name}
            </p>
            <p className="break-words text-xs text-muted-foreground">
              {account.institution ? `${account.institution} · ` : ""}
              <span className="font-mono">••{account.mask}</span>
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <Badge variant={badge.variant}>{badge.label}</Badge>
        </div>
      </div>

      <div className="mt-3.5 flex items-end justify-between">
        <div>
          {onBalanceClick ? <button type="button" onClick={onBalanceClick} aria-label={`Account details for ${account.name}`} className="min-h-11 text-left text-lg font-semibold tabular-nums text-primary underline-offset-4 hover:underline">{formatCurrency(account.balance)}</button>
            : <p className="text-lg font-semibold tabular-nums">{formatCurrency(account.balance)}</p>}
          <div className="mt-0.5 flex items-center gap-2 text-[11px]">
            {!amountsHidden && account.change != null && (
              <span
                className={cn(
                  "inline-flex items-center gap-0.5 font-medium tabular-nums",
                  account.change >= 0 ? "text-positive" : "text-destructive",
                )}
              >
                {account.change >= 0 ? (
                  <ArrowUpRight className="size-3" />
                ) : (
                  <ArrowDownRight className="size-3" />
                )}
                {formatPercent(Math.abs(account.change))}
              </span>
            )}
            <span className="text-muted-foreground">· {account.institutionId ? "Synced" : "Updated"} {account.updated}</span>
          </div>
        </div>
        {!amountsHidden && account.apy != null && (
          <div className="text-right">
            <p className="text-[10px] uppercase tracking-wide text-muted-foreground">
              APY
            </p>
            <p className="text-sm font-medium text-foreground tabular-nums">
              {account.apy}%
            </p>
          </div>
        )}
      </div>
      {actions && <div className="mt-2">{actions}</div>}
    </div>
  );
}
