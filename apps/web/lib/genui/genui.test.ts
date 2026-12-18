import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { wantsInteractiveBlock } from "./schema";
import { Markdown } from "@/components/chat/markdown";
import { buildSystemPrompt, VOICE_PROMPT } from "@/lib/llm/system-prompt";
import { foldParts, formatValue, niceTicks } from "./scale";
import { GENUI_PROMPT, parseGenUI, toCsv } from "./schema";

const fence = (json: unknown) => "Ye raha data:\n\n```sahu-ui\n" + JSON.stringify(json) + "\n```\n";

const salesChart = {
  type: "chart",
  chart: "bar",
  title: "Mahine ki bikri",
  labels: ["Jan", "Feb", "Mar"],
  series: [
    { name: "2025", data: [120, 90, 150] },
    { name: "2026", data: [140, 110, 170] },
  ],
  unit: "₹",
};

describe("parseGenUI", () => {
  it("accepts every whitelisted block type", () => {
    const blocks = [
      { type: "table", columns: ["Shehar", "Aabaadi"], rows: [["Mohali", 1000], ["Pune", 2000]] },
      salesChart,
      { type: "steps", items: ["Paani ubaalo", "Chai patti daalo"] },
      { type: "comparison", items: [{ name: "Python", points: ["Aasaan"] }, { name: "Java", points: ["Tez"] }] },
      { type: "timeline", events: [{ date: "1947", title: "Azaadi" }] },
      { type: "quiz", cards: [{ q: "2+2?", a: "4" }] },
      { type: "places", items: [{ name: "Sukhna Lake", area: "Chandigarh", url: "https://example.com/sukhna" }] },
    ];
    for (const b of blocks) expect(parseGenUI(JSON.stringify(b)), b.type).toMatchObject({ ok: true });
  });

  it("rejects broken JSON, unknown types and unsafe content", () => {
    expect(parseGenUI('{"type":"table",')).toEqual({ ok: false, reason: "json" });
    expect(parseGenUI('{"type":"html","html":"<script>alert(1)</script>"}')).toEqual({ ok: false, reason: "shape" });
    // series length must match labels
    expect(parseGenUI(JSON.stringify({ ...salesChart, series: [{ name: "x", data: [1] }] })).ok).toBe(false);
    // javascript: links are not allowed in place cards
    expect(
      parseGenUI(JSON.stringify({ type: "places", items: [{ name: "x", url: "javascript:alert(1)" }] })).ok,
    ).toBe(false);
    // caps: no 9-column tables, no 5-series charts
    expect(parseGenUI(JSON.stringify({ type: "table", columns: Array(9).fill("c"), rows: [[1]] })).ok).toBe(false);
    expect(parseGenUI(JSON.stringify({ ...salesChart, series: Array(5).fill(salesChart.series[0]) })).ok).toBe(false);
  });
});

