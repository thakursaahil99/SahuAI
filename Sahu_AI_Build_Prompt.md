# 🧠 SAHU AI — Complete Build Prompt

> **How to use:** Paste this whole file into your AI coding tool (Claude Code, Cursor, Windsurf, etc.) as the first message, or save it in your repo as `CLAUDE.md` / `PROMPT.md`. Then say: **"Start Phase 0."** Build one phase at a time, test it, then move on to the next.

---

## 0. ROLE & MISSION

You are a senior full-stack + ML engineer. Build **Sahu AI**: a ChatGPT/Claude-style AI assistant that is **100% self-owned and self-hosted**. It must use **no third-party AI API, no third-party search API and no paid service**.

- **Product name:** Sahu AI
- **Model name:** `sahu-1` (production model), `sahu-nano` (scratch-trained learning model)
- **Creator:** Sahil Thakur
- **Tagline:** "Aapka apna AI — Hindi, Hinglish aur English mein"
- **Platforms:** Installable PWA (Android, iPhone, Windows/Mac/Linux), mobile-first

---

## 1. NON-NEGOTIABLE RULES

1. **No external AI APIs.** Never call OpenAI, Anthropic, Gemini, Groq, OpenRouter, Together, Replicate, Hugging Face Inference API or any hosted LLM, embedding or speech API. Every model runs on servers we control.
2. **No external search APIs.** Web search goes only through our own self-hosted **SearXNG**. No Google, Bing, Tavily or Serper API.
3. **No third-party auth or analytics.** Use our own email/password auth. No Firebase, Clerk, Auth0, Google Analytics or Sentry SaaS.
4. **Open-source only, permissive licenses.** Every dependency and model must allow commercial use: MIT, Apache-2.0, BSD or similar. List every license in `LICENSES.md`.
5. **Free to run.** The whole stack must run for ₹0 on (a) the owner's PC, (b) a free Hugging Face Space (CPU), or (c) an Oracle Cloud Always Free VM. GPU is optional.
6. **Honest identity.** Sahu AI says it was built by Sahil by fine-tuning an open-source base model. It must **never** claim to be ChatGPT, Claude or Gemini, and must never claim it was trained from zero.
7. **Privacy.** User chats and documents never leave our servers.
8. **Before you mark a phase done**, it must run with `docker compose up` and pass that phase's acceptance checks.

---

## 2. TECH STACK (all self-hosted)

| Layer | Choice |
|---|---|
| Monorepo | pnpm workspaces |
| Web app + API | Next.js 15 (App Router), TypeScript, Tailwind CSS |
| PWA | Web App Manifest + custom Service Worker (no paid PWA services) |
| LLM serving | **Ollama** (primary), with **llama.cpp server** as an alternative. Both are called through an OpenAI-compatible `/v1/chat/completions` on OUR server |
| Base model | Latest small **Qwen** release with a commercial-use license (currently the Qwen3 family, Apache-2.0): 1.7B / 4B / 8B, fine-tuned into `sahu-1`. Kept swappable via the model registry (section 14.1) so newer open models can replace it |
| Embeddings | `nomic-embed-text` via our own Ollama |
| Web search | **SearXNG** (self-hosted, JSON format enabled) |
| Page reading | `@mozilla/readability` + `jsdom` (fetch and clean search result pages ourselves) |
| Database | **PostgreSQL 16 + pgvector** (Docker) |
| ORM | Drizzle ORM + drizzle-kit migrations |
| Auth | Own implementation: argon2id password hashing, JWT in httpOnly secure cookies, refresh tokens in DB |
| File parsing | `pdf-parse` (PDF), `mammoth` (DOCX), plain text / markdown |
| Speech-to-text (Phase 7) | **whisper.cpp** server (self-hosted) |
| Text-to-speech (Phase 7) | **Piper TTS** (self-hosted; includes Hindi + English voices) |
| Training | Python, PyTorch, **Unsloth**, TRL, on free Google Colab / Kaggle T4 (15GB) |
| Reverse proxy / public URL | Caddy (local HTTPS) + **Cloudflare Tunnel** (free) |
| Containers | Docker + docker compose |

---

## 3. REPO STRUCTURE

