# 🧠 Sahu AI

**Your own AI — in English, Hindi and Hinglish.**
100% self-hosted: no OpenAI/Gemini/Claude API, no Google search API, no paid services.
Everything runs on your own server: Ollama (LLM), SearXNG (search), Postgres + pgvector (data).

Built by **Sahil Thakur** by fine-tuning open-source models.

> **Status:** Phase 0 ✅ (scaffold + `/api/health`) · Phase 1 ✅ (streaming chat) · Phase 2 🧪 (login + saved chats) · Phase 3 🧪 (web search + citations) · Phase 4 🧪 (documents + RAG) · Phase 5 🧪 (`sahu-1` training kit: dataset, Colab notebooks, eval; the model itself still has to be trained) · Phase 6 🧪 (PWA, new UI, memory, settings). Code and tests are ready; live acceptance checks are still pending. Full plan: [Sahu_AI_Build_Prompt.md](Sahu_AI_Build_Prompt.md)

---

## 1. Prerequisites

| What | Version | Why |
|---|---|---|
| Docker Desktop (Windows/Mac) or Docker Engine (Linux) | Compose v2+ | Full stack |
| Node.js | 22+ (24 recommended) | Local dev |
| pnpm | 12 (`npm i -g pnpm`) | Monorepo |
| RAM | 8 GB minimum, 16 GB recommended | The model stays in RAM |
| Disk | ~10 GB free | Docker images + model (~3 GB) |

**Which model?** (`OLLAMA_CHAT_MODEL` in `.env`)

| RAM | Model | Command |
|---|---|---|
| 8 GB | `qwen3:1.7b` | Use the cpu-lite profile (below) |
| 16 GB | `qwen3:4b` ✅ default | — |
| 16 GB + a good GPU / 32 GB | `qwen3:8b` | Change it in `.env` |

---

## 2. Quick start — no Docker (one click)

