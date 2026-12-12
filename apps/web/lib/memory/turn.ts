import type { User } from "@/lib/db/schema";
import type { Db } from "@/lib/db/types";
import { parseRememberCommand } from "./extract";
import { addMemory, listMemories } from "./repo";

/**
 * Per chat turn: if the new message says "yaad rakhna …", save that fact;
 * then return all saved facts for the system prompt. Nothing at all happens
 * when the user turned memory off in Settings.
 */
export async function prepareMemories(db: Db, user: Pick<User, "id" | "settings">, newMessage: string | null): Promise<string[]> {
  if (user.settings?.memory === false) return [];
  const fact = newMessage ? parseRememberCommand(newMessage) : null;
  if (fact) await addMemory(db, user.id, fact);
  return (await listMemories(db, user.id)).map((m) => m.content);
}
