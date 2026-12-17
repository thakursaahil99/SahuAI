/**
 * Model registry (build prompt §14.1): models are config, not code.
 *
 * Upgrading to a newer open model = add one entry here (or just set its Ollama tag in
 * .env / /admin — unknown tags work with safe defaults), run the eval, flip the default.
 * Feature code asks the registry what a model can do instead of hard-coding names.
 *
 * Every entry must allow commercial use (build prompt §1.4) — note the license.
 */

export type Capability = "chat" | "tools" | "vision" | "thinking" | "embedding";
/** fast = small, for easy messages and helper calls · balanced = default · strong = hard questions. */
export type SpeedTier = "fast" | "balanced" | "strong";

export interface ModelEntry {
  /** Stable id used in config and logs. */
  id: string;
  /** Ollama tag (what `ollama pull` / `ollama list` shows). */
  ollamaTag: string;
  label: string;
  /** Native context window (tokens). The app still caps it with OLLAMA_NUM_CTX. */
  contextLength: number;
  capabilities: Capability[];
  speedTier: SpeedTier;
  /** Download size, for the admin page. */
  sizeGb?: number;
  license: string;
  /** Short note shown in /admin. */
  note?: string;
}

export const MODEL_REGISTRY: readonly ModelEntry[] = [
  {
    id: "qwen3-4b",
    ollamaTag: "qwen3:4b",
    label: "Qwen3 4B (Thinking)",
    contextLength: 262_144,
    capabilities: ["chat", "tools", "thinking"],
    speedTier: "balanced",
    sizeGb: 2.5,
    license: "Apache-2.0",
    note: "Reasons before every answer: good quality, slower on small GPUs.",
  },
  {
    id: "qwen3-4b-instruct",
    ollamaTag: "qwen3:4b-instruct",
    label: "Qwen3 4B Instruct",
    contextLength: 262_144,
    capabilities: ["chat", "tools"],
    speedTier: "balanced",
    sizeGb: 2.5,
    license: "Apache-2.0",
    note: "Answers directly (no thinking step): much faster first word.",
  },
  {
    id: "qwen3-1.7b",
    ollamaTag: "qwen3:1.7b",
    label: "Qwen3 1.7B",
    contextLength: 40_960,
    capabilities: ["chat", "tools", "thinking"],
    speedTier: "fast",
    sizeGb: 1.4,
    license: "Apache-2.0",
    note: "Good fast model for greetings, titles and the search check.",
  },
  {
    id: "qwen3-0.6b",
    ollamaTag: "qwen3:0.6b",
    label: "Qwen3 0.6B",
    contextLength: 40_960,
    capabilities: ["chat", "tools", "thinking"],
    speedTier: "fast",
    sizeGb: 0.5,
    license: "Apache-2.0",
    note: "Tiny: helper calls only.",
  },
  {
    id: "qwen3-8b",
    ollamaTag: "qwen3:8b",
    label: "Qwen3 8B",
    contextLength: 40_960,
    capabilities: ["chat", "tools", "thinking"],
    speedTier: "strong",
    sizeGb: 5.2,
    license: "Apache-2.0",
    note: "Needs 16 GB RAM or an 8 GB GPU.",
  },
  {
    id: "sahu-1",
    ollamaTag: "sahu-1",
    label: "sahu-1 (our fine-tune)",
    contextLength: 40_960,
    capabilities: ["chat", "thinking"],
    speedTier: "balanced",
    license: "Apache-2.0 (base: Qwen3)",
    note: "Built with the Phase 5 Colab notebook + `pnpm training:import`.",
  },
  {
    id: "qwen3-vl-2b",
    ollamaTag: "qwen3-vl:2b",
    label: "Qwen3-VL 2B (vision)",
    contextLength: 32_768,
    capabilities: ["chat", "vision"],
    speedTier: "fast",
    license: "Apache-2.0",
    note: "Reads photos, bills and screenshots (Phase 14).",
  },
  {
    id: "qwen3-vl-4b",
    ollamaTag: "qwen3-vl:4b",
    label: "Qwen3-VL 4B (vision)",
    contextLength: 32_768,
    capabilities: ["chat", "vision"],
    speedTier: "balanced",
    license: "Apache-2.0",
    note: "Better vision, needs more memory (Phase 14).",
  },
  {
    id: "nomic-embed-text",
    ollamaTag: "nomic-embed-text",
    label: "Nomic Embed Text (search index)",
    contextLength: 8192,
    capabilities: ["embedding"],
    speedTier: "fast",
    sizeGb: 0.3,
    license: "Apache-2.0",
    note: "Turns text into vectors for document search and memory — not a chat model.",
  },
];

/** "qwen3:4b" and "qwen3:4b:latest"-style variants compare equal; a bare name means ":latest". */
export function normalizeTag(tag: string): string {
  const t = tag.trim().toLowerCase();
  if (t.endsWith(":latest")) return t.slice(0, -":latest".length);
  return t;
}

export function sameModel(a: string, b: string): boolean {
  return normalizeTag(a) === normalizeTag(b);
}

/**
 * The registry entry for an Ollama tag. Unknown tags still work: they get a
 * conservative entry (chat only), so any model can be used via config alone.
 */
export function describeModel(tag: string): ModelEntry {
  const known = MODEL_REGISTRY.find((m) => sameModel(m.ollamaTag, tag));
  if (known) return known;
  // Our own fine-tunes are named sahu-*; anything else is unknown to us.
  const isSahu = /^sahu[-:]/i.test(tag);
  return {
    id: normalizeTag(tag),
    ollamaTag: tag,
    label: tag,
    contextLength: 8192,
    capabilities: isSahu ? ["chat", "thinking"] : /embed/i.test(tag) ? ["embedding"] : ["chat"],
    speedTier: "balanced",
    license: "unknown — check before commercial use",
  };
}

export function hasCapability(tag: string, capability: Capability): boolean {
  return describeModel(tag).capabilities.includes(capability);
}

/** Context to request from Ollama: never more than the model supports. */
export function effectiveContext(tag: string, configured: number): number {
  return Math.min(configured, describeModel(tag).contextLength);
}
