import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { jsonError, parseBody, rejectCrossSite, requireUser, serverError } from "@/lib/http/api";
import { MAX_TOKENS_PER_USER, createApiToken, listApiTokens, toTokenDto } from "@/lib/mcp/tokens";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const createSchema = z.object({ name: z.string().trim().min(1).max(60) });

/** GET /api/account/tokens → the user's MCP access tokens (never the secret itself). */
export async function GET(req: NextRequest) {
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  try {
    const rows = await listApiTokens(getDb(), auth.user.id);
    return NextResponse.json({ tokens: rows.map(toTokenDto) });
  } catch (err) {
    return serverError(err, "api/account/tokens GET");
  }
}

/** POST /api/account/tokens { name } → a new token; the plain value is in this response only. */
export async function POST(req: NextRequest) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  const body = await parseBody(req, createSchema);
  if (!body.ok) return body.response;
  try {
    const made = await createApiToken(getDb(), auth.user.id, body.data.name);
    if (made === "full") return jsonError(400, `You can have up to ${MAX_TOKENS_PER_USER} tokens. Delete one first.`);
    return NextResponse.json({ token: made.token, item: toTokenDto(made.row) }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return serverError(err, "api/account/tokens POST");
  }
}
