"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, ArchiveRestore, Check, Trash2 } from "lucide-react";
import { NotificationsSettings } from "@/components/notifications-settings";
import { IntegrationsSettings } from "@/components/integrations-settings";
import { Panel, PanelHeader } from "@/components/panel";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { setAmountsHidden, useAmountsHidden, useCurrencyFormatter } from "@/lib/visibility";
import { api, ApiArchivedAccount, ApiError, ApiIncomeSource, ApiDisconnectedDataSummary } from "@/lib/api-client";
import { useAccountsData, useDataRefresh, useInstitutionsData, useUserAccount } from "@/lib/data-provider";

const sections = [
  { id: "profile", label: "Profile" },
  { id: "planning", label: "Planning" },
  { id: "institutions", label: "Institutions" },
  { id: "archived", label: "Archived" },
  { id: "integrations", label: "Integrations" },
  { id: "notifications", label: "Notifications" },
];

function Field({
  id,
  label,
  hint,
  association = "input",
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  association?: "input" | "switch" | "group";
  children: React.ReactNode;
}) {
  const labelId = `${id}-label`;
  const hintId = `${id}-hint`;

  return (
    <div className="grid grid-cols-1 gap-2 py-3.5 sm:grid-cols-[220px_1fr] sm:items-center sm:gap-4">
      <div>
        {association === "input" ? (
          <label id={labelId} htmlFor={id} className="text-[13px] font-medium text-foreground">{label}</label>
        ) : (
          <p id={labelId} className="text-[13px] font-medium text-foreground">{label}</p>
        )}
        {hint ? (
          <p id={hintId} className="mt-0.5 text-[11px] text-muted-foreground">{hint}</p>
        ) : null}
      </div>
      {association === "group" ? (
        <div role="group" aria-labelledby={labelId} aria-describedby={hint ? hintId : undefined}>{children}</div>
      ) : (
        <div>{children}</div>
      )}
    </div>
  );
}

const inputClass =
  "h-10 w-full rounded-md border border-border bg-background px-2.5 text-[13px] text-foreground outline-none transition-colors placeholder:text-muted-foreground focus:border-ring focus:ring-3 focus:ring-ring/20 disabled:cursor-not-allowed disabled:opacity-60";

function Toggle({
  on,
  onChange,
  id,
  "aria-labelledby": ariaLabelledBy,
  "aria-describedby": ariaDescribedBy,
  disabled = false,
}: {
  on: boolean;
  onChange: (next: boolean) => void;
  id?: string;
  "aria-labelledby"?: string;
  "aria-describedby"?: string;
  disabled?: boolean;
}) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={on}
      aria-labelledby={ariaLabelledBy}
      aria-describedby={ariaDescribedBy}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className={cn(
        "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-50",
        on ? "bg-primary" : "bg-muted",
      )}
    >
      <span
        className={cn(
          "inline-block size-4 rounded-full bg-background shadow-sm transition-transform",
          on ? "translate-x-4" : "translate-x-0.5",
        )}
      />
    </button>
  );
}

