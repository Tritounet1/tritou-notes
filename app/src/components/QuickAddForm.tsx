import { useEffect, useRef, useState } from "react";
import { apiFetch } from "../api";
import { parseQuickTask } from "../utils/quickTask";
import { formatDue } from "../utils/todos";

// Quick add of a task to a to-do list: one line ("Appeler le garage demain !"), the list chosen
// last time remembered on this device. Used by /quick-add and the Alt+Shift+T dialog.

const LAST_LIST = "quick-add-list";

/** `compact`: one row (dashboard), no autofocus, the hints shown only while typing. */
export const QuickAddForm = ({ onDone, compact = false }: { onDone?: () => void; compact?: boolean }) => {
  const [lists, setLists] = useState<{ id: number; title: string; icon: string | null }[] | null>(null);
  const [listId, setListId] = useState<number | null>(null);
  const [text, setText] = useState("");
  const [status, setStatus] = useState<{ ok: boolean; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    apiFetch("/api/todos/lists")
      .then((res) => (res.ok ? res.json() : []))
      .then((data: { id: number; title: string; icon: string | null }[]) => {
        setLists(data);
        let saved: number | null = null;
        try {
          saved = Number(localStorage.getItem(LAST_LIST)) || null;
        } catch {
          // No storage: the first list.
        }
        setListId(data.some((list) => list.id === saved) ? saved : (data[0]?.id ?? null));
      })
      .catch(() => setLists([]));
  }, []);

  const parsed = parseQuickTask(text);

  const submit = async () => {
    if (!parsed.title || listId === null || busy) return;
    setBusy(true);
    const res = await apiFetch(`/api/todos/${listId}`, { method: "POST", body: JSON.stringify(parsed) }).catch(() => null);
    setBusy(false);
    if (!res?.ok) return setStatus({ ok: false, message: (await res?.json().catch(() => null))?.message ?? "La tâche n’a pas pu être ajoutée." });
    try {
      localStorage.setItem(LAST_LIST, String(listId));
    } catch {
      // Remembered for this session only.
    }
    const list = lists?.find((item) => item.id === listId);
    setStatus({ ok: true, message: `Ajoutée à « ${list?.title || "Sans titre"} » : ${parsed.title}` });
    setText("");
    input.current?.focus();
    onDone?.();
  };

  if (lists && !lists.length) return <p className="text-sm text-muted">Créez d’abord une liste de tâches (to-do) : les tâches rapides y seront ajoutées.</p>;
  if (compact)
    return (
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
        className="flex flex-col gap-1.5"
      >
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={input}
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              setStatus(null);
            }}
            placeholder="+ Nouvelle tâche (« demain », « ! » = urgent)"
            aria-label="Nouvelle tâche"
            className="input min-h-9 min-w-[220px] flex-[1_1_220px] text-sm"
          />
          {lists && lists.length > 1 && (
            <select value={listId ?? ""} onChange={(event) => setListId(Number(event.target.value))} aria-label="Liste" className="input min-h-9 w-auto max-w-[9rem] flex-1 text-xs sm:flex-none">
              {lists.map((list) => (
                <option key={list.id} value={list.id}>{list.icon ? `${list.icon} ` : ""}{list.title || "Sans titre"}</option>
              ))}
            </select>
          )}
          <button type="submit" disabled={busy || !parsed.title || listId === null} className="btn-primary min-h-9 px-3 text-xs">{busy ? "…" : "Ajouter"}</button>
        </div>
        {(parsed.due || parsed.priority) && (
          <div className="flex flex-wrap gap-1.5 text-xs">
            {parsed.due && <span className="pill bg-indigo-tint text-indigo-ink">📅 {formatDue(parsed.due)}</span>}
            {parsed.priority && <span className="pill bg-danger-tint text-danger-ink">Priorité haute</span>}
          </div>
        )}
        {status && <p role={status.ok ? "status" : "alert"} className={`text-xs ${status.ok ? "text-neon-ink" : "text-danger-ink"}`}>{status.message}</p>}
      </form>
    );

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
      className="flex flex-col gap-3"
    >
      <input
        ref={input}
        autoFocus={!compact}
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          setStatus(null);
        }}
        placeholder="Appeler le garage demain !"
        aria-label="Nouvelle tâche"
        className="input min-h-12 text-base"
      />
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
        {parsed.due && <span className="pill bg-indigo-tint text-indigo-ink">📅 {formatDue(parsed.due)}</span>}
        {parsed.priority && <span className="pill bg-danger-tint text-danger-ink">Priorité haute</span>}
        <span>« demain », « lundi », « 12/12 » : échéance · « ! » : priorité haute</span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <select value={listId ?? ""} onChange={(event) => setListId(Number(event.target.value))} aria-label="Liste" className="input min-h-10 flex-1 text-sm">
          {lists?.map((list) => (
            <option key={list.id} value={list.id}>{list.icon ? `${list.icon} ` : ""}{list.title || "Sans titre"}</option>
          ))}
        </select>
        <button type="submit" disabled={busy || !parsed.title || listId === null} className="btn-primary">{busy ? "Ajout…" : "Ajouter"}</button>
      </div>
      {status && <p role={status.ok ? "status" : "alert"} className={`text-sm ${status.ok ? "text-neon-ink" : "text-danger-ink"}`}>{status.message}</p>}
    </form>
  );
};
