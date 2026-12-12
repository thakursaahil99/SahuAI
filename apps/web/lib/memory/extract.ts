import { MAX_MEMORY_CHARS } from "@sahu/shared";

/**
 * "Saved facts" (build prompt §4.4): detect an explicit "remember this" request.
 * Only explicit requests are stored; we never mine ordinary chat for facts here
 * (that is the consent-based background memory of §14.6, a later phase).
 */

// Order matters: longer phrases first.
const TRIGGER = String.raw`(?:please\s+|plz\s+|zara\s+|ye\s+|yeh\s+|ise\s+|isko\s+)?(?:yaad\s+rakh(?:\s+lo|\s+lena|na|o|iye|ein|en|lo)?|याद\s+रख(?:\s+लो|\s+लेना|ना|ो|िए|ें)?|remember(?:\s+this|\s+that)?|note\s+(?:this|that|kar\s+lo))`;

const PREFIX = new RegExp(String.raw`^\s*${TRIGGER}\s*(?:ki\s+|कि\s+|that\s+)?[:,\-–—]?\s*(?<fact>[\s\S]+)$`, "iu");
const SUFFIX = new RegExp(String.raw`^(?<fact>[\s\S]+?)[\s,.;:!—–-]*${TRIGGER}[\s.!।]*$`, "iu");

/**
 * "Remember that I like tea. What should I drink now?" → "Remember that I like tea."
 * People often ask a question right after the fact; that question is for Sahu to
 * answer, not part of the memory. Keeps every sentence before the first one that
 * ends in a question mark (multi-sentence facts stay whole).
 */
function dropTrailingQuestions(text: string): string {
  const sentences = text.match(/[^.!?।]+(?:[.!?।]+|$)/gu) ?? [text];
  const kept: string[] = [];
  for (const s of sentences) {
    if (/\?\s*$/.test(s) && kept.length > 0) break;
    kept.push(s);
  }
  return kept.join("").trim();
}

/** Returns the fact to save, or null if the message isn't a "remember" request. */
export function parseRememberCommand(message: string): string | null {
  const text = message.trim();
  const m = PREFIX.exec(text) ?? SUFFIX.exec(text);
  const raw = m?.groups?.fact;
  if (!raw) return null;
  const fact = dropTrailingQuestions(
    raw
      .replace(/^[\s"'“”‘’:,\-–—]+|[\s"'“”‘’]+$/gu, "")
      .replace(/\s+/g, " ")
      .trim(),
  );
  if (fact.length < 3) return null;
  return fact.length > MAX_MEMORY_CHARS ? `${fact.slice(0, MAX_MEMORY_CHARS - 1)}…` : fact;
}

/**
 * Masks things that must never be stored (§14.6): passwords/PINs/OTPs, card
 * numbers, Aadhaar/phone-length digit runs, PAN. Deliberately aggressive:
 * a false positive just hides a harmless number.
 */
export function maskSensitive(text: string): string {
  return (
    text
      // "password hai abc123", "PIN: 4321", "otp = 998877", "पासवर्ड है xyz"
      // (\b is ASCII-only even with /u, so Unicode-aware lookarounds keep Devanagari words whole.)
      .replace(
        /(?<![\p{L}\p{M}\p{N}])(password|passcode|passwd|pwd|pin|otp|cvv|पासवर्ड|पिन)(?![\p{L}\p{M}\p{N}])(\s*(?:is|hai|है|:|=|-)?\s*)\S+/giu,
        "$1$2[hidden]",
      )
      // 9+ digits, optionally grouped with spaces/dashes: cards, Aadhaar, phone, account numbers.
      .replace(/(?<!\w)\d(?:[ -]?\d){8,}(?!\w)/g, "[number hidden]")
      // Indian PAN: ABCDE1234F
      .replace(/\b[A-Z]{5}\d{4}[A-Z]\b/g, "[ID hidden]")
  );
}
