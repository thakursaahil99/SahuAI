# %% [markdown]
# # 04 — sahu-nano: a language model from scratch (free Colab T4 / Kaggle)
#
# **What this is:** a tiny decoder-only Transformer (~17M parameters) that we write and train **from zero** —
# our own tokenizer, our own model code, random initial weights. It is a **learning / demo** model:
# after 1–3 hours on a free T4 it writes text that *looks* like Hindi/English but often makes no sense.
# It will **not** be anywhere near as capable as `sahu-1` (which fine-tunes Qwen3-4B, a model trained on
# trillions of tokens). That's expected — the point is to see every piece of an LLM working.
#
# **Steps:** Runtime → Change runtime type → **T4 GPU** → Run all.
#
# | Step | Time on T4 |
# |---|---|
# | Download + clean ~200 MB of Wikipedia text | ~5–10 min |
# | Train a 16k BPE tokenizer | ~3–5 min |
# | Tokenize the corpus | ~5 min |
# | Train the model (`TIME_BUDGET_MIN`) | 60–180 min |
#
# **Output** (Google Drive `MyDrive/sahu-ai/nano/`): `tokenizer.json`, `best.pt` (best validation loss),
# `last.pt` (to resume), `loss.png`, `samples.txt`. Training resumes from `last.pt` if Colab disconnects.
#
# **Data licenses:** Wikipedia text is **CC BY-SA** (attribution + share-alike). Fine for a learning model;
# if you ever share the weights, credit Wikipedia and keep the same license. Our own Hinglish data
# (`train.jsonl` from notebook 01) is ours.

# %%
# ── Settings ─────────────────────────────────────────────────────────────
DATA_MB_HI = 120            # MB of Hindi Wikipedia text
DATA_MB_EN = 80             # MB of English Wikipedia text
VOCAB_SIZE = 16_000
SEQ_LEN = 256               # context length (tokens)
BATCH_SIZE = 64             # sequences per step (lower to 32 if you run out of GPU memory)
GRAD_ACCUM = 1              # raise to keep the effective batch size with a smaller BATCH_SIZE
MAX_LR = 2e-3               # tiny models tolerate a high learning rate
WARMUP_STEPS = 500
MAX_STEPS = 20_000          # upper bound; TIME_BUDGET_MIN usually stops first
TIME_BUDGET_MIN = 120       # stop training after this many minutes (1–3 h is plenty)
EVAL_EVERY = 500            # steps between validation runs + checkpoints
EVAL_BATCHES = 50
SEED = 1337

# Model size (6 layers × 6 heads × 384 dims ≈ 17M params with a 16k vocab)
N_LAYER, N_HEAD, D_MODEL, DROPOUT = 6, 6, 384, 0.0

OUT_DIR = "/content/drive/MyDrive/sahu-ai/nano"
HINGLISH_JSONL = "/content/drive/MyDrive/sahu-ai/data/train.jsonl"   # optional (from notebook 01)

# %%
# tokenizers / datasets: Apache-2.0 · matplotlib: PSF-based (BSD-compatible). PyTorch is preinstalled.
# %pip install -q tokenizers datasets matplotlib

# %%
import json, math, os, random, re, time, unicodedata

import numpy as np
import torch

IN_KAGGLE = os.path.exists("/kaggle")
if IN_KAGGLE:
    OUT_DIR = "/kaggle/working/nano"
    HINGLISH_JSONL = "/kaggle/input/sahu-ai-data/train.jsonl"
else:
    try:
        from google.colab import drive

        drive.mount("/content/drive")
    except ImportError:  # running locally
        OUT_DIR = "./nano-out"
os.makedirs(OUT_DIR, exist_ok=True)
WORK = "/content/work" if os.path.exists("/content") else "./nano-work"
os.makedirs(WORK, exist_ok=True)

random.seed(SEED)
np.random.seed(SEED)
torch.manual_seed(SEED)
DEVICE = "cuda" if torch.cuda.is_available() else "cpu"
print("device:", DEVICE, torch.cuda.get_device_name(0) if DEVICE == "cuda" else "")
if DEVICE == "cpu":
    print("⚠️ No GPU: Runtime → Change runtime type → T4 GPU. On CPU training will be extremely slow.")

# %% [markdown]
# ## 1. Corpus
# We stream Wikipedia (no full download), clean each article, and stop at the size budget.
# 1% of documents are held out for validation, so we can see whether the model generalises.

# %%
from datasets import load_dataset


