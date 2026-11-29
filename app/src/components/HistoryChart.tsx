import { useEffect, useMemo, useRef, useState } from "react";
import { changePercent, formatNumber, type Series } from "../utils/schedulerDisplay";

// History of a scraped value: one line per item, over the scheduler's runs. Fixed-order
// categorical colors (8 at most), thin lines, recessive grid, a crosshair listing every
// series at the hovered run, a legend from 2 series (direct labels up to 4) and a table view.

const MAX_SERIES = 8;
const HEIGHT = 260;
const MARGIN = { top: 16, right: 16, bottom: 28, left: 52 };
const LABEL_WIDTH = 110;

const color = (index: number) => `var(--color-series-${index + 1})`;

const dateLabel = (t: number, span: number) =>
  new Date(t).toLocaleDateString("fr-FR", span < 2 * 86_400_000 ? { hour: "2-digit", minute: "2-digit" } : { day: "numeric", month: "short" });

/** Round bounds and 4–5 ticks covering [min, max]. */
const niceTicks = (min: number, max: number) => {
  if (min === max) {
    const pad = Math.abs(min) * 0.1 || 1;
    min -= pad;
    max += pad;
  }
  const raw = (max - min) / 4;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((f) => f * magnitude).find((s) => s >= raw) ?? raw;
  const start = Math.floor(min / step) * step;
  const end = Math.ceil(max / step) * step;
  const ticks: number[] = [];
  for (let value = start; value <= end + step / 2; value += step) ticks.push(Number(value.toPrecision(12)));
  return { min: start, max: end, ticks };
};

const useWidth = () => {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(240, Math.round(entry.contentRect.width))));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
};

interface HistoryChartProps {
  series: Series[];
  /** What is plotted ("Prix"), shown in the tooltip and the table. */
  label: string;
}

