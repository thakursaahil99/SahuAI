"use client";

import { useId, useMemo, useRef, useState, type PointerEvent } from "react";
import type { ChartBlock } from "@/lib/genui/schema";
import { foldParts, formatValue, linear, niceTicks } from "@/lib/genui/scale";
import { DataTable } from "./table";

/**
 * SVG charts for generative UI, following the dataviz skill rules:
 * one axis, 0-based bars ≤ 24px with 4px rounded data-ends, 2px lines,
 * recessive 1px grid, legend for ≥ 2 series (+ end labels on lines),
 * hover tooltips, and a table view (required in light mode, where some
 * series colours sit below 3:1 contrast). Colours come from --series-N
 * (validated per theme in themes.css). "pie" is drawn as a segmented bar.
 */

const W = 600;
const H = 260;
const color = (i: number) => `var(--series-${(i % 6) + 1})`;

export function ChartView({ block }: { block: ChartBlock }) {
  const [view, setView] = useState<"chart" | "table">("chart");
  const titleId = useId();

  const tableColumns = block.chart === "pie" ? ["", "Value"] : ["", ...block.series.map((s) => s.name)];
  const tableRows = block.labels.map((l, i) => [l, ...block.series.map((s) => s.data[i] ?? null)]);

  return (
    <figure aria-labelledby={titleId} className="genui-card">
      <div className="mb-3 flex items-start justify-between gap-3">
        <figcaption id={titleId} className="font-medium">
          {block.title}
        </figcaption>
        <div role="tablist" aria-label="View" className="flex shrink-0 rounded-full p-0.5 text-xs ring-1 ring-white/10">
          {(["chart", "table"] as const).map((v) => (
            <button
              key={v}
              type="button"
              role="tab"
              aria-selected={view === v}
              onClick={() => setView(v)}
              className={`rounded-full px-2.5 py-1 ${view === v ? "bg-white/10 text-ink" : "text-muted hover:text-ink"}`}
            >
              {v === "chart" ? "Chart" : "Table"}
            </button>
          ))}
        </div>
      </div>

      {view === "table" ? (
        <DataTable columns={tableColumns} rows={tableRows} unit={block.unit} />
      ) : block.chart === "pie" ? (
        <SegmentedBar block={block} />
      ) : (
        <XYChart block={block} />
      )}

      {block.chart !== "pie" && block.series.length >= 2 && view === "chart" && (
        <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted" aria-label="Legend">
          {block.series.map((s, i) => (
            <li key={s.name} className="flex items-center gap-1.5">
              <span aria-hidden className="inline-block size-2.5 rounded-sm" style={{ background: color(i) }} />
              {s.name}
            </li>
          ))}
        </ul>
      )}
      {block.note && <p className="mt-2 text-xs text-muted">{block.note}</p>}
    </figure>
  );
}

// ───────────────────────── line + bar ─────────────────────────

