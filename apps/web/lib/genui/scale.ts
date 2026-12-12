/** Small, dependency-free scale helpers for the SVG charts. */

/** Round tick values ("nice numbers") covering [min, max] in about `count` steps. */
export function niceTicks(min: number, max: number, count = 4): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [0];
  if (min === max) {
    if (min === 0) return [0, 1];
    [min, max] = min > 0 ? [0, min] : [min, 0];
  }
  const span = max - min;
  const rough = span / Math.max(count, 1);
  const mag = 10 ** Math.floor(Math.log10(rough));
  const norm = rough / mag;
  const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag;
  const start = Math.floor(min / step) * step;
  const end = Math.ceil(max / step) * step;
  const ticks: number[] = [];
  for (let v = start; v <= end + step / 2; v += step) ticks.push(Number(v.toFixed(10)));
  return ticks;
}

/**
 * Axis/tooltip numbers. Full numbers under 10,000 with Indian grouping;
 * compact (12K, 3.4L, 2.1Cr) once the axis reaches 10,000.
 */
export function formatValue(v: number, opts: { compact?: boolean; unit?: string } = {}): string {
  const unit = opts.unit ?? "";
  const prefix = unit === "₹" || unit === "$" ? unit : "";
  const suffix = prefix ? "" : unit ? (unit === "%" ? "%" : ` ${unit}`) : "";
  const abs = Math.abs(v);
  let body: string;
  if (opts.compact && abs >= 10_000) {
    const [div, sym] = abs >= 1e7 ? [1e7, "Cr"] : abs >= 1e5 ? [1e5, "L"] : [1e3, "K"];
    body = `${Number((v / div).toFixed(1))}${sym}`;
  } else {
    body = v.toLocaleString("en-IN", { maximumFractionDigits: abs < 10 ? 2 : abs < 1000 ? 1 : 0 });
  }
  return `${prefix}${body}${suffix}`;
}

/** Linear map from a domain to a pixel range. */
export function linear(domain: [number, number], range: [number, number]) {
  const [d0, d1] = domain;
  const [r0, r1] = range;
  const k = d1 === d0 ? 0 : (r1 - r0) / (d1 - d0);
  return (v: number) => r0 + (v - d0) * k;
}

/** Pie data → at most `max` parts; the rest fold into "Other" (skill rule: ≤ 6 parts). */
export function foldParts(labels: string[], values: number[], max = 6): { label: string; value: number }[] {
  const parts = labels
    .map((label, i) => ({ label, value: Math.max(0, values[i] ?? 0) }))
    .filter((p) => p.value > 0)
    .sort((a, b) => b.value - a.value);
  if (parts.length <= max) return parts;
  const kept = parts.slice(0, max - 1);
  const rest = parts.slice(max - 1).reduce((s, p) => s + p.value, 0);
  return [...kept, { label: "Other", value: rest }];
}
