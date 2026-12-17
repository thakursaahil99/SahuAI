import { LLMError, type LLMChatParams, type LLMProvider, type LLMStreamChunk } from "./types";

/**
 * Ollama provider using its native streaming API (`POST /api/chat`, NDJSON).
 *
 * Why native and not the OpenAI-compatible /v1 endpoint: only the native API
 * lets us set `think` (Qwen3 thinking on/off), `num_ctx` and `keep_alive` per
 * request, and it reports exact prompt/output token counts. The llama.cpp
 * provider (Phase 11) will use /v1/chat/completions behind the same interface.
 */

export interface OllamaProviderOptions {
  baseUrl: string;
  numCtx: number;
  /** -1 = keep the model in RAM forever; or a duration like "30m". */
  keepAlive: number | string;
  fetch?: typeof fetch;
  /**
   * Does this model think no matter what `think` says? Default: asks Ollama once per
   * model (`/api/show`) and caches the answer. Injectable for tests.
   */
  alwaysThinks?: (model: string) => Promise<boolean>;
}

interface OllamaChunk {
  message?: {
    role?: string;
    content?: string;
    thinking?: string;
    tool_calls?: { function?: { name?: string; arguments?: unknown } }[];
  };
  done?: boolean;
  prompt_eval_count?: number;
  eval_count?: number;
  error?: string;
}

/**
 * Extra output tokens for models that think even when not asked to. Measured on
 * qwen3:4b: a document question took ~900 reasoning tokens, sometimes over 2000.
 */
export const FORCED_THINKING_HEADROOM = 3072;

/**
 * Added to the system prompt of models that think even when not asked to. Measured on
 * qwen3:4b (Thinking 2507, GTX 1050 Ti): "hi" went from 27 s to 8 s and a simple fact
 * from 16 s to 7 s, with the same answers. Deep Think (think: true) never gets it.
 */
export const BRIEF_REASONING =
  "Reasoning budget: think in at most 2 short sentences, then answer immediately. For greetings and simple facts, do not deliberate at all.";

export function withBriefReasoning(messages: LLMChatParams["messages"]): LLMChatParams["messages"] {
  const [first, ...rest] = messages;
  if (first?.role === "system") return [{ ...first, content: `${first.content}\n\n${BRIEF_REASONING}` }, ...rest];
  return [{ role: "system", content: BRIEF_REASONING }, ...messages];
}

