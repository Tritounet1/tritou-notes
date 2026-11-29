import { prisma } from "../config/prismaClient";
import type { Prisma } from "../generated/prisma/client";
import { reviseDocument } from "../utils/documentRevision";
import { httpError, notFound } from "../utils/httpError";
import { restoreDocumentTree, trashDocumentTree } from "./documentService";

// Undoing an assistant reply: pages it created go to the trash, pages it edited get back their
// content from before (the version the edit kept), pages it trashed come back.

export interface TurnChange {
  documentId: number;
  title: string;
  kind: "created" | "edited" | "trashed";
  /** Version holding the content from before the reply (edited pages). */
  versionId?: number;
  /** The page's version right after the reply: a later edit by someone else is detected. */
  last_update: string;
}

/** What the reply that started at `startedAt` did to the pages it touched. */
export const collectTurnChanges = async (documentIds: number[], startedAt: Date): Promise<TurnChange[]> => {
  const changes: TurnChange[] = [];
  for (const documentId of documentIds) {
    const page = await prisma.document.findUnique({ where: { id: documentId }, select: { id: true, title: true, created_at: true, deleted_at: true, last_update: true } });
    if (!page) continue;
    const base = { documentId, title: page.title, last_update: page.last_update.toISOString() };
    if (page.created_at >= startedAt) changes.push({ ...base, kind: "created" });
    else if (page.deleted_at && page.deleted_at >= startedAt) changes.push({ ...base, kind: "trashed" });
    else {
      // The first version kept during the reply holds the content from before it.
      const version = await prisma.documentHistory.findFirst({ where: { documentId, created_at: { gte: startedAt } }, orderBy: [{ created_at: "asc" }, { id: "asc" }], select: { id: true } });
      if (version) changes.push({ ...base, kind: "edited", versionId: version.id });
    }
  }
  return changes;
};

/** Records a reply's changes (nothing when it changed no page). */
export const recordTurn = async (conversationId: number, afterMessageId: number, startedAt: Date, documentIds: number[]) => {
  const changes = await collectTurnChanges(documentIds, startedAt);
  if (!changes.length) return null;
  return prisma.aiTurn.create({ data: { conversationId, afterMessageId, started_at: startedAt, changes: changes as unknown as Prisma.InputJsonValue } });
};

export const turnsOf = async (conversationId: number) =>
  ((await prisma.aiTurn.findMany({ where: { conversationId }, orderBy: { id: "asc" } })) ?? []).map((turn) => ({ id: turn.id, afterMessageId: turn.afterMessageId, changes: turn.changes as unknown as TurnChange[], undone_at: turn.undone_at }));

/**
 * Undoes a reply. Pages changed since by someone else are left alone (listed in `modified`)
 * unless `force` is set.
 */
export const undoTurn = async (turnId: number, userId: number, force = false) => {
  const turn = await prisma.aiTurn.findUnique({ where: { id: turnId }, include: { conversation: { select: { authorId: true } } } });
  if (!turn || turn.conversation.authorId !== userId) throw notFound("Réponse introuvable");
  if (turn.undone_at) throw httpError("Ces modifications ont déjà été annulées.", 409);
  const changes = turn.changes as unknown as TurnChange[];

  const modified: string[] = [];
  for (const change of changes) {
    const page = await prisma.document.findUnique({ where: { id: change.documentId }, select: { last_update: true } });
    if (page && page.last_update.toISOString() !== change.last_update) modified.push(change.title || "Sans titre");
  }
  if (modified.length && !force) return { done: false as const, modified };

  const undone: string[] = [];
  for (const change of changes) {
    const page = await prisma.document.findUnique({ where: { id: change.documentId }, select: { id: true, deleted_at: true } });
    if (!page) continue;
    if (change.kind === "created" && !page.deleted_at) await trashDocumentTree(page.id);
    else if (change.kind === "trashed" && page.deleted_at) await restoreDocumentTree(page.id);
    else if (change.kind === "edited" && change.versionId && !page.deleted_at) {
      const version = await prisma.documentHistory.findUnique({ where: { id: change.versionId } });
      if (!version) continue;
      await reviseDocument(page.id, userId, { title: version.title, text: version.text });
    } else continue;
    undone.push(change.title || "Sans titre");
  }
  await prisma.aiTurn.update({ where: { id: turn.id }, data: { undone_at: new Date() } });
  return { done: true as const, undone, documentIds: changes.map((change) => change.documentId) };
};
