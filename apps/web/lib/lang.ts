/** Language of a text: Devanagari → "hi", Roman Hindi → "hinglish", else "en". Like training/scripts/lib/common.mjs, with more words, minus "to" (it made short English messages look Hinglish). */
export type TextLang = "hi" | "hinglish" | "en";

const HINGLISH_WORDS =
  /\b(hai|hain|hoon|hu|ho|kya|kyun|kaise|kaisa|nahi|nahin|mein|main|mujhe|aap|tum|ka|ki|ke|ko|se|par|bhi|toh|aur|yeh|ye|woh|wo|kar|karo|karna|chahiye|accha|achha|thoda|bahut|kuch|sab|jab|tak|wala|wali|raha|rahi|batao|bata|samjhao|dijiye|kijiye|hota|hoti|ek|karni|karne|likho|hun|tha|thi|mera|meri|mere|kitna|kitne|kaun|kahan|kab|apna|apni|apne|liye|wale)\b/gi;

export function detectLang(text: string): TextLang {
  const deva = (text.match(/[ऀ-ॿ]/g) ?? []).length;
  const letters = (text.match(/\p{L}/gu) ?? []).length || 1;
  if (deva / letters > 0.3) return "hi";
  const words = (text.match(/[a-z]+/gi) ?? []).length || 1;
  return (text.match(HINGLISH_WORDS) ?? []).length / words > 0.12 ? "hinglish" : "en";
}
