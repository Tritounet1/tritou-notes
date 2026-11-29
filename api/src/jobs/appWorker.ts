import { Worker, type Job } from "bullmq";
import IORedis from "ioredis";
import config from "../config/config";
import { evaluateAlerts } from "../services/alertService";

// Jobs run by the API process (queue "app", see config/queue.ts). Handlers are registered by
// name; each feature adds its own.

export type AppJobHandler = (job: Job) => Promise<unknown>;

export const appJobHandlers: Record<string, AppJobHandler> = {
  /** Sent by the scraping worker when a scheduler run ends. */
  "scheduler-run": async (job) => {
    const { schedulerId } = job.data as { schedulerId: number };
    return { alerts: await evaluateAlerts(schedulerId) };
  },
};

export const startAppWorker = () => {
  const connection = new IORedis({ ...config.redis, maxRetriesPerRequest: null });
  const worker = new Worker(
    "app",
    async (job) => {
      const handler = appJobHandlers[job.name];
      if (!handler) return console.warn("Unknown app job:", job.name);
      return handler(job);
    },
    { connection, concurrency: 2 },
  );
  worker.on("failed", (job, error) => console.error(`App job ${job?.name} (${job?.id}) failed:`, error.message));
  return worker;
};
