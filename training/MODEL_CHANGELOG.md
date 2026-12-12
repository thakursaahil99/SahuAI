# Sahu AI — Model Changelog

One entry per model release. Rule: **no release without an eval**, and every entry states honestly where the
model came from (base model + what was fine-tuned).

Template:

```
## sahu-X.Y — YYYY-MM-DD
- Base: Qwen3-4B (unsloth/Qwen3-4B, Apache-2.0) — QLoRA r=16, alpha=16, N epochs, lr 2e-4
- Data: identity N, honesty N, style N (reviewed M), train.jsonl total N  (git commit: …)
- Eval (app system prompt):  identity a% | hinglish b% | factual c% | refusal d% | citation e%   (base: …)
- Eval (no system prompt):   identity a%
- Manual read: ~20 answers read — notes …
- Known issues: …
- GGUF: sahu-X.Y-q4_k_m.gguf (size, sha256 …)
```

---

## sahu-1 — (not trained yet)

- Phase 5 tooling ready: dataset generators, validator, Colab/Kaggle notebooks, Ollama import, eval.
- Data v1 (`node training/scripts/build-data.mjs`): identity 272, honesty/refusals 288, style 60 (52 hand-written
  + 8 citation), eval set of 126 held-out prompts. A draft → review pipeline grows the style data to 1000+.
- Baseline (`qwen3:4b`, app system prompt): the first full eval run is still pending.
