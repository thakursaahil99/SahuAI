import { describe, expect, it } from "vitest";
import { summarizeChecks, type HealthCheck } from "@sahu/shared";
import {
  createChecks,
  describeError,
  listHasModel,
  normalizeModelName,
  runCheck,
  type HealthConfig,
  type HealthDeps,
} from "./checks";

const cfg: HealthConfig = {
  ollamaUrl: "http://ollama:11434",
  searxngUrl: "http://searxng:8080",
  chatModel: "qwen3:4b",
  embedModel: "nomic-embed-text",
};

type Route = (url: URL) => Response | Promise<Response>;

/** Fake fetch that routes by pathname; unknown paths behave like a refused connection. */
function fakeFetch(routes: Record<string, Route>): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const route = routes[url.pathname];
    if (!route) throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } });
    return route(url);
  }) as typeof fetch;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const healthyRoutes: Record<string, Route> = {
  "/api/version": () => json({ version: "0.13.0" }),
  "/api/tags": () => json({ models: [{ name: "qwen3:4b" }, { name: "nomic-embed-text:latest" }] }),
  "/api/ps": () => json({ models: [{ name: "qwen3:4b", model: "qwen3:4b" }] }),
  "/healthz": () => new Response("OK"),
  "/search": () => json({ results: [{ title: "a" }, { title: "b" }] }),
};

const healthyDeps = (overrides: Partial<HealthDeps> = {}): HealthDeps => ({
  fetch: fakeFetch(healthyRoutes),
  queryPgvectorVersion: async () => "0.8.0",
  ...overrides,
});

async function runAll(deps: HealthDeps, deep = false): Promise<Record<string, HealthCheck>> {
  const results = await Promise.all(createChecks(cfg, deps, { deep }).map((s) => runCheck(s, 1000)));
  return Object.fromEntries(results.map((r) => [r.name, r]));
}

describe("model name matching", () => {
  it("treats a bare name as :latest", () => {
    expect(normalizeModelName("nomic-embed-text")).toBe("nomic-embed-text:latest");
    expect(normalizeModelName(" Qwen3:4B ")).toBe("qwen3:4b");
  });

  it("matches on either name or model field", () => {
    expect(listHasModel([{ model: "nomic-embed-text:latest" }], "nomic-embed-text")).toBe(true);
    expect(listHasModel([{ name: "qwen3:8b" }], "qwen3:4b")).toBe(false);
    expect(listHasModel([], "qwen3:4b")).toBe(false);
  });
});

describe("runCheck", () => {
  it("turns a hang into a fail after the timeout and aborts the work", async () => {
    let aborted = false;
    const result = await runCheck(
      {
        name: "slow",
        run: (signal) =>
          new Promise(() => {
            signal.addEventListener("abort", () => (aborted = true));
          }),
      },
      30,
    );
    expect(result.status).toBe("fail");
    expect(result.detail).toMatch(/Timeout/);
    expect(aborted).toBe(true);
  });

  it("turns a thrown error into a fail instead of throwing", async () => {
    const result = await runCheck(
      {
        name: "boom",
        run: async () => {
          throw new Error("kaboom");
        },
      },
      1000,
    );
    expect(result).toMatchObject({ name: "boom", status: "fail", detail: "kaboom" });
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
  });
});

describe("describeError", () => {
  it("explains connection refused without leaking the URL", () => {
    const err = Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } });
    expect(describeError(err)).toMatch(/ECONNREFUSED/);
    expect(describeError("weird")).toBe("Unknown error");
  });
});

