import { NextResponse, type NextRequest } from "next/server";
import { conversationSearchSchema } from "@sahu/shared";
import { listConversations } from "@/lib/conversations/repo";
import { getDb } from "@/lib/db/client";
import { requireUser, serverError, validate } from "@/lib/http/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/conversations?q=search → the user's chats, newest first. Searches titles and message text. */
export async function GET(req: NextRequest) {
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;

  const params = validate(conversationSearchSchema, Object.fromEntries(req.nextUrl.searchParams));
  if (!params.ok) return params.response;

  try {
    const conversations = await listConversations(getDb(), auth.user.id, params.data);
    return NextResponse.json({ conversations }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return serverError(err, "api/conversations");
  }
}
