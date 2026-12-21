"use client";

import { useCallback, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Archive, Pencil, Plus, RefreshCw, SlidersHorizontal, Unlink } from "lucide-react";
import { FinancialDetailsDialog } from "@/components/financial-details-dialog";
import { DebtPlanDialog } from "@/components/debt-plan-dialog";
import { PageContainer, PageHeader } from "@/components/page-container";
import { Panel, PanelHeader } from "@/components/panel";
import { AccountCard } from "@/components/account-card";
import { ManualAccountDialog } from "@/components/manual-account-dialog";
import { Button } from "@/components/ui/button";
import { PlaidLinkButton } from "@/components/plaid-link-button";
import { formatCurrency, type Account, type Institution } from "@/lib/data";
import { formatTimestamp } from "@/lib/dashboard-data-helpers";
import { ApiError, api } from "@/lib/api-client";
import { useAccountsData, useDataRefresh, useInstitutionsData } from "@/lib/data-provider";
import { requestDataRefresh } from "@/lib/plaid-sync";

type SyncFeedback = { tone: "success" | "error"; message: string } | null;

const isLiabilityType = (account: Account) => account.type === "Credit" || account.type === "Loan";
const isOutstandingDebt = (account: Account) =>
  isLiabilityType(account) && (!account.institutionId || account.balance < 0);
const isLiabilityGroup = (account: Account) =>
  isLiabilityType(account) && (!account.institutionId || account.balance <= 0);

function institutionStatusLabel(institution: Institution) {
  if (institution.status === "healthy") return "Healthy";
  if (institution.status === "action_required") return "Action required";
  return "Sync failed";
}

