import { execFile } from "node:child_process";
import os from "node:os";
import { imageServiceHealthy } from "@/lib/imagegen";
import { describeModel, sameModel, type Capability } from "./registry";

/**
 * Capability flags (build prompt §14.1): what THIS server can do right now.
 * Detects the GPU (nvidia-smi), RAM, CPU and the installed Ollama models, and
 * turns features on only when they can work. Features that can't run here show
 * "Not available on this server" with the reason instead of breaking.
 *
 * Cached for a minute: `ollama pull` a model and it shows up without a restart.
 */

export interface GpuInfo {
  name: string;
  vramGb: number;
}

export interface FeatureFlag {
  available: boolean;
  /** Why not (shown in the UI), or what it uses. */
  detail: string;
}

export interface ServerCapabilities {
  gpu: GpuInfo | null;
  ramGb: number;
  cpuCores: number;
  /** Ollama tags, or null when Ollama couldn't be asked. */
  installedModels: string[] | null;
  features: {
    deepThink: FeatureFlag;
    tools: FeatureFlag;
    vision: FeatureFlag;
    imageGeneration: FeatureFlag;
    voiceTyping: FeatureFlag;
    readAloud: FeatureFlag;
  };
  /** 🎨 infra/image-gen health (null = IMAGE_GEN_URL not set). */
  imageService?: { ok: boolean; model?: string } | null;
  checkedAt: string;
}

/** Parses `nvidia-smi --query-gpu=name,memory.total --format=csv,noheader,nounits`. */
export function parseNvidiaSmi(output: string): GpuInfo | null {
  const line = output.split(/\r?\n/).map((l) => l.trim()).find(Boolean);
  if (!line) return null;
  const [name, mib] = line.split(",").map((s) => s.trim());
  const vram = Number(mib);
  if (!name || !Number.isFinite(vram) || vram <= 0) return null;
  return { name, vramGb: Math.round((vram / 1024) * 10) / 10 };
}

function detectGpu(): Promise<GpuInfo | null> {
  return new Promise((resolve) => {
    execFile(
      "nvidia-smi",
      ["--query-gpu=name,memory.total", "--format=csv,noheader,nounits"],
      { timeout: 3000, windowsHide: true },
      (err, stdout) => resolve(err ? null : parseNvidiaSmi(String(stdout))),
    );
  });
}

async function listInstalled(ollamaUrl: string, f: typeof fetch): Promise<string[] | null> {
  try {
    const res = await f(`${ollamaUrl}/api/tags`, { signal: AbortSignal.timeout(3000), cache: "no-store" });
    if (!res.ok) return null;
    const body = (await res.json()) as { models?: { name?: string; model?: string }[] };
    return (body.models ?? []).map((m) => m.name ?? m.model ?? "").filter(Boolean);
  } catch {
    return null;
  }
}

export interface CapabilityConfig {
  mainModel: string;
  /** OLLAMA_DEEP_MODEL: Deep think works when this one can think, even if the main model can't. */
  deepModel?: string;
  whisperUrl?: string;
  piperUrl?: string;
  /** 🎨 infra/image-gen service (Phase 14). */
  imageGenUrl?: string;
}

/** Pure: turns detected hardware + models into feature flags (tested without a GPU). */
export function computeFeatures(
  cfg: CapabilityConfig,
  hw: { gpu: GpuInfo | null; installedModels: string[] | null; imageService?: { ok: boolean; model?: string } | null },
): ServerCapabilities["features"] {
  const has = (tag: string, cap: Capability) => describeModel(tag).capabilities.includes(cap);
  const visionModel = hw.installedModels?.find((t) => has(t, "vision"));
  const vram = hw.gpu?.vramGb ?? 0;
  return {
    deepThink: has(cfg.mainModel, "thinking")
      ? { available: true, detail: `${cfg.mainModel} can think step by step` }
      : cfg.deepModel && has(cfg.deepModel, "thinking") && hw.installedModels?.some((t) => sameModel(t, cfg.deepModel!))
        ? { available: true, detail: `Deep think uses ${cfg.deepModel}` }
      : { available: false, detail: `${cfg.mainModel} has no thinking mode` },
    tools: has(cfg.mainModel, "tools")
      ? { available: true, detail: `${cfg.mainModel} supports tool calling` }
      : { available: false, detail: `${cfg.mainModel} can't call tools — use a Qwen3 model for agent mode` },
    vision: visionModel
      ? { available: true, detail: `Uses ${visionModel}` }
      : { available: false, detail: "No vision model installed (e.g. `ollama pull qwen3-vl:2b`)" },
    // The image model runs in its own service (maybe on another, bigger-GPU machine): it counts only when it answers.
    imageGeneration: hw.imageService?.ok
      ? { available: true, detail: `Uses ${hw.imageService.model ?? "the image service"}` }
      : cfg.imageGenUrl
        ? { available: false, detail: "IMAGE_GEN_URL is set, but the image service isn't answering (or has no GPU)" }
        : vram >= 8
          ? { available: false, detail: "GPU is big enough: start infra/image-gen and set IMAGE_GEN_URL" }
          : { available: false, detail: hw.gpu ? `Needs a GPU with 8 GB+ (this one has ${vram} GB)` : "Needs a GPU" },
    voiceTyping: cfg.whisperUrl
      ? { available: true, detail: "whisper.cpp" }
      : { available: false, detail: "WHISPER_URL is not set" },
    readAloud: cfg.piperUrl
      ? { available: true, detail: "Piper" }
      : { available: true, detail: "Uses the device's own voice (PIPER_URL not set)" },
  };
}

const CACHE_MS = 60_000;
const g = globalThis as unknown as { __sahuCaps?: { at: number; key: string; value: Promise<ServerCapabilities> } };

export function getServerCapabilities(
  cfg: CapabilityConfig & { ollamaUrl: string },
  f: typeof fetch = fetch,
): Promise<ServerCapabilities> {
  const key = JSON.stringify(cfg);
  const hit = g.__sahuCaps;
  if (hit && hit.key === key && Date.now() - hit.at < CACHE_MS) return hit.value;
  const value = (async (): Promise<ServerCapabilities> => {
    const [gpu, installedModels, imageService] = await Promise.all([
      detectGpu(),
      listInstalled(cfg.ollamaUrl, f),
      cfg.imageGenUrl ? imageServiceHealthy(cfg.imageGenUrl, f) : Promise.resolve(null),
    ]);
    return {
      gpu,
      ramGb: Math.round((os.totalmem() / 1024 ** 3) * 10) / 10,
      cpuCores: os.cpus().length,
      installedModels,
      features: computeFeatures(cfg, { gpu, installedModels, imageService }),
      imageService,
      checkedAt: new Date().toISOString(),
    };
  })();
  g.__sahuCaps = { at: Date.now(), key, value };
  return value;
}
