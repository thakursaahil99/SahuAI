import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { loginSchema, signupSchema } from "@sahu/shared";
import { invites, refreshTokens } from "@/lib/db/schema";
import type { Db } from "@/lib/db/types";
import { createTestDb } from "@/test/pglite";
import { safeNextPath } from "./cookies";
import { hashPassword, verifyPassword } from "./password";
import {
  AuthError,
  REFRESH_REUSE_GRACE_MS,
  login,
  revokeRefreshToken,
  rotateRefreshToken,
  signup,
} from "./service";
import { hashRefreshToken, signAccessToken, verifyAccessToken } from "./tokens";

const SECRET = "test-secret-0123456789abcdef0123456789abcdef";

describe("password hashing", () => {
  it("uses argon2id and verifies only the right password", async () => {
    const h = await hashPassword("sahi-password-123");
    expect(h.startsWith("$argon2id$")).toBe(true);
    expect(h).not.toContain("sahi-password-123");
    expect(await verifyPassword(h, "sahi-password-123")).toBe(true);
    expect(await verifyPassword(h, "galat-password")).toBe(false);
    expect(await verifyPassword("not-a-hash", "x")).toBe(false);
  });
});

describe("access tokens (JWT)", () => {
  it("round-trips claims and expires after 15 minutes", async () => {
    const now = new Date("2026-12-11T10:00:00Z");
    const t = await signAccessToken({ userId: "u1", role: "admin" }, SECRET, now);
    expect(await verifyAccessToken(t, SECRET, now)).toEqual({ userId: "u1", role: "admin" });
    expect(await verifyAccessToken(t, SECRET, new Date(now.getTime() + 14 * 60_000))).not.toBeNull();
    expect(await verifyAccessToken(t, SECRET, new Date(now.getTime() + 16 * 60_000))).toBeNull();
  });

  it("rejects forged or tampered tokens", async () => {
    const t = await signAccessToken({ userId: "u1", role: "user" }, SECRET);
    expect(await verifyAccessToken(t, "another-secret-0123456789abcdef0123456789")).toBeNull();
    const [h, p, s] = t.split(".");
    const forgedPayload = Buffer.from(JSON.stringify({ sub: "u1", role: "admin" })).toString("base64url");
    expect(await verifyAccessToken(`${h}.${forgedPayload}.${s}`, SECRET)).toBeNull();
    expect(await verifyAccessToken(`${h}.${p}.`, SECRET)).toBeNull();
    // alg=none must never be accepted.
    const none = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url");
    expect(await verifyAccessToken(`${none}.${p}.`, SECRET)).toBeNull();
    expect(await verifyAccessToken(undefined, SECRET)).toBeNull();
  });
});

describe("safeNextPath (open-redirect guard)", () => {
  it("allows only same-site relative paths", () => {
    expect(safeNextPath("/chat/abc")).toBe("/chat/abc");
    expect(safeNextPath("//evil.com")).toBe("/chat");
    expect(safeNextPath("/\\evil.com")).toBe("/chat");
    expect(safeNextPath("https://evil.com")).toBe("/chat");
    expect(safeNextPath("/api/auth/logout")).toBe("/chat");
    expect(safeNextPath(null)).toBe("/chat");
  });
});

describe("auth schemas", () => {
  it("normalises input and enforces password length", () => {
    expect(signupSchema.parse({ name: " Sahil ", email: " A@B.com ", password: "12345678" })).toMatchObject({
      name: "Sahil",
      email: "A@B.com",
    });
    expect(signupSchema.safeParse({ name: "x", email: "a@b.com", password: "short" }).success).toBe(false);
    expect(signupSchema.safeParse({ name: "x", email: "not-an-email", password: "12345678" }).success).toBe(false);
    expect(loginSchema.safeParse({ email: "a@b.com", password: "" }).success).toBe(false);
  });
});

