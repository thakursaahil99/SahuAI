"use client";

import { ArrowLeft, Download, KeyRound, RefreshCw, ShieldCheck, ShieldOff, ThumbsDown, ThumbsUp, Trash2 } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import type {
  AdminOverview,
  AdminUserRow,
  AppSettingsDto,
  FeedbackItem,
  InviteRow,
  PublicUser,
  SignupMode,
} from "@sahu/shared";
import { HealthStatus } from "@/app/health-status";
import { apiFetch, errorMessage } from "@/components/chat/api-fetch";
import { CopyButton } from "@/components/chat/copy-button";
import { ChartView } from "@/components/genui/chart";
import { relativeTime } from "@/lib/time";
import { EvalsTab } from "./evals-tab";
import { LearningTab } from "./learning-tab";
import { McpTab } from "./mcp-tab";
import { ModelSettings } from "./model-settings";
import { SafetyTab } from "./safety-tab";

type Tab = "overview" | "users" | "feedback" | "learning" | "evals" | "safety" | "invites" | "mcp";
const TABS: { id: Tab; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "users", label: "Users" },
  { id: "feedback", label: "Feedback" },
  { id: "learning", label: "Learning" },
  { id: "evals", label: "Evals" },
  { id: "safety", label: "Safety" },
  { id: "invites", label: "Invites" },
  { id: "mcp", label: "MCP" },
];

type Notify = (text: string, error?: boolean) => void;

