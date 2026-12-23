"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Archive, ChevronRight, Pencil, Plus, RefreshCw, Unlink } from "lucide-react";
import { FinancialDetailsDialog } from "@/components/financial-details-dialog";
import { DebtPlanDialog } from "@/components/debt-plan-dialog";
import { PageContainer, PageHeader } from "@/components/page-container";
import { Panel, PanelHeader } from "@/components/panel";
import { AccountCard } from "@/components/account-card";
import { ManualAccountDialog } from "@/components/manual-account-dialog";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/lib/auth-context";
import { PlaidLinkButton } from "@/components/plaid-link-button";
import type { Account, Institution } from "@/lib/data";
import { useAmountsHidden, useCurrencyFormatter } from "@/lib/visibility";
import { formatTimestamp } from "@/lib/dashboard-data-helpers";
import { ApiError, api } from "@/lib/api-client";
import { useAccountsData, useDataRefresh, useInstitutionsData } from "@/lib/data-provider";
import { requestDataRefresh } from "@/lib/plaid-sync";

type SyncFeedback = { tone: "success" | "warning" | "error"; message: string } | null;

const isLiabilityGroup = (account: Account) =>
  (account.type === "Credit" || account.type === "Loan") && (!account.institutionId || account.balance <= 0);

function institutionStatusLabel(institution: Institution) {
  if (institution.status === "healthy") return "Healthy";
  if (institution.status === "partial") return "Partial sync";
  if (institution.status === "action_required") return "Action required";
  return "Sync failed";
}

