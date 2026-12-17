import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";

/**
 * Minimal MCP (Model Context Protocol) client — JSON-RPC 2.0 over stdio or Streamable HTTP
 * (spec 2025-06-18). Only what Sahu needs: initialize, tools/list, tools/call. Written in-house
 * (≈200 lines) instead of pulling the SDK and its dependency tree into the server.
 */

export const MCP_PROTOCOL_VERSION = "2025-06-18";
const CLIENT_INFO = { name: "sahu-ai", version: "1.0.0" };

export interface McpToolInfo {
  name: string;
  description?: string;
  inputSchema?: { type?: string; properties?: Record<string, unknown>; required?: string[] };
}

export interface McpCallResult {
  isError: boolean;
  text: string;
}

export type McpServerConfig =
  | { name: string; transport: "stdio"; command: string; args?: string[]; env?: Record<string, string>; cwd?: string }
  | { name: string; transport: "http"; url: string; headers?: Record<string, string> };

interface JsonRpcResponse {
  jsonrpc: "2.0";
  id?: number | string | null;
  result?: unknown;
  error?: { code: number; message: string };
}

export class McpError extends Error {}

export interface McpConnection {
  readonly config: McpServerConfig;
  listTools(signal?: AbortSignal): Promise<McpToolInfo[]>;
  callTool(name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<McpCallResult>;
  close(): void;
}

/** MCP tool result content → plain text for the model (text parts; other parts are named, not inlined). */
export function resultText(result: unknown): McpCallResult {
  const r = (result ?? {}) as { content?: { type?: string; text?: string; mimeType?: string; resource?: { text?: string; uri?: string } }[]; isError?: boolean; structuredContent?: unknown };
  const parts = (r.content ?? []).map((c) => {
    if (c.type === "text" && typeof c.text === "string") return c.text;
    if (c.type === "resource" && c.resource?.text) return c.resource.text;
    if (c.type === "resource_link" || c.type === "resource") return `[resource ${c.resource?.uri ?? ""}]`;
    return `[${c.type ?? "content"}${c.mimeType ? ` ${c.mimeType}` : ""}]`;
  });
  if (!parts.length && r.structuredContent !== undefined) parts.push(JSON.stringify(r.structuredContent));
  return { isError: r.isError === true, text: parts.join("\n").trim() || "(no output)" };
}

/**
 * On Windows npx, npm, pnpm… are .cmd files, which only start through cmd.exe — and cmd.exe needs
 * paths with spaces quoted. Everything else (node, uvx, docker…) is started directly, no shell.
 */
export function spawnPlan(command: string, args: string[], platform: NodeJS.Platform = process.platform) {
  if (platform !== "win32" || !/(?:^|[\\/])(?:npx|npm|pnpm|pnpx|yarn|bunx)$|\.(?:cmd|bat)$/i.test(command)) return { command, args, shell: false };
  const quote = (s: string) => (/^[\w@:./\\=+-]+$/.test(s) ? s : `"${s.replace(/"/g, "\"\"")}"`);
  return { command: [command, ...args].map(quote).join(" "), args: [], shell: true };
}

abstract class BaseConnection implements McpConnection {
  protected nextId = 1;
  private ready: Promise<void> | null = null;
  constructor(readonly config: McpServerConfig) {}

  protected abstract send(msg: object, signal?: AbortSignal): Promise<JsonRpcResponse | null>;
  abstract close(): void;

  protected async request(method: string, params: object, signal?: AbortSignal): Promise<unknown> {
    const id = this.nextId++;
    const res = await this.send({ jsonrpc: "2.0", id, method, params }, signal);
    if (!res) throw new McpError(`${this.config.name}: no response to ${method}`);
    if (res.error) throw new McpError(`${this.config.name}: ${res.error.message}`);
    return res.result;
  }

  protected init(signal?: AbortSignal): Promise<void> {
    this.ready ??= (async () => {
      await this.request("initialize", { protocolVersion: MCP_PROTOCOL_VERSION, capabilities: {}, clientInfo: CLIENT_INFO }, signal);
      await this.send({ jsonrpc: "2.0", method: "notifications/initialized" }, signal);
    })().catch((err: unknown) => {
      this.ready = null;
      throw err;
    });
    return this.ready;
  }

  async listTools(signal?: AbortSignal): Promise<McpToolInfo[]> {
    await this.init(signal);
    const tools: McpToolInfo[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 10; page++) {
      const r = (await this.request("tools/list", cursor ? { cursor } : {}, signal)) as { tools?: McpToolInfo[]; nextCursor?: string };
      tools.push(...(r.tools ?? []));
      if (!r.nextCursor) break;
      cursor = r.nextCursor;
    }
    return tools;
  }

  async callTool(name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<McpCallResult> {
    await this.init(signal);
    return resultText(await this.request("tools/call", { name, arguments: args }, signal));
  }
}

/** A local MCP server started as a child process (newline-delimited JSON on stdin/stdout). */
export class StdioConnection extends BaseConnection {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private buffer = "";
  private pending = new Map<number | string, (r: JsonRpcResponse) => void>();

