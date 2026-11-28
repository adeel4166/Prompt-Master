# Autonomous AI Software House Control Plane

Full-stack multi-tenant AI software house control plane built on **Next.js 15 (App Router)**, **MySQL 8+ (`mysql2` + Drizzle ORM)**, **Redis + BullMQ**, **Docker Ephemeral Sandboxes**, and a **24/7 Discord Bot (`discord.js`)**.

---

## Architecture (3 Production Processes)

1. **`pm-web` (Next.js Server):** Dashboard UI, HTTP-only session auth + RFC 6238 TOTP 2FA, deterministic Policy Engine, Unified AI Gateway (BYOK API keys + CLI OAuth sessions), GitHub App PR workflow, HR Evaluator, Golden Tasks Gatekeeper, Knowledge Base RAG, and Billing/Reports APIs.
2. **`pm-worker` (`src/worker/index.ts`):** Standalone BullMQ worker consuming `pm-task-execution` jobs from Redis and executing the 3-agent loop (**Developer → QA Quality Gate → Reviewer**) inside tenant-isolated ephemeral Docker sandboxes (with automatic `finally` teardown).
3. **`pm-bot` (`src/bot/index.ts`):** Persistent 24/7 `discord.js` gateway bot resolving `guild_id -> workspace_id` for `/status`, `/task`, `/agents`, `/kill`, interactive Green/Yellow approval buttons (with strict dashboard TOTP 2FA redirect on Red approvals), and `#jarvis-ceo` thread replies.

---

## Environment Variables (`.env`)

```env
DATABASE_URL="mysql://root:password@127.0.0.1:3306/promptmaster"
REDIS_URL="redis://127.0.0.1:6379"
AUTH_SECRET="replace-with-strong-random-secret"
MASTER_ENCRYPTION_KEY="64-hex-char-aes-256-key"
NEXT_PUBLIC_APP_URL="https://app.yourdomain.com"

# Optional Live Integrations
GITHUB_INSTALLATION_TOKEN=""
DISCORD_BOT_TOKEN=""
DISCORD_GUILD_ID=""
DISCORD_APPROVALS_CHANNEL_ID=""
DISCORD_UPDATES_CHANNEL_ID=""
DISCORD_JARVIS_CHANNEL_ID=""
```

---

## Local Development

```bash
npm install
npm run db:push
npm run db:seed

# Terminal 1 — Next.js Web & API
npm run dev

# Terminal 2 — Standalone BullMQ Worker (requires Redis)
npm run worker:dev

# Terminal 3 — 24/7 Discord bot pool (each workspace connects its own bot token in /app/discord)
npm run bot:dev
```

---

## Linux VPS Production Deployment (Ubuntu 22.04+ + PM2)

```bash
# 1. Install Node.js 20, MySQL 8, Redis 7, Docker, and PM2
sudo apt update && sudo apt install -y mysql-server redis-server docker.io git
sudo npm install -g pm2

# 2. Clone & configure .env
git clone <your-repo-url> /var/www/prompt-master
cd /var/www/prompt-master
cp .env.example .env   # fill DATABASE_URL, REDIS_URL, MASTER_ENCRYPTION_KEY, AUTH_SECRET (32+ chars), NEXT_PUBLIC_APP_URL

# 3. Install dependencies, push MySQL schema, seed platform config, and build
npm ci --include=dev
npm run db:push
npm run db:seed          # plans + platform settings only (no demo data)
npm run build

# After signing up your own account, promote it to Platform Super Admin:
SUPER_ADMIN_EMAIL=you@example.com npm run db:seed

# 4. Launch all 3 services under PM2 (web + BullMQ worker + 24/7 Discord bot)
pm2 start ecosystem.config.cjs
pm2 save
pm2 startup
```

### Docker Build (Optional)
```bash
docker build -t prompt-master:latest .
docker run -d --name pm-web -p 3000:3000 --env-file .env prompt-master:latest
```

## Jarvis AI CEO (per user)

Each signed-in user has their own Jarvis conversation (stored in `jarvis_messages`), running on the workspace's connected AI provider (Claude/ChatGPT CLI subscription or API key).

- **Company tools**: Jarvis audits agents and departments, assigns and starts tasks, holds or schedules agent meetings (minutes + action items -> tasks), issues standing directives that every agent's prompts include (chat, meetings and the coding pipeline), relays agent-to-agent messages, creates departments and hires agents. Every action is audit-logged.
- **Files**: screenshots/images (sent as real vision input, including through the Claude and Codex CLIs), PDFs (`pdftotext`), Word `.docx` and text/code files. Stored in `JARVIS_FILES_DIR` (default `/var/lib/prompt-master/jarvis-files`).
- **Voice**: Device voice (browser, free), Neural voice (Microsoft neural voices incl. Urdu, Hindi, Arabic via the Python `edge-tts` CLI at `EDGE_TTS_BIN`, default `/opt/pm-edge-tts/bin/edge-tts`; install with `python3 -m venv /opt/pm-edge-tts && /opt/pm-edge-tts/bin/pip install edge-tts`), or the workspace's own OpenAI/ElevenLabs/Deepgram/Cartesia key. The voice follows the reply's language automatically.
- Scheduled meetings are run by `pm-worker` (checked every minute). Schema: `drizzle/0002_jarvis_ceo.sql`.
