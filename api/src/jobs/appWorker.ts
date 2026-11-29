import { Worker, type Job } from "bullmq";
import IORedis from "ioredis";
import config from "../config/config";
import { prisma } from "../config/prismaClient";
import { runAiSchedule } from "../services/aiScheduleService";
import { evaluateAlerts } from "../services/alertService";
import { notify } from "../services/notificationService";
import { sendDueReminders } from "../services/todoService";
import { indexPage, syncIndex } from "../services/semanticService";
import { syncDatabasesOf } from "../services/databaseFeedService";

// Jobs run by the API process (queue "app", see config/queue.ts). Handlers are registered by
// name; each feature adds its own.

export type AppJobHandler = (job: Job) => Promise<unknown>;

export const appJobHandlers: Record<string, AppJobHandler> = {
  /** Sent by the scraping worker when a scheduler run ends. */
  "scheduler-run": async (job) => {
    const { schedulerId, newlyFailing = [] } = job.data as { schedulerId: number; newlyFailing?: FailingUrl[] };
    const alerts = await evaluateAlerts(schedulerId);
    if (newlyFailing.length) await notifyFailures(schedulerId, newlyFailing);
    const databases = await syncDatabasesOf(schedulerId);
    return { alerts, failing: newlyFailing.length, databases };
  },
  /** Every 5 minutes: to-do reminders that are due. */
  "todo-reminders": async () => ({ sent: await sendDueReminders() }),
  /** A page changed: its passages are embedded again (semantic search). */
  "embed-page": async (job) => ({ embedded: await indexPage(Number((job.data as { documentId?: unknown }).documentId)) }),
  /** Every 30 minutes and on demand: pages not indexed yet or changed since. */
  "embed-sync": async () => ({ embedded: await syncIndex() }),
  /** A scheduled assistant run (cron of an AiSchedule, or "run now"). */
  "ai-schedule": async (job) => ({ result: await runAiSchedule((job.data as { aiScheduleId: number }).aiScheduleId) }),
};

interface FailingUrl {
  id: number;
  url: string;
  error: string;
}

/**
 * URLs of a scheduler that failed several runs in a row (retries included): administrators
 * and the users watching the scheduler with an alert are told, in the app and by email.
 */
export const notifyFailures = async (schedulerId: number, failing: FailingUrl[]) => {
  const scheduler = await prisma.scrapingScheduler.findUnique({ where: { id: schedulerId }, select: { title: true } });
  if (!scheduler) return;
  const [admins, watchers] = await Promise.all([
    prisma.user.findMany({ where: { role: "ADMIN" }, select: { id: true } }),
    prisma.schedulerAlert.findMany({ where: { schedulerId, active: true }, select: { userId: true }, distinct: ["userId"] }),
  ]);
  const recipients = new Set([...admins.map((user) => user.id), ...watchers.map((alert) => alert.userId)]);
  const title = `« ${scheduler.title} » : ${failing.length} URL ${failing.length > 1 ? "échouent" : "échoue"} depuis 3 exécutions`;
  const body = failing.map(({ url, error }) => `${url}${error ? ` : ${error}` : ""}`).join("\n");
  for (const userId of recipients) await notify(userId, { title, body, link: `/scraping-scheduler/${schedulerId}`, email: true, kind: "failure" });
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
