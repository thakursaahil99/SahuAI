"use client";

/**
 * fetch() for our own API with silent session renewal: on 401 it rotates the
 * refresh token once (POST /api/auth/refresh) and retries. If that still
 * fails, the session is really over → go to the login page.
 *
 * The retry happens even when the refresh call itself failed: another tab may
 * have rotated the (shared) cookies a moment earlier, and the retry then
 * succeeds with those.
 */

let refreshing: Promise<boolean> | null = null;

function refreshSession(): Promise<boolean> {
  refreshing ??= fetch("/api/auth/refresh", { method: "POST" })
    .then((r) => r.ok)
    .catch(() => false)
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

export function goToLogin(): void {
  const next = window.location.pathname + window.location.search;
  window.location.assign(`/login?next=${encodeURIComponent(next)}`);
}

export async function apiFetch(input: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(input, init);
  if (res.status !== 401) return res;

  await refreshSession();
  const retry = await fetch(input, init);
  if (retry.status === 401) goToLogin();
  return retry;
}

/** Reads `{ error }` from a failed JSON response, with a fallback. */
export async function errorMessage(res: Response): Promise<string> {
  const body = (await res.json().catch(() => null)) as { error?: string } | null;
  return body?.error ?? `The server returned HTTP ${res.status}`;
}