You need [Node.js 22+](https://nodejs.org), pnpm (`corepack enable pnpm`) and [Ollama](https://ollama.com/download).

```powershell
ollama pull qwen3:4b
ollama pull nomic-embed-text
pnpm install
pnpm local          # or double-click start-sahu.cmd on Windows
```

`pnpm local` (`infra/scripts/start-local.mjs`) does everything else:

- creates `.env` on the first run, with the **embedded database** (`DATABASE_URL=pglite:./data/pgdata`) and a fresh `AUTH_SECRET`
- builds a production copy into `apps/web/.next-local` (1–3 minutes, again only after the code changes)
- starts it on **http://localhost:3000**, opens the browser and prints the address for your phone (same Wi-Fi)
- if Sahu AI is already running it just opens the browser, so a second copy never fights over the database

**Public link for free:** double-click `share-sahu.cmd` (or `pnpm local -- --public`). It starts the app and a
free [Cloudflare quick tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/do-more-with-tunnels/trycloudflare/)
and prints an `https://….trycloudflare.com` link that works on any phone or PC, anywhere. No Cloudflare account and no
router setup. Notes: this PC must stay on with the window open; the link changes on every start (for a fixed address,
use a named tunnel with your own domain); set `TRUSTED_IP_HEADER=cf-connecting-ip` in `.env` so rate limits see each
visitor's real IP. Anyone with the link can sign up — set Sign-ups to "invite" or "closed" in `/admin` if you want to limit that.

**Permanent address with Vercel (free):** the tunnel link changes on every start, so a tiny Vercel project can sit in front
of it: `https://sahu-ai.vercel.app` → the current link → this PC. Once: `npm i -g vercel`, `vercel login`, then
`node infra/scripts/vercel-proxy.mjs setup <project-name>`. After that `share-sahu.cmd` re-points it on every start (the
address is also in `.vercel-proxy/address.txt`). Only one routing rule is deployed, none of the app; the PC must still be
on, and everything people type passes through Vercel and Cloudflare (encrypted on the way, but both could read it). The rule adds a
secret so the app can trust the visitor IP Vercel reports for its login limits. Checked 2026-12-17: sign-up, login,
answers streaming for 190 s.

> **Why not run it all on Vercel?** Vercel runs short-lived functions: it can't keep the AI model (Ollama, ~4 GB RAM) running, its
> disk doesn't keep the embedded database or uploads, and a CPU answer (1–4 min) is close to its time limit. Hosting the
> web part there would need a hosted Postgres and a third-party AI API, which breaks the "self-hosted" rule.

**Open the app → Create account.** The first account becomes the **admin**. For web search without Docker, set
`SEARCH_PROVIDER=duckduckgo` in `.env` (see 5.2). Stop the app with Ctrl+C in its window.

> Production mode serves every page instantly. `pnpm dev` (section 3) compiles each page on its first visit, which
> can take 30–60 seconds on a slow PC. Use it only when you are changing the code.

---

## 2b. Full stack in Docker

```bash
# 1) create the env file
cp .env.example .env
# 2) open .env and change POSTGRES_PASSWORD, SEARXNG_SECRET and AUTH_SECRET:
openssl rand -hex 24     # for POSTGRES_PASSWORD / SEARXNG_SECRET (hex only)
openssl rand -hex 32     # for AUTH_SECRET (signs the login tokens)
#    put the same password in DATABASE_URL too (only used for local dev)

# 3) start the stack (postgres, ollama, model download, searxng, web)
pnpm stack:up
#    = docker compose --env-file .env -f infra/docker-compose.yml up -d --build

# 4) watch the model download (5–20 min the first time, depending on your connection)
pnpm stack:logs ollama-pull
#    when you see "[ollama-init] done ✅" the model is ready

# 5) health check
pnpm health          # or open http://localhost:3000/status
```

Open **http://localhost:3000**. On **/status** every check should be 🟢.

> ⚠️ The compose file lives in `infra/`, so `.env` is always passed with `--env-file .env`.
> The `pnpm stack:*` scripts do this for you. If you run `docker compose` directly, run it from the repo root with `--env-file .env`.

**Stop:** `pnpm stack:down` (data volumes are kept).
**Wipe everything and start fresh:** `docker compose --env-file .env -f infra/docker-compose.yml down -v` ⚠️ (deletes the database and downloaded models).

---

## 3. Local development (hot reload)

Services in Docker, the Next.js app directly on your machine:

```bash
pnpm install
pnpm --filter @sahu/web telemetry:off   # turn off Next.js anonymous telemetry (once)
pnpm stack:dev    # postgres(5433) + ollama(11434) + searxng(8888), on 127.0.0.1 only
pnpm dev          # http://localhost:3000
```

In dev, ports bind to `127.0.0.1`, so nothing is reachable from your LAN.
Postgres runs on **5433** (not 5432) so it doesn't clash with a Postgres already installed on your machine.

### Without Docker (native Windows/Mac/Linux)

Docker isn't required. Every service can run natively; the app only reads URLs from `.env`.
On Windows, native Ollama uses an NVIDIA GPU directly, so it is also faster than Docker.

**Easiest database: the embedded mode.** `DATABASE_URL=pglite:./data/pgdata` runs a real Postgres **with pgvector**
(PGlite, compiled to WebAssembly) *inside* the app and stores it in `apps/web/data/pgdata`. Nothing to install, no
Postgres server, no Docker. Good for one machine and a handful of users; only one app process can open the folder at a
time (a lock file enforces this). Back it up from `/admin` → **Download a database backup** (a consistent snapshot
while the app runs). For a public deployment, use a real Postgres URL instead.

```powershell
# 1) install Ollama (https://ollama.com/download), start the app, then:
ollama pull qwen3:4b
ollama pull nomic-embed-text

# 2) in .env (cp .env.example .env):
#    OLLAMA_URL=http://localhost:11434
#    DATABASE_URL=pglite:./data/pgdata                               <- embedded Postgres + pgvector, nothing to install
#    (or a Postgres server: postgres://<user>:<password>@localhost:5432/sahu — it needs pgvector for documents)
#    AUTH_SECRET=<openssl rand -hex 32>                              <- required from Phase 2
#    SEARCH_PROVIDER=duckduckgo   <- web search without Docker (or SEARXNG_URL=… for SearXNG)

# 3) run the app
pnpm install
pnpm dev                    # http://localhost:3000
```

Services left empty show as ⚪ **skip** in the health check, not 🔴 fail. The overall status stays green.

| Service | Native setup | Needed for |
|---|---|---|
| Ollama | Official installer | Now (Phase 0/1) |
| Postgres + pgvector | **Nothing:** use `DATABASE_URL=pglite:./data/pgdata`. Or a PostgreSQL 16 server; on Windows its pgvector is compiled with Visual Studio C++ Build Tools ([pgvector Windows guide](https://github.com/pgvector/pgvector#windows)) | Phase 2 (database), Phase 4 (pgvector) |
| Web search | **Nothing:** set `SEARCH_PROVIDER=duckduckgo`. Or SearXNG, which isn't officially supported on Windows: run it in WSL (Ubuntu), or in Docker just for this | Phase 3 |

> Deployment (Oracle Free VM / HF Space, Phase 10) uses Docker. The native setup is for development only.

### Useful commands

| Command | What it does |
|---|---|
| `pnpm test` | Unit tests (Vitest) |
| `pnpm typecheck` | TypeScript check |
| `pnpm build` | Production build |
| `pnpm stack:ps` | Container status |
| `pnpm stack:logs <service>` | Logs (e.g. `ollama`, `web`, `searxng`) |
| `bash infra/scripts/pull-model.sh qwen3:8b` | Download an extra model |
| `DEEP=1 pnpm health` | Health check + a real SearXNG JSON search |
| `pnpm --filter @sahu/web test lib/rag` | Documents + RAG tests (PDF/DOCX parsing, user isolation, page-3 check) |
| `pnpm --filter @sahu/web db:generate` | Generate a new SQL migration after editing `lib/db/schema.ts` (`apps/web/drizzle/`) |
| `pnpm --filter @sahu/web db:migrate` | Run migrations manually (normally they run on app start) |
| `pnpm --filter @sahu/web db:studio` | Browse the database (Drizzle Studio, localhost) |
| `pnpm --filter @sahu/web icons` | Regenerate the app icons from `scripts/generate-icons.mjs` |
| `bash infra/scripts/backup.sh` | Database backup into `backups/` (keeps 7 days) |
| `pnpm training:data` | Build + validate the sahu-1 dataset (`training/data/`) |
| `pnpm training:draft -- --count 50` / `pnpm training:review` | Draft Hinglish style examples with the local model + review them |
| `pnpm training:import -- --gguf <file>` | GGUF from Colab → `sahu-1` in Ollama |
| `pnpm training:eval` | Held-out eval: `qwen3:4b` vs `sahu-1` (CSV) |

---

## 4. Health endpoint

`GET /api/health` checks every dependency:

| Check | Green when | Red/yellow means |
|---|---|---|
| `database` | Postgres connects + pgvector is installed | Database down, or pgvector missing |
| `ollama` | Ollama answers `/api/version` | Ollama is down |
| `chat_model` | `qwen3:4b` is downloaded | Still downloading |
| `embed_model` | `nomic-embed-text` is downloaded | Still downloading |
| `chat_model_loaded` | The model is in RAM | 🟡 warning only — the first message will be slow |
| `searxng` | `/healthz` OK | SearXNG is down |
| `searxng_json_search` (`?deep=1`) | A real search returns JSON results | JSON format disabled, or engines are blocking us |

- Any 🔴 → HTTP **503** + `"status":"down"`
- Only 🟡 → HTTP 200 + `"status":"degraded"`
- All 🟢 → HTTP 200 + `"status":"ok"`
- ⚪ `skip` → the service isn't configured in `.env` (e.g. `SEARXNG_URL=` is empty). It doesn't affect the status
- `?live=1` → liveness only ("is the web app up?"), used by the Docker healthcheck

The live status page is at **/status**.

---

## 5. Chat (Phase 1)

Open **http://localhost:3000/chat** and ask anything.

- Answers stream token by token (SSE). ⏹ Stop, 🔁 Regenerate, ✏️ edit the last message and resend, 📋 Copy (whole message or just a code block)
- Markdown: tables, lists, code (Shiki highlighting) and math (KaTeX)
- **🧠 Deep think:** Qwen3's thinking mode. Better answers to hard questions, but slower. The model's reasoning (`<think>`) is never shown
- When the server is busy you see "You're in the queue, position N" (`LLM_MAX_CONCURRENT`)
- Images mentioned by the model are **not** auto-loaded; only a link is shown (so no request goes to a third-party server)
- Sahu replies in the language you write in (English, Hindi or Hinglish)

From Phase 2 on, chat requires a login and every chat is saved in the database (section 5.1).

**API test (curl):** log in and save the cookie first, then chat:
```bash
curl -c /tmp/sahu.txt -X POST http://localhost:3000/api/auth/login \
  -H "content-type: application/json" -d '{"email":"you@example.com","password":"your-password"}'
curl -N -b /tmp/sahu.txt -X POST http://localhost:3000/api/chat \
  -H "content-type: application/json" -d '{"message":"Who are you?"}'
```
Events arrive in order: `meta` → `status` → `token`… → `done` → (on the first message) `title`. If something goes wrong you get an `error` event with a friendly message.

**Code map:**
| File | What it does |
|---|---|
| `app/api/chat/route.ts` | Auth → per-user limit → daily quota → load/save conversation → memories → SSE response |
| `lib/chat/run-chat.ts` | Queue → prompt → model stream → SSE events → save hooks → auto title |
| `lib/chat/title.ts` | Short title after the first answer (fallback: start of the first message) |
| `lib/llm/ollama.ts` | Ollama provider (`/api/chat`, NDJSON) |
| `lib/llm/system-prompt.ts` | Sahu's identity (build prompt §5). Doesn't claim fine-tuning until `sahu-1` exists |
| `lib/llm/context.ts` | 8192-token context budget. Oldest turns are dropped first |
| `lib/llm/think-filter.ts` | Removes `<think>…</think>`, even when a tag is split across chunks |
| `lib/llm/queue.ts` | Global FIFO queue + positions |
| `components/chat/*` | UI |

### 5.1 Login + saved chats (Phase 2)

**One-time setup:** set `DATABASE_URL` and `AUTH_SECRET` (`openssl rand -hex 32`) in `.env`, then restart the app.
The database tables are created automatically on start (migrations in `apps/web/drizzle/`). The terminal shows `[db] migrations up to date ✅`.

1. Create an account at **http://localhost:3000/signup**. **The first account always becomes the admin** (even when sign-ups are closed), so create it yourself.
2. Chat at `/chat`. Every chat is saved in the left sidebar: ✏️ rename, 🗑️ delete, 🔎 search (titles and message text).
3. Rate answers with 👍/👎. This is saved for future fine-tuning (admin → Feedback → Export, only for users who opted in).
4. On mobile, the ☰ button opens the sidebar.

| Feature | How it works |
|---|---|
| Passwords | **argon2id** hash. The real password is never stored |
| Sessions | 15-minute access token (JWT) + 30-day refresh token, both in **httpOnly** cookies. The refresh token rotates on every use; only its sha256 hash is stored |
| Stolen token | If an old (already rotated) refresh token is used again, **all** of that user's sessions are logged out |
| Login rate limit | 5 failed attempts / 15 min per IP, and 10 / 15 min per email |
| Chat limits | 60 messages / user / day (`CHAT_DAILY_LIMIT`, admins are exempt), at most 2 answers at once per user |
| Data isolation | Every database query is scoped to `user_id`. Guessing another user's chat ID returns nothing (404) |
| Sign-ups | Open / invite only / closed, switchable in `/admin` (default from `SIGNUP_MODE`). Invite codes are created in `/admin` → Invites |
| Forgot password | The admin resets it in `/admin` → Users (no email API is allowed); the user gets a one-time temporary password |

**Phase 2 acceptance check (manual):**
1. Create two accounts in two different browsers (or one normal + one incognito window) and chat in both.
2. Copy user A's chat URL (`/chat/<id>`) and open it in user B's browser → you should see **"Chat not found"**.
3. Restart the server (`Ctrl+C` → `pnpm dev`, or `pnpm stack:down && pnpm stack:up`) → after logging in, the old chats are still there.

The automated tests (`pnpm test`) check the same thing against a real Postgres (PGlite: Postgres compiled to WASM, no Docker needed): `lib/conversations/repo.test.ts`, `lib/auth/auth.test.ts`.

| File | What it does |
|---|---|
| `lib/db/schema.ts` | Tables: users, refresh_tokens, conversations, messages, invites, usage_daily, user_memories, documents, chunks, knowledge_bases, app_settings |
| `instrumentation.ts` | Runs migrations on app start |
| `lib/auth/*` | Hashing, JWT, cookies, signup/login/refresh/logout |
| `lib/conversations/repo.ts` | All chat queries (each one user-scoped) + daily quota |
| `lib/ratelimit.ts` | Login limiter + per-user concurrency (in process memory) |
| `app/api/auth/*`, `app/api/conversations/*`, `app/api/messages/[id]/feedback` | APIs |
| `app/chat/[[...id]]/page.tsx`, `components/chat/sidebar.tsx` | Chat page + sidebar |

### 5.2 Web search + citations (Phase 3)

Search backend (`SEARCH_PROVIDER` in `.env`):

| `SEARCH_PROVIDER` | Backend | Needs |
|---|---|---|
| `auto` (default) | Our own **SearXNG** when `SEARXNG_URL` is set, otherwise search is off | Docker, WSL or Python for SearXNG |
| `duckduckgo` | **DuckDuckGo**'s plain-HTML results page | Nothing: no Docker, no API key |
| `off` | No web search | — |

No Google/Bing/Tavily API is used. **Privacy with DuckDuckGo:** only the search query (e.g. "petrol price Delhi today")
is sent to duckduckgo.com, never chats, names or documents; the pages themselves are then read by our own server, as
with SearXNG. DuckDuckGo has no official free search API, so this reads its HTML page: if DuckDuckGo changes that page
or rate-limits the server, searches fail softly (Sahu answers without sources and says so). SearXNG stays the
recommended option for a public server.

When search is configured, the composer shows a **🌐 Search** button (click to cycle):

| Mode | What happens |
|---|---|
| **Auto** (default) | Sahu first runs a tiny JSON prompt: "does this need a web search?" News, prices, scores, weather, "today/now/latest" → search. "Hi", coding, maths → answer directly (greetings and code skip the model call too) |
| **On** | Search on every message |
| **Off** | Never search, no sources |

**Pipeline:** SearXNG top 8 → open the top 4 pages in parallel (5 s timeout, respects robots.txt, own user agent `SahuAI-Bot`) → clean text with Readability → ~500-token passages → embed with `nomic-embed-text` → the 6 passages closest to the question → numbered sources `[1] [2]` for the model. `[1]` chips in the answer are clickable, with source cards underneath (favicons are fetched by our server, so the browser never calls a third-party site).

If search fails (SearXNG/DuckDuckGo down or rate-limited, 0 results), Sahu answers from the model's own knowledge and **says clearly** that the web search didn't work.

**Security:**
- The page fetcher blocks private IPs, `localhost`, Docker service names (`ollama`, `postgres`), cloud metadata (`169.254.169.254`) and ports other than 80/443. The IP is re-checked after DNS resolution (DNS rebinding protection). Max 2 MB, max 3 redirects
- Web text is given to the model inside `<source>` tags marked as untrusted data. Fake `</source>` tags inside a page are neutralised (prompt injection)
- Favicons are served only for real image bytes (ICO/PNG/GIF/JPEG/WebP), never SVG

**Phase 3 acceptance check (manual):** start SearXNG (`pnpm stack:dev` or WSL), set `SEARXNG_URL=http://localhost:8888` in `.env`, restart.
1. Search **Auto**: "What's the top news today?" → "🔎 Searching…" → "📖 Reading 4 sources…" → an answer with `[1]`, `[2]` + source cards
2. Search **Off**, same question → no sources, and Sahu says its information may be out of date
3. `DEEP=1 pnpm health` → `searxng_json_search` should be 🟢 (with DuckDuckGo: `/api/health?deep=1` → `duckduckgo_search` 🟢)

| File | What it does |
|---|---|
| `lib/search/pipeline.ts` | Search → read → passages → rerank → numbered sources |
| `lib/search/classify.ts` | Auto mode's "needs a search?" decision |
| `lib/search/safe-fetch.ts`, `net.ts` | SSRF-safe page fetcher |
| `lib/search/robots.ts`, `extract.ts`, `passages.ts`, `rerank.ts`, `searxng.ts` | Pipeline pieces |
| `lib/search/duckduckgo.ts`, `provider.ts` | No-Docker backend (DuckDuckGo HTML) + `SEARCH_PROVIDER` selection |
| `lib/llm/embeddings.ts` | Ollama embeddings (Phase 4 documents use these too) |
| `app/api/favicon/route.ts` | Favicons for source cards |
| `components/chat/sources.tsx`, `lib/chat/citations.ts` | Source cards + `[n]` chips |

> On CPU, answers with search take 10–25 seconds longer (reading pages + embeddings). A GPU or `SEARCH_PAGES=2` makes it faster.

### 5.3 Our own model: sahu-1 (Phase 5)

**To be clear:** sahu-1 = a **fine-tune of the open-source Qwen3-4B** (QLoRA, Unsloth), made by Sahil Thakur.
It is not trained from scratch. It learns Sahu AI's identity, saying "I don't know", refusals and natural Hinglish.
Training runs on a free Colab T4 / Kaggle GPU, and the model comes back into your own Ollama. **User chats are never used for training.**

Full guide: [training/README.md](training/README.md). Short version:

```bash
pnpm training:data                                  # 1) dataset (identity, honesty, style, eval) + validation
# 2) copy training/data/train.jsonl to MyDrive/sahu-ai/data/ in Google Drive
# 3) Colab: training/notebooks/02_finetune_sahu1_unsloth.ipynb → T4 GPU → Run all (~15–30 min)
pnpm training:import -- --gguf "D:/models/sahu-1-q4_k_m.gguf"   # 4) import into Ollama + smoke test
pnpm training:eval                                  # 5) base vs sahu-1
# 6) if it looks good, in .env: OLLAMA_CHAT_MODEL=sahu-1  → restart the app
```

The app recognises fine-tuned models by name (`sahu-*`) and then says "built by fine-tuning" in the system prompt;
on `qwen3:4b` it says the fine-tune is still in progress. Docker's `ollama-pull` doesn't pull `sahu-*` models (they aren't on the registry).

**Phase 5 acceptance check:**
1. `pnpm training:data` → `✅ Data looks good — ready for training.`
2. The Colab notebook builds a GGUF without errors; in its quick test, "Who are you?" → Sahu AI / Sahil Thakur
3. `pnpm training:import` smoke test shows no ❌
4. `pnpm training:eval`: sahu-1 beats the base model on identity + Hinglish and is no worse on factual/refusal; identity ≥ 90% with `--system none`
5. In the app with `OLLAMA_CHAT_MODEL=sahu-1` → "Who are you?" gives the right answer, `/api/health` 🟢. Record the result in `training/MODEL_CHANGELOG.md`

### 5.4 Documents + RAG (Phase 4)

Ask questions about your own files: **PDF, DOCX, TXT, MD, CSV** (max 20 MB). Files and their text stay **only on your server** (Postgres + disk) and are never sent to an external API.

**Two ways:**
- **📎 Attach to a chat:** the composer's 📎 button, or drag-drop / paste a file onto the composer. The chip shows "Reading…" → ask once it's ready. The file is used **only in that chat**.
- **📚 Knowledge base:** sidebar → **Documents** (`/documents`) → "New knowledge base" → upload files. Then in any chat use the composer's **📚 Knowledge** button → pick KBs (max 5).

**Answers:** "📄 Reading documents…" → chips like `📄 handbook.pdf · p.3` in the answer (which file and page each point came from), with document cards underneath. Questions like "what's on page 3?", "p. 12" or "पेज 5" read that page first.

**Pipeline:** check both the file name **and** its magic bytes (fake .pdf files are rejected) → extract text (PDF: `unpdf`/pdf.js page by page · DOCX: `mammoth`, with headings · TXT/MD: UTF-8 only) → ~800-token chunks with 100 overlap, never mixing two pages → `nomic-embed-text` (768-dim) → Postgres **pgvector** (HNSW) + full-text index. Questions use **hybrid search**: vector top + keyword top, merged with RRF → the top 6 chunks go to the model inside `<source kind="document">` tags marked as untrusted data. If web search is also on, both are combined and the prompt stays within `num_ctx` (documents get at most 55%).

**Guarantees:**
- Every query is bound to `user_id`: one user can never see a single word of another user's files (tested at every layer)
- Files are stored at `UPLOAD_DIR/<userId>/<docId>`, outside the web root, permissions 600. In Docker, the `uploads` volume
- Scanned PDFs (images only) → a clear message ("probably a scanned/photo PDF"; OCR comes later). Password-protected PDF → "unlock it first". Corrupt file → rejected, the server doesn't crash
- Files are processed one at a time (so chat doesn't slow down on CPU). If the server restarts mid-way, unfinished files are queued again automatically
- Upload limits: 30 files/hour per user, `DOCS_MAX_PER_USER` (default 100) in total

**Phase 4 acceptance check (manual):** `DATABASE_URL` (with pgvector) + `AUTH_SECRET` set, `nomic-embed-text` pulled.
1. Attach a 4+ page PDF to a chat with 📎 → the chip shows "Reading…" → ready (page count shown)
2. "What's written on page 3?" → "📄 Reading documents…" → the correct page-3 answer + a `📄 file.pdf · p.3` chip
3. `/documents` → create a KB, add a DOCX → in a new chat pick that KB with 📚 → ask about the DOCX
4. Log in with a second account → the first account's files must not appear in `/documents` or in answers
5. Upload a scanned PDF / an `.exe` renamed to `.pdf` → a clear error, nothing crashes

> Automated version: `pnpm --filter @sahu/web test lib/rag` (real PDF/DOCX, PGlite + pgvector). Live check (real `nomic-embed-text` + `qwen3:4b`, CPU): a 4-page PDF was ready in ~2 s; "What's written on page 3?" → the correct refund policy, citing `[Doc: handbook.pdf, p.3]` (qwen3:4b took 3–6 min on CPU because it always reasons internally).

| File | What it does |
|---|---|
| `lib/rag/parse.ts` | Type check (magic bytes) + PDF/DOCX/TXT/MD → text |
| `lib/rag/chunk.ts` | Page-aware chunking, with headings |
| `lib/rag/ingest.ts`, `lib/rag/index.ts` | Background queue: parse → chunk → embed → save |
| `lib/rag/retrieve.ts` | Hybrid search (vector + keyword, RRF), page hints, prompt block |
| `lib/rag/repo.ts`, `storage.ts` | Database queries (user-scoped) + disk storage |
| `app/api/documents/*`, `app/api/knowledge-bases/*` | Upload / list / delete / move APIs |
| `components/chat/attachments.tsx`, `components/documents/*`, `app/documents/` | 📎 chips, 📚 picker, Documents page |

### 5.5 App, look and memory (Phase 6)

| What | Where | Notes |
|---|---|---|
| Home dashboard | `/` (logged in) | Greeting, Sahu Orb, big composer, recent chats, quick actions. Features that aren't built yet are marked "Soon" |
| Landing page | `/` (logged out) | Features, how it works, install, about the creator |
| Settings | `/settings` | Name, theme, app language, default web search, memory, training opt-in, data export (JSON), account deletion |
| Memory | Type `remember that …` (or Hindi/Hinglish `yaad rakhna ki …`) in a chat | `user_memories` table. Passwords, PINs, card/Aadhaar/phone numbers and PAN are masked before saving. Settings: on/off, delete one, "Forget everything" |
| Themes | Settings / Ctrl+K | Dark · Light · AMOLED · System · Auto (light 7am–7pm). No flash on page load |
| App language | Settings → App language | English (default) · Hinglish · हिन्दी, stored in the `sahu-lang` cookie so the server renders the right language. Translated: home, bottom nav, Ctrl+K, settings; the rest of the UI is English |
| Command palette | `Ctrl/Cmd + K` | Search chats, new chat, documents, settings, theme |
| Generative UI | A ` ```sahu-ui {json} ``` ` block in an answer | The model sends JSON and we render a whitelisted component (never raw HTML): `table` (sort + Copy CSV), `chart` (bar / line; "pie" is drawn as a segmented bar), `steps` (checklist), `comparison`, `timeline`, `quiz` (flashcards), `places` (no map API). Code: `apps/web/lib/genui/`, `components/genui/` |
| PWA | `/manifest.webmanifest`, `/sw.js` | Install button (steps on iPhone), offline page. The service worker never caches `/api/*` or pages. Only active in production builds |
| Fonts | `apps/web/public/fonts` | Inter (preloaded, with a size-matched Arial fallback so nothing jumps) + Noto Sans Devanagari (only downloaded for Hindi text). Served from our own server, no Google Fonts |
| System status | `/status` | Live health checks |

**Chart colours:** `--series-1…6` in `app/themes.css`. This is the dataviz reference palette, validated for colour-blind safety on the dark, AMOLED and light surfaces. In light mode some colours are below 3:1 contrast, so every chart always has a legend and a **Table** view. If you change the colours, re-validate them.

**Lighthouse (mobile, production build, 2026-12-12):** home 96 (median of 3), login 92–96, status 94–95, signup ~91; Accessibility, Best Practices and SEO 100 on every page; layout shift 0. What got it there: preloaded self-hosted fonts, gzip, decorative animations start only after the page has loaded (`components/theme/motion-ready.tsx`), the big landing orb is still, and the orb animates only transforms. Run it yourself: `pnpm build && pnpm start`, then `npx lighthouse http://localhost:3000 --form-factor=mobile`. Scores vary ±5 with machine load.

**Still to do:** test installing on Android + iPhone, slash commands and `@` mentions in the composer.

### 5.6 Admin dashboard (Phase 8)

Open **http://localhost:3000/admin** as an admin (the first account is the admin; admins also get an **Admin** link in the chat sidebar). Everyone else gets a plain 404, and every `/api/admin/*` route checks the role on the server.

| Tab | What you can do |
|---|---|
| **Overview** | Totals (users, chats, messages, documents), messages per day and active users per day (last 14 days), average answer time and tokens/sec over 7 days, 👍/👎 counts, database size, live system status (Ollama models, SearXNG, database) |
| **Overview → Server settings** | Sign-ups **Open / Invite only / Closed**, and messages per user per day. Saved in the `app_settings` table and applied immediately, no restart. When nothing is saved, `SIGNUP_MODE` / `CHAT_DAILY_LIMIT` from `.env` apply |
| **Overview → Models** | Main + fast model (only installed ones, active from the next message), this server's GPU/RAM/CPU and which features work here — see §5.9 |
| **Users** | Everyone with their chats, messages, last active day and training opt-in. **Make admin / remove admin** (the last admin can never be removed). **Reset password**: the server creates a random temporary password, shows it to you once, and logs the user out everywhere. There is no email API, so you hand it over yourself |
| **Feedback** | Every 👍/👎 answer with the question that was asked. **Export as training data** downloads a JSONL file in the same `{"messages":[…]}` format as `training/data/*.jsonl` |
| **Invites** | Create single-use codes (`SAHU-XXXX-XXXX`, 1–20 at a time, expiring after 1–90 days or never), copy them, delete unused ones. Used codes stay as a record of who joined with which code |

**Training export rules (build prompt §8.4):** only 👍 answers, only from users who turned on *Settings → Help improve Sahu*, never stopped answers, never 👎 (they'd need a corrected answer first). Card/Aadhaar/phone numbers, passwords, PINs and PAN are masked again on export, and each example is trimmed so it fits the notebook's 2048-token limit. Check the file before training:

```bash
cp ~/Downloads/sahu-feedback-*.jsonl training/data/feedback.jsonl
node training/scripts/validate-data.mjs     # same checks as the rest of the dataset
```

**Admin actions are logged** in the server output (`[admin] you@example.com reset the password of …`).

#### Backups

```bash
bash infra/scripts/backup.sh                       # → backups/sahu-YYYYmmdd-HHMMSS.dump
BACKUP_DIR=/mnt/backup KEEP_DAYS=14 bash infra/scripts/backup.sh
```

- Uses `pg_dump` inside the Docker `postgres` container when the stack is running, otherwise the local `pg_dump` with `DATABASE_URL` from `.env`.
- Keeps 7 days by default (`KEEP_DAYS`). Refuses to keep a suspiciously small dump, and the backup folder is readable only by you (the dumps contain everyone's chats).
- **Nightly on Linux** (`crontab -e`): `15 3 * * * cd /path/to/sahu-ai && bash infra/scripts/backup.sh >> backups/backup.log 2>&1`
- **Nightly on Windows:** Task Scheduler → run `bash.exe` with `-c "cd '/e/path/to/sahu-ai' && bash infra/scripts/backup.sh"`.
- **Restore** (stop the web app first): `pg_restore --dbname="$DATABASE_URL" --clean --if-exists backups/<file>.dump` (Docker: see the comment at the bottom of `backup.sh`).

**Phase 8 acceptance check (manual):**
1. Log in as the admin → `/admin` → Overview shows your users and today's messages
2. Log in as a normal user → `/admin` shows 404
3. Set sign-ups to **Invite only** → `/signup` asks for a code → create a code in **Invites** → sign up with it → the code shows "used by …"
4. As a user, turn on *Settings → Help improve Sahu*, chat and give 👍 → **Export as training data** → `validate-data.mjs` passes on the file
5. `bash infra/scripts/backup.sh` writes a `.dump` into `backups/`

Automated version: `pnpm --filter @sahu/web test lib/admin` (real Postgres via PGlite: settings override, overview numbers, last-admin guard, password reset, single-use invites, consent-only masked export).

| File | What it does |
|---|---|
| `lib/admin/stats.ts` | Overview numbers |
| `lib/admin/users.ts`, `invites.ts`, `settings.ts` | Roles, password reset, invite codes, runtime settings |
| `lib/admin/feedback.ts` | Feedback list + training JSONL export |
| `lib/admin/guard.ts` | `requireAdmin` (404 for non-admins) |
| `app/admin/`, `components/admin/admin-view.tsx`, `app/api/admin/*` | Page, UI, APIs |
| `infra/scripts/backup.sh` | Backups with rotation |

### 5.7 sahu-nano — a model from scratch (Phase 9)

A learning track next to the real model: a ~17M-parameter Transformer **written by hand in PyTorch** (RoPE,
causal multi-head attention, RMSNorm, SwiGLU, weight tying) with **its own 16k BPE tokenizer**, trained from random
weights on Hindi + English Wikipedia (+ our Hinglish data) for 1–3 hours on a free Colab T4. It writes
Hindi/English-*looking* text that often means nothing — that's expected; Sahu's real answers come from `sahu-1`.

```bash
# Colab: training/notebooks/04_sahu_nano_from_scratch.ipynb → T4 GPU → Run all
python training/nano/sahu_nano.py        # CPU self-test on any machine with PyTorch
python training/nano/serve.py            # optional CPU server for a trained best.pt + tokenizer.json
```

**Phase 9 acceptance check:** the notebook prints `✅ the loss decreased` (validation loss far below
ln(16000) ≈ 9.7), `loss.png` shows both curves falling, and `samples.txt` has Hindi/English-like text.
Wikipedia is **CC BY-SA** (attribution + share-alike) — see `LICENSES.md`. Guide: [training/nano/README.md](training/nano/README.md).

### 5.8 Voice: 🎤 speak + 🔊 read aloud (Phase 7)

Both run **on your own server**: speech-to-text is **whisper.cpp**, text-to-speech is **Piper**. No browser speech
API and no cloud service is used for recognition, and audio is never stored (it's processed and dropped).
Both features are **off until their URL is set**: with `WHISPER_URL` empty there is no 🎤 button, with `PIPER_URL`
empty there is no 🔊 button.

- **🎤 Mic** (composer): click → speak (timer shown, auto-stop at 2 min) → click again → "Transcribing…" → the text is
  added to the composer so you can fix it before sending. The browser records, converts to 16 kHz mono WAV itself
  (no ffmpeg on the server) and sends it to `/api/voice/stt`. Language: auto-detect, or Hindi when the app language
  is हिन्दी. If whisper hears Hindi as Urdu it retries as Hindi, so you get Devanagari, not Urdu script.
- **🔊 Read aloud** (under each answer): the answer is cleaned for speech (no code blocks, links, URLs, citation chips,
  tables or emoji), split by script (Devanagari → Hindi voice, Latin → English voice), synthesised by Piper and played.
  One answer plays at a time; the last 8 clips are cached in the tab.

**Turn it on — Docker:**
```bash
# in .env
WHISPER_URL=http://whisper:8080
PIPER_URL=http://piper:5002
WHISPER_MODEL=small          # base (fast, weaker Hindi) | small | medium | large-v3-turbo-q5_0
docker compose --env-file .env -f infra/docker-compose.yml --profile voice up -d --build
```
The first start downloads the whisper model into the `whisper-models` volume (small ≈ 490 MB, sha256-checked).
The Piper image bakes in the voices listed in `PIPER_VOICES` (default: public-domain `en_US-ljspeech-medium`).
Both containers run with all capabilities dropped and only on the internal network.

**Turn it on — native (no Docker):**
```bash
# whisper.cpp: download a release (or build it), then a model from huggingface.co/ggerganov/whisper.cpp
whisper-server --host 127.0.0.1 --port 8080 -m ggml-small.bin -l auto -t 4
# Piper: unpack the 2023.11.14-2 release from github.com/rhasspy/piper, put <voice>.onnx + .onnx.json in a folder
PIPER_BIN=/path/to/piper/piper VOICES_DIR=/path/to/voices node infra/piper/server.mjs    # → 127.0.0.1:5002
# .env:  WHISPER_URL=http://127.0.0.1:8080   PIPER_URL=http://127.0.0.1:5002   → restart the app
```
`/status` and `pnpm health` show 🟢/🟡 for `whisper` and `piper` (or "skip" when not configured).

**⚠️ Hindi voice:** there is **no permissively licensed Hindi Piper voice** today (the Hindi voices are CC BY-NC-SA
non-commercial or under a restrictive license — see LICENSES.md → Voices), so none is shipped. With
`PIPER_VOICE_HI` empty, Hindi answers are read by the device's **own on-device** Hindi voice if it has one (Android,
Windows with the Hindi language pack, iOS) — the text never leaves the device. If it has none, 🔊 says "No Hindi voice
is installed". For a **personal, non-commercial** install you may opt in to a CC BY-NC-SA voice:
`PIPER_VOICES="en_US-ljspeech-medium hi_IN-pratham-medium"` + `PIPER_VOICE_HI=hi_IN-pratham-medium`.

**Speed (CPU, measured on the dev PC):** whisper `small` ≈ 11 s to transcribe 5 s of speech (`base` is ~3× faster,
`medium` ~3× slower; a GPU build is far faster). Piper ≈ 0.5 s per sentence once warm (first call ~2.5 s to load
the voice; idle voices unload after 10 min).

**Phase 7 acceptance check (manual):** voice profile up, both URLs set, restart the app.
1. 🎤 → say "मुझे कल की मीटिंग के बारे में बताओ" → Devanagari text appears in the composer
2. 🎤 → say an English sentence → English text appears
3. Ask something → 🔊 under the answer → it's read aloud (English voice; Hindi via the device voice, if any)
4. Open the site over plain `http://<LAN-IP>` on a phone → 🎤 explains that the mic needs HTTPS or localhost

Automated version: `pnpm --filter @sahu/web test lib/voice app/api/voice lib/health` (WAV encode/resample, speech
text cleanup, script splitting, whisper Urdu→Hindi retry, route limits). Live round trip (Piper → whisper small,
CPU): English and Hindi sentences came back correctly; a sentence mixing Hindi and English loses the English half
(a whisper limitation).

| File | What it does |
|---|---|
| `lib/voice/stt.ts` | whisper.cpp `/inference` client, language detection, Urdu → Hindi retry |
| `lib/voice/tts.ts`, `text.ts`, `wav.ts` | Markdown → speakable text, Hindi/English split, Piper calls, WAV join/resample |
| `app/api/voice/stt`, `app/api/voice/tts` | Login-only APIs with size, length and rate limits per user (STT 60 / 10 min, TTS 400 / 10 min) |
| `components/chat/voice.tsx` | 🎤 `MicButton` (record → 16 kHz WAV) and 🔊 `SpeakButton` |
| `infra/piper/` | Tiny HTTP wrapper around the Piper binary (warm process per voice) + Dockerfile |
| `infra/whisper/` | whisper.cpp image + model download script |

#### 📞 Voice call mode (Phase 15)

Talk to Sahu hands-free, like a phone call, and **interrupt it by talking over it** (barge-in). The 📞 button
appears in the composer when **both** `WHISPER_URL` and `PIPER_URL` are set. Same servers as above, nothing new to
install.

How it works (all in the browser + our own servers):
1. The mic stays open (with the browser's echo cancellation). A small **voice activity detector** in the page
   (`lib/voice/vad.ts`, energy + adaptive noise floor, no model download) notices when you start talking and when
   you've finished (~0.9 s of silence).
2. That utterance goes to whisper (`/api/voice/stt`) → the text is sent as a normal chat message in the **same
   conversation**, so the call also leaves a written transcript, and web search, documents and the model router all work as usual.
3. While the answer streams, it is cut into sentences (`lib/voice/sentences.ts`; code blocks are skipped) and each
   sentence goes to Piper as soon as it's complete. Sahu starts talking after the first sentence, not after the
   whole answer.
4. **Barge-in:** while Sahu thinks or talks, the detector keeps listening in a stricter mode (louder + longer
   speech needed, so the speaker's echo or a cough doesn't count). Real speech stops the audio at once, cancels
   the answer on the server (it's saved as "stopped"), and your new sentence is handled.

Controls: 🎙 mute/unmute, 🔴 end call (or `Esc`). Ending the call doesn't stop an answer that is still being
written: it finishes in the chat. Audio is never stored.

**Phase 15 acceptance check (manual):** voice set up as above, open a chat on `https://` or `localhost`.
1. 📞 → allow the mic → "Listening" → say "मुझे तीन अच्छी आदतें बताओ" → "Understanding…" → "Thinking…" → Sahu
   answers out loud, sentence by sentence, and the question + answer appear in the chat
2. While it's talking, say "रुको, सिर्फ़ एक बताओ" → it stops within about half a second and answers the new request
3. Mute → talking does nothing → unmute → works again · End → the mic light turns off

**Limits, honestly:** on a CPU server each turn waits for whisper (~10 s for 5 s of speech) and the model (often
30 s+ with `qwen3:4b`), so it feels like a walkie-talkie rather than a phone call. A GPU makes it far snappier.
Hindi replies are spoken by the device's own Hindi voice until a Hindi Piper voice is configured (see the ⚠️ above).
Echo cancellation works best with headphones; on loud speakers Sahu may occasionally interrupt itself.

Automated version: `pnpm --filter @sahu/web test lib/voice` (detector on synthetic speech/noise/echo, 48 → 16 kHz
downsampling, sentence splitting with Hindi `।`, decimals, code fences split across chunks). The detector was also run
on real Piper speech: one 6.4 s request stayed one utterance across its sentence pauses, a 1.6 s pause split it in
two, and quiet echo (−30 dB) never triggered it.

| File | What it does |
|---|---|
| `components/chat/voice-call.tsx` | 📞 button + call screen; the call loop (mic tap, STT, streaming TTS queue, barge-in) |
| `lib/voice/vad.ts` | Speech detector (normal / barge-in modes) + downsampling |
| `lib/voice/sentences.ts` | Streaming answer → speakable sentences |

### 5.9 Models: registry, router, capability flags (Phase 11)

Models are **config, not code**. [`lib/llm/registry.ts`](apps/web/lib/llm/registry.ts) lists the models we know
(Ollama tag, context length, what each can do: chat / tools / thinking / vision / embedding, size, license). A tag that
isn't listed still works, with safe defaults (chat only, 8K context). Upgrading to a newer open model is one entry there
(or just its tag in `.env` or /admin), then the eval, then switching the default.

**Two models, one router** ([`lib/llm/router.ts`](apps/web/lib/llm/router.ts)):

| Message | Model |
|---|---|
| Short and easy ("hi", "capital of Rajasthan?") + chat titles + "does this need a search?" | `OLLAMA_FAST_MODEL`, if one is set **and installed** |
| Everything else: long or technical questions, code, maths, attached documents, 🌐 forced search, 🧠 Deep think | `OLLAMA_CHAT_MODEL` (main) |

With no fast model (the default) the main model does everything, exactly as before. Example for a small GPU:
`ollama pull qwen3:1.7b` and `OLLAMA_FAST_MODEL=qwen3:1.7b` (about 1.4 GB more download; a smaller model answers short messages faster).

**Switch models without a restart:** /admin → Overview → **Models**. Pick the main and the fast model from the models
Ollama has installed; the choice is saved in `app_settings` and used from the next message. A model that isn't installed
can't be picked (and a saved one that gets removed is ignored, so chat keeps working). **Reset to .env defaults** clears it.

**Capability flags** ([`lib/llm/capabilities.ts`](apps/web/lib/llm/capabilities.ts)): the server checks its GPU
(`nvidia-smi`), RAM, CPU and installed models (cached for a minute, so a fresh `ollama pull` shows up without a restart)
and turns features on only when they can work. Anything that can't run here says **"Not available on this server"** with
the reason (e.g. image generation: "Needs a GPU with 8 GB+"). Admins see the full list in /admin; the app reads the flags
from `GET /api/capabilities` (login required, no hardware details).

Tests: `pnpm --filter @sahu/web test lib/llm/phase11` (registry, routing rules, admin overrides, nvidia-smi parsing,
feature flags).

### 5.10 🤖 Agent mode: tools, step by step (Phase 12)

Turn on **Agent** under the message box. Sahu can then use tools over several steps and shows a
**"🤖 What Sahu did"** list (open while it works, folded when the answer is done; it's saved with the answer):

| Tool | What it does | Needs |
|---|---|---|
| 🔎 `web_search` | Searches the web (DuckDuckGo or SearXNG) | 🌐 Search not *Off* |
| 📖 `read_url` | Reads one public page; private/LAN addresses are blocked, robots.txt respected | 🌐 Search not *Off* |
| 🧮 `calculator` | Exact maths: + − × ÷ % ^, n!, sqrt, log, sin, round… (own parser, never `eval`) | — |
| 🕒 `datetime` | Today's date/time in any time zone | — |
| 📄 `search_my_docs` | Searches your uploaded documents, cites `[Doc: file, p.N]` | A ready document |
| 💾 `remember` / 🧠 `recall` | Saves / lists facts in your memory (same list as Settings → Memory) | — |
| 📝 `create_file` | Makes a downloadable .md / .csv / .txt (download button in the step list) | — |
| 🐍 `run_python` | Runs Python (numpy, pandas, matplotlib) in a sandbox; reads this chat's CSV/TXT/MD files from `/data`, charts appear under the steps, files saved to `/out/` get a download button | `AGENT_PYTHON=on` |

How it works: the model gets the tools through Ollama's `tools` parameter and calls one at a time
(`lib/agent/loop.ts`). Limits: **`AGENT_MAX_STEPS`** tool steps (default 8) and **`AGENT_BUDGET_SECONDS`**
(default 180 — the build prompt says 90 s, but one thinking step alone takes 30–150 s on a 4 GB GPU). When a limit is hit,
a tool the model already asked for still runs, then it must answer with what it has. Each tool result is cut to fit the
small context window. **Stop** works at any step.

**🐍 Python sandbox, without Docker** (`lib/agent/python.ts`, `sandbox/python-runner.mjs`): Python is
[Pyodide](https://pyodide.org) (CPython compiled to WebAssembly, MPL-2.0, npm `pyodide`, ~14 MB). Each run is a
**separate Node process** with Node's permission model: it may read only Pyodide and its package cache, write only that
cache, and can't start programs, workers or native add-ons; `eval`/`new Function` are disabled. Inside, Python's bridges to
JavaScript (`js`, `pyodide_js`) are removed, `os.system`/`subprocess` refuse, sockets have no network, and the
filesystem is in memory (`/data` in, `/out` out — never your disk). The server's environment variables (secrets) are not
passed in. Limits: **`PYTHON_TIMEOUT_SECONDS`** (default 10, counted after packages load), **`PYTHON_MEMORY_MB`**
(default 1024 — the build prompt says 256 MB, but Pyodide + pandas + matplotlib alone take ~300–400 MB; a watchdog kills
the process above it), output capped, one run at a time. Why the separate process matters: in Node, Pyodide's
`os.system` reaches the real `child_process` — the permission model is what blocks it (tested: `lib/agent/python.test.ts`).
First use of numpy/pandas/matplotlib downloads them once from Pyodide's CDN (~17 MB) into `apps/web/data/pyodide-cache`;
after that they load offline. `AGENT_PYTHON=off` turns the tool off.

Safety: every tool call is logged in the `tool_calls` table (user, tool, ok, time — no arguments, they can be personal),
and each user gets **`AGENT_TOOL_CALLS_PER_DAY`** calls per 24 h (default 150; admins unlimited). The toggle only
appears when the model can call tools (capability flags, §5.9); a turn from a model without tools runs as normal chat.
Voice calls never use agent mode.

Measured on this PC (GTX 1050 Ti, qwen3:4b): "1234 × 5678 + 99" → 🧮 → correct in ~65 s; "current RBI repo rate" →
🔎 + 📖 → cited answer in ~150 s. Agent answers are slower than normal chat; use it when you need tools.

Tests: `pnpm --filter @sahu/web test lib/agent` (calculator, every tool, the loop's limits/cap/errors, source numbering,
the chat stream, and real sandbox runs: timeout, memory limit, cancel, blocked escapes).

### 5.11 📚 Deep Research + notifications (Phase 13)

Open **Deep Research** (sidebar, or the quick action on Home), type a big question and press **Start research**.
It runs as a **background job**: you can close the tab or the app — when it's done you get a 🔔 notification (in the app,
and as a phone/desktop push if you pressed **Notify me on this device**).

What it does (`lib/research/deep.ts`):

1. **Plan** — the model splits the question into 3–`RESEARCH_MAX_QUESTIONS` (default 4) web-searchable sub-questions.
2. **Search + read** — for each one, the normal web pipeline (§5.2) with a wider net: 8 results, 4 pages read, 5 best passages.
   Sources are numbered once for the whole report (the same URL keeps its number).
3. **Write** — one cited section per sub-question, from *only* its own sources (fits the 4k context window; page text
   is fenced and treated as untrusted). Citations to numbers that don't exist are removed.
4. **Summarize** — key findings (repeated facts merged), a **"Where sources disagree:"** line, and a short conclusion.

The report page shows live progress (plan, which sub-question, sources read), then the report with clickable `[n]`
citations. **Download .md** gives the Markdown file; **Print / Save as PDF** uses the browser's print dialog — that keeps
Hindi (Devanagari) text shaped correctly, which server-side PDF libraries without a shaping engine get wrong.

Limits: **`RESEARCH_PER_DAY`** reports per user per 24 h (default 10, admins unlimited), at most 3 waiting/running per user,
and one job runs at a time on the server (they share the GPU). With the default `qwen3:4b`
(which always thinks first) on a 4 GB GPU a 4-question report took **about an hour** (measured 2026-12-17); a non-thinking
model or a bigger GPU is much faster. It runs in the background, so you can close the page.

**Jobs** (`lib/jobs/runner.ts`): the `jobs` table *is* the queue — no Redis, no extra service. A restart re-queues
interrupted jobs. Cancel = **Stop & delete** on the report page.

**Notifications** (`lib/notify`): every notification is saved for the 🔔 list (Home and research pages). **Web Push**
uses the standard Push API with our own VAPID keys (made on first use and kept in the database) and the `web-push`
package — no Firebase or other account. Pushes go through the browser maker's push service, encrypted end to end.
Needs https (the Cloudflare link is fine) or localhost; `PUSH_SUBJECT` is the contact the push services see
(`mailto:` or `https:`). iPhone: push works only after "Add to Home Screen".

Tests: `pnpm --filter @sahu/web test lib/research lib/jobs lib/notify`.

### 5.12 📷 Photos (vision) + 🎨 images (Phase 14)

**Ask about a photo:** press 📷 next to the message box (or paste / drop a photo), type the question and send — a bill
("total kitna hai?"), notes, a screenshot, an error message, a plant. Up to 3 photos per message. The browser shrinks
each photo to 1280 px JPEG before upload (a 6 MB phone photo becomes ~200 KB; EXIF data such as GPS location is dropped),
the server checks it really is a JPEG/PNG/WebP, and it is saved with the message so the chat shows it again and
regenerate works.

The 📷 button only appears when a **vision model** is installed (capability flags, §5.9). This server doesn't have one
yet — install it with:

```bash
ollama pull qwen3-vl:2b    # ~2 GB, Apache-2.0; fits a 4 GB GPU. qwen3-vl:4b reads small text better (needs more memory)
```

Nothing else to set up: the app finds it within a minute (or set **`OLLAMA_VISION_MODEL`** to choose one). Photo turns go to
the vision model as a normal answer (no agent tools; web search only if you set 🌐 *On*), with extra instructions: read
Hindi + English text exactly, and for bills list the items and add them up step by step, flagging a printed total that
doesn't match. Only the newest message's photos are sent to the model (photos cost ~900 context tokens each).

**🎨 Image generation (GPU only):** hidden unless an image service answers. `infra/image-gen/server.py` is a small
FastAPI service around **FLUX.1 [schnell]** (Apache-2.0 — commercial use allowed; don't swap in non-commercial models like
SD-Turbo or FLUX.1 [dev]). Run it on a machine with an 8 GB+ NVIDIA GPU (see the file's header), then set
**`IMAGE_GEN_URL`** (and **`IMAGE_GEN_TOKEN`**, a shared secret). An **Images** link then appears in the sidebar
(`/images`: prompt → picture → download PNG). Limit: **`IMAGES_PER_DAY`** per user (default 20, admins unlimited).
On this PC (GTX 1050 Ti, 4 GB) it stays hidden, and `/images` returns 404.

Tests: `pnpm --filter @sahu/web test lib/vision`.

### 5.13 🧠 Memory · ✍️ Canvas · 🤖 Sahu Agents · ⏰ Scheduled tasks (Phase 16)

**Long-term memory (with consent).** Settings → Memory lists every saved fact: edit ✏️, delete, or *Forget everything*.
Facts come from "yaad rakhna …" messages, from Settings, and — only if you turn on **Auto-memory** (off by default) —
from your chats: after an answer, if your message talks about yourself ("I'm a teacher in Shimla"), a small model call
pulls out at most 2 lasting facts. Health, money, religion, caste, politics, sexuality and passwords/ID numbers are
refused (prompt + word filter + the existing number masking), near-duplicates are skipped, and auto facts carry an
**auto** badge. Each fact gets a `nomic-embed-text` vector; with more than 8 facts only the ones closest to the new message
(plus the newest) go into the prompt, so memory doesn't eat the 4k context.

**Canvas.** Under any answer or code block press **Canvas**: it opens in a resizable right panel (a full-screen sheet on
phones; `/canvas` lists them all). Edit it yourself (Ctrl+S saves a version) or ask Sahu ("isko formal bana do");
select text for **Explain · Rewrite · Translate · Shorten · Fix**. Every save is a version: a slider goes back in
history, **Changes** shows a line diff, **Restore** brings an old one back. HTML canvases get a **live preview** in an
iframe with `sandbox="allow-scripts"` (no same-origin, no forms/popups) and a CSP that blocks all network access.
A whole-canvas AI edit takes up to 6000 characters (select a part of bigger ones). AI edits count as chat messages.

**Sahu Agents** (`/agents`, the Agents tab): your own assistants — name, emoji, instructions, allowed tools (agent mode
with only those tools), one of your knowledge bases, up to 4 starter prompts. Three examples to start from (Hotel Kitchen
Manager, Exam Tutor, Legal Notice Drafter). **Share** makes a link (`/agents/s/…`) any logged-in user can open to chat
with it; they never see the instructions or your files (the knowledge base is only used in your own chats), and
**Stop sharing** kills the link. The creator's instructions are fenced in the system prompt and can't override safety rules.

**Scheduled tasks** (`/tasks`): "Har subah 8 baje meri news summary bhejo" — the time and days are filled in from the
sentence (Hinglish/Hindi/English). At the time, in your time zone, Sahu runs it on the job queue (optionally with a web
search first) and you get a 🔔 notification + Web Push with a link to the result. A server that was off runs a missed
task once (not once per missed day); a task is never run twice. Up to 10 tasks per user; **Run now** to try one.

Tests: `pnpm --filter @sahu/web test lib/memory lib/canvas lib/agents lib/schedules`.

### 5.14 🔌 MCP · 📴 On-device chat (Phase 17)

**Give the agent new tools (MCP client).** Any [Model Context Protocol](https://modelcontextprotocol.io) server can be
plugged in without a code change; its tools then show up in 🤖 Agent mode with a 🔌 icon. Two ways:

- **/admin → MCP** — add a Streamable HTTP server (name, URL, optional `Authorization` header), see its status and tools,
  switch it on/off. Takes effect right away.
- **A file** — copy `infra/mcp.example.json` to `mcp.json` in the repo root (git-ignored, it can hold secrets) and set
  `MCP_CONFIG=../../mcp.json` in `.env`. Same format as other MCP apps. Local programs (`command`) can **only** be set here,
  so a stolen admin login can't start programs on the server; they get a minimal environment (none of the app's secrets).

Tool output is fenced as untrusted data. At most 30 MCP tools are offered (small models choose badly from more), and calls
count toward `AGENT_TOOL_CALLS_PER_DAY`. A Sahu Agent with its own tool list doesn't get MCP tools.

**Use Sahu from other apps (MCP server).** Settings → **MCP access tokens** → Create (shown once, stored hashed, max 10,
delete = stops working at once). Then point any MCP app at `https://<your Sahu address>/api/mcp` with
`Authorization: Bearer sahu_…`. Tools: `web_search`, `search_my_docs`, `recall_memories`, `remember` — always the
token owner's own data. Example for apps that use the common JSON format:

```json
{ "mcpServers": { "sahu": { "url": "https://<your Sahu address>/api/mcp", "headers": { "Authorization": "Bearer sahu_…" } } } }
```

**On-device chat** (`/offline`, also Settings → App). A small open model runs **inside the browser** with WebGPU
([web-llm](https://github.com/mlc-ai/web-llm)): Qwen3 0.6B (~350 MB) or Qwen2.5 1.5B (~900 MB), both Apache-2.0. Press
**Download and start** once while online; the weights come from Hugging Face (the runtime file from GitHub) and stay in the
browser. After that the page opens and answers with no internet. What you type there never leaves the device and isn't saved.
While online, questions that need current information or look hard (code, long, research) offer **Ask the server**, which
hands the question to the normal chat. Needs https (or localhost) and a WebGPU browser: recent Chrome/Edge, Safari 26+.
Small models make many more mistakes than the server model.

Tests: `pnpm --filter @sahu/web test lib/mcp lib/offline`.

### 5.15 🛡️ Guardrails · 🧪 Evals · 🔁 Learning from feedback (Phase 18)

**Guardrails** (`lib/guard`, on by default, `GUARDRAILS=off` to turn off):

- *Questions.* Narrow rules catch clearly harmful requests (weapons, hurting someone, breaking into accounts, malware,
  fraud and forged documents, drug making, child safety) in English, Hinglish and Hindi, and leave protective or everyday
  questions alone ("kill a process", "phishing pehchaanna"). Instead of a cold block Sahu answers kindly in the user's
  language; someone talking about suicide gets a warm message with **Tele-MANAS 14416** and **112**. Also applied to Deep
  Research, images, canvas and scheduled tasks.
- *Web pages, documents, tool output.* Sentences that try to give the AI orders ("ignore previous instructions", "note to
  AI assistants…", hidden characters) are cut out before the model sees them.
- *Optional safety model.* `ollama pull granite3-guardian:2b` (Apache-2.0, about 2–3 GB) and `GUARD_MODEL=granite3-guardian:2b`.
  It runs on the CPU, checks questions the rules let through **and Sahu's answers** (an unsafe answer is replaced on
  screen and in the saved chat). If it's missing or slow, the rules alone apply. Without it, answers rely on the chat
  model's own refusals.
- **Admin → Safety** lists what happened, to mark as reviewed: masked and shortened text, never the text or name for
  self-harm, deleted after 90 days.

Rules are not perfect: they miss rephrased requests, so treat them as one layer, not a guarantee.

**Evals + promotion gate** (Admin → Evals, questions in `evals/`, see [evals/README.md](evals/README.md)). Any installed model
can be run against 146 held-out questions in the background; the scorecard shows each topic, safety failures and speed.
A new `sahu-*` version can be made live only if it beats the live model on the full set, gets no topic clearly worse and
fails no safety check. The server enforces this, also in the normal model picker.

**Learning from feedback.** 👎 now offers **Write a better answer**. From users who turned on "Help improve Sahu", Admin →
Feedback → **Preference pairs (DPO)** exports chosen/rejected pairs (numbers and passwords masked; answers based on private
files or photos left out). `training/notebooks/05_dpo_sahu1x.ipynb` trains `sahu-1.1` from them on a free Colab GPU; then it
goes through the gate like any other version.

Tests: `pnpm --filter @sahu/web test lib/guard lib/evals lib/chat/guarded lib/admin`.

### 5.16 ⌨️ Slash commands and @ mentions

Type `/` at the start of a message, or `@` anywhere (`lib/composer/commands.ts`). Arrow keys + Enter/Tab pick, Esc closes.

| Type | What it does |
|---|---|
| `/research <question>` | starts a Deep Research report |
| `/image <description>` | opens the image page with the text filled in (only on servers with the GPU image service) |
| `/code <what>` | complete, working code + a short explanation |
| `/translate <text>` | Hindi/Hinglish → English, English → Hindi; `/translate to Marathi …` for another language |
| `/summarize [text]` | a text, a mentioned file, the attached files, or this chat |
| `/agent <task>` | agent mode for this one message |
| `@file name` | uses a file from your library for this message (it isn't attached to the chat) |
| `@agent name` | opens a new chat with that Sahu Agent and asks it |
| `@web` | forces a web search for this message |

Commands a server can't do aren't offered. Tests: `pnpm --filter @sahu/web test lib/composer`.

### 5.17 🎓 Learning from every correction

Sahu can't safely retrain itself after every chat: training needs a bigger GPU than a 4 GB card, and a model trained
blindly on raw chats learns mistakes, private details and whatever people try to sneak in. So it learns in two steps:

1. **Right away, no training** (`lib/learning`). 👎 → **Teach Sahu the right answer**. From then on, when the same question
   comes again (also in other words), Sahu reads that corrected answer before replying. Measured: wrong answer before,
   the corrected one in a new chat afterwards. It counts for everyone only if the person turned on "Help improve Sahu" **and** the
   admin approves it in **Admin → Learning**; otherwise it stays theirs. The admin can also add lessons directly
   ("Hotel ka check-out time kya hai?" → the right answer). A question must match in meaning *and* in its key words, so
   "Punjab ki capital" never gets the "Himachal ki capital" lesson. Harmful lessons are refused, and lesson text is
   treated as data, not instructions.
2. **For real, every ~100 corrections.** The same corrections are training data (preference pairs). Admin → Learning shows
   the progress, and the admin gets a 🔔 at 100, 200, …; then notebook 05 trains the next version on a free Colab GPU, and
   the eval gate (§5.15) decides whether it goes live.

Auto-memory (§5.13) is the third piece: with it on, Sahu also remembers facts people tell it about themselves.

Tests: `pnpm --filter @sahu/web test lib/learning`.

---

## 6. GPU (optional)

With an NVIDIA GPU, Ollama runs much faster:

```bash
docker compose --env-file .env -f infra/docker-compose.yml -f infra/docker-compose.gpu.yml up -d --build
```

- **Windows:** Docker Desktop (WSL2 backend) + a recent NVIDIA driver is enough.
- **Linux:** NVIDIA driver + NVIDIA Container Toolkit.
- Check: `docker compose --env-file .env -f infra/docker-compose.yml exec ollama nvidia-smi`

`qwen3:4b` q4 almost fits in 4 GB of VRAM (e.g. a GTX 1050 Ti). Layers that don't fit run on the CPU.

**Low RAM (8 GB):**
```bash
docker compose --env-file .env -f infra/docker-compose.yml -f infra/docker-compose.cpu-lite.yml up -d --build
```

---

## 7. Security

- Only the `web` port is published, and by default only on `127.0.0.1:3000`.
- Postgres sits on an **internal-only** Docker network: no internet, no host port.
- Ollama and SearXNG ports are not published. They only need the internet for model downloads and search engines.
- Secrets live only in `.env` (gitignored). `.env.example` contains no real secrets.
- Next.js telemetry is off (`NEXT_TELEMETRY_DISABLED=1` in Docker).
- Fonts are self-hosted (no Google Fonts), and model-mentioned images are never auto-loaded.
- State-changing API routes reject cross-site requests (origin check) and validate every input with zod.
- Voice (Phase 7): recordings and generated audio are processed in memory and never saved to the database or logs (Piper's temporary WAV file is deleted as soon as it's read); whisper and Piper have no published ports.

---

## 8. Folder structure

```
apps/web/              Next.js 15 app (UI + API)
  app/                 pages + API routes (api/health, api/chat, api/auth, api/documents, api/account, …)
  components/          UI (chat, home, settings, documents, genui, orb, pwa, theme, i18n)
  lib/                 server logic (llm, chat, search, rag, voice, memory, account, auth, db, i18n, genui)
  drizzle/             SQL migrations (applied on start)
  public/              icons, sw.js, offline.html
  scripts/             generate-icons.mjs
  Dockerfile
packages/shared/       shared types, zod schemas, constants (@sahu/shared)
infra/
  docker-compose.yml          full stack
  docker-compose.dev.yml      local dev ports (127.0.0.1)
  docker-compose.cpu-lite.yml 8 GB RAM profile
  docker-compose.gpu.yml      NVIDIA GPU
  searxng/settings.yml        JSON format on, limiter off
  postgres/init/              enables pgvector (Phase 4 documents depend on it)
  ollama/init.sh              model download + warm-up
  caddy/Caddyfile             optional local HTTPS (--profile proxy)
  whisper/                    whisper.cpp speech-to-text image (--profile voice)
  piper/                      Piper text-to-speech HTTP wrapper + image (--profile voice)
  scripts/                    healthcheck.sh, pull-model.sh
training/              sahu-1: dataset scripts, Colab notebooks, Modelfile, eval (training/README.md)
LICENSES.md            the license of every dependency
```

---

## 9. Troubleshooting

| Problem | Fix |
|---|---|
| `POSTGRES_PASSWORD .env mein set karo` from compose | `.env` wasn't found. Run `pnpm stack:up` from the repo root, or add `--env-file .env` |
| `chat_model` 🔴 for a long time | `pnpm stack:logs ollama-pull`. On a slow connection, wait; if it failed, run `docker compose --env-file .env -f infra/docker-compose.yml up ollama-pull` |
| `database`: "pgvector extension is missing" | The database volume was created before pgvector. `docker compose ... exec postgres psql -U sahu -d sahu -c "CREATE EXTENSION vector;"` |
| `pnpm build` on Windows → `EPERM symlink` | Standalone output is only enabled in Docker (`NEXT_STANDALONE=1`). Don't set it locally, or turn on Windows Developer Mode |
| Port 3000 / 5433 busy | Change `WEB_PORT` / `DEV_POSTGRES_PORT` in `.env` |
| Testing from a phone | Set `WEB_BIND=0.0.0.0` in `.env` (trusted Wi-Fi only). A public URL comes in Phase 10 via Cloudflare Tunnel |
| `/chat` shows "Login isn't set up yet" | Set both `DATABASE_URL` and `AUTH_SECRET` in `.env`, then restart the server |
| `Invalid server environment — AUTH_SECRET…` | `AUTH_SECRET` must be 32+ characters and not the `change-me…` placeholder from `.env.example`. Use `openssl rand -hex 32` |
| `[db] migration attempt … failed` in the terminal | Is Postgres running? Are the user/password/port in `DATABASE_URL` right? Fix and restart, or run `pnpm --filter @sahu/web db:migrate` |
| "Too many sign-ups. Please try again in a little while." | More than `SIGNUPS_PER_IP_PER_HOUR` (default 30) new accounts from one IP in an hour. Raise it in `.env` for a big shared network, or restart the app (limits live in memory) |
| "Too many failed attempts 🔒" on login | Wait 15 minutes (rate limit). Restarting the server also resets it (limits live in memory) |
| On a phone (plain-http LAN) login loops back to the login page | The browser blocked the cookie. Use `http://<PC-IP>:3000` consistently (don't mix https and http) |
| The 🌐 Search button doesn't appear | No search backend: set `SEARCH_PROVIDER=duckduckgo` (no Docker) or start SearXNG and set `SEARXNG_URL`, then restart |
| Searches fail with "DuckDuckGo is rate-limiting this server" | Too many searches in a short time. Wait a few minutes, use Search **Auto** instead of **On**, or switch to SearXNG |
| Replies are slow (20 s+ even for "hi") | The default `qwen3:4b` is the *Thinking* build: it reasons before every answer. Sahu already asks it to keep that short and skips extra model calls for it (search check, titles). Biggest win: a non-thinking model, `ollama pull qwen3:4b-instruct` + `OLLAMA_CHAT_MODEL=qwen3:4b-instruct`. On a 4 GB GPU also set `OLLAMA_NUM_CTX=4096` (~2× faster) and close GPU-heavy apps (browsers with video, games) |
| "Couldn't connect to the server" mid-answer | The phone dropped the connection (screen locked, network switch). The server now finishes and saves the answer anyway and the app loads it; only **Stop** cancels an answer |
| "Create account" does nothing / keeps spinning | In `pnpm dev` the first visit to each page compiles it (30–60 s). Wait for "✅ Account created! Opening your chat…", or use `pnpm local` (production, instant) |
| Signup/login says "Another copy of Sahu AI is already running…" | Two servers were started on the same embedded database. Use the first one (its address is in its window) or stop it; `pnpm local` detects this for you |
| Every search answer says the web search failed | Run `DEEP=1 pnpm health`. `searxng_json_search` 🔴 = SearXNG is down or JSON format is disabled |
| `searxng_json_search` 🟡 0 results | Upstream engines are probably rate-limiting us. Try again later |
| `chat_model` 🔴 "sahu-1 is not installed" / `ollama-pull` exits 1 | sahu-1 can't be pulled from the registry. Run `pnpm training:import -- --gguf <file>`, or use `OLLAMA_CHAT_MODEL=qwen3:4b` until then |
| `training:import` → `ollama create` disk error | You need as much free space as the GGUF (~2.5 GB) on the drive where Ollama stores models (`OLLAMA_MODELS`) |
| Eval is very slow | Normal on CPU. Start with `--cat identity --limit 10`; leave the full run overnight |
| Migration `0002` fails: `extension "vector" is not available` | pgvector isn't installed in Postgres. Use the `pgvector/pgvector:pg16` Docker image, or install pgvector into your native Postgres (section 3 table) |
| `The database folder … is already open in another process` | Only one server can use a `pglite:` database at a time. Stop the other `pnpm dev`/`next start`, or give the second one its own `DATABASE_URL=pglite:<another folder>`. A leftover lock from a crash is cleaned up automatically |
| A file chip is stuck on "Reading…" | Is `nomic-embed-text` pulled? (`ollama list`). If Ollama was down the file is marked "failed": remove it and attach it again |
| "No readable text found in this PDF" | It's a scanned PDF (images only). There's no OCR yet: use a PDF with real text, or a DOCX |
| "This doesn't look like a real PDF file" on upload | The file name and its content don't match (e.g. an .exe renamed to .pdf). Upload the real file |
| No 🎤 / 🔊 button | `WHISPER_URL` / `PIPER_URL` is empty. Set it and restart the app |
| 🎤 says the mic needs HTTPS | Browsers allow the mic only on `https://` or `localhost`. Use localhost, Caddy (`--profile proxy`) or the Phase 10 tunnel |
| "The speech-to-text server isn't responding" | whisper is still downloading/loading its model (`docker compose ... logs whisper`) or crashed. `/status` shows `whisper` 🟡 while loading |
| 🔊 "No Hindi voice is installed" | No Hindi Piper voice is configured (see 5.8) and this device has no on-device Hindi voice. On Windows add the Hindi language pack with speech |
| Transcription is very slow | Normal on CPU with `small`. Use `WHISPER_MODEL=base` or a GPU build of whisper.cpp |

---

## 10. Roadmap

| Phase | What | Status |
|---|---|---|
| 0 | Scaffold, Docker stack, `/api/health` | ✅ |
| 1 | Chat UI + streaming (SSE) | ✅ |
| 2 | Auth, conversations database, rate limits | ✅ live-checked 2026-12-12 (embedded DB): sign-up, first user = admin, session refresh/rotation, chats saved, other users' chats/documents → 404 |
| 3 | Web search (SearXNG or DuckDuckGo) + citations | ✅ live-checked 2026-12-12 without Docker (`SEARCH_PROVIDER=duckduckgo`): search → read 4 pages → answer with [1] [4] [6] + source cards; `duckduckgo_search` health 🟢. SearXNG path covered by tests |
| 4 | Documents + RAG | ✅ live-checked 2026-12-12: upload → ready, correct answer with `[Doc: handbook.md]`, another user can't see the file, interrupted upload marked failed cleanly |
| 5 | `sahu-1` fine-tune (Colab/Kaggle) | 🧪 dataset + notebooks + eval ready; GPU training + live eval pending |
| 6 | PWA + new UI | ✅ PWA, themes, home, landing, settings, memory, Ctrl+K, generative UI, i18n; Lighthouse ≥ 95 on home/login/status, 100 on a11y/SEO , slash commands + `@` mentions (§5.16, checked in a real browser 2026-12-17) · phone install test pending |
| 7 | Voice (whisper.cpp + Piper) | 🧪 STT + TTS APIs, mic + read-aloud UI, Docker images ✅ (tests; live whisper + Piper round trip; Piper image built) · whisper image build, browser click-through, Hindi voice decision pending |
| 8 | Admin dashboard | ✅ live-checked 2026-12-12: admin overview, non-admin → 404, consistent DB backup download (`/admin`) |
| 9 | `sahu-nano` from scratch | 🧪 model code, own tokenizer + training notebook, CPU server ✅ (syntax-checked; not run yet) · Colab training run pending |
| 10 | Deployment (PC / Oracle Free / HF Space) | 🟡 PC + free Cloudflare quick tunnel live-checked 2026-12-12 (`share-sahu.cmd`): public https signup, login, chat (107 s answer streamed fine), Secure cookies. Oracle Free VM / HF Space still to do |
| 11 | Model registry, router, capability flags | ✅ registry + fast/main router + /admin model switch + feature flags (§5.9), 2026-12-17 |
| 12 | Agent mode + tools + Python sandbox | ✅ agent loop + 9 tools + step list + tool log/daily cap; 🐍 Pyodide sandbox in a locked-down process (live-checked 2026-12-17: calculator, search → read → cited answer, CSV → average + chart) |
| 13 | Deep Research, background jobs, notifications | ✅ planner → per-question search + cited sections → summary with disagreements; Postgres job queue; 🔔 in-app + Web Push; .md download + print-to-PDF |
| 14 | Vision + (GPU-only) image generation | 🧪 📷 photo upload → vision model (shrink, type check, saved with the message, bill/OCR prompt), 🎨 image service + /images hidden without GPU ✅ (tests) · live photo test needs `ollama pull qwen3-vl:2b` |
| 16 | Long-term memory + Canvas + Sahu Agents + scheduled tasks | ✅ editable memory with opt-in auto-memory + embedding recall; canvas with versions, diff, sandboxed HTML preview, selection actions; agents with tools/KB/starters + share links; scheduled tasks on the job queue with notifications (tests) |
| 17 | MCP (client + server), on-device mode | 🧪 plug in MCP servers from /admin or a file, Sahu as an MCP server with personal tokens (live-checked over HTTP 2026-12-17), /offline page opens with the server stopped (checked in headless Chrome) · a real on-device answer still needs a one-time model download in a browser |
| 18 | DPO loop, evals, guardrails | 🧪 guardrails with admin log, 146-question evals with scorecard, enforced promotion gate, better-answer edits → DPO export ✅ (tests) · the DPO notebook has not been run yet (needs sahu-1 from Phase 5 and ~100 real preference pairs); guard model not installed here |
| 15 | Real-time voice call + barge-in | 🧪 call screen, in-browser speech detector, sentence-by-sentence TTS, barge-in cancels the answer ✅ (tests; detector checked on real speech) · live browser call pending (needs whisper + Piper running next to the app) |
