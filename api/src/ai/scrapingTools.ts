import { randomUUID } from "node:crypto";
import { prisma } from "../config/prismaClient";
import type { Prisma } from "../generated/prisma/client";
import { assertScrapableUrl } from "../scraping/networkGuard";
import { createInstance } from "../services/instanceService";
import { scrapeQueue } from "../config/queue";
import { assertValidCron, deleteScheduler, runSchedulerNow, updateScheduler } from "../services/schedulerService";
import { DISPLAY_GUIDE } from "../utils/schedulerDisplay";
import { MAX_PAGES, parsePagination } from "../utils/pagination";
import { schedulerChanges } from "../services/changesService";
import { ALERT_OPERATORS, describeAlert, parseAlert } from "../services/alertService";
import { count, label, positiveInt, requireAdmin, requirePermission, string, ToolError, type Tool, type ToolContext } from "./toolKit";

// Scrapers, schedulers and instances: the assistant can do everything the Scraping pages do,
// through the same services as the REST API (so scheduler jobs stay in sync).

const TEMPLATE_TYPES = ["title", "text", "image", "link", "badge", "date"] as const;
const INSTANCE_STATUSES = ["IN_QUEUE", "STARTING", "WORKING", "FINISHED", "ERROR"] as const;
const MAX_WAIT_SECONDS = 60;

const SCRAPER_FORMAT =
  "Le code d’un scraper (modifiable par les administrateurs seulement) est du JavaScript synchrone exécuté dans un monde isolé de la page scrapée, avec `$` (Cheerio chargé avec le HTML de la page) " +
  "et `result`, à assigner : un objet (une carte) ou un tableau d’objets (une carte par élément), ex. " +
  "`result = $(\".item\").map((i, el) => ({ title: $(el).find(\"h2\").text().trim(), price: $(el).find(\".price\").text() })).get();`. " +
  "Pas de console, fetch, await ni timers. `display_template` liste des blocs { type: title|text|image|link|badge|date, field: clé de result, label? }.";

const findScraper = async (value: unknown) => {
  const scraper = await prisma.scraper.findUnique({ where: { id: positiveInt(value, "scraper") } });
  if (!scraper) throw new ToolError(`Le scraper ${value} n’existe pas.`);
  return scraper;
};

const findScheduler = async (value: unknown) => {
  const scheduler = await prisma.scrapingScheduler.findUnique({ where: { id: positiveInt(value, "planificateur") } });
  if (!scheduler) throw new ToolError(`Le planificateur ${value} n’existe pas.`);
  return scheduler;
};

/** The worker matches scrapers on the page origin, so base URLs are stored as origins. */
const origins = (value: unknown) => {
  if (!Array.isArray(value)) throw new ToolError("`base_url` doit être une liste d’URL.");
  return [...new Set(value.map((raw) => new URL(scrapable(String(raw))).origin))];
};

/** Public http(s) URLs only: the worker would block anything else anyway. */
const scrapable = (url: string) => {
  try {
    return assertScrapableUrl(url);
  } catch (error) {
    throw new ToolError((error as Error).message);
  }
};

const absoluteUrl = (value: unknown) => scrapable(string(value, "url").trim());

const template = (value: unknown) => {
  if (!Array.isArray(value)) throw new ToolError("`display_template` doit être une liste de blocs.");
  return value.map((block) => {
    const type = String(block?.type);
    if (!TEMPLATE_TYPES.includes(type as (typeof TEMPLATE_TYPES)[number])) throw new ToolError(`Type de bloc inconnu : ${type} (${TEMPLATE_TYPES.join(", ")}).`);
    return {
      id: typeof block.id === "string" && block.id ? block.id : randomUUID(),
      type,
      field: string(block.field, "field"),
      ...(typeof block.label === "string" && block.label && { label: block.label }),
    };
  }) as unknown as Prisma.InputJsonValue;
};

const scraperStatus = (value: unknown): "ACTIVE" | "DISABLE" => {
  if (value !== "ACTIVE" && value !== "DISABLE") throw new ToolError("`status` doit valoir ACTIVE ou DISABLE.");
  return value;
};

