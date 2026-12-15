/**
 * In-memory rate limiting (build prompt §7, §12).
 *
 * One web process serves the whole app (PC / Oracle VM), so process memory is
 * the simplest correct store. If the app ever runs as several replicas, move
 * this to Postgres (the daily chat quota already lives in `usage_daily`).
 */

export interface LimitResult {
  ok: boolean;
  /** Seconds until the oldest counted hit expires (when blocked). */
  retryAfterSec: number;
  remaining: number;
}

/** Sliding-window counter: at most `limit` hits per `windowMs` per key. */
export class SlidingWindowLimiter {
  private readonly hits = new Map<string, number[]>();
  private lastSweep = 0;

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  /** Would one more hit be allowed? Does not record anything. */
  check(key: string): LimitResult {
    const t = this.now();
    const list = this.prune(key, t);
    if (list.length >= this.limit) {
      return { ok: false, retryAfterSec: Math.ceil((list[0]! + this.windowMs - t) / 1000), remaining: 0 };
    }
    return { ok: true, retryAfterSec: 0, remaining: this.limit - list.length };
  }

  hit(key: string): void {
    const t = this.now();
    const list = this.prune(key, t);
    list.push(t);
    this.hits.set(key, list);
    this.sweep(t);
  }

  reset(key: string): void {
    this.hits.delete(key);
  }

  private prune(key: string, t: number): number[] {
    const list = (this.hits.get(key) ?? []).filter((x) => x > t - this.windowMs);
    if (list.length === 0) this.hits.delete(key);
    else this.hits.set(key, list);
    return list;
  }

  /** Occasionally forget idle keys so memory stays bounded. */
  private sweep(t: number) {
    if (t - this.lastSweep < this.windowMs) return;
    this.lastSweep = t;
    for (const key of [...this.hits.keys()]) this.prune(key, t);
  }
}

/** Caps how many generations one user runs at the same time (§7: max 2). */
export class UserConcurrency {
  private readonly active = new Map<string, number>();

  constructor(private readonly max: number) {}

  /** Returns a release function, or null if the user is already at the cap. */
  tryAcquire(userId: string): (() => void) | null {
    const n = this.active.get(userId) ?? 0;
    if (n >= this.max) return null;
    this.active.set(userId, n + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const left = (this.active.get(userId) ?? 1) - 1;
      if (left <= 0) this.active.delete(userId);
      else this.active.set(userId, left);
    };
  }
}

// ───────────── process-wide limiters (survive Next.js dev hot reload) ─────────────

const g = globalThis as unknown as {
  __sahuLimiters?: {
    loginByIp: SlidingWindowLimiter;
    loginByEmail: SlidingWindowLimiter;
    signupByIp: SlidingWindowLimiter;
  };
  __sahuUserConcurrency?: UserConcurrency;
};

const MIN = 60_000;

/**
 * Per-IP limits are deliberately generous: mobile carriers (e.g. Jio) and colleges put
 * thousands of people behind a few shared IPs, so "5 per IP" blocked real users of a
 * public deployment. Password guessing is still stopped by the per-account limit.
 */
export function getAuthLimiters(limits: { loginFailsPerIp?: number; signupsPerIpPerHour?: number } = {}) {
  g.__sahuLimiters ??= {
    // Failed logins per IP per 15 min (§12 asked for 5; raised for shared IPs, see above).
    loginByIp: new SlidingWindowLimiter(limits.loginFailsPerIp ?? 20, 15 * MIN),
    // Also per account, so rotating IPs can't brute-force one password. Higher than 5, so a
    // stranger can't easily lock the real owner out.
    loginByEmail: new SlidingWindowLimiter(10, 15 * MIN),
    signupByIp: new SlidingWindowLimiter(limits.signupsPerIpPerHour ?? 30, 60 * MIN),
  };
  return g.__sahuLimiters;
}

export function getUserConcurrency(max: number): UserConcurrency {
  g.__sahuUserConcurrency ??= new UserConcurrency(max);
  return g.__sahuUserConcurrency;
}