export const HistoryChart = ({ series: allSeries, label }: HistoryChartProps) => {
  const [ref, width] = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  const [showTable, setShowTable] = useState(false);
  // Fixed order (as the items come), never by value: a color stays with its item.
  const series = allSeries.slice(0, MAX_SERIES);
  const hidden = allSeries.length - series.length;
  const directLabels = series.length >= 2 && series.length <= 4 && width >= 480;

  const geometry = useMemo(() => {
    const times = [...new Set(series.flatMap((s) => s.points.map((p) => p.t)))].sort((a, b) => a - b);
    const values = series.flatMap((s) => s.points.map((p) => p.v));
    const { min, max, ticks } = niceTicks(Math.min(...values), Math.max(...values));
    const right = MARGIN.right + (directLabels ? LABEL_WIDTH : 0);
    const plotWidth = width - MARGIN.left - right;
    const t0 = times[0];
    const t1 = times[times.length - 1];
    const x = (t: number) => MARGIN.left + (t1 === t0 ? plotWidth / 2 : ((t - t0) / (t1 - t0)) * plotWidth);
    const y = (v: number) => MARGIN.top + (1 - (v - min) / (max - min)) * (HEIGHT - MARGIN.top - MARGIN.bottom);
    return { times, ticks, x, y, plotWidth, span: t1 - t0 };
  }, [series, width, directLabels]);

  if (!series.length) return <p className="px-3.5 py-4 text-muted">Pas encore d’historique chiffré pour ce champ.</p>;

  const { times, ticks, x, y, span } = geometry;
  const xTicks = times.length <= 4 ? times : [0, 1, 2, 3].map((i) => times[Math.round((i * (times.length - 1)) / 3)]);
  const hoveredT = hover === null ? null : times[hover];
  const readout = hoveredT === null ? [] : series.map((s, index) => ({ s, index, point: s.points.find((p) => p.t === hoveredT) })).filter((row) => row.point);

  // Direct labels at the line ends, nudged apart so they never overlap.
  const ends = directLabels
    ? series.map((s, index) => ({ index, label: s.label, y: y(s.points[s.points.length - 1].v) })).sort((a, b) => a.y - b.y)
    : [];
  for (let i = 1; i < ends.length; i++) ends[i].y = Math.max(ends[i].y, ends[i - 1].y + 14);

  const moveTo = (clientX: number, svg: SVGSVGElement) => {
    const box = svg.getBoundingClientRect();
    const px = ((clientX - box.left) / box.width) * width;
    let best = 0;
    times.forEach((t, i) => {
      if (Math.abs(x(t) - px) < Math.abs(x(times[best]) - px)) best = i;
    });
    setHover(best);
  };

  return (
    <div className="flex flex-col gap-2 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {series.length >= 2 ? (
          <ul className="flex flex-wrap gap-x-3 gap-y-1 text-[12px] text-ink-2" aria-label="Légende">
            {series.map((s, index) => (
              <li key={s.key} className="flex max-w-[220px] items-center gap-1.5">
                <span aria-hidden="true" className="h-[3px] w-3.5 shrink-0 rounded-full" style={{ background: color(index) }} />
                <span className="truncate">{s.label}</span>
              </li>
            ))}
          </ul>
        ) : (
          <span className="text-[12px] text-muted">{series[0].label}</span>
        )}
        <button type="button" onClick={() => setShowTable((value) => !value)} aria-pressed={showTable} className="cursor-pointer rounded-md px-1.5 py-0.5 text-[12px] text-muted hover:bg-chip hover:text-ink">
          {showTable ? "Graphique" : "Tableau"}
        </button>
      </div>

      {showTable ? (
        <div className="max-h-72 overflow-auto rounded-xl border border-line-strong">
          <table className="w-full border-collapse text-left text-[12px]">
            <thead className="sticky top-0 bg-paper">
              <tr>
                <th scope="col" className="px-3 py-1.5 font-medium text-muted">Date</th>
                {series.map((s) => <th key={s.key} scope="col" className="max-w-[160px] truncate px-3 py-1.5 font-medium text-muted">{s.label}</th>)}
              </tr>
            </thead>
            <tbody>
              {[...times].reverse().map((t) => (
                <tr key={t} className="border-t border-line-soft">
                  <td className="whitespace-nowrap px-3 py-1.5 font-mono text-muted">{new Date(t).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })}</td>
                  {series.map((s) => <td key={s.key} className="px-3 py-1.5 tabular-nums text-ink">{(() => { const p = s.points.find((point) => point.t === t); return p ? formatNumber(p.v) : "—"; })()}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div ref={ref} className="relative">
          <svg
            viewBox={`0 0 ${width} ${HEIGHT}`}
            width="100%"
            height={HEIGHT}
            role="img"
            aria-label={`${label} : évolution sur ${times.length} relevés (vue tableau disponible)`}
            tabIndex={0}
            className="block touch-none outline-none focus-visible:rounded-lg focus-visible:ring-2 focus-visible:ring-indigo-soft"
            onPointerMove={(event) => moveTo(event.clientX, event.currentTarget)}
            onPointerLeave={() => setHover(null)}
            onKeyDown={(event) => {
              if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                event.preventDefault();
                setHover((current) => Math.max(0, Math.min(times.length - 1, (current ?? times.length - 1) + (event.key === "ArrowLeft" ? -1 : 1))));
              } else if (event.key === "Escape") setHover(null);
            }}
            onBlur={() => setHover(null)}
          >
            {ticks.map((tick) => (
              <g key={tick}>
                <line x1={MARGIN.left} x2={width - MARGIN.right - (directLabels ? LABEL_WIDTH : 0)} y1={y(tick)} y2={y(tick)} stroke="var(--color-line-soft)" strokeWidth={1} />
                <text x={MARGIN.left - 8} y={y(tick)} dy="0.32em" textAnchor="end" fontSize={11} fill="var(--color-muted)" className="tabular-nums">{formatNumber(tick)}</text>
              </g>
            ))}
            {xTicks.map((t, i) => (
              <text key={`${t}-${i}`} x={x(t)} y={HEIGHT - 8} textAnchor={i === 0 && xTicks.length > 1 ? "start" : i === xTicks.length - 1 && xTicks.length > 1 ? "end" : "middle"} fontSize={11} fill="var(--color-muted)">
                {dateLabel(t, span)}
              </text>
            ))}
            {hoveredT !== null && <line x1={x(hoveredT)} x2={x(hoveredT)} y1={MARGIN.top} y2={HEIGHT - MARGIN.bottom} stroke="var(--color-stone)" strokeWidth={1} />}
            {series.map((s, index) => (
              <g key={s.key}>
                {s.points.length > 1 && (
                  <polyline
                    points={s.points.map((p) => `${x(p.t)},${y(p.v)}`).join(" ")}
                    fill="none"
                    stroke={color(index)}
                    strokeWidth={2}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                )}
                {/* Last value marked (with a surface ring), every point while hovered. */}
                <circle cx={x(s.points[s.points.length - 1].t)} cy={y(s.points[s.points.length - 1].v)} r={4} fill={color(index)} stroke="var(--color-paper)" strokeWidth={2} />
                {hoveredT !== null && (() => {
                  const p = s.points.find((point) => point.t === hoveredT);
                  return p ? <circle cx={x(p.t)} cy={y(p.v)} r={4.5} fill={color(index)} stroke="var(--color-paper)" strokeWidth={2} /> : null;
                })()}
              </g>
            ))}
            {ends.map((end) => (
              <text key={end.index} x={width - MARGIN.right - LABEL_WIDTH + 10} y={end.y} dy="0.32em" fontSize={11} fill="var(--color-ink-2)">
                {series[end.index].label.length > 16 ? `${series[end.index].label.slice(0, 15)}…` : series[end.index].label}
              </text>
            ))}
          </svg>
          {hoveredT !== null && readout.length > 0 && (
            <div
              role="status"
              className="pointer-events-none absolute top-2 z-10 min-w-[160px] max-w-[260px] rounded-[10px] bg-paper px-3 py-2 text-[12px] shadow-[0_12px_30px_-12px_rgba(28,27,25,0.35),0_0_0_1px_var(--color-line-strong)]"
              style={x(hoveredT) > width / 2 ? { right: width - x(hoveredT) + 12 } : { left: x(hoveredT) + 12 }}
            >
              <p className="mb-1 font-mono text-[11px] text-muted">{new Date(hoveredT).toLocaleString("fr-FR", { dateStyle: "medium", timeStyle: "short" })}</p>
              <ul className="flex flex-col gap-0.5">
                {readout.sort((a, b) => b.point!.v - a.point!.v).map(({ s, index, point }) => (
                  <li key={s.key} className="flex items-center gap-1.5">
                    <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full" style={{ background: color(index) }} />
                    <strong className="font-semibold tabular-nums text-ink">{formatNumber(point!.v)}</strong>
                    <span className="truncate text-muted">{s.label}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
      {hidden > 0 && <p className="text-[12px] text-muted">{hidden} autre{hidden > 1 ? "s" : ""} élément{hidden > 1 ? "s" : ""} non affiché{hidden > 1 ? "s" : ""} (8 courbes au maximum) : voir la vue tableau du planificateur ou filtrer avec « items ».</p>}
    </div>
  );
};

/** Trend block of a card: a sparkline of an item's value and its change since the first run. */
export const Sparkline = ({ points, label }: { points: { t: number; v: number }[]; label?: string }) => {
  if (points.length < 2) return null;
  const width = 120;
  const height = 30;
  const values = points.map((p) => p.v);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const t0 = points[0].t;
  const t1 = points[points.length - 1].t;
  const path = points.map((p) => `${((p.t - t0) / (t1 - t0 || 1)) * (width - 6) + 3},${max === min ? height / 2 : (1 - (p.v - min) / (max - min)) * (height - 6) + 3}`).join(" ");
  const change = changePercent(points);
  const last = points[points.length - 1];
  return (
    <div className="flex items-center gap-2" title={`${label ? `${label} : ` : ""}${formatNumber(points[0].v)} → ${formatNumber(last.v)} sur ${points.length} relevés`}>
      <svg viewBox={`0 0 ${width} ${height}`} width={width} height={height} aria-hidden="true" className="shrink-0">
        <polyline points={path} fill="none" stroke="var(--color-series-1)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        <circle cx={width - 3} cy={max === min ? height / 2 : (1 - (last.v - min) / (max - min)) * (height - 6) + 3} r={3} fill="var(--color-series-1)" />
      </svg>
      {change !== null && (
        <span className="whitespace-nowrap text-[12px] font-medium tabular-nums text-ink-2">
          <span aria-hidden="true">{change > 0 ? "↗" : change < 0 ? "↘" : "→"}</span> {change > 0 ? "+" : ""}
          {formatNumber(Math.round(change * 10) / 10)} %
          <span className="sr-only"> depuis le premier relevé</span>
        </span>
      )}
    </div>
  );
};
