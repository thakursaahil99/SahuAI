import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin/guard";
import { getDb } from "@/lib/db/client";
import { jsonError, parseBody, rejectCrossSite, serverError } from "@/lib/http/api";
import { adminServerSchema, getAdminMcpServers, listMcpServers, saveAdminMcpServers, setMcpEnabled, toolsOf } from "@/lib/mcp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const mask = (headers?: Record<string, string>) =>
  headers ? Object.fromEntries(Object.keys(headers).map((k) => [k, "••••"])) : undefined;

/** GET /api/admin/mcp → every MCP server (file + admin), with live status and tool names. */
export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  try {
    const entries = await listMcpServers(getDb());
    const servers = await Promise.all(
      entries.map(async (e) => {
        const status = e.enabled ? await toolsOf(e.config) : { tools: [] as { name: string; description?: string }[], error: undefined as string | undefined };
        return {
          name: e.config.name,
          source: e.source,
          enabled: e.enabled,
          transport: e.config.transport,
          target: e.config.transport === "http" ? e.config.url : [e.config.command, ...(e.config.args ?? [])].join(" "),
          headers: e.config.transport === "http" ? mask(e.config.headers) : undefined,
          tools: status.tools.map((t) => ({ name: t.name, description: t.description?.slice(0, 200) ?? "" })),
          error: status.error ?? null,
        };
      }),
    );
    return NextResponse.json({ servers });
  } catch (err) {
    return serverError(err, "api/admin/mcp GET");
  }
}

const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("add"), server: adminServerSchema }),
  z.object({ action: z.literal("remove"), name: z.string().min(1).max(24) }),
  z.object({ action: z.literal("toggle"), name: z.string().min(1).max(24), enabled: z.boolean() }),
]);

/** POST /api/admin/mcp { action: add | remove | toggle } — plug MCP servers in without a code change. */
export async function POST(req: NextRequest) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  const body = await parseBody(req, actionSchema);
  if (!body.ok) return body.response;
  const db = getDb();
  try {
    const mine = await getAdminMcpServers(db);
    const b = body.data;
    if (b.action === "add") {
      const all = await listMcpServers(db);
      if (all.some((e) => e.config.name === b.server.name)) return jsonError(400, `A server named "${b.server.name}" already exists.`);
      if (mine.length >= 10) return jsonError(400, "Up to 10 servers can be added here — use MCP_CONFIG for more.");
      await saveAdminMcpServers(db, auth.user.id, [...mine, b.server]);
    } else if (b.action === "remove") {
      if (!mine.some((s) => s.name === b.name)) return jsonError(404, "Only servers added here can be removed here (edit MCP_CONFIG for the others).");
      await saveAdminMcpServers(db, auth.user.id, mine.filter((s) => s.name !== b.name));
    } else {
      await setMcpEnabled(db, auth.user.id, b.name, b.enabled);
    }
    console.info(`[admin] ${auth.user.email} MCP ${b.action} ${b.action === "add" ? b.server.name : b.name}`);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return serverError(err, "api/admin/mcp POST");
  }
}
