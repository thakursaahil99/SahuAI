import { NextResponse, type NextRequest } from "next/server";
import { agentInputSchema, MAX_AGENTS_PER_USER } from "@sahu/shared";
import { createAgent, listMyAgents, toAgentInfo } from "@/lib/agents/repo";
import { getDb } from "@/lib/db/client";
import { jsonError, parseBody, rejectCrossSite, requireUser, serverError } from "@/lib/http/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  try {
    const rows = await listMyAgents(getDb(), auth.user.id);
    return NextResponse.json({ agents: rows.map((a) => toAgentInfo(a, auth.user.id)) });
  } catch (err) {
    return serverError(err, "api/agents GET");
  }
}

export async function POST(req: NextRequest) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  const body = await parseBody(req, agentInputSchema);
  if (!body.ok) return body.response;
  try {
    const r = await createAgent(getDb(), auth.user.id, body.data);
    if (!r.ok) return jsonError(409, `You can have up to ${MAX_AGENTS_PER_USER} agents — delete one first.`);
    return NextResponse.json({ agent: toAgentInfo(r.agent, auth.user.id) }, { status: 201 });
  } catch (err) {
    return serverError(err, "api/agents POST");
  }
}
