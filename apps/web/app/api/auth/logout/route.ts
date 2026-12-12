import { NextResponse, type NextRequest } from "next/server";
import { REFRESH_COOKIE } from "@/lib/auth/cookies";
import { revokeRefreshToken } from "@/lib/auth/service";
import { clearSession, isAuthConfigured } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { rejectCrossSite } from "@/lib/http/api";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;

  if (isAuthConfigured()) {
    try {
      await revokeRefreshToken(getDb(), req.cookies.get(REFRESH_COOKIE)?.value);
    } catch (err) {
      // Still clear the cookies: logging out must always work from the user's side.
      console.error("[api/auth/logout]", err);
    }
  }
  const res = NextResponse.json({ ok: true });
  clearSession(res, req);
  return res;
}
