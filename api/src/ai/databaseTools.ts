import { prisma } from "../config/prismaClient";
import { castCell, COLUMN_TYPES, findColumn, newId, parseDatabase, type ColumnType, type DatabaseData } from "../utils/database";
import { reviseDocument } from "../utils/documentRevision";
import { label, positiveInt, requirePermission, ToolError, type Tool } from "./toolKit";

// Database pages: columns and rows, by column name.

const asArray = (value: unknown, name: string) => {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new ToolError(`\`${name}\` doit être une liste.`);
  return value as Record<string, unknown>[];
};

const columnType = (value: unknown): ColumnType => {
  const type = String(value ?? "text").toLowerCase();
  if (!(COLUMN_TYPES as readonly string[]).includes(type)) throw new ToolError(`Type de colonne inconnu : ${value} (${COLUMN_TYPES.join(", ")}).`);
  return type as ColumnType;
};

/** Cells given by column name (or id): fitted to their column types. */
const cellsOf = (data: DatabaseData, cells: unknown) => {
  if (!cells || typeof cells !== "object" || Array.isArray(cells)) throw new ToolError("`cells` doit être un objet { \"Nom de colonne\": valeur }.");
  const result: Record<string, string | number | boolean | null> = {};
  for (const [key, value] of Object.entries(cells as Record<string, unknown>)) {
    const column = findColumn(data, key);
    if (!column) throw new ToolError(`Colonne inconnue : ${key}. Colonnes : ${data.columns.map((c) => c.name).join(", ")}.`);
    try {
      result[column.id] = castCell(column, value);
    } catch (error) {
      throw new ToolError((error as Error).message);
    }
  }
  return result;
};

export const databaseTools: Record<string, Tool> = {
  update_database: {
    definition: {
      name: "update_database",
      description:
        "Modifie une base de données (page DATABASE) : colonnes (addColumns, renameColumns, removeColumns) et lignes (addRows, updateRows, removeRows). " +
        `Types de colonnes : ${COLUMN_TYPES.join(", ")} (select : choix dans \`options\`, une nouvelle valeur ajoute un choix ; date AAAA-MM-JJ ; checkbox booléen). ` +
        "Les cellules se donnent par nom de colonne : { \"Nom\": \"…\", \"Statut\": \"En cours\" }. Les ids de lignes viennent de read_page.",
      parameters: {
        type: "object",
        properties: {
          id: { type: "integer", description: "Id de la page DATABASE" },
          addColumns: { type: "array", items: { type: "object", properties: { name: { type: "string" }, type: { type: "string", enum: [...COLUMN_TYPES] }, options: { type: "array", items: { type: "string" } } }, required: ["name"] } },
          renameColumns: { type: "array", items: { type: "object", properties: { column: { type: "string" }, name: { type: "string" } }, required: ["column", "name"] } },
          removeColumns: { type: "array", items: { type: "string" }, description: "Noms (ou ids) des colonnes à supprimer" },
          addRows: { type: "array", items: { type: "object", properties: { cells: { type: "object" } }, required: ["cells"] } },
          updateRows: { type: "array", items: { type: "object", properties: { id: { type: "string" }, cells: { type: "object" } }, required: ["id", "cells"] } },
          removeRows: { type: "array", items: { type: "string" } },
        },
        required: ["id"],
      },
    },
    run: async (args, ctx) => {
      requirePermission(ctx, "modifyDocument");
      const page = await prisma.document.findFirst({ where: { id: positiveInt(args.id, "page"), deleted_at: null } });
      if (!page) throw new ToolError(`La page ${args.id} n’existe pas (ou est dans la corbeille).`);
      if (page.type !== "DATABASE") throw new ToolError(`La page ${label(page.title)} est de type ${page.type}, pas DATABASE.`);
      const data = parseDatabase(page.text);

      for (const column of asArray(args.addColumns, "addColumns")) {
        const name = String(column.name ?? "").trim();
        if (!name) throw new ToolError("Une colonne a besoin d’un nom.");
        if (findColumn(data, name)) throw new ToolError(`La colonne « ${name} » existe déjà.`);
        const type = columnType(column.type);
        data.columns.push({ id: newId(), name, type, ...(type === "select" && { options: Array.isArray(column.options) ? column.options.map(String) : [] }) });
      }
      for (const rename of asArray(args.renameColumns, "renameColumns")) {
        const column = findColumn(data, String(rename.column ?? ""));
        if (!column) throw new ToolError(`Colonne inconnue : ${rename.column}.`);
        column.name = String(rename.name ?? "").trim() || column.name;
      }
      const removedColumns = new Set(
        asArray(args.removeColumns, "removeColumns").map((key) => {
          const column = findColumn(data, String(key));
          if (!column) throw new ToolError(`Colonne inconnue : ${key}.`);
          return column.id;
        }),
      );
      data.columns = data.columns.filter((column) => !removedColumns.has(column.id));
      for (const row of data.rows) removedColumns.forEach((id) => delete row.cells[id]);

      const removedRows = new Set(asArray(args.removeRows, "removeRows").map(String));
      for (const change of asArray(args.updateRows, "updateRows")) {
        const row = data.rows.find((item) => item.id === String(change.id));
        if (!row) throw new ToolError(`Ligne introuvable : ${change.id}. Relis la page avec read_page.`);
        Object.assign(row.cells, cellsOf(data, change.cells));
      }
      const added = asArray(args.addRows, "addRows").map((row) => ({ id: newId(), cells: cellsOf(data, row.cells) }));
      data.rows = [...data.rows.filter((row) => !removedRows.has(row.id)), ...added];

      await reviseDocument(page.id, ctx.userId, { text: JSON.stringify(data) }, { expectedLastUpdate: page.last_update });
      ctx.changed.add(page.id);
      return { output: { ok: true, columns: data.columns, rows: data.rows.length, added: added.map((row) => row.id) }, summary: `Base ${label(page.title)} mise à jour` };
    },
  },
};
