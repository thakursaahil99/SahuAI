"use client";

import { ArrowLeft, Copy, Link2, MessageSquare, Pencil, Plus, Trash2, X } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { AGENT_TOOL_ICONS, AGENT_TOOL_NAMES, type AgentInfo, type AgentToolName } from "@sahu/shared";
import { apiFetch, errorMessage } from "@/components/chat/api-fetch";
import { BottomNav } from "@/components/nav/bottom-nav";

const TOOL_LABEL: Record<AgentToolName, string> = {
  web_search: "Web search",
  read_url: "Read pages",
  calculator: "Calculator",
  datetime: "Date & time",
  search_my_docs: "My documents",
  remember: "Remember",
  recall: "Recall",
  create_file: "Make files",
  run_python: "Python",
};

const EXAMPLES: { emoji: string; name: string; description: string; instructions: string; starters: string[]; tools: AgentToolName[] }[] = [
  {
    emoji: "👨‍🍳",
    name: "Hotel Kitchen Manager",
    description: "Menus, stock, costs and staff schedules for a small hotel kitchen.",
    instructions:
      "You help the manager of a small hotel kitchen in India. Plan menus, estimate quantities for a number of guests, calculate food cost per plate, suggest stock orders and draft staff rosters. Use Indian dishes and units (kg, litre, ₹). Ask how many guests when it matters. Be practical and short.",
    starters: ["Plan a dinner menu for 40 guests", "Food cost of one plate of dal makhani?", "Make a weekly roster for 5 cooks"],
    tools: ["calculator", "create_file"],
  },
  {
    emoji: "🎓",
    name: "Exam Tutor",
    description: "Explains step by step and quizzes you, for school and college exams.",
    instructions:
      "You are a patient tutor for Indian school and college students. Explain concepts step by step with simple examples, then ask one short question to check understanding. For maths, show every step. Never just give answers to homework without explaining. Reply in the student's language (English, Hindi or Hinglish).",
    starters: ["Explain photosynthesis simply", "Quiz me on Class 10 trigonometry", "How do I solve quadratic equations?"],
    tools: ["calculator"],
  },
  {
    emoji: "⚖️",
    name: "Legal Notice Drafter",
    description: "Drafts simple legal notices and letters in plain English or Hindi.",
    instructions:
      "You draft simple legal notices and formal letters (rent, refund, cheque bounce, consumer complaints) for people in India. Ask for the missing facts first (names, dates, amounts, addresses). Use a clear formal structure. Always add a line that this is a draft and a lawyer should check it before sending. Never invent laws or section numbers you're not sure of.",
    starters: ["Draft a notice for unpaid rent", "Consumer complaint for a faulty phone", "Notice for a bounced cheque"],
    tools: ["create_file"],
  },
];

interface Draft {
  id?: string;
  name: string;
  emoji: string;
  description: string;
  instructions: string;
  tools: AgentToolName[];
  starters: string[];
  knowledgeBaseId: string | null;
}

const EMPTY: Draft = { name: "", emoji: "🤖", description: "", instructions: "", tools: [], starters: [], knowledgeBaseId: null };

