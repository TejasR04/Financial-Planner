"use client";

import { useMemo, useState } from "react";
import { Pin } from "lucide-react";
import { useDataRefresh } from "@/lib/data-provider";
import { Panel, PanelHeader } from "@/components/panel";
import { ScenarioChart, scenarioAgePoints } from "@/components/charts/scenario-chart";
import { Button } from "@/components/ui/button";
import { api, ApiError, type ApiScenario } from "@/lib/api-client";
import type { Scenario } from "@/lib/data";
import { cn } from "@/lib/utils";
import { useCurrencyFormatter } from "@/lib/visibility";
import { displayProjectionDollars, type ProjectionDollarDisplay } from "@/lib/projection-dollars";

const selectClass = "min-h-11 max-w-full rounded-md border border-border bg-background px-3 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring";
const metrics = [
  { key: "desiredMonthlyIncomeToday", label: "Monthly income target", kind: "retirement" },
  { key: "monthlyIncomeAtLifeExpectancy", label: "Modeled monthly spending", kind: "retirement" },
  { key: "withdrawalRateCapacity", label: "Monthly withdrawal-rate capacity", kind: "retirement" },
  { key: "successRate", label: "Monte Carlo success", kind: "percent" },
  { key: "retirementAge", label: "Retirement age", kind: "number" },
  { key: "monthlyContribution", label: "Monthly contribution at start", kind: "currency" },
  { key: "expectedReturn", label: "Expected annual real return", kind: "rate" },
] as const;

