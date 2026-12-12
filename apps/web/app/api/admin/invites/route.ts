import { NextResponse, type NextRequest } from "next/server";
import { createInvitesSchema } from "@sahu/shared";
import { requireAdmin } from "@/lib/admin/guard";
import { createInvites, listInvites } from "@/lib/admin/invites";
import { getDb } from "@/lib/db/client";
import { parseBody, rejectCrossSite, serverError } from "@/lib/http/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "no-store" };

/** GET /api/admin/invites → recent codes with their status. */
export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  try {
    return NextResponse.json({ invites: await listInvites(getDb()) }, { headers: noStore });
  } catch (err) {
    return serverError(err, "api/admin/invites GET");
  }
}

/** POST /api/admin/invites { count, expiresInDays } → new single-use codes. */
export async function POST(req: NextRequest) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  const body = await parseBody(req, createInvitesSchema);
  if (!body.ok) return body.response;
  try {
    const codes = await createInvites(getDb(), auth.user.id, body.data);
    return NextResponse.json({ codes }, { status: 201, headers: noStore });
  } catch (err) {
    return serverError(err, "api/admin/invites POST");
  }
}
