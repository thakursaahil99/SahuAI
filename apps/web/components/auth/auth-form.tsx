"use client";

import { Eye, EyeOff, Loader2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { PASSWORD_MIN, PRODUCT_NAME, type SignupMode } from "@sahu/shared";

interface Props {
  mode: "login" | "signup";
  next: string;
  signupMode: SignupMode;
  /** No accounts yet → this signup creates the admin. */
  firstUser?: boolean;
}

const field =
  "w-full rounded-2xl border border-white/10 bg-white/5 px-4 py-3 text-base outline-none transition-colors placeholder:text-muted/60 focus:border-primary/60";

export function AuthForm({ mode, next, signupMode, firstUser }: Props) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** Signed in; the next page is loading (the first load can take a while in dev mode). */
  const [done, setDone] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const isSignup = mode === "signup";
  const needInvite = isSignup && signupMode === "invite" && !firstUser;

  const submit = async (form: FormData) => {
    setBusy(true);
    setError(null);
    const payload = Object.fromEntries(
      [...form.entries()].filter(([, v]) => typeof v === "string" && v !== "").map(([k, v]) => [k, v]),
    );
    try {
      const res = await fetch(`/api/auth/${mode}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        setError(body?.error ?? `The server returned HTTP ${res.status}`);
        setBusy(false);
        return;
      }
      setDone(true);
      // Full navigation so every server component sees the new session cookie.
      window.location.assign(next);
    } catch {
      setError("Couldn't connect to the server 📡");
      setBusy(false);
    }
  };

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center gap-6 px-5 py-10">
      <div className="flex flex-col items-center gap-3 text-center">
        <Link href="/" aria-label={`${PRODUCT_NAME} home`}>
          <span aria-hidden className="orb-idle block size-14 rounded-full bg-gradient-to-br from-primary to-primary-2" />
        </Link>
        <h1 className="text-2xl font-semibold">{isSignup ? "Create your Sahu AI account" : "Welcome back 👋"}</h1>
        <p className="text-sm text-muted">
          {isSignup ? "Your chats are saved only on this server. They never leave it." : "Log in and pick up where you left off."}
        </p>
      </div>

      {firstUser && (
        <p className="rounded-2xl border border-accent/30 bg-accent/10 px-4 py-3 text-sm text-accent">
          ✨ There are no accounts yet. This first account will be the <strong>admin</strong>.
        </p>
      )}

      {isSignup && signupMode === "closed" && !firstUser ? (
        <p className="rounded-2xl border border-white/10 bg-panel px-4 py-4 text-center text-muted">
          New sign-ups are closed right now. Please contact the admin.
        </p>
      ) : (
        <form
          action={submit}
          className="flex flex-col gap-3 rounded-3xl border border-white/10 bg-panel p-5 shadow-2xl shadow-black/30 backdrop-blur"
        >
          {isSignup && (
            <label className="flex flex-col gap-1.5 text-sm">
              Name
              <input name="name" required maxLength={60} autoComplete="name" placeholder="Your name" className={field} />
            </label>
          )}
          <label className="flex flex-col gap-1.5 text-sm">
            Email
            <input
              name="email"
              type="email"
              required
              maxLength={254}
              autoComplete="email"
              inputMode="email"
              placeholder="you@example.com"
              className={field}
            />
          </label>
          <label className="flex flex-col gap-1.5 text-sm">
            Password
            <span className="relative">
              <input
                name="password"
                type={showPassword ? "text" : "password"}
                required
                minLength={isSignup ? PASSWORD_MIN : undefined}
                maxLength={128}
                autoComplete={isSignup ? "new-password" : "current-password"}
                placeholder={isSignup ? `At least ${PASSWORD_MIN} characters` : "••••••••"}
                className={`${field} pr-12`}
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? "Hide password" : "Show password"}
                className="absolute inset-y-0 right-2 my-auto grid size-9 place-items-center rounded-xl text-muted hover:text-ink"
              >
                {showPassword ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
              </button>
            </span>
          </label>
          {needInvite && (
            <label className="flex flex-col gap-1.5 text-sm">
              Invite code
              <input name="inviteCode" required maxLength={64} autoComplete="off" placeholder="Code from the admin" className={field} />
            </label>
          )}

          {done && (
            <p role="status" className="rounded-2xl border border-ok/40 bg-ok/10 px-4 py-2.5 text-sm">
              {isSignup ? "✅ Account created! Opening your chat…" : "✅ Logged in! Opening your chat…"}
            </p>
          )}

          {error && (
            <p role="alert" className="rounded-2xl border border-fail/40 bg-fail/10 px-4 py-2.5 text-sm">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={busy || done}
            className="mt-1 inline-flex items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-primary to-primary-2 px-4 py-3 font-medium text-white shadow-lg shadow-primary/25 transition-opacity hover:opacity-95 disabled:opacity-60"
          >
            {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {isSignup ? "Create account" : "Log in"}
          </button>
        </form>
      )}

      <p className="text-center text-sm text-muted">
        {isSignup ? (
          <>
            Already have an account?{" "}
            <Link href={`/login?next=${encodeURIComponent(next)}`} className="text-primary-2 underline underline-offset-2">
              Log in
            </Link>
          </>
        ) : signupMode !== "closed" ? (
          <>
            New here?{" "}
            <Link href={`/signup?next=${encodeURIComponent(next)}`} className="text-primary-2 underline underline-offset-2">
              Create an account
            </Link>
          </>
        ) : (
          "Forgot your password? Ask the admin to reset it."
        )}
      </p>
    </main>
  );
}
