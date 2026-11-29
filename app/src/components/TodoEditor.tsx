import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { pastedLines } from "../utils/todoText";
import { addDays, DUE_TONES, dueState, formatDue, isoDay, PRIORITIES, type TodoItem } from "../utils/todos";

// To-do pages: a list you type straight into. Enter adds the next task, Backspace on an empty
// one removes it, arrows move between tasks, ⌘/Ctrl+Enter checks one, Alt+↑/↓ moves it, Tab
// makes it a sub-task. Tasks can have a due date, a priority and a reminder.
// Stored as { todos: [...] } (a flat list, sub-tasks point to their parent; also read and
// written by the assistant and the "Aujourd'hui" view).

interface TodoEditorProps {
  data: string;
  onChange: (data: string) => void;
  readOnly?: boolean;
}

const newTodo = (title = ""): TodoItem => ({
  id: crypto.randomUUID().slice(0, 8),
  title,
  description: "",
  completed: false,
  createdAt: new Date().toISOString(),
});

const parseTodos = (data: string): TodoItem[] => {
  try {
    const parsed = data ? JSON.parse(data) : {};
    return Array.isArray(parsed.todos)
      ? parsed.todos.map((todo: Partial<TodoItem>) => ({ ...newTodo(), ...todo, title: String(todo.title ?? ""), description: String(todo.description ?? "") }))
      : [];
  } catch {
    return [];
  }
};

const formatDate = (iso: string) => new Date(iso).toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

const Check = ({ checked, label, disabled, onToggle }: { checked: boolean; label: string; disabled?: boolean; onToggle: () => void }) => (
  <button
    type="button"
    role="checkbox"
    aria-checked={checked}
    aria-label={label}
    disabled={disabled}
    onClick={onToggle}
    className={`mt-[3px] flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[6px] transition ${checked ? "bg-ink text-neon" : "border-[1.5px] border-stone hover:border-ink"} ${disabled ? "cursor-default" : "cursor-pointer"}`}
  >
    {checked && (
      <svg aria-hidden="true" className="h-3 w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="m5 12 5 5 9-10" />
      </svg>
    )}
  </button>
);

/** A textarea that grows with its content (titles wrap instead of scrolling). */
const AutoText = ({ value, className, ...props }: React.TextareaHTMLAttributes<HTMLTextAreaElement> & { value: string; inputRef?: (element: HTMLTextAreaElement | null) => void }) => {
  const { inputRef, ...rest } = props;
  const element = useRef<HTMLTextAreaElement | null>(null);
  useLayoutEffect(() => {
    const textarea = element.current;
    if (!textarea) return;
    textarea.style.height = "0px";
    textarea.style.height = `${textarea.scrollHeight}px`;
  }, [value]);
  return (
    <textarea
      {...rest}
      ref={(node) => {
        element.current = node;
        inputRef?.(node);
      }}
      value={value}
      rows={1}
      className={`block w-full resize-none overflow-hidden border-none bg-transparent p-0 outline-none ${className ?? ""}`}
    />
  );
};

const FLAG = "M5 21V4M5 4h11l-2 4 2 4H5";
const BELL = "M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8M10 20a2 2 0 0 0 4 0";