export default function AccountsPage() {
  const accounts = useAccountsData();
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

  const visibleAccounts = selectedInstitutionId
    ? accounts.filter((account) => account.institutionId === selectedInstitutionId)
    : accounts;
  const assetAccounts = visibleAccounts.filter((account) => !isLiabilityGroup(account));
  const liabilityAccounts = visibleAccounts.filter(isLiabilityGroup);
  const debtPlanAccounts = liabilityAccounts.filter((account) => isOutstandingDebt(account) && account.balance !== 0);
  const assets = assetAccounts.reduce((sum, account) => sum + account.balance, 0);
  const liabilities = liabilityAccounts.reduce((sum, account) => sum + Math.max(0, -account.balance), 0);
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
      const tickerFailures = Object.entries(result.market.errors);
      if (institutionFailures.length > 0 || tickerFailures.length > 0) {
        const details = [
          institutionFailures.length ? `${institutionFailures.length} institution${institutionFailures.length === 1 ? "" : "s"}` : "",
          tickerFailures.length ? `${tickerFailures.length} ticker${tickerFailures.length === 1 ? "" : "s"}` : "",
        ].filter(Boolean).join(" and ");
        const tickerDetails = tickerFailures.slice(0, 3).map(([symbol, reason]) => `${symbol}: ${reason}`).join("; ");
        setSyncFeedback({ tone: "error", message: `${details} could not be updated. Previous values were retained.${tickerDetails ? ` ${tickerDetails}${tickerFailures.length > 3 ? "; more tickers also failed." : ""}` : ""}` });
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
    setSyncFeedback(null);
    try {
      const result = await api.accounts.sync(account.id);
      refreshData();
      setSyncFeedback(result.error ? { tone: "error", message: `${institution.name}: ${result.error}` } : { tone: "success", message: `${institution.name} synced successfully.` });
    } catch (error) {
      setSyncFeedback({ tone: "error", message: error instanceof ApiError ? error.message : `Couldn't sync ${institution.name}.` });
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

  const detailsEligible = (account: Account) => isLiabilityType(account) || account.type === "Investment" || account.type === "Retirement";
  const detailsButton = (account: Account) => detailsEligible(account) ? <Button variant="ghost" size="icon-xs" aria-label={`Planning details for ${account.name}`} onClick={() => setDetailsAccount(account)}><SlidersHorizontal /></Button> : null;
  const cardActions = (account: Account) => account.institutionId ? (
    <div className="flex items-center">{detailsButton(account)}
    <Button variant="ghost" size="icon-xs" aria-label={`Rename ${account.name}`} onClick={() => { setEditingAccount(account); setManualDialogOpen(true); }}><Pencil /></Button>
    <Button variant="ghost" size="icon-xs" aria-label={`Sync ${account.name}`} onClick={() => { const institution = institutions.find((item) => item.id === account.institutionId); if (institution) void syncInstitution(institution); }} disabled={pendingActionId !== null}>
      <RefreshCw className={pendingActionId === account.institutionId ? "animate-spin" : undefined} />
    </Button><PlaidLinkButton label="Update access" institutionId={account.institutionId} size="xs" variant="ghost" /><Button variant="ghost" size="icon-xs" aria-label={`Disconnect ${account.name}`} onClick={() => void archiveAccount(account)} disabled={pendingActionId === account.id}><Unlink /></Button></div>
  ) : (
    <div className="flex items-center">
      {detailsButton(account)}
      <Button variant="ghost" size="icon-xs" aria-label={`Edit ${account.name}`} onClick={() => { setEditingAccount(account); setManualDialogOpen(true); }}><Pencil /></Button>
      <Button variant="ghost" size="icon-xs" aria-label={`Archive ${account.name}`} onClick={() => void archiveAccount(account)} disabled={pendingActionId === account.id}><Archive /></Button>
    </div>
  );

  return (
    <PageContainer>
      <ManualAccountDialog open={manualDialogOpen} account={editingAccount} onClose={() => { setManualDialogOpen(false); setEditingAccount(null); }} />
      <FinancialDetailsDialog account={detailsAccount} onClose={() => setDetailsAccount(null)} />
      {debtPlanOpen && <DebtPlanDialog accounts={debtPlanAccounts} onClose={() => setDebtPlanOpen(false)} />}
      <PageHeader
        title="Accounts"
        description={`${visibleAccounts.length} account${visibleAccounts.length === 1 ? "" : "s"} · ${linkedCount} linked · ${manualCount} manual · USD`}
        actions={<>{debtPlanAccounts.length > 0 && <Button variant="outline" size="sm" onClick={() => setDebtPlanOpen(true)}>Plan payoff</Button>}<Button variant="outline" size="sm" onClick={() => void syncAll()} disabled={syncing}><RefreshCw className={syncing ? "animate-spin" : undefined} />{syncing ? "Syncing…" : "Sync all"}</Button><Button variant="outline" size="sm" onClick={() => { setEditingAccount(null); setManualDialogOpen(true); }}><Plus />Add manual</Button><PlaidLinkButton size="sm" autoOpen={linkRequested} /></>}
      />

      {selectedInstitutionId && <div className="mb-4 flex items-center justify-between rounded-md border border-border bg-muted/30 px-3 py-2 text-xs text-muted-foreground"><span>Showing one linked institution.</span><Button variant="ghost" size="xs" onClick={() => router.replace("/accounts")}>Show all accounts</Button></div>}
      {syncFeedback && <div role="status" className={`mb-4 rounded-md border px-3 py-2 text-xs ${syncFeedback.tone === "error" ? "border-destructive/30 bg-destructive/5 text-destructive" : "border-positive/30 bg-positive/5 text-positive"}`}>{syncFeedback.message}</div>}

      <div className="grid grid-cols-1 divide-y divide-border overflow-hidden rounded-lg border border-border bg-card sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        {[{ label: "Total assets", value: formatCurrency(assets), tint: "text-foreground" }, { label: "Total liabilities", value: formatCurrency(liabilities), tint: "text-destructive" }, { label: "Net worth", value: formatCurrency(net), tint: "text-primary" }].map((summary) => <div key={summary.label} className="px-5 py-4"><p className="text-xs font-medium text-muted-foreground">{summary.label}</p><p className={`mt-1.5 font-mono text-2xl font-semibold tracking-tight tabular-nums ${summary.tint}`}>{summary.value}</p></div>)}
      </div>

      <Panel className="mt-4">
        <PanelHeader title="Linked institutions" description="Sync, reconnect, or unlink each U.S. institution" />
        {institutions.length === 0 ? <p className="px-4 py-8 text-center text-sm text-muted-foreground">No institutions linked yet. Link a U.S. bank or add an account manually.</p> : <ul className="divide-y divide-border">{institutions.map((institution) => <li key={institution.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"><div><p className="text-sm font-medium text-foreground">{institution.name}</p><p className="mt-0.5 text-xs text-muted-foreground">{institution.accountCount} account{institution.accountCount === 1 ? "" : "s"} · {institution.lastSyncedAt ? `Synced ${formatTimestamp(institution.lastSyncedAt)}` : "Not synced yet"}</p></div><div className="flex items-center gap-2"><span className={institution.status === "healthy" ? "text-xs font-medium text-positive" : "text-xs font-medium text-warning"}>{institutionStatusLabel(institution)}</span><Button variant="outline" size="xs" onClick={() => void syncInstitution(institution)} disabled={pendingActionId !== null}><RefreshCw className={pendingActionId === institution.id ? "animate-spin" : undefined} />Sync</Button>{institution.status !== "healthy" && <PlaidLinkButton label="Reconnect" institutionId={institution.id} size="xs" variant="outline" />}<Button variant="ghost" size="xs" onClick={() => void unlinkInstitution(institution)} disabled={pendingActionId !== null}><Unlink />Unlink</Button></div></li>)}</ul>}
      </Panel>

      <section className="mt-6"><div className="flex items-center justify-between"><h2 className="text-[13px] font-semibold tracking-tight text-foreground">Assets</h2><span className="font-mono text-xs text-muted-foreground tabular-nums">{assetAccounts.length} accounts · {formatCurrency(assets, { compact: true })}</span></div>{assetAccounts.length === 0 ? <p className="mt-3 rounded-lg border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">No asset accounts yet.</p> : <div className="mt-3 grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">{assetAccounts.map((account) => <AccountCard key={account.id} account={account} actions={cardActions(account)} />)}</div>}</section>
      <section className="mt-6"><div className="flex items-center justify-between"><h2 className="text-[13px] font-semibold tracking-tight text-foreground">Liabilities</h2><span className="font-mono text-xs text-muted-foreground tabular-nums">{liabilityAccounts.length} accounts · {formatCurrency(liabilities, { compact: true })}</span></div>{liabilityAccounts.length === 0 ? <p className="mt-3 rounded-lg border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">No credit or loan accounts yet.</p> : <div className="mt-3 grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">{liabilityAccounts.map((account) => <AccountCard key={account.id} account={account} actions={cardActions(account)} />)}</div>}</section>

      <Panel className="mt-6"><PanelHeader title="All positions" description="Complete active account ledger" />{visibleAccounts.length === 0 ? <p className="px-4 py-10 text-center text-sm text-muted-foreground">Link a U.S. institution or add a manual account to begin.</p> : <div className="overflow-x-auto"><table className="w-full border-collapse text-[13px]"><thead><tr className="border-b border-border text-left text-[11px] font-medium uppercase tracking-wider text-muted-foreground"><th className="px-4 py-2 font-medium">Account</th><th className="px-4 py-2 font-medium">Type</th><th className="hidden px-4 py-2 font-medium md:table-cell">Institution</th><th className="hidden px-4 py-2 font-medium lg:table-cell">Last sync</th><th className="px-4 py-2 text-right font-medium">Balance</th></tr></thead><tbody>{visibleAccounts.map((account) => <tr key={account.id} className="border-b border-border/60 last:border-0"><td className="px-4 py-2.5"><span className="font-medium text-foreground">{account.name}</span><span className="ml-1.5 font-mono text-[11px] text-muted-foreground">••{account.mask}</span></td><td className="px-4 py-2.5 text-muted-foreground">{account.type}</td><td className="hidden px-4 py-2.5 text-muted-foreground md:table-cell">{account.institution ?? "Manual"}</td><td className="hidden px-4 py-2.5 font-mono text-xs text-muted-foreground tabular-nums lg:table-cell">{account.updated}</td><td className="whitespace-nowrap px-4 py-2.5 text-right font-mono font-medium text-foreground tabular-nums">{formatCurrency(account.balance)}</td></tr>)}</tbody></table></div>}</Panel>
    </PageContainer>
  );
}
