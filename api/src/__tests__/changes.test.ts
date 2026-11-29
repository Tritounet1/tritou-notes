import { beforeEach, describe, expect, it, vi } from "vitest";
import { db, resetDatabase } from "./helpers/database";
vi.mock("../config/prismaClient", async () => ({ prisma: (await import("./helpers/database")).db }));
import { compareResults, schedulerChanges, schedulerHistoryCsv } from "../services/changesService";

const run = (items: object[]) => ({ url: "https://shop.example/l", ...Object.fromEntries(items.map((item, index) => [String(index), item])) });

beforeEach(() => resetDatabase());

describe("run changes", () => {
  it("finds new, gone and changed items, with price variations", () => {
    const before = run([{ title: "Lampe", price: "100 €", url: "https://shop.example/lampe" }, { title: "Table", price: "450 €" }]);
    const after = run([{ title: "Lampe", price: "89,90 €", url: "https://shop.example/lampe" }, { title: "Chaise", price: "45 €" }]);
    const changes = compareResults("https://shop.example/l", before, after);
    expect(changes.added).toEqual([{ label: "Chaise", link: null }]);
    expect(changes.removed).toEqual([{ label: "Table", link: null }]);
    expect(changes.changed).toEqual([{ label: "Lampe", link: "https://shop.example/lampe", changes: [{ field: "price", before: "100 €", after: "89,90 €", percent: -10.1 }] }]);
    expect(changes.unchanged).toBe(0);
  });

  it("compares the current result with the last archived one", async () => {
    db.scrapingScheduler.findUnique.mockResolvedValue({ id: 2, title: "Veille", display: null, InstanceScrapes: [{ id: 5, url: "https://shop.example/l", response: run([{ title: "A", price: 2 }]), last_update: new Date("2026-11-30T10:00:00Z") }] });
    db.instanceScrapeHistory.findMany.mockResolvedValue([{ response: run([{ title: "A", price: 1 }]), created_at: new Date("2026-11-29T10:00:00Z") }]);
    const result = await schedulerChanges(2);
    expect(result.urls[0]).toMatchObject({ at: "2026-11-30T10:00:00.000Z", previousAt: "2026-11-29T10:00:00.000Z", changed: [{ label: "A", changes: [{ field: "price", percent: 100 }] }] });
  });

  it("exports every run's items as CSV", async () => {
    db.scrapingScheduler.findUnique.mockResolvedValue({ display: null, InstanceScrapes: [{ id: 5, url: "https://shop.example/l", response: run([{ title: "A, bis", price: 2 }]), last_update: new Date("2026-11-30T10:00:00Z") }] });
    db.instanceScrapeHistory.findMany.mockResolvedValue([{ url: "https://shop.example/l", response: run([{ title: "A, bis", price: 1 }]), created_at: new Date("2026-11-29T10:00:00Z") }]);
    expect(await schedulerHistoryCsv(2)).toBe(
      'date,url,élément,title,price\n2026-11-30T10:00:00.000Z,https://shop.example/l,"A, bis","A, bis",2\n2026-11-29T10:00:00.000Z,https://shop.example/l,"A, bis","A, bis",1\n',
    );
  });
});
