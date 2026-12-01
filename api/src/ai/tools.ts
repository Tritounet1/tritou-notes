import { nextPosition, orderPages } from "../services/documentService";
import { prisma } from "../config/prismaClient";
import { parseIcon, reviseDocument } from "../utils/documentRevision";
import { ancestorsOf, resolveParent } from "../utils/documentTree";
import { resolveFolder } from "../utils/folderTree";
import type { ToolDefinition } from "./openrouter";
import { can, label, positiveInt, requirePermission, string, ToolError, type Tool, type ToolContext, type ToolResult } from "./toolKit";
import { pageExtraTools } from "./pageExtraTools";
import { findTemplate, longDate, PAGE_TEMPLATES } from "../utils/pageTemplates";
import { emptyDatabase, parseDatabase } from "../utils/database";
import { databaseTools } from "./databaseTools";
import { scheduleTools } from "./scheduleTools";
import { todoExtras, todosOf, withExtras } from "../utils/todos";
import { scrapingTools } from "./scrapingTools";
import { workspaceTools } from "./workspaceTools";

export type { ToolContext } from "./toolKit";

const MAX_READ_CHARS = 60_000;

const pageId = (value: unknown) => positiveInt(value, "page");

const findPage = async (value: unknown) => {
  const page = await prisma.document.findFirst({ where: { id: pageId(value), deleted_at: null } });
  if (!page) throw new ToolError(`La page ${value} n’existe pas (ou est dans la corbeille).`);
  return page;
};

/** Markdown tools only touch TEXT pages; spreadsheets and to-dos have their own tools. */
const findTextPage = async (value: unknown) => {
  const page = await findPage(value);
  if (page.type !== "TEXT") {
    const hint = page.type === "TODO" ? "utilise update_todos" : page.type === "DATABASE" ? "utilise update_database" : "utilise set_cells";
    throw new ToolError(`La page « ${page.title} » est de type ${page.type} : ${hint}.`);
  }
  return page;
};

const findPageOfType = async (value: unknown, type: "TODO" | "EXCEL" | "DATABASE") => {
  const page = await findPage(value);
  if (page.type !== type) throw new ToolError(`La page « ${page.title} » est de type ${page.type}, pas ${type}.`);
  return page;
};

// ---- To-do and spreadsheet formats (mirrors app/src/components/TodoEditor.tsx and SpreadsheetEditor.tsx) ----

type Cells = Record<string, { value: string; formula?: string }>;

const parseJson = <T>(text: string, fallback: T): T => {
  try {
    return text ? (JSON.parse(text) as T) : fallback;
  } catch {
    return fallback;
  }
};


/** Same id shape as the editor's generateId(). */
const todoId = () => Math.random().toString(36).substring(2, 9);

/** A1 to Z50: the editor's grid (26 columns × 50 rows). */
const CELL_KEY = /^([A-Z])([1-9]\d?)$/;
const isCellKey = (key: string) => {
  const match = CELL_KEY.exec(key);
  return Boolean(match) && Number(match![2]) <= 50;
};

