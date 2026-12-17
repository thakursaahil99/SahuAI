// A tiny stdio MCP server for tests: one "echo" tool, newline-delimited JSON-RPC.
import { createInterface } from "node:readline";
createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return;
  const result =
    method === "initialize"
      ? { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "echo", version: "1" } }
      : method === "tools/list"
        ? { tools: [{ name: "echo", description: "Repeat text", inputSchema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] } }] }
        : { content: [{ type: "text", text: `echo: ${params.arguments.text} secret=${process.env.JWT_SECRET ?? "none"}` }] };
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\n");
});
