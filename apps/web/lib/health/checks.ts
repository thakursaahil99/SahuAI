import type { CheckStatus, HealthCheck } from "@sahu/shared";

/**
 * Pure health-check logic. No env, no globals: everything it touches comes
 * in through `HealthDeps`, so tests can fake Postgres, Ollama and SearXNG.
 */

export interface CheckResult {
  status: CheckStatus;
  detail?: string;
}

export type CheckFn = (signal: AbortSignal) => Promise<CheckResult>;

export interface CheckSpec {
  name: string;
  run: CheckFn;
  /** Overrides the default per-check timeout (deep checks are slower). */
  timeoutMs?: number;
}

export interface HealthConfig {
  ollamaUrl: string;
  /** Undefined = SearXNG not configured yet (before Phase 3) → its checks are skipped. */
  searxngUrl?: string;
  /** SEARCH_PROVIDER=duckduckgo: no SearXNG needed; the deep check runs one real search. */
  duckduckgo?: { search: (signal: AbortSignal) => Promise<number> };
  chatModel: string;
  embedModel: string;
  /** Phase 7. Undefined = voice typing off → check skipped. */
  whisperUrl?: string;
  /** Phase 7. Undefined = read-aloud off → check skipped. */
  piperUrl?: string;
  /** Piper voices the app will ask for (English first; Hindi only if configured). */
  piperVoices?: { en?: string; hi?: string };
}

export interface HealthDeps {
  fetch: typeof fetch;
  /**
   * Returns the installed pgvector version, or null if the extension is missing.
   * Undefined = no DATABASE_URL configured yet (before Phase 2) → check is skipped.
   */
  queryPgvectorVersion?: (signal: AbortSignal) => Promise<string | null>;
}

const skipped =
  (detail: string): CheckFn =>
  async () => ({ status: "skip", detail });

// ───────────────────────── runner ─────────────────────────

/**
 * Runs one check with a hard timeout. Never throws: any error or timeout
 * becomes a `fail` result so one broken service can't break /api/health.
 */
export async function runCheck(spec: CheckSpec, defaultTimeoutMs: number): Promise<HealthCheck> {
  const timeoutMs = spec.timeoutMs ?? defaultTimeoutMs;
  const controller = new AbortController();
  const start = performance.now();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const timedOut = new Promise<CheckResult>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve({ status: "fail", detail: `Timeout (${timeoutMs}ms) — the service isn't responding` });
    }, timeoutMs);
  });

  let result: CheckResult;
  try {
    result = await Promise.race([spec.run(controller.signal), timedOut]);
  } catch (err) {
    result = { status: "fail", detail: describeError(err) };
  } finally {
    clearTimeout(timer);
  }

  return { name: spec.name, ...result, latencyMs: Math.round(performance.now() - start) };
}

/** Turns fetch/pg errors into a short, secret-free message. */
export function describeError(err: unknown): string {
  if (err instanceof Error) {
    const code = (err.cause as { code?: unknown } | undefined)?.code ?? (err as { code?: unknown }).code;
    if (code === "ECONNREFUSED") return "Couldn't connect (ECONNREFUSED) — is the service running?";
    if (code === "ENOTFOUND" || code === "EAI_AGAIN") return "Host not found (DNS) — check the URL";
    if (typeof code === "string") return `Error: ${code}`;
    return err.message.slice(0, 200);
  }
  return "Unknown error";
}

// ───────────────────────── helpers ─────────────────────────

/** Ollama lists models as "name:tag"; a bare name means ":latest". */
export function normalizeModelName(name: string): string {
  const n = name.trim().toLowerCase();
  return n.includes(":") ? n : `${n}:latest`;
}

interface OllamaModelEntry {
  name?: string;
  model?: string;
}

export function listHasModel(models: readonly OllamaModelEntry[], wanted: string): boolean {
  const target = normalizeModelName(wanted);
  return models.some((m) => [m.name, m.model].some((n) => n !== undefined && normalizeModelName(n) === target));
}