```
sahu-ai/
├─ apps/
│  └─ web/                     # Next.js app: UI + API routes
│     ├─ app/
│     │  ├─ (marketing)/page.tsx          # landing page
│     │  ├─ (auth)/login, signup
│     │  ├─ chat/[id]/page.tsx            # main chat
│     │  ├─ settings/page.tsx
│     │  ├─ admin/page.tsx                # admin dashboard
│     │  ├─ api/
│     │  │  ├─ auth/{signup,login,logout,refresh,me}/route.ts
│     │  │  ├─ chat/route.ts              # streaming chat (SSE)
│     │  │  ├─ conversations/...          # CRUD
│     │  │  ├─ documents/...              # upload + list + delete
│     │  │  ├─ voice/{stt,tts}/route.ts   # Phase 7
│     │  │  └─ health/route.ts
│     │  └─ manifest.ts
│     ├─ lib/
│     │  ├─ llm/            # Ollama client, prompt builder, streaming
│     │  ├─ search/         # SearXNG client, page fetcher, reranker
│     │  ├─ rag/            # parsing, chunking, embeddings, retrieval
│     │  ├─ auth/           # hashing, jwt, session, guards
│     │  ├─ db/             # drizzle schema + client
│     │  └─ ratelimit.ts
│     └─ public/            # sw.js, icons, offline.html
├─ packages/
│  └─ shared/               # shared types, zod schemas, constants
├─ training/
│  ├─ notebooks/
│  │  ├─ 01_build_dataset.ipynb
│  │  ├─ 02_finetune_sahu1_unsloth.ipynb
│  │  ├─ 03_eval_sahu1.ipynb
│  │  └─ 04_sahu_nano_from_scratch.ipynb
│  ├─ data/
│  │  ├─ identity.jsonl
│  │  ├─ style_hinglish.jsonl
│  │  ├─ honesty_refusals.jsonl
│  │  └─ eval_set.jsonl
│  └─ modelfiles/Modelfile.sahu-1
├─ infra/
│  ├─ docker-compose.yml          # full stack
│  ├─ docker-compose.cpu-lite.yml # low-RAM profile
│  ├─ searxng/settings.yml
│  ├─ caddy/Caddyfile
│  ├─ hf-space/                   # Dockerfile + start.sh for free HF Space
│  └─ scripts/{backup.sh,pull-model.sh,healthcheck.sh}
├─ LICENSES.md
└─ README.md                      # Hinglish setup guide, step by step
```

---

## 4. PRODUCT FEATURES

### 4.1 Chat (core)
- ChatGPT-style UI: sidebar with conversations (create, rename, delete, search), main chat area and a composer.
- **Token streaming** over SSE, with a typing indicator, a Stop button and Regenerate.
- Markdown rendering (tables, lists), code blocks with syntax highlighting and a Copy button, and KaTeX for math.
- Copy any message, edit the last user message and resend, 👍/👎 feedback (saved for future training).
- Auto conversation title, generated by `sahu-1` with a short prompt after the first reply.
- Auto-detect the user's language and reply in the same language (Hindi / Hinglish / English).
- Hide any `<think>...</think>` content coming from Qwen3. Default to non-thinking mode (`/no_think`), and add a "Deep think" toggle that enables thinking mode for hard questions.

### 4.2 Web search (own SearXNG)
- Composer toggle: 🌐 **Search: Auto / On / Off**.
- **Auto mode:** before answering, run a tiny classification prompt on `sahu-1`. It returns JSON `{"needs_search": bool, "query": string}`. Search when the question is about recent events, prices, people's current roles, news, "today/latest/abhi", and so on.
- **Pipeline:** SearXNG (top 8) → fetch the top 4 pages in parallel (5s timeout each, respect robots.txt, our own user agent) → extract clean text with Readability → split into ~500-token passages → embed → pick the top 6 passages by cosine similarity to the question → inject them as numbered sources.
- The answer must cite sources as `[1]`, `[2]`. The UI shows source cards (title, domain, favicon fetched by us) under the answer.
- If search fails, answer from model knowledge and say so clearly.

### 4.3 Documents / knowledge (RAG)
- Upload PDF, DOCX, TXT or MD (max 20MB) into a chat, or into a reusable **Knowledge Base**.
- **Pipeline:** parse → chunk (~800 tokens, 100 overlap, keep headings) → embed with `nomic-embed-text` → store in pgvector (HNSW index).
- **Retrieval:** top-k=6 by cosine, filtered to the user's own documents only. Optionally use a hybrid of vector similarity and Postgres full-text search (`tsvector`), merged with Reciprocal Rank Fusion.
- Cite document chunks as `[Doc: filename, p.X]`.

### 4.4 Memory (per user, optional toggle)
- When a conversation passes about 3000 tokens, summarize older turns with `sahu-1` and keep the summary plus the last 8 messages in context.
- "Saved facts": a user can say "yaad rakhna ..." and we store it in a `user_memories` table. It is injected into the system prompt and can be viewed and deleted in Settings.

