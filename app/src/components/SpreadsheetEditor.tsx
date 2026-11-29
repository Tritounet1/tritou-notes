import { useEffect, useMemo, useRef, useState } from "react";
import { sheetEvaluator } from "../utils/formulas";
import { parseCsv } from "../utils/importExport";

// Spreadsheet pages: { "A1": { value, formula? }, …, "_widths": { "B": 180 } } (column widths
// in px; the other keys are cells, also written by the assistant's set_cells).

interface CellData {
  value: string;
  formula?: string;
}

interface SpreadsheetData {
  [key: string]: CellData;
}

interface SpreadsheetEditorProps {
  data: string;
  onChange: (data: string) => void;
  readOnly?: boolean;
}

const INITIAL_ROWS = 50;
const INITIAL_COLS = 26;
const DEFAULT_WIDTH = 96;
const WIDTHS_KEY = "_widths";

const parseSheet = (data: string): { cells: SpreadsheetData; widths: Record<string, number> } => {
  try {
    const { [WIDTHS_KEY]: widths, ...cells } = data ? JSON.parse(data) : {};
    return { cells, widths: widths && typeof widths === "object" ? widths : {} };
  } catch {
    return { cells: {}, widths: {} };
  }
};

const getColumnLabel = (index: number): string => {
  let label = "";
  let i = index;
  while (i >= 0) {
    label = String.fromCharCode(65 + (i % 26)) + label;
    i = Math.floor(i / 26) - 1;
  }
  return label;
};

const getCellKey = (row: number, col: number): string => {
  return `${getColumnLabel(col)}${row + 1}`;
};

const parseCellKey = (key: string): { row: number; col: number } | null => {
  const match = key.match(/^([A-Z]+)(\d+)$/);
  if (!match) return null;

  const colStr = match[1];
  const row = parseInt(match[2]) - 1;

  let col = 0;
  for (let i = 0; i < colStr.length; i++) {
    col = col * 26 + (colStr.charCodeAt(i) - 64);
  }
  col -= 1;

  return { row, col };
};

