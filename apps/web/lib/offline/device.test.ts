import { describe, expect, it } from "vitest";
import { DEVICE_MODELS, devicePrompt, needsServer, stripThinking, trimForDevice } from "./device";

describe("on-device mode", () => {
  it("sends hard or live questions to the server, keeps easy ones on the device", () => {
    expect(needsServer("aaj ka mausam kaisa hai")).toMatch(/current/);
    expect(needsServer("दिल्ली में आज बारिश होगी?")).toMatch(/current/);
    expect(needsServer("write a python script for me")).toMatch(/hard/);
    expect(needsServer("x".repeat(601))).toMatch(/long/);
    expect(needsServer("Translate 'good morning' to Hindi")).toBeNull();
  });

  it("hides thinking, finished or not", () => {
    expect(stripThinking("<think>\n\n</think>\n\nNamaste")).toBe("Namaste");
    expect(stripThinking("<think>still going")).toBe("");
  });

  it("keeps the newest turns, starting with the user", () => {
    const msgs = [
      { role: "user" as const, content: "a".repeat(50) },
      { role: "assistant" as const, content: "b".repeat(50) },
      { role: "user" as const, content: "c".repeat(50) },
    ];
    expect(trimForDevice(msgs, 1000)).toHaveLength(3);
    expect(trimForDevice(msgs, 110)).toEqual([msgs[2]]);
    expect(trimForDevice([{ role: "user", content: "z".repeat(99) }], 10)[0]!.content).toHaveLength(10);
  });

  it("knows who made it, and only offers model ids web-llm has", async () => {
    expect(devicePrompt(new Date("2026-12-17"))).toContain("Sahil Thakur");
    const { prebuiltAppConfig } = await import("@mlc-ai/web-llm");
    const ids = prebuiltAppConfig.model_list.map((m) => m.model_id);
    for (const m of DEVICE_MODELS) expect(ids).toEqual(expect.arrayContaining([m.f16, m.f32]));
  });
});