/** Scraper fields accepted by create / update, validated. Only admins may write scraper code. */
const scraperData = (args: Record<string, unknown>, ctx: ToolContext, currentCode: string | null = "") => {
  if (args.code !== undefined && args.code !== (currentCode ?? "")) requireAdmin(ctx);
  return {
    ...(args.name !== undefined && { name: string(args.name, "name") }),
    ...(args.description !== undefined && { description: String(args.description ?? "") }),
    ...(args.code !== undefined && { code: string(args.code, "code", { allowEmpty: true }) }),
    ...(args.browser !== undefined && { browser: Boolean(args.browser) }),
    ...(() => {
      try {
        return parsePagination(args);
      } catch (error) {
        throw new ToolError((error as Error).message);
      }
    })(),
    ...(args.base_url !== undefined && { base_url: origins(args.base_url) }),
    ...(args.display_template !== undefined && { display_template: template(args.display_template) }),
    ...(args.status !== undefined && { status: scraperStatus(args.status) }),
  };
};

const FIELD_LABELS: Record<string, string> = {
  name: "nom", description: "description", code: "code", browser: "navigateur", next_page_selector: "pagination", max_pages: "pages", base_url: "sites", display_template: "template", status: "statut", display: "affichage",
  title: "titre", cron_expression: "cron",
};
/** "(statut, cron)": which fields a tool call changed, shown in the chat for transparency. */
const changedFields = (data: object) => {
  const names = Object.keys(data).map((key) => FIELD_LABELS[key]).filter(Boolean);
  return names.length ? ` (${names.join(", ")})` : "";
};

const scraperFields = {
  name: { type: "string" },
  description: { type: "string" },
  base_url: { type: "array", items: { type: "string" }, description: "Sites gérés, ex. [\"https://www.amazon.fr\"] (seule l’origine compte)" },
  code: { type: "string", description: "Code du scraper (voir le format dans la description de l’outil)" },
  browser: { type: "boolean", description: "true : exécute le JavaScript de la page avant le scraping (pages dynamiques) ; false : HTML tel que servi, plus rapide" },
  next_page_selector: { type: ["string", "null"], description: "Pagination : sélecteur CSS du lien « page suivante » (ex. \"a.next\", \"li.next > a\") ; le code doit alors renvoyer un tableau, les pages sont concaténées" },
  max_pages: { type: "integer", description: `Pagination : pages suivies au plus (1 à ${MAX_PAGES}, 1 par défaut)` },
  display_template: {
    type: "array",
    items: {
      type: "object",
      properties: { type: { type: "string", enum: [...TEMPLATE_TYPES] }, field: { type: "string" }, label: { type: "string" } },
      required: ["type", "field"],
    },
  },
  status: { type: "string", enum: ["ACTIVE", "DISABLE"], description: "Seuls les scrapers ACTIVE sont utilisés par le worker" },
};

