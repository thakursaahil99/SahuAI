import type { NextResponse } from "next/server";
import { getEnv } from "@/lib/env";
import { jsonError } from "@/lib/http/api";
import { reportGuardEvent } from "./events";
import { checkInputRules, gentleMessage } from "./rules";

/** For the non-chat features (research, images, canvas, scheduled tasks): a kind 400 for clearly harmful requests. */
export function refuseIfHarmful(text: string | undefined, userId: string): NextResponse | null {
  if (!text || getEnv().GUARDRAILS === "off") return null;
  const category = checkInputRules(text);
  if (!category) return null;
  reportGuardEvent({ kind: "input", category, by: "rules", userId, excerpt: text });
  return jsonError(400, gentleMessage(category, text));
}