### 4.5 Voice (Phase 7)
- Mic button → record (MediaRecorder) → `/api/voice/stt` → whisper.cpp → text in the composer.
- 🔊 button on answers → `/api/voice/tts` → Piper → audio playback. Pick the Hindi or English voice automatically.

### 4.6 Accounts & settings
- Sign up / log in with email + password (argon2id). Rate-limit login attempts. Password reset is admin-assisted (no email API is allowed); optionally self-host SMTP later.
- Settings: name, theme (dark/light/system), default search mode, memory on/off, export all my data (JSON), delete account.

### 4.7 Admin dashboard (`/admin`, role = admin)
- Users list, messages per day, active users, average response time, tokens per second.
- Model status (Ollama `/api/tags`, `/api/ps`), SearXNG health, DB size.
- Feedback viewer (👍/👎 with the conversation), plus an "Export as training data" button that produces JSONL in `messages` format for the next fine-tune.
- Toggle signups: open / invite-only / closed. Invite codes.

### 4.8 PWA
- Manifest: name "Sahu AI", `display: standalone`, theme colors, 192/512 PNG icons, a 512 maskable icon and an apple-touch icon.
- Service worker: cache the app shell, serve an `offline.html` fallback, and never cache `/api/*`. Use a versioned cache with cleanup on activate.
- Custom "Install Sahu AI" button (`beforeinstallprompt`) and iOS "Add to Home Screen" instructions.
- Mobile-first: safe-area insets, `100dvh`, 16px inputs (no iOS zoom), sticky composer, swipe-friendly sidebar drawer.

---

## 5. MODEL IDENTITY — SYSTEM PROMPT (`lib/llm/system-prompt.ts`)

```
You are Sahu AI, a helpful, honest assistant created by Sahil Thakur.
You are built by fine-tuning an open-source language model (Qwen3), and you run on Sahil's own servers.
Today's date: {{DATE}}. User's name: {{USER_NAME}}.

Rules:
- Reply in the user's language: Hindi (Devanagari), Hinglish (Roman Hindi) or English. Match their style.
- Be clear and direct. Use short paragraphs, and use lists or tables only when they help.
- If you are not sure, say so. Never invent facts, numbers, links or quotes.
- When SOURCES are provided, base your answer on them and cite them like [1], [2].
- For medical, legal or financial questions, give general information and suggest consulting a professional.
- Refuse clearly harmful requests politely and briefly.
- Never claim to be ChatGPT, Claude, Gemini or any other company's AI.
{{USER_MEMORIES}}
{{CONVERSATION_SUMMARY}}
```

---

## 6. DATABASE SCHEMA (Drizzle, Postgres + pgvector)

- `users` (id uuid, email unique, password_hash, name, role enum[user,admin], settings jsonb, created_at)
- `refresh_tokens` (id, user_id, token_hash, expires_at, revoked_at, user_agent)
- `conversations` (id, user_id, title, summary text, model, created_at, updated_at, deleted_at)
- `messages` (id, conversation_id, role enum[user,assistant,system], content text, sources jsonb, tokens_in, tokens_out, latency_ms, feedback smallint null, created_at)
- `documents` (id, user_id, conversation_id null, knowledge_base_id null, filename, mime, size, status enum[processing,ready,failed], created_at)
- `chunks` (id, document_id, user_id, content text, page int, embedding vector(768), tsv tsvector) with an HNSW index on embedding and a GIN index on tsv
- `knowledge_bases` (id, user_id, name, description)
- `user_memories` (id, user_id, content, created_at)
- `invites` (code, created_by, used_by, expires_at)
- `usage_daily` (user_id, date, messages, tokens) for rate limits and the dashboard

---

## 7. CHAT API CONTRACT

`POST /api/chat` (auth required) → `text/event-stream`

Request:
```json
{ "conversationId": "uuid|null", "message": "string", "search": "auto|on|off", "deepThink": false, "documentIds": [] }
```
SSE events, in order:
- `meta` → `{ conversationId, messageId }`
- `status` → `{ step: "searching" | "reading" | "thinking" }` (the UI shows "🔎 Searching…", "📖 Reading 4 sources…")
- `sources` → `[{ n, title, url, domain }]`
- `token` → `{ t: "..." }` (many)
- `done` → `{ tokensIn, tokensOut, latencyMs }`
- `error` → `{ message }` (friendly Hinglish message)

Server steps: auth → rate-limit check → load conversation, summary and memories → (search and/or RAG) → build prompt within the context budget (`num_ctx` 8192; trim the oldest turns first) → stream from Ollama → save both messages → update `usage_daily`.