def clean(text: str) -> str:
    text = unicodedata.normalize("NFC", text)
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def stream_wikipedia(lang: str, budget_mb: int):
    ds = load_dataset("wikimedia/wikipedia", f"20231101.{lang}", split="train", streaming=True)
    total = 0
    for row in ds:
        text = clean(row["text"])
        if len(text) < 200:  # skip stubs
            continue
        total += len(text.encode("utf-8"))
        yield text
        if total >= budget_mb * 1_000_000:
            break


def hinglish_docs(path: str):
    """Optional: our own Hinglish Q&A (notebook 01) — tiny, but it adds Roman-script Hindi."""
    if not os.path.exists(path):
        print("(no Hinglish train.jsonl found — continuing with Wikipedia only)")
        return []
    docs = []
    with open(path, encoding="utf-8") as fh:
        for line in fh:
            if line.strip():
                msgs = json.loads(line)["messages"]
                docs.append(clean("\n".join(m["content"] for m in msgs if m["role"] != "system")))
    print(f"Hinglish docs: {len(docs)}")
    return docs


docs = []
for lang, mb in (("hi", DATA_MB_HI), ("en", DATA_MB_EN)):
    t0 = time.time()
    before = len(docs)
    docs.extend(stream_wikipedia(lang, mb))
    print(f"{lang}: {len(docs) - before:,} articles in {time.time() - t0:.0f}s")
# Repeat the small Hinglish set a few times so it isn't drowned out completely.
docs.extend(hinglish_docs(HINGLISH_JSONL) * 5)