  private start(): ChildProcessWithoutNullStreams {
    if (this.proc && this.proc.exitCode === null) return this.proc;
    const cfg = this.config as Extract<McpServerConfig, { transport: "stdio" }>;
    // Only a minimal environment: the app's secrets (.env) are never passed to MCP servers.
    const env: Record<string, string> = {};
    for (const k of ["PATH", "Path", "SYSTEMROOT", "SystemRoot", "HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "TEMP", "TMP", "LANG"]) {
      if (process.env[k]) env[k] = process.env[k]!;
    }
    const { command, args, shell } = spawnPlan(cfg.command, cfg.args ?? []);
    const proc = spawn(command, args, {
      cwd: cfg.cwd,
      env: { ...env, ...cfg.env } as NodeJS.ProcessEnv,
      stdio: ["pipe", "pipe", "pipe"],
      shell,
      windowsHide: true,
    });
    proc.stdout.setEncoding("utf8");
    proc.stdout.on("data", (chunk: string) => {
      this.buffer += chunk;
      for (let i = this.buffer.indexOf("\n"); i !== -1; i = this.buffer.indexOf("\n")) {
        const line = this.buffer.slice(0, i).trim();
        this.buffer = this.buffer.slice(i + 1);
        if (!line) continue;
        try {
          const msg = JSON.parse(line) as JsonRpcResponse;
          if (msg.id !== undefined && msg.id !== null && this.pending.has(msg.id)) {
            this.pending.get(msg.id)!(msg);
            this.pending.delete(msg.id);
          }
        } catch {
          /* a log line on stdout — ignore */
        }
      }
    });
    proc.stderr.resume(); // servers log to stderr; don't let the pipe fill up
    proc.on("exit", () => {
      for (const resolve of this.pending.values()) resolve({ jsonrpc: "2.0", error: { code: -32000, message: "server exited" } });
      this.pending.clear();
      this.proc = null;
    });
    proc.on("error", () => undefined);
    this.proc = proc;
    return proc;
  }

  protected send(msg: { id?: number }, signal?: AbortSignal): Promise<JsonRpcResponse | null> {
    const proc = this.start();
    proc.stdin.write(`${JSON.stringify(msg)}\n`);
    if (msg.id === undefined) return Promise.resolve(null);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(msg.id!);
        reject(new McpError(`${this.config.name}: timed out`));
      }, 60_000);
      signal?.addEventListener("abort", () => {
        clearTimeout(timer);
        this.pending.delete(msg.id!);
        reject(signal.reason ?? new Error("aborted"));
      });
      this.pending.set(msg.id!, (r) => {
        clearTimeout(timer);
        resolve(r);
      });
    });
  }

  close(): void {
    this.proc?.kill();
    this.proc = null;
  }
}

/** A remote MCP server over Streamable HTTP (JSON or SSE responses, Mcp-Session-Id kept). */
export class HttpConnection extends BaseConnection {
  private sessionId: string | null = null;
  constructor(
    config: McpServerConfig,
    private readonly f: typeof fetch = fetch,
  ) {
    super(config);
  }

  protected async send(msg: { id?: number }, signal?: AbortSignal): Promise<JsonRpcResponse | null> {
    const cfg = this.config as Extract<McpServerConfig, { transport: "http" }>;
    const res = await this.f(cfg.url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": MCP_PROTOCOL_VERSION,
        ...(this.sessionId && { "mcp-session-id": this.sessionId }),
        ...cfg.headers,
      },
      body: JSON.stringify(msg),
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(60_000)]) : AbortSignal.timeout(60_000),
      redirect: "error",
    });
    const sid = res.headers.get("mcp-session-id");
    if (sid) this.sessionId = sid;
    if (msg.id === undefined) return null; // notification: 202, no body
    if (!res.ok) throw new McpError(`${this.config.name}: HTTP ${res.status}`);
    const type = res.headers.get("content-type") ?? "";
    const text = await res.text();
    if (type.includes("text/event-stream")) {
      for (const block of text.split(/\r?\n\r?\n/)) {
        const data = block
          .split(/\r?\n/)
          .filter((l) => l.startsWith("data:"))
          .map((l) => l.slice(5).trimStart())
          .join("\n");
        if (!data) continue;
        try {
          const m = JSON.parse(data) as JsonRpcResponse;
          if (m.id === msg.id) return m;
        } catch {
          /* skip */
        }
      }
      return null;
    }
    return JSON.parse(text) as JsonRpcResponse;
  }

  close(): void {
    this.sessionId = null;
  }
}

export function connect(config: McpServerConfig, f?: typeof fetch): McpConnection {
  return config.transport === "stdio" ? new StdioConnection(config) : new HttpConnection(config, f);
}
