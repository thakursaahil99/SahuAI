import { z } from "zod";
import { PASSWORD_MAX } from "./auth";

/** Account, settings and memory contracts (build prompt §4.4, §4.6). */

export const THEME_OPTIONS = ["dark", "light", "amoled", "system", "auto"] as const;
export type ThemeOption = (typeof THEME_OPTIONS)[number];

export const MAX_MEMORIES = 50;
export const MAX_MEMORY_CHARS = 300;

export interface AccountSettings {
  theme: ThemeOption;
  searchMode: "auto" | "on" | "off";
  /** Saved facts are remembered and used in answers. */
  memory: boolean;
  /** Opt-in: 👍/👎 data may be used to fine-tune future Sahu models (§8.4). */
  trainingConsent: boolean;
  /** Opt-in (Phase 16): Sahu notices lasting facts in chats and saves them by itself (shown here, editable). */
  autoMemory: boolean;
}

export const DEFAULT_SETTINGS: AccountSettings = {
  theme: "dark",
  searchMode: "auto",
  memory: true,
  trainingConsent: false,
  autoMemory: false,
};

export const updateAccountSchema = z
  .object({
    name: z.string().trim().min(1, "Please enter a name").max(60, "Name can be up to 60 characters").optional(),
    settings: z
      .object({
        theme: z.enum(THEME_OPTIONS),
        searchMode: z.enum(["auto", "on", "off"]),
        memory: z.boolean(),
        trainingConsent: z.boolean(),
        autoMemory: z.boolean(),
      })
      .partial()
      .strict()
      .optional(),
  })
  .strict()
  .refine((v) => v.name !== undefined || v.settings !== undefined, { message: "Nothing to change" });

export type UpdateAccountInput = z.infer<typeof updateAccountSchema>;

export const deleteAccountSchema = z.object({
  password: z.string().min(1, "Please enter your password").max(PASSWORD_MAX),
  /** The user must type this exact word, so it can't happen by a stray click. */
  confirm: z.literal("DELETE", { error: 'Type "DELETE" to confirm' }),
});

export const addMemorySchema = z.object({
  content: z.string().trim().min(1, "Can't remember an empty note").max(MAX_MEMORY_CHARS, `Up to ${MAX_MEMORY_CHARS} characters`),
});

export interface MemoryItem {
  id: string;
  content: string;
  /** "auto" = saved by background memory (Phase 16). */
  source: "manual" | "auto";
  createdAt: string;
}

export const updateMemorySchema = addMemorySchema;
