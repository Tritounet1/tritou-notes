import { beforeEach, describe, expect, it, vi } from "vitest";
import { db, resetDatabase } from "./helpers/database";
vi.mock("../config/prismaClient", async () => ({ prisma: (await import("./helpers/database")).db }));
import { searchableText, searchPages } from "../services/searchService";

beforeEach(() => resetDatabase());

describe("content search", () => {
  it("reads lists, sheets and Markdown as plain text", () => {
    expect(searchableText("TODO", JSON.stringify({ todos: [{ id: "a", title: "Lait", description: "de soja" }] }))).toBe("Lait — de soja");
    expect(searchableText("EXCEL", JSON.stringify({ A1: { value: "Loyer" }, B1: { value: "", formula: "=SUM(B2:B3)" }, _widths: { A: 120 } }))).toBe("A1 : Loyer\nB1 : =SUM(B2:B3)");
    expect(searchableText("TEXT", "## Titre\n::page[3]::\nVoir [la note](/document/4)")).toMatch(/Titre\s+Voir la note/);
  });

  it("finds words in tasks and cells, accent-insensitively, with an excerpt, titles first", async () => {
    db.document.findMany.mockResolvedValue([
      { id: 1, title: "Courses", type: "TODO", icon: null, text: JSON.stringify({ todos: [{ id: "a", title: "Crème fraîche", description: "" }] }) },
      { id: 2, title: "Crème brûlée", type: "TEXT", icon: "🍮", text: "Recette" },
      // Only the JSON key matches: not a result.
      { id: 3, title: "Autre", type: "TODO", icon: null, text: JSON.stringify({ todos: [{ id: "creme", title: "Rien", description: "" }] }) },
    ]);
    const hits = await searchPages("creme");
    expect(hits.map((hit) => hit.id)).toEqual([2, 1]);
    expect(hits[1]).toMatchObject({ excerpt: "Crème fraîche", match: [0, 5], inTitle: false });
    expect(await searchPages("a")).toEqual([]);
  });
});