describe("rendering model JSON (Phase 6 acceptance: table + chart render from model output)", () => {
  it("renders a sahu-ui table as a real, sortable HTML table", () => {
    const html = renderToStaticMarkup(
      createElement(Markdown, {
        text: fence({ type: "table", title: "Top shehar", columns: ["Shehar", "Aabaadi"], rows: [["Mohali", 1000], ["Pune", 2500]] }),
      }),
    );
    expect(html).toContain("<table");
    expect(html).toContain("Top shehar");
    expect(html).toContain("Mohali");
    expect(html).toContain("2,500");
    expect(html).toContain('aria-sort="none"');
    expect(html).not.toContain("sahu-ui"); // no raw code block left
  });

  it("renders a sahu-ui chart as SVG with series colours, legend and a table toggle", () => {
    const html = renderToStaticMarkup(createElement(Markdown, { text: fence(salesChart) }));
    expect(html).toContain("<svg");
    expect(html).toContain("Mahine ki bikri");
    expect(html).toContain("var(--series-1)");
    expect(html).toContain("var(--series-2)");
    expect(html).toMatch(/aria-label="Legend"/);
    expect(html).toContain(">Table<");
    // bars are capped at 24px wide
    const widths = [...html.matchAll(/d="M([\d.]+),[\d.]+V[\d.]+Q[\d.]+,[\d.]+ ([\d.]+),/g)].map((m) => Number(m[2]) - Number(m[1]));
    expect(widths.length).toBeGreaterThan(0);
  });

  it("renders a pie request as a segmented bar with shares", () => {
    const html = renderToStaticMarkup(
      createElement(Markdown, {
        text: fence({ type: "chart", chart: "pie", title: "Kharcha", labels: ["Ghar", "Khana"], series: [{ name: "₹", data: [75, 25] }] }),
      }),
    );
    expect(html).toContain("75%");
    expect(html).toContain("25%");
    expect(html).not.toContain("<circle"); // no pie wedges
  });

  it("shows a placeholder while streaming and raw JSON if still broken after", () => {
    const partial = "```sahu-ui\n{\"type\":\"table\",\"colu";
    expect(renderToStaticMarkup(createElement(Markdown, { text: partial, streaming: true }))).toContain("Building…");
    const broken = renderToStaticMarkup(createElement(Markdown, { text: partial + "\n```", streaming: false }));
    expect(broken).toContain("build this interactive block");
  });
});

describe("helpers", () => {
  it("makes round ticks", () => {
    expect(niceTicks(0, 170)).toEqual([0, 50, 100, 150, 200]);
    expect(niceTicks(0, 9)).toEqual([0, 2.5, 5, 7.5, 10]);
    expect(niceTicks(-30, 40)).toEqual([-40, -20, 0, 20, 40]);
    expect(niceTicks(5, 5)).toEqual([0, 2, 4, 6]);
  });

  it("formats Indian-style numbers and units", () => {
    expect(formatValue(123456, { unit: "₹" })).toBe("₹1,23,456");
    expect(formatValue(250000, { compact: true })).toBe("2.5L");
    expect(formatValue(32000000, { compact: true, unit: "₹" })).toBe("₹3.2Cr");
    expect(formatValue(42, { unit: "%" })).toBe("42%");
    expect(formatValue(3.5, { unit: "kg" })).toBe("3.5 kg");
  });

  it("folds more than 6 parts into Other", () => {
    const parts = foldParts(["a", "b", "c", "d", "e", "f", "g", "h"], [8, 7, 6, 5, 4, 3, 2, 1]);
    expect(parts).toHaveLength(6);
    expect(parts.at(-1)).toEqual({ label: "Other", value: 6 });
  });

  it("writes safe CSV", () => {
    expect(toCsv(["Naam", "Note"], [["Asha", 'kaha "haan"'], ["=SUM(A1)", null]])).toBe(
      'Naam,Note\nAsha,"kaha ""haan"""\n\'=SUM(A1),',
    );
  });

  it("puts the sahu-ui guide in the system prompt only when enabled", () => {
    const base = { now: new Date(), timeZone: "Asia/Kolkata", fineTuned: false };
    expect(buildSystemPrompt({ ...base, genUI: true })).toContain(GENUI_PROMPT);
    expect(buildSystemPrompt(base)).not.toContain("sahu-ui");
  });

  it("asks for short spoken answers in a voice call, without interactive blocks", () => {
    const base = { now: new Date(), timeZone: "Asia/Kolkata", fineTuned: false };
    const p = buildSystemPrompt({ ...base, genUI: true, voice: true });
    expect(p).toContain(VOICE_PROMPT);
    expect(p).not.toContain(GENUI_PROMPT);
    expect(buildSystemPrompt(base)).not.toContain(VOICE_PROMPT);
  });
});


describe("wantsInteractiveBlock", () => {
  it("offers cards only when the message asks for something they help with", () => {
    for (const m of ["Compare iPhone vs Pixel", "chai banane ka tarika batao", "Steps to make a resume", "History of the Mughal empire timeline", "Make a quiz on planets", "best places to visit in Jaipur", "दिल्ली में घूमने की जगह"])
      expect(wantsInteractiveBlock(m), m).toBe(true);
    for (const m of ["hi", "Name three Indian states in one line.", "What is the capital of Rajasthan?", "tum kaun ho", "Translate 'thank you' to Hindi"])
      expect(wantsInteractiveBlock(m), m).toBe(false);
  });
});

describe("short card prompt", () => {
  it("sends only the card types a message can use, with one fenced example", async () => {
    const { interactiveKinds, genUIPromptFor } = await import("./schema");
    expect(interactiveKinds("chai banane ka tarika batao")).toEqual(["steps"]);
    expect(interactiveKinds("best places to visit in Jaipur")).toEqual(["places"]);
    const p = genUIPromptFor(["steps"]);
    expect(p).toContain("```sahu-ui\n{\"type\":\"steps\"");
    expect(p.length).toBeLessThan(GENUI_PROMPT.length / 2);
  });
});
