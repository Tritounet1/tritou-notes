import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { openDailyPage } from "./utils/dailyPage";
import { notifyDocumentsChanged } from "./utils/documentEvents";
import { apiFetch } from "./api";
import { useAuth } from "./hooks/useAuth";
import { DUE_TONES, dueState, formatDue, PRIORITIES, type TodoItem } from "./utils/todos";

// "Aujourd'hui": the open tasks of every to-do page that are due (late, today, this week,
// later) or of high priority, to check them off without opening each list.

interface AgendaItem {
  documentId: number;
  pageTitle: string;
  pageIcon: string | null;
  todo: TodoItem;
  parentTitle: string | null;
}

const sortKey = (item: AgendaItem) => `${item.todo.due ?? "9999"}|${["high", "medium", "low"].indexOf(item.todo.priority ?? "") + 1 || 4}`;

export const TodayPage = () => {
  const { hasPermission } = useAuth();
  const canEdit = hasPermission("modifyDocument");
  const navigate = useNavigate();
  const [data, setData] = useState<{ today: string; items: AgendaItem[] } | null>(null);
  const [error, setError] = useState("");
  const [checked, setChecked] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    apiFetch("/api/todos/agenda")
      .then(async (res) => {
        if (!res.ok) throw new Error("Tâches indisponibles");
        setData(await res.json());
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Tâches indisponibles"));
  }, []);

  const keyOf = (item: AgendaItem) => `${item.documentId}:${item.todo.id}`;

  const toggle = async (item: AgendaItem) => {
    const key = keyOf(item);
    const completed = !checked.has(key);
    setChecked((set) => {
      const next = new Set(set);
      if (completed) next.add(key);
      else next.delete(key);
      return next;
    });
    const res = await apiFetch(`/api/todos/${item.documentId}/${encodeURIComponent(item.todo.id)}`, { method: "POST", body: JSON.stringify({ completed }) });
    if (!res.ok) {
      setError("La tâche n’a pas pu être mise à jour (la liste a peut-être changé entre-temps).");
      setChecked((set) => {
        const next = new Set(set);
        if (completed) next.delete(key);
        else next.add(key);
        return next;
      });
    }
  };

  const today = data?.today ?? "";
  const items = [...(data?.items ?? [])].sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
  const groups = [
    { title: "En retard", items: items.filter((item) => item.todo.due && dueState(item.todo.due, today) === "overdue") },
    { title: "Aujourd’hui", items: items.filter((item) => item.todo.due && dueState(item.todo.due, today) === "today") },
    { title: "Les 7 prochains jours", items: items.filter((item) => item.todo.due && dueState(item.todo.due, today) === "soon") },
    { title: "Priorité haute, sans échéance", items: items.filter((item) => !item.todo.due) },
    { title: "Plus tard", items: items.filter((item) => item.todo.due && dueState(item.todo.due, today) === "later") },
  ].filter((group) => group.items.length);
  const dueToday = groups.slice(0, 2).reduce((n, group) => n + group.items.length, 0);

  return (
    <div className="mx-auto flex max-w-[760px] flex-col gap-7 px-5 pt-6 pb-16 sm:px-10 sm:pt-10">
      <header className="flex flex-col gap-2">
        <div className="flex flex-wrap items-end gap-3">
          <h1 className="page-title mr-auto">Aujourd’hui</h1>
          {hasPermission("modifyDocument") && (
            <button type="button" onClick={() => window.dispatchEvent(new Event("tritou:quick-add"))} title="Alt+Maj+T" className="btn-primary">
              + Ajouter une tâche
            </button>
          )}
          {hasPermission("createDocument") && (
            <button
              type="button"
              onClick={async () => {
                try {
                  const { id } = await openDailyPage();
                  notifyDocumentsChanged();
                  navigate(`/document/${id}`);
                } catch (err) {
                  setError(err instanceof Error ? err.message : "Page du jour indisponible");
                }
              }}
              className="btn-secondary"
            >
              📓 Page du jour
            </button>
          )}
        </div>
        <p className="text-[15px] text-ink-2">
          {data
            ? `${new Date(`${today}T12:00`).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" })} · ${dueToday ? `${dueToday} tâche${dueToday > 1 ? "s" : ""} à faire aujourd’hui` : "rien d’urgent"}`
            : "Les tâches à échéance de toutes vos listes."}
        </p>
      </header>

      {error && <p role="alert" className="rounded-[12px] bg-danger-tint px-4 py-3 text-sm text-danger-ink">{error}</p>}

      {!data && !error ? (
        <p className="py-12 text-center text-muted">Chargement…</p>
      ) : data && !groups.length ? (
        <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-line-strong py-14 text-center">
          <p className="font-display text-lg font-semibold text-ink">Rien de prévu</p>
          <p className="max-w-sm text-sm text-muted">Donnez une échéance ou une priorité haute aux tâches de vos listes (bouton calendrier d’une tâche) : elles apparaîtront ici.</p>
        </div>
      ) : (
        groups.map((group) => (
          <section key={group.title} className="flex flex-col gap-2">
            <h2 className={`eyebrow ${group.title === "En retard" ? "text-danger-ink" : ""}`}>
              {group.title} <span className="font-mono">· {group.items.length}</span>
            </h2>
            <ul className="flex flex-col divide-y divide-line-soft rounded-2xl border border-line">
              {group.items.map((item) => {
                const done = checked.has(keyOf(item));
                const priority = PRIORITIES.find((entry) => entry.value === item.todo.priority);
                return (
                  <li key={keyOf(item)} className="flex items-start gap-3 px-4 py-3">
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={done}
                      aria-label={item.todo.title || "Tâche sans titre"}
                      disabled={!canEdit}
                      onClick={() => toggle(item)}
                      className={`mt-[3px] flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[6px] transition ${done ? "bg-ink text-neon" : "border-[1.5px] border-stone hover:border-ink"} ${canEdit ? "cursor-pointer" : "cursor-default"}`}
                    >
                      {done && <svg aria-hidden="true" className="h-3 w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="m5 12 5 5 9-10" /></svg>}
                    </button>
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <span className={`text-[15px] leading-[1.45] ${done ? "text-muted line-through" : "text-ink"}`}>
                        {item.parentTitle && <span className="text-muted">{item.parentTitle} › </span>}
                        {item.todo.title || "Sans titre"}
                      </span>
                      <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
                        {item.todo.due && <span className={`rounded-md px-1.5 py-0.5 text-[11.5px] font-medium ${DUE_TONES[dueState(item.todo.due, today)]}`}>{formatDue(item.todo.due, today)}</span>}
                        {priority && <span className={`font-medium ${priority.className}`}>Priorité {priority.label.toLowerCase()}</span>}
                        <Link to={`/document/${item.documentId}`} className="truncate hover:text-ink hover:underline">
                          {item.pageIcon ? `${item.pageIcon} ` : ""}{item.pageTitle || "Sans titre"}
                        </Link>
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        ))
      )}
    </div>
  );
};
