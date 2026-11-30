import { beforeEach, describe, expect, it, vi } from "vitest";
import { db, resetDatabase } from "./helpers/database";
vi.mock("../config/prismaClient", async () => ({ prisma: (await import("./helpers/database")).db }));
const preview = vi.hoisted(() => ({ schedulerPreview: vi.fn() }));
vi.mock("../services/schedulerService", () => preview);
import { linkDatabase, mergeItems, syncDatabasesOf } from "../services/databaseFeedService";
import type { DatabaseData } from "../utils/database";
import type { ScrapedItem } from "../utils/scrapeItems";

const item = (fields: Record<string, unknown>): ScrapedItem => ({ _url: "https://shop.example/l", ...fields });
const empty = (): DatabaseData => ({ columns: [], rows: [], view: { sort: null, filters: [] }, source: { schedulerId: 2 } });
const now = new Date("2026-12-01T10:00:00Z");

beforeEach(() => {
  resetDatabase();
  db.user.findFirst.mockResolvedValue({ id: 7 });
  db.documentHistory.findFirst.mockResolvedValue(null);
});

describe("databases fed by a scheduler", () => {
  it("creates typed columns and one row per item", () => {
    const data = mergeItems(empty(), [item({ title: "Lampe", price: "89,90 €", url: "https://shop.example/lampe", stock: true }), item({ title: "Table", price: "1 200 €", url: "https://shop.example/table", stock: false })], now);
    expect(data.columns.map((column) => [column.name, column.type])).toEqual([["title", "text"], ["price", "number"], ["stock", "checkbox"], ["url", "url"], ["Présent", "checkbox"], ["Vu le", "date"]]);
    const price = data.columns[1].id;
    expect(data.rows.map((row) => row.cells[price])).toEqual([89.9, 1200]);
    expect(data.source?.lastSync).toBe("2026-12-01T10:00:00.000Z");
  });

  it("updates rows in place, keeps hand-written columns and flags gone items", () => {
    const first = mergeItems(empty(), [item({ title: "Lampe", price: "100", url: "https://shop.example/lampe" }), item({ title: "Table", price: "450", url: "https://shop.example/table" })], now);
    const notes = { id: "notes", name: "Notes", type: "text" as const };
    first.columns.push(notes);
    first.rows[0].cells.notes = "à surveiller";
    const second = mergeItems(first, [item({ title: "Lampe", price: "89", url: "https://shop.example/lampe" })], new Date("2026-12-02T10:00:00Z"));
    const [price, present, seen] = ["price", "_present", "_seen"].map((field) => second.columns.find((column) => column.field === field)!.id);
    expect(second.rows).toHaveLength(2);
    expect(second.rows[0].cells).toMatchObject({ [price]: 89, notes: "à surveiller", [present]: true, [seen]: "2026-12-02" });
    expect(second.rows[1].cells).toMatchObject({ [present]: false, [seen]: "2026-12-01" });
  });

  it("links a database and pulls the scheduler's results; a run updates the databases it feeds", async () => {
    const linked = { id: 5, type: "DATABASE", text: JSON.stringify({ columns: [], rows: [], source: { schedulerId: 2 } }), authorId: 7, lastEditorId: 7 };
    // Read to link it, then (linked) to sync it.
    db.document.findFirst.mockResolvedValueOnce({ ...linked, text: JSON.stringify({ columns: [], rows: [] }) }).mockResolvedValue(linked);
    db.scrapingScheduler.findUnique.mockResolvedValue({ id: 2 });
    preview.schedulerPreview.mockResolvedValue({ display: null, sources: [{ url: "https://shop.example/l", result: { url: "https://shop.example/l", 0: { title: "Lampe" } } }] });
    await linkDatabase(5, 2, 7);
    expect(db.document.update).toHaveBeenCalledTimes(2);
    db.document.findMany.mockResolvedValue([{ id: 5, text: JSON.stringify({ source: { schedulerId: 2 } }) }, { id: 6, text: JSON.stringify({ source: { schedulerId: 22 } }) }]);
    db.document.findFirst.mockResolvedValue({ id: 5, type: "DATABASE", text: JSON.stringify({ columns: [], rows: [], source: { schedulerId: 2 } }), authorId: 7, lastEditorId: 7 });
    expect(await syncDatabasesOf(2)).toBe(1);
  });
});
