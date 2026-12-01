import { NextFunction, Request, Response } from "express";
import { recordVisit } from "./shortcutController";
import { httpError } from "../utils/httpError";
import { findTemplate, longDate } from "../utils/pageTemplates";
import { emptyDatabase } from "../utils/database";
import { prisma } from "../config/prismaClient";
import { ACTIVE, nextPosition, trashDocumentTree } from "../services/documentService";
import { schedulerPreview } from "../services/schedulerService";
import { ancestorsOf, resolveParent } from "../utils/documentTree";
import { DocumentConflictError, reviseDocument } from "../utils/documentRevision";
import { folderChain, resolveFolder } from "../utils/folderTree";

export const createDocument = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const { title, parentId, folderId } = req.body;
    // A template gives the page its type, content and icon.
    const template = req.body.template === undefined ? undefined : findTemplate(req.body.template);
    if (req.body.template !== undefined && !template) throw httpError("Modèle inconnu.");
    const type = template?.type ?? req.body.type;
    const author = await prisma.user.findFirst({ where: { id: req.user.id } });

    if (!author) {
      throw new Error("Utilisateur introuvable");
    }
    const parent = parentId === undefined ? null : await resolveParent(parentId);
    // Sub-pages live under their parent page, never directly in a folder.
    const folder = parent === null && folderId !== undefined ? await resolveFolder(folderId) : null;
    const document = await prisma.document.create({
      data: {
        title: title,
        type: type,
        position: await nextPosition(parent, folder),
        ...(template && { text: template.content(longDate()), icon: template.icon }),
        ...(!template && type === "DATABASE" && { text: JSON.stringify(emptyDatabase()) }),
        ...(parent !== null && { parent: { connect: { id: parent } } }),
        ...(folder !== null && { folder: { connect: { id: folder } } }),
        lastEditor: { connect: { id: author.id } },
        author: {
          connect: { id: author.id },
        },
      },
    });
    res.status(201).json(document);
  } catch (error) {
    next(error);
  }
};

export const getDocuments = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    // The page list (sidebar, dashboard, palette) never needs the content: no text.
    const documents = await prisma.document.findMany({
      where: ACTIVE,
      select: { id: true, title: true, type: true, icon: true, public: true, parentId: true, folderId: true, position: true, authorId: true, lastEditorId: true, created_at: true, last_update: true },
      orderBy: { id: "asc" },
    });
    res.json(documents);
  } catch (error) {
    next(error);
  }
};

export const getDocumentById = async (
  req: Request<{ id: string }>,
  res: Response,
  next: NextFunction,
) => {
  try {
    const id = parseInt(req.params.id, 10);
    const document = await prisma.document.findFirst({ where: { id, ...ACTIVE } });
    if (!document) {
      res.status(404).json({ message: "Document introuvable" });
      return;
    }
    // Signed-out readers of a public page only see the public parts of its tree.
    const visible = (page: { public: boolean }) => Boolean(req.user) || page.public;
    if (req.user) void recordVisit(req.user.id, id);
    const favorite = req.user ? Boolean(await prisma.documentFavorite.findUnique({ where: { userId_documentId: { userId: req.user.id, documentId: id } } })) : false;
    const [ancestors, children, backlinks] = await Promise.all([
      ancestorsOf(document.parentId),
      prisma.document.findMany({
        where: { parentId: id, ...ACTIVE },
        select: { id: true, title: true, type: true, icon: true, public: true },
        orderBy: [{ position: "asc" }, { created_at: "asc" }],
      }),
      // Backlinks: the pages that mention this one ([Titre](/document/id)).
      prisma.document.findMany({
        where: { id: { not: id }, text: { contains: `](/document/${id})` }, ...ACTIVE },
        select: { id: true, title: true, type: true, public: true },
        orderBy: { last_update: "desc" },
        take: 50,
      }),
    ]);
    // Folder path of the page's top-level ancestor (folders hold root pages only), for the breadcrumb.
    const rootFolderId = ancestors.length
      ? (await prisma.document.findUnique({ where: { id: ancestors[0].id }, select: { folderId: true } }))?.folderId ?? null
      : document.folderId;
    res.json({
      ...document,
      folders: req.user ? await folderChain(rootFolderId) : [],
      ancestors: ancestors.filter(visible).map(({ id, title }) => ({ id, title })),
      children: children.filter(visible).map(({ id, title, type, icon }) => ({ id, title, type, icon })),
      backlinks: backlinks.filter(visible).map(({ id, title, type }) => ({ id, title, type })),
      favorite,
    });
  } catch (error) {
    next(error);
  }
};

export const updateDocument = async (
  req: Request<{ id: string }>,
  res: Response,
  next: NextFunction,
) => {
  try {
    const id = parseInt(req.params.id, 10);
    const { title, text, is_public, parentId, folderId, expectedLastUpdate, icon, cover } = req.body;
    const expected = expectedLastUpdate === undefined ? undefined : new Date(expectedLastUpdate);
    if (expected && Number.isNaN(expected.getTime())) {
      res.status(400).json({ message: "expectedLastUpdate invalide" });
      return;
    }
    const document = await reviseDocument(id, req.user.id, { title, text, public: is_public, parentId, folderId, icon, cover }, { mergeRecent: true, expectedLastUpdate: expected });
    res.json(document);
  } catch (error) {
    if (error instanceof DocumentConflictError) {
      // The editor shows the saved version so the user can choose which one to keep.
      const current = await prisma.document.findUnique({ where: { id: parseInt(req.params.id, 10) } }).catch(() => null);
      res.status(409).json({ message: error.message, document: current });
      return;
    }
    next(error);
  }
};

export const deleteDocument = async (
  req: Request<{ id: string }>,
  res: Response,
  next: NextFunction,
) => {
  try {
    const id = parseInt(req.params.id, 10);
    // Deleting puts the page and its sub-pages in the trash (restorable for 30 days).
    const { page, subtree } = await trashDocumentTree(id);
    res.json({ ...page, trashed: subtree.length });
  } catch (error) {
    next(error);
  }
};

/**
 * Data of a scheduler block (::scheduler[id]::) shown by a page: readable by whoever can read
 * the page (signed out too when it is public), only for a scheduler the page really embeds,
 * and without the scheduler's settings or error details.
 */
export const getDocumentScheduler = async (
  req: Request<Record<string, string>>,
  res: Response,
  next: NextFunction,
) => {
  try {
    const id = parseInt(req.params.id, 10);
    const schedulerId = parseInt(req.params.schedulerId, 10);
    const page = await prisma.document.findFirst({ where: { id, ...ACTIVE }, select: { public: true, text: true, type: true } });
    const embedded = page?.type === "TEXT" && new RegExp(`^::scheduler\\[${schedulerId}\\]::[ \\t]*$`, "m").test(page.text);
    if (!page || (!req.user && !page.public) || !embedded) {
      res.status(404).json({ message: "Bloc introuvable" });
      return;
    }
    const preview = await schedulerPreview(schedulerId);
    res.json({
      id: preview.id,
      title: preview.title,
      status: preview.status,
      last_run_at: preview.last_run_at,
      display: preview.display,
      sources: preview.sources.map(({ url, status, result, scraped_at, error, scraper, ...rest }) => ({
        ...("history" in rest && { history: rest.history }),
        instanceId: 0,
        url,
        status,
        result,
        scraped_at,
        // Signed-in readers see why a URL fails; public readers only that it does.
        error: error ? (req.user ? error : "Erreur") : null,
        scraper: scraper && { id: 0, name: "", display_template: scraper.display_template },
      })),
    });
  } catch (error) {
    next(error);
  }
};
