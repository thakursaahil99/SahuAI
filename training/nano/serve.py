"""
Tiny CPU server for an experimental sahu-nano checkpoint (build prompt §9, optional).

    pip install torch fastapi uvicorn tokenizers
    python training/nano/serve.py --checkpoint training/nano/best.pt --tokenizer training/nano/tokenizer.json

    curl -s localhost:8765/health
    curl -s localhost:8765/generate -H "content-type: application/json" \
         -d '{"prompt": "भारत की राजधानी", "max_new_tokens": 80}'

Listens on 127.0.0.1 by default. Set NANO_TOKEN to require "Authorization: Bearer <token>"
(do this whenever you bind to anything other than localhost).

This is a learning model: its output is often meaningless. Never present it to users as Sahu's
real answers — the main app uses sahu-1 / qwen3 through Ollama.
"""

from __future__ import annotations

import argparse
import hmac
import os
import sys
import time

import torch
import uvicorn
from fastapi import Depends, FastAPI, Header, HTTPException
from pydantic import BaseModel, Field
from tokenizers import Tokenizer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from sahu_nano import SahuNano, load_model  # noqa: E402

EOS = "<|endoftext|>"


class GenerateRequest(BaseModel):
    prompt: str = Field(min_length=1, max_length=2000)
    max_new_tokens: int = Field(default=100, ge=1, le=256)
    temperature: float = Field(default=0.8, ge=0.0, le=2.0)
    top_k: int = Field(default=50, ge=0, le=200)


class GenerateResponse(BaseModel):
    text: str
    new_tokens: int
    ms: int


def build_app(model: SahuNano, tokenizer: Tokenizer, token: str | None) -> FastAPI:
    app = FastAPI(title="sahu-nano (experimental)", docs_url=None, redoc_url=None)
    eos_id = tokenizer.token_to_id(EOS)

    def auth(authorization: str | None = Header(default=None)) -> None:
        if token is None:
            return
        given = (authorization or "").removeprefix("Bearer ").strip()
        if not hmac.compare_digest(given, token):
            raise HTTPException(status_code=401, detail="invalid token")

    @app.get("/health")
    def health() -> dict:
        return {
            "ok": True,
            "model": "sahu-nano",
            "params": model.num_params(),
            "config": {k: getattr(model.cfg, k) for k in ("vocab_size", "n_layer", "n_head", "d_model", "max_seq_len")},
        }

    @app.post("/generate", response_model=GenerateResponse, dependencies=[Depends(auth)])
    def generate(req: GenerateRequest) -> GenerateResponse:
        t0 = time.perf_counter()
        ids = tokenizer.encode(req.prompt).ids[-model.cfg.max_seq_len :]
        if not ids:
            raise HTTPException(status_code=400, detail="prompt produced no tokens")
        idx = torch.tensor([ids], dtype=torch.long)
        with torch.inference_mode():
            out = model.generate(
                idx, req.max_new_tokens, temperature=req.temperature, top_k=req.top_k or None, eos_id=eos_id
            )
        new = out[0, len(ids) :].tolist()
        text = tokenizer.decode(new, skip_special_tokens=True)
        return GenerateResponse(text=text, new_tokens=len(new), ms=round((time.perf_counter() - t0) * 1000))

    return app


def main() -> None:
    here = os.path.dirname(os.path.abspath(__file__))
    parser = argparse.ArgumentParser(description="Serve a sahu-nano checkpoint on CPU")
    parser.add_argument("--checkpoint", default=os.path.join(here, "best.pt"))
    parser.add_argument("--tokenizer", default=os.path.join(here, "tokenizer.json"))
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--threads", type=int, default=max(1, (os.cpu_count() or 2) // 2))
    args = parser.parse_args()

    token = os.environ.get("NANO_TOKEN") or None
    if args.host not in ("127.0.0.1", "localhost", "::1") and token is None:
        sys.exit("Refusing to listen on a non-local address without NANO_TOKEN set.")

    torch.set_num_threads(args.threads)
    model, ckpt = load_model(args.checkpoint, device="cpu")
    tokenizer = Tokenizer.from_file(args.tokenizer)
    if tokenizer.get_vocab_size() != model.cfg.vocab_size:
        sys.exit(f"tokenizer vocab {tokenizer.get_vocab_size()} != model vocab {model.cfg.vocab_size} — wrong pair of files?")
    print(f"sahu-nano: {model.num_params() / 1e6:.1f}M params, step {ckpt.get('step')}, best val {ckpt.get('best_val', 'n/a')}")
    uvicorn.run(build_app(model, tokenizer, token), host=args.host, port=args.port)


if __name__ == "__main__":
    main()
