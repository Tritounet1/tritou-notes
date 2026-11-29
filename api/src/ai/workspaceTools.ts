import { prisma } from "../config/prismaClient";
import { listTrash, restoreDocumentTree, trashDocumentTree } from "../services/documentService";
import { deleteFolderKeepingContent, resolveFolder, resolveFolderParent } from "../utils/folderTree";
import { count, label, positiveInt, requireAdmin, requirePermission, string, ToolError, type PermissionKey, type Tool } from "./toolKit";

// Folders, page deletion and (for administrators) user permissions.

const PERMISSIONS: PermissionKey[] = [
  "createDocument",
  "modifyDocument",
  "deleteDocument",
  "useAiChatBot",
  "accessScrapersPage",
  "modifyScraper",
  "deleteScraper",
  "modifyScraperStatus",
  "accessInstancesScrapersPage",
  "useScraper",
];

const findFolder = async (value: unknown) => {
  const folder = await prisma.folder.findUnique({ where: { id: positiveInt(value, "dossier") } });
  if (!folder) throw new ToolError(`Le dossier ${value} n’existe pas.`);
  return folder;
};

export const workspaceTools: Record<string, Tool> = {
  // ---- Folders ----
  list_folders: {
    definition: {
      name: "list_folders",
      description: "Liste les dossiers (id, nom, parentId). Les dossiers rangent les pages racines ; les sous-pages restent sous leur page parente.",
      parameters: { type: "object", properties: {} },
    },
    run: async () => {
      const folders = await prisma.folder.findMany({ select: { id: true, name: true, parentId: true }, orderBy: { name: "asc" } });
      return { output: folders, summary: `${count(folders.length, "dossier")} listé${folders.length > 1 ? "s" : ""}` };
    },
  },

  create_folder: {
    definition: {
      name: "create_folder",
      description: "Crée un dossier, à la racine ou dans un dossier parent (parentId).",
      parameters: { type: "object", properties: { name: { type: "string" }, parentId: { type: "integer" } }, required: ["name"] },
    },
    run: async ({ name, parentId }, ctx) => {
      requirePermission(ctx, "createDocument");
      const parent = parentId == null ? null : await resolveFolder(parentId);
      const folder = await prisma.folder.create({
        data: { name: string(name, "name").trim().slice(0, 120), ...(parent !== null && { parent: { connect: { id: parent } } }) },
      });
      ctx.treeChanged = true;
      return { output: { id: folder.id }, summary: `Dossier créé : ${label(folder.name)}` };
    },
  },

  update_folder: {
    definition: {
      name: "update_folder",
      description: "Renomme (name) et/ou déplace (parentId, null = racine) un dossier.",
      parameters: { type: "object", properties: { id: { type: "integer" }, name: { type: "string" }, parentId: { type: ["integer", "null"] } }, required: ["id"] },
    },
    run: async ({ id, name, parentId }, ctx) => {
      requirePermission(ctx, "modifyDocument");
      const folder = await findFolder(id);
      const parent = parentId === undefined ? undefined : await resolveFolderParent(parentId, folder.id);
      const updated = await prisma.folder.update({
        where: { id: folder.id },
        data: {
          ...(name !== undefined && { name: string(name, "name").trim().slice(0, 120) }),
          ...(parent !== undefined && { parent: parent === null ? { disconnect: true } : { connect: { id: parent } } }),
        },
      });
      ctx.treeChanged = true;
      return { output: { ok: true }, summary: `Dossier modifié : ${label(updated.name)}` };
    },
  },

  delete_folder: {
    definition: {
      name: "delete_folder",
      description: "Supprime un dossier. Aucune page n’est supprimée : son contenu remonte d’un niveau.",
      parameters: { type: "object", properties: { id: { type: "integer" } }, required: ["id"] },
    },
    run: async ({ id }, ctx) => {
      requirePermission(ctx, "deleteDocument");
      const folder = await findFolder(id);
      await deleteFolderKeepingContent(folder.id);
      ctx.treeChanged = true;
      return { output: { ok: true, contentMovedTo: folder.parentId }, summary: `Dossier supprimé : ${label(folder.name)}` };
    },
  },

  // ---- Pages ----
  delete_page: {
    definition: {
      name: "delete_page",
      description:
        "Met une page à la corbeille avec ses sous-pages : elles disparaissent de l’espace et sont restaurables pendant 30 jours (restore_page), puis supprimées définitivement. " +
        "Uniquement si l’utilisateur l’a explicitement demandé ; nomme la page et ses sous-pages avant de le faire.",
      parameters: { type: "object", properties: { id: { type: "integer" } }, required: ["id"] },
    },
    run: async ({ id }, ctx) => {
      requirePermission(ctx, "deleteDocument");
      const { page, subtree } = await trashDocumentTree(positiveInt(id, "page")).catch(() => {
        throw new ToolError(`La page ${id} n’existe pas.`);
      });
      subtree.forEach((pageId) => ctx.changed.add(pageId));
      const extra = subtree.length - 1;
      return { output: { ok: true, trashedPages: subtree, restorableDays: 30 }, summary: `Page mise à la corbeille : ${label(page.title)}${extra ? ` (+ ${count(extra, "sous-page")})` : ""}` };
    },
  },

  list_trash: {
    definition: {
      name: "list_trash",
      description: "Liste les pages de la corbeille (id, titre, date de suppression, sous-pages, date de suppression définitive).",
      parameters: { type: "object", properties: {} },
    },
    run: async (_args, ctx) => {
      requirePermission(ctx, "deleteDocument");
      const trash = await listTrash();
      return { output: trash, summary: `Corbeille : ${count(trash.length, "page")}` };
    },
  },

  restore_page: {
    definition: {
      name: "restore_page",
      description: "Restaure une page de la corbeille avec ses sous-pages (à sa place, ou à la racine si sa page parente n’existe plus).",
      parameters: { type: "object", properties: { id: { type: "integer", description: "Id de la page dans la corbeille (list_trash)" } }, required: ["id"] },
    },
    run: async ({ id }, ctx) => {
      requirePermission(ctx, "deleteDocument");
      const { page, restored, movedToRoot } = await restoreDocumentTree(positiveInt(id, "page")).catch(() => {
        throw new ToolError(`La page ${id} n’est pas dans la corbeille.`);
      });
      ctx.changed.add(page.id);
      return { output: { ok: true, restored, movedToRoot }, summary: `Page restaurée : ${label(page.title)}${movedToRoot ? " (à la racine)" : ""}` };
    },
  },

  // ---- Users (administrators only) ----
  list_users: {
    definition: {
      name: "list_users",
      description: "Liste les utilisateurs avec leur rôle et leurs permissions (administrateurs uniquement).",
      parameters: { type: "object", properties: {} },
    },
    run: async (_args, ctx) => {
      requireAdmin(ctx);
      const users = await prisma.user.findMany({
        select: { id: true, username: true, email: true, role: true, userPermissions: true },
        orderBy: { id: "asc" },
      });
      return { output: users, summary: `${count(users.length, "utilisateur")} listé${users.length > 1 ? "s" : ""}` };
    },
  },

  update_user_permissions: {
    definition: {
      name: "update_user_permissions",
      description: `Change les permissions d’un utilisateur (administrateurs uniquement). Clés possibles : ${PERMISSIONS.join(", ")}.`,
      parameters: {
        type: "object",
        properties: {
          userId: { type: "integer" },
          permissions: { type: "object", properties: Object.fromEntries(PERMISSIONS.map((key) => [key, { type: "boolean" }])) },
        },
        required: ["userId", "permissions"],
      },
    },
    run: async ({ userId, permissions }, ctx) => {
      requireAdmin(ctx);
      const id = positiveInt(userId, "utilisateur");
      const user = await prisma.user.findUnique({ where: { id }, select: { username: true, role: true } });
      if (!user) throw new ToolError(`L’utilisateur ${userId} n’existe pas.`);
      if (!permissions || typeof permissions !== "object" || Array.isArray(permissions)) {
        throw new ToolError("`permissions` doit être un objet { permission: booléen }.");
      }
      const entries = Object.entries(permissions as Record<string, unknown>);
      const unknown = entries.filter(([key]) => !PERMISSIONS.includes(key as PermissionKey)).map(([key]) => key);
      if (unknown.length) throw new ToolError(`Permissions inconnues : ${unknown.join(", ")}.`);
      const notBoolean = entries.filter(([, value]) => typeof value !== "boolean").map(([key]) => key);
      if (notBoolean.length) throw new ToolError(`Valeurs non booléennes (true / false attendu) : ${notBoolean.join(", ")}.`);
      const data = Object.fromEntries(entries) as Record<string, boolean>;
      await prisma.userPermissions.upsert({ where: { userId: id }, update: data, create: { userId: id, ...data } });
      return { output: { ok: true, ...(user.role === "ADMIN" && { note: "Les administrateurs ont de toute façon tous les droits." }) }, summary: `Permissions de ${label(user.username)} modifiées` };
    },
  },
};
