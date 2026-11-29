import { NextFunction, Request, Response } from "express";
import { prisma } from "../config/prismaClient";
import { notFound } from "../utils/httpError";
import { searchPages } from "../services/searchService";
import { semanticSearch } from "../services/semanticService";

// The signed-in user's starred pages and recently opened pages.

const PAGE = { id: true, title: true, type: true, icon: true, cover: true, last_update: true } as const;
const RECENT_LIMIT = 8;

export const getShortcuts = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const [favorites, visits] = await Promise.all([
      prisma.documentFavorite.findMany({
        where: { userId: req.user.id, document: { deleted_at: null } },
        orderBy: [{ position: "asc" }, { created_at: "asc" }],
        select: { document: { select: PAGE } },
      }),
      prisma.documentVisit.findMany({
        where: { userId: req.user.id, document: { deleted_at: null } },
        orderBy: { visited_at: "desc" },
        take: RECENT_LIMIT,
        select: { visited_at: true, document: { select: PAGE } },
      }),
    ]);
    res.json({
      favorites: favorites.map((favorite) => favorite.document),
      recents: visits.map((visit) => ({ ...visit.document, visited_at: visit.visited_at })),
    });
  } catch (error) {
    next(error);
  }
};

/** Pages whose title or content matches ?q= (text, tasks, cells), with an excerpt. */
export const searchDocuments = async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.json(await searchPages(String(req.query.q ?? "").slice(0, 200)));
  } catch (error) {
    next(error);
  }
};

/** Pages closest in meaning to ?q= (null when semantic search is off). */
export const semanticDocuments = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const query = String(req.query.q ?? "").trim();
    res.json(query.length < 3 ? [] : await semanticSearch(query, 6));
  } catch (error) {
    next(error);
  }
};

/**
 * The page graph: every page (outside the trash) and its links — parent → sub-page, and
 * mentions ([Titre](/document/id), ::page[id]::) between pages.
 */
export const getPageGraph = async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const pages = await prisma.document.findMany({ where: { deleted_at: null }, select: { id: true, title: true, type: true, icon: true, parentId: true, text: true } });
    const ids = new Set(pages.map((page) => page.id));
    const edges: { source: number; target: number; kind: "sub" | "mention" }[] = [];
    const seen = new Set<string>();
    const add = (source: number, target: number, kind: "sub" | "mention") => {
      const key = `${Math.min(source, target)}-${Math.max(source, target)}`;
      if (source === target || !ids.has(target) || seen.has(key)) return;
      seen.add(key);
      edges.push({ source, target, kind });
    };
    for (const page of pages) if (page.parentId !== null && ids.has(page.parentId)) add(page.parentId, page.id, "sub");
    for (const page of pages) {
      if (page.type !== "TEXT") continue;
      for (const match of page.text.matchAll(/\]\(\/document\/(\d+)\)|^::page\[(\d+)\]::/gm)) add(page.id, Number(match[1] ?? match[2]), "mention");
    }
    res.json({ nodes: pages.map(({ text: _text, ...page }) => page), edges });
  } catch (error) {
    next(error);
  }
};

/** Stars ({ favorite: true }) or unstars a page. */
export const setFavorite = async (req: Request<Record<string, string>>, res: Response, next: NextFunction) => {
  try {
    const documentId = parseInt(req.params.id, 10);
    const page = await prisma.document.findFirst({ where: { id: documentId, deleted_at: null }, select: { id: true } });
    if (!page) throw notFound("Document introuvable");
    const key = { userId_documentId: { userId: req.user.id, documentId } };
    if (req.body?.favorite === false) {
      await prisma.documentFavorite.deleteMany({ where: { userId: req.user.id, documentId } });
    } else {
      const last = await prisma.documentFavorite.findFirst({ where: { userId: req.user.id }, orderBy: { position: "desc" }, select: { position: true } });
      await prisma.documentFavorite.upsert({ where: key, create: { userId: req.user.id, documentId, position: (last?.position ?? -1) + 1 }, update: {} });
    }
    res.json({ favorite: req.body?.favorite !== false });
  } catch (error) {
    next(error);
  }
};

/** Records that the user opened a page (never blocks nor fails the page itself). */
export const recordVisit = (userId: number, documentId: number) =>
  Promise.resolve()
    .then(() =>
      prisma.documentVisit.upsert({
        where: { userId_documentId: { userId, documentId } },
        create: { userId, documentId },
        update: { visited_at: new Date() },
      }),
    )
    .catch(() => undefined);
