import "server-only";

/**
 * 🎨 Image generation (Phase 14, GPU only). The app never runs the image model itself: it calls a
 * small Python service (infra/image-gen) on a machine with an 8 GB+ GPU, set with IMAGE_GEN_URL.
 * No URL → the feature is hidden.
 */

/** Name used in the tool_calls log for the daily image limit (not counted against agent tool calls). */
export const IMAGE_GEN_TOOL = "image_gen";

export interface ImageGenRequest {
  prompt: string;
  width: number;
  height: number;
  steps?: number;
  seed?: number;
}

export interface ImageGenResult {
  /** PNG bytes, base64. */
  png: string;
  model: string;
  seconds: number;
}

export async function imageServiceHealthy(baseUrl: string, f: typeof fetch = fetch): Promise<{ ok: boolean; model?: string }> {
  try {
    const res = await f(`${baseUrl.replace(/\/$/, "")}/health`, { signal: AbortSignal.timeout(3000), cache: "no-store" });
    if (!res.ok) return { ok: false };
    const body = (await res.json()) as { ok?: boolean; model?: string };
    return { ok: body.ok === true, model: body.model };
  } catch {
    return { ok: false };
  }
}

export async function generateImage(
  service: { url: string; token?: string },
  req: ImageGenRequest,
  signal: AbortSignal,
  f: typeof fetch = fetch,
): Promise<ImageGenResult> {
  const res = await f(`${service.url.replace(/\/$/, "")}/generate`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(service.token && { authorization: `Bearer ${service.token}` }) },
    body: JSON.stringify(req),
    signal,
  });
  if (!res.ok) throw new Error(`image service answered ${res.status}`);
  const body = (await res.json()) as Partial<ImageGenResult>;
  if (typeof body.png !== "string" || !body.png) throw new Error("image service sent no image");
  const head = Buffer.from(body.png.slice(0, 12), "base64");
  if (head.subarray(0, 4).toString("hex") !== "89504e47") throw new Error("image service sent something that isn't a PNG");
  return { png: body.png, model: String(body.model ?? "unknown"), seconds: Number(body.seconds ?? 0) };
}
