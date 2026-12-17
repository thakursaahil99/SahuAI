import type { Metadata } from "next";
import { toPublicUser } from "@/lib/auth/service";
import { getCurrentUser, isAuthConfigured } from "@/lib/auth/session";
import { ChatShell } from "@/components/chat/chat-shell";
import { SetupNeeded } from "@/components/setup-needed";
import { listConversations } from "@/lib/conversations/repo";
import { getDb } from "@/lib/db/client";
import { getModelSetup } from "@/lib/llm";
import { isSearchConfigured } from "@/lib/search";
import { voiceFeatures } from "@/lib/voice";

export const metadata: Metadata = { title: "Chat · Sahu AI" };
export const dynamic = "force-dynamic";

export default async function ChatLayout({ children }: { children: React.ReactNode }) {
  if (!isAuthConfigured()) return <SetupNeeded />;

  const user = await getCurrentUser();
  // Not logged in: the page itself redirects to the refresh/login flow (it knows the exact URL).
  if (!user) return children;

  const db = getDb();
  const [conversations, agent] = await Promise.all([
    listConversations(db, user.id),
    getModelSetup(db)
      .then((s) => s.capabilities.features.tools.available)
      .catch(() => false),
  ]);
  return (
    <ChatShell user={toPublicUser(user)} features={{ search: isSearchConfigured(), voice: voiceFeatures(), agent }} initialConversations={conversations}>
      {children}
    </ChatShell>
  );
}
