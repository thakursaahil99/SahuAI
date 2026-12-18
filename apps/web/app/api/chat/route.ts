import type { NextRequest } from "next/server";
import { chatRequestSchema } from "@sahu/shared";
import { fallbackTitle } from "@/lib/chat/title";
import { createChatStream, type ChatResult } from "@/lib/chat/run-chat";
import {
  addDailyTokens,
  consumeDailyMessage,
  createConversation,
  getConversation,
  insertMessage,
  listMessages,
  renameConversation,
  rewindToLastUserMessage,
  usageDate,
} from "@/lib/conversations/repo";
import { getDb } from "@/lib/db/client";
import { getEnv } from "@/lib/env";
import { jsonError, parseBody, rejectCrossSite, requireUser, serverError } from "@/lib/http/api";
import { getGenerationQueue, getLLMProvider, getModelSetup, isFineTunedModel } from "@/lib/llm";
import { formatPromptDate } from "@/lib/llm/system-prompt";
import { getWebSearchDeps } from "@/lib/search";
import { createResearch } from "@/lib/search/research";
import { settingsDefaults } from "@/lib/admin/guard";
import { getAppSettings } from "@/lib/admin/settings";
import { prepareMemories } from "@/lib/memory/turn";
import { extractAndSaveMemories, looksPersonal } from "@/lib/memory/auto";
import { getUserConcurrency } from "@/lib/ratelimit";
import { attachDocumentsToConversation, documentsForTurn } from "@/lib/rag/repo";
import { pageHints, retrievalQuery, retrievePassages } from "@/lib/rag/retrieve";
import { registerGeneration, unregisterGeneration } from "@/lib/chat/active";
import { effectiveContext } from "@/lib/llm/registry";
import { routeModel } from "@/lib/llm/router";
import { getEmbedder } from "@/lib/search";
import { buildAgentDeps } from "@/lib/agent/server";
import { agentPersonaPrompt, getUsableAgent } from "@/lib/agents/repo";
import { parseImageDataUrl, pickVisionModel } from "@/lib/vision/images";
import { createChatGuard } from "@/lib/guard";
import { formatLessons, relevantLessons } from "@/lib/learning/lessons";
import { sameModel } from "@/lib/llm/registry";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/chat → text/event-stream (build prompt §7).
 *
 * auth → per-user concurrency → daily quota → load/create conversation →
 * save user message → stream answer → save answer + token usage → title.
 */
