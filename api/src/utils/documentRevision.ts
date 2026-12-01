import { nextPosition } from "../services/documentService";
import { documentEvents } from "./documentEvents";
import { prisma } from "../config/prismaClient";
import type { Prisma } from "../generated/prisma/client";
import { InvalidParentError, resolveParent } from "./documentTree";
import { resolveFolder } from "./folderTree";
import { httpError, notFound } from "./httpError";

export interface DocumentChanges {
  title?: string;
  text?: string;
  public?: boolean;
  /** Moves the page under another page; null = root. Validated against cycles. */
  parentId?: unknown;
  /** Moves the page into a folder (null = no folder). Only root pages live in folders. */
  folderId?: unknown;
  /** Appearance (no version is kept for it): emoji icon and cover, null to remove. */
  icon?: unknown;
  cover?: unknown;
}

export const COVER_PRESETS = ["dots", "stripes", "grid", "ink", "ink-neon", "sunset", "ocean", "forest", "dusk", "sand"];

/** A page icon: one emoji (a few code points), or null. */
export const parseIcon = (value: unknown) => {
  if (value === null || value === "") return null;
  if (typeof value !== "string" || [...value].length > 8 || /[<>\s\w]/.test(value)) throw httpError("Icône invalide (un emoji).");
  return value;
};

/** A cover: a preset, an https image URL, or null. */
const parseCover = (value: unknown) => {
  if (value === null || value === "") return null;
  if (typeof value === "string" && COVER_PRESETS.includes(value)) return value;
  if (typeof value === "string" && value.length <= 1000) {
    try {
      if (new URL(value).protocol === "https:") return value;
    } catch {
      // Not a URL: refused below.
    }
  }
  throw httpError("Couverture invalide (un motif ou une image https).");
};

/** Editor saves of one author closer than this are grouped into a single version. */
export const MERGE_WINDOW_MS = 10 * 60 * 1000;
/** Versions kept per page; older ones are deleted. */
export const MAX_VERSIONS = 200;

/** The page changed since the caller read it (optimistic concurrency control). */
export class DocumentConflictError extends Error {
  status = 409;
  constructor() {
    super("La page a été modifiée entre-temps (autre onglet, autre utilisateur ou assistant).");
  }
}

export interface RevisionOptions {
  /** `last_update` the caller based its changes on; the write is refused if the page changed since. */
  expectedLastUpdate?: Date;
  /**
   * Autosave from the editor: reuse the latest version when the same author saved it less
   * than MERGE_WINDOW_MS ago, so a typing session yields one version instead of one per pause.
   */
  mergeRecent?: boolean;
}

/**
 * Saves the current version to DocumentHistory when the title, text or visibility changes,
 * then applies `changes`. Shared by the editor (PUT /api/documents/:id) and the AI tools:
 * AI edits always get their own version, so each one can be undone from the page history.
 */
export const reviseDocument = async (id: number, authorId: number, changes: DocumentChanges, { mergeRecent = false, expectedLastUpdate }: RevisionOptions = {}) => {
  // Pages in the trash cannot be edited (restore them first).
  const previous_document = await prisma.document.findFirst({
    where: { id: id, deleted_at: null },
  });

  if (!previous_document) {
    throw notFound("Le document n'existe pas");
  }
  if (expectedLastUpdate && previous_document.last_update.getTime() !== expectedLastUpdate.getTime()) {
    throw new DocumentConflictError();
  }

  const author = await prisma.user.findFirst({ where: { id: authorId } });

  if (!author) {
    throw new Error("Utilisateur introuvable");
  }

  // `parentId` is only sent when moving the page (null = back to the root).
  const parent = changes.parentId === undefined ? undefined : await resolveParent(changes.parentId, id);
  const folder = changes.folderId === undefined ? undefined : await resolveFolder(changes.folderId);
  if (parent != null && folder != null) throw new InvalidParentError("Une sous-page ne peut pas être dans un dossier");
  // A moved page goes at the end of its new siblings.
  let position: number | undefined;
  if (parent !== undefined || folder !== undefined) {
    const newParent = parent !== undefined ? parent : folder != null ? null : previous_document.parentId;
    const newFolder = newParent !== null ? null : folder !== undefined ? folder : previous_document.folderId;
    const oldFolder = previous_document.parentId !== null ? null : previous_document.folderId;
    if (newParent !== previous_document.parentId || newFolder !== oldFolder) position = await nextPosition(newParent, newFolder);
  }

  try {
    // The version and the update are written together: a refused update leaves no version behind.
    const updated = await prisma.$transaction(async (tx) => {
      const contentChanged =
        (changes.title !== undefined && changes.title !== previous_document.title) ||
        (changes.text !== undefined && changes.text !== previous_document.text) ||
        (changes.public !== undefined && changes.public !== previous_document.public);
      // An editor continuing their own recent session shares the version taken at its start.
      const continuingSession = mergeRecent && previous_document.lastEditorId === author.id && (await hasRecentVersion(tx, id));
      if (contentChanged && !continuingSession) {
        // The version keeps the previous content, so it belongs to whoever wrote that content.
        const previousWriter = previous_document.lastEditorId ?? previous_document.authorId;
        await tx.documentHistory.create({
          data: {
            title: previous_document.title,
            text: previous_document.text,
            public: previous_document.public,
            document: { connect: { id } },
            ...(previousWriter !== null && { author: { connect: { id: previousWriter } } }),
          },
        });
        await pruneVersions(tx, id);
      }

      return tx.document.update({
        // With expectedLastUpdate, a concurrent write makes this match nothing (P2025).
        where: { id, ...(expectedLastUpdate && { last_update: expectedLastUpdate }) },
        data: {
          title: changes.title,
          text: changes.text,
          // The creator (author) never changes; the last editor does.
          lastEditor: { connect: { id: author.id } },
          public: changes.public,
          ...(changes.icon !== undefined && { icon: parseIcon(changes.icon) }),
          ...(changes.cover !== undefined && { cover: parseCover(changes.cover) }),
          ...(parent !== undefined && {
            parent: parent === null ? { disconnect: true } : { connect: { id: parent } },
          }),
          // A page goes either under a page or into a folder: placing it in one leaves the other.
          ...(folder !== undefined
            ? { folder: folder === null ? { disconnect: true } : { connect: { id: folder } } }
            : parent != null && { folder: { disconnect: true } }),
          ...(folder != null && parent === undefined && { parent: { disconnect: true } }),
          ...(position !== undefined && { position }),
          last_update: new Date(),
        },
      });
    });
    documentEvents.emit("revised", { id, text: updated.text, last_update: updated.last_update });
    return updated;
  } catch (error) {
    if (expectedLastUpdate && (error as { code?: string }).code === "P2025") throw new DocumentConflictError();
    throw error;
  }
};

type Tx = Prisma.TransactionClient;

const hasRecentVersion = async (tx: Tx, documentId: number) => {
  const latest = await tx.documentHistory.findFirst({ where: { documentId }, orderBy: [{ created_at: "desc" }, { id: "desc" }] });
  return latest !== null && Date.now() - latest.created_at.getTime() < MERGE_WINDOW_MS;
};

const pruneVersions = async (tx: Tx, documentId: number) => {
  const stale = await tx.documentHistory.findMany({
    where: { documentId, name: null },
    orderBy: [{ created_at: "desc" }, { id: "desc" }],
    skip: MAX_VERSIONS,
    select: { id: true },
  });
  if (stale.length > 0) await tx.documentHistory.deleteMany({ where: { id: { in: stale.map(({ id }) => id) } } });
};
