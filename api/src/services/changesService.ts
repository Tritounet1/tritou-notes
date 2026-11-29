import { prisma } from "../config/prismaClient";
import { notFound } from "../utils/httpError";
import { isScrapeResult } from "../utils/scrapeResult";
import { itemKey, itemLabel, itemsOf, textOf, toNumber, type ScrapedItem } from "../utils/scrapeItems";

// What the last run of a scheduler changed, URL by URL: items that appeared, disappeared, or
// whose fields changed (numbers with their variation) — compared with the run before.

const MAX_ITEMS = 50;

export interface FieldChange {
  field: string;
  before: string;
  after: string;
  /** Variation in % for numbers. */
  percent: number | null;
}

export interface ItemSummary {
  label: string;
  link: string | null;
}

export interface UrlChanges {
  url: string;
  at: string | null;
  previousAt: string | null;
  added: ItemSummary[];
  removed: ItemSummary[];
  changed: (ItemSummary & { changes: FieldChange[] })[];
  unchanged: number;
}

const linkOf = (item: ScrapedItem) => {
  const link = textOf(item.url ?? item.href ?? item.link ?? item.lien);
  return /^https?:\/\//.test(link) ? link : null;
};

const scalarFields = (item: ScrapedItem) =>
  Object.entries(item).filter(([key, value]) => !key.startsWith("_") && key !== "url" && (typeof value !== "object" || value === null || Array.isArray(value)));

const keyed = (items: ScrapedItem[]) => new Map(items.map((item, index) => [itemKey(item, index), item]));

/** Changes between two results of the same URL. */
export const compareResults = (url: string, previous: unknown, current: unknown, itemsPath?: string): Omit<UrlChanges, "at" | "previousAt"> => {
  const before = keyed(itemsOf(previous, url, itemsPath));
  const after = keyed(itemsOf(current, url, itemsPath));
  const summary = (item: ScrapedItem): ItemSummary => ({ label: itemLabel(item), link: linkOf(item) });
  const added = [...after].filter(([key]) => !before.has(key)).map(([, item]) => summary(item));
  const removed = [...before].filter(([key]) => !after.has(key)).map(([, item]) => summary(item));
  const changed: UrlChanges["changed"] = [];
  let unchanged = 0;
  for (const [key, item] of after) {
    const old = before.get(key);
    if (!old) continue;
    const changes: FieldChange[] = [];
    for (const [field, value] of scalarFields(item)) {
      const [x, y] = [textOf(old[field]), textOf(value)];
      if (x === y) continue;
      const [a, b] = [toNumber(old[field]), toNumber(value)];
      changes.push({ field, before: x, after: y, percent: Number.isFinite(a) && Number.isFinite(b) && a !== 0 ? Math.round(((b - a) / Math.abs(a)) * 1000) / 10 : null });
    }
    if (changes.length) changed.push({ ...summary(item), changes });
    else unchanged += 1;
  }
  return { url, added: added.slice(0, MAX_ITEMS), removed: removed.slice(0, MAX_ITEMS), changed: changed.slice(0, MAX_ITEMS), unchanged };
};

/** The last run of each URL of a scheduler compared with the run before it. */
export const schedulerChanges = async (schedulerId: number) => {
  const scheduler = await prisma.scrapingScheduler.findUnique({
    where: { id: schedulerId },
    select: { id: true, title: true, display: true, InstanceScrapes: { select: { id: true, url: true, response: true, last_update: true }, orderBy: { created_at: "asc" }, take: 50 } },
  });
  if (!scheduler) throw notFound("Planificateur introuvable");
  const itemsPath = (scheduler.display as { items?: string } | null)?.items;
  const urls: UrlChanges[] = [];
  for (const instance of scheduler.InstanceScrapes) {
    // The current result (or, after a failure, the last good one) and the good one before it.
    const archived = await prisma.instanceScrapeHistory.findMany({
      where: { instanceScrapeId: instance.id, status: "FINISHED" },
      orderBy: { created_at: "desc" },
      take: 2,
      select: { response: true, created_at: true },
    });
    const runs = isScrapeResult(instance.response) ? [{ response: instance.response, created_at: instance.last_update }, ...archived] : archived;
    if (runs.length < 2) {
      urls.push({ url: instance.url, at: runs[0]?.created_at.toISOString() ?? null, previousAt: null, added: [], removed: [], changed: [], unchanged: 0 });
      continue;
    }
    urls.push({ ...compareResults(instance.url, runs[1].response, runs[0].response, itemsPath), at: runs[0].created_at.toISOString(), previousAt: runs[1].created_at.toISOString() });
  }
  return { id: scheduler.id, title: scheduler.title, urls };
};

const MAX_CSV_RUNS = 2000;
const MAX_CSV_COLUMNS = 40;

const csvField = (value: string) => (/[",;\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);

/** Every scraped item of a scheduler's runs (newest first) as CSV: date, URL, item, then its fields. */
export const schedulerHistoryCsv = async (schedulerId: number) => {
  const scheduler = await prisma.scrapingScheduler.findUnique({
    where: { id: schedulerId },
    select: { display: true, InstanceScrapes: { select: { id: true, url: true, response: true, last_update: true } } },
  });
  if (!scheduler) throw notFound("Planificateur introuvable");
  const itemsPath = (scheduler.display as { items?: string } | null)?.items;
  const archived = await prisma.instanceScrapeHistory.findMany({
    where: { scrapingSchedulerId: schedulerId, status: "FINISHED" },
    orderBy: { created_at: "desc" },
    take: MAX_CSV_RUNS,
    select: { url: true, response: true, created_at: true },
  });
  const runs = [
    ...scheduler.InstanceScrapes.filter((instance) => isScrapeResult(instance.response)).map((instance) => ({ url: instance.url, response: instance.response, created_at: instance.last_update })),
    ...archived,
  ].sort((a, b) => b.created_at.getTime() - a.created_at.getTime());
  const rows = runs.flatMap((run) => itemsOf(run.response, run.url, itemsPath).map((item) => ({ at: run.created_at, url: run.url, item })));
  const columns: string[] = [];
  for (const { item } of rows) for (const [field] of scalarFields(item)) if (!columns.includes(field) && columns.length < MAX_CSV_COLUMNS) columns.push(field);
  const lines = [
    ["date", "url", "élément", ...columns].map(csvField).join(","),
    ...rows.map(({ at, url, item }) => [at.toISOString(), url, itemLabel(item), ...columns.map((field) => textOf(item[field]))].map(csvField).join(",")),
  ];
  return lines.join("\n") + "\n";
};
