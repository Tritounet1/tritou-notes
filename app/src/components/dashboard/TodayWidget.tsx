import { useState } from "react";
import { Link } from "react-router-dom";
import { apiFetch } from "../../api";
import { DUE_TONES, dueState, formatDue, PRIORITIES, type TodoItem } from "../../utils/todos";
import { QuickAddForm } from "../QuickAddForm";
import { Empty, Widget } from "./Widget";

// The tasks to do now (late, today, then the next ones), checked off in place, and a quick add.

export interface AgendaItem {
  documentId: number;
  pageTitle: string;
  pageIcon: string | null;
  todo: TodoItem;
  parentTitle: string | null;
}

export interface Agenda {
  today: string;
  items: AgendaItem[];
}

const SHOWN = 6;
const rank = (item: AgendaItem, today: string) => {
  const state = item.todo.due ? dueState(item.todo.due, today) : "none";
  return `${["overdue", "today", "soon", "none", "later"].indexOf(state)}|${item.todo.due ?? ""}|${["high", "medium", "low"].indexOf(item.todo.priority ?? "") + 1 || 4}`;
};

export const TodayWidget = ({ agenda, canEdit, onChange }: { agenda: Agenda | null; canEdit: boolean; onChange: () => void }) => {
  const [done, setDone] = useState<Set<string>>(() => new Set());
  const [error, setError] = useState("");
  const today = agenda?.today ?? "";
  const items = [...(agenda?.items ?? [])].sort((a, b) => rank(a, today).localeCompare(rank(b, today)));
  const late = items.filter((item) => item.todo.due && dueState(item.todo.due, today) === "overdue").length;
  const keyOf = (item: AgendaItem) => `${item.documentId}:${item.todo.id}`;

  const toggle = async (item: AgendaItem) => {
    const key = keyOf(item);
    const completed = !done.has(key);
    const flip = (on: boolean) =>
      setDone((set) => {
        const next = new Set(set);
        if (on) next.add(key);
        else next.delete(key);
        return next;
      });
    flip(completed);
    setError("");
    const res = await apiFetch(`/api/todos/${item.documentId}/${encodeURIComponent(item.todo.id)}`, { method: "POST", body: JSON.stringify({ completed }) }).catch(() => null);
    if (!res?.ok) {
      flip(!completed);
      setError("La tâche n’a pas pu être mise à jour.");
    }
  };

  return (
    <Widget
      title="À faire"
      badge={late > 0 && <span className="pill bg-danger-tint text-danger-ink">{late} en retard</span>}
      more={{ to: "/today" }}
    >
      {canEdit && <QuickAddForm compact onDone={onChange} />}
      {error && <p role="alert" className="text-xs text-danger-ink">{error}</p>}
      {!agenda ? (
        <p className="py-6 text-center text-sm text-muted">Chargement…</p>
      ) : !items.length ? (
        <Empty>Rien d’urgent. Les tâches avec une échéance ou une priorité haute apparaissent ici.</Empty>
      ) : (
        <ul className="-mx-1 flex flex-col">
          {items.slice(0, SHOWN).map((item) => {
            const checked = done.has(keyOf(item));
            const priority = PRIORITIES.find((entry) => entry.value === item.todo.priority);
            return (
              <li key={keyOf(item)} className="flex items-start gap-3 rounded-lg px-1 py-2 hover:bg-paper-soft">
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={checked}
                  aria-label={item.todo.title || "Tâche sans titre"}
                  disabled={!canEdit}
                  onClick={() => toggle(item)}
                  className={`mt-[2px] flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[6px] transition ${checked ? "bg-ink text-neon" : "border-[1.5px] border-stone hover:border-ink"} ${canEdit ? "cursor-pointer" : "cursor-default"}`}
                >
                  {checked && <svg aria-hidden="true" className="h-3 w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="m5 12 5 5 9-10" /></svg>}
                </button>
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className={`truncate text-sm ${checked ? "text-muted line-through" : "text-ink"}`}>
                    {item.parentTitle && <span className="text-muted">{item.parentTitle} › </span>}
                    {item.todo.title || "Sans titre"}
                  </span>
                  <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted">
                    {item.todo.due && <span className={`shrink-0 rounded-md px-1.5 py-px text-[11px] font-medium ${DUE_TONES[dueState(item.todo.due, today)]}`}>{formatDue(item.todo.due, today)}</span>}
                    {priority?.value === "high" && <span className={`shrink-0 font-medium ${priority.className}`}>Urgent</span>}
                    <Link to={`/document/${item.documentId}`} className="truncate hover:text-ink hover:underline">
                      {item.pageIcon ? `${item.pageIcon} ` : ""}
                      {item.pageTitle || "Sans titre"}
                    </Link>
                  </span>
                </div>
              </li>
            );
          })}
          {items.length > SHOWN && (
            <li className="px-1 pt-1 text-xs text-muted">
              <Link to="/today" className="hover:text-ink">+ {items.length - SHOWN} autre{items.length - SHOWN > 1 ? "s" : ""}</Link>
            </li>
          )}
        </ul>
      )}
    </Widget>
  );
};
