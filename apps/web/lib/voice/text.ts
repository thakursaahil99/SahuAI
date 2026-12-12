import { MAX_TTS_CHARS } from "@sahu/shared";

/**
 * Turns an answer (Markdown) into plain text worth reading aloud, and splits it by
 * script so Devanagari goes to the Hindi voice and Latin text to the English one
 * (build prompt §4.5: "pick the Hindi or English voice automatically").
 */

export type SpeechLang = "hi" | "en";

export interface SpeechSegment {
  lang: SpeechLang;
  text: string;
}

const DEVANAGARI = /[ऀ-ॿ]/;
const LATIN = /[A-Za-z]/;

export function textForSpeech(markdown: string, maxChars = MAX_TTS_CHARS): string {
  let t = markdown
    // Code and generative-UI blocks are not read out.
    .replace(/```[\s\S]*?(```|$)/g, " ")
    .replace(/\$\$[\s\S]*?\$\$/g, " ")
    .replace(/`([^`\n]*)`/g, "$1")
    // Images → alt text, links → their text, bare URLs → nothing.
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\((?:[^)(]|\([^)]*\))*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, " ")
    // Citations: [1], [1][2], [1, 2], [Doc: file.pdf, p.3].
    .replace(/\[Doc:[^\]\n]*\]/gi, " ")
    .replace(/\[\d{1,2}(?:\s*,\s*\d{1,2})*\]/g, " ")
    // Tables: drop separator rows, turn cell borders into pauses.
    .replace(/^\s*\|?\s*:?-{2,}.*$/gm, " ")
    .replace(/[ \t]*\|[ \t]*/g, ", ")
    // Headings, quotes, bullets, emphasis, HTML.
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s*>\s?/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/(\*\*|__|~~)(.*?)\1/g, "$2")
    .replace(/(^|[\s(])[*_]([^*_\n]+)[*_](?=[\s).,!?:;]|$)/g, "$1$2")
    .replace(/<[^>\n]+>/g, " ")
    // Emoji and pictographs are not words.
    .replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, "");

  // Lines become sentences (so headings and list items get a pause), then tidy spacing.
  t = t
    .split(/\n+/)
    .map((l) => l.replace(/^[\s,]+|[\s,]+$/g, "").trim())
    .filter(Boolean)
    .map((l) => (/[.!?।:;]$/.test(l) ? l : `${l}.`))
    .join(" ")
    .replace(/\s+([,.!?।;:])/g, "$1")
    .replace(/([,.;:])(?:\s*[,.;:])+/g, "$1")
    .replace(/\s{2,}/g, " ")
    .trim();

  if (t.length > maxChars) {
    const cut = t.slice(0, maxChars);
    const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("। "), cut.lastIndexOf("? "), cut.lastIndexOf("! "));
    t = end > maxChars * 0.5 ? cut.slice(0, end + 1) : cut;
  }
  return t;
}

/**
 * Splits text into runs of Hindi (Devanagari) and English (Latin) for the two voices.
 * Digits, punctuation and spaces stay with the run they are in. A single word inside a
 * sentence (an English word in a Hindi sentence) is merged into its neighbour so the
 * voice doesn't switch mid-sentence.
 */
export function splitByScript(text: string): SpeechSegment[] {
  const raw: SpeechSegment[] = [];
  let lang: SpeechLang | null = null;
  let buf = "";
  for (const ch of text) {
    const l: SpeechLang | null = DEVANAGARI.test(ch) ? "hi" : LATIN.test(ch) ? "en" : null;
    if (l && lang && l !== lang) {
      // Keep the separator (space/punctuation) with the run that just ended.
      raw.push({ lang, text: buf });
      buf = "";
    }
    if (l) lang = l;
    buf += ch;
  }
  if (buf.trim()) raw.push({ lang: lang ?? "en", text: buf });

  // A single word inside a sentence ("aapka order kal") is merged into its neighbour; a
  // one-word sentence of its own ("नमस्ते!") keeps its voice.
  const letters = (s: string) => s.replace(/[^\p{L}\p{M}]/gu, "").length;
  const words = (s: string) => s.trim().split(/\s+/).filter((w) => /\p{L}/u.test(w)).length;
  const tiny = (s: string) => words(s) <= 1 && !/[.!?।]/.test(s);
  const merged: SpeechSegment[] = [];
  for (const seg of raw) {
    const prev = merged.at(-1);
    if (prev && (prev.lang === seg.lang || tiny(seg.text))) prev.text += seg.text;
    else merged.push({ ...seg });
  }
  if (merged.length > 1 && tiny(merged[0]!.text)) {
    merged[1]!.text = merged[0]!.text + merged[1]!.text;
    merged.shift();
  }
  // Re-join neighbours that ended up with the same language after merging.
  const out: SpeechSegment[] = [];
  for (const seg of merged) {
    const prev = out.at(-1);
    if (prev && prev.lang === seg.lang) prev.text += seg.text;
    else out.push(seg);
  }
  return out.map((s) => ({ ...s, text: s.text.trim() })).filter((s) => letters(s.text) > 0);
}

/** Main language of a text, by script. */
export function mainLanguage(text: string): SpeechLang {
  const hi = (text.match(/[ऀ-ॿ]/g) ?? []).length;
  const en = (text.match(/[A-Za-z]/g) ?? []).length;
  return hi > en ? "hi" : "en";
}

/** Cleans whisper output: drops "[BLANK_AUDIO]", "(music)" style tags and repeated spaces. */
export function cleanTranscript(text: string): string {
  return text
    .replace(/\[(?:BLANK_AUDIO|MUSIC|NOISE|SILENCE|INAUDIBLE)[^\]]*\]/gi, " ")
    .replace(/[([](?:music|applause|laughter|noise|silence|background noise|inaudible)[)\]]/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}
