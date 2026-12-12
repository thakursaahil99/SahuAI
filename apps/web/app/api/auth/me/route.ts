import { NextResponse, type NextRequest } from "next/server";
import { toPublicUser } from "@/lib/auth/service";
import { requireUser } from "@/lib/http/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  return NextResponse.json({ user: toPublicUser(auth.user) }, { headers: { "Cache-Control": "no-store" } });
}
