import { NextResponse, type NextRequest } from "next/server";
import { loginSchema } from "@sahu/shared";
import { AuthError, login, normalizeEmail } from "@/lib/auth/service";
import { attachSession, getAuthSecret } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { getEnv } from "@/lib/env";
import { jsonError, parseBody, rejectCrossSite, serverError } from "@/lib/http/api";
import { clientIp } from "@/lib/http/client-ip";
import { getAuthLimiters } from "@/lib/ratelimit";

export const runtime = "nodejs";

/** §12: 5 failed logins per 15 min per IP (+ 10 per account). A successful login clears the IP's counter. */
export async function POST(req: NextRequest) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;

  const body = await parseBody(req, loginSchema);
  if (!body.ok) return body.response;

  const env = getEnv();
  const { loginByIp, loginByEmail } = getAuthLimiters({ loginFailsPerIp: env.LOGIN_FAILS_PER_IP, signupsPerIpPerHour: env.SIGNUPS_PER_IP_PER_HOUR });
  const ipKey = clientIp(req, env.TRUSTED_IP_HEADER, env.PROXY_SECRET);
  const emailKey = normalizeEmail(body.data.email);

  const limited = [loginByIp.check(ipKey), loginByEmail.check(emailKey)].find((r) => !r.ok);
  if (limited) {
    const minutes = Math.max(1, Math.ceil(limited.retryAfterSec / 60));
    return jsonError(429, `Too many failed attempts 🔒 — try again in ${minutes} minute(s).`, {
      "Retry-After": String(limited.retryAfterSec),
    });
  }

  try {
    getAuthSecret();
    const session = await login(getDb(), body.data, { userAgent: req.headers.get("user-agent") });
    loginByIp.reset(ipKey);
    const res = NextResponse.json({ user: session.user });
    await attachSession(res, req, session);
    return res;
  } catch (err) {
    if (err instanceof AuthError) {
      loginByIp.hit(ipKey);
      loginByEmail.hit(emailKey);
      return jsonError(401, err.message);
    }
    return serverError(err, "api/auth/login");
  }
}
