import { describeModel } from "@/lib/llm/registry";

/**
 * 📷 Vision (Phase 14): photos attached to a chat message. The browser shrinks each photo to
 * at most MAX_IMAGE_SIDE px and re-encodes it as JPEG/WebP before upload, so a phone photo
 * of 4–8 MB becomes ~100–400 KB. That copy is what the model sees and what is saved with the
 * message (so regenerate works and the chat shows it again).
 */

export const MAX_IMAGES_PER_MESSAGE = 3;
export const MAX_IMAGE_SIDE = 1280;
/** Per image after shrinking (decoded bytes). */
export const MAX_IMAGE_BYTES = 1_500_000;

const DATA_URL = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/;

export interface ParsedImage {
  mime: string;
  /** Raw base64 (what Ollama's `images` field wants). */
  base64: string;
  bytes: number;
}

/** Checks a data URL: allowed type, real base64, size, and that the bytes match the claimed type. */
export function parseImageDataUrl(url: string): ParsedImage | null {
  const m = DATA_URL.exec(url);
  if (!m) return null;
  const base64 = m[2]!;
  const bytes = Math.floor((base64.length * 3) / 4) - (base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0);
  if (bytes <= 0 || bytes > MAX_IMAGE_BYTES) return null;
  const head = Buffer.from(base64.slice(0, 24), "base64");
  const mime = m[1]!;
  const magicOk =
    (mime === "image/jpeg" && head[0] === 0xff && head[1] === 0xd8) ||
    (mime === "image/png" && head.subarray(0, 4).toString("hex") === "89504e47") ||
    (mime === "image/webp" && head.subarray(0, 4).toString("latin1") === "RIFF" && head.subarray(8, 12).toString("latin1") === "WEBP");
  return magicOk ? { mime, base64, bytes } : null;
}

/** The installed vision model to use: the admin/env choice if it can see, else the first installed one. */
export function pickVisionModel(installed: string[] | null, preferred?: string): string | null {
  if (!installed?.length) return null;
  const sees = (t: string) => describeModel(t).capabilities.includes("vision");
  if (preferred && installed.includes(preferred) && sees(preferred)) return preferred;
  return installed.find(sees) ?? null;
}

/** Added to the system prompt for photo turns (bills, notes, screenshots, Hindi + English text). */
export const VISION_PROMPT = [
  "The user attached photo(s). Look at them carefully before answering.",
  "If they contain text (a bill, notes, a screenshot, an error message, a sign), read it exactly — Hindi (Devanagari) and English — and quote what matters.",
  "For bills and receipts: list the items with amounts, then add them up yourself step by step and give the total; say if your total differs from the printed one.",
  "If something in the photo is unreadable or cut off, say so instead of guessing.",
].join(" ");
