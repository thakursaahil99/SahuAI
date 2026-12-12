"use client";

import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { useMemo, useState } from "react";
import { CopyButton } from "@/components/chat/copy-button";
import { toCsv, type TableBlock } from "@/lib/genui/schema";
import { formatValue } from "@/lib/genui/scale";

type Cell = string | number | null;

/** Sorts numbers numerically and text with Hindi/English-aware collation; empty cells last. */
function compare(a: Cell, b: Cell): number {
  if (a === null || a === "") return b === null || b === "" ? 0 : 1;
  if (b === null || b === "") return -1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b), ["hi", "en"], { numeric: true, sensitivity: "base" });
}

export function DataTable({ columns, rows, unit }: { columns: string[]; rows: Cell[][]; unit?: string }) {
  const [sort, setSort] = useState<{ col: number; dir: 1 | -1 } | null>(null);

  const sorted = useMemo(() => {
    if (!sort) return rows;
    return [...rows].sort((a, b) => compare(a[sort.col] ?? null, b[sort.col] ?? null) * sort.dir);
  }, [rows, sort]);

  const cycle = (col: number) =>
    setSort((s) => (s?.col !== col ? { col, dir: 1 } : s.dir === 1 ? { col, dir: -1 } : null));

  return (
    <div>
      <div className="overflow-x-auto rounded-2xl border border-white/10">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr>
              {columns.map((c, i) => {
                const state = sort?.col === i ? (sort.dir === 1 ? "ascending" : "descending") : "none";
                const Icon = state === "ascending" ? ArrowUp : state === "descending" ? ArrowDown : ArrowUpDown;
                return (
                  <th key={i} scope="col" aria-sort={state} className="bg-white/5 p-0 text-left font-medium">
                    <button
                      type="button"
                      onClick={() => cycle(i)}
                      className="flex w-full items-center gap-1 px-3 py-2 hover:text-primary-2"
                      title="Sort"
                    >
                      {c || <span className="sr-only">Label</span>}
                      <Icon className="size-3 shrink-0 opacity-60" aria-hidden />
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {sorted.map((r, ri) => (
              <tr key={ri} className="border-t border-white/5">
                {columns.map((_, ci) => {
                  const v = r[ci] ?? null;
                  const num = typeof v === "number";
                  return (
                    <td key={ci} className={`px-3 py-2 align-top ${num ? "text-right font-mono tabular-nums" : ""}`}>
                      {v === null ? "—" : num ? formatValue(v, { unit }) : v}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-1 flex justify-end">
        <CopyButton text={toCsv(columns, sorted)} label="Copy CSV" />
      </div>
    </div>
  );
}

export function TableView({ block }: { block: TableBlock }) {
  return (
    <figure className="genui-card">
      {block.title && <figcaption className="mb-3 font-medium">{block.title}</figcaption>}
      <DataTable columns={block.columns} rows={block.rows} />
    </figure>
  );
}
