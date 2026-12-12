import { NextResponse, type NextRequest } from "next/server";
import { REFRESH_COOKIE, safeNextPath } from "@/lib/auth/cookies";
import { AuthError, rotateRefreshToken } from "@/lib/auth/service";
import { attachSession, clearSession, isAuthConfigured } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { jsonError, rejectCrossSite, serverError } from "@/lib/http/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Rotates the refresh token and issues a new access token.
 *   POST → JSON, used by the browser's fetch wrapper after a 401.
 *   GET ?next=/chat/… → redirect, used by middleware when a page load finds an
 *   expired access token (the refresh cookie is only sent to /api/auth/*).
 */

async function rotate(req: NextRequest) {
  return rotateRefreshToken(getDb(), req.cookies.get(REFRESH_COOKIE)?.value, {
    userAgent: req.headers.get("user-agent"),
  });
}

export async function POST(req: NextRequest) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  if (!isAuthConfigured()) return jsonError(503, "Login isn't set up yet");

  try {
    const session = await rotate(req);
    const res = NextResponse.json({ user: session.user });
    await attachSession(res, req, session);
    return res;
  } catch (err) {
    if (err instanceof AuthError) {
      const res = jsonError(401, "Your session has ended — please log in again");
      // Don't clear cookies here: a parallel tab may have just rotated them successfully.
      return res;
    }
    return serverError(err, "api/auth/refresh");
  }
}

export async function GET(req: NextRequest) {
  const next = safeNextPath(req.nextUrl.searchParams.get("next"));
  const loginUrl = new URL(`/login?next=${encodeURIComponent(next)}`, req.url);

  if (!isAuthConfigured() || !req.cookies.get(REFRESH_COOKIE)) {
    return NextResponse.redirect(loginUrl, 303);
  }
  try {
    const session = await rotate(req);
    const res = NextResponse.redirect(new URL(next, req.url), 303);
    await attachSession(res, req, session);
    return res;
  } catch (err) {
    if (!(err instanceof AuthError)) console.error("[api/auth/refresh GET]", err);
    const res = NextResponse.redirect(loginUrl, 303);
    clearSession(res, req);
    return res;
  }
}