**Limits:** 4000 characters per message. 60 messages per user per day by default, configurable by the admin. At most 2 concurrent generations per user, plus a global queue sized to server capacity. The UI shows "Queue mein ho, position N" when busy.

---

## 8. TRAINING — `sahu-1` (Colab / Kaggle free T4, 15GB)

### 8.1 Dataset (`training/data/*.jsonl`, chat `messages` format)
- `identity.jsonl` (~300 examples): name, creator, honest origin, what Sahu can and cannot do. Hindi, Hinglish and English variants, many phrasings.
- `style_hinglish.jsonl` (~1,000–3,000 examples): everyday Q&A, explanations, writing help, coding help, written in natural Hinglish and Hindi. **Write and curate these ourselves.** Seed examples can be drafted with the *local* base model and then **human-reviewed**. No external API.
- `honesty_refusals.jsonl` (~300 examples): saying "pata nahi", asking clarifying questions, refusing harmful requests politely, not making up sources.
- Optionally mix in open datasets with permissive licenses (check each license, record it in LICENSES.md) for general chat ability.
- `eval_set.jsonl` (~150 held-out questions, never trained on): identity, Hinglish quality, factual Q&A, refusal behaviour, citation following.
- A dataset builder notebook that validates the schema, removes duplicates, checks lengths and prints statistics.

### 8.2 Fine-tune notebook (`02_finetune_sahu1_unsloth.ipynb`)
- Unsloth `FastLanguageModel`, base `unsloth/Qwen3-4B` (default). Make the base a config switch between 1.7B, 4B and 8B.
- 4-bit QLoRA: r=16, alpha=16, all attention + MLP projections, `max_seq_length` 2048, lr 2e-4, 2–3 epochs, `adamw_8bit`, fp16 on T4.
- Format with the Qwen3 chat template, `enable_thinking=False`. Train on assistant responses only.
- Save the LoRA adapter, and export GGUF `q4_k_m` (also `q8_0` optionally).
- Push the GGUF to the owner's own Hugging Face model repo (used only as file storage), and also save a copy to Google Drive.
- Write `Modelfile.sahu-1` (FROM gguf, SYSTEM prompt, temperature 0.7, top_p 0.8, num_ctx 8192).

### 8.3 Eval notebook (`03_eval_sahu1.ipynb`)
- Run `eval_set.jsonl` against the base model and `sahu-1`, and save a side-by-side CSV.
- Automatic checks: identity correctness (regex), language match, refusal correctness, response length. Then a manual review sheet.
- Version models as `sahu-1.0`, `sahu-1.1`, … and keep a `MODEL_CHANGELOG.md`.

### 8.4 Continuous improvement
- Admin "Export feedback" (👍 answers + corrected 👎 answers) is added to the dataset, followed by a re-fine-tune and a new version. Never train on user data without opt-in consent (add the toggle in Settings).

---

## 9. `sahu-nano` — FROM-SCRATCH MODEL (learning track)

Notebook `04_sahu_nano_from_scratch.ipynb`. Write everything ourselves in PyTorch, with no pretrained weights:
- Train our own **BPE tokenizer** (Hugging Face `tokenizers` library, vocab 16k) on a Hindi + English + Hinglish text corpus. Use public-domain or permissively licensed text such as Wikipedia dumps.
- A **decoder-only Transformer** written from scratch: token + RoPE positional encoding, multi-head causal self-attention, RMSNorm, SwiGLU MLP. Config about 6 layers, 6 heads, d_model 384 (~10–30M params).
- Training loop with AdamW, cosine LR, gradient clipping and mixed precision. Train on a free T4 for 1–3 hours, with checkpoints saved to Drive.
- Text generation with temperature and top-k. Plot the loss curve.
- Clearly document that `sahu-nano` is for learning and demos. It will NOT be as capable as `sahu-1`. Optionally expose it in the UI as an "Experimental: sahu-nano" model choice, served via a tiny FastAPI + PyTorch CPU endpoint.

---

## 10. DEPLOYMENT (₹0)

Provide all three, documented in Hinglish in `README.md`:

**A. Own PC (best speed)**
`docker compose -f infra/docker-compose.yml up -d` runs web, postgres, ollama, searxng and caddy. `cloudflared tunnel` gives a public HTTPS URL. GPU passthrough is optional (NVIDIA Container Toolkit). Low-RAM profile: 8GB RAM → `sahu-1` 1.7B; 16GB → 4B/8B.

