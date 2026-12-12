import "server-only";
import { APP_VERSION, summarizeChecks, type HealthCheck, type HealthReport } from "@sahu/shared";
import { sql } from "drizzle-orm";
import { getDb, getSql, isEmbeddedDatabase } from "@/lib/db/client";
import { getEnv, trimUrl } from "@/lib/env";
import { searchDuckDuckGo } from "@/lib/search/duckduckgo";
import { resolveSearchProvider } from "@/lib/search/provider";
import { createChecks, describeError, runCheck, type HealthDeps } from "./checks";

const startedAt = Date.now();

async function queryPgvectorVersion(signal: AbortSignal): Promise<string | null> {
  if (isEmbeddedDatabase()) {
    // Embedded PGlite: in-process, nothing to cancel.
    const result = (await getDb().execute(sql`select extversion from pg_extension where extname = 'vector'`)) as unknown as {
      rows: { extversion: string }[];
    };
    return result.rows[0]?.extversion ?? null;
  }
  const query = getSql()<{ extversion: string }[]>`
    select extversion from pg_extension where extname = 'vector'
  `;
  // On timeout, actually cancel the query instead of leaving it running.
  signal.addEventListener("abort", () => void query.cancel(), { once: true });
  const rows = await query;
  return rows[0]?.extversion ?? null;
}

/** Real dependencies: our Postgres pool (if configured) and the global fetch (our own services only). */
function liveDeps(hasDatabase: boolean): HealthDeps {
  return {
    fetch: (...args) => fetch(...args),
    queryPgvectorVersion: hasDatabase ? queryPgvectorVersion : undefined,
  };
}

export async function buildHealthReport(opts: { deep: boolean }): Promise<HealthReport> {
  let checks: HealthCheck[];

  try {
    const env = getEnv();
    const provider = resolveSearchProvider(env.SEARCH_PROVIDER, env.SEARXNG_URL ? trimUrl(env.SEARXNG_URL) : undefined);
    const specs = createChecks(
      {
        ollamaUrl: trimUrl(env.OLLAMA_URL),
        searxngUrl: provider?.kind === "searxng" ? provider.url : undefined,
        duckduckgo:
          provider?.kind === "duckduckgo"
            ? { search: async (signal) => (await searchDuckDuckGo("India", { limit: 5, signal, region: env.SEARCH_REGION })).length }
            : undefined,
        chatModel: env.OLLAMA_CHAT_MODEL,
        embedModel: env.OLLAMA_EMBED_MODEL,
        whisperUrl: env.WHISPER_URL ? trimUrl(env.WHISPER_URL) : undefined,
        piperUrl: env.PIPER_URL ? trimUrl(env.PIPER_URL) : undefined,
        piperVoices: { en: env.PIPER_VOICE_EN || undefined, hi: env.PIPER_VOICE_HI || undefined },
      },
      liveDeps(Boolean(env.DATABASE_URL)),
      opts,
    );
    checks = await Promise.all(specs.map((s) => runCheck(s, env.HEALTH_TIMEOUT_MS)));
  } catch (err) {
    // Only reachable if config itself is broken (bad/missing env).
    checks = [{ name: "config", status: "fail", latencyMs: 0, detail: describeError(err) }];
  }

  return {
    status: summarizeChecks(checks),
    service: "sahu-ai-web",
    version: APP_VERSION,
    uptimeSec: Math.round((Date.now() - startedAt) / 1000),
    timestamp: new Date().toISOString(),
    deep: opts.deep,
    checks,
  };
}
