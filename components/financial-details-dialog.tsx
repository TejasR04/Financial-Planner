"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { AskMeriButton } from "@/components/ask-meri-button";
import { Button } from "@/components/ui/button";
import { DialogShell } from "@/components/ui/dialog-shell";
import { api, ApiHolding, ApiInvestmentContributionRule, ApiLoanBalanceRule } from "@/lib/api-client";
import { type Account, formatUnitPrice } from "@/lib/data";
import { useDataRefresh } from "@/lib/data-provider";
import { localDateKey } from "@/lib/local-date";
import { useAmountsHidden, useCurrencyFormatter } from "@/lib/visibility";

const input = "h-8 w-full rounded-md border border-border bg-background px-2.5 text-xs";
const ordinal = (day: number) => `${day}${day % 10 === 1 && day % 100 !== 11 ? "st" : day % 10 === 2 && day % 100 !== 12 ? "nd" : day % 10 === 3 && day % 100 !== 13 ? "rd" : "th"}`;

export function FinancialDetailsDialog({ account, onClose }: { account: Account | null; onClose: () => void }) {
  const amountsHidden = useAmountsHidden();
  return account && !amountsHidden ? <AccountDetails key={account.id} account={account} onClose={onClose} /> : null;
}

function liquidCashExplanation(account: Account, holdings: ApiHolding[], loaded: boolean, reportedCash: { balance: number | null; liquid: boolean }) {
  if (account.type === "Depository") return account.balance > 0
    ? "This positive cash balance counts toward liquid assets."
    : "Only positive depository balances count toward liquid assets.";
  if (account.type === "Investment" || account.type === "Retirement") {
    if (reportedCash.balance != null) return reportedCash.balance > 0 && reportedCash.liquid
      ? "The reported cash in this account is marked liquid and counts toward liquid assets."
      : "Reported cash counts toward liquid assets when its balance is positive and marked liquid.";
    if (account.type === "Retirement") return "Retirement cash counts toward liquid assets when you report a positive cash balance and mark it liquid.";
    if (!loaded) return "Without a reported cash balance, positive brokerage cash positions count toward liquid assets.";
    return holdings.some((holding) => holding.asset_class === "cash" && Number(holding.market_value) > 0)
      ? "The positive cash positions in this brokerage count toward liquid assets because no cash balance is reported."
      : "This brokerage has no positive cash positions or reported cash to count toward liquid assets.";
  }
  return "This account does not contribute to liquid assets.";
}

