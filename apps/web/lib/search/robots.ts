/**
 * Minimal robots.txt support (build prompt §4.2: "respect robots.txt").
 *
 * Follows RFC 9309: pick the group for our product token (else `*`), longest
 * matching rule wins, Allow wins ties, `*` and `$` wildcards. Results are
 * cached per origin for an hour.
 */

export const ROBOTS_TOKEN = "sahuai";

interface Rule {
  allow: boolean;
  path: string;
}

/** Returns the rules that apply to `token`. */
export function parseRobots(text: string, token = ROBOTS_TOKEN): Rule[] {
  const groups: { agents: string[]; rules: Rule[] }[] = [];
  let current: { agents: string[]; rules: Rule[] } | null = null;
  let lastWasAgent = false;

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    const m = /^([a-z-]+)\s*:\s*(.*)$/i.exec(line);
    if (!m) continue;
    const field = m[1]!.toLowerCase();
    const value = m[2]!.trim();

    if (field === "user-agent") {
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
    } else if ((field === "allow" || field === "disallow") && current) {
      // An empty Disallow means "allow everything": no rule needed.
      if (value) current.rules.push({ allow: field === "allow", path: value });
      lastWasAgent = false;
    } else {
      lastWasAgent = false;
    }
  }

  const mine = groups.filter((g) => g.agents.some((a) => a.split("/")[0] === token));
  const chosen = mine.length ? mine : groups.filter((g) => g.agents.includes("*"));
  return chosen.flatMap((g) => g.rules);
}

function ruleRegex(path: string): RegExp {
  const anchored = path.endsWith("$");
  const body = (anchored ? path.slice(0, -1) : path)
    .split("*")
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${body}${anchored ? "$" : ""}`);
}

export function isAllowed(rules: Rule[], pathWithQuery: string): boolean {
  let best: Rule | null = null;
  for (const rule of rules) {
    if (!ruleRegex(rule.path).test(pathWithQuery)) continue;
    if (!best || rule.path.length > best.path.length || (rule.path.length === best.path.length && rule.allow)) {
      best = rule;
    }
  }
  return best ? best.allow : true;
}

export type RobotsFetcher = (robotsUrl: string) => Promise<{ status: number; text: string }>;

const CACHE_TTL_MS = 60 * 60_000;
const CACHE_MAX = 500;

export class RobotsCache {
  private readonly cache = new Map<string, { rules: Rule[] | "deny-all"; at: number }>();

  constructor(
    private readonly fetchRobots: RobotsFetcher,
    private readonly now: () => number = Date.now,
  ) {}

  async allowed(pageUrl: string): Promise<boolean> {
    const url = new URL(pageUrl);
    const entry = await this.rulesFor(url.origin);
    if (entry === "deny-all") return false;
    return isAllowed(entry, url.pathname + url.search);
  }

  private async rulesFor(origin: string): Promise<Rule[] | "deny-all"> {
    const hit = this.cache.get(origin);
    if (hit && this.now() - hit.at < CACHE_TTL_MS) return hit.rules;

    let rules: Rule[] | "deny-all";
    try {
      const res = await this.fetchRobots(`${origin}/robots.txt`);
      // RFC 9309: 4xx = no restrictions; 5xx = assume everything is disallowed.
      if (res.status >= 500) rules = "deny-all";
      else if (res.status >= 400) rules = [];
      else rules = parseRobots(res.text);
    } catch {
      rules = []; // unreachable robots.txt: the page fetch itself will show whether the site is up
    }

    if (this.cache.size >= CACHE_MAX) this.cache.delete(this.cache.keys().next().value!);
    this.cache.set(origin, { rules, at: this.now() });
    return rules;
  }
}
