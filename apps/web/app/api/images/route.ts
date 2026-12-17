import { and, count, eq, gte } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { toolCalls } from "@/lib/db/schema";
import { getEnv } from "@/lib/env";
import { jsonError, parseBody, rejectCrossSite, requireUser } from "@/lib/http/api";
import { refuseIfHarmful } from "@/lib/guard/http";
import { generateImage, IMAGE_GEN_TOOL } from "@/lib/imagegen";
import { getModelSetup } from "@/lib/llm";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SIZES = { square: [1024, 1024], portrait: [768, 1152], landscape: [1152, 768] } as const;
const schema = z.object({
  prompt: z.string().trim().min(3, "Describe the picture in a few words").max(1000),
  size: z.enum(["square", "portrait", "landscape"]).default("square"),
});

/** POST { prompt, size } → { image: data:image/png;base64,… } (🎨 Phase 14; only when the image service is up). */
export async function POST(req: NextRequest) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  const body = await parseBody(req, schema);
  if (!body.ok) return body.response;
  const refused = refuseIfHarmful(body.data.prompt, auth.user.id);
  if (refused) return refused;

  const env = getEnv();
  const db = getDb();
  const { capabilities } = await getModelSetup(db);
  if (!env.IMAGE_GEN_URL || !capabilities.features.imageGeneration.available) {
    return jsonError(503, "Image generation isn't available on this server (it needs a GPU with 8 GB+).");
  }
  if (auth.user.role !== "admin") {
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const [row] = await db
      .select({ n: count() })
      .from(toolCalls)
      .where(and(eq(toolCalls.userId, auth.user.id), eq(toolCalls.tool, IMAGE_GEN_TOOL), gte(toolCalls.createdAt, since)));
    if ((row?.n ?? 0) >= env.IMAGES_PER_DAY) return jsonError(429, `You've made ${env.IMAGES_PER_DAY} images today — try again tomorrow.`);
  }

  const [width, height] = SIZES[body.data.size];
  const started = Date.now();
  try {
    const out = await generateImage(
      { url: env.IMAGE_GEN_URL, token: env.IMAGE_GEN_TOKEN },
      { prompt: body.data.prompt, width, height },
      AbortSignal.any([req.signal, AbortSignal.timeout(180_000)]),
    );
    await db.insert(toolCalls).values({ userId: auth.user.id, tool: IMAGE_GEN_TOOL, ok: true, durationMs: Date.now() - started });
    return NextResponse.json({ image: `data:image/png;base64,${out.png}`, model: out.model, seconds: out.seconds });
  } catch (err) {
    console.error("[api/images]", err instanceof Error ? err.message : err);
    await db
      .insert(toolCalls)
      .values({ userId: auth.user.id, tool: IMAGE_GEN_TOOL, ok: false, durationMs: Date.now() - started })
      .catch(() => undefined);
    return jsonError(502, "The image couldn't be made right now — please try again.");
  }
}
