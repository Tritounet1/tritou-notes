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
  /** Field of the scraped items shown (database fed by a scheduler; "_present", "_seen": system columns). */
  field?: string;
}

export type CellValue = string | number | boolean | null;

export interface DbRow {
  id: string;
  cells: Record<string, CellValue>;
  /** Key of the scraped item the row comes from. */
  key?: string;
}

export interface DbFilter {
  column: string;
  op: string;
  value?: string;
}

export interface DatabaseData {
  columns: DbColumn[];
  rows: DbRow[];
  view: {
    sort: { column: string; direction: "asc" | "desc" } | null;
    filters: DbFilter[];
    /** How the rows are shown: a table (default), a board grouped by a select column, or a calendar on a date column. */
    layout?: "table" | "board" | "calendar";
    groupBy?: string;
    dateColumn?: string;
  };
  /** Fed by a scheduler: its scraped items are rows, updated at each run. */
  source?: { schedulerId: number; lastSync?: string; error?: string | null };
}

export const newId = () => crypto.randomUUID().slice(0, 8);

export const parseDatabase = (text: string): DatabaseData => {
  try {
    const data = JSON.parse(text || "{}");
    return {
      columns: Array.isArray(data.columns) ? data.columns : [],
      rows: Array.isArray(data.rows) ? data.rows : [],
      view: {
        sort: data.view?.sort ?? null,
        filters: Array.isArray(data.view?.filters) ? data.view.filters : [],
        ...(["board", "calendar"].includes(data.view?.layout) && { layout: data.view.layout }),
        ...(typeof data.view?.groupBy === "string" && { groupBy: data.view.groupBy }),
        ...(typeof data.view?.dateColumn === "string" && { dateColumn: data.view.dateColumn }),
      },
      ...(data.source && typeof data.source.schedulerId === "number" && { source: data.source }),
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

// ---- CSV import ----

const NUMBER_TEXT = /^[-+]?[\d\s\u00a0\u202f]*\d([.,]\d+)?\s*(€|\$|£|%)?$/;
const TRUTHY = /^(oui|yes|true|vrai|x|✓|✔|1)$/i;
const BOOLEAN_TEXT = /^(oui|non|yes|no|true|false|vrai|faux|x|✓|✔|1|0)$/i;

/** "1 200,5 €" → 1200.5 (null when it is not a number). */
export const parseNumber = (text: string) => {
  if (!NUMBER_TEXT.test(text.trim())) return null;
  const number = Number(text.replace(/[^\d,.\-+]/g, "").replace(",", "."));
  return Number.isFinite(number) ? number : null;
};

/** "2026-12-01", "01/12/2026", "1/12/26", "2026-12-01T10:00" → "2026-12-01" (day first, French style). */
export const parseDate = (text: string) => {
  const value = text.trim();
  let match = /^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/.exec(value);
  if (match) return `${match[1]}-${match[2]}-${match[3]}`;
  match = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(value);
  if (!match) return null;
  const [day, month] = [Number(match[1]), Number(match[2])];
  const year = match[3].length === 2 ? 2000 + Number(match[3]) : Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
};

/** The type that fits every non-empty value of a column. */
export const detectColumnType = (values: string[]): { type: ColumnType; options?: string[] } => {
  const filled = values.map((value) => value.trim()).filter(Boolean);
  if (!filled.length) return { type: "text" };
  if (filled.every((value) => BOOLEAN_TEXT.test(value))) return { type: "checkbox" };
  if (filled.every((value) => parseNumber(value) !== null)) return { type: "number" };
  if (filled.every((value) => parseDate(value) !== null)) return { type: "date" };
  if (filled.every((value) => /^https?:\/\/\S+$/i.test(value))) return { type: "url" };
  // Few values repeated many times: a select (status, category…).
  const distinct = [...new Set(filled)];
  if (filled.length >= 3 && distinct.length <= 12 && distinct.length < filled.length && distinct.length <= Math.max(2, filled.length * 0.7) && distinct.every((value) => value.length <= 40)) return { type: "select", options: distinct };
  return { type: "text" };
};

/** A cell's text read with its column's type. */
export const castText = (type: ColumnType, text: string): CellValue => {
  const value = text.trim();
  if (!value) return null;
  if (type === "number") return parseNumber(value);
  if (type === "date") return parseDate(value);
  if (type === "checkbox") return TRUTHY.test(value);
  return value;
};

/**
 * CSV rows (header first) into a database. Columns are matched by name with the existing ones
 * (their type is kept); new columns get the type their values fit; rows are added after.
 */
export const importRows = (existing: DatabaseData, rows: string[][]): DatabaseData => {
  const [header = [], ...body] = rows;
  const columns = [...existing.columns.map((column) => ({ ...column }))];
  const mapping = header.map((name, index) => {
    const label = name.trim() || `Colonne ${index + 1}`;
    const known = columns.find((column) => column.name.trim().toLowerCase() === label.toLowerCase());
    if (known) return known;
    const detected = detectColumnType(body.map((row) => row[index] ?? ""));
    const column: DbColumn = { id: newId(), name: label, ...detected };
    columns.push(column);
    return column;
  });
  const added = body.map((row) => {
    const cells: Record<string, CellValue> = {};
    mapping.forEach((column, index) => {
      const value = castText(column.type, row[index] ?? "");
      if (value === null) return;
      if (column.type === "select" && typeof value === "string" && !column.options?.includes(value)) column.options = [...(column.options ?? []), value];
      cells[column.id] = value;
    });
    return { id: newId(), cells };
  });
  return { ...existing, columns, rows: [...existing.rows, ...added] };
};
