import { describe, expect, it } from "vitest";
import { createSseParser, encodeSse, encodeSseComment, toChatEvent, type SseMessage } from "@sahu/shared";

function parseAll(chunks: string[]): SseMessage[] {
  const out: SseMessage[] = [];
  const p = createSseParser((m) => out.push(m));
  for (const c of chunks) p.push(c);
  p.end();
  return out;
}

describe("SSE parser", () => {
  it("round-trips encoded events", () => {
    const wire = encodeSse("meta", { conversationId: "c", messageId: "m" }) + encodeSse("token", { t: "Namaste" });
    expect(parseAll([wire])).toEqual([
      { event: "meta", data: '{"conversationId":"c","messageId":"m"}' },
      { event: "token", data: '{"t":"Namaste"}' },
    ]);
  });

  it("handles events split at every possible byte boundary", () => {
    const wire = encodeSse("token", { t: "नमस्ते\nduniya" }) + encodeSseComment() + encodeSse("done", { a: 1 });
    const expected = parseAll([wire]);
    expect(expected).toHaveLength(2);
    for (let i = 1; i < wire.length; i++) {
      expect(parseAll([wire.slice(0, i), wire.slice(i)])).toEqual(expected);
    }
    // One character at a time.
    expect(parseAll(wire.split(""))).toEqual(expected);
  });

  it("supports CRLF and CR line endings, even split between chunks", () => {
    expect(parseAll(["event: token\r", "\ndata: {}\r\n\r\n"])).toEqual([{ event: "token", data: "{}" }]);
    expect(parseAll(["event: a\rdata: 1\r\r"])).toEqual([{ event: "a", data: "1" }]);
  });

  it("joins multi-line data, ignores comments, defaults the event name", () => {
    expect(parseAll([": ping\n\ndata: line1\ndata: line2\n\n"])).toEqual([{ event: "message", data: "line1\nline2" }]);
  });

  it("dispatches a final event without a trailing blank line on end()", () => {
    expect(parseAll(["event: done\ndata: {}"])).toEqual([{ event: "done", data: "{}" }]);
  });
});

describe("toChatEvent", () => {
  it("types known events and rejects unknown or broken ones", () => {
    expect(toChatEvent("token", '{"t":"hi"}')).toEqual({ event: "token", data: { t: "hi" } });
    expect(toChatEvent("nope", "{}")).toBeNull();
    expect(toChatEvent("token", "{broken")).toBeNull();
  });
});
