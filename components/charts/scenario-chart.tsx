"use client";

import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  XAxis,
  YAxis,
} from "recharts";
import type { Scenario } from "@/lib/data";
import { displayProjectionDollars, type ProjectionDollarDisplay } from "@/lib/projection-dollars";
import { useAmountsHidden, useCurrencyFormatter } from "@/lib/visibility";

export type ScenarioAgePoint = { age: number; values: Record<string, number> };

export function scenarioAgePoints(
  scenarios: Scenario[],
  dollarDisplay: ProjectionDollarDisplay,
): ScenarioAgePoint[] {
  const points = new Map<number, ScenarioAgePoint>();
  for (const scenario of scenarios) {
    if (scenario.projectionStatus !== "available") continue;
    const firstYear = Number(scenario.years[0]);
    const retirementYear = Number(scenario.retirementYear);
    if (!Number.isFinite(retirementYear)) continue;

    scenario.years.forEach((year, index) => {
      const calendarYear = Number(year);
      const amount = scenario.series[index];
      if (!Number.isFinite(calendarYear) || calendarYear > retirementYear || !Number.isFinite(amount)) return;
      const age = scenario.retirementAge + calendarYear - retirementYear;
      const point = points.get(age) ?? { age, values: {} };
      point.values[scenario.id] = displayProjectionDollars(
        amount * 1_000_000,
        calendarYear - firstYear,
        scenario.inflationRate,
        dollarDisplay,
      );
      points.set(age, point);
    });
  }
  return Array.from(points.values()).sort((a, b) => a.age - b.age);
}

export function ScenarioChart({
  scenarios,
  points,
  previewAge,
  pinnedAge,
  onPreview,
  onPin,
}: {
  scenarios: Scenario[];
  points: ScenarioAgePoint[];
  previewAge: number | null;
  pinnedAge: number | null;
  onPreview: (age: number | null) => void;
  onPin: (age: number) => void;
}) {
  const amountsHidden = useAmountsHidden();
  const formatCurrency = useCurrencyFormatter();

  if (points.length === 0) return null;

  const activeAge = previewAge ?? pinnedAge;

  return (
    <div className="h-[265px] w-full min-w-0 sm:h-[330px]" aria-hidden="true">
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <LineChart
          data={points}
          margin={{ top: 12, right: 14, left: 0, bottom: 6 }}
          onMouseMove={(state) => onPreview(state?.activeLabel == null ? null : Number(state.activeLabel))}
          onMouseLeave={() => onPreview(null)}
          onClick={(state) => {
            if (state?.activeLabel != null) onPin(Number(state.activeLabel));
          }}
        >
          <CartesianGrid stroke="var(--border)" strokeDasharray="2 4" vertical={false} />
          <XAxis
            dataKey="age"
            type="number"
            domain={["dataMin", "dataMax"]}
            allowDecimals={false}
            tickLine={false}
            axisLine={false}
            tick={{ fill: "var(--muted-foreground)", fontSize: 11 }}
            tickFormatter={(age) => `Age ${age}`}
            minTickGap={24}
            dy={6}
          />
          <YAxis
            tickLine={false}
            axisLine={false}
            width={amountsHidden ? 8 : 64}
            tick={amountsHidden ? false : { fill: "var(--muted-foreground)", fontSize: 11 }}
            tickFormatter={(value) => formatCurrency(value, { compact: true })}
          />
          {pinnedAge != null && pinnedAge !== activeAge && (
            <ReferenceLine x={pinnedAge} stroke="var(--primary)" strokeDasharray="4 4" />
          )}
          {activeAge != null && (
            <ReferenceLine x={activeAge} stroke="var(--primary)" strokeDasharray={activeAge === pinnedAge ? "4 4" : undefined} />
          )}
          {scenarios.map((scenario) => (
            <Line
              key={scenario.id}
              type="linear"
              dataKey={(point: ScenarioAgePoint) => point.values[scenario.id]}
              name={scenario.name}
              stroke={scenario.color}
              strokeWidth={2.25}
              isAnimationActive={false}
              dot={({ cx, cy, payload }) => {
                const point = payload as ScenarioAgePoint;
                if (point.values[scenario.id] == null || (point.age !== activeAge && point.age !== scenario.retirementAge)) {
                  return <circle key={point.age} r={0} />;
                }
                return (
                  <circle
                    key={point.age}
                    cx={cx}
                    cy={cy}
                    r={4}
                    fill="var(--card)"
                    stroke={scenario.color}
                    strokeWidth={2}
                  />
                );
              }}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
