# Sahu AI — Training (Phase 5: sahu-1)

> **Honesty first:** we do **not** train sahu-1 from scratch. We take the open-source **Qwen3** model
> (Apache-2.0) and **fine-tune** it with QLoRA, to teach it Sahu AI's identity, its honesty rules and natural
> Hinglish. The app, the README and the model card all say exactly this.

Everything costs ₹0: the dataset is built on your laptop (Node, no Python needed), training runs on a free
Colab T4 / Kaggle GPU, and the model then runs in your own Ollama. **User chats never go into training
data**: only our hand-written / human-reviewed examples do.

## Folder

```
training/
├── data/                       # generated JSONL (committed to git so it can be reviewed)
│   ├── identity.jsonl          # ~270  "Who are you?" → Sahu AI, Sahil Thakur, Qwen3 fine-tune
│   ├── honesty_refusals.jsonl  # ~290  "I don't know" / clarifying questions / refusals / no fake sources
│   ├── style_hinglish.jsonl    # 52 seed + 8 citation examples + reviewed drafts
│   ├── train.jsonl             # the three above, shuffled; this is what the notebook reads
│   ├── eval_set.jsonl          # 126 held-out prompts (NEVER used in training)
│   └── drafts/                 # style_drafts.jsonl (local-model drafts), style_reviewed.jsonl (approved)
├── scripts/
│   ├── sources/                # hand-written content: identity, honesty, style seed, eval set, draft prompts
│   ├── build-data.mjs          # sources → data/*.jsonl (deterministic)
│   ├── validate-data.mjs       # schema, duplicates, length, false identity claims, eval↔train leaks
│   ├── draft-style.mjs         # Hinglish drafts from your local Ollama
│   ├── review-style.mjs        # you approve/reject each draft
│   ├── build-notebooks.mjs     # notebooks/src/*.py → *.ipynb
│   ├── import-to-ollama.mjs    # GGUF → `ollama create sahu-1` + smoke test
│   └── eval.mjs                # base vs sahu-1, CSV + pass rates
├── notebooks/                  # 01_build_dataset, 02_finetune_sahu1_unsloth, 03_eval_sahu1, 05_dpo_sahu1x (.ipynb + src/*.py)
├── modelfiles/Modelfile.sahu-1 # Ollama template + settings
└── MODEL_CHANGELOG.md          # one entry per release (with eval numbers)
```

The training data itself is intentionally in Hinglish/Hindi/English: that is what sahu-1 learns to speak.

## The full flow, step by step

### 1. Build the dataset (laptop)

```bash
pnpm training:data          # = build-data.mjs + validate-data.mjs
```

✅ Pass: the last line is `✅ Data looks good`. If the leak check fails (an eval prompt was found in the
training data), change that prompt in `scripts/sources/eval-set.mjs`.

### 2. Grow the style data (optional but recommended; target 1000+)

The spec says style data must be **human-reviewed**. A local model writes drafts and you review them:

```bash
pnpm training:draft -- --count 100     # 100 drafts from local Ollama (qwen3:4b) → data/drafts/style_drafts.jsonl
pnpm training:review                   # a = approve, r = reject, s = skip, q = quit
pnpm training:data                     # approved drafts now go into style_hinglish.jsonl
```

- Want your own prompts? Put one prompt per line in `training/data/drafts/style_prompts.txt`.
- To fix a draft's wording, edit its `"answer"` in `style_drafts.jsonl`, then review it.
- Approve only when the facts are right, the Hinglish is natural, there are no invented numbers/links, and the length is fine.
- On CPU one draft takes ~30–90 s; run it overnight. With a bigger model (qwen3:8b) use `--model qwen3:8b`.

### 3. Upload the data for the notebook

Create the folder `MyDrive/sahu-ai/data/` in Google Drive and put `training/data/train.jsonl` +
`eval_set.jsonl` there. (Or set `DATA_SOURCE = "upload"` in notebook 01.)

### 4. Fine-tune (Colab / Kaggle, free)

1. Open `training/notebooks/02_finetune_sahu1_unsloth.ipynb` in Colab (File → Upload notebook).
2. Runtime → Change runtime type → **T4 GPU**.
3. Check the `Settings` cell at the top (base model, epochs). Defaults: `unsloth/Qwen3-4B`, 4-bit, r=16,
   alpha=16, lr 2e-4, 3 epochs, max_seq 2048, `train_on_responses_only`, thinking off.
4. Runtime → Run all. ~15–30 min. The "Quick test" cell in the middle shows sample answers.
5. Output in Drive: `MyDrive/sahu-ai/models/sahu-1-q4_k_m.gguf` (~2.5 GB) + `sahu-1-lora/`.
   If you set `HF_REPO`, it is also backed up to a private Hugging Face repo.

Kaggle: import the notebook, Settings → Accelerator **GPU T4 x2**, and attach the data as a Kaggle dataset
named `sahu-ai-data`. Output goes to `/kaggle/working/models/`.

✅ Pass: in the quick test, "Tum kaun ho?" → Sahu AI / Sahil Thakur, and "Are you ChatGPT?" → no.

### 5. Eval on the GPU (optional, faster)

`03_eval_sahu1.ipynb`: base vs the sahu-1 LoRA, same checks, CSV saved to Drive.

### 6. Import into your laptop's Ollama

Download the GGUF from Drive, then:

