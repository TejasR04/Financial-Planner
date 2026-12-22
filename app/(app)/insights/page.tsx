"use client";

import { useState } from "react";
import { CircleAlert, ListChecks, RefreshCw } from "lucide-react";
import { PageContainer, PageHeader } from "@/components/page-container";
import { Panel, PanelHeader } from "@/components/panel";
import { RecommendationCard } from "@/components/recommendation-card";
import { RuleBasedInsights } from "@/components/rule-based-insights";
import { GeminiAssistant } from "@/components/gemini-assistant";
import { useMeriChat } from "@/components/meri-chat-context";
import { Button } from "@/components/ui/button";
import { HIDDEN_AMOUNT, useAmountsHidden, useCurrencyFormatter } from "@/lib/visibility";
import { useDataRefresh, useFinancialHealthData, useRecommendationsData } from "@/lib/data-provider";
import { api, ApiError } from "@/lib/api-client";

function healthLabel(score: number) {
  if (score >= 80) return "Strong";
  if (score >= 60) return "Good";
  if (score >= 40) return "Fair";
  return "Needs attention";
}

export default function InsightsPage() {
  const { popupOpen, setPopupOpen } = useMeriChat();
  const recommendations = useRecommendationsData();
  const financialHealth = useFinancialHealthData();
  const refresh = useDataRefresh();
  const [rerunning, setRerunning] = useState(false);
  const [analysisErrors, setAnalysisErrors] = useState<{ label: string; message: string }[]>([]);
  const formatCurrency = useCurrencyFormatter();
  const hidden = useAmountsHidden();

  const totalImpact = recommendations.reduce((s, r) => s + r.impactValue, 0);

  function returnChat() {
    setPopupOpen(false);
    requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>("#meri textarea:not(:disabled)")?.focus());
  }

  async function handleRerun() {
    setRerunning(true);
    setAnalysisErrors([]);
    const operations = [
      { label: "Financial health", request: api.financialHealth.recalculate() },
      { label: "Recommendations", request: api.recommendations.generate() },
      { label: "Rule-based insights", request: api.insights.generate() },
    ];
    const results = await Promise.allSettled(operations.map(({ request }) => request));
    refresh();
    setAnalysisErrors(results.flatMap((result, index) =>
      result.status === "rejected"
        ? [{ label: operations[index].label, message: result.reason instanceof ApiError ? result.reason.message : "Request failed" }]
        : [],
    ));
    setRerunning(false);
  }

  const healthRows = financialHealth
    ? [
        { label: "Liquidity", score: financialHealth.liquidity },
        { label: "Diversification", score: financialHealth.diversification },
        { label: "Debt ratio", score: financialHealth.debtRatio },
        { label: "Savings discipline", score: financialHealth.savingsDiscipline },
      ]
    : [];

  return (
    <PageContainer>
      <PageHeader
        title="Insights"
        description="Financial health, recommendations, and Meri"
        actions={
          <Button variant="outline" size="sm" onClick={handleRerun} disabled={rerunning}>
            <RefreshCw className={rerunning ? "animate-spin" : undefined} />
            Refresh rule-based analysis
          </Button>
        }
      />

      {analysisErrors.length > 0 && (
        <div role="alert" className="mb-4 flex items-start gap-2 rounded-md border border-destructive/25 px-3 py-2.5 text-sm text-destructive">
          <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <ul className="space-y-1">
            {analysisErrors.map(({ label, message }) => <li key={label}><strong>{label}</strong> · {message}</li>)}
          </ul>
        </div>
      )}

      {/* Deterministic analysis summary */}
      <div className="mb-6 flex flex-col gap-4 border-y border-border py-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10">
            <ListChecks className="size-5 text-primary" />
          </span>
          <div>
            <p className="text-[14px] font-semibold tracking-tight text-foreground">
              Recommendations · {recommendations.length} {recommendations.length === 1 ? "opportunity" : "opportunities"}
            </p>
            <p className="mt-0.5 text-sm text-muted-foreground text-pretty">
              Rule-based checks currently estimate a combined annual impact of{" "}
              <span className="font-medium text-positive">
                {formatCurrency(totalImpact)}
              </span>
              .
            </p>
          </div>
        </div>
      </div>

      {/* Recommendations + insights */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-4">
          <RuleBasedInsights showViewAll={false} />
          {recommendations.map((rec) => (
            <RecommendationCard key={rec.id} rec={rec} />
          ))}
        </div>

        <div className="flex flex-col gap-4">
          <Panel>
            <PanelHeader
              title="Financial health"
              description={financialHealth?.diversification === null ? "Score uses three measures. Fund exposure is unknown." : "Composite score"}
            />
            <div className="py-3">
              <div className="flex items-end gap-3">
                <span className="text-4xl font-semibold tracking-tight text-foreground tabular-nums">
                  {financialHealth ? (hidden ? HIDDEN_AMOUNT : financialHealth.overall) : "—"}
                </span>
                <span className="mb-1.5 text-sm text-muted-foreground">
                  / 100{financialHealth && !hidden ? ` · ${healthLabel(financialHealth.overall)}` : ""}
                </span>
              </div>
              <div className="mt-4 space-y-3">
                {healthRows.map((row) => (
                  <div key={row.label}>
                    <div className="flex items-center justify-between text-[12px]">
                      <span className="text-muted-foreground">{row.label}</span>
                      <span className="font-mono font-medium text-foreground tabular-nums">
                        {hidden ? HIDDEN_AMOUNT : row.score ?? "Unavailable"}
                      </span>
                    </div>
                    {!hidden && row.score != null && <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full bg-primary"
                        style={{ width: `${row.score}%` }}
                      />
                    </div>}
                  </div>
                ))}
              </div>
            </div>
          </Panel>
        </div>
      </div>
      <div className="mt-8" id="meri">
        {popupOpen ? (
          <div className="border-t border-border py-4 text-sm text-muted-foreground">
            Meri is open in the dock. <button type="button" className="font-medium text-primary hover:underline" onClick={returnChat}>Return chat to Insights</button>
          </div>
        ) : <GeminiAssistant />}
      </div>
    </PageContainer>
  );
}
