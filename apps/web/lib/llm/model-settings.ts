import { eq, inArray } from "drizzle-orm";
import { appSettings } from "@/lib/db/schema";
import type { Db } from "@/lib/db/types";
import { sameModel } from "./registry";
import type { ModelChoice } from "./router";

/**
 * Which models the app uses: .env (OLLAMA_CHAT_MODEL / OLLAMA_FAST_MODEL) unless the
 * admin picked others in /admin (stored in app_settings, active immediately, no restart).
 * An override for a model that isn't installed is ignored, so a typo can't break chat.
 */

export const MODEL_KEYS = { main: "model.default", fast: "model.fast" } as const;

export interface ModelOverrides {
  main?: string | null;
  fast?: string | null;
}

export async function getModelOverrides(db: Db): Promise<ModelOverrides> {
  const rows = await db.select().from(appSettings).where(inArray(appSettings.key, [MODEL_KEYS.main, MODEL_KEYS.fast]));
  const get = (k: string) => {
    const v = rows.find((r) => r.key === k)?.value;
    // "" is kept: for the fast model it means "explicitly none".
    return typeof v === "string" ? v.trim() : null;
  };
  return { main: get(MODEL_KEYS.main), fast: get(MODEL_KEYS.fast) };
}

/** Pure: env defaults + overrides + what's installed → the models to use. */
export function resolveModelChoice(
  env: { main: string; fast?: string | null; deep?: string | null },
  overrides: ModelOverrides,
  installed: readonly string[] | null,
): ModelChoice {
  const usable = (tag: string | null | undefined): tag is string =>
    Boolean(tag) && (installed === null || installed.some((t) => sameModel(t, tag!)));
  const main = usable(overrides.main) ? overrides.main : env.main;
  // "" stored by the admin = explicitly no fast model.
  const fast = overrides.fast === "" ? null : usable(overrides.fast) ? overrides.fast : env.fast || null;
  return { main, fast, deep: usable(env.deep) ? env.deep : null };
}

/** Saves (or clears, with null) the admin's model choices. */
export async function setModelOverrides(db: Db, adminId: string, patch: ModelOverrides): Promise<void> {
  const now = new Date();
  for (const [field, key] of Object.entries(MODEL_KEYS) as [keyof ModelOverrides, string][]) {
    const value = patch[field];
    if (value === undefined) continue;
    if (value === null) {
      await db.delete(appSettings).where(eq(appSettings.key, key));
      continue;
    }
    await db
      .insert(appSettings)
      .values({ key, value, updatedAt: now, updatedBy: adminId })
      .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: now, updatedBy: adminId } });
  }
}
