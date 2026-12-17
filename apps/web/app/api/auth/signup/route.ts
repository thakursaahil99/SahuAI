import { NextResponse, type NextRequest } from "next/server";
import { signupSchema } from "@sahu/shared";
import { AuthError, signup } from "@/lib/auth/service";
import { attachSession, getAuthSecret } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { settingsDefaults } from "@/lib/admin/guard";
import { getAppSettings } from "@/lib/admin/settings";
import { getEnv } from "@/lib/env";
import { jsonError, parseBody, rejectCrossSite, serverError } from "@/lib/http/api";
import { clientIp } from "@/lib/http/client-ip";
import { getAuthLimiters } from "@/lib/ratelimit";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;

  const env = getEnv();
  const ipKey = clientIp(req, env.TRUSTED_IP_HEADER, env.PROXY_SECRET);
  const { signupByIp } = getAuthLimiters({ loginFailsPerIp: env.LOGIN_FAILS_PER_IP, signupsPerIpPerHour: env.SIGNUPS_PER_IP_PER_HOUR });
  const limit = signupByIp.check(ipKey);
  if (!limit.ok) {
    return jsonError(429, "Too many sign-ups. Please try again in a little while.", { "Retry-After": String(limit.retryAfterSec) });
  }

  const body = await parseBody(req, signupSchema);
  if (!body.ok) return body.response;

  try {
    getAuthSecret(); // fail fast with a clear 503 if auth isn't configured
    signupByIp.hit(ipKey);
    const db = getDb();
    const { signupMode } = await getAppSettings(db, settingsDefaults()); // admin toggle, .env fallback
    const session = await signup(db, body.data, { mode: signupMode, userAgent: req.headers.get("user-agent") });
    const res = NextResponse.json({ user: session.user }, { status: 201 });
    await attachSession(res, req, session);
    return res;
  } catch (err) {
    if (err instanceof AuthError) {
      const status = err.code === "email_taken" ? 409 : 403;
      return jsonError(status, err.message);
    }
    return serverError(err, "api/auth/signup");
  }
}