describe("createChecks", () => {
  it("is all green when every service is healthy", async () => {
    const checks = await runAll(healthyDeps());
    // Voice (Phase 7) is optional and not configured in `cfg`: those two are skipped, see below.
    const { whisper, piper, ...rest } = checks;
    expect([whisper?.status, piper?.status]).toEqual(["skip", "skip"]);
    expect(Object.values(rest).every((c) => c.status === "ok")).toBe(true);
    expect(summarizeChecks(Object.values(checks))).toBe("ok");
    expect(checks.searxng_json_search).toBeUndefined();
  });

  it("only runs the real SearXNG search in deep mode", async () => {
    const checks = await runAll(healthyDeps(), true);
    expect(checks.searxng_json_search).toMatchObject({ status: "ok", detail: expect.stringMatching(/2 results/) });
  });

  it("fails the database check when pgvector is missing", async () => {
    const checks = await runAll(healthyDeps({ queryPgvectorVersion: async () => null }));
    expect(checks.database?.status).toBe("fail");
  });

  it("fails chat_model while the model is still downloading", async () => {
    const fetch = fakeFetch({ ...healthyRoutes, "/api/tags": () => json({ models: [] }) });
    const checks = await runAll(healthyDeps({ fetch }));
    expect(checks.chat_model?.status).toBe("fail");
    expect(checks.embed_model?.status).toBe("fail");
    expect(summarizeChecks(Object.values(checks))).toBe("down");
  });

  it("tells you to import (not pull) a missing sahu-* model", async () => {
    const fetch = fakeFetch({ ...healthyRoutes, "/api/tags": () => json({ models: [] }) });
    const results = await Promise.all(
      createChecks({ ...cfg, chatModel: "sahu-1" }, healthyDeps({ fetch }), { deep: false }).map((s) => runCheck(s, 1000)),
    );
    const chat = results.find((r) => r.name === "chat_model");
    expect(chat?.status).toBe("fail");
    expect(chat?.detail).toContain("import-to-ollama");
    expect(chat?.detail).not.toContain("ollama pull sahu-1");
  });

  it("only warns (degraded) when the model is installed but not in RAM", async () => {
    const fetch = fakeFetch({ ...healthyRoutes, "/api/ps": () => json({ models: [] }) });
    const checks = await runAll(healthyDeps({ fetch }));
    expect(checks.chat_model_loaded?.status).toBe("warn");
    expect(summarizeChecks(Object.values(checks))).toBe("degraded");
  });

  it("reports Ollama down when it refuses connections", async () => {
    const { "/api/version": _v, "/api/tags": _t, "/api/ps": _p, ...rest } = healthyRoutes;
    const checks = await runAll(healthyDeps({ fetch: fakeFetch(rest) }));
    expect(checks.ollama?.status).toBe("fail");
    expect(checks.ollama?.detail).toMatch(/ECONNREFUSED/);
    expect(checks.searxng?.status).toBe("ok");
  });

  it("explains a 403 from SearXNG as JSON format being disabled", async () => {
    const fetch = fakeFetch({ ...healthyRoutes, "/search": () => new Response("Forbidden", { status: 403 }) });
    const checks = await runAll(healthyDeps({ fetch }), true);
    expect(checks.searxng_json_search?.detail).toMatch(/json/i);
  });

  it("skips database and SearXNG when they are not configured, and stays green", async () => {
    let searxCalls = 0;
    const fetch = fakeFetch({
      ...healthyRoutes,
      "/healthz": () => (searxCalls++, new Response("OK")),
      "/search": () => (searxCalls++, json({ results: [] })),
    });
    const results = await Promise.all(
      createChecks({ ...cfg, searxngUrl: undefined }, { fetch }, { deep: true }).map((s) => runCheck(s, 1000)),
    );
    const byName = Object.fromEntries(results.map((r) => [r.name, r]));

    expect(byName.database?.status).toBe("skip");
    expect(byName.searxng?.status).toBe("skip");
    expect(byName.searxng_json_search).toBeUndefined();
    expect(searxCalls).toBe(0);
    expect(byName.chat_model?.status).toBe("ok");
    expect(summarizeChecks(results)).toBe("ok");
  });

  it("fetches /api/tags only once per report", async () => {
    let tagCalls = 0;
    const fetch = fakeFetch({
      ...healthyRoutes,
      "/api/tags": () => {
        tagCalls++;
        return healthyRoutes["/api/tags"]!(new URL("http://x/api/tags"));
      },
    });
    await runAll(healthyDeps({ fetch }));
    expect(tagCalls).toBe(1);
  });
});

describe("summarizeChecks", () => {
  const c = (status: HealthCheck["status"]): HealthCheck => ({ name: status, status, latencyMs: 0 });
  it("lets the worst status win", () => {
    expect(summarizeChecks([c("ok"), c("ok")])).toBe("ok");
    expect(summarizeChecks([c("ok"), c("warn")])).toBe("degraded");
    expect(summarizeChecks([c("warn"), c("fail")])).toBe("down");
  });
  it("ignores skipped checks", () => {
    expect(summarizeChecks([c("ok"), c("skip")])).toBe("ok");
  });
});

describe("voice checks (Phase 7)", () => {
  const run = (over: Partial<HealthConfig>, f: typeof fetch) =>
    Promise.all(createChecks({ ...cfg, ...over }, { fetch: f }, { deep: false }).map((s) => runCheck(s, 1000))).then(
      (list) => Object.fromEntries(list.map((c) => [c.name, c])),
    );
  const byHost = (routes: Record<string, () => Response>) =>
    (async (input: string | URL | Request) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      const route = routes[`${url.host}${url.pathname}`];
      if (!route) throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } });
      return route();
    }) as typeof fetch;

  it("skips both when not configured", async () => {
    const checks = await run({}, byHost({}));
    expect(checks.whisper?.status).toBe("skip");
    expect(checks.piper?.status).toBe("skip");
  });

  it("checks whisper.cpp and the configured Piper voices", async () => {
    const f = byHost({
      "whisper:8080/health": () => Response.json({ status: "ok" }),
      "piper:5002/voices": () => Response.json({ voices: [{ name: "en_US-ljspeech-medium" }] }),
    });
    const voice = { whisperUrl: "http://whisper:8080", piperUrl: "http://piper:5002" };
    const ok = await run({ ...voice, piperVoices: { en: "en_US-ljspeech-medium" } }, f);
    expect(ok.whisper?.status).toBe("ok");
    expect(ok.piper).toMatchObject({ status: "ok", detail: expect.stringMatching(/no Hindi voice/) });

    const missing = await run({ ...voice, piperVoices: { en: "en_US-ljspeech-medium", hi: "hi_IN-x-medium" } }, f);
    expect(missing.piper).toMatchObject({ status: "fail", detail: expect.stringMatching(/hi_IN-x-medium/) });

    const loading = await run(voice, byHost({ "whisper:8080/health": () => new Response("", { status: 503 }) }));
    expect(loading.whisper?.status).toBe("warn");
    expect(loading.piper?.status).toBe("fail");
  });
});
