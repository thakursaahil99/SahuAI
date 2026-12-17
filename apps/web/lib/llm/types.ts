/**
 * Provider abstraction (build prompt §14.1). Feature code talks to `LLMProvider`,
 * never to Ollama directly, so llama.cpp (or a newer engine) can be swapped in
 * by config later.
 */

export interface LLMMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  /** Assistant turn that asked for tools (agent mode, Phase 12). */
  toolCalls?: LLMToolCall[];
  /** For role "tool": which tool this result is from. */
  toolName?: string;
  /** 📷 Photos for a vision model (raw base64, no data: prefix). */
  images?: string[];
}

/** A tool the model may call (JSON Schema parameters, Ollama/OpenAI style). */
export interface LLMToolSpec {
  name: string;
  description: string;
  parameters: { type: "object"; properties: Record<string, unknown>; required?: string[] };
}

export interface LLMToolCall {
  name: string;
  arguments: Record<string, unknown>;
}

export type LLMStreamChunk =
  | { type: "content"; text: string }
  /** Reasoning text from thinking mode. Never shown to the user (only drives the "thinking" status). */
  | { type: "thinking"; text: string }
  /** The model wants these tools run (agent mode). */
  | { type: "tool_calls"; calls: LLMToolCall[] }
  | { type: "done"; tokensIn: number; tokensOut: number };

export interface LLMChatParams {
  model: string;
  messages: LLMMessage[];
  /** Qwen3 thinking mode ("Deep think"). */
  think: boolean;
  signal?: AbortSignal;
  temperature?: number;
  topP?: number;
  /** Hard cap on generated tokens, so a runaway answer can't hog the server. */
  maxTokens?: number;
  /** Constrain output to valid JSON (small classifier prompts). */
  format?: "json";
  /** Tools the model may call (agent mode). */
  tools?: LLMToolSpec[];
}

export interface LLMProvider {
  readonly name: string;
  chatStream(params: LLMChatParams): AsyncIterable<LLMStreamChunk>;
  /**
   * True when this model reasons before every answer even if `think` is false
   * (e.g. Qwen3 "Thinking" builds). Small helper calls (search check, title) are
   * then skipped in favour of instant rules, because each would cost a full think.
   */
  alwaysThinks?(model: string): Promise<boolean>;
}

export type LLMErrorCode = "unreachable" | "model_missing" | "bad_response" | "aborted";

export class LLMError extends Error {
  constructor(
    readonly code: LLMErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "LLMError";
  }
}

/**
 * Checks by name, not `instanceof`: in Next.js dev, hot reload can leave a cached
 * provider throwing errors from an older copy of this module.
 */
export function isLLMError(err: unknown): err is LLMError {
  return err instanceof Error && err.name === "LLMError" && typeof (err as LLMError).code === "string";
}
