import { describe, expect, it } from "vitest";
import { parseDatabase, visibleRows, type DatabaseData } from "./database";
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
