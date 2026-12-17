"""
Sahu AI image service (Phase 14) — optional, GPU only.

A tiny HTTP service the web app calls when IMAGE_GEN_URL is set:
  GET  /health    -> {"ok": true, "model": "..."}
  POST /generate  {"prompt", "width", "height", "steps"?, "seed"?} -> {"png": base64, "model", "seconds"}

Default model: FLUX.1 [schnell] (black-forest-labs/FLUX.1-schnell), Apache-2.0 — commercial use allowed.
(Verify the license on the model card yourself before you ship; don't swap in a model with a
non-commercial license such as SD-Turbo/SDXL-Turbo/FLUX.1 [dev].)

Memory: bf16 FLUX schnell needs ~24 GB VRAM; with model CPU offload (default here) it runs on
8–12 GB GPUs plus ~32 GB system RAM, ~10–40 s per 1024px image in 4 steps.

Run (on the GPU machine):
  python -m venv .venv && .venv/Scripts/activate   (Linux: source .venv/bin/activate)
  pip install -r requirements.txt
  IMAGE_GEN_TOKEN=some-long-secret uvicorn server:app --host 127.0.0.1 --port 7860
Then in the web app's .env:  IMAGE_GEN_URL=http://127.0.0.1:7860  and the same IMAGE_GEN_TOKEN.
"""

import base64
import io
import os
import threading
import time

import torch
from diffusers import FluxPipeline
from fastapi import FastAPI, Header, HTTPException
from pydantic import BaseModel, Field

MODEL_ID = os.environ.get("IMAGE_GEN_MODEL", "black-forest-labs/FLUX.1-schnell")
TOKEN = os.environ.get("IMAGE_GEN_TOKEN", "")

app = FastAPI(title="Sahu image service")
_pipe = None
_lock = threading.Lock()  # one image at a time: the GPU can't do two


def pipe():
    global _pipe
    if _pipe is None:
        p = FluxPipeline.from_pretrained(MODEL_ID, torch_dtype=torch.bfloat16)
        if os.environ.get("IMAGE_GEN_FULL_GPU") == "1":
            p.to("cuda")
        else:
            p.enable_model_cpu_offload()
        _pipe = p
    return _pipe


class GenerateIn(BaseModel):
    prompt: str = Field(min_length=3, max_length=1000)
    width: int = Field(default=1024, ge=256, le=1536)
    height: int = Field(default=1024, ge=256, le=1536)
    steps: int = Field(default=4, ge=1, le=8)
    seed: int | None = None


def check(auth: str | None):
    if TOKEN and auth != f"Bearer {TOKEN}":
        raise HTTPException(status_code=401, detail="bad token")


@app.get("/health")
def health():
    return {"ok": torch.cuda.is_available(), "model": MODEL_ID}


@app.post("/generate")
def generate(body: GenerateIn, authorization: str | None = Header(default=None)):
    check(authorization)
    w, h = body.width // 16 * 16, body.height // 16 * 16
    gen = torch.Generator("cpu").manual_seed(body.seed) if body.seed is not None else None
    t0 = time.time()
    with _lock:
        image = pipe()(
            body.prompt,
            width=w,
            height=h,
            num_inference_steps=body.steps,
            guidance_scale=0.0,  # schnell is guidance-distilled
            max_sequence_length=256,
            generator=gen,
        ).images[0]
    buf = io.BytesIO()
    image.save(buf, format="PNG")
    return {"png": base64.b64encode(buf.getvalue()).decode(), "model": MODEL_ID, "seconds": round(time.time() - t0, 1)}
