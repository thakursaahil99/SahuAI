# Licenses — Sahu AI

Rule (build prompt §1.4): every dependency and model must allow commercial use (MIT / Apache-2.0 / BSD / similar).
Add an entry to this file whenever you add a dependency. Training **data** has its own section below — data
licenses are not code licenses.

## In use (Phase 0–9)

### Web app (npm)

| Package | License | Use |
|---|---|---|
| next, @next/env | MIT | Web app + API |
| react, react-dom | MIT | UI |
| tailwindcss, @tailwindcss/postcss | MIT | Styling |
| zod | MIT | Input / env validation |
| postgres (postgres.js) | Unlicense (public domain) | Postgres client |
| server-only | MIT | Keeps server code out of the browser bundle |
| react-markdown, remark-gfm, remark-math, rehype-katex | MIT | Answer rendering (Phase 1) |
| katex | MIT | Math rendering. Its fonts are bundled locally, no CDN |
| shiki | MIT | Code highlighting. Grammars come from our own bundle, no CDN |
| lucide-react | ISC | Icons |
| Inter, Noto Sans Devanagari (font files in `apps/web/public/fonts`, with their license texts) | SIL OFL 1.1 | Self-hosted fonts (Phase 6). Taken from the @fontsource-variable packages; served from our own server, no Google Fonts |
| sharp | Apache-2.0 (libvips: LGPL-3.0, dynamically linked) | Dev only: `pnpm icons` generates PNG app icons. Not shipped in the app |
| drizzle-orm | Apache-2.0 | ORM + migrations runner (Phase 2) |
| @node-rs/argon2 | MIT | argon2id password hashing (prebuilt native binary, no node-gyp) |
| jose | MIT | JWT access tokens (HS256) |
| @mozilla/readability | Apache-2.0 | Clean article text from search result pages (Phase 3) |
| jsdom | MIT | HTML parsing for Readability. Scripts and sub-resources are never loaded |
| unpdf | MIT (bundles Mozilla pdf.js: Apache-2.0) | PDF text, page by page (Phase 4). Runs in our server; no worker/CDN download |
| mammoth | BSD-2-Clause | DOCX → text with headings (Phase 4). Images and external file links are ignored |
| ↳ mammoth deps: jszip | MIT OR GPL-3.0 (dual) — **we use it under MIT** | Reads the DOCX zip |
| ↳ lop, duck, option, dingbat-to-unicode | BSD-2-Clause / BSD | |
| ↳ underscore, @xmldom/xmldom, xmlbuilder, base64-js, lie, immediate, setimmediate, readable-stream (+ its small deps) | MIT / ISC | |
| ↳ pako | MIT AND Zlib | Deflate for jszip |
| ↳ argparse | PSF-2.0 (permissive) | mammoth's CLI only; not used by us |
| drizzle-kit | MIT | Dev only: generates SQL migrations |
| @types/jsdom | MIT | Dev only |
| undici | MIT | fetch with longer timeouts for Ollama (slow CPUs read long prompts for >5 min) |
| Pyodide | MPL-2.0 (used unmodified) | 🐍 run_python sandbox (Phase 12): CPython compiled to WebAssembly. Packages it downloads on first use: numpy, pandas, contourpy, kiwisolver, pillow, python-dateutil (BSD/HPND/Apache-2.0 style), matplotlib (PSF-style), pytz, six, cycler, pyparsing, packaging, fonttools (MIT/BSD) — all allow commercial use |
| web-push | MPL-2.0 (used unmodified) | Web Push notifications (Phase 13): VAPID signing + payload encryption. Its deps (asn1.js, http_ece, https-proxy-agent, jws, minimist) are MIT/BSD |
| @mlc-ai/web-llm | Apache-2.0 | 📴 On-device chat (Phase 17); runs only in the user's browser. Bundles web-runtime (TVM), web-xgrammar and web-tokenizers (Apache-2.0) |
| @electric-sql/pglite | Apache-2.0 (+ PostgreSQL License) | Embedded database (`DATABASE_URL=pglite:…`, no Docker) + in-process Postgres for DB tests |
| @electric-sql/pglite-pgvector | Apache-2.0 (+ pgvector: PostgreSQL License) | pgvector inside the embedded database + the RAG tests |
| typescript | Apache-2.0 | Dev only |
| vitest | MIT | Dev only (tests) |
| @types/node, @types/react, @types/react-dom | MIT | Dev only |

The generative-UI charts (Phase 6) are our own SVG code, so no chart library is used.

### Services (Docker images)

