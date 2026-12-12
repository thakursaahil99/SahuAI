import "server-only";
import type { NextRequest } from "next/server";
import type { AppSettingsDto } from "@sahu/shared";
import { getEnv } from "@/lib/env";
import { jsonError, requireUser, type Authed } from "@/lib/http/api";

/**
 * Admin-only API guard. Non-admins get 404 rather than 403, so the admin API
 * doesn't advertise that it exists.
 */
export async function requireAdmin(req: NextRequest): Promise<Authed> {
  const auth = await requireUser(req);
  if (!auth.ok) return auth;
  if (auth.user.role !== "admin") return { ok: false, response: jsonError(404, "Not found") };
  return auth;
}

/** .env values used when the admin hasn't overridden a setting. */
export function settingsDefaults(): AppSettingsDto {
  const env = getEnv();
  return { signupMode: env.SIGNUP_MODE, chatDailyLimit: env.CHAT_DAILY_LIMIT };
}
