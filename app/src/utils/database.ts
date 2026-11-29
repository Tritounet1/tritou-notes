// Database pages (mirrors api/src/utils/database.ts): typed columns, rows, a saved view.

export const COLUMN_TYPES = [
  { value: "text", label: "Texte", icon: "Aa" },
  { value: "number", label: "Nombre", icon: "#" },
  { value: "date", label: "Date", icon: "📅" },
  { value: "select", label: "Sélection", icon: "▾" },
  { value: "checkbox", label: "Case à cocher", icon: "☑" },
  { value: "url", label: "Lien", icon: "🔗" },
] as const;

export type ColumnType = (typeof COLUMN_TYPES)[number]["value"];

export interface DbColumn {
  id: string;
  name: string;
  type: ColumnType;
  options?: string[];
  /** Width in px. */
  width?: number;
}

export type CellValue = string | number | boolean | null;

export interface DbRow {
  id: string;
  cells: Record<string, CellValue>;
}

export interface DbFilter {
  column: string;
  op: string;
  value?: string;
}

export interface DatabaseData {
  columns: DbColumn[];
  rows: DbRow[];
  view: { sort: { column: string; direction: "asc" | "desc" } | null; filters: DbFilter[] };
}

export const newId = () => crypto.randomUUID().slice(0, 8);

export const parseDatabase = (text: string): DatabaseData => {
  try {
    const data = JSON.parse(text || "{}");
    return {
      columns: Array.isArray(data.columns) ? data.columns : [],
      rows: Array.isArray(data.rows) ? data.rows : [],
      view: { sort: data.view?.sort ?? null, filters: Array.isArray(data.view?.filters) ? data.view.filters : [] },
    };
  } catch {
    return { columns: [], rows: [], view: { sort: null, filters: [] } };
  }
};

/** Filter operators of a column type. */
export const OPERATORS: Record<ColumnType, { value: string; label: string; needsValue: boolean }[]> = {
  text: [
    { value: "contains", label: "contient", needsValue: true },
    { value: "is", label: "est", needsValue: true },
    { value: "empty", label: "est vide", needsValue: false },
    { value: "not_empty", label: "n’est pas vide", needsValue: false },
  ],
  url: [
    { value: "contains", label: "contient", needsValue: true },
    { value: "empty", label: "est vide", needsValue: false },
    { value: "not_empty", label: "n’est pas vide", needsValue: false },
  ],
  number: [
    { value: "eq", label: "=", needsValue: true },
    { value: "gt", label: ">", needsValue: true },
    { value: "lt", label: "<", needsValue: true },
    { value: "empty", label: "est vide", needsValue: false },
  ],
  date: [
    { value: "is", label: "le", needsValue: true },
    { value: "before", label: "avant le", needsValue: true },
    { value: "after", label: "après le", needsValue: true },
    { value: "empty", label: "sans date", needsValue: false },
  ],
  select: [
    { value: "is", label: "est", needsValue: true },
    { value: "is_not", label: "n’est pas", needsValue: true },
    { value: "empty", label: "est vide", needsValue: false },
  ],
  checkbox: [
    { value: "checked", label: "cochée", needsValue: false },
    { value: "unchecked", label: "non cochée", needsValue: false },
  ],
};

const isEmpty = (value: CellValue | undefined) => value === null || value === undefined || value === "";

const fold = (value: unknown) => String(value ?? "").normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

const matches = (column: DbColumn, filter: DbFilter, value: CellValue | undefined) => {
  const target = filter.value ?? "";
  switch (filter.op) {
    case "empty":
      return isEmpty(value);
    case "not_empty":
      return !isEmpty(value);
    case "checked":
      return value === true;
    case "unchecked":
      return value !== true;
    case "contains":
      return fold(value).includes(fold(target));
    case "is":
      return column.type === "text" ? fold(value) === fold(target) : String(value ?? "") === target;
    case "is_not":
      return String(value ?? "") !== target;
    case "eq":
      return !isEmpty(value) && Number(value) === Number(target);
    case "gt":
      return !isEmpty(value) && Number(value) > Number(target);
    case "lt":
      return !isEmpty(value) && Number(value) < Number(target);
    case "before":
      return !isEmpty(value) && String(value) < target;
    case "after":
      return !isEmpty(value) && String(value) > target;
    default:
      return true;
  }
};

/** Rows shown by the view: filtered (all filters), searched, sorted (empty values last). */
export const visibleRows = (data: DatabaseData, search = "") => {
  const columns = new Map(data.columns.map((column) => [column.id, column]));
  const needle = fold(search.trim());
  let rows = data.rows.filter((row) =>
    data.view.filters.every((filter) => {
      const column = columns.get(filter.column);
      if (!column) return true;
      const operator = OPERATORS[column.type].find((op) => op.value === filter.op);
      // An incomplete filter (no value yet) filters nothing.
      if (operator?.needsValue && !filter.value) return true;
      return matches(column, filter, row.cells[filter.column]);
    }),
  );
  if (needle) rows = rows.filter((row) => Object.values(row.cells).some((value) => fold(value).includes(needle)));
  const sort = data.view.sort;
  const sortColumn = sort ? columns.get(sort.column) : undefined;
  if (sort && sortColumn) {
    const direction = sort.direction === "asc" ? 1 : -1;
    rows = [...rows].sort((a, b) => {
      const [x, y] = [a.cells[sort.column], b.cells[sort.column]];
      if (isEmpty(x) && isEmpty(y)) return 0;
      if (isEmpty(x)) return 1;
      if (isEmpty(y)) return -1;
      if (sortColumn.type === "number") return (Number(x) - Number(y)) * direction;
      if (sortColumn.type === "checkbox") return (Number(x === true) - Number(y === true)) * direction;
      if (sortColumn.type === "select") return ((sortColumn.options ?? []).indexOf(String(x)) - (sortColumn.options ?? []).indexOf(String(y))) * direction;
      return String(x).localeCompare(String(y), "fr", { numeric: true }) * direction;
    });
  }
  return rows;
};

/** A cell's value as text (CSV export, history). */
export const cellText = (value: CellValue | undefined) => (value === true ? "oui" : value === false || isEmpty(value) ? "" : String(value));

/** Colour of a select choice (stable per position). */
export const CHOICE_TONES = ["bg-indigo-tint text-indigo-ink", "bg-coral-tint text-coral-ink", "bg-neon-tint text-neon-ink", "bg-chip text-ink-2", "bg-danger-tint text-danger-ink", "bg-indigo-soft text-indigo-ink"];
export const choiceTone = (column: DbColumn, choice: string) => CHOICE_TONES[Math.max(0, (column.options ?? []).indexOf(choice)) % CHOICE_TONES.length];
