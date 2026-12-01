import { useEffect, useRef, useState } from "react";
import { parseCsv } from "../utils/importExport";
import { DatabaseSource } from "./DatabaseSource";
import { BoardView } from "./views/BoardView";
import { CalendarView } from "./views/CalendarView";
import {
  cellText,
  importRows,
  choiceTone,
  COLUMN_TYPES,
  newId,
  OPERATORS,
  parseDatabase,
  visibleRows,
  type CellValue,
  type ColumnType,
  type DatabaseData,
  type DbColumn,
} from "../utils/database";

// Database pages: a table with typed columns (text, number, date, select, checkbox, link),
// filters and a sort saved with the page, and a quick search.

interface DatabaseEditorProps {
  data: string;
  onChange: (data: string) => void;
  readOnly?: boolean;
  documentId?: number;
  /** The page changed on the server (linked, synced): reload it. */
  onReload?: () => void;
}

const typeInfo = (type: ColumnType) => COLUMN_TYPES.find((entry) => entry.value === type) ?? COLUMN_TYPES[0];

const usePopover = () => {
  const [open, setOpen] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => !ref.current?.contains(event.target as Node) && setOpen(null);
    const escape = (event: KeyboardEvent) => event.key === "Escape" && setOpen(null);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  return { open, setOpen, ref };
};

const panel = "absolute z-30 mt-1 rounded-[12px] bg-paper p-2 shadow-[0_18px_50px_-12px_rgba(28,27,25,0.35),0_0_0_1px_var(--color-line-strong)]";

/** Header menu of a column: name, type, choices, sort, delete. */
const ColumnMenu = ({ column, onChange, onDelete, onSort }: { column: DbColumn; onChange: (column: DbColumn) => void; onDelete: () => void; onSort: (direction: "asc" | "desc") => void }) => {
  const [choice, setChoice] = useState("");
  return (
    <div className={`${panel} left-0 top-full flex w-64 flex-col gap-2 font-normal normal-case tracking-normal`}>
      <input autoFocus value={column.name} onChange={(event) => onChange({ ...column, name: event.target.value })} aria-label="Nom de la colonne" className="input min-h-8 text-xs" />
      <label className="flex items-center gap-2 text-xs text-muted">
        Type
        <select value={column.type} onChange={(event) => onChange({ ...column, type: event.target.value as ColumnType, ...(event.target.value === "select" && !column.options && { options: [] }) })} className="input min-h-8 flex-1 text-xs">
          {COLUMN_TYPES.map((type) => (
            <option key={type.value} value={type.value}>{type.label}</option>
          ))}
        </select>
      </label>
      {column.type === "select" && (
        <div className="flex flex-col gap-1">
          <span className="eyebrow">Choix</span>
          {(column.options ?? []).map((option, index) => (
            <div key={`${option}-${index}`} className="flex items-center gap-1">
              <span className={`pill flex-1 truncate ${choiceTone(column, option)}`}>{option}</span>
              <button type="button" onClick={() => onChange({ ...column, options: column.options!.filter((_, i) => i !== index) })} aria-label={`Retirer le choix ${option}`} className="cursor-pointer px-1 text-xs text-muted hover:text-danger-ink">×</button>
            </div>
          ))}
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (choice.trim() && !column.options?.includes(choice.trim())) onChange({ ...column, options: [...(column.options ?? []), choice.trim()] });
              setChoice("");
            }}
          >
            <input value={choice} onChange={(event) => setChoice(event.target.value)} placeholder="Nouveau choix + Entrée" aria-label="Nouveau choix" className="input min-h-8 text-xs" />
          </form>
        </div>
      )}
      <div className="flex gap-1">
        <button type="button" onClick={() => onSort("asc")} className="flex-1 cursor-pointer rounded-lg px-2 py-1 text-xs text-ink-2 hover:bg-paper-soft">Trier ↑</button>
        <button type="button" onClick={() => onSort("desc")} className="flex-1 cursor-pointer rounded-lg px-2 py-1 text-xs text-ink-2 hover:bg-paper-soft">Trier ↓</button>
      </div>
      <button type="button" onClick={onDelete} className="cursor-pointer rounded-lg px-2 py-1 text-left text-xs text-danger-ink hover:bg-danger-tint">Supprimer la colonne</button>
    </div>
  );
};

