"use client";

import { useId, useRef, useState } from "react";
import { Panel, PanelHeader } from "@/components/panel";
import { Button } from "@/components/ui/button";
import { useCurrentRetirementBalance, useDataRefresh, useProfileSummary } from "@/lib/data-provider";
import { api, ApiError } from "@/lib/api-client";
import { displayProjectionDollars, type ProjectionDollarDisplay } from "@/lib/projection-dollars";
import { HIDDEN_AMOUNT, useAmountsHidden, useCurrencyFormatter } from "@/lib/visibility";

const MAX_RETIREMENT_AGE = 94;
const MAX_MONTHLY_CONTRIBUTION = Math.floor(10_000_000 / 12 * 100) / 100;
const numericClass = "h-11 w-24 rounded-md border border-border bg-background px-2.5 text-right text-sm tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring";

type Draft = { age: string; contribution: string; annualReturn: string };
type Inputs = {
  currentAge: number;
  retirementAge: number;
  contribution: number;
  annualReturn: number;
  startingBalance: number;
  inflationRate: number;
  withdrawalRate: number;
};
type Run = {
  inputs: Inputs;
  balance: number;
  monthlyWithdrawal: number;
  years: number;
};

export function ProjectionAssumptions({ dollarDisplay }: { dollarDisplay: ProjectionDollarDisplay }) {
  const profile = useProfileSummary();
  const refresh = useDataRefresh();
  const retirementBalance = useCurrentRetirementBalance();
  const formatCurrency = useCurrencyFormatter();
  const amountsHidden = useAmountsHidden();
  const fieldId = useId();
  const latestRun = useRef(0);
  const currentAge = profile?.currentAge ?? null;
  const projectionEligible = currentAge != null && currentAge >= 18 && currentAge < MAX_RETIREMENT_AGE;
  const minAge = currentAge == null ? 18 : Math.min(currentAge + 1, MAX_RETIREMENT_AGE);
  const [edited, setEdited] = useState<Draft | null>(null);
  const [lastRun, setLastRun] = useState<Run | null>(null);
  const [previousRun, setPreviousRun] = useState<Run | null>(null);
  const [runningKey, setRunningKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedKey, setSavedKey] = useState<string | null>(null);

  const draft = edited ?? {
    age: String(Math.min(MAX_RETIREMENT_AGE, Math.max(minAge, profile?.targetRetirementAge ?? 65))),
    contribution: String(profile?.monthlySurplusEstimate ?? 0),
    annualReturn: String(Math.round(Number(profile?.expectedReturn ?? 0.065) * 10_000) / 100),
  };
  const age = Number(draft.age);
  const contribution = Number(draft.contribution);
  const annualReturn = Number(draft.annualReturn);
  const validDraft = Object.values(draft).every((value) => value !== "")
    && Number.isInteger(age) && age >= minAge && age <= MAX_RETIREMENT_AGE
    && Number.isFinite(contribution) && contribution >= 0 && contribution <= MAX_MONTHLY_CONTRIBUTION
    && Number.isFinite(annualReturn) && annualReturn >= 0 && annualReturn <= 20;
  const scenarioKey = JSON.stringify([draft, profile?.inflationRate, profile?.defaultWithdrawalRate]);
  const inputs: Inputs | null = validDraft && profile && projectionEligible && retirementBalance != null
    ? {
        currentAge,
        retirementAge: age,
        contribution,
        annualReturn,
        startingBalance: retirementBalance,
        inflationRate: Number(profile.inflationRate),
        withdrawalRate: profile.defaultWithdrawalRate,
      }
    : null;
  const runKey = inputs == null ? null : JSON.stringify(inputs);
  const resultIsStale = lastRun != null && JSON.stringify(lastRun.inputs) !== runKey;

  function update(key: keyof Draft, value: string) {
    setEdited({ ...draft, [key]: value });
    setError(null);
    setSaveError(null);
  }

  async function runProjection() {
    if (inputs == null || runKey == null) return;
    const requestId = ++latestRun.current;
    setRunningKey(runKey);
    setError(null);
    try {
      const result = await api.simulations.retirement({
        current_age: inputs.currentAge,
        retirement_age: inputs.retirementAge,
        current_retirement_balance: String(inputs.startingBalance),
        expected_return: (inputs.annualReturn / 100).toFixed(4),
        annual_contribution: String(Math.round(inputs.contribution * 1200) / 100),
        inflation_rate: String(inputs.inflationRate),
        withdrawal_rate: String(inputs.withdrawalRate),
      });
      if (requestId !== latestRun.current) return;
      setPreviousRun(lastRun);
      setLastRun({
        inputs,
        balance: Number(result.projected_balance_at_retirement),
        monthlyWithdrawal: Number(result.monthly_sustainable_withdrawal),
        years: result.years_to_retirement,
      });
    } catch (err) {
      if (requestId === latestRun.current) setError(err instanceof ApiError ? err.message : "Couldn't run the projection.");
    } finally {
      if (requestId === latestRun.current) setRunningKey(null);
    }
  }

  async function saveScenario() {
    if (!profile || !projectionEligible || !validDraft) return;
    setSaving(true);
    setSaveError(null);
    try {
      await api.scenarios.create({
        name: `Retire at ${age}`,
        current_age: currentAge,
        retirement_age: age,
        monthly_contribution: String(contribution),
        expected_return: (annualReturn / 100).toFixed(4),
        inflation_rate: profile.inflationRate,
        withdrawal_rate: String(profile.defaultWithdrawalRate),
      });
      refresh();
      setSavedKey(scenarioKey);
    } catch (err) {
      setSaveError(err instanceof ApiError ? err.message : "Couldn't save that scenario.");
    } finally {
      setSaving(false);
    }
  }

  function runMoney(run: Run, value: number) {
    return formatCurrency(displayProjectionDollars(value, run.years, run.inputs.inflationRate, dollarDisplay));
  }

  const fields = [
    { key: "age", label: "Target retirement age", exactLabel: "Exact retirement age", min: minAge, max: MAX_RETIREMENT_AGE, step: 1, sliderMax: MAX_RETIREMENT_AGE, sliderStep: 1 },
    { key: "contribution", label: "Monthly contribution", exactLabel: "Exact monthly contribution in today’s dollars", min: 0, max: MAX_MONTHLY_CONTRIBUTION, step: 0.01, sliderMax: Math.max(10_000, Math.ceil(contribution / 100) * 100), sliderStep: 100 },
    { key: "annualReturn", label: "Expected real return", exactLabel: "Exact expected real return percent", min: 0, max: 20, step: 0.01, sliderMax: 20, sliderStep: 0.1 },
  ] as const;

  return (
    <Panel>
      <PanelHeader title="What-if assumptions" description="Try a retirement age, monthly contribution, and expected real return." />
      {currentAge == null && <p className="my-3 rounded-md bg-muted p-3 text-sm text-muted-foreground">Add your date of birth in Settings to run age-based retirement projections.</p>}
      {currentAge != null && currentAge < 18 && <p className="my-3 rounded-md bg-muted p-3 text-sm text-muted-foreground">Quick projections start at age 18.</p>}
      {currentAge != null && currentAge >= MAX_RETIREMENT_AGE && <p className="my-3 rounded-md bg-muted p-3 text-sm text-muted-foreground">Quick projections use age 95 as the life expectancy and require a future retirement age of 94 or younger.</p>}
      <div className="space-y-3 py-4">
        {fields.map((field) => (
          <div key={field.key} className="min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor={`${fieldId}-${field.key}`} className="text-sm font-medium text-foreground">
                {field.label}
                {field.key === "contribution" && <span className="ml-1 font-normal text-muted-foreground">(today’s dollars)</span>}
              </label>
              {field.key === "contribution" && amountsHidden ? <span>{HIDDEN_AMOUNT}</span> : (
                <div className="flex items-center gap-1">
                  <input
                    type="number"
                    aria-label={field.exactLabel}
                    min={field.min}
                    max={field.max}
                    step={field.step}
                    value={draft[field.key]}
                    disabled={!projectionEligible}
                    onChange={(event) => update(field.key, event.target.value)}
                    className={numericClass}
                  />
                  {field.key === "annualReturn" && <span className="text-sm text-muted-foreground">%</span>}
                </div>
              )}
            </div>
            {(field.key !== "contribution" || !amountsHidden) && (
              <input
                id={`${fieldId}-${field.key}`}
                type="range"
                min={field.min}
                max={field.sliderMax}
                step={field.sliderStep}
                value={draft[field.key]}
                disabled={!projectionEligible}
                onChange={(event) => update(field.key, event.target.value)}
                className="h-8 w-full cursor-pointer accent-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-default"
              />
            )}
          </div>
        ))}
        {projectionEligible && !validDraft && (
          <p role="status" className="text-sm text-muted-foreground">Use a whole retirement age between {minAge} and {MAX_RETIREMENT_AGE}, a contribution from {formatCurrency(0)} to {formatCurrency(MAX_MONTHLY_CONTRIBUTION)}, and a return from 0% to 20%.</p>
        )}
      </div>

      {lastRun && (
        <div className="rounded-md border border-border bg-muted/30 p-3">
          <div className="flex flex-wrap items-baseline justify-between gap-1">
            <p className="text-sm font-medium text-foreground">Retirement balance at age {lastRun.inputs.retirementAge}</p>
            <p className="text-xl font-semibold text-primary tabular-nums">{runMoney(lastRun, lastRun.balance)}</p>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            {runMoney(lastRun, lastRun.monthlyWithdrawal)}/mo at a {lastRun.inputs.withdrawalRate * 100}% withdrawal rate
            <span> · {dollarDisplay === "future" ? "Future dollars at retirement" : "Today’s dollars"}</span>
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Run inputs: {formatCurrency(lastRun.inputs.startingBalance)} starting balance, {formatCurrency(lastRun.inputs.contribution)}/mo in today’s dollars, {lastRun.inputs.annualReturn}% real return, {lastRun.years} years to retirement.
          </p>
          {resultIsStale && <p className="mt-2 text-sm font-medium text-foreground">Showing the last run. Run again to apply the current inputs.</p>}
          {previousRun && (
            <details className="mt-3 border-t border-border pt-2">
              <summary className="min-h-8 cursor-pointer text-sm font-medium text-foreground">What changed?</summary>
              <table className="w-full text-sm">
                <thead className="text-xs text-muted-foreground">
                  <tr><th scope="col" className="pb-2 pr-2 text-left font-medium">Input or result</th><th scope="col" className="pb-2 text-right font-medium">Previous run</th><th scope="col" className="pb-2 text-right font-medium">Last run</th></tr>
                </thead>
                <tbody>
                  {[
                    ["Current age", previousRun.inputs.currentAge, lastRun.inputs.currentAge],
                    ["Retirement age", previousRun.inputs.retirementAge, lastRun.inputs.retirementAge],
                    ["Starting balance", formatCurrency(previousRun.inputs.startingBalance), formatCurrency(lastRun.inputs.startingBalance)],
                    ["Monthly contribution (today)", formatCurrency(previousRun.inputs.contribution), formatCurrency(lastRun.inputs.contribution)],
                    ["Real return", `${previousRun.inputs.annualReturn}%`, `${lastRun.inputs.annualReturn}%`],
                    ["Withdrawal rate", `${previousRun.inputs.withdrawalRate * 100}%`, `${lastRun.inputs.withdrawalRate * 100}%`],
                    ["Inflation rate", `${previousRun.inputs.inflationRate * 100}%`, `${lastRun.inputs.inflationRate * 100}%`],
                    ["Retirement balance", runMoney(previousRun, previousRun.balance), runMoney(lastRun, lastRun.balance)],
                    ["Monthly withdrawal", runMoney(previousRun, previousRun.monthlyWithdrawal), runMoney(lastRun, lastRun.monthlyWithdrawal)],
                  ].map(([label, before, after]) => (
                    <tr key={label} className="border-t border-border/60">
                      <th scope="row" className="py-2 pr-2 text-left font-normal text-muted-foreground">{label}</th>
                      <td className="py-2 pl-2 text-right tabular-nums">{before}</td>
                      <td className="py-2 pl-2 text-right tabular-nums">{after}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          )}
        </div>
      )}
      <div className="flex flex-wrap gap-2 pt-4">
        <Button size="sm" className="min-h-11" onClick={runProjection} disabled={!inputs || runningKey === runKey}>
          {runningKey != null && runningKey === runKey ? "Running…" : "Run projection"}
        </Button>
        <Button size="sm" variant="outline" className="min-h-11" onClick={saveScenario} disabled={saving || !projectionEligible || !validDraft}>
          {saving ? "Saving…" : "Save as scenario"}
        </Button>
      </div>
      {savedKey === scenarioKey && <p role="status" className="mt-2 text-sm text-muted-foreground">Saved as scenario.</p>}
      {(error || saveError) && <p role="alert" className="mt-2 text-sm text-destructive">{error ?? saveError}</p>}
    </Panel>
  );
}