export async function POST(req: NextRequest) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;

  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  const user = auth.user;

  const body = await parseBody(req, chatRequestSchema);
  if (!body.ok) return body.response;
  const input = body.data;

  // 📷 photos (Phase 14): allowed types, real image bytes, size limit, checked before anything else.
  const parsedImages = input.images.map(parseImageDataUrl);
  if (parsedImages.some((p) => !p)) return jsonError(400, "One of the photos couldn't be read. Use a JPG, PNG or WebP photo.");

  const env = getEnv();
  const releaseUserSlot = getUserConcurrency(env.CHAT_MAX_CONCURRENT_PER_USER).tryAcquire(user.id);
  if (!releaseUserSlot) {
    return jsonError(429, `You can't run more than ${env.CHAT_MAX_CONCURRENT_PER_USER} answers at once — let the current one finish.`);
  }

  let handedOff = false;
  try {
    const db = getDb();
    const today = usageDate(new Date(), env.APP_TIMEZONE);

    // ── load or create the conversation (always scoped to this user) ──
    let conversation = input.conversationId ? await getConversation(db, user.id, input.conversationId) : null;
    if (input.conversationId && !conversation) return jsonError(404, "Chat not found (it may have been deleted).");
    if (!conversation && input.action !== "send") return jsonError(400, "Regenerate/edit needs an existing chat.");

    // ── daily quota: counted up front, so pressing Stop doesn't make messages free ──
    // The admin can change the limit at runtime (/admin); .env is the fallback.
    const { chatDailyLimit } = await getAppSettings(db, settingsDefaults());
    const limit = user.role === "admin" ? null : chatDailyLimit;
    const used = await consumeDailyMessage(db, user.id, today, limit);
    if (used === null) {
      return jsonError(429, `You've used today's ${chatDailyLimit} messages 🙏 — see you tomorrow! (The limit resets at midnight.)`);
    }

    // ── which models (Phase 11): .env or /admin choice, installed only ──
    const { choice, capabilities } = await getModelSetup(db);

    // A photo needs a vision model (checked before the message is saved, so nothing half-done is stored).
    const visionModel = pickVisionModel(capabilities.installedModels, env.OLLAMA_VISION_MODEL);
    if (input.images.length && !visionModel) {
      return jsonError(400, "Photo questions need a vision model on this server. Ask the admin to run: ollama pull qwen3-vl:2b");
    }

    // 🤖 Custom Sahu Agent (Phase 16): a new chat may start with one; the chat keeps it. A deleted or
    // un-shared agent turns an old chat back into plain Sahu.
    const agentRow = conversation
      ? conversation.agentId
        ? await getUsableAgent(db, user.id, conversation.agentId)
        : null
      : input.agentId
        ? await getUsableAgent(db, user.id, input.agentId)
        : null;
    if (!conversation && input.agentId && !agentRow) {
      return jsonError(404, "This agent isn't available any more (it was deleted or its share link was turned off).");
    }

    const isNew = !conversation;
    conversation ??= await createConversation(db, user.id, {
      title: agentRow ? `${agentRow.emoji} ${fallbackTitle(input.message)}` : fallbackTitle(input.message),
      model: choice.main,
      agentId: agentRow?.id ?? null,
    });

    // ── save / rewind the user message ──
    let userMessage;
    if (input.action === "send") {
      userMessage = await insertMessage(db, {
        conversationId: conversation.id,
        role: "user",
        content: input.message,
        images: input.images.length ? input.images : null,
      });
    } else {
      userMessage = await rewindToLastUserMessage(db, conversation.id, input.action === "edit" ? input.message : undefined);
      if (!userMessage) return jsonError(400, "There's no message in this chat to send again.");
    }

    // Photos of this turn (regenerate/edit reuse the ones saved with the message), raw base64 for Ollama.
    const turnImages = (userMessage.images ?? []).map((u) => parseImageDataUrl(u)?.base64).filter((b): b is string => Boolean(b));
    const seeing = turnImages.length > 0 && visionModel !== null;

    // ── history = everything before this user message ──
    const all = await listMessages(db, user.id, conversation.id);
    const idx = all.findIndex((m) => m.id === userMessage.id);
    const history = (idx === -1 ? all : all.slice(0, idx))
      .filter((m) => m.content.trim() !== "")
      .map((m) => ({ role: m.role === "assistant" ? ("assistant" as const) : ("user" as const), content: m.content }));

    // ── saved facts (Phase 6): store a "yaad rakhna …" request, load all for the prompt ──
    const memories = await prepareMemories(db, user, input.action === "regenerate" ? null : userMessage.content, {
      embedder: getEmbedder(),
      query: userMessage.content,
      signal: AbortSignal.timeout(8000),
    });

    // 🎓 Continuous learning: corrected answers to similar questions (never for photo turns).
    const lessons = turnImages.length
      ? undefined
      : formatLessons(await relevantLessons(db, getEmbedder(), user.id, userMessage.content, AbortSignal.timeout(8000)).catch(() => []));

    const conversationId = conversation.id;
    const assistantMessageId = crypto.randomUUID();

    // ── documents (Phase 4): files uploaded before this chat existed get attached to it now;
    // then everything this turn may read = picked + chat-attached + picked knowledge bases (own, ready). ──
    await attachDocumentsToConversation(db, user.id, conversationId, input.documentIds);
    // The agent's knowledge base is searched only in its owner's chats (others can't read the owner's files).
    const agentKb = agentRow?.knowledgeBaseId && agentRow.ownerId === user.id ? [agentRow.knowledgeBaseId] : [];
    const turnDocs = await documentsForTurn(db, user.id, {
      conversationId,
      documentIds: [...input.documentIds, ...input.mentionedDocumentIds],
      knowledgeBaseIds: [...new Set([...input.knowledgeBaseIds, ...agentKb])],
    });
    const previousUserMessage = [...history].reverse().find((m) => m.role === "user")?.content;

    // Only the Stop button (POST /api/chat/stop) cancels. A dropped connection does not:
    // the answer is finished and saved, and the app fetches it (see lib/chat/active.ts).
    const abort = new AbortController();
    registerGeneration(assistantMessageId, user.id, abort);

    // 🤖 Agent mode only when the model can call tools (else the turn runs as normal chat).
    // Photo turns go to the vision model as a normal answer (no tools).
    // An agent with tools always works in agent mode, with only its tools.
    const agentTools = agentRow?.tools ?? [];
    const useAgent = (input.agent || agentTools.length > 0) && capabilities.features.tools.available && !seeing;

    // Easy messages may go to the fast model; documents, forced search, code and Deep think stay on the main one.
    const installed = capabilities.installedModels;
    const routed = routeModel(
      {
        purpose: "answer",
        message: userMessage.content,
        deepThink: input.deepThink,
        agent: useAgent,
        hasDocuments: turnDocs.ready.length > 0,
        forcedSearch: input.search === "on",
      },
      choice,
      installed,
    );
    const helperModel = routeModel({ purpose: "title" }, choice, installed).model;

    const provider = getLLMProvider();
    const queue = getGenerationQueue();
    // Photo turns only search when the user forced it (a photo question is about the photo).
    const webDeps = input.search === "off" || (seeing && input.search !== "on") ? null : getWebSearchDeps();

    const stream = createChatStream(
      {
        conversationId,
        userMessageId: userMessage.id,
        assistantMessageId,
        message: userMessage.content,
        history,
        deepThink: input.deepThink,
        voice: input.voice,
        agent: useAgent,
        userName: user.name,
        wantTitle: isNew,
        search: seeing && input.search !== "on" ? "off" : input.search,
        memories,
        documentIds: turnDocs.ready.map((d) => d.id),
        images: seeing ? turnImages : undefined,
        persona: agentRow ? agentPersonaPrompt(agentRow) : undefined,
        lessons,
      },
      {
        provider,
        queue,
        model: seeing ? visionModel : routed.model,
        helperModel,
        fineTuned: !seeing && isFineTunedModel(routed.model),
        numCtx: effectiveContext(seeing ? visionModel : routed.model, env.OLLAMA_NUM_CTX),
        timeZone: env.APP_TIMEZONE,
        logError: (err) => console.error("[api/chat]", err),
        ragContextTokens: env.RAG_CONTEXT_TOKENS,
        retrieveDocs: (turn, signal) =>
          retrievePassages(
            db,
            getEmbedder(),
            user.id,
            turn.documentIds ?? [],
            retrievalQuery(turn.message, previousUserMessage),
            { topK: env.RAG_TOP_K, pages: pageHints(turn.message) },
            signal,
          ),
        guard:
          env.GUARDRAILS === "on"
            ? createChatGuard({
                userId: user.id,
                // Only when the admin set one and it is installed.
                model:
                  env.GUARD_MODEL && installed?.some((t) => sameModel(t, env.GUARD_MODEL!))
                    ? { baseUrl: env.OLLAMA_URL.replace(/\/+$/, ""), model: env.GUARD_MODEL, logError: (err) => console.warn("[guard]", err instanceof Error ? err.message : err) }
                    : null,
              })
            : undefined,
        // 🌐 off also turns off the web tools.
        agent: useAgent ? await buildAgentDeps(db, user, webDeps, turnDocs.ready, agentTools.length ? agentTools : undefined) : undefined,
        research: webDeps
          ? createResearch({
              web: webDeps,
              provider,
              queue,
              model: helperModel,
              today: () => formatPromptDate(new Date(), env.APP_TIMEZONE),
            })
          : undefined,
      },
      abort.signal,
      {
        onFinish: async (r: ChatResult) => {
          if (r.content.trim()) {
            await insertMessage(db, {
              id: assistantMessageId,
              conversationId,
              role: "assistant",
              content: r.content,
              tokensIn: r.tokensIn,
              tokensOut: r.tokensOut,
              latencyMs: r.latencyMs,
              stopped: r.outcome !== "done",
              sources: r.sources.length ? r.sources : null,
              docSources: r.docSources.length ? r.docSources : null,
              agentSteps: r.agentSteps.length ? r.agentSteps : null,
            });
          }
          await addDailyTokens(db, user.id, today, r.tokensIn + r.tokensOut);
          // 🧠 Background memory (Phase 16): opt-in, and only when the message is about the user.
          if (r.outcome === "done" && !r.guarded && input.action !== "regenerate" && user.settings?.memory !== false && user.settings?.autoMemory === true && looksPersonal(userMessage.content)) {
            void extractAndSaveMemories(db, { provider, queue, model: helperModel, embedder: getEmbedder() }, user.id, userMessage.content);
          }
        },
        onTitle: async (title) => {
          await renameConversation(db, user.id, conversationId, title);
        },
        onClose: () => {
          unregisterGeneration(assistantMessageId);
          releaseUserSlot();
        },
      },
    );
    handedOff = true;

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        // Tell nginx-style proxies not to buffer the stream.
        "X-Accel-Buffering": "no",
      },
    });
  } catch (err) {
    return serverError(err, "api/chat");
  } finally {
    if (!handedOff) releaseUserSlot();
  }
}
