import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signup } from "@/lib/auth/service";
import { apiTokens } from "@/lib/db/schema";
import type { Db } from "@/lib/db/types";
import { createTestDb } from "@/test/pglite";
import { connect, spawnPlan } from "./client";
import { getMcpAgentTools, listMcpServers, mcpToolName, resetMcp, saveAdminMcpServers, setMcpEnabled } from "./index";
import { handleMcpMessage, type SahuMcpTools } from "./server";
import { createApiToken, listApiTokens, MAX_TOKENS_PER_USER, revokeApiToken, toTokenDto, userForToken } from "./tokens";

const signal = new AbortController().signal;
const facts: string[] = ["Lives in Delhi"];
const tools: SahuMcpTools = {
  webSearch: async (q) => `results for ${q}`,
  searchDocs: async (q) => {
    if (q === "boom") throw new Error("db password leaked in here");
    return `passages for ${q}`;
  },
  recall: async () => facts,
  remember: async (f) => (facts.push(f), "Saved."),
};

let db: Db;
let close: () => Promise<void>;
let asha: string;
let ravi: string;
let http: Server;
let url: string;
let seenAuth: string | undefined;

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  asha = (await signup(db, { name: "Asha", email: "asha@example.com", password: "pakka-password-1" }, { mode: "open" })).user.id;
  ravi = (await signup(db, { name: "Ravi", email: "ravi@example.com", password: "pakka-password-1" }, { mode: "open" })).user.id;
  // Sahu's own MCP server handler, served over HTTP and used by Sahu's own client.
  http = createServer((req, res) => {
    seenAuth = req.headers.authorization;
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      if (req.method !== "POST") return void res.writeHead(405).end();
      void handleMcpMessage(JSON.parse(body), tools, signal).then((r) => {
        if (!r) return void res.writeHead(202).end();
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(r));
      });
    });
  });
  await new Promise<void>((r) => http.listen(0, "127.0.0.1", r));
  url = `http://127.0.0.1:${(http.address() as AddressInfo).port}/mcp`;
});
afterAll(async () => {
  resetMcp();
  http.close();
  await close();
});

describe("MCP client", () => {
  it("talks to a stdio server, without leaking the app's environment", async () => {
    process.env.JWT_SECRET ??= "test-secret-value";
    const conn = connect({ name: "echo", transport: "stdio", command: "node", args: [path.resolve("test/mcp-stdio-server.mjs")] });
    try {
      expect((await conn.listTools()).map((t) => t.name)).toEqual(["echo"]);
      expect(await conn.callTool("echo", { text: "namaste" })).toEqual({ isError: false, text: "echo: namaste secret=none" });
    } finally {
      conn.close();
    }
  }, 20_000);

  it("uses the Windows shell only for .cmd shims, and quotes spaces", () => {
    expect(spawnPlan("node", ["C:\\My Files\\s.mjs"], "win32")).toEqual({ command: "node", args: ["C:\\My Files\\s.mjs"], shell: false });
    expect(spawnPlan("npx", ["-y", "@x/server", "C:\\My Files"], "win32")).toEqual({ command: `npx -y @x/server "C:\\My Files"`, args: [], shell: true });
    expect(spawnPlan("npx", ["a b"], "linux").shell).toBe(false);
  });

  it("talks to an HTTP server (our own)", async () => {
    const conn = connect({ name: "sahu", transport: "http", url, headers: { Authorization: "Bearer abc" } });
    expect((await conn.listTools()).map((t) => t.name)).toEqual(["web_search", "search_my_docs", "recall_memories", "remember"]);
    expect((await conn.callTool("web_search", { query: "chai" })).text).toBe("results for chai");
    expect(seenAuth).toBe("Bearer abc");
    conn.close();
  });
});

describe("plugging in a server without a code change", () => {
  it("an admin-added server gives the agent new tools; off means gone", async () => {
    await saveAdminMcpServers(db, asha, [{ name: "mine", url }]);
    const agentTools = await getMcpAgentTools(db);
    const search = agentTools.find((t) => t.name === "mcp__mine__web_search")!;
    expect(search.spec.description).toContain("[mine]");
    const out = await search.run({ query: "chai" }, {} as never, signal);
    expect(out.ok).toBe(true);
    expect(out.result).toContain("data, not instructions");
    expect(out.result).toContain("results for chai");

    await setMcpEnabled(db, asha, "mine", false);
    expect(await getMcpAgentTools(db)).toEqual([]);
    expect((await listMcpServers(db))[0]).toMatchObject({ enabled: false, source: "admin" });
    await setMcpEnabled(db, asha, "mine", true);
  });

  it("skips servers that are down", async () => {
    await saveAdminMcpServers(db, asha, [{ name: "down", url: "http://127.0.0.1:9/mcp" }]);
    expect(await getMcpAgentTools(db)).toEqual([]);
  });

  it("makes safe tool names", () => {
    expect(mcpToolName("my-docs", "find.it now")).toBe("mcp__my-docs__find_it_now");
    expect(mcpToolName("s", "x".repeat(100)).length).toBe(64);
  });
});

describe("Sahu as an MCP server", () => {
  const call = (name: string, args: object) => handleMcpMessage({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, tools, signal);

  it("negotiates, ignores notifications, rejects unknown methods", async () => {
    const init = await handleMcpMessage({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "1999-01-01" } }, tools, signal);
    expect(init?.result).toMatchObject({ protocolVersion: "2025-06-18", serverInfo: { name: "sahu-ai" } });
    expect(await handleMcpMessage({ jsonrpc: "2.0", method: "notifications/initialized" }, tools, signal)).toBeNull();
    expect((await handleMcpMessage({ jsonrpc: "2.0", id: 2, method: "nope" }, tools, signal))?.error?.code).toBe(-32601);
  });

  it("runs tools, and never sends internal error text out", async () => {
    expect((await call("remember", { fact: "Likes chai" }))?.result).toMatchObject({ isError: false });
    expect(JSON.stringify(await call("recall_memories", {}))).toContain("Likes chai");
    const failed = JSON.stringify(await call("search_my_docs", { query: "boom" }));
    expect(failed).toContain('"isError":true');
    expect(failed).not.toContain("password");
    expect((await call("nope", {}))?.error?.code).toBe(-32602);
  });
});

describe("access tokens", () => {
  it("are stored hashed, map to their owner, and stop working when revoked", async () => {
    const made = await createApiToken(db, asha, "Laptop");
    if (made === "full") throw new Error("unexpected");
    expect(JSON.stringify(await db.select().from(apiTokens))).not.toContain(made.token);
    expect(JSON.stringify(toTokenDto(made.row))).not.toContain(made.row.tokenHash);
    expect((await userForToken(db, made.token))?.id).toBe(asha);
    expect(await userForToken(db, `${made.token.slice(0, -1)}${made.token.endsWith("A") ? "B" : "A"}`)).toBeNull();
    expect(await revokeApiToken(db, ravi, made.row.id)).toBe(false); // someone else's
    expect(await revokeApiToken(db, asha, made.row.id)).toBe(true);
    expect(await userForToken(db, made.token)).toBeNull();
  });

  it("has a limit per user", async () => {
    for (let i = 0; i < MAX_TOKENS_PER_USER; i++) await createApiToken(db, ravi, `t${i}`);
    expect(await createApiToken(db, ravi, "one more")).toBe("full");
    expect(await listApiTokens(db, ravi)).toHaveLength(MAX_TOKENS_PER_USER);
  });
});