export function SettingsForms() {
  const [tab, setTab] = useState("profile");
  const hidden = useAmountsHidden();
  const formatCurrency = useCurrencyFormatter();

  useEffect(() => {
    const readSection = () => {
      const id = window.location.hash.slice(1);
      setTab(sections.find((section) => section.id === id)?.id ?? "profile");
    };
    readSection();
    window.addEventListener("hashchange", readSection);
    window.addEventListener("popstate", readSection);
    return () => {
      window.removeEventListener("hashchange", readSection);
      window.removeEventListener("popstate", readSection);
    };
  }, []);

  function selectSection(id: string) {
    try {
      if (tab !== id) window.history.pushState(null, "", `#${id}`);
    } catch { /* Sandboxed previews can switch tabs without history. */ }
    setTab(id);
  }
  const userAccount = useUserAccount();
  const accounts = useAccountsData();
  const institutions = useInstitutionsData();
  const refresh = useDataRefresh();
  const router = useRouter();
  const [mutationError, setMutationError] = useState<string | null>(null);

  // --- Profile tab ---------------------------------------------------
  const [fullName, setFullName] = useState("");
  const [dob, setDob] = useState("");
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileSaved, setProfileSaved] = useState(false);
  const profileDirty = useRef(false);

  useEffect(() => {
    if (!userAccount || profileDirty.current) return;
    setFullName(userAccount.fullName);
    setDob(userAccount.dateOfBirth ?? "");
  }, [userAccount]);

  async function saveProfile() {
    setProfileSaving(true);
    setProfileSaved(false);
    setMutationError(null);
    try {
      await api.users.updateMe({
        full_name: fullName,
        base_currency: "USD",
        date_of_birth: dob || null,
      });
      profileDirty.current = false;
      refresh();
      setProfileSaved(true);
    } catch (error) {
      setMutationError(error instanceof ApiError ? error.message : "Couldn't save your profile.");
    } finally {
      setProfileSaving(false);
    }
  }

  // --- Planning tab ----------------------------------------------------
  const [retirementAge, setRetirementAge] = useState(65);
  const [equityAllocation, setEquityAllocation] = useState(60);
  const [withdrawalRate, setWithdrawalRate] = useState(4);
  const [includeSS, setIncludeSS] = useState(true);
  const [targetSavingsRate, setTargetSavingsRate] = useState("");
  const [cashReserveTarget, setCashReserveTarget] = useState("");
  const [incomeSources, setIncomeSources] = useState<ApiIncomeSource[]>([]);
  const [incomeName, setIncomeName] = useState("");
  const [incomeAmount, setIncomeAmount] = useState("");
  const [planningSaving, setPlanningSaving] = useState(false);
  const [planningSaved, setPlanningSaved] = useState(false);
  const planningDirty = useRef(false);

  useEffect(() => {
    if (!userAccount || planningDirty.current) return;
    setRetirementAge(userAccount.targetRetirementAge);
    setEquityAllocation(Math.round(userAccount.targetEquityAllocation * 100));
    setWithdrawalRate(Math.round(userAccount.defaultWithdrawalRate * 1000) / 10);
    setIncludeSS(userAccount.includeSocialSecurity);
    setTargetSavingsRate(userAccount.targetSavingsRate == null ? "" : String(userAccount.targetSavingsRate * 100));
    setCashReserveTarget(userAccount.cashReserveTarget == null ? "" : String(userAccount.cashReserveTarget));
  }, [userAccount]);

  useEffect(() => { api.incomeSources.list().then(setIncomeSources).catch(() => setIncomeSources([])); }, []);

  async function savePlanning() {
    setPlanningSaving(true);
    setPlanningSaved(false);
    setMutationError(null);
    try {
      await api.users.updatePlanningProfile({
        target_retirement_age: retirementAge,
        target_equity_allocation: String(equityAllocation / 100),
        default_withdrawal_rate: String(withdrawalRate / 100),
        include_social_security: includeSS,
        target_savings_rate: targetSavingsRate === "" ? null : String(Number(targetSavingsRate) / 100),
        cash_reserve_target: cashReserveTarget === "" ? null : cashReserveTarget,
      });
      planningDirty.current = false;
      refresh();
      setPlanningSaved(true);
    } catch (error) {
      setMutationError(error instanceof ApiError ? error.message : "Couldn't save planning settings.");
    } finally {
      setPlanningSaving(false);
    }
  }

  async function removeIncomeSource(source: ApiIncomeSource) {
    setMutationError(null);
    try {
      await api.incomeSources.delete(source.id);
      setIncomeSources((rows) => rows.filter((row) => row.id !== source.id));
    } catch (error) {
      setMutationError(error instanceof ApiError ? error.message : "Couldn't remove that income source.");
    }
  }

  async function addIncomeSource() {
    setMutationError(null);
    try {
      const source = await api.incomeSources.create({
        name: incomeName,
        annual_amount: incomeAmount,
        growth_rate: "0.03",
      });
      setIncomeSources((rows) => [...rows, source]);
      setIncomeName("");
      setIncomeAmount("");
    } catch (error) {
      setMutationError(error instanceof ApiError ? error.message : "Couldn't add that income source.");
    }
  }

  // --- Archived accounts tab -------------------------------------------
  const [archivedAccounts, setArchivedAccounts] = useState<ApiArchivedAccount[]>([]);
  const [archivedLoading, setArchivedLoading] = useState(false);
  const [archivedError, setArchivedError] = useState<string | null>(null);
  const [archivedActionId, setArchivedActionId] = useState<string | null>(null);
  const [disconnectedData, setDisconnectedData] = useState<ApiDisconnectedDataSummary | null>(null);
  const [disconnectedDataError, setDisconnectedDataError] = useState<string | null>(null);
  const summaryLoad = useRef(0);
  const [permanentDeleteOpen, setPermanentDeleteOpen] = useState(false);
  const [permanentDeletePhrase, setPermanentDeletePhrase] = useState("");
  const [permanentDeleting, setPermanentDeleting] = useState(false);
  const [permanentDeleteFeedback, setPermanentDeleteFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (tab !== "archived") return;

    let cancelled = false;
    const summaryRequest = ++summaryLoad.current;
    setArchivedLoading(true);
    setArchivedError(null);
    setDisconnectedDataError(null);
    setDisconnectedData(null);
    setPermanentDeleteOpen(false);
    setPermanentDeletePhrase("");
    setPermanentDeleteFeedback(null);

    void api.accounts.archived()
      .then((rows) => {
        if (!cancelled) setArchivedAccounts(rows);
      })
      .catch((error) => {
        if (!cancelled) {
          setArchivedError(error instanceof ApiError ? error.message : "Couldn't load archived accounts.");
        }
      })
      .finally(() => {
        if (!cancelled) setArchivedLoading(false);
      });

    // This endpoint intentionally covers only disconnected provider imports.
    // Manual archived accounts remain recoverable but are not eligible for
    // the irreversible data purge.
    void api.accounts.disconnectedImportedDataSummary()
      .then((summary) => {
        if (!cancelled && summaryLoad.current === summaryRequest) setDisconnectedData(summary);
      })
      .catch((error) => {
        if (!cancelled && summaryLoad.current === summaryRequest) {
          setDisconnectedDataError(error instanceof ApiError ? error.message : "Permanent deletion is unavailable right now.");
        }
      });

    return () => {
      cancelled = true;
    };
  }, [tab]);

  async function restoreArchivedAccount(account: ApiArchivedAccount) {
    setArchivedActionId(account.id);
    setArchivedError(null);
    setPermanentDeleteOpen(false);
    setPermanentDeletePhrase("");
    try {
      await api.accounts.restore(account.id);
      setArchivedAccounts((rows) => rows.filter((row) => row.id !== account.id));
      refresh();
      setDisconnectedData(null);
      setDisconnectedDataError(null);
      const summaryRequest = ++summaryLoad.current;
      try {
        const summary = await api.accounts.disconnectedImportedDataSummary();
        if (summaryLoad.current === summaryRequest) setDisconnectedData(summary);
      } catch {
        if (summaryLoad.current === summaryRequest) {
          setDisconnectedDataError("The account was restored. Reopen Archived to refresh the deletion counts.");
        }
      }
    } catch (error) {
      setArchivedError(error instanceof ApiError ? error.message : `Couldn't restore ${account.name}.`);
    } finally {
      setArchivedActionId(null);
    }
  }

  async function permanentlyDeleteDisconnectedData() {
    if (permanentDeletePhrase !== "DELETE" || archivedActionId !== null) return;
    setPermanentDeleting(true);
    setDisconnectedDataError(null);
    setPermanentDeleteFeedback(null);
    try {
      const result = await api.accounts.permanentlyDeleteDisconnectedImportedData();
      setPermanentDeleteOpen(false);
      setPermanentDeletePhrase("");
      setDisconnectedData({ account_count: 0, transaction_count: 0 });
      setPermanentDeleteFeedback(
        `Permanently deleted ${result.account_count} archived account${result.account_count === 1 ? "" : "s"} and ${result.transaction_count} transaction${result.transaction_count === 1 ? "" : "s"}.`,
      );
      // The purge may remove several archived rows, and only the backend
      // knows which rows were imported. Reload instead of guessing locally.
      const rows = await api.accounts.archived();
      setArchivedAccounts(rows);
      refresh();
    } catch (error) {
      setDisconnectedDataError(error instanceof ApiError ? error.message : "Couldn't permanently delete the disconnected data.");
    } finally {
      setPermanentDeleting(false);
    }
  }

  const manualCount = accounts.filter((account) => !account.institutionId).length;

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[180px_1fr]">
      <nav aria-label="Settings sections" className="hidden flex-col gap-1 border-r border-border pr-4 lg:flex">
        {sections.map((section) => (
          <a key={section.id} href={`#${section.id}`} aria-current={tab === section.id ? "location" : undefined}
            onClick={(event) => {
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
              event.preventDefault();
              selectSection(section.id);
            }}
            className={cn("rounded-md px-3 py-2 text-sm font-medium",
              tab === section.id ? "bg-accent text-primary" : "text-muted-foreground hover:bg-accent/50 hover:text-foreground")}>
            {section.label}
          </a>
        ))}
      </nav>
      <div className="lg:hidden">
        <label htmlFor="settings-section" className="sr-only">Settings section</label>
        <select id="settings-section" className={inputClass} value={tab} onChange={(event) => selectSection(event.target.value)}>
          {sections.map((section) => <option key={section.id} value={section.id}>{section.label}</option>)}
        </select>
      </div>

      <div id={tab} className="min-w-0">
        {mutationError && (
          <p role="alert" className="mb-4 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
            {mutationError}
          </p>
        )}
        {tab === "profile" && (
          <Panel>
            <PanelHeader
              title="Profile"
              description="Your account identity and locale"
            />
            <fieldset disabled={profileSaving} className="divide-y divide-border" onChange={() => { profileDirty.current = true; setProfileSaved(false); }}>
              <Field id="profile-full-name" label="Full name">
                <input
                  id="profile-full-name"
                  className={inputClass}
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                />
              </Field>
              <Field id="profile-email" label="Email" hint="Contact support to change your email">
                <input
                  id="profile-email"
                  className={inputClass}
                  type="email"
                  value={userAccount?.email ?? ""}
                  disabled
                />
              </Field>
              <Field id="profile-base-currency" label="Base currency">
                <input
                  id="profile-base-currency"
                  className={inputClass}
                  value="USD — US Dollar"
                  disabled
                />
              </Field>
              <Field id="profile-date-of-birth" label="Date of birth" hint="Drives retirement horizon">
                <input
                  id="profile-date-of-birth"
                  className={inputClass}
                  type="date"
                  value={dob}
                  onChange={(e) => setDob(e.target.value)}
                />
              </Field>
            </fieldset>
            <div className="border-t border-border">
              <Field id="settings-balance-visibility" label="Show financial amounts" association="switch">
                <Toggle id="settings-balance-visibility" aria-labelledby="settings-balance-visibility-label"
                  on={!hidden} onChange={(visible) => setAmountsHidden(!visible)} />
              </Field>
            </div>
            <div className="flex items-center justify-end gap-2 border-t border-border py-3">
              {profileSaved && (
                <span role="status" className="text-[12px] text-positive">Saved</span>
              )}
              <Button size="sm" onClick={saveProfile} disabled={profileSaving}>
                <Check />
                {profileSaving ? "Saving…" : "Save changes"}
              </Button>
            </div>
          </Panel>
        )}

        {tab === "planning" && (
          <Panel>
            <PanelHeader
              title="Planning assumptions"
              description="Defaults applied to new projections"
            />
            <fieldset disabled={planningSaving} className="divide-y divide-border" onChange={() => { planningDirty.current = true; setPlanningSaved(false); }}>
              <Field id="planning-retirement-age" label="Target retirement age">
                <input
                  id="planning-retirement-age"
                  className={inputClass}
                  type="number"
                  value={retirementAge}
                  onChange={(e) => setRetirementAge(Number(e.target.value))}
                />
              </Field>
              <Field
                id="planning-equity-allocation"
                label="Target equity allocation"
                hint="Used for drift alerts (%)"
              >
                <input
                  id="planning-equity-allocation"
                  className={inputClass}
                  type="number"
                  value={equityAllocation}
                  onChange={(e) => setEquityAllocation(Number(e.target.value))}
                />
              </Field>
              <Field id="planning-withdrawal-rate" label="Default withdrawal rate" hint="%">
                <input
                  id="planning-withdrawal-rate"
                  className={inputClass}
                  type="number"
                  step="0.1"
                  value={withdrawalRate}
                  onChange={(e) => setWithdrawalRate(Number(e.target.value))}
                />
              </Field>
              <Field
                id="planning-include-social-security"
                label="Include Social Security"
                hint="Saved for future planning; current projections do not include benefits"
                association="switch"
              >
                <Toggle
                  id="planning-include-social-security"
                  aria-labelledby="planning-include-social-security-label"
                  aria-describedby="planning-include-social-security-hint"
                  on={includeSS}
                  onChange={(next) => { planningDirty.current = true; setPlanningSaved(false); setIncludeSS(next); }}
                />
              </Field>
              <Field id="planning-target-savings-rate" label="Target savings rate" hint="Required for the savings-discipline health score (%)">
                <input id="planning-target-savings-rate" aria-describedby="planning-target-savings-rate-hint" className={inputClass} type="number" min="0" max="100" step="0.1" value={targetSavingsRate} onChange={(e) => setTargetSavingsRate(e.target.value)} placeholder="Not configured" />
              </Field>
              <Field id="planning-cash-reserve-target" label="Cash reserve target" hint="Your chosen emergency/liquidity reserve in dollars">
                {hidden ? <p className="text-sm text-muted-foreground">Amount hidden</p> : <input id="planning-cash-reserve-target" aria-describedby="planning-cash-reserve-target-hint" className={inputClass} type="number" min="0" step="100" value={cashReserveTarget} onChange={(e) => setCashReserveTarget(e.target.value)} placeholder="Not configured" />}
              </Field>
              <Field id="planning-income-sources" label="Income sources" hint="Planning inputs only; never added to historical transaction income" association="group">
                <div className="space-y-2">
                  {incomeSources.map((source) => <div key={source.id} className="flex items-center justify-between rounded-md border border-border px-3 py-2 text-[12px]"><span>{source.name} · {formatCurrency(Number(source.annual_amount))}/yr</span><Button variant="outline" size="xs" onClick={() => void removeIncomeSource(source)}>Remove</Button></div>)}
                  {!hidden && <div className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-2">
                    <label className="sr-only" htmlFor="planning-income-source-name">Income source name</label>
                    <input id="planning-income-source-name" className={inputClass} value={incomeName} onChange={(e) => setIncomeName(e.target.value)} placeholder="Salary, pension…" />
                    <label className="sr-only" htmlFor="planning-income-source-amount">Annual amount</label>
                    <input id="planning-income-source-amount" className={inputClass} type="number" min="0" value={incomeAmount} onChange={(e) => setIncomeAmount(e.target.value)} placeholder="Annual amount" />
                    <Button variant="outline" size="sm" aria-label="Add income source" disabled={!incomeName || !incomeAmount} onClick={() => void addIncomeSource()}>Add</Button>
                  </div>}
                </div>
              </Field>
            </fieldset>
            <div className="flex items-center justify-end gap-2 border-t border-border py-3">
              {planningSaved && (
                <span role="status" className="text-[12px] text-positive">Saved</span>
              )}
              <Button size="sm" onClick={savePlanning} disabled={planningSaving}>
                <Check />
                {planningSaving ? "Saving…" : "Save changes"}
              </Button>
            </div>
          </Panel>
        )}

        {tab === "institutions" && (
          <Panel>
            <PanelHeader
              title="Connected institutions"
              description="Manage each distinct linked U.S. institution"
            />
            {institutions.length === 0 ? (
              <p className="px-4 py-6 text-center text-[13px] text-muted-foreground">
                No institutions linked yet. {manualCount ? `${manualCount} manual account${manualCount === 1 ? " is" : "s are"} managed from Accounts.` : ""}
              </p>
            ) : (
              <ul className="divide-y divide-border">
                {institutions.map((institution) => {
                  const ok = institution.status === "healthy";
                  return (
                    <li
                      key={institution.id}
                      className="flex items-center justify-between gap-3 px-4 py-3"
                    >
                      <div className="flex items-center gap-2.5">
                        <span className="flex size-7 items-center justify-center rounded-md border border-border bg-muted/50 font-mono text-[11px] font-semibold text-muted-foreground">
                          {institution.name.slice(0, 2).toUpperCase()}
                        </span>
                        <div>
                          <p className="text-[13px] font-medium text-foreground">
                            {institution.name}
                          </p>
                          <p className="text-[11px] text-muted-foreground">
                            {institution.accountCount} account{institution.accountCount !== 1 ? "s" : ""}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-3">
                        <span
                          className={cn(
                            "flex items-center gap-1.5 text-[11px] font-medium",
                            ok ? "text-positive" : "text-warning",
                          )}
                        >
                          <span
                            className={cn(
                              "size-1.5 rounded-full",
                              ok ? "bg-positive" : "bg-warning",
                            )}
                          />
                          {ok ? "Healthy" : institution.status === "partial" ? "Partial sync" : institution.status === "error" ? "Sync failed" : "Action required"}
                        </span>
                        <Button variant="outline" size="xs" onClick={() => router.push(`/accounts?institution=${institution.id}`)}>
                          Manage
                        </Button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Panel>
        )}

        {tab === "archived" && (
          <div className="space-y-4">
            <Panel>
              <PanelHeader
                title="Archived accounts"
                description="Hidden from your plan, with their historical activity preserved"
              />
              {archivedError && (
                <p role="alert" className="border-b border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">
                  {archivedError}
                </p>
              )}
              {archivedLoading ? (
                <p className="px-4 py-8 text-center text-[13px] text-muted-foreground">Loading archived accounts…</p>
              ) : archivedAccounts.length === 0 ? (
                <div className="px-4 py-8 text-center">
                  <ArchiveRestore className="mx-auto size-5 text-muted-foreground" />
                  <p className="mt-2 text-[13px] text-muted-foreground">No archived accounts.</p>
                  <p className="mt-1 text-[11px] text-muted-foreground">Accounts you archive or disconnect will appear here for recovery.</p>
                </div>
              ) : (
                <ul className="divide-y divide-border">
                  {archivedAccounts.map((account) => {
                    const linked = isLinkedAccount(account);
                    const detachedImported = isDisconnectedImportedAccount(account);
                    return (
                      <li key={account.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                        <div className="min-w-0">
                          <p className="truncate text-[13px] font-medium text-foreground">
                            {account.name}
                            {account.mask ? <span className="ml-1.5 font-mono text-[11px] text-muted-foreground">••{account.mask}</span> : null}
                          </p>
                          <p className="mt-0.5 text-[11px] text-muted-foreground">
                            {linked ? (account.institution ?? "Linked institution") : detachedImported ? "Disconnected provider" : "Manual account"} · {account.type[0].toUpperCase() + account.type.slice(1)} · Archived {formatArchivedDate(account.archived_at)}
                          </p>
                        </div>
                        <Button
                          variant="outline"
                          size="xs"
                          onClick={() => void restoreArchivedAccount(account)}
                          disabled={archivedActionId !== null || permanentDeleting || detachedImported}
                          title={detachedImported ? "Reconnect the provider before restoring this account." : undefined}
                        >
                          <ArchiveRestore />
                          {detachedImported ? "Reconnect required" : archivedActionId === account.id ? "Restoring…" : "Restore"}
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Panel>

            {disconnectedDataError && (
              <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-[12px] text-destructive">
                {disconnectedDataError}
              </p>
            )}
            {permanentDeleteFeedback && (
              <p role="status" className="rounded-md border border-positive/30 bg-positive/5 px-3 py-2 text-[12px] text-positive">
                {permanentDeleteFeedback}
              </p>
            )}

            {disconnectedData && (
              <Panel>
                <PanelHeader
                  title="Permanently delete imported data"
                  description="Available only for archived accounts disconnected from a provider"
                />
                <div className="space-y-3 px-4 py-4">
                  {disconnectedData.account_count === 0 ? (
                    <p className="text-[12px] text-muted-foreground">No disconnected imported account data is waiting to be deleted.</p>
                  ) : (
                    <>
                      <p className="text-[12px] leading-5 text-muted-foreground">
                        This will permanently remove <span className="font-medium text-foreground">{disconnectedData.account_count} account{disconnectedData.account_count === 1 ? "" : "s"}</span> and <span className="font-medium text-foreground">{disconnectedData.transaction_count} transaction{disconnectedData.transaction_count === 1 ? "" : "s"}</span> from Meridian. Manual archived accounts are not affected. This cannot be undone.
                      </p>
                      {permanentDeleteOpen ? (
                        <div className="space-y-3 rounded-md border border-destructive/30 bg-destructive/5 p-3">
                          <div className="flex gap-2">
                            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" />
                            <p className="text-[12px] leading-5 text-destructive">This permanently destroys imported financial history. Type <span className="font-mono font-semibold">DELETE</span> to continue.</p>
                          </div>
                          <label className="block text-[11px] font-medium text-foreground" htmlFor="permanent-delete-confirmation">Confirmation</label>
                          <input
                            id="permanent-delete-confirmation"
                            className={inputClass}
                            value={permanentDeletePhrase}
                            onChange={(event) => setPermanentDeletePhrase(event.target.value)}
                            placeholder="Type DELETE"
                            autoComplete="off"
                            spellCheck={false}
                          />
                          <div className="flex justify-end gap-2">
                            <Button variant="ghost" size="sm" onClick={() => { setPermanentDeleteOpen(false); setPermanentDeletePhrase(""); }} disabled={permanentDeleting}>Cancel</Button>
                            <Button variant="destructive" size="sm" onClick={() => void permanentlyDeleteDisconnectedData()} disabled={permanentDeletePhrase !== "DELETE" || permanentDeleting || archivedActionId !== null}>
                              <Trash2 />
                              {permanentDeleting ? "Deleting…" : "Permanently delete data"}
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <Button variant="destructive" size="sm" onClick={() => setPermanentDeleteOpen(true)} disabled={permanentDeleting || archivedActionId !== null}>
                          <Trash2 />
                          Permanently delete data
                        </Button>
                      )}
                    </>
                  )}
                </div>
              </Panel>
            )}
          </div>
        )}

        {tab === "notifications" && <NotificationsSettings />}
        {tab === "integrations" && <IntegrationsSettings />}
      </div>
    </div>
  );
}

function formatArchivedDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "recently";
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function isLinkedAccount(account: ApiArchivedAccount) {
  return Boolean(account.institution_id || account.institution);
}

function isDisconnectedImportedAccount(account: ApiArchivedAccount) {
  // A detached Plaid row can retain the connected status after the institution
  // relationship is removed. It must be reconnected before it can be restored;
  // the permanent purge endpoint is the supported cleanup path for this row.
  return !isLinkedAccount(account) && account.status === "connected";
}