export const scrapingTools: Record<string, Tool> = {
  // ---- Scrapers ----
  list_scrapers: {
    definition: {
      name: "list_scrapers",
      description: "Liste les scrapers (id, nom, description, statut, sites gérés).",
      parameters: { type: "object", properties: {} },
    },
    run: async (_args, ctx) => {
      requirePermission(ctx, "accessScrapersPage");
      const scrapers = await prisma.scraper.findMany({
        select: { id: true, name: true, description: true, status: true, base_url: true, browser: true, last_update: true },
        orderBy: { name: "asc" },
      });
      return { output: scrapers, summary: `${count(scrapers.length, "scraper")} listé${scrapers.length > 1 ? "s" : ""}` };
    },
  },

  read_scraper: {
    definition: {
      name: "read_scraper",
      description: "Lit un scraper complet : code, sites gérés, template d’affichage, statut.",
      parameters: { type: "object", properties: { id: { type: "integer" } }, required: ["id"] },
    },
    run: async ({ id }, ctx) => {
      requirePermission(ctx, "accessScrapersPage");
      const scraper = await findScraper(id);
      return { output: scraper, summary: `Scraper lu : ${label(scraper.name)}` };
    },
  },

  create_scraper: {
    definition: {
      name: "create_scraper",
      description: `Crée un scraper (désactivé par défaut). ${SCRAPER_FORMAT}`,
      parameters: { type: "object", properties: scraperFields, required: ["name"] },
    },
    run: async (args, ctx) => {
      requirePermission(ctx, "modifyScraper");
      const scraper = await prisma.scraper.create({ data: { name: string(args.name, "name"), ...scraperData(args, ctx) } });
      return { output: { id: scraper.id, status: scraper.status }, summary: `Scraper créé : ${label(scraper.name)}` };
    },
  },

  update_scraper: {
    definition: {
      name: "update_scraper",
      description: `Modifie un scraper. Ne fournis QUE les champs à changer (les autres sont conservés ; base_url et display_template sont remplacés en entier). ${SCRAPER_FORMAT}`,
      parameters: { type: "object", properties: { id: { type: "integer" }, ...scraperFields }, required: ["id"] },
    },
    run: async (args, ctx) => {
      requirePermission(ctx, "modifyScraper");
      const scraper = await findScraper(args.id);
      const data = scraperData(args, ctx, scraper.code);
      const updated = await prisma.scraper.update({ where: { id: scraper.id }, data: { ...data, last_update: new Date() } });
      return { output: { ok: true, status: updated.status, base_url: updated.base_url }, summary: `Scraper modifié : ${label(updated.name)}${changedFields(data)}` };
    },
  },

  delete_scraper: {
    definition: {
      name: "delete_scraper",
      description: "Supprime définitivement un scraper. Uniquement sur demande explicite de l’utilisateur.",
      parameters: { type: "object", properties: { id: { type: "integer" } }, required: ["id"] },
    },
    run: async ({ id }, ctx) => {
      requirePermission(ctx, "deleteScraper");
      const scraper = await findScraper(id);
      await prisma.scraper.delete({ where: { id: scraper.id } });
      return { output: { ok: true }, summary: `Scraper supprimé : ${label(scraper.name)}` };
    },
  },

  // ---- Schedulers ----
  list_schedulers: {
    definition: {
      name: "list_schedulers",
      description:
        "Liste les planificateurs (id, titre, description, statut, cron, prochaine exécution). " +
        "Pour afficher leurs données live dans une page, insère ::scheduler[id]:: sur sa propre ligne (mise en forme : `display`, voir update_scheduler).",
      parameters: { type: "object", properties: {} },
    },
    run: async (_args, ctx) => {
      requirePermission(ctx, "accessScrapersPage");
      const schedulers = await prisma.scrapingScheduler.findMany({
        select: { id: true, title: true, description: true, status: true, cron_expression: true, last_run_at: true, next_run_at: true, _count: { select: { InstanceScrapes: true } } },
        orderBy: { id: "asc" },
      });
      return {
        output: schedulers.map(({ _count, ...s }) => ({ ...s, urls: _count.InstanceScrapes })),
        summary: `${count(schedulers.length, "planificateur")} listé${schedulers.length > 1 ? "s" : ""}`,
      };
    },
  },

  scheduler_changes: {
    definition: {
      name: "scheduler_changes",
      description:
        "Ce que la dernière exécution d’un planificateur a changé, URL par URL, par rapport à la précédente : éléments apparus, disparus, et champs modifiés (avec la variation en % des nombres, ex. un prix).",
      parameters: { type: "object", properties: { id: { type: "integer", description: "Id du planificateur" } }, required: ["id"] },
    },
    run: async ({ id }, ctx) => {
      requirePermission(ctx, "accessScrapersPage");
      const changes = await schedulerChanges(positiveInt(id, "planificateur"));
      const totals = changes.urls.reduce((sum, url) => ({ added: sum.added + url.added.length, removed: sum.removed + url.removed.length, changed: sum.changed + url.changed.length }), { added: 0, removed: 0, changed: 0 });
      return { output: changes, summary: `Changements de ${label(changes.title)} : ${totals.added} nouveau(x), ${totals.removed} disparu(s), ${totals.changed} modifié(s)` };
    },
  },

  read_scheduler: {
    definition: {
      name: "read_scheduler",
      description: "Lit un planificateur : réglages (dont `display`, sa mise en forme dans les pages) et URL suivies (instances) avec leur statut et dernier résultat.",
      parameters: { type: "object", properties: { id: { type: "integer" } }, required: ["id"] },
    },
    run: async ({ id }, ctx) => {
      requirePermission(ctx, "accessScrapersPage");
      const scheduler = await prisma.scrapingScheduler.findUnique({
        where: { id: positiveInt(id, "planificateur") },
        include: { InstanceScrapes: { select: { id: true, url: true, status: true, last_update: true, response: true }, orderBy: { created_at: "asc" } } },
      });
      if (!scheduler) throw new ToolError(`Le planificateur ${id} n’existe pas.`);
      const { InstanceScrapes, ...settings } = scheduler;
      return { output: { ...settings, urls: InstanceScrapes }, summary: `Planificateur lu : ${label(scheduler.title)}` };
    },
  },

  create_scheduler: {
    definition: {
      name: "create_scheduler",
      description:
        "Crée un planificateur, avec éventuellement ses URL, son cron (5 champs, ex. « 0 0 * * * » = tous les jours à minuit) " +
        "et son activation. Chaque URL doit être couverte par un scraper ACTIVE (vérifie avec list_scrapers).",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string" },
          description: { type: "string" },
          urls: { type: "array", items: { type: "string" } },
          cron_expression: { type: "string" },
          activate: { type: "boolean", description: "Active la planification (nécessite un cron)" },
        },
        required: ["title"],
      },
    },
    run: async ({ title, description, urls, cron_expression, activate }, ctx) => {
      requirePermission(ctx, "modifyScraperStatus");
      const name = string(title, "title");
      const cron = typeof cron_expression === "string" && cron_expression.trim() ? cron_expression.trim() : null;
      if (cron) assertValidCron(cron);
      if (activate && !cron) throw new ToolError("Un cron est nécessaire pour activer le planificateur.");
      const links = Array.isArray(urls) ? urls.map(absoluteUrl) : [];
      // Scheduler and URLs in one write (scheduler URLs wait for runs, so nothing is queued here).
      const scheduler = await prisma.scrapingScheduler.create({
        data: {
          title: name,
          description: typeof description === "string" ? description : null,
          ...(links.length && { InstanceScrapes: { create: links.map((url) => ({ url })) } }),
        },
      });
      if (cron || activate) {
        try {
          await updateScheduler(scheduler.id, ctx.userId, { cron_expression: cron, ...(activate === true && { status: "ACTIVATE" as const }) });
        } catch (error) {
          // Don't leave a half-configured scheduler behind: remove it, its URLs and any job.
          await prisma.instanceScrape.deleteMany({ where: { scrapingSchedulerId: scheduler.id } });
          await deleteScheduler(scheduler.id);
          throw error;
        }
      }
      return {
        output: { id: scheduler.id, urls: links.length, cron_expression: cron, status: activate ? "ACTIVATE" : "DESACTIVATE" },
        summary: `Planificateur créé : ${label(name)}${activate ? " (activé)" : ""}`,
      };
    },
  },

  update_scheduler: {
    definition: {
      name: "update_scheduler",
      description:
        "Modifie un planificateur : titre, description, cron (5 champs), statut ACTIVATE (planifié) ou DESACTIVATE. Ne fournis QUE les champs à changer. " +
        "Changer le cron d’un planificateur actif le replanifie. Pour ses URL, utilise add_scheduler_url / remove_scheduler_url. " +
        `${DISPLAY_GUIDE} display est remplacé en entier ; null revient au template du scraper.`,
      parameters: {
        type: "object",
        properties: {
          id: { type: "integer" },
          title: { type: "string" },
          description: { type: "string" },
          cron_expression: { type: "string" },
          status: { type: "string", enum: ["ACTIVATE", "DESACTIVATE"] },
          display: { type: ["object", "null"], description: "Mise en forme des résultats dans les pages (format dans la description de l’outil)" },
        },
        required: ["id"],
      },
    },
    run: async ({ id, title, description, cron_expression, status, display }, ctx) => {
      requirePermission(ctx, "modifyScraperStatus");
      const scheduler = await findScheduler(id);
      if (status !== undefined && status !== "ACTIVATE" && status !== "DESACTIVATE") throw new ToolError("`status` doit valoir ACTIVATE ou DESACTIVATE.");
      const cron = cron_expression === undefined ? undefined : typeof cron_expression === "string" && cron_expression.trim() ? cron_expression.trim() : null;
      if (status === "ACTIVATE" && !(cron ?? (cron === undefined ? scheduler.cron_expression : null))) {
        throw new ToolError("Ce planificateur n’a pas de cron : fournis cron_expression pour l’activer.");
      }
      const changes = {
        ...(title !== undefined && { title: string(title, "title") }),
        ...(description !== undefined && { description: String(description ?? "") }),
        ...(cron !== undefined && { cron_expression: cron }),
        ...(status !== undefined && { status: status as "ACTIVATE" | "DESACTIVATE" }),
        ...(display !== undefined && { display }),
      };
      const updated = await updateScheduler(scheduler.id, ctx.userId, changes);
      return { output: { ok: true, status: updated.status, cron_expression: updated.cron_expression }, summary: `Planificateur modifié : ${label(updated.title)}${changedFields(changes)}` };
    },
  },

  run_scheduler: {
    definition: {
      name: "run_scheduler",
      description:
        "Lance tout de suite un planificateur (toutes ses URL), en dehors de son cron, même s’il est désactivé (il le reste). " +
        "Le worker s’en charge aussitôt : read_scheduler montre ensuite les résultats (statut RUNNING pendant l’exécution).",
      parameters: { type: "object", properties: { id: { type: "integer" } }, required: ["id"] },
    },
    run: async ({ id }, ctx) => {
      requirePermission(ctx, "useScraper");
      const run = await runSchedulerNow(positiveInt(id, "planificateur")).catch((error: Error) => {
        throw new ToolError(error.message);
      });
      return { output: { ok: true, queued: true, urls: run.urls }, summary: `Planificateur lancé : ${label(run.title)} (${count(run.urls, "URL")})` };
    },
  },

  list_alerts: {
    definition: {
      name: "list_alerts",
      description: "Liste les alertes de l’utilisateur sur ses planificateurs (« préviens-moi quand… »), éventuellement pour un seul planificateur.",
      parameters: { type: "object", properties: { schedulerId: { type: "integer" } } },
    },
    run: async ({ schedulerId }, ctx) => {
      requirePermission(ctx, "accessScrapersPage");
      const alerts = await prisma.schedulerAlert.findMany({
        where: { userId: ctx.userId, ...(schedulerId !== undefined && { schedulerId: positiveInt(schedulerId, "planificateur") }) },
        select: { id: true, schedulerId: true, field: true, operator: true, value: true, email: true, active: true, last_triggered_at: true },
      });
      return { output: alerts.map((alert) => ({ ...alert, label: describeAlert(alert) })), summary: `${count(alerts.length, "alerte")} listée${alerts.length > 1 ? "s" : ""}` };
    },
  },

  create_alert: {
    definition: {
      name: "create_alert",
      description:
        "Crée une alerte pour l’utilisateur sur les résultats d’un planificateur, évaluée après chaque exécution : notification dans l’app (et e-mail si email=true) " +
        "quand la valeur du champ d’un élément passe sous (BELOW) ou au-dessus (ABOVE) d’un seuil, change (CHANGES) ou contient un texte (CONTAINS). " +
        "Elle se déclenche au moment où la condition devient vraie, pas à chaque exécution. Lis d’abord un résultat (read_scheduler) pour connaître le nom du champ (ex. \"price\").",
      parameters: {
        type: "object",
        properties: {
          schedulerId: { type: "integer" },
          field: { type: "string", description: "Chemin pointé de la valeur dans chaque élément, ex. price" },
          operator: { type: "string", enum: [...ALERT_OPERATORS] },
          value: { type: "string", description: "Seuil (BELOW / ABOVE) ou texte (CONTAINS)" },
          email: { type: "boolean", description: "Envoyer aussi un e-mail (par défaut oui)" },
        },
        required: ["schedulerId", "field", "operator"],
      },
    },
    run: async ({ schedulerId, field, operator, value, email }, ctx) => {
      requirePermission(ctx, "accessScrapersPage");
      const scheduler = await findScheduler(schedulerId);
      let data;
      try {
        data = parseAlert({ field, operator, value, email });
      } catch (error) {
        throw new ToolError((error as Error).message);
      }
      const alert = await prisma.schedulerAlert.create({
        data: { schedulerId: scheduler.id, userId: ctx.userId, field: data.field!, operator: data.operator!, value: data.value ?? null, email: data.email ?? true },
      });
      return { output: { id: alert.id, label: describeAlert(alert) }, summary: `Alerte créée sur ${label(scheduler.title)} : ${describeAlert(alert)}` };
    },
  },

  delete_alert: {
    definition: {
      name: "delete_alert",
      description: "Supprime une alerte de l’utilisateur (list_alerts donne les id).",
      parameters: { type: "object", properties: { id: { type: "integer" } }, required: ["id"] },
    },
    run: async ({ id }, ctx) => {
      requirePermission(ctx, "accessScrapersPage");
      const alert = await prisma.schedulerAlert.findFirst({ where: { id: positiveInt(id, "alerte"), userId: ctx.userId } });
      if (!alert) throw new ToolError(`L’alerte ${id} n’existe pas.`);
      await prisma.schedulerAlert.delete({ where: { id: alert.id } });
      return { output: { ok: true }, summary: `Alerte supprimée : ${describeAlert(alert)}` };
    },
  },

  add_scheduler_url: {
    definition: {
      name: "add_scheduler_url",
      description: "Ajoute une URL à suivre à un planificateur. Elle sera scrapée à chaque exécution, par le scraper ACTIVE qui gère son site.",
      parameters: { type: "object", properties: { id: { type: "integer", description: "Id du planificateur" }, url: { type: "string" } }, required: ["id", "url"] },
    },
    run: async ({ id, url }, ctx) => {
      requirePermission(ctx, "modifyScraperStatus");
      const scheduler = await findScheduler(id);
      const link = absoluteUrl(url);
      const instance = await createInstance({ url: link, scrapingSchedulerId: scheduler.id });
      const covered = await prisma.scraper.findFirst({ where: { base_url: { has: new URL(link).origin }, status: "ACTIVE" }, select: { name: true } });
      return {
        output: { instanceId: instance.id, scraper: covered?.name ?? null, ...(!covered && { warning: "Aucun scraper ACTIVE ne gère ce site : l’URL échouera tant qu’il n’y en a pas." }) },
        summary: `URL ajoutée à ${label(scheduler.title)}`,
      };
    },
  },

  remove_scheduler_url: {
    definition: {
      name: "remove_scheduler_url",
      description: "Retire une URL d’un planificateur (instanceId vient de read_scheduler).",
      parameters: { type: "object", properties: { instanceId: { type: "integer" } }, required: ["instanceId"] },
    },
    run: async ({ instanceId }, ctx) => {
      requirePermission(ctx, "modifyScraperStatus");
      const instance = await prisma.instanceScrape.findUnique({ where: { id: positiveInt(instanceId, "instance") } });
      if (!instance?.scrapingSchedulerId) throw new ToolError(`L’instance ${instanceId} n’appartient à aucun planificateur.`);
      await prisma.instanceScrape.delete({ where: { id: instance.id } }); // history cascades
      return { output: { ok: true }, summary: `URL retirée : ${instance.url}` };
    },
  },

  delete_scheduler: {
    definition: {
      name: "delete_scheduler",
      description: "Supprime définitivement un planificateur et sa planification. Uniquement sur demande explicite de l’utilisateur.",
      parameters: { type: "object", properties: { id: { type: "integer" } }, required: ["id"] },
    },
    run: async ({ id }, ctx) => {
      requirePermission(ctx, "modifyScraperStatus");
      const scheduler = await findScheduler(id);
      await deleteScheduler(scheduler.id);
      return { output: { ok: true }, summary: `Planificateur supprimé : ${label(scheduler.title)}` };
    },
  },

  // ---- Instances ----
  list_instances: {
    definition: {
      name: "list_instances",
      description: "Liste les dernières instances de scrape (URL, statut, scraper, planificateur), les plus récentes d’abord.",
      parameters: {
        type: "object",
        properties: {
          status: { type: "string", enum: [...INSTANCE_STATUSES] },
          limit: { type: "integer", description: "50 par défaut, 200 max" },
        },
      },
    },
    run: async ({ status, limit }, ctx) => {
      requirePermission(ctx, "accessInstancesScrapersPage");
      if (status !== undefined && !INSTANCE_STATUSES.includes(status as (typeof INSTANCE_STATUSES)[number])) {
        throw new ToolError(`\`status\` doit valoir ${INSTANCE_STATUSES.join(", ")}.`);
      }
      const instances = await prisma.instanceScrape.findMany({
        where: status === undefined ? undefined : { status: status as (typeof INSTANCE_STATUSES)[number] },
        select: { id: true, url: true, status: true, last_update: true, scrapingSchedulerId: true, scraper: { select: { id: true, name: true } } },
        orderBy: { last_update: "desc" },
        take: Math.min(Math.max(Number(limit) || 50, 1), 200),
      });
      return { output: instances, summary: `${count(instances.length, "instance")} listée${instances.length > 1 ? "s" : ""}` };
    },
  },

  read_instance: {
    definition: {
      name: "read_instance",
      description: "Lit une instance de scrape avec son résultat (response).",
      parameters: { type: "object", properties: { id: { type: "integer" } }, required: ["id"] },
    },
    run: async ({ id }, ctx) => {
      requirePermission(ctx, "accessInstancesScrapersPage");
      const instance = await prisma.instanceScrape.findUnique({ where: { id: positiveInt(id, "instance") }, include: { scraper: { select: { id: true, name: true } } } });
      if (!instance) throw new ToolError(`L’instance ${id} n’existe pas.`);
      return { output: instance, summary: `Instance lue : ${instance.url}` };
    },
  },

  inspect_page: {
    definition: {
      name: "inspect_page",
      description:
        "Ouvre une page (JavaScript exécuté) et décrit sa structure pour écrire un scraper : blocs répétés (sélecteur tag.classes, nombre, exemple de texte, lien, image, prix), titres, données JSON-LD, méta, extrait HTML. " +
        "Pour créer un scraper : inspect_page, puis create_scraper avec le code, update_scraper pour l’activer (status ACTIVE), run_scrape + wait_for_instance pour vérifier, et corrige jusqu’à obtenir les bons champs.",
      parameters: { type: "object", properties: { url: { type: "string" } }, required: ["url"] },
    },
    run: async ({ url }, ctx) => {
      requirePermission(ctx, "useScraper");
      const link = absoluteUrl(url);
      const instance = await prisma.instanceScrape.create({ data: { url: assertScrapableUrl(link) } });
      await scrapeQueue.add("inspect-url", { inspectId: instance.id });
      try {
        const deadline = Date.now() + 75_000;
        for (;;) {
          const current = await prisma.instanceScrape.findUnique({ where: { id: instance.id }, select: { status: true, response: true } });
          if (current?.status === "FINISHED") {
            const outline = JSON.stringify(current.response);
            return { output: outline.length > 16_000 ? JSON.parse(JSON.stringify({ ...(current.response as object), bodyExcerpt: "(tronqué)" })) : current.response, summary: `Page inspectée : ${new URL(link).host}` };
          }
          if (current?.status === "ERROR") throw new ToolError(`La page n’a pas pu être ouverte : ${String((current.response as { error?: unknown } | null)?.error ?? "erreur")}`);
          if (Date.now() > deadline) throw new ToolError("La page met trop de temps à charger.");
          await new Promise((resolve) => setTimeout(resolve, 1500));
        }
      } finally {
        // An inspection leaves no instance behind.
        await prisma.instanceScrape.delete({ where: { id: instance.id } }).catch(() => undefined);
      }
    },
  },

  run_scrape: {
    definition: {
      name: "run_scrape",
      description:
        "Lance un scrape immédiat d’une URL (le scraper ACTIVE qui gère son site est choisi automatiquement). " +
        "Renvoie l’id de l’instance : utilise wait_for_instance pour obtenir le résultat.",
      parameters: { type: "object", properties: { url: { type: "string" } }, required: ["url"] },
    },
    run: async ({ url }, ctx) => {
      requirePermission(ctx, "useScraper");
      const link = absoluteUrl(url);
      // Same lookup as the worker, done up front to fail fast.
      const scraper = await prisma.scraper.findFirst({ where: { base_url: { has: new URL(link).origin }, status: "ACTIVE" }, select: { id: true, name: true } });
      if (!scraper) throw new ToolError(`Aucun scraper ACTIVE ne gère ${new URL(link).origin} : crée-le ou active-le d’abord.`);
      const instance = await createInstance({ url: link, scraperId: scraper.id });
      return { output: { instanceId: instance.id, scraper: scraper.name, status: "IN_QUEUE" }, summary: `Scrape lancé avec ${label(scraper.name)}` };
    },
  },

  wait_for_instance: {
    definition: {
      name: "wait_for_instance",
      description: `Attend la fin d’une instance de scrape (FINISHED ou ERROR), ${MAX_WAIT_SECONDS} s maximum, puis renvoie son résultat.`,
      parameters: { type: "object", properties: { id: { type: "integer" }, seconds: { type: "integer", description: `${MAX_WAIT_SECONDS} max` } }, required: ["id"] },
    },
    run: async ({ id, seconds }, ctx) => {
      requirePermission(ctx, "accessInstancesScrapersPage");
      const instanceId = positiveInt(id, "instance");
      const deadline = Date.now() + Math.min(Math.max(Number(seconds) || 30, 1), MAX_WAIT_SECONDS) * 1000;
      for (;;) {
        const instance = await prisma.instanceScrape.findUnique({ where: { id: instanceId }, select: { id: true, url: true, status: true, response: true } });
        if (!instance) throw new ToolError(`L’instance ${id} n’existe pas.`);
        if (instance.status === "FINISHED" || instance.status === "ERROR" || Date.now() >= deadline) {
          const done = instance.status === "FINISHED" || instance.status === "ERROR";
          return { output: done ? instance : { ...instance, note: "Toujours en cours : rappelle wait_for_instance." }, summary: `Instance ${instance.id} : ${instance.status}` };
        }
        await new Promise((resolve) => setTimeout(resolve, 1500));
      }
    },
  },

  delete_instance: {
    definition: {
      name: "delete_instance",
      description: "Supprime une instance de scrape et son historique. Uniquement sur demande explicite de l’utilisateur.",
      parameters: { type: "object", properties: { id: { type: "integer" } }, required: ["id"] },
    },
    run: async ({ id }, ctx) => {
      requirePermission(ctx, "useScraper");
      const instance = await prisma.instanceScrape.findUnique({ where: { id: positiveInt(id, "instance") } });
      if (!instance) throw new ToolError(`L’instance ${id} n’existe pas.`);
      await prisma.instanceScrape.delete({ where: { id: instance.id } }); // history cascades
      return { output: { ok: true }, summary: `Instance supprimée : ${instance.url}` };
    },
  },
};
