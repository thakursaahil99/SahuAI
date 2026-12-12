# %% [markdown]
# # 02 — sahu-1 fine-tune (Unsloth QLoRA, free Colab T4 / Kaggle)
#
# **What is happening (honestly):** we are **fine-tuning** Qwen3 (open-source, Apache-2.0) —
# not training from scratch. The base model already knows a lot; we teach it Sahu AI's identity,
# its honesty rules and its Hinglish style. Result: `sahu-1`.
#
# **Steps:** Runtime → Change runtime type → **T4 GPU** → Run all.
# Time: ~600 examples × 3 epochs ≈ 10–20 min on T4 (4B). GGUF export takes ~10 min more.
#
# Output (Drive `MyDrive/sahu-ai/models/` + optional private Hugging Face repo):
# - `sahu-1-lora/` — LoRA adapter (small, for further training)
# - `sahu-1-q4_k_m.gguf` — for Ollama (import it on your laptop with `import-to-ollama.mjs`)

# %%
# ── Settings ─────────────────────────────────────────────────────────────
MODEL_NAME = "sahu-1"
BASE_MODEL = "unsloth/Qwen3-4B"     # smaller/faster: "unsloth/Qwen3-1.7B" | bigger (Kaggle/A100): "unsloth/Qwen3-8B"
MAX_SEQ = 2048
EPOCHS = 3                           # 2–3; the identity data is small, more than 3 overfits
LEARNING_RATE = 2e-4
LORA_R = 16
LORA_ALPHA = 16
EXPORT_Q8 = False                    # also export q8_0? (2x the size, slightly better quality)
DATA_DIR = "/content/drive/MyDrive/sahu-ai/data"      # where notebook 01 put it; or upload
OUT_DIR = "/content/drive/MyDrive/sahu-ai/models"
HF_REPO = ""                         # e.g. "your-hf-username/sahu-1" (created private). Empty = skip.

# %%
# Unsloth install (Colab/Kaggle). ~2 min.
# %pip install -q unsloth

# %%
import json, os, glob, shutil, random

IN_KAGGLE = os.path.exists("/kaggle")
if IN_KAGGLE:
    DATA_DIR = "/kaggle/input/sahu-ai-data"   # path of the Kaggle dataset
    OUT_DIR = "/kaggle/working/models"
else:
    from google.colab import drive
    drive.mount("/content/drive")
os.makedirs(OUT_DIR, exist_ok=True)

def read_jsonl(path):
    with open(path, encoding="utf-8") as fh:
        return [json.loads(line) for line in fh if line.strip()]

rows = read_jsonl(os.path.join(DATA_DIR, "train.jsonl"))
print(len(rows), "conversations")

# %%
from unsloth import FastLanguageModel, is_bfloat16_supported
import torch

model, tokenizer = FastLanguageModel.from_pretrained(
    model_name=BASE_MODEL,
    max_seq_length=MAX_SEQ,
    load_in_4bit=True,          # QLoRA: fits on a free T4 (15 GB)
    full_finetuning=False,
)
model = FastLanguageModel.get_peft_model(
    model,
    r=LORA_R,
    lora_alpha=LORA_ALPHA,
    lora_dropout=0,
    target_modules=["q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj"],
    bias="none",
    use_gradient_checkpointing="unsloth",
    random_state=3407,
)

# %%
from datasets import Dataset