async function sendJson(url: string, method: string, body?: unknown): Promise<Response> {
  return apiFetch(url, {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

/** Admin dashboard (build prompt §4.7). */
export function AdminView({ me, initialOverview }: { me: PublicUser; initialOverview: AdminOverview }) {
  const [tab, setTab] = useState<Tab>("overview");
  const [toast, setToast] = useState<{ text: string; error?: boolean } | null>(null);
  const notify: Notify = useCallback((text, error = false) => {
    setToast({ text, error });
    setTimeout(() => setToast(null), 3000);
  }, []);

  return (
    <div className="min-h-dvh pb-12">
      <header className="mx-auto flex max-w-6xl items-center gap-3 px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-3">
        <Link href="/" aria-label="Home" className="rounded-full p-2 text-muted hover:text-ink">
          <ArrowLeft className="size-5" aria-hidden />
        </Link>
        <h1 className="text-xl font-semibold">Admin</h1>
        <span className="ml-auto text-sm text-muted">{me.email}</span>
      </header>

      <nav aria-label="Admin sections" className="mx-auto max-w-6xl px-4">
        <div role="tablist" className="flex gap-1 overflow-x-auto overflow-y-hidden border-b border-white/10">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={`-mb-px border-b-2 px-4 py-2 text-sm whitespace-nowrap ${
                tab === t.id ? "border-primary text-ink" : "border-transparent text-muted hover:text-ink"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </nav>

      <main className="mx-auto max-w-6xl px-4 pt-5">
        {tab === "overview" && <OverviewTab initial={initialOverview} notify={notify} />}
        {tab === "users" && <UsersTab me={me} notify={notify} />}
        {tab === "feedback" && <FeedbackTab notify={notify} />}
        {tab === "learning" && <LearningTab notify={notify} />}
        {tab === "evals" && <EvalsTab notify={notify} />}
        {tab === "safety" && <SafetyTab notify={notify} />}
        {tab === "invites" && <InvitesTab notify={notify} />}
        {tab === "mcp" && <McpTab notify={notify} />}
      </main>

      {toast && (
        <div role="status" className="fixed inset-x-0 bottom-6 z-50 flex justify-center px-4">
          <p className={`rounded-full border px-4 py-2 text-sm shadow-lg backdrop-blur ${toast.error ? "border-fail/40 bg-fail/15" : "border-white/10 bg-panel"}`}>
            {toast.text}
          </p>
        </div>
      )}
    </div>
  );
}

// ───────────────────────── Overview ─────────────────────────

function formatBytes(n: number | null): string {
  if (n === null) return "—";
  const units = ["B", "KB", "MB", "GB"];
  let v = n;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v < 10 && i > 0 ? 1 : 0)} ${units[i]}`;
}

const shortDate = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" });

function OverviewTab({ initial, notify }: { initial: AdminOverview; notify: Notify }) {
  const [o, setO] = useState(initial);
  const [loading, setLoading] = useState(false);

  const reload = async () => {
    setLoading(true);
    const res = await apiFetch("/api/admin/overview");
    setLoading(false);
    if (!res.ok) return notify(await errorMessage(res), true);
    setO((await res.json()) as AdminOverview);
  };

  const labels = o.daily.map((d) => shortDate(d.date));
  const tiles: { label: string; value: string; hint?: string }[] = [
    { label: "Users", value: String(o.totals.users), hint: `${o.totals.admins} admin${o.totals.admins === 1 ? "" : "s"}` },
    { label: "Chats", value: String(o.totals.conversations) },
    { label: "Messages", value: String(o.totals.messages) },
    { label: "Documents", value: String(o.totals.documents) },
    {
      label: "Avg. answer time (7 days)",
      value: o.performance.avgLatencyMs === null ? "—" : `${(o.performance.avgLatencyMs / 1000).toFixed(1)} s`,
      hint: `${o.performance.answers} answers`,
    },
    { label: "Speed (7 days)", value: o.performance.tokensPerSec === null ? "—" : `${o.performance.tokensPerSec} tok/s` },
    { label: "Feedback", value: `👍 ${o.feedback.up} · 👎 ${o.feedback.down}`, hint: `${o.feedback.consentingUsers} users opted in to training` },
    { label: "Database size", value: formatBytes(o.dbSizeBytes) },
  ];

  return (
    <div className="flex flex-col gap-5">
      <div className="flex justify-end">
        <button type="button" onClick={() => void reload()} disabled={loading} className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm text-muted ring-1 ring-white/10 hover:text-ink disabled:opacity-50">
          <RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} aria-hidden /> Refresh
        </button>
      </div>

      <section aria-label="Totals" className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {tiles.map((t) => (
          <div key={t.label} className="rounded-2xl border border-white/10 bg-panel p-4">
            <p className="text-xs text-muted">{t.label}</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">{t.value}</p>
            {t.hint && <p className="mt-0.5 text-xs text-muted">{t.hint}</p>}
          </div>
        ))}
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <ChartView
          block={{
            type: "chart",
            chart: "bar",
            title: `Messages per day (last ${o.daily.length} days)`,
            labels,
            series: [{ name: "Messages", data: o.daily.map((d) => d.messages) }],
          }}
        />
        <ChartView
          block={{
            type: "chart",
            chart: "line",
            title: `Active users per day (last ${o.daily.length} days)`,
            labels,
            series: [{ name: "Active users", data: o.daily.map((d) => d.activeUsers) }],
          }}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <ServerSettings initial={o.settings} notify={notify} onSaved={(s) => setO({ ...o, settings: s })} />
        <div>
          <HealthStatus />
          <p className="mt-2 px-1 text-xs text-muted">
            Backups: <a href="/api/admin/backup" download className="text-primary-2 hover:underline">Download a database backup</a> (embedded database), or{" "}
            <code className="inline-code">bash infra/scripts/backup.sh</code> for a Postgres server (nightly pg_dump, keeps 7 days). See README → Admin.
          </p>
        </div>
      </div>

      <ModelSettings notify={notify} />
    </div>
  );
}

function ServerSettings({ initial, notify, onSaved }: { initial: AppSettingsDto; notify: Notify; onSaved: (s: AppSettingsDto) => void }) {
  const [mode, setMode] = useState<SignupMode>(initial.signupMode);
  const [limit, setLimit] = useState(String(initial.chatDailyLimit));
  const [busy, setBusy] = useState(false);
  const limitNum = Number(limit);
  const dirty = mode !== initial.signupMode || limitNum !== initial.chatDailyLimit;
  const valid = Number.isInteger(limitNum) && limitNum >= 1 && limitNum <= 10_000;

  const save = async () => {
    setBusy(true);
    const res = await sendJson("/api/admin/settings", "PATCH", { signupMode: mode, chatDailyLimit: limitNum });
    setBusy(false);
    if (!res.ok) return notify(await errorMessage(res), true);
    onSaved((await res.json()) as AppSettingsDto);
    notify("Settings saved ✓ (active immediately)");
  };

  return (
    <section aria-labelledby="server-settings" className="rounded-3xl border border-white/10 bg-panel p-5">
      <h2 id="server-settings" className="font-medium">
        Server settings
      </h2>
      <fieldset className="mt-4">
        <legend className="text-sm text-muted">Sign-ups</legend>
        <div className="mt-2 flex flex-wrap gap-2" role="radiogroup" aria-label="Sign-ups">
          {(
            [
              ["open", "Open", "Anyone can create an account"],
              ["invite", "Invite only", "An invite code is required"],
              ["closed", "Closed", "No new accounts"],
            ] as const
          ).map(([value, label, hint]) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={mode === value}
              title={hint}
              onClick={() => setMode(value)}
              className={`rounded-full px-4 py-1.5 text-sm ring-1 ${mode === value ? "bg-primary text-white ring-primary" : "text-muted ring-white/15 hover:text-ink"}`}
            >
              {label}
            </button>
          ))}
        </div>
      </fieldset>
      <label className="mt-4 flex flex-col gap-1 text-sm">
        <span className="text-muted">Messages per user per day (admins have no limit)</span>
        <input
          type="number"
          min={1}
          max={10000}
          value={limit}
          onChange={(e) => setLimit(e.target.value)}
          className="w-32 rounded-xl border border-white/10 bg-transparent px-3 py-2 text-base outline-none focus:border-primary"
        />
      </label>
      <button
        type="button"
        onClick={() => void save()}
        disabled={!dirty || !valid || busy}
        className="mt-4 rounded-full bg-primary px-4 py-2 text-sm font-medium text-white disabled:opacity-40"
      >
        Save
      </button>
    </section>
  );
}

// ───────────────────────── Users ─────────────────────────

function UsersTab({ me, notify }: { me: PublicUser; notify: Notify }) {
  const [users, setUsers] = useState<AdminUserRow[] | null>(null);
  const [tempPassword, setTempPassword] = useState<{ email: string; password: string } | null>(null);

  const load = useCallback(async () => {
    const res = await apiFetch("/api/admin/users");
    if (!res.ok) return notify(await errorMessage(res), true);
    setUsers(((await res.json()) as { users: AdminUserRow[] }).users);
  }, [notify]);
  useEffect(() => void load(), [load]);

  const setRole = async (u: AdminUserRow, role: "user" | "admin") => {
    if (!window.confirm(role === "admin" ? `Make ${u.email} an admin?` : `Remove admin rights from ${u.email}?`)) return;
    const res = await sendJson(`/api/admin/users/${u.id}`, "PATCH", { role });
    if (!res.ok) return notify(await errorMessage(res), true);
    notify("Role updated ✓");
    void load();
  };

  const resetPassword = async (u: AdminUserRow) => {
    if (!window.confirm(`Reset the password of ${u.email}? They will be logged out everywhere.`)) return;
    const res = await sendJson(`/api/admin/users/${u.id}/reset-password`, "POST");
    if (!res.ok) return notify(await errorMessage(res), true);
    setTempPassword({ email: u.email, password: ((await res.json()) as { password: string }).password });
  };

  if (!users) return <p className="text-sm text-muted">Loading…</p>;
  return (
    <div className="flex flex-col gap-4">
      {tempPassword && (
        <div role="alert" className="rounded-2xl border border-accent/40 bg-accent/10 p-4 text-sm">
          <p>
            New temporary password for <strong>{tempPassword.email}</strong>. It is shown only once — share it privately and ask them to
            change it.
          </p>
          <div className="mt-2 flex items-center gap-2">
            <code className="rounded-lg bg-black/30 px-3 py-1.5 font-mono text-base">{tempPassword.password}</code>
            <CopyButton text={tempPassword.password} />
            <button type="button" onClick={() => setTempPassword(null)} className="ml-auto text-xs text-muted hover:text-ink">
              Done
            </button>
          </div>
        </div>
      )}
      <div className="overflow-x-auto rounded-2xl border border-white/10">
        <table className="w-full text-sm">
          <thead className="bg-white/5 text-left text-xs text-muted">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">User</th>
              <th scope="col" className="px-3 py-2 font-medium">Role</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">Chats</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">Messages</th>
              <th scope="col" className="px-3 py-2 font-medium">Last active</th>
              <th scope="col" className="px-3 py-2 font-medium">Joined</th>
              <th scope="col" className="px-3 py-2 font-medium"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id} className="border-t border-white/5">
                <td className="px-3 py-2">
                  <p className="font-medium">{u.name}{u.id === me.id && <span className="ml-1 text-xs text-muted">(you)</span>}</p>
                  <p className="text-xs text-muted">{u.email}{u.trainingConsent && " · training opt-in"}</p>
                </td>
                <td className="px-3 py-2">{u.role === "admin" ? <span className="rounded-full bg-accent/15 px-2 py-0.5 text-xs text-accent">admin</span> : "user"}</td>
                <td className="px-3 py-2 text-right tabular-nums">{u.conversations}</td>
                <td className="px-3 py-2 text-right tabular-nums">{u.messages}</td>
                <td className="px-3 py-2 text-muted">{u.lastActive ? shortDate(u.lastActive) : "—"}</td>
                <td className="px-3 py-2 text-muted">{relativeTime(u.createdAt)}</td>
                <td className="px-3 py-2">
                  <div className="flex justify-end gap-1">
                    {u.role === "admin" ? (
                      <IconAction label={`Remove admin: ${u.email}`} onClick={() => void setRole(u, "user")}><ShieldOff className="size-4" aria-hidden /></IconAction>
                    ) : (
                      <IconAction label={`Make admin: ${u.email}`} onClick={() => void setRole(u, "admin")}><ShieldCheck className="size-4" aria-hidden /></IconAction>
                    )}
                    <IconAction label={`Reset password: ${u.email}`} onClick={() => void resetPassword(u)}><KeyRound className="size-4" aria-hidden /></IconAction>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function IconAction({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} aria-label={label} title={label} className="rounded-lg p-2 text-muted hover:bg-white/5 hover:text-ink">
      {children}
    </button>
  );
}

// ───────────────────────── Feedback ─────────────────────────

function FeedbackTab({ notify }: { notify: Notify }) {
  const [filter, setFilter] = useState<"all" | "up" | "down">("all");
  const [items, setItems] = useState<FeedbackItem[] | null>(null);
  const [more, setMore] = useState(false);

  const load = useCallback(
    async (before?: string) => {
      const q = new URLSearchParams({ value: filter, limit: "30", ...(before && { before }) });
      const res = await apiFetch(`/api/admin/feedback?${q}`);
      if (!res.ok) return notify(await errorMessage(res), true);
      const next = ((await res.json()) as { items: FeedbackItem[] }).items;
      setItems((prev) => (before && prev ? [...prev, ...next] : next));
      setMore(next.length === 30);
    },
    [filter, notify],
  );
  useEffect(() => {
    setItems(null);
    void load();
  }, [load]);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        {(["all", "up", "down"] as const).map((f) => (
          <button
            key={f}
            type="button"
            aria-pressed={filter === f}
            onClick={() => setFilter(f)}
            className={`rounded-full px-3 py-1.5 text-sm ring-1 ${filter === f ? "bg-white/10 text-ink ring-white/20" : "text-muted ring-white/10 hover:text-ink"}`}
          >
            {f === "all" ? "All" : f === "up" ? "👍 Good" : "👎 Not helpful"}
          </button>
        ))}
        <a
          href="/api/admin/feedback/export?format=dpo"
          download
          className="ml-auto inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm ring-1 ring-white/15 hover:bg-white/5"
          title="👎 answers with a better version written by an opted-in user, for DPO training (notebook 05)"
        >
          <Download className="size-4" aria-hidden /> Preference pairs (DPO)
        </a>
        <a
          href="/api/admin/feedback/export"
          download
          className="inline-flex items-center gap-2 rounded-full bg-primary px-4 py-2 text-sm font-medium text-white"
          title="👍 answers from users who opted in to training, as JSONL for the next fine-tune"
        >
          <Download className="size-4" aria-hidden /> Export as training data
        </a>
      </div>
      <p className="text-xs text-muted">
        The export contains only 👍 answers from users who turned on “Help improve Sahu” in Settings, with passwords and long numbers
        masked. Check it with <code className="inline-code">node training/scripts/validate-data.mjs</code> before training.
      </p>

      {!items ? (
        <p className="text-sm text-muted">Loading…</p>
      ) : items.length === 0 ? (
        <p className="text-sm text-muted">No feedback yet.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {items.map((f) => (
            <li key={f.messageId} className="rounded-2xl border border-white/10 bg-panel p-4">
              <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-muted">
                {f.value === 1 ? <ThumbsUp className="size-4 text-ok" aria-label="Good" /> : <ThumbsDown className="size-4 text-fail" aria-label="Not helpful" />}
                <span>{f.userEmail}</span>
                <span>· {f.conversationTitle}</span>
                <span>· {relativeTime(f.createdAt)}</span>
                {f.trainingConsent && <span className="rounded-full bg-ok/15 px-2 py-0.5 text-ok">training opt-in</span>}
              </div>
              {f.question && <p className="mb-2 text-sm"><span className="text-muted">Q: </span>{f.question}</p>}
              <details>
                <summary className="cursor-pointer text-sm">
                  <span className="text-muted">A: </span>
                  {f.answer.length > 220 ? `${f.answer.slice(0, 220)}…` : f.answer}
                </summary>
                {f.answer.length > 220 && <p className="mt-2 text-sm whitespace-pre-wrap">{f.answer}</p>}
              </details>
              {f.betterAnswer && (
                <p className="mt-2 border-l-2 border-ok/50 pl-3 text-sm whitespace-pre-wrap">
                  <span className="text-muted">Better, says the user: </span>
                  {f.betterAnswer}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
      {more && items && (
        <button type="button" onClick={() => void load(items.at(-1)!.createdAt)} className="self-center rounded-full px-4 py-2 text-sm text-muted ring-1 ring-white/10 hover:text-ink">
          Load more
        </button>
      )}
    </div>
  );
}

// ───────────────────────── Invites ─────────────────────────

function InvitesTab({ notify }: { notify: Notify }) {
  const [invites, setInvites] = useState<InviteRow[] | null>(null);
  const [count, setCount] = useState("1");
  const [days, setDays] = useState("7");
  const [fresh, setFresh] = useState<string[]>([]);

  const load = useCallback(async () => {
    const res = await apiFetch("/api/admin/invites");
    if (!res.ok) return notify(await errorMessage(res), true);
    setInvites(((await res.json()) as { invites: InviteRow[] }).invites);
  }, [notify]);
  useEffect(() => void load(), [load]);

  const create = async () => {
    const res = await sendJson("/api/admin/invites", "POST", {
      count: Number(count),
      expiresInDays: days === "never" ? null : Number(days),
    });
    if (!res.ok) return notify(await errorMessage(res), true);
    setFresh(((await res.json()) as { codes: string[] }).codes);
    void load();
  };

  const remove = async (code: string) => {
    const res = await sendJson(`/api/admin/invites/${encodeURIComponent(code)}`, "DELETE");
    if (!res.ok) return notify(await errorMessage(res), true);
    void load();
  };

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted">
        Invite codes are needed when sign-ups are set to <strong className="text-ink">Invite only</strong> (Overview → Server settings).
        Each code works once.
      </p>
      <div className="flex flex-wrap items-end gap-3 rounded-2xl border border-white/10 bg-panel p-4">
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-muted">How many</span>
          <select value={count} onChange={(e) => setCount(e.target.value)} className="rounded-xl border border-white/10 bg-panel px-3 py-2">
            {[1, 3, 5, 10, 20].map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-muted">Expires after</span>
          <select value={days} onChange={(e) => setDays(e.target.value)} className="rounded-xl border border-white/10 bg-panel px-3 py-2">
            <option value="1">1 day</option>
            <option value="7">7 days</option>
            <option value="30">30 days</option>
            <option value="90">90 days</option>
            <option value="never">Never</option>
          </select>
        </label>
        <button type="button" onClick={() => void create()} className="rounded-full bg-primary px-4 py-2 text-sm font-medium text-white">
          Create codes
        </button>
      </div>

      {fresh.length > 0 && (
        <div role="status" className="rounded-2xl border border-ok/40 bg-ok/10 p-4 text-sm">
          <p className="mb-2">New codes:</p>
          <p className="font-mono">{fresh.join("  ")}</p>
          <CopyButton text={fresh.join("\n")} label="Copy all" className="mt-2" />
        </div>
      )}

      {!invites ? (
        <p className="text-sm text-muted">Loading…</p>
      ) : invites.length === 0 ? (
        <p className="text-sm text-muted">No invite codes yet.</p>
      ) : (
        <ul className="divide-y divide-white/5 rounded-2xl border border-white/10">
          {invites.map((i) => (
            <li key={i.code} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm">
              <code className="font-mono">{i.code}</code>
              <span
                className={`rounded-full px-2 py-0.5 text-xs ${
                  i.status === "active" ? "bg-ok/15 text-ok" : i.status === "used" ? "bg-white/10 text-muted" : "bg-warn/15 text-warn"
                }`}
              >
                {i.status === "used" ? `used by ${i.usedByEmail ?? "a deleted user"}` : i.status}
              </span>
              <span className="text-xs text-muted">
                {i.expiresAt ? `expires ${new Date(i.expiresAt).toLocaleDateString("en-IN")}` : "never expires"}
              </span>
              <span className="ml-auto flex gap-1">
                {i.status === "active" && <CopyButton text={i.code} />}
                {i.status !== "used" && (
                  <IconAction label={`Delete ${i.code}`} onClick={() => void remove(i.code)}>
                    <Trash2 className="size-4" aria-hidden />
                  </IconAction>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