export function ScenarioCompare({
  scenarios,
  onDuplicated,
  dollarDisplay,
  currentAge,
}: {
  scenarios: Scenario[];
  onDuplicated: (scenario: ApiScenario) => void;
  dollarDisplay: ProjectionDollarDisplay;
  currentAge: number | null;
}) {
  const refresh = useDataRefresh();
  const formatCurrency = useCurrencyFormatter();
  const [hiddenIds, setHiddenIds] = useState<string[]>([]);
  const [baselineId, setBaselineId] = useState("");
  const [previewAge, setPreviewAge] = useState<number | null>(null);
  const [pinnedAge, setPinnedAge] = useState<number | null>(null);
  const [duplicateSourceId, setDuplicateSourceId] = useState("");
  const [duplicating, setDuplicating] = useState(false);
  const [duplicateError, setDuplicateError] = useState<string | null>(null);

  const baseline = scenarios.find((scenario) => scenario.id === baselineId);
  const source = scenarios.find((scenario) => scenario.id === duplicateSourceId) ?? scenarios[0];
  const visible = useMemo(() => scenarios.filter((scenario) => scenario.id === baselineId || !hiddenIds.includes(scenario.id)), [scenarios, hiddenIds, baselineId]);
  const points = useMemo(() => scenarioAgePoints(visible, dollarDisplay), [visible, dollarDisplay]);
  const pinnedPoint = points.find((point) => point.age === pinnedAge);
  const previewPoint = points.find((point) => point.age === previewAge) ?? pinnedPoint;
  const baselineValue = baseline && pinnedPoint?.values[baseline.id];
  const unitLabel = dollarDisplay === "today" ? "Today’s dollars" : "Future dollars";

  async function handleDuplicate() {
    if (!source) return;
    setDuplicating(true);
    setDuplicateError(null);
    try {
      const copy = await api.scenarios.duplicate(source.id);
      onDuplicated(copy);
      refresh();
    } catch (err) {
      setDuplicateError(err instanceof ApiError ? err.message : "Couldn't duplicate that scenario.");
    } finally {
      setDuplicating(false);
    }
  }

  function toggleScenario(id: string) {
    setPreviewAge(null);
    setHiddenIds((previous) => previous.includes(id) ? previous.filter((value) => value !== id) : [...previous, id]);
  }

  function pinReference(id: string) {
    setBaselineId(id);
    setHiddenIds((previous) => previous.filter((value) => value !== id));
  }

  function formatMetric(scenario: Scenario, metric: (typeof metrics)[number]) {
    const value = scenario[metric.key];
    if (metric.key === "desiredMonthlyIncomeToday" && value == null) return "Rate based";
    if (value == null) return scenario.projectionStatus === "loading" && currentAge != null ? "Loading…" : "Unavailable";
    switch (metric.kind) {
      case "retirement":
        if (dollarDisplay === "future" && currentAge == null) return "Unavailable";
        return formatCurrency(displayProjectionDollars(value, scenario.retirementAge - (currentAge ?? scenario.retirementAge), scenario.inflationRate, dollarDisplay));
      case "currency":
        return formatCurrency(value);
      case "rate":
        return `${(value * 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}%`;
      case "percent":
        return `${value}%`;
      default:
        return String(value);
    }
  }

  const emptyMessage = !scenarios.length
    ? "Create a scenario to see its retirement projection."
    : currentAge == null
      ? "Add your date of birth in Settings to compare projections by age."
      : !visible.length
        ? "Select a scenario to show its projection."
        : visible.some((scenario) => scenario.projectionStatus === "loading")
          ? "Loading scenario projections…"
          : "No projections are available for the selected scenarios.";

  return (
    <div className="space-y-6">
      <Panel>
        <PanelHeader
          title="Net worth by age"
          description={`Assets minus liabilities from today to each scenario’s retirement age. ${unitLabel}.`}
        />
        {scenarios.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2 py-3">
            <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Visible scenarios">
              {scenarios.map((scenario) => {
                const shown = !hiddenIds.includes(scenario.id) || baseline?.id === scenario.id;
                return (
                  <button
                    key={scenario.id}
                    type="button"
                    onClick={() => toggleScenario(scenario.id)}
                    aria-pressed={shown}
                    disabled={baseline?.id === scenario.id}
                    className={cn(
                      "inline-flex min-h-11 max-w-full items-center gap-2 rounded-md border px-3 text-left text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      shown ? "border-border bg-muted text-foreground" : "border-transparent text-muted-foreground hover:bg-muted",
                    )}
                  >
                    <span className="size-2 shrink-0 rounded-full" style={{ background: scenario.color }} />
                    <span className="break-words">{scenario.name}</span>
                    {baseline?.id === scenario.id && <Pin className="size-3.5 shrink-0 text-primary" aria-hidden />}
                  </button>
                );
              })}
            </div>
            <label className="flex max-w-full flex-wrap items-center gap-2 text-sm text-muted-foreground">
              Comparison reference
              <select value={baseline?.id ?? ""} className={selectClass} onChange={(event) => pinReference(event.target.value)}>
                <option value="">No reference</option>
                {scenarios.map((scenario) => <option key={scenario.id} value={scenario.id}>{scenario.name}</option>)}
              </select>
            </label>
          </div>
        )}
        {points.length === 0 ? (
          <p className="py-16 text-center text-sm text-muted-foreground" role="status">{emptyMessage}</p>
        ) : (
          <>
            <div className="min-h-12 rounded-md border border-border bg-muted/30 px-3 py-2 text-sm text-muted-foreground" aria-hidden="true">
              {previewPoint ? (
                <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1">
                  <span className="font-semibold text-foreground">Age {previewPoint.age}</span>
                  {visible.map((scenario) => {
                    const value = previewPoint.values[scenario.id];
                    return (
                      <span key={scenario.id} className="inline-flex flex-wrap items-baseline gap-x-1.5">
                        <span className="size-2 self-center rounded-full" style={{ background: scenario.color }} />
                        {scenario.name}
                        <span className="font-medium text-foreground tabular-nums">{value == null ? "Unavailable" : formatCurrency(value)}</span>
                      </span>
                    );
                  })}
                </div>
              ) : "Hover to inspect an age. Click the chart or choose an age to pin a comparison."}
            </div>
            <ScenarioChart
              scenarios={visible}
              points={points}
              previewAge={previewPoint?.age ?? null}
              pinnedAge={pinnedPoint?.age ?? null}
              onPreview={setPreviewAge}
              onPin={setPinnedAge}
            />
            <div className="flex flex-wrap items-center gap-3 border-t border-border py-3">
              <label className="flex items-center gap-2 text-sm text-muted-foreground">
                Pin an age
                <select
                  value={pinnedPoint?.age ?? ""}
                  className={selectClass}
                  onChange={(event) => {
                    setPreviewAge(null);
                    setPinnedAge(event.target.value === "" ? null : Number(event.target.value));
                  }}
                >
                  <option value="">Choose age</option>
                  {points.map(({ age }) => <option key={age} value={age}>Age {age}</option>)}
                </select>
              </label>
              {pinnedPoint && (
                <Button size="sm" variant="ghost" className="min-h-11" onClick={() => setPinnedAge(null)}>
                  Clear pinned age
                </Button>
              )}
            </div>
            {pinnedPoint && (
              <div className="overflow-x-auto border-t border-border">
                <table className="w-full text-sm">
                  <caption className="py-3 text-left font-semibold text-foreground">Net worth at age {pinnedPoint.age} <span className="font-normal text-muted-foreground">· {unitLabel}</span></caption>
                  <thead className="border-b border-border text-xs text-muted-foreground">
                    <tr>
                      <th scope="col" className="pb-2 pr-3 text-left font-medium">Scenario</th>
                      <th scope="col" className="pb-2 pr-3 text-right font-medium">Net worth</th>
                      {baseline && <th scope="col" className="pb-2 text-right font-medium">Difference from {baseline.name}</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((scenario) => {
                      const value = pinnedPoint.values[scenario.id];
                      return (
                        <tr key={scenario.id} className="border-b border-border/60 last:border-0">
                          <th scope="row" className="py-3 pr-3 text-left font-medium">{scenario.name}{scenario.id === baseline?.id && <span className="ml-2 text-xs font-normal text-muted-foreground">Reference</span>}</th>
                          <td className="py-3 pr-3 text-right tabular-nums">{value == null ? "Unavailable" : formatCurrency(value)}</td>
                          {baseline && (
                            <td className="py-3 text-right tabular-nums">
                              {value == null || baselineValue == null ? "Unavailable" : formatCurrency(value - baselineValue, { sign: true })}
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </Panel>

      {scenarios.length > 0 && (
        <Panel>
          <PanelHeader
            title="Scenario metrics"
            description="Income targets, modeled spending, and withdrawal capacity use dollars at each scenario’s retirement age. Success measures the share of simulations that funded withdrawals through age 95."
          />
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-border text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="py-3 pr-3 text-left font-medium">Metric</th>
                  {scenarios.map((scenario) => (
                    <th key={scenario.id} scope="col" className="min-w-28 py-3 pl-3 text-right font-medium text-foreground">
                      {scenario.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {metrics.map((metric) => (
                  <tr key={metric.key} className="border-b border-border/60 last:border-0">
                    <th scope="row" className="py-3 pr-3 text-left font-medium text-muted-foreground">{metric.label}</th>
                    {scenarios.map((scenario) => (
                      <td key={scenario.id} className="py-3 pl-3 text-right font-medium text-foreground tabular-nums">
                        {formatMetric(scenario, metric)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center gap-3 border-t border-border pt-3">
            {scenarios.length > 1 && (
              <label className="flex max-w-full flex-wrap items-center gap-2 text-sm text-muted-foreground">
                Scenario to duplicate
                <select value={source?.id ?? ""} className={selectClass} onChange={(event) => setDuplicateSourceId(event.target.value)}>
                  {scenarios.map((scenario) => <option key={scenario.id} value={scenario.id}>{scenario.name}</option>)}
                </select>
              </label>
            )}
            <Button variant="outline" size="sm" className="min-h-11" onClick={handleDuplicate} disabled={duplicating}>
              {duplicating ? "Duplicating…" : "Duplicate & edit scenario"}
            </Button>
            {duplicateError && <p role="alert" className="text-sm text-destructive">{duplicateError}</p>}
          </div>
        </Panel>
      )}
    </div>
  );
}
