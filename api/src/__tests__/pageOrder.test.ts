import { beforeEach, describe, expect, it, vi } from "vitest";
import { db, resetDatabase } from "./helpers/database";
vi.mock("../config/prismaClient", async () => ({ prisma: (await import("./helpers/database")).db }));
vi.mock("../config/queue", () => ({ scrapeQueue: {}, appQueue: {} }));
import { nextPosition, orderPages, siblingsWhere } from "../services/documentService";
import { runTool, type ToolContext } from "../ai/tools";

const ctx = (): ToolContext => ({ userId: 7, isAdmin: true, permissions: null, changed: new Set() });

beforeEach(() => resetDatabase());

describe("page order", () => {
  it("puts new pages after their last sibling", async () => {
    db.document.findFirst.mockResolvedValue({ position: 4 });
    expect(await nextPosition(3, null)).toBe(5);
    expect(db.document.findFirst.mock.calls[0][0].where).toEqual({ parentId: 3, deleted_at: null });
    db.document.findFirst.mockResolvedValue(null);
    expect(await nextPosition(null, 2)).toBe(0);
    expect(siblingsWhere(null, null)).toEqual({ parentId: null, folderId: null, deleted_at: null });
  });

  it("reorders siblings, and only siblings", async () => {
    db.document.findMany.mockResolvedValue([{ id: 2, parentId: 1, folderId: null }, { id: 3, parentId: 1, folderId: null }]);
    db.document.update.mockImplementation(async ({ where }: { where: { id: number } }) => where);
    await orderPages([3, 2]);
    expect(db.document.update.mock.calls.map(([args]) => [args.where.id, args.data.position])).toEqual([[3, 0], [2, 1]]);

    db.document.findMany.mockResolvedValue([{ id: 2, parentId: 1, folderId: null }, { id: 4, parentId: null, folderId: 5 }]);
    await expect(orderPages([2, 4])).rejects.toThrow(/même niveau/);
    db.document.findMany.mockResolvedValue([{ id: 2, parentId: 1, folderId: null }]);
    await expect(orderPages([2, 9])).rejects.toThrow(/n’existe pas/);
    await expect(orderPages([2, 2])).rejects.toThrow(/invalide/);
    await expect(orderPages([])).rejects.toThrow(/invalide/);
  });

  it("is available to the assistant and MCP", async () => {
    db.document.findMany.mockResolvedValue([{ id: 2, parentId: null, folderId: null }, { id: 3, parentId: null, folderId: null }]);
    const context = ctx();
    expect(await runTool("order_pages", JSON.stringify({ ids: [3, 2] }), context)).toMatchObject({ ok: true });
    expect(context.treeChanged).toBe(true);
    db.document.findMany.mockResolvedValue([{ id: 2, parentId: 1, folderId: null }, { id: 3, parentId: 8, folderId: null }]);
    expect(await runTool("order_pages", JSON.stringify({ ids: [3, 2] }), ctx())).toMatchObject({ ok: false, summary: expect.stringContaining("même niveau") });
  });
});
