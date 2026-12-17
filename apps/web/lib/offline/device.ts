import { CREATOR_NAME } from "@sahu/shared";

/**
 * On-device mode (build prompt §14.9, Phase 17): a small open model runs in the user's own
 * browser with WebGPU. Pure helpers here; the UI is components/offline/offline-chat.tsx.
 */

export interface DeviceModel {
  id: "small" | "better";
  label: string;
  /** web-llm model ids: f16 is smaller and faster, f32 works on every WebGPU device. */
  f16: string;
  f32: string;
  download: string;
  hint: string;
}

/** Apache-2.0 models only. */
export const DEVICE_MODELS: DeviceModel[] = [
  {
    id: "small",
    label: "Qwen3 0.6B",
    f16: "Qwen3-0.6B-q4f16_1-MLC",
    f32: "Qwen3-0.6B-q4f32_1-MLC",
    download: "about 350 MB",
    hint: "Phones and older laptops (needs ~2 GB of graphics memory)",
  },
  {
    id: "better",
    label: "Qwen2.5 1.5B",
    f16: "Qwen2.5-1.5B-Instruct-q4f16_1-MLC",
    f32: "Qwen2.5-1.5B-Instruct-q4f32_1-MLC",
    download: "about 900 MB",
    hint: "Better answers; laptops and recent phones",
  },
];

export function devicePrompt(now: Date): string {
  const date = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "long", year: "numeric" }).format(now);
  return [
    `You are Sahu AI, a helpful, honest assistant created by ${CREATOR_NAME}. Right now you run offline on the user's own device, on a small open-source model (Qwen).`,
    `Today's date: ${date}.`,
    "Reply in the user's language: Hindi, Hinglish (Roman Hindi) or English. Keep answers short and clear.",
    "You have no internet. If you are not sure, or the question is about recent events, say so. Never invent facts.",
  ].join("\n");
}

export type DeviceMessage = { role: "user" | "assistant"; content: string };

/** Newest turns that fit the small context window (about 3 characters per token is safe for Hinglish). */
export function trimForDevice(messages: DeviceMessage[], maxChars = 6000): DeviceMessage[] {
  const out: DeviceMessage[] = [];
  let used = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    used += m.content.length;
    if (out.length && used > maxChars) break;
    out.unshift(out.length ? m : { ...m, content: m.content.slice(-maxChars) });
  }
  while (out.length > 1 && out[0]!.role === "assistant") out.shift();
  return out;
}

/** Hide a thinking block, also while it is still being written. */
export function stripThinking(text: string): string {
  return text.replace(/<think>[\s\S]*?(?:<\/think>|$)/g, "").trimStart();
}

const LIVE = /\b(today'?s?|latest|news|weather|price|score|live|current(?:ly)?|stock|aaj|abhi|mausam|khabar|bhav|taaza)\b|आज|अभी|मौसम|खबर|भाव/i;
const HEAVY = /```|\b(code|program|script|function|essay|research|compare|analy[sz]e|prove|derive|step[- ]by[- ]step|detail(?:ed)?|legal|medical|diagnos\w*|contract)\b/i;

/** Why a small offline model is the wrong tool for this question (null = fine on the device). */
export function needsServer(question: string): string | null {
  if (LIVE.test(question)) return "It may need current information";
  if (question.length > 600) return "It is long";
  if (HEAVY.test(question)) return "It looks hard for a small model";
  return null;
}
