import type { ChatTurn } from "@/lib/chat/run-chat";
import type { GenerationQueue } from "@/lib/llm/queue";
import type { LLMProvider } from "@/lib/llm/types";
import { decideSearch, searchQueryFrom } from "./classify";
import { runWebSearch, type SearchStatus, type WebSearchDeps, type WebSearchResult } from "./pipeline";

/**
 * The `research` step of a chat turn: Search=On always searches (with the
 * message as the query); Search=Auto asks the classifier first.
 */
export function createResearch(deps: {
  web: WebSearchDeps;
  provider: LLMProvider;
  queue: GenerationQueue;
  model: string;
  today: () => string;
}) {
  return async (turn: ChatTurn, signal: AbortSignal, onStatus: (s: SearchStatus) => void): Promise<WebSearchResult | null> => {
    let query = searchQueryFrom(turn.message);
    if (turn.search === "auto") {
      const decision = await decideSearch(
        turn.message,
        turn.history,
        { provider: deps.provider, queue: deps.queue, model: deps.model, today: deps.today() },
        signal,
      );
      if (!decision.search) return null;
      query = decision.query || query;
    } else if (turn.search !== "on") {
      return null;
    }
    return runWebSearch(turn.message, query, deps.web, signal, onStatus);
  };
}
