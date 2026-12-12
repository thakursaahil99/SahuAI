import { Readability } from "@mozilla/readability";
import { JSDOM, VirtualConsole } from "jsdom";

/**
 * Clean article text from raw HTML (build prompt §4.2: Readability + jsdom).
 * jsdom never runs the page's scripts and never loads its resources (defaults),
 * so reading a page can't trigger more network requests.
 */

export interface ExtractedPage {
  title: string;
  text: string;
}

const BLOCKS = "p, li, h1, h2, h3, h4, h5, h6, pre, blockquote, td, th, dd, dt, figcaption";

/** Text of block elements, one paragraph each (textContent alone would glue paragraphs together). */
function blockText(root: Element): string {
  const parts: string[] = [];
  for (const el of root.querySelectorAll(BLOCKS)) {
    // Skip blocks nested in another block we already take (p inside li, etc.).
    if (el.parentElement?.closest(BLOCKS)) continue;
    const t = (el.textContent ?? "").replace(/\s+/g, " ").trim();
    if (t) parts.push(/^H\d$/.test(el.tagName) ? `## ${t}` : t);
  }
  const joined = parts.join("\n\n");
  return joined || (root.textContent ?? "").replace(/\s+/g, " ").trim();
}

/**
 * Removes "[4]", "[citation needed]" style footnote marks (Wikipedia & co).
 * They would clash with our own [1] [2] source citations in the answer.
 */
export function stripFootnoteMarks(text: string): string {
  return text
    // Letters like [a] are left alone: they are far more often code (array[i]) than footnotes.
    .replace(/\[(?:\d{1,3}|citation needed|note \d+|edit)\]/gi, "")
    .replace(/[ \t]{2,}/g, " ");
}

export function extractReadable(html: string, url: string, maxChars = 60_000): ExtractedPage | null {
  const virtualConsole = new VirtualConsole(); // swallow CSS/HTML parse noise
  const dom = new JSDOM(html, { url, virtualConsole });
  try {
    const doc = dom.window.document;
    const fallbackTitle = doc.title?.trim() ?? "";
    const article = new Readability(doc, { charThreshold: 200 }).parse();

    let text: string;
    let title = fallbackTitle;
    if (article?.content) {
      const inner = new JSDOM(`<body>${article.content}</body>`, { virtualConsole });
      try {
        text = blockText(inner.window.document.body);
      } finally {
        inner.window.close();
      }
      title = article.title?.trim() || fallbackTitle;
    } else {
      text = blockText(doc.body);
    }
    text = stripFootnoteMarks(text).slice(0, maxChars);
    return text.length >= 80 ? { title, text } : null;
  } finally {
    dom.window.close();
  }
}
