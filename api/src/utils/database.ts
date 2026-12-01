// Database pages: typed columns, rows and the saved view (mirrors app/src/utils/database.ts).
// { columns: [{ id, name, type, options? }], rows: [{ id, cells: { [columnId]: value } }], view }

export const COLUMN_TYPES = ["text", "number", "date", "select", "checkbox", "url"] as const;
export type ColumnType = (typeof COLUMN_TYPES)[number];

export interface DbColumn {
  id: string;
  name: string;
  type: ColumnType;
  /** Choices of a select column. */
  options?: string[];
  /** Field of the scraped items this column shows (database fed by a scheduler). */
  field?: string;
}

export type CellValue = string | number | boolean | null;

export interface DbRow {
  id: string;
  cells: Record<string, CellValue>;
  /** Key of the scraped item this row comes from (database fed by a scheduler). */
  key?: string;
}

export interface DatabaseData {
  columns: DbColumn[];
  rows: DbRow[];
  view?: { sort?: { column: string; direction: "asc" | "desc" } | null; filters?: { column: string; op: string; value?: unknown }[]; layout?: "table" | "board" | "calendar"; groupBy?: string; dateColumn?: string };
  /** Fed by a scheduler: each scraped item is a row, updated at each run. */
  source?: { schedulerId: number; lastSync?: string; error?: string | null };
}

export const newId = () => Math.random().toString(36).slice(2, 10);

export const emptyDatabase = (): DatabaseData => ({
  columns: [
    { id: newId(), name: "Nom", type: "text" },
    { id: newId(), name: "Statut", type: "select", options: ["À faire", "En cours", "Terminé"] },
    { id: newId(), name: "Échéance", type: "date" },
  ],
  rows: [],
  view: { sort: null, filters: [] },
});

export const parseDatabase = (text: string): DatabaseData => {
  try {
    const data = JSON.parse(text || "{}");
    return {
      columns: Array.isArray(data.columns) ? data.columns : [],
      rows: Array.isArray(data.rows) ? data.rows : [],
      view: data.view ?? { sort: null, filters: [] },
      ...(data.source && typeof data.source.schedulerId === "number" && { source: data.source }),
    };
  } catch {
    return { columns: [], rows: [], view: { sort: null, filters: [] } };
  }
};

/** A value fitted to its column type (throws a readable error otherwise). */
export const castCell = (column: DbColumn, value: unknown): CellValue => {
  if (value === null || value === undefined || value === "") return null;
  switch (column.type) {
    case "number": {
      const number = typeof value === "number" ? value : Number(String(value).replace(/\s/g, "").replace(",", "."));
      if (!Number.isFinite(number)) throw new Error(`« ${column.name} » attend un nombre (reçu ${JSON.stringify(value)}).`);
      return number;
    }
    case "checkbox":
      return value === true || value === "true" || value === 1 || value === "1" || value === "oui";
    case "date": {
      const date = String(value).slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) throw new Error(`« ${column.name} » attend une date AAAA-MM-JJ.`);
      return date;
    }
    case "select": {
      const choice = String(value).trim();
      // A new choice is added to the column.
      if (!column.options?.includes(choice)) column.options = [...(column.options ?? []), choice];
      return choice;
    }
    default:
      return String(value).slice(0, 5000);
  }
};

/** The column named (case-insensitive) or with this id. */
export const findColumn = (data: DatabaseData, key: string) =>
  data.columns.find((column) => column.id === key) ?? data.columns.find((column) => column.name.toLowerCase() === key.trim().toLowerCase());

/** Rows as plain text, for search and the history view. */
export const databaseText = (data: DatabaseData) =>
  data.rows
    .map((row) =>
      data.columns
        .map((column) => {
          const value = row.cells[column.id];
          if (value === null || value === undefined || value === "") return null;
          return `${column.name} : ${value === true ? "oui" : value === false ? "non" : value}`;
        })
        .filter(Boolean)
        .join(" · "),
    )
    .filter(Boolean)
    .join("\n");
