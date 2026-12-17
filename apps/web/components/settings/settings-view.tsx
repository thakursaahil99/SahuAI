"use client";

import { ArrowLeft, Check, Contrast, Download, LogOut, Monitor, Moon, Pencil, Sun, SunMoon, Trash2, X } from "lucide-react";
import Link from "next/link";
import { useState, type ComponentType, type ReactNode } from "react";
import {
  MAX_MEMORIES,
  MAX_MEMORY_CHARS,
  type AccountSettings,
  type MemoryItem,
  type PublicUser,
  type ThemeOption,
} from "@sahu/shared";
import { apiFetch, errorMessage } from "@/components/chat/api-fetch";
import { BottomNav } from "@/components/nav/bottom-nav";
import { InstallButton } from "@/components/pwa/install-button";
import { ApiTokensSection } from "@/components/settings/api-tokens";
import { useI18n } from "@/components/i18n/i18n-provider";
import { useTheme } from "@/components/theme/theme-provider";
import { LANGS, LANG_LABEL, type MessageKey } from "@/lib/i18n/messages";
import { SESSION_HINT_KEY } from "@/lib/time";

type Icon = ComponentType<{ className?: string; "aria-hidden"?: boolean }>;

const THEMES: { value: ThemeOption; label: MessageKey; hint: MessageKey; icon: Icon }[] = [
  { value: "dark", label: "theme.dark", hint: "theme.darkHint", icon: Moon },
  { value: "light", label: "theme.light", hint: "theme.lightHint", icon: Sun },
  { value: "amoled", label: "theme.amoled", hint: "theme.amoledHint", icon: Contrast },
  { value: "system", label: "theme.system", hint: "theme.systemHint", icon: Monitor },
  { value: "auto", label: "theme.auto", hint: "theme.autoHint", icon: SunMoon },
];

/** Same localStorage key the chat page uses for the 🌐 Search toggle. */
const SEARCH_KEY = "sahu.searchMode";

async function patchAccount(body: object): Promise<string | null> {
  const res = await apiFetch("/api/account", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return res.ok ? null : errorMessage(res);
}

export function SettingsView({
  user,
  initialSettings,
  initialMemories,
  features,
}: {
  user: PublicUser;
  initialSettings: AccountSettings;
  initialMemories: MemoryItem[];
  features: { search: boolean };
}) {
  const [settings, setSettings] = useState(initialSettings);
  const [toast, setToast] = useState<{ text: string; error?: boolean } | null>(null);
  const { preference, setPreference } = useTheme();
  const { t, lang, setLang } = useI18n();

  const notify = (text: string, error = false) => {
    setToast({ text, error });
    setTimeout(() => setToast(null), 2500);
  };

  /** Optimistic settings change, rolled back if the server says no. */
  const saveSetting = async <K extends keyof AccountSettings>(key: K, value: AccountSettings[K]) => {
    const before = settings;
    setSettings({ ...settings, [key]: value });
    const err = await patchAccount({ settings: { [key]: value } });
    if (err) {
      setSettings(before);
      notify(err, true);
    } else notify(t("set.saved"));
  };

  return (
    <div className="min-h-dvh pb-[calc(5.5rem+env(safe-area-inset-bottom))] md:pb-12">
      <header className="mx-auto flex max-w-2xl items-center gap-3 px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-4">
        <Link href="/" aria-label="Home" className="rounded-full p-2 text-muted hover:text-ink">
          <ArrowLeft className="size-5" aria-hidden />
        </Link>
        <h1 className="text-xl font-semibold">{t("set.title")}</h1>
      </header>

      <main className="mx-auto flex max-w-2xl flex-col gap-5 px-4">
        <ProfileSection user={user} notify={notify} />

        <Section title={t("set.theme")}>
          <div role="radiogroup" aria-label={t("set.theme")} className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {THEMES.map(({ value, label, hint, icon: I }) => {
              const active = preference === value;
              return (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => {
                    setPreference(value); // instant, this device
                    void saveSetting("theme", value); // remembered on the account
                  }}
                  className={`flex flex-col items-start gap-1 rounded-2xl border p-3 text-left text-sm ${
                    active ? "border-primary bg-primary/10" : "border-white/10 hover:border-white/25"
                  }`}
                >
                  <I className="size-5 text-primary-2" aria-hidden />
                  <span className="font-medium">{t(label)}</span>
                  <span className="text-xs text-muted">{t(hint)}</span>
                </button>
              );
            })}
          </div>
        </Section>

        <Section title={t("set.language")} description={t("set.languageHint")}>
          <Segmented
            label={t("set.language")}
            value={lang}
            options={LANGS.map((l) => ({ value: l, label: LANG_LABEL[l] }))}
            onChange={setLang}
          />
        </Section>

        <Section title={t("set.search")} description={features.search ? undefined : t("set.searchOff")}>
          <Segmented
            label={t("set.search")}
            value={settings.searchMode}
            options={[
              { value: "auto", label: t("set.search.auto") },
              { value: "on", label: t("set.search.on") },
              { value: "off", label: t("set.search.off") },
            ]}
            onChange={(v) => {
              localStorage.setItem(SEARCH_KEY, v);
              void saveSetting("searchMode", v);
            }}
          />
        </Section>

        <MemorySection
          enabled={settings.memory}
          onToggle={(v) => void saveSetting("memory", v)}
          autoMemory={settings.autoMemory}
          onAutoMemory={(v) => void saveSetting("autoMemory", v)}
          initial={initialMemories}
          notify={notify}
        />

        <Section title={t("set.privacy")}>
          <Toggle
            label={t("set.training")}
            description={t("set.trainingHint")}
            checked={settings.trainingConsent}
            onChange={(v) => void saveSetting("trainingConsent", v)}
          />
          <a
            href="/api/account/export"
            download
            className="mt-2 inline-flex w-fit items-center gap-2 rounded-full px-4 py-2 text-sm ring-1 ring-white/15 hover:bg-white/5"
          >
            <Download className="size-4" aria-hidden /> {t("set.export")}
          </a>
        </Section>

        <ApiTokensSection notify={notify} />

        <Section title={t("set.app")}>
          <div className="flex flex-wrap items-center gap-3">
            <InstallButton />
            <Link href="/offline" className="text-sm text-muted hover:text-ink">
              📴 On-device chat
            </Link>
            <Link href="/status" className="text-sm text-muted hover:text-ink">
              {t("set.status")}
            </Link>
          </div>
        </Section>

        <LogoutButton />
        <DeleteAccountSection isAdmin={user.role === "admin"} />
      </main>

      {toast && (
        <div role="status" className="fixed inset-x-0 bottom-24 z-50 flex justify-center md:bottom-8">
          <p
            className={`rounded-full border px-4 py-2 text-sm shadow-lg backdrop-blur ${
              toast.error ? "border-fail/40 bg-fail/15" : "border-white/10 bg-panel"
            }`}
          >
            {toast.text}
          </p>
        </div>
      )}
      <BottomNav />
    </div>
  );
}

