import type { Prisma } from "../generated/prisma/client";
import { prisma } from "../config/prismaClient";
import { assertScrapableUrl } from "../scraping/networkGuard";
import { httpError } from "../utils/httpError";
import { parseSchedulerDisplay } from "../utils/schedulerDisplay";
import { assertValidCron } from "./schedulerService";

// Scrapers and schedulers as JSON, to back them up or move them to another instance. Imported
// ones are always disabled: imported code never runs before someone reviews and enables it.

export const SCRAPERS_FORMAT = "tritou-notes-scrapers";
export const SCHEDULERS_FORMAT = "tritou-notes-schedulers";
const MAX_ITEMS = 200;
const MAX_URLS = 500;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

const text = (value: unknown, field: string, max: number, required = false) => {
  if (value === undefined || value === null) {
    if (required) throw httpError(`« ${field} » est requis.`);
    return null;
  }
  if (typeof value !== "string") throw httpError(`« ${field} » doit être un texte.`);
  if (required && !value.trim()) throw httpError(`« ${field} » est requis.`);
  if (value.length > max) throw httpError(`« ${field} » dépasse ${max} caractères.`);
  return value;
};

/** A JSON value kept as-is (display template), size limited. */
const json = (value: unknown, field: string) => {
  if (value === undefined || value === null) return null;
  if (!isObject(value)) throw httpError(`« ${field} » doit être un objet.`);
  if (JSON.stringify(value).length > 100_000) throw httpError(`« ${field} » est trop volumineux.`);
  return value as Prisma.InputJsonValue;
};

const items = (body: unknown, format: string, key: string) => {
  if (!isObject(body) || body.format !== format) throw httpError(`Fichier non reconnu : un export « ${format} » est attendu.`);
  const list = body[key];
  if (!Array.isArray(list) || !list.length) throw httpError("Le fichier ne contient rien à importer.");
  if (list.length > MAX_ITEMS) throw httpError(`${MAX_ITEMS} éléments au maximum par import.`);
  return list.map((item, index) => {
    if (!isObject(item)) throw httpError(`Élément ${index + 1} invalide.`);
    return item;
  });
};

/** "Nom" → "Nom (importé)", "Nom (importé 2)"… when the name is taken. */
const freeName = (name: string, taken: Set<string>) => {
  let candidate = name;
  for (let n = 1; taken.has(candidate); n++) candidate = `${name} (importé${n > 1 ? ` ${n}` : ""})`;
  taken.add(candidate);
  return candidate;
};

export const exportScrapers = async () => ({
  format: SCRAPERS_FORMAT,
  version: 1,
  exported_at: new Date().toISOString(),
  scrapers: await prisma.scraper.findMany({
    select: { name: true, description: true, code: true, browser: true, next_page_selector: true, max_pages: true, base_url: true, display_template: true },
    orderBy: { id: "asc" },
  }),
});

export const importScrapers = async (body: unknown) => {
  const list = items(body, SCRAPERS_FORMAT, "scrapers").map((item, index) => {
    const at = `scraper ${index + 1}`;
    const baseUrl = item.base_url ?? [];
    if (!Array.isArray(baseUrl) || baseUrl.length > 50) throw httpError(`${at} : « base_url » doit être une liste (50 au plus).`);
    const maxPages = item.max_pages ?? 1;
    if (!Number.isInteger(maxPages) || (maxPages as number) < 1 || (maxPages as number) > 20) throw httpError(`${at} : « max_pages » doit être entre 1 et 20.`);
    if (item.browser !== undefined && typeof item.browser !== "boolean") throw httpError(`${at} : « browser » doit être un booléen.`);
    return {
      name: text(item.name, `${at} › name`, 200, true)!.trim(),
      description: text(item.description, `${at} › description`, 5000) ?? "",
      code: text(item.code, `${at} › code`, 500_000) ?? "",
      browser: item.browser === true,
      next_page_selector: text(item.next_page_selector, `${at} › next_page_selector`, 500)?.trim() || null,
      max_pages: maxPages as number,
      base_url: baseUrl.map((url) => {
        try {
          return assertScrapableUrl(String(url));
        } catch {
          throw httpError(`${at} : URL refusée « ${String(url).slice(0, 100)} ».`);
        }
      }),
      display_template: json(item.display_template, `${at} › display_template`),
    };
  });
  const taken = new Set((await prisma.scraper.findMany({ select: { name: true } })).map((scraper) => scraper.name));
  const created = await prisma.$transaction(
    list.map(({ display_template, ...scraper }) =>
      prisma.scraper.create({ data: { ...scraper, name: freeName(scraper.name, taken), status: "DISABLE", ...(display_template !== null && { display_template }) }, select: { id: true, name: true } }),
    ),
  );
  return { created };
};

export const exportSchedulers = async () => {
  const schedulers = await prisma.scrapingScheduler.findMany({
    select: { title: true, description: true, cron_expression: true, display: true, InstanceScrapes: { select: { url: true }, orderBy: { id: "asc" } } },
    orderBy: { id: "asc" },
  });
  return {
    format: SCHEDULERS_FORMAT,
    version: 1,
    exported_at: new Date().toISOString(),
    schedulers: schedulers.map(({ InstanceScrapes, ...scheduler }) => ({ ...scheduler, urls: [...new Set(InstanceScrapes.map((instance) => instance.url))] })),
  };
};

export const importSchedulers = async (body: unknown) => {
  const list = items(body, SCHEDULERS_FORMAT, "schedulers").map((item, index) => {
    const at = `planificateur ${index + 1}`;
    const cron = text(item.cron_expression, `${at} › cron_expression`, 100)?.trim() || null;
    if (cron) assertValidCron(cron);
    let display: Prisma.InputJsonValue | null = null;
    if (item.display !== undefined && item.display !== null) {
      try {
        display = parseSchedulerDisplay(item.display) as unknown as Prisma.InputJsonValue;
      } catch (error) {
        throw httpError(`${at} : affichage invalide (${error instanceof Error ? error.message : "format inconnu"}).`);
      }
    }
    const urls = item.urls ?? [];
    if (!Array.isArray(urls) || urls.length > MAX_URLS) throw httpError(`${at} : « urls » doit être une liste (${MAX_URLS} au plus).`);
    return {
      title: text(item.title, `${at} › title`, 200, true)!.trim(),
      description: text(item.description, `${at} › description`, 5000),
      cron_expression: cron,
      display,
      urls: [...new Set(urls.map((url) => {
        try {
          return assertScrapableUrl(String(url));
        } catch {
          throw httpError(`${at} : URL refusée « ${String(url).slice(0, 100)} ».`);
        }
      }))],
    };
  });
  const created = await prisma.$transaction(
    list.map(({ urls, display, ...scheduler }) =>
      prisma.scrapingScheduler.create({
        data: { ...scheduler, status: "DESACTIVATE", ...(display !== null && { display }), InstanceScrapes: { create: urls.map((url) => ({ url })) } },
        select: { id: true, title: true },
      }),
    ),
  );
  return { created };
};
