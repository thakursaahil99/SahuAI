"use client";

import { Plug, RefreshCw, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { apiFetch, errorMessage } from "@/components/chat/api-fetch";

type Server = {
  name: string;
  source: "file" | "admin";
  enabled: boolean;
  transport: "http" | "stdio";
  target: string;
  headers?: Record<string, string>;
  tools: { name: string; description: string }[];
  error: string | null;
};

const post = (body: unknown) =>
  apiFetch("/api/admin/mcp", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

/** Admin → MCP: external tool servers the agent can use (build prompt §14.9). */
export function McpTab({ notify }: { notify: (text: string, error?: boolean) => void }) {
  const [servers, setServers] = useState<Server[] | null>(null);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [auth, setAuth] = useState("");

  const load = useCallback(async () => {
    setServers(null);
    const res = await apiFetch("/api/admin/mcp");
    if (!res.ok) return notify(await errorMessage(res), true);
    setServers(((await res.json()) as { servers: Server[] }).servers);
  }, [notify]);
  useEffect(() => void load(), [load]);

  const act = async (body: unknown, done: string) => {
    const res = await post(body);
    if (!res.ok) return notify(await errorMessage(res), true);
    notify(done);
    void load();
  };

  const add = async () => {
    const headers = auth.trim() ? { Authorization: auth.trim() } : undefined;
    await act({ action: "add", server: { name: name.trim(), url: url.trim(), headers } }, `Added ${name.trim()}`);
    setName("");
    setUrl("");
    setAuth("");
  };

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted">
        MCP servers give the 🤖 agent new tools without a code change. Tools show up as <code>mcp__server__tool</code>; their output is treated as
        untrusted data. Local (stdio) servers can only be set in the <code>MCP_CONFIG</code> file — see <code>infra/mcp.example.json</code>.
      </p>

      <form
        className="flex flex-wrap items-end gap-3 rounded-2xl border border-white/10 bg-panel p-4"
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-muted">Name</span>
          <input className="input w-36" value={name} onChange={(e) => setName(e.target.value)} placeholder="docs" maxLength={24} />
        </label>
        <label className="flex min-w-60 flex-1 flex-col gap-1 text-sm">
          <span className="text-muted">Server URL (Streamable HTTP)</span>
          <input className="input" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com/mcp" type="url" />
        </label>
        <label className="flex min-w-48 flex-col gap-1 text-sm">
          <span className="text-muted">Authorization header (optional)</span>
          <input className="input" value={auth} onChange={(e) => setAuth(e.target.value)} placeholder="Bearer …" type="password" autoComplete="off" />
        </label>
        <button type="submit" disabled={!name.trim() || !url.trim()} className="rounded-full bg-primary px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
          Add server
        </button>
        <button type="button" onClick={() => void load()} className="rounded-full p-2 text-muted ring-1 ring-white/15 hover:text-ink" aria-label="Refresh">
          <RefreshCw className="size-4" aria-hidden />
        </button>
      </form>

      {!servers ? (
        <p className="text-sm text-muted">Checking servers…</p>
      ) : servers.length === 0 ? (
        <p className="text-sm text-muted">No MCP servers yet.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {servers.map((s) => (
            <li key={s.name} className="rounded-2xl border border-white/10 bg-panel p-4 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <Plug className="size-4" aria-hidden />
                <strong>{s.name}</strong>
                <span className="rounded-full bg-white/10 px-2 py-0.5 text-xs text-muted">
                  {s.transport} · {s.source === "file" ? "MCP_CONFIG" : "added here"}
                </span>
                {!s.enabled ? (
                  <span className="rounded-full bg-white/10 px-2 py-0.5 text-xs text-muted">off</span>
                ) : s.error ? (
                  <span className="rounded-full bg-fail/15 px-2 py-0.5 text-xs text-fail">⚠ not reachable</span>
                ) : (
                  <span className="rounded-full bg-ok/15 px-2 py-0.5 text-xs text-ok">✓ {s.tools.length} tools</span>
                )}
                <span className="ml-auto flex items-center gap-2">
                  <label className="flex items-center gap-1 text-xs text-muted">
                    <input
                      type="checkbox"
                      checked={s.enabled}
                      onChange={(e) => void act({ action: "toggle", name: s.name, enabled: e.target.checked }, `${s.name} ${e.target.checked ? "on" : "off"}`)}
                    />
                    Enabled
                  </label>
                  {s.source === "admin" && (
                    <button
                      type="button"
                      onClick={() => void act({ action: "remove", name: s.name }, `Removed ${s.name}`)}
                      className="rounded-full p-1.5 text-muted hover:bg-white/5 hover:text-fail"
                      aria-label={`Remove ${s.name}`}
                    >
                      <Trash2 className="size-4" aria-hidden />
                    </button>
                  )}
                </span>
              </div>
              <p className="mt-1 break-all font-mono text-xs text-muted">{s.target}</p>
              {s.error && <p className="mt-1 text-xs text-fail">{s.error}</p>}
              {s.tools.length > 0 && (
                <ul className="mt-2 flex flex-wrap gap-1.5">
                  {s.tools.map((t) => (
                    <li key={t.name} title={t.description} className="rounded-full bg-white/5 px-2 py-0.5 font-mono text-xs">
                      {t.name}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
