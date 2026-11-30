import { Worker } from "bullmq";
import { OUTLINE_CODE } from "./scraping/outline";
import { MAX_PAGES } from "./utils/pagination";
import dotenv from "dotenv";
import { existsSync, writeFileSync } from "node:fs";
dotenv.config();

import IORedis from "ioredis";
import puppeteer from "puppeteer-extra";
import type { Browser } from "puppeteer";
import StealthPlugin from "puppeteer-extra-plugin-stealth";
import config from "./config/config";
import { prisma } from "./config/prismaClient";
import { assertConfig } from "./config/validateConfig";
import { appQueue } from "./config/queue";
import { nextCronRun } from "./utils/cronSchedule";
import type { Prisma } from "./generated/prisma/client";
import { guardPageRequests } from "./scraping/networkGuard";
import { runScraperCode, ScraperTimeoutError } from "./scraping/sandbox";
import { isScrapeResult } from "./utils/scrapeResult";

assertConfig("worker", {});

const connection = new IORedis({ ...config.redis, maxRetriesPerRequest: null });

puppeteer.use(StealthPlugin());

const sleep = (ms: number): Promise<void> => {
  return new Promise((resolve) => setTimeout(resolve, ms));
};

const NAVIGATION_TIMEOUT_MS = 45_000;
/** Whole scrape of one URL (launch, navigation, settle, code): past it, Chromium is killed. */
const SCRAPE_DEADLINE_MS = Number(process.env.SCRAPE_DEADLINE_MS ?? 120_000);
const RENDERER_HEAP_MB = 512;
// Time left for client-side rendering after the network settles (0 in tests).
const SETTLE_MS = Number(process.env.SCRAPER_SETTLE_MS ?? 3000);

// Chromium's own sandbox (user namespaces) confines a compromised renderer. In Docker it needs
// the seccomp profile docker/worker/seccomp-chromium.json. CHROMIUM_SANDBOX: "auto" (default)
// falls back to --no-sandbox with a warning when it cannot start, "required" refuses to, "off"
// never uses it.
const SANDBOX_MODE = process.env.CHROMIUM_SANDBOX ?? "auto";
let sandboxed = SANDBOX_MODE !== "off";

const launchBrowser = async (): Promise<Browser> => {
  const executablePath = process.env.PUPPETEER_EXECUTABLE_PATH || undefined;
  // Checked first: a wrong path must not pass for a sandbox failure and turn the sandbox off.
  if (executablePath && !existsSync(executablePath)) {
    throw new Error(`Chromium not found at PUPPETEER_EXECUTABLE_PATH=${executablePath} (the worker image installs it at /usr/bin/chromium).`);
  }
  const launch = (sandbox: boolean) =>
    puppeteer.launch({
      headless: true,
      executablePath,
      // Renderer heap capped: a scraper building a huge result crashes its tab, not the worker.
      args: ["--start-maximized", `--js-flags=--max-old-space-size=${RENDERER_HEAP_MB}`, ...(sandbox ? [] : ["--no-sandbox", "--disable-setuid-sandbox"])],
    });
  if (!sandboxed) return launch(false);
  try {
    return await launch(true);
  } catch (error) {
    if (SANDBOX_MODE === "required") throw error;
    console.warn(
      "WARNING: Chromium cannot start with its sandbox (missing seccomp profile docker/worker/seccomp-chromium.json?). " +
        "Scraping continues WITHOUT it; set CHROMIUM_SANDBOX=required to refuse.",
      error,
    );
    sandboxed = false;
    return launch(false);
  }
};

/**
 * Loads `url` in Chromium and runs the scraper code on it. Without `renderJs` (the scraper's
 * "browser" option off) the page's own JavaScript is disabled: the code sees the HTML as served,
 * faster, with the same sandbox and network guard. The whole scrape is bounded in time.
 */
