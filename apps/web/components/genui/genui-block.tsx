"use client";

import { LayoutGrid } from "lucide-react";
import { parseGenUI, type GenUIBlock } from "@/lib/genui/schema";
import { CodeBlock } from "@/components/chat/code-block";
import { ComparisonView, PlacesView, QuizView, StepsView, TimelineView } from "./blocks";
import { ChartView } from "./chart";
import { TableView } from "./table";

/** Whitelisted registry: block type → component. Nothing outside this map is ever rendered. */
export function RenderBlock({ block }: { block: GenUIBlock }) {
  switch (block.type) {
    case "table":
      return <TableView block={block} />;
    case "chart":
      return <ChartView block={block} />;
    case "steps":
      return <StepsView block={block} />;
    case "comparison":
      return <ComparisonView block={block} />;
    case "timeline":
      return <TimelineView block={block} />;
    case "quiz":
      return <QuizView block={block} />;
    case "places":
      return <PlacesView block={block} />;
  }
}

/**
 * A ```sahu-ui block from the model. While the answer is still streaming the
 * JSON is incomplete, so show a small placeholder; once done, an invalid block
 * falls back to showing its raw JSON instead of breaking the message.
 */
export function GenUIBlockView({ source, streaming }: { source: string; streaming: boolean }) {
  const parsed = parseGenUI(source);
  if (parsed.ok) return <RenderBlock block={parsed.block} />;
  if (streaming) {
    return (
      <div className="genui-card flex items-center gap-2 text-sm text-muted" aria-busy="true">
        <LayoutGrid className="size-4 animate-pulse" aria-hidden /> Building…
      </div>
    );
  }
  return (
    <div>
      <p className="mb-1 text-xs text-muted">Couldn't build this interactive block. Raw data:</p>
      <CodeBlock code={source} lang="json" />
    </div>
  );
}
