"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowUpRight } from "lucide-react";
import { PageContainer } from "@/components/page-container";
import { Panel, PanelHeader } from "@/components/panel";
import { NetWorthChart } from "@/components/charts/net-worth-chart";
import { NetWorthHistoryChart } from "@/components/charts/net-worth-history-chart";
import { AllocationChart } from "@/components/charts/allocation-chart";
import { CashFlowPanel } from "@/components/cash-flow-panel";
import { TransactionsTable } from "@/components/transactions-table";
import { RuleBasedInsights } from "@/components/rule-based-insights";
import { RouteContent, useAllocationMeta, useKpis } from "@/lib/data-provider";
import { useAmountsHidden, HIDDEN_AMOUNT } from "@/lib/visibility";

export default function OverviewPage() {
  const router = useRouter();
  const [tab, setTab] = useState<"history" | "projection">("history");
  const metrics = useKpis().filter(k => ["monthly-cash-flow", "savings-rate"].includes(k.id));
  const allocation = useAllocationMeta();
  const hidden = useAmountsHidden();
  const link = "inline-flex items-center gap-1 py-2 text-[13px] font-medium text-primary hover:underline";
  return <PageContainer>
    <h1 className="sr-only">Overview</h1>
    <div role="tablist" aria-label="Net worth chart view" className="mb-3 flex gap-5">
      {(["history", "projection"] as const).map(t => <button key={t} id={"tab-" + t} role="tab"
        aria-selected={t === tab} aria-controls="net-worth-chart-panel" onClick={() => setTab(t)}
        className="border-b-2 border-transparent pb-1 text-[13px] font-medium text-muted-foreground aria-selected:border-primary aria-selected:text-primary">
        {t === "history" ? "History" : "Projection"}
      </button>)}
    </div>
    <section id="net-worth-chart-panel" role="tabpanel" aria-labelledby={"tab-" + tab}>
      {tab === "history" ? <NetWorthHistoryChart /> : <RouteContent>
        <PanelHeader title="Projected net worth" description="Today's position and your projection to retirement"
          actions={<button className={link} onClick={() => router.push("/projections")}>Explore assumptions <ArrowUpRight size={15} /></button>} />
        <div className="flex flex-wrap gap-4 text-xs text-muted-foreground"><span>Net worth</span><span>Assets (dashed blue)</span><span>Liabilities (dashed orange)</span></div>
        <NetWorthChart />
      </RouteContent>}
    </section>
    <div className="@container">
    <div className="grid min-w-0 gap-6 @min-[800px]:grid-cols-2 lg:gap-10">
      <div className="min-w-0">
        <RouteContent panel="activity"><CashFlowPanel />
        <div className="mt-4 grid grid-cols-2 gap-3 border-t pt-4">
          {metrics.map(k => <div key={k.id} className="min-w-0">
            <p className="text-xs text-muted-foreground">{k.label}</p>
            <p className="my-1 break-all text-xl font-medium tabular-nums">{hidden ? HIDDEN_AMOUNT : k.value}</p>
            <p className="text-xs text-muted-foreground">{k.hint}</p>
          </div>)}
        </div>
        </RouteContent>
      </div>
      <Panel>
        <PanelHeader title="Recent activity" />
        <RouteContent panel="activity"><TransactionsTable /></RouteContent>
      </Panel>
      <Panel>
        <PanelHeader title="Investment allocation" description={allocation && !hidden
          ? "Target " + allocation.targetEquityPercent + "% equities · " + Math.abs(allocation.driftPercent) + " pp from target" + (allocation.isWithinTolerance ? "" : " · Outside tolerance")
          : "Investment holdings"}
          actions={<button className={link} onClick={() => router.push("/investments")}>Positions <ArrowUpRight size={15} /></button>} />
        <RouteContent panel="allocation"><AllocationChart /></RouteContent>
      </Panel>
      <RouteContent panel="insights"><RuleBasedInsights /></RouteContent>
    </div>
    </div>
    {tab === "history" && <p className="mt-8 border-t pt-4 text-xs text-muted-foreground">
      History starts with the first recorded daily snapshot. Earlier account balances cannot be reconstructed from current values.
    </p>}
  </PageContainer>;
}
