/**
 * PM2 Production Process Manager Config (3 Independent Services)
 * - web:    Next.js production dashboard & /api/* server
 * - worker: BullMQ Redis async sandbox & 3-agent pipeline worker
 * - bot:    24/7 Discord Gateway control plane bot
 * - stt:    local Whisper speech-to-text for Jarvis (127.0.0.1:3019). Needs a Python venv:
 *           python3 -m venv /opt/pm-whisper && /opt/pm-whisper/bin/pip install faster-whisper "av<16"
 */
module.exports = {
  apps: [
    {
      name: "pm-web",
      script: "npm",
      args: "run start",
      instances: 1,
      exec_mode: "fork",
      autorestart: true,
      max_memory_restart: "1G",
      env: {
        NODE_ENV: "production",
        PORT: 3000,
      },
    },
    {
      name: "pm-worker",
      script: "npx",
      args: "--yes tsx src/worker/index.ts",
      instances: 1,
      exec_mode: "fork",
      autorestart: true,
      max_memory_restart: "1G",
      env: {
        NODE_ENV: "production",
        WORKER_CONCURRENCY: "2",
      },
    },
    {
      name: "pm-bot",
      script: "npx",
      args: "--yes tsx src/bot/index.ts",
      instances: 1,
      exec_mode: "fork",
      autorestart: true,
      max_memory_restart: "512M",
      env: {
        NODE_ENV: "production",
      },
    },
    {
      name: "pm-stt",
      script: "scripts/stt-server.py",
      interpreter: "/opt/pm-whisper/bin/python",
      instances: 1,
      exec_mode: "fork",
      autorestart: true,
      max_memory_restart: "1500M",
      env: {
        STT_PORT: "3019",
        STT_MODEL: "small",
        STT_IDLE_SECONDS: "1800",
      },
    },
  ],
};