export function AgentsView({ initialAgents, knowledgeBases }: { initialAgents: AgentInfo[]; knowledgeBases: { id: string; name: string }[] }) {
  const [agents, setAgents] = useState(initialAgents);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const save = async () => {
    if (!draft) return;
    setBusy(true);
    setError(null);
    try {
      const { id, ...body } = draft;
      const res = await apiFetch(id ? `/api/agents/${id}` : "/api/agents", {
        method: id ? "PUT" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...body, starters: body.starters.map((s) => s.trim()).filter(Boolean) }),
      });
      if (!res.ok) throw new Error(await errorMessage(res));
      const { agent } = (await res.json()) as { agent: AgentInfo };
      setAgents((list) => (id ? list.map((a) => (a.id === id ? agent : a)) : [agent, ...list]));
      setDraft(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save");
    } finally {
      setBusy(false);
    }
  };

  const remove = async (a: AgentInfo) => {
    if (!confirm(`Delete "${a.name}"? Chats with it stay, as normal Sahu chats.`)) return;
    const res = await apiFetch(`/api/agents/${a.id}`, { method: "DELETE" });
    if (!res.ok) return setError(await errorMessage(res));
    setAgents((list) => list.filter((x) => x.id !== a.id));
  };

  const share = async (a: AgentInfo, on: boolean) => {
    const res = await apiFetch(`/api/agents/${a.id}/share`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ on }),
    });
    if (!res.ok) return setError(await errorMessage(res));
    const { agent } = (await res.json()) as { agent: AgentInfo };
    setAgents((list) => list.map((x) => (x.id === a.id ? agent : x)));
    if (on && agent.shareToken) await copyLink(agent.shareToken);
  };

  const copyLink = async (token: string) => {
    await navigator.clipboard?.writeText(`${location.origin}/agents/s/${token}`).catch(() => undefined);
    setCopied(token);
    setTimeout(() => setCopied(null), 2000);
  };

  return (
    <div className="min-h-dvh pb-[calc(5.5rem+env(safe-area-inset-bottom))] md:pb-12">
      <header className="mx-auto flex max-w-3xl items-center gap-3 px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-4">
        <Link href="/chat" aria-label="Back to chat" className="rounded-full p-2 text-muted hover:text-ink">
          <ArrowLeft className="size-5" aria-hidden />
        </Link>
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-semibold">🤖 Sahu Agents</h1>
          <p className="text-xs text-muted">Your own assistants: instructions, tools, a knowledge base and starter prompts.</p>
        </div>
        <button
          type="button"
          onClick={() => setDraft({ ...EMPTY })}
          className="inline-flex items-center gap-1.5 rounded-full bg-primary px-3 py-1.5 text-sm font-medium text-white"
        >
          <Plus className="size-4" aria-hidden /> New
        </button>
      </header>

      <main className="mx-auto flex max-w-3xl flex-col gap-4 px-4">
        {error && (
          <p role="alert" className="text-sm text-fail">
            {error}
          </p>
        )}

        {draft && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
            className="flex flex-col gap-3 rounded-2xl border border-primary/30 bg-panel p-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-medium">{draft.id ? "Edit agent" : "New agent"}</h2>
              <button type="button" onClick={() => setDraft(null)} aria-label="Close" className="text-muted hover:text-ink">
                <X className="size-5" aria-hidden />
              </button>
            </div>
            <div className="flex gap-2">
              <label className="w-16">
                <span className="text-xs text-muted">Emoji</span>
                <input value={draft.emoji} maxLength={8} onChange={(e) => setDraft({ ...draft, emoji: e.target.value })} className="input mt-1 text-center text-xl" />
              </label>
              <label className="flex-1">
                <span className="text-xs text-muted">Name</span>
                <input value={draft.name} maxLength={60} required onChange={(e) => setDraft({ ...draft, name: e.target.value })} className="input mt-1" placeholder="e.g. Exam Tutor" />
              </label>
            </div>
            <label>
              <span className="text-xs text-muted">Short description (shown to people you share it with)</span>
              <input value={draft.description} maxLength={200} onChange={(e) => setDraft({ ...draft, description: e.target.value })} className="input mt-1" />
            </label>
            <label>
              <span className="text-xs text-muted">Instructions — who it is, what it does, how it answers (private)</span>
              <textarea
                value={draft.instructions}
                maxLength={4000}
                rows={6}
                required
                onChange={(e) => setDraft({ ...draft, instructions: e.target.value })}
                className="input mt-1 resize-y"
                placeholder="You help… Always… Never…"
              />
            </label>
            <fieldset>
              <legend className="text-xs text-muted">Tools it may use (agent mode — slower, step by step). None = plain chat.</legend>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {AGENT_TOOL_NAMES.map((t) => {
                  const on = draft.tools.includes(t);
                  return (
                    <button
                      key={t}
                      type="button"
                      aria-pressed={on}
                      onClick={() => setDraft({ ...draft, tools: on ? draft.tools.filter((x) => x !== t) : [...draft.tools, t] })}
                      className={`rounded-full px-2.5 py-1 text-xs ring-1 ${on ? "bg-ok/15 text-ok ring-ok/50" : "text-muted ring-white/10 hover:text-ink"}`}
                    >
                      {AGENT_TOOL_ICONS[t]} {TOOL_LABEL[t]}
                    </button>
                  );
                })}
              </div>
            </fieldset>
            {knowledgeBases.length > 0 && (
              <label>
                <span className="text-xs text-muted">Knowledge base (used only in your own chats with it)</span>
                <select
                  value={draft.knowledgeBaseId ?? ""}
                  onChange={(e) => setDraft({ ...draft, knowledgeBaseId: e.target.value || null })}
                  className="input mt-1"
                >
                  <option value="">None</option>
                  {knowledgeBases.map((k) => (
                    <option key={k.id} value={k.id}>
                      {k.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <fieldset className="flex flex-col gap-1.5">
              <legend className="text-xs text-muted">Starter prompts (up to 4)</legend>
              {[0, 1, 2, 3].map((i) => (
                <input
                  key={i}
                  value={draft.starters[i] ?? ""}
                  maxLength={200}
                  onChange={(e) => {
                    const starters = [...draft.starters];
                    starters[i] = e.target.value;
                    setDraft({ ...draft, starters });
                  }}
                  className="input"
                  placeholder={i === 0 ? "e.g. Quiz me on Class 10 science" : ""}
                  aria-label={`Starter prompt ${i + 1}`}
                />
              ))}
            </fieldset>
            {!draft.id && (
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                Start from an example:
                {EXAMPLES.map((ex) => (
                  <button
                    key={ex.name}
                    type="button"
                    onClick={() => setDraft({ ...EMPTY, ...ex })}
                    className="rounded-full px-2.5 py-1 ring-1 ring-white/10 hover:text-ink"
                  >
                    {ex.emoji} {ex.name}
                  </button>
                ))}
              </div>
            )}
            <button type="submit" disabled={busy} className="self-end rounded-full bg-primary px-5 py-2 text-sm font-medium text-white disabled:opacity-50">
              {busy ? "Saving…" : "Save agent"}
            </button>
          </form>
        )}

        {agents.length === 0 && !draft ? (
          <div className="flex flex-col items-center gap-3 py-10 text-center">
            <p className="text-sm text-muted">No agents yet. Make one, or start from an example:</p>
            <div className="grid w-full gap-2 sm:grid-cols-3">
              {EXAMPLES.map((ex) => (
                <button
                  key={ex.name}
                  type="button"
                  onClick={() => setDraft({ ...EMPTY, ...ex })}
                  className="rounded-2xl border border-white/10 bg-panel p-4 text-left hover:border-primary/40"
                >
                  <span className="text-2xl" aria-hidden>
                    {ex.emoji}
                  </span>
                  <span className="mt-2 block text-sm font-medium">{ex.name}</span>
                  <span className="block text-xs text-muted">{ex.description}</span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2">
            {agents.map((a) => (
              <li key={a.id} className="flex flex-col gap-2 rounded-2xl border border-white/10 bg-panel p-4">
                <div className="flex items-start gap-3">
                  <span aria-hidden className="text-3xl">
                    {a.emoji}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{a.name}</p>
                    <p className="line-clamp-2 text-xs text-muted">{a.description || a.instructions}</p>
                    {a.tools.length > 0 && <p className="mt-1 text-xs">{a.tools.map((t) => AGENT_TOOL_ICONS[t]).join(" ")}</p>}
                  </div>
                </div>
                <div className="mt-auto flex flex-wrap items-center gap-1.5">
                  <Link href={`/chat?agent=${a.id}`} className="inline-flex items-center gap-1 rounded-full bg-primary/20 px-3 py-1 text-xs ring-1 ring-primary/40">
                    <MessageSquare className="size-3.5" aria-hidden /> Chat
                  </Link>
                  <button
                    type="button"
                    onClick={() =>
                      setDraft({
                        id: a.id,
                        name: a.name,
                        emoji: a.emoji,
                        description: a.description,
                        instructions: a.instructions ?? "",
                        tools: a.tools,
                        starters: a.starters,
                        knowledgeBaseId: a.knowledgeBaseId ?? null,
                      })
                    }
                    className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs text-muted ring-1 ring-white/10 hover:text-ink"
                  >
                    <Pencil className="size-3.5" aria-hidden /> Edit
                  </button>
                  {a.shareToken ? (
                    <>
                      <button
                        type="button"
                        onClick={() => void copyLink(a.shareToken!)}
                        className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs text-ok ring-1 ring-ok/40"
                      >
                        <Copy className="size-3.5" aria-hidden /> {copied === a.shareToken ? "Copied!" : "Copy link"}
                      </button>
                      <button type="button" onClick={() => void share(a, false)} className="text-xs text-muted hover:text-ink">
                        Stop sharing
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void share(a, true)}
                      className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs text-muted ring-1 ring-white/10 hover:text-ink"
                    >
                      <Link2 className="size-3.5" aria-hidden /> Share
                    </button>
                  )}
                  <button type="button" onClick={() => void remove(a)} aria-label={`Delete ${a.name}`} className="ml-auto rounded-full p-1 text-muted hover:text-fail">
                    <Trash2 className="size-4" aria-hidden />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </main>
      <BottomNav />
    </div>
  );
}
