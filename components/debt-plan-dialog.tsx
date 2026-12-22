"use client";

import { useRef, useState } from "react";
import { api, type ApiDebtPlan } from "@/lib/api-client";
import type { Account } from "@/lib/data";
import { useAmountsHidden, useCurrencyFormatter } from "@/lib/visibility";
import { Button } from "@/components/ui/button";
import { DialogShell } from "@/components/ui/dialog-shell";
import { sanitizeUnsignedNumberInput } from "@/lib/numeric-input";
import { AskMeriButton } from "@/components/ask-meri-button";

const strategies = [
  { id: "avalanche", name: "Avalanche", priority: "Highest APR first" },
  { id: "snowball", name: "Snowball", priority: "Smallest balance first" },
] as const;

type Comparison = { extra: string; accountKey: string; plans: ApiDebtPlan[] };

export function DebtPlanDialog({ accounts, onClose }: { accounts: Account[]; onClose: () => void }) {
  const [extra, setExtra] = useState("0");
  const [sliderMax, setSliderMax] = useState(1_000);
  const [comparison, setComparison] = useState<Comparison | null>(null);
  const [calculating, setCalculating] = useState(false);
  const [failed, setFailed] = useState(false);
  const [error, setError] = useState("");
  const inFlight = useRef(false);
  const formatCurrency = useCurrencyFormatter();
  const amountsHidden = useAmountsHidden();
  const accountKey = JSON.stringify(accounts.map(({ id, balance }) => [id, balance]));
  const payment = Number(extra);
  const valid = extra !== "" && Number.isFinite(payment) && payment >= 0;
  const stale = comparison && (failed || !valid || Number(comparison.extra) !== payment || comparison.accountKey !== accountKey);
  const avalanche = comparison?.plans[0];
  const snowball = comparison?.plans[1];
  const comparable = avalanche?.paid_off && snowball?.paid_off;
  const monthsDifference = comparable ? avalanche.months_to_debt_free - snowball.months_to_debt_free : 0;
  const interestDifference = comparable ? Number(avalanche.total_interest_paid) - Number(snowball.total_interest_paid) : 0;

  async function calculate() {
    if (inFlight.current || !valid) return;
    inFlight.current = true;
    setCalculating(true);
    setError("");
    const inputs = { account_ids: accounts.map((account) => account.id), extra_monthly_payment: extra };
    try {
      const results = await Promise.allSettled(strategies.map(({ id }) => api.simulations.debtOptimization({ ...inputs, strategy: id })));
      const failure = results.find((result) => result.status === "rejected");
      if (failure) throw failure.reason;
      setComparison({ extra, accountKey, plans: results.flatMap((result) => result.status === "fulfilled" ? [result.value] : []) });
      setFailed(false);
    } catch (cause) {
      setFailed(true);
      setError(cause instanceof Error ? cause.message : "Unable to calculate payoff plans.");
    } finally {
      inFlight.current = false;
      setCalculating(false);
    }
  }

  if (amountsHidden) return null;

  return (
    <DialogShell onClose={onClose} ariaLabelledBy="debt-plan-title" panelClassName="max-w-2xl rounded-lg bg-card p-5">
      <h2 id="debt-plan-title" className="text-xl font-semibold">Plan debt payoff</h2>
      <p className="mt-1 text-sm text-muted-foreground">Compare both strategies using current balances, saved APRs and minimum payments.</p>
      <form className="mt-4" onSubmit={(event) => { event.preventDefault(); void calculate(); }}>
        <div className="grid items-end gap-3 sm:grid-cols-[1fr_11rem]">
          <label className="min-w-0 text-xs text-muted-foreground">Adjust extra monthly payment
            <input className="block h-10 w-full accent-primary" type="range" min="0" max={sliderMax} step="0.01" value={valid ? Math.min(payment, sliderMax) : 0} onChange={(event) => setExtra(event.target.value)} />
          </label>
          <label className="text-xs text-muted-foreground">Extra monthly payment
            <input className="mt-1 block h-10 w-full rounded-md border border-border bg-background px-2 text-sm tabular-nums text-foreground" type="text" inputMode="decimal" pattern="[0-9]*[.]?[0-9]*" required value={extra} onChange={(event) => setExtra(sanitizeUnsignedNumberInput(event.target.value))} onBlur={() => { if (valid && payment > sliderMax) setSliderMax(Math.ceil(payment * 2)); }} />
          </label>
        </div>
        {comparison && <p role="status" className="mt-4 text-xs text-muted-foreground">
          {stale ? "Previous results. Calculate again to update them. " : ""}Extra payment used {formatCurrency(Number(comparison.extra))} per month.
        </p>}
        <div className="mt-4 grid grid-cols-2 gap-3">
          {strategies.map(({ id, name, priority }) => {
            const plan = comparison?.plans.find((item) => item.strategy === id);
            return <section key={id} className="min-w-0 border-t border-border pt-3">
              <h3 className="font-semibold">{name}</h3>
              <p className="text-xs text-muted-foreground">{priority}</p>
              {plan && <div className="mt-3 space-y-1.5 text-sm">
                <p className="font-medium">{plan.paid_off ? `Debt-free in ${plan.months_to_debt_free} months` : "Payoff beyond the model horizon"}</p>
                <p>Estimated interest{!plan.paid_off ? " within model horizon" : ""} <span className="tabular-nums">{formatCurrency(Number(plan.total_interest_paid))}</span></p>
                <p className="break-words text-muted-foreground">Order {plan.payoff_order.join(" → ") || "None"}</p>
                {plan.warning && <p className="text-xs text-warning">{plan.warning}</p>}
              </div>}
            </section>;
          })}
        </div>
        {comparable && !stale && <p className="mt-4 border-t border-border pt-3 text-sm tabular-nums">
          Avalanche compared with snowball · {monthsDifference === 0 ? "Same payoff month" : `${Math.abs(monthsDifference)} months ${monthsDifference > 0 ? "later" : "earlier"}`} · {interestDifference === 0 ? "Same interest" : `${formatCurrency(Math.abs(interestDifference))} ${interestDifference > 0 ? "more" : "less"} interest`}
        </p>}
        {error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}
        <div className="mt-5 flex justify-end gap-2">
          <AskMeriButton disabled={calculating || !valid} question={`How do avalanche and snowball compare for my saved debts with ${formatCurrency(payment)} extra per month? What should I check before choosing a payoff strategy?`} beforeOpen={(openDraft) => { onClose(); openDraft(); }} />
          <Button type="button" variant="outline" onClick={onClose}>Close</Button>
          <Button type="submit" disabled={calculating || !valid || !accounts.length}>{calculating ? "Calculating…" : "Calculate"}</Button>
        </div>
      </form>
    </DialogShell>
  );
}