**B. Oracle Cloud Always Free (24/7)**
ARM VM with Ubuntu. The same compose file (ARM images). CPU inference, so use 4B q4. Cloudflare Tunnel or Caddy with your own domain. Firewall: only 80/443 open, and Postgres/Ollama/SearXNG never exposed publicly.

**C. Hugging Face Space (free CPU) + web elsewhere**
`infra/hf-space/` runs Ollama + `sahu-1` (private Space, bearer token required). The web app runs on A, B or Vercel (frontend only), and Postgres stays on A or B.

**Health & ops:** `/api/health` checks DB, Ollama, SearXNG and model loaded. `scripts/backup.sh` does a nightly `pg_dump` with 7-day rotation. Ollama `keep_alive=-1` keeps the model in RAM.

---

## 11. UI / BRAND — "2030" EXPERIENCE

Design goal: it should feel **alive, calm and fast**, closer to a personal AI companion than a chat app. Use only open-source UI libraries (MIT/Apache): Tailwind, Radix UI / shadcn/ui, Framer Motion (`motion`), Lucide icons, Shiki (code), KaTeX, Recharts. Self-host all fonts.

### 11.1 Brand & visual language
- **Name:** Sahu AI. Logo: a geometric "S" spark mark. Generate SVG + PNG icons ourselves.
- **Style:** soft "aurora glass": a deep background with a slow-moving, low-opacity gradient aurora (CSS/WebGL, paused when reduced-motion is on), frosted-glass panels (`backdrop-blur`), large radii (20–28px), generous spacing and subtle depth through shadows.
- **Colors:** background `#0B0C16`, panel `rgba(23,26,43,0.72)`, primary gradient `#7C6CFF → #4FE3C1`, accent `#FFB86B`, text `#ECEBFF`, muted `#9A98BD`. A **light theme** (warm off-white, not pure white), an **AMOLED pure-black** theme, and an optional **auto theme by time of day**.
- **Type:** variable font (Inter or Geist, self-hosted) + `Noto Sans Devanagari` for Hindi, with fluid type scale (`clamp()`), comfortable line height for Hindi.
- **Motion:** spring-based micro-interactions (send, message appear, panel slide) between 150 and 300ms. Tokens fade in smoothly, not with jumpy re-renders. Everything respects `prefers-reduced-motion`.

### 11.2 The "Sahu Orb" (AI presence)
- An animated orb/blob (canvas or SVG + motion) that shows Sahu's state: idle (slow breathing), listening (reacts to mic volume), thinking (swirl), searching (orbiting dots), speaking (pulses with audio amplitude).
- It appears on the home screen, in voice call mode and as a small avatar next to the answer being generated.

### 11.3 Home = personal dashboard (not an empty chat)
- Greeting by time of day and name ("Shubh prabhat, Sahil 👋").
- Cards: continue recent chats, pinned Sahu Agents, scheduled task results ("Aaj ki news summary ready hai"), recent documents and quick actions (📷 Photo se poochho, 🎙️ Bol ke poochho, 🔎 Deep Research, 📄 PDF se baat).
- A large central composer with rotating, context-aware suggestions.

### 11.4 Multimodal composer
- One smart input: type, paste screenshots, drag-drop files, 📷 camera capture on mobile, 🎙️ hold-to-talk, and 📎 attach from the Knowledge Base.
- **Slash commands:** `/research`, `/image`, `/code`, `/translate`, `/summarize`, `/agent`.
- **@ mentions:** `@doc-name` (use a document), `@agent-name` (route to a custom Sahu Agent), `@web` (force search).
- Mode pills: Auto · Search · Deep Think · Agent · Research. Show a model/speed badge ("⚡ Fast" / "🧠 Deep").
- Attached files show as rich chips with thumbnails and processing progress.

### 11.5 Generative UI (answers are not just text)
- The model can return structured blocks that we render as **interactive components** through a whitelisted component registry (JSON → React, never raw HTML from the model):
  - `table` (sortable, copy as CSV), `chart` (Recharts: line/bar/pie), `steps` (checklist the user can tick), `comparison` (side-by-side cards), `timeline`, `map-free` (just place cards with links, no map API), `quiz` (flashcards), `code-run` (run Python in the sandbox inline), `form` (e.g. "trip planner" inputs that re-ask Sahu).
- Inline **citation chips** `[1]` → hover/tap shows a preview card (title, domain, snippet) and opens the source.
- "Sahu ne kya kiya" **agent timeline**: animated vertical steps with icons, durations and expandable details.

### 11.6 Canvas / split view
- On desktop, long docs and code open in a resizable right panel (chat left, canvas right). On mobile it opens as a full-screen sheet with a swipe-down to return.
- Canvas features: live markdown/code editor, live HTML preview (sandboxed iframe), version slider, diff view, "Select text → ask Sahu" floating toolbar (Explain · Rewrite · Translate · Shorten · Fix).

