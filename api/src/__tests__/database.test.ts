import { beforeEach, describe, expect, it, vi } from "vitest";
import { db, resetDatabase } from "./helpers/database";
vi.mock("../config/prismaClient", async () => ({ prisma: (await import("./helpers/database")).db }));
vi.mock("../config/queue", () => ({ scrapeQueue: {}, appQueue: {} }));
import { runTool, type ToolContext } from "../ai/tools";
import { databaseText, emptyDatabase, parseDatabase } from "../utils/database";
import { searchableText } from "../services/searchService";

const ctx = (): ToolContext => ({ userId: 7, isAdmin: true, permissions: null, changed: new Set() });
const run = (args: object) => runTool("update_database", JSON.stringify({ id: 4, ...args }), ctx());
const base = () => ({
  columns: [
    { id: "n", name: "Nom", type: "text" },
    { id: "s", name: "Statut", type: "select", options: ["À faire", "Fait"] },
    { id: "p", name: "Prix", type: "number" },
  ],
  rows: [{ id: "r1", cells: { n: "Lampe", s: "À faire", p: 39 } }],
});
const saved = () => JSON.parse(db.document.update.mock.calls[db.document.update.mock.calls.length - 1][0].data.text);

beforeEach(() => {
  resetDatabase();
  db.user.findFirst.mockResolvedValue({ id: 7 });
  db.document.findFirst.mockResolvedValue({ id: 4, title: "Achats", type: "DATABASE", text: JSON.stringify(base()), last_update: new Date() });
});

describe("database pages", () => {
  it("starts with Nom, Statut and Échéance, and reads as text", () => {
    expect(emptyDatabase().columns.map((column) => column.name)).toEqual(["Nom", "Statut", "Échéance"]);
    expect(databaseText(parseDatabase(JSON.stringify(base())))).toBe("Nom : Lampe · Statut : À faire · Prix : 39");
    expect(searchableText("DATABASE", JSON.stringify(base()))).toContain("Lampe");
  });

  it("adds columns and rows by column name, casting values and growing select choices", async () => {
    const result = await run({ addColumns: [{ name: "Acheté", type: "checkbox" }], addRows: [{ cells: { nom: "Table", Statut: "Commandé", Prix: "1 200,5", Acheté: "oui" } }] });
    expect(result.ok).toBe(true);
    const data = saved();
    expect(data.rows[1].cells).toEqual({ n: "Table", s: "Commandé", p: 1200.5, [data.columns[3].id]: true });
    expect(data.columns[1].options).toEqual(["À faire", "Fait", "Commandé"]);
  });

  it("updates, removes rows and columns", async () => {
    await run({ updateRows: [{ id: "r1", cells: { Statut: "Fait" } }], removeColumns: ["Prix"], renameColumns: [{ column: "Nom", name: "Objet" }] });
    const data = saved();
    expect(data.columns.map((column: { name: string }) => column.name)).toEqual(["Objet", "Statut"]);
    expect(data.rows[0].cells).toEqual({ n: "Lampe", s: "Fait" });
    await run({ removeRows: ["r1"] });
    expect(saved().rows).toEqual([]);
  });

  it("explains bad input", async () => {
    expect(await run({ addRows: [{ cells: { Couleur: "rouge" } }] })).toMatchObject({ ok: false, summary: expect.stringContaining("Colonne inconnue") });
    expect(await run({ addRows: [{ cells: { Prix: "cher" } }] })).toMatchObject({ ok: false, summary: expect.stringContaining("attend un nombre") });
    expect(await run({ addColumns: [{ name: "Nom" }] })).toMatchObject({ ok: false, summary: expect.stringContaining("existe déjà") });
    expect(await run({ updateRows: [{ id: "zz", cells: {} }] })).toMatchObject({ ok: false });
  });
});