/** Due date, priority and reminder of a task. */
const TaskOptions = ({ todo, onChange, onClose }: { todo: TodoItem; onChange: (changes: Partial<TodoItem>) => void; onClose: () => void }) => {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (event: MouseEvent) => !root.current?.contains(event.target as Node) && onClose();
    const escape = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", escape);
    };
  }, [onClose]);
  const today = isoDay(new Date());
  const day = todo.due?.slice(0, 10) ?? "";
  const time = todo.due && todo.due.length > 10 ? todo.due.slice(11) : "";
  const setDue = (nextDay: string, nextTime = time) => onChange(nextDay ? { due: nextTime ? `${nextDay}T${nextTime}` : nextDay } : { due: undefined, remind: undefined });
  const quick = [
    ["Aujourd’hui", today],
    ["Demain", addDays(today, 1)],
    ["Dans une semaine", addDays(today, 7)],
  ];
  const chip = (active: boolean) => `cursor-pointer rounded-lg px-2 py-1 text-xs font-medium transition ${active ? "bg-ink text-paper" : "bg-paper-soft text-ink-2 hover:bg-chip hover:text-ink"}`;
  return (
    <div ref={root} role="dialog" aria-label="Options de la tâche" className="absolute top-full right-0 z-40 mt-1 flex w-[290px] flex-col gap-3 rounded-[14px] bg-paper p-3 shadow-[0_18px_50px_-12px_rgba(28,27,25,0.35),0_0_0_1px_var(--color-line-strong)]">
      <div className="flex flex-col gap-1.5">
        <span className="eyebrow">Échéance</span>
        <div className="flex flex-wrap gap-1">
          {quick.map(([label, value]) => (
            <button key={label} type="button" onClick={() => setDue(value)} className={chip(day === value)}>{label}</button>
          ))}
        </div>
        <div className="flex gap-1.5">
          <input type="date" value={day} onChange={(event) => setDue(event.target.value)} aria-label="Date d’échéance" className="input min-h-8 flex-1 text-xs" />
          <input type="time" value={time} disabled={!day} onChange={(event) => setDue(day, event.target.value)} aria-label="Heure d’échéance" className="input min-h-8 w-[96px] text-xs" />
        </div>
        {day && (
          <button type="button" onClick={() => setDue("")} className="cursor-pointer self-start text-xs text-muted hover:text-danger-ink">Retirer l’échéance</button>
        )}
      </div>
      <div className="flex flex-col gap-1.5">
        <span className="eyebrow">Priorité</span>
        <div className="flex flex-wrap gap-1">
          <button type="button" onClick={() => onChange({ priority: undefined })} className={chip(!todo.priority)}>Aucune</button>
          {PRIORITIES.map((priority) => (
            <button key={priority.value} type="button" onClick={() => onChange({ priority: priority.value })} className={chip(todo.priority === priority.value)}>{priority.label}</button>
          ))}
        </div>
      </div>
      <label className={`flex items-center gap-2 text-[13px] ${day ? "cursor-pointer text-ink" : "text-muted"}`}>
        <input type="checkbox" checked={Boolean(todo.remind)} disabled={!day} onChange={(event) => onChange({ remind: event.target.checked || undefined })} className="h-4 w-4 accent-[var(--color-indigo)]" />
        Me le rappeler (notification et e-mail{time ? "" : ", à 9 h"})
      </label>
    </div>
  );
};

