#!/usr/bin/env node
// Converts training/notebooks/src/*.py (jupytext "percent" format) into .ipynb files that
// open directly in Colab / Kaggle. We keep the .py as the source of truth because it diffs
// cleanly in git. Run: node training/scripts/build-notebooks.mjs
//
//   # %%               → code cell
//   # %% [markdown]    → markdown cell (leading "# " stripped from each line)
//   # %pip … / # !cmd  → uncommented in code cells (Jupyter magics)
//   # %% [include <path>] → code cell "%%writefile <basename>" + that file's content (path relative to src/)
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { TRAINING_DIR } from "./lib/common.mjs";

const SRC = path.join(TRAINING_DIR, "notebooks", "src");
const OUT = path.join(TRAINING_DIR, "notebooks");

function toCells(source) {
  const cells = [];
  let current = null;
  for (const line of source.replace(/\r\n/g, "\n").split("\n")) {
    // "# %% [include ../../nano/sahu_nano.py]" → a code cell that writes that file with %%writefile,
    // so shared code (e.g. the sahu-nano model) has one source of truth.
    const include = line.match(/^# %% \[include ([^\]\s]+)\]\s*$/);
    if (include) {
      const file = path.resolve(SRC, include[1]);
      const body = readFileSync(file, "utf8").replace(/\r\n/g, "\n").replace(/\n+$/, "").split("\n");
      cells.push({ type: "code", lines: [`%%writefile ${path.basename(file)}`, ...body] });
      current = null; // lines until the next marker are ignored
      continue;
    }
    const marker = line.match(/^# %%(\s*\[markdown\])?\s*$/);
    if (marker) {
      current = { type: marker[1] ? "markdown" : "code", lines: [] };
      cells.push(current);
      continue;
    }
    if (!current) continue; // header before the first cell marker is ignored
    if (current.type === "markdown") current.lines.push(line.replace(/^# ?/, ""));
    else current.lines.push(line.replace(/^# (%pip |%%capture|!)/, "$1"));
  }
  return cells
    .map((c) => {
      while (c.lines.length && !c.lines.at(-1).trim()) c.lines.pop();
      while (c.lines.length && !c.lines[0].trim()) c.lines.shift();
      return c;
    })
    .filter((c) => c.lines.length)
    .map((c) => {
      const src = c.lines.map((l, i) => (i < c.lines.length - 1 ? l + "\n" : l));
      return c.type === "markdown"
        ? { cell_type: "markdown", metadata: {}, source: src }
        : { cell_type: "code", execution_count: null, metadata: {}, outputs: [], source: src };
    });
}

for (const file of readdirSync(SRC).filter((f) => f.endsWith(".py")).sort()) {
  const cells = toCells(readFileSync(path.join(SRC, file), "utf8"));
  const nb = {
    cells,
    metadata: {
      accelerator: "GPU",
      colab: { gpuType: "T4", provenance: [] },
      kernelspec: { display_name: "Python 3", language: "python", name: "python3" },
      language_info: { name: "python" },
    },
    nbformat: 4,
    nbformat_minor: 5,
  };
  nb.cells.forEach((c, i) => (c.id = `cell-${i}`));
  const out = path.join(OUT, file.replace(/\.py$/, ".ipynb"));
  writeFileSync(out, JSON.stringify(nb, null, 1) + "\n", "utf8");
  console.log(`wrote ${path.relative(TRAINING_DIR, out)}  (${cells.length} cells)`);
}
