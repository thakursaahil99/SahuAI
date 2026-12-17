// Python sandbox runner (Phase 12, build prompt §14.2 `run_python`). Runs in its OWN Node
// process started by lib/agent/python.ts with the permission model on:
//   --permission  (fs read: Pyodide + this folder + package cache; fs write: package cache only;
//                  no child processes, no workers, no addons, no WASI)
//   --disallow-code-generation-from-strings  (no eval / new Function → no route back to Node)
// Inside: Python's `js` / `pyodide_js` bridges are removed and network globals deleted before the
// user's code runs. Python's own filesystem is in memory: /data has the input files, /out is
// for files to return, matplotlib figures come back as PNGs. The parent kills us after the timeout.
//
// Protocol: one JSON object on stdin {code, files:[{name, base64}]} → status lines on stdout:
//   {"ready":true}  (packages loaded; the parent starts the run timer)
//   {"result":{ok, stdout, stderr, error?, value?, images:[base64], files:[{name, content}]}}

import { constants as fsConstants } from "node:fs";
import { pathToFileURL } from "node:url";

const [pyodideDir, cacheDir] = process.argv.slice(2);
const MAX_OUT = 20_000;
const MAX_FILES = 5;
const MAX_FILE_BYTES = 2_000_000;

const emit = (obj) => process.stdout.write(`${JSON.stringify(obj)}\n`);

async function readStdin() {
  let data = "";
  for await (const chunk of process.stdin) data += chunk;
  return JSON.parse(data);
}

function capped() {
  let text = "";
  return {
    push: (s) => {
      if (text.length < MAX_OUT) text += `${s}\n`;
    },
    get: () => (text.length > MAX_OUT ? `${text.slice(0, MAX_OUT)}\n… [output cut]` : text),
  };
}

const input = await readStdin();
const out = capped();
const err = capped();

// The permission model blocks process.binding; Pyodide's NODEFS only needs the fs flag constants.
const realBinding = process.binding;
process.binding = (name) => {
  if (name === "constants") return { fs: fsConstants };
  throw new Error("process.binding is not available in the sandbox");
};

const { loadPyodide } = await import(pathToFileURL(`${pyodideDir}/pyodide.mjs`).href);
const py = await loadPyodide({
  indexURL: `${pyodideDir}/`,
  packageCacheDir: cacheDir,
  // The `js` module sees only this object, not Node's globalThis.
  jsglobals: Object.freeze(Object.create(null)),
  stdout: out.push,
  stderr: err.push,
  checkAPIVersion: true,
});

// Load the packages the code imports (numpy, pandas, matplotlib…) while the network is still on.
await py.loadPackagesFromImports(input.code, { messageCallback: () => {}, errorCallback: () => {} });

py.FS.mkdirTree("/data");
py.FS.mkdirTree("/out");
for (const f of (input.files ?? []).slice(0, 10)) {
  const name = String(f.name).replace(/[^\w.\- ]+/g, "_").slice(0, 100);
  py.FS.writeFile(`/data/${name}`, Buffer.from(String(f.base64), "base64"));
}
py.runPython(`
import os, sys
os.chdir("/data")
# Charts render off-screen (Agg). Pyodide's default backend draws in a browser page via \`js\`,
# which the sandbox removes; plt.show() then just does nothing and figures are collected below.
os.environ["MPLBACKEND"] = "Agg"
if any(m == "matplotlib" or m.startswith("matplotlib.") for m in list(sys.modules)):
    import matplotlib
    matplotlib.use("Agg")
`);