/** One cell, edited in place according to its column type. */
const Cell = ({ column, value, readOnly, onChange }: { column: DbColumn; value: CellValue | undefined; readOnly: boolean; onChange: (value: CellValue) => void }) => {
  const base = "h-full w-full min-w-0 bg-transparent px-2.5 py-2 text-[13.5px] text-ink outline-none focus:bg-indigo-tint/40 disabled:cursor-default";
  switch (column.type) {
    case "checkbox":
      return (
        <div className="flex h-full items-center px-2.5">
          <input type="checkbox" checked={value === true} disabled={readOnly} onChange={(event) => onChange(event.target.checked)} aria-label={column.name} className="h-4 w-4 cursor-pointer accent-[var(--color-indigo)]" />
        </div>
      );
    case "select":
      return readOnly ? (
        <div className="px-2.5 py-2">{value ? <span className={`pill ${choiceTone(column, String(value))}`}>{String(value)}</span> : null}</div>
      ) : (
        <div className="relative flex h-full items-center px-1.5">
          {value ? <span className={`pill pointer-events-none absolute left-2.5 ${choiceTone(column, String(value))}`}>{String(value)}</span> : null}
          <select value={String(value ?? "")} onChange={(event) => onChange(event.target.value || null)} aria-label={column.name} className={`${base} cursor-pointer appearance-none ${value ? "text-transparent" : "text-muted"}`}>
            <option value="">—</option>
            {(column.options ?? []).map((option) => (
              <option key={option} value={option}>{option}</option>
            ))}
          </select>
        </div>
      );
    case "number":
      return <input type="number" step="any" value={value === null || value === undefined ? "" : String(value)} disabled={readOnly} onChange={(event) => onChange(event.target.value === "" ? null : Number(event.target.value))} aria-label={column.name} className={`${base} text-right font-mono`} />;
    case "date":
      return <input type="date" value={String(value ?? "")} disabled={readOnly} onChange={(event) => onChange(event.target.value || null)} aria-label={column.name} className={base} />;
    case "url":
      return readOnly || (value && /^https?:\/\//.test(String(value))) ? (
        <div className="group flex h-full items-center gap-1 px-2.5">
          {value ? <a href={String(value)} target="_blank" rel="noreferrer" className="truncate text-[13.5px] text-indigo underline underline-offset-2">{String(value).replace(/^https?:\/\//, "")}</a> : null}
          {!readOnly && <button type="button" onClick={() => onChange(null)} aria-label="Effacer le lien" className="cursor-pointer text-xs text-muted opacity-0 group-hover:opacity-100">×</button>}
        </div>
      ) : (
        <input type="url" defaultValue={String(value ?? "")} placeholder="https://…" onBlur={(event) => onChange(event.target.value.trim() || null)} aria-label={column.name} className={base} />
      );
    default:
      return <input value={String(value ?? "")} disabled={readOnly} onChange={(event) => onChange(event.target.value)} aria-label={column.name} className={base} />;
  }
};

export const DatabaseEditor = ({ data, onChange, readOnly = false, documentId, onReload }: DatabaseEditorProps) => {
  const [db, setDb] = useState<DatabaseData>(() => parseDatabase(data));
  const [search, setSearch] = useState("");
  const { open: menuOpen, setOpen: setMenuOpen, ref: menuRef } = usePopover();
  const { open: toolbarOpen, setOpen: setToolbarOpen, ref: toolbarRef } = usePopover();

  const change = useRef(onChange);
  useEffect(() => {
    change.current = onChange;
  }, [onChange]);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    change.current(JSON.stringify(db));
  }, [db]);

  const update = (recipe: (draft: DatabaseData) => DatabaseData) => setDb((previous) => recipe(previous));
  const setCell = (rowId: string, columnId: string, value: CellValue) =>
    update((draft) => ({ ...draft, rows: draft.rows.map((row) => (row.id === rowId ? { ...row, cells: { ...row.cells, [columnId]: value } } : row)) }));
  const setColumn = (next: DbColumn) => update((draft) => ({ ...draft, columns: draft.columns.map((column) => (column.id === next.id ? next : column)) }));
  const rows = visibleRows(db, search);
  const filters = db.view.filters;
  const layout = db.view.layout ?? "table";
  const setView = (next: Partial<DatabaseData["view"]>) => update((draft) => ({ ...draft, view: { ...draft.view, ...next } }));
  const selectColumns = db.columns.filter((column) => column.type === "select");
  const dateColumns = db.columns.filter((column) => column.type === "date");
  const groupColumn = selectColumns.find((column) => column.id === db.view.groupBy) ?? selectColumns[0];
  const dateColumn = dateColumns.find((column) => column.id === db.view.dateColumn) ?? dateColumns[0];
  // A row's name: its first text column (else its first non-empty cell).
  const titleColumn = db.columns.find((column) => column.type === "text") ?? db.columns[0];
  const rowTitle = (row: (typeof rows)[number]) => cellText(titleColumn ? row.cells[titleColumn.id] : null) || Object.values(row.cells).map(cellText).find(Boolean) || "Sans nom";
  const addRow = (cells: Record<string, CellValue>) => update((draft) => ({ ...draft, rows: [...draft.rows, { id: newId(), cells }] }));

  return (
    <div className="flex flex-col gap-3">
      {documentId !== undefined && onReload && <DatabaseSource documentId={documentId} source={db.source} readOnly={readOnly} onChanged={onReload} />}
      <div ref={toolbarRef} className="relative flex flex-wrap items-center gap-2">
        <div className="relative">
          <svg aria-hidden="true" className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round"><path d="M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-3.5-3.5" /></svg>
          <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Rechercher…" aria-label="Rechercher dans la base" className="input min-h-8 w-48 pl-8 text-xs" />
        </div>
        <button type="button" onClick={() => setToolbarOpen(toolbarOpen === "filters" ? null : "filters")} aria-expanded={toolbarOpen === "filters"} className={`cursor-pointer rounded-lg px-2.5 py-1.5 text-xs font-medium ${filters.length ? "bg-indigo-tint text-indigo-ink" : "text-ink-2 hover:bg-chip"}`}>
          Filtres{filters.length ? ` (${filters.length})` : ""}
        </button>
        {db.view.sort && (
          <span className="flex items-center gap-1 rounded-lg bg-chip px-2.5 py-1.5 text-xs text-ink-2">
            Tri : {db.columns.find((column) => column.id === db.view.sort!.column)?.name ?? "?"} {db.view.sort.direction === "asc" ? "↑" : "↓"}
            {!readOnly && <button type="button" onClick={() => update((draft) => ({ ...draft, view: { ...draft.view, sort: null } }))} aria-label="Retirer le tri" className="cursor-pointer px-0.5 text-muted hover:text-ink">×</button>}
          </span>
        )}
        <span className="ml-auto font-mono text-xs text-muted">{rows.length} / {db.rows.length} ligne{db.rows.length > 1 ? "s" : ""}</span>
        <div role="group" aria-label="Affichage" className="segmented text-xs">
          {([["table", "Tableau"], ["board", "Kanban"], ["calendar", "Calendrier"]] as const).map(([value, label]) => (
            <button key={value} type="button" aria-pressed={layout === value} disabled={readOnly && layout !== value} onClick={() => setView({ layout: value === "table" ? undefined : value })}>{label}</button>
          ))}
        </div>
        {!readOnly && (
          <label className="cursor-pointer rounded-lg px-2.5 py-1.5 text-xs font-medium text-ink-2 hover:bg-chip hover:text-ink" title="Ajoute les lignes d’un CSV (colonnes reconnues par leur nom, types détectés pour les nouvelles)">
            Importer un CSV
            <input
              type="file"
              accept=".csv,.tsv,.txt,text/csv"
              className="sr-only"
              onChange={async (event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (!file) return;
                const csv = parseCsv(await file.text());
                if (csv.length < 2) return;
                // An untouched new base (no rows yet) takes the CSV's columns instead of the default ones.
                update((draft) => importRows(draft.rows.length ? draft : { ...draft, columns: [] }, csv));
              }}
            />
          </label>
        )}
        {toolbarOpen === "filters" && (
          <div className={`${panel} left-0 top-full flex w-[min(520px,90vw)] flex-col gap-2`}>
            {filters.length === 0 && <p className="px-1 text-xs text-muted">Aucun filtre : toutes les lignes sont affichées.</p>}
            {filters.map((filter, index) => {
              const column = db.columns.find((item) => item.id === filter.column) ?? db.columns[0];
              const operators = column ? OPERATORS[column.type] : [];
              const operator = operators.find((op) => op.value === filter.op) ?? operators[0];
              const setFilter = (next: Partial<typeof filter>) => update((draft) => ({ ...draft, view: { ...draft.view, filters: draft.view.filters.map((item, i) => (i === index ? { ...item, ...next } : item)) } }));
              return (
                <div key={index} className="flex flex-wrap items-center gap-1.5">
                  <select value={filter.column} disabled={readOnly} onChange={(event) => { const next = db.columns.find((item) => item.id === event.target.value)!; setFilter({ column: next.id, op: OPERATORS[next.type][0].value, value: "" }); }} aria-label="Colonne filtrée" className="input min-h-8 w-36 text-xs">
                    {db.columns.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                  </select>
                  <select value={operator?.value} disabled={readOnly} onChange={(event) => setFilter({ op: event.target.value })} aria-label="Condition" className="input min-h-8 w-32 text-xs">
                    {operators.map((op) => <option key={op.value} value={op.value}>{op.label}</option>)}
                  </select>
                  {operator?.needsValue &&
                    (column?.type === "select" ? (
                      <select value={filter.value ?? ""} disabled={readOnly} onChange={(event) => setFilter({ value: event.target.value })} aria-label="Valeur" className="input min-h-8 flex-1 text-xs">
                        <option value="">—</option>
                        {(column.options ?? []).map((option) => <option key={option} value={option}>{option}</option>)}
                      </select>
                    ) : (
                      <input type={column?.type === "date" ? "date" : column?.type === "number" ? "number" : "text"} value={filter.value ?? ""} disabled={readOnly} onChange={(event) => setFilter({ value: event.target.value })} aria-label="Valeur" className="input min-h-8 flex-1 text-xs" />
                    ))}
                  {!readOnly && <button type="button" onClick={() => update((draft) => ({ ...draft, view: { ...draft.view, filters: draft.view.filters.filter((_, i) => i !== index) } }))} aria-label="Retirer le filtre" className="cursor-pointer px-1 text-sm text-muted hover:text-danger-ink">×</button>}
                </div>
              );
            })}
            {!readOnly && db.columns.length > 0 && (
              <button type="button" onClick={() => update((draft) => ({ ...draft, view: { ...draft.view, filters: [...draft.view.filters, { column: draft.columns[0].id, op: OPERATORS[draft.columns[0].type][0].value, value: "" }] } }))} className="cursor-pointer self-start rounded-lg px-2 py-1 text-xs font-medium text-indigo hover:bg-indigo-tint">
                + Ajouter un filtre
              </button>
            )}
          </div>
        )}
      </div>

      {layout === "board" && (
        groupColumn ? (
          <div className="flex flex-col gap-2">
            {selectColumns.length > 1 && (
              <label className="flex items-center gap-2 self-start text-xs text-muted">
                Colonnes selon
                <select value={groupColumn.id} disabled={readOnly} onChange={(event) => setView({ groupBy: event.target.value })} className="input min-h-8 w-auto text-xs">
                  {selectColumns.map((column) => <option key={column.id} value={column.id}>{column.name}</option>)}
                </select>
              </label>
            )}
            <BoardView
              readOnly={readOnly}
              columns={[...(groupColumn.options ?? []).map((option) => ({ id: option, label: option, tone: choiceTone(groupColumn, option) })), { id: "", label: `Sans ${groupColumn.name.toLowerCase()}`, tone: "bg-chip text-muted" }]}
              cards={rows.map((row) => {
                const value = row.cells[groupColumn.id];
                const column = typeof value === "string" && (groupColumn.options ?? []).includes(value) ? value : "";
                const others = db.columns.filter((item) => item.id !== groupColumn.id && item.id !== titleColumn?.id && cellText(row.cells[item.id])).slice(0, 3);
                return {
                  id: row.id,
                  column,
                  content: (
                    <span className="flex flex-col gap-1 pr-12">
                      <span className="break-words font-medium text-ink">{rowTitle(row)}</span>
                      {others.map((item) => (
                        <span key={item.id} className="truncate text-xs text-muted"><span className="text-muted/70">{item.name} : </span>{cellText(row.cells[item.id])}</span>
                      ))}
                    </span>
                  ),
                };
              })}
              onMove={(rowId, column) => setCell(rowId, groupColumn.id, column || null)}
              footer={(column) => !readOnly ? (
                <button type="button" onClick={() => addRow(column.id ? { [groupColumn.id]: column.id } : {})} className="cursor-pointer self-start rounded-lg px-2 py-1 text-xs font-medium text-muted hover:bg-chip hover:text-ink">+ Nouvelle ligne</button>
              ) : null}
            />
          </div>
        ) : (
          <p className="rounded-xl border border-dashed border-line-strong px-4 py-6 text-center text-sm text-muted">La vue Kanban range les lignes selon une colonne <b>Sélection</b> (statut, catégorie…) : ajoutez-en une.</p>
        )
      )}

      {layout === "calendar" && (
        dateColumn ? (
          <div className="flex flex-col gap-2">
            {dateColumns.length > 1 && (
              <label className="flex items-center gap-2 self-start text-xs text-muted">
                Dates de
                <select value={dateColumn.id} disabled={readOnly} onChange={(event) => setView({ dateColumn: event.target.value })} className="input min-h-8 w-auto text-xs">
                  {dateColumns.map((column) => <option key={column.id} value={column.id}>{column.name}</option>)}
                </select>
              </label>
            )}
            <CalendarView
              readOnly={readOnly}
              undatedLabel={`Sans ${dateColumn.name.toLowerCase()}`}
              items={rows.map((row) => {
                const value = row.cells[dateColumn.id];
                return { id: row.id, label: rowTitle(row), day: typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : null, content: rowTitle(row) };
              })}
              onMove={(rowId, day) => setCell(rowId, dateColumn.id, day)}
            />
          </div>
        ) : (
          <p className="rounded-xl border border-dashed border-line-strong px-4 py-6 text-center text-sm text-muted">La vue Calendrier place les lignes selon une colonne <b>Date</b> : ajoutez-en une.</p>
        )
      )}

      {layout === "table" && <div className="overflow-x-auto rounded-2xl border border-line">
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="bg-paper-soft">
              {db.columns.map((column) => (
                <th key={column.id} style={{ minWidth: column.type === "checkbox" ? 90 : column.type === "number" ? 110 : 160 }} className="relative border-b border-line px-0 py-0 text-xs font-medium text-muted">
                  <div ref={menuOpen === column.id ? menuRef : undefined} className="relative">
                    <button type="button" disabled={readOnly} onClick={() => setMenuOpen(menuOpen === column.id ? null : column.id)} className="flex w-full cursor-pointer items-center gap-1.5 px-2.5 py-2 text-left hover:bg-chip disabled:cursor-default disabled:hover:bg-transparent">
                      <span aria-hidden="true" className="w-4 text-center font-mono text-[11px]">{typeInfo(column.type).icon}</span>
                      <span className="truncate">{column.name || "Sans nom"}</span>
                    </button>
                    {menuOpen === column.id && (
                      <ColumnMenu
                        column={column}
                        onChange={setColumn}
                        onSort={(direction) => {
                          update((draft) => ({ ...draft, view: { ...draft.view, sort: { column: column.id, direction } } }));
                          setMenuOpen(null);
                        }}
                        onDelete={() => {
                          update((draft) => ({
                            columns: draft.columns.filter((item) => item.id !== column.id),
                            rows: draft.rows.map((row) => ({ ...row, cells: Object.fromEntries(Object.entries(row.cells).filter(([key]) => key !== column.id)) })),
                            view: { ...draft.view, sort: draft.view.sort?.column === column.id ? null : draft.view.sort, filters: draft.view.filters.filter((filter) => filter.column !== column.id) },
                          }));
                          setMenuOpen(null);
                        }}
                      />
                    )}
                  </div>
                </th>
              ))}
              {!readOnly && (
                <th className="w-10 border-b border-line p-0">
                  <button
                    type="button"
                    onClick={() => {
                      const id = newId();
                      update((draft) => ({ ...draft, columns: [...draft.columns, { id, name: "Propriété", type: "text" }] }));
                      setMenuOpen(id);
                    }}
                    aria-label="Ajouter une colonne"
                    title="Ajouter une colonne"
                    className="flex h-9 w-full cursor-pointer items-center justify-center text-muted hover:bg-chip hover:text-ink"
                  >
                    +
                  </button>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className="group border-b border-line-soft last:border-b-0 hover:bg-paper-warm">
                {db.columns.map((column) => (
                  <td key={column.id} className="h-9 border-r border-line-soft p-0 last:border-r-0">
                    <Cell column={column} value={row.cells[column.id]} readOnly={readOnly} onChange={(value) => setCell(row.id, column.id, value)} />
                  </td>
                ))}
                {!readOnly && (
                  <td className="w-10 p-0 text-center">
                    <button type="button" onClick={() => update((draft) => ({ ...draft, rows: draft.rows.filter((item) => item.id !== row.id) }))} aria-label="Supprimer la ligne" title="Supprimer la ligne" className="cursor-pointer px-2 text-sm text-muted opacity-0 transition group-hover:opacity-100 hover:text-danger-ink">
                      ×
                    </button>
                  </td>
                )}
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={db.columns.length + 1} className="px-3 py-6 text-center text-sm text-muted">
                  {db.rows.length ? "Aucune ligne ne correspond aux filtres." : "Aucune ligne pour l’instant."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>}
      {!readOnly && layout === "table" && (
        <button
          type="button"
          onClick={() => {
            // A new row matches the current "is" filters, so it stays visible.
            const cells: Record<string, CellValue> = {};
            for (const filter of filters) if (filter.op === "is" && filter.value) cells[filter.column] = filter.value;
            update((draft) => ({ ...draft, rows: [...draft.rows, { id: newId(), cells }] }));
          }}
          className="cursor-pointer self-start rounded-lg px-2.5 py-1.5 text-sm font-medium text-muted hover:bg-chip hover:text-ink"
        >
          + Nouvelle ligne
        </button>
      )}
    </div>
  );
};
