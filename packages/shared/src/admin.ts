import { z } from "zod";
import type { SignupMode, UserRole } from "./auth";

/** Admin dashboard contracts (build prompt §4.7, Phase 8). */

export const MAX_DAILY_LIMIT = 10_000;

export interface AppSettingsDto {
  signupMode: SignupMode;
  /** Messages per user per day (admins are exempt). */
  chatDailyLimit: number;
}

export const updateAppSettingsSchema = z
  .object({
    signupMode: z.enum(["open", "invite", "closed"]),
    chatDailyLimit: z.number().int().min(1, "The limit must be at least 1").max(MAX_DAILY_LIMIT, `At most ${MAX_DAILY_LIMIT}`),
  })
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: "Nothing to change" });

export const createInvitesSchema = z.object({
  count: z.number().int().min(1).max(20).default(1),
  /** null = never expires. */
  expiresInDays: z.number().int().min(1).max(90).nullable().default(7),
});

export const setRoleSchema = z.object({ role: z.enum(["user", "admin"]) });

export const feedbackQuerySchema = z.object({
  value: z.enum(["all", "up", "down"]).default("all"),
  limit: z.coerce.number().int().min(1).max(100).default(30),
  /** ISO timestamp: return items rated before this (pagination). */
  before: z.iso.datetime().optional(),
});

export interface DailyPoint {
  /** YYYY-MM-DD in the app time zone. */
  date: string;
  messages: number;
  activeUsers: number;
}

export interface AdminOverview {
  totals: { users: number; admins: number; conversations: number; messages: number; documents: number };
  /** Oldest → newest, one point per day, zeros filled in. */
  daily: DailyPoint[];
  /** Assistant answers over the last 7 days. */
  performance: { answers: number; avgLatencyMs: number | null; tokensPerSec: number | null };
  feedback: { up: number; down: number; consentingUsers: number };
  dbSizeBytes: number | null;
  settings: AppSettingsDto;
}

export interface AdminUserRow {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  createdAt: string;
  conversations: number;
  messages: number;
  /** Last day with activity (YYYY-MM-DD), or null. */
  lastActive: string | null;
  trainingConsent: boolean;
}

export interface InviteRow {
  code: string;
  createdAt: string;
  expiresAt: string | null;
  usedByEmail: string | null;
  status: "active" | "used" | "expired";
}

export interface FeedbackItem {
  messageId: string;
  value: 1 | -1;
  question: string | null;
  answer: string;
  betterAnswer: string | null;
  conversationTitle: string;
  userEmail: string;
  trainingConsent: boolean;
  createdAt: string;
}
