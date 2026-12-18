import { describe, expect, it } from "vitest";
import { computeFeatures, parseNvidiaSmi } from "./capabilities";
import { resolveModelChoice } from "./model-settings";
import { describeModel, effectiveContext, hasCapability, MODEL_REGISTRY, sameModel } from "./registry";
import { isEasyMessage, routeModel } from "./router";

describe("model registry", () => {
  it("has unique ids and tags, and every entry names a license", () => {
    const ids = MODEL_REGISTRY.map((m) => m.id);
    const tags = MODEL_REGISTRY.map((m) => m.ollamaTag);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(tags).size).toBe(tags.length);
    for (const m of MODEL_REGISTRY) expect(m.license).toBeTruthy();
  });

  it("compares tags ignoring case and :latest", () => {
    expect(sameModel("Qwen3:4B", "qwen3:4b")).toBe(true);
    expect(sameModel("nomic-embed-text:latest", "nomic-embed-text")).toBe(true);
    expect(sameModel("qwen3:4b", "qwen3:8b")).toBe(false);
  });

  it("knows the default model's capabilities", () => {
    expect(hasCapability("qwen3:4b", "thinking")).toBe(true);
    expect(hasCapability("qwen3:4b", "tools")).toBe(true);
    expect(hasCapability("qwen3:4b", "vision")).toBe(false);
    expect(hasCapability("qwen3-vl:2b", "vision")).toBe(true);
  });

  it("gives unknown tags safe defaults", () => {
    const m = describeModel("llama-something:3b");
    expect(m.capabilities).toEqual(["chat"]);
    expect(m.contextLength).toBe(8192);
    expect(m.license).toMatch(/unknown/);
    expect(describeModel("sahu-2:latest").capabilities).toContain("thinking");
    expect(describeModel("mxbai-embed-large").capabilities).toEqual(["embedding"]);
    expect(describeModel("nomic-embed-text:latest").capabilities).toEqual(["embedding"]);
  });

  it("never asks for more context than the model has", () => {
    expect(effectiveContext("qwen3:4b", 4096)).toBe(4096);
    expect(effectiveContext("unknown:1b", 32_768)).toBe(8192);
  });
});

describe("router", () => {
  const installed = ["qwen3:4b", "qwen3:1.7b", "nomic-embed-text:latest"];
  const both = { main: "qwen3:4b", fast: "qwen3:1.7b" };

  it("treats short chit-chat as easy, technical or long requests as not", () => {
    expect(isEasyMessage("hi")).toBe(true);
    expect(isEasyMessage("namaste, kaise ho?")).toBe(true);
    expect(isEasyMessage("capital of Rajasthan?")).toBe(true);
    expect(isEasyMessage("")).toBe(false);
    expect(isEasyMessage("explain how GST input credit works")).toBe(false);
    expect(isEasyMessage("fix this: `const x = 1`")).toBe(false);
    expect(isEasyMessage("what is 23 * 47 + 12")).toBe(false);
    expect(isEasyMessage("a ".repeat(50))).toBe(false);
  });

  it("sends easy answers to the fast model", () => {
    expect(routeModel({ purpose: "answer", message: "hi" }, both, installed)).toEqual({ model: "qwen3:1.7b", reason: "easy" });
  });

  it("keeps hard, deep, document and forced-search turns on the main model", () => {
    expect(routeModel({ purpose: "answer", message: "explain transformers in detail" }, both, installed).model).toBe("qwen3:4b");
    expect(routeModel({ purpose: "answer", message: "hi", deepThink: true }, both, installed).reason).toBe("deep");
    expect(routeModel({ purpose: "answer", message: "hi", hasDocuments: true }, both, installed).model).toBe("qwen3:4b");
    expect(routeModel({ purpose: "answer", message: "hi", forcedSearch: true }, both, installed).model).toBe("qwen3:4b");
  });

  it("uses the fast model for titles and classification", () => {
    expect(routeModel({ purpose: "title" }, both, installed)).toEqual({ model: "qwen3:1.7b", reason: "helper" });
    expect(routeModel({ purpose: "classify" }, { main: "qwen3:4b" }, installed)).toEqual({ model: "qwen3:4b", reason: "default" });
  });

  it("falls back to the main model when the fast one isn't installed", () => {
    const r = routeModel({ purpose: "answer", message: "hi" }, { main: "qwen3:4b", fast: "qwen3:0.6b" }, installed);
    expect(r).toEqual({ model: "qwen3:4b", reason: "fast-not-installed" });
  });

  it("ignores a fast model equal to the main one", () => {
    expect(routeModel({ purpose: "title" }, { main: "qwen3:4b", fast: "qwen3:4b:latest" }, installed).reason).toBe("default");
  });
});

describe("model overrides", () => {
  const installed = ["qwen3:4b", "qwen3:1.7b"];
  const env = { main: "qwen3:4b", fast: null };

  it("uses .env without overrides", () => {
    expect(resolveModelChoice(env, {}, installed)).toEqual({ main: "qwen3:4b", fast: null, deep: null });
  });

  it("applies installed overrides and ignores missing ones", () => {
    expect(resolveModelChoice(env, { main: "qwen3:1.7b" }, installed).main).toBe("qwen3:1.7b");
    expect(resolveModelChoice(env, { main: "qwen3:8b" }, installed).main).toBe("qwen3:4b");
    expect(resolveModelChoice(env, { fast: "qwen3:1.7b" }, installed).fast).toBe("qwen3:1.7b");
  });

  it('"" for the fast model means none, even if .env sets one', () => {
    expect(resolveModelChoice({ main: "qwen3:4b", fast: "qwen3:1.7b" }, { fast: "" }, installed).fast).toBeNull();
  });

  it("trusts overrides when Ollama can't be asked", () => {
    expect(resolveModelChoice(env, { main: "qwen3:8b" }, null).main).toBe("qwen3:8b");
  });
});

describe("capability flags", () => {
  it("parses nvidia-smi output", () => {
    expect(parseNvidiaSmi("NVIDIA GeForce GTX 1050 Ti, 4096\n")).toEqual({ name: "NVIDIA GeForce GTX 1050 Ti", vramGb: 4 });
    expect(parseNvidiaSmi("")).toBeNull();
    expect(parseNvidiaSmi("garbage")).toBeNull();
  });

  it("turns features on only when they can work", () => {
    const f = computeFeatures(
      { mainModel: "qwen3:4b" },
      { gpu: { name: "GTX 1050 Ti", vramGb: 4 }, installedModels: ["qwen3:4b", "nomic-embed-text:latest"] },
    );
    expect(f.deepThink.available).toBe(true);
    expect(f.tools.available).toBe(true);
    expect(f.vision.available).toBe(false);
    expect(f.imageGeneration.available).toBe(false);
    expect(f.imageGeneration.detail).toMatch(/8 GB/);
    expect(f.voiceTyping.available).toBe(false);
    expect(f.readAloud.available).toBe(true);
  });

  it("enables vision when a vision model is installed, and explains a missing GPU", () => {
    const f = computeFeatures({ mainModel: "custom:1b", whisperUrl: "http://w" }, { gpu: null, installedModels: ["qwen3-vl:2b"] });
    expect(f.vision).toEqual({ available: true, detail: "Uses qwen3-vl:2b" });
    expect(f.deepThink.available).toBe(false);
    expect(f.tools.available).toBe(false);
    expect(f.imageGeneration.detail).toBe("Needs a GPU");
    expect(f.voiceTyping.available).toBe(true);
  });
});
