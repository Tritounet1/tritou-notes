import { useState, type ReactNode } from "react";

// A Kanban board: columns of cards, a card dragged to another column (or moved with its
// arrows on touch screens) calls onMove. Used by to-do lists and databases.

export interface BoardColumn {
  id: string;
  label: string;
  tone?: string;
}

export interface BoardCard {
  id: string;
  column: string;
  content: ReactNode;
}

const DRAG = "application/x-tritou-card";

export const BoardView = ({ columns, cards, readOnly, onMove, footer }: { columns: BoardColumn[]; cards: BoardCard[]; readOnly?: boolean; onMove: (cardId: string, column: string) => void; footer?: (column: BoardColumn) => ReactNode }) => {
  const [over, setOver] = useState<string | null>(null);
  return (
    <div className="-mx-1 flex snap-x gap-3 overflow-x-auto px-1 pb-2 [scrollbar-width:thin]">
      {columns.map((column, index) => {
        const list = cards.filter((card) => card.column === column.id);
        return (
          <section
            key={column.id}
            aria-label={column.label}
            onDragOver={(event) => {
              if (readOnly || !event.dataTransfer.types.includes(DRAG)) return;
              event.preventDefault();
              setOver(column.id);
            }}
            onDragLeave={(event) => !event.currentTarget.contains(event.relatedTarget as Node) && setOver(null)}
            onDrop={(event) => {
              event.preventDefault();
              setOver(null);
              const id = event.dataTransfer.getData(DRAG);
              if (id) onMove(id, column.id);
            }}
            className={`flex w-[232px] shrink-0 snap-start flex-col gap-2 rounded-2xl border p-2.5 transition max-[639px]:w-[82vw] ${over === column.id ? "border-indigo bg-indigo-tint/40" : "border-line-soft bg-paper-soft"}`}
          >
            <header className="flex items-center gap-2 px-1 pt-0.5">
              <span className={`pill text-[11px] ${column.tone ?? "bg-chip text-ink-2"}`}>{column.label}</span>
              <span className="font-mono text-xs text-muted">{list.length}</span>
            </header>
            <ul className="flex min-h-12 flex-col gap-2">
              {list.map((card) => (
                <li
                  key={card.id}
                  draggable={!readOnly}
                  onDragStart={(event) => {
                    event.dataTransfer.setData(DRAG, card.id);
                    event.dataTransfer.effectAllowed = "move";
                  }}
                  className={`group relative rounded-xl border border-line bg-paper p-3 text-sm shadow-[0_1px_2px_rgba(28,27,25,0.05)] ${readOnly ? "" : "cursor-grab active:cursor-grabbing"}`}
                >
                  {card.content}
                  {!readOnly && (
                    <span className="absolute top-1.5 right-1.5 hidden gap-0.5 group-hover:flex [@media(hover:none)]:flex">
                      {index > 0 && (
                        <button type="button" onClick={() => onMove(card.id, columns[index - 1].id)} aria-label={`Vers « ${columns[index - 1].label} »`} className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-md bg-paper-soft text-muted hover:text-ink">‹</button>
                      )}
                      {index < columns.length - 1 && (
                        <button type="button" onClick={() => onMove(card.id, columns[index + 1].id)} aria-label={`Vers « ${columns[index + 1].label} »`} className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-md bg-paper-soft text-muted hover:text-ink">›</button>
                      )}
                    </span>
                  )}
                </li>
              ))}
            </ul>
            {footer?.(column)}
          </section>
        );
      })}
    </div>
  );
};
