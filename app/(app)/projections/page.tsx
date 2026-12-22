"use client";

import { useMemo, useState } from "react";
import { Info, Pencil, Plus, Trash2 } from "lucide-react";
import { PageContainer, PageHeader } from "@/components/page-container";
import { AskMeriButton } from "@/components/ask-meri-button";
import { ScenarioCompare } from "@/components/scenario-compare";
import { ProjectionAssumptions } from "@/components/projection-assumptions";
import { SensitivityAnalysis } from "@/components/sensitivity-analysis";
import { NewScenarioDialog, type ScenarioEditorValues } from "@/components/new-scenario-dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { api, ApiError, type ApiScenario } from "@/lib/api-client";
import { useCurrentAge, useDataRefresh, useScenariosData } from "@/lib/data-provider";
import { displayProjectionDollars, type ProjectionDollarDisplay } from "@/lib/projection-dollars";
import { useCurrencyFormatter } from "@/lib/visibility";
import { cn } from "@/lib/utils";

export default function ProjectionsPage() {
  const savedScenarios = useScenariosData();
  const refresh = useDataRefresh();
  const currentAge = useCurrentAge();
  const formatCurrency = useCurrencyFormatter();
  const [dollarDisplay, setDollarDisplay] = useState<ProjectionDollarDisplay>("today");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingScenario, setEditingScenario] = useState<ScenarioEditorValues | null>(null);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [deletedIds, setDeletedIds] = useState<string[]>([]);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const scenarios = useMemo(() => savedScenarios.filter((scenario) => !deletedIds.includes(scenario.id)), [savedScenarios, deletedIds]);
  const best = scenarios.reduce<string | null>((bestId, scenario) => {
    if (scenario.successRate == null) return bestId;
    const bestRate = scenarios.find((candidate) => candidate.id === bestId)?.successRate;
    return bestRate == null || scenario.successRate > bestRate ? scenario.id : bestId;
  }, null);

  function openEditor(scenario: ScenarioEditorValues | null) {
    setEditingScenario(scenario);
    setDialogOpen(true);
  }

  function editDuplicate(copy: ApiScenario) {
    openEditor({
      id: copy.id,
      name: copy.name,
      description: copy.description ?? "",
      retirementAge: copy.retirement_age,
      monthlyContribution: Number(copy.monthly_contribution),
      expectedReturn: Number(copy.expected_return),
      desiredMonthlyIncomeToday: copy.desired_monthly_income_today == null ? null : Number(copy.desired_monthly_income_today),
    });
  }

  async function confirmDelete(id: string) {
    setDeleting(true);
    setDeleteError(null);
    try {
      await api.scenarios.delete(id);
      setDeletedIds((previous) => [...previous, id]);
      setPendingDeleteId(null);
      refresh();
    } catch (err) {
      setDeleteError(err instanceof ApiError ? err.message : "Couldn't delete that scenario.");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <PageContainer>
      <NewScenarioDialog open={dialogOpen} onClose={() => setDialogOpen(false)} scenario={editingScenario} />
      <PageHeader
        title="Projections"
        description="Compare retirement scenarios and test changes to your plan."
        actions={
          <>
            <AskMeriButton className="min-h-11" question="What assumptions drive the results in my saved retirement projections, and what should I compare across scenarios?" />
            <div className="inline-flex rounded-md border border-border bg-card p-0.5 text-xs" role="group" aria-label="Projection dollar display">
              {(["today", "future"] as const).map((display) => (
                <button
                  key={display}
                  type="button"
                  aria-pressed={display === dollarDisplay}
                  onClick={() => setDollarDisplay(display)}
                  className={cn(
                    "min-h-10 rounded px-2.5 text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    display === dollarDisplay && "bg-muted font-medium text-foreground",
                  )}
                >
                  {display === "today" ? "Today’s dollars" : "Future dollars"}
                </button>
              ))}
            </div>
            <Button size="sm" className="min-h-11" onClick={() => openEditor(null)}>
              <Plus />
              New scenario
            </Button>
          </>
        }
      />

      <div className="space-y-6">
        <ScenarioCompare scenarios={scenarios} onDuplicated={editDuplicate} dollarDisplay={dollarDisplay} currentAge={currentAge} />
        {scenarios.length > 0 && (
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,17rem),1fr))] gap-4" aria-label="Saved scenarios">
            {scenarios.map((scenario) => {
              const years = currentAge == null ? null : scenario.retirementAge - currentAge;
              function retirementMoney(value: number | null, compact = false) {
                if (value == null || (dollarDisplay === "future" && years == null)) {
                  return currentAge != null && scenario.projectionStatus === "loading" ? "Loading…" : "Unavailable";
                }
                return formatCurrency(displayProjectionDollars(value, years ?? 0, scenario.inflationRate, dollarDisplay), { compact });
              }
              const description = scenario.modelMetadata
                ? `Share of ${scenario.modelMetadata.trials.toLocaleString("en-US")} simulated return paths that funded modeled spending through age 95. Taxes and investment fees are excluded.`
                : "Share of simulated return paths that funded modeled spending through age 95.";

              return (
                <section key={scenario.id} className="min-w-0 rounded-lg border border-border bg-card p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 pt-2">
                      <h2 className="flex items-start gap-2 text-sm font-semibold text-foreground">
                        <span className="mt-1.5 size-2 shrink-0 rounded-full" style={{ background: scenario.color }} />
                        <span className="min-w-0 break-words">{scenario.name}</span>
                      </h2>
                      {scenario.id === best && <Badge className="mt-1.5" variant="positive">Recommended</Badge>}
                    </div>
                    <div className="flex shrink-0 items-center">
                      <Button type="button" size="icon" variant="ghost" className="size-11" onClick={() => openEditor(scenario)} aria-label={`Edit ${scenario.name}`}>
                        <Pencil className="size-4" />
                      </Button>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="size-11 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                        onClick={() => {
                          setDeleteError(null);
                          setPendingDeleteId(scenario.id);
                        }}
                        disabled={deleting}
                        aria-label={`Delete ${scenario.name}`}
                      >
                        <Trash2 className="size-4" />
                      </Button>
                    </div>
                  </div>
                  {pendingDeleteId === scenario.id && (
                    <div className="my-2 rounded-md border border-destructive/30 bg-destructive/5 p-3">
                      <p className="text-sm text-destructive">Delete this scenario?</p>
                      <div className="mt-2 flex flex-wrap gap-2">
                        <Button variant="outline" size="sm" className="min-h-11" onClick={() => setPendingDeleteId(null)} disabled={deleting}>Cancel</Button>
                        <Button variant="destructive" size="sm" className="min-h-11" onClick={() => confirmDelete(scenario.id)} disabled={deleting}>{deleting ? "Deleting…" : "Delete"}</Button>
                      </div>
                      {deleteError && <p role="alert" className="mt-2 text-sm text-destructive">{deleteError}</p>}
                    </div>
                  )}
                  {scenario.description && <p className="mt-2 break-words text-sm text-muted-foreground">{scenario.description}</p>}
                  <dl className="mt-3 space-y-2 border-t border-border pt-3">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-2">
                      <dt className="text-xs text-muted-foreground">Portfolio at age {scenario.retirementAge}</dt>
                      <dd className="text-lg font-semibold text-foreground tabular-nums">{retirementMoney(scenario.netWorthAt65, true)}</dd>
                    </div>
                    <div className="flex flex-wrap items-baseline justify-between gap-x-2">
                      <dt className="flex items-center gap-1 text-xs text-muted-foreground">
                        Monte Carlo success
                        <Info role="img" className="size-3.5 shrink-0" aria-label={description}><title>{description}</title></Info>
                      </dt>
                      <dd className="font-semibold text-primary tabular-nums">
                        {scenario.successRate == null ? (currentAge != null && scenario.projectionStatus === "loading" ? "Loading…" : "Unavailable") : `${scenario.successRate}%`}
                      </dd>
                    </div>
                    <div className="flex flex-wrap items-baseline justify-between gap-x-2">
                      <dt className="text-xs text-muted-foreground">Monthly income target</dt>
                      <dd className="text-sm font-medium tabular-nums">{scenario.desiredMonthlyIncomeToday == null ? "Rate based" : retirementMoney(scenario.desiredMonthlyIncomeToday)}</dd>
                    </div>
                    <div className="flex flex-wrap items-baseline justify-between gap-x-2">
                      <dt className="text-xs text-muted-foreground">Modeled monthly spending</dt>
                      <dd className="text-sm font-medium tabular-nums">{retirementMoney(scenario.monthlyIncomeAtLifeExpectancy)}</dd>
                    </div>
                  </dl>
                </section>
              );
            })}
          </div>
        )}

        <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
          <ProjectionAssumptions dollarDisplay={dollarDisplay} />
          <SensitivityAnalysis scenarios={scenarios} dollarDisplay={dollarDisplay} />
        </div>
      </div>
    </PageContainer>
  );
}
