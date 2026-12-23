"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { Ellipsis, Eye, EyeOff, Menu, Moon, PanelLeft, RefreshCw, Search, Sun, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DialogShell } from "@/components/ui/dialog-shell";
import { PlaidLinkButton } from "@/components/plaid-link-button";
import { KeyboardShortcut } from "@/components/keyboard-shortcut";
import { useTheme } from "@/components/theme-provider";
import { ApiError } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";
import { useDataRefresh, useInstitutionsData } from "@/lib/data-provider";
import { requestDataRefresh } from "@/lib/plaid-sync";
import { setAmountsHidden, useAmountsHidden } from "@/lib/visibility";
import { navGroups } from "@/lib/nav";

const pages = navGroups.flatMap(group => group.items);
const iconButton = "grid size-11 shrink-0 place-items-center rounded-md hover:bg-muted hover:text-primary min-[931px]:pointer-fine:size-9";
const dateFormat = new Intl.DateTimeFormat("en-US", { dateStyle: "full" });
const timeFormat = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" });

function Today() {
  const [date, setDate] = useState("");
  useEffect(() => {
    const update = () => setDate(dateFormat.format(new Date()));
    update();
    const timer = window.setInterval(update, 60_000);
    return () => window.clearInterval(timer);
  }, []);
  return date && <span className="hidden items-center gap-4 min-[1101px]:inline-flex"><span aria-hidden="true" className="text-muted-foreground/55">/</span>{date}</span>;
}

type SyncStatus = { message: string; failure?: string; banks: string[]; prices: string[] };