async function getJson<T>(f: typeof fetch, url: string, signal: AbortSignal): Promise<T> {
  const res = await f(url, { signal, headers: { accept: "application/json" }, cache: "no-store" });
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${new URL(url).pathname}`);
  return (await res.json()) as T;
}

// ───────────────────────── checks ─────────────────────────

export function createChecks(cfg: HealthConfig, deps: HealthDeps, opts: { deep: boolean }): CheckSpec[] {
  const { fetch: f, queryPgvectorVersion } = deps;
  const { searxngUrl } = cfg;

  // /api/tags is needed by two checks; fetch it once per report.
  let tagsPromise: Promise<OllamaModelEntry[]> | undefined;
  const installedModels = (signal: AbortSignal) =>
    (tagsPromise ??= getJson<{ models?: OllamaModelEntry[] }>(f, `${cfg.ollamaUrl}/api/tags`, signal).then(
      (b) => b.models ?? [],
    ));

  const modelInstalled =
    (model: string): CheckFn =>
    async (signal) => {
      const models = await installedModels(signal);
      return listHasModel(models, model)
        ? { status: "ok", detail: `${model} installed` }
        : {
            status: "fail",
            detail: /^sahu[-:]/i.test(model)
              ? `${model} is not installed — it's our own fine-tuned model and can't be pulled: run 'node training/scripts/import-to-ollama.mjs --gguf <file>' (see training/README.md)`
              : `${model} is not installed — run 'ollama pull ${model}' (Docker: 'pnpm stack:logs ollama-pull')`,
          };
    };

  const checks: CheckSpec[] = [
    {
      name: "database",
      run: queryPgvectorVersion
        ? async (signal) => {
            const version = await queryPgvectorVersion(signal);
            return version
              ? { status: "ok", detail: `PostgreSQL OK · pgvector ${version}` }
              : { status: "fail", detail: "Postgres is running but the pgvector extension is missing" };
          }
        : skipped("DATABASE_URL not set — required from Phase 2 (login + chats)"),
    },
    {
      name: "ollama",
      run: async (signal) => {
        const body = await getJson<{ version?: string }>(f, `${cfg.ollamaUrl}/api/version`, signal);
        return { status: "ok", detail: `Ollama ${body.version ?? "(version unknown)"}` };
      },
    },
    { name: "chat_model", run: modelInstalled(cfg.chatModel) },
    { name: "embed_model", run: modelInstalled(cfg.embedModel) },
    {
      name: "chat_model_loaded",
      run: async (signal) => {
        const body = await getJson<{ models?: OllamaModelEntry[] }>(f, `${cfg.ollamaUrl}/api/ps`, signal);
        return listHasModel(body.models ?? [], cfg.chatModel)
          ? { status: "ok", detail: `${cfg.chatModel} is loaded in RAM` }
          : { status: "warn", detail: "Model isn't in RAM yet — the first message will be a bit slow" };
      },
    },
    {
      name: "searxng",
      run: searxngUrl
        ? async (signal) => {
            const res = await f(`${searxngUrl}/healthz`, { signal, cache: "no-store" });
            if (!res.ok) return { status: "fail", detail: `SearXNG /healthz → HTTP ${res.status}` };
            return { status: "ok", detail: "SearXNG up" };
          }
        : cfg.duckduckgo
          ? skipped("Not needed — web search uses DuckDuckGo (SEARCH_PROVIDER=duckduckgo)")
          : skipped("SEARXNG_URL not set — web search is off (or set SEARCH_PROVIDER=duckduckgo)"),
    },
    {
      name: "whisper",
      run: cfg.whisperUrl
        ? async (signal) => {
            const res = await f(`${cfg.whisperUrl}/health`, { signal, cache: "no-store" });
            // 503 = still loading the model.
            if (res.status === 503) return { status: "warn", detail: "whisper.cpp is still loading its model" };
            if (!res.ok) return { status: "fail", detail: `whisper.cpp /health → HTTP ${res.status}` };
            return { status: "ok", detail: "whisper.cpp up (voice typing)" };
          }
        : skipped("WHISPER_URL not set — voice typing (Phase 7) is off"),
    },
    {
      name: "piper",
      run: cfg.piperUrl
        ? async (signal) => {
            const body = await getJson<{ voices?: { name: string }[] }>(f, `${cfg.piperUrl}/voices`, signal);
            const have = new Set((body.voices ?? []).map((v) => v.name));
            const { en, hi } = cfg.piperVoices ?? {};
            const missing = [en, hi].filter((v): v is string => !!v && !have.has(v));
            if (missing.length) return { status: "fail", detail: `Piper voice not installed: ${missing.join(", ")}` };
            if (!en) return { status: "warn", detail: "PIPER_VOICE_EN is empty — English answers can't be read aloud" };
            return {
              status: "ok",
              detail: hi ? `Piper up · ${en} + ${hi}` : `Piper up · ${en} · no Hindi voice (Hindi answers can't be read aloud)`,
            };
          }
        : skipped("PIPER_URL not set — read-aloud (Phase 7) is off"),
    },
  ];

  if (opts.deep && searxngUrl) {
    checks.push({
      name: "searxng_json_search",
      // A real search fans out to upstream engines, so allow more time.
      timeoutMs: 12_000,
      run: async (signal) => {
        const url = `${searxngUrl}/search?q=${encodeURIComponent("India")}&format=json`;
        const res = await f(url, { signal, headers: { accept: "application/json" }, cache: "no-store" });
        if (res.status === 403) {
          return { status: "fail", detail: "JSON format is disabled — add json to search.formats in settings.yml" };
        }
        if (!res.ok) return { status: "fail", detail: `SearXNG search → HTTP ${res.status}` };
        const body = (await res.json()) as { results?: unknown[] };
        const n = body.results?.length ?? 0;
        return n > 0
          ? { status: "ok", detail: `JSON search OK · ${n} results` }
          : { status: "warn", detail: "JSON search ran but returned 0 results — upstream engines may be blocking us" };
      },
    });
  }

  if (opts.deep && !searxngUrl && cfg.duckduckgo) {
    const ddg = cfg.duckduckgo;
    checks.push({
      name: "duckduckgo_search",
      timeoutMs: 12_000,
      run: async (signal) => {
        const n = await ddg.search(signal);
        return n > 0
          ? { status: "ok", detail: `DuckDuckGo search OK · ${n} results` }
          : { status: "warn", detail: "DuckDuckGo returned 0 results — its page layout may have changed" };
      },
    });
  }

  return checks;
}
