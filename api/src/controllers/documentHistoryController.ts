import { NextFunction, Request, Response } from "express";
import { prisma } from "../config/prismaClient";
import { MAX_VERSIONS, reviseDocument } from "../utils/documentRevision";
import { httpError, notFound } from "../utils/httpError";

// A page's versions: list, name (named versions are never pruned), save the current state
// under a name, restore one.

const MAX_NAME = 120;

const parseName = (value: unknown) => {
  if (value === null || value === undefined || (typeof value === "string" && !value.trim())) return null;
  if (typeof value !== "string") throw httpError("Nom de version invalide.");
  return value.trim().slice(0, MAX_NAME);
};

export const getDocumentHistoriesByDocumentId = async (req: Request<{ id: string }>, res: Response, next: NextFunction) => {
  try {
    const id = parseInt(req.params.id, 10);
    // Latest versions and every named one, returned oldest first (each is compared with the previous).
    const [latest, named] = await Promise.all([
      prisma.documentHistory.findMany({
        where: { documentId: id },
        orderBy: [{ created_at: "desc" }, { id: "desc" }],
        take: MAX_VERSIONS,
        include: { author: { select: { username: true } } },
      }),
      prisma.documentHistory.findMany({ where: { documentId: id, name: { not: null } }, include: { author: { select: { username: true } } } }),
    ]);
    const byId = new Map([...latest, ...named].map((version) => [version.id, version]));
    const versions = [...byId.values()].sort((a, b) => a.created_at.getTime() - b.created_at.getTime() || a.id - b.id);
    res.json(versions.map(({ author, ...version }) => ({ ...version, authorName: author?.username ?? null })));
  } catch (error) {
    next(error);
  }
};

/** Names (or unnames, with an empty name) a version. */
export const nameVersion = async (req: Request<Record<string, string>>, res: Response, next: NextFunction) => {
  try {
    const version = await prisma.documentHistory.findUnique({ where: { id: parseInt(req.params.versionId, 10) } });
    if (!version) throw notFound("Version introuvable");
    const updated = await prisma.documentHistory.update({ where: { id: version.id }, data: { name: parseName(req.body?.name) } });
    res.json(updated);
  } catch (error) {
    next(error);
  }
};

/** Keeps the page's current state as a named version ("checkpoint"). */
export const saveNamedVersion = async (req: Request<Record<string, string>>, res: Response, next: NextFunction) => {
  try {
    const page = await prisma.document.findFirst({ where: { id: parseInt(req.params.id, 10), deleted_at: null } });
    if (!page) throw notFound("Document introuvable");
    const name = parseName(req.body?.name);
    if (!name) throw httpError("Donnez un nom à cette version.");
    const version = await prisma.documentHistory.create({
      data: { title: page.title, text: page.text, public: page.public, name, document: { connect: { id: page.id } }, author: { connect: { id: req.user.id } } },
    });
    res.status(201).json(version);
  } catch (error) {
    next(error);
  }
};

/** Puts the page back to a version (its current state becomes a version itself). */
export const restoreVersion = async (req: Request<Record<string, string>>, res: Response, next: NextFunction) => {
  try {
    const version = await prisma.documentHistory.findUnique({ where: { id: parseInt(req.params.versionId, 10) } });
    if (!version) throw notFound("Version introuvable");
    const document = await reviseDocument(version.documentId, req.user.id, { title: version.title, text: version.text });
    res.json(document);
  } catch (error) {
    next(error);
  }
};
