import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { signup } from "@/lib/auth/service";
import type { Db } from "@/lib/db/types";
import { createTestDb } from "@/test/pglite";

const sendNotification = vi.fn();
vi.mock("web-push", () => ({
  default: {
    generateVAPIDKeys: () => ({ publicKey: "pub-key", privateKey: "priv-key" }),
    sendNotification: (...args: unknown[]) => sendNotification(...args),
  },
}));

const { getVapidKeys, listNotifications, markNotificationsRead, notifyUser, savePushSubscription } = await import("./index");

let db: Db;
let close: () => Promise<void>;
let asha: string;
let ravi: string;

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  asha = (await signup(db, { name: "Asha", email: "asha@example.com", password: "pakka-password-1" }, { mode: "open" })).user.id;
  ravi = (await signup(db, { name: "Ravi", email: "ravi@example.com", password: "pakka-password-1" }, { mode: "open" })).user.id;
});
afterAll(() => close());

describe("notifications", () => {
  it("makes VAPID keys once and reuses them", async () => {
    const a = await getVapidKeys(db);
    const b = await getVapidKeys(db);
    expect(a.publicKey).toBe("pub-key");
    expect(b).toEqual(a);
  });

  it("stores in-app notifications per user, counts unread, marks read", async () => {
    await notifyUser(db, asha, { title: "📚 Research ready", body: "Chai — 4 sources", url: "/research/x" });
    const mine = await listNotifications(db, asha);
    expect(mine.unread).toBe(1);
    expect(mine.items[0]!.title).toBe("📚 Research ready");
    expect((await listNotifications(db, ravi)).items).toHaveLength(0);
    await markNotificationsRead(db, asha);
    expect((await listNotifications(db, asha)).unread).toBe(0);
  });

  it("pushes to each subscription and drops dead ones (410)", async () => {
    await savePushSubscription(db, ravi, { endpoint: "https://push.example/alive", keys: { p256dh: "p", auth: "a" } });
    await savePushSubscription(db, ravi, { endpoint: "https://push.example/dead", keys: { p256dh: "p", auth: "a" } });
    sendNotification.mockImplementation(async (sub: { endpoint: string }) => {
      if (sub.endpoint.endsWith("dead")) throw Object.assign(new Error("gone"), { statusCode: 410 });
      return {};
    });
    await notifyUser(db, ravi, { title: "Hi", body: "there" });
    expect(sendNotification).toHaveBeenCalledTimes(2);
    sendNotification.mockClear();
    await notifyUser(db, ravi, { title: "Again", body: "x" });
    expect(sendNotification).toHaveBeenCalledTimes(1);
    expect(sendNotification.mock.calls[0]![0]).toMatchObject({ endpoint: "https://push.example/alive" });
  });
});