export const SpreadsheetEditor = ({
  data,
  onChange,
  readOnly = false,
}: SpreadsheetEditorProps) => {
  const [cells, setCells] = useState<SpreadsheetData>(() => parseSheet(data).cells);
  const [widths, setWidths] = useState<Record<string, number>>(() => parseSheet(data).widths);
  const fileInput = useRef<HTMLInputElement>(null);
  const [notice, setNotice] = useState("");

  const [selectedCell, setSelectedCell] = useState<string | null>(null);
  const [editingCell, setEditingCell] = useState<string | null>(null);
  const [editValue, setEditValue] = useState("");
  const [selectionStart, setSelectionStart] = useState<string | null>(null);
  const [selectionEnd, setSelectionEnd] = useState<string | null>(null);

  const inputRef = useRef<HTMLInputElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);

  // Sync changes to parent
  useEffect(() => {
    const jsonData = JSON.stringify(Object.keys(widths).length ? { ...cells, [WIDTHS_KEY]: widths } : cells);
    if (jsonData !== data) {
      onChange(jsonData);
    }
  }, [cells, widths, data, onChange]);

  // Shown values, formulas computed once per change.
  const calculateValue = useMemo(() => sheetEvaluator(cells), [cells]);

  const widthOf = (col: number) => widths[getColumnLabel(col)] ?? DEFAULT_WIDTH;

  /** Drags a column's right edge to resize it (double-click: back to the default width). */
  const startResize = (event: React.MouseEvent, col: number) => {
    event.preventDefault();
    event.stopPropagation();
    const label = getColumnLabel(col);
    const [startX, startWidth] = [event.clientX, widthOf(col)];
    const move = (e: MouseEvent) => setWidths((prev) => ({ ...prev, [label]: Math.round(Math.min(480, Math.max(48, startWidth + e.clientX - startX))) }));
    const up = () => {
      document.removeEventListener("mousemove", move);
      document.removeEventListener("mouseup", up);
      document.body.classList.remove("col-resizing");
    };
    document.body.classList.add("col-resizing");
    document.addEventListener("mousemove", move);
    document.addEventListener("mouseup", up);
  };

  const resetWidth = (col: number) =>
    setWidths((prev) => {
      const next = { ...prev };
      delete next[getColumnLabel(col)];
      return next;
    });

  /** Writes rows of text from `origin` (CSV import, or cells pasted from a spreadsheet). */
  const writeRows = (rows: string[][], origin: string) => {
    const start = parseCellKey(origin) ?? { row: 0, col: 0 };
    let clipped = false;
    setCells((prev) => {
      const next = { ...prev };
      rows.forEach((values, r) =>
        values.forEach((raw, c) => {
          const [row, col] = [start.row + r, start.col + c];
          if (row >= INITIAL_ROWS || col >= INITIAL_COLS) {
            clipped = true;
            return;
          }
          const key = getCellKey(row, col);
          const value = raw.trim();
          if (!value) delete next[key];
          else next[key] = value.startsWith("=") ? { value: "", formula: value } : { value };
        }),
      );
      return next;
    });
    setNotice(`${rows.length} ligne${rows.length > 1 ? "s" : ""} importée${rows.length > 1 ? "s" : ""} à partir de ${origin}${clipped ? ` (la grille s’arrête à ${getCellKey(INITIAL_ROWS - 1, INITIAL_COLS - 1)} : le reste est ignoré)` : ""}.`);
  };

  const importCsv = async (file: File) => {
    const rows = parseCsv(await file.text());
    if (!rows.length) return setNotice("Ce fichier ne contient aucune ligne.");
    writeRows(rows, selectedCell ?? "A1");
  };

  const handleCellClick = (cellKey: string, e: React.MouseEvent) => {
    if (e.shiftKey && selectedCell) {
      setSelectionEnd(cellKey);
    } else {
      setSelectedCell(cellKey);
      setSelectionStart(cellKey);
      setSelectionEnd(null);
    }

    if (editingCell && editingCell !== cellKey) {
      commitEdit();
    }
  };

  const handleCellDoubleClick = (cellKey: string) => {
    if (readOnly) return;
    setEditingCell(cellKey);
    const cell = cells[cellKey];
    setEditValue(cell?.formula || cell?.value || "");
    setTimeout(() => inputRef.current?.focus(), 0);
  };

  const commitEdit = () => {
    if (!editingCell) return;

    const isFormula = editValue.startsWith("=");
    setCells((prev) => ({
      ...prev,
      [editingCell]: {
        value: isFormula ? "" : editValue,
        formula: isFormula ? editValue : undefined,
      },
    }));
    setEditingCell(null);
    setEditValue("");
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (!selectedCell) return;

    const parsed = parseCellKey(selectedCell);
    if (!parsed) return;

    let { row, col } = parsed;

    if (editingCell) {
      // Keys typed before the cell's input has the focus are not lost.
      if (e.target !== inputRef.current && e.key.length === 1 && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        setEditValue((value) => value + e.key);
        inputRef.current?.focus();
        return;
      }
      if (e.key === "Enter") {
        e.preventDefault();
        commitEdit();
        // Move down after enter
        const newKey = getCellKey(Math.min(row + 1, INITIAL_ROWS - 1), col);
        setSelectedCell(newKey);
        setSelectionStart(newKey);
        setSelectionEnd(null);
      } else if (e.key === "Escape") {
        setEditingCell(null);
        setEditValue("");
      } else if (e.key === "Tab") {
        e.preventDefault();
        commitEdit();
        const newKey = getCellKey(row, Math.min(col + 1, INITIAL_COLS - 1));
        setSelectedCell(newKey);
        setSelectionStart(newKey);
        setSelectionEnd(null);
      }
      return;
    }

    // Navigation
    if (e.key === "ArrowUp") {
      e.preventDefault();
      row = Math.max(0, row - 1);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      row = Math.min(INITIAL_ROWS - 1, row + 1);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      col = Math.max(0, col - 1);
    } else if (e.key === "ArrowRight" || e.key === "Tab") {
      e.preventDefault();
      col = Math.min(INITIAL_COLS - 1, col + 1);
    } else if (e.key === "Enter" && !readOnly) {
      e.preventDefault();
      handleCellDoubleClick(selectedCell);
      return;
    } else if ((e.key === "Delete" || e.key === "Backspace") && !readOnly) {
      e.preventDefault();
      // Delete selected cells
      if (selectionStart && selectionEnd) {
        const start = parseCellKey(selectionStart);
        const end = parseCellKey(selectionEnd);
        if (start && end) {
          setCells((prev) => {
            const newCells = { ...prev };
            for (
              let r = Math.min(start.row, end.row);
              r <= Math.max(start.row, end.row);
              r++
            ) {
              for (
                let c = Math.min(start.col, end.col);
                c <= Math.max(start.col, end.col);
                c++
              ) {
                delete newCells[getCellKey(r, c)];
              }
            }
            return newCells;
          });
        }
      } else {
        setCells((prev) => {
          const newCells = { ...prev };
          delete newCells[selectedCell];
          return newCells;
        });
      }
      return;
    } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !readOnly) {
      // Start editing on any character key
      e.preventDefault();
      handleCellDoubleClick(selectedCell);
      setEditValue(e.key);
      return;
    }

    const newKey = getCellKey(row, col);
    if (e.shiftKey) {
      setSelectionEnd(newKey);
    } else {
      setSelectedCell(newKey);
      setSelectionStart(newKey);
      setSelectionEnd(null);
    }
  };

  const isInSelection = (cellKey: string): boolean => {
    if (!selectionStart) return false;
    if (!selectionEnd) return cellKey === selectionStart;

    const start = parseCellKey(selectionStart);
    const end = parseCellKey(selectionEnd);
    const current = parseCellKey(cellKey);

    if (!start || !end || !current) return false;

    const minRow = Math.min(start.row, end.row);
    const maxRow = Math.max(start.row, end.row);
    const minCol = Math.min(start.col, end.col);
    const maxCol = Math.max(start.col, end.col);

    return (
      current.row >= minRow &&
      current.row <= maxRow &&
      current.col >= minCol &&
      current.col <= maxCol
    );
  };

  return (
    <div
      className="flex flex-col h-full outline-none"
      onKeyDown={handleKeyDown}
      onPaste={(event) => {
        // Cells copied from a spreadsheet (tab-separated) fill the grid from the selected cell.
        if (readOnly || editingCell || !selectedCell || (event.target as HTMLElement).tagName === "INPUT") return;
        const text = event.clipboardData.getData("text/plain");
        if (!text) return;
        event.preventDefault();
        const rows = text.includes("\t") || text.includes("\n") ? parseCsv(text) : [[text]];
        writeRows(rows, selectedCell);
      }}
      tabIndex={0}
    >
      {/* Formula bar */}
      <div className="flex items-center gap-2 px-3 py-1.5 bg-paper-warm border-b border-line">
        <span className="flex h-7 min-w-12 items-center justify-center rounded-md bg-chip px-1.5 text-xs font-mono font-semibold text-ink-2">
          {selectedCell || ""}
        </span>
        <span aria-hidden="true" className="font-mono text-sm italic text-muted">fx</span>
        <input
          type="text"
          value={
            editingCell
              ? editValue
              : cells[selectedCell || ""]?.formula ||
                cells[selectedCell || ""]?.value ||
                ""
          }
          onChange={(e) => {
            if (readOnly) return;
            if (editingCell) {
              setEditValue(e.target.value);
            } else if (selectedCell) {
              handleCellDoubleClick(selectedCell);
              setEditValue(e.target.value);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              commitEdit();
            }
          }}
          aria-label="Barre de formule"
          className="flex-1 min-w-0 px-1 py-1 text-[13px] font-mono text-ink border-none outline-none bg-transparent placeholder:text-muted/70"
          placeholder={
            readOnly
              ? ""
              : "Valeur ou formule : =SUM(B2:B9), =IF(B2>100;\"cher\";\"ok\"), =A1&\" €\"…"
          }
          readOnly={readOnly}
        />
        {!readOnly && (
          <>
            <input ref={fileInput} type="file" accept=".csv,.tsv,.txt,text/csv" className="sr-only" tabIndex={-1} onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void importCsv(file);
            }} />
            <button type="button" onClick={() => fileInput.current?.click()} title={`Importer un CSV à partir de ${selectedCell ?? "A1"}`} className="shrink-0 cursor-pointer rounded-md px-2 py-1 text-xs font-medium text-ink-2 hover:bg-chip hover:text-ink">
              Importer un CSV
            </button>
          </>
        )}
      </div>
      {notice && (
        <p role="status" className="flex items-center justify-between gap-2 border-b border-line bg-neon-tint px-3 py-1.5 text-xs text-neon-ink">
          {notice}
          <button type="button" onClick={() => setNotice("")} aria-label="Fermer" className="cursor-pointer px-1">×</button>
        </p>
      )}

      {/* Grid */}
      <div ref={gridRef} className="flex-1 overflow-auto">
        <table className="border-collapse min-w-full text-ink">
          <thead className="sticky top-0 z-10">
            <tr>
              <th className="sticky left-0 z-20 w-10 min-w-10 h-7 bg-paper-soft border border-line text-xs text-muted" />
              {Array.from({ length: INITIAL_COLS }, (_, i) => (
                <th
                  key={i}
                  style={{ width: widthOf(i), minWidth: widthOf(i), maxWidth: widthOf(i) }}
                  className="relative h-7 bg-paper-soft border border-line font-mono text-[11px] font-medium text-muted"
                >
                  {getColumnLabel(i)}
                  {!readOnly && (
                    <span
                      role="separator"
                      aria-orientation="vertical"
                      aria-label={`Largeur de la colonne ${getColumnLabel(i)}`}
                      title="Glisser pour redimensionner · double-clic : largeur par défaut"
                      onMouseDown={(event) => startResize(event, i)}
                      onDoubleClick={() => resetWidth(i)}
                      className="absolute top-0 -right-[3px] z-10 h-full w-[6px] cursor-col-resize hover:bg-indigo/40"
                    />
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: INITIAL_ROWS }, (_, rowIndex) => (
              <tr key={rowIndex}>
                <td className="sticky left-0 z-10 w-10 min-w-10 h-7 bg-paper-soft border border-line font-mono text-[11px] text-muted text-center font-medium">
                  {rowIndex + 1}
                </td>
                {Array.from({ length: INITIAL_COLS }, (_, colIndex) => {
                  const cellKey = getCellKey(rowIndex, colIndex);
                  const isSelected = selectedCell === cellKey;
                  const isEditing = editingCell === cellKey;
                  const inSelection = isInSelection(cellKey);
                  const cell = cells[cellKey];
                  const displayValue = cell ? calculateValue(cellKey) : "";

                  return (
                    <td
                      key={colIndex}
                      style={{ width: widthOf(colIndex), minWidth: widthOf(colIndex), maxWidth: widthOf(colIndex) }}
                      className={`
                        h-7 border border-line-soft p-0 relative
                        ${isSelected ? "outline-2 -outline-offset-1 outline-indigo z-10" : ""}
                        ${inSelection && !isSelected ? "bg-indigo-tint" : ""}
                        ${!isSelected && !inSelection ? "hover:bg-paper-warm" : ""}
                      `}
                      onClick={(e) => handleCellClick(cellKey, e)}
                      onDoubleClick={() => handleCellDoubleClick(cellKey)}
                    >
                      {isEditing ? (
                        <input
                          ref={inputRef}
                          autoFocus
                          type="text"
                          value={editValue}
                          onChange={(e) => setEditValue(e.target.value)}
                          className="absolute inset-0 w-full h-full px-1.5 text-[13px] font-mono border-none outline-none bg-paper"
                          onBlur={commitEdit}
                        />
                      ) : (
                        <span className="block px-1.5 text-[13px] truncate">
                          {displayValue}
                        </span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
