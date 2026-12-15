/**
 * Answers being generated right now, so the Stop button can cancel one.
 *
 * A dropped connection (phone screen locks, Wi-Fi ↔ mobile data, a tunnel hiccup)
 * no longer cancels the answer: it is finished and saved, and the app fetches it
 * from the conversation. Only an explicit Stop (POST /api/chat/stop) aborts it.
 */

interface Active {
  userId: string;
  abort: AbortController;
}

const g = globalThis as unknown as { __sahuActiveChats?: Map<string, Active> };
const active = (g.__sahuActiveChats ??= new Map());

export function registerGeneration(messageId: string, userId: string, abort: AbortController): void {
  active.set(messageId, { userId, abort });
}

export function unregisterGeneration(messageId: string): void {
  active.delete(messageId);
}

/** Stops the user's own running answer. False if it isn't running (finished, or someone else's). */
export function stopGeneration(messageId: string, userId: string): boolean {
  const entry = active.get(messageId);
  if (!entry || entry.userId !== userId) return false;
  entry.abort.abort();
  active.delete(messageId);
  return true;
}