const pageTools: Record<string, Tool> = {
  list_pages: {
    definition: {
      name: "list_pages",
      description: "Liste les pages de l’espace (id, titre, type, parentId, folderId). Filtre optionnel sur le titre.",
      parameters: { type: "object", properties: { query: { type: "string", description: "Texte à chercher dans les titres" } } },
    },
    run: async ({ query }) => {
      const pages = await prisma.document.findMany({
        where: { deleted_at: null, ...(typeof query === "string" && query.trim() && { title: { contains: query.trim(), mode: "insensitive" as const } }) },
        select: { id: true, title: true, type: true, parentId: true, folderId: true, position: true, last_update: true },
        orderBy: { last_update: "desc" },
        take: 200,
      });
      return { output: pages, summary: `${pages.length} page${pages.length > 1 ? "s" : ""} listée${pages.length > 1 ? "s" : ""}` };
    },
  },

  search_pages: {
    definition: {
      name: "search_pages",
      description: "Recherche plein texte dans les titres et le contenu des pages. Renvoie des extraits autour des correspondances.",
      parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
    },
    run: async ({ query }) => {
      const needle = string(query, "query").trim();
      const pages = await prisma.document.findMany({
        where: {
          deleted_at: null,
          OR: [
            { title: { contains: needle, mode: "insensitive" } },
            { text: { contains: needle, mode: "insensitive" } },
          ],
        },
        select: { id: true, title: true, type: true, text: true },
        take: 20,
      });
      const results = pages.map(({ text, ...page }) => {
        const at = text.toLowerCase().indexOf(needle.toLowerCase());
        return { ...page, excerpt: at < 0 ? null : text.slice(Math.max(0, at - 200), at + needle.length + 200) };
      });
      return { output: results, summary: `Recherche « ${needle} » : ${results.length} résultat${results.length > 1 ? "s" : ""}` };
    },
  },

  read_page: {
    definition: {
      name: "read_page",
      description: "Lit une page : titre, type, parents, sous-pages, pages qui la mentionnent (backlinks) et contenu (`text` en Markdown pour TEXT, `todos` pour TODO, `cells` pour EXCEL, `database` — colonnes, lignes, vue — pour DATABASE).",
      parameters: { type: "object", properties: { id: { type: "integer" } }, required: ["id"] },
    },
    run: async ({ id }) => {
      const page = await findPage(id);
      const [ancestors, children, backlinks] = await Promise.all([
        ancestorsOf(page.parentId),
        prisma.document.findMany({ where: { parentId: page.id, deleted_at: null }, select: { id: true, title: true, type: true }, orderBy: [{ position: "asc" }, { created_at: "asc" }] }),
        prisma.document.findMany({ where: { id: { not: page.id }, text: { contains: `](/document/${page.id})` }, deleted_at: null }, select: { id: true, title: true }, take: 50 }),
      ]);
      if (page.type !== "TEXT") {
        // Structured pages are returned parsed, so the model never edits raw JSON.
        const content = page.type === "TODO" ? { todos: todosOf(page.text) } : page.type === "DATABASE" ? { database: parseDatabase(page.text) } : { cells: parseJson<Cells>(page.text, {}) };
        return {
          output: { id: page.id, title: page.title, type: page.type, public: page.public, parentId: page.parentId, path: ancestors.map((a) => a.title), children, backlinks, ...content },
          summary: `Page lue : ${label(page.title)}`,
        };
      }
      const truncated = page.text.length > MAX_READ_CHARS;
      return {
        output: {
          id: page.id,
          title: page.title,
          type: page.type,
          public: page.public,
          parentId: page.parentId,
          path: ancestors.map((a) => a.title),
          children,
          backlinks,
          text: truncated ? page.text.slice(0, MAX_READ_CHARS) : page.text,
          ...(truncated && { note: `Contenu tronqué à ${MAX_READ_CHARS} caractères sur ${page.text.length}.` }),
        },
        summary: `Page lue : ${label(page.title)}`,
      };
    },
  },

  create_page: {
    definition: {
      name: "create_page",
      description:
        "Crée une page (texte Markdown par défaut, tableur EXCEL, liste TODO ou base de données DATABASE — colonnes Nom, Statut, Échéance — à remplir ensuite avec set_cells / update_todos / update_database), " +
        "soit comme sous-page d’une autre (parentId), soit à la racine d’un dossier (folderId). " +
        "Un lien ::page[id]:: est ajouté à la fin du parent s’il s’agit d’une page texte. " +
        `\`template\` part d’un modèle (${PAGE_TEMPLATES.map((t) => `${t.id} : ${t.label}`).join(" ; ")}) : il fixe le type et le contenu de départ.`,
      parameters: {
        type: "object",
        properties: {
          title: { type: "string" },
          type: { type: "string", enum: ["TEXT", "EXCEL", "TODO", "DATABASE"] },
          text: { type: "string", description: "Contenu Markdown initial (pages TEXT)" },
          parentId: { type: "integer", description: "Page parente (optionnel)" },
          folderId: { type: "integer", description: "Dossier, pour une page sans parent (optionnel, voir list_folders)" },
          template: { type: "string", enum: PAGE_TEMPLATES.map((t) => t.id) },
          icon: { type: "string", description: "Icône de la page : un emoji (à mettre ici plutôt qu’au début du titre)" },
        },
        required: ["title"],
      },
    },
    run: async ({ title, type, text, parentId, folderId, template: templateId, icon }, ctx) => {
      requirePermission(ctx, "createDocument");
      const name = string(title, "title");
      const template = templateId === undefined ? undefined : findTemplate(templateId);
      if (templateId !== undefined && !template) throw new ToolError(`Modèle inconnu : ${templateId}.`);
      if (template && text !== undefined) throw new ToolError("Donne soit `template`, soit `text`.");
      const pageType = template?.type ?? (type === undefined ? "TEXT" : String(type).toUpperCase());
      if (pageType !== "TEXT" && pageType !== "EXCEL" && pageType !== "TODO" && pageType !== "DATABASE") throw new ToolError("`type` doit valoir TEXT, EXCEL, TODO ou DATABASE.");
      if (parentId != null && folderId != null) throw new ToolError("Choisis soit parentId (sous-page), soit folderId (dossier), pas les deux.");
      if (pageType !== "TEXT" && text !== undefined) {
        throw new ToolError(`\`text\` ne s’applique qu’aux pages TEXT : crée la page puis remplis-la avec ${pageType === "TODO" ? "update_todos" : pageType === "DATABASE" ? "update_database" : "set_cells"}.`);
      }
      const parent = parentId === undefined || parentId === null ? null : await resolveParent(parentId);
      const folder = parent === null && folderId != null ? await resolveFolder(folderId) : null;
      const page = await prisma.document.create({
        data: {
          title: name,
          type: pageType,
          position: await nextPosition(parent, folder),
          text: template ? template.content(longDate()) : pageType === "DATABASE" ? JSON.stringify(emptyDatabase()) : pageType === "TEXT" && typeof text === "string" ? text : "",
          ...(template && { icon: template.icon }),
          ...(icon !== undefined && icon !== null && icon !== "" && { icon: (() => { try { return parseIcon(icon); } catch (error) { throw new ToolError(error instanceof Error ? error.message : "Icône invalide."); } })() }),
          author: { connect: { id: ctx.userId } },
          lastEditor: { connect: { id: ctx.userId } },
          ...(parent !== null && { parent: { connect: { id: parent } } }),
          ...(folder !== null && { folder: { connect: { id: folder } } }),
        },
      });
      ctx.changed.add(page.id);
      if (parent !== null && can(ctx, "modifyDocument")) {
        const parentPage = await prisma.document.findFirst({ where: { id: parent, deleted_at: null } });
        if (parentPage?.type === "TEXT") {
          const separator = parentPage.text && !parentPage.text.endsWith("\n") ? "\n" : "";
          await reviseDocument(parent, ctx.userId, { text: `${parentPage.text}${separator}::page[${page.id}]::\n` }, { expectedLastUpdate: parentPage.last_update });
          ctx.changed.add(parent);
        }
      }
      return { output: { id: page.id, title: page.title, parentId: page.parentId }, summary: `Page créée : ${label(page.title)}` };
    },
  },

  edit_page: {
    definition: {
      name: "edit_page",
      description:
        "Modification ciblée d’une page texte : remplace `old_text` (qui doit apparaître exactement une fois, espaces et retours à la ligne compris) par `new_text`. " +
        "À préférer à rewrite_page. Lis la page avant pour copier le texte exact.",
      parameters: {
        type: "object",
        properties: { id: { type: "integer" }, old_text: { type: "string" }, new_text: { type: "string" } },
        required: ["id", "old_text", "new_text"],
      },
    },
    run: async ({ id, old_text, new_text }, ctx) => {
      requirePermission(ctx, "modifyDocument");
      const page = await findTextPage(id);
      const search = string(old_text, "old_text");
      const replacement = string(new_text, "new_text", { allowEmpty: true });
      const count = page.text.split(search).length - 1;
      if (count !== 1) {
        throw new ToolError(count === 0 ? "`old_text` est introuvable : relis la page et copie le passage exact." : `\`old_text\` apparaît ${count} fois : ajoute du contexte pour le rendre unique.`);
      }
      await reviseDocument(page.id, ctx.userId, { text: page.text.replace(search, () => replacement) }, { expectedLastUpdate: page.last_update });
      ctx.changed.add(page.id);
      return { output: { ok: true }, summary: `Page modifiée : ${label(page.title)}` };
    },
  },

  append_to_page: {
    definition: {
      name: "append_to_page",
      description: "Ajoute du Markdown à la fin d’une page texte.",
      parameters: { type: "object", properties: { id: { type: "integer" }, text: { type: "string" } }, required: ["id", "text"] },
    },
    run: async ({ id, text }, ctx) => {
      requirePermission(ctx, "modifyDocument");
      const page = await findTextPage(id);
      const addition = string(text, "text");
      const separator = page.text && !page.text.endsWith("\n") ? "\n\n" : "";
      await reviseDocument(page.id, ctx.userId, { text: `${page.text}${separator}${addition}` }, { expectedLastUpdate: page.last_update });
      ctx.changed.add(page.id);
      return { output: { ok: true }, summary: `Contenu ajouté à ${label(page.title)}` };
    },
  },

  rewrite_page: {
    definition: {
      name: "rewrite_page",
      description:
        "Remplace entièrement le titre et/ou le contenu d’une page, et/ou change sa visibilité (public = lisible sans compte via son lien). " +
        "Le contenu n’est modifiable ici que pour les pages texte. " +
        "Conserve les blocs ::page[…]::, ::scheduler[…]::, ::link[…]:: et ::image[…]:: existants.",
      parameters: {
        type: "object",
        properties: { id: { type: "integer" }, title: { type: "string" }, text: { type: "string" }, public: { type: "boolean" } },
        required: ["id"],
      },
    },
    run: async ({ id, title, text, public: isPublic }, ctx) => {
      requirePermission(ctx, "modifyDocument");
      if (title === undefined && text === undefined && isPublic === undefined) throw new ToolError("Indique au moins `title`, `text` ou `public`.");
      if (isPublic !== undefined && typeof isPublic !== "boolean") throw new ToolError("`public` doit être true ou false.");
      const page = text === undefined ? await findPage(id) : await findTextPage(id);
      await reviseDocument(page.id, ctx.userId, {
        ...(title !== undefined && { title: string(title, "title") }),
        ...(text !== undefined && { text: string(text, "text", { allowEmpty: true }) }),
        ...(isPublic !== undefined && { public: isPublic }),
      });
      ctx.changed.add(page.id);
      const name = typeof title === "string" ? title : page.title;
      return { output: { ok: true }, summary: `Page réécrite : ${label(name)}` };
    },
  },

  move_page: {
    definition: {
      name: "move_page",
      description:
        "Déplace une page : sous une autre page (parentId), dans un dossier (folderId), ou à la racine sans dossier (parentId = null). " +
        "Une page placée dans un dossier n’a plus de parent.",
      parameters: {
        type: "object",
        properties: { id: { type: "integer" }, parentId: { type: ["integer", "null"] }, folderId: { type: "integer" } },
        required: ["id"],
      },
    },
    run: async ({ id, parentId, folderId }, ctx) => {
      requirePermission(ctx, "modifyDocument");
      const page = await findPage(id);
      if (folderId != null && parentId != null) throw new ToolError("Choisis soit parentId, soit folderId.");
      await reviseDocument(page.id, ctx.userId, folderId != null ? { folderId, parentId: null } : { parentId: parentId ?? null, folderId: null });
      ctx.changed.add(page.id);
      return { output: { ok: true }, summary: `Page déplacée : ${label(page.title)}` };
    },
  },

  order_pages: {
    definition: {
      name: "order_pages",
      description:
        "Change l’ordre de pages sœurs (même page parente, ou même dossier à la racine) : `ids` dans le nouvel ordre. " +
        "Pour ranger les sous-pages d’une page, lis-la (read_page donne ses sous-pages dans l’ordre actuel) puis donne tous leurs ids.",
      parameters: { type: "object", properties: { ids: { type: "array", items: { type: "integer" } } }, required: ["ids"] },
    },
    run: async ({ ids }, ctx) => {
      requirePermission(ctx, "modifyDocument");
      if (!Array.isArray(ids)) throw new ToolError("`ids` doit être une liste d’ids de pages.");
      await orderPages(ids.map(Number)).catch((error: Error & { status?: number }) => {
        throw error.status && error.status < 500 ? new ToolError(error.message) : error;
      });
      ids.forEach((id) => ctx.changed.add(Number(id)));
      ctx.treeChanged = true;
      return { output: { ok: true }, summary: `${ids.length} pages réordonnées` };
    },
  },

  update_todos: {
    definition: {
      name: "update_todos",
      description:
        "Modifie une liste de tâches (page TODO) : ajoute, met à jour ou supprime des tâches, avec échéance (due), priorité, rappel (remind) et sous-tâches (parentId = id d’une tâche existante). " +
        "Les ids viennent de read_page. Les tâches ajoutées vont à la fin, dans l’ordre donné (une sous-tâche juste après sa tâche parente).",
      parameters: {
        type: "object",
        properties: {
          id: { type: "integer", description: "Id de la page TODO" },
          add: {
            type: "array",
            items: {
              type: "object",
              properties: { title: { type: "string" }, description: { type: "string" }, completed: { type: "boolean" }, due: { type: ["string", "null"], description: "Échéance AAAA-MM-JJ ou AAAA-MM-JJTHH:MM (null pour l’enlever)" }, priority: { type: ["string", "null"], enum: ["high", "medium", "low", null] }, parentId: { type: ["string", "null"], description: "Id de la tâche parente (sous-tâche)" }, remind: { type: "boolean", description: "Rappel par e-mail et notification à l’échéance (9 h sans heure)" }, status: { type: ["string", "null"], enum: ["todo", "doing", null], description: "Colonne du tableau d’une tâche non terminée : doing = en cours" } },
              required: ["title"],
            },
          },
          update: {
            type: "array",
            items: {
              type: "object",
              properties: { id: { type: "string" }, title: { type: "string" }, description: { type: "string" }, completed: { type: "boolean" }, due: { type: ["string", "null"], description: "Échéance AAAA-MM-JJ ou AAAA-MM-JJTHH:MM (null pour l’enlever)" }, priority: { type: ["string", "null"], enum: ["high", "medium", "low", null] }, parentId: { type: ["string", "null"], description: "Id de la tâche parente (sous-tâche)" }, remind: { type: "boolean", description: "Rappel par e-mail et notification à l’échéance (9 h sans heure)" }, status: { type: ["string", "null"], enum: ["todo", "doing", null], description: "Colonne du tableau d’une tâche non terminée : doing = en cours" } },
              required: ["id"],
            },
          },
          remove: { type: "array", items: { type: "string" }, description: "Ids des tâches à supprimer" },
        },
        required: ["id"],
      },
    },
    run: async ({ id, add, update, remove }, ctx) => {
      requirePermission(ctx, "modifyDocument");
      const page = await findPageOfType(id, "TODO");
      let todos = todosOf(page.text);
      const known = new Set(todos.map((t) => t.id));
      const missing = [...(Array.isArray(update) ? update.map((u) => String(u?.id)) : []), ...(Array.isArray(remove) ? remove.map(String) : [])].filter((x) => !known.has(x));
      if (missing.length) throw new ToolError(`Tâches introuvables : ${missing.join(", ")}. Relis la page avec read_page.`);

      const removed = new Set(Array.isArray(remove) ? remove.map(String) : []);
      todos = todos.filter((t) => !removed.has(t.id));
      const extrasOf = (item: Record<string, unknown>) => {
        try {
          const extras = todoExtras(item);
          if (extras.parentId && !todos.some((t) => t.id === extras.parentId)) throw new Error(`Tâche parente introuvable : ${extras.parentId}.`);
          return extras;
        } catch (error) {
          throw new ToolError((error as Error).message);
        }
      };
      for (const change of Array.isArray(update) ? update : []) {
        const extras = extrasOf(change ?? {});
        todos = todos.map((t) =>
          t.id !== String(change.id)
            ? t
            : withExtras({
                ...t,
                ...(typeof change.title === "string" && { title: change.title }),
                ...(typeof change.description === "string" && { description: change.description }),
                ...(typeof change.completed === "boolean" && { completed: change.completed }),
              }, extras),
        );
      }
      const added = (Array.isArray(add) ? add : []).map((item) => withExtras({
        id: todoId(),
        title: string(item?.title, "add.title"),
        description: typeof item?.description === "string" ? item.description : "",
        completed: item?.completed === true,
        createdAt: new Date().toISOString(),
      }, extrasOf(item ?? {})));
      // A sub-task goes after its parent's last sub-task; other tasks at the end.
      for (const item of added) {
        const parentIndex = item.parentId ? todos.findIndex((t) => t.id === item.parentId) : -1;
        if (parentIndex < 0) {
          todos.push(item);
          continue;
        }
        let at = parentIndex + 1;
        while (at < todos.length && todos[at].parentId === item.parentId) at++;
        todos.splice(at, 0, item);
      }
      await reviseDocument(page.id, ctx.userId, { text: JSON.stringify({ todos }) }, { expectedLastUpdate: page.last_update });
      ctx.changed.add(page.id);
      const parts = [added.length && `${added.length} ajoutée(s)`, Array.isArray(update) && update.length && `${update.length} modifiée(s)`, removed.size && `${removed.size} supprimée(s)`].filter(Boolean);
      return { output: { ok: true, todos }, summary: `To-do ${label(page.title)} : ${parts.join(", ") || "aucun changement"}` };
    },
  },

  set_cells: {
    definition: {
      name: "set_cells",
      description:
        "Écrit dans un tableur (page EXCEL) : `cells` associe une référence (A1 à Z50) à une valeur. " +
        "Une valeur commençant par « = » est une formule : SUM(A1:A5), AVERAGE, COUNT, COUNTA, MIN, MAX, IF(B2>100;\"cher\";\"ok\"), AND, OR, NOT, ROUND(x;2), ABS, CONCAT, " +
        "comparaisons (= <> < > <= >=), concaténation (&) et arithmétique sur des cellules (=A1*B1+2). La clé _widths (largeurs de colonnes) n’est pas une cellule. " +
        "Une chaîne vide efface la cellule. Les autres cellules ne changent pas.",
      parameters: {
        type: "object",
        properties: {
          id: { type: "integer", description: "Id de la page EXCEL" },
          cells: { type: "object", additionalProperties: { type: "string" }, description: "Ex. { \"A1\": \"Mois\", \"B1\": \"Total\", \"B5\": \"=SUM(B2:B4)\" }" },
        },
        required: ["id", "cells"],
      },
    },
    run: async ({ id, cells }, ctx) => {
      requirePermission(ctx, "modifyDocument");
      const page = await findPageOfType(id, "EXCEL");
      if (!cells || typeof cells !== "object" || Array.isArray(cells)) throw new ToolError("`cells` doit être un objet { \"A1\": \"valeur\" }.");
      const entries = Object.entries(cells as Record<string, unknown>).map(([key, value]) => [key.toUpperCase(), value == null ? "" : String(value)] as const);
      const invalid = entries.filter(([key]) => !isCellKey(key)).map(([key]) => key);
      if (invalid.length) throw new ToolError(`Références hors grille (A1 à Z50) : ${invalid.join(", ")}.`);

      const grid = parseJson<Cells>(page.text, {});
      for (const [key, value] of entries) {
        // Same shape as SpreadsheetEditor.commitEdit.
        if (!value) delete grid[key];
        else grid[key] = value.startsWith("=") ? { value: "", formula: value } : { value };
      }
      await reviseDocument(page.id, ctx.userId, { text: JSON.stringify(grid) }, { expectedLastUpdate: page.last_update });
      ctx.changed.add(page.id);
      return { output: { ok: true }, summary: `Tableur ${label(page.title)} : ${entries.length} cellule${entries.length > 1 ? "s" : ""} modifiée${entries.length > 1 ? "s" : ""}` };
    },
  },

};

const tools: Record<string, Tool> = { ...pageTools, ...pageExtraTools, ...databaseTools, ...workspaceTools, ...scrapingTools, ...scheduleTools };

export const toolDefinitions: ToolDefinition[] = Object.values(tools).map(({ definition }) => ({ type: "function", function: definition }));

/** Runs one tool call. Failures become tool results so the model can recover. */
export const runTool = async (name: string, rawArguments: string, ctx: ToolContext): Promise<ToolResult> => {
  const tool = tools[name];
  if (!tool) return { ok: false, output: { error: `Outil inconnu : ${name}` }, summary: `Outil inconnu : ${name}` };
  let args: Record<string, unknown>;
  try {
    args = rawArguments ? JSON.parse(rawArguments) : {};
  } catch {
    return { ok: false, output: { error: "Arguments JSON invalides" }, summary: `Échec de ${name} : arguments invalides` };
  }
  try {
    return { ok: true, ...(await tool.run(args, ctx)) };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, output: { error: message }, summary: `Échec de ${name} : ${message}` };
  }
};
