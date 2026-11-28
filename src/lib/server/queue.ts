import { Queue } from "bullmq";
import IORedis from "ioredis";
import { executeThreeAgentPipeline, type TaskPipelineInput } from "./pipeline";
import { withWorkspaceScope } from "./tenant-db";

export const TASK_QUEUE_NAME = "pm-task-execution";

export type TaskExecutionJobPayload = TaskPipelineInput;

export function getRedisUrl(): string {
  return process.env.REDIS_URL?.trim() || "redis://127.0.0.1:6379";
}

export function createRedisConnection(): IORedis {
  return new IORedis(getRedisUrl(), {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
    connectTimeout: 2500,
    retryStrategy(times) {
      if (times > 2) return null;
      return Math.min(times * 250, 1000);
    },
  });
}

async function isRedisReachable(): Promise<boolean> {
  if (process.env.FORCE_INLINE_WORKER === "true") return false;
  const conn = createRedisConnection();
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Redis timeout")), 1500);
      conn.once("ready", () => {
        clearTimeout(timer);
        resolve();
      });
      conn.once("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });
    const pong = await conn.ping();
    return pong === "PONG";
  } catch {
    return false;
  } finally {
    conn.disconnect();
  }
}

/**
 * Enqueues a task execution job onto Redis/BullMQ (`pm-task-execution`) so the standalone
 * worker executes it asynchronously even when the user's browser/PC is off.
 *
 * If Redis is unavailable in local dev, falls back cleanly to an async in-process runner
 * so UI workflows remain testable end-to-end.
 */
export async function enqueueTaskExecution(payload: TaskExecutionJobPayload): Promise<{
  jobId: string;
  transport: "bullmq_redis" | "local_async_fallback";
}> {
  const tenant = withWorkspaceScope(payload.workspaceId);

  if (await isRedisReachable()) {
    const connection = createRedisConnection();
    const queue = new Queue<TaskExecutionJobPayload>(TASK_QUEUE_NAME, {
      connection,
      defaultJobOptions: {
        attempts: 2,
        backoff: { type: "exponential", delay: 3000 },
        removeOnComplete: 50,
        removeOnFail: 50,
      },
    });
    try {
      const job = await queue.add("execute-3-agent-task", payload, {
        jobId: `task-${payload.taskId}-${Date.now()}`,
      });
      await tenant.auditLogs.insert({
        actor: payload.triggeredBy,
        action: "BULLMQ_TASK_ENQUEUED",
        target: `${payload.taskId} (job ${job.id})`,
        metadata: { projectId: payload.projectId, queue: TASK_QUEUE_NAME },
      });
      return { jobId: String(job.id), transport: "bullmq_redis" };
    } finally {
      await queue.close().catch(() => {});
      connection.disconnect();
    }
  }

  // Production deployments can forbid in-process execution so a Redis outage is visible, not masked.
  if (process.env.REQUIRE_REDIS_QUEUE === "true") {
    throw new Error(
      `Task queue unavailable: cannot reach Redis at ${getRedisUrl()}. Start Redis / the pm-worker before dispatching tasks.`
    );
  }

  // Redis unreachable: run the SAME real pipeline in-process (no simulation), logged as such.
  const localJobId = `local-${payload.taskId}-${Date.now()}`;
  await tenant.auditLogs.insert({
    actor: payload.triggeredBy,
    action: "TASK_DISPATCHED_LOCAL_ASYNC",
    target: `${payload.taskId} (${localJobId})`,
    metadata: { projectId: payload.projectId, reason: "Redis unavailable in dev; using async fallback" },
  });

  setImmediate(() => {
    executeThreeAgentPipeline(payload).catch(async (err) => {
      await tenant.alerts
        .insert({
          agentId: null,
          severity: "warning",
          category: "quality_failure",
          title: `Task pipeline failed (${payload.taskId})`,
          description: (err as Error).message,
          resolved: false,
        })
        .catch(() => {});
    });
  });

  return { jobId: localJobId, transport: "local_async_fallback" };
}
