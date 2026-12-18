import "server-only";
import { getEnv, trimUrl } from "@/lib/env";
import { createOllamaProvider } from "./ollama";
import type { Db } from "@/lib/db/types";
import { computeFeatures, getServerCapabilities, type ServerCapabilities } from "./capabilities";
import { getModelOverrides, resolveModelChoice } from "./model-settings";
import { GenerationQueue } from "./queue";
import type { ModelChoice } from "./router";
import { slowFetch } from "./slow-fetch";
import type { LLMProvider } from "./types";

/**
 * Process-wide singletons. Stored on globalThis so Next.js dev hot-reload
 * doesn't create a second queue (which would double the allowed concurrency).
 */
const g = globalThis as unknown as { __sahuLLM?: LLMProvider; __sahuQueue?: GenerationQueue };

function createProvider(): LLMProvider {
  const env = getEnv();
  return createOllamaProvider({
    baseUrl: trimUrl(env.OLLAMA_URL),
    numCtx: env.OLLAMA_NUM_CTX,
    keepAlive: env.OLLAMA_KEEP_ALIVE,
    fetch: slowFetch,
  });
}

export function getLLMProvider(): LLMProvider {
  // The provider is stateless and cheap; in dev, rebuild it so code edits apply without a restart.
  if (process.env.NODE_ENV !== "production") return createProvider();
  return (g.__sahuLLM ??= createProvider());
}

export function getGenerationQueue(): GenerationQueue {
  if (!g.__sahuQueue) {
    const env = getEnv();
    g.__sahuQueue = new GenerationQueue(env.LLM_MAX_CONCURRENT, env.LLM_MAX_QUEUE);
  }
  return g.__sahuQueue;
}

/**
 * The models to use right now (env + /admin overrides, only installed ones) and what this
 * server can do. Cheap to call per request: hardware + installed models are cached for 60 s.
 */
export async function getModelSetup(db: Db): Promise<{ choice: ModelChoice; capabilities: ServerCapabilities }> {
  const env = getEnv();
  const cfg = {
    ollamaUrl: trimUrl(env.OLLAMA_URL),
    mainModel: env.OLLAMA_CHAT_MODEL,
    deepModel: env.OLLAMA_DEEP_MODEL,
    whisperUrl: env.WHISPER_URL || undefined,
    piperUrl: env.PIPER_URL || undefined,
    imageGenUrl: env.IMAGE_GEN_URL,
  };
  const [caps, overrides] = await Promise.all([
    getServerCapabilities(cfg),
    getModelOverrides(db).catch(() => ({})), // no DB yet → just .env
  ]);
  const choice = resolveModelChoice(
    { main: env.OLLAMA_CHAT_MODEL, fast: env.OLLAMA_FAST_MODEL ?? null, deep: env.OLLAMA_DEEP_MODEL ?? null },
    overrides,
    caps.installedModels,
  );
  const capabilities =
    choice.main === cfg.mainModel ? caps : { ...caps, features: computeFeatures({ ...cfg, mainModel: choice.main }, caps) };
  return { choice, capabilities };
}

/** Our own fine-tuned models are named sahu-*; anything else is a stock base model. */
export function isFineTunedModel(model: string): boolean {
  return /^sahu[-:]/i.test(model);
}

export * from "./types";
