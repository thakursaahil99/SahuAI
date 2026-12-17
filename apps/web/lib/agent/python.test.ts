import { describe, expect, it } from "vitest";
import { locatePyodide, runPython, sandboxArgs } from "./python";

const installed = locatePyodide() !== null;
const signal = () => new AbortController().signal;
const enc = (s: string) => new TextEncoder().encode(s);

describe("sandboxArgs", () => {
  it("turns on the permission model with read-only Pyodide and no code generation", () => {
    const args = sandboxArgs({ pyodideDir: "C:\\p\\pyodide", runnerPath: "C:\\app\\sandbox\\python-runner.mjs", cacheDir: "C:\\app\\data\\cache", memoryMb: 1024 });
    expect(args).toContain("--permission");
    expect(args).toContain("--disallow-code-generation-from-strings");
    expect(args).toContain("--allow-fs-read=C:/p/pyodide/*");
    expect(args.filter((a) => a.startsWith("--allow-fs-write"))).toEqual(["--allow-fs-write=C:/app/data/cache/*"]);
    expect(args.some((a) => /allow-(child-process|worker|addons|wasi)/.test(a))).toBe(false);
    expect(args).toContain("--max-old-space-size=512");
  });
});

// Real Pyodide runs (no network needed: only the standard library is used).
describe.skipIf(!installed)("runPython (Pyodide sandbox)", () => {
  it("runs code, captures print and the last value", async () => {
    const r = await runPython("import statistics\nprint('mean', statistics.mean([3, 5, 8, 13]))\n6 * 7", [], signal());
    expect(r).toMatchObject({ ok: true, stdout: "mean 7.25\n", value: "42" });
  }, 60_000);

  it("reads /data files and returns /out files", async () => {
    const code = [
      "import csv",
      "rows = list(csv.DictReader(open('/data/sales.csv')))",
      "avg = sum(float(r['amount']) for r in rows) / len(rows)",
      "open('/out/avg.txt', 'w').write(f'{avg:.2f}')",
      "print(avg)",
    ].join("\n");
    const r = await runPython(code, [{ name: "sales.csv", bytes: enc("month,amount\nJan,100\nFeb,250\nMar,150\n") }], signal());
    expect(r.ok).toBe(true);
    expect(r.stdout.trim()).toBe("166.66666666666666");
    expect(r.files).toEqual([{ name: "avg.txt", content: "166.67" }]);
  }, 60_000);

  it("returns binary /out files as base64", async () => {
    const r = await runPython("open('/out/blob.bin', 'wb').write(bytes([0, 1, 2]))\nopen('/out/pic.png', 'wb').write(b'PNGDATA')", [], signal());
    expect(r.files).toEqual([
      { name: "blob.bin", content: "AAEC", encoding: "base64" },
      { name: "pic.png", content: Buffer.from("PNGDATA").toString("base64"), encoding: "base64" },
    ]);
  }, 60_000);

  it("returns Python errors as text", async () => {
    const r = await runPython("1 / 0", [], signal());
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/ZeroDivisionError/);
  }, 60_000);

  it("blocks programs, the JS bridge, the network and the host disk", async () => {
    const code = `
out = []
def t(f):
    try:
        f(); out.append("OPEN")
    except BaseException as e:
        out.append(type(e).__name__)
import os
t(lambda: os.system("whoami"))
t(lambda: __import__("subprocess").run(["whoami"]))
t(lambda: __import__("js"))
t(lambda: __import__("pyodide_js"))
t(lambda: open("C:/Windows/win.ini").read())
t(lambda: open("/etc/passwd").read())
import socket
t(lambda: socket.create_connection(("127.0.0.1", 3000), 2))
print(",".join(out))
print(sorted(k for k in os.environ if "SECRET" in k or "DATABASE" in k or "AUTH" in k))
`;
    const r = await runPython(code, [], signal());
    expect(r.ok).toBe(true);
    const [results, envKeys] = r.stdout.trim().split("\n");
    expect(results!.split(",")).not.toContain("OPEN");
    expect(envKeys).toBe("[]");
  }, 60_000);

  it("stops code that runs too long", async () => {
    const t0 = Date.now();
    const r = await runPython("while True:\n    pass", [], signal(), { runTimeoutMs: 2000 });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/longer than 2 s/);
    expect(Date.now() - t0).toBeLessThan(30_000);
  }, 60_000);

  it("stops code that uses too much memory", async () => {
    const r = await runPython("blocks = []\nwhile True:\n    blocks.append(bytearray(50 * 1024 * 1024))", [], signal(), {
      memoryMb: 400,
      runTimeoutMs: 20_000,
    });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/memory|MemoryError|stopped/i);
  }, 60_000);

  it("can be cancelled", async () => {
    const ac = new AbortController();
    const p = runPython("while True:\n    pass", [], ac.signal, { runTimeoutMs: 30_000 });
    setTimeout(() => ac.abort(), 3000);
    expect((await p).error).toBe("Cancelled.");
  }, 60_000);
});
