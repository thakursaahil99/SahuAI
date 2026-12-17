import { maskSensitive } from "@/lib/memory/extract";
import { scrubInjection } from "./injection";
import type { GuardCategory } from "./rules";

/** What the guardrails did, for the admin's Safety log. Pure modules report here; the server installs the sink. */
export interface GuardEvent {
  kind: "input" | "output" | "injection";
  category: GuardCategory | "prompt_injection";
  by: "rules" | "model";
  userId?: string | null;
  /** Masked and cut. Left out for self-harm: that is private health information. */
  excerpt?: string | null;
  /** Page URL, file or tool the text came from. */
  origin?: string | null;
}

const g = globalThis as unknown as { __sahuGuardSink?: (e: GuardEvent) => void };

export function setGuardSink(sink: ((e: GuardEvent) => void) | undefined): void {
  g.__sahuGuardSink = sink;
}

export function reportGuardEvent(e: GuardEvent): void {
  g.__sahuGuardSink?.({ ...e, excerpt: e.category === "self_harm" || !e.excerpt ? null : maskSensitive(e.excerpt).slice(0, 300) });
}

/** Untrusted text → text without instructions aimed at the AI; what was removed goes to the log. */
export function cleanUntrusted(text: string, origin: string): string {
  if (process.env.GUARDRAILS === "off") return text;
  const r = scrubInjection(text);
  if (r.removed.length) reportGuardEvent({ kind: "injection", category: "prompt_injection", by: "rules", excerpt: r.removed.join(" … "), origin: origin.slice(0, 300) });
  return r.text;
}
