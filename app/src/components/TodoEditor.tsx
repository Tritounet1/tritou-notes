import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { pastedLines } from "../utils/todoText";
import { DUE_TONES, dueState, formatDue, isoDay, PRIORITIES, type TodoItem } from "../utils/todos";
import { moveDue } from "../utils/calendar";
import { BoardView } from "./views/BoardView";
import { CalendarView } from "./views/CalendarView";
import { insertAfter as insertAfterIn, moveTodo, newTodo, outdentTodo, parseTodos, removeTodo, todoTree, toggleTodo } from "../utils/todoTree";
import { AutoText, Check, TaskMeta, TaskOptions } from "./todo/TodoParts";

// To-do pages: a list you type straight into. Enter adds the next task, Backspace on an empty
// one removes it, arrows move between tasks, ⌘/Ctrl+Enter checks one, Alt+↑/↓ moves it, Tab
// makes it a sub-task. Tasks can have a due date, a priority and a reminder.
// Stored as { todos: [...] } (a flat list, sub-tasks point to their parent; also read and
// written by the assistant and the "Aujourd'hui" view).

interface TodoEditorProps {
  data: string;
  onChange: (data: string) => void;
  readOnly?: boolean;
  /** Remembers the chosen view (list, board, calendar) on this device. */
  viewKey?: string;
}

type TodoView = "list" | "board" | "calendar";
const VIEWS: [TodoView, string][] = [["list", "Liste"], ["board", "Kanban"], ["calendar", "Calendrier"]];
const readView = (key?: string): TodoView => {
  try {
    const saved = key ? localStorage.getItem(key) : null;
    return saved === "board" || saved === "calendar" ? saved : "list";
  } catch {
    return "list";
  }
};

const formatDate = (iso: string) => new Date(iso).toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