// ───────────────────────── sections ─────────────────────────

function ProfileSection({ user, notify }: { user: PublicUser; notify: (t: string, e?: boolean) => void }) {
  const { t } = useI18n();
  const [name, setName] = useState(user.name);
  const [saved, setSaved] = useState(user.name);
  const [busy, setBusy] = useState(false);
  const dirty = name.trim() !== saved && name.trim().length > 0;

  return (
    <Section title={t("set.profile")}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!dirty) return;
          setBusy(true);
          const err = await patchAccount({ name: name.trim() });
          setBusy(false);
          if (err) notify(err, true);
          else {
            setSaved(name.trim());
            notify(t("set.nameChanged"));
          }
        }}
        className="flex flex-col gap-3"
      >
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-muted">{t("set.name")}</span>
          <div className="flex gap-2">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={60}
              autoComplete="name"
              className="min-w-0 flex-1 rounded-xl border border-white/10 bg-transparent px-3 py-2 text-base outline-none focus:border-primary"
            />
            <button
              type="submit"
              disabled={!dirty || busy}
              className="rounded-xl bg-primary px-4 text-sm font-medium text-white disabled:opacity-40"
            >
              {t("set.save")}
            </button>
          </div>
        </label>
        <p className="text-sm">
          <span className="text-muted">{t("set.email")}</span> {user.email}
          {user.role === "admin" && <span className="ml-2 rounded-full bg-accent/15 px-2 py-0.5 text-xs text-accent">admin</span>}
        </p>
      </form>
    </Section>
  );
}

