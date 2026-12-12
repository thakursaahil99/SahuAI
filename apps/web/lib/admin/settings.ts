import { eq, inArray } from "drizzle-orm";
import type { AppSettingsDto, SignupMode } from "@sahu/shared";
import { appSettings } from "@/lib/db/schema";
import type { Db } from "@/lib/db/types";

/**
 * Runtime settings the admin can change from /admin. A value saved in the
 * `app_settings` table wins; otherwise the .env value (passed in as
 * `defaults`) is used, so a fresh install behaves exactly like before.
 */

const KEYS = ["signupMode", "chatDailyLimit"] as const satisfies readonly (keyof AppSettingsDto)[];

const isSignupMode = (v: unknown): v is SignupMode => v === "open" || v === "invite" || v === "closed";
const isLimit = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 1;

export async function getAppSettings(db: Db, defaults: AppSettingsDto): Promise<AppSettingsDto> {
  const rows = await db.select().from(appSettings).where(inArray(appSettings.key, [...KEYS]));
  const stored = new Map(rows.map((r) => [r.key, r.value]));
  const mode = stored.get("signupMode");
  const limit = stored.get("chatDailyLimit");
  return {
    // Ignore anything malformed rather than breaking sign-up or chat.
    signupMode: isSignupMode(mode) ? mode : defaults.signupMode,
    chatDailyLimit: isLimit(limit) ? limit : defaults.chatDailyLimit,
  };
}

export async function updateAppSettings(
  db: Db,
  adminId: string,
  patch: Partial<AppSettingsDto>,
  defaults: AppSettingsDto,
): Promise<AppSettingsDto> {
  const now = new Date();
  for (const key of KEYS) {
    const value = patch[key];
    if (value === undefined) continue;
    await db
      .insert(appSettings)
      .values({ key, value, updatedAt: now, updatedBy: adminId })
      .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: now, updatedBy: adminId } });
  }
  return getAppSettings(db, defaults);
}

/** Drops a stored override so the .env value applies again. */
export async function resetAppSetting(db: Db, key: keyof AppSettingsDto): Promise<void> {
  await db.delete(appSettings).where(eq(appSettings.key, key));
}
