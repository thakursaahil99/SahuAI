/**
 * Shape of GET /api/health. Shared so the UI, scripts and future admin
 * dashboard all read the same contract.
 */

/**
 * ok = green, warn = works but not ideal (e.g. model not in RAM yet), fail = broken,
 * skip = service intentionally not configured yet (e.g. no SEARXNG_URL before Phase 3).
 */
export type CheckStatus = "ok" | "warn" | "fail" | "skip";

/** ok = all green, degraded = some warnings, down = at least one hard failure. */
export type OverallStatus = "ok" | "degraded" | "down";

export interface HealthCheck {
  /** Stable machine name, e.g. "database", "ollama", "chat_model". */
  name: string;
  status: CheckStatus;
  latencyMs: number;
  /** Short human-readable explanation (Hinglish ok). Never contains secrets. */
  detail?: string;
}

export interface HealthReport {
  status: OverallStatus;
  service: "sahu-ai-web";
  version: string;
  uptimeSec: number;
  timestamp: string;
  /** True when the expensive checks (real SearXNG JSON search) ran. */
  deep: boolean;
  checks: HealthCheck[];
}

/** Worst check wins: any fail → down, else any warn → degraded, else ok. Skipped checks don't count. */
export function summarizeChecks(checks: readonly HealthCheck[]): OverallStatus {
  if (checks.some((c) => c.status === "fail")) return "down";
  if (checks.some((c) => c.status === "warn")) return "degraded";
  return "ok";
}