function XYChart({ block }: { block: ChartBlock }) {
  const isBar = block.chart === "bar";
  const [hover, setHover] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const n = block.labels.length;
  const showEndLabels = !isBar && block.series.length >= 2 && block.series.length <= 4;

  const geo = useMemo(() => {
    const all = block.series.flatMap((s) => s.data);
    const lo = Math.min(...all);
    const hi = Math.max(...all);
    // Bars always start at 0. Lines may start above 0 when the data sits far from it.
    const lineFloor = lo > 0 && lo > hi * 0.5 ? lo : Math.min(0, lo);
    const ticks = niceTicks(isBar ? Math.min(0, lo) : lineFloor, Math.max(isBar ? 0 : hi, hi));
    const compact = Math.max(Math.abs(ticks[0]!), Math.abs(ticks.at(-1)!)) >= 10_000;
    const m = { top: 12, right: showEndLabels ? 92 : 16, bottom: 34, left: 56 };
    const y = linear([ticks[0]!, ticks.at(-1)!], [H - m.bottom, m.top]);
    const plotW = W - m.left - m.right;
    const band = plotW / n;
    // Bars sit in bands; line points sit at band centres too, so hover math is shared.
    const xAt = (i: number) => m.left + band * i + band / 2;
    return { ticks, compact, m, y, band, xAt };
  }, [block, isBar, n, showEndLabels]);

  const { ticks, compact, m, y, band, xAt } = geo;
  const fmt = (v: number) => formatValue(v, { compact, unit: block.unit });
  const labelEvery = Math.ceil(n / 8);

  const onMove = (e: PointerEvent<SVGRectElement>) => {
    const svg = svgRef.current;
    if (!svg) return;
    const r = svg.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * W;
    const i = Math.floor((x - m.left) / band);
    setHover(i >= 0 && i < n ? i : null);
  };

  // Bar geometry: ≤ 24px wide, 2px surface gap between a group's bars.
  const groupW = band * 0.72;
  const k = block.series.length;
  const barW = Math.min(24, (groupW - 2 * (k - 1)) / k);
  const groupSpan = barW * k + 2 * (k - 1);
  const y0 = y(0);

  const summary = `${block.chart === "bar" ? "Bar" : "Line"} chart: ${block.series.map((s) => s.name).join(", ")} for ${block.labels[0]} to ${block.labels.at(-1)}`;

  return (
    <div className="relative">
      <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="img" aria-label={summary}>
        {/* grid + y-axis ticks */}
        {ticks.map((t) => (
          <g key={t}>
            <line x1={m.left} x2={W - m.right} y1={y(t)} y2={y(t)} className="genui-grid" />
            <text x={m.left - 8} y={y(t)} dy="0.32em" textAnchor="end" className="genui-axis">
              {fmt(t)}
            </text>
          </g>
        ))}
        {/* x labels (thinned when crowded) */}
        {block.labels.map((l, i) =>
          i % labelEvery === 0 ? (
            <text key={i} x={xAt(i)} y={H - m.bottom + 18} textAnchor="middle" className="genui-axis">
              {l.length > 10 ? `${l.slice(0, 9)}…` : l}
            </text>
          ) : null,
        )}

        {isBar
          ? block.series.map((s, si) =>
              s.data.map((v, i) => {
                const x = xAt(i) - groupSpan / 2 + si * (barW + 2);
                return <path key={`${si}-${i}`} d={barPath(x, barW, y0, y(v))} fill={color(si)} opacity={hover === null || hover === i ? 1 : 0.45} />;
              }),
            )
          : block.series.map((s, si) => (
              <path
                key={si}
                d={s.data.map((v, i) => `${i ? "L" : "M"}${xAt(i).toFixed(1)},${y(v).toFixed(1)}`).join("")}
                fill="none"
                stroke={color(si)}
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            ))}

        {/* line end labels (direct labelling, ≤ 4 series), nudged apart so they don't collide */}
        {showEndLabels &&
          spreadLabels(block.series.map((s, si) => ({ si, name: s.name, y: y(s.data.at(-1)!) }))).map((l) => (
            <text key={l.si} x={xAt(n - 1) + 8} y={l.y} dy="0.32em" className="genui-label">
              {l.name.length > 12 ? `${l.name.slice(0, 11)}…` : l.name}
            </text>
          ))}

        {/* hover: crosshair + markers for lines */}
        {hover !== null && !isBar && (
          <g>
            <line x1={xAt(hover)} x2={xAt(hover)} y1={m.top} y2={H - m.bottom} className="genui-crosshair" />
            {block.series.map((s, si) => (
              <circle key={si} cx={xAt(hover)} cy={y(s.data[hover]!)} r={4.5} fill={color(si)} className="genui-ring" />
            ))}
          </g>
        )}

        {/* one hit area across the plot; bigger than any mark */}
        <rect
          x={m.left}
          y={m.top}
          width={W - m.left - m.right}
          height={H - m.top - m.bottom}
          fill="transparent"
          onPointerMove={onMove}
          onPointerLeave={() => setHover(null)}
        />
      </svg>

      {hover !== null && (
        <div
          role="status"
          className="pointer-events-none absolute top-1 z-10 -translate-x-1/2 rounded-xl border border-white/10 bg-panel px-3 py-2 text-xs shadow-xl backdrop-blur"
          style={{ left: `${Math.min(Math.max((xAt(hover) / W) * 100, 15), 85)}%` }}
        >
          <p className="mb-1 font-medium">{block.labels[hover]}</p>
          {block.series.map((s, si) => (
            <p key={si} className="flex items-center gap-1.5">
              <span aria-hidden className="inline-block size-2 rounded-sm" style={{ background: color(si) }} />
              <span className="text-muted">{s.name}</span>
              <span className="ml-auto pl-3 font-mono">{fmt(s.data[hover]!)}</span>
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

/** Column with a 4px rounded data-end and a square baseline end (works for negatives too). */
function barPath(x: number, w: number, base: number, top: number): string {
  const h = Math.abs(base - top);
  const r = Math.min(4, h, w / 2);
  const up = top < base;
  const yEnd = top;
  if (h === 0) return "";
  if (up) {
    return `M${x},${base}V${yEnd + r}Q${x},${yEnd} ${x + r},${yEnd}H${x + w - r}Q${x + w},${yEnd} ${x + w},${yEnd + r}V${base}Z`;
  }
  return `M${x},${base}V${yEnd - r}Q${x},${yEnd} ${x + r},${yEnd}H${x + w - r}Q${x + w},${yEnd} ${x + w},${yEnd - r}V${base}Z`;
}

/** Pushes end labels apart to at least 14px, keeping their order. */
function spreadLabels<T extends { y: number }>(labels: T[]): T[] {
  const sorted = [...labels].sort((a, b) => a.y - b.y);
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i]!.y - sorted[i - 1]!.y < 14) sorted[i] = { ...sorted[i]!, y: sorted[i - 1]!.y + 14 };
  }
  return sorted;
}

// ───────────────────────── part-to-whole ─────────────────────────

/** "pie" → tall segmented bar (≤ 28px, 2px gaps, 4px corners) + a legend with values and shares. */
function SegmentedBar({ block }: { block: ChartBlock }) {
  const parts = foldParts(block.labels, block.series[0]!.data);
  const total = parts.reduce((s, p) => s + p.value, 0);
  const [hover, setHover] = useState<number | null>(null);
  if (total <= 0) return <p className="text-sm text-muted">No values to show.</p>;

  const share = (v: number) => `${Math.round((v / total) * 100)}%`;
  const gaps = 2 * (parts.length - 1);
  let x = 0;

  return (
    <div>
      <svg
        viewBox={`0 0 ${W} 28`}
        preserveAspectRatio="none"
        className="block h-7 w-full"
        role="img"
        aria-label={`${block.title}: ${parts.map((p) => `${p.label} ${share(p.value)}`).join(", ")}`}
      >
        {parts.map((p, i) => {
          const w = ((W - gaps) * p.value) / total;
          const rect = (
            <rect
              key={p.label}
              x={x}
              y={0}
              width={w}
              height={28}
              rx={4}
              fill={color(i)}
              opacity={hover === null || hover === i ? 1 : 0.45}
              onPointerEnter={() => setHover(i)}
              onPointerLeave={() => setHover(null)}
            >
              <title>{`${p.label}: ${formatValue(p.value, { unit: block.unit })} (${share(p.value)})`}</title>
            </rect>
          );
          x += w + 2;
          return rect;
        })}
      </svg>
      <ul className="mt-3 grid gap-1.5 text-sm sm:grid-cols-2" aria-label="Legend">
        {parts.map((p, i) => (
          <li
            key={p.label}
            className={`flex items-center gap-2 rounded-lg px-1 ${hover === i ? "bg-white/5" : ""}`}
            onPointerEnter={() => setHover(i)}
            onPointerLeave={() => setHover(null)}
          >
            <span aria-hidden className="inline-block size-2.5 shrink-0 rounded-sm" style={{ background: color(i) }} />
            <span className="min-w-0 flex-1 truncate">{p.label}</span>
            <span className="font-mono text-xs text-muted">{formatValue(p.value, { unit: block.unit })}</span>
            <span className="w-10 text-right font-mono text-xs">{share(p.value)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
