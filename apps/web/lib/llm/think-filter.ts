/**
 * Streaming filter that removes `<think>…</think>` blocks from model output.
 *
 * Ollama normally puts Qwen3 reasoning in a separate `thinking` field, but some
 * engines/models (llama.cpp, older Ollama, custom GGUFs) inline it in the text.
 * Tags can be split across chunks ("<thi" + "nk>"), so we hold back any tail
 * that could be the start of a tag until the next chunk arrives.
 */

const OPEN = "<think>";
const CLOSE = "</think>";

export interface ThinkFilter {
  /** Returns the visible text from this chunk (may be ""). */
  push(chunk: string): string;
  /** Returns any held-back visible text at the end of the stream. */
  flush(): string;
  /** True while inside a <think> block. */
  readonly thinking: boolean;
}

/** Length of the longest suffix of `text` that is a proper prefix of `tag`. */
function partialTagLength(text: string, tag: string): number {
  for (let len = Math.min(tag.length - 1, text.length); len > 0; len--) {
    if (text.endsWith(tag.slice(0, len))) return len;
  }
  return 0;
}

export function createThinkFilter(): ThinkFilter {
  let buffer = "";
  let inThink = false;
  /** Drop the blank lines Qwen emits right after </think>. */
  let trimNextLeading = false;
  /** Nothing visible emitted yet: also trim leading whitespace of the answer. */
  let atStart = true;

  const emit = (text: string): string => {
    let out = text;
    if (trimNextLeading || atStart) {
      out = out.replace(/^\s+/, "");
      if (out === "") return "";
      trimNextLeading = false;
    }
    atStart = false;
    return out;
  };

  return {
    get thinking() {
      return inThink;
    },
    push(chunk) {
      buffer += chunk;
      let visible = "";

      while (buffer) {
        if (inThink) {
          const end = buffer.indexOf(CLOSE);
          if (end === -1) {
            // Keep only a possible partial "</think>" tail; the rest is reasoning.
            buffer = buffer.slice(buffer.length - partialTagLength(buffer, CLOSE));
            break;
          }
          buffer = buffer.slice(end + CLOSE.length);
          inThink = false;
          trimNextLeading = true;
          continue;
        }

        const start = buffer.indexOf(OPEN);
        if (start !== -1) {
          visible += emit(buffer.slice(0, start));
          buffer = buffer.slice(start + OPEN.length);
          inThink = true;
          continue;
        }

        const hold = partialTagLength(buffer, OPEN);
        visible += emit(buffer.slice(0, buffer.length - hold));
        buffer = buffer.slice(buffer.length - hold);
        break;
      }

      return visible;
    },
    flush() {
      // Unclosed <think> at the end: that text was reasoning, drop it.
      const rest = inThink ? "" : emit(buffer);
      buffer = "";
      return rest;
    },
  };
}
