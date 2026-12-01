import { describe, expect, it } from "vitest";
import { itemKey, itemLabel, itemsOf, textOf, toNumber, valueAt } from "../utils/scrapeItems";
import { castCell, databaseText, findColumn, parseDatabase, type DatabaseData, type DbColumn } from "../utils/database";

describe("scraped items", () => {
  it("reads dotted paths through objects and arrays", () => {
    const data = { seller: { name: "Bob" }, images: ["a", "b"] };
    expect(valueAt(data, "seller.name")).toBe("Bob");
    expect(valueAt(data, "images.1")).toBe("b");
    expect(valueAt(data, "images.x")).toBeUndefined();
    expect(valueAt(data, "seller.name.first")).toBeUndefined();
  });

  it("turns results into items", () => {
    expect(itemsOf({ 1: { t: "b" }, 0: { t: "a" }, url: "u" }, "u")).toEqual([{ t: "a", _url: "u" }, { t: "b", _url: "u" }]);
    expect(itemsOf({ title: "x" }, "u")).toEqual([{ title: "x", _url: "u" }]);
    expect(itemsOf({ list: [1, { a: 2 }] }, "u", "list")).toEqual([{ value: 1, _url: "u" }, { a: 2, _url: "u" }]);
    expect(itemsOf({}, "u", "missing")).toEqual([]);
    expect(itemsOf(null, "u")).toEqual([]);
    expect(itemsOf("texte", "u")).toEqual([{ value: "texte", _url: "u" }]);
  });

  it("writes scalars as text", () => {
    expect(textOf(null)).toBe("");
    expect(textOf("  a \n b ")).toBe("a b");
    expect(textOf(3)).toBe("3");
    expect(textOf(Infinity)).toBe("");
    expect(textOf(true)).toBe("oui");
    expect(textOf(false)).toBe("non");
    expect(textOf(["a", null, 2])).toBe("a, 2");
    expect(textOf({})).toBe("");
  });

  it("reads numbers in French and English formats", () => {
    expect(toNumber(4)).toBe(4);
    expect(toNumber(null)).toBeNaN();
    expect(toNumber("aucun")).toBeNaN();
    expect(toNumber("1 299,90 €")).toBe(1299.9);
    expect(toNumber("1.299,90")).toBe(1299.9);
    expect(toNumber("$1,299.90")).toBe(1299.9);
    expect(toNumber("1,299,000")).toBe(1299000);
    expect(toNumber("12,5")).toBe(12.5);
    expect(toNumber("-3.5")).toBe(-3.5);
  });

  it("names and keys items", () => {
    expect(itemLabel({ _url: "u", title: "Titre" })).toBe("Titre");
    expect(itemLabel({ _url: "u", _hidden: "x", link: "https://a.b", price: "12 €", ville: null, other: "Lyon" })).toBe("Lyon");
    expect(itemLabel({ _url: "u", price: 3 })).toBe("u");
    expect(itemKey({ _url: "u", href: "/p" }, 2)).toBe("u#/p");
    expect(itemKey({ _url: "u", nom: "Lyon" }, 2)).toBe("u#Lyon");
    expect(itemKey({ _url: "u" }, 2)).toBe("u#2");
  });
});

describe("database utils", () => {
  it("parses stored databases, tolerating junk", () => {
    expect(parseDatabase("")).toEqual({ columns: [], rows: [], view: { sort: null, filters: [] } });
    expect(parseDatabase("{nope")).toEqual({ columns: [], rows: [], view: { sort: null, filters: [] } });
    expect(parseDatabase(JSON.stringify({ columns: 1, rows: "x", source: { schedulerId: 4 } }))).toEqual({ columns: [], rows: [], view: { sort: null, filters: [] }, source: { schedulerId: 4 } });
    expect(parseDatabase(JSON.stringify({ source: { schedulerId: "4" }, view: { sort: "a" } }))).not.toHaveProperty("source");
  });

  it("casts cells to their column type", () => {
    expect(castCell({ id: "a", name: "N", type: "number" }, "")).toBeNull();
    expect(castCell({ id: "a", name: "N", type: "number" }, 3)).toBe(3);
    expect(castCell({ id: "a", name: "N", type: "number" }, "1 2,5")).toBe(12.5);
    expect(() => castCell({ id: "a", name: "N", type: "number" }, "abc")).toThrow("attend un nombre");
    for (const yes of [true, "true", 1, "1", "oui"]) expect(castCell({ id: "a", name: "C", type: "checkbox" }, yes)).toBe(true);
    expect(castCell({ id: "a", name: "C", type: "checkbox" }, "non")).toBe(false);
    expect(castCell({ id: "a", name: "D", type: "date" }, "2026-12-01T10:00")).toBe("2026-12-01");
    expect(() => castCell({ id: "a", name: "D", type: "date" }, "demain")).toThrow("AAAA-MM-JJ");
    expect(() => castCell({ id: "a", name: "D", type: "date" }, "2026-13-45")).toThrow("AAAA-MM-JJ");
    const select: DbColumn = { id: "s", name: "S", type: "select" };
    expect(castCell(select, " Fait ")).toBe("Fait");
    expect(select).toMatchObject({ options: ["Fait"] });
    expect(castCell(select, "Fait")).toBe("Fait");
    expect(select.options).toEqual(["Fait"]);
    expect(castCell({ id: "t", name: "T", type: "text" }, 12)).toBe("12");
  });

  it("finds columns and writes rows as text", () => {
    const data: DatabaseData = { columns: [{ id: "a", name: "Nom", type: "text" }, { id: "b", name: "Fait", type: "checkbox" }], rows: [{ id: "r1", cells: { a: "Lyon", b: true } }, { id: "r2", cells: { a: "", b: false } }, { id: "r3", cells: {} }], view: { sort: null, filters: [] } };
    expect(findColumn(data, "b")?.name).toBe("Fait");
    expect(findColumn(data, " nom ")?.id).toBe("a");
    expect(findColumn(data, "x")).toBeUndefined();
    expect(databaseText(data)).toBe("Nom : Lyon · Fait : oui\nFait : non");
  });
});
