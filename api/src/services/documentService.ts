import { prisma } from "../config/prismaClient";
import { removeDocumentImages } from "../utils/documentImageStorage";
import { descendantIds } from "../utils/documentTree";
import { notFound } from "../utils/httpError";

/** Days a page stays in the trash before it is deleted for good. */
export const TRASH_DAYS = 30;

/** Pages that are not in the trash: every read and write of pages goes through this filter. */
export const ACTIVE = { deleted_at: null } as const;

/** Deletes a page with all its sub-pages, their histories and their image files, for good. */
export const deleteDocumentTree = async (id: number) => {
  const subtree = [id, ...(await descendantIds(id))];
  // One statement: sub-pages, histories and image metadata go with it (DB cascades).
  const deleted = await prisma.document.delete({ where: { id } });
  await Promise.all(subtree.map((pageId) =>
    removeDocumentImages(pageId).catch((error) => console.error("Image cleanup failed for document", pageId, error)),
  ));
  return { deleted, subtree };
};

/** Puts a page and its sub-pages in the trash (they disappear everywhere, restorable for 30 days). */
export const trashDocumentTree = async (id: number) => {
  const page = await prisma.document.findFirst({ where: { id, ...ACTIVE }, select: { id: true, title: true } });
  if (!page) throw notFound("Le document n'existe pas");
  const subtree = [id, ...(await descendantIds(id))];
  // Sub-pages trashed earlier keep their own trash entry.
  await prisma.document.updateMany({ where: { id: { in: subtree }, ...ACTIVE }, data: { deleted_at: new Date(), trashRootId: id } });
  return { page, subtree };
};

/** A page of the trash (one that was trashed itself, not one of its sub-pages), or a 404. */
const trashedRoot = async (id: number) => {
  const page = await prisma.document.findFirst({ where: { id, trashRootId: id }, select: { id: true, title: true, parentId: true } });
  if (!page) throw notFound("Cette page n’est pas dans la corbeille");
  return page;
};

/** Brings a trashed page back with its sub-pages; at the root when its parent is gone. */
export const restoreDocumentTree = async (id: number) => {
  const page = await trashedRoot(id);
  const parent = page.parentId === null ? null : await prisma.document.findFirst({ where: { id: page.parentId, ...ACTIVE }, select: { id: true } });
  await prisma.$transaction([
    prisma.document.updateMany({ where: { trashRootId: id }, data: { deleted_at: null, trashRootId: null } }),
    ...(page.parentId !== null && !parent ? [prisma.document.update({ where: { id }, data: { parentId: null } })] : []),
  ]);
  const restored = await prisma.document.count({ where: { id: { in: [id, ...(await descendantIds(id))] }, ...ACTIVE } });
  return { page, restored, movedToRoot: page.parentId !== null && !parent };
};

/** Deletes a trashed page for good (with its sub-pages). */
export const purgeTrashedDocument = async (id: number) => {
  const page = await trashedRoot(id);
  const { subtree } = await deleteDocumentTree(page.id);
  return { page, subtree };
};

export interface TrashEntry {
  id: number;
  title: string;
  type: string;
  deleted_at: Date;
  /** Sub-pages trashed with it. */
  subPages: number;
  /** When it will be deleted for good. */
  purge_at: Date;
}

/** The pages in the trash, most recent first. */
export const listTrash = async (): Promise<TrashEntry[]> => {
  const trashed = await prisma.document.findMany({
    where: { deleted_at: { not: null } },
    select: { id: true, title: true, type: true, deleted_at: true, trashRootId: true },
    orderBy: { deleted_at: "desc" },
  });
  const counts = new Map<number, number>();
  for (const page of trashed) if (page.trashRootId !== null && page.trashRootId !== page.id) counts.set(page.trashRootId, (counts.get(page.trashRootId) ?? 0) + 1);
  return trashed
    .filter((page) => page.trashRootId === page.id)
    .map((page) => ({
      id: page.id,
      title: page.title,
      type: page.type,
      deleted_at: page.deleted_at!,
      subPages: counts.get(page.id) ?? 0,
      purge_at: new Date(page.deleted_at!.getTime() + TRASH_DAYS * 24 * 60 * 60 * 1000),
    }));
};

/** Deletes for good the pages trashed more than TRASH_DAYS ago. Returns how many were purged. */
export const purgeExpiredTrash = async (now = new Date()) => {
  const cutoff = new Date(now.getTime() - TRASH_DAYS * 24 * 60 * 60 * 1000);
  const expired = await prisma.document.findMany({ where: { deleted_at: { lt: cutoff } }, select: { id: true, trashRootId: true } });
  const roots = expired.filter((page) => page.trashRootId === page.id);
  for (const root of roots) await deleteDocumentTree(root.id).catch((error) => console.error("Trash purge failed for document", root.id, error));
  return roots.length;
};

/** Empties the trash. */
export const emptyTrash = async () => {
  const roots = (await listTrash()).map((entry) => entry.id);
  for (const id of roots) await deleteDocumentTree(id);
  return roots.length;
};