export const TodoEditor = ({ data, onChange, readOnly = false }: TodoEditorProps) => {
  const [todos, setTodos] = useState<TodoItem[]>(() => parseTodos(data));
  const [draft, setDraft] = useState("");
  const [showDone, setShowDone] = useState(true);
  const [notesOpen, setNotesOpen] = useState<Set<string>>(() => new Set());
  const [dragging, setDragging] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState<string | null>(null);
  const [optionsFor, setOptionsFor] = useState<string | null>(null);
  const titles = useRef(new Map<string, HTMLTextAreaElement>());
  const notes = useRef(new Map<string, HTMLTextAreaElement>());
  const draftInput = useRef<HTMLTextAreaElement | null>(null);
  // Where the caret goes after the next render (a task just created, removed or reached).
  /** `at` is "start", "end" or a caret offset. */
  type FocusTarget = { id: string | "draft"; at: "start" | "end" | number; field?: "title" | "note" };
  const pendingFocus = useRef<FocusTarget | null>(null);
  const [, rerender] = useState(0);
  const setFocus = (target: FocusTarget) => {
    pendingFocus.current = target;
    rerender((count) => count + 1);
  };

  const change = useRef(onChange);
  useEffect(() => {
    change.current = onChange;
  }, [onChange]);
  const first = useRef(true);
  useEffect(() => {
    // Only real edits are saved (not the initial parse).
    if (first.current) {
      first.current = false;
      return;
    }
    change.current(JSON.stringify({ todos }));
  }, [todos]);

  useLayoutEffect(() => {
    const target = pendingFocus.current;
    if (!target) return;
    pendingFocus.current = null;
    const element = target.id === "draft" ? draftInput.current : (target.field === "note" ? notes : titles).current.get(target.id);
    if (!element) return;
    element.focus();
    const position = target.at === "start" ? 0 : target.at === "end" ? element.value.length : target.at;
    element.setSelectionRange(position, position);
  });

  // Sub-tasks are shown under their task (whose section they follow); a sub-task whose parent
  // is gone is a task again.
  const ids = new Set(todos.map((todo) => todo.id));
  const isChild = (todo: TodoItem) => Boolean(todo.parentId && ids.has(todo.parentId));
  const childrenOf = (id: string) => todos.filter((todo) => todo.parentId === id);
  const roots = todos.filter((todo) => !isChild(todo));
  const active = roots.filter((todo) => !todo.completed);
  const done = roots.filter((todo) => todo.completed);
  const withChildren = (list: TodoItem[]) => list.flatMap((todo) => [todo, ...childrenOf(todo.id)]);
  /** Tasks in the order they are shown (the ones done last, when shown). */
  const visible = withChildren(showDone ? [...active, ...done] : active);

  const update = (id: string, changes: Partial<TodoItem>) => setTodos((list) => list.map((todo) => (todo.id === id ? { ...todo, ...changes } : todo)));

  const insertAfter = (id: string | null, items: TodoItem[]) =>
    setTodos((list) => {
      if (id === null) return [...list, ...items];
      const index = list.findIndex((todo) => todo.id === id);
      return [...list.slice(0, index + 1), ...items, ...list.slice(index + 1)];
    });

  /** Removes a task and its sub-tasks. */
  const remove = (id: string) => setTodos((list) => list.filter((todo) => todo.id !== id && todo.parentId !== id));

  /** Checking a task checks its sub-tasks too. */
  const toggle = (id: string) =>
    setTodos((list) => {
      const target = list.find((todo) => todo.id === id);
      if (!target) return list;
      const completed = !target.completed;
      return list.map((todo) => (todo.id === id || (completed && todo.parentId === id) ? { ...todo, completed } : todo));
    });

  /** Tab: the task becomes a sub-task of the task above (one level). */
  const indent = (todo: TodoItem) => {
    if (todo.parentId || childrenOf(todo.id).length) return false;
    const above = visible.slice(0, visible.findIndex((item) => item.id === todo.id)).reverse().find((item) => !isChild(item));
    if (!above) return false;
    update(todo.id, { parentId: above.id });
    return true;
  };

  /** Shift+Tab: a sub-task becomes a task again, right after its former parent. */
  const outdent = (todo: TodoItem) => {
    if (!todo.parentId) return false;
    setTodos((list) => {
      const rest = list.filter((item) => item.id !== todo.id);
      const { parentId, ...task } = list.find((item) => item.id === todo.id) ?? todo;
      const at = rest.findIndex((item) => item.id === parentId) + 1;
      return [...rest.slice(0, at), task, ...rest.slice(at)];
    });
    return true;
  };

  const addSubtask = (todo: TodoItem) => {
    const created = { ...newTodo(), parentId: todo.id };
    insertAfter(childrenOf(todo.id).at(-1)?.id ?? todo.id, [created]);
    setFocus({ id: created.id, at: "start" });
  };

  /** Moves a task one place up or down among the tasks shown with it. */
  const move = (id: string, direction: -1 | 1) =>
    setTodos((list) => {
      const todo = list.find((item) => item.id === id);
      if (!todo) return list;
      const known = new Set(list.map((item) => item.id));
      const siblings = todo.parentId && known.has(todo.parentId)
        ? list.filter((item) => item.parentId === todo.parentId)
        : list.filter((item) => !(item.parentId && known.has(item.parentId)) && item.completed === todo.completed);
      const target = siblings[siblings.indexOf(todo) + direction];
      if (!target) return list;
      const next = [...list];
      const [from, to] = [next.indexOf(todo), next.indexOf(target)];
      [next[from], next[to]] = [next[to], next[from]];
      return next;
    });

  const neighbour = (id: string, direction: -1 | 1) => visible[visible.findIndex((todo) => todo.id === id) + direction];

  const addFromDraft = (text: string) => {
    const lines = pastedLines(text);
    if (!lines.length) return;
    insertAfter(active.at(-1)?.id ?? null, lines.map((line) => newTodo(line)));
    setDraft("");
    setFocus({ id: "draft", at: "end" });
  };

  const onTitleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>, todo: TodoItem) => {
    const input = event.currentTarget;
    const atStart = input.selectionStart === 0 && input.selectionEnd === 0;
    const atEnd = input.selectionStart === input.value.length;
    // ↑/↓ leave a one-line title right away; a wrapped one at its first / last character.
    const oneLine = input.scrollHeight < parseFloat(getComputedStyle(input).lineHeight || "22") * 1.6;
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      // The task moves to the other section: the caret goes on to the next one.
      event.preventDefault();
      const next = neighbour(todo.id, 1) ?? neighbour(todo.id, -1);
      toggle(todo.id);
      setFocus(next && next.completed === todo.completed ? { id: next.id, at: "end" } : { id: "draft", at: "end" });
    } else if (event.key === "Tab") {
      event.preventDefault();
      if (event.shiftKey ? outdent(todo) : indent(todo)) setFocus({ id: todo.id, at: input.selectionStart });
    } else if (event.key === "Enter" && !event.shiftKey && !todo.title.trim() && !todo.description && isChild(todo)) {
      // Enter on an empty sub-task makes it a task (like a nested list in Notion).
      event.preventDefault();
      outdent(todo);
      setFocus({ id: todo.id, at: "start" });
    } else if (event.key === "Enter" && !event.shiftKey && !todo.title.trim() && !todo.description && !childrenOf(todo.id).length) {
      // Enter on an empty task leaves the list (like an empty list item in Notion).
      event.preventDefault();
      remove(todo.id);
      setFocus({ id: "draft", at: "end" });
    } else if (event.key === "Enter" && event.shiftKey) {
      // Shift+Enter: a note under the task.
      event.preventDefault();
      setNotesOpen((open) => new Set(open).add(todo.id));
      setFocus({ id: todo.id, at: "end", field: "note" });
    } else if (event.key === "Enter") {
      // Enter splits the title at the caret into a new task below (like a list in Notion).
      event.preventDefault();
      const [before, after] = [input.value.slice(0, input.selectionStart), input.value.slice(input.selectionEnd)];
      const created = { ...newTodo(after.trim()), ...(isChild(todo) && { parentId: todo.parentId }) };
      update(todo.id, { title: before.trimEnd() });
      insertAfter(todo.id, [created]);
      setFocus({ id: created.id, at: "start" });
    } else if (event.key === "Backspace" && atStart && isChild(todo)) {
      // Backspace at the start of a sub-task: it becomes a task.
      event.preventDefault();
      outdent(todo);
      setFocus({ id: todo.id, at: "start" });
    } else if (event.key === "Backspace" && atStart && !todo.description && !childrenOf(todo.id).length) {
      // Backspace at the start: merge into the task above (or remove an empty task).
      const previous = neighbour(todo.id, -1);
      if (!previous && todo.title) return;
      event.preventDefault();
      if (previous && previous.completed === todo.completed) {
        update(previous.id, { title: previous.title + todo.title });
        remove(todo.id);
        setFocus({ id: previous.id, at: previous.title.length });
      } else if (!todo.title) {
        remove(todo.id);
        setFocus(previous ? { id: previous.id, at: "end" } : { id: "draft", at: "end" });
      }
    } else if (event.key === "ArrowUp" && event.altKey) {
      event.preventDefault();
      move(todo.id, -1);
      setFocus({ id: todo.id, at: "end" });
    } else if (event.key === "ArrowDown" && event.altKey) {
      event.preventDefault();
      move(todo.id, 1);
      setFocus({ id: todo.id, at: "end" });
    } else if (event.key === "ArrowUp" && (atStart || oneLine)) {
      const previous = neighbour(todo.id, -1);
      if (previous) {
        event.preventDefault();
        setFocus({ id: previous.id, at: "end" });
      }
    } else if (event.key === "ArrowDown" && (atEnd || oneLine)) {
      event.preventDefault();
      const next = neighbour(todo.id, 1);
      setFocus(next ? { id: next.id, at: "end" } : { id: "draft", at: "end" });
    } else if (event.key === "Escape") {
      input.blur();
    }
  };

  const onTitlePaste = (event: React.ClipboardEvent<HTMLTextAreaElement>, todo: TodoItem) => {
    const lines = pastedLines(event.clipboardData.getData("text/plain"));
    if (lines.length < 2) return;
    // Several lines pasted: one task each (the first one fills this task if it is empty).
    event.preventDefault();
    const empty = !todo.title.trim();
    if (empty) update(todo.id, { title: lines[0] });
    const created = (empty ? lines.slice(1) : lines).map((line) => ({ ...newTodo(line), ...(isChild(todo) && { parentId: todo.parentId }) }));
    insertAfter(todo.id, created);
    if (created.length) setFocus({ id: created.at(-1)!.id, at: "end" });
  };

  /** An empty task left behind is removed (not while its note is being written). */
  const onTitleBlur = (todo: TodoItem) => {
    setTimeout(() => {
      const focused = document.activeElement;
      if (focused === notes.current.get(todo.id)) return;
      setTodos((list) => list.filter((item) => item.id !== todo.id || item.title.trim() || item.description.trim()));
    });
  };

  const renderTodo = (todo: TodoItem) => {
    const isDragging = dragging === todo.id;
    const showNote = Boolean(todo.description) || notesOpen.has(todo.id);
    return (
      <li
        key={todo.id}
        draggable={!readOnly}
        onDragStart={(event) => {
          // Dragging starts from the handle only: text stays selectable.
          if (!(event.target as HTMLElement).closest("[data-drag-handle]")) {
            event.preventDefault();
            return;
          }
          setDragging(todo.id);
          event.dataTransfer.effectAllowed = "move";
        }}
        onDragOver={(event) => {
          if (!dragging) return;
          event.preventDefault();
          if (todo.id !== dragging) setDragOver(todo.id);
        }}
        onDrop={(event) => {
          event.preventDefault();
          if (dragging && dragging !== todo.id) {
            setTodos((list) => {
              // A task with sub-tasks stays a task; another one takes the level of where it lands.
              if (todo.parentId && list.some((item) => item.parentId === dragging)) return list;
              const next = list.filter((item) => item.id !== dragging);
              const placed: TodoItem = { ...list.find((item) => item.id === dragging)!, completed: todo.completed, parentId: isChild(todo) ? todo.parentId : undefined };
              if (!placed.parentId) delete placed.parentId;
              next.splice(next.findIndex((item) => item.id === todo.id) + (list.findIndex((item) => item.id === dragging) < list.findIndex((item) => item.id === todo.id) ? 1 : 0), 0, placed);
              return next;
            });
          }
          setDragging(null);
          setDragOver(null);
        }}
        onDragEnd={() => {
          setDragging(null);
          setDragOver(null);
        }}
        className={`group relative flex items-start gap-2.5 rounded-xl px-2 py-1.5 transition ${isChild(todo) ? "ml-7" : ""} ${isDragging ? "opacity-40" : ""} ${dragOver === todo.id ? "bg-indigo-tint" : "hover:bg-paper-soft focus-within:bg-paper-soft"}`}
      >
        {!readOnly && (
          <span
            data-drag-handle
            aria-hidden="true"
            title={`Déplacer · créée le ${formatDate(todo.createdAt)}`}
            className="-ml-6 mt-[3px] flex h-[18px] w-4 shrink-0 cursor-grab items-center justify-center text-muted opacity-0 transition group-hover:opacity-100 active:cursor-grabbing"
          >
            <svg className="h-4 w-4" viewBox="0 0 16 16" fill="currentColor">
              <circle cx="5.5" cy="3.5" r="1.2" /><circle cx="10.5" cy="3.5" r="1.2" /><circle cx="5.5" cy="8" r="1.2" /><circle cx="10.5" cy="8" r="1.2" /><circle cx="5.5" cy="12.5" r="1.2" /><circle cx="10.5" cy="12.5" r="1.2" />
            </svg>
          </span>
        )}
        <Check checked={todo.completed} label={todo.title || "Tâche sans titre"} disabled={readOnly} onToggle={() => toggle(todo.id)} />
        <div className="min-w-0 flex-1">
          {readOnly ? (
            <p className={`leading-[1.5] ${todo.completed ? "text-muted line-through" : "text-ink"}`}>{todo.title || "Sans titre"}</p>
          ) : (
            <AutoText
              inputRef={(element) => (element ? titles.current.set(todo.id, element) : titles.current.delete(todo.id))}
              value={todo.title}
              onChange={(event) => update(todo.id, { title: event.target.value.replace(/\n/g, " ") })}
              onKeyDown={(event) => onTitleKeyDown(event, todo)}
              onPaste={(event) => onTitlePaste(event, todo)}
              onBlur={() => onTitleBlur(todo)}
              placeholder="Tâche"
              aria-label="Titre de la tâche"
              className={`text-[15px] leading-[1.5] placeholder:text-muted/60 ${todo.completed ? "text-muted line-through" : "text-ink"}`}
            />
          )}
          {showNote &&
            (readOnly ? (
              <p className="mt-0.5 text-sm whitespace-pre-wrap text-muted">{todo.description}</p>
            ) : (
              <AutoText
                inputRef={(element) => (element ? notes.current.set(todo.id, element) : notes.current.delete(todo.id))}
                value={todo.description}
                onChange={(event) => update(todo.id, { description: event.target.value })}
                onKeyDown={(event) => {
                  if (event.key === "Escape" || (event.key === "Enter" && !event.shiftKey)) {
                    // Enter goes back to the title; Shift+Enter adds a line to the note.
                    event.preventDefault();
                    setFocus({ id: todo.id, at: "end" });
                  } else if (event.key === "Backspace" && !event.currentTarget.value) {
                    event.preventDefault();
                    setNotesOpen((open) => {
                      const next = new Set(open);
                      next.delete(todo.id);
                      return next;
                    });
                    setFocus({ id: todo.id, at: "end" });
                  }
                }}
                onBlur={() => onTitleBlur(todo)}
                placeholder="Note…"
                aria-label="Note de la tâche"
                className="mt-0.5 text-sm leading-[1.5] text-muted placeholder:text-muted/50"
              />
            ))}
          {(todo.due || todo.priority) && (
            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              {todo.due && (
                <button
                  type="button"
                  disabled={readOnly}
                  onClick={() => setOptionsFor(todo.id)}
                  title={todo.remind ? "Rappel activé" : "Échéance"}
                  className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11.5px] font-medium ${todo.completed ? "bg-chip text-muted" : DUE_TONES[dueState(todo.due)]} ${readOnly ? "cursor-default" : "cursor-pointer"}`}
                >
                  {todo.remind && <svg aria-label="Rappel" className="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d={BELL} /></svg>}
                  {formatDue(todo.due)}
                </button>
              )}
              {todo.priority && (() => {
                const priority = PRIORITIES.find((item) => item.value === todo.priority);
                return priority ? (
                  <button type="button" disabled={readOnly} onClick={() => setOptionsFor(todo.id)} className={`inline-flex items-center gap-1 rounded-md bg-paper-soft px-1.5 py-0.5 text-[11.5px] font-medium ${priority.className} ${readOnly ? "cursor-default" : "cursor-pointer"}`}>
                    <svg aria-hidden="true" className="h-3 w-3" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" strokeWidth={2} strokeLinejoin="round"><path d={FLAG} /></svg>
                    {priority.label}
                  </button>
                ) : null;
              })()}
            </div>
          )}
        </div>
        {optionsFor === todo.id && !readOnly && <TaskOptions todo={todo} onChange={(changes) => update(todo.id, changes)} onClose={() => setOptionsFor(null)} />}
        {!readOnly && (
          <span className={`flex shrink-0 items-center gap-0.5 transition group-hover:opacity-100 group-focus-within:opacity-100 ${optionsFor === todo.id ? "opacity-100" : "opacity-0"}`}>
            <button
              type="button"
              onClick={() => setOptionsFor(optionsFor === todo.id ? null : todo.id)}
              title="Échéance, priorité, rappel"
              aria-label="Échéance, priorité et rappel"
              aria-expanded={optionsFor === todo.id}
              className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg text-muted hover:bg-chip hover:text-ink"
            >
              <svg aria-hidden="true" className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round"><path d="M7 3v3M17 3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z" /></svg>
            </button>
            {!isChild(todo) && (
              <button
                type="button"
                onClick={() => addSubtask(todo)}
                title="Ajouter une sous-tâche (Tab sur la tâche suivante)"
                aria-label="Ajouter une sous-tâche"
                className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg text-muted hover:bg-chip hover:text-ink"
              >
                <svg aria-hidden="true" className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round"><path d="M5 4v9a3 3 0 0 0 3 3h11M15 12l4 4-4 4" /></svg>
              </button>
            )}
            {!showNote && (
              <button
                type="button"
                onClick={() => {
                  setNotesOpen((open) => new Set(open).add(todo.id));
                  setFocus({ id: todo.id, at: "end", field: "note" });
                }}
                title="Ajouter une note (Maj+Entrée)"
                aria-label="Ajouter une note"
                className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg text-muted hover:bg-chip hover:text-ink"
              >
                <svg aria-hidden="true" className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round"><path d="M4 6h16M4 12h10M4 18h7" /></svg>
              </button>
            )}
            <button
              type="button"
              onClick={() => remove(todo.id)}
              title="Supprimer"
              aria-label="Supprimer la tâche"
              className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg text-muted hover:bg-danger-tint hover:text-danger-ink"
            >
              <svg aria-hidden="true" className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round"><path d="M6 6l12 12M18 6 6 18" /></svg>
            </button>
          </span>
        )}
      </li>
    );
  };

  const total = todos.length;
  const completedCount = todos.filter((todo) => todo.completed).length;

  return (
    <div className="flex flex-col gap-3">
      {total > 0 && (
        <div className="flex items-center gap-3">
          <span className="font-mono text-[13px] text-muted">{completedCount} / {total} terminée{completedCount > 1 ? "s" : ""}</span>
          <div className="h-1.5 w-32 overflow-hidden rounded-full bg-chip">
            <div className="h-full rounded-full bg-neon-dot transition-all duration-300" style={{ width: `${(completedCount / total) * 100}%` }} />
          </div>
        </div>
      )}

      <ul className="flex flex-col" aria-label="Tâches à faire">
        {withChildren(active).map(renderTodo)}
      </ul>

      {!readOnly && (
        <div className="flex items-start gap-2.5 rounded-xl px-2 py-1.5 focus-within:bg-paper-soft">
          <span aria-hidden="true" className="mt-[3px] flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[6px] border-[1.5px] border-dashed border-stone text-muted">
            <svg className="h-3 w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeWidth={2.5} d="M12 5v14m7-7H5" /></svg>
          </span>
          <AutoText
            inputRef={(element) => (draftInput.current = element)}
            value={draft}
            autoFocus={total === 0}
            onChange={(event) => setDraft(event.target.value.replace(/\n/g, " "))}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                addFromDraft(draft);
              } else if (event.key === "ArrowUp" && active.length) {
                event.preventDefault();
                setFocus({ id: active.at(-1)!.id, at: "end" });
              } else if (event.key === "Escape") {
                event.currentTarget.blur();
              }
            }}
            onPaste={(event) => {
              const text = event.clipboardData.getData("text/plain");
              if (pastedLines(text).length < 2) return;
              event.preventDefault();
              addFromDraft(text);
            }}
            placeholder={total ? "Ajouter une tâche…" : "Écrivez votre première tâche puis Entrée (collez une liste pour en ajouter plusieurs)"}
            aria-label="Nouvelle tâche"
            className="text-[15px] leading-[1.5] text-ink placeholder:text-muted/70"
          />
        </div>
      )}

      {readOnly && total === 0 && <p className="py-6 text-center text-muted">Aucune tâche.</p>}

      {done.length > 0 && (
        <section className="flex flex-col gap-1">
          <button
            type="button"
            onClick={() => setShowDone((shown) => !shown)}
            aria-expanded={showDone}
            className="flex cursor-pointer items-center gap-1.5 self-start rounded-lg px-2 py-1 text-[13px] font-medium text-muted hover:bg-chip hover:text-ink"
          >
            <svg aria-hidden="true" className={`h-3.5 w-3.5 transition ${showDone ? "rotate-90" : ""}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d="m9 6 6 6-6 6" /></svg>
            Terminées ({done.length})
          </button>
          {showDone && (
            <>
              <ul className="flex flex-col" aria-label="Tâches terminées">{withChildren(done).map(renderTodo)}</ul>
              {!readOnly && (
                <button
                  type="button"
                  onClick={() => setTodos((list) => list.filter((todo) => !todo.completed && !done.some((parent) => parent.id === todo.parentId)))}
                  className="cursor-pointer self-start rounded-lg px-2 py-1 text-xs text-muted hover:bg-danger-tint hover:text-danger-ink"
                >
                  Supprimer les tâches terminées
                </button>
              )}
            </>
          )}
        </section>
      )}

      {!readOnly && total > 0 && (
        <p className="px-2 text-xs text-muted/80">
          Entrée : nouvelle tâche · Tab / Maj+Tab : sous-tâche · Maj+Entrée : note · ⌘/Ctrl+Entrée : cocher · Alt+↑/↓ : déplacer
        </p>
      )}
    </div>
  );
};
