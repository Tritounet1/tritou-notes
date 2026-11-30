import { prisma } from "../config/prismaClient";
import { newId, parseDatabase, type CellValue, type ColumnType, type DatabaseData, type DbColumn } from "../utils/database";
import { reviseDocument } from "../utils/documentRevision";
import { httpError, notFound } from "../utils/httpError";
import { itemKey, itemsOf, textOf, type ScrapedItem } from "../utils/scrapeItems";
import { schedulerPreview } from "./schedulerService";

// Databases fed by a scheduler: each scraped item is a row (found again by its link or title),
// its fields are columns created on first sight. Columns added by hand are never touched; an
// item gone from the results keeps its row, with "Présent" unchecked.

const PRESENT = "Présent";
const SEEN = "Vu le";
const MAX_ROWS = 2000;
const MAX_FIELDS = 30;

const NUMERIC = /^[-+]?[\d\s\u00a0\u202f.,]*\d\s*(€|\$|£|%)?$/;

const numberOf = (value: unknown) => {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const text = textOf(value);
  if (!NUMERIC.test(text)) return null;
  let digits = text.replace(/[^\d.,-]/g, "");
  const [comma, dot] = [digits.lastIndexOf(","), digits.lastIndexOf(".")];
  digits = comma > dot ? digits.replace(/\./g, "").replace(",", ".") : digits.replace(/,/g, "");
  const number = Number(digits);
  return Number.isFinite(number) ? number : null;
};

/** The column type a field's values fit. */
const typeOf = (values: unknown[]): ColumnType => {
  const filled = values.filter((value) => textOf(value) !== "");
  if (!filled.length) return "text";
  if (filled.every((value) => typeof value === "boolean")) return "checkbox";
  if (filled.every((value) => numberOf(value) !== null)) return "number";
  if (filled.every((value) => /^https?:\/\/\S+$/i.test(textOf(value)))) return "url";
  return "text";
};

const cellOf = (column: DbColumn, value: unknown): CellValue => {
  if (value === null || value === undefined || textOf(value) === "") return null;
  if (column.type === "number") return numberOf(value);
  if (column.type === "checkbox") return value === true;
  return textOf(value).slice(0, 2000);
};

/** Merges a run's items into a database (pure: the new data). */
export const mergeItems = (data: DatabaseData, items: ScrapedItem[], now = new Date()): DatabaseData => {
  const columns = data.columns.map((column) => ({ ...column }));
  // System columns: is the item still there, and when it was last seen.
  let present = columns.find((column) => column.field === "_present");
  if (!present) columns.push((present = { id: newId(), name: PRESENT, type: "checkbox", field: "_present" }));
  let seen = columns.find((column) => column.field === "_seen");
  if (!seen) columns.push((seen = { id: newId(), name: SEEN, type: "date", field: "_seen" }));
  // Fields of the items, in order of appearance (first ones first).
  const fields: string[] = [];
  for (const item of items) for (const key of Object.keys(item)) if (!key.startsWith("_") && !fields.includes(key) && fields.length < MAX_FIELDS && (typeof item[key] !== "object" || item[key] === null || Array.isArray(item[key]))) fields.push(key);
  // Name-like fields first, links and images last.
  const rank = (field: string) => (/^(title|name|titre|nom|label|produit|product)$/i.test(field) ? 0 : /^(url|href|link|lien|image|img|images|photo)$/i.test(field) ? 2 : 1);
  fields.sort((a, b) => rank(a) - rank(b));
  for (const field of fields) {
    if (columns.some((column) => column.field === field)) continue;
    columns.splice(columns.indexOf(present), 0, { id: newId(), name: field, type: typeOf(items.map((item) => item[field])), field });
  }
  const today = now.toISOString().slice(0, 10);
  const rows = data.rows.map((row) => ({ ...row, cells: { ...row.cells } }));
  const byKey = new Map(rows.filter((row) => row.key).map((row) => [row.key!, row]));
  const found = new Set<string>();
  items.forEach((item, index) => {
    const key = itemKey(item, index);
    found.add(key);
    let row = byKey.get(key);
    if (!row) {
      if (rows.length >= MAX_ROWS) return;
      row = { id: newId(), key, cells: {} };
      rows.push(row);
      byKey.set(key, row);
    }
    for (const column of columns) {
      if (!column.field || column.field.startsWith("_")) continue;
      row.cells[column.id] = cellOf(column, item[column.field]);
    }
    row.cells[present!.id] = true;
    row.cells[seen!.id] = today;
  });
  for (const row of rows) if (row.key && !found.has(row.key)) row.cells[present.id] = false;
  return { ...data, columns, rows, source: { ...data.source!, lastSync: now.toISOString(), error: null } };
};

/** Pulls the scheduler's latest results into one database page. */
export const syncDatabase = async (documentId: number, userId?: number) => {
  const page = await prisma.document.findFirst({ where: { id: documentId, type: "DATABASE", deleted_at: null } });
  if (!page) throw notFound("Base de données introuvable");
  const data = parseDatabase(page.text);
  if (!data.source) throw httpError("Cette base n’est liée à aucun planificateur.");
  let next: DatabaseData;
  try {
    const preview = await schedulerPreview(data.source.schedulerId);
    const itemsPath = (preview.display as { items?: string } | null)?.items;
    const items = preview.sources.flatMap((source) => (source.result ? itemsOf(source.result, source.url, itemsPath) : []));
    next = mergeItems(data, items);
  } catch (error) {
    next = { ...data, source: { ...data.source, error: error instanceof Error ? error.message : "Erreur" } };
  }
  const author = userId ?? page.lastEditorId ?? page.authorId;
  if (author === null) return next;
  // Grouped with the previous automatic update when recent (one version per session).
  await reviseDocument(page.id, author, { text: JSON.stringify(next) }, { mergeRecent: true });
  return next;
};

/** After a scheduler run: every database it feeds. */
export const syncDatabasesOf = async (schedulerId: number) => {
  const pages = await prisma.document.findMany({ where: { type: "DATABASE", deleted_at: null, text: { contains: `"schedulerId":${schedulerId}` } }, select: { id: true, text: true } });
  let synced = 0;
  for (const page of pages) {
    if (parseDatabase(page.text).source?.schedulerId !== schedulerId) continue;
    await syncDatabase(page.id).catch((error) => console.error(`Could not sync database ${page.id}:`, error));
    synced += 1;
  }
  return synced;
};

/** Links a database to a scheduler (null: unlinks it, the rows stay) and syncs it. */
export const linkDatabase = async (documentId: number, schedulerId: number | null, userId: number) => {
  const page = await prisma.document.findFirst({ where: { id: documentId, type: "DATABASE", deleted_at: null } });
  if (!page) throw notFound("Base de données introuvable");
  const data = parseDatabase(page.text);
  if (schedulerId === null) {
    delete data.source;
    await reviseDocument(page.id, userId, { text: JSON.stringify(data) });
    return data;
  }
  const scheduler = await prisma.scrapingScheduler.findUnique({ where: { id: schedulerId }, select: { id: true } });
  if (!scheduler) throw notFound("Planificateur introuvable");
  await reviseDocument(page.id, userId, { text: JSON.stringify({ ...data, source: { schedulerId } }) });
  return syncDatabase(page.id, userId);
};
