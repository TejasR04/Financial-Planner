"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Search,
  CornerDownLeft,
  LayoutDashboard,
  Wallet,
  ReceiptText,
  TrendingUp,
  CircleDollarSign,
  Landmark,
  Sparkles,
  Settings,
  Plus,
  Download,
  Sun,
  Moon,
  type LucideIcon,
} from "lucide-react";
import { useTheme } from "@/components/theme-provider";
import { api, type ApiTransaction } from "@/lib/api-client";
import { confirmVisibleExport, useCurrencyFormatter } from "@/lib/visibility";
import { DialogShell } from "@/components/ui/dialog-shell";
import { TransactionEditDialog } from "@/components/transaction-edit-dialog";
import { useAccountsData, useDataRefresh } from "@/lib/data-provider";
import { exportAllTransactionsCsv } from "@/lib/transaction-export";
import { cn } from "@/lib/utils";

type Command = {
  id: string;
  label: string;
  group: string;
  icon: LucideIcon;
  keywords?: string;
  detail?: string;
  run: () => void;
};

export function CommandPalette({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const { theme, toggle } = useTheme();
  const accounts = useAccountsData();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [merchantResults, setMerchantResults] = useState<{ query: string; rows: ApiTransaction[]; failed?: boolean }>();
  const [drawer, setDrawer] = useState<{ rows: ApiTransaction[]; index: number }>();
  const [exportError, setExportError] = useState(false);
  const [exporting, setExporting] = useState(false);
  const activeRef = useRef<HTMLButtonElement>(null);
  const refresh = useDataRefresh();
  const formatCurrency = useCurrencyFormatter();
  const search = query.trim();
  const waiting = search.length >= 2 && merchantResults?.query !== search;

  useEffect(() => {
    if (!open || search.length < 2) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const { data } = await api.transactions.list({ search, limit: 40 }, controller.signal);
        const merchantQuery = search.toLowerCase().replace(/\s+/g, " ");
        const rows = data.filter((row) => row.merchant.toLowerCase().replace(/\s+/g, " ").includes(merchantQuery));
        if (!controller.signal.aborted) setMerchantResults({ query: search, rows });
      } catch {
        if (!controller.signal.aborted) setMerchantResults({ query: search, rows: [], failed: true });
      }
    }, 240);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [open, search]);


  const commands = useMemo<Command[]>(() => {
    const go = (href: string) => () => {
      router.push(href);
      onOpenChange(false);
    };
    return [
      {
        id: "nav-overview",
        label: "Go to Overview",
        group: "Navigation",
        icon: LayoutDashboard,
        run: go("/"),
      },
      {
        id: "nav-accounts",
        label: "Go to Accounts",
        group: "Navigation",
        icon: Wallet,
        run: go("/accounts"),
      },
      {
        id: "nav-transactions",
        label: "Go to Transactions",
        group: "Navigation",
        icon: ReceiptText,
        run: go("/transactions"),
      },
      {
        id: "nav-budget",
        label: "Go to Budget",
        group: "Navigation",
        icon: CircleDollarSign,
        run: go("/budget"),
      },
      {
        id: "nav-investments",
        label: "Go to Investments",
        group: "Navigation",
        icon: Landmark,
        run: go("/investments"),
      },
      {
        id: "nav-projections",
        label: "Go to Projections",
        group: "Navigation",
        icon: TrendingUp,
        run: go("/projections"),
      },
      {
        id: "nav-insights",
        label: "Go to Insights",
        group: "Navigation",
        icon: Sparkles,
        run: go("/insights"),
      },
      {
        id: "nav-settings",
        label: "Go to Settings",
        group: "Navigation",
        icon: Settings,
        run: go("/settings"),
      },
      {
        id: "act-link",
        label: "Link a new account",
        group: "Actions",
        icon: Plus,
        run: () => { router.push("/accounts?link=1"); onOpenChange(false); },
      },
      {
        id: "act-export",
        label: "Export all transactions (CSV)",
        group: "Actions",
        icon: Download,
        run: () => {
          if (exporting || !confirmVisibleExport()) return;
          setExporting(true);
          setExportError(false);
          void exportAllTransactionsCsv(accounts)
            .then(() => onOpenChange(false))
            .catch(() => setExportError(true))
            .finally(() => setExporting(false));
        },
      },
      {
        id: "act-theme",
        label:
          theme === "dark" ? "Switch to light theme" : "Switch to dark theme",
        group: "Actions",
        icon: theme === "dark" ? Sun : Moon,
        keywords: "dark light appearance",
        run: () => {
          toggle();
          onOpenChange(false);
        },
      },
    ];
  }, [router, onOpenChange, theme, toggle, accounts, exporting]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands;
    const matches = commands.filter((c) =>
      `${c.label} ${c.group} ${c.keywords ?? ""}`.toLowerCase().includes(q),
    );
    if (merchantResults?.query !== search) return matches;
    const merchants = new Map<string, ApiTransaction[]>();
    for (const row of merchantResults.rows) {
      const key = row.merchant.toLowerCase();
      const rows = merchants.get(key) ?? [];
      rows.push(row);
      merchants.set(key, rows);
    }
    for (const rows of merchants.values()) {
      for (const [index, row] of rows.entries()) {
        matches.push({
          id: `transaction-${row.id}`,
          label: row.merchant,
          detail: `${row.posted_at} · ${formatCurrency(Number(row.amount))}`,
          group: `Merchant · ${rows[0].merchant}`,
          icon: ReceiptText,
          run: () => {
            setDrawer({ rows, index });
            onOpenChange(false);
          },
        });
      }
    }
    return matches;
  }, [commands, query, search, merchantResults, formatCurrency, onOpenChange]);

  useEffect(() => {
    if (open) {
      setQuery("");
      setActive(0);
      setMerchantResults(undefined);
      setExportError(false);
    }
  }, [open]);

  useEffect(() => {
    setActive(0);
  }, [query]);

  useEffect(() => {
    activeRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [active]);

  if (drawer && !open) {
    const transaction = drawer.rows[drawer.index];
    return (
      <TransactionEditDialog
        key={transaction.id}
        transaction={transaction}
        account={accounts.find((account) => account.id === transaction.account_id)}
        onClose={() => setDrawer(undefined)}
        onSaved={() => { refresh(); setDrawer(undefined); }}
        onPrevious={drawer.index > 0 ? () => setDrawer({ ...drawer, index: drawer.index - 1 }) : undefined}
        onNext={drawer.index < drawer.rows.length - 1 ? () => setDrawer({ ...drawer, index: drawer.index + 1 }) : undefined}
      />
    );
  }

  if (!open) return null;

  const groups = filtered.reduce<Record<string, Command[]>>((acc, c) => {
    (acc[c.group] ??= []).push(c);
    return acc;
  }, {});

  let runningIndex = -1;

  return (
    <DialogShell ariaLabel="Search Meridian" onClose={() => onOpenChange(false)}
      overlayClassName="items-start pt-[12dvh]" panelClassName="max-w-[560px] overflow-hidden">
      <div onKeyDown={(event) => {
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          const direction = event.key === "ArrowDown" ? 1 : -1;
          setActive((index) => Math.max(0, Math.min(index + direction, filtered.length - 1)));
        } else if (event.key === "Enter" && event.target instanceof HTMLInputElement) {
          event.preventDefault();
          filtered[active]?.run();
        }
      }}>
        <div className="flex items-center gap-2.5 border-b border-border px-3.5">
          <Search className="size-4 shrink-0 text-muted-foreground" />
          <input
            aria-label="Search commands and merchants"
            autoComplete="off"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search commands and merchants…"
            className="h-11 w-full bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
          />
          <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
            ESC
          </kbd>
        </div>

        {merchantResults?.query === search && merchantResults.failed && (
          <p role="status" className="px-4 py-2 text-xs text-muted-foreground">Merchant results could not load.</p>
        )}
        {exporting && <p role="status" className="px-4 py-2 text-xs text-muted-foreground">Preparing the full export…</p>}
        {exportError && <p role="alert" className="px-4 py-2 text-xs text-destructive">The full export failed. Try again.</p>}
        <div className="max-h-[min(340px,65dvh)] overflow-y-auto p-1.5">
          {filtered.length === 0 ? (
            <p className="px-3 py-6 text-center text-sm text-muted-foreground">
              {waiting ? "Searching merchants…" : <>No results for &ldquo;{query}&rdquo;</>}
            </p>
          ) : (
            Object.entries(groups).map(([group, items]) => (
              <div key={group} className="mb-1">
                <p className="wrap-anywhere px-2.5 py-1.5 text-[10px] font-medium uppercase tracking-wider text-muted-foreground/70">
                  {group}
                </p>
                {items.map((c) => {
                  runningIndex += 1;
                  const idx = runningIndex;
                  const Icon = c.icon;
                  const isActive = idx === active;
                  return (
                    <button
                      key={c.id}
                      ref={isActive ? activeRef : undefined}
                      type="button"
                      onMouseEnter={() => setActive(idx)}
                      onClick={() => c.run()}
                      className={cn(
                        "flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-[13px] transition-colors pointer-coarse:min-h-11",
                        isActive
                          ? "bg-accent text-accent-foreground"
                          : "text-foreground",
                      )}
                    >
                      <Icon
                        className={cn(
                          "size-4 shrink-0",
                          isActive ? "text-primary" : "text-muted-foreground",
                        )}
                      />
                      <span className="flex min-w-0 flex-1 flex-col sm:flex-row sm:items-center sm:justify-between sm:gap-2">
                        <span className="truncate">{c.label}</span>
                        {c.detail && <span className="text-xs text-muted-foreground wrap-anywhere sm:shrink-0">{c.detail}</span>}
                      </span>
                      {isActive && (
                        <CornerDownLeft className="size-3.5 text-muted-foreground" />
                      )}
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>
      </div>
    </DialogShell>
  );
}
