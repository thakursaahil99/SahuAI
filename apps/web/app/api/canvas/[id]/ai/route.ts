import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { settingsDefaults } from "@/lib/admin/guard";
import { getAppSettings } from "@/lib/admin/settings";
import { CANVAS_ACTIONS, CanvasAiError, runCanvasAi } from "@/lib/canvas/ai";
import { addCanvasVersion, getCanvas, MAX_CANVAS_VERSIONS, toCanvasDto } from "@/lib/canvas/repo";
import { consumeDailyMessage, usageDate } from "@/lib/conversations/repo";
import { getDb } from "@/lib/db/client";
import { getEnv } from "@/lib/env";
import { jsonError, parseBody, rejectCrossSite, requireUser, serverError } from "@/lib/http/api";
import { refuseIfHarmful } from "@/lib/guard/http";
import { getGenerationQueue, getLLMProvider, getModelSetup } from "@/lib/llm";
import { isLLMError } from "@/lib/llm/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z
  .object({
    instruction: z.string().trim().max(500).optional(),
    action: z.enum(CANVAS_ACTIONS).optional(),
    selection: z.object({ start: z.number().int().min(0), end: z.number().int().min(0) }).optional(),
    /** The version the user was looking at; the edit applies to it. */
    baseVersion: z.number().int().min(1).optional(),
  })
  .refine((v) => v.instruction || v.action, { message: "Tell Sahu what to change" });

/** POST → Sahu edits the canvas (new version) or explains the selection. Counts as one chat message. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return jsonError(404, "Canvas not found");
  const body = await parseBody(req, schema);
  if (!body.ok) return body.response;
  const refused = refuseIfHarmful(body.data.instruction, auth.user.id);
  if (refused) return refused;
  try {
    const db = getDb();
    const env = getEnv();
    const found = await getCanvas(db, auth.user.id, id);
    if (!found) return jsonError(404, "Canvas not found");
    if (found.versions.length >= MAX_CANVAS_VERSIONS) return jsonError(409, `This canvas has ${MAX_CANVAS_VERSIONS} versions — copy it into a new canvas to keep going.`);
    const sorted = [...found.versions].sort((a, b) => a.n - b.n);
    const base = (body.data.baseVersion && sorted.find((v) => v.n === body.data.baseVersion)) || sorted.at(-1)!;
    const sel = body.data.selection;
    if (sel && (sel.end > base.content.length || sel.start > sel.end)) return jsonError(400, "The selection doesn't match this version — select again.");

    const { chatDailyLimit } = await getAppSettings(db, settingsDefaults());
    const used = await consumeDailyMessage(db, auth.user.id, usageDate(new Date(), env.APP_TIMEZONE), auth.user.role === "admin" ? null : chatDailyLimit);
    if (used === null) return jsonError(429, `You've used today's ${chatDailyLimit} messages 🙏 — see you tomorrow!`);

    const { choice } = await getModelSetup(db);
    const result = await runCanvasAi(
      { content: base.content, kind: toCanvasDto(found.canvas, []).kind, language: found.canvas.language, ...body.data },
      { provider: getLLMProvider(), queue: getGenerationQueue(), model: choice.main },
      AbortSignal.any([req.signal, AbortSignal.timeout(300_000)]),
    );
    if (result.type === "explain") return NextResponse.json({ explanation: result.text });
    const v = await addCanvasVersion(db, id, { content: result.content, author: "ai", note: result.note });
    if (!v) return NextResponse.json({ version: null, message: "Sahu didn't change anything." });
    return NextResponse.json({ version: { n: v.n, content: v.content, author: v.author, note: v.note, createdAt: v.createdAt.toISOString() } });
  } catch (err) {
    if (err instanceof CanvasAiError) return jsonError(400, err.message);
    if (isLLMError(err)) return jsonError(503, "Sahu's model isn't reachable right now — please try again in a minute.");
    return serverError(err, "api/canvas/[id]/ai");
  }
}
