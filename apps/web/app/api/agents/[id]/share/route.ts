import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { setAgentSharing, toAgentInfo } from "@/lib/agents/repo";
import { getDb } from "@/lib/db/client";
import { jsonError, parseBody, rejectCrossSite, requireUser, serverError } from "@/lib/http/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST { on } → share link on (new token) / off (old links stop working). Owner only. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return jsonError(404, "Agent not found");
  const body = await parseBody(req, z.object({ on: z.boolean() }));
  if (!body.ok) return body.response;
  try {
    const a = await setAgentSharing(getDb(), auth.user.id, id, body.data.on);
    return a ? NextResponse.json({ agent: toAgentInfo(a, auth.user.id) }) : jsonError(404, "Agent not found");
  } catch (err) {
    return serverError(err, "api/agents/[id]/share");
  }
}
