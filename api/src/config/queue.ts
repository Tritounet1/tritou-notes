import { Queue } from "bullmq";
import IORedis from "ioredis";
import config from "./config";

const connection = new IORedis({
  host: config.redis.host,
  port: config.redis.port,
  username: config.redis.username,
  password: config.redis.password,
  maxRetriesPerRequest: null,
});

// Finished jobs are trimmed so Redis does not grow forever (results live in PostgreSQL).
export const scrapeQueue = new Queue("scrape", { connection, defaultJobOptions: { removeOnComplete: 100, removeOnFail: 500 } });

/**
 * Work for the API process (it holds the secrets the scraping worker does not): alerts and
 * notifications after a scheduler run, reminders, scheduled assistant runs.
 */
export const appQueue = new Queue("app", { connection, defaultJobOptions: { removeOnComplete: 200, removeOnFail: 500, attempts: 2, backoff: { type: "exponential", delay: 30_000 } } });
