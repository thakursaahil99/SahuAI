import "server-only";
import { cookies } from "next/headers";
import { cache } from "react";
import type { NextResponse } from "next/server";
import { getDb, isDatabaseConfigured } from "@/lib/db/client";
import type { User } from "@/lib/db/schema";
import { getEnv } from "@/lib/env";
import { ACCESS_COOKIE, clearedSessionCookies, isHttpsRequest, sessionCookies } from "./cookies";
import { findUserById, type SessionTokens } from "./service";
import { signAccessToken, verifyAccessToken } from "./tokens";

export class AuthNotConfiguredError extends Error {
  constructor() {
    super("Set DATABASE_URL and AUTH_SECRET in .env to enable login");
    this.name = "AuthNotConfiguredError";
  }
}

export function isAuthConfigured(): boolean {
  return isDatabaseConfigured() && Boolean(getEnv().AUTH_SECRET);
}

export function getAuthSecret(): string {
  const secret = getEnv().AUTH_SECRET;
  if (!secret || !isDatabaseConfigured()) throw new AuthNotConfiguredError();
  return secret;
}

/**
 * Resolves an access token to the current user row. The JWT proves who it is;
 * the DB lookup makes deleted users lose access immediately and gives us fresh
 * name/role/settings.
 */
async function userFromAccessToken(token: string | undefined): Promise<User | null> {
  if (!isAuthConfigured()) return null;
  const claims = await verifyAccessToken(token, getAuthSecret());
  if (!claims) return null;
  return findUserById(getDb(), claims.userId);
}

/** Server components / server actions. Cached per request. */
export const getCurrentUser = cache(async (): Promise<User | null> => {
  const jar = await cookies();
  return userFromAccessToken(jar.get(ACCESS_COOKIE)?.value);
});

/** Route handlers. */
export function getRequestUser(req: { cookies: { get(name: string): { value: string } | undefined } }): Promise<User | null> {
  return userFromAccessToken(req.cookies.get(ACCESS_COOKIE)?.value);
}

/** Puts fresh session cookies on a response after login / signup / refresh. */
export async function attachSession(res: NextResponse, req: Request, session: SessionTokens): Promise<void> {
  const accessToken = await signAccessToken({ userId: session.user.id, role: session.user.role }, getAuthSecret());
  for (const c of sessionCookies(accessToken, session.refreshToken, isHttpsRequest(req))) {
    res.cookies.set(c.name, c.value, c.options);
  }
}

export function clearSession(res: NextResponse, req: Request): void {
  for (const c of clearedSessionCookies(isHttpsRequest(req))) res.cookies.set(c.name, c.value, c.options);
}
