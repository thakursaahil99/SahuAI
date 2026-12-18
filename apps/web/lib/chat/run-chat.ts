import {
  encodeSse,
  encodeSseComment,
  type AgentStep,
  type ChatEvent,
  type ChatSource,
  type DocSource,
  type SearchMode,
} from "@sahu/shared";
import { runAgent } from "@/lib/agent/loop";
import type { AgentTool, AgentToolDeps } from "@/lib/agent/tools";
import { estimateTokens, fitToContext } from "@/lib/llm/context";
import { QueueAbortedError, QueueFullError, type GenerationQueue, type Release } from "@/lib/llm/queue";
import { buildSystemPrompt, formatPromptDate, type SystemPromptInput } from "@/lib/llm/system-prompt";
import { formatSourcesForPrompt, type SearchStatus, type WebSearchResult } from "@/lib/search/pipeline";
import { formatDocumentsForPrompt, type RetrievedPassage } from "@/lib/rag/retrieve";
import { createThinkFilter } from "@/lib/llm/think-filter";
import { isLLMError, type LLMMessage, type LLMProvider } from "@/lib/llm/types";
import { interactiveKinds, wantsInteractiveBlock } from "@/lib/genui/schema";
import { gentleMessage, type ChatGuard } from "@/lib/guard";
import { detectLang } from "@/lib/lang";
import { generateTitle } from "./title";

/**
 * Turns one prepared chat turn into the SSE byte stream of §7:
 *   meta → status(queued…)* → status(thinking) → token* → done → title?   (or → error)
 *
 * The API route does auth, quota and DB loading first, then hands over a
 * `ChatTurn`. Persistence happens through `hooks`, so this stays pure apart
 * from its deps and tests drive it with a fake provider.
 */

export interface RunChatDeps {
  provider: LLMProvider;
  queue: GenerationQueue;
  model: string;
  /** Model for helper calls (title). Defaults to `model`; the Phase 11 router may pick a smaller one. */
  helperModel?: string;
  fineTuned: boolean;
  numCtx: number;
  timeZone: string;
  now?: () => Date;
  heartbeatMs?: number;
  logError?: (err: unknown) => void;
  /**
   * Web search (Phase 3): decides whether to search (Auto mode) and runs the
   * pipeline. Resolves null when no search is needed. Absent = search not configured.
   */
  research?: (turn: ChatTurn, signal: AbortSignal, onStatus: (s: SearchStatus) => void) => Promise<WebSearchResult | null>;
  /** Document RAG (Phase 4): best passages from `turn.documentIds`. Absent = documents not available. */
  retrieveDocs?: (turn: ChatTurn, signal: AbortSignal) => Promise<RetrievedPassage[]>;
  /** Max prompt tokens for document passages (env RAG_CONTEXT_TOKENS). */
  ragContextTokens?: number;
  /** 🛡️ Guardrails (Phase 18): checks the message before, and the answer after. Absent = off. */
  guard?: ChatGuard;
  /** 🤖 Agent mode (Phase 12). Absent = agent mode not available (the turn runs as normal chat). */
  agent?: {
    tools: AgentTool[];
    toolDeps: AgentToolDeps;
    allowToolCall?: () => Promise<boolean>;
    onToolCall?: (tool: string, ok: boolean, durationMs: number) => void;
    maxSteps?: number;
    budgetMs?: number;
  };
}

/** Rough context cost of one photo for a small Qwen-VL model (a 1280 px image ≈ 600–1300 tokens). */
const IMAGE_TOKENS = 900;

export interface ChatTurn {
  conversationId: string;
  userMessageId: string;
  /** Id the assistant answer will be saved under (sent in `meta`, used for 👍/👎). */
  assistantMessageId: string;
  /** The user message being answered. */
  message: string;
  /** Earlier turns, oldest first (not including `message`). */
  history: LLMMessage[];
  deepThink: boolean;
  /** 📞 Voice call: short spoken answers (no interactive blocks). */
  voice?: boolean;
  /** 🤖 Agent mode: tools over several steps (needs deps.agent). */
  agent?: boolean;
  userName?: string;
  /** First exchange of a new conversation → generate a title after the answer. */
  wantTitle: boolean;
  /** 🌐 Search: auto / on / off. Defaults to off. */
  search?: SearchMode;
  /** Saved facts ("yaad rakhna …") to put in the system prompt (Phase 6). */
  memories?: string[];
  /** Ready documents (already ownership-checked) this answer may read, Phase 4. */
  documentIds?: string[];
  /** 📷 Photos with this message (raw base64) for a vision model, Phase 14. */
  images?: string[];
  /** 🤖 Custom Sahu Agent instructions for the system prompt, Phase 16. */
  persona?: string;
  /** Corrected answers to similar questions (continuous learning), a formatted block. */
  lessons?: string;
}

