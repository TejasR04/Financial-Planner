"use client";

import { useState } from "react";
import { Check } from "lucide-react";
import { type Recommendation } from "@/lib/data";
import { api } from "@/lib/api-client";
import { useDataRefresh } from "@/lib/data-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { HIDDEN_AMOUNT, useAmountsHidden } from "@/lib/visibility";

const effortColor: Record<Recommendation["effort"], string> = {
  Low: "text-positive",
  Medium: "text-warning",
  High: "text-destructive",
};

export function RecommendationCard({ rec }: { rec: Recommendation }) {
  const refresh = useDataRefresh();
  const hidden = useAmountsHidden();
  const [pending, setPending] = useState<"applied" | "dismissed" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const confidenceLabel = rec.confidence >= 0.8 ? "High" : rec.confidence >= 0.6 ? "Medium" : "Limited";

  async function handleAction(status: "applied" | "dismissed") {
    setError(null);
    setPending(status);
    try {
      await api.recommendations.update(rec.id, status);
      refresh();
    } catch {
      setPending(null);
      setError(`Could not ${status === "applied" ? "mark this recommendation as done" : "dismiss this recommendation"}. Please try again.`);
    }
  }

  return (
    <div className="flex flex-col border-t border-border py-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2">
          <Badge variant="primary">{rec.category}</Badge>
          <span className="text-[11px] text-muted-foreground">
            Effort:{" "}
            <span className={cn("font-medium", effortColor[rec.effort])}>
              {rec.effort}
            </span>
          </span>
        </div>
        <span className="whitespace-nowrap rounded-md bg-positive/10 px-2 py-0.5 font-mono text-[13px] font-semibold text-positive tabular-nums">
          {hidden ? HIDDEN_AMOUNT : rec.impact}
        </span>
      </div>

      <h3 className="mt-3 text-[14px] font-semibold leading-snug tracking-tight text-foreground text-pretty">
        {rec.title}
      </h3>
      <p className="mt-1.5 flex-1 text-[13px] leading-relaxed text-muted-foreground text-pretty">
        {hidden ? "Details hidden while balance visibility is off." : rec.body}
      </p>

      {error && <p role="alert" className="mt-3 text-[12px] text-destructive">{error}</p>}

      <div className="mt-4 flex items-center justify-between gap-2">
        <span className="text-[11px] text-muted-foreground" title="Based on whether the required account data and explicit planning inputs are available.">{confidenceLabel} confidence · Why?</span>
        <div className="flex items-center gap-1.5">
          <Button
            variant="ghost"
            size="xs"
            onClick={() => handleAction("dismissed")}
            disabled={pending !== null}
          >
            {pending === "dismissed" ? "Dismissing…" : "Dismiss"}
          </Button>
          <Button size="xs" onClick={() => handleAction("applied")} disabled={pending !== null}>
            <Check />
            {pending === "applied" ? "Marking done…" : "Mark as done"}
          </Button>
        </div>
      </div>
    </div>
  );
}