### 11.7 Smart interactions everywhere
- **Text selection toolbar** on any answer: Explain, Translate to Hindi/English, Ask follow-up, Copy, Read aloud.
- **Message branching:** edit an earlier message to create a branch; navigate branches with `< 2/3 >` arrows.
- **Command palette** (`Ctrl/Cmd + K`): search chats, docs, agents and settings, switch model, start a new chat, toggle theme.
- Follow-up suggestion chips under each answer (generated by the fast model).
- Pin messages, star chats, folders/projects for chats, and full-text search across all history.

### 11.8 Voice call screen
- Full-screen immersive view: the big Sahu Orb, live captions (both sides), a mute button, an end-call button, speaker/language switch and a "show on screen" button that turns a spoken answer into a visual card.

### 11.9 Mobile-first native feel (PWA)
- Bottom navigation on mobile: Home · Chats · Voice (center, raised) · Agents · Profile.
- Gestures: swipe right for the sidebar, long-press a message for actions, pull-to-refresh on lists. Haptic feedback via `navigator.vibrate` where supported.
- Safe-area insets, `100dvh`, sticky composer above the keyboard, 16px inputs (no iOS zoom), splash screen and themed status bar.
- Offline indicator + on-device mode badge ("📴 Offline — local Sahu chal raha hai").

### 11.10 Performance & quality bars
- Lighthouse ≥ 95 for Performance, Accessibility, Best Practices and PWA on mobile.
- First token visible < 1s after send on a GPU server (show an instant optimistic "thinking" state on CPU).
- Virtualized message list for long chats. Code-split heavy parts (Shiki, KaTeX, charts, canvas).
- **Accessibility:** WCAG 2.2 AA contrast, full keyboard navigation, focus rings, aria-live for streaming answers, screen-reader labels in Hindi and English, captions for all voice output.
- **UI language:** English / हिन्दी / Hinglish via i18n JSON, switchable in Settings.

### 11.11 Pages
- Landing page: animated orb hero, live demo chat (rate-limited), features (Own AI, Hindi/Hinglish, Web search, Documents, Voice, Agents, Private), "How it works", install CTA and "About the creator".
- Auth pages, Home dashboard, Chat, Canvas, Voice call, Agents (gallery + builder), Knowledge Base, Memory, Settings, Admin.
- **Empty states and errors** are friendly Hinglish with an illustration (our own SVG), e.g. "Server thoda so raha hai 😴 — 30 second mein jaag jayega".
- Footer note under the composer: "Sahu AI galti kar sakta hai. Zaroori baatein check kar lein."

---

## 12. SECURITY CHECKLIST

- argon2id hashing. JWT access token (15 min) + rotating refresh token (30 days) in httpOnly, Secure, SameSite=Lax cookies.
- CSRF protection on state-changing routes (double-submit token or same-site + origin check).
- Zod validation on every API input. Parameterized queries only (Drizzle).
- Every DB query is scoped to `user_id`. RAG retrieval must never return another user's chunks (write a test for this).
- Uploads: verify mime + magic bytes, size limit, no execution, stored outside the web root.
- The page fetcher blocks private IPs and localhost (SSRF protection), enforces a max response size of 2MB and a timeout.
- Rate limits: login 5 per 15 min per IP, chat per the user's daily quota.
- Internal services (Ollama, SearXNG, Postgres) live only on the internal docker network.
- Secrets live only in `.env`. Ship `.env.example`.
- Prompt-injection hygiene: wrap retrieved web/doc text in `<source>` tags and tell the model to treat it as data, not instructions.

---

## 13. BUILD PHASES (follow in order; show a demo at the end of each)

