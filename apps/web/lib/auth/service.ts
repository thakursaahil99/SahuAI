import { and, count, eq, gt, isNull, lt, or, sql } from "drizzle-orm";
import type { PublicUser, SignupInput, SignupMode } from "@sahu/shared";
import { invites, refreshTokens, users, type User } from "@/lib/db/schema";
import type { Db } from "@/lib/db/types";
import { getDummyHash, hashPassword, verifyPassword } from "./password";
import { REFRESH_TOKEN_TTL_SEC, hashRefreshToken, newRefreshToken } from "./tokens";

/**
 * Account + session logic. Takes the DB as a parameter (no globals) so tests
 * run it against an in-process Postgres (PGlite).
 */

export class AuthError extends Error {
  constructor(
    readonly code:
      | "email_taken"
      | "signup_closed"
      | "invite_required"
      | "invite_invalid"
      | "bad_credentials"
      | "refresh_invalid",
    message: string,
  ) {
    super(message);
    this.name = "AuthError";
  }
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function toPublicUser(u: Pick<User, "id" | "email" | "name" | "role">): PublicUser {
  return { id: u.id, email: u.email, name: u.name, role: u.role };
}

export interface SessionTokens {
  user: PublicUser;
  /** Raw refresh token for the cookie. Only its hash is stored. */
  refreshToken: string;
}

async function issueRefreshToken(db: Db, userId: string, userAgent: string | null, now: Date): Promise<string> {
  const token = newRefreshToken();
  await db.insert(refreshTokens).values({
    userId,
    tokenHash: hashRefreshToken(token),
    expiresAt: new Date(now.getTime() + REFRESH_TOKEN_TTL_SEC * 1000),
    userAgent: userAgent?.slice(0, 300) ?? null,
  });
  return token;
}

// ───────────────────────── signup ─────────────────────────

export async function signup(
  db: Db,
  input: SignupInput,
  opts: { mode: SignupMode; userAgent?: string | null; now?: Date },
): Promise<SessionTokens> {
  const now = opts.now ?? new Date();
  const email = normalizeEmail(input.email);
  // Hash outside the transaction: argon2 is deliberately slow (~50 ms) and we don't want to hold a lock meanwhile.
  const passwordHash = await hashPassword(input.password);

  const user = await db.transaction(async (tx) => {
    // Serialise signups so "first user becomes admin" can't race.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('sahu_signup'))`);

    const [{ n }] = (await tx.select({ n: count() }).from(users)) as [{ n: number }];
    const isFirstUser = Number(n) === 0;

    if (!isFirstUser) {
      if (opts.mode === "closed") throw new AuthError("signup_closed", "New sign-ups are closed right now.");
      if (opts.mode === "invite" && !input.inviteCode) {
        throw new AuthError("invite_required", "An invite code is required to sign up.");
      }
    }

    const existing = await tx.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
    if (existing.length > 0) throw new AuthError("email_taken", "An account with this email already exists. Please log in.");

    const [created] = await tx
      .insert(users)
      .values({ email, passwordHash, name: input.name.trim(), role: isFirstUser ? "admin" : "user" })
      .returning();
    if (!created) throw new Error("user insert returned nothing");

    if (!isFirstUser && opts.mode === "invite") {
      // Claim the code atomically: only an unused, unexpired code matches.
      const claimed = await tx
        .update(invites)
        .set({ usedBy: created.id })
        .where(
          and(
            // Admin-made codes are upper-case; accept them typed in any case.
            eq(invites.code, input.inviteCode!.trim().toUpperCase()),
            isNull(invites.usedBy),
            or(isNull(invites.expiresAt), gt(invites.expiresAt, now)),
          ),
        )
        .returning({ code: invites.code });
      if (claimed.length === 0) throw new AuthError("invite_invalid", "This invite code is invalid, already used, or expired.");
    }
    return created;
  });

  const refreshToken = await issueRefreshToken(db, user.id, opts.userAgent ?? null, now);
  return { user: toPublicUser(user), refreshToken };
}

// ───────────────────────── login ─────────────────────────

export async function login(
  db: Db,
  input: { email: string; password: string },
  opts: { userAgent?: string | null; now?: Date } = {},
): Promise<SessionTokens> {
  const now = opts.now ?? new Date();
  const [user] = await db.select().from(users).where(eq(users.email, normalizeEmail(input.email))).limit(1);

  // Always run one argon2 verify, so unknown emails take as long as wrong passwords.
  const ok = await verifyPassword(user?.passwordHash ?? (await getDummyHash()), input.password);
  if (!user || !ok) throw new AuthError("bad_credentials", "Wrong email or password.");

  // Housekeeping: drop this user's dead tokens so the table doesn't grow forever.
  await db
    .delete(refreshTokens)
    .where(and(eq(refreshTokens.userId, user.id), lt(refreshTokens.expiresAt, now)));

  const refreshToken = await issueRefreshToken(db, user.id, opts.userAgent ?? null, now);
  return { user: toPublicUser(user), refreshToken };
}

// ───────────────────────── refresh (rotation) ─────────────────────────

/**
 * A revoked token presented again within this window is most likely two tabs
 * refreshing at the same moment (both carried the same cookie). Outside it,
 * it's treated as theft: every session of that user is revoked.
 */
export const REFRESH_REUSE_GRACE_MS = 60_000;

export async function rotateRefreshToken(
  db: Db,
  rawToken: string | undefined,
  opts: { userAgent?: string | null; now?: Date } = {},
): Promise<SessionTokens> {
  const now = opts.now ?? new Date();
  if (!rawToken) throw new AuthError("refresh_invalid", "Session not found");

  const [row] = await db
    .select({ token: refreshTokens, user: users })
    .from(refreshTokens)
    .innerJoin(users, eq(users.id, refreshTokens.userId))
    .where(eq(refreshTokens.tokenHash, hashRefreshToken(rawToken)))
    .limit(1);
  if (!row) throw new AuthError("refresh_invalid", "Session not found");

  const { token, user } = row;
  if (token.revokedAt) {
    if (now.getTime() - token.revokedAt.getTime() > REFRESH_REUSE_GRACE_MS) {
      // Reuse of an old token → someone may have copied it. Log the user out everywhere.
      await revokeAllSessions(db, user.id, now);
    }
    throw new AuthError("refresh_invalid", "Session is no longer valid");
  }
  if (token.expiresAt <= now) throw new AuthError("refresh_invalid", "Session expired");

  // Revoke-then-issue; the `revoked_at IS NULL` guard makes a parallel rotation lose cleanly.
  const revoked = await db
    .update(refreshTokens)
    .set({ revokedAt: now })
    .where(and(eq(refreshTokens.id, token.id), isNull(refreshTokens.revokedAt)))
    .returning({ id: refreshTokens.id });
  if (revoked.length === 0) throw new AuthError("refresh_invalid", "Session is no longer valid");

  const refreshToken = await issueRefreshToken(db, user.id, opts.userAgent ?? token.userAgent, now);
  return { user: toPublicUser(user), refreshToken };
}

// ───────────────────────── logout ─────────────────────────

export async function revokeRefreshToken(db: Db, rawToken: string | undefined, now = new Date()): Promise<void> {
  if (!rawToken) return;
  await db
    .update(refreshTokens)
    .set({ revokedAt: now })
    .where(and(eq(refreshTokens.tokenHash, hashRefreshToken(rawToken)), isNull(refreshTokens.revokedAt)));
}

export async function revokeAllSessions(db: Db, userId: string, now = new Date()): Promise<void> {
  await db
    .update(refreshTokens)
    .set({ revokedAt: now })
    .where(and(eq(refreshTokens.userId, userId), isNull(refreshTokens.revokedAt)));
}

export async function findUserById(db: Db, id: string): Promise<User | null> {
  const [u] = await db.select().from(users).where(eq(users.id, id)).limit(1);
  return u ?? null;
}
