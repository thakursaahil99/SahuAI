import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { renameConversationSchema } from "@sahu/shared";
import {
  getConversation,
  listMessages,
  renameConversation,
  softDeleteConversation,
  toStoredMessage,
} from "@/lib/conversations/repo";
import { getDb } from "@/lib/db/client";
import { jsonError, parseBody, rejectCrossSite, requireUser, serverError } from "@/lib/http/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

const NOT_FOUND = "Chat not found.";
const idSchema = z.uuid();

/** A malformed id is simply "not found" (and never reaches Postgres as a bad uuid). */
async function conversationId(ctx: Ctx): Promise<string | null> {
  const { id } = await ctx.params;
  return idSchema.safeParse(id).success ? id : null;
}

/** GET → conversation + messages. */
export async function GET(req: NextRequest, ctx: Ctx) {
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  const id = await conversationId(ctx);
  if (!id) return jsonError(404, NOT_FOUND);

  try {
    const db = getDb();
    const conversation = await getConversation(db, auth.user.id, id);
    if (!conversation) return jsonError(404, NOT_FOUND);
    const messages = (await listMessages(db, auth.user.id, id)).map(toStoredMessage);
    return NextResponse.json(
      { conversation: { id: conversation.id, title: conversation.title, updatedAt: conversation.updatedAt.toISOString() }, messages },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    return serverError(err, "api/conversations/[id]");
  }
}

/** PATCH { title } → rename. */
export async function PATCH(req: NextRequest, ctx: Ctx) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  const id = await conversationId(ctx);
  if (!id) return jsonError(404, NOT_FOUND);

  const body = await parseBody(req, renameConversationSchema);
  if (!body.ok) return body.response;

  try {
    const ok = await renameConversation(getDb(), auth.user.id, id, body.data.title);
    return ok ? NextResponse.json({ ok: true, title: body.data.title }) : jsonError(404, NOT_FOUND);
  } catch (err) {
    return serverError(err, "api/conversations/[id] PATCH");
  }
}

/** DELETE → soft delete (hidden immediately; purged later). */
export async function DELETE(req: NextRequest, ctx: Ctx) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  const id = await conversationId(ctx);
  if (!id) return jsonError(404, NOT_FOUND);

  try {
    const ok = await softDeleteConversation(getDb(), auth.user.id, id);
    return ok ? NextResponse.json({ ok: true }) : jsonError(404, NOT_FOUND);
  } catch (err) {
    return serverError(err, "api/conversations/[id] DELETE");
  }
}