function AccountDetails({ account, onClose }: { account: Account; onClose: () => void }) {
  const formatCurrency = useCurrencyFormatter();
  const refresh = useDataRefresh();
  const debt = account.type === "Credit" || account.type === "Loan";
  const holdingAccount = account.type === "Investment" || account.type === "Retirement";
  const manualDebt = debt && !account.institutionId;
  const manualInvestment = holdingAccount && !account.institutionId;
  const [debtEdited, setDebtEdited] = useState(false);
  const [values, setValues] = useState<Record<string, string>>({});
  const [holdings, setHoldings] = useState<ApiHolding[]>([]);
  const [updatingHoldingId, setUpdatingHoldingId] = useState<string | null>(null);
  const [cashBalance, setCashBalance] = useState("");
  const [cashIsLiquid, setCashIsLiquid] = useState(Boolean(account.reportedCashIsLiquid));
  const [reportedCash, setReportedCash] = useState({ balance: account.reportedCashBalance ?? null, liquid: Boolean(account.reportedCashIsLiquid) });
  const [savingDetails, setSavingDetails] = useState(false);
  const [savingCash, setSavingCash] = useState(false);
  const [error, setError] = useState("");
  const [rules, setRules] = useState<ApiLoanBalanceRule[]>([]);
  const [contributionRules, setContributionRules] = useState<ApiInvestmentContributionRule[]>([]);
  const [rulesStatus, setRulesStatus] = useState<"loading" | "loaded" | "failed">("loading");
  const [rulesRequest, setRulesRequest] = useState(0);
  const [contributionAmount, setContributionAmount] = useState("");
  const [contributionDay, setContributionDay] = useState("15");
  const [savingContribution, setSavingContribution] = useState(false);
  const [ruleMode, setRuleMode] = useState<"scheduled" | "merchant">("merchant");
  const [ruleAmount, setRuleAmount] = useState("");
  const [ruleFrequency, setRuleFrequency] = useState<"once" | "monthly">("monthly");
  const [ruleDate, setRuleDate] = useState("");
  const [merchantPattern, setMerchantPattern] = useState("");

  const [merchantOptions, setMerchantOptions] = useState<string[]>([]);
  const [selectedMerchant, setSelectedMerchant] = useState("");
  const [merchantLoading, setMerchantLoading] = useState(false);
  const [merchantError, setMerchantError] = useState("");
  const [savingRule, setSavingRule] = useState(false);
  const [loadedAccountId, setLoadedAccountId] = useState<string | null>(null);
  const accountIdRef = useRef<string | null>(account?.id ?? null);
  useLayoutEffect(() => { accountIdRef.current = account.id; return () => { accountIdRef.current = null; }; }, [account.id]);

  useEffect(() => {
    let current = true;
    if (manualDebt) {
      api.accounts.balanceRules(account.id)
        .then((rows) => { if (current) { setRules(rows); setRulesStatus("loaded"); } })
        .catch(() => { if (current) setRulesStatus("failed"); });
    }
    if (manualInvestment) {
      api.accounts.contributionRules(account.id)
        .then((rows) => { if (current) { setContributionRules(rows); setRulesStatus("loaded"); } })
        .catch(() => { if (current) setRulesStatus("failed"); });
    }
    return () => { current = false; };
  }, [account.id, manualDebt, manualInvestment, rulesRequest]);

  useEffect(() => {
    if (!account || account.institutionId || !debt || ruleMode !== "merchant" || selectedMerchant) return;
    const controller = new AbortController();
    setMerchantLoading(true);
    setMerchantError("");
    const timer = setTimeout(() => {
      api.transactions.merchants(merchantPattern, controller.signal).then((options) => { if (!controller.signal.aborted) setMerchantOptions(options); })
        .catch(() => { if (!controller.signal.aborted) setMerchantError("Couldn't load merchants. Try searching again."); })
        .finally(() => { if (!controller.signal.aborted) setMerchantLoading(false); });
    }, 150);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [account, debt, ruleMode, merchantPattern, selectedMerchant]);

  useEffect(() => {
    setValues({ pricing_mode: "manual", as_of: localDateKey() });
    setHoldings([]);
    setUpdatingHoldingId(null);
    setCashBalance(account?.reportedCashBalance == null ? "" : String(account.reportedCashBalance));
    setCashIsLiquid(account?.reportedCashIsLiquid ?? false);
    setSavingCash(false);
    setLoadedAccountId(null);
    if (!account) return;
    let current = true;
    setError("");
    setContributionAmount("");
    setContributionDay("15");
    setSavingContribution(false);
    setSavingRule(false);
    setRuleMode("merchant");
    setMerchantPattern("");
    setSelectedMerchant("");
    if (debt) {
      api.accounts.liability(account.id).then((row) => { if (!current) return; setValues(row ? {
        principal: row.principal ?? "",
        interest_rate: row.interest_rate == null ? "" : String(Number(row.interest_rate) * 100),
        term_months: row.term_months == null ? "" : String(row.term_months),
        minimum_payment: row.minimum_payment ?? "",
        origination_date: row.origination_date ?? "",
      } : {}); setLoadedAccountId(account.id); }).catch(() => { if (current) setError("Couldn't load debt details."); });
    }
    if (holdingAccount) {
      api.accounts.holdings(account.id).then((rows) => { if (current) { setHoldings(rows); setLoadedAccountId(account.id); } }).catch(() => { if (current) setError("Couldn't load holdings."); });
    }
    return () => { current = false; };
  }, [account, debt, holdingAccount]);

  const field = (name: string, label: string, placeholder: string, type = "number") => (
    <label className="block min-w-0 text-xs text-muted-foreground">{label}
      <input className={`${input} mt-1`} type={type} value={values[name] ?? ""} onChange={(event) => { if (debt) setDebtEdited(true); setValues({ ...values, [name]: event.target.value }); }} placeholder={placeholder} />
    </label>
  );

  async function save() {
    if (savingDetails) return;
    const savingAccountId = account.id;
    setSavingDetails(true);
    setError("");
    try {
      if (debt) {
        await api.accounts.saveLiability(account.id, {
          principal: values.principal || null,
          interest_rate: values.interest_rate ? String(Number(values.interest_rate) / 100) : null,
          term_months: values.term_months ? Number(values.term_months) : null,
          minimum_payment: values.minimum_payment || null,
          origination_date: values.origination_date || null,
        });
      } else {
        const row = await api.accounts.addHolding(account.id, {
          symbol: values.symbol,
          quantity: values.quantity,
          cost_basis: values.cost_basis,
          market_value: values.market_value,
          asset_class: (values.asset_class || "equity") as ApiHolding["asset_class"],
          as_of: values.as_of,
          pricing_mode: (values.pricing_mode || "manual") as ApiHolding["pricing_mode"],
        });
        if (accountIdRef.current !== savingAccountId) return;
        setHoldings([...holdings, row]);
        setValues({ pricing_mode: "manual", as_of: localDateKey() });
        refresh();
        return;
      }
      refresh();
      if (accountIdRef.current === savingAccountId) onClose();
    } catch (cause) {
      if (accountIdRef.current === savingAccountId) setError(cause instanceof Error ? cause.message : "Unable to save details.");
    } finally {
      if (accountIdRef.current === savingAccountId) setSavingDetails(false);
    }
  }

  async function addRule() {
    if (savingRule) return;
    const savingAccountId = account.id;
    setSavingRule(true);
    try {
      setError("");
      const row = await api.accounts.createBalanceRule(account.id, ruleMode === "scheduled"
        ? { mode: "scheduled", amount: ruleAmount, frequency: ruleFrequency, next_run_date: ruleDate }
        : { mode: "merchant", merchant_pattern: selectedMerchant });
      if (accountIdRef.current !== savingAccountId) return;
      setRules((current) => [...current, row]);
      setRuleAmount("");
      setRuleDate("");
      setMerchantPattern("");
      setSelectedMerchant("");
      refresh();
    } catch (cause) {
      if (accountIdRef.current === savingAccountId) setError(cause instanceof Error ? cause.message : "Unable to add automatic payment.");
    } finally {
      if (accountIdRef.current === savingAccountId) setSavingRule(false);
    }
  }

  async function saveCash() {
    if (savingCash || !holdingAccount) return;
    const savingAccountId = account.id;
    setSavingCash(true);
    setError("");
    try {
      const saved = await api.accounts.saveReportedCash(savingAccountId, {
        balance: cashBalance.trim() === "" ? null : cashBalance,
        is_liquid: cashBalance.trim() !== "" && cashIsLiquid,
      });
      if (accountIdRef.current !== savingAccountId) return;
      setCashBalance(saved.reported_cash_balance ?? "");
      setCashIsLiquid(saved.reported_cash_is_liquid);
      setReportedCash({ balance: saved.reported_cash_balance == null ? null : Number(saved.reported_cash_balance), liquid: saved.reported_cash_is_liquid });
      refresh();
    } catch (cause) {
      if (accountIdRef.current === savingAccountId) setError(cause instanceof Error ? cause.message : "Unable to save reported cash.");
    } finally {
      if (accountIdRef.current === savingAccountId) setSavingCash(false);
    }
  }

  async function setHoldingPricingMode(holding: ApiHolding, automatic: boolean) {
    const savingAccountId = account.id;
    setUpdatingHoldingId(holding.id);
    setError("");
    try {
      const updated = await api.accounts.updateHolding(holding.id, {
        pricing_mode: automatic ? "automatic" : "manual",
      });
      if (accountIdRef.current !== savingAccountId) return;
      setHoldings((current) => current.map((row) => row.id === updated.id ? updated : row));
      refresh();
    } catch (cause) {
      if (accountIdRef.current === savingAccountId) setError(cause instanceof Error ? cause.message : "Unable to update ticker pricing.");
    } finally {
      if (accountIdRef.current === savingAccountId) setUpdatingHoldingId(null);
    }
  }

  async function addContributionRule() {
    if (savingContribution || !contributionAmount) return;
    const savingAccountId = account.id;
    setSavingContribution(true);
    try {
      setError("");
      const row = await api.accounts.createContributionRule(account.id, {
        amount: contributionAmount,
        day_of_month: Number(contributionDay),
      });
      if (accountIdRef.current !== savingAccountId) return;
      setContributionRules((current) => [...current, row].sort((left, right) => left.day_of_month - right.day_of_month));
      setContributionAmount("");
      refresh();
      try {
        const updatedHoldings = await api.accounts.holdings(savingAccountId);
        if (accountIdRef.current !== savingAccountId) return;
        setHoldings(updatedHoldings);
      } catch {
        if (accountIdRef.current === savingAccountId) setError("Contribution saved. Reopen this account to reload its holdings.");
      }
    } catch (cause) {
      if (accountIdRef.current === savingAccountId) setError(cause instanceof Error ? cause.message : "Unable to add recurring contribution.");
    } finally {
      if (accountIdRef.current === savingAccountId) setSavingContribution(false);
    }
  }

  async function removeItem(action: () => Promise<void>, apply: () => void, failure: string) {
    setError("");
    try {
      await action();
      if (accountIdRef.current !== account.id) return;
      apply();
      refresh();
    } catch (cause) {
      if (accountIdRef.current === account.id) setError(cause instanceof Error ? cause.message : failure);
    }
  }

  const detailsTitle = debt ? "Debt details" : holdingAccount ? account.institutionId ? "Investment details" : "Manual holdings" : "Account details";
  const ruleCount = manualDebt ? rules.length : contributionRules.length;
  const ruleStatus = rulesStatus === "loading"
    ? <p role="status" className="mt-2 text-xs text-muted-foreground">Loading rules…</p>
    : rulesStatus === "failed"
      ? <div className="mt-2 flex flex-wrap items-center gap-2">
        <p role="alert" className="text-xs text-destructive">Couldn’t load saved rules.</p>
        <Button variant="outline" size="sm" type="button" onClick={() => {
          setRulesStatus("loading");
          setRulesRequest((request) => request + 1);
        }}>Retry loading rules</Button>
      </div>
      : ruleCount === 0 && <p className="mt-2 text-xs text-muted-foreground">No rules set up yet.</p>;

  return (
    <DialogShell onClose={onClose} ariaLabelledBy="financial-details-title" panelClassName="max-w-lg rounded-lg bg-card p-4">
      <div className="border-b border-border pb-4">
        <p className="text-xs text-muted-foreground">{detailsTitle}</p>
        <h2 id="financial-details-title" className="mt-1 break-words text-xl font-semibold">{account.name}</h2>
        <p className="mt-2 text-2xl font-semibold tabular-nums">{formatCurrency(account.balance)}</p>
        <p className="mt-1 break-words text-xs text-muted-foreground">{account.type} · {account.institution ?? "Manual account"}{account.mask && account.mask !== "—" ? ` · ••${account.mask}` : ""} · {account.updated}</p>
        <p className="mt-3 text-sm">{liquidCashExplanation(account, holdings, loadedAccountId === account.id, reportedCash)}</p>
        <Link className="mt-2 inline-flex min-h-11 items-center text-sm text-primary underline underline-offset-4" href={`/transactions?${new URLSearchParams({ account_id: account.id, since: "", until: "" })}`}>View account transactions</Link>
      </div>
      {manualDebt && <p className="mt-3 text-xs text-muted-foreground">{account.type === "Loan"
        ? "Meridian estimates simple interest on unpaid principal using the APR divided by 365. Payments cover accrued interest first. Saving a new balance or APR restarts the estimate."
        : "Credit card APR is used for planning. Meridian does not automatically add interest to this balance."}</p>}
      {holdingAccount && !account.institutionId && <p className="mt-3 text-xs text-muted-foreground">Positions explain allocation. Ticker updates change the account balance by that position's gain or loss.</p>}
      {(debt || holdingAccount) && (holdingAccount && account.institutionId ? (
        <p className="mt-4 text-xs text-warning">Linked holdings are managed by the institution and cannot be edited here.</p>
      ) : (
        <fieldset disabled={loadedAccountId !== account.id || savingDetails} aria-label={detailsTitle} className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
          {debt ? <>{field("principal", "Original principal ($)", "Original principal (optional)")}<label className="relative block text-xs text-muted-foreground">APR (optional)<input className={`${input} mt-1 pr-7`} type="number" inputMode="decimal" step="0.01" value={values.interest_rate ?? ""} onChange={(event) => { setDebtEdited(true); setValues({ ...values, interest_rate: event.target.value }); }} placeholder="APR (optional)" /><span className="pointer-events-none absolute right-2 top-7 text-xs text-muted-foreground">%</span></label>{field("term_months", "Term (months)", "Term months (optional)")}{field("minimum_payment", "Minimum payment ($)", "Minimum payment (optional)")}{field("origination_date", "Origination date", "Origination date", "date")}</> : <>{field("symbol", "Ticker symbol", "Ticker symbol", "text")}{field("quantity", "Quantity", "Quantity")}{field("cost_basis", "Total cost basis ($)", "Total cost basis")}{field("market_value", "Total position value ($)", "Total position value")}<label className="block min-w-0 text-xs text-muted-foreground">Asset class<select className={`${input} mt-1`} value={values.asset_class ?? "equity"} onChange={(event) => setValues({ ...values, asset_class: event.target.value })}>{["equity", "fixed_income", "real_estate", "cash", "alternatives"].map((assetClass) => <option key={assetClass}>{assetClass}</option>)}</select></label>{field("as_of", "As of date", "As of", "date")}<label className="col-span-full flex items-start gap-2 rounded-md border border-border p-3 text-xs"><input className="mt-0.5" type="checkbox" checked={values.pricing_mode === "automatic"} onChange={(event) => setValues({ ...values, pricing_mode: event.target.checked ? "automatic" : "manual" })} /><span><span className="block font-medium text-foreground">Update from ticker during sync</span><span className="mt-0.5 block text-muted-foreground">Uses the latest completed market close. The total position value above is retained if pricing fails.</span></span></label></>}
        </fieldset>
      ))}
      {holdingAccount && (
        <section className="mt-5 border-t border-border pt-4">
          <h3 className="text-xs font-semibold">Cash held in this account</h3>
          <p className="mt-1 text-xs text-muted-foreground">Report the cash portion of this account balance. It is not added to the account value or shown as a position in Investments.</p>
          <label className="mt-3 block text-xs text-muted-foreground">Cash balance
            <input className={`${input} mt-1`} type="number" inputMode="decimal" min="0" step="0.01" value={cashBalance} onChange={(event) => setCashBalance(event.target.value)} placeholder="Leave blank if unknown" />
          </label>
          <label className="mt-3 flex items-start gap-2 text-xs"><input className="mt-0.5" type="checkbox" checked={cashIsLiquid} onChange={(event) => setCashIsLiquid(event.target.checked)} /><span>Count this cash as a liquid asset <span className="block text-muted-foreground">For example, brokerage cash may be available to spend, while HSA cash may be restricted.</span></span></label>
          <Button className="mt-3" variant="outline" size="sm" type="button" onClick={() => void saveCash()} disabled={savingCash}>{savingCash ? "Saving…" : "Save cash balance"}</Button>
        </section>
      )}
      {manualDebt && (
        <section className="mt-5 border-t border-border pt-4">
          <h3 className="text-xs font-semibold">Automatic balance reductions</h3>
          <p className="mt-1 text-xs text-muted-foreground">Use a schedule to reduce the balance by a fixed amount, or match the amount of a cleared outgoing transaction. Choose one method for the same payment.</p>
          {ruleStatus}
          {rules.map((rule) => (
            <div key={rule.id} className="mt-2 flex items-center justify-between rounded-md border border-border px-3 py-2 text-xs">
              <span>{rule.mode === "merchant" ? `Merchant matches "${rule.merchant_pattern}" · uses transaction amount` : `${rule.frequency === "monthly" ? "Monthly" : "One time"} · ${formatCurrency(Number(rule.amount))}`}{rule.active ? rule.next_run_date ? ` · Next ${rule.next_run_date}` : " · Active" : " · Inactive"}</span>
              <button type="button" className="min-h-11 text-destructive" onClick={() => void removeItem(
                () => api.accounts.deleteBalanceRule(account.id, rule.id),
                () => setRules((current) => current.filter((item) => item.id !== rule.id)),
                "Unable to remove automatic payment.",
              )}>Remove</button>
            </div>
          ))}
          <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2">
            <select aria-label="Payment rule type" className={input} value={ruleMode} onChange={(event) => setRuleMode(event.target.value as "scheduled" | "merchant")}><option value="scheduled">Scheduled payment</option><option value="merchant">Merchant-linked payment</option></select>
            {ruleMode === "scheduled" ? <select aria-label="Payment frequency" className={input} value={ruleFrequency} onChange={(event) => setRuleFrequency(event.target.value as "once" | "monthly")}><option value="monthly">Monthly</option><option value="once">One time</option></select> : <label className="text-xs text-muted-foreground">Search transaction merchants<input className={`${input} mt-1`} value={merchantPattern} onChange={(event) => { setMerchantPattern(event.target.value); setSelectedMerchant(""); }} aria-label="Search payment merchants" autoComplete="off" placeholder="Type a merchant name…" /></label>}
            {ruleMode === "scheduled" && <><input aria-label="Payment amount" className={input} type="number" inputMode="decimal" min="0.01" step="0.01" value={ruleAmount} onChange={(event) => setRuleAmount(event.target.value)} placeholder="Payment amount" /><input aria-label="First payment date" className={input} type="date" value={ruleDate} onChange={(event) => setRuleDate(event.target.value)} /></>}
          </div>
          {ruleMode === "merchant" && <div className="mt-2 text-xs">
            <p className="text-muted-foreground">Select a merchant from your outgoing transactions. Cleared payments dated on or after the rule is added reduce this balance by the full payment amount, once per transaction. Interest is added separately from the saved APR.</p>
            {selectedMerchant ? <p className="mt-2 rounded border border-border bg-muted px-2 py-2" role="status">Selected transaction merchant: <strong>{selectedMerchant}</strong>. Payments with matching merchant words will update this loan.</p> : merchantLoading ? <p className="mt-2">Searching transactions…</p> : merchantError ? <p role="alert" className="mt-2 text-destructive">{merchantError}</p> : <ul className="mt-2 max-h-36 overflow-auto rounded border border-border" aria-label="Matching transaction merchants">{merchantOptions.map((merchant) => <li key={merchant}><button type="button" className="w-full px-2 py-2 text-left hover:bg-muted focus:bg-muted" onClick={() => { setSelectedMerchant(merchant); setMerchantPattern(merchant); }}>{merchant}</button></li>)}{!merchantOptions.length && <li className="p-2 text-muted-foreground">No matching outgoing transaction merchants.</li>}</ul>}
          </div>}
          <Button className="mt-2" variant="outline" size="sm" type="button" onClick={() => void addRule()} disabled={rulesStatus !== "loaded" || savingRule || (ruleMode === "scheduled" ? Number(ruleAmount) < 0.01 || !ruleDate : !selectedMerchant)}>Add automatic payment</Button>
        </section>
      )}
      {!debt && holdings.map((holding) => (
        <div key={holding.id} className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="min-w-0">
            <p className="font-mono font-medium">{holding.symbol}</p>
            <p className="mt-1 break-words tabular-nums">{formatCurrency(Number(holding.market_value))} market value · {Number(holding.quantity).toLocaleString("en-US", { maximumFractionDigits: 12 })} shares</p>
            <p className="mt-1 break-words text-muted-foreground">{holding.cost_basis == null ? "Cost basis unavailable" : `${formatCurrency(Number(holding.cost_basis))} cost basis`} · {holding.asset_class.replaceAll("_", " ")}</p>
            <p className="mt-1 text-muted-foreground">{account.institutionId
              ? holding.last_price == null ? "Institution price unavailable"
                : `Institution price ${formatUnitPrice(Number(holding.last_price))} ${holding.price_as_of ? "as of " + holding.price_as_of : "(date unavailable)"}`
              : holding.pricing_mode === "automatic" ? holding.last_price != null
                ? `Ticker price ${formatUnitPrice(Number(holding.last_price))} as of ${holding.as_of}` : "Awaiting next completed close" : `Manual pricing as of ${holding.as_of}`}</p>
          </div>
          {!account.institutionId && <div className="flex flex-wrap items-center gap-3"><label className="flex min-h-11 items-center gap-1"><input type="checkbox" aria-label={`Update ${holding.symbol} from ticker during sync`} checked={holding.pricing_mode === "automatic"} disabled={updatingHoldingId === holding.id} onChange={(event) => void setHoldingPricingMode(holding, event.target.checked)} />Auto update</label><button type="button" className="min-h-11 text-destructive" onClick={() => void removeItem(
            () => api.accounts.deleteHolding(holding.id),
            () => setHoldings((current) => current.filter((row) => row.id !== holding.id)),
            "Unable to remove holding.",
          )}>Remove</button></div>}
        </div>
      ))}
      {manualInvestment && (
        <section className="mt-5 border-t border-border pt-4">
          <h3 className="text-xs font-semibold">Recurring account contributions</h3>
          <p className="mt-1 text-xs text-muted-foreground">Add a fixed amount every month to this account and distribute it across holdings in proportion to their current values. Quantities and known cost bases increase too. Accounts without holdings receive a cash position.</p>
          {ruleStatus}
          {contributionRules.map((rule) => (
            <div key={rule.id} className="mt-2 flex items-center justify-between gap-3 rounded-md border border-border px-3 py-2 text-xs">
              <span>{formatCurrency(Number(rule.amount))} on the {ordinal(rule.day_of_month)} · {rule.active ? `Next ${rule.next_run_date}` : "Inactive"}</span>
              <button type="button" className="min-h-11 text-destructive" onClick={() => void removeItem(
                () => api.accounts.deleteContributionRule(account.id, rule.id),
                () => setContributionRules((current) => current.filter((item) => item.id !== rule.id)),
                "Unable to remove recurring contribution.",
              )}>Remove</button>
            </div>
          ))}
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
            <input aria-label="Contribution amount" className={input} type="number" inputMode="decimal" min="0.01" step="0.01" value={contributionAmount} onChange={(event) => setContributionAmount(event.target.value)} placeholder="Contribution amount" />
            <select aria-label="Contribution day" className={input} value={contributionDay} onChange={(event) => setContributionDay(event.target.value)}>
              {Array.from({ length: 31 }, (_, index) => index + 1).map((day) => <option key={day} value={day}>{ordinal(day)} of each month</option>)}
            </select>
          </div>
          <p className="mt-2 text-[11px] text-muted-foreground">For two monthly contributions, add two rules. Dates such as the 30th or 31st run on the final day of shorter months.</p>
          <Button className="mt-2" variant="outline" size="sm" type="button" onClick={() => void addContributionRule()} disabled={rulesStatus !== "loaded" || savingContribution || Number(contributionAmount) < 0.01}>{savingContribution ? "Adding…" : "Add recurring contribution"}</Button>
        </section>
      )}
      {error && <p role="alert" className="mt-2 text-xs text-destructive">{error}</p>}
      <div className="mt-4 flex justify-end gap-2">
        {debt && <AskMeriButton question="What should I consider when planning to pay off my saved debts?" disabled={savingRule || loadedAccountId !== account.id}
          beforeOpen={(openDraft) => {
            if ((debtEdited || ruleAmount || ruleDate || merchantPattern || selectedMerchant)
              && !window.confirm("Meri uses saved account details. Discard your unsaved changes and open the draft?")) return;
            onClose();
            openDraft();
          }} />}
        <Button variant="outline" size="sm" onClick={onClose}>Close</Button>
        {(!holdingAccount || !account.institutionId) && <Button size="sm" disabled={loadedAccountId !== account.id} onClick={() => void save()}>{loadedAccountId === account.id ? "Save" : "Loading…"}</Button>}
      </div>
    </DialogShell>
  );
}