describe("auth service (real Postgres via PGlite)", () => {
  let db: Db;
  let close: () => Promise<void>;

  beforeAll(async () => {
    ({ db, close } = await createTestDb());
  });
  afterAll(async () => {
    await close();
  });

  const pw = "pakka-password-1";

  it("first signup becomes admin even when signups are closed; next ones follow the mode", async () => {
    const first = await signup(db, { name: "Sahil", email: "Sahil@Example.com", password: pw }, { mode: "closed" });
    expect(first.user).toMatchObject({ role: "admin", email: "sahil@example.com" });
    expect(first.refreshToken.length).toBeGreaterThan(30);

    await expect(signup(db, { name: "B", email: "b@example.com", password: pw }, { mode: "closed" })).rejects.toMatchObject({
      code: "signup_closed",
    });

    const second = await signup(db, { name: "Asha", email: "asha@example.com", password: pw }, { mode: "open" });
    expect(second.user.role).toBe("user");
  });

  it("rejects duplicate emails case-insensitively", async () => {
    await expect(signup(db, { name: "X", email: "ASHA@example.com", password: pw }, { mode: "open" })).rejects.toMatchObject({
      code: "email_taken",
    });
  });

  it("invite mode: needs a valid, unused, unexpired code, and uses it up", async () => {
    await db.insert(invites).values([
      { code: "GOOD-CODE" },
      { code: "OLD-CODE", expiresAt: new Date("2020-01-01") },
    ]);
    const mode = { mode: "invite" as const };
    await expect(signup(db, { name: "C", email: "c@example.com", password: pw }, mode)).rejects.toMatchObject({
      code: "invite_required",
    });
    await expect(
      signup(db, { name: "C", email: "c@example.com", password: pw, inviteCode: "OLD-CODE" }, mode),
    ).rejects.toMatchObject({ code: "invite_invalid" });

    const ok = await signup(db, { name: "C", email: "c@example.com", password: pw, inviteCode: "GOOD-CODE" }, mode);
    const [row] = await db.select().from(invites).where(eq(invites.code, "GOOD-CODE"));
    expect(row?.usedBy).toBe(ok.user.id);

    // Used once → second use fails, and the failed signup leaves no account behind.
    await expect(
      signup(db, { name: "D", email: "d@example.com", password: pw, inviteCode: "GOOD-CODE" }, mode),
    ).rejects.toMatchObject({ code: "invite_invalid" });
    await expect(login(db, { email: "d@example.com", password: pw })).rejects.toBeInstanceOf(AuthError);
  });

  it("login: right password works, wrong password / unknown email give the same error", async () => {
    const s = await login(db, { email: "  SAHIL@example.com", password: pw });
    expect(s.user.name).toBe("Sahil");
    const wrong = await login(db, { email: "sahil@example.com", password: "nope-nope" }).catch((e: AuthError) => e);
    const unknown = await login(db, { email: "nobody@example.com", password: pw }).catch((e: AuthError) => e);
    expect(wrong).toBeInstanceOf(AuthError);
    expect(unknown).toBeInstanceOf(AuthError);
    expect((wrong as AuthError).message).toBe((unknown as AuthError).message);
  });

  it("stores only a hash of refresh tokens", async () => {
    const s = await login(db, { email: "asha@example.com", password: pw });
    const rows = await db.select().from(refreshTokens);
    expect(rows.some((r) => r.tokenHash === s.refreshToken)).toBe(false);
    expect(rows.some((r) => r.tokenHash === hashRefreshToken(s.refreshToken))).toBe(true);
  });

  it("refresh rotates: the new token works, the old one doesn't", async () => {
    const s = await login(db, { email: "asha@example.com", password: pw });
    const r1 = await rotateRefreshToken(db, s.refreshToken);
    expect(r1.user.email).toBe("asha@example.com");
    expect(r1.refreshToken).not.toBe(s.refreshToken);
    await expect(rotateRefreshToken(db, s.refreshToken)).rejects.toMatchObject({ code: "refresh_invalid" });
    const r2 = await rotateRefreshToken(db, r1.refreshToken);
    expect(r2.user.id).toBe(r1.user.id);
  });

  it("reusing an old refresh token after the grace window logs the user out everywhere", async () => {
    const t0 = new Date("2026-12-11T10:00:00Z");
    const s = await login(db, { email: "c@example.com", password: pw }, { now: t0 });
    const other = await login(db, { email: "c@example.com", password: pw }, { now: t0 }); // second device
    const rotated = await rotateRefreshToken(db, s.refreshToken, { now: t0 });

    const later = new Date(t0.getTime() + REFRESH_REUSE_GRACE_MS + 1000);
    await expect(rotateRefreshToken(db, s.refreshToken, { now: later })).rejects.toMatchObject({ code: "refresh_invalid" });
    // Theft response: every session of that user is revoked.
    await expect(rotateRefreshToken(db, rotated.refreshToken, { now: later })).rejects.toBeInstanceOf(AuthError);
    await expect(rotateRefreshToken(db, other.refreshToken, { now: later })).rejects.toBeInstanceOf(AuthError);
  });

  it("expired and logged-out tokens are rejected", async () => {
    const s = await login(db, { email: "sahil@example.com", password: pw });
    const in31Days = new Date(Date.now() + 31 * 24 * 3600_000);
    await expect(rotateRefreshToken(db, s.refreshToken, { now: in31Days })).rejects.toMatchObject({ code: "refresh_invalid" });

    const s2 = await login(db, { email: "sahil@example.com", password: pw });
    await revokeRefreshToken(db, s2.refreshToken);
    await expect(rotateRefreshToken(db, s2.refreshToken)).rejects.toMatchObject({ code: "refresh_invalid" });
    await expect(rotateRefreshToken(db, undefined)).rejects.toMatchObject({ code: "refresh_invalid" });
  });
});
