import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { ChatApp } from "@/components/chat/chat-app";
import { getCurrentUser, isAuthConfigured } from "@/lib/auth/session";
import { getConversation, listMessages, toStoredMessage } from "@/lib/conversations/repo";
import { getDb } from "@/lib/db/client";
import { getUsableAgent, toAgentInfo } from "@/lib/agents/repo";

export const dynamic = "force-dynamic";

/** /chat = new chat, /chat/<uuid> = saved chat. One route so a new chat can take its URL without remounting. */
export default async function ChatPage({
  params,
  searchParams,
}: {
  params: Promise<{ id?: string[] }>;
  searchParams: Promise<{ agent?: string }>;
}) {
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

  const db = getDb();
  if (!id) {
    // /chat?agent=<id>: a new chat with a custom Sahu Agent (own or shared).
    const { agent: agentId } = await searchParams;
    const agent = agentId && z.uuid().safeParse(agentId).success ? await getUsableAgent(db, user.id, agentId) : null;
    return (
      <ChatApp key={agent ? `new-${agent.id}` : "new"} conversationId={null} initialMessages={[]} agent={agent ? toAgentInfo(agent, user.id) : null} />
    );
  }

  const conversation = await getConversation(db, user.id, id);
  if (!conversation) notFound(); // also when it belongs to someone else
  const [messages, agent] = await Promise.all([
    listMessages(db, user.id, id).then((rows) => rows.map(toStoredMessage)),
    conversation.agentId ? getUsableAgent(db, user.id, conversation.agentId) : null,
  ]);

  return (
    <ChatApp
      key={id}
      conversationId={id}
      initialMessages={messages}
      title={conversation.title}
      agent={agent ? toAgentInfo(agent, user.id) : null}
    />
  );
}
