/**
 * PM2 Production Process Manager Config (3 Independent Services)
 * - web:    Next.js production dashboard & /api/* server
 * - worker: BullMQ Redis async sandbox & 3-agent pipeline worker
 * - bot:    24/7 Discord Gateway control plane bot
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
  ],
};