function MemorySection({
  enabled,
  onToggle,
  autoMemory,
  onAutoMemory,
  initial,
  notify,
}: {
  enabled: boolean;
  onToggle: (v: boolean) => void;
  autoMemory: boolean;
  onAutoMemory: (v: boolean) => void;
  initial: MemoryItem[];
  notify: (t: string, e?: boolean) => void;
}) {
  const { t } = useI18n();
  const [items, setItems] = useState(initial);
  const [draft, setDraft] = useState("");
  const [confirmClear, setConfirmClear] = useState(false);
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);

  const saveEdit = async () => {
    if (!editing?.text.trim()) return;
    const res = await apiFetch(`/api/account/memories/${editing.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: editing.text.trim() }),
    });
    if (!res.ok) return notify(await errorMessage(res), true);
    const { memory } = (await res.json()) as { memory: MemoryItem };
    setItems((list) => list.map((m) => (m.id === memory.id ? memory : m)));
    setEditing(null);
    notify(t("set.memoryEdited"));
  };

  const add = async () => {
    const content = draft.trim();
    if (!content) return;
    const res = await apiFetch("/api/account/memories", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content }),
    });
    if (!res.ok) return notify(await errorMessage(res), true);
    const { memory, duplicate } = (await res.json()) as { memory: MemoryItem; duplicate: boolean };
    setDraft("");
    if (duplicate) return notify(t("set.memoryDup"));
    setItems((list) => [...list, memory]);
    notify(t("set.memoryAdded"));
  };

  const remove = async (id: string) => {
    const before = items;
    setItems((list) => list.filter((m) => m.id !== id));
    const res = await apiFetch(`/api/account/memories/${id}`, { method: "DELETE" });
    if (!res.ok) {
      setItems(before);
      notify(await errorMessage(res), true);
    }
  };

  const clearAll = async () => {
    setConfirmClear(false);
    const res = await apiFetch("/api/account/memories", { method: "DELETE" });
    if (!res.ok) return notify(await errorMessage(res), true);
    setItems([]);
    notify(t("set.forgotAll"));
  };

  return (
    <Section
      title={t("set.memory")}
      description={t("set.memoryHint")}
    >
      <Toggle label={t("set.memoryOn")} checked={enabled} onChange={onToggle} description={enabled ? undefined : t("set.memoryOffHint")} />
      {enabled && <Toggle label={t("set.autoMemory")} checked={autoMemory} onChange={onAutoMemory} description={t("set.autoMemoryHint")} />}

      <ul className="mt-3 flex flex-col gap-2" aria-label={t("set.memory")}>
        {items.length === 0 && <li className="text-sm text-muted">{t("set.memoryEmpty")}</li>}
        {items.map((m) => (
          <li key={m.id} className="flex items-start gap-2 rounded-xl border border-white/10 px-3 py-2 text-sm">
            {editing?.id === m.id ? (
              <form
                className="flex min-w-0 flex-1 gap-1"
                onSubmit={(e) => {
                  e.preventDefault();
                  void saveEdit();
                }}
              >
                <input
                  value={editing.text}
                  onChange={(e) => setEditing({ id: m.id, text: e.target.value })}
                  maxLength={MAX_MEMORY_CHARS}
                  aria-label={t("set.edit")}
                  autoFocus
                  className="min-w-0 flex-1 rounded-lg border border-white/10 bg-transparent px-2 py-1 text-base outline-none focus:border-primary md:text-sm"
                />
                <button type="submit" aria-label={t("set.save")} className="rounded-lg p-1 text-ok">
                  <Check className="size-4" aria-hidden />
                </button>
                <button type="button" onClick={() => setEditing(null)} aria-label={t("set.cancel")} className="rounded-lg p-1 text-muted">
                  <X className="size-4" aria-hidden />
                </button>
              </form>
            ) : (
              <>
                <span className="min-w-0 flex-1 break-words">
                  {m.content}
                  {m.source === "auto" && (
                    <span className="ml-2 rounded-full bg-primary/15 px-1.5 py-0.5 text-[10px] text-primary-2">{t("set.autoBadge")}</span>
                  )}
                </span>
                <button
                  type="button"
                  onClick={() => setEditing({ id: m.id, text: m.content })}
                  aria-label={t("set.edit")}
                  className="rounded-lg p-1 text-muted hover:text-ink"
                >
                  <Pencil className="size-4" aria-hidden />
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => void remove(m.id)}
              aria-label={t("set.forget", { item: m.content })}
              className="rounded-lg p-1 text-muted hover:text-fail"
            >
              <Trash2 className="size-4" aria-hidden />
            </button>
          </li>
        ))}
      </ul>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
        className="mt-3 flex gap-2"
      >
        <label htmlFor="memory-add" className="sr-only">
          {t("set.memoryAddLabel")}
        </label>
        <input
          id="memory-add"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          maxLength={MAX_MEMORY_CHARS}
          placeholder={t("set.memoryPlaceholder")}
          disabled={items.length >= MAX_MEMORIES}
          className="min-w-0 flex-1 rounded-xl border border-white/10 bg-transparent px-3 py-2 text-base outline-none focus:border-primary"
        />
        <button type="submit" disabled={!draft.trim()} className="rounded-xl bg-primary px-4 text-sm font-medium text-white disabled:opacity-40">
          {t("set.add")}
        </button>
      </form>

      {items.length > 0 &&
        (confirmClear ? (
          <div className="mt-3 flex items-center gap-2 text-sm">
            <span>{t("set.forgetAllConfirm", { count: items.length })}</span>
            <button type="button" onClick={() => void clearAll()} className="rounded-full bg-fail/80 px-3 py-1 text-white">
              {t("set.forgetAllYes")}
            </button>
            <button type="button" onClick={() => setConfirmClear(false)} className="px-2 text-muted">
              {t("set.no")}
            </button>
          </div>
        ) : (
          <button type="button" onClick={() => setConfirmClear(true)} className="mt-3 w-fit text-sm text-fail hover:underline">
            {t("set.forgetAll")}
          </button>
        ))}
    </Section>
  );
}

function LogoutButton() {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        await fetch("/api/auth/logout", { method: "POST" }).catch(() => null);
        try {
          localStorage.removeItem(SESSION_HINT_KEY);
        } catch {
          /* ignore */
        }
        window.location.assign("/login");
      }}
      className="inline-flex w-fit items-center gap-2 rounded-full px-4 py-2 text-sm ring-1 ring-white/15 hover:bg-white/5 disabled:opacity-50"
    >
      <LogOut className="size-4" aria-hidden /> {t("set.logout")}
    </button>
  );
}

function DeleteAccountSection({ isAdmin }: { isAdmin: boolean }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  return (
    <section aria-labelledby="danger-title" className="rounded-3xl border border-fail/30 p-5">
      <h2 id="danger-title" className="font-medium text-fail">
        {t("set.delete")}
      </h2>
      <p className="mt-1 text-sm text-muted">
        {t("set.deleteHint")}
        {isAdmin && t("set.deleteAdminHint")}
      </p>
      {!open ? (
        <button type="button" onClick={() => setOpen(true)} className="mt-3 text-sm text-fail hover:underline">
          {t("set.deleteOpen")}
        </button>
      ) : (
        <form
          className="mt-3 flex flex-col gap-3"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError(null);
            const res = await apiFetch("/api/account", {
              method: "DELETE",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ password, confirm }),
            });
            setBusy(false);
            if (!res.ok) return setError(await errorMessage(res));
            try {
              localStorage.removeItem(SESSION_HINT_KEY);
            } catch {
              /* ignore */
            }
            window.location.assign("/");
          }}
        >
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-muted">{t("set.password")}</span>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              required
              className="rounded-xl border border-white/10 bg-transparent px-3 py-2 text-base outline-none focus:border-fail"
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-muted">{t("set.typeDelete", { word: "DELETE" })}</span>
            <input
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              autoComplete="off"
              className="rounded-xl border border-white/10 bg-transparent px-3 py-2 text-base outline-none focus:border-fail"
            />
          </label>
          {error && (
            <p role="alert" className="text-sm text-fail">
              {error}
            </p>
          )}
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={busy || !password || confirm !== "DELETE"}
              className="rounded-full bg-fail px-4 py-2 text-sm font-medium text-white disabled:opacity-40"
            >
              {t("set.deleteForever")}
            </button>
            <button type="button" onClick={() => setOpen(false)} className="px-3 text-sm text-muted">
              {t("set.cancel")}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}

// ───────────────────────── small UI pieces ─────────────────────────

function Section({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  const id = `s-${title.replace(/\W+/g, "-").toLowerCase()}`;
  return (
    <section aria-labelledby={id} className="rounded-3xl border border-white/10 bg-panel p-5 backdrop-blur">
      <h2 id={id} className="font-medium">
        {title}
      </h2>
      {description && <p className="mt-1 text-sm text-muted">{description}</p>}
      <div className="mt-3 flex flex-col">{children}</div>
    </section>
  );
}

function Toggle({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-start justify-between gap-4">
      <span className="text-sm">
        {label}
        {description && <span className="mt-0.5 block text-xs text-muted">{description}</span>}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${checked ? "bg-primary" : "bg-white/20"}`}
      >
        <span
          className={`absolute top-0.5 left-0.5 size-5 rounded-full bg-[#fff] shadow transition-transform ${checked ? "translate-x-5" : ""}`}
        />
      </button>
    </label>
  );
}

function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex w-fit rounded-full p-1 ring-1 ring-white/10">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={`rounded-full px-4 py-1.5 text-sm ${value === o.value ? "bg-primary text-white" : "text-muted hover:text-ink"}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
