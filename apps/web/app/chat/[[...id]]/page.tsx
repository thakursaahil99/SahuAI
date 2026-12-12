import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { ChatApp } from "@/components/chat/chat-app";
import { getCurrentUser, isAuthConfigured } from "@/lib/auth/session";
import { getConversation, listMessages, toStoredMessage } from "@/lib/conversations/repo";
import { getDb } from "@/lib/db/client";

export const dynamic = "force-dynamic";

/** /chat = new chat, /chat/<uuid> = saved chat. One route so a new chat can take its URL without remounting. */
export default async function ChatPage({ params }: { params: Promise<{ id?: string[] }> }) {
  if (!isAuthConfigured()) return null; // layout shows the setup screen

  const { id: parts } = await params;
  if (parts && parts.length > 1) notFound();
  const id = parts?.[0];
  if (id !== undefined && !z.uuid().safeParse(id).success) notFound();

  const user = await getCurrentUser();
  if (!user) {
    // Access token missing/expired → try the refresh cookie, then come back here (or go to /login).
    const here = id ? `/chat/${id}` : "/chat";
    redirect(`/api/auth/refresh?next=${encodeURIComponent(here)}`);
  }

  if (!id) return <ChatApp key="new" conversationId={null} initialMessages={[]} />;

  const db = getDb();
  const conversation = await getConversation(db, user.id, id);
  if (!conversation) notFound(); // also when it belongs to someone else
  const messages = (await listMessages(db, user.id, id)).map(toStoredMessage);

  return <ChatApp key={id} conversationId={id} initialMessages={messages} title={conversation.title} />;
}
