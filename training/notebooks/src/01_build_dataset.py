# %% [markdown]
# # 01 — Sahu-1 dataset check (Colab / Kaggle)
#
# The dataset is **built on your laptop** (`node training/scripts/build-data.mjs` + `validate-data.mjs`).
# This notebook only brings it to the GPU machine, checks the **real token lengths** with the Qwen3 tokenizer,
# and shows one sample of exactly the text the model will see during training.
#
# Privacy: this dataset contains only our hand-written / reviewed examples — **never** user chats.
#
# **Steps:** Runtime → Run all. Choose `DATA_SOURCE` in the cell below.

# %%
# Where should the data come from?
#   "upload" — upload training/data/train.jsonl + eval_set.jsonl from your laptop (Colab file picker)
#   "drive"  — files already in the MyDrive/sahu-ai/data/ folder in Google Drive
#   "git"    — clone your git repo (with a token if it is private)
DATA_SOURCE = "upload"
DRIVE_DIR = "/content/drive/MyDrive/sahu-ai/data"
GIT_URL = ""  # e.g. https://github.com/<you>/SahuAI.git
BASE_MODEL = "unsloth/Qwen3-4B"  # only for the tokenizer
MAX_SEQ = 2048

# %%
import json, os, shutil, statistics, subprocess, sys

IN_KAGGLE = os.path.exists("/kaggle")
WORK = "/kaggle/working" if IN_KAGGLE else "/content"
DATA = os.path.join(WORK, "data")
os.makedirs(DATA, exist_ok=True)

if DATA_SOURCE == "upload":
    if IN_KAGGLE:
        print("Kaggle: attach the dataset with train.jsonl via 'Add data', then set its path below.")
    else:
        from google.colab import files
        for name in files.upload():
            shutil.move(name, os.path.join(DATA, name))
elif DATA_SOURCE == "drive":
    from google.colab import drive
    drive.mount("/content/drive")
    for f in ("train.jsonl", "eval_set.jsonl"):
        shutil.copy(os.path.join(DRIVE_DIR, f), DATA)
elif DATA_SOURCE == "git":
    subprocess.run(["git", "clone", "--depth", "1", GIT_URL, os.path.join(WORK, "repo")], check=True)
    for f in ("train.jsonl", "eval_set.jsonl"):
        shutil.copy(os.path.join(WORK, "repo", "training", "data", f), DATA)

print(os.listdir(DATA))

# %%
def read_jsonl(path):
    with open(path, encoding="utf-8") as fh:
        return [json.loads(line) for line in fh if line.strip()]

train = read_jsonl(os.path.join(DATA, "train.jsonl"))
print(len(train), "training conversations")
by_src = {}
for r in train:
    src = (r.get("meta") or {}).get("src", "?")
    by_src[src] = by_src.get(src, 0) + 1
print(by_src)

# %%
# transformers comes preinstalled on Colab/Kaggle.
from transformers import AutoTokenizer

tok = AutoTokenizer.from_pretrained(BASE_MODEL)
texts = [
    tok.apply_chat_template(r["messages"], tokenize=False, add_generation_prompt=False, enable_thinking=False)
    for r in train
]
lengths = [len(tok(t).input_ids) for t in texts]
print("tokens  min", min(lengths), " median", int(statistics.median(lengths)), " max", max(lengths))
too_long = [i for i, n in enumerate(lengths) if n > MAX_SEQ]
print("longer than MAX_SEQ:", len(too_long), "(should be 0)")

# %% [markdown]
# Below is the **full training text** of one example. Note:
# the assistant turn starts with `<think>\n\n</think>\n\n` — that is `enable_thinking=False`,
# and the Ollama Modelfile pre-fills exactly this at inference time.

# %%
print(texts[0])

# %%
# Optional: back up to Drive
if not IN_KAGGLE and DATA_SOURCE != "drive":
    from google.colab import drive
    drive.mount("/content/drive")
    os.makedirs(DRIVE_DIR, exist_ok=True)
    for f in os.listdir(DATA):
        shutil.copy(os.path.join(DATA, f), DRIVE_DIR)
    print("Copied to Drive:", DRIVE_DIR)