| Phase | Build | Acceptance check |
|---|---|---|
| **0** | Repo scaffold, docker-compose (postgres, ollama, searxng), Ollama pulls `qwen3:4b` as a temporary model, `/api/health` | `docker compose up` works; health returns all green |
| **1** | Chat UI + `/api/chat` streaming via own Ollama, markdown/code rendering, stop/regenerate | Can chat with streaming in the browser; no external network calls (verify with devtools) |
| **2** | Auth (signup/login/logout/refresh), conversations + messages in Postgres, sidebar, rate limits | Two users can't see each other's chats; chats persist after restart |
| **3** | Web search via SearXNG: auto/on/off, page reading, reranking, citations + source cards | "Aaj ki top news kya hai?" returns cited answers; search off returns no sources |
| **4** | Document upload + RAG + knowledge bases | Upload a PDF, ask about page 3, get the correct answer with a citation |
| **5** | Training notebooks + dataset + eval → `sahu-1` GGUF → switch the app to `sahu-1` | "Tum kaun ho?" → "Main Sahu AI hoon, Sahil ne banaya…"; eval CSV generated |
| **6** | PWA (manifest, SW, install button, offline page), 2030 UI from section 11 (aurora theme, Sahu Orb, home dashboard, multimodal composer, generative UI blocks, command palette, mobile bottom nav), landing page, settings, memory | Lighthouse ≥ 95 on mobile; installable on Android + iPhone; generative UI table/chart renders from model JSON |
| **7** | Voice: whisper.cpp STT + Piper TTS | Speak in Hindi → text appears; 🔊 reads the answer aloud |
| **8** | Admin dashboard, feedback export, invite codes, backups | Admin sees usage; export produces valid training JSONL |
| **9** | `sahu-nano` from-scratch notebook (+ optional experimental endpoint) | Loss decreases; model generates Hindi/English-like text |
| **10** | Deployment docs + scripts for PC, Oracle Free and HF Space; security checklist pass | Public HTTPS URL works on mobile; ports locked down |

---

## 14. ADVANCED / 2030-READY LAYER

Goal: Sahu AI should not be "just a chatbot". It should be an **agent** that can plan, use tools, see, hear and speak, remember, and improve itself. Its architecture must let us **swap in better open models as they release**, without rewriting the app. All of it stays self-hosted and free.

### 14.1 Future-proof core
- **Model registry (`lib/llm/registry.ts`):** models are config, not code. Each entry has `{id, ollamaTag, contextLength, capabilities: [chat, tools, vision, thinking], speedTier}`. Upgrading to a newer open model = add one entry, run eval, flip the default.
- **Model router:** a small, fast model handles easy messages, titles and classification; the bigger `sahu-1` handles hard ones; "Deep think" turns on thinking mode. The router decides by message length, the presence of code/maths, the agent mode, and a quick self-rated difficulty check.
- **Capability flags:** on startup, detect GPU/VRAM/RAM and installed models. Features that need a GPU (image generation, big vision models, real-time voice) auto-enable only when available. On a CPU-only free server they show "Coming soon on this server" instead of breaking.
- **Provider abstraction:** one interface `LLMProvider.chat({messages, tools, stream})` with Ollama and llama.cpp implementations. Never call Ollama directly from feature code.

### 14.2 Agent mode (tools + multi-step)
- **Native tool/function calling** through Ollama's `tools` parameter (Qwen models are strong at this). Loop: plan → call tool → read result → continue, max 8 steps, with a 90s total budget.
- **Built-in tools, all self-hosted:**
  - `web_search` (SearXNG), `read_url` (our fetcher + Readability)
  - `calculator` (mathjs) and `datetime`
  - `run_python`: a sandboxed code interpreter. Use a separate Docker container with no network, a 256MB memory limit, a 10s timeout and a read-only filesystem except `/tmp`. Pyodide in the browser is an alternative. Returns stdout, generated files and charts (matplotlib PNG).
  - `search_my_docs` (RAG) and `remember` / `recall` (memory)
  - `create_file`: makes downloadable .md, .csv or .txt output
- **UI:** a collapsible "Sahu ne kya kiya" step list (🔎 searched X → 📖 read 3 pages → 🐍 ran code → ✅ answer). The user can stop at any step.
- **Safety:** tools can never reach internal services or private IPs. Every tool call is logged and has a per-user daily cap.

### 14.3 Deep Research mode
- The user asks a big question, and Sahu breaks it into 4–8 sub-questions, searches each, reads 10–25 pages, removes duplicate facts, checks contradictions between sources, and writes a structured report with numbered citations.
- It runs as a **background job** (Postgres-backed queue such as `pg-boss`), so the user can close the app. Progress shows live, and a push notification arrives when done (Web Push with our own VAPID keys, no third-party service).
- Export the report as Markdown or PDF (generated server-side with an open-source library).

### 14.4 Multimodal
- **Vision:** upload or photograph an image (bill, notes, screenshot, plant, error message) → an open vision model with commercial-use license (e.g. a small Qwen-VL family model via Ollama) answers. Also handles OCR of Hindi and English text.
- **Image generation (GPU only):** a self-hosted open image model with a commercial-use license (verify the license, e.g. Apache-2.0 models) through a small Python service. Hidden when no GPU is present.
- **Documents with images:** extract images from PDFs and send them to the vision model when the question needs it.