random.shuffle(docs)
n_val = max(1, len(docs) // 100)
val_docs, train_docs = docs[:n_val], docs[n_val:]
print(f"train docs: {len(train_docs):,} · val docs: {len(val_docs):,} · "
      f"{sum(len(d) for d in docs) / 1e6:.0f}M characters")

# %% [markdown]
# ## 2. Tokenizer — our own byte-level BPE (16k vocab)
# Byte-level BPE starts from the 256 possible bytes (so any text — Devanagari, emoji, code — can be
# encoded) and repeatedly merges the most frequent pair into a new token until the vocab is full.

# %%
from tokenizers import Tokenizer, decoders, models, normalizers, pre_tokenizers, trainers

EOS = "<|endoftext|>"
PAD = "<|pad|>"

tokenizer = Tokenizer(models.BPE())
tokenizer.normalizer = normalizers.NFC()
tokenizer.pre_tokenizer = pre_tokenizers.ByteLevel(add_prefix_space=False)
tokenizer.decoder = decoders.ByteLevel()
trainer = trainers.BpeTrainer(
    vocab_size=VOCAB_SIZE,
    min_frequency=2,
    special_tokens=[EOS, PAD],
    initial_alphabet=pre_tokenizers.ByteLevel.alphabet(),
    show_progress=True,
)
t0 = time.time()
tokenizer.train_from_iterator(train_docs, trainer=trainer, length=len(train_docs))
TOK_PATH = os.path.join(OUT_DIR, "tokenizer.json")
tokenizer.save(TOK_PATH)
EOS_ID = tokenizer.token_to_id(EOS)
print(f"tokenizer trained in {time.time() - t0:.0f}s · vocab {tokenizer.get_vocab_size()} · eos id {EOS_ID}")

# How many tokens per word? Lower = more efficient. (Hindi is usually higher than English.)
for sample in ["भारत की राजधानी नई दिल्ली है।", "Aaj mausam bahut achha hai, chalo ghoomne chalte hain.", "The capital of India is New Delhi."]:
    ids = tokenizer.encode(sample).ids
    print(f"{len(ids) / len(sample.split()):.2f} tokens/word · {ids[:12]} · {sample}")

# %% [markdown]
# ## 3. Tokenize the corpus into one long stream of ids
# Documents are joined with an end-of-text token, stored as uint16 (our vocab < 65,536) on disk.

# %%
def encode_to_file(texts, path, chunk=2000):
    total = 0
    with open(path, "wb") as fh:
        for i in range(0, len(texts), chunk):
            for enc in tokenizer.encode_batch(texts[i : i + chunk]):
                arr = np.array(enc.ids + [EOS_ID], dtype=np.uint16)
                arr.tofile(fh)
                total += len(arr)
    return total


t0 = time.time()
TRAIN_BIN, VAL_BIN = os.path.join(WORK, "train.bin"), os.path.join(WORK, "val.bin")
n_train = encode_to_file(train_docs, TRAIN_BIN)
n_val_tokens = encode_to_file(val_docs, VAL_BIN)
print(f"train tokens: {n_train / 1e6:.1f}M · val tokens: {n_val_tokens / 1e6:.2f}M · {time.time() - t0:.0f}s")
del docs, train_docs  # free RAM

train_data = np.memmap(TRAIN_BIN, dtype=np.uint16, mode="r")
val_data = np.memmap(VAL_BIN, dtype=np.uint16, mode="r")


def get_batch(split: str):
    """Random windows of SEQ_LEN+1 tokens: x = tokens[:-1], y = tokens[1:] (predict the next token)."""
    data = train_data if split == "train" else val_data
    starts = np.random.randint(0, len(data) - SEQ_LEN - 1, size=BATCH_SIZE)
    x = torch.from_numpy(np.stack([data[s : s + SEQ_LEN].astype(np.int64) for s in starts]))
    y = torch.from_numpy(np.stack([data[s + 1 : s + 1 + SEQ_LEN].astype(np.int64) for s in starts]))
    if DEVICE == "cuda":
        return x.pin_memory().to(DEVICE, non_blocking=True), y.pin_memory().to(DEVICE, non_blocking=True)
    return x.to(DEVICE), y.to(DEVICE)

# %% [markdown]
# ## 4. The model (written from scratch)
# The next cell writes `sahu_nano.py` — the same file as `training/nano/sahu_nano.py` in the repo.
# Read it: token embedding → 6 × [RMSNorm → causal self-attention with RoPE → RMSNorm → SwiGLU MLP]
# → RMSNorm → output layer tied to the embedding.

# %% [include ../../nano/sahu_nano.py]

# %%
import importlib

import sahu_nano

importlib.reload(sahu_nano)
from sahu_nano import NanoConfig, SahuNano, cosine_lr, load_model, save_checkpoint

sahu_nano._self_test()  # shapes, causality, attention paths agree, loss goes down (tiny, on CPU)

cfg = NanoConfig(
    vocab_size=tokenizer.get_vocab_size(),
    n_layer=N_LAYER,
    n_head=N_HEAD,
    d_model=D_MODEL,
    max_seq_len=SEQ_LEN,
    dropout=DROPOUT,
)
model = SahuNano(cfg).to(DEVICE)
print(f"sahu-nano: {model.num_params() / 1e6:.1f}M parameters")
print(f"random-guess loss would be ln({cfg.vocab_size}) = {math.log(cfg.vocab_size):.2f}")

# %% [markdown]
# ## 5. Training
# AdamW · linear warm-up then cosine learning-rate decay · gradient clipping at 1.0 ·
# fp16 mixed precision (the T4 has no bf16) with a gradient scaler. Every `EVAL_EVERY` steps we measure
# validation loss, save `last.pt` (to resume) and `best.pt` (lowest validation loss).

# %%
optimizer = model.configure_optimizer(lr=MAX_LR, weight_decay=0.1, device_type=DEVICE)
use_amp = DEVICE == "cuda"
scaler = torch.amp.GradScaler("cuda", enabled=use_amp)
LAST, BEST = os.path.join(OUT_DIR, "last.pt"), os.path.join(OUT_DIR, "best.pt")

history = {"step": [], "train": [], "val": []}
start_step, best_val = 0, float("inf")
if os.path.exists(LAST):  # resume after a Colab disconnect
    ckpt = torch.load(LAST, map_location=DEVICE, weights_only=False)
    if ckpt["config"] == sahu_nano.asdict(cfg):
        model.load_state_dict(ckpt["model"])
        optimizer.load_state_dict(ckpt["optimizer"])
        start_step, best_val, history = ckpt["step"], ckpt["best_val"], ckpt["history"]
        print(f"resumed from step {start_step} (best val {best_val:.3f})")
    else:
        print("last.pt is from a different config — starting fresh")


@torch.no_grad()
def estimate_loss():
    model.eval()
    out = {}
    for split in ("train", "val"):
        losses = []
        for _ in range(EVAL_BATCHES):
            x, y = get_batch(split)
            with torch.autocast(device_type="cuda", dtype=torch.float16, enabled=use_amp):
                _, loss = model(x, y)
            losses.append(loss.item())
        out[split] = float(np.mean(losses))
    model.train()
    return out


model.train()
t_start = time.time()
tokens_per_step = BATCH_SIZE * GRAD_ACCUM * SEQ_LEN
step = start_step
for step in range(start_step, MAX_STEPS):
    lr = cosine_lr(step, MAX_LR, WARMUP_STEPS, MAX_STEPS)
    for group in optimizer.param_groups:
        group["lr"] = lr

    for _ in range(GRAD_ACCUM):
        x, y = get_batch("train")
        with torch.autocast(device_type="cuda", dtype=torch.float16, enabled=use_amp):
            _, loss = model(x, y)
        scaler.scale(loss / GRAD_ACCUM).backward()
    scaler.unscale_(optimizer)
    torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
    scaler.step(optimizer)
    scaler.update()
    optimizer.zero_grad(set_to_none=True)

    elapsed_min = (time.time() - t_start) / 60
    if step % 100 == 0:
        tok_s = tokens_per_step * (step - start_step + 1) / max(time.time() - t_start, 1e-9)
        print(f"step {step:6d} · loss {loss.item():.3f} · lr {lr:.2e} · {tok_s / 1e3:.0f}k tok/s · {elapsed_min:.1f} min")

    last_step = step == MAX_STEPS - 1 or elapsed_min >= TIME_BUDGET_MIN
    if (step > 0 and step % EVAL_EVERY == 0) or last_step:
        losses = estimate_loss()
        history["step"].append(step)
        history["train"].append(losses["train"])
        history["val"].append(losses["val"])
        print(f"── eval @ {step}: train {losses['train']:.3f} · val {losses['val']:.3f}")
        extra = {"history": history, "best_val": min(best_val, losses["val"]), "tokenizer": "tokenizer.json"}
        save_checkpoint(LAST, model, step + 1, extra, optimizer)
        if losses["val"] < best_val:
            best_val = losses["val"]
            save_checkpoint(BEST, model, step + 1, extra)
            print(f"   new best → {BEST}")
    if last_step:
        print(f"stopping at step {step} after {elapsed_min:.1f} min")
        break

# %% [markdown]
# ## 6. Loss curve
# Both curves should fall quickly at first, then slowly. If validation loss starts rising while
# training loss keeps falling, the model is memorising (overfitting) — more data or dropout helps.

# %%
import matplotlib.pyplot as plt

plt.figure(figsize=(8, 4.5))
plt.plot(history["step"], history["train"], label="train", linewidth=2)
plt.plot(history["step"], history["val"], label="validation", linewidth=2)
plt.axhline(math.log(cfg.vocab_size), color="gray", linestyle=":", linewidth=1, label="random guessing")
plt.xlabel("step")
plt.ylabel("cross-entropy loss")
plt.title("sahu-nano training loss")
plt.legend()
plt.grid(alpha=0.2)
plt.tight_layout()
plt.savefig(os.path.join(OUT_DIR, "loss.png"), dpi=150)
plt.show()

if len(history["val"]) >= 2:
    drop = history["val"][0] - min(history["val"])
    print(f"validation loss: {history['val'][0]:.3f} → {min(history['val']):.3f} (dropped {drop:.3f})")
    print("✅ the loss decreased" if drop > 0 else "❌ the loss did not decrease — check the settings")

# %% [markdown]
# ## 7. Let it write
# `temperature` controls randomness (lower = safer, more repetitive); `top_k` keeps only the k most
# likely next tokens. Expect grammatical-looking but often meaningless text.

# %%
best_model, _ = load_model(BEST, device=DEVICE)

def write(prompt: str, max_new_tokens: int = 120, temperature: float = 0.8, top_k: int = 50) -> str:
    ids = tokenizer.encode(prompt).ids
    idx = torch.tensor([ids], dtype=torch.long, device=DEVICE)
    out = best_model.generate(idx, max_new_tokens, temperature=temperature, top_k=top_k, eos_id=EOS_ID)
    return tokenizer.decode(out[0].tolist(), skip_special_tokens=True)


samples = []
for prompt in ["भारत की राजधानी", "हिंदी भाषा", "The history of India", "Science is", "Aaj ka din"]:
    text = write(prompt)
    samples.append(f"### {prompt}\n{text}\n")
    print(f"── {prompt}\n{text}\n")

with open(os.path.join(OUT_DIR, "samples.txt"), "w", encoding="utf-8") as fh:
    fh.write("\n".join(samples))

# %% [markdown]
# ## 8. Use it outside Colab (optional)
# Copy `best.pt` and `tokenizer.json` from Drive (`MyDrive/sahu-ai/nano/`) to `training/nano/` on your
# machine, then run the small CPU server from the repo root:
#
# ```bash
# pip install torch fastapi uvicorn tokenizers
# python training/nano/serve.py --checkpoint training/nano/best.pt --tokenizer training/nano/tokenizer.json
# curl -s localhost:8765/generate -H "content-type: application/json" -d '{"prompt":"भारत की राजधानी"}'
# ```
#
# **Ideas to improve it** (each one is a good experiment): more data (`DATA_MB_*`), a longer
# `TIME_BUDGET_MIN`, `SEQ_LEN = 512`, `D_MODEL = 512` with 8 layers (≈ 40M params — needs more data),
# `DROPOUT = 0.1` if validation loss rises.

# %%
print("files in", OUT_DIR)
for name in sorted(os.listdir(OUT_DIR)):
    print(f"  {name:20s} {os.path.getsize(os.path.join(OUT_DIR, name)) / 1e6:8.1f} MB")
