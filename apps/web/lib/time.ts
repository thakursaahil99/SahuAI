import { DEFAULT_LANG, translator, type Translate } from "@/lib/i18n/messages";

const defaultT = translator(DEFAULT_LANG);

/**
 * "just now", "5 min ago", "3 h ago", "yesterday", "4 days ago", else a short
 * date. Pass the UI translator for Hinglish / हिन्दी; defaults to English.
 */
export function relativeTime(iso: string, now: Date = new Date(), t: Translate = defaultT): string {
  const then = new Date(iso);
  const diffSec = Math.max(0, Math.round((now.getTime() - then.getTime()) / 1000));
  if (Number.isNaN(diffSec)) return "";
  if (diffSec < 60) return t("time.now");
  const min = Math.floor(diffSec / 60);
  if (min < 60) return t("time.min", { n: min });
  const hours = Math.floor(min / 60);
  if (hours < 24 && then.getDate() === now.getDate()) return t("time.hours", { n: hours });

  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const days = Math.ceil((startOfToday - then.getTime()) / 86_400_000);
  if (days <= 1) return t("time.yesterday");
  if (days < 7) return t("time.days", { n: days });
  return then.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    ...(then.getFullYear() !== now.getFullYear() && { year: "numeric" }),
  });
}

/** Set on pages that only logged-in users see; lets public pages quietly resume an expired session. */
export const SESSION_HINT_KEY = "sahu.hasSession";
