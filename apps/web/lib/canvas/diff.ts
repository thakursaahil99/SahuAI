/**
 * Line diff for the canvas "what changed" view (Phase 16). Plain LCS over lines — canvases are
 * small (≤ 60k chars), so O(n·m) is fine; above LIMIT lines it falls back to "all removed / all added".
 * Shared by the browser and the server (no Node APIs).
 */

export type DiffLine = { kind: "same" | "add" | "del"; text: string };

const LIMIT = 2500;

export function diffLines(before: string, after: string): DiffLine[] {
  const a = before.split("\n");
  const b = after.split("\n");
  if (a.length > LIMIT || b.length > LIMIT) {
    return [...a.map((text) => ({ kind: "del" as const, text })), ...b.map((text) => ({ kind: "add" as const, text }))];
  }
  // Trim the common head/tail first (most edits touch a small part).
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const midA = a.slice(start, endA);
  const midB = b.slice(start, endB);
  const n = midA.length;
  const m = midB.length;
  const lcs: Uint16Array[] = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i]![j] = midA[i] === midB[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
    }
  }
  const out: DiffLine[] = a.slice(0, start).map((text) => ({ kind: "same", text }));
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (midA[i] === midB[j]) {
      out.push({ kind: "same", text: midA[i]! });
      i++;
      j++;
    } else if (lcs[i + 1]![j]! >= lcs[i]![j + 1]!) {
      out.push({ kind: "del", text: midA[i++]! });
    } else {
      out.push({ kind: "add", text: midB[j++]! });
    }
  }
  while (i < n) out.push({ kind: "del", text: midA[i++]! });
  while (j < m) out.push({ kind: "add", text: midB[j++]! });
  for (const text of a.slice(endA)) out.push({ kind: "same", text });
  return out;
}

export function diffStats(lines: DiffLine[]): { added: number; removed: number } {
  return { added: lines.filter((l) => l.kind === "add").length, removed: lines.filter((l) => l.kind === "del").length };
}