// ── lock down: no bridge to JavaScript, no network ──
process.binding = realBinding;
for (const name of ["js", "pyodide_js"]) {
  try {
    py.unregisterJsModule(name);
  } catch {
    /* not registered */
  }
}
py.runPython(`
import sys
for _m in [m for m in sys.modules if m == "js" or m.startswith("js.") or m == "pyodide_js" or m.startswith("pyodide_js.")]:
    del sys.modules[_m]
class _Blocked:
    def find_spec(self, name, path=None, target=None):
        if name in ("js", "pyodide_js") or name.startswith(("js.", "pyodide_js.", "pyodide.http", "pyodide.code", "micropip")):
            raise ImportError(f"{name} is not available in the sandbox")
        return None
sys.meta_path.insert(0, _Blocked())
# In Node, Pyodide's os.system / popen reach the host's child_process (the permission model
# blocks it too, but by crashing the process). Fail cleanly instead.
import os
def _no_processes(*a, **k):
    raise PermissionError("running programs is not allowed in the sandbox")
for _name in ("system", "popen", "spawnl", "spawnv", "spawnve", "execv", "execve", "fork", "forkpty", "posix_spawn", "posix_spawnp"):
    if hasattr(os, _name):
        setattr(os, _name, _no_processes)
# Libraries like pandas import subprocess at start-up: give them a module that refuses to run anything.
import types
_sp = types.ModuleType("subprocess")
_sp.PIPE, _sp.STDOUT, _sp.DEVNULL = -1, -2, -3
class _SubprocessError(Exception): pass
_sp.SubprocessError = _SubprocessError
_sp.CalledProcessError = type("CalledProcessError", (_SubprocessError,), {})
_sp.TimeoutExpired = type("TimeoutExpired", (_SubprocessError,), {})
for _name in ("run", "call", "check_call", "check_output", "getoutput", "getstatusoutput", "Popen"):
    setattr(_sp, _name, _no_processes)
sys.modules["subprocess"] = _sp
del types, _sp, _SubprocessError
del _m, _Blocked, _name
`);
for (const g of ["fetch", "WebSocket", "XMLHttpRequest", "EventSource", "Request", "Response", "Headers"]) {
  try {
    delete globalThis[g];
  } catch {
    /* ignore */
  }
}

emit({ ready: true });

const result = { ok: true, stdout: "", stderr: "", images: [], files: [] };
try {
  const value = await py.runPythonAsync(input.code);
  if (value !== undefined && value !== null) {
    const text = typeof value === "object" && "toString" in value ? value.toString() : String(value);
    result.value = text.slice(0, 2000);
    value?.destroy?.();
  }
} catch (e) {
  result.ok = false;
  // Keep the useful last lines of the Python traceback.
  result.error = String(e?.message ?? e).split("\n").filter(Boolean).slice(-6).join("\n").slice(0, 2000);
}

try {
  const collected = py.runPython(`
import sys, io, base64, os
_imgs = []
if "matplotlib.pyplot" in sys.modules:
    import matplotlib.pyplot as _plt
    for _n in _plt.get_fignums()[:4]:
        _buf = io.BytesIO()
        _plt.figure(_n).savefig(_buf, format="png", dpi=100, bbox_inches="tight")
        _imgs.append(base64.b64encode(_buf.getvalue()).decode())
    _plt.close("all")
_files = []
for _name in sorted(os.listdir("/out"))[:${MAX_FILES}]:
    _p = os.path.join("/out", _name)
    if os.path.isfile(_p):
        with open(_p, "rb") as _f:
            _data = _f.read(${MAX_FILE_BYTES})
        # Text comes back as text; images and other binary files as base64.
        if _name.lower().endswith((".png", ".jpg", ".jpeg", ".gif", ".webp", ".pdf", ".xlsx", ".zip")) or b"\\x00" in _data:
            _files.append((_name, base64.b64encode(_data).decode(), "base64"))
        else:
            _files.append((_name, _data.decode("utf-8", "replace"), ""))
[_imgs, _files]
`);
  const [imgs, files] = collected.toJs();
  collected.destroy();
  result.images = imgs;
  result.files = files.map(([name, content, encoding]) => ({ name, content, ...(encoding && { encoding }) }));
} catch (e) {
  result.stderr += `\n[collecting output failed: ${String(e?.message ?? e).slice(0, 200)}]`;
}

result.stdout = out.get();
result.stderr = (err.get() + result.stderr).trim();
emit({ result });
process.exit(0);
