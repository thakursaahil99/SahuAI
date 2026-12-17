import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/lib/db/client";
import { rejectCrossSite, requireUser, serverError } from "@/lib/http/api";
import { listNotifications, markNotificationsRead } from "@/lib/notify";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET → my latest notifications + unread count (the 🔔). */
export async function GET(req: NextRequest) {
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  try {
    const { items, unread } = await listNotifications(getDb(), auth.user.id);
    return NextResponse.json(
      {
        unread,
        items: items.map((n) => ({ id: n.id, title: n.title, body: n.body, url: n.url, read: n.readAt !== null, createdAt: n.createdAt.toISOString() })),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    return serverError(err, "api/notifications GET");
  }
}

/** POST → mark all as read. */
export async function POST(req: NextRequest) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  try {
    await markNotificationsRead(getDb(), auth.user.id);
    return new NextResponse(null, { status: 204 });
  } catch (err) {
    return serverError(err, "api/notifications POST");
  }
}