export function createOllamaProvider(opts: OllamaProviderOptions): LLMProvider {
  const f = opts.fetch ?? fetch;
  const alwaysThinks = opts.alwaysThinks ?? createThinkingProbe(opts.baseUrl, f);

  const post = (body: Record<string, unknown>, signal?: AbortSignal) =>
    f(`${opts.baseUrl}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });

  async function* chatStream(params: LLMChatParams): AsyncGenerator<LLMStreamChunk> {
    // Thinking-only models (e.g. Qwen3 "Thinking" builds) reason even with think:false,
    // and then the reasoning lands in `content` with only a closing </think> — the user
    // would see it as the answer. Asking for think:true makes Ollama put it in the
    // separate `thinking` field, which we never show. Cost is the same: it thinks anyway.
    const forced = !params.think && (await alwaysThinks(params.model));
    const think = params.think || forced;
    // num_predict counts the hidden reasoning too. A forced thinker would spend a small
    // answer budget (fast mode, titles) on reasoning alone and return an empty answer,
    // so it gets extra room for the reasoning it was never asked to do.
    const maxTokens =
      params.maxTokens !== undefined && forced ? params.maxTokens + FORCED_THINKING_HEADROOM : params.maxTokens;
    const body: Record<string, unknown> = {
      model: params.model,
      messages: toOllamaMessages(forced ? withBriefReasoning(params.messages) : params.messages),
      ...(params.tools?.length && {
        tools: params.tools.map((t) => ({ type: "function", function: t })),
      }),
      stream: true,
      think,
      keep_alive: opts.keepAlive,
      ...(params.format && { format: params.format }),
      options: {
        num_ctx: opts.numCtx,
        ...(params.temperature !== undefined && { temperature: params.temperature }),
        ...(params.topP !== undefined && { top_p: params.topP }),
        ...(maxTokens !== undefined && { num_predict: maxTokens }),
      },
    };

    let res: Response;
    try {
      res = await post(body, params.signal);
      // Models without thinking support reject `think`; retry once without it.
      if (res.status === 400) {
        const text = await res.text();
        if (!/think/i.test(text)) throw new LLMError("bad_response", `Ollama 400: ${text.slice(0, 200)}`);
        delete body.think;
        res = await post(body, params.signal);
      }
    } catch (err) {
      throw toLLMError(err, params.signal);
    }

    if (res.status === 404) throw new LLMError("model_missing", `Model ${params.model} not installed in Ollama`);
    if (!res.ok || !res.body) throw new LLMError("bad_response", `Ollama HTTP ${res.status}`);

    try {
      for await (const chunk of readNdjson<OllamaChunk>(res.body)) {
        if (chunk.error) throw new LLMError("bad_response", `Ollama: ${chunk.error}`);
        const thinking = chunk.message?.thinking;
        const content = chunk.message?.content;
        if (thinking) yield { type: "thinking", text: thinking };
        if (content) yield { type: "content", text: content };
        const calls = chunk.message?.tool_calls;
        if (calls?.length) {
          yield {
            type: "tool_calls",
            calls: calls.map((c) => ({ name: c.function?.name ?? "", arguments: parseArgs(c.function?.arguments) })),
          };
        }
        if (chunk.done) {
          yield { type: "done", tokensIn: chunk.prompt_eval_count ?? 0, tokensOut: chunk.eval_count ?? 0 };
          return;
        }
      }
    } catch (err) {
      throw toLLMError(err, params.signal);
    }
    throw new LLMError("bad_response", "Ollama stream ended without done=true");
  }

  return { name: "ollama", chatStream, alwaysThinks };
}

/**
 * A model "always thinks" when Ollama says it can think but its chat template has no
 * way to switch thinking off (it never reads `$.Think`). Hybrid Qwen3 and our sahu-*
 * Modelfile read `$.Think`, so think:false really turns thinking off for them.
 * Any error → false (keep the old behaviour); errors are not cached so a later call can retry.
 */
export function createThinkingProbe(baseUrl: string, f: typeof fetch = fetch): (model: string) => Promise<boolean> {
  const cache = new Map<string, boolean>();
  return async (model) => {
    const hit = cache.get(model);
    if (hit !== undefined) return hit;
    try {
      const res = await f(`${baseUrl}/api/show`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model }),
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) return false;
      const info = (await res.json()) as { capabilities?: string[]; template?: string };
      const result = Boolean(info.capabilities?.includes("thinking")) && !/\$\.Think\b/.test(info.template ?? "");
      cache.set(model, result);
      return result;
    } catch {
      return false;
    }
  };
}

/** Parses a newline-delimited JSON byte stream. Lines may be split across chunks. */
/** Our messages → Ollama's (tool calls and tool results use Ollama's field names). */
export function toOllamaMessages(messages: LLMChatParams["messages"]): Record<string, unknown>[] {
  return messages.map((m) => ({
    role: m.role,
    content: m.content,
    ...(m.toolCalls?.length && {
      tool_calls: m.toolCalls.map((c) => ({ function: { name: c.name, arguments: c.arguments } })),
    }),
    ...(m.role === "tool" && m.toolName && { tool_name: m.toolName }),
    ...(m.images?.length && { images: m.images }),
  }));
}

/** Ollama sends arguments as an object; some models send a JSON string. */
function parseArgs(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) return raw as Record<string, unknown>;
  if (typeof raw === "string") {
    try {
      const v = JSON.parse(raw) as unknown;
      if (v && typeof v === "object" && !Array.isArray(v)) return v as Record<string, unknown>;
    } catch {
      /* not JSON */
    }
  }
  return {};
}

export async function* readNdjson<T>(body: ReadableStream<Uint8Array>): AsyncGenerator<T> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      // stream:true keeps multi-byte characters (Hindi!) intact across chunk boundaries.
      buffer += decoder.decode(value, { stream: true });
      let nl: number;
      while ((nl = buffer.indexOf("\n")) !== -1) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (line) yield JSON.parse(line) as T;
      }
    }
    const rest = (buffer + decoder.decode()).trim();
    if (rest) yield JSON.parse(rest) as T;
  } finally {
    reader.releaseLock();
  }
}

function toLLMError(err: unknown, signal?: AbortSignal): LLMError {
  if (err instanceof LLMError) return err;
  if (signal?.aborted) return new LLMError("aborted", "Request aborted");
  const code = (err as { cause?: { code?: string } })?.cause?.code;
  if (code === "ECONNREFUSED" || code === "ENOTFOUND" || code === "EAI_AGAIN" || err instanceof TypeError) {
    return new LLMError("unreachable", `Ollama unreachable${code ? ` (${code})` : ""}`);
  }
  return new LLMError("bad_response", err instanceof Error ? err.message : "Unknown Ollama error");
}
