import { describe, expect, it } from "vitest";
import { computeFeatures } from "./capabilities";
import { resolveModelChoice } from "./model-settings";
import { routeModel } from "./router";

const installed = ["qwen3:4b-instruct", "qwen3:4b", "qwen3:1.7b"];

describe("Deep think with a separate model", () => {
  it("fast instruct model for everyday answers, the thinking model for Deep think", () => {
    const choice = resolveModelChoice({ main: "qwen3:4b-instruct", fast: "qwen3:1.7b", deep: "qwen3:4b" }, {}, installed);
    expect(routeModel({ purpose: "answer", message: "Explain photosynthesis in detail with steps", deepThink: false }, choice, installed).model).toBe("qwen3:4b-instruct");
    expect(routeModel({ purpose: "answer", message: "hi", deepThink: true }, choice, installed).model).toBe("qwen3:4b");
    expect(routeModel({ purpose: "answer", message: "hi" }, choice, installed).model).toBe("qwen3:1.7b");
  });
  it("falls back to the main model when the deep one isn't installed, and shows Deep think only when it works", () => {
    const choice = resolveModelChoice({ main: "qwen3:4b-instruct", deep: "qwen3:8b" }, {}, installed);
    expect(routeModel({ purpose: "answer", message: "x", deepThink: true }, choice, installed).model).toBe("qwen3:4b-instruct");
    const f = (deepModel?: string) => computeFeatures({ mainModel: "qwen3:4b-instruct", deepModel }, { gpu: null, installedModels: installed }).deepThink.available;
    expect([f(), f("qwen3:4b"), f("qwen3:8b")]).toEqual([false, true, false]);
  });
});
