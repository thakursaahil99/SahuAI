# sahu-nano — a language model from scratch (Phase 9)

A tiny decoder-only Transformer (~17M parameters), written by hand in PyTorch and trained from random
weights on Hindi + English Wikipedia (plus our own Hinglish data). **It's a learning/demo model**: it
produces text that looks like Hindi or English but often means nothing. It is *not* used for Sahu's
real answers — those come from `sahu-1` (a fine-tune of Qwen3-4B, see `training/README.md`).

| File | What it is |
|---|---|
| `sahu_nano.py` | The model: config, RMSNorm, RoPE, causal multi-head attention, SwiGLU, weight tying, sampling (temperature + top-k), AdamW setup, cosine LR, checkpoints, and a CPU self-test |
| `../notebooks/src/04_sahu_nano_from_scratch.py` → `../notebooks/04_sahu_nano_from_scratch.ipynb` | Colab/Kaggle notebook: corpus → BPE tokenizer → tokenize → train → loss curve → samples |
| `serve.py` | Optional FastAPI server for a trained checkpoint (CPU) |

The notebook embeds `sahu_nano.py` with `%%writefile` (via `# %% [include …]` in the source), so this
file is the single source of truth. After editing it, run `node training/scripts/build-notebooks.mjs`.

## Train it (free T4, 1–3 hours)

1. Open `training/notebooks/04_sahu_nano_from_scratch.ipynb` in Colab (File → Upload notebook).
2. Runtime → Change runtime type → **T4 GPU** → **Run all**.
3. Optional: put `training/data/train.jsonl` (from `pnpm training:data`) in `MyDrive/sahu-ai/data/` to add Hinglish.
4. Results land in `MyDrive/sahu-ai/nano/`: `tokenizer.json`, `best.pt`, `last.pt`, `loss.png`, `samples.txt`.
   If Colab disconnects, run all again — it resumes from `last.pt`.

**Acceptance (build prompt §9):** the notebook prints `✅ the loss decreased` (validation loss well below
`ln(16000) ≈ 9.7`), and `samples.txt` contains Hindi/English-like text.

## What it looks like inside

```
token ids ─► embedding (16k × 384)
             └─► 6 × block:  x + Attention(RMSNorm(x))   ← 6 heads, RoPE positions, causal mask
                             x + SwiGLU(RMSNorm(x))      ← 384 → 1024 → 384
             └─► RMSNorm ─► output layer (shares the embedding matrix) ─► next-token probabilities
```

## Self-test (any machine with PyTorch)

```bash
pip install torch
python training/nano/sahu_nano.py
# self-test passed ✅  loss 4.2 → 0.3 · default model: 16.8M params
```

It checks output shapes, that no token can see the future (causal mask), that the fused and explicit
attention paths agree, that the loss drops when memorising a tiny batch, and the LR schedule.

## Serve it (optional, CPU)

Copy `best.pt` and `tokenizer.json` from Drive into `training/nano/`, then from the repo root:

```bash
pip install torch fastapi uvicorn tokenizers
python training/nano/serve.py                      # http://127.0.0.1:8765
curl -s localhost:8765/generate -H "content-type: application/json" \
     -d '{"prompt":"भारत की राजधानी","max_new_tokens":80,"temperature":0.8,"top_k":50}'
```

It listens on localhost only. Set `NANO_TOKEN=<secret>` to require `Authorization: Bearer <secret>`; the
server refuses to bind to a non-local address without it. Showing sahu-nano in the app as an
"Experimental" model choice is planned for the model registry (Phase 11).

## Licenses

- Code: ours. PyTorch (BSD-3), `tokenizers` + `datasets` (Apache-2.0), FastAPI (MIT), uvicorn (BSD-3), matplotlib (PSF-based).
- **Training data: Wikipedia text is CC BY-SA** (attribution + share-alike). That's a *data* license, not a
  permissive code license: if you ever publish sahu-nano weights or samples trained on it, credit Wikipedia
  and release them under CC BY-SA too. See `LICENSES.md`.