export const TodoEditor = ({ data, onChange, readOnly = false, viewKey }: TodoEditorProps) => {
  const [view, setView] = useState<TodoView>(() => readView(viewKey));
  const chooseView = (next: TodoView) => {
    setView(next);
    try {
      if (viewKey) localStorage.setItem(viewKey, next);
    } catch {
      // Not remembered.
    }
  };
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
  const { isChild, childrenOf, roots, withChildren } = todoTree(todos);
  const active = roots.filter((todo) => !todo.completed);
  const done = roots.filter((todo) => todo.completed);
  /** Tasks in the order they are shown (the ones done last, when shown). */
  const visible = withChildren(showDone ? [...active, ...done] : active);

  const update = (id: string, changes: Partial<TodoItem>) => setTodos((list) => list.map((todo) => (todo.id === id ? { ...todo, ...changes } : todo)));

  const insertAfter = (id: string | null, items: TodoItem[]) => setTodos((list) => insertAfterIn(list, id, items));
  const remove = (id: string) => setTodos((list) => removeTodo(list, id));
  const toggle = (id: string) => setTodos((list) => toggleTodo(list, id));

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
    setTodos((list) => outdentTodo(list, todo.id));
    return true;
  };

  const addSubtask = (todo: TodoItem) => {
    const created = { ...newTodo(), parentId: todo.id };
    insertAfter(childrenOf(todo.id).at(-1)?.id ?? todo.id, [created]);
    setFocus({ id: created.id, at: "start" });
  };

  /** Moves a task one place up or down among the tasks shown with it. */
  const move = (id: string, direction: -1 | 1) => setTodos((list) => moveTodo(list, id, direction));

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
          <TaskMeta todo={todo} readOnly={readOnly} onOpen={() => setOptionsFor(todo.id)} />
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

  /** Board: moving a task sets its column (done = completed, with its sub-tasks). */
  const moveToColumn = (id: string, column: string) => {
    const todo = todos.find((item) => item.id === id);
    if (!todo) return;
    if ((column === "done") !== todo.completed) toggle(id);
    update(id, { status: column === "doing" ? "doing" : undefined });
  };
  const today = isoDay(new Date());
  const cardContent = (todo: TodoItem) => {
    const kids = childrenOf(todo.id);
    const priority = PRIORITIES.find((entry) => entry.value === todo.priority);
    return (
      <span className="flex flex-col gap-1.5 pr-12">
        <span className={`break-words ${todo.completed ? "text-muted line-through" : "text-ink"}`}>{todo.title || "Sans titre"}</span>
        {(todo.due || priority || kids.length > 0) && (
          <span className="flex flex-wrap items-center gap-1.5 text-[11.5px] text-muted">
            {todo.due && <span className={`rounded-md px-1.5 py-px font-medium ${DUE_TONES[dueState(todo.due, today)]}`}>{formatDue(todo.due, today)}</span>}
            {priority && <span className={`font-medium ${priority.className}`}>{priority.label}</span>}
            {kids.length > 0 && <span className="font-mono">{kids.filter((kid) => kid.completed).length}/{kids.length}</span>}
          </span>
        )}
      </span>
    );
  };

  const viewSwitch = (
    <div role="group" aria-label="Affichage" className="segmented ml-auto text-xs">
      {VIEWS.map(([value, label]) => (
        <button key={value} type="button" aria-pressed={view === value} onClick={() => chooseView(value)}>{label}</button>
      ))}
    </div>
  );

  if (view !== "list")
    return (
      <div className="flex flex-col gap-3">
        <div className="flex items-center gap-3">
          {total > 0 && <span className="font-mono text-[13px] text-muted">{completedCount} / {total} terminée{completedCount > 1 ? "s" : ""}</span>}
          {viewSwitch}
        </div>
        {view === "board" ? (
          <BoardView
            readOnly={readOnly}
            columns={[
              { id: "todo", label: "À faire", tone: "bg-chip text-ink-2" },
              { id: "doing", label: "En cours", tone: "bg-indigo-tint text-indigo-ink" },
              { id: "done", label: "Fait", tone: "bg-neon-tint text-neon-ink" },
            ]}
            cards={roots.map((todo) => ({ id: todo.id, column: todo.completed ? "done" : todo.status === "doing" ? "doing" : "todo", content: cardContent(todo) }))}
            onMove={moveToColumn}
            footer={(column) =>
              !readOnly && column.id !== "done" ? (
                <input
                  placeholder="+ Ajouter une tâche"
                  aria-label={`Ajouter une tâche dans « ${column.label} »`}
                  className="input min-h-9 bg-paper text-sm"
                  onKeyDown={(event) => {
                    const value = event.currentTarget.value.trim();
                    if (event.key !== "Enter" || !value) return;
                    insertAfter(active.at(-1)?.id ?? null, [{ ...newTodo(value), ...(column.id === "doing" && { status: "doing" as const }) }]);
                    event.currentTarget.value = "";
                  }}
                />
              ) : null
            }
          />
        ) : (
          <CalendarView
            readOnly={readOnly}
            undatedLabel="Tâches sans échéance"
            items={todos
              .filter((todo) => todo.due || !todo.completed)
              .map((todo) => ({
                id: todo.id,
                label: todo.title,
                day: todo.due ? todo.due.slice(0, 10) : null,
                tone: todo.completed ? "bg-chip text-muted line-through" : todo.due && dueState(todo.due, today) === "overdue" ? "bg-danger-tint text-danger-ink" : "bg-indigo-tint text-indigo-ink",
                content: <>{todo.due && todo.due.length > 10 ? <span className="font-mono">{todo.due.slice(11)} </span> : null}{todo.title || "Sans titre"}</>,
              }))}
            onMove={(id, day) => update(id, { due: moveDue(todos.find((todo) => todo.id === id)?.due, day) })}
          />
        )}
      </div>
    );

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-3">
        {total > 0 && (
          <>
            <span className="font-mono text-[13px] text-muted">{completedCount} / {total} terminée{completedCount > 1 ? "s" : ""}</span>
            <div className="h-1.5 w-32 overflow-hidden rounded-full bg-chip max-[639px]:hidden">
              <div className="h-full rounded-full bg-neon-dot transition-all duration-300" style={{ width: `${(completedCount / total) * 100}%` }} />
            </div>
          </>
        )}
        {viewSwitch}
      </div>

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
        <p className="px-2 text-xs text-muted/80 [@media(pointer:coarse)]:hidden">
          Entrée : nouvelle tâche · Tab / Maj+Tab : sous-tâche · Maj+Entrée : note · ⌘/Ctrl+Entrée : cocher · Alt+↑/↓ : déplacer
        </p>
      )}
    </div>
  );
};
