import { and, count, desc, eq, inArray, lt } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin/guard";
import { getDb } from "@/lib/db/client";
import { guardEvents, users } from "@/lib/db/schema";
import { getEnv } from "@/lib/env";
import { GUARD_LABELS } from "@/lib/guard";
import { jsonError, parseBody, rejectCrossSite, serverError } from "@/lib/http/api";
import { getModelSetup } from "@/lib/llm";
import { sameModel } from "@/lib/llm/registry";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PAGE = 50;

/** GET ?open=1&before=ISO → what the guardrails did, newest first. */
export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  try {
    const db = getDb();
    const env = getEnv();
    const beforeRaw = new Date(req.nextUrl.searchParams.get("before") ?? "");
    const before = Number.isNaN(beforeRaw.getTime()) ? null : beforeRaw;
    const openOnly = req.nextUrl.searchParams.get("open") === "1";
    const rows = await db
      .select({ e: guardEvents, email: users.email })
      .from(guardEvents)
      .leftJoin(users, eq(users.id, guardEvents.userId))
      .where(and(openOnly ? eq(guardEvents.reviewed, false) : undefined, before ? lt(guardEvents.createdAt, before) : undefined))
      .orderBy(desc(guardEvents.createdAt))
      .limit(PAGE);
    const [open] = await db.select({ n: count() }).from(guardEvents).where(eq(guardEvents.reviewed, false));
    const { capabilities } = await getModelSetup(db);
    return NextResponse.json({
      on: env.GUARDRAILS === "on",
      model: env.GUARD_MODEL ?? null,
      modelInstalled: env.GUARD_MODEL ? Boolean(capabilities.installedModels?.some((t) => sameModel(t, env.GUARD_MODEL!))) : false,
      open: open?.n ?? 0,
      more: rows.length === PAGE,
      events: rows.map(({ e, email }) => ({
        id: e.id,
        kind: e.kind,
        category: e.category,
        label: e.category === "prompt_injection" ? "Prompt injection" : (GUARD_LABELS[e.category as keyof typeof GUARD_LABELS] ?? e.category),
        by: e.by,
        // Private: the admin sees that help was shown, not to whom.
        email: e.category === "self_harm" ? null : email,
        excerpt: e.excerpt,
        origin: e.origin,
        reviewed: e.reviewed,
        createdAt: e.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    return serverError(err, "api/admin/guard GET");
  }
}

const schema = z.object({ ids: z.array(z.uuid()).min(1).max(PAGE), reviewed: z.boolean() });

/** PATCH { ids, reviewed } → mark as looked at. */
export async function PATCH(req: NextRequest) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  const body = await parseBody(req, schema);
  if (!body.ok) return body.response;
  try {
    const rows = await getDb().update(guardEvents).set({ reviewed: body.data.reviewed }).where(inArray(guardEvents.id, body.data.ids)).returning({ id: guardEvents.id });
    return rows.length ? NextResponse.json({ ok: true }) : jsonError(404, "Not found");
  } catch (err) {
    return serverError(err, "api/admin/guard PATCH");
  }
}
