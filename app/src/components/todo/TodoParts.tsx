import { useEffect, useLayoutEffect, useRef } from "react";
import { addDays, DUE_TONES, dueState, formatDue, isoDay, PRIORITIES, type TodoItem } from "../../utils/todos";

// Small parts of the to-do editor: the check box, the growing text field, a task's options
// (due date, priority, reminder) and its chips.

export const Check = ({ checked, label, disabled, onToggle }: { checked: boolean; label: string; disabled?: boolean; onToggle: () => void }) => (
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
export const AutoText = ({ value, className, ...props }: React.TextareaHTMLAttributes<HTMLTextAreaElement> & { value: string; inputRef?: (element: HTMLTextAreaElement | null) => void }) => {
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
export const TaskOptions = ({ todo, onChange, onClose }: { todo: TodoItem; onChange: (changes: Partial<TodoItem>) => void; onClose: () => void }) => {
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

/** Due date and priority chips of a task (a click opens its options). */
export const TaskMeta = ({ todo, readOnly, onOpen }: { todo: TodoItem; readOnly: boolean; onOpen: () => void }) => {
  if (!todo.due && !todo.priority) return null;
  const priority = PRIORITIES.find((item) => item.value === todo.priority);
  return (
    <div className="mt-1 flex flex-wrap items-center gap-1.5">
      {todo.due && (
        <button
          type="button"
          disabled={readOnly}
          onClick={onOpen}
          title={todo.remind ? "Rappel activé" : "Échéance"}
          className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11.5px] font-medium ${todo.completed ? "bg-chip text-muted" : DUE_TONES[dueState(todo.due)]} ${readOnly ? "cursor-default" : "cursor-pointer"}`}
        >
          {todo.remind && <svg aria-label="Rappel" className="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d={BELL} /></svg>}
          {formatDue(todo.due)}
        </button>
      )}
      {priority && (
        <button type="button" disabled={readOnly} onClick={onOpen} className={`inline-flex items-center gap-1 rounded-md bg-paper-soft px-1.5 py-0.5 text-[11.5px] font-medium ${priority.className} ${readOnly ? "cursor-default" : "cursor-pointer"}`}>
          <svg aria-hidden="true" className="h-3 w-3" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" strokeWidth={2} strokeLinejoin="round"><path d={FLAG} /></svg>
          {priority.label}
        </button>
      )}
    </div>
  );
};