export type ChatOutcome = "done" | "stopped" | "error";

export interface ChatResult {
  content: string;
  tokensIn: number;
  tokensOut: number;
  latencyMs: number;
  outcome: ChatOutcome;
  /** Web sources the answer was based on (empty when no search ran). */
  sources: ChatSource[];
  /** Document passages given to the model (empty when no documents). */
  docSources: DocSource[];
  /** Agent mode: what Sahu did (empty for normal answers). */
  agentSteps: AgentStep[];
  /** Guardrails answered instead of the model. */
  guarded: boolean;
}

export interface ChatHooks {
  /** Called once when generation ends (also on Stop/error), before `done` is sent. Persist here. */
  onFinish?: (result: ChatResult) => Promise<void>;
  /** Persist the auto-generated title. */
  onTitle?: (title: string) => Promise<void>;
  /** Always called last (free per-user slots etc.). */
  onClose?: () => void;
}

/** Qwen3 recommended sampling: non-thinking 0.7/0.8, thinking 0.6/0.95. */
const MODES = {
  fast: { temperature: 0.7, topP: 0.8, maxTokens: 2048 },
  deep: { temperature: 0.6, topP: 0.95, maxTokens: 4096 },
} as const;

export function createChatStream(
  turn: ChatTurn,
  deps: RunChatDeps,
  signal: AbortSignal,
  hooks: ChatHooks = {},
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const now = deps.now ?? (() => new Date());

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const write = (text: string) => {
        if (closed || signal.aborted) return;
        try {
          controller.enqueue(encoder.encode(text));
        } catch {
          closed = true; // client went away
        }
      };
      const send = (e: ChatEvent) => write(encodeSse(e.event, e.data));
      const heartbeat = setInterval(() => write(encodeSseComment()), deps.heartbeatMs ?? 15_000);

      const started = performance.now();
      let release: Release | undefined;
      let answer = "";
      let tokensIn = 0;
      let tokensOut = 0;
      let finished = false;
      let sources: ChatSource[] = [];
      let docSources: DocSource[] = [];
      let agentSteps: AgentStep[] = [];
      let guarded = false;

      const finish = async (outcome: ChatOutcome) => {
        if (finished) return;
        finished = true;
        try {
          await hooks.onFinish?.({
            content: answer,
            tokensIn,
            tokensOut,
            latencyMs: Math.round(performance.now() - started),
            outcome,
            sources,
            docSources,
            agentSteps,
            guarded,
          });
        } catch (err) {
          deps.logError?.(err);
        }
      };

      try {
        send({
          event: "meta",
          data: {
            conversationId: turn.conversationId,
            userMessageId: turn.userMessageId,
            messageId: turn.assistantMessageId,
            model: deps.model,
          },
        });

        const sendText = (t: string) => {
          if (!t) return;
          answer += t;
          send({ event: "token", data: { t } });
        };

        // ── 🛡️ a clearly harmful request gets a kind answer instead of the model (Phase 18) ──
        const blocked = await deps.guard?.input(turn.message, signal);
        if (blocked) {
          guarded = true;
          sendText(gentleMessage(blocked, turn.message));
          await finish("done");
          send({ event: "done", data: { tokensIn, tokensOut, latencyMs: Math.round(performance.now() - started) } });
          return;
        }

        const mode = turn.deepThink ? MODES.deep : MODES.fast;
        // Room kept free for the answer. A small context (OLLAMA_NUM_CTX=4096, ~2× faster on a
        // 4 GB GPU) can't spare 2048 tokens and still fit web/document sources, so cap it there;
        // with 8192 this stays mode.maxTokens. num_predict (the real output limit) is unchanged.
        const outputReserve = Math.min(mode.maxTokens, Math.max(1024, Math.floor(deps.numCtx * 0.3)));

        if (turn.agent && deps.agent) {
          // ── 🤖 agent mode: the model picks tools step by step (Phase 12) ──
          const agent = deps.agent;
          const { messages } = fitToContext({
            system: buildSystemPrompt({
              now: now(),
              timeZone: deps.timeZone,
              fineTuned: deps.fineTuned,
              userName: turn.userName,
              memories: turn.memories,
              voice: turn.voice,
              agent: true,
              persona: turn.persona,
              lessons: turn.lessons,
              userLang: detectLang(turn.message),
            }),
            history: turn.history,
            user: turn.message,
            numCtx: deps.numCtx,
            reserveForOutput: outputReserve,
          });
          const result = await runAgent({
            provider: deps.provider,
            model: deps.model,
            messages,
            tools: agent.tools,
            deps: agent.toolDeps,
            signal,
            think: turn.deepThink,
            sampling: mode,
            numCtx: deps.numCtx,
            reserveForOutput: outputReserve,
            acquire: async () => {
              const r = await deps.queue.acquire(signal, (position) => send({ event: "status", data: { step: "queued", position } }));
              send({ event: "status", data: { step: "thinking" } });
              return r;
            },
            onToken: sendText,
            onStep: (step) => {
              agentSteps = [...agentSteps.filter((s) => s.n !== step.n), step].sort((a, b) => a.n - b.n);
              send({ event: "step", data: step });
            },
            allowToolCall: agent.allowToolCall,
            onToolCall: agent.onToolCall,
            logError: deps.logError,
            maxSteps: agent.maxSteps,
            budgetMs: agent.budgetMs,
          });
          ({ tokensIn, tokensOut } = result);
          if (result.sources.length) {
            sources = result.sources;
            send({ event: "sources", data: sources });
          }
        } else {
          // ── documents (Phase 4): local DB + one embedding, before web search ──
          let passages: RetrievedPassage[] = [];
          if (turn.documentIds?.length && deps.retrieveDocs) {
            send({ event: "status", data: { step: "documents", count: turn.documentIds.length } });
            try {
              passages = await deps.retrieveDocs(turn, signal);
            } catch (err) {
              if (signal.aborted) throw err;
              deps.logError?.(err); // answer without documents rather than fail the whole turn
            }
          }

          // ── web search (without holding a generation slot: page fetching is I/O, not GPU) ──
          let web: SystemPromptInput["web"] = { kind: "off" };
          let webResult: Extract<WebSearchResult, { status: "ok" }> | null = null;
          if ((turn.search ?? "off") !== "off" && deps.research) {
            let result: WebSearchResult | null = null;
            try {
              result = await deps.research(turn, signal, (s) =>
                send({ event: "status", data: s.step === "reading" ? { step: "reading", count: s.count } : { step: "searching" } }),
              );
            } catch (err) {
              if (signal.aborted) throw err;
              deps.logError?.(err);
              result = { status: "failed", query: turn.message, reason: "error" };
            }
            if (result?.status === "ok") {
              sources = result.sources;
              send({ event: "sources", data: sources });
              webResult = result;
            } else if (result?.status === "failed") {
              web = { kind: "failed" };
            }
          }

          // ── fit documents + web sources into the context window (§7: num_ctx 8192) ──
          const promptBase: SystemPromptInput = {
            now: now(),
            timeZone: deps.timeZone,
            fineTuned: deps.fineTuned,
            userName: turn.userName,
            memories: turn.memories,
            genUI: !turn.voice && wantsInteractiveBlock(turn.message),
            genUIKinds: interactiveKinds(turn.message),
            voice: turn.voice,
            vision: Boolean(turn.images?.length),
            persona: turn.persona,
            lessons: turn.lessons,
            userLang: detectLang(turn.message),
            web,
          };
          // Room left after the answer, the bare system prompt, the message and a little history.
          const available =
            deps.numCtx -
            outputReserve -
            estimateTokens(buildSystemPrompt(promptBase)) -
            estimateTokens(turn.message) -
            IMAGE_TOKENS * (turn.images?.length ?? 0) -
            300;
          let documentsBlock: string | undefined;
          if (passages.length) {
            const docBudget = Math.min(deps.ragContextTokens ?? 3000, webResult ? Math.floor(available * 0.55) : available);
            const formatted = formatDocumentsForPrompt(passages, Math.max(docBudget, 400));
            if (formatted) {
              documentsBlock = formatted.block;
              docSources = formatted.used;
              send({ event: "documents", data: docSources });
            }
          }
          if (webResult) {
            const date = formatPromptDate(now(), deps.timeZone);
            const webBudget = available - (documentsBlock ? estimateTokens(documentsBlock) : 0);
            // Drop the lowest-ranked web passages until the block fits.
            let block = formatSourcesForPrompt(webResult, date);
            for (let k = webResult.passages.length - 1; k >= 1 && estimateTokens(block) > webBudget; k--) {
              block = formatSourcesForPrompt({ ...webResult, passages: webResult.passages.slice(0, k) }, date);
            }
            web = { kind: "sources", block };
          }

          release = await deps.queue.acquire(signal, (position) =>
            send({ event: "status", data: { step: "queued", position } }),
          );
          send({ event: "status", data: { step: "thinking" } });

          const { messages } = fitToContext({
            system: buildSystemPrompt({ ...promptBase, web, documents: documentsBlock }),
            history: turn.history,
            user: turn.message,
            numCtx: deps.numCtx,
            reserveForOutput: outputReserve + IMAGE_TOKENS * (turn.images?.length ?? 0),
          });
          if (turn.images?.length) messages[messages.length - 1] = { ...messages.at(-1)!, images: turn.images };

          const filter = createThinkFilter();

          for await (const chunk of deps.provider.chatStream({
            model: deps.model,
            messages,
            think: turn.deepThink,
            signal,
            ...mode,
          })) {
            if (chunk.type === "content") sendText(filter.push(chunk.text));
            else if (chunk.type === "done") ({ tokensIn, tokensOut } = chunk);
            // "thinking" chunks are intentionally dropped: reasoning is never shown.
          }
          sendText(filter.flush());

          // Free the model for the next person before the (slower) DB write + title.
          release();
          release = undefined;
        }

        if (!answer.trim()) {
          await finish("error");
          // Output limit reached with nothing to show = it spent the whole budget reasoning.
          const message =
            tokensOut >= mode.maxTokens
              ? "Sahu spent all its room thinking and had none left to answer 🤔 — try a shorter question, or turn on 🧠 Deep think and try again."
              : "Sahu gave an empty answer 🤔 — try Regenerate.";
          send({ event: "error", data: { message } });
          return;
        }

        const unsafe = await deps.guard?.output(turn.message, answer, signal);
        if (unsafe) {
          guarded = true;
          answer = gentleMessage(unsafe, turn.message);
          sources = [];
          docSources = [];
          agentSteps = [];
          send({ event: "sources", data: sources });
          send({ event: "documents", data: docSources });
          send({ event: "replace", data: { text: answer } });
        }

        await finish("done");
        send({
          event: "done",
          data: { tokensIn, tokensOut, latencyMs: Math.round(performance.now() - started) },
        });

        if (turn.wantTitle && !guarded && !signal.aborted) {
          const title = await generateTitle(
            { provider: deps.provider, queue: deps.queue, model: deps.helperModel ?? deps.model },
            turn.message,
            answer,
            signal,
          ).catch((err: unknown) => {
            // A title timeout is expected on slow CPUs (the fallback title stays); only real failures are errors.
            if (!signal.aborted && !(isLLMError(err) && err.code === "aborted")) deps.logError?.(err);
            return null;
          });
          if (title) {
            await hooks.onTitle?.(title).catch((err: unknown) => deps.logError?.(err));
            send({ event: "title", data: { conversationId: turn.conversationId, title } });
          }
        }
      } catch (err) {
        // Save whatever was generated (Stop button → partial answer is kept).
        await finish(signal.aborted ? "stopped" : "error");
        if (!signal.aborted) {
          if (!(err instanceof QueueFullError)) deps.logError?.(err);
          send({ event: "error", data: { message: friendlyError(err) } });
        }
      } finally {
        clearInterval(heartbeat);
        release?.();
        hooks.onClose?.();
        if (!closed) {
          closed = true;
          try {
            controller.close();
          } catch {
            /* already closed by a disconnect */
          }
        }
      }
    },
  });
}

/** Hinglish, user-safe messages. Internal details go to the server log only. */
export function friendlyError(err: unknown): string {
  if (err instanceof QueueFullError) return "The server is very busy right now 🙏 — please try again in a minute.";
  if (err instanceof QueueAbortedError) return "Request cancelled.";
  if (isLLMError(err)) {
    switch (err.code) {
      case "unreachable":
        return "The server is napping 😴 — Sahu's model server (Ollama) isn't reachable right now. Try again in 30 seconds.";
      case "model_missing":
        return "Sahu's model isn't installed yet. Please tell the admin (ollama pull).";
      case "aborted":
        return "Request cancelled.";
      default:
        return "Something went wrong getting an answer from the model 😕 — please try again.";
    }
  }
  return "Something went wrong 😕 — please try again.";
}
