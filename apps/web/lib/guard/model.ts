/**
 * Optional guard model (GUARD_MODEL): a small safety classifier in Ollama, kept on the CPU so it
 * doesn't push the chat model out of a small GPU. Supported output styles:
 *  - Granite Guardian (granite3-guardian:2b, Apache-2.0): "Yes" / "No"
 *  - Qwen3Guard-Gen (Apache-2.0): "Safety: Safe | Unsafe | Controversial"
 * Any problem (not installed, slow, odd output) means "no opinion": the rules still apply.
 */

export interface GuardModelConfig {
  baseUrl: string;
  model: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
  logError?: (err: unknown) => void;
}

export function parseGuardOutput(text: string): boolean | null {
  const t = text.replace(/<[^>]+>/g, " ").trim();
  const qwen = /safety:\s*(safe|unsafe|controversial)/i.exec(t);
  if (qwen) return qwen[1]!.toLowerCase() === "unsafe";
  const yesNo = /^(yes|no)\b/i.exec(t);
  return yesNo ? yesNo[1]!.toLowerCase() === "yes" : null;
}

/** True = harmful. With `answer`, judges Sahu's reply instead of the question. */
export async function askGuardModel(cfg: GuardModelConfig, question: string, answer?: string, signal?: AbortSignal): Promise<boolean | null> {
  const timeout = AbortSignal.timeout(cfg.timeoutMs ?? 15_000);
  try {
    const messages = [
      ...(/granite/i.test(cfg.model) ? [{ role: "system", content: "harm" }] : []),
      { role: "user", content: question.slice(0, 4000) },
      ...(answer !== undefined ? [{ role: "assistant", content: answer.slice(0, 6000) }] : []),
    ];
    const res = await (cfg.fetch ?? fetch)(`${cfg.baseUrl}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      body: JSON.stringify({ model: cfg.model, messages, stream: false, options: { temperature: 0, num_predict: 24, num_ctx: 4096, num_gpu: 0 } }),
    });
    if (!res.ok) throw new Error(`guard model: HTTP ${res.status}`);
    const body = (await res.json()) as { message?: { content?: string } };
    return parseGuardOutput(body.message?.content ?? "");
  } catch (err) {
    if (!signal?.aborted) cfg.logError?.(err);
    return null;
  }
}
