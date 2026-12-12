import { estimateTokens } from "@/lib/llm/context";
import type { ParsedPage } from "./parse";

/**
 * Splits document text into retrieval chunks (build prompt §4.3: ~800 tokens,
 * 100 overlap, keep headings).
 *
 * - Chunks never cross a PDF page, so every chunk has one page to cite.
 * - Paragraphs stay whole when they fit; long ones split at sentence, then word boundaries.
 * - The nearest Markdown-style heading ("# …", which DOCX parsing also produces)
 *   is stored with the chunk and prepended when embedding.
 */

export interface Chunk {
  idx: number;
  content: string;
  page: number | null;
  heading: string | null;
}

export interface ChunkOptions {
  targetTokens: number;
  overlapTokens: number;
}

export const DEFAULT_CHUNKING: ChunkOptions = { targetTokens: 800, overlapTokens: 100 };

const HEADING = /^(#{1,6})\s+(.+?)\s*#*$/;

/** Splits text that is too long on its own: sentences first, then words, then hard cuts. */
export function splitLong(text: string, maxTokens: number): string[] {
  if (estimateTokens(text) <= maxTokens) return [text];
  const sentences = text.match(/[^.!?।\n]+(?:[.!?।]+|\n|$)\s*/g) ?? [text];
  const pieces: string[] = [];
  let cur = "";
  const flush = () => {
    if (cur.trim()) pieces.push(cur.trim());
    cur = "";
  };
  for (const s of sentences) {
    if (estimateTokens(s) > maxTokens) {
      flush();
      // A single giant "sentence" (tables, minified text): cut on words, then characters.
      let part = "";
      for (const w of s.split(/(\s+)/)) {
        if (estimateTokens(part + w) > maxTokens && part.trim()) {
          pieces.push(part.trim());
          part = "";
        }
        if (estimateTokens(w) > maxTokens) {
          const step = Math.max(1, Math.floor(maxTokens * 1.5));
          for (let i = 0; i < w.length; i += step) pieces.push(w.slice(i, i + step));
          continue;
        }
        part += w;
      }
      if (part.trim()) pieces.push(part.trim());
      continue;
    }
    if (estimateTokens(cur + s) > maxTokens) flush();
    cur += s;
  }
  flush();
  return pieces;
}

/** Last ~`tokens` worth of text, starting at a word boundary. */
export function tailOverlap(text: string, tokens: number): string {
  if (tokens <= 0 || !text) return "";
  if (estimateTokens(text) <= tokens) return text;
  const words = text.split(/\s+/);
  let out = "";
  for (let i = words.length - 1; i >= 0; i--) {
    const next = words[i] + (out ? " " + out : "");
    if (estimateTokens(next) > tokens) break;
    out = next;
  }
  return out;
}

export function chunkPages(pages: ParsedPage[], opts: ChunkOptions = DEFAULT_CHUNKING): Chunk[] {
  const out: Chunk[] = [];
  let heading: string | null = null;

  for (const { page, text } of pages) {
    const paragraphs = text
      .split(/\n{2,}/)
      .map((p) => p.trim())
      .filter(Boolean);

    let parts: string[] = [];
    let tokens = 0;
    /** True once the current chunk holds new text (not just the carried-over overlap). */
    let fresh = false;
    let chunkHeading = heading;

    const push = () => {
      const content = parts.join("\n\n").trim();
      if (fresh && content) out.push({ idx: out.length, content, page, heading: chunkHeading });
      return content;
    };
    const emitWithOverlap = () => {
      const overlap = tailOverlap(push(), opts.overlapTokens);
      parts = overlap ? [overlap] : [];
      tokens = overlap ? estimateTokens(overlap) : 0;
      fresh = false;
      chunkHeading = heading;
    };

    for (const para of paragraphs) {
      let body = para;
      // A paragraph may start with a heading line ("# Title\nbody…").
      const [first, ...rest] = para.split("\n");
      const h = HEADING.exec(first!);
      if (h) {
        // New section: close the current chunk; no overlap across sections.
        push();
        parts = [];
        tokens = 0;
        fresh = false;
        heading = h[2]!.trim().slice(0, 200);
        chunkHeading = heading;
        body = rest.join("\n").trim();
        if (!body) continue;
      }
      for (const piece of splitLong(body, opts.targetTokens - opts.overlapTokens)) {
        const cost = estimateTokens(piece);
        if (fresh && tokens + cost > opts.targetTokens) emitWithOverlap();
        parts.push(piece);
        tokens += cost;
        fresh = true;
      }
    }
    push(); // rest of the page
  }
  return out;
}

/** Text that gets embedded for a chunk: its heading gives short chunks context. */
export function embeddingText(c: Pick<Chunk, "content" | "heading">): string {
  return c.heading ? `${c.heading}\n${c.content}` : c.content;
}
