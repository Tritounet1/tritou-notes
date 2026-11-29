import { beforeEach, describe, expect, it, vi } from "vitest";
import { db, resetDatabase } from "./helpers/database";
import { call } from "./helpers/http";
vi.mock("../config/prismaClient", async () => ({ prisma: (await import("./helpers/database")).db }));
import * as documents from "../controllers/documentController";
import * as shortcuts from "../controllers/shortcutController";

beforeEach(() => resetDatabase());

describe("favorites and recent pages", () => {
  it("lists the user's starred and recently opened pages, outside the trash", async () => {
    db.documentFavorite.findMany.mockResolvedValue([{ document: { id: 2, title: "Projet" } }]);
    db.documentVisit.findMany.mockResolvedValue([{ visited_at: new Date("2026-11-30T08:00:00Z"), document: { id: 3, title: "Notes" } }]);
    const { json } = await call(shortcuts.getShortcuts);
    expect(json).toHaveBeenCalledWith({ favorites: [{ id: 2, title: "Projet" }], recents: [{ id: 3, title: "Notes", visited_at: new Date("2026-11-30T08:00:00Z") }] });
    expect(db.documentVisit.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: 7, document: { deleted_at: null } } }));
  });

  it("stars a page at the end of the list, and unstars it", async () => {
    db.document.findFirst.mockResolvedValue({ id: 4 });
    db.documentFavorite.findFirst.mockResolvedValue({ position: 2 });
    await call(shortcuts.setFavorite, { favorite: true }, { params: { id: "4" } });
    expect(db.documentFavorite.upsert).toHaveBeenCalledWith({ where: { userId_documentId: { userId: 7, documentId: 4 } }, create: { userId: 7, documentId: 4, position: 3 }, update: {} });
    await call(shortcuts.setFavorite, { favorite: false }, { params: { id: "4" } });
    expect(db.documentFavorite.deleteMany).toHaveBeenCalledWith({ where: { userId: 7, documentId: 4 } });
    db.document.findFirst.mockResolvedValue(null);
    const ctx = await call(shortcuts.setFavorite, { favorite: true }, { params: { id: "99" } });
    expect(ctx.next).toHaveBeenCalledWith(expect.objectContaining({ status: 404 }));
  });

  it("records a visit when a signed-in user opens a page, and says if it is starred", async () => {
    db.document.findFirst.mockResolvedValue({ id: 3, title: "Notes", public: false, parentId: null, folderId: null });
    db.document.findMany.mockResolvedValue([]);
    db.documentFavorite.findUnique.mockResolvedValue({ userId: 7, documentId: 3 });
    const { json } = await call(documents.getDocumentById, {}, { params: { id: "3" } });
    await new Promise((resolve) => setTimeout(resolve));
    expect(db.documentVisit.upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { userId_documentId: { userId: 7, documentId: 3 } } }));
    expect(json.mock.calls[0][0].favorite).toBe(true);
  });
});

describe("page graph", () => {
  it("links parents to sub-pages and pages to the pages they mention, once each", async () => {
    db.document.findMany.mockResolvedValue([
      { id: 1, title: "Projet", type: "TEXT", icon: null, parentId: null, text: "Voir [Budget](/document/3) et [Budget](/document/3).\n::page[2]::" },
      { id: 2, title: "Tâches", type: "TODO", icon: null, parentId: 1, text: "{}" },
      { id: 3, title: "Budget", type: "TEXT", icon: null, parentId: null, text: "Retour au [projet](/document/1), [supprimée](/document/99)" },
    ]);
    const { json } = await call(shortcuts.getPageGraph);
    const graph = json.mock.calls[0][0];
    expect(graph.nodes.map((node: { id: number }) => node.id)).toEqual([1, 2, 3]);
    expect(graph.nodes[0]).not.toHaveProperty("text");
    expect(graph.edges).toEqual([{ source: 1, target: 2, kind: "sub" }, { source: 1, target: 3, kind: "mention" }]);
  });
});