| Service | License | Notes |
|---|---|---|
| PostgreSQL 16 | PostgreSQL License (permissive) | |
| pgvector (`pgvector/pgvector:pg16`) | PostgreSQL License | `vector(768)` + HNSW index for document chunks (Phase 4). Native Postgres users must install it too |
| Ollama | MIT | LLM + embedding server |
| Caddy | Apache-2.0 | Optional reverse proxy |
| Node.js (`node:24-alpine`) | MIT (Node) | Web runtime image |
| **SearXNG** | **AGPL-3.0** ⚠️ | See "Copyleft notes" below |
| whisper.cpp (`ghcr.io/ggml-org/whisper.cpp`, `whisper-server`) | MIT | Speech-to-text (Phase 7, `--profile voice`). We add only a start script |
| Piper TTS 2023.11.14-2 (`rhasspy/piper` release binary) | MIT (bundles onnxruntime: MIT; **espeak-ng: GPL-3.0** ⚠️) | Text-to-speech (Phase 7). The original MIT release, not the GPL `piper1-gpl` fork. See "Copyleft notes" |
| Node.js (`node:24-bookworm-slim`) | MIT (Node) | Base image for our Piper HTTP wrapper (`infra/piper/server.mjs`, no npm deps) |

### External services (optional)

| Service | Terms | Notes |
|---|---|---|
| DuckDuckGo HTML search (`SEARCH_PROVIDER=duckduckgo`) | DuckDuckGo's terms of service; no code or data is redistributed | Off by default. No-Docker alternative to SearXNG. Only the search **query** is sent to duckduckgo.com — never chats, names or documents. Not an official API: it can break or be rate-limited, and for heavy/commercial use prefer self-hosted SearXNG |

### Models

| Model | License | Notes |
|---|---|---|
| Qwen3 (`qwen3:4b`, `qwen3:1.7b`, `qwen3:8b`) | Apache-2.0 | Temporary base model; `sahu-1` (Phase 5) is fine-tuned from it |
| Qwen3-VL (`qwen3-vl:2b`, `qwen3-vl:4b`) — optional | Apache-2.0 | 📷 Photo questions (Phase 14), only if the admin installs it |
| FLUX.1 [schnell] — optional | Apache-2.0 | 🎨 Image generation (Phase 14) in `infra/image-gen`, GPU machines only. diffusers / transformers / accelerate (Apache-2.0), FastAPI (MIT), PyTorch (BSD-3) |
| Qwen3-0.6B, Qwen2.5-1.5B-Instruct (MLC builds) — optional | Apache-2.0 | 📴 On-device chat (Phase 17); each user's browser downloads them from Hugging Face |
| Granite Guardian 3 (`granite3-guardian:2b`) — optional | Apache-2.0 | 🛡️ Safety model (Phase 18), only if the admin installs it and sets GUARD_MODEL |
| `sahu-1` (Phase 5, our fine-tune of Qwen3-4B) | Apache-2.0 (base model) | Made by Sahil Thakur with QLoRA; the Qwen3 license + notice travel with the GGUF (Modelfile `LICENSE`, HF model card) |
| `sahu-nano` (Phase 9, trained from scratch) | Our code; **weights inherit the training-data terms** (CC BY-SA, see below) | Learning/demo model only; not used for Sahu's real answers |
| nomic-embed-text (v1.5) | Apache-2.0 | Embeddings (768-dim): search passages (Phase 3) + document chunks (Phase 4) |
| Whisper ggml models (`ggml-base/small/medium/large-v3-turbo-q5_0.bin`) | MIT | Speech-to-text (Phase 7). Downloaded from `ggerganov/whisper.cpp` on Hugging Face, sha256-pinned |

### Voices (Piper, Phase 7) — every voice has its own license

| Voice | License | Commercial use? | Status |
|---|---|---|---|
| `en_US-ljspeech-medium` | Public domain (LJ Speech dataset) | ✅ Yes | **Shipped** (default English voice) |
| `hi_IN-pratham-medium`, `hi_IN-priyamvada-medium` | **CC BY-NC-SA 4.0** | ❌ Non-commercial only | **Not shipped.** Allowed only for personal / non-commercial installs that opt in via `PIPER_VOICES` + `PIPER_VOICE_HI` |
| `hi_IN-rohan-medium` | IIT Madras TTS license (restrictive) | ❌ No | Not shipped; also needs Piper ≥ 1.5 (GPL fork only) |
| `en_US-lessac-*`, `en_US-libritts_r-*` | Blizzard 2013 terms (lessac is non-commercial; libritts_r is fine-tuned from lessac) | ❌ No | Don't use |
| `en_US-amy-*`, `en_GB-alan-*` | Unclear / all rights reserved | ❌ No | Don't use |

