"use client";

import {
  ListChecks,
  Lightbulb,
  TriangleAlert,
  Info,
  ArrowRight,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { type Insight } from "@/lib/data";
import Link from "next/link";
import { useInsightsData } from "@/lib/data-provider";
import { useAmountsHidden } from "@/lib/visibility";
import { cn } from "@/lib/utils";

const config: Record<
  Insight["kind"],
  { icon: typeof Info; label: string; tint: string; bg: string }
> = {
  opportunity: {
    icon: Lightbulb,
    label: "Opportunity",
    tint: "text-positive",
    bg: "bg-positive/10",
  },
  alert: {
    icon: TriangleAlert,
    label: "Alert",
    tint: "text-warning",
    bg: "bg-warning/15",
  },
  observation: {
    icon: Info,
    label: "Observation",
    tint: "text-primary",
    bg: "bg-accent",
  },
};

const monthNumbers = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function insightPeriodHref(meta: string) {
  // Match the completed-month span reported by the activity-history service.
  const period = /^\d+ completed months? \(([A-Z][a-z]{2}) (\d{4}) to ([A-Z][a-z]{2}) (\d{4})\)$/.exec(meta.replace(/^(Current cash|Savings) \/ /, ""));
  if (!period) return undefined;
  const [, firstMonth, firstYear, lastMonth, lastYear] = period;
  const first = monthNumbers.indexOf(firstMonth) + 1;
  const last = monthNumbers.indexOf(lastMonth) + 1;
  if (!first || !last) return undefined;
  const pad = (value: number) => String(value).padStart(2, "0");
  const since = `${firstYear}-${pad(first)}-01`;
  const until = `${lastYear}-${pad(last)}-${new Date(Date.UTC(Number(lastYear), last, 0)).getUTCDate()}`;
  if (since > until) return undefined;
  return `/transactions?since=${since}&until=${until}&cash_flow_only=true`;
}

export function RuleBasedInsights({
  className,
  showViewAll = true,
}: {
  className?: string;
  showViewAll?: boolean;
}) {
  const insights = useInsightsData();
  const hidden = useAmountsHidden();
  const router = useRouter();
  const [now] = useState(() => Date.now());
  const latest = insights.reduce<string | null>((current, insight) => {
    if (!insight.generatedAt) return current;
    return !current || insight.generatedAt > current ? insight.generatedAt : current;
  }, null);
  const updated = latest
    ? new Intl.RelativeTimeFormat("en", { numeric: "auto" }).format(
        -Math.max(0, Math.round((now - new Date(latest).getTime()) / 60_000)),
        "minute",
      )
    : "Not generated";
  return (
    <div
      className={cn(
        "flex flex-col border-t border-border",
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2 border-b border-border py-3">
        <div className="flex items-center gap-2">
          <span className="flex size-5 items-center justify-center rounded-md bg-primary/10">
            <ListChecks className="size-3.5 text-primary" />
          </span>
          <h2 className="text-[13px] font-semibold tracking-tight text-foreground">
            Rule-based insights
          </h2>
        </div>
        <span className="flex items-center gap-1 text-[10px] font-medium text-muted-foreground">
          {latest && <span className="size-1.5 rounded-full bg-positive" />}
          {updated}
        </span>
      </div>

      <ul className="divide-y divide-border">
        {insights.map((insight) => {
          const c = config[insight.kind];
          const Icon = c.icon;
          const href = insightPeriodHref(insight.meta);
          return (
            <li key={insight.id} className="flex gap-3 py-3">
              <span
                className={cn(
                  "mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md",
                  c.bg,
                )}
              >
                <Icon className={cn("size-3.5", c.tint)} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className={cn("text-[11px] font-semibold", c.tint)}>
                    {c.label}
                  </span>
                  <span className="text-[10px] text-muted-foreground">
                    {insight.meta}
                  </span>
                </div>
                <p className="mt-1 text-[13px] leading-relaxed text-foreground/90 text-pretty">
                  {hidden ? "Details hidden while balance visibility is off." : insight.text}
                </p>
                {href && <Link href={href} className="mt-2 inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:underline">
                  Show the numbers <ArrowRight className="size-3" aria-hidden="true" />
                </Link>}
              </div>
            </li>
          );
        })}
        {insights.length === 0 && (
          <li className="px-4 py-8 text-center text-[13px] text-muted-foreground">
            No checks are available from your current financial data.
          </li>
        )}
      </ul>

      {showViewAll && (
        <button
          type="button"
          onClick={() => router.push("/insights")}
          className="flex items-center justify-center gap-1.5 border-t border-border px-4 py-2.5 text-[12px] font-medium text-primary transition-colors hover:bg-accent/50"
        >
          View rule-based analysis
          <ArrowRight className="size-3.5" />
        </button>
      )}
    </div>
  );
}
