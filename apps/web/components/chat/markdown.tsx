"use client";

import { createContext, isValidElement, memo, useContext, useMemo, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import "katex/dist/katex.min.css";
import type { ChatSource, DocSource } from "@sahu/shared";
import { citationNumber, docCitationNumber, linkCitations, linkDocCitations } from "@/lib/chat/citations";
import { GenUIBlockView } from "@/components/genui/genui-block";
import { GENUI_LANG } from "@/lib/genui/schema";
import { CodeBlock } from "./code-block";

/**
 * Qwen often writes LaTeX as \( … \) and \[ … \]; remark-math only knows $.
 * Convert those outside code. Single-$ math is disabled so "$5 aur $10" stays text.
 */
export function normalizeMath(md: string): string {
  return md
    .split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/g)
    .map((part, i) =>
      i % 2 === 1
        ? part // code: leave untouched
        : part
            .replace(/\\\[([\s\S]+?)\\\]/g, (_, m: string) => `\n$$\n${m.trim()}\n$$\n`)
            .replace(/\\\(([\s\S]+?)\\\)/g, (_, m: string) => `$$${m.trim()}$$`),
    )
    .join("");
}

/** Whether the message being rendered is still streaming (incomplete sahu-ui JSON is expected then). */
const StreamingContext = createContext(false);

function GenUIFromMarkdown({ source }: { source: string }) {
  return <GenUIBlockView source={source} streaming={useContext(StreamingContext)} />;
}

function textOf(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (isValidElement<{ children?: ReactNode }>(node)) return textOf(node.props.children);
  return "";
}

const components: Components = {
  // Fenced code → our highlighted block. The child is the <code> element.
  pre({ children }) {
    const child = Array.isArray(children) ? children[0] : children;
    if (isValidElement<{ className?: string; children?: ReactNode }>(child)) {
      const lang = /language-([\w+#-]+)/.exec(child.props.className ?? "")?.[1];
      const code = textOf(child.props.children).replace(/\n$/, "");
      // Generative UI (Phase 6): ```sahu-ui {json}``` → interactive table / chart / cards.
      if (lang === GENUI_LANG) return <GenUIFromMarkdown source={code} />;
      return <CodeBlock code={code} lang={lang} />;
    }
    return <pre>{children}</pre>;
  },
  code({ className, children }) {
    return <code className={className ?? "inline-code"}>{children}</code>;
  },
  a({ href, children }) {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer nofollow">
        {children}
      </a>
    );
  },
  // Never auto-load images the model mentions: that would be a request to a third-party server.
  img({ src, alt }) {
    if (typeof src !== "string" || !src) return null;
    return (
      <a href={src} target="_blank" rel="noopener noreferrer nofollow">
        🖼️ {alt || "image link"}
      </a>
    );
  },
  table({ children }) {
    return (
      <div className="table-wrap">
        <table>{children}</table>
      </div>
    );
  },
};

/**
 * Inline [n] citation → small chip linking to the source; hover shows title + domain.
 * "[Doc: file, p.3]" (Phase 4) → 📄 chip naming the file and page (documents have no URL to open).
 */
function citationComponents(sources: ChatSource[], docs: DocSource[] = []): Components {
  return {
    ...components,
    a(props) {
      const d = docCitationNumber(props.href);
      const doc = d === null ? undefined : docs.find((x) => x.n === d);
      if (doc) {
        const label = doc.page ? `${doc.filename}, page ${doc.page}` : doc.filename;
        return (
          <span className="doc-chip" title={label} aria-label={`Document: ${label}`}>
            📄 {props.children}
          </span>
        );
      }
      const n = citationNumber(props.href);
      const src = n === null ? undefined : sources.find((s) => s.n === n);
      if (n !== null && src) {
        return (
          <a
            href={src.url}
            target="_blank"
            rel="noopener noreferrer nofollow"
            title={`${src.title} — ${src.domain}`}
            aria-label={`Source ${n}: ${src.title}`}
            className="cite-chip"
          >
            {n}
          </a>
        );
      }
      return (
        <a href={props.href} target="_blank" rel="noopener noreferrer nofollow">
          {props.children}
        </a>
      );
    },
  };
}

export const Markdown = memo(function Markdown({
  text,
  sources,
  docSources,
  streaming = false,
}: {
  text: string;
  sources?: ChatSource[];
  /** Document passages this answer was given (Phase 4). */
  docSources?: DocSource[];
  /** Still receiving tokens: an unfinished ```sahu-ui block shows a placeholder, not an error. */
  streaming?: boolean;
}) {
  const comps = useMemo(
    () => (sources?.length || docSources?.length ? citationComponents(sources ?? [], docSources) : components),
    [sources, docSources],
  );
  const md = useMemo(() => {
    const math = linkDocCitations(normalizeMath(text), docSources ?? []);
    return sources?.length ? linkCitations(math, Math.max(...sources.map((s) => s.n))) : math;
  }, [text, sources, docSources]);
  return (
    <StreamingContext.Provider value={streaming}>
      <div className="md">
        <ReactMarkdown
          remarkPlugins={[remarkGfm, [remarkMath, { singleDollarTextMath: false }]]}
          rehypePlugins={[rehypeKatex]}
          components={comps}
        >
          {md}
        </ReactMarkdown>
      </div>
    </StreamingContext.Provider>
  );
});
