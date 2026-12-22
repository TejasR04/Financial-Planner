"use client";

import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useCashflowSeries } from "@/lib/data-provider";
import { useCurrencyFormatter } from "@/lib/visibility";
import type { CashflowPoint } from "@/lib/data";
import { ChartTooltip } from "./chart-tooltip";

type Direction = "inflow" | "outflow";
type MonthTick = { x: number; y: number; payload: { value: string } };

export function CashflowChart({ data, onSelect, onPreview, onPin, pinnedMonth, comparisonMonths }: {
  data?: CashflowPoint[];
  onSelect?: (point: CashflowPoint, direction: Direction) => void;
  onPreview?: (point: CashflowPoint | null) => void;
  onPin?: (point: CashflowPoint) => void;
  pinnedMonth?: string;
  comparisonMonths?: string[];
}) {
  const cashflowSeries = useCashflowSeries();
  const formatCurrency = useCurrencyFormatter();
  const source = data ?? cashflowSeries;
  const points = source.map((point, index) => ({ index,
    month: `${point.month}${point.incomplete ? " MTD" : point.partialHistory ? " partial" : ""}${point.available === false ? " –" : ""}`,
    income: point.available === false ? null : point.income,
    expenses: point.available === false ? null : point.expenses,
  }));
  const fromBar = (entry: unknown) => source[(entry as { payload: { index: number } }).payload.index];

  return (
    <div className="h-[220px] w-full pb-2 pt-3" onMouseLeave={() => onPreview?.(null)}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={points} margin={{ top: 4, right: 12, left: 0, bottom: 0 }} barGap={4}
          onMouseMove={(state) => {
            const index = state?.activeTooltipIndex;
            onPreview?.(index != null ? source[Number(index)] ?? null : null);
          }}>
          <CartesianGrid strokeDasharray="2 4" stroke="var(--border)" vertical={false} />
          <XAxis dataKey="month" tickLine={false} axisLine={false} height={34} tick={({ x, y, payload }: MonthTick) => {
            const index = points.findIndex(({ month }) => month === payload.value);
            const point = source[index];
            const actionable = !!onPin && !!point?.monthKey && point.available !== false;
            const selected = comparisonMonths ? comparisonMonths.includes(point?.monthKey ?? "") : pinnedMonth === point?.monthKey;
            return <g transform={`translate(${x},${y})`} role={actionable ? "button" : undefined}
                aria-pressed={actionable ? selected : undefined}
                aria-label={actionable ? `${comparisonMonths ? "Compare" : "Pin"} ${point.monthKey}` : undefined} tabIndex={actionable ? 0 : undefined}
                onFocus={() => actionable && onPreview?.(point)} onBlur={() => onPreview?.(null)}
                onClick={() => actionable && onPin?.(point)}
                onKeyDown={(event) => { if (actionable && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); onPin?.(point); } }}
                className={actionable ? "cursor-pointer" : undefined}>
              <rect x={-15} y={-6} width={30} height={29} fill="transparent" />
              <text textAnchor="middle" y={13} fontSize={11} fill={actionable && selected ? "var(--primary)" : "var(--muted-foreground)"}>{payload.value}</text>
            </g>;
          }} />
          <YAxis tickLine={false} axisLine={false} width={44} tick={{ fill: "var(--muted-foreground)", fontSize: 11 }}
            tickFormatter={(value) => formatCurrency(value, { compact: true })} />
          <Tooltip cursor={{ fill: "var(--muted)", opacity: 0.5 }} content={onPreview ? () => null : <ChartTooltip formatter={formatCurrency} />} />
          <Bar dataKey="income" name="Income" fill="var(--meridian-cash-in, #3a60da)" radius={[2, 2, 0, 0]} maxBarSize={22} cursor={onSelect ? "pointer" : undefined}
            onClick={(entry) => onSelect?.(fromBar(entry), "inflow")} />
          <Bar dataKey="expenses" name="Spending" fill="var(--meridian-cash-out, #a7b7d9)" radius={[2, 2, 0, 0]} maxBarSize={22} cursor={onSelect ? "pointer" : undefined}
            onClick={(entry) => onSelect?.(fromBar(entry), "outflow")} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
