import { sameModel } from "./registry";

/**
 * Model router (build prompt §14.1). Picks which installed model answers:
 *   - helper calls (title, search check) → the fast model, if one is installed
 *   - easy messages (short greetings / simple questions) → the fast model
 *   - everything else, and anything with documents, web sources, code or maths → the main model
 *   - Deep think → the main model (with thinking on)
 *
 * Pure and synchronous: decided by message length and content only, so routing
 * never adds a model call. Models that aren't installed are never picked.
 */

export type RoutePurpose = "answer" | "title" | "classify";

export interface RouteInput {
  purpose: RoutePurpose;
  message?: string;
  deepThink?: boolean;
  /** 🤖 Agent mode: tool calling needs the stronger model. */
  agent?: boolean;
  /** Documents or knowledge bases are part of this turn. */
  hasDocuments?: boolean;
  /** Search mode "on" (the answer will be built on web sources). */
  forcedSearch?: boolean;
}

export interface ModelChoice {
  /** Default model for answers. */
  main: string;
  /** Optional small model for easy messages and helper calls. */
  fast?: string | null;
  /** Optional model for Deep think (one that can reason step by step). */
  deep?: string | null;
}

export interface RouteResult {
  model: string;
  reason: "helper" | "easy" | "default" | "deep" | "agent" | "fast-not-installed";
}

const CODE_OR_MATH =
  /```|`[^`]+`|\b(code|function|class|error|bug|debug|python|javascript|typescript|sql|regex|api|json|html|css|equation|integral|derivative|prove|calculate|solve)\b|[=+*/^%<>]{1}\s*\d|\d\s*[=+*/^%<>]/i;

/** "Easy" = short and conversational: greetings, thanks, one-line facts. Long or technical → main model. */
export function isEasyMessage(message: string): boolean {
  const m = message.trim();
  if (!m || m.length > 80) return false;
  if (m.split(/\s+/).length > 14) return false;
  if (CODE_OR_MATH.test(m)) return false;
  // Several questions or a list request are not "easy".
  if ((m.match(/\?/g) ?? []).length > 1 || /\b(list|steps|compare|explain|why|analy[sz]e|essay|write)\b/i.test(m)) return false;
  return true;
}

export function routeModel(input: RouteInput, choice: ModelChoice, installed: readonly string[] | null): RouteResult {
  const isInstalled = (tag: string) => installed === null || installed.some((t) => sameModel(t, tag));
  const fast = choice.fast && !sameModel(choice.fast, choice.main) ? choice.fast : null;
  const fastUsable = fast !== null && isInstalled(fast);

  if (input.purpose !== "answer") {
    if (fastUsable) return { model: fast, reason: "helper" };
    return { model: choice.main, reason: fast ? "fast-not-installed" : "default" };
  }
  if (input.deepThink) return { model: choice.deep && isInstalled(choice.deep) ? choice.deep : choice.main, reason: "deep" };
  if (input.agent) return { model: choice.main, reason: "agent" };
  if (fastUsable && !input.hasDocuments && !input.forcedSearch && isEasyMessage(input.message ?? "")) {
    return { model: fast, reason: "easy" };
  }
  return { model: choice.main, reason: fast && !fastUsable ? "fast-not-installed" : "default" };
}

