"use client";

import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  ReferenceLine,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useCurrencyFormatter } from "@/lib/visibility";
import { useNetWorthSeries, useProjectionNote, useDataRefresh } from "@/lib/data-provider";
import { ChartTooltip } from "./chart-tooltip";

export function NetWorthChart() {
  const formatCurrency = useCurrencyFormatter();
  const netWorthSeries = useNetWorthSeries();
  const note = useProjectionNote();
  const refresh = useDataRefresh();
  if (note === "Projection unavailable.") return (
    <p role="alert" className="py-6 text-sm">{note} <button className="underline" onClick={refresh}>Retry</button></p>
  );
  return (
    <div>
      {note && <p className="mt-2 text-xs text-muted-foreground">{note}</p>}
      <div className="h-[280px] w-full px-2 pb-2 pt-4">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart
          data={netWorthSeries}
          margin={{ top: 4, right: 12, left: 4, bottom: 0 }}
        >
          <defs>
            <linearGradient id="nw-net" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--chart-1)" stopOpacity={0.22} />
              <stop offset="100%" stopColor="var(--chart-1)" stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid
            strokeDasharray="2 4"
            stroke="var(--border)"
            vertical={false}
          />
          <XAxis
            dataKey="month"
            tickLine={false}
            axisLine={false}
            tick={{ fill: "var(--muted-foreground)", fontSize: 11 }}
            dy={6}
          />
          <YAxis
            tickLine={false}
            axisLine={false}
            width={44}
            tick={{ fill: "var(--muted-foreground)", fontSize: 11 }}
            tickFormatter={(v) => formatCurrency(v, { compact: true })}
          />
          <Tooltip
            cursor={{ stroke: "var(--border)", strokeWidth: 1 }}
            content={<ChartTooltip formatter={(v) => formatCurrency(v)} />}
          />
          <Area
            type="monotone"
            dataKey="net"
            name="Net Worth"
            stroke="var(--chart-1)"
            strokeWidth={2}
            fill="url(#nw-net)"
            dot={false}
            activeDot={{ r: 3, strokeWidth: 0 }}
          />
          <Area
            type="monotone"
            dataKey="liabilities"
            name="Liabilities"
            stroke="var(--chart-4)"
            strokeWidth={1.25}
            strokeDasharray="3 3"
            fill="none"
            dot={false}
          />
          <ReferenceLine
            x="Today"
            stroke="var(--muted-foreground)"
            strokeDasharray="3 3"
            label={{ value: "Projection starts", position: "insideTopLeft", fill: "var(--muted-foreground)", fontSize: 10 }}
          />
          <Area
            type="monotone"
            dataKey="assets"
            name="Assets"
            stroke="var(--chart-2)"
            strokeWidth={1.25}
            strokeDasharray="3 3"
            fill="none"
            dot={false}
          />
        </AreaChart>
      </ResponsiveContainer>
      </div>
    </div>
  );
}
