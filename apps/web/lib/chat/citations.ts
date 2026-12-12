/**
 * Turns the model's inline citations — [1], [2][3], [1, 2] — into markdown
 * links `[1](#cite-1)` so the answer renders them as clickable chips.
 * Code spans/blocks are left alone, as are real markdown links like [text](url)
 * and numbers that don't match a source.
 */
export function linkCitations(md: string, sourceCount: number): string {
  if (sourceCount <= 0) return md;
  return md
    .split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/g)
    .map((part, i) =>
      i % 2 === 1
        ? part
        : part.replace(/\[(\d{1,2}(?:\s*,\s*\d{1,2})*)\](?![(:])/g, (whole, list: string) => {
            const nums = list.split(",").map((s) => Number(s.trim()));
            if (!nums.every((n) => n >= 1 && n <= sourceCount)) return whole;
            return nums.map((n) => `[${n}](#cite-${n})`).join("");
          }),
    )
    .join("");
}

export function citationNumber(href: string | undefined): number | null {
  const m = /^#cite-(\d{1,2})$/.exec(href ?? "");
  return m ? Number(m[1]) : null;
}

/**
 * Document citations (Phase 4): "[Doc: report.pdf, p.3]" → a link `#doc-<n>` that the
 * Markdown view draws as a 📄 chip. Only files (and pages) really given to the model
 * are turned into chips; anything else (a hallucinated file or page) stays plain text.
 */
export interface DocRef {
  n: number;
  filename: string;
  page: number | null;
}

export function linkDocCitations(md: string, docs: DocRef[]): string {
  if (!docs.length) return md;
  const byName = new Map<string, DocRef[]>();
  for (const d of docs) {
    const key = d.filename.toLowerCase();
    byName.set(key, [...(byName.get(key) ?? []), d]);
  }
  return md
    .split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/g)
    .map((part, i) =>
      i % 2 === 1
        ? part
        : part.replace(/\[Doc:\s*([^\]\n]+?)(?:,\s*(?:p|pg|page)\.?\s*(\d{1,4}))?\s*\](?![(:])/gi, (whole, name: string, page?: string) => {
            const matches = byName.get(name.trim().toLowerCase());
            if (!matches) return whole;
            const p = page ? Number(page) : null;
            // Prefer the passage from that exact page; a page we never showed the model is not linked.
            const hit = p === null ? matches[0] : matches.find((d) => d.page === p);
            if (!hit) return whole;
            // Escape Markdown so "my_report_v2.pdf" doesn't turn into italics.
            const label = `${name.trim()}${p ? ` · p.${p}` : ""}`.replace(/[[\]]/g, "").replace(/[\\`*_~<>]/g, "\\$&");
            return `[${label}](#doc-${hit.n})`;
          }),
    )
    .join("");
}

export function docCitationNumber(href: string | undefined): number | null {
  const m = /^#doc-(\d{1,3})$/.exec(href ?? "");
  return m ? Number(m[1]) : null;
}
