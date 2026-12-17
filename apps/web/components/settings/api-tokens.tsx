"use client";

import { Check, Copy, KeyRound, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { apiFetch, errorMessage } from "@/components/chat/api-fetch";

type TokenItem = { id: string; name: string; prefix: string; lastUsedAt: string | null; createdAt: string };

/** Settings → MCP access tokens: let other apps (Claude Desktop, Cursor, scripts) use Sahu's tools. */
export function ApiTokensSection({ notify }: { notify: (text: string, error?: boolean) => void }) {
  const [tokens, setTokens] = useState<TokenItem[] | null>(null);
  const [name, setName] = useState("");
  const [fresh, setFresh] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  // The full address is only known in the browser; set after mount so server and browser render the same first.
  const [endpoint, setEndpoint] = useState("/api/mcp");

  useEffect(() => {
    setEndpoint(`${window.location.origin}/api/mcp`);
    void apiFetch("/api/account/tokens").then(async (res) => {
      if (res.ok) setTokens(((await res.json()) as { tokens: TokenItem[] }).tokens);
    });
  }, []);

  const create = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    const res = await apiFetch("/api/account/tokens", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: name.trim() }),
    });
    setBusy(false);
    if (!res.ok) return notify(await errorMessage(res), true);
    const { token, item } = (await res.json()) as { token: string; item: TokenItem };
    setTokens((t) => [item, ...(t ?? [])]);
    setFresh(token);
    setCopied(false);
    setName("");
  };

  const revoke = async (id: string) => {
    const res = await apiFetch(`/api/account/tokens/${id}`, { method: "DELETE" });
    if (!res.ok) return notify(await errorMessage(res), true);
    setTokens((t) => (t ?? []).filter((x) => x.id !== id));
    notify("Token deleted — apps using it lose access now.");
  };

  return (
    <section aria-labelledby="s-mcp-tokens" className="rounded-3xl border border-white/10 bg-panel p-5 backdrop-blur">
      <h2 id="s-mcp-tokens" className="flex items-center gap-2 font-medium">
        <KeyRound className="size-4" aria-hidden /> MCP access tokens
      </h2>
      <p className="mt-1 text-sm text-muted">
        Let other AI apps use Sahu&apos;s web search, your documents and your saved memory over MCP. Server URL:{" "}
        <code className="rounded bg-white/5 px-1">{endpoint}</code> — send <code className="rounded bg-white/5 px-1">Authorization: Bearer &lt;token&gt;</code>.
      </p>

      {fresh && (
        <div className="mt-3 rounded-2xl border border-ok/30 bg-ok/5 p-3 text-sm" role="status">
          <p className="font-medium">Copy this token now — it won&apos;t be shown again.</p>
          <div className="mt-2 flex items-center gap-2">
            <code className="min-w-0 flex-1 break-all rounded bg-black/30 px-2 py-1 text-xs">{fresh}</code>
            <button
              type="button"
              className="inline-flex items-center gap-1 rounded-full px-3 py-1 ring-1 ring-white/15 hover:bg-white/5"
              onClick={() => void navigator.clipboard.writeText(fresh).then(() => setCopied(true))}
            >
              {copied ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />} {copied ? "Copied" : "Copy"}
            </button>
          </div>
        </div>
      )}

      <form
        className="mt-3 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        <input className="input flex-1" maxLength={60} placeholder="Token name, e.g. Claude Desktop" value={name} onChange={(e) => setName(e.target.value)} aria-label="Token name" />
        <button type="submit" disabled={!name.trim() || busy} className="rounded-full bg-primary px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
          Create
        </button>
      </form>

      <ul className="mt-3 flex flex-col gap-2">
        {tokens === null && <li className="text-sm text-muted">Loading…</li>}
        {tokens?.length === 0 && <li className="text-sm text-muted">No tokens yet.</li>}
        {tokens?.map((t) => (
          <li key={t.id} className="flex items-center gap-3 rounded-2xl border border-white/10 px-3 py-2 text-sm">
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">{t.name}</p>
              <p className="text-xs text-muted">
                {t.prefix}… · {t.lastUsedAt ? `last used ${new Date(t.lastUsedAt).toLocaleString()}` : "never used"}
              </p>
            </div>
            <button type="button" onClick={() => void revoke(t.id)} className="rounded-full p-2 text-muted hover:bg-white/5 hover:text-fail" aria-label={`Delete token ${t.name}`}>
              <Trash2 className="size-4" aria-hidden />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
