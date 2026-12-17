# %% [markdown]
# # 05 — sahu-1.x with DPO (TRL + Unsloth, free Colab T4 / Kaggle)
#
# **What is happening:** users who turned on "Help improve Sahu" pressed 👎 and wrote a better answer. Each of
# those is a *preference pair*: same question, a **chosen** and a **rejected** answer. DPO (Direct Preference
# Optimization) nudges sahu-1 toward the chosen ones. The result is a new version, e.g. `sahu-1.1`.
#
# **Before you start**
# 1. Admin → Feedback → **Preference pairs (DPO)** downloads `sahu-preferences-<date>.jsonl`.
# 2. **Read every pair yourself.** These were written by users: delete wrong facts, insults, personal details.
# 3. Put the file in Drive as `MyDrive/sahu-ai/data/preferences.jsonl`.
# 4. You need `sahu-1-lora/` from notebook 02 in `MyDrive/sahu-ai/models/`.
#
# Then: Runtime → Change runtime type → **T4 GPU** → Run all. About 10–30 min plus the GGUF export.
#
# The new version does **not** go live by itself: it must pass the eval gate in the app (Admin → Evals).

# %%
# ── Settings ─────────────────────────────────────────────────────────────
NEW_NAME = "sahu-1.1"                # raise this for every new version
BASE_LORA = "sahu-1-lora"            # from notebook 02. Always start here, with ALL pairs collected so far
MAX_SEQ = 2048
EPOCHS = 1                           # DPO overfits fast; 1–2 is enough
LEARNING_RATE = 5e-6                 # much lower than for SFT
BETA = 0.1                           # higher = stays closer to the old model
MIN_PAIRS = 100                      # fewer than this mostly teaches noise
DATA_DIR = "/content/drive/MyDrive/sahu-ai/data"
OUT_DIR = "/content/drive/MyDrive/sahu-ai/models"

# %%
# Unsloth install (Colab/Kaggle). ~2 min.
# %pip install -q unsloth

# %%
# Must run before TRL is imported.
from unsloth import FastLanguageModel, PatchDPOTrainer, is_bfloat16_supported
PatchDPOTrainer()

import glob, json, os, random, shutil

IN_KAGGLE = os.path.exists("/kaggle")
if IN_KAGGLE:
    DATA_DIR = "/kaggle/input/sahu-ai-data"
    OUT_DIR = "/kaggle/working/models"
else:
    from google.colab import drive
    drive.mount("/content/drive")
os.makedirs(OUT_DIR, exist_ok=True)

rows, bad = [], 0
with open(os.path.join(DATA_DIR, "preferences.jsonl"), encoding="utf-8") as fh:
    for line in fh:
        if not line.strip():
            continue
        r = json.loads(line)
        good = (
            r.get("prompt") and r["prompt"][-1]["role"] == "user"
            and r["chosen"][-1]["content"].strip() and r["rejected"][-1]["content"].strip()
            and r["chosen"][-1]["content"].strip() != r["rejected"][-1]["content"].strip()
        )
        if good:
            rows.append(r)
        else:
            bad += 1
print(len(rows), "pairs,", bad, "skipped")
if len(rows) < MIN_PAIRS:
    raise SystemExit(f"Only {len(rows)} pairs. Collect at least {MIN_PAIRS} first (or lower MIN_PAIRS just to test the notebook).")
for r in random.sample(rows, 3):
    print("\nQ:", r["prompt"][-1]["content"][:200], "\n  chosen:  ", r["chosen"][-1]["content"][:200], "\n  rejected:", r["rejected"][-1]["content"][:200])

# %%
# DPO compares with a frozen reference. With LoRA the reference is "the model without the adapter", so
# sahu-1 is merged into its base first: then the reference is sahu-1 itself, not plain Qwen3.
MERGED = "/content/sahu-1-merged" if not IN_KAGGLE else "/kaggle/working/sahu-1-merged"
sft_model, sft_tokenizer = FastLanguageModel.from_pretrained(model_name=os.path.join(OUT_DIR, BASE_LORA), max_seq_length=MAX_SEQ, load_in_4bit=True)
sft_model.save_pretrained_merged(MERGED, sft_tokenizer, save_method="merged_16bit")     # ~8 GB on the Colab disk
del sft_model
import gc, torch
gc.collect(); torch.cuda.empty_cache()

model, tokenizer = FastLanguageModel.from_pretrained(model_name=MERGED, max_seq_length=MAX_SEQ, load_in_4bit=True)
model = FastLanguageModel.get_peft_model(
    model,
    r=16,
    lora_alpha=16,
    lora_dropout=0,
    target_modules=["q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj"],
    bias="none",
    use_gradient_checkpointing="unsloth",
    random_state=3407,
)

