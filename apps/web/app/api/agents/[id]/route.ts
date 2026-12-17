import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { agentInputSchema } from "@sahu/shared";
import { deleteAgent, getUsableAgent, toAgentInfo, updateAgent } from "@/lib/agents/repo";
import { getDb } from "@/lib/db/client";
import { jsonError, parseBody, rejectCrossSite, requireUser, serverError } from "@/lib/http/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };
const notFound = () => jsonError(404, "Agent not found");

export async function GET(req: NextRequest, { params }: Ctx) {
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return notFound();
  try {
    const a = await getUsableAgent(getDb(), auth.user.id, id);
    return a ? NextResponse.json({ agent: toAgentInfo(a, auth.user.id) }) : notFound();
  } catch (err) {
    return serverError(err, "api/agents/[id] GET");
  }
}

export async function PUT(req: NextRequest, { params }: Ctx) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return notFound();
  const body = await parseBody(req, agentInputSchema);
  if (!body.ok) return body.response;
  try {
    const r = await updateAgent(getDb(), auth.user.id, id, body.data);
    return r.ok ? NextResponse.json({ agent: toAgentInfo(r.agent, auth.user.id) }) : notFound();
  } catch (err) {
    return serverError(err, "api/agents/[id] PUT");
  }
}

export async function DELETE(req: NextRequest, { params }: Ctx) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return notFound();
  try {
    return (await deleteAgent(getDb(), auth.user.id, id)) ? NextResponse.json({ ok: true }) : notFound();
  } catch (err) {
    return serverError(err, "api/agents/[id] DELETE");
  }
}