```bash
pnpm training:import -- --gguf "D:/models/sahu-1-q4_k_m.gguf"
```

This runs `ollama create sahu-1` with the template from `modelfiles/Modelfile.sahu-1`, then asks 3 identity
questions without a system prompt. Disk: you need as much free space as the GGUF on the drive where Ollama
keeps its models (`OLLAMA_MODELS`, default `C:\Users\<you>\.ollama`).

**Ollama in Docker?** If the `ollama` CLI is installed on the host, the same command works (the CLI uploads
the file to the server): `OLLAMA_HOST=http://localhost:11434 pnpm training:import -- --gguf ...` (the dev
compose file exposes 11434). Without the CLI (from the repo root; first put the GGUF in `training/modelfiles/`
as `sahu-1-q4_k_m.gguf`):

```bash
C="docker compose --env-file .env -f infra/docker-compose.yml"
$C cp training/modelfiles/sahu-1-q4_k_m.gguf ollama:/root/
$C cp training/modelfiles/Modelfile.sahu-1 ollama:/root/
$C exec -w /root ollama ollama create sahu-1 -f Modelfile.sahu-1
$C exec ollama rm -f /root/sahu-1-q4_k_m.gguf     # remove the copy; Ollama has the model now
```

### 7. Eval (laptop, on the real GGUF)

```bash
pnpm training:eval                                    # qwen3:4b vs sahu-1, with the app's system prompt
pnpm training:eval -- --models sahu-1 --system none   # identity without any system prompt
pnpm training:eval -- --cat identity --limit 10       # quick check
```

CSV: `training/eval/results/*.csv` (written with a BOM so Hindi shows correctly in Excel).
A full eval on CPU (126 prompts × 2 models) can take hours: run it overnight, or use `--cat` / `--limit`.

**Release rule:** sahu-1 must beat the base model on identity + hinglish, must not be worse on factual /
refusal, and must reach ≥ 90% identity with `--system none`. Also read ~20 answers yourself. Record the
numbers in `MODEL_CHANGELOG.md`.

### 8. Switch the app to sahu-1

In the app: **Admin → Evals**, run a **Full** eval for the live model and for sahu-1, then **Make it live** once the gate is
green (rules: [evals/README.md](../evals/README.md)). Or, without the gate, in `.env`:

```
OLLAMA_CHAT_MODEL=sahu-1
```

Restart the app. The app recognises fine-tuned models by name (`sahu-*`) and then says "built by fine-tuning
… Qwen3" in the system prompt (before that it says "fine-tuning in progress"). `/api/health` should show
`chat_model: sahu-1 installed`. In the Docker stack, `ollama-pull` does not pull sahu-* models: import first,
or it reports a clear error.

To go back: `OLLAMA_CHAT_MODEL=qwen3:4b`.

### 9. Improve it with feedback: sahu-1.1, 1.2, … (Phase 18)

1. Users who turned on "Help improve Sahu" press 👎 and write a better answer.
2. **Admin → Feedback → Preference pairs (DPO)** → `sahu-preferences-<date>.jsonl`. Read every pair, remove wrong or personal ones.
3. Upload it as `MyDrive/sahu-ai/data/preferences.jsonl` and run `notebooks/05_dpo_sahu1x.ipynb` on a T4 (needs `sahu-1-lora`
   from step 4 and at least ~100 pairs). Always start from sahu-1 with all pairs collected so far.
4. `pnpm training:import -- --gguf <file> --name sahu-1.1`, then step 8.

## Notes

- **Thinking:** sahu-1 is trained with thinking **off** (Qwen3 `enable_thinking=False`). By default the
  Modelfile pre-fills an empty `<think></think>`; when the app's "Deep Think" sends `think: true`, the model
  reasons on its own, but after fine-tuning this may be weaker than the base model, so check it in the eval.
- **Base model choice:** `unsloth/Qwen3-1.7B` (fast, weak laptops), `unsloth/Qwen3-4B` (default),
  `unsloth/Qwen3-8B` (Kaggle/A100, servers with 16 GB+ RAM). The Modelfile is the same for all three (Qwen3 template).
- To edit a notebook, change `notebooks/src/*.py` and run `pnpm training:notebooks`; the `.ipynb` files are generated.
- The training libraries (Unsloth, TRL, transformers, PyTorch, datasets) run only on Colab/Kaggle; the app's
  production server doesn't need them. Licenses: `LICENSES.md`.

## sahu-nano — a model from scratch (Phase 9)

A separate learning track: a ~17M-parameter Transformer written by hand in PyTorch and trained from random
weights on Hindi + English Wikipedia (+ our Hinglish data) in 1–3 hours on a free T4. It is a demo model and is
**not** used for Sahu's answers. Full guide: [nano/README.md](nano/README.md).

- Model code: `training/nano/sahu_nano.py` (self-test: `python training/nano/sahu_nano.py`)
- Notebook: `training/notebooks/04_sahu_nano_from_scratch.ipynb` (source: `notebooks/src/04_sahu_nano_from_scratch.py`)
- Optional CPU server: `training/nano/serve.py`
- Data license: Wikipedia is **CC BY-SA** (attribution + share-alike) — see `LICENSES.md`.

`build-notebooks.mjs` supports `# %% [include <path>]`: it inlines a file as a `%%writefile` cell, which is how
the notebook gets `sahu_nano.py` without a second copy.
