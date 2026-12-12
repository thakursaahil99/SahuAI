import { estimateTokens } from "@/lib/llm/context";

/**
 * Splits page text into ~500-token passages (build prompt §4.2) along
 * paragraph boundaries; over-long paragraphs are split by sentence, and
 * sentences that are still too long are hard-cut.
 */
export function splitPassages(text: string, maxTokens = 500, minTokens = 25): string[] {
  const units: string[] = [];
  for (const para of text.split(/\n{2,}/)) {
    const p = para.trim();
    if (!p) continue;
    if (estimateTokens(p) <= maxTokens) {
      units.push(p);
      continue;
    }
    for (const sentence of p.split(/(?<=[.!?।])\s+/)) {
      if (estimateTokens(sentence) <= maxTokens) units.push(sentence);
      else units.push(...hardCut(sentence, maxTokens));
    }
  }

  const passages: string[] = [];
  let current = "";
  for (const u of units) {
    const candidate = current ? `${current}\n\n${u}` : u;
    if (current && estimateTokens(candidate) > maxTokens) {
      passages.push(current);
      current = u;
    } else {
      current = candidate;
    }
  }
  if (current) passages.push(current);
  // Drop crumbs ("Share this", "Advertisement") unless that's all there is.
  const meaningful = passages.filter((p) => estimateTokens(p) >= minTokens);
  return meaningful.length ? meaningful : passages;
}

function hardCut(s: string, maxTokens: number): string[] {
  const out: string[] = [];
  // ~3 chars per token for Latin script; Devanagari is denser, so stay conservative.
  const size = Math.max(200, maxTokens * 2);
  for (let i = 0; i < s.length; i += size) out.push(s.slice(i, i + size));
  return out;
}
