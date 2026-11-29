import { beforeEach, describe, expect, it, vi } from "vitest";
import { db, resetDatabase } from "./helpers/database";
vi.mock("../config/prismaClient", async () => ({ prisma: (await import("./helpers/database")).db }));
const trash = vi.hoisted(() => ({ trashDocumentTree: vi.fn(), restoreDocumentTree: vi.fn() }));
vi.mock("../services/documentService", () => trash);
import { collectTurnChanges, undoTurn } from "../services/aiUndoService";

const started = new Date("2026-11-30T10:00:00Z");
const after = new Date("2026-11-30T10:00:05Z");

beforeEach(() => {
  resetDatabase();
  trash.trashDocumentTree.mockReset();
  trash.restoreDocumentTree.mockReset();
  db.user.findFirst.mockResolvedValue({ id: 7 });
});

describe("undoing an assistant reply", () => {
  it("records created, edited and trashed pages", async () => {
    const pages: Record<number, object> = {
      1: { id: 1, title: "Nouvelle", created_at: after, deleted_at: null, last_update: after },
      2: { id: 2, title: "Notes", created_at: new Date("2026-01-01"), deleted_at: null, last_update: after },
      3: { id: 3, title: "Vieille", created_at: new Date("2026-01-01"), deleted_at: after, last_update: after },
      4: { id: 4, title: "Juste déplacée", created_at: new Date("2026-01-01"), deleted_at: null, last_update: after },
    };
    db.document.findUnique.mockImplementation(async ({ where: { id } }: { where: { id: number } }) => pages[id]);
    db.documentHistory.findFirst.mockImplementation(async ({ where }: { where: { documentId: number } }) => (where.documentId === 2 ? { id: 40 } : null));
    const changes = await collectTurnChanges([1, 2, 3, 4], started);
    expect(changes.map((change) => [change.documentId, change.kind, change.versionId])).toEqual([[1, "created", undefined], [2, "edited", 40], [3, "trashed", undefined]]);
  });

  it("puts everything back, and asks first when a page changed since", async () => {
    const changes = [
      { documentId: 1, title: "Nouvelle", kind: "created", last_update: after.toISOString() },
      { documentId: 2, title: "Notes", kind: "edited", versionId: 40, last_update: after.toISOString() },
      { documentId: 3, title: "Vieille", kind: "trashed", last_update: after.toISOString() },
    ];
    db.aiTurn.findUnique.mockResolvedValue({ id: 9, changes, undone_at: null, conversation: { authorId: 7 } });
    const pages: Record<number, { id: number; deleted_at: Date | null; last_update: Date }> = {
      1: { id: 1, deleted_at: null, last_update: after },
      2: { id: 2, deleted_at: null, last_update: new Date("2026-11-30T11:00:00Z") },
      3: { id: 3, deleted_at: after, last_update: after },
    };
    db.document.findUnique.mockImplementation(async ({ where: { id } }: { where: { id: number } }) => pages[id]);
    expect(await undoTurn(9, 7)).toEqual({ done: false, modified: ["Notes"] });
    expect(trash.trashDocumentTree).not.toHaveBeenCalled();

    db.documentHistory.findUnique.mockResolvedValue({ id: 40, title: "Notes", text: "Avant" });
    db.document.findFirst.mockResolvedValue({ id: 2, title: "Notes", text: "Après", public: false });
    const result = await undoTurn(9, 7, true);
    expect(result).toMatchObject({ done: true, undone: ["Nouvelle", "Notes", "Vieille"] });
    expect(trash.trashDocumentTree).toHaveBeenCalledWith(1);
    expect(trash.restoreDocumentTree).toHaveBeenCalledWith(3);
    expect(db.document.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ text: "Avant" }) }));
    expect(db.aiTurn.update).toHaveBeenCalledWith({ where: { id: 9 }, data: { undone_at: expect.any(Date) } });
  });

  it("only lets the conversation's author undo, once", async () => {
    db.aiTurn.findUnique.mockResolvedValue({ id: 9, changes: [], undone_at: null, conversation: { authorId: 8 } });
    await expect(undoTurn(9, 7)).rejects.toMatchObject({ status: 404 });
    db.aiTurn.findUnique.mockResolvedValue({ id: 9, changes: [], undone_at: new Date(), conversation: { authorId: 7 } });
    await expect(undoTurn(9, 7)).rejects.toMatchObject({ status: 409 });
  });
});