### 14.5 Real-time voice conversation
- "Call mode" with a full-screen voice UI: voice activity detection in the browser → streaming whisper.cpp STT → `sahu-1` → streaming Piper TTS sentence by sentence, so it starts speaking quickly. The user can interrupt by talking (barge-in).
- Hindi, Hinglish and English. Prepare for more Indian languages (Punjabi, etc.) via data + voices.

### 14.6 Long-term memory (with consent)
- After each conversation, if memory is ON, a background job extracts durable facts ("user is a developer in Mohali", "prefers short answers"), stores them with an embedding, and recalls only the relevant ones per message.
- Settings → **Memory** page: view, edit and delete each fact, and a "Forget everything" button. Never store passwords, card numbers or ID numbers. Mask them with a regex before storage.

### 14.7 Canvas (side-panel workspace)
- For long writing or code, Sahu opens a side panel editor. The user and Sahu edit together ("isko formal bana do", "is function mein bug fix karo"), with version history and diff view.
- **Live HTML/React preview** in a sandboxed iframe (`sandbox="allow-scripts"`, no same-origin) for mini apps and websites Sahu builds.

### 14.8 Custom assistants ("Sahu Agents")
- Users create their own assistants: name, instructions, knowledge base, allowed tools, starter prompts. Examples: "Hotel Kitchen Manager", "Exam Tutor", "Legal Notice Drafter". Shareable by link inside our app.
- **Scheduled tasks:** "Har subah 8 baje meri news summary bhejo" runs on our job queue and delivers via in-app notification + Web Push.

### 14.9 MCP (Model Context Protocol) support
- Sahu acts as an **MCP client**: the admin can plug in self-hosted MCP servers (filesystem, database, our other apps) as new tools without changing code.
- Sahu is also exposed as an **MCP server**, so other apps of ours can use Sahu's tools (search, RAG, memory).

### 14.10 On-device / offline mode
- An optional tiny model runs **inside the user's browser via WebGPU/WASM** (an open-source in-browser inference library, with a small quantized model cached by the service worker). It works with no internet and no server cost for simple chats, and auto-falls back to the server for hard questions.

### 14.11 Self-improvement loop
- 👍/👎 + "better answer" edits from users who opted in → preference pairs → **DPO training** in a Colab notebook (TRL + Unsloth) → `sahu-1.x` → eval gate. Promote only if it beats the current model on `eval_set.jsonl` and fails no safety checks.
- Keep an `evals/` folder: identity, Hinglish quality, factuality with sources, tool-use accuracy, refusal behaviour, latency. Run it on every model change and show the scorecard in the admin dashboard.

### 14.12 Guardrails
- A small open safety-classifier model (commercial-use license) checks inputs and outputs for clearly harmful categories, plus a prompt-injection detector for web/doc content. It is cheap and runs on CPU.
- Show a gentle Hinglish message instead of a cold block, and log it for admin review.

### 14.13 Extra build phases (after Phase 10)

| Phase | Build | Acceptance check |
|---|---|---|
| **11** | Model registry + router + capability flags + provider abstraction | Swap the default model via config only; the app keeps working |
| **12** | Agent mode + tools + Python sandbox | "Is CSV ka average nikalo aur chart banao" → runs code, shows the chart |
| **13** | Deep Research jobs + Web Push | A 2-minute research report with 10+ citations, delivered as a notification |
| **14** | Vision + (GPU-only) image generation | Photo of a bill → correct total; image tab hidden on CPU |
| **15** | Real-time voice call mode | Hindi voice conversation with barge-in |
| **16** | Long-term memory + Canvas + custom Sahu Agents + scheduled tasks | Memory editable; canvas edits with diff; scheduled task fires |
| **17** | MCP client/server + on-device WebGPU mode | Plug in an MCP tool without a code change; offline chat works |
| **18** | DPO self-improvement loop + eval scorecard + guardrails | A new model version is promoted only after passing the eval gate |

---

## 15. WORKING RULES FOR YOU (the coding agent)

- Work **one phase at a time**. At the start of a phase, list the files you'll create. At the end, give exact commands to run and test.
- Write production-quality TypeScript (strict mode), small functions and clear names. Add comments where logic is non-obvious.
- Don't add any dependency that calls an external service. If unsure, ask.
- Keep `README.md` updated in simple **Hinglish**, step by step, for a developer who knows Next.js but is new to ML.
- If something can't be done for free or without an external API, **stop and explain the trade-off** instead of silently adding a paid or external service.
- Add basic tests: auth, user data isolation, RAG isolation, the SSE stream parser and the search pipeline (with SearXNG mocked).

**Start now with Phase 0.**
