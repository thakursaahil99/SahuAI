import "server-only";
import { Agent, fetch as undiciFetch } from "undici";

/**
 * fetch for Ollama. Node's built-in fetch gives up when a server sends no response
 * headers for 300 s (UND_ERR_HEADERS_TIMEOUT). Ollama only answers after it has read
 * the whole prompt, and on a busy CPU a long prompt (web sources, documents) can take
 * longer than that — the user then saw "Ollama isn't reachable" although it was working.
 *
 * Cancellation still works as before: every call passes the chat's AbortSignal
 * (Stop button, client disconnect, the chat's own time limit).
 */
const agent = new Agent({
  headersTimeout: 20 * 60_000, // waiting for the prompt to be read
  bodyTimeout: 10 * 60_000, // max silence between two streamed chunks
  keepAliveTimeout: 30_000,
});

export const slowFetch = ((input: Parameters<typeof fetch>[0], init?: RequestInit) =>
  undiciFetch(input as Parameters<typeof undiciFetch>[0], {
    ...(init as Parameters<typeof undiciFetch>[1]),
    dispatcher: agent,
  })) as unknown as typeof fetch;
