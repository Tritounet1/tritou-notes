import { describe, expect, it } from "vitest";
import { detectColumnType, importRows, parseDatabase, visibleRows, type DatabaseData } from "./database";
import { databaseToCsv } from "./importExport";

const db = (view: Partial<DatabaseData["view"]> = {}): DatabaseData => ({
  columns: [
    { id: "n", name: "Nom", type: "text" },
    { id: "s", name: "Statut", type: "select", options: ["À faire", "En cours", "Fait"] },
    { id: "p", name: "Prix", type: "number" },
    { id: "d", name: "Échéance", type: "date" },
    { id: "c", name: "Acheté", type: "checkbox" },
  ],
  rows: [
    { id: "1", cells: { n: "Lampe", s: "Fait", p: 39, d: "2026-12-05", c: true } },
    { id: "2", cells: { n: "Table", s: "À faire", p: 450, d: "2026-12-01" } },
    { id: "3", cells: { n: "Chaise", s: "En cours", p: null } },
  ],
  view: { sort: null, filters: [], ...view },
});
const names = (data: DatabaseData, search = "") => visibleRows(data, search).map((row) => row.cells.n);

describe("database view", () => {
  it("filters by every condition, ignoring incomplete ones", () => {
    expect(names(db({ filters: [{ column: "p", op: "gt", value: "100" }] }))).toEqual(["Table"]);
    expect(names(db({ filters: [{ column: "s", op: "is_not", value: "Fait" }, { column: "d", op: "empty" }] }))).toEqual(["Chaise"]);
    expect(names(db({ filters: [{ column: "c", op: "unchecked" }, { column: "n", op: "contains", value: "" }] }))).toEqual(["Table", "Chaise"]);
    expect(names(db({ filters: [{ column: "d", op: "before", value: "2026-12-03" }] }))).toEqual(["Table"]);
  });

  it("sorts with empty values last, select columns in their choices' order", () => {
    expect(names(db({ sort: { column: "p", direction: "desc" } }))).toEqual(["Table", "Lampe", "Chaise"]);
    expect(names(db({ sort: { column: "s", direction: "asc" } }))).toEqual(["Table", "Chaise", "Lampe"]);
    expect(names(db({ sort: { column: "n", direction: "asc" } }))).toEqual(["Chaise", "Lampe", "Table"]);
  });

  it("searches every cell, accent-insensitively", () => {
    expect(names(db(), "a faire")).toEqual(["Table"]);
  });

  it("reads a broken page as empty and exports CSV", () => {
    expect(parseDatabase("{oops")).toEqual({ columns: [], rows: [], view: { sort: null, filters: [] } });
    expect(databaseToCsv(JSON.stringify(db()))).toBe("Nom,Statut,Prix,Échéance,Acheté\nLampe,Fait,39,2026-12-05,oui\nTable,À faire,450,2026-12-01,\nChaise,En cours,,,\n");
  });
});

describe("CSV import into a database", () => {
  it("detects column types", () => {
    expect(detectColumnType(["39", "1 200,5 €", "", "-4"])).toEqual({ type: "number" });
    expect(detectColumnType(["01/12/2026", "2026-12-05", "3/1/27"])).toEqual({ type: "date" });
    expect(detectColumnType(["oui", "non", "x"])).toEqual({ type: "checkbox" });
    expect(detectColumnType(["https://a.example", "http://b.example/x"])).toEqual({ type: "url" });
    expect(detectColumnType(["Fait", "À faire", "Fait", "Fait", "À faire"])).toEqual({ type: "select", options: ["Fait", "À faire"] });
    expect(detectColumnType(["En cours", "À faire", "Fait", "Fait", "À faire"])).toEqual({ type: "select", options: ["En cours", "À faire", "Fait"] });
    expect(detectColumnType(["Lampe", "Table", "Chaise"])).toEqual({ type: "text" });
  });

  it("creates typed columns, then adds rows matched by column name", () => {
    const first = importRows(parseDatabase(""), [["Nom", "Prix", "Livré le"], ["Lampe", "39", "01/12/2026"], ["Table", "450,5", ""]]);
    expect(first.columns.map((column) => [column.name, column.type])).toEqual([["Nom", "text"], ["Prix", "number"], ["Livré le", "date"]]);
    const prix = first.columns[1].id;
    expect(first.rows[1].cells[prix]).toBe(450.5);
    expect(first.rows[0].cells[first.columns[2].id]).toBe("2026-12-01");

    const second = importRows(first, [["prix", "Nom", "Note"], ["12", "Vase", "fragile"]]);
    expect(second.columns).toHaveLength(4);
    expect(second.rows[2].cells).toMatchObject({ [prix]: 12, [first.columns[0].id]: "Vase", [second.columns[3].id]: "fragile" });
  });
});
