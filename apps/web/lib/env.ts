import "server-only";
import { z } from "zod";

/**
 * Server-side environment, validated once and cached.
 *
 * Read lazily (via getEnv) rather than at import time, so `next build` can
 * import route modules without needing a live .env.
 */
/** `FOO=` (empty) in .env means "not configured", same as leaving it out. */
const emptyAsUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);

const envSchema = z.object({
  /** Optional until Phase 2 (auth + chats). Without it the database check is skipped. */
  DATABASE_URL: z.preprocess(emptyAsUndefined, z.string().min(1).optional()),
  OLLAMA_URL: z.url().default("http://localhost:11434"),
  OLLAMA_CHAT_MODEL: z.string().min(1).default("qwen3:4b"),
  /**
   * Optional small model for easy messages, titles and the search check (Phase 11 router),
   * e.g. qwen3:1.7b. Empty = the main model does everything.
   * (OLLAMA_CHAT_MODEL_LITE is different: the main model of the Docker cpu-lite profile.)
   */
  OLLAMA_FAST_MODEL: z.preprocess(emptyAsUndefined, z.string().min(1).optional()),
  /**
   * 🧠 Model for "Deep think" when the main model can't think (e.g. main = qwen3:4b-instruct for speed,
   * deep = qwen3:4b). Empty = Deep think uses the main model.
   */
  OLLAMA_DEEP_MODEL: z.preprocess(emptyAsUndefined, z.string().min(1).optional()),
  /** 📷 Vision model for photo questions (Phase 14). Empty = the first installed model that can see. */
  OLLAMA_VISION_MODEL: z.preprocess(emptyAsUndefined, z.string().min(1).optional()),
  /** 🎨 Image service (infra/image-gen, GPU machine). Empty = image generation hidden. */
  IMAGE_GEN_URL: z.preprocess(emptyAsUndefined, z.url().optional()),
  IMAGE_GEN_TOKEN: z.preprocess(emptyAsUndefined, z.string().min(1).optional()),
  IMAGES_PER_DAY: z.coerce.number().int().min(1).max(500).default(20),
  /** 🔌 MCP servers file (Phase 17): {"mcpServers": {...}}, path relative to apps/web. Empty = none from a file. */
  MCP_CONFIG: z.preprocess(emptyAsUndefined, z.string().min(1).optional()),
  /** 🛡️ Guardrails (Phase 18): rule checks + prompt-injection filter; optional safety model in Ollama (runs on the CPU). */
  GUARDRAILS: z.preprocess(emptyAsUndefined, z.enum(["on", "off"]).default("on")),
  GUARD_MODEL: z.preprocess(emptyAsUndefined, z.string().min(1).optional()),
  /** 🤖 Agent mode (Phase 12): max tool steps per answer, total tool budget, tool calls per user per day (admins: no cap). */
  AGENT_MAX_STEPS: z.coerce.number().int().min(1).max(20).default(8),
  // Build prompt says 90 s; one thinking model call alone takes 30–150 s on a 4 GB GPU, so 180 s.
  AGENT_BUDGET_SECONDS: z.coerce.number().int().min(10).max(900).default(180),
  AGENT_TOOL_CALLS_PER_DAY: z.coerce.number().int().min(1).max(10_000).default(150),
  /** 📚 Deep Research (Phase 13): sub-questions per report, reports per user per day. */
  RESEARCH_MAX_QUESTIONS: z.coerce.number().int().min(1).max(8).default(4),
  RESEARCH_PER_DAY: z.coerce.number().int().min(1).max(200).default(10),
  /** Web Push contact (VAPID "subject"): a mailto: or https: URL push services can reach you at. */
  PUSH_SUBJECT: z.string().regex(/^(mailto:|https:\/\/)/).default("mailto:admin@sahu-ai.invalid"),
  /** 🐍 run_python (Pyodide sandbox): on/off, run time per call, memory before it's killed. */
  AGENT_PYTHON: z.enum(["on", "off"]).default("on"),
  PYTHON_TIMEOUT_SECONDS: z.coerce.number().int().min(1).max(120).default(10),
  // Build prompt says 256 MB; Pyodide + pandas + matplotlib alone need ~300–400 MB.
  PYTHON_MEMORY_MB: z.coerce.number().int().min(256).max(4096).default(1024),
  OLLAMA_EMBED_MODEL: z.string().min(1).default("nomic-embed-text"),
  /** Keep the (small) embedding model on the CPU so a small GPU's memory goes to the chat model. */
  OLLAMA_EMBED_ON_CPU: z.preprocess(emptyAsUndefined, z.enum(["true", "false"]).default("true")).transform((v) => v === "true"),
  /** Optional until Phase 3 (web search). Without it the SearXNG checks are skipped. */
  SEARXNG_URL: z.preprocess(emptyAsUndefined, z.url().optional()),
  /** auto = SearXNG if SEARXNG_URL is set, else off · duckduckgo = no-Docker search (see lib/search/provider.ts). */
  SEARCH_PROVIDER: z.preprocess(emptyAsUndefined, z.enum(["auto", "searxng", "duckduckgo", "off"]).default("auto")),
  /** DuckDuckGo region, e.g. in-en, wt-wt (no region). */
  SEARCH_REGION: z.preprocess(emptyAsUndefined, z.string().min(2).max(10).default("in-en")),
  /** Per-check timeout for /api/health. */
  HEALTH_TIMEOUT_MS: z.coerce.number().int().positive().default(3000),

  /** Context window per request (build prompt §7). */
  OLLAMA_NUM_CTX: z.coerce.number().int().min(2048).default(8192),
  /** "-1" = keep model in RAM forever; or a duration like "30m". */
  OLLAMA_KEEP_ALIVE: z
    .string()
    .default("-1")
    .transform((v) => (/^-?\d+$/.test(v) ? Number(v) : v)),
  /** Generations running at once on this server; the rest wait in the queue. */
  LLM_MAX_CONCURRENT: z.coerce.number().int().min(1).default(1),
  /** Requests allowed to wait in the queue before we say "server busy". */
  LLM_MAX_QUEUE: z.coerce.number().int().min(0).default(20),
  /** Timezone for "Today's date" in the system prompt and the daily quota reset. */
  APP_TIMEZONE: z.string().default("Asia/Kolkata"),

  // ── Phase 2: auth + limits ──
  /** Signs access tokens (JWT, HS256). At least 32 random characters: `openssl rand -hex 32`. */
  AUTH_SECRET: z.preprocess(
    emptyAsUndefined,
    z
      .string()
      .min(32, "AUTH_SECRET must be at least 32 characters (openssl rand -hex 32)")
      // The .env.example placeholder is public: accepting it would let anyone forge logins.
      .refine((s) => !s.startsWith("change-me"), "AUTH_SECRET is still the .env.example placeholder — generate one with openssl rand -hex 32")
      .optional(),
  ),
  /** open = anyone can sign up; invite = invite code required; closed = no new accounts. First user is always allowed (becomes admin). */
  SIGNUP_MODE: z.enum(["open", "invite", "closed"]).default("open"),
  /** Messages per user per day (admins are exempt). */
  CHAT_DAILY_LIMIT: z.coerce.number().int().min(1).default(60),
  /** Generations one user may run at the same time (§7). */
  CHAT_MAX_CONCURRENT_PER_USER: z.coerce.number().int().min(1).default(2),
  // ── Phase 3: web search ──
  /** SearXNG results to consider / pages to actually open / passages given to the model (§4.2: 8 / 4 / 6). */
  SEARCH_RESULTS: z.coerce.number().int().min(1).max(20).default(8),
  SEARCH_PAGES: z.coerce.number().int().min(0).max(8).default(4),
  SEARCH_PASSAGES: z.coerce.number().int().min(1).max(12).default(6),
  /** Per-page fetch timeout (§4.2: 5s). */
  SEARCH_PAGE_TIMEOUT_MS: z.coerce.number().int().min(1000).max(20_000).default(5000),
  /** Our own honest crawler identity (robots.txt token: "sahuai"). */
  SEARCH_USER_AGENT: z.string().min(1).default("Mozilla/5.0 (compatible; SahuAI-Bot/0.3; self-hosted assistant; +robots.txt token: sahuai)"),

  // ── Phase 4: documents + RAG ──
  /** Where uploaded files are kept (outside the web root, never served directly). */
  UPLOAD_DIR: z.string().min(1).default("./data/uploads"),
  /** Passages retrieved per message (§4.3: top-k 6). */
  RAG_TOP_K: z.coerce.number().int().min(1).max(12).default(6),
  /** Max prompt tokens spent on document passages (CPU prefill is slow; raise on GPU). */
  RAG_CONTEXT_TOKENS: z.coerce.number().int().min(500).max(6000).default(3000),
  /** Documents one user may keep. */
  DOCS_MAX_PER_USER: z.coerce.number().int().min(1).default(100),

  // ── Phase 7: voice (each part is off until its URL is set) ──
  /** Our whisper.cpp server (speech-to-text). Empty = no 🎤 button. */
  WHISPER_URL: z.preprocess(emptyAsUndefined, z.url().optional()),
  /** Our Piper wrapper (infra/piper, text-to-speech). Empty = no 🔊 button. */
  PIPER_URL: z.preprocess(emptyAsUndefined, z.url().optional()),
  /** Piper voice for English / Latin-script text (public domain: en_US-ljspeech-medium). */
  PIPER_VOICE_EN: z.string().trim().default("en_US-ljspeech-medium"),
  /** Piper voice for Hindi (Devanagari). Empty = none installed (see LICENSES.md: no permissive Hindi Piper voice exists). */
  PIPER_VOICE_HI: z.string().trim().default(""),

  /** Header carrying the real client IP (for login rate limits). Cloudflare Tunnel: cf-connecting-ip. */
  TRUSTED_IP_HEADER: z.string().trim().toLowerCase().default("x-forwarded-for"),
  /** Set by infra/scripts/start-local.mjs when the permanent Vercel address is used (vercel-proxy.mjs). */
  PROXY_SECRET: z.preprocess(emptyAsUndefined, z.string().min(32).optional()),
  /** Per-IP auth limits (shared mobile/college IPs need room). Per-account login limit stays 10 / 15 min. */
  LOGIN_FAILS_PER_IP: z.coerce.number().int().min(3).max(1000).default(20),
  SIGNUPS_PER_IP_PER_HOUR: z.coerce.number().int().min(1).max(10_000).default(30),
});

export type ServerEnv = z.infer<typeof envSchema>;

let cached: ServerEnv | undefined;

export function getEnv(): ServerEnv {
  if (cached) return cached;
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid server environment — ${issues}`);
  }
  cached = parsed.data;
  return cached;
}

/** Strip trailing slashes so `${base}/api/tags` never becomes `//api/tags`. */
export function trimUrl(url: string): string {
  return url.replace(/\/+$/, "");
}
