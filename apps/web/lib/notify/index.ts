import "server-only";
import { and, count, desc, eq, inArray, isNull } from "drizzle-orm";
import webpush from "web-push";
import { appSettings, notifications, pushSubscriptions, type Notification } from "@/lib/db/schema";
import type { Db } from "@/lib/db/types";
import { getEnv } from "@/lib/env";

/**
 * Notifications (build prompt §14.3): an in-app list (the 🔔) and Web Push to every device the
 * user turned it on for. Web Push uses our own VAPID keys (made once, kept in app_settings);
 * the message travels through the browser maker's push service, end-to-end encrypted, as the
 * Web Push standard works. No third-party account or SDK.
 */

const VAPID_KEY = "push.vapid";

interface VapidKeys {
  publicKey: string;
  privateKey: string;
}

let cached: VapidKeys | null = null;

export async function getVapidKeys(db: Db): Promise<VapidKeys> {
  if (cached) return cached;
  const [row] = await db.select().from(appSettings).where(eq(appSettings.key, VAPID_KEY));
  const stored = row?.value as Partial<VapidKeys> | undefined;
  if (stored?.publicKey && stored.privateKey) return (cached = { publicKey: stored.publicKey, privateKey: stored.privateKey });
  const keys = webpush.generateVAPIDKeys();
  await db.insert(appSettings).values({ key: VAPID_KEY, value: keys }).onConflictDoNothing();
  // Another request may have won the race: read back what's stored.
  const [again] = await db.select().from(appSettings).where(eq(appSettings.key, VAPID_KEY));
  return (cached = again?.value as VapidKeys);
}

export interface PushSubscriptionInput {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export async function savePushSubscription(db: Db, userId: string, sub: PushSubscriptionInput): Promise<void> {
  await db
    .insert(pushSubscriptions)
    .values({ userId, endpoint: sub.endpoint, p256dh: sub.keys.p256dh, auth: sub.keys.auth })
    .onConflictDoUpdate({
      target: pushSubscriptions.endpoint,
      set: { userId, p256dh: sub.keys.p256dh, auth: sub.keys.auth },
    });
}

export async function deletePushSubscription(db: Db, userId: string, endpoint: string): Promise<void> {
  await db.delete(pushSubscriptions).where(and(eq(pushSubscriptions.userId, userId), eq(pushSubscriptions.endpoint, endpoint)));
}

export interface NotifyInput {
  title: string;
  body: string;
  /** Same-origin path to open, e.g. /research/<id>. */
  url?: string;
}

/** Saves the notification and pushes it to the user's devices (best effort; dead subscriptions are removed). */
export async function notifyUser(db: Db, userId: string, n: NotifyInput): Promise<Notification> {
  const [row] = await db
    .insert(notifications)
    .values({ userId, title: n.title.slice(0, 200), body: n.body.slice(0, 1000), url: n.url ?? null })
    .returning();

  const subs = await db.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, userId));
  if (subs.length) {
    const keys = await getVapidKeys(db);
    const payload = JSON.stringify({ title: n.title, body: n.body.slice(0, 300), url: n.url ?? "/" });
    const dead: string[] = [];
    await Promise.all(
      subs.map((s) =>
        webpush
          .sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, {
            vapidDetails: { subject: getEnv().PUSH_SUBJECT, publicKey: keys.publicKey, privateKey: keys.privateKey },
            TTL: 24 * 60 * 60,
            timeout: 10_000,
          })
          .catch((err: { statusCode?: number; message?: string }) => {
            if (err.statusCode === 404 || err.statusCode === 410) dead.push(s.id);
            else console.warn("[push] send failed", err.statusCode ?? "", err.message ?? err);
          }),
      ),
    );
    if (dead.length) await db.delete(pushSubscriptions).where(inArray(pushSubscriptions.id, dead));
  }
  return row!;
}

export async function listNotifications(db: Db, userId: string, limit = 30) {
  const [items, [unread]] = await Promise.all([
    db.select().from(notifications).where(eq(notifications.userId, userId)).orderBy(desc(notifications.createdAt)).limit(limit),
    db
      .select({ n: count() })
      .from(notifications)
      .where(and(eq(notifications.userId, userId), isNull(notifications.readAt))),
  ]);
  return { items, unread: unread?.n ?? 0 };
}

export async function markNotificationsRead(db: Db, userId: string): Promise<void> {
  await db
    .update(notifications)
    .set({ readAt: new Date() })
    .where(and(eq(notifications.userId, userId), isNull(notifications.readAt)));
}
