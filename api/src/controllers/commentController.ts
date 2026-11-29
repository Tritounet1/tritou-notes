import { NextFunction, Request, Response } from "express";
import { prisma } from "../config/prismaClient";
import { notify } from "../services/notificationService";
import { httpError, notFound } from "../utils/httpError";

// Comment threads on pages, with @mentions (notified) and resolution.

const MAX_BODY = 4000;
const MAX_QUOTE = 1000;
const AUTHOR = { select: { id: true, username: true } } as const;

const bodyOf = (value: unknown) => {
  if (typeof value !== "string" || !value.trim()) throw httpError("Le commentaire est vide.");
  return value.trim().slice(0, MAX_BODY);
};

/** Users named with @username in a comment (case-insensitive), the author excepted. */
export const mentionedUsers = async (body: string, authorId: number) => {
  const names = [...new Set([...body.matchAll(/(?:^|[^\w@])@([\w.-]{2,40})/g)].map((match) => match[1].replace(/[.-]+$/, "").toLowerCase()))];
  if (!names.length) return [];
  const users = await prisma.user.findMany({ where: { username: { in: names, mode: "insensitive" } }, select: { id: true, username: true } });
  return users.filter((user) => user.id !== authorId);
};

/** Mentioned users, and the people of the thread for a reply, are notified once each. */
const notifyComment = async (comment: { id: number; body: string; documentId: number; parentId: number | null }, author: { id: number; username: string }, pageTitle: string) => {
  const link = `/document/${comment.documentId}?comment=${comment.parentId ?? comment.id}`;
  const excerpt = comment.body.length > 200 ? `${comment.body.slice(0, 200)}…` : comment.body;
  const notified = new Set<number>([author.id]);
  for (const user of await mentionedUsers(comment.body, author.id)) {
    notified.add(user.id);
    await notify(user.id, { title: `${author.username} vous a mentionné sur « ${pageTitle || "Sans titre"} »`, body: excerpt, link, kind: "mention" });
  }
  if (comment.parentId) {
    const thread = await prisma.comment.findMany({ where: { OR: [{ id: comment.parentId }, { parentId: comment.parentId }] }, select: { authorId: true } });
    for (const { authorId } of thread) {
      if (authorId === null || notified.has(authorId)) continue;
      notified.add(authorId);
      await notify(authorId, { title: `${author.username} a répondu sur « ${pageTitle || "Sans titre"} »`, body: excerpt, link, kind: "mention" });
    }
  }
};

/** Threads of a page, oldest first, with their replies. */
export const getComments = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const documentId = parseInt(String(req.query.documentId), 10);
    const threads = await prisma.comment.findMany({
      where: { documentId, parentId: null, document: { deleted_at: null } },
      orderBy: { created_at: "asc" },
      include: { author: AUTHOR, replies: { orderBy: { created_at: "asc" }, include: { author: AUTHOR } } },
    });
    res.json(threads);
  } catch (error) {
    next(error);
  }
};

export const createComment = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const body = bodyOf(req.body?.body);
    let documentId = parseInt(String(req.body?.documentId), 10);
    let parentId: number | null = null;
    if (req.body?.parentId != null) {
      const parent = await prisma.comment.findUnique({ where: { id: parseInt(String(req.body.parentId), 10) } });
      if (!parent || parent.parentId !== null) throw httpError("Fil de discussion introuvable.");
      parentId = parent.id;
      documentId = parent.documentId;
    }
    const page = await prisma.document.findFirst({ where: { id: documentId, deleted_at: null }, select: { id: true, title: true } });
    if (!page) throw notFound("Document introuvable");
    const quote = parentId === null && typeof req.body?.quote === "string" && req.body.quote.trim() ? req.body.quote.trim().slice(0, MAX_QUOTE) : null;
    const comment = await prisma.comment.create({
      data: { body, quote, document: { connect: { id: page.id } }, author: { connect: { id: req.user.id } }, ...(parentId !== null && { parent: { connect: { id: parentId } } }) },
      include: { author: AUTHOR },
    });
    // A reply reopens a resolved thread.
    if (parentId !== null) await prisma.comment.updateMany({ where: { id: parentId, resolved_at: { not: null } }, data: { resolved_at: null } });
    await notifyComment(comment, { id: req.user.id, username: req.user.username }, page.title).catch((error) => console.error("Could not notify a comment:", error));
    res.status(201).json(comment);
  } catch (error) {
    next(error);
  }
};

/** Edits (its author) or resolves / reopens (anyone) a comment. */
export const updateComment = async (req: Request<Record<string, string>>, res: Response, next: NextFunction) => {
  try {
    const comment = await prisma.comment.findUnique({ where: { id: parseInt(req.params.id, 10) } });
    if (!comment) throw notFound("Commentaire introuvable");
    const data: { body?: string; resolved_at?: Date | null } = {};
    if (req.body?.body !== undefined) {
      if (comment.authorId !== req.user.id) throw httpError("Seul son auteur peut modifier un commentaire.", 403);
      data.body = bodyOf(req.body.body);
    }
    if (typeof req.body?.resolved === "boolean") {
      if (comment.parentId !== null) throw httpError("Seul un fil se résout.");
      data.resolved_at = req.body.resolved ? new Date() : null;
    }
    res.json(await prisma.comment.update({ where: { id: comment.id }, data, include: { author: AUTHOR } }));
  } catch (error) {
    next(error);
  }
};

export const deleteComment = async (req: Request<Record<string, string>>, res: Response, next: NextFunction) => {
  try {
    const comment = await prisma.comment.findUnique({ where: { id: parseInt(req.params.id, 10) } });
    if (!comment) throw notFound("Commentaire introuvable");
    if (comment.authorId !== req.user.id && req.user.role !== "ADMIN") throw httpError("Seul son auteur peut supprimer un commentaire.", 403);
    await prisma.comment.delete({ where: { id: comment.id } });
    res.status(204).end();
  } catch (error) {
    next(error);
  }
};

/** Who can be @mentioned. */
export const getMentionable = async (_req: Request, res: Response, next: NextFunction) => {
  try {
    res.json(await prisma.user.findMany({ select: { id: true, username: true }, orderBy: { username: "asc" } }));
  } catch (error) {
    next(error);
  }
};