export function Topbar({ onOpenCommand, onOpenNavigation, onToggleSidebar, collapsed }: {
  onOpenCommand: () => void;
  onOpenNavigation: () => void;
  onToggleSidebar: () => void;
  collapsed: boolean;
}) {
  const { isDemo, toggleDemo } = useAuth();
  const pathname = usePathname();
  const { theme, toggle } = useTheme();
  const hidden = useAmountsHidden();
  const refresh = useDataRefresh();
  const institutions = useInstitutionsData();
  const [toolsOpen, setToolsOpen] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [status, setStatus] = useState<SyncStatus | null>(null);
  const title = pages.find(page => page.href === pathname)?.label ?? "Settings";
  const lastSync = Math.max(...institutions.flatMap(item => item.lastSyncedAt ? [Date.parse(item.lastSyncedAt)] : []).filter(Number.isFinite));
  const latest = Number.isFinite(lastSync) ? new Date(lastSync) : null;
  const syncLabel = syncing ? "Syncing…" : latest
    ? `Synced ${latest.toDateString() === new Date().toDateString() ? timeFormat.format(latest) : latest.toLocaleDateString("en-US", { month: "short", day: "numeric" })}`
    : "Sync";

  async function syncAll() {
    setSyncing(true);
    setStatus(null);
    try {
      const result = await requestDataRefresh();
      const banks = result.institutions.flatMap(item => item.error || item.warning ? [`${item.institution_name}: ${item.error || item.warning}`] : []);
      const prices = Object.entries(result.market.errors).map(([symbol, error]) => `${symbol}: ${error}`);
      refresh();
      setStatus({
        banks, prices,
        message: banks.length || prices.length ? "Some updates need attention"
          : result.institutions.length || result.market.holdings_updated || result.contributions_applied
            ? `Updated ${result.institutions.length} institutions · ${result.market.holdings_updated} holdings · ${result.contributions_applied} contributions`
            : "Nothing to sync",
      });
    } catch (error) {
      setStatus({ message: "Sync failed", failure: error instanceof ApiError ? error.message : undefined, banks: [], prices: [] });
    } finally {
      setSyncing(false);
    }
  }

  return (
    <>
      <header className="sticky top-0 z-30 flex h-[58px] items-center justify-between gap-1 border-b border-border bg-background text-[13px] tracking-[-0.005em] text-muted-foreground min-[931px]:h-[68px] [&_svg]:size-[18px] [&_svg]:stroke-[1.65]">
        <div className="flex min-w-0 items-center gap-1 min-[731px]:gap-4">
          <button type="button" className={`${iconButton} -ml-3 min-[931px]:hidden`} aria-label="Open navigation" aria-haspopup="dialog" onClick={onOpenNavigation}><Menu /></button>
          <button type="button" className={`${iconButton} -ml-2 hidden! min-[931px]:grid!`} aria-expanded={!collapsed}
            aria-label={collapsed ? "Expand navigation" : "Collapse navigation"} title={collapsed ? "Show sidebar" : "Hide sidebar"} onClick={onToggleSidebar}><PanelLeft /></button>
          <span className="truncate text-sm font-[550] text-foreground">{title}</span>
          <Today />
        </div>
        <div className="-mr-2 flex shrink-0 items-center min-[731px]:gap-1">
          <button type="button" onClick={onOpenCommand} aria-label="Search or run a command" aria-keyshortcuts="Control+k Meta+k"
            className="flex size-11 items-center justify-center gap-2 rounded-md hover:text-primary min-[731px]:w-auto min-[731px]:pr-3">
            <Search /><span className="hidden min-[731px]:inline">Search</span>
            <span className="hidden min-[731px]:inline-flex"><KeyboardShortcut keyName="K" /></span>
          </button>
          <span className="mr-1 hidden h-5 border-r border-border min-[731px]:inline" />
          <button type="button" className={iconButton} aria-label={hidden ? "Show amounts" : "Hide amounts"} title={hidden ? "Show amounts" : "Hide amounts"}
            onClick={() => setAmountsHidden(!hidden)}>
            {hidden ? <EyeOff /> : <Eye />}
          </button>
          <button type="button" className="flex size-11 items-center justify-center gap-2 rounded-md hover:text-primary disabled:opacity-50 min-[731px]:w-auto min-[731px]:px-2"
            aria-label="Sync all financial data" title={isDemo ? "Sync is disabled in demo mode" : latest ? `Most recent institution sync ${latest.toLocaleString()}. Sync all financial data` : "Sync linked institutions and ticker prices"}
            onClick={() => void syncAll()} disabled={isDemo || syncing}>
            <RefreshCw className={syncing ? "animate-spin" : undefined} /><span className="hidden min-[731px]:inline">{syncLabel}</span>
          </button>
          <button type="button" aria-haspopup="dialog" aria-label="More actions" title="Theme, bank connections and demo mode" className={iconButton} onClick={() => setToolsOpen(true)}><Ellipsis /></button>
        </div>
      </header>
      {status && (
        <div role="status" className="flex items-start justify-between gap-3 border-b border-border py-3 text-[13px] text-muted-foreground">
          <div className="min-w-0 wrap-anywhere">
            <p className="font-medium text-foreground">{hidden ? status.message : status.failure ?? status.message}</p>
            {!hidden && ([["Institutions", status.banks], ["Ticker prices", status.prices]] as const).map(([label, errors]) => errors.length > 0 && (
              <div key={label} className="mt-2">
                <strong>{label}</strong>
                <ul>{errors.map((issue, index) => <li key={index}>{issue}</li>)}</ul>
              </div>
            ))}
            {!!(status.banks.length || status.prices.length) && <p className="mt-2">{hidden ? "Show amounts to see sync details." : "Existing values were retained where updates failed."}</p>}
          </div>
          <button type="button" onClick={() => setStatus(null)} aria-label="Dismiss sync result" className={iconButton}><X className="size-4" /></button>
        </div>
      )}
      {toolsOpen && (
        <DialogShell ariaLabel="More actions" onClose={() => setToolsOpen(false)} panelClassName="max-w-sm p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-xl font-semibold tracking-tight">More actions</h2>
            <button type="button" aria-label="Close actions" className={iconButton} onClick={() => setToolsOpen(false)}><X className="size-5" /></button>
          </div>
          <div className="grid gap-2">
            <PlaidLinkButton className="h-11 w-full" />
            <Button variant="outline" className="h-11" aria-label="Toggle theme" onClick={toggle}>
              {theme === "dark" ? <Sun /> : <Moon />} Use {theme === "dark" ? "light" : "dark"} theme
            </Button>
            <Button variant="ghost" className="h-11" aria-pressed={isDemo} onClick={() => { setStatus(null); setToolsOpen(false); toggleDemo(); }}>
              {isDemo ? "Exit demo" : "Demo mode"}
            </Button>
          </div>
        </DialogShell>
      )}
    </>
  );
}