export default function AccountsPage() {
  const { isDemo } = useAuth();
  const accounts = useAccountsData();
  const formatCurrency = useCurrencyFormatter();
  const amountsHidden = useAmountsHidden();
  const institutions = useInstitutionsData();
  const refreshData = useDataRefresh();
  const router = useRouter();
  const searchParams = useSearchParams();
  const selectedInstitutionId = searchParams.get("institution");
  const linkRequested = searchParams.get("link") === "1";
  const [syncing, setSyncing] = useState(false);
  const [syncFeedback, setSyncFeedback] = useState<SyncFeedback>(null);
  const [manualDialogOpen, setManualDialogOpen] = useState(false);
  const [editingAccount, setEditingAccount] = useState<Account | null>(null);
  const [detailsAccount, setDetailsAccount] = useState<Account | null>(null);
  const [debtPlanOpen, setDebtPlanOpen] = useState(false);
  const [pendingActionId, setPendingActionId] = useState<string | null>(null);
  const [expandedInstitutions, setExpandedInstitutions] = useState<Record<string, boolean>>({});
  const [institutionErrors, setInstitutionErrors] = useState<Record<string, string>>({});
  const [institutionWarnings, setInstitutionWarnings] = useState<Record<string, string>>({});
  const [tickerErrors, setTickerErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (amountsHidden) {
      setManualDialogOpen(false);
      setEditingAccount(null);
      setDetailsAccount(null);
      setDebtPlanOpen(false);
    }
  }, [amountsHidden]);

  const visibleAccounts = selectedInstitutionId
    ? accounts.filter((account) => account.institutionId === selectedInstitutionId)
    : accounts;
  const assetAccounts = visibleAccounts.filter((account) => !isLiabilityGroup(account));
  const liabilityAccounts = visibleAccounts.filter(isLiabilityGroup);
  const debtPlanAccounts = liabilityAccounts.filter((account) => account.balance !== 0);
  const assets = assetAccounts.reduce((sum, account) => sum + account.balance, 0);
  const liabilities = liabilityAccounts.reduce((sum, account) => sum + Math.abs(account.balance), 0);
  const net = visibleAccounts.reduce((sum, account) => sum + account.balance, 0);
  const linkedCount = visibleAccounts.filter((account) => account.institutionId).length;
  const manualCount = visibleAccounts.length - linkedCount;

  const syncAll = useCallback(async () => {
    setSyncing(true);
    setSyncFeedback(null);
    try {
      const result = await requestDataRefresh();
      refreshData();
      const institutionFailures = result.institutions.filter((institution) => institution.error);
      setInstitutionErrors(Object.fromEntries(institutionFailures.map((institution) => [institution.institution_id, institution.error!])));
      const warnings = result.institutions.filter(item => item.warning);
      setInstitutionWarnings(Object.fromEntries(warnings.map(item => [item.institution_id, item.warning!])));
      setTickerErrors(result.market.errors);
      if (institutionFailures.length || Object.keys(result.market.errors).length) {
        setSyncFeedback({ tone: "error", message: "Sync completed with errors. Previous values were retained for sources that failed." });
      } else if (warnings.length) {
        setSyncFeedback({ tone: "warning", message: "Some balances were unavailable. Expand the affected institution for details." });
      } else if (result.institutions.length === 0 && result.market.holdings_updated === 0 && result.contributions_applied === 0) {
        setSyncFeedback({ tone: "success", message: "No linked institutions, automatic ticker holdings, or due contributions to sync." });
      } else {
        setSyncFeedback({ tone: "success", message: `Synced ${result.institutions.length} linked institution${result.institutions.length === 1 ? "" : "s"}, ${result.market.holdings_updated} ticker holding${result.market.holdings_updated === 1 ? "" : "s"}, and ${result.contributions_applied} due contribution${result.contributions_applied === 1 ? "" : "s"}.` });
      }
    } catch (error) {
      setSyncFeedback({ tone: "error", message: error instanceof ApiError ? error.message : "Couldn't sync your linked institutions. Try again." });
    } finally {
      setSyncing(false);
    }
  }, [refreshData]);

  const syncInstitution = async (institution: Institution) => {
    const account = accounts.find((item) => item.institutionId === institution.id);
    if (!account) return;
    setPendingActionId(institution.id);
    setExpandedInstitutions((current) => ({ ...current, [institution.id]: true }));
    setSyncFeedback(null);
    try {
      const result = await api.accounts.sync(account.id);
      refreshData();
      setInstitutionErrors((current) => ({ ...current, [institution.id]: result.error ?? "" }));
      setInstitutionWarnings(current => ({ ...current, [institution.id]: result.warning ?? "" }));
      if (!result.error && !result.warning) setSyncFeedback({ tone: "success", message: `${institution.name} synced successfully.` });
    } catch (error) {
      setInstitutionErrors((current) => ({ ...current, [institution.id]: error instanceof ApiError ? error.message : `Couldn't sync ${institution.name}.` }));
    } finally {
      setPendingActionId(null);
    }
  };

  const unlinkInstitution = async (institution: Institution) => {
    if (!window.confirm(`Unlink ${institution.name}? Its accounts will be archived and removed from your plan.`)) return;
    setPendingActionId(institution.id);
    try {
      await api.accounts.unlinkInstitution(institution.id);
      refreshData();
      if (selectedInstitutionId === institution.id) router.replace("/accounts");
      setSyncFeedback({ tone: "success", message: `${institution.name} was unlinked. Its previous accounts are archived.` });
    } catch (error) {
      setSyncFeedback({ tone: "error", message: error instanceof ApiError ? error.message : `Couldn't unlink ${institution.name}.` });
    } finally {
      setPendingActionId(null);
    }
  };

  const archiveAccount = async (account: Account) => {
    const action = account.institutionId ? "Disconnect" : "Archive";
    const explanation = account.institutionId
      ? " This removes the account from your active plan while preserving its history; the rest of the institution stays linked."
      : " This hides the account from your active plan while preserving its history.";
    if (!window.confirm(`${action} ${account.name}?${explanation}`)) return;
    setPendingActionId(account.id);
    try {
      await api.accounts.archive(account.id);
      refreshData();
    } catch (error) {
      setSyncFeedback({ tone: "error", message: error instanceof ApiError ? error.message : `Couldn't ${action.toLowerCase()} ${account.name}.` });
    } finally {
      setPendingActionId(null);
    }
  };

  const cardActions = (account: Account) => (
    <div className="flex flex-wrap items-center gap-1">
      {!amountsHidden && <Button variant="ghost" size="sm" aria-label={`${account.institutionId ? "Rename" : "Edit"} ${account.name}`} onClick={() => { setEditingAccount(account); setManualDialogOpen(true); }}><Pencil />{account.institutionId ? "Rename" : "Edit"}</Button>}
      {account.institutionId && <>
        <Button variant="ghost" size="sm" aria-label={`Sync ${account.name}`} onClick={() => { const institution = institutions.find((item) => item.id === account.institutionId); if (institution) void syncInstitution(institution); }} disabled={isDemo || pendingActionId !== null || syncing}>
          <RefreshCw className={pendingActionId === account.institutionId ? "animate-spin" : undefined} />Sync
        </Button>
        <PlaidLinkButton label="Update access" institutionId={account.institutionId} size="xs" variant="ghost" />
      </>}
      <Button variant="ghost" size="sm" className="ml-auto text-destructive" aria-label={`${account.institutionId ? "Disconnect" : "Archive"} ${account.name}`} onClick={() => void archiveAccount(account)} disabled={(isDemo && !!account.institutionId) || pendingActionId !== null || syncing}>
        {account.institutionId ? <Unlink /> : <Archive />}{account.institutionId ? "Disconnect" : "Archive"}
      </Button>
    </div>
  );

  const renderedInstitutions = selectedInstitutionId ? institutions.filter((institution) => institution.id === selectedInstitutionId) : institutions;

  return (
    <PageContainer>
      <ManualAccountDialog open={manualDialogOpen && !amountsHidden} account={editingAccount} onClose={() => { setManualDialogOpen(false); setEditingAccount(null); }} />
      <FinancialDetailsDialog account={amountsHidden ? null : detailsAccount} onClose={() => setDetailsAccount(null)} />
      {debtPlanOpen && !amountsHidden && <DebtPlanDialog accounts={debtPlanAccounts} onClose={() => setDebtPlanOpen(false)} />}
      <PageHeader
        title="Accounts"
        description={`${visibleAccounts.length} account${visibleAccounts.length === 1 ? "" : "s"} · ${linkedCount} linked · ${manualCount} manual · USD`}
        actions={<>{!amountsHidden && debtPlanAccounts.length > 0 && <Button variant="outline" size="sm" onClick={() => setDebtPlanOpen(true)}>Plan payoff</Button>}<Button variant="outline" size="sm" onClick={() => void syncAll()} disabled={isDemo || syncing || pendingActionId !== null}><RefreshCw className={syncing ? "animate-spin" : undefined} />{syncing ? "Syncing…" : "Sync all"}</Button>{!amountsHidden && <Button variant="outline" size="sm" onClick={() => { setEditingAccount(null); setManualDialogOpen(true); }}><Plus />Add manual</Button>}<PlaidLinkButton size="sm" autoOpen={linkRequested} /></>}
      />

      {selectedInstitutionId && <div className="mb-4 flex items-center justify-between rounded-md border border-border bg-muted/30 px-3 py-2 text-xs text-muted-foreground"><span>Showing one linked institution.</span><Button variant="ghost" size="xs" onClick={() => router.replace("/accounts")}>Show all accounts</Button></div>}
      {syncFeedback && <div role="status" className={`mb-4 rounded-md border px-3 py-2 text-xs ${syncFeedback.tone === "error" ? "border-destructive/30 bg-destructive/5 text-destructive" : syncFeedback.tone === "warning" ? "border-warning/30 bg-warning/5 text-warning" : "border-positive/30 bg-positive/5 text-positive"}`}>{syncFeedback.message}</div>}

      {Object.keys(tickerErrors).length > 0 && <div role="status" className="mb-4 text-sm text-warning">
        <p>Ticker prices could not be updated.</p>
        <ul>{Object.entries(tickerErrors).map(([symbol, reason]) => <li key={symbol}>{symbol} · {reason}</li>)}</ul>
      </div>}
      <div className="grid gap-x-4 gap-y-3 sm:grid-cols-3">
        {[{ label: "Total assets", value: formatCurrency(assets), tint: "text-foreground" }, { label: "Total liabilities", value: formatCurrency(liabilities), tint: "text-destructive" }, { label: "Net worth", value: formatCurrency(net), tint: "text-primary" }].map((summary) => <div key={summary.label} className="min-w-0 border-t border-border py-3"><p className="text-xs font-medium text-muted-foreground">{summary.label}</p><p className={`mt-1.5 break-words text-2xl font-semibold tracking-tight tabular-nums sm:text-3xl ${summary.tint}`}>{summary.value}</p></div>)}
      </div>

      <Panel className="mt-8">
        <PanelHeader title="Linked institutions" />
        {renderedInstitutions.length === 0 ? <p className="py-5 text-sm text-muted-foreground">{selectedInstitutionId ? "This institution is unavailable." : "No institutions linked yet."}</p>
          : <ul className="divide-y divide-border">{renderedInstitutions.map((institution) => {
            const expanded = expandedInstitutions[institution.id] ?? selectedInstitutionId === institution.id;
            const institutionAccounts = accounts.filter((account) => account.institutionId === institution.id);
            const failed = institutionErrors[institution.id];
            const warning = institutionWarnings[institution.id] || (institution.status === "partial" ? "Plaid did not return every balance. Check individual update dates." : null);
            return <li key={institution.id}>
              <button type="button" aria-expanded={expanded} aria-controls={`institution-${institution.id}`}
                onClick={() => setExpandedInstitutions((current) => ({ ...current, [institution.id]: !expanded }))}
                className="flex min-h-12 w-full items-center justify-between gap-3 py-3 text-left hover:text-primary">
                <span className="flex min-w-0 items-center gap-2">
                  <ChevronRight aria-hidden="true" className={`size-4 shrink-0 transition-transform ${expanded ? "rotate-90" : ""}`} />
                  <span className="break-words font-medium">{institution.name}</span>
                </span>
                <span className="shrink-0 text-right text-xs text-muted-foreground">
                  {institution.accountCount} {institution.accountCount === 1 ? "account" : "accounts"} · <span className={failed || institution.status !== "healthy" ? "text-warning" : "text-positive"}>{failed ? "Sync failed" : institutionStatusLabel(institution)}</span>
                </span>
              </button>
              {expanded && <div id={`institution-${institution.id}`} className="border-t border-border/60 pb-4 pt-3 sm:pl-6">
                <p className="text-xs text-muted-foreground">{institution.lastSyncedAt ? `Last synced ${formatTimestamp(institution.lastSyncedAt)}` : "No successful sync recorded"}</p>
                {failed && <p role="alert" className="mt-2 text-sm text-destructive">{failed}</p>}
                {!failed && warning && <p role="status" className="mt-2 text-sm text-warning">{warning}</p>}
                {institutionAccounts.length > 0 ? <ul className="mt-2 divide-y divide-border/60">
                  {institutionAccounts.map((account) => <li key={account.id} className="flex min-h-12 items-center justify-between gap-3">
                    <span className="min-w-0 break-words text-sm">{account.name}<span className="block text-xs text-muted-foreground">{account.updated}</span></span>
                    <button type="button" aria-label={`Account details for ${account.name}`} className="min-h-11 shrink-0 text-sm font-medium tabular-nums text-primary hover:underline" onClick={() => { if (!amountsHidden) setDetailsAccount(account); }} disabled={amountsHidden}>{formatCurrency(account.balance)}</button>
                  </li>)}
                </ul> : <p className="py-3 text-xs text-muted-foreground">No active accounts for this institution.</p>}
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button variant="outline" size="sm" onClick={() => void syncInstitution(institution)} disabled={isDemo || pendingActionId !== null || syncing || institutionAccounts.length === 0}><RefreshCw className={pendingActionId === institution.id ? "animate-spin" : undefined} />{failed || institution.status === "error" ? "Retry sync" : "Sync"}</Button>
                  {institution.status !== "healthy" && institution.status !== "partial" && <PlaidLinkButton label="Reconnect" institutionId={institution.id} size="sm" variant="outline" />}
                  <Button className="ml-auto text-destructive" variant="ghost" size="sm" onClick={() => void unlinkInstitution(institution)} disabled={isDemo || pendingActionId !== null || syncing}><Unlink />Unlink institution</Button>
                </div>
              </div>}
            </li>;
          })}</ul>}
      </Panel>

      <div className="mt-8 grid items-start gap-6 xl:grid-cols-2">
        <Panel>
          <PanelHeader title="Assets" description={`${assetAccounts.length} accounts · ${formatCurrency(assets)}`} />
          {assetAccounts.length === 0 ? <p className="py-5 text-sm text-muted-foreground">No asset accounts yet.</p>
            : assetAccounts.map((account) => <AccountCard key={account.id} account={account} actions={cardActions(account)} onBalanceClick={amountsHidden ? undefined : () => setDetailsAccount(account)} />)}
        </Panel>
        <Panel>
          <PanelHeader title="Liabilities" description={`${liabilityAccounts.length} accounts · ${formatCurrency(liabilities)}`} />
          {liabilityAccounts.length === 0 ? <p className="py-5 text-sm text-muted-foreground">No credit or loan accounts yet.</p>
            : liabilityAccounts.map((account) => <AccountCard key={account.id} account={account} actions={cardActions(account)} onBalanceClick={amountsHidden ? undefined : () => setDetailsAccount(account)} />)}
        </Panel>
      </div>

      <Panel className="mt-6"><PanelHeader title="All positions" description="Complete active account ledger" />{visibleAccounts.length === 0 ? <p className="px-4 py-10 text-center text-sm text-muted-foreground">Link a U.S. institution or add a manual account to begin.</p> : <div className="overflow-x-auto"><table className="w-full border-collapse text-[13px]"><thead><tr className="border-b border-border text-left text-[11px] font-medium uppercase tracking-wider text-muted-foreground"><th className="px-4 py-2 font-medium">Account</th><th className="px-4 py-2 font-medium">Type</th><th className="hidden px-4 py-2 font-medium md:table-cell">Institution</th><th className="hidden px-4 py-2 font-medium lg:table-cell">Last sync</th><th className="px-4 py-2 text-right font-medium">Balance</th></tr></thead><tbody>{visibleAccounts.map((account) => <tr key={account.id} className="border-b border-border/60 last:border-0"><td className="px-4 py-2.5"><span className="font-medium text-foreground">{account.name}</span><span className="ml-1.5 font-mono text-[11px] text-muted-foreground">••{account.mask}</span></td><td className="px-4 py-2.5 text-muted-foreground">{account.type}</td><td className="hidden px-4 py-2.5 text-muted-foreground md:table-cell">{account.institution ?? "Manual"}</td><td className="hidden px-4 py-2.5 font-mono text-xs text-muted-foreground tabular-nums lg:table-cell">{account.updated}</td><td className="whitespace-nowrap px-2 py-1 text-right font-medium text-foreground tabular-nums"><button className="min-h-11 text-primary underline-offset-4 hover:underline" type="button" aria-label={`Account details for ${account.name}`} onClick={() => { if (!amountsHidden) setDetailsAccount(account); }} disabled={amountsHidden}>{formatCurrency(account.balance)}</button></td></tr>)}</tbody></table></div>}</Panel>
    </PageContainer>
  );
}
