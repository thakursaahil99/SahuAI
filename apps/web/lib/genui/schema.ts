import { z } from "zod";

/**
 * Generative UI (build prompt §11.5): the model may answer with a fenced block
 *
 *   ```sahu-ui
 *   { "type": "table", ... }
 *   ```
 *
 * which we render as an interactive component. Only these whitelisted shapes
 * are accepted; every string is length-capped and rendered as plain text
 * (never HTML), and links must be http(s). Anything else falls back to code.
 */

export const GENUI_LANG = "sahu-ui";

const text = (max: number) => z.string().trim().min(1).max(max);
const optText = (max: number) => z.string().trim().max(max).optional();
const cell = z.union([z.string().max(200), z.number().finite(), z.null()]);
const httpUrl = z
  .string()
  .url()
  .refine((u) => /^https?:\/\//i.test(u), "only http(s) links");

export const tableBlock = z.object({
  type: z.literal("table"),
  title: optText(120),
  columns: z.array(text(60)).min(1).max(8),
  rows: z.array(z.array(cell).max(8)).min(1).max(50),
});

export const chartBlock = z
  .object({
    type: z.literal("chart"),
    /** "pie" is accepted from the model but drawn as a segmented bar (easier to read). */
    chart: z.enum(["line", "bar", "pie"]),
    title: text(120),
    /** Category labels along the x-axis (or the parts of a pie). */
    labels: z.array(text(40)).min(1).max(24),
    series: z
      .array(z.object({ name: text(40), data: z.array(z.number().finite()).min(1).max(24) }))
      .min(1)
      .max(4),
    /** Unit shown on values, e.g. "₹", "%", "kg". */
    unit: optText(12),
    /** Caveat / source note shown under the chart. */
    note: optText(160),
  })
  .refine((c) => c.series.every((s) => s.data.length === c.labels.length), {
    message: "every series needs one value per label",
  });

export const stepsBlock = z.object({
  type: z.literal("steps"),
  title: optText(120),
  items: z.array(text(300)).min(1).max(20),
});

export const comparisonBlock = z.object({
  type: z.literal("comparison"),
  title: optText(120),
  items: z
    .array(
      z.object({
        name: text(60),
        points: z.array(text(160)).min(1).max(8),
        verdict: optText(120),
      }),
    )
    .min(2)
    .max(4),
});

export const timelineBlock = z.object({
  type: z.literal("timeline"),
  title: optText(120),
  events: z
    .array(z.object({ date: text(40), title: text(120), detail: optText(300) }))
    .min(1)
    .max(20),
});

export const quizBlock = z.object({
  type: z.literal("quiz"),
  title: optText(120),
  cards: z
    .array(z.object({ q: text(300), a: text(500) }))
    .min(1)
    .max(20),
});

/** "map-free": place cards with links, no map API (§11.5). */
export const placesBlock = z.object({
  type: z.literal("places"),
  title: optText(120),
  items: z
    .array(z.object({ name: text(80), area: optText(80), note: optText(200), url: httpUrl.optional() }))
    .min(1)
    .max(12),
});

export const genUIBlockSchema = z.union([
  tableBlock,
  chartBlock,
  stepsBlock,
  comparisonBlock,
  timelineBlock,
  quizBlock,
  placesBlock,
]);

export type GenUIBlock = z.infer<typeof genUIBlockSchema>;
export type ChartBlock = z.infer<typeof chartBlock>;
export type TableBlock = z.infer<typeof tableBlock>;

export type ParseResult = { ok: true; block: GenUIBlock } | { ok: false; reason: "json" | "shape" };

/** Parses the body of a ```sahu-ui block. Tolerates a trailing comma-free JSON only. */
export function parseGenUI(source: string): ParseResult {
  let json: unknown;
  try {
    json = JSON.parse(source.trim());
  } catch {
    return { ok: false, reason: "json" };
  }
  const parsed = genUIBlockSchema.safeParse(json);
  return parsed.success ? { ok: true, block: parsed.data } : { ok: false, reason: "shape" };
}

/** Shared by the table block's "Copy as CSV" and the chart's table view. */
export function toCsv(columns: string[], rows: (string | number | null)[][]): string {
  const esc = (v: string | number | null) => {
    const s = v === null ? "" : String(v);
    // Quote when needed; neutralise spreadsheet formula injection (=, +, -, @ at the start).
    const safe = /^[=+\-@]/.test(s) && typeof v === "string" ? `'${s}` : s;
    return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  return [columns, ...rows].map((r) => r.map(esc).join(",")).join("\n");
}

/** Short instructions for the system prompt: when and how to emit blocks. */
/**
 * Only offer interactive blocks when the message asks for something they help with.
 * The block instructions cost ~300 prompt tokens per message, and a small model given
 * them on every turn tends to add a long JSON card to simple answers (slow to generate).
 */
const INTERACTIVE_HINT =
  /\b(compare|comparison|vs\.?|versus|difference|differences|better|table|chart|graph|plot|statistics?|stats|data|percent(age)?|steps?|step[- ]by[- ]step|how (to|do|can)|guide|process|procedure|recipe|timeline|history|histor(y|ical)|events?|quiz|flash ?cards?|test me|places?|visit|itinerary|trip|tour|top \d+|list|ranking|tulna|fark|antar|kaise|tarika|tareeka|vidhi|itihas|ghumne|jagah|sawal)\b|तुलना|अंतर|फर्क|कैसे|तरीका|विधि|इतिहास|घूमने|जगह|सूची|तालिका|चार्ट|प्रश्नोत्तरी/i;

export function wantsInteractiveBlock(message: string): boolean {
  return INTERACTIVE_HINT.test(message) || interactiveKinds(message).length > 0;
}

export type GenUIKind = "steps" | "comparison" | "table" | "chart" | "timeline" | "quiz" | "places";

const KIND_HINTS: [GenUIKind, RegExp][] = [
  ["steps", /\b(steps?|step[- ]by[- ]step|how (to|do|can)|guide|process|procedure|recipe|kaise|tarika|tareeka|vidhi)\b|कैसे|तरीका|विधि/i],
  ["comparison", /\b(compare|comparison|vs\.?|versus|differences?|better|tulna|fark|antar)\b|तुलना|अंतर|फर्क/i],
  ["table", /\b(table|list|ranking|top \d+)\b|सूची|तालिका/i],
  ["chart", /\b(chart|graph|plot|statistics?|stats|data|percent(age)?)\b|चार्ट/i],
  ["timeline", /\b(timeline|history|historical|events?|itihas)\b|इतिहास/i],
  ["quiz", /\b(quiz|flash ?cards?|test me|sawal)\b|प्रश्नोत्तरी/i],
  ["places", /\b(places?|visit|itinerary|trip|tour|ghumne|jagah)\b|घूमने|जगह/i],
];

/** Which card types this message could use (empty = none). */
export function interactiveKinds(message: string): GenUIKind[] {
  return KIND_HINTS.filter(([, re]) => re.test(message)).map(([k]) => k);
}

const KIND_SCHEMA: Record<GenUIKind, string> = {
  steps: '{"type":"steps","title":"…","items":["…","…"]}',
  comparison: '{"type":"comparison","items":[{"name":"A","points":["…"],"verdict":"…"},{"name":"B","points":["…"]}]}',
  table: '{"type":"table","title":"…","columns":["A","B"],"rows":[["x",1],["y",2]]}',
  chart: '{"type":"chart","chart":"bar","title":"…","labels":["Jan","Feb"],"series":[{"name":"Sales","data":[10,12]}],"unit":"₹"}',
  timeline: '{"type":"timeline","events":[{"date":"1947","title":"…","detail":"…"}]}',
  quiz: '{"type":"quiz","cards":[{"q":"…","a":"…"}]}',
  places: '{"type":"places","items":[{"name":"…","area":"…","note":"…"}]}',
};

/**
 * Short card instructions for just the kinds this message may need: every prompt token costs
 * ~20 ms on a small GPU, and one fenced example is what small models copy correctly.
 */
export function genUIPromptFor(kinds: GenUIKind[]): string {
  const [first, ...rest] = kinds;
  if (!first) return GENUI_PROMPT;
  return [
    "If it clearly helps, answer with a short sentence and then ONE card, written exactly like this (valid JSON, no invented numbers):",
    "```sahu-ui",
    KIND_SCHEMA[first],
    "```",
    ...(rest.length ? ["Other card types: " + rest.map((k) => KIND_SCHEMA[k]).join(" ")] : []),
  ].join("\n");
}

export const GENUI_PROMPT = [
  "Interactive blocks (use ONLY when they clearly help: comparisons, numbers to chart, step lists, timelines, flashcards, place lists).",
  "Write a short sentence first, then ONE fenced block with language sahu-ui containing a single valid JSON object. No comments in JSON. Never invent data: chart only numbers you were given or are sure of.",
  'table: {"type":"table","title":"…","columns":["A","B"],"rows":[["x",1],["y",2]]}',
  'chart: {"type":"chart","chart":"bar"|"line"|"pie","title":"…","labels":["Jan","Feb"],"series":[{"name":"Sales","data":[10,12]}],"unit":"₹"}',
  'steps: {"type":"steps","title":"…","items":["…","…"]}',
  'comparison: {"type":"comparison","items":[{"name":"A","points":["…"],"verdict":"…"},{"name":"B","points":["…"]}]}',
  'timeline: {"type":"timeline","events":[{"date":"1947","title":"…","detail":"…"}]}',
  'quiz: {"type":"quiz","cards":[{"q":"…","a":"…"}]}',
  'places: {"type":"places","items":[{"name":"…","area":"…","note":"…"}]}',
].join("\n");