const scrapeWithBrowser = async (url: string, code: string, renderJs: boolean, pagination: Pagination = { selector: null, maxPages: 1 }) => {
  let browser: Browser | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Each followed page adds time (up to five pages' worth).
  const limit = SCRAPE_DEADLINE_MS + Math.min(pagination.maxPages - 1, 4) * (SCRAPE_DEADLINE_MS / 2);
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Scrape interrompu : plus de ${limit / 1000} s.`)), limit);
  });
  try {
    return await Promise.race([scrapePage(url, code, renderJs, (launched) => (browser = launched), pagination), deadline]);
  } catch (error) {
    // A scraper stuck in a loop, or a scrape past its deadline: kill Chromium instead of waiting.
    if (error instanceof ScraperTimeoutError || error instanceof Error && error.message.startsWith("Scrape interrompu")) browser?.process()?.kill("SIGKILL");
    // Keep the real cause: it is stored as the instance's error.
    throw error;
  } finally {
    clearTimeout(timer);
    await browser?.close().catch(() => {});
  }
};

interface Pagination {
  /** CSS selector of the "next page" link, or null. */
  selector: string | null;
  maxPages: number;
}

const scrapePage = async (url: string, code: string, renderJs: boolean, onLaunch: (browser: Browser) => void, pagination: Pagination = { selector: null, maxPages: 1 }) => {
  const browser = await launchBrowser();
  onLaunch(browser);

  const page = await browser.newPage();
  // Only public http(s) addresses, for the page itself, its redirects and sub-resources.
  await guardPageRequests(page);

  await page.setUserAgent(
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  );

  await page.setViewport({ width: 1920, height: 1080 });

  await page.setExtraHTTPHeaders({
    "Accept-Language": "fr-FR,fr;q=0.9,en-US;q=0.8,en;q=0.7",
  });

  if (!renderJs) await page.setJavaScriptEnabled(false);
  const open = async (target: string) => {
    if (renderJs) {
      await page.goto(target, { waitUntil: "networkidle2", timeout: NAVIGATION_TIMEOUT_MS });
      await sleep(SETTLE_MS);
    } else {
      await page.goto(target, { waitUntil: "domcontentloaded", timeout: NAVIGATION_TIMEOUT_MS });
    }
  };
  await open(url);

  // The scraper code runs in the page's isolated world, never in this Node process.
  const result = await runScraperCode(page, code);
  if (!pagination.selector || pagination.maxPages <= 1 || !Array.isArray(result)) {
    return { url: url, ...(result as Prisma.InputJsonObject | null) };
  }

  // Pagination: follow the "next page" link and add each page's items (same guard, same code).
  const items: unknown[] = [...result];
  const visited = new Set([page.url()]);
  for (let pageNumber = 2; pageNumber <= Math.min(pagination.maxPages, MAX_PAGES); pageNumber++) {
    // Read in the scraper sandbox (Cheerio), which works with the page's JavaScript off too.
    const next = String((await runScraperCode(page, `result = $(${JSON.stringify(pagination.selector)}).first().attr("href") || "";`).catch(() => "")) ?? "");
    if (!next) break;
    let target: string;
    try {
      target = new URL(next, page.url()).toString();
    } catch {
      break;
    }
    if (!/^https?:/.test(target) || visited.has(target)) break;
    visited.add(target);
    await open(target);
    const pageResult = await runScraperCode(page, code);
    if (!Array.isArray(pageResult) || !pageResult.length) break;
    items.push(...pageResult);
  }
  return { url: url, ...(items as unknown as Prisma.InputJsonObject) };
};

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

type InstanceRow = { id: number; url: string; response: Prisma.JsonValue | null; last_update?: Date };

/** Moves the current result to the history before it is replaced (errors are archived when they happen). */
const archiveResult = async (instance: InstanceRow, schedulerId: number | null) => {
  if (!isScrapeResult(instance.response)) return;
  await prisma.instanceScrapeHistory.create({
    data: {
      url: instance.url,
      response: instance.response as Prisma.InputJsonValue,
      status: "FINISHED",
      instanceScrapeId: instance.id,
      scrapingSchedulerId: schedulerId,
      // Dated when it was scraped (not when it is replaced): history charts plot it there.
      ...(instance.last_update && { created_at: instance.last_update }),
    },
  });
};

/** Keeps the last good result in the history, logs the error there once, and shows it on the instance. */
const recordFailure = async (instance: InstanceRow, schedulerId: number | null, error: unknown) => {
  const response = { error: errorMessage(error) };
  try {
    await archiveResult(instance, schedulerId);
    await prisma.instanceScrapeHistory.create({
      data: { url: instance.url, response, status: "ERROR", instanceScrapeId: instance.id, scrapingSchedulerId: schedulerId },
    });
    await prisma.instanceScrape.update({ where: { id: instance.id }, data: { status: "ERROR", last_update: new Date(), response } });
  } catch (recordError) {
    console.error(`Could not record the failure of instance ${instance.id}:`, recordError);
  }
};

/**
 * Describes a page's structure for the assistant (inspect_page): the outline code runs in the
 * same sandbox as scrapers, with JavaScript rendering; no scraper is needed, nothing is archived.
 */
const inspectInstance = async (instanceId: number) => {
  const instance = await prisma.instanceScrape.findFirst({ where: { id: instanceId } });
  if (!instance) return;
  await prisma.instanceScrape.update({ where: { id: instanceId }, data: { status: "WORKING", last_update: new Date() } });
  try {
    const response = await scrapeWithBrowser(instance.url, OUTLINE_CODE, true);
    await prisma.instanceScrape.update({ where: { id: instanceId }, data: { status: "FINISHED", last_update: new Date(), response } });
  } catch (error) {
    await prisma.instanceScrape.update({ where: { id: instanceId }, data: { status: "ERROR", last_update: new Date(), response: { error: errorMessage(error) } } }).catch(() => {});
  }
};

/** Extra attempts for a scheduler URL that fails, and the wait before each one. */
const RETRIES = Number(process.env.SCRAPE_RETRIES ?? 2);
const RETRY_DELAY_MS = Number(process.env.SCRAPE_RETRY_DELAY_MS ?? 30_000);
/** Failed runs in a row after which a URL is reported (once, when the count is reached). */
const FAILURE_THRESHOLD = 3;

/**
 * Scrapes one URL. A failure is recorded (history, instance in ERROR, failure count) only on
 * the `final` attempt: retries before it leave no trace.
 */
const scrapeInstance = async (instanceId: number, schedulerId: number | null, final = true) => {
  const instance = await prisma.instanceScrape.findFirst({ where: { id: instanceId } });
  // Deleted meanwhile: nothing to record.
  if (!instance) throw new Error(`Instance de scrape ${instanceId} introuvable.`);

  await prisma.instanceScrape.update({
    where: { id: instanceId },
    data: { status: "WORKING", last_update: new Date() },
  });
  console.log("Start scraping for instance: ", instance.id);

  try {
    // The scraper chosen when the URL was added (run_scrape) if it still applies, else the
    // oldest active scraper covering the site: never an arbitrary one.
    const covering = { base_url: { has: new URL(instance.url).origin }, status: "ACTIVE" as const };
    const scraper =
      (instance.scraperId ? await prisma.scraper.findFirst({ where: { id: instance.scraperId, ...covering } }) : null) ??
      (await prisma.scraper.findFirst({ where: covering, orderBy: { id: "asc" } }));
    if (!scraper) throw new Error("Aucun scraper actif ne couvre ce site.");

    await prisma.instanceScrape.update({ where: { id: instanceId }, data: { scraperId: scraper.id } });
    if (!scraper.code) throw new Error("Le scraper n’a pas de code.");

    const response = await scrapeWithBrowser(instance.url, scraper.code, scraper.browser, { selector: scraper.next_page_selector ?? null, maxPages: scraper.max_pages ?? 1 });

    await archiveResult(instance, schedulerId);
    await prisma.instanceScrape.update({
      where: { id: instanceId },
      data: { status: "FINISHED", last_update: new Date(), response, consecutive_failures: 0 },
    });
    console.log("Finish scraping for instance: ", instance.id);
  } catch (error) {
    if (final) {
      await recordFailure(instance, schedulerId, error);
      if (schedulerId !== null) {
        await prisma.instanceScrape.update({ where: { id: instance.id }, data: { consecutive_failures: { increment: 1 } } }).catch(() => {});
      }
    }
    throw error;
  }
};

/** Scrapes a scheduler URL, trying again (RETRIES times, RETRY_DELAY_MS apart) when it fails. */
const scrapeWithRetries = async (instanceId: number, schedulerId: number) => {
  for (let attempt = 0; ; attempt++) {
    const final = attempt >= RETRIES;
    try {
      return await scrapeInstance(instanceId, schedulerId, final);
    } catch (error) {
      if (final) throw error;
      console.log(`Retrying instance ${instanceId} (${attempt + 1}/${RETRIES}): ${errorMessage(error)}`);
      await sleep(RETRY_DELAY_MS);
    }
  }
};

/**
 * Runs every URL of a scheduler. `manual`: asked from the app or the assistant ("Lancer
 * maintenant"): it also runs a deactivated scheduler, which stays deactivated afterwards, and
 * leaves the next scheduled run as it is.
 */
const runScheduler = async (schedulerId: number, manual = false) => {
  console.log(`Start ${manual ? "manual" : "scheduled"} scraping for scheduler: `, schedulerId);
  const before = manual ? await prisma.scrapingScheduler.findUnique({ where: { id: schedulerId }, select: { status: true } }) : null;
  try {
    // Deactivated meanwhile (its job fired anyway): nothing to run. Never twice at once.
    const started = await prisma.scrapingScheduler.updateMany({
      where: { id: schedulerId, status: manual ? { not: "RUNNING" } : { notIn: ["DESACTIVATE", "RUNNING"] } },
      data: { status: "RUNNING", last_run_at: new Date() },
    });
    if (started.count === 0) return;

    const instances = await prisma.instanceScrape.findMany({ where: { scrapingSchedulerId: schedulerId } });
    console.log(`Found ${instances.length} instances for scheduler ${schedulerId}`);

    let failures = 0;
    for (const instance of instances) {
      // A failed URL is recorded on its instance; the others still run.
      await scrapeWithRetries(instance.id, schedulerId).catch((error) => {
        failures += 1;
        console.log(`Error scraping instance ${instance.id}: `, errorMessage(error));
      });
    }

    const scheduler = await prisma.scrapingScheduler.findUnique({ where: { id: schedulerId } });
    // Only a scheduler still RUNNING gets its run result: one deactivated during the run stays so.
    await prisma.scrapingScheduler.updateMany({
      where: { id: schedulerId, status: "RUNNING" },
      data: {
        status: before?.status === "DESACTIVATE" ? "DESACTIVATE" : failures > 0 ? "ERROR" : "ACTIVATE",
        update_at: new Date(),
        ...(!manual && { next_run_at: scheduler?.cron_expression ? nextCronRun(scheduler.cron_expression) : null }),
      },
    });
    // URLs that just reached FAILURE_THRESHOLD failed runs in a row are reported once.
    const newlyFailing = await prisma.instanceScrape.findMany({
      where: { scrapingSchedulerId: schedulerId, consecutive_failures: FAILURE_THRESHOLD },
      select: { id: true, url: true, response: true },
    });
    // Alerts and failure notifications are handled by the API (it holds the mail settings).
    await appQueue.add("scheduler-run", {
      schedulerId,
      failures,
      newlyFailing: newlyFailing.map((instance) => ({ id: instance.id, url: instance.url, error: String((instance.response as { error?: unknown } | null)?.error ?? "") })),
    }).catch((error) => console.error("Could not queue the alerts:", errorMessage(error)));
    console.log("Finish scheduled scraping for scheduler: ", schedulerId);
  } catch (error) {
    await prisma.scrapingScheduler
      .updateMany({ where: { id: schedulerId, status: "RUNNING" }, data: { status: before?.status === "DESACTIVATE" ? "DESACTIVATE" : "ERROR", update_at: new Date() } })
      .catch((recordError) => console.error(`Could not mark scheduler ${schedulerId} as failed:`, recordError));
    throw error;
  }
};

/**
 * A worker stopped mid-job (crash, out of memory, redeploy) leaves rows WORKING / RUNNING
 * forever. Only one worker runs, so at startup any such row is stale: mark it as failed.
 */
const recoverInterruptedWork = async () => {
  const interrupted = new Error("Interrompu : le worker s’est arrêté pendant le scrape.");
  for (const instance of await prisma.instanceScrape.findMany({ where: { status: "WORKING" } })) {
    await recordFailure(instance, instance.scrapingSchedulerId, interrupted);
  }
  await prisma.scrapingScheduler.updateMany({ where: { status: "RUNNING" }, data: { status: "ERROR", update_at: new Date() } });
};

console.log("Start worker for scraping queue.");

// Errors are rethrown so BullMQ marks the job as failed (kept in Redis, see config/queue.ts).
const worker = new Worker(
  "scrape",
  async (job) => {
    if (job.data.schedulerId) return runScheduler(job.data.schedulerId, Boolean(job.data.manual));
    if (job.data.id) return scrapeInstance(job.data.id, null);
    if (job.data.inspectId) return inspectInstance(job.data.inspectId);
    console.log("Unknown job type: ", job.name, job.data);
  },
  { connection, concurrency: 1, autorun: false },
);

// Liveness for the container healthcheck: written while the event loop runs (scraper code
// runs in Chromium, so a stuck scraper does not stop it).
const HEARTBEAT_FILE = process.env.WORKER_HEARTBEAT_FILE ?? "/tmp/worker-heartbeat";
const beat = () => {
  try {
    writeFileSync(HEARTBEAT_FILE, String(Date.now()));
  } catch (error) {
    console.error("Could not write the worker heartbeat:", error);
  }
};
beat();
setInterval(beat, 30_000).unref();

recoverInterruptedWork()
  .catch((error) => console.error("Could not recover interrupted jobs:", error))
  .finally(() => void worker.run());
