import { DEFAULT_LANG, translator, type MessageKey } from "@/lib/i18n/messages";

/** Which greeting fits this hour (build prompt §11.3: "Shubh prabhat, Sahil 👋"). */
export function greetingKey(hour: number): MessageKey {
  if (hour < 5) return "greet.late";
  if (hour < 12) return "greet.morning";
  if (hour < 17) return "greet.day";
  if (hour < 21) return "greet.evening";
  return "greet.night";
}

const defaultT = translator(DEFAULT_LANG);

/** Greeting in the default UI language (chat empty state). UI code with i18n uses t(greetingKey(h)). */
export function greetingFor(hour: number): string {
  return defaultT(greetingKey(hour));
}

export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? name;
}

/**
 * Hand-off of a prompt typed on the Home screen to the chat page. Kept in
 * sessionStorage (this tab only, cleared on read) rather than the URL, so the
 * question never lands in browser history or server access logs.
 */
const PENDING_KEY = "sahu.pendingPrompt";

export function setPendingPrompt(text: string, opts: { deepThink?: boolean } = {}): void {
  try {
    sessionStorage.setItem(PENDING_KEY, JSON.stringify({ text, deepThink: Boolean(opts.deepThink) }));
  } catch {
    /* storage disabled: the user just retypes it */
  }
}

export function takePendingPrompt(): { text: string; deepThink: boolean } | null {
  try {
    const raw = sessionStorage.getItem(PENDING_KEY);
    sessionStorage.removeItem(PENDING_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as { text?: unknown; deepThink?: unknown };
    return typeof v.text === "string" && v.text.trim() ? { text: v.text, deepThink: v.deepThink === true } : null;
  } catch {
    return null;
  }
}
