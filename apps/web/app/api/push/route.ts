import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { parseBody, rejectCrossSite, requireUser, serverError } from "@/lib/http/api";
import { deletePushSubscription, getVapidKeys, savePushSubscription } from "@/lib/notify";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const subSchema = z.object({
  endpoint: z.url().max(1000).refine((u) => u.startsWith("https://"), "Push endpoints are https"),
  keys: z.object({ p256dh: z.string().min(10).max(200), auth: z.string().min(8).max(100) }),
});

/** GET → our public VAPID key (needed by the browser to subscribe). */
export async function GET(req: NextRequest) {
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  try {
    return NextResponse.json({ publicKey: (await getVapidKeys(getDb())).publicKey });
  } catch (err) {
    return serverError(err, "api/push GET");
  }
}

/** POST <PushSubscription JSON> → notifications on this device. */
export async function POST(req: NextRequest) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  const body = await parseBody(req, subSchema);
  if (!body.ok) return body.response;
  try {
    await savePushSubscription(getDb(), auth.user.id, body.data);
    return new NextResponse(null, { status: 204 });
  } catch (err) {
    return serverError(err, "api/push POST");
  }
}

/** DELETE { endpoint } → stop notifications on this device. */
export async function DELETE(req: NextRequest) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  const body = await parseBody(req, z.object({ endpoint: z.string().max(1000) }));
  if (!body.ok) return body.response;
  try {
    await deletePushSubscription(getDb(), auth.user.id, body.data.endpoint);
    return new NextResponse(null, { status: 204 });
  } catch (err) {
    return serverError(err, "api/push DELETE");
  }
}