**No permissively licensed Hindi Piper voice exists today.** With `PIPER_VOICE_HI` empty, Hindi text is read by the
browser's **on-device** Hindi voice if the device has one (nothing leaves the device); otherwise 🔊 explains that no
Hindi voice is installed. Other English voices that piper1-gpl lists as commercial-safe (check each model card
before use): kristin, norman, john (public domain); joe, mike, kathleen (CC0); sam (Apache-2.0); hifi_tts_92,
en_GB alba/aru/cori/vctk (CC BY 4.0 — attribution required).

### Training (Phases 5 and 9) — runs only on Colab/Kaggle (or locally); never shipped in the app/server

| Package | License | Notes |
|---|---|---|
| unsloth | Apache-2.0 | QLoRA fine-tuning (Phase 5) |
| **unsloth_zoo** (a dependency of unsloth) | **LGPL-3.0** ⚠️ | See "Copyleft notes" |
| TRL, transformers, datasets, huggingface_hub, accelerate, peft | Apache-2.0 | `datasets` also streams Wikipedia for sahu-nano (Phase 9) |
| tokenizers (Hugging Face) | Apache-2.0 | sahu-nano's own BPE tokenizer (Phase 9) |
| bitsandbytes | MIT | 4-bit loading |
| PyTorch | BSD-3-Clause | |
| numpy | BSD-3-Clause | |
| matplotlib | Matplotlib License (PSF-based, BSD-compatible) | Loss curve |
| FastAPI | MIT | Optional sahu-nano CPU server (`training/nano/serve.py`) |
| uvicorn | BSD-3-Clause | " |
| llama.cpp (GGUF export, inside Unsloth) | MIT | |
| Training scripts (`training/scripts/*.mjs`) | — | Plain Node, no npm dependencies |

### Training data (data licenses — not code licenses)

| Data | License | Obligations | Used by |
|---|---|---|---|
| Wikipedia text (`wikimedia/wikipedia`, Hindi + English dumps) | **CC BY-SA 3.0 / 4.0** (+ GFDL) | **Attribution + share-alike.** Fine for private training and learning. If sahu-nano weights, samples or derived text are ever published, credit Wikipedia and release them under CC BY-SA. Never relicense them as MIT/Apache | `sahu-nano` (Phase 9) only. The build prompt (§9) names Wikipedia dumps explicitly |
| Our own datasets (`training/data/*.jsonl`) | Ours (written/curated for Sahu AI) | — | `sahu-1` (Phase 5), optionally `sahu-nano` |
| User feedback export (`/admin` → Feedback, Phase 8) | Users' own content, **opt-in only** | Only from users who turned on "Help improve Sahu"; masked before export | Future `sahu-1.x` fine-tunes |

## Copyleft notes ⚠️

**SearXNG — AGPL-3.0.** The build prompt picks SearXNG specifically, but it is not permissive. We use it in a way
that doesn't trigger the AGPL obligation:
- We run the official image **with no code changes**; we only change the `infra/searxng/settings.yml` config.
- It's a separate container. Our code only calls it over HTTP (no linking).
- It is never exposed to users directly (internal Docker network only).

**If you ever modify the SearXNG source** and users interact with that modified version over a network, you
must publish the modified source. So: **don't fork or modify SearXNG's code.**
(This isn't legal advice. Confirm with a lawyer before a commercial launch.)

**unsloth_zoo — LGPL-3.0.** Used only in the training notebook, on Google's GPU. We don't modify or distribute
it, and it's never part of the app/server — the LGPL doesn't apply to the output (LoRA/GGUF weights). If you
ever modify Unsloth and give it to someone, check the LGPL rules then.

**jszip (a mammoth dependency) — "MIT OR GPL-3.0" dual license.** With a dual license we may choose; we use it
under **MIT**, so the GPL doesn't apply. No copyleft obligation.

**espeak-ng (inside the Piper release) — GPL-3.0.** Piper uses espeak-ng to turn text into phonemes, and the MIT
Piper release ships `libespeak-ng.so` + `espeak-ng-data` with it. We handle it the same way as SearXNG:
- We use the **unmodified** official release binaries, downloaded and sha256-checked at image build time.
- Piper runs as a **separate process** in its own container; our code (`infra/piper/server.mjs` and the web app)
  only talks to it over stdin/stdout and HTTP — nothing links against espeak-ng.
- If you redistribute the Piper image, include the espeak-ng license and offer its source (it's the upstream
  release; link to github.com/espeak-ng/espeak-ng at the bundled version). **Don't modify espeak-ng.**

**Wikipedia (CC BY-SA) — share-alike data.** See "Training data" above: it affects only `sahu-nano`, a
learning model that isn't shipped in the app.

## Planned — verify the license when each is added

| Phase | Package / model | Expected license | Note |
|---|---|---|---|
| 6 | Radix UI, motion | MIT / MIT | Not needed so far |
| 13 | pg-boss | MIT | |
| 12 | mathjs | Apache-2.0 | |
