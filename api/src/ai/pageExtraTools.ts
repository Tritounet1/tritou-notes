import { prisma } from "../config/prismaClient";
import { agenda } from "../services/todoService";
import { semanticSearch } from "../services/semanticService";
import { COVER_PRESETS, reviseDocument } from "../utils/documentRevision";
import { todayIn } from "../utils/todos";
import { count, label, positiveInt, requirePermission, ToolError, type Tool } from "./toolKit";

// Agenda of tasks, page appearance, version history and notifications.

const findPage = async (value: unknown) => {
  const page = await prisma.document.findFirst({ where: { id: positiveInt(value, "page"), deleted_at: null } });
  if (!page) throw new ToolError(`La page ${value} n’existe pas (ou est dans la corbeille).`);
  return page;
};

/** Revision errors (invalid icon, cover…) become tool errors the model can read. */
const asToolError = (error: unknown): never => {
  if (error instanceof Error && (error as { status?: number }).status === 400) throw new ToolError(error.message);
  throw error;
};

export const pageExtraTools: Record<string, Tool> = {
  semantic_search: {
    definition: {
      name: "semantic_search",
      description:
        "Cherche dans toutes les pages par le SENS (embeddings), pas par mots exacts : pour répondre à une question sur l’espace (« qu’avons-nous décidé pour… »), trouver des notes sur un sujet formulé autrement. " +
        "Renvoie les pages les plus proches avec leur passage le plus pertinent ; lis-les avec read_page si besoin. Si la recherche sémantique n’est pas activée, utilise search_pages.",
      parameters: { type: "object", properties: { query: { type: "string" }, limit: { type: "integer", description: "8 par défaut, 15 au plus" } }, required: ["query"] },
    },
    run: async ({ query, limit }) => {
      const text = typeof query === "string" ? query.trim() : "";
      if (!text) throw new ToolError("`query` est requis.");
      const hits = await semanticSearch(text, Math.min(15, Math.max(1, typeof limit === "number" ? Math.trunc(limit) : 8)));
      if (hits === null) throw new ToolError("La recherche sémantique n’est pas activée (Paramètres › Intelligence artificielle) : utilise search_pages.");
      return { output: hits, summary: `Recherche par le sens « ${text.slice(0, 60)} » : ${count(hits.length, "page")}` };
    },
  },

  list_agenda: {
    definition: {
      name: "list_agenda",
      description:
        "Tâches ouvertes de toutes les listes TODO qui ont une échéance ou une priorité haute (comme la vue « Aujourd’hui ») : " +
        "page, tâche, tâche parente, échéance, priorité. `today` est la date du jour dans le fuseau de l’espace.",
      parameters: { type: "object", properties: {} },
    },
    run: async () => {
      const items = await agenda();
      const today = todayIn();
      const output = items
        .map((item) => ({
          pageId: item.documentId,
          page: item.pageTitle,
          todoId: item.todo.id,
          title: item.todo.title,
          parent: item.parentTitle,
          due: item.todo.due ?? null,
          priority: item.todo.priority ?? null,
          remind: item.todo.remind === true,
          overdue: Boolean(item.todo.due && item.todo.due.slice(0, 10) < today),
        }))
        .sort((a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999"));
      return { output: { today, tasks: output }, summary: `${count(output.length, "tâche")} à l’agenda` };
    },
  },

  set_page_appearance: {
    definition: {
      name: "set_page_appearance",
      description:
        `Change l’icône (un emoji) et/ou la couverture d’une page. Couverture : un motif (${COVER_PRESETS.join(", ")}) ou une image https ; null retire l’icône ou la couverture.`,
      parameters: {
        type: "object",
        properties: {
          id: { type: "integer" },
          icon: { type: ["string", "null"], description: "Un emoji, ou null" },
          cover: { type: ["string", "null"], description: "Motif, URL https, ou null" },
        },
        required: ["id"],
      },
    },
    run: async ({ id, icon, cover }, ctx) => {
      requirePermission(ctx, "modifyDocument");
      const page = await findPage(id);
      if (icon === undefined && cover === undefined) throw new ToolError("Indique `icon` et/ou `cover`.");
      const updated = await reviseDocument(page.id, ctx.userId, { ...(icon !== undefined && { icon }), ...(cover !== undefined && { cover }) }).catch(asToolError);
      ctx.changed.add(page.id);
      ctx.treeChanged = true;
      return { output: { ok: true, icon: updated.icon, cover: updated.cover }, summary: `Apparence de ${label(page.title)} modifiée` };
    },
  },

  list_versions: {
    definition: {
      name: "list_versions",
      description:
        "Liste les versions enregistrées d’une page (les plus récentes d’abord) : id, date, auteur, titre et début du contenu. " +
        "Chaque version garde le contenu d’avant une modification : restore_version y revient.",
      parameters: { type: "object", properties: { id: { type: "integer" }, limit: { type: "integer", description: "20 par défaut, 50 au plus" } }, required: ["id"] },
    },
    run: async ({ id, limit }) => {
      const page = await findPage(id);
      const take = Math.min(50, Math.max(1, typeof limit === "number" ? Math.trunc(limit) : 20));
      const versions = await prisma.documentHistory.findMany({
        where: { documentId: page.id },
        orderBy: [{ created_at: "desc" }, { id: "desc" }],
        take,
        select: { id: true, created_at: true, title: true, text: true, name: true, author: { select: { username: true } } },
      });
      return {
        output: versions.map((version) => ({
          id: version.id,
          name: version.name,
          created_at: version.created_at,
          author: version.author?.username ?? null,
          title: version.title,
          preview: version.text.slice(0, 200),
          length: version.text.length,
        })),
        summary: `${count(versions.length, "version")} de ${label(page.title)}`,
      };
    },
  },

  restore_version: {
    definition: {
      name: "restore_version",
      description:
        "Remet une page dans l’état d’une version (titre et contenu ; id venant de list_versions). " +
        "L’état actuel est lui-même gardé comme version : l’opération reste annulable.",
      parameters: { type: "object", properties: { id: { type: "integer", description: "Id de la page" }, versionId: { type: "integer" } }, required: ["id", "versionId"] },
    },
    run: async ({ id, versionId }, ctx) => {
      requirePermission(ctx, "modifyDocument");
      const page = await findPage(id);
      const version = await prisma.documentHistory.findFirst({ where: { id: positiveInt(versionId, "version"), documentId: page.id } });
      if (!version) throw new ToolError(`La version ${versionId} n’appartient pas à la page ${page.id}.`);
      await reviseDocument(page.id, ctx.userId, { title: version.title, text: version.text });
      ctx.changed.add(page.id);
      if (version.title !== page.title) ctx.treeChanged = true;
      const when = version.created_at.toLocaleString("fr-FR", { timeZone: "Europe/Paris" });
      return { output: { ok: true }, summary: `${label(page.title)} restaurée à la version du ${when}` };
    },
  },

  list_notifications: {
    definition: {
      name: "list_notifications",
      description: "Notifications de l’utilisateur (alertes de scraping, échecs de planificateurs, rappels de tâches…), les plus récentes d’abord.",
      parameters: { type: "object", properties: { unreadOnly: { type: "boolean" }, limit: { type: "integer", description: "20 par défaut, 50 au plus" } } },
    },
    run: async ({ unreadOnly, limit }, ctx) => {
      const take = Math.min(50, Math.max(1, typeof limit === "number" ? Math.trunc(limit) : 20));
      const notifications = await prisma.notification.findMany({
        where: { userId: ctx.userId, ...(unreadOnly === true && { read_at: null }) },
        orderBy: { created_at: "desc" },
        take,
        select: { id: true, title: true, body: true, link: true, read_at: true, created_at: true },
      });
      return { output: notifications.map(({ read_at, ...rest }) => ({ ...rest, read: read_at !== null })), summary: `${count(notifications.length, "notification")}` };
    },
  },
};
