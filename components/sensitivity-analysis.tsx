"use client";

import { useRef, useState } from "react";

import { Panel, PanelHeader } from "@/components/panel";
import { Button } from "@/components/ui/button";
import { api, ApiError } from "@/lib/api-client";
import type { Scenario } from "@/lib/data";
import { useCurrentAge, useCurrentRetirementBalance } from "@/lib/data-provider";
import { useAuth } from "@/lib/auth-context";
import { displayProjectionDollars, type ProjectionDollarDisplay } from "@/lib/projection-dollars";
import { useAmountsHidden, useCurrencyFormatter } from "@/lib/visibility";

type Row = { label: string; kind: string; value: number; note: string };

export function SensitivityAnalysis({ scenarios, dollarDisplay }: { scenarios: Scenario[]; dollarDisplay: ProjectionDollarDisplay }) {
  const currentAge = useCurrentAge();
  const currentRetirementBalance = useCurrentRetirementBalance();
  const { isDemo } = useAuth();
  const amountsHidden = useAmountsHidden();
  const formatCurrency = useCurrencyFormatter();
  const latestRequest = useRef(0);
  const [scenarioId, setScenarioId] = useState("");
  const [result, setResult] = useState<{ key: string; rows: Row[] } | null>(null);
  const [runningKey, setRunningKey] = useState<string | null>(null);
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null);

  const selected = scenarios.find((scenario) => scenario.id === scenarioId) ?? scenarios[0];
  const key = selected ? JSON.stringify([
    selected.id, selected.retirementAge, selected.monthlyContribution, selected.expectedReturn,
    selected.inflationRate, selected.withdrawalRate, selected.desiredMonthlyIncomeToday,
    currentAge, currentRetirementBalance,
  ]) : null;
  const canRun = selected != null && currentAge != null && currentAge < selected.retirementAge && currentRetirementBalance != null;

  async function runAnalysis() {
    if (!canRun || key == null) return;
    const requestId = ++latestRequest.current;
    setRunningKey(key);
    setFailure(null);
    try {
      const response = await api.scenarios.sensitivity(selected.id, {
        current_age: currentAge,
        current_retirement_balance: String(currentRetirementBalance),
      });
      if (requestId !== latestRequest.current) return;
      setResult({ key, rows: response.rows.map((row) => ({ ...row, value: Number(row.value) })) });
    } catch (err) {
      if (requestId === latestRequest.current) {
        setFailure({ key, message: err instanceof ApiError ? err.message : "Couldn't compute sensitivity analysis." });
      }
    } finally {
      if (requestId === latestRequest.current) setRunningKey(null);
    }
  }

  const rows = result?.key === key ? result.rows : null;
  const loading = key != null && runningKey === key;

  return (
    <Panel>
      <PanelHeader
        title="Sensitivity analysis"
        description={isDemo ? "Illustrative results for the selected demo scenario." : "Change one assumption at a time and measure its effect on the selected scenario."}
      />
      {!selected ? (
        <p className="py-6 text-sm text-muted-foreground">Create a scenario to analyze its assumptions.</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3 py-3">
            <label className="flex max-w-full flex-wrap items-center gap-2 text-sm text-muted-foreground">
              Scenario
              <select
                value={selected.id}
                onChange={(event) => setScenarioId(event.target.value)}
                className="min-h-11 max-w-full rounded-md border border-border bg-background px-3 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {scenarios.map((scenario) => <option key={scenario.id} value={scenario.id}>{scenario.name}</option>)}
              </select>
            </label>
            <Button size="sm" variant="outline" className="min-h-11" onClick={runAnalysis} disabled={!canRun || loading}>
              {loading ? "Computing…" : "Run sensitivity analysis"}
            </Button>
          </div>
          {!canRun && (
            <p className="pb-3 text-sm text-muted-foreground">Sensitivity analysis requires your current age, an investment balance, and a future retirement age.</p>
          )}
          {failure?.key === key && <p role="alert" className="pb-3 text-sm text-destructive">{failure.message}</p>}
          {rows && (
            <ul className="divide-y divide-border border-t border-border">
              {rows.map((row) => {
                const illustration = row.kind === "illustration";
                const positive = row.value >= 0;
                const max = Math.max(1, ...rows.filter((other) => other.kind === row.kind).map((other) => Math.abs(other.value)));
                const rowLabel = amountsHidden
                  ? row.label.replace(/\$[\d,.]+/g, formatCurrency(0))
                  : row.label;
                const yearsEarlier = Math.max(0, Math.min(2, selected.retirementAge - (currentAge ?? selected.retirementAge) - 1));
                const label = rowLabel === "-2 years to retirement" && yearsEarlier < 2
                  ? yearsEarlier === 1 ? "Retire 1 year earlier" : "Earliest retirement age already selected"
                  : rowLabel;
                const value = illustration
                  ? formatCurrency(displayProjectionDollars(row.value, selected.retirementAge - (currentAge ?? selected.retirementAge), selected.inflationRate, dollarDisplay))
                  : `${row.value > 0 ? "+" : ""}${row.value}${row.kind === "success_pp" ? " pp" : "%"}`;
                return (
                  <li key={row.label} className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-1 py-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-foreground">{label}</p>
                      {row.kind === "balance_pct" ? (
                        <p className="text-xs text-muted-foreground">
                          {amountsHidden ? `Balance at retirement: ${formatCurrency(0)}` : `${row.note} in today’s dollars`}
                        </p>
                      ) : <p className="text-xs text-muted-foreground">{row.note}</p>}
                    </div>
                    <span className={`text-right text-sm font-medium tabular-nums ${positive ? "text-positive" : "text-destructive"}`}>{value}</span>
                    {!illustration && (
                      <div aria-hidden="true" className="relative col-span-2 h-3 rounded-sm bg-muted/60">
                        <div className="absolute left-1/2 h-full w-px bg-border" />
                        <div
                          className={`absolute top-0.5 h-2 rounded-sm ${positive ? "left-1/2 bg-positive" : "right-1/2 bg-destructive"}`}
                          style={{ width: `${46 * Math.abs(row.value) / max}%` }}
                        />
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </Panel>
  );
}
