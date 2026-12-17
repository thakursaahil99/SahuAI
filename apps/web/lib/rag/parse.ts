import { DOCUMENT_TYPES, type DocumentKind } from "@sahu/shared";

/**
 * Upload checks + text extraction (build prompt §4.3, §12 "verify mime + magic bytes").
 *
 * - PDF  → unpdf (pdf.js), one entry per page so answers can cite "p.3".
 * - DOCX → mammoth → simple Markdown-ish text that keeps headings ("# …").
 * - TXT / MD → strict UTF-8.
 * Nothing here executes the file: pdf.js and mammoth only read it.
 */

export const MAX_PDF_PAGES = 1000;
/** Text above this is cut (a 20 MB TXT is ~20M chars; embedding all of that on CPU takes hours). */
export const MAX_TEXT_CHARS = 1_500_000;

export class DocumentRejectedError extends Error {
  /** `message` is a friendly Hinglish reason, safe to show the user. */
  constructor(message: string) {
    super(message);
    this.name = "DocumentRejectedError";
  }
}

export interface ParsedPage {
  /** 1-based page number for PDFs, null otherwise. */
  page: number | null;
  text: string;
}

export interface ParsedDocument {
  kind: DocumentKind;
  pages: ParsedPage[];
  /** PDF page count; null for other kinds. */
  pageCount: number | null;
  /** True if the text was cut at MAX_TEXT_CHARS. */
  truncated: boolean;
}

/** Display name only: no paths, no control characters, sane length. */
export function cleanFilename(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  // eslint-disable-next-line no-control-regex
  const clean = base.normalize("NFC").replace(/[\u0000-\u001f\u007f<>:"|?*]/g, "").trim();
  if (clean.length <= 150) return clean || "document";
  const ext = /\.[a-z0-9]{1,8}$/i.exec(clean)?.[0] ?? "";
  return clean.slice(0, 150 - ext.length) + ext;
}

const EXT_KIND: Record<string, DocumentKind> = { pdf: "pdf", docx: "docx", txt: "txt", md: "md", markdown: "md", csv: "csv" };

function extensionOf(filename: string): string {
  const m = /\.([a-z0-9]+)$/i.exec(filename.trim());
  return m ? m[1]!.toLowerCase() : "";
}

const isPdfMagic = (b: Uint8Array) => Buffer.from(b.subarray(0, 1024)).includes("%PDF-");
const isZipMagic = (b: Uint8Array) => b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;

/**
 * Decides the document kind from the file name AND its bytes. A mismatch
 * (e.g. an .exe renamed to .pdf) is rejected.
 */
export function detectKind(filename: string, bytes: Uint8Array): { kind: DocumentKind; mime: string } {
  const kind = EXT_KIND[extensionOf(filename)];
  if (!kind) throw new DocumentRejectedError("Only PDF, DOCX, TXT, MD or CSV files are supported.");
  if (bytes.length === 0) throw new DocumentRejectedError("The file is empty.");

  if (kind === "pdf" && !isPdfMagic(bytes)) throw new DocumentRejectedError("This doesn't look like a real PDF file.");
  if (kind === "docx" && !isZipMagic(bytes)) {
    throw new DocumentRejectedError("This doesn't look like a real DOCX file. (Old .doc files aren't supported — use 'Save as .docx' in Word.)");
  }
  if ((kind === "txt" || kind === "md" || kind === "csv") && (isPdfMagic(bytes.subarray(0, 8)) || isZipMagic(bytes) || bytes.includes(0))) {
    throw new DocumentRejectedError("This doesn't look like a text file (it contains binary data).");
  }
  return { kind, mime: DOCUMENT_TYPES[kind].mime };
}

/** Tidies extracted text: unify newlines, drop control chars, collapse runs of spaces / blank lines. */
export function cleanText(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .replace(/­/g, "") // soft hyphen
    .replace(/[ \t ]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function decodeUtf8(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes);
  } catch {
    throw new DocumentRejectedError("The file isn't UTF-8 text. In Notepad use 'Save as → Encoding: UTF-8' and upload it again.");
  }
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1]?.toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : "";
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/** mammoth HTML → text that keeps headings as "# …", list items as "- …" and tables as rows. */
export function htmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, (_m, level: string, inner: string) => `\n\n${"#".repeat(Number(level))} ${inner.replace(/<[^>]+>/g, "")}\n\n`)
      .replace(/<li[^>]*>/gi, "\n- ")
      .replace(/<\/(p|li|tr|ul|ol|table)>/gi, "\n")
      .replace(/<\/t[dh]>/gi, " | ")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<[^>]+>/g, ""),
  );
}

async function parsePdf(bytes: Uint8Array): Promise<{ pages: ParsedPage[]; pageCount: number }> {
  const { getDocumentProxy, extractText } = await import("unpdf");
  let pdf;
  try {
    // Copy: pdf.js may transfer/detach the buffer it is given.
    pdf = await getDocumentProxy(new Uint8Array(bytes));
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/password/i.test(msg)) throw new DocumentRejectedError("This PDF is password-protected. Unlock it and upload again.");
    throw new DocumentRejectedError("Couldn't open the PDF — the file may be corrupt.");
  }
  try {
    if (pdf.numPages > MAX_PDF_PAGES) throw new DocumentRejectedError(`The PDF has ${pdf.numPages} pages — the maximum is ${MAX_PDF_PAGES}.`);
    const { totalPages, text } = await extractText(pdf, { mergePages: false });
    return { pages: text.map((t, i) => ({ page: i + 1, text: cleanText(t) })), pageCount: totalPages };
  } finally {
    await pdf.cleanup().catch(() => undefined);
  }
}

async function parseDocx(bytes: Uint8Array): Promise<ParsedPage[]> {
  const mammoth = (await import("mammoth")).default;
  try {
    const { value } = await mammoth.convertToHtml(
      { buffer: Buffer.from(bytes) },
      {
        // Never follow links to other files on the server; drop images (we only use text).
        externalFileAccess: false,
        convertImage: mammoth.images.imgElement(async () => ({ src: "" })),
      },
    );
    return [{ page: null, text: cleanText(htmlToText(value)) }];
  } catch {
    throw new DocumentRejectedError("Couldn't open the DOCX — the file may be corrupt.");
  }
}

export async function parseDocument(filename: string, bytes: Uint8Array): Promise<ParsedDocument> {
  const { kind } = detectKind(filename, bytes);
  let pages: ParsedPage[];
  let pageCount: number | null = null;

  if (kind === "pdf") ({ pages, pageCount } = await parsePdf(bytes));
  else if (kind === "docx") pages = await parseDocx(bytes);
  else pages = [{ page: null, text: cleanText(decodeUtf8(bytes).replace(/^﻿/, "")) }];

  // Cap the total text.
  let budget = MAX_TEXT_CHARS;
  let truncated = false;
  const kept: ParsedPage[] = [];
  for (const p of pages) {
    if (budget <= 0) {
      truncated = true;
      break;
    }
    if (p.text.length > budget) {
      kept.push({ ...p, text: p.text.slice(0, budget) });
      truncated = true;
      budget = 0;
    } else {
      kept.push(p);
      budget -= p.text.length;
    }
  }

  const nonEmpty = kept.filter((p) => p.text.trim().length > 0);
  if (!nonEmpty.length) {
    throw new DocumentRejectedError(
      kind === "pdf"
        ? "No readable text found in this PDF — it's probably a scanned/photo PDF. (Reading scans comes in a later phase.)"
        : "No text found in the file.",
    );
  }
  return { kind, pages: nonEmpty, pageCount, truncated };
}
