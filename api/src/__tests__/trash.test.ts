import { beforeEach, describe, expect, it, vi } from "vitest";
import { db, resetDatabase } from "./helpers/database";
import { call } from "./helpers/http";
vi.mock("../config/prismaClient", async () => ({ prisma: (await import("./helpers/database")).db }));
vi.mock("../utils/documentImageStorage", () => ({ removeDocumentImages: vi.fn().mockResolvedValue(undefined) }));
import * as trash from "../controllers/trashController";
import { purgeExpiredTrash, TRASH_DAYS } from "../services/documentService";
import { removeDocumentImages } from "../utils/documentImageStorage";

const DAY = 24 * 60 * 60 * 1000;

beforeEach(() => {
  resetDatabase();
  vi.mocked(removeDocumentImages).mockClear();
});

describe("trash", () => {
  it("lists trashed pages once, with their trashed sub-pages counted", async () => {
    const at = new Date("2026-11-20T08:00:00Z");
    db.document.findMany.mockResolvedValue([
      { id: 5, title: "Projet", type: "TEXT", deleted_at: at, trashRootId: 5 },
      { id: 6, title: "Tâches", type: "TODO", deleted_at: at, trashRootId: 5 },
      { id: 9, title: "Seule", type: "EXCEL", deleted_at: at, trashRootId: 9 },
    ]);
    const body = (await call(trash.getTrash)).json.mock.calls[0][0];
    expect(body.map((entry: { id: number; subPages: number }) => [entry.id, entry.subPages])).toEqual([[5, 1], [9, 0]]);
    expect(body[0].purge_at).toEqual(new Date(at.getTime() + TRASH_DAYS * DAY));
    expect(db.document.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { deleted_at: { not: null } } }));
  });

  it("restores a page under its parent when the parent still exists", async () => {
    db.document.findFirst.mockResolvedValueOnce({ id: 12, title: "Notes", parentId: 3 }).mockResolvedValueOnce({ id: 3 });
    const ctx = await call(trash.restoreTrashed);
    expect(db.document.updateMany).toHaveBeenCalledWith({ where: { trashRootId: 12 }, data: { deleted_at: null, trashRootId: null } });
    expect(db.document.update).not.toHaveBeenCalled();
    expect(ctx.json).toHaveBeenCalledWith(expect.objectContaining({ id: 12, movedToRoot: false }));
  });

  it("refuses to restore or purge a page that is not a trash entry", async () => {
    db.document.findFirst.mockResolvedValue(null);
    expect((await call(trash.restoreTrashed)).next).toHaveBeenCalledWith(expect.objectContaining({ status: 404 }));
    expect((await call(trash.deleteTrashed)).next).toHaveBeenCalledWith(expect.objectContaining({ status: 404 }));
    expect(db.document.delete).not.toHaveBeenCalled();
  });

  it("deletes a trash entry for good, with its images", async () => {
    db.document.findFirst.mockResolvedValue({ id: 12, title: "Notes", parentId: null });
    db.document.findMany.mockResolvedValueOnce([{ id: 13 }]).mockResolvedValueOnce([]);
    const ctx = await call(trash.deleteTrashed);
    expect(db.document.delete).toHaveBeenCalledWith({ where: { id: 12 } });
    expect(vi.mocked(removeDocumentImages).mock.calls.map(([id]) => id)).toEqual([12, 13]);
    expect(ctx.json).toHaveBeenCalledWith({ id: 12, deleted: 2 });
  });

  it("purges only the entries older than 30 days", async () => {
    const now = new Date("2026-12-31T00:00:00Z");
    db.document.findMany.mockResolvedValueOnce([{ id: 1, trashRootId: 1 }, { id: 2, trashRootId: 1 }]).mockResolvedValue([]);
    expect(await purgeExpiredTrash(now)).toBe(1);
    expect(db.document.findMany.mock.calls[0][0]).toMatchObject({ where: { deleted_at: { lt: new Date(now.getTime() - TRASH_DAYS * DAY) } } });
    expect(db.document.delete).toHaveBeenCalledOnce();
    expect(db.document.delete).toHaveBeenCalledWith({ where: { id: 1 } });
  });
});
