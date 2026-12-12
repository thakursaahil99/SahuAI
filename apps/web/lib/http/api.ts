import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import type { z } from "zod";
import { AuthNotConfiguredError, getRequestUser } from "@/lib/auth/session";
import { DatabaseNotConfiguredError } from "@/lib/db/client";
import { DatabaseLockedError } from "@/lib/db/pglite";
import type { User } from "@/lib/db/schema";
import { isSameOrigin } from "./origin";

/** Small helpers so every API route answers errors the same way: `{ error: "<Hinglish message>" }`. */

export function jsonError(status: number, error: string, headers?: HeadersInit): NextResponse {
  return NextResponse.json({ error }, { status, headers });
}

export type Parsed<T> = { ok: true; data: T } | { ok: false; response: NextResponse };

/** Reads + validates a JSON body. */
export async function parseBody<S extends z.ZodType>(req: Request, schema: S): Promise<Parsed<z.output<S>>> {
  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return { ok: false, response: jsonError(400, "Request body is not valid JSON") };
  }
  return validate(schema, json);
}

export function validate<S extends z.ZodType>(schema: S, value: unknown): Parsed<z.output<S>> {
  const parsed = schema.safeParse(value);
  if (parsed.success) return { ok: true, data: parsed.data };
  const first = parsed.error.issues[0];
  // Field-level messages are already friendly Hinglish (see @sahu/shared schemas).
  return { ok: false, response: jsonError(400, first?.message ?? "Invalid request") };
}

/** CSRF guard for state-changing routes (POST/PATCH/DELETE). */
export function rejectCrossSite(req: Request): NextResponse | null {
  return isSameOrigin(req) ? null : jsonError(403, "Cross-site request blocked");
}

export type Authed = { ok: true; user: User } | { ok: false; response: NextResponse };

/** 401 when not logged in (the browser client then calls /api/auth/refresh and retries). */
export async function requireUser(req: NextRequest): Promise<Authed> {
  try {
    const user = await getRequestUser(req);
    if (!user) return { ok: false, response: jsonError(401, "Please log in") };
    return { ok: true, user };
  } catch (err) {
    return { ok: false, response: serverError(err) };
  }
}

/** Maps unexpected errors to a safe 5xx; details stay in the server log. */
export function serverError(err: unknown, where = "api"): NextResponse {
  if (err instanceof AuthNotConfiguredError || err instanceof DatabaseNotConfiguredError) {
    return jsonError(503, "Login/database isn't set up yet — the admin needs to set DATABASE_URL and AUTH_SECRET in .env.");
  }
  if (err instanceof DatabaseLockedError) {
    console.error(`[${where}]`, err.message);
    return jsonError(
      503,
      "Another copy of Sahu AI is already running and using the database. Close the other one (or open the address it runs on) and try again.",
    );
  }
  if (isDbUnavailable(err)) {
    return jsonError(503, "Can't reach the database right now 😴 — please try again in a moment.");
  }
  console.error(`[${where}]`, err);
  return jsonError(500, "Something went wrong 😕 — please try again.");
}

function isDbUnavailable(err: unknown): boolean {
  const code = (err as { code?: unknown; cause?: { code?: unknown } } | null)?.code ??
    (err as { cause?: { code?: unknown } } | null)?.cause?.code;
  return code === "ECONNREFUSED" || code === "ENOTFOUND" || code === "CONNECT_TIMEOUT" || code === "57P03";
}
