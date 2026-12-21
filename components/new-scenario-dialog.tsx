"use client";

import { useEffect, useState } from "react";
import { Loader2, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { DialogShell } from "@/components/ui/dialog-shell";
import { api, ApiError } from "@/lib/api-client";
import type { Scenario } from "@/lib/data";
import { useCurrentAge, useCurrentRetirementBalance, useDataRefresh, useProfileSummary } from "@/lib/data-provider";
import { sanitizeUnsignedNumberInput } from "@/lib/numeric-input";
import { HIDDEN_AMOUNT, useAmountsHidden } from "@/lib/visibility";

const inputClass =
  "h-9 w-full rounded-md border border-border bg-background px-2.5 text-[13px] text-foreground outline-none transition-colors placeholder:text-muted-foreground focus:border-ring focus:ring-3 focus:ring-ring/20";

export type ScenarioEditorValues = Pick<Scenario, "id" | "name" | "description" | "retirementAge" | "monthlyContribution" | "expectedReturn" | "desiredMonthlyIncomeToday">;

type Props = {
  open: boolean;
  onClose: () => void;
  /** When provided, the dialog edits this scenario (PATCH) instead of
   * creating a new one (POST). */
  scenario?: ScenarioEditorValues | null;
};

const DEFAULT_RETIREMENT_AGE = "65";
const DEFAULT_EXPECTED_RETURN = "6.5";

export function NewScenarioDialog({ open, onClose, scenario = null }: Props) {
  const currentAge = useCurrentAge();
  const amountsHidden = useAmountsHidden();
  const currentRetirementBalance = useCurrentRetirementBalance();
  const refresh = useDataRefresh();
  const profile = useProfileSummary();
  const profileRetirementAge = profile?.targetRetirementAge;
  const profileExpectedReturn = profile?.expectedReturn;
  const isEditing = scenario != null;

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [retirementAge, setRetirementAge] = useState(DEFAULT_RETIREMENT_AGE);
  const [monthlyContribution, setMonthlyContribution] = useState("");
  const [expectedReturn, setExpectedReturn] = useState(DEFAULT_EXPECTED_RETURN);
  const [useIncomeTarget, setUseIncomeTarget] = useState(false);
  const [desiredIncome, setDesiredIncome] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Reset/prefill whenever the dialog opens or which scenario it's editing
  // changes, so stale values from a previous open don't leak in.
  useEffect(() => {
    if (!open) return;
    if (scenario) {
      setName(scenario.name);
      setDescription(scenario.description ?? "");
      setRetirementAge(String(scenario.retirementAge));
      setMonthlyContribution(scenario.monthlyContribution ? String(scenario.monthlyContribution) : "");
      setExpectedReturn(String(Math.round(scenario.expectedReturn * 10_000) / 100));
      setUseIncomeTarget(scenario.desiredMonthlyIncomeToday != null);
      setDesiredIncome(
        scenario.desiredMonthlyIncomeToday != null ? String(scenario.desiredMonthlyIncomeToday) : "",
      );
    } else {
      setName("");
      setDescription("");
      setRetirementAge(String(profileRetirementAge ?? DEFAULT_RETIREMENT_AGE));
      setMonthlyContribution("");
      setExpectedReturn(profileExpectedReturn ? String(Math.round(Number(profileExpectedReturn) * 10_000) / 100) : DEFAULT_EXPECTED_RETURN);
      setUseIncomeTarget(false);
      setDesiredIncome("");
    }
    setError(null);
  }, [open, scenario, profileRetirementAge, profileExpectedReturn]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError("Give the scenario a name.");
      return;
    }
    if (currentAge == null) {
      setError("Add your date of birth in Settings before creating an age-based scenario.");
      return;
    }
    const retirementAgeNum = Number(retirementAge);
    if (!Number.isInteger(retirementAgeNum) || retirementAgeNum <= 0 || retirementAgeNum >= 95) {
      setError("Enter a whole retirement age below 95.");
      return;
    }
    if (retirementAgeNum <= currentAge) {
      setError(`Retirement age must be after your current age (${currentAge}).`);
      return;
    }
    const expectedReturnNum = Number(expectedReturn);
    if (!Number.isFinite(expectedReturnNum) || expectedReturnNum < 0 || expectedReturnNum > 20) {
      setError("Expected real return should be a percentage between 0 and 20.");
      return;
    }
    let desiredIncomeNum: number | null = null;
    if (useIncomeTarget) {
      desiredIncomeNum = Number(desiredIncome);
      if (!Number.isFinite(desiredIncomeNum) || desiredIncomeNum <= 0) {
        setError("Enter a monthly income target greater than 0, or turn the target off.");
        return;
      }
    }

    setSubmitting(true);
    setError(null);
    try {
      if (isEditing && scenario) {
        const wasTargetSet = scenario.desiredMonthlyIncomeToday != null;
        await api.scenarios.update(scenario.id, {
          name: name.trim(),
          description: description.trim(),
          retirement_age: retirementAgeNum,
          monthly_contribution: monthlyContribution.trim() || "0",
          expected_return: (expectedReturnNum / 100).toFixed(4),
          ...(useIncomeTarget
            ? { desired_monthly_income_today: String(desiredIncomeNum) }
            : wasTargetSet
              ? { clear_income_target: true }
              : {}),
        });
        if (currentRetirementBalance != null) {
          try { await api.scenarios.run(scenario.id, {
            current_age: currentAge,
            current_retirement_balance: String(currentRetirementBalance),
            include_monte_carlo: true,
            monte_carlo_trials: 1000,
          }); } catch (runError) {
            refresh();
            setError(runError instanceof ApiError ? `Changes saved, but the new projection could not run: ${runError.message}` : "Changes saved, but the new projection could not run.");
            return;
          }
        }
        refresh();
        onClose();
        return;
      } else {
        await api.scenarios.create({
          name: name.trim(),
          description: description.trim() || undefined,
          current_age: currentAge,
          retirement_age: retirementAgeNum,
          monthly_contribution: monthlyContribution.trim() || undefined,
          expected_return: (expectedReturnNum / 100).toFixed(4),
          inflation_rate: profile?.inflationRate,
          withdrawal_rate: profile ? String(profile.defaultWithdrawalRate) : undefined,
          desired_monthly_income_today: useIncomeTarget ? String(desiredIncomeNum) : undefined,
        });
      }
      refresh();
      onClose();
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : `Couldn't ${isEditing ? "save" : "create"} that scenario. Try again.`,
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <DialogShell onClose={onClose} closeDisabled={submitting} ariaLabel="Scenario editor" panelClassName="max-w-lg rounded-lg bg-card">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <h2 className="text-lg font-semibold text-foreground">
            {isEditing ? "Edit scenario" : "New scenario"}
          </h2>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="grid size-11 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            aria-label="Close"
          >
            <X className="size-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="max-h-[min(75dvh,42rem)] space-y-4 overflow-y-auto px-4 py-4">
          <div>
            <label htmlFor="scenario-name" className="mb-1 block text-sm font-medium text-foreground">Name</label>
            <input
              id="scenario-name"
              className={inputClass}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Retire at 60"
              autoFocus
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="scenario-retirement-age" className="mb-1 block text-sm font-medium text-foreground">Retirement age</label>
              <input
                id="scenario-retirement-age"
                className={inputClass}
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                value={retirementAge}
                onChange={(e) => setRetirementAge(sanitizeUnsignedNumberInput(e.target.value, false))}
              />
            </div>
            <div>
              <label htmlFor="scenario-expected-return" className="mb-1 block text-sm font-medium text-foreground">
                Expected real return
              </label>
              <div className="relative"><input id="scenario-expected-return" className={`${inputClass} pr-7`} type="text" inputMode="decimal" pattern="[0-9]*[.]?[0-9]*" value={expectedReturn} onChange={(e) => setExpectedReturn(sanitizeUnsignedNumberInput(e.target.value))} /><span className="pointer-events-none absolute right-2.5 top-2 text-[13px] text-muted-foreground">%</span></div>
              <p className="mt-1 text-[11px] text-muted-foreground">Annual %, e.g. 6.5</p>
            </div>
          </div>

          <div>
            <label htmlFor="scenario-monthly-contribution" className="mb-1 block text-sm font-medium text-foreground">
              Monthly retirement contribution
            </label>
            <input
              className={inputClass}
              type="text"
              inputMode="decimal"
              pattern="[0-9]*[.]?[0-9]*"
              id="scenario-monthly-contribution"
              value={amountsHidden ? "" : monthlyContribution}
              disabled={amountsHidden}
              onChange={(e) => setMonthlyContribution(sanitizeUnsignedNumberInput(e.target.value))}
              placeholder={amountsHidden ? HIDDEN_AMOUNT : "0"}
            />
            <p className="mt-1 text-[11px] text-muted-foreground">
              Added to your retirement balance each month — also counts toward total net worth,
              since it's new money going into your accounts.
            </p>
          </div>

          <div className="rounded-md border border-border p-3">
            <label className="flex items-center gap-2 text-[12px] font-medium text-foreground">
              <input
                type="checkbox"
                checked={useIncomeTarget}
                disabled={amountsHidden}
                onChange={(e) => setUseIncomeTarget(e.target.checked)}
                className="size-3.5 rounded border-border"
              />
              Target a specific retirement income
            </label>
            {useIncomeTarget ? (
              <div className="mt-2">
                <label htmlFor="scenario-desired-income" className="mb-1 block text-sm font-medium text-foreground">
                  Desired monthly income, in today&apos;s dollars
                </label>
                <input
                  className={inputClass}
                  type="text"
                  inputMode="decimal"
                  pattern="[0-9]*[.]?[0-9]*"
                  id="scenario-desired-income"
                  value={amountsHidden ? "" : desiredIncome}
                  disabled={amountsHidden}
                  onChange={(e) => setDesiredIncome(sanitizeUnsignedNumberInput(e.target.value))}
                  placeholder={amountsHidden ? HIDDEN_AMOUNT : "e.g. 5000"}
                />
                <p className="mt-1 text-[11px] text-muted-foreground">
                  What this amount could buy today. We&apos;ll inflate it forward to the actual
                  nominal dollars you&apos;ll need at retirement, and keep escalating it with
                  inflation every year of retirement so your purchasing power stays constant —
                  this replaces the standard withdrawal-rate calculation for this scenario.
                </p>
              </div>
            ) : (
              <p className="mt-1.5 text-[11px] text-muted-foreground">
                Off: this scenario uses your saved withdrawal-rate default ({((profile?.defaultWithdrawalRate ?? 0.04) * 100).toFixed(1)}% of balance).
              </p>
            )}
          </div>

          <div>
            <label htmlFor="scenario-description" className="mb-1 block text-sm font-medium text-foreground">
              Description <span className="text-muted-foreground">(optional)</span>
            </label>
            <textarea
              id="scenario-description"
              className={`${inputClass} h-16 resize-none py-2`}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="What's different about this scenario?"
            />
          </div>

          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="outline" size="sm" className="min-h-11" onClick={onClose} disabled={submitting}>
              Cancel
            </Button>
            <Button type="submit" size="sm" className="min-h-11" disabled={submitting}>
              {submitting ? <Loader2 className="animate-spin" /> : null}
              {isEditing ? "Save changes" : "Create scenario"}
            </Button>
          </div>
        </form>
    </DialogShell>
  );
}
