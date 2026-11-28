import fs from "node:fs";
import path from "node:path";
import { UnrecoverableError, Worker } from "bullmq";
import IORedis from "ioredis";

// Auto-load .env when running standalone via `npm run worker:dev`
const envPath = path.resolve(process.cwd(), ".env");
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) {
      process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  }
}

import { PipelineError, executeThreeAgentPipeline } from "../lib/server/pipeline";
import { TASK_QUEUE_NAME, type TaskExecutionJobPayload, getRedisUrl } from "../lib/server/queue";
import { withWorkspaceScope } from "../lib/server/tenant-db";
import { runDueMeetings } from "../lib/server/jarvis-ceo";

const concurrency = Math.max(1, Number(process.env.WORKER_CONCURRENCY || "2"));

async function startWorker() {
  const redisUrl = getRedisUrl();
  console.log(`[pm-worker] Starting BullMQ worker on queue "${TASK_QUEUE_NAME}" (${redisUrl}), concurrency=${concurrency}`);

  const connection = new IORedis(redisUrl, {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
    retryStrategy(times) {
      return Math.min(times * 2000, 10000);
    },
  });

  let lastErrLoggedAt = 0;
  connection.on("error", (err) => {
    const now = Date.now();
    if (now - lastErrLoggedAt < 5000) return;
    lastErrLoggedAt = now;
    const code = (err as { code?: string }).code || "";
    if (code === "ECONNREFUSED" || err.message.includes("ECONNREFUSED")) {
      console.error(
        `[pm-worker] Cannot reach Redis at ${redisUrl} (ECONNREFUSED). Start Redis (e.g. "docker run -d --name pm-redis -p 6379:6379 redis:7-alpine") or set REDIS_URL in .env. Retrying...`
      );
    } else {
      console.error(`[pm-worker] Redis error: ${err.message}`);
    }
  });

  connection.on("ready", () => {
    console.log(`[pm-worker] Connected to Redis (${redisUrl}) and listening for jobs.`);
  });

  const worker = new Worker<TaskExecutionJobPayload>(
    TASK_QUEUE_NAME,
    async (job) => {
      const { workspaceId, projectId, taskId, triggeredBy } = job.data;
      console.log(
        `[pm-worker] Job ${job.id} picked up — workspace=${workspaceId} project=${projectId} task=${taskId}`
      );

      let res;
      try {
        res = await executeThreeAgentPipeline({
          workspaceId,
          projectId,
          taskId,
          triggeredBy,
        });
      } catch (err) {
        // Configuration / QA / reviewer failures cannot succeed on retry — fail the job immediately.
        if (err instanceof PipelineError && !err.retryable) {
          throw new UnrecoverableError(err.message);
        }
        throw err;
      }

      console.log(
        `[pm-worker] Job ${job.id} completed — PR #${res.prNumber} (${res.approvalId}) commit=${res.commitSha.slice(0, 10)} files=${res.filesChanged.length}, mode=${res.sandboxMode}, evidence=${res.evidenceIds.length}`
      );
      return res;
    },
    {
      connection,
      concurrency,
    }
  );

  worker.on("failed", async (job, err) => {
    console.error(`[pm-worker] Job ${job?.id ?? "unknown"} failed:`, err.message);
    // Only alert once the job has no retries left (or is unrecoverable).
    const willRetry =
      Boolean(job) && !(err instanceof UnrecoverableError) && (job?.attemptsMade ?? 0) < (job?.opts.attempts ?? 1);
    if (job?.data?.workspaceId && !willRetry) {
      const tenant = withWorkspaceScope(job.data.workspaceId);
      await tenant.alerts
        .insert({
          agentId: null,
          severity: "warning",
          category: "quality_failure",
          title: `Background worker failed on task ${job.data.taskId}`,
          description: err.message,
          resolved: false,
        })
        .catch(() => {});
    }
  });

  // Jarvis scheduled meetings: run any meeting whose time has come (checked every minute).
  let meetingsBusy = false;
  const meetingTimer = setInterval(() => {
    if (meetingsBusy) return;
    meetingsBusy = true;
    runDueMeetings()
      .then((n) => {
        if (n > 0) console.log(`[pm-worker] Ran ${n} scheduled Jarvis meeting(s).`);
      })
      .catch((err) => console.error("[pm-worker] Scheduled meetings check failed:", (err as Error).message))
      .finally(() => {
        meetingsBusy = false;
      });
  }, 60_000);

  const shutdown = async (signal: string) => {
    clearInterval(meetingTimer);
    console.log(`[pm-worker] Received ${signal}, shutting down gracefully...`);
    await worker.close();
    connection.disconnect();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

startWorker().catch((err) => {
  console.error("[pm-worker] Fatal startup error:", err);
  process.exit(1);
});
