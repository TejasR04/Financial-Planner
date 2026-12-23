"use client";

import { useId, useRef, useState, type ReactNode, type PointerEvent } from "react";
import { CalendarRange, Maximize2, Minimize2, X } from "lucide-react";
import { useAmountsHidden, useCurrencyFormatter } from "@/lib/visibility";
import { DialogShell } from "@/components/ui/dialog-shell";

type Point = { date: string; value: number };
type Interval = [number, number];
type PeriodRenderer = (from: Point, to: Point) => ReactNode;
type SelectionRenderer = (from: Point, to: Point, closeFocus: () => void) => ReactNode;
const stamp = (date: string) => Date.parse(date + "T00:00:00Z");
const shortDate = (date: string) => new Date(stamp(date)).toLocaleDateString("en-US", {
  month: "short", day: "numeric", year: "numeric", timeZone: "UTC",
});

export function balanceChange(start: number, end: number) {
  const delta = Math.round((end - start) * 100) / 100;
  return { delta, percent: start > 0 ? (delta / start) * 100 : null };
}

// Search by calendar time, not by array position. No fabricated weekend observations.
export function closestDate(dates: number[], target: number) {
  let lo = 0, hi = dates.length - 1;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (dates[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  return lo > 0 && target - dates[lo - 1] <= dates[lo] - target ? lo - 1 : lo;
}

export function HistoryExplorer({ points, label, renderPeriod, renderSelection, changeLabel = "Balance change" }: { points: Point[]; label: string; changeLabel?: string; renderPeriod?: PeriodRenderer; renderSelection?: SelectionRenderer }) {
  const hidden = useAmountsHidden();
  const data = points.filter(p => Number.isFinite(p.value) && Number.isFinite(stamp(p.date)));
  if (hidden) return <div className="grid h-56 place-items-center text-muted-foreground">Balances hidden</div>;
  if (data.length < 2) return <p>Two dated balances are needed to compare changes.</p>;
  return <Explorer key={[label, data[0].date, data.at(-1)?.date, data.length].join("/")} data={data} label={label} changeLabel={changeLabel} renderSelection={renderSelection} renderPeriod={renderPeriod} />;
}

function Explorer({ data, label, changeLabel, renderPeriod, renderSelection }: { data: Point[]; label: string; changeLabel: string; renderPeriod?: PeriodRenderer; renderSelection?: SelectionRenderer }) {
  const currency = useCurrencyFormatter();
  const gradient = useId().replaceAll(":", "");
  const [expanded, setExpanded] = useState(false);
  const [editing, setEditing] = useState(false);
  const [pin, setPin] = useState<Interval | null>(null);
  const [preview, setPreview] = useState<Interval | null>(null);
  const plot = useRef<HTMLDivElement>(null);
  const drag = useRef<number | null>(null);
  const last = data.length - 1;
  const times = data.map(p => stamp(p.date));
  const span = times[last] - times[0] || 1;
  const x = (i: number) => 1000 * (times[i] - times[0]) / span;
  const values = data.map(p => p.value);
  const low = Math.min(...values), high = Math.max(...values);
  const ticks = high === low ? [1.5] : [0, 1, 2, 3];
  const labels = ticks.map(t => high - t * (high - low) / 3);
  const compact = new Set(labels.map(v => currency(v, { compact: true }))).size === labels.length;
  const axis = labels.map(v => currency(v, { compact }));
  const y = (i: number) => high === low ? 120 : 222 - (values[i] - low) / (high - low) * 204;
  const path = data.map((_, i) => (i ? "L" : "M") + x(i).toFixed(2) + " " + y(i).toFixed(2)).join(" ");
  const [anchor, cursor] = preview ?? pin ?? [0, last];
  const a = Math.min(anchor, cursor), b = Math.max(anchor, cursor);
  const { delta, percent } = balanceChange(values[a], values[b]);
  const point = (e: PointerEvent) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return closestDate(times, times[0] + span * (e.clientX - rect.left) / Math.max(1, rect.width));
  };
  const clear = () => { plot.current?.focus({ preventScroll: true }); drag.current = null; setPin(null); setPreview(null); setEditing(false); };
  const action = "inline-flex items-center gap-1.5 rounded-md px-2 py-2 text-xs font-medium hover:bg-muted focus-visible:ring-2 focus-visible:ring-primary";
  const content = <div onKeyDown={e => {
    if (e.key === "Escape" && (pin || preview || editing)) {
      e.stopPropagation();
      clear();
    }
  }}>
    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
      <div className="min-h-11 text-xs sm:text-sm tabular-nums">
        {expanded && <h2 className="mb-3 text-xl font-semibold">{label}</h2>}
        <div className="font-medium">
          {a === b ? currency(values[a]) : <>
            <span className={delta < 0 ? "text-destructive" : delta > 0 ? "text-positive" : ""}>
              {currency(delta, { sign: true })}{!renderPeriod && percent !== null && " (" + (percent > 0 ? "+" : "") + percent.toFixed(2) + "%)"}
            </span>
            <span className="ml-2 text-xs text-muted-foreground">{changeLabel}</span>
          </>}
        </div>
        <div className="text-xs text-muted-foreground">{shortDate(data[a].date)}{a !== b && " – " + shortDate(data[b].date)}</div>
      </div>
      <div className="flex items-center gap-1">
        {pin && <button className={action} aria-label="Clear selection" onClick={clear}><X size={16} /></button>}
        <button className={action} aria-expanded={editing} onClick={() => { setPreview(null); setEditing(!editing); }}>
          <CalendarRange size={16} />Dates
        </button>
        <button className={action} aria-label={expanded ? "Exit focus" : "Expand chart"} onClick={() => setExpanded(!expanded)}>
          {expanded ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
        </button>
      </div>
    </div>
    {editing && <div className="my-2 flex flex-wrap items-center gap-3 text-xs">
      {([a, b] as const).map((index, i) => <label key={i}>{i ? "End" : "Start"}<input className="ml-2 rounded border bg-background p-2" type="date"
        min={data[0].date} max={data[last].date} value={data[index].date}
        onChange={e => {
          if (!e.target.value) return;
          const next = closestDate(times, stamp(e.target.value));
          setPin(i ? [a, next] : [next, b]);
        }} /></label>)}
      <span className="text-muted-foreground">Snaps to the closest recorded date.</span>
    </div>}
    <div className="relative mt-2 sm:mr-24 cursor-crosshair touch-pan-y select-none rounded focus-visible:ring-2 focus-visible:ring-primary"
      style={{ height: expanded ? "55dvh" : "clamp(190px, 26vh, 350px)" }}
      ref={plot} role="slider" aria-label={label + " history"} aria-valuemin={0} aria-valuemax={last} aria-valuenow={cursor}
      aria-valuetext={shortDate(data[cursor].date) + " " + currency(values[cursor])} tabIndex={0}
      onPointerDown={e => {
        if (e.button !== 0 || e.isPrimary === false) return;
        const i = point(e);
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = i;
        setPreview([i, i]);
      }}
      onPointerMove={e => {
        if (e.isPrimary === false) return;
        const i = point(e);
        if (drag.current !== null) setPreview([drag.current, i]);
        else if (!pin && !editing && e.pointerType !== "touch") setPreview([i, i]);
      }}
      onPointerUp={e => {
        if (drag.current === null || e.isPrimary === false) return;
        const i = point(e);
        setPin(pin && pin[0] === i && pin[1] === i && drag.current === i ? null : [drag.current, i]);
        drag.current = null;
        setPreview(null);
      }}
      onPointerCancel={() => { drag.current = null; setPreview(null); }}
      onPointerLeave={() => { if (drag.current === null) setPreview(null); }}
      onKeyDown={e => {
        if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) return;
        e.preventDefault();
        const step = e.key === "ArrowRight" || e.key === "ArrowUp" ? 1 : -1;
        const next = e.key === "Home" ? 0 : e.key === "End" ? last : Math.max(0, Math.min(last, cursor + step));
        setPin([e.shiftKey ? (pin?.[0] ?? cursor) : next, next]);
        setPreview(null);
      }}>
      <svg viewBox="0 0 1000 240" preserveAspectRatio="none" className="size-full overflow-visible text-primary" aria-hidden>
        <defs><linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="currentColor" stopOpacity=".17" /><stop offset="1" stopColor="currentColor" stopOpacity=".01" />
        </linearGradient></defs>
        {[18, 86, 154, 222].map(row => <path key={row} d={"M0 " + row + "h1000"} stroke="var(--border)" strokeDasharray="3 5" />)}
        <path d={path + " L1000 240H0Z"} fill={"url(#" + gradient + ")"} />
        <path d={path} fill="none" stroke="currentColor" strokeLinejoin="round" strokeWidth="2.3" vectorEffect="non-scaling-stroke" />
        {(pin || preview) && <rect x={x(a)} width={x(b) - x(a)} height="240" fill="currentColor" opacity=".09" />}
      </svg>
      {ticks.map((tick, i) => axis.indexOf(axis[i]) === i &&
        <span key={tick} className="pointer-events-none absolute left-full hidden w-24 -translate-y-1/2 text-right text-xs tabular-nums text-muted-foreground sm:block"
          style={{ top: (18 + tick * 68) / 2.4 + "%" }}>
          {axis[i]}
        </span>)}
      {Array.from(new Set(pin || preview ? [a,b] : [last])).map(i => <div key={i} className="pointer-events-none absolute inset-y-0" style={{ left: x(i) / 10 + "%" }}>
        {(pin || preview) && <span className="absolute h-full border-l border-dashed border-primary/60" />}
        <span className="absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-background bg-primary" style={{ top: y(i) / 2.4 + "%" }} />
      </div>)}
      {(pin || preview) && a !== b && <div className="pointer-events-none absolute inset-x-0 top-0 flex justify-between gap-2 text-xs font-medium tabular-nums">
        {[a,b].map(i => <span key={i} className="rounded bg-background/90 px-1.5 py-1">{currency(values[i])}</span>)}
      </div>}
    </div>
    <div className="flex items-center justify-between gap-2 pt-2 text-xs text-muted-foreground sm:mr-24">
      <span>{shortDate(data[0].date)}</span><span className="hidden sm:inline">Drag to compare · Shift + arrows to extend</span><span>{shortDate(data[last].date)}</span>
    </div>
    {renderPeriod?.(data[pin ? Math.min(...pin) : 0], data[pin ? Math.max(...pin) : last])}
    {pin && renderSelection?.(data[Math.min(...pin)], data[Math.max(...pin)], () => setExpanded(false))}
  </div>;
  return expanded ? <DialogShell ariaLabel={label + " expanded history"} panelClassName="max-w-[96vw] p-5" onClose={() => setExpanded(false)}>{content}</DialogShell> : content;
}
