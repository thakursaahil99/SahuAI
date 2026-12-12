/**
 * Minimal Server-Sent Events helpers.
 *
 * We use fetch + POST (EventSource can only GET), so the browser side needs its
 * own parser. It follows the SSE spec closely enough for our server:
 * `event:` / `data:` fields, multi-line data, `:` comment lines (heartbeats),
 * blank line = dispatch, and LF / CRLF / CR line endings.
 */

export interface SseMessage {
  event: string;
  data: string;
}

/** Server side: one SSE frame. `data` is JSON-encoded, so it never contains a raw newline. */
export function encodeSse(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

/** Server side: a comment frame, used as a keep-alive ping through proxies. */
export function encodeSseComment(text = "ping"): string {
  return `: ${text}\n\n`;
}

/**
 * Client side: feed it decoded text chunks in any split; it calls `onMessage`
 * once per complete event. Chunks may cut lines (or even CRLF) in half.
 */
export function createSseParser(onMessage: (msg: SseMessage) => void) {
  let buffer = "";
  let eventName = "";
  let dataLines: string[] = [];

  const dispatch = () => {
    if (dataLines.length > 0) {
      onMessage({ event: eventName || "message", data: dataLines.join("\n") });
    }
    eventName = "";
    dataLines = [];
  };

  const processLine = (line: string) => {
    if (line === "") return dispatch();
    if (line.startsWith(":")) return; // comment / heartbeat

    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? "" : line.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);

    if (field === "event") eventName = value;
    else if (field === "data") dataLines.push(value);
    // `id` and `retry` are not used by our server; ignore them.
  };

  return {
    push(chunk: string) {
      buffer += chunk;
      // A trailing "\r" might be the first half of "\r\n"; wait for the next chunk.
      const lines = buffer.split(/\r\n|\r(?!$)|\n/);
      buffer = lines.pop() ?? "";
      for (const line of lines) processLine(line);
    },
    /** Call when the stream ends, to dispatch a final event without a trailing blank line. */
    end() {
      if (buffer !== "") {
        processLine(buffer.replace(/\r$/, ""));
        buffer = "";
      }
      dispatch();
    },
  };
}
