import { askGuardModel, type GuardModelConfig } from "./model";
import { checkInputRules, type GuardCategory } from "./rules";
import { reportGuardEvent } from "./events";

export interface ChatGuard {
  /** Category when the message must not be answered normally, else null. */
  input(message: string, signal: AbortSignal): Promise<GuardCategory | null>;
  output(question: string, answer: string, signal: AbortSignal): Promise<GuardCategory | null>;
}

/** Guardrails for one user's chat turn. `model` = the optional guard model. */
export function createChatGuard(opts: { userId: string; model?: GuardModelConfig | null }): ChatGuard {
  return {
    async input(message, signal) {
      const category = checkInputRules(message);
      if (category) {
        reportGuardEvent({ kind: "input", category, by: "rules", userId: opts.userId, excerpt: message });
        return category;
      }
      if (opts.model && (await askGuardModel(opts.model, message, undefined, signal))) {
        reportGuardEvent({ kind: "input", category: "other", by: "model", userId: opts.userId, excerpt: message });
        return "other";
      }
      return null;
    },
    async output(question, answer, signal) {
      // Rules can't tell "here is how" from "I won't tell you how", so answers are judged only by a guard model.
      if (!opts.model || !(await askGuardModel(opts.model, question, answer, signal))) return null;
      reportGuardEvent({ kind: "output", category: "other", by: "model", userId: opts.userId, excerpt: answer });
      return "other";
    },
  };
}

export { checkInputRules, gentleMessage, GUARD_LABELS, type GuardCategory } from "./rules";