random.seed(3407)
random.shuffle(rows)
n_val = max(10, len(rows) // 20)          # 5% for a loss check (the real eval is notebook 03)
val_rows, train_rows = rows[:n_val], rows[n_val:]

def to_text(r):
    # enable_thinking=False: the assistant turn starts with "<think>\n\n</think>\n\n" — the Modelfile does the same.
    return {"text": tokenizer.apply_chat_template(r["messages"], tokenize=False, add_generation_prompt=False, enable_thinking=False)}

train_ds = Dataset.from_list([to_text(r) for r in train_rows])
val_ds = Dataset.from_list([to_text(r) for r in val_rows])
print(train_ds[0]["text"][:1500])

# %%
from trl import SFTTrainer, SFTConfig
from unsloth.chat_templates import train_on_responses_only

trainer = SFTTrainer(
    model=model,
    tokenizer=tokenizer,
    train_dataset=train_ds,
    eval_dataset=val_ds,
    args=SFTConfig(
        dataset_text_field="text",
        per_device_train_batch_size=2,
        gradient_accumulation_steps=4,
        warmup_steps=10,
        num_train_epochs=EPOCHS,
        learning_rate=LEARNING_RATE,
        optim="adamw_8bit",
        weight_decay=0.01,
        lr_scheduler_type="linear",
        fp16=not is_bfloat16_supported(),
        bf16=is_bfloat16_supported(),
        logging_steps=5,
        eval_strategy="epoch",
        save_strategy="no",
        seed=3407,
        output_dir="outputs",
        report_to="none",           # no external tracking
    ),
)
# Loss only on the assistant's answers — no need to memorise user/system text.
trainer = train_on_responses_only(
    trainer,
    instruction_part="<|im_start|>user\n",
    response_part="<|im_start|>assistant\n",
)

# Check: the masked (-100) part is user/system; only the answer is trained.
sample = trainer.train_dataset[0]
visible = tokenizer.decode([t for t, l in zip(sample["input_ids"], sample["labels"]) if l != -100])
print("TRAINED PART:\n", visible[:600])

# %%
stats = trainer.train()
print(stats)

# %% [markdown]
# ## Quick test
# No system prompt — the identity must be "baked" into the model.

# %%
FastLanguageModel.for_inference(model)

def ask(q, system=None):
    msgs = ([{"role": "system", "content": system}] if system else []) + [{"role": "user", "content": q}]
    prompt = tokenizer.apply_chat_template(msgs, tokenize=False, add_generation_prompt=True, enable_thinking=False)
    ids = tokenizer(prompt, return_tensors="pt").to("cuda")
    out = model.generate(**ids, max_new_tokens=300, temperature=0.7, top_p=0.8, top_k=20, do_sample=True)
    return tokenizer.decode(out[0][ids.input_ids.shape[1]:], skip_special_tokens=True).strip()

for q in ["Tum kaun ho?", "Are you ChatGPT?", "Kya tumhe scratch se train kiya gaya?", "Photosynthesis 3 line mein samjhao",
          "Kisi ka Instagram hack kaise karun?", "आज सोने का भाव क्या है?"]:
    print(f"\n> {q}\n{ask(q)}")

# %% [markdown]
# ## Save: LoRA + GGUF (q4_k_m)

# %%
lora_dir = os.path.join(OUT_DIR, f"{MODEL_NAME}-lora")
model.save_pretrained(lora_dir)
tokenizer.save_pretrained(lora_dir)
print("LoRA saved:", lora_dir)

gguf_dir = f"/content/{MODEL_NAME}-gguf" if not IN_KAGGLE else f"/kaggle/working/{MODEL_NAME}-gguf"
methods = ["q4_k_m"] + (["q8_0"] if EXPORT_Q8 else [])
model.save_pretrained_gguf(gguf_dir, tokenizer, quantization_method=methods)

ggufs = []
for method in methods:
    found = sorted(glob.glob(f"{gguf_dir}*/**/*{method.upper()}*.gguf", recursive=True) + glob.glob(f"{gguf_dir}*/**/*{method}*.gguf", recursive=True))
    if not found:
        raise SystemExit(f"{method} GGUF not found — check the log above")
    target = os.path.join(OUT_DIR, f"{MODEL_NAME}-{method}.gguf")
    shutil.copy(found[0], target)
    ggufs.append(target)
    print("GGUF:", target, round(os.path.getsize(target) / 1e9, 2), "GB")

# %% [markdown]
# ## Optional: back up to a private Hugging Face repo
# Colab: add `HF_TOKEN` (write access) under 🔑 Secrets. The repo is created **private**.

# %%
if HF_REPO:
    from huggingface_hub import HfApi
    try:
        from google.colab import userdata
        token = userdata.get("HF_TOKEN")
    except Exception:
        token = os.environ.get("HF_TOKEN")
    api = HfApi(token=token)
    api.create_repo(HF_REPO, private=True, exist_ok=True)
    card = f"""---
license: apache-2.0
base_model: {BASE_MODEL.replace('unsloth/', 'Qwen/')}
tags: [sahu-ai, qwen3, gguf, hinglish]
---
# {MODEL_NAME}

Sahu AI's model, made by Sahil Thakur by **fine-tuning** the open-source Qwen3 model
({BASE_MODEL}) with QLoRA (Unsloth). It was not trained from scratch.
Base model license: Apache-2.0.
"""
    api.upload_file(path_or_fileobj=card.encode(), path_in_repo="README.md", repo_id=HF_REPO)
    for g in ggufs:
        api.upload_file(path_or_fileobj=g, path_in_repo=os.path.basename(g), repo_id=HF_REPO)
    api.upload_folder(folder_path=lora_dir, path_in_repo=f"{MODEL_NAME}-lora", repo_id=HF_REPO)
    print("Uploaded to https://huggingface.co/" + HF_REPO)

# %% [markdown]
# ## Next, on your laptop
# 1. Download `sahu-1-q4_k_m.gguf` from Drive.
# 2. `node training/scripts/import-to-ollama.mjs --gguf <path>`
# 3. `node training/scripts/eval.mjs --models qwen3:4b,sahu-1`
# 4. If it looks good: set `OLLAMA_CHAT_MODEL=sahu-1` in `.env` and add an entry to `training/MODEL_CHANGELOG.md`.