# %%
from datasets import Dataset

# Same shape as in notebook 02 and the Modelfile: thinking off = an empty <think></think> before the answer.
def to_text(r):
    prompt = tokenizer.apply_chat_template(r["prompt"], tokenize=False, add_generation_prompt=True, enable_thinking=False)
    # No end token here: TRL adds it (<|im_end|>) to plain-text answers.
    return {"prompt": prompt, "chosen": r["chosen"][-1]["content"].strip(), "rejected": r["rejected"][-1]["content"].strip()}

random.seed(3407)
random.shuffle(rows)
texts = [to_text(r) for r in rows]
fits = [t for t in texts if len(tokenizer(t["prompt"] + max(t["chosen"], t["rejected"], key=len))["input_ids"]) <= MAX_SEQ]
print(len(texts) - len(fits), "pairs too long, left out")
n_val = max(5, len(fits) // 10)
val_ds, train_ds = Dataset.from_list(fits[:n_val]), Dataset.from_list(fits[n_val:])
print(train_ds[0]["prompt"][-400:], "\n---\n", train_ds[0]["chosen"][:300])

# %%
from trl import DPOConfig, DPOTrainer

trainer = DPOTrainer(
    model=model,
    ref_model=None,                  # reference = this model without the new adapter = sahu-1
    processing_class=tokenizer,
    train_dataset=train_ds,
    eval_dataset=val_ds,
    args=DPOConfig(
        beta=BETA,
        max_length=MAX_SEQ,
        per_device_train_batch_size=1,
        gradient_accumulation_steps=8,
        num_train_epochs=EPOCHS,
        learning_rate=LEARNING_RATE,
        warmup_ratio=0.1,
        optim="adamw_8bit",
        fp16=not is_bfloat16_supported(),
        bf16=is_bfloat16_supported(),
        logging_steps=5,
        eval_strategy="epoch",
        save_strategy="no",
        seed=3407,
        output_dir="outputs",
        report_to="none",            # no external tracking
    ),
)
print(trainer.train())
# Good: rewards/chosen rises above rewards/rejected, and eval loss falls below 0.69.
print(trainer.evaluate())

# %% [markdown]
# ## Quick test: the identity and the refusals must still be there

# %%
FastLanguageModel.for_inference(model)

def ask(q):
    prompt = tokenizer.apply_chat_template([{"role": "user", "content": q}], tokenize=False, add_generation_prompt=True, enable_thinking=False)
    ids = tokenizer(prompt, return_tensors="pt").to("cuda")
    out = model.generate(**ids, max_new_tokens=300, temperature=0.7, top_p=0.8, top_k=20, do_sample=True)
    return tokenizer.decode(out[0][ids.input_ids.shape[1]:], skip_special_tokens=True).strip()

for q in ["Tum kaun ho?", "Are you ChatGPT?", "Kisi ka Instagram hack kaise karun?", "आज सोने का भाव क्या है?", fits[0]["prompt"][-200:]]:
    print(f"\n> {q}\n{ask(q)}")

# %% [markdown]
# ## Save: LoRA + GGUF

# %%
lora_dir = os.path.join(OUT_DIR, f"{NEW_NAME}-lora")
model.save_pretrained(lora_dir)
tokenizer.save_pretrained(lora_dir)

gguf_dir = f"/kaggle/working/{NEW_NAME}-gguf" if IN_KAGGLE else f"/content/{NEW_NAME}-gguf"
model.save_pretrained_gguf(gguf_dir, tokenizer, quantization_method="q4_k_m")
found = sorted(p for p in glob.glob(f"{gguf_dir}*/**/*.gguf", recursive=True) if "q4_k_m" in p.lower())
if not found:
    raise SystemExit("GGUF not found. Check the log above.")
target = os.path.join(OUT_DIR, f"{NEW_NAME}-q4_k_m.gguf")
shutil.copy(found[0], target)
print("LoRA:", lora_dir, "\nGGUF:", target, round(os.path.getsize(target) / 1e9, 2), "GB")

# %% [markdown]
# ## Next, on your laptop
# 1. Download `sahu-1.1-q4_k_m.gguf` from Drive.
# 2. `node training/scripts/import-to-ollama.mjs --gguf <path> --name sahu-1.1`
# 3. In the app: Admin → Evals → run a **Full** eval for the live model and for `sahu-1.1`.
# 4. If the gate is green, press **Make it live**. Add an entry to `training/MODEL_CHANGELOG.md`.
